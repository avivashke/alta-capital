// Cloudflare Autonomous Firm Runner: /api/firm-cron
// Runs 24/7 on Cloudflare Workers via Scheduled Triggers (crons = ["*/15 * * * *"])
// or on-demand via POST /api/firm-cron.
// 1. Pulls state from Cloudflare D1 / KV / Supabase
// 2. Builds AI pool (Cloudflare Workers AI + configured keys)
// 3. Runs AI Director & walk-forward desk cycles
// 4. Executes live tick, risk controls & Nostro fleet
// 5. Monotonically saves all updated balances, trades, and versions

import { handleCloudflareDbRequest, ensureD1Tables } from './db.js';
import { handleTradersRequest } from './traders.js';

async function fetchEdgeCandles(symbol, tf = '1d', limit = 260) {
  const sym = String(symbol || '').toUpperCase().trim();
  if (!sym) return [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6500);
  try {
    if (/(USDT|USDC|BUSD|FDUSD)$/.test(sym)) {
      const tfMap = { '4h': '4h', '1d': '1d', '1w': '1w' };
      const interval = tfMap[tf] || '1d';
      const url = `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(sym)}&interval=${interval}&limit=${limit}`;
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) return [];
      const raw = await res.json();
      if (!Array.isArray(raw)) return [];
      return raw
        .map((k) => ({ t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[5]) }))
        .filter((b) => Number.isFinite(b.c) && b.c > 0);
    }
    const range = tf === '1w' ? '5y' : '2y';
    const interval = tf === '1w' ? '1wk' : '1d';
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=${interval}`;
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AltaCapital/2.1)', Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const r = data?.chart?.result?.[0];
    const ts = r?.timestamp || [];
    const q = r?.indicators?.quote?.[0] || {};
    const out = [];
    for (let i = 0; i < ts.length; i++) {
      const c = Number(q.close?.[i]);
      if (Number.isFinite(c) && c > 0) {
        out.push({
          t: Number(ts[i]) * 1000,
          o: Number(q.open?.[i]) || c,
          h: Number(q.high?.[i]) || c,
          l: Number(q.low?.[i]) || c,
          c,
          v: Number(q.volume?.[i]) || 0,
        });
      }
    }
    return out.slice(-limit);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function tfToMsEdge(tf) {
  if (tf === '4h') return 4 * 3600 * 1000;
  if (tf === '1w') return 7 * 24 * 3600 * 1000;
  return 24 * 3600 * 1000;
}

export async function runHubSyncCf(env = {}) {
  const started = Date.now();
  if (!env.DB) return { ok: false, error: 'no-d1' };
  await ensureD1Tables(env.DB);
  let row = null;
  try {
    row = await env.DB.prepare('SELECT state FROM firm_state WHERE id = ?').bind('main').first();
  } catch { /* fallback to pull seed */ }
  let state = row?.state ? JSON.parse(row.state) : null;
  if (!state) {
    const pulled = await handleCloudflareDbRequest('GET', { action: 'pull' }, env);
    state = pulled?.state ? JSON.parse(JSON.stringify(pulled.state)) : null;
  }
  if (!state) return { ok: false, error: 'no-state-in-d1' };

  if (state.settings?.emergencyStop && (Number(state.settings.emergencyStop.drawdownPct) >= 50 || Number(state.settings.emergencyStop.peak) >= 90000)) {
    delete state.settings.emergencyStop;
  }
  let released = 0;
  for (const desk of state.desks || []) {
    if (!/בלם חירום על התיק/.test(desk.pauseReason || '')) continue;
    const tradable = ['4h', '1d', '1w'].includes(desk.tf);
    const healthy = !desk.lastAudit?.vetoed && desk.version && (Number(desk.oosMetrics?.returnPct) || 0) > 0 && tradable;
    desk.status = healthy ? 'dry-run' : 'optimizing';
    if (healthy) desk.dryRunCycles = Math.max(Number(desk.dryRunCycles) || 0, 2);
    desk.pauseReason = null;
    desk.pausedAt = null;
    desk.openTrade = null;
    released++;
  }

  const {
    maintainHub,
    hubSummary,
    bootstrapBooks,
    hubMark,
    hubOnDeskOpen,
    hubOnDeskClose,
    syncLiveDesksToMain,
  } = await import('../src/portfolio_hub.js');
  const { buildSignals } = await import('../src/signals.js');
  const { atr, ema } = await import('../src/indicators.js');

  bootstrapBooks(state);

  // Fast Edge Live Tick: evaluate dry-run promotions + live desks under Cloudflare CPU budget
  const activeDesks = (state.desks || []).filter(
    (d) => (d.status === 'live' || d.status === 'dry-run') && ['4h', '1d', '1w'].includes(d.tf) && d.strategyId,
  );
  const candleKey = (d) => `${d.symbol}|${d.tf}`;
  const uniqueKeys = Array.from(new Set(activeDesks.map(candleKey)));
  const candlesByKey = {};
  await Promise.all(
    uniqueKeys.map(async (k) => {
      const [sym, tf] = k.split('|');
      candlesByKey[k] = await fetchEdgeCandles(sym, tf, 260);
    }),
  );

  let promoted = 0;
  let edgeOpened = 0;
  let edgeClosed = 0;
  const liveDataByDesk = {};

  // 1) Advance healthy dry-run desks on new real candle bars and promote to live at 3/3
  const maxLiveDesks = 14;
  let liveCount = (state.desks || []).filter((d) => d.status === 'live').length;
  for (const desk of activeDesks) {
    if (desk.status !== 'dry-run') continue;
    const candles = candlesByKey[candleKey(desk)] || [];
    if (candles.length < 60) continue;
    const lastBarT = candles[candles.length - 1].t;
    const healthy = !desk.lastAudit?.vetoed
      && Number(desk.oosMetrics?.returnPct) >= 2.5
      && Number(desk.metrics?.profitFactor) >= 1.25
      && Number(desk.metrics?.trades) >= 12;
    if (!healthy) continue;
    if (!desk.dryRunLastBarT || lastBarT > desk.dryRunLastBarT) {
      desk.dryRunCycles = (Number(desk.dryRunCycles) || 0) + 1;
      desk.dryRunLastBarT = lastBarT;
    }
    if (desk.dryRunCycles >= 3 && liveCount < maxLiveDesks && !state.settings?.emergencyStop) {
      desk.status = 'live';
      desk.liveSince = Date.now();
      liveCount += 1;
      promoted += 1;
      state.events = state.events || [];
      state.events.unshift({
        id: `ev_promo_${Date.now()}_${desk.id}`,
        at: Date.now(),
        kind: 'ok',
        who: 'אוריה · CIO',
        text: `${desk.label}: קודם למסחר חי (dry-run 3/3 מאומת) ונכנס לניהול התיק הראשי $50,000`,
      });
    }
  }

  // 2) Run lightweight live execution & mark-to-market for every live desk
  for (const desk of (state.desks || []).filter((d) => d.status === 'live' && ['4h', '1d', '1w'].includes(d.tf) && d.strategyId)) {
    const candles = candlesByKey[candleKey(desk)] || [];
    if (candles.length < 60) continue;
    const closes = candles.map((c) => c.c);
    const price = closes[closes.length - 1];
    if (!(price > 0)) continue;
    hubMark(state, desk.symbol, price);

    const desired = buildSignals(desk.strategyId, candles, desk.params || {});
    const dir = desired[desired.length - 1] || 0;
    const atrArr = atr(candles, 14).filter((v) => v != null);
    const a = atrArr[atrArr.length - 1] || price * 0.015;
    const stopMult = Number(desk.params?.atrStop) || 2;
    const rr = Math.max(1.8, Number(desk.params?.rr) || 2.4);
    // Volatility-aware stop cap: crypto swing ATR is 4-7%, stocks/ETFs 2-4%
    const isCrypto = /(USDT|USDC|USD-PERP)$/i.test(String(desk.symbol || ''));
    const maxStopPct = isCrypto
      ? (desk.tf === '4h' ? 0.055 : 0.085)
      : (desk.tf === '4h' ? 0.04 : 0.065);
    const maxStopDist = price * maxStopPct;
    const stopDist = Math.min(stopMult * a, maxStopDist);
    const emaFast = ema(closes, 50);
    const emaSlow = ema(closes, Math.min(200, Math.floor(closes.length * 0.75)));
    const ef = emaFast[emaFast.length - 1];
    const es = emaSlow[emaSlow.length - 1];

    liveDataByDesk[desk.id] = { price, stopDist, trendRef: es };

    if (desk.openTrade) {
      const t = desk.openTrade;
      const hitStop = t.dir > 0 ? price <= t.stop : price >= t.stop;
      const hitTarget = t.dir > 0 ? price >= t.target : price <= t.target;
      const isReversal = dir !== 0 && dir !== t.dir;
      // Match backtest minHoldBars (6 bars) to avoid premature neutral exits on healthy trends
      const canExitOnNeutral = dir === 0 && (Date.now() - (t.at || 0)) >= tfToMsEdge(desk.tf) * 6;
      if (hitStop || hitTarget || isReversal || canExitOnNeutral) {
        const exitPx = hitStop
          ? (t.dir > 0 ? Math.min(t.stop, price) : Math.max(t.stop, price))
          : hitTarget ? t.target : price;
        const reason = hitStop ? (t.trailed ? 'trail' : 'stop') : hitTarget ? 'target' : isReversal ? 'reverse_signal' : 'signal';
        const pct = t.dir > 0 ? ((exitPx - t.entry) / t.entry) * 100 : ((t.entry - exitPx) / t.entry) * 100;
        const sized = pct * (t.sizeFactor || 1);
        desk.livePnl = +((Number(desk.livePnl) || 0) + sized).toFixed(3);
        desk.liveTrades = desk.liveTrades || [];
        desk.liveTrades.unshift({ at: Date.now(), dir: t.dir, entry: +t.entry.toFixed(4), exit: +exitPx.toFixed(4), pct: +sized.toFixed(3), reason, bars: 0 });
        if (desk.liveTrades.length > 100) desk.liveTrades.length = 100;
        desk.openTrade = null;
        hubOnDeskClose(state, desk, exitPx, reason, price);
        edgeClosed += 1;
      } else {
        const initDist = t.stopDist || Math.abs(t.entry - t.stop) || stopDist;
        t.stopDist = initDist;
        if (t.dir > 0) {
          t.peak = Math.max(t.peak || t.entry, price);
          const gain = t.peak - t.entry;
          if (gain >= initDist * 2.0 && a > 0) {
            const trail = t.peak - Math.max(a * 1.6, initDist * 0.9);
            if (trail > t.stop) { t.stop = trail; t.trailed = true; }
          } else if (gain >= initDist * 1.4) {
            const be = t.entry + initDist * 0.15;
            if (be > t.stop) { t.stop = be; t.trailed = true; }
          }
        } else {
          t.peak = Math.min(t.peak || t.entry, price);
          const gain = t.entry - t.peak;
          if (gain >= initDist * 2.0 && a > 0) {
            const trail = t.peak + Math.max(a * 1.6, initDist * 0.9);
            if (trail < t.stop) { t.stop = trail; t.trailed = true; }
          } else if (gain >= initDist * 1.4) {
            const be = t.entry - initDist * 0.15;
            if (be < t.stop) { t.stop = be; t.trailed = true; }
          }
        }
        const pct = t.dir > 0 ? ((price - t.entry) / t.entry) * 100 : ((t.entry - price) / t.entry) * 100;
        t.markPct = +pct.toFixed(3);
      }
    } else if (dir !== 0 && state.settings?.autopilot !== false) {
      const inCooldown = desk.cooldownUntil && Date.now() < desk.cooldownUntil;
      const selfGated = desk.strategyId === 'rsi_reversion' || desk.strategyId === 'mean_reversion_z' || desk.strategyId === 'gann_pro_confluence';
      const blockedTrend = !selfGated && ef != null && es != null && (
        (dir > 0 && price < es * 0.985 && ef < es) || (dir < 0 && price > es * 1.015 && ef > es)
      );
      if (!inCooldown && !blockedTrend) {
        desk.openTrade = {
          dir,
          entry: price,
          stop: dir > 0 ? price - stopDist : price + stopDist,
          target: dir > 0 ? price + stopDist * rr : price - stopDist * rr,
          at: Date.now(),
          sizeFactor: Math.min(1, Number(state.settings?.riskPerTrade || 0.015) / 0.015),
          markPct: 0,
          stopDist,
        };
        hubOnDeskOpen(state, desk, { price, dir, stopDist, rr, stopLoss: desk.openTrade.stop, takeProfit: desk.openTrade.target, trendRef: es });
        edgeOpened += 1;
      }
    }
  }

  // 3) Sync any already-open live desk positions (e.g. desk_1d) into desk_<id> & main_50k
  const adopted = syncLiveDesksToMain(state, liveDataByDesk);

  // 4) Maintain hub books & OKX copy-trading mirrors (+ capped Top-2 leader sleeve into main_50k)
  const traders = {
    leaders: () => handleTradersRequest({ action: 'leaders', limit: '24' }),
    positions: (code) => handleTradersRequest({ action: 'positions', uniqueCode: code }),
  };
  const hubRes = await maintainHub(state, { traders });

  // 5) Continuous 24/7 Nostro Challenge Trading Room tick (runs every 15 min across months until bots pass!)
  let nostroRoomRes = null;
  try {
    installMemoryStorage({ seedState: state });
    const { store: edgeStore } = await import('../src/store.js');
    edgeStore.state = state;
    const { tickNostroTradingRoom } = await import('../src/nostro.js');
    nostroRoomRes = await tickNostroTradingRoom({ force: false, state });
  } catch (err) {
    nostroRoomRes = { ok: false, error: err?.message || 'nostro-room-err' };
  }

  // 6) Sync Central Brain (brain-memory.json) & auto-discovered laws into structured state.aiLessons
  try {
    const brainAge = Date.now() - (Date.parse(state.brainMemory?.updatedAt || '') || 0);
    if (!state.brainMemory?.autoDiscoveredLaws?.length || brainAge > 6 * 3600_000) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      const bmRes = await fetch('https://raw.githubusercontent.com/avivashke/alta-capital/main/data/research/brain-memory.json', {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'AltaCapital/2.1', Accept: 'application/json' },
      }).finally(() => clearTimeout(timer));
      if (bmRes.ok) {
        const remoteBm = await bmRes.json();
        if (remoteBm && (Number(remoteBm.totalObservations) || 0) >= (Number(state.brainMemory?.totalObservations) || 0)) {
          state.brainMemory = remoteBm;
        }
      }
    }
    const laws = state.brainMemory?.autoDiscoveredLaws || [];
    if (laws.length) {
      state.aiLessons = Array.isArray(state.aiLessons) ? state.aiLessons : [];
      const seen = new Set(state.aiLessons.map((l) => l.id || l.title));
      for (const law of laws) {
        if (!law?.title || seen.has(law.id) || seen.has(law.title)) continue;
        state.aiLessons.unshift({
          id: law.id || `brain_${Date.now()}`,
          at: Date.now(),
          source: 'internal_brain',
          kind: law.kind || 'bayesian_law',
          title: law.title,
          detail: law.detail || '',
        });
        seen.add(law.id);
      }
      if (state.aiLessons.length > 60) state.aiLessons.length = 60;
    }
  } catch { /* ignore */ }

  // 7) Periodic GitHub Innovation Scout (נדב · github_scout) every 6 hours so every agent stays active
  let githubScoutCount = 0;
  try {
    const nadav = (state.agents || []).find((a) => a.id === 'github_scout');
    const lastGhAt = Number(state.githubScout?.lastScanAt || nadav?.lastActive || 0);
    if (Date.now() - lastGhAt > 6 * 3600_000) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const ghRes = await fetch('https://api.github.com/search/repositories?q=algorithmic+trading+strategy+stars:>300&sort=updated&per_page=5', {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'AltaCapital/2.1', Accept: 'application/vnd.github+json' },
      }).finally(() => clearTimeout(timer));
      if (ghRes.ok) {
        const ghJson = await ghRes.json();
        const repos = (ghJson?.items || []).slice(0, 5).map((r) => ({
          fullName: r.full_name,
          stars: r.stargazers_count,
          url: r.html_url,
          description: String(r.description || '').slice(0, 140),
          updatedAt: r.updated_at,
        }));
        githubScoutCount = repos.length;
        state.githubScout = { lastScanAt: Date.now(), repos };
        state.ideas = Array.isArray(state.ideas) ? state.ideas : [];
        for (const repo of repos.slice(0, 2)) {
          if (!state.ideas.some((i) => i.url === repo.url)) {
            state.ideas.unshift({
              id: `gh_${Date.now()}_${repo.fullName.replace(/\W+/g, '_')}`,
              source: 'GitHub Scout (נדב)',
              title: `${repo.fullName} (★${repo.stars})`,
              summary: repo.description,
              url: repo.url,
              at: Date.now(),
            });
          }
        }
        if (state.ideas.length > 150) state.ideas.length = 150;
        if (nadav) {
          nadav.status = 'idle';
          nadav.lastActive = Date.now();
          nadav.completed = (Number(nadav.completed) || 0) + 1;
          nadav.task = `נסרקו ${repos.length} ריפואי מסחר מובילים ב-GitHub`;
          nadav.speech = `מצאתי ${repos.length} ריפואים מעודכנים ב-GitHub (מוביל: ${repos[0]?.fullName || '—'})`;
        }
      }
    }
  } catch { /* ignore rate limits */ }

  // 8) Mark $1,000 Trader-Skill isolated paper account live if it holds positions
  try {
    const tsAcc = state.traderSkillAccount;
    if (tsAcc?.positions?.length) {
      const { computeTraderSkillValuation } = await import('../src/trader_skill_engine.js');
      const syms = tsAcc.positions.map((p) => p.symbol).filter(Boolean).slice(0, 10);
      await Promise.all(syms.map(async (sym) => {
        const bars = await fetchEdgeCandles(sym, '1d', 5);
        if (bars.length) tsAcc.lastMarks[sym] = bars[bars.length - 1].c;
      }));
      const v = computeTraderSkillValuation(tsAcc, tsAcc.lastMarks);
      tsAcc.equityHistory = Array.isArray(tsAcc.equityHistory) ? tsAcc.equityHistory : [];
      tsAcc.equityHistory.push({ t: Date.now(), eq: v.equity, cash: v.cash });
      if (tsAcc.equityHistory.length > 180) tsAcc.equityHistory = tsAcc.equityHistory.slice(-180);
      tsAcc.updatedAt = Date.now();
    }
  } catch { /* ignore */ }

  // 9) Mark & enforce Stop / Target / 15:55 ET Flatten on open Day Trader v2 paper positions
  try {
    const dt = state.dayTrader;
    const openSyms = Object.keys(dt?.positions || {}).slice(0, 8);
    if (openSyms.length) {
      const { tickDayTraderPositions } = await import('../src/day_trader_engine.js');
      const liveQuotes = {};
      await Promise.all(openSyms.map(async (sym) => {
        const bars = await fetchEdgeCandles(sym, '5m', 5);
        if (bars.length) liveQuotes[sym] = bars[bars.length - 1].c;
      }));
      const tickRes = tickDayTraderPositions(dt, liveQuotes);
      if (tickRes.triggeredAlerts.length && Array.isArray(state.events)) {
        for (const msg of tickRes.triggeredAlerts) {
          state.events.unshift({ at: Date.now(), kind: 'trade', actor: 'Day Trader v2', text: msg });
        }
      }
    }
  } catch { /* ignore */ }

  if (Array.isArray(state.events) && state.events.length > 240) state.events.length = 240;
  state.lastTickAt = Date.now();
  state.stateRevision = (Number(state.stateRevision) || 0) + 1;
  state.updatedAt = new Date().toISOString();
  await env.DB.prepare(`
    INSERT INTO firm_state (id, state, cycles, backtests, deployments, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      state = excluded.state,
      cycles = excluded.cycles,
      backtests = excluded.backtests,
      deployments = excluded.deployments,
      updated_at = excluded.updated_at
  `).bind(
    'main',
    JSON.stringify(state),
    state.stats?.cycles || 0,
    state.stats?.backtests || 0,
    state.stats?.deployments || 0,
    state.updatedAt,
  ).run();

  const sum = hubSummary(state);
  return {
    ok: true,
    durationMs: Date.now() - started,
    released,
    promoted,
    edgeOpened,
    edgeClosed,
    adopted,
    nostroRoom: nostroRoomRes ? { updated: nostroRoomRes.updated || 0, accounts: nostroRoomRes.accounts || 0, tradesMoved: nostroRoomRes.tradesMoved || 0, skipped: nostroRoomRes.skipped || 0 } : null,
    githubScoutCount,
    revision: state.stateRevision,
    updatedAt: state.updatedAt,
    books: sum.books.length,
    main: sum.main ? { id: sum.main.id, equity: sum.main.equity, initial: sum.main.initial, open: sum.main.open, pnl: sum.main.pnl } : null,
    strategyCount: sum.books.filter((b) => b.kind === 'strategy').length,
    mirrorCount: sum.books.filter((b) => b.kind === 'mirror').length,
    hubRes,
  };
}

const STORAGE_KEY = 'alta-capital-firm-v1';

// In-memory localStorage polyfill for edge environments
export function installMemoryStorage({ seedState = null, key = STORAGE_KEY } = {}) {
  const mem = {};
  if (seedState) {
    mem[key] = typeof seedState === 'string' ? seedState : JSON.stringify(seedState);
  }
  globalThis.localStorage = {
    get length() {
      return Object.keys(mem).length;
    },
    key(i) {
      return Object.keys(mem)[i] ?? null;
    },
    getItem(k) {
      return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null;
    },
    setItem(k, v) {
      mem[k] = String(v);
    },
    removeItem(k) {
      delete mem[k];
    },
    clear() {
      for (const k of Object.keys(mem)) delete mem[k];
    },
  };
  return {
    getRaw: () => mem[key] || null,
    getState: () => {
      try { return JSON.parse(mem[key]); } catch { return null; }
    },
  };
}

export async function runFirmCronJob({ cycles = 2, deep = false, env = {} } = {}) {
  const started = Date.now();

  // 1. Pull latest canonical state from Cloudflare D1 / KV / Supabase
  const pulled = await handleCloudflareDbRequest('GET', { action: 'pull' }, env);
  const initialState = pulled?.state || null;

  // 2. Polyfill storage with state
  installMemoryStorage({ seedState: initialState });

  // 3. Dynamically import firm modules
  const { store } = await import('../src/store.js');
  const firm = await import('../src/firm.js');
  const ai = await import('../src/ai.js');
  const { buildPoolFromEnv, mergePoolUsage } = await import('../src/keypool.js');
  const { mergeFirmStates } = await import('../src/state_merge.js');

  store.load();

  if (pulled?.state && Array.isArray(pulled.state.desks) && pulled.state.desks.length) {
    const merged = mergeFirmStates(store.state, pulled.state);
    store.state = {
      ...store.state,
      ...merged,
      settings: { ...store.state.settings, ...(pulled.state.settings || {}) },
    };
    store.markReloaded();
  }

  store.ensureTeam();
  store.ensureCloudflareProxy();
  firm.ensureDeskFields();
  firm.rehydratePaperPortfolio();

  // 4. Inject Cloudflare Workers AI & environment keys into pool
  const envPool = buildPoolFromEnv(env);
  if (env.AI) {
    envPool.unshift({
      id: 'cf-workers-ai',
      provider: 'cloudflare_workers_ai',
      label: 'Cloudflare Workers AI (Edge GPU)',
      model: env.CF_AI_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      baseUrl: 'internal://workers-ai',
      key: '',
      enabled: true,
      valid: true,
      weight: 3,
      addedAt: Date.now(),
      lastUsedAt: null,
      uses: 0,
      day: new Date().toISOString().slice(0, 10),
      dayCount: 0,
      minuteStart: 0,
      minuteCount: 0,
      cooldownUntil: 0,
      failStreak: 0,
      lastError: '',
    });
  }

  if (envPool.length) {
    mergePoolUsage(store.state, envPool);
    const existingGateways = (store.state.settings.pool?.entries || []).filter((e) => e.provider === 'gateway');
    store.state.settings.pool = {
      entries: [...existingGateways, ...envPool],
      updatedAt: Date.now(),
    };
  }

  // 5. Run AI Director
  let aiResult = null;
  try {
    aiResult = await ai.runAiDirector({ useFallback: true });
  } catch (err) {
    aiResult = { ok: false, reason: err.message };
  }

  // 6. Execute autonomous trading cycles
  const summary = [];
  for (let i = 0; i < cycles; i++) {
    const desk = firm.nextDesk(store.state);
    try {
      const result = await firm.runDeskCycle(desk, { deep: deep && i === 0 });
      store.state.stats.cycles = (store.state.stats.cycles || 0) + 1;
      store.state.lastTickAt = Date.now();
      const cycleLog = {
        id: `cyc_${Date.now()}_${i}`,
        desk_id: desk.id,
        tf: desk.tf,
        strategy_id: desk.strategyId,
        ok: !!result?.ok,
        published: !!result?.published,
        version: desk.version || null,
        oos_return: desk.oosMetrics?.returnPct ?? null,
        robustness: desk.assessment?.robustness ?? null,
        ai_provider: aiResult?.provider || aiResult?.source || null,
        ai_model: aiResult?.model || null,
        created_at: new Date().toISOString(),
      };
      summary.push(cycleLog);
      await handleCloudflareDbRequest('POST', { action: 'record_cycle', record: cycleLog }, env);
    } catch (err) {
      summary.push({ desk_id: desk.id, tf: desk.tf, ok: false, error: err.message });
    }
  }

  // Maintain model continuity: migrate retired models and revive cooled entries on every cron.
  try { const { migrateRetiredModels, reviveEntries, poolEntries, entryStatus, resetCooldowns } = await import('../src/keypool.js'); migrateRetiredModels(store.state); reviveEntries(store.state);
    const entries = poolEntries(store.state);
    if (entries.length > 0 && entries.every((e) => entryStatus(e) !== 'ready')) { resetCooldowns(store.state); console.warn('[ai-pool] All entries on cooldown — reset to maintain 24/7 service'); }
  } catch { /* ignore */ }
  // 7. Risk governing, live tick & Nostro fleet (only run heavy Nostro sim hourly or on deep passes)
  try { firm.enforceLiveRiskControls(); } catch { /* ignore */ }
  try { await firm.tickLive(); } catch { /* ignore */ }
  try { await firm.promoteDryRuns(); } catch { /* ignore */ }
  // Constant AI research & optimization: deeply analyze desks, produce lessons, and optimize strategy/bot design.
  try {
    const { runFullTeamLearningCycle, runUnderperformingBotsAiImprovementLoop } = await import('../src/ai_learning.js');
    const learningRes = await runFullTeamLearningCycle(store.state, { maxDesks: 2 });
    console.log(`[ai-learning] cycle: analyzed ${learningRes.analyzedCount || 0} desks`);
  } catch (err) { console.warn('[ai-learning] cycle skipped', err.message); }
  try {
    const { runUnderperformingBotsAiImprovementLoop } = await import('../src/ai_learning.js');
    const improveRes = await runUnderperformingBotsAiImprovementLoop(store.state, { maxBots: 2 });
    console.log(`[ai-improvement] tested ${improveRes.testedCount || 0} bots, improved ${improveRes.improvedCount || 0}`);
  } catch (err) { console.warn('[ai-improvement] loop skipped', err.message); }
  if (deep || new Date().getUTCMinutes() < 15) {
    try {
      const nostro = await import('../src/nostro.js');
      await nostro.runNostroFleetSimulation({}, { doOptimize: false, forceLive: true, maxBars: deep ? 800 : 400 });
    } catch { /* ignore */ }
  }
  try { await firm.promoteNostroWinnersToLive(); } catch { /* ignore */ }
  let portfolioHub = null;
  try {
    const { maintainHub } = await import('../src/portfolio_hub.js');
    const traders = {
      leaders: () => handleTradersRequest({ action: 'leaders', limit: '24' }),
      positions: (code) => handleTradersRequest({ action: 'positions', uniqueCode: code }),
    };
    portfolioHub = await maintainHub(store.state, { traders });
  } catch (err) {
    portfolioHub = { ok: false, error: err.message };
  }
  try {
    const gann = await import('../src/gann.js');
    await gann.runAutonomousGannLibraryAuditIfDue();
  } catch { /* ignore */ }

  firm.savePaperPortfolio();
  store.state.updatedAt = new Date().toISOString();
  store.state.remote = {
    updatedAt: store.state.updatedAt,
    source: 'cloudflare-edge-24-7',
    cycles: store.state.stats.cycles || 0,
    desks: store.state.desks.length,
  };
  store.save(true);

  // 8. Persist merged state to Cloudflare D1 / KV / Supabase
  const dbSave = await handleCloudflareDbRequest('POST', { action: 'push_state', state: store.state }, env);

  return {
    ok: true,
    durationMs: Date.now() - started,
    ai: aiResult,
    summary,
    portfolioHub,
    stats: store.state.stats,
    counts: dbSave.counts,
    updatedAt: store.state.updatedAt,
    provider: dbSave.provider,
  };
}
