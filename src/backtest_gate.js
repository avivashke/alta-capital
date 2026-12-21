// Stage 6 — shared large-history backtest gate.
// A configuration passes only when its untouched OOS window (last 30% of the
// bars, realistic execution with friction) meets all of:
//   returnPct > 0, profitFactor >= 1.25, trades >= 12, maxDrawdownPct <= 20.
// Passers can be published; failers cannot be promoted into live.
// Pure module with no imports: safe for scripts, server and browser bundles.
export const BACKTEST_GATE = {
  minReturnPct: 0,
  minPf: 1.25,
  minTrades: 12,
  maxDdPct: 20,
};

export function evaluateBacktestGate(metrics, gate = BACKTEST_GATE) {
  const m = metrics || {};
  const trades = Number(m.trades) || 0;
  const ret = Number(m.returnPct) || 0;
  const pf = Number(m.profitFactor) || 0;
  const dd = Number(m.maxDrawdownPct) || 0;
  const reasons = [];
  if (!(ret > gate.minReturnPct)) reasons.push(`OOS return ${ret.toFixed(2)}% <= ${gate.minReturnPct}%`);
  if (!(pf >= gate.minPf)) reasons.push(`profit factor ${pf.toFixed(2)} < ${gate.minPf}`);
  if (!(trades >= gate.minTrades)) reasons.push(`trades ${trades} < ${gate.minTrades}`);
  if (!(dd <= gate.maxDdPct)) reasons.push(`max drawdown ${dd.toFixed(2)}% > ${gate.maxDdPct}%`);
  return {
    pass: reasons.length === 0,
    reasons,
    oosReturnPct: +ret.toFixed(2),
    oosPf: +pf.toFixed(2),
    oosTrades: trades,
    oosMaxDdPct: +dd.toFixed(2),
  };
}
