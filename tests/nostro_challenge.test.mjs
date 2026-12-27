import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluatePhase, buildChallengeMatrix, firmRulesFor, buildInitialAccount,
} from "../src/nostro_challenge.js";
import { PROP_FIRM_PROFILES } from "../src/nostro.js";

const H = 3600000;
const D = 86400000;
const T0 = Date.UTC(2026, 0, 5, 0, 0, 0); // a Monday

function pts(steps) {
  // steps: [hoursFromStart, equity, lowEquity?]
  return steps.map(([h, v, low]) => ({ t: T0 + h * H, v, low: low == null ? v : low }));
}
const FTMO = firmRulesFor(PROP_FIRM_PROFILES.find((f) => f.id === "ftmo"));
const LUCID = firmRulesFor(PROP_FIRM_PROFILES.find((f) => f.id === "lucidtrading"));
function trades(n, { win = 3000, startDay = 0, perDay = 2 } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const day = startDay + Math.floor(i / perDay);
    out.push({ entryAt: T0 + day * D + 10 * H, at: T0 + day * D + 14 * H, pnl: win });
  }
  return out;
}

test("matrix covers the five UI bots and only firm-supported kinds", () => {
  const m = buildChallengeMatrix();
  const bots = new Set(m.map((x) => x.bot.id));
  for (const id of ["nostro_iron_vol_eth4h", "nostro_eth_st_4h", "nostro_nvda_macd_1d"]) {
    assert.ok(bots.has(id), `missing ${id}`);
  }
  assert.ok(bots.size >= 8, `expected >= 8 bots, got ${bots.size}`);
  // NVDA is a stock: The5ers (no stocks) and Lucid (futures kinds) must not appear.
  const nvdaFirms = m.filter((x) => x.bot.id === "nostro_nvda_macd_1d").map((x) => x.firm.id).sort();
  assert.deepEqual(nvdaFirms, ["ftmo", "fundednext"]);
  // Every account's template carries SL/TP parameters (protection guard).
  for (const x of m) {
    assert.ok(Number(x.bot.params.atrStop) > 0 && Number(x.bot.params.rr) > 0, `${x.bot.id} lacks SL/TP`);
  }
});

test("phase passes when target reached with min days and min trades", () => {
  const points = pts([[0, 100000], [24, 103000], [48, 106000], [72, 109000], [96, 110500]]);
  const res = evaluatePhase({ points, trades: trades(8), rules: FTMO, v0: 100000, targetPct: 10 });
  assert.equal(res.status, "passed");
  assert.ok(res.passedAt >= T0 + 96 * H);
  assert.equal(res.tradesCount, 8);
  assert.ok(res.tradingDays >= 4);
});

test("target reached before minimum trading days does not pass yet", () => {
  const points = pts([[0, 100000], [4, 111000], [24, 111500], [48, 112000], [72, 112500], [96, 113000]]);
  const res = evaluatePhase({ points, trades: trades(8, { perDay: 8 }), rules: FTMO, v0: 100000, targetPct: 10 });
  // All 8 trades happened on day 0 -> only 1 trading day < FTMO's 4.
  assert.equal(res.status, "running");
});

test("daily loss breach fails with exact reason", () => {
  const points = pts([[0, 100000], [4, 100500], [8, 94900, 94800]]);
  const res = evaluatePhase({ points, trades: [], rules: FTMO, v0: 100000, targetPct: 10 });
  assert.equal(res.status, "failed");
  assert.match(res.failReason, /daily_loss/);
  assert.match(res.failReason, /5%/);
});

test("static max drawdown breach fails (FTMO)", () => {
  // Gradual multi-day bleed: no single day breaches the 5% daily limit,
  // but the cumulative fall from the initial balance crosses 10%.
  const points = pts([[0, 100000], [24, 96000], [48, 92000], [72, 90500, 89900]]);
  const res = evaluatePhase({ points, trades: [], rules: FTMO, v0: 100000, targetPct: 10 });
  assert.equal(res.status, "failed");
  assert.match(res.failReason, /max_drawdown/);
  assert.match(res.failReason, /static/);
});

test("trailing EOD drawdown follows the closing high-water mark (Lucid)", () => {
  // Daily limit widened so the trailing rule is the one under test (Lucid's own
  // 1.8% daily cap would fire first on any real path this steep).
  // Rise to a 104k close; the NEXT day the floor has trailed to 104000 - 3000 = 101000,
  // and an intraday low of 100.5k breaches it.
  const rules = { ...LUCID, maxDailyLossPct: 5 };
  const points = pts([[0, 100000], [24, 104000], [48, 103000], [52, 102000, 100500]]);
  const res = evaluatePhase({ points, trades: [], rules, v0: 100000, targetPct: 6 });
  assert.equal(res.status, "failed");
  assert.match(res.failReason, /trailing EOD/);
});

test("same dip does not breach before the high-water day closes", () => {
  // The 104k close and the dip are on the SAME day: EOD trail has not moved yet,
  // floor is still 100000 - 3000 = 97000, so 100.5k is safe.
  const rules = { ...LUCID, maxDailyLossPct: 5 };
  const points = pts([[0, 100000], [4, 104000], [8, 102000, 100500]]);
  const res = evaluatePhase({ points, trades: [], rules, v0: 100000, targetPct: 6 });
  assert.equal(res.status, "running");
});

test("consistency cap fails the phase at the pass moment (Lucid 40%)", () => {
  // One huge trade provides nearly all profit; target 6% reached with min trades met.
  const many = trades(5, { win: 200 });
  many.push({ entryAt: T0 + 3 * D + 10 * H, at: T0 + 3 * D + 14 * H, pnl: 6500 });
  const points = pts([[0, 100000], [24, 100500], [48, 101000], [72, 101200], [96, 107500]]);
  const res = evaluatePhase({ points, trades: many, rules: { ...LUCID, minTradingDays: 0 }, v0: 100000, targetPct: 6 });
  assert.equal(res.status, "failed");
  assert.match(res.failReason, /consistency/);
});

test("initial account is paper-only with promotion disabled", () => {
  const { bot, firm } = buildChallengeMatrix()[0];
  const acct = buildInitialAccount(bot, firm, T0);
  assert.equal(acct.paperOnly, true);
  assert.equal(acct.promotionAllowed, false);
  assert.equal(acct.queueAllowed, false);
  assert.equal(acct.status, "running");
  assert.equal(acct.equity, 100000);
});
