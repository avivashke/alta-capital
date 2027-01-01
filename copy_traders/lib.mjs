// Copy-trading pipeline — pure logic (no I/O, no execution).
// PAPER/DEMO ONLY. This module never places orders; it validates registry
// entries, classifies verification tiers, normalizes mirrored trades under
// Alta's mechanism-level SL/TP rule, applies friction, and evaluates the
// pre-registered graduation gate. See reports/copy-trading-design-2027-01-01.md.

export const VERIFICATION_LEVELS = {
  // Broker is the source of the record; trades happened on the platform itself.
  BROKER_CERTIFIED: 'broker_certified',
  // Independent third party pulled the history from the broker read-only AND
  // the owner proved control (e.g. Myfxbook dual-verified, FX Blue verified).
  THIRD_PARTY_DUAL_VERIFIED: 'third_party_dual_verified',
  // Platform-tracked forward record (signals timestamped as submitted);
  // hypothetical unless the strategy also carries a real-funds certification
  // (e.g. Collective2 TOS).
  PLATFORM_TRACKED: 'platform_tracked',
  // Platform-computed stats on its own accounts, no independent audit
  // (eToro Popular Investor stats, MQL5 monitored real accounts sit between
  // this and broker_certified; MQL5 uses PLATFORM_TRACKED + monitored:true).
  PLATFORM_REPORTED: 'platform_reported',
  // Self-reported / screenshots / claims. Never mirror-eligible.
  UNVERIFIED: 'unverified',
};

// Tiers: A = verified record, mirror-eligible into an isolated paper book.
// B = platform-tracked/reported, observation + paper-journal only until the
//    per-trader evidence is upgraded. W = watchlist, never mirrored.
export function classifyTier(trader) {
  if (!trader || trader.verificationLevel === VERIFICATION_LEVELS.UNVERIFIED) return 'W';
  if (trader.verificationLevel === VERIFICATION_LEVELS.BROKER_CERTIFIED) return 'A';
  if (trader.verificationLevel === VERIFICATION_LEVELS.THIRD_PARTY_DUAL_VERIFIED) return 'A';
  if (trader.verificationLevel === VERIFICATION_LEVELS.PLATFORM_TRACKED && trader.tosCertified === true) return 'A';
  return 'B';
}

export function validateTrader(t) {
  const errs = [];
  if (!t || typeof t !== 'object') return ['entry is not an object'];
  for (const k of ['id', 'displayName', 'source', 'verificationLevel', 'evidence']) {
    if (!t[k]) errs.push(`missing ${k}`);
  }
  if (t.verificationLevel && !Object.values(VERIFICATION_LEVELS).includes(t.verificationLevel)) {
    errs.push(`unknown verificationLevel: ${t.verificationLevel}`);
  }
  if (!t.bookId) errs.push('missing bookId (every followed trader gets an isolated book)');
  if (t.tier && t.tier !== classifyTier(t)) errs.push(`tier ${t.tier} disagrees with classifyTier()=${classifyTier(t)}`);
  if (classifyTier(t) === 'W' && t.mirrorMode && t.mirrorMode !== 'none') {
    errs.push('watchlist (W) traders must have mirrorMode=none — observation only');
  }
  return errs;
}

// Alta friction model for mirrored books: same spirit as forward ledgers —
// spread/slippage haircut per side plus a per-trade commission, in price units
// the caller supplies via `frictionBps` on the book (default 10 bps round trip
// is deliberately conservative for FX/CFD copying; latency adds more).
export function applyFriction(trade, frictionBps = 10) {
  const slip = (trade.entryPrice * frictionBps) / 10000 / 2;
  const entry = trade.side === 'long' ? trade.entryPrice + slip : trade.entryPrice - slip;
  const exitSlip = (trade.exitPrice * frictionBps) / 10000 / 2;
  const exit = trade.side === 'long' ? trade.exitPrice - exitSlip : trade.exitPrice + exitSlip;
  return { ...trade, entryPriceEff: entry, exitPriceEff: exit };
}

export function tradePnlPct(trade) {
  const dir = trade.side === 'long' ? 1 : -1;
  return dir * ((trade.exitPriceEff - trade.entryPriceEff) / trade.entryPriceEff) * 100;
}

// ---------------------------------------------------------------------------
// ALTA STOP POLICY (pre-registered amendment, 2027-01-01, Aviv's instruction:
// "you may take the traders' positions without the stop-loss; set the
// stop-loss according to stop-loss rules").
// Full text: reports/copy-trading-design-2027-01-01.md §8.
//
// Alta's standing rule is unchanged: every mirrored position carries a
// mechanism-level stop. What changed is WHOSE stop. Precedence:
//   1. The source trader's own observable stop, if present and sane.
//   2. The Alta rule stop (below), computed at mirror time.
//   3. REJECTED_NO_STOP — only when even the rule stop cannot be computed.
//
// THE RULE (one primary rule, uniform for every trader and instrument):
//   d_lev = 0.50 / leverage
//           — half the ~1/leverage distance-to-liquidation that the
//             position's own leverage implies.
//   d_liq = 0.50 * |liquidationPx - entryPrice| / entryPrice
//           — half the actual entry->liquidation distance; used ONLY when
//             liquidationPx sits on the liquidation side of entry (below
//             entry for a long, above for a short). A liquidation price on
//             the wrong side (seen on Hyperliquid cross-margin accounts,
//             where liquidationPx is account-wide, not per-position) is
//             ignored for this cap and flagged in the result.
//   d     = min(d_lev, d_liq) over whichever inputs are available
//   stop  = entry * (1 - d) for a long, entry * (1 + d) for a short.
//
// Why this satisfies the policy requirements:
//  (a) Always present whenever entry plus at least one of leverage /
//      a usable liquidation price is known — the normal case in the poll.
//  (b) Inside liquidation with a buffer: when the liquidation cap binds,
//      the stop sits at most halfway to liquidation (>=50% of the
//      liquidation distance remains as buffer); the leverage term targets
//      the same halfway point of the leverage-implied liquidation distance.
//  (c) Not noise-tight: this is a catastrophic backstop, not an entry
//      second-guess — 10% adverse at 5x, 5% at 10x, 2.5% at 20x. The
//      primary exit remains the trader's own close (see TP rule below).
//
// TAKE-PROFIT: if the trader has an observable take-profit, it is used.
// If not, exitMode is METHOD_EXIT: the position closes when the trader
// closes (their close fill / the position leaving their book); the Alta
// stop is then the ONLY price-based exit. Alta never invents a TP.
//
// REJECTED_NO_STOP now applies ONLY when the rule stop cannot be computed:
// entry price missing/<=0 (MALFORMED covers symbol/side/entry), or neither
// a positive leverage nor a usable (right-sided) liquidation price is
// available. The specific cause is returned in `detail`.
export const ALTA_STOP_POLICY = {
  version: 'alta-stop-v1',
  effective: '2027-01-01',
  decidedBy: 'Aviv (instruction, 2027-01-01)',
  leverageFraction: 0.5, // d_lev = leverageFraction / leverage
  liquidationFraction: 0.5, // d_liq = liquidationFraction * |liq-entry|/entry
};

export function computeAltaStop({ side, entryPrice, leverage = null, liquidationPx = null } = {}) {
  if (!(entryPrice > 0)) return { ok: false, reason: 'MISSING_ENTRY_PRICE' };
  if (side !== 'long' && side !== 'short') return { ok: false, reason: 'MISSING_SIDE' };
  const candidates = [];
  if (leverage > 0) candidates.push({ basis: 'LEVERAGE', d: ALTA_STOP_POLICY.leverageFraction / leverage });
  let liquidationWrongSide = false;
  if (liquidationPx != null && liquidationPx > 0) {
    const onLiquidationSide = side === 'long' ? liquidationPx < entryPrice : liquidationPx > entryPrice;
    if (onLiquidationSide) {
      candidates.push({ basis: 'LIQUIDATION_CAP', d: (ALTA_STOP_POLICY.liquidationFraction * Math.abs(liquidationPx - entryPrice)) / entryPrice });
    } else {
      liquidationWrongSide = true;
    }
  }
  if (!candidates.length) {
    return { ok: false, reason: 'MISSING_STOP_INPUTS', liquidationWrongSide };
  }
  candidates.sort((a, b) => a.d - b.d);
  const { basis, d } = candidates[0];
  if (!(d > 0) || d >= 1) return { ok: false, reason: 'STOP_DISTANCE_INVALID', liquidationWrongSide };
  const stopLoss = side === 'long' ? entryPrice * (1 - d) : entryPrice * (1 + d);
  if (!(stopLoss > 0)) return { ok: false, reason: 'STOP_DISTANCE_INVALID', liquidationWrongSide };
  return {
    ok: true,
    stopLoss: Number(stopLoss.toFixed(8)),
    distancePct: Number((d * 100).toFixed(4)),
    basis,
    liquidationWrongSide,
    policyVersion: ALTA_STOP_POLICY.version,
  };
}

// Pure: has market price crossed this position's stop?
export function stopCrossed({ side, stopLoss, marketPrice } = {}) {
  if (stopLoss == null || marketPrice == null || !(marketPrice > 0)) return false;
  return side === 'long' ? marketPrice <= stopLoss : marketPrice >= stopLoss;
}

// Pure: close a mirrored trade at its stop price, friction-adjusted per
// pipeline conventions. exitReason distinguishes an Alta-rule stop exit
// (ALTA_STOP_EXIT) from the trader's own stop (TRADER_STOP_EXIT).
export function buildStopExit(trade, { frictionBps = 10, at = null } = {}) {
  const closed = applyFriction({ ...trade, exitPrice: trade.stopLoss }, frictionBps);
  closed.pnlPct = Number(tradePnlPct(closed).toFixed(4));
  closed.exitReason = trade.stopSource === 'ALTA_RULE' ? 'ALTA_STOP_EXIT' : 'TRADER_STOP_EXIT';
  closed.closedAt = at ?? trade.closedAt ?? null;
  return closed;
}

export function normalizeMirroredTrade(raw, trader) {
  if (!raw || !raw.symbol || !raw.side || !(raw.entryPrice > 0)) {
    return { ok: false, reason: 'MALFORMED', raw };
  }
  if (raw.side !== 'long' && raw.side !== 'short') return { ok: false, reason: 'MALFORMED_SIDE', raw };
  let stopLoss = null;
  let stopSource = null;
  let mirrorStatus = null;
  let altaStop = null;
  if (raw.stopLoss != null && raw.stopLoss > 0) {
    const wrongSide = raw.side === 'long' ? raw.stopLoss >= raw.entryPrice : raw.stopLoss <= raw.entryPrice;
    if (wrongSide) return { ok: false, reason: 'REJECTED_STOP_WRONG_SIDE', raw };
    stopLoss = raw.stopLoss;
    stopSource = 'TRADER_STOP';
    mirrorStatus = 'MIRRORED_WITH_TRADER_STOP';
  } else {
    const alta = computeAltaStop({
      side: raw.side,
      entryPrice: raw.entryPrice,
      leverage: raw.leverage ?? null,
      liquidationPx: raw.liquidationPx ?? null,
    });
    if (!alta.ok) return { ok: false, reason: 'REJECTED_NO_STOP', detail: alta.reason, raw };
    stopLoss = alta.stopLoss;
    stopSource = 'ALTA_RULE';
    mirrorStatus = 'MIRRORED_WITH_ALTA_STOP';
    altaStop = alta;
  }
  const exitMode = raw.takeProfit == null ? 'METHOD_EXIT' : 'TP_PRICE';
  if (exitMode === 'TP_PRICE') {
    const tpWrong = raw.side === 'long' ? raw.takeProfit <= raw.entryPrice : raw.takeProfit >= raw.entryPrice;
    if (tpWrong) return { ok: false, reason: 'REJECTED_TP_WRONG_SIDE', raw };
  }
  return {
    ok: true,
    trade: {
      sourceTradeId: String(raw.sourceTradeId ?? ''),
      traderId: trader.id,
      bookId: trader.bookId,
      symbol: raw.symbol,
      side: raw.side,
      entryPrice: raw.entryPrice,
      exitPrice: raw.exitPrice ?? null,
      stopLoss,
      stopSource,
      mirrorStatus,
      altaStop,
      leverage: raw.leverage ?? null,
      liquidationPx: raw.liquidationPx ?? null,
      takeProfit: raw.takeProfit ?? null,
      exitMode,
      openedAt: raw.openedAt ?? null,
      closedAt: raw.closedAt ?? null,
      demoOnly: true,
    },
  };
}

// Pre-registered graduation gate (design doc §4). Judged on the trader's OWN
// mirrored Alta paper book — never on the source platform's headline numbers.
export const GRADUATION_GATE = {
  minTrades: 30,
  minDays: 30,
  requireNetPositiveAfterFriction: true,
  minHitRate: null, // set per asset class by the standard Alta gates at review
  placeboPMax: 0.05,
  bhQMax: 0.05,
};

export function evaluateGate(closedTrades, { startedAt, now = Date.now(), placeboP = null, bhQ = null } = {}) {
  const n = closedTrades.length;
  const net = closedTrades.reduce((s, t) => s + tradePnlPct(t), 0);
  const wins = closedTrades.filter((t) => tradePnlPct(t) > 0).length;
  const days = startedAt ? Math.floor((now - new Date(startedAt).getTime()) / 86400000) : 0;
  const checks = {
    n_ge_30: n >= GRADUATION_GATE.minTrades,
    window_ge_30d: days >= GRADUATION_GATE.minDays,
    net_positive_after_friction: net > 0,
    placebo_p_le_0_05: placeboP != null && placeboP <= GRADUATION_GATE.placeboPMax,
    bh_q_le_0_05: bhQ != null && bhQ <= GRADUATION_GATE.bhQMax,
  };
  return {
    pass: Object.values(checks).every(Boolean),
    n, netPnlPct: Number(net.toFixed(3)), hitRate: n ? Number((wins / n).toFixed(3)) : null,
    days, checks,
    graduation: 'demo_only', // live money stays behind Aviv's separate rule, always
  };
}
