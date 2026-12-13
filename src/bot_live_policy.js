// Live policy for the bot fleet: turns the profitability report into runtime behaviour.
//
// The report (`data/research/bot-profitability.json`, mirrored to `state.botProfitability`)
// decides for every bot one of three live statuses:
//   • active-tuned — the tuned configuration was profitable out-of-sample; the fleet must run
//                    exactly that configuration (strategy params + level usage + filters).
//   • disabled     — measured and not profitable out-of-sample; the bot must not produce trades.
//   • info-only    — no decisive out-of-sample sample; the bot keeps its baseline config and is
//                    never reported as profitable.
//
// This module is pure (no node APIs) so the browser screens read the same policy the server
// enforces.

export const LIVE_STATUS = Object.freeze({
  ACTIVE_TUNED: 'active-tuned',
  DISABLED: 'disabled',
  INFO_ONLY: 'info-only',
  UNMEASURED: 'unmeasured',
});

export const LIVE_STATUS_LABEL = Object.freeze({
  'active-tuned': '✅ פעיל-מכוונן',
  disabled: '⛔ מושבת',
  'info-only': 'ℹ️ מידע בלבד',
  unmeasured: '❔ לא נמדד',
});

/** The per-bot mirror written by the profitability report. */
export function botProfitabilityMirror(state) {
  return state?.botProfitability?.bots || null;
}

function normaliseStatus(rec) {
  const status = String(rec?.liveStatus || '').trim();
  if (status === LIVE_STATUS.ACTIVE_TUNED || status === LIVE_STATUS.DISABLED || status === LIVE_STATUS.INFO_ONLY) return status;
  // Backward compatibility with the first report generation (before walk-forward existed):
  // a bot whose tuned/own-frame result was not profitable was already declared not-profitable.
  const legacy = String(rec?.gateStatus || '');
  if (rec?.profitable === true) return LIVE_STATUS.ACTIVE_TUNED;
  if (legacy === 'blocked' || legacy === 'not-profitable' || legacy === 'not-improved') return LIVE_STATUS.DISABLED;
  if (rec?.profitable === false) return LIVE_STATUS.DISABLED;
  return LIVE_STATUS.INFO_ONLY;
}

/**
 * A bot's own measurement, when the profitability report has no row for it.
 * A nostro bot or a desk carries its own metrics, benchmark and execution model,
 * so "not in the report" must not mean "never measured". It means "use its own
 * evidence" — and block it when that evidence is missing or negative.
 */
function evidencePolicy(state, botId) {
  const nostroBot = (state?.nostro?.bots || []).find((b) => b.id === botId) || null;
  const desk = nostroBot ? null : (state?.desks || []).find((d) => d.id === botId) || null;
  const bot = nostroBot || desk;
  if (!bot) return null;
  const metrics = bot.metrics || bot.deepProof?.full || null;
  if (!metrics || !(Number(metrics.trades) >= 5)) return null;
  // Only evidence from the strict engine counts. A desk measured by the naive
  // engine, or a nostro bot measured before this change, stays blocked.
  const model = bot.executionModel || bot.metricsStamp?.executionModel || null;
  if (model !== 'strict-next-bar') return null;
  const bh = bot.benchmark?.ok ? Number(bot.benchmark.returnPct) : null;
  const retPct = Number(metrics.returnPct) || 0;
  const pf = Number(metrics.profitFactor) || 0;
  const maxDd = Math.max(1, Number(metrics.maxDrawdownPct) || 10);
  const profitable = retPct > 0 && pf >= 1.1;
  // Prop-firm (Nostro) bots size risk at ~1%/trade to survive a 10% max DD cap — buy-and-hold
  // on NVDA/BTC/ETH carries 50-75% drawdowns that instantly blow a prop-firm account.
  // Therefore a Nostro bot earns active status via strict challenge/payout proof OR strong
  // risk-adjusted edge (PF >= 1.25 & Calmar >= 1.8), while regular desks still require beatsBenchmark.
  const nostroChallengeProven = !!nostroBot && (
    ((bot.readyFirms || []).length > 0 && Number(bot.challengeTestPassRate) >= 40 && Number(bot.challengeTestBreachRate ?? 100) <= 20)
    || bot.strictProof?.verdict === 'PROVEN_EV_POSITIVE'
    || (Number(bot.strictProof?.payoutSuccessRatePct) >= 35 && Number(bot.strictProof?.expectedValuePerAttemptUsd) > 0)
    || (pf >= 1.25 && (retPct / maxDd) >= 1.8 && maxDd <= 12)
  );
  const beatsBenchmark = bh == null ? true : retPct > bh;
  const liveStatus = profitable && (beatsBenchmark || nostroChallengeProven) ? LIVE_STATUS.ACTIVE_TUNED : LIVE_STATUS.DISABLED;
  const cfg = { ...(bot.policyCfg || {}), ...(bot.filters || {}) };
  return {
    botId,
    liveStatus,
    trading: liveStatus === LIVE_STATUS.ACTIVE_TUNED,
    params: liveStatus === LIVE_STATUS.ACTIVE_TUNED ? (bot.params || null) : null,
    cfg: liveStatus === LIVE_STATUS.ACTIVE_TUNED ? cfg : {},
    filters: liveStatus === LIVE_STATUS.ACTIVE_TUNED ? signalFilters(cfg) : {},
    reason: liveStatus === LIVE_STATUS.ACTIVE_TUNED
      ? (nostroChallengeProven && !beatsBenchmark
          ? `מדידת נוסטרו מותאמת־סיכון: +${retPct}% (PF ${pf}, DD ${maxDd}%${bot.challengeTestPassRate != null ? ` · מעבר מבחן ${bot.challengeTestPassRate}%` : ''})`
          : `מדידה עצמית: ${retPct}% נטו${bh == null ? '' : ` מול קנייה והחזקה ${bh}%`}`)
      : `מדידה עצמית שלילית או מתחת לקנייה והחזקה (${retPct}% מול ${bh ?? '—'}%)`,
    oos: bot.oosMetrics || null,
    tf: bot.tf || null,
    gateTf: bot.tf || null,
    label: LIVE_STATUS_LABEL[liveStatus],
    source: 'bot-evidence',
  };
}

/**
 * The single decision the runtime uses for a bot.
 * `trading === false` is authoritative: no fleet run, no enrollment, no tick, no order.
 */
export function livePolicyFor(state, botId) {
  const rec = botProfitabilityMirror(state)?.[botId];
  if (!rec) {
    const evidence = evidencePolicy(state, botId);
    if (evidence) return evidence;
    // Default is block. A bot nobody measured has no evidence that it earns after
    // costs, so it may not trade. It stays visible and keeps researching.
    return {
      botId,
      liveStatus: LIVE_STATUS.UNMEASURED,
      trading: false,
      params: null,
      cfg: {},
      filters: {},
      reason: 'לא נמדד בדוח הרווחיות — חסום כברירת מחדל עד למדידה קשיחה',
      oos: null,
      tf: null,
      gateTf: null,
      label: LIVE_STATUS_LABEL[LIVE_STATUS.UNMEASURED],
    };
  }
  const liveStatus = normaliseStatus(rec);
  const cfg = rec.liveConfig?.cfg && typeof rec.liveConfig.cfg === 'object' ? { ...rec.liveConfig.cfg } : {};
  const params = rec.liveConfig?.params && typeof rec.liveConfig.params === 'object' ? { ...rec.liveConfig.params } : null;
  // The frame is part of the measured configuration: a bot whose edge only exists on 1d must trade 1d.
  const tf = rec.liveConfig?.tf || rec.tf || null;
  return {
    botId,
    liveStatus,
    // Only a measured, profitable configuration may trade. "Info only" means no
    // decisive out-of-sample sample, which is not permission either.
    trading: liveStatus === LIVE_STATUS.ACTIVE_TUNED,
    params: liveStatus === LIVE_STATUS.ACTIVE_TUNED ? params : null,
    cfg: liveStatus === LIVE_STATUS.ACTIVE_TUNED ? cfg : {},
    filters: liveStatus === LIVE_STATUS.ACTIVE_TUNED ? signalFilters(cfg) : {},
    reason: rec.disabledReason || rec.reason || rec.verdict || 'אין נימוק',
    oos: rec.oos || null,
    tf: liveStatus === LIVE_STATUS.ACTIVE_TUNED ? tf : null,
    gateTf: rec.gateTf || rec.tf || null,
    label: LIVE_STATUS_LABEL[liveStatus] || liveStatus,
  };
}

/** Only the cfg keys the signal layer understands are forwarded as entry filters. */
export function signalFilters(cfg = {}) {
  const out = {};
  if (Number.isFinite(Number(cfg.adxGate)) && Number(cfg.adxGate) > 0) out.adxGate = Number(cfg.adxGate);
  if (Number.isFinite(Number(cfg.erGate)) && Number(cfg.erGate) > 0) out.erGate = Number(cfg.erGate);
  if (cfg.longOnly === true) out.longOnly = true;
  return out;
}

/** Trade-management ladder the live room must execute (same defaults as the backtest engine). */
export function manageParams(cfg = {}) {
  const out = {};
  for (const key of ['beAtR', 'trailFromR', 'trailAtr']) {
    const v = Number(cfg[key]);
    if (Number.isFinite(v) && v >= 0) out[key] = v;
  }
  return out;
}

export function isBotTradingEnabled(state, botId) {
  return livePolicyFor(state, botId).trading !== false;
}

/** Counts for the UI/report: how the fleet splits across live statuses. */
export function botPolicySummary(state) {
  const mirror = botProfitabilityMirror(state) || {};
  const out = { total: 0, [LIVE_STATUS.ACTIVE_TUNED]: 0, [LIVE_STATUS.DISABLED]: 0, [LIVE_STATUS.INFO_ONLY]: 0, [LIVE_STATUS.UNMEASURED]: 0 };
  for (const id of Object.keys(mirror)) {
    const s = normaliseStatus(mirror[id]);
    out.total += 1;
    out[s] = (out[s] || 0) + 1;
  }
  return out;
}
