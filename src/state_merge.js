// Cross-device, conflict-free state merging for Alta Capital.
// Pure ES module shared by browser, Netlify functions, local Base Server, and GitHub Actions runner.
// Guarantees monotonic progress: an empty/fresh device can NEVER reset total balance or wipe history.

import { migrateDeskIdentities } from './identity.js';
import { mergePortfolioHubs } from './portfolio_hub.js';

function toTs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const parsed = Date.parse(val);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clone(obj) {
  if (obj == null) return obj;
  return JSON.parse(JSON.stringify(obj));
}

function tradeKey(t) {
  if (!t || typeof t !== 'object') return '';
  if (t.id) return String(t.id);
  return [
    t.timestamp || t.at || 0,
    t.symbol || '',
    t.side || t.dir || '',
    Number(t.price || t.exit || t.entry || 0).toFixed(6),
    Number(t.quantity || 0).toFixed(6),
  ].join('|');
}

function deskTradeKey(t) {
  if (!t || typeof t !== 'object') return '';
  return [
    t.at || 0,
    t.dir || 0,
    Number(t.entry || 0).toFixed(4),
    Number(t.exit || 0).toFixed(4),
    t.reason || '',
  ].join('|');
}

export function portfolioActivityScore(pf) {
  if (!pf || typeof pf !== 'object') return 0;
  const tradeCount = Math.max(
    Number(pf.totalTradesCount) || 0,
    Array.isArray(pf.trades) ? pf.trades.length : 0,
  );
  const openPositions = pf.positions && typeof pf.positions === 'object'
    ? Object.keys(pf.positions).length
    : 0;
  const initial = Number(pf.initialBalance) || 100000;
  const cash = Number.isFinite(Number(pf.cash)) ? Number(pf.cash) : initial;
  const cashMoved = Math.abs(cash - initial) > 0.01 ? 1 : 0;
  const taxMoved = (Number(pf.taxAccumulated) || 0) > 0 ? 1 : 0;
  const eqPts = Array.isArray(pf.equityHistory) ? pf.equityHistory.length : 0;
  return tradeCount * 1000 + openPositions * 100 + cashMoved * 50 + taxMoved * 25 + Math.min(eqPts, 50) + (pf.isActive ? 5 : 0);
}

// Legacy bare-symbol positions migrate to symbol@deskId on every merge so the key
// never resurrects from a cloud mirror or an older process's save.
function rekeyLegacyPositions(pf) {
  if (!pf || typeof pf !== 'object' || !pf.positions || typeof pf.positions !== 'object') return pf;
  for (const [key, pos] of Object.entries(pf.positions)) {
    const sym = pos?.symbol || String(key).split('@')[0];
    if (String(key) === sym && pos?.deskId) {
      delete pf.positions[key];
      pf.positions[`${sym}@${pos.deskId}`] = pos;
    }
  }
  return pf;
}

export function mergePaperPortfolios(basePf, incPf) {
  if (!basePf && !incPf) return null;
  if (!basePf) return rekeyLegacyPositions(clone(incPf));
  if (!incPf) return rekeyLegacyPositions(clone(basePf));

  const baseScore = portfolioActivityScore(basePf);
  const incScore = portfolioActivityScore(incPf);
  const baseTrades = Math.max(Number(basePf.totalTradesCount) || 0, Array.isArray(basePf.trades) ? basePf.trades.length : 0);
  const incTrades = Math.max(Number(incPf.totalTradesCount) || 0, Array.isArray(incPf.trades) ? incPf.trades.length : 0);
  const baseTs = toTs(basePf.updatedAt) || (basePf.trades?.[basePf.trades.length - 1]?.timestamp || 0);
  const incTs = toTs(incPf.updatedAt) || (incPf.trades?.[incPf.trades.length - 1]?.timestamp || 0);

  // Never let an untouched fresh portfolio (score <= 5, 0 trades) overwrite one with real activity
  let winner = basePf;
  if (incTrades > baseTrades) {
    winner = incPf;
  } else if (incTrades < baseTrades) {
    winner = basePf;
  } else if (incScore > baseScore && baseScore <= 5) {
    winner = incPf;
  } else if (baseScore > incScore && incScore <= 5) {
    winner = basePf;
  } else if (incTs > baseTs) {
    winner = incPf;
  } else if (baseTs > incTs) {
    winner = basePf;
  } else if (incScore >= baseScore) {
    winner = incPf;
  }

  // Merge full trade history (deduplicated, chronological)
  const tradeMap = new Map();
  for (const list of [basePf.trades || [], incPf.trades || []]) {
    for (const t of list) {
      const k = tradeKey(t);
      if (k && !tradeMap.has(k)) tradeMap.set(k, clone(t));
    }
  }
  const mergedTrades = [...tradeMap.values()]
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
    .slice(-500);

  // Merge equity history snapshots (deduplicated by timestamp)
  const eqMap = new Map();
  for (const list of [basePf.equityHistory || [], incPf.equityHistory || []]) {
    for (const pt of list) {
      if (!pt || typeof pt !== 'object') continue;
      const t = Number(pt.t) || 0;
      if (!t) continue;
      eqMap.set(t, clone(pt));
    }
  }
  const mergedEqHistory = [...eqMap.values()]
    .sort((a, b) => a.t - b.t)
    .slice(-300);

  const out = rekeyLegacyPositions(clone(winner));
  out.trades = mergedTrades;
  out.totalTradesCount = Math.max(baseTrades, incTrades, mergedTrades.length);
  out.totalFeesAccumulated = Math.max(
    Number(basePf.totalFeesAccumulated) || 0,
    Number(incPf.totalFeesAccumulated) || 0,
    mergedTrades.reduce((s, t) => s + (Number(t.fee) || 0), 0),
  );
  out.equityHistory = mergedEqHistory;
  out.isActive = !!(basePf.isActive || incPf.isActive);
  out.updatedAt = new Date(Math.max(baseTs, incTs, Date.now())).toISOString();
  return out;
}

function deskProgressScore(d) {
  if (!d) return 0;
  const hist = Array.isArray(d.history) ? d.history.length : 0;
  const live = Array.isArray(d.liveTrades) ? d.liveTrades.length : 0;
  const statusWeight = d.status === 'live' ? 30 : d.status === 'dry-run' ? 20 : d.status === 'optimizing' ? 10 : 0;
  return hist * 100 + live * 80 + (d.version ? 50 : 0) + statusWeight + (d.dryRunCycles || 0) * 5;
}

export function mergeDesks(baseDesks = [], incDesks = []) {
  if (!baseDesks?.length) return clone(incDesks || []);
  if (!incDesks?.length) return clone(baseDesks || []);

  const byId = new Map();
  const order = [];
  for (const d of baseDesks) {
    if (!d?.id) continue;
    byId.set(d.id, { base: d, inc: null });
    order.push(d.id);
  }
  for (const d of incDesks) {
    if (!d?.id) continue;
    if (byId.has(d.id)) byId.get(d.id).inc = d;
    else {
      byId.set(d.id, { base: null, inc: d });
      order.push(d.id);
    }
  }

  return order.map((id) => {
    const { base, inc } = byId.get(id);
    if (!base) return clone(inc);
    if (!inc) return clone(base);

    // A merged-away desk (status 'retired' with mergedInto) is authoritative: a stale
    // live copy from the other source must not bring it back.
    if (base.mergedInto || inc.mergedInto) {
      const winner = base.mergedInto ? base : inc;
      return clone(winner);
    }

    const baseRun = toTs(base.lastRunAt);
    const incRun = toTs(inc.lastRunAt);
    const baseScore = deskProgressScore(base);
    const incScore = deskProgressScore(inc);

    // Prefer whichever side has more accumulated progress; break ties by lastRunAt
    let primary = base;
    let secondary = inc;
    if (incScore > baseScore && incRun >= baseRun) {
      primary = inc;
      secondary = base;
    } else if (baseScore > incScore && baseRun >= incRun) {
      primary = base;
      secondary = inc;
    } else if (incRun > baseRun) {
      // Do not allow an uninitialized desk (score 0) to overwrite a populated desk
      if (incScore > 0 || baseScore === 0) {
        primary = inc;
        secondary = base;
      }
    } else if (incScore > baseScore) {
      primary = inc;
      secondary = base;
    }

    // Inner-Brain heal decisions (new strategy/params/status rewrite) are authoritative
    // when their stamp is newer — even if the desk progress score and lastRunAt tie.
    const baseHealTs = Number(base.brainHeal?.at) || 0;
    const incHealTs = Number(inc.brainHeal?.at) || 0;
    if (incHealTs !== baseHealTs && Math.max(incHealTs, baseHealTs) > 0) {
      if (incHealTs > baseHealTs) { primary = inc; secondary = base; }
      else { primary = base; secondary = inc; }
    }

    // Gate/demotion evidence is authoritative when newer than the other side's evidence:
    // a demoted desk must not be resurrected to live by a stale cloud/mirror copy, and a
    // kept live desk keeps its stored backtestGate verdict.
    const gateEvidenceTs = (d) => Math.max(Number(d.lastDemotion?.at) || 0, Number(d.backtestGate?.recordedAt) || 0);
    const baseGateEv = gateEvidenceTs(base);
    const incGateEv = gateEvidenceTs(inc);
    if (incGateEv !== baseGateEv && Math.max(incGateEv, baseGateEv) > 0) {
      if (incGateEv > baseGateEv) { primary = inc; secondary = base; }
      else { primary = base; secondary = inc; }
    }

    const merged = clone(primary);

    // Union version history
    const histMap = new Map();
    for (const h of [...(primary.history || []), ...(secondary.history || [])]) {
      if (!h) continue;
      const k = `${h.version || ''}|${h.at || 0}`;
      if (!histMap.has(k)) histMap.set(k, clone(h));
    }
    merged.history = [...histMap.values()]
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, 60);

    // Union liveTrades
    const ltMap = new Map();
    for (const t of [...(primary.liveTrades || []), ...(secondary.liveTrades || [])]) {
      const k = deskTradeKey(t);
      if (k && !ltMap.has(k)) ltMap.set(k, clone(t));
    }
    merged.liveTrades = [...ltMap.values()]
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, 100);

    // Measurement wins over shell: keep the newer metrics/deepProof/proof stamp even
    // when the other device's desk shell looked "richer". Stale numbers must never
    // overwrite a fresher measured result.
    const primaryStamp = Number(primary?.metricsStamp?.at || primary?.deepProof?.at || 0);
    const secondaryStamp = Number(secondary?.metricsStamp?.at || secondary?.deepProof?.at || 0);
    if (secondaryStamp > primaryStamp) {
      for (const key of ['strategyId', 'params', 'metrics', 'oosMetrics', 'isMetrics', 'deepProof', 'dataWindow', 'metricsStamp', 'equity']) {
        if (secondary[key] !== undefined) merged[key] = clone(secondary[key]);
      }
    }

    // Evidence is only valid for the parameters that produced it: a merge that
    // pairs new parameters with someone else's old numbers drops the numbers.
    reconcileStaleMeasurement(merged);

    // Capital allocation is a portfolio decision with its own timestamp, so the
    // newest allocation wins over a device that never ran the proof round.
    const primaryAlloc = Number(primary?.weightAt || 0);
    const secondaryAlloc = Number(secondary?.weightAt || 0);
    if (secondaryAlloc > primaryAlloc) {
      merged.weight = secondary.weight;
      merged.weightAt = secondaryAlloc;
    } else if (primaryAlloc) {
      merged.weight = primary.weight;
      merged.weightAt = primaryAlloc;
    }

    // Preserve non-empty generatedCode / technical if primary lost it
    if (!merged.generatedCode && secondary.generatedCode) merged.generatedCode = secondary.generatedCode;
    if (!merged.technical && secondary.technical) merged.technical = clone(secondary.technical);
    if (merged.liveTrades.length > (primary.liveTrades?.length || 0)) {
      merged.livePnl = +merged.liveTrades.reduce((s, t) => s + (Number(t.pct) || 0), 0).toFixed(3);
    }
    merged.lastRunAt = Math.max(baseRun, incRun) || null;

    // A research desk's parameters belong to the book it adopted, not to whichever device or old
    // cloud copy wins the merge. Without this, a merge can keep a desk's book label
    // (paramsSource / researchBook) while replacing its parameters with local values — the exact
    // "bot claims the book but does not run it" state this app must never show.
    // Prefer the freshest adoption: an old copy can carry a book label beside parameters it no
    // longer matches, and copying that pair forward would preserve exactly the broken state.
    const bookSide = [primary, secondary]
      .filter((side) => side
        && side.status !== 'live'
        && side.researchBook?.admissible
        && side.params
        && /^(leaderboard|by-strategy)#/.test(String(side.paramsSource || '')))
      .sort((a, b) => Number(b.researchBook?.at || 0) - Number(a.researchBook?.at || 0))[0];
    if (bookSide) {
      merged.params = clone(bookSide.params);
      merged.strategyId = bookSide.strategyId;
      merged.paramsSource = bookSide.paramsSource;
      merged.researchBook = clone(bookSide.researchBook);
      reconcileStaleMeasurement(merged);
    }
    return merged;
  });
}

// Same hash as src/measure.js paramsHash — kept local so this pure module stays
// importable by the browser, Netlify functions, the Base Server and CI.
function deskParamsHash(desk) {
  const params = desk?.params;
  if (!params) return '';
  return `${desk.strategyId}#${Object.keys(params).sort()
    .map((k) => `${k}=${JSON.stringify(params[k])}`).join('&')}`;
}

function reconcileStaleMeasurement(desk) {
  if (!desk) return desk;
  const hasEvidence = !!(desk.metrics || desk.deepProof || desk.oosMetrics);
  if (!hasEvidence) return desk;
  const hash = deskParamsHash(desk);
  const stamp = desk.metricsStamp?.paramsHash;
  const legacyOk = typeof desk.deepProof?.key === 'string'
    && desk.deepProof.key.startsWith(`${desk.strategyId}|${JSON.stringify(desk.params)}|`);
  // Numbers and the proof that backs them must come from the same computation.
  const sameComputation = !(desk.metrics && desk.deepProof?.full)
    || desk.metrics.trades === desk.deepProof.full.trades;
  const current = hash && sameComputation ? (stamp ? stamp === hash : legacyOk) : false;
  if (current) return desk;
  desk.metrics = null;
  desk.oosMetrics = null;
  desk.isMetrics = null;
  desk.deepProof = null;
  desk.metricsStamp = null;
  desk.equity = [];
  desk.proofStale = true;
  desk.staleReason = 'המדדים שנשמרו אינם שייכים לפרמטרים/נכס/טווח הנוכחיים — נדרשת מדידה חדשה';
  // Only a failed proof demotes a bot; clearing numbers never changes its status.
  return desk;
}

function mergeEvents(baseEvents = [], incEvents = []) {
  const map = new Map();
  for (const list of [baseEvents || [], incEvents || []]) {
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      const k = `${e.at || 0}|${e.actor || ''}|${(e.text || '').slice(0, 80)}`;
      if (!map.has(k)) map.set(k, clone(e));
    }
  }
  return [...map.values()]
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 350);
}

function mergeIdeas(baseIdeas = [], incIdeas = []) {
  const map = new Map();
  for (const list of [baseIdeas || [], incIdeas || []]) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const k = item.id || item.title || JSON.stringify(item).slice(0, 80);
      const existing = map.get(k);
      if (!existing || (item.tested && !existing.tested)) {
        map.set(k, clone(item));
      }
    }
  }
  return [...map.values()].slice(0, 150);
}

function mergeKnowledge(baseK = {}, incK = {}) {
  const mergeArr = (a = [], b = []) => {
    const map = new Map();
    for (const item of [...a, ...b]) {
      if (item == null) continue;
      const k = typeof item === 'string' ? item : (item.id || item.title || item.name || JSON.stringify(item).slice(0, 100));
      if (!map.has(k)) map.set(k, clone(item));
    }
    return [...map.values()].slice(-200);
  };
  return {
    strategies: mergeArr(baseK?.strategies, incK?.strategies),
    lessons: mergeArr(baseK?.lessons, incK?.lessons),
    facts: mergeArr(baseK?.facts, incK?.facts),
  };
}

function pickFresherRicher(baseObj, incObj, richnessFn = null) {
  if (!baseObj && !incObj) return null;
  if (!baseObj) return clone(incObj);
  if (!incObj) return clone(baseObj);
  if (richnessFn) {
    const br = richnessFn(baseObj);
    const ir = richnessFn(incObj);
    if (br > 0 && ir === 0) return clone(baseObj);
    if (ir > 0 && br === 0) return clone(incObj);
  }
  const bt = toTs(baseObj.updatedAt || baseObj.at || baseObj.lastAuditAt);
  const it = toTs(incObj.updatedAt || incObj.at || incObj.lastAuditAt);
  return it >= bt ? clone(incObj) : clone(baseObj);
}

export function stateProgressScore(state) {
  if (!state || typeof state !== 'object') return 0;
  const cycles = Number(state.stats?.cycles) || 0;
  const backtests = Number(state.stats?.backtests) || 0;
  const deployments = Number(state.stats?.deployments) || 0;
  const pfScore = portfolioActivityScore(state.paperPortfolio);
  const deskHist = (state.desks || []).reduce((s, d) => s + (d.history?.length || 0) + (d.liveTrades?.length || 0), 0);
  const rev = Number(state.stateRevision) || 0;
  return pfScore * 10 + cycles * 50 + deployments * 100 + deskHist * 40 + Math.min(backtests, 100000) * 0.01 + rev;
}

export function isStateFreshEmpty(state) {
  if (!state || typeof state !== 'object') return true;
  const cycles = Number(state.stats?.cycles) || 0;
  const deployments = Number(state.stats?.deployments) || 0;
  const pfScore = portfolioActivityScore(state.paperPortfolio);
  const deskHist = (state.desks || []).reduce((s, d) => s + (d.history?.length || 0) + (d.liveTrades?.length || 0), 0);
  return cycles === 0 && deployments === 0 && pfScore <= 5 && deskHist === 0;
}

/**
 * Merge settings so a sanitized cloud/state copy (empty API keys) can never erase
 * the real local secrets or the AI key-pool entries stored on the Base Server / PC.
 */
export function mergeSettingsSafe(baseSettings, incSettings, shellIsInc = true) {
  if (!baseSettings && !incSettings) return {};
  if (!baseSettings) return clone(incSettings);
  if (!incSettings) return clone(baseSettings);
  const primary = shellIsInc ? incSettings : baseSettings;
  const secondary = shellIsInc ? baseSettings : incSettings;
  const out = { ...clone(secondary), ...clone(primary) };
  for (const group of ['llm', 'github', 'news', 'binance', 'db']) {
    if (!primary[group] && !secondary[group]) continue;
    const p = primary[group] || {};
    const s = secondary[group] || {};
    const merged = { ...clone(s), ...clone(p) };
    for (const [k, v] of Object.entries(p)) {
      const sv = s[k];
      if ((v === '' || v == null) && sv !== '' && sv != null) merged[k] = clone(sv);
    }
    out[group] = merged;
  }
  if (primary.pool || secondary.pool) {
    const poolP = primary.pool || {};
    const poolS = secondary.pool || {};
    const keyOf = (e) => `${e?.provider || ''}|${e?.baseUrl || ''}|${e?.accountId || ''}|${e?.model || ''}`;
    const map = new Map();
    for (const e of poolP.entries || []) if (e) map.set(keyOf(e), clone(e));
    for (const e of poolS.entries || []) {
      if (!e) continue;
      const k = keyOf(e);
      const cur = map.get(k);
      if (!cur) {
        // Keyless copies of keyed providers are sanitized cloud copies; skip them.
        if (!e.key && !['gateway', 'ollama', 'pollinations', 'webllm', 'server-proxy', 'cloudflare-bridge', 'custom', 'nvidia'].includes(e.provider)) continue;
        map.set(k, clone(e));
        continue;
      }
      if (!cur.key && e.key) cur.key = e.key;
      cur.uses = Math.max(Number(cur.uses) || 0, Number(e.uses) || 0);
      cur.dayCount = Math.max(Number(cur.dayCount) || 0, Number(e.dayCount) || 0);
      if (e.lastOk === true && cur.lastOk !== true) cur.lastOk = true;
      if (Number(e.lastUsedAt) > Number(cur.lastUsedAt || 0)) cur.lastUsedAt = e.lastUsedAt;
      if (Number(e.lastCheckedAt) > Number(cur.lastCheckedAt || 0)) cur.lastCheckedAt = e.lastCheckedAt;
      if (e.lastError && !cur.lastError && e.lastOk === false) cur.lastError = e.lastError;
    }
    out.pool = { ...clone(poolS), ...clone(poolP), entries: [...map.values()] };
  }
  return out;
}

export function mergeFirmStates(base, incoming, { forceReset = false, bumpRevision = false, preferIncoming = false } = {}) {
  if (forceReset && incoming) {
    const out = clone(incoming);
    out.stateRevision = Math.max(Number(base?.stateRevision) || 0, Number(incoming.stateRevision) || 0) + 1;
    out.updatedAt = new Date().toISOString();
    return out;
  }
  if (!base && !incoming) return null;
  if (!base) {
    const out = clone(incoming);
    if (bumpRevision) out.stateRevision = (Number(out.stateRevision) || 0) + 1;
    return out;
  }
  if (!incoming) return clone(base);

  const baseTs = toTs(base.updatedAt) || toTs(base.lastTickAt);
  const incTs = toTs(incoming.updatedAt) || toTs(incoming.lastTickAt);
  const baseRev = Number(base.stateRevision) || 0;
  const incRev = Number(incoming.stateRevision) || 0;

  // Start from whichever shell is fresher, but merge every stateful subsystem non-destructively.
  // preferIncoming: explicit remote-control edit (Cloudflare UI click) adopted by the Base Server.
  const shellIsInc = preferIncoming ? true : incTs >= baseTs;
  const shell = shellIsInc ? clone(incoming) : clone(base);

  // Settings: never let a sanitized cloud copy (empty keys) erase local secrets or the AI pool.
  if (base.settings || incoming.settings) {
    shell.settings = mergeSettingsSafe(base.settings, incoming.settings, shellIsInc);
  }

  // Monotonic stats
  const bs = base.stats || {};
  const is = incoming.stats || {};
  const startedCandidates = [bs.startedAt, is.startedAt].filter((v) => Number.isFinite(Number(v)) && Number(v) > 0).map(Number);
  shell.stats = {
    ...bs,
    ...is,
    cycles: Math.max(Number(bs.cycles) || 0, Number(is.cycles) || 0),
    backtests: Math.max(Number(bs.backtests) || 0, Number(is.backtests) || 0),
    deployments: Math.max(Number(bs.deployments) || 0, Number(is.deployments) || 0),
    scans: Math.max(Number(bs.scans) || 0, Number(is.scans) || 0),
    startedAt: startedCandidates.length ? Math.min(...startedCandidates) : Date.now(),
  };

  // Repair identities on BOTH sides before merging desks: a device still holding
  // legacy ids must not resurrect a renamed desk, duplicate it, or hand another
  // asset's measurements to a desk. Runs on every merge path (browser, Base
  // Server, Netlify functions, cron) — not only at page load.
  try { migrateDeskIdentities(base); } catch (err) { console.warn('[state_merge] base identity migration failed', err); }
  try { migrateDeskIdentities(incoming); } catch (err) { console.warn('[state_merge] incoming identity migration failed', err); }
  shell.desks = mergeDesks(base.desks, incoming.desks);
  try { migrateDeskIdentities(shell); } catch (err) { console.warn('[state_merge] desk identity migration failed', err); }
  // Tombstones: desks pruned on any device must not come back through the union merge
  const deadDeskIds = new Set([...(base.prunedDeskIds || []), ...(incoming.prunedDeskIds || [])]);
  if (deadDeskIds.size) {
    shell.desks = shell.desks.filter((d) => !deadDeskIds.has(d.id));
    shell.prunedDeskIds = [...deadDeskIds].slice(-6000);
  }
  shell.paperPortfolio = mergePaperPortfolios(base.paperPortfolio, incoming.paperPortfolio);
  // The order book is the durable intent → acknowledgement → fill record of the
  // execution engine. A sync must never drop an order that only one side saw.
  const mergeOrderBooks = (a, b) => {
    const map = new Map();
    for (const list of [a, b]) {
      for (const order of Array.isArray(list) ? list : []) {
        if (!order?.clientOrderId) continue;
        const prev = map.get(order.clientOrderId);
        if (!prev || (Number(order.updatedAt) || 0) >= (Number(prev.updatedAt) || 0)) {
          map.set(order.clientOrderId, order);
        }
      }
    }
    return [...map.values()]
      .sort((x, y) => (Number(y.updatedAt) || 0) - (Number(x.updatedAt) || 0))
      .slice(0, 200);
  };
  shell.orderBook = mergeOrderBooks(base.orderBook, incoming.orderBook);
  if (shell.brokerRouter && typeof shell.brokerRouter === 'object') {
    shell.brokerRouter.orderBook = shell.orderBook;
  }
  if (base.portfolioHub || incoming.portfolioHub) {
    shell.portfolioHub = mergePortfolioHubs(base.portfolioHub, incoming.portfolioHub);
  }
  // Consensus + copy portfolios (top10Mirrors) and OKX copy-trading state (invoState) track
  // activations/deactivations only by timestamp. Without this, a cloud pull whose shell is
  // older reset every activated portfolio back to the "הפעל" button seconds after the click.
  if (base.top10Mirrors || incoming.top10Mirrors) {
    const mTs = (m) => {
      const active = Object.values(m?.active || {});
      const latest = active.reduce((mx, e) => Math.max(mx, Number(e?.activatedAt) || 0, Number(e?.lastRebalancedAt) || 0), 0);
      return Math.max(Number(m?.updatedAt) || 0, latest);
    };
    const a = base.top10Mirrors;
    const b = incoming.top10Mirrors;
    if (!a) shell.top10Mirrors = clone(b);
    else if (!b) shell.top10Mirrors = clone(a);
    else {
      const ta = mTs(a);
      const tb = mTs(b);
      if (tb !== ta) shell.top10Mirrors = clone(tb > ta ? b : a);
      else {
        const ca = Object.keys(a?.active || {}).length;
        const cb = Object.keys(b?.active || {}).length;
        shell.top10Mirrors = clone(cb >= ca ? b : a);
      }
    }
  }
  if (base.invoState || incoming.invoState) {
    const invoScore = (s) => {
      const ts = Number(s?.updatedAt) || 0;
      const mirrored = Object.keys(s?.mirrors || {}).length;
      const subs = (s?.activeSubscriptions || []).length;
      return { ts: ts || Number(s?.lastMirrorAt) || 0, rich: mirrored + subs };
    };
    const a = base.invoState;
    const b = incoming.invoState;
    if (!a) shell.invoState = clone(b);
    else if (!b) shell.invoState = clone(a);
    else {
      const sa = invoScore(a);
      const sb = invoScore(b);
      if (sb.ts !== sa.ts) shell.invoState = clone(sb.ts > sa.ts ? b : a);
      else shell.invoState = clone(sb.rich >= sa.rich ? b : a);
    }
  }
  if (base.traderSkillAccount || incoming.traderSkillAccount) {
    const tsScore = (a) => (a.orderHistory?.length || 0) * 10 + (a.positions?.length || 0) * 5 + (a.realizedLog?.length || 0) * 15;
    shell.traderSkillAccount = pickFresherRicher(base.traderSkillAccount, incoming.traderSkillAccount, tsScore);
  }
  if (base.dayTrader || incoming.dayTrader) {
    const dtScore = (a) => (a.trades?.length || 0) * 15 + Object.keys(a.positions || {}).length * 10 + (a.ticketsLog?.length || 0) * 5;
    shell.dayTrader = pickFresherRicher(base.dayTrader, incoming.dayTrader, dtScore);
  }
  // Risk evidence: keep the freshest evaluation snapshot; never drop it when the other side has none.
  if (base.risk || incoming.risk) {
    const riskTs = (r) => Number(r?.checkedAt) || 0;
    if (!base.risk) shell.risk = clone(incoming.risk);
    else if (!incoming.risk) shell.risk = clone(base.risk);
    else shell.risk = clone(riskTs(incoming.risk) >= riskTs(base.risk) ? incoming.risk : base.risk);
  }
  shell.events = mergeEvents(base.events, incoming.events);
  shell.ideas = mergeIdeas(base.ideas, incoming.ideas);
  shell.knowledge = mergeKnowledge(base.knowledge, incoming.knowledge);

  // AI learning memory: lessons, Bayesian brain memory and SQLite brain stats are additive.
  const lessonMap = new Map();
  for (const list of [base.aiLessons || [], incoming.aiLessons || []]) {
    for (const l of list) {
      if (!l || typeof l !== 'object') continue;
      const k = l.id || `${l.deskId || ''}|${l.at || l.createdAt || 0}|${String(l.lessonLearned || l.title || '').slice(0, 80)}`;
      const cur = lessonMap.get(k);
      if (!cur) {
        lessonMap.set(k, clone(l));
      } else {
        const curTs = toTs(cur.at || cur.createdAt) || 0;
        const newTs = toTs(l.at || l.createdAt) || 0;
        if (newTs >= curTs) lessonMap.set(k, clone(l));
      }
    }
  }
  shell.aiLessons = [...lessonMap.values()]
    .sort((a, b) => (toTs(b.at || b.createdAt) || 0) - (toTs(a.at || a.createdAt) || 0))
    .slice(0, 500);
  if (base.aiLearningMetrics || incoming.aiLearningMetrics) {
    const a = base.aiLearningMetrics || {};
    const b = incoming.aiLearningMetrics || {};
    const bFresher = (toTs(b.lastRunAt) || 0) >= (toTs(a.lastRunAt) || 0);
    shell.aiLearningMetrics = {
      ...a,
      ...b,
      totalAnalyzed: Math.max(Number(a.totalAnalyzed) || 0, Number(b.totalAnalyzed) || 0),
      lastRunAt: (toTs(b.lastRunAt) || 0) >= (toTs(a.lastRunAt) || 0) ? (b.lastRunAt ?? a.lastRunAt) : (a.lastRunAt ?? b.lastRunAt),
      activeProvider: bFresher ? (b.activeProvider || a.activeProvider) : (a.activeProvider || b.activeProvider),
    };
  }
  if (base.brainMemory || incoming.brainMemory) {
    const a = base.brainMemory || {};
    const b = incoming.brainMemory || {};
    const bBetter = (Number(b.generation) || 0) > (Number(a.generation) || 0)
      || ((Number(b.generation) || 0) === (Number(a.generation) || 0) && (Number(b.totalObservations) || 0) > (Number(a.totalObservations) || 0));
    shell.brainMemory = clone(bBetter ? b : a);
  }
  if (base.brainDb || incoming.brainDb) {
    const a = base.brainDb || {};
    const b = incoming.brainDb || {};
    const bBetter = (Number(b.experimentsTotal) || 0) > (Number(a.experimentsTotal) || 0)
      || ((Number(b.experimentsTotal) || 0) === (Number(a.experimentsTotal) || 0)
        && (Number(b.lessonsTotal) || 0) >= (Number(a.lessonsTotal) || 0)
        && (Number(b.candlesCached) || 0) >= (Number(a.candlesCached) || 0));
    shell.brainDb = clone(bBetter ? b : a);
  }
  const factoryAt = Math.max(Number(base.deterministicFactoryLastAt) || 0, Number(incoming.deterministicFactoryLastAt) || 0);
  if (factoryAt) shell.deterministicFactoryLastAt = factoryAt;
  if (base.localAi || incoming.localAi) {
    const a = base.localAi || {};
    const b = incoming.localAi || {};
    shell.localAi = clone((Number(b.checkedAt) || 0) >= (Number(a.checkedAt) || 0) ? b : a);
  }

  const ALPHA_SQUAD_IDS = new Set([
    'nostro_iron_vol_eth4h',
    'nostro_btc_st_4h',
    'nostro_nvda_macd_1d',
    'nostro_gann_pro_gld1d',
  ]);
  const VALID_NOSTRO_TFS = new Set(['4h', '1d', '1w']);
  const cleanNostroAccounts = (accts = [], bots = []) => {
    const activeBotIds = new Set([
      ...ALPHA_SQUAD_IDS,
      ...(bots || []).filter((b) => b && b.status !== 'disabled' && b.status !== 'gate-closed').map((b) => b.id),
    ]);
    const bySlot = new Map();
    for (const a of accts) {
      if (!a?.id || !a?.botId) continue;
      if (a.policyDisabled) continue;
      if (a.tf && !VALID_NOSTRO_TFS.has(String(a.tf).toLowerCase())) continue;
      if (!activeBotIds.has(a.botId)) continue;
      const slot = `${a.botId}|${a.firmId || 'ftmo'}|${a.isFreeTrial ? 'trial' : 'std'}`;
      const prev = bySlot.get(slot);
      const aScore = (a.trades?.length || 0) * 100 + (a.openTrade ? 50 : 0) + (a.lastTickAt || 0) / 1e12;
      const pScore = prev ? ((prev.trades?.length || 0) * 100 + (prev.openTrade ? 50 : 0) + (prev.lastTickAt || 0) / 1e12) : -1;
      if (!prev || aScore >= pScore) {
        const copy = clone(a);
        if (!['phase1', 'phase2', 'funded', 'blown'].includes(copy.phase)) copy.phase = copy.breached ? 'blown' : 'phase1';
        bySlot.set(slot, copy);
      }
    }
    return [...bySlot.values()];
  };
  const nostroScore = (n) => {
    if (!n) return 0;
    const activeBots = (n.bots || []).filter((b) => b && b.status !== 'disabled').length;
    const readyBots = (n.bots || []).filter((b) => (b.readyFirms || []).length > 0).length;
    const squadBonus = n.squadProof?.ok ? 400 : 0;
    const booksBonus = (n.books || []).length * 80;
    const cleanAccts = cleanNostroAccounts(n.tradingRoom?.accounts || [], n.bots || []);
    const roomTrades = cleanAccts.reduce((s, a) => s + (a.trades?.length || 0) + (a.openTrade ? 1 : 0), 0);
    return activeBots * 20 + readyBots * 120 + squadBonus + booksBonus + cleanAccts.length * 15 + roomTrades * 100;
  };
  const nostro = pickFresherRicher(base.nostro, incoming.nostro, nostroScore);
  if (nostro) {
    // Preserve squadProof, certified books, and payoutHistory across merges so neither device drops them
    if (!nostro.squadProof?.ok) {
      nostro.squadProof = clone(incoming.nostro?.squadProof?.ok ? incoming.nostro.squadProof : base.nostro?.squadProof) || null;
    }
    if (!nostro.books?.length) {
      const fallbackBooks = incoming.nostro?.books?.length ? incoming.nostro : (base.nostro?.books?.length ? base.nostro : null);
      if (fallbackBooks) {
        nostro.books = clone(fallbackBooks.books);
        nostro.booksMeta = clone(fallbackBooks.booksMeta || null);
      }
    }
    const pMap = new Map();
    for (const p of [...(base.nostro?.payoutHistory || []), ...(incoming.nostro?.payoutHistory || [])]) {
      if (p?.id && !pMap.has(p.id)) pMap.set(p.id, clone(p));
    }
    if (pMap.size) {
      nostro.payoutHistory = [...pMap.values()].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 50);
    }
    // Union ONLY valid active fleet accounts (pruning legacy 1h / deleted-clone / policyDisabled zombies)
    const baseAccts = base.nostro?.tradingRoom?.accounts || [];
    const incAccts = incoming.nostro?.tradingRoom?.accounts || [];
    nostro.tradingRoom = {
      ...(nostro.tradingRoom || {}),
      accounts: cleanNostroAccounts([...baseAccts, ...incAccts], nostro.bots || []),
      lastTickAt: Math.max(base.nostro?.tradingRoom?.lastTickAt || 0, incoming.nostro?.tradingRoom?.lastTickAt || 0) || null,
    };
    shell.nostro = nostro;
  }
  const gann = pickFresherRicher(base.gannLibrary, incoming.gannLibrary, (g) => (g.items?.length || g.entries?.length || g.events?.length || 0));
  if (gann) shell.gannLibrary = gann;
  const gannCfg = pickFresherRicher(base.gannConfig, incoming.gannConfig);
  if (gannCfg) shell.gannConfig = gannCfg;
  // Gann proof gate: one catalogue snapshot, newest build wins. Merging it explicitly keeps
  // the proven levels alive across devices/cron pushes — otherwise a fresher shell without
  // the key would silently close every proven Gann level again.
  if (base.gannGate || incoming.gannGate) {
    const baseGateTs = toTs(base.gannGate?.builtAt);
    const incGateTs = toTs(incoming.gannGate?.builtAt);
    shell.gannGate = clone(incGateTs >= baseGateTs ? (incoming.gannGate || base.gannGate) : base.gannGate);
  }
  // Fleet profitability policy: this is executable state (which bots may trade and with which
  // configuration), so a fresher shell without the key must not silently re-enable every bot.
  if (base.botProfitability || incoming.botProfitability) {
    const baseTs = toTs(base.botProfitability?.builtAt);
    const incTs = toTs(incoming.botProfitability?.builtAt);
    shell.botProfitability = clone(incTs >= baseTs ? (incoming.botProfitability || base.botProfitability) : base.botProfitability);
  }
  // Preserve live daily AI Pool & Free-Token utilization telemetry across devices/cron
  if (base.aiPoolTelemetry || incoming.aiPoolTelemetry) {
    const a = base.aiPoolTelemetry;
    const b = incoming.aiPoolTelemetry;
    if (!a) shell.aiPoolTelemetry = clone(b);
    else if (!b) shell.aiPoolTelemetry = clone(a);
    else if (b.day > a.day) shell.aiPoolTelemetry = clone(b);
    else if (a.day > b.day) shell.aiPoolTelemetry = clone(a);
    else {
      // Same day: keep the side with more recorded calls/tokens (union per-provider peaks)
      const winner = (Number(b.totalCalls) || 0) >= (Number(a.totalCalls) || 0) ? clone(b) : clone(a);
      const other = winner === b ? a : b;
      winner.byProvider = winner.byProvider || {};
      for (const [pk, rec] of Object.entries(other?.byProvider || {})) {
        const cur = winner.byProvider[pk];
        if (!cur || (Number(rec.calls) || 0) > (Number(cur.calls) || 0)) {
          winner.byProvider[pk] = clone(rec);
        }
      }
      shell.aiPoolTelemetry = winner;
    }
  }
  if (base.aiBriefing || incoming.aiBriefing) {
    const atA = Number(base.aiBriefing?.at) || 0;
    const atB = Number(incoming.aiBriefing?.at) || 0;
    shell.aiBriefing = clone(atB >= atA ? (incoming.aiBriefing || base.aiBriefing) : base.aiBriefing);
  }
  const fund = pickFresherRicher(base.fundamentals, incoming.fundamentals, (f) => Object.keys(f.assets || {}).length);
  if (fund) shell.fundamentals = fund;
  const xRes = pickFresherRicher(base.xResearch, incoming.xResearch, (x) => (x.scannedAt || 0) / 1e9 + (x.posts?.length || 0));
  if (xRes) shell.xResearch = xRes;
  const waGann = pickFresherRicher(base.whatsappGann, incoming.whatsappGann, (w) => (w.scannedAt || 0) / 1e9 + (w.insights?.length || 0));
  if (waGann) shell.whatsappGann = waGann;

  // Monotonic Vault merge (קופה צדדית / כספת רווחים שנמשכו)
  if (base.vault || incoming.vault) {
    const bv = base.vault || { balance: 0, totalWithdrawn: 0, withdrawals: [] };
    const iv = incoming.vault || { balance: 0, totalWithdrawn: 0, withdrawals: [] };
    const wMap = new Map();
    for (const w of [...(bv.withdrawals || []), ...(iv.withdrawals || [])]) {
      if (w?.id && !wMap.has(w.id)) wMap.set(w.id, clone(w));
    }
    const mergedWithdrawals = [...wMap.values()].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 100);
    const totalWithdrawn = Math.max(
      Number(bv.totalWithdrawn) || 0,
      Number(iv.totalWithdrawn) || 0,
      mergedWithdrawals.reduce((s, w) => s + (Number(w.amount) || 0), 0)
    );
    shell.vault = {
      balance: Math.max(Number(bv.balance) || 0, Number(iv.balance) || 0, totalWithdrawn),
      totalWithdrawn,
      lastWithdrawalAt: Math.max(toTs(bv.lastWithdrawalAt), toTs(iv.lastWithdrawalAt)) || null,
      withdrawals: mergedWithdrawals,
    };
  }

  const ytScout = pickFresherRicher(base.youtubeScout, incoming.youtubeScout, (y) => (y.scannedAt || 0) / 1e9 + (y.videos?.length || 0) + (y.blueprints?.length || 0) * 2);
  if (ytScout) shell.youtubeScout = ytScout;
  const scout = pickFresherRicher(base.githubScout, incoming.githubScout, (g) => (g.repos?.length || 0));
  if (scout) shell.githubScout = scout;
  const sent = pickFresherRicher(
    base.sentiment,
    incoming.sentiment,
    (s) => (s.headlines?.length || 0) + (s.youtubeVideos?.length || 0) * 2 + (s.arxivPapers?.length || 0) * 2,
  );
  if (sent) shell.sentiment = sent;
  const audit = pickFresherRicher(base.truthAudit, incoming.truthAudit, (a) => (a.checkedAt || 0));
  if (audit) shell.truthAudit = audit;
  shell.budget = pickFresherRicher(base.budget, incoming.budget) || shell.budget || {};

  // Keep richer agent completed counters
  if (Array.isArray(base.agents) && Array.isArray(incoming.agents)) {
    const incById = new Map(incoming.agents.map((a) => [a.id, a]));
    const baseById = new Map(base.agents.map((a) => [a.id, a]));
    const allIds = [...new Set([...base.agents.map((a) => a.id), ...incoming.agents.map((a) => a.id)])];
    shell.agents = allIds.map((id) => {
      const ba = baseById.get(id);
      const ia = incById.get(id);
      if (!ba) return clone(ia);
      if (!ia) return clone(ba);
      const pick = (ia.lastActive || 0) >= (ba.lastActive || 0) ? clone(ia) : clone(ba);
      pick.completed = Math.max(Number(ba.completed) || 0, Number(ia.completed) || 0);
      return pick;
    });
  }

  // Bot Entities ($10k → $100k) + Inner-Brain Lab summary: union by id, freshest copy wins.
  const entityList = [...(base.botEntities || []), ...(incoming.botEntities || [])];
  if (entityList.length) {
    const byId = new Map();
    for (const e of entityList) {
      if (!e?.id) continue;
      const cur = byId.get(e.id);
      const tsNew = toTs(e.updatedAt || e.createdAt) || 0;
      const tsCur = cur ? (toTs(cur.updatedAt || cur.createdAt) || 0) : -1;
      if (!cur || tsNew >= tsCur) byId.set(e.id, clone(e));
    }
    const rank = (e) => (e.status === 'active' ? 0 : e.status === 'graduated' ? 1 : 2);
    shell.botEntities = [...byId.values()]
      .sort((a, b) => (rank(a) - rank(b)) || ((toTs(b.createdAt) || 0) - (toTs(a.createdAt) || 0)))
      .slice(0, 52);
  }
  if (base.innerBrainLab || incoming.innerBrainLab) {
    const a = base.innerBrainLab || {};
    const b = incoming.innerBrainLab || {};
    const ta = toTs(a.lastRunAt) || 0;
    const tb = toTs(b.lastRunAt) || 0;
    shell.innerBrainLab = clone(tb >= ta ? b : a);
  }
  if (base.gannBrain || incoming.gannBrain) {
    const a = base.gannBrain || {};
    const b = incoming.gannBrain || {};
    const ta = toTs(a.updatedAt) || Number(a.lastProofAt) || 0;
    const tb = toTs(b.updatedAt) || Number(b.lastProofAt) || 0;
    shell.gannBrain = clone(tb >= ta ? b : a);
  }
  if (base.copyTraderBrain || incoming.copyTraderBrain) {
    const a = base.copyTraderBrain || {};
    const b = incoming.copyTraderBrain || {};
    const ta = toTs(a.updatedAt) || Number(a.lastRunAt) || 0;
    const tb = toTs(b.updatedAt) || Number(b.lastRunAt) || 0;
    shell.copyTraderBrain = clone(tb >= ta ? b : a);
  }

  const maxRev = Math.max(baseRev, incRev);
  shell.stateRevision = bumpRevision ? maxRev + 1 : maxRev;
  shell.lastTickAt = Math.max(toTs(base.lastTickAt), toTs(incoming.lastTickAt)) || null;
  const maxUpdatedTs = Math.max(baseTs, incTs, Date.now());
  shell.updatedAt = new Date(bumpRevision ? maxUpdatedTs : Math.max(baseTs, incTs) || Date.now()).toISOString();

  return shell;
}

export function remoteHasMoreOrNewerData(local, remote) {
  if (!remote || typeof remote !== 'object') return false;
  if (!local || typeof local !== 'object') return true;
  if (isStateFreshEmpty(local) && !isStateFreshEmpty(remote)) return true;

  const localRev = Number(local.stateRevision) || 0;
  const remoteRev = Number(remote.stateRevision) || 0;
  if (remoteRev > localRev) return true;

  const localTrades = Math.max(
    Number(local.paperPortfolio?.totalTradesCount) || 0,
    local.paperPortfolio?.trades?.length || 0,
  );
  const remoteTrades = Math.max(
    Number(remote.paperPortfolio?.totalTradesCount) || 0,
    remote.paperPortfolio?.trades?.length || 0,
  );
  if (remoteTrades > localTrades) return true;

  const localCycles = Number(local.stats?.cycles) || 0;
  const remoteCycles = Number(remote.stats?.cycles) || 0;
  if (remoteCycles > localCycles) return true;

  const localDeploy = Number(local.stats?.deployments) || 0;
  const remoteDeploy = Number(remote.stats?.deployments) || 0;
  if (remoteDeploy > localDeploy) return true;

  if ((remote.whatsappGann?.scannedAt || 0) > (local.whatsappGann?.scannedAt || 0)) return true;
  if ((remote.youtubeScout?.scannedAt || 0) > (local.youtubeScout?.scannedAt || 0)) return true;
  if ((remote.xResearch?.scannedAt || 0) > (local.xResearch?.scannedAt || 0)) return true;

  if (!local.paperPortfolio && remote.paperPortfolio) return true;
  if (portfolioActivityScore(remote.paperPortfolio) > portfolioActivityScore(local.paperPortfolio)) return true;
  if (!local.portfolioHub && remote.portfolioHub) return true;
  const localBooks = Object.values(local.portfolioHub?.books || {});
  const remoteBooks = Object.values(remote.portfolioHub?.books || {});
  if (remoteBooks.length > localBooks.length) return true;
  const hubScore = (books) => books.reduce((sum, b) => (
    sum
    + (Number(b?.stats?.closed) || 0) * 10
    + (Number(b?.pf?.totalTradesCount) || 0) * 3
    + Object.keys(b?.pf?.positions || {}).length * 5
    + Object.keys(b?.track || {}).length * 5
  ), 0);
  if (hubScore(remoteBooks) > hubScore(localBooks)) return true;
  const localMainUpd = Number(local.portfolioHub?.books?.main_50k?.updatedAt) || 0;
  const remoteMainUpd = Number(remote.portfolioHub?.books?.main_50k?.updatedAt) || 0;
  if (remoteMainUpd > localMainUpd) return true;

  const remoteTs = toTs(remote.updatedAt);
  const localTs = toTs(local.remote?.updatedAt) || toTs(local.updatedAt) || toTs(local.lastTickAt);
  return remoteTs > localTs;
}
