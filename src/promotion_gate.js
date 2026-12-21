// One promotion gate.
//
// A bot is promoted only when all of these hold:
//   1. it was measured with next-bar fills (no same-bar lookahead),
//   2. its net return after fees beats buy-and-hold of the same symbol,
//   3. its frozen holdout is positive,
//   4. the profitability proof and the truth audit passed.
//
// Summing strategy returns across BTC, ETH, NVDA and SPY is not a P&L line. The
// benchmark answers the only question that matters: did trading this asset beat
// simply holding it?

import { EXECUTION_MODEL_STRICT } from './execution_model.js';

/** Buy-and-hold return of the same bars, net of one entry commission. */
export function buyHoldReturn(candles, { startIdx = 0, commissionRate = 0.0005 } = {}) {
  const list = Array.isArray(candles) ? candles : [];
  if (list.length < 2) return { ok: false, returnPct: 0, bars: 0 };
  const start = Math.max(0, Math.min(list.length - 2, Number(startIdx) || 0));
  const first = list[start];
  const last = list[list.length - 1];
  if (!(first?.c > 0) || !(last?.c > 0)) return { ok: false, returnPct: 0, bars: 0 };
  const gross = (last.c / first.c - 1) * 100;
  const net = gross - (Number(commissionRate) || 0) * 100;
  return {
    ok: true,
    returnPct: +net.toFixed(2),
    grossReturnPct: +gross.toFixed(2),
    bars: list.length - start,
    from: first.t || null,
    to: last.t || null,
  };
}

export function executionModelOf(cfg = {}) {
  return cfg?.realisticMode && cfg?.nextBarOpen ? EXECUTION_MODEL_STRICT : 'same-bar-close';
}

/**
 * Full promotion verdict. Returns every blocker so the UI can say why a bot is
 * not allowed to trade, instead of silently promoting the naive engine's winner.
 */
export function promotionGate({
  metrics = null,
  benchmark = null,
  frozenHoldout = null,
  executionModel = null,
  proofOk = true,
  auditOk = true,
  gatesOk = true,
  backtestGateOk = true,
  backtestGateReason = null,
  gannGateOk = true,
  gannGateReason = null,
  reasons = [],
} = {}) {
  const blockers = [...(reasons || [])];
  if (!metrics) {
    return { ok: false, blockers: [...blockers, 'אין מדידה'], netReturnPct: null, buyHoldReturnPct: null, edgePct: null };
  }
  if (executionModel !== EXECUTION_MODEL_STRICT) {
    blockers.push('המדידה אינה במילוי נר הבא (מנוע נאיבי) — אין קידום');
  }
  const net = Number(metrics.returnPct) || 0;
  const bh = benchmark?.ok ? Number(benchmark.returnPct) || 0 : null;
  if (bh == null) {
    blockers.push('חסר מדד קנייה והחזקה לאותו סימבול');
  } else if (!(net > bh)) {
    blockers.push(`תשואה נטו ${net.toFixed(2)}% אינה גבוהה מקנייה והחזקה ${bh.toFixed(2)}%`);
  }
  if (frozenHoldout && typeof frozenHoldout.ok === 'boolean' && !frozenHoldout.ok) {
    blockers.push(`Holdout קפוא נכשל: ${(frozenHoldout.reasons || []).join(' · ') || 'שלילי'}`);
  }
  if (!gatesOk) blockers.push('שערי תשואה/PF/DD לא עברו');
  if (!backtestGateOk) blockers.push(backtestGateReason || 'שער הבקטסט על היסטוריה ארוכה נכשל');
  if (!gannGateOk) blockers.push(gannGateReason || 'שער גאן: נדרש אישור מנוע-הוכחה ו-BH FDR');
  if (!proofOk) blockers.push('ההוכחה המעמיקה לא עברה');
  if (!auditOk) blockers.push('ביקורת האמת חסמה');
  return {
    ok: blockers.length === 0,
    blockers,
    netReturnPct: +net.toFixed(2),
    buyHoldReturnPct: bh == null ? null : +bh.toFixed(2),
    edgePct: bh == null ? null : +(net - bh).toFixed(2),
    executionModel,
  };
}

/** Compact row for tables: the edge the bot added over holding the asset. */
export function edgeRow({ label, metrics, benchmark, frozenHoldout, executionModel }) {
  const verdict = promotionGate({ metrics, benchmark, frozenHoldout, executionModel });
  return {
    label,
    netReturnPct: verdict.netReturnPct,
    buyHoldReturnPct: verdict.buyHoldReturnPct,
    edgePct: verdict.edgePct,
    executionModel: verdict.executionModel,
    promotable: verdict.ok,
    blockers: verdict.blockers,
  };
}
