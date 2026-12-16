// Alta Capital — 6-Seat Autonomous Solana Launch Desk + Intel Arc GPU Ollama Cockpit
// Mounted in #/bots as "🛡️ דסק השקות + Intel Arc GPU" and deep-linked from #/overview.
//
// 100% Free Native Implementation (NO paid Grok Bots):
//   - GeckoTerminal + DexScreener + Solana Public RPC via /api/launch-desk
//   - Local Intel Arc GPU via Ollama (src/ollama_arc.js) for zero-cost VET second-opinion
//   - Pure deterministic code RISK exit engine + full 25% Israeli Capital Gains Tax accounting

import { store } from '../store.js';
import { h, pct, num, money, section, tag, notice, toast, timeAgo } from '../ui.js';
import {
  LAUNCH_DESK_FILTERS,
  createInitialDeskState,
  seatScan,
  seatVet,
  seatSize,
  seatFills,
  seatRiskEvaluateCode,
  seatRiskClosePosition,
  seatChiefReport,
} from '../launch_desk_engine.js';
import {
  detectIntelArcOllama,
  callOllamaArc,
  benchmarkIntelArcOllama,
} from '../ollama_arc.js';
import { openConfirmClose } from './close_position.js';

let proofCache = null;
let loadingProof = false;
let proofAttempted = false;
let arcStatus = null;
let arcAttempted = false;
let arcBenchmark = null;
let arcChecking = false;
let arcBenchmarking = false;
let runningCycle = false;
let autoLoopActive = false;
let autoLoopTimer = null;
let lastRiskTelemetry = null;
let lastVetRejects = [];

export async function loadLaunchDeskProof({ force = false } = {}) {
  if (!force && (proofCache || proofAttempted)) return proofCache;
  if (loadingProof) return proofCache;
  loadingProof = true;
  proofAttempted = true;
  try {
    const r = await fetch('./data/research/launch-desk-proof.json', { cache: 'no-store' });
    if (r.ok) proofCache = await r.json();
  } catch {} finally {
    loadingProof = false;
  }
  return proofCache;
}

export function ensureLaunchDeskState(state = store.state) {
  if (!state.launchDesk || typeof state.launchDesk !== 'object') {
    state.launchDesk = {
      ...createInitialDeskState(1000),
      useOllamaVet: true,
      ollamaModel: null,
    };
  }
  if (!state.launchDesk.seatHealth) {
    Object.assign(state.launchDesk, createInitialDeskState(1000));
  }
  return state.launchDesk;
}

async function refreshArcStatus(ui, { silentStart = false } = {}) {
  if (arcChecking) return;
  arcChecking = true;
  arcAttempted = true;
  if (!silentStart) ui?.rerender?.();
  try {
    arcStatus = await detectIntelArcOllama();
    const d = ensureLaunchDeskState(store.state);
    if (arcStatus?.preferredModel && !d.ollamaModel) {
      d.ollamaModel = arcStatus.preferredModel;
      store.save(true);
    }
  } catch {
    arcStatus = { online: false, models: [] };
  } finally {
    arcChecking = false;
    setTimeout(() => ui?.rerender?.(), 0);
  }
}

async function runArcBenchmark(ui) {
  if (arcBenchmarking) return;
  arcBenchmarking = true;
  ui?.rerender?.();
  try {
    const d = ensureLaunchDeskState(store.state);
    const res = await benchmarkIntelArcOllama(d.ollamaModel || arcStatus?.preferredModel || null);
    arcBenchmark = res;
    if (res.ok) {
      arcStatus = await detectIntelArcOllama();
      toast(`⚡ Intel Arc Ollama: ${res.model} · ${res.tokPerSec} tok/s · GPU Offload ${res.gpuOffloadPct}%`, 'ok');
    } else {
      toast(res.error || 'Ollama לא נמצא על המחשב המקומי', 'bad');
    }
  } finally {
    arcBenchmarking = false;
    ui?.rerender?.();
  }
}

async function runOneLaunchDeskCycle(ui) {
  if (runningCycle) return;
  runningCycle = true;
  ui?.rerender?.();
  const d = ensureLaunchDeskState(store.state);
  const nowMs = Date.now();
  d.stats.cycles = (d.stats.cycles || 0) + 1;

  try {
    // STEP A: If a position is open, ONLY RISK runs (One-Position-At-A-Time Lock! SCAN stays paused!)
    if (d.position) {
      const r = await fetch(`/api/launch-desk?action=risk&mint=${encodeURIComponent(d.position.contract)}`, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      const decision = seatRiskEvaluateCode(d.position, j?.pair || null, nowMs, LAUNCH_DESK_FILTERS);
      d.heartbeat = nowMs;
      lastRiskTelemetry = decision.telemetry;
      if (decision.shouldClose) {
        const closed = seatRiskClosePosition(d, j?.pair || null, decision, nowMs, LAUNCH_DESK_FILTERS);
        toast(`🛡️ RISK סגר פוזיציה (${closed.rule}): ${closed.ticker} · נטו אחרי מס ישראל: ${closed.afterTaxPnlUsd >= 0 ? '+' : ''}$${closed.afterTaxPnlUsd}`, closed.afterTaxPnlUsd >= 0 ? 'ok' : 'info');
      } else {
        d.seatHealth.RISK = {
          ok: true,
          lastAt: nowMs,
          note: `מחזיק ${d.position.ticker} (${decision.telemetry?.unrealizedPct >= 0 ? '+' : ''}${decision.telemetry?.unrealizedPct}% · VolRatio ${decision.telemetry?.volRatio})`,
        };
        toast(`🛡️ RISK בדק ${d.position.ticker}: ממשיך להחזיק (VolRatio ${decision.telemetry?.volRatio} ≥ 0.20)`, 'info');
      }
      store.save(true);
      return;
    }

    // STEP B: SCAN — Pull real Solana pools + DexScreener trades
    const scanResp = await fetch('/api/launch-desk?action=scan', { cache: 'no-store' });
    const scanJson = await scanResp.json().catch(() => ({}));
    if (!scanResp.ok || !scanJson.ok) {
      toast(scanJson.error || `שגיאת SCAN (HTTP ${scanResp.status})`, 'bad');
      return;
    }

    const scanRes = seatScan(scanJson.pools || [], scanJson.dexByMint || {}, d, nowMs, LAUNCH_DESK_FILTERS);
    d.heartbeat = nowMs;

    if (!scanRes.candidates.length) {
      d.journal.unshift({
        at: nowMs,
        seat: 'CHIEF',
        action: 'NO_TRADE',
        text: `סבב #${d.stats.cycles} הסתיים ללא קנייה (נסרקו ${scanJson.totalPools} בריכות · 0 עברו את מסנני SCAN). אפס עסקאות זו גם תוצאה טובה.`,
      });
      if (d.journal.length > 120) d.journal.length = 120;
      store.save(true);
      toast(`SCAN סרק ${scanJson.totalPools} בריכות סולאנה — 0 עברו את המסננים הקשיחים (טוב! לא נכנסים לרעש).`, 'info');
      return;
    }

    // STEP C: VET — Pull max 3 dossiers (GeckoTerminal + Solana RPC)
    const top3Mints = scanRes.candidates.slice(0, 3).map((c) => c.contract);
    const dosResp = await fetch(`/api/launch-desk?action=dossier&mints=${encodeURIComponent(top3Mints.join(','))}`, { cache: 'no-store' });
    const dosJson = await dosResp.json().catch(() => ({}));

    // Optional Intel Arc Ollama VET Narrative Audit (only if online + enabled; can NEVER override a factual kill!)
    const ollamaVetFn = (d.useOllamaVet && arcStatus?.online)
      ? async (cand, dossier) => {
          const res = await callOllamaArc({
            model: d.ollamaModel || arcStatus.preferredModel,
            temperature: 0.1,
            maxTokens: 120,
            system: 'You are VET on a Solana launch desk. Return strictly JSON: {"verdict":"PASS"|"PASS_PARTIAL"|"REJECT","reason":"short Hebrew or English reason"}. Never override risk facts; reject obvious rugs/clones.',
            prompt: JSON.stringify({
              ticker: cand.ticker,
              ageMin: cand.ageMinutes,
              liqUsd: cand.liquidityUsd,
              vol24h: cand.volumeH24,
              buysH1: cand.buysH1,
              sellsH1: cand.sellsH1,
              changeH1Pct: cand.priceChangeH1,
              topWalletPct: dossier.topWalletPct,
              top10Pct: dossier.top10Pct,
              holders: dossier.holdersCount,
            }),
          });
          if (!res.ok) return null;
          const m = res.text.match(/\{[\s\S]*\}/);
          if (!m) return null;
          try {
            const parsed = JSON.parse(m[0]);
            return { ok: true, model: res.model, tokPerSec: res.tokPerSec, verdict: parsed.verdict, reason: parsed.reason || '' };
          } catch {
            return null;
          }
        }
      : null;

    const vetRes = await seatVet(scanRes.candidates, dosJson?.dossiers || {}, d, {
      nowMs,
      filters: LAUNCH_DESK_FILTERS,
      ollamaVetFn,
    });
    lastVetRejects = vetRes.rejected || [];

    if (!vetRes.vetted.length) {
      d.journal.unshift({
        at: nowMs,
        seat: 'VET',
        action: 'ALL_KILLED',
        text: `סבב #${d.stats.cycles}: VET הרג את כל ${top3Mints.length} המועמדים (${vetRes.rejected.map((r) => `${r.ticker}: ${r.reason}`).join(' | ')})`,
      });
      if (d.journal.length > 120) d.journal.length = 120;
      store.save(true);
      toast(`VET בדק ${top3Mints.length} מועמדים והרג את כולם (הגנה מעולה נגד Rugs!).`, 'info');
      return;
    }

    // STEP D: SIZE + STEP E: FILLS (in safe Shadow mode by default)
    const ticket = seatSize(vetRes.vetted, d, nowMs, LAUNCH_DESK_FILTERS);
    if (ticket && ticket.dollars > 0) {
      const fill = seatFills(ticket, d, nowMs, LAUNCH_DESK_FILTERS);
      if (fill.ok) {
        toast(`🚀 [SHADOW] FILLS פתח פוזיציה: ${ticket.ticker} ב-$${ticket.dollars} (${ticket.percentOfBank}% מהבנק) — RISK עבר לניטור אוטומטי!`, 'ok');
      } else {
        toast(`FILLS סירב (${fill.reason}): ${fill.message || ''}`, 'info');
      }
    } else if (ticket) {
      toast(ticket.why, 'info');
    }
    store.save(true);
  } catch (err) {
    toast(`שגיאה בסבב דסק 6 המושבים: ${err.message}`, 'bad');
  } finally {
    runningCycle = false;
    ui?.rerender?.();
  }
}

function toggleAutoLoop(ui) {
  autoLoopActive = !autoLoopActive;
  if (autoLoopActive) {
    if (autoLoopTimer) clearInterval(autoLoopTimer);
    autoLoopTimer = setInterval(() => {
      if (!autoLoopActive) return;
      if (!window.location.hash.includes('bots')) return;
      runOneLaunchDeskCycle(ui);
    }, 60000);
    runOneLaunchDeskCycle(ui);
    toast('🔄 לולאת דסק 6 המושבים בצל (Shadow) הופעלה — רצה כל 60 שניות', 'ok');
  } else {
    if (autoLoopTimer) { clearInterval(autoLoopTimer); autoLoopTimer = null; }
    toast('⏸️ לולאת דסק 6 המושבים הושהתה', 'info');
  }
  ui?.rerender?.();
}

function miniKpi(label, value, cls = '') {
  return h('div', { class: 'metric' },
    h('span', { text: label }),
    h('b', { class: `mono ${cls}`, dir: 'ltr', text: String(value) }),
  );
}

export function renderLaunchDeskSection(ui, onOpenSolanaBroker) {
  const d = ensureLaunchDeskState(store.state);
  if (!proofCache && !loadingProof && !proofAttempted) {
    loadLaunchDeskProof().then((pData) => { if (pData) ui?.rerender?.(); });
  }
  if (!arcStatus && !arcChecking && !arcAttempted) {
    refreshArcStatus(ui, { silentStart: true });
  }

  const chief = seatChiefReport(d, Date.now());
  const activeBench = Object.values(d.bench || {}).filter((b) => b.until > Date.now()).slice(0, 12);

  // --- CARD 1: Intel Arc GPU + Ollama Local Compute Accelerator ---
  const arcCard = section(
    '⚡ מאיץ GPU מקומי — Intel Arc + Ollama (אפס עלות · 24/7 על המחשב שלך)',
    'מנצל ישירות את כרטיס ה-Intel Arc GPU שלך דרך Ollama (Vulkan / Flash Attention / Q8 KV Cache) להרצת 6 מושבי הדסק, צוות ה-ATSA והמוח הפנימי בחינם ללא Grok Bots וללא מפתחות ענן.',
    h('div', { class: 'stack', style: { gap: '10px' } },
      h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          arcStatus?.online
            ? tag(arcStatus.isArcAccelerated ? `🟢 Intel Arc GPU פעיל (${arcStatus.gpuOffloadPct || 100}% Offload)` : '🟡 Ollama מחובר (הפעל Vulkan ל-GPU)', arcStatus.isArcAccelerated ? 'live' : 'opt')
            : tag('⚪ Ollama לא זוהה מהדפדפן (עובד בחיבור מקומי npm start)', ''),
          arcStatus?.vramGB > 0 ? tag(`VRAM בשימוש: ${arcStatus.vramGB} GB`, 'green') : null,
          arcBenchmark?.ok ? tag(`⚡ מהירות מדודה: ${arcBenchmark.tokPerSec} tok/s`, 'live') : null,
        ),
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          arcStatus?.models?.length ? h('select', {
            style: { minWidth: '155px' },
            onchange: (e) => { d.ollamaModel = e.target.value; store.save(true); ui.rerender(); },
          }, arcStatus.models.map((m) => h('option', {
            value: m.model,
            selected: m.model === (d.ollamaModel || arcStatus.preferredModel),
          }, `${m.model}${m.sizeGB ? ` (${m.sizeGB}GB)` : ''}`))) : null,
          h('button', {
            class: 'btn btn-sm',
            disabled: arcChecking,
            onclick: () => refreshArcStatus(ui),
          }, arcChecking ? 'בודק…' : '🔄 סרוק Ollama / Intel Arc'),
          h('button', {
            class: 'btn btn-primary btn-sm',
            disabled: arcBenchmarking,
            onclick: () => runArcBenchmark(ui),
          }, arcBenchmarking ? '⏳ מודד GPU…' : '⚡ הרץ בנצ׳מרק Intel Arc'),
          h('button', {
            class: 'btn btn-ghost btn-sm',
            onclick: () => {
              const cmd = 'npm run setup:intel-arc:win';
              navigator.clipboard?.writeText(cmd).then(() => toast(`הועתק: ${cmd} — הרץ ב-PowerShell על המחשב שלך!`, 'ok')).catch(() => toast(cmd, 'info'));
            },
          }, '📋 פקודת האצת Intel Arc (Windows)'),
        ),
      ),
      h('div', { class: 'row wrap', style: { gap: '12px', alignItems: 'center' } },
        h('label', { class: 'row tiny muted', style: { gap: '5px', cursor: 'pointer', alignItems: 'center' } },
          h('input', {
            type: 'checkbox',
            checked: !!d.useOllamaVet,
            onchange: (e) => { d.useOllamaVet = !!e.target.checked; store.save(true); ui.rerender(); },
          }),
          h('span', { text: '🧠 שלב את Intel Arc Ollama לביקורת שנייה במושב VET (יכול רק להחמיר / לפסול — לעולם אינו עוקף עובדות קוד)' }),
        ),
        h('span', { class: 'tiny muted', dir: 'ltr', text: 'Env: OLLAMA_VULKAN=1 · OLLAMA_INTEL_GPU=1 · OLLAMA_NUM_PARALLEL=4 · OLLAMA_KEEP_ALIVE=15m' }),
      ),
    ),
  );

  // --- CARD 2: 6-Seat Autonomous Launch Desk (CHIEF -> SCAN -> VET -> SIZE -> FILLS -> RISK) ---
  const seatsMeta = [
    { key: 'CHIEF', icon: '👔', role: 'פיקוח ודיווח · לא סוחר' },
    { key: 'SCAN', icon: '📡', role: 'איתור השקות (חינם)' },
    { key: 'VET', icon: '🔪', role: 'הורג 95% מהמועמדים' },
    { key: 'SIZE', icon: '📐', role: 'קלי ≤6% בנק / ≤2% בריכה' },
    { key: 'FILLS', icon: '⚡', role: 'ביצוע + רצפת עמלה' },
    { key: 'RISK', icon: '🛡️', role: 'קוד בלבד! יציאה <60 שנ׳' },
  ];

  const deskCard = section(
    '🛡️ דסק השקות אוטונומי 6-מושבים (ללא Grok Bots · API חינמיים · כולל מס ישראל 25%)',
    'הפרדת סמכויות מוחלטת: מושב אחד מאתר, אחד הורג, אחד מתמחר גודל, אחד קונה, ואחד מוכר בקוד דטרמיניסטי בלבד (אף מודל AI ואף אדם לא יכול לשכנע את RISK להחזיק מטבע מת).',
    h('div', { class: 'stack', style: { gap: '12px' } },
      // Controls & Watchdog Status
      h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          tag(d.mode === 'shadow' ? '🧪 מצב Shadow (צל בטוח)' : '🔴 Buy-Only Live', d.mode === 'shadow' ? 'opt' : 'paused'),
          tag(d.position ? `🔒 נעול על פוזיציה: ${d.position.ticker}` : '🔓 פנוי לסריקה (One-Position Lock)', d.position ? 'live' : ''),
          tag(chief.riskWatchdogOk ? `💚 RISK Heartbeat: ${chief.heartbeatAgeMin} דק׳` : `🚨 RISK דומם (${chief.heartbeatAgeMin} דק׳)!`, chief.riskWatchdogOk ? 'live' : 'paused'),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px' } },
          h('button', {
            class: 'btn btn-primary btn-sm',
            disabled: runningCycle,
            onclick: () => runOneLaunchDeskCycle(ui),
          }, runningCycle ? '⏳ מריץ סבב חי…' : (d.position ? '🛡️ הרץ בדיקת RISK חיה' : '▶ הרץ סבב SCAN→VET→SIZE חי')),
          h('button', {
            class: autoLoopActive ? 'btn btn-danger btn-sm' : 'btn btn-sm',
            onclick: () => toggleAutoLoop(ui),
          }, autoLoopActive ? '⏹ עצור לולאת צל (60 שנ׳)' : '🔄 הפעל לולאת צל 24/7'),
          h('button', {
            class: 'btn btn-ghost btn-sm',
            onclick: () => typeof onOpenSolanaBroker === 'function' && onOpenSolanaBroker('solana_dex_fomo'),
          }, '🔌 חבר ארנק Buy-Only (ללא משיכות)'),
          h('button', {
            class: 'btn btn-ghost btn-sm',
            onclick: () => {
              const keepModel = d.ollamaModel;
              const keepUse = d.useOllamaVet;
              Object.assign(d, createInitialDeskState(1000), { ollamaModel: keepModel, useOllamaVet: keepUse });
              lastRiskTelemetry = null;
              lastVetRejects = [];
              store.save(true);
              toast('דסק 6 המושבים אופס ל-$1,000 (Shadow).', 'info');
              ui.rerender();
            },
          }, '🗑️ אפס צל'),
        ),
      ),

      chief.alert ? notice(chief.alert, 'bad') : null,

      // 6-Seat Pipeline Cards
      h('div', { class: 'grid cols-3', style: { gap: '8px' } },
        ...seatsMeta.map((s) => {
          const sh = d.seatHealth?.[s.key] || {};
          return h('div', {
            style: {
              padding: '8px',
              borderRadius: '8px',
              background: s.key === 'RISK' ? 'rgba(239,68,68,0.09)' : 'rgba(15,23,42,0.72)',
              border: `1px solid ${s.key === 'RISK' ? 'rgba(248,113,113,0.45)' : 'rgba(148,163,184,0.2)'}`,
            },
          },
            h('div', { style: { fontWeight: 700, fontSize: '12px' }, text: `${s.icon} ${s.key}` }),
            h('div', { class: 'tiny muted', style: { fontSize: '10.5px' }, text: s.role }),
            h('div', { class: 'tiny', style: { marginTop: '4px', color: '#cbd5e1', fontSize: '10.8px' }, text: sh.note || 'מוכן' }),
          );
        }),
      ),

      // Open Position Live RISK Deterministic Monitor (if open)
      d.position ? h('div', {
        style: {
          padding: '12px',
          borderRadius: '10px',
          background: 'rgba(16,185,129,0.09)',
          border: '1px solid rgba(52,211,153,0.5)',
        },
      },
        h('div', { class: 'row between wrap', style: { marginBottom: '6px', alignItems: 'center' } },
          h('strong', { style: { fontSize: '13.5px', color: '#34d399' }, text: `🔒 פוזיציה פתוחה (${d.position.mode.toUpperCase()}): ${d.position.ticker} · מושקע $${d.position.filledUsd}` }),
          h('div', { class: 'row', style: { gap: '6px', alignItems: 'center', flexWrap: 'wrap' } },
            h('span', { class: 'tiny mono muted', dir: 'ltr', text: d.position.contract }),
            h('button', {
              class: 'btn btn-sm btn-danger',
              onclick: () => openConfirmClose({
                title: `סגירת פוזיציה · ${d.position.ticker}`,
                text: `לסגור ידנית את הפוזיציה ${d.position.ticker} (${d.position.mode.toUpperCase()}) בסך $${d.position.filledUsd}?`,
                detail: 'הסגירה תבוצע במחיר השוק הנוכחי של הפוזיציה, כולל החלקה, עמלות ומס ישראל 25% לפי כללי הדסק.',
                onConfirm: async () => {
                  const live = ensureLaunchDeskState(store.state);
                  if (!live.position) return { ok: false, error: 'אין פוזיציה פתוחה' };
                  const resp = await fetch(`/api/launch-desk?action=risk&mint=${encodeURIComponent(live.position.contract)}`, { cache: 'no-store' });
                  const json = await resp.json().catch(() => ({}));
                  const closed = seatRiskClosePosition(live, json?.pair || null, {
                    shouldClose: true,
                    rule: 'MANUAL',
                    reason: 'סגירה ידנית על ידי המשתמש',
                  }, Date.now(), LAUNCH_DESK_FILTERS);
                  if (!closed) return { ok: false, error: 'הסגירה נכשלה — נסה שוב' };
                  store.save(true);
                  toast(`🛡️ נסגרה פוזיציה ידנית (${closed.ticker}) · נטו אחרי מס ישראל: ${closed.afterTaxPnlUsd >= 0 ? '+' : ''}$${closed.afterTaxPnlUsd}`, 'ok');
                  return { ok: true };
                },
                ui,
              }),
            }, 'סגור פוזיציה'),
          ),
        ),
        h('div', { class: 'grid cols-4', style: { gap: '6px' } },
          miniKpi('מחיר כניסה → נוכחי', lastRiskTelemetry ? `$${d.position.entryPrice.toPrecision(4)} → $${lastRiskTelemetry.priceUsd.toPrecision(4)} (${lastRiskTelemetry.unrealizedPct >= 0 ? '+' : ''}${lastRiskTelemetry.unrealizedPct}%)` : `$${d.position.entryPrice.toPrecision(4)}`),
          miniKpi('יחס מחזור 6ש׳ (סף 0.20)', lastRiskTelemetry ? `${lastRiskTelemetry.volRatio} (Kill < 0.20)` : 'ממתין לבדיקה', lastRiskTelemetry && lastRiskTelemetry.volRatio < 0.35 ? 'red' : 'green'),
          miniKpi('שמירת נזילות (סף 60%)', lastRiskTelemetry ? `${Math.round(lastRiskTelemetry.liqRatio * 100)}%` : '100%'),
          miniKpi('Hard Stop (-35%)', `$${(d.position.entryPrice * LAUNCH_DESK_FILTERS.hardStopRatio).toPrecision(4)}`),
        ),
      ) : null,

      // Israeli Tax & Fees Real-World Accounting Strip (CHIEF Verified)
      h('div', { class: 'grid cols-5', style: { gap: '8px' } },
        miniKpi('הון נטו אחרי מס ישראל', money(chief.netAfterTaxEquityUsd), chief.netAfterTaxPnlUsd >= 0 ? 'green' : 'red'),
        miniKpi('PnL נטו אחרי מס 25%', `${chief.netAfterTaxPnlUsd >= 0 ? '+' : ''}${money(chief.netAfterTaxPnlUsd)} (${pct(chief.netAfterTaxPct)})`, chief.netAfterTaxPnlUsd >= 0 ? 'green' : 'red'),
        miniKpi('עמלות DEX + סליפג׳', `-${money(chief.totalFeesAndSlipUsd)}`, 'red'),
        miniKpi('רזרבת מס רווחי הון (25%)', money(chief.taxReserveIsrael25Usd)),
        miniKpi('עסקאות / WR / ברשימת Bench', `${chief.tradesClosed} (${chief.winRatePct}%) · ${chief.activeBenchCount} Bench`),
      ),

      // Filter Table Summary + Recent VET Kills & Candidates
      h('div', { class: 'grid cols-2', style: { gap: '10px' } },
        // Left: Live Ranked Candidates & VET Kills
        h('div', { class: 'table-wrap' },
          h('strong', { style: { fontSize: '12.5px', display: 'block', marginBottom: '4px' }, text: `📡 מועמדי SCAN אחרונים (${d.candidates?.length || 0}) ודחיות VET (${lastVetRejects.length})` }),
          (d.candidates?.length || 0) > 0 ? h('table', {},
            h('thead', {}, h('tr', {},
              h('th', { text: 'מטבע (גיל)' }),
              h('th', { class: 'num', text: 'נזילות / Vol 24h' }),
              h('th', { class: 'num', text: 'קניות/מכירות 1h' }),
              h('th', { class: 'num', text: 'דירוג' }),
            )),
            h('tbody', {}, d.candidates.slice(0, 5).map((c) => h('tr', {},
              h('td', { class: 'small', text: `${c.ticker} (${Math.round(c.ageMinutes)}m)` }),
              h('td', { class: 'num mono tiny', dir: 'ltr', text: `$${num(c.liquidityUsd, 0)} / $${num(c.volumeH24, 0)}` }),
              h('td', { class: 'num mono tiny', dir: 'ltr', text: `${c.buysH1}/${c.sellsH1}` }),
              h('td', { class: 'num mono green', text: String(c.rankScore) }),
            ))),
          ) : h('div', { class: 'tiny muted', text: 'לחץ "▶ הרץ סבב SCAN→VET→SIZE חי" כדי לסרוק השקות סולאנה בזמן אמת מ-GeckoTerminal + DexScreener + Solana RPC.' }),
          lastVetRejects.length ? h('div', { style: { marginTop: '6px' } },
            ...lastVetRejects.map((r) => h('div', { class: 'tiny red', text: `🔪 VET הרג את ${r.ticker}: ${r.reason} (Bench: ${r.benchKey})` })),
          ) : null,
        ),

        // Right: CHIEF Verified Journal
        h('div', { style: { maxHeight: '220px', overflowY: 'auto', padding: '8px 10px', borderRadius: '8px', background: 'rgba(15,23,42,0.7)', border: '1px solid rgba(148,163,184,0.16)' } },
          h('strong', { style: { fontSize: '12.5px', display: 'block', marginBottom: '6px' }, text: `🧾 יומן CHIEF מאומת (${d.journal?.length || 0} רשומות · אפס המצאות)` }),
          d.journal?.length
            ? d.journal.slice(0, 10).map((j) => h('div', { class: 'tiny', style: { marginBottom: '5px', paddingBottom: '4px', borderBottom: '1px solid rgba(255,255,255,0.06)' } },
                h('span', { class: 'mono muted', style: { marginInlineEnd: '6px' }, text: `[${j.seat}] ${timeAgo(j.at)}` }),
                h('span', { text: j.text }),
              ))
            : h('div', { class: 'tiny muted', text: 'אין רשומות עדיין. כל סריקה, דחייה, כניסה וסגירה נרשמת אוטומטית ביומן.' }),
        ),
      ),

      // Compact Filter Table Reference
      h('div', { class: 'tiny muted', style: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(255,255,255,0.025)' } },
        '📋 מסנני הדסק הקשיחים: גיל 10 דק׳–48 ש׳ · נזילות ≥$15k · מחזור 24h ≥$50k · שווי שוק $80k–$6M · 200+ עסקאות · 100+ מחזיקים · ארנק מוביל ≤5% · טופ 10 ≤55% · Mint/Freeze = null · תקרת גודל 6% בנק / 2% בריכה · יציאת RISK בקוד: יחס מחזור 6ש׳ < 0.20 או משיכת נזילות >40% או Hard Stop -35%.',
      ),
    ),
  );

  // --- CARD 3: Real-Market Empirical Proof with Israeli Fees & 25% CGT ---
  const proof = proofCache;
  let proofCard = null;
  if (proof?.comparison) {
    const rows = [
      ['naive_hold', '1. בוט בודד תמים (ללא VET, ללא קוד RISK)'],
      ['six_seat_desk', '2. דסק 6 מושבים מלא (SCAN + VET + SIZE 6% + קוד RISK)'],
      ['stress_2x', '3. דסק 6 מושבים בעומס ×2 עמלות וסליפג׳'],
    ];
    proofCard = section(
      '🔬 הוכחת מציאות על השקות סולאנה אמיתיות — נטו אחרי עמלות ומס רווחי הון 25% בישראל',
      `נבדק על ${proof.dataMeta.poolsEvaluated} בריכות סולאנה אמיתיות (${proof.dataMeta.totalBars5m} נרות 5 דקות אמיתיים מ-GeckoTerminal + בדיקת Solana RPC · VET הרג ${proof.dataMeta.vetKilledCount}/${proof.dataMeta.poolsEvaluated} בריכות מסוכנות).`,
      h('div', { class: 'stack', style: { gap: '10px' } },
        notice(
          `${proof.honestVerdict.summaryHebrew} · סטטוס מוכנות: ${proof.honestVerdict.recommendedStage}`,
          proof.honestVerdict.positiveAfterIsraelTax ? 'green' : 'amber',
        ),
        h('div', { class: 'table-wrap' },
          h('table', {},
            h('thead', {}, h('tr', {},
              h('th', { text: 'מסלול השוואה (בנק התחלתי $1,000)' }),
              h('th', { class: 'num', text: 'עסקאות / WR' }),
              h('th', { class: 'num', text: 'מנצח מול מפסיד (אסימטריה)' }),
              h('th', { class: 'num', text: 'PF' }),
              h('th', { class: 'num', text: 'ברוטו ($)' }),
              h('th', { class: 'num', text: 'עמלות+סליפג׳' }),
              h('th', { class: 'num', text: 'מס ישראל 25%' }),
              h('th', { class: 'num', text: 'נטו בכיס (% / $)' }),
              h('th', { class: 'num', text: 'Max DD' }),
            )),
            h('tbody', {}, rows.map(([k, lbl]) => {
              const r = proof.comparison[k];
              if (!r) return null;
              return h('tr', { style: k === 'six_seat_desk' ? { background: 'rgba(16,185,129,0.08)' } : {} },
                h('td', { style: { fontWeight: k === 'six_seat_desk' ? 700 : 500 }, text: lbl }),
                h('td', { class: 'num mono', text: `${r.tradesCount} (${r.winRatePct}%)` }),
                h('td', { class: 'num mono tiny', dir: 'ltr', text: `+${r.avgWinPct}% / -${r.avgLossPct}% (${r.asymmetryRatio}x)` }),
                h('td', { class: 'num mono ' + (r.profitFactor >= 1.2 ? 'green' : 'red'), text: String(r.profitFactor) }),
                h('td', { class: 'num mono ' + (r.grossPnlUsd >= 0 ? 'green' : 'red'), text: money(r.grossPnlUsd) }),
                h('td', { class: 'num mono red', text: `-${money(r.totalFeesAndSlipUsd)}` }),
                h('td', { class: 'num mono', text: `-${money(r.israeliTax25Usd)}` }),
                h('td', { class: 'num mono ' + (r.afterTaxNetPnlUsd >= 0 ? 'green' : 'red'), text: `${pct(r.afterTaxReturnPct)} (${money(r.afterTaxNetPnlUsd)})` }),
                h('td', { class: 'num mono ' + (r.maxDrawdownPct <= 10 ? 'green' : 'red'), text: `${r.maxDrawdownPct}%` }),
              );
            }).filter(Boolean)),
          ),
        ),
        h('div', { class: 'tiny muted', text: proof.israelTaxAndFeesModel.noteHebrew }),
      ),
    );
  }

  return [arcCard, deskCard, proofCard].filter(Boolean);
}
