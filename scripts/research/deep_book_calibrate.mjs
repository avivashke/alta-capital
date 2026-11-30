// Calibration on the training slice only. The universe is chosen by LISTING DEPTH (every leg needs
// a long history so the account clock is not capped by a 2020 coin), not by holdout performance.
import { getCandles } from '../../src/market.js';
import { buildBook } from '../../src/book_builder.js';
import { PROP_FIRM_PROFILES, NOSTRO_BOOK_STRATEGIES } from '../../src/nostro.js';

// Deep, low-correlation basket: majors with 2017-2018 listings + index ETFs + one mega cap + gold.
const UNIVERSE = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'LTCUSDT', 'XRPUSDT', 'ADAUSDT', 'LINKUSDT', 'SPY', 'QQQ', 'NVDA', 'GC=F'];
const BARS = 12000;

const firm = PROP_FIRM_PROFILES.find((f) => f.id === 'ftmo');
const candles = {};
for (const symbol of UNIVERSE) {
  try {
    const c = await getCandles(symbol, '1d', { limit: BARS });
    if (Array.isArray(c) && c.length > 200) candles[symbol] = c;
  } catch { /* unavailable symbols are simply left out */ }
}
const symbols = Object.keys(candles);
const clockLen = Math.min(...symbols.map((s) => candles[s].length));
const latestStart = symbols.slice().sort((a, b) => (candles[b][0].t - candles[a][0].t) || a.localeCompare(b))[0];
console.log(`universe with data: ${symbols.join(', ')}`);
console.log(`bars each: ${symbols.map((s) => `${s}:${candles[s].length}`).join(' ')}`);
console.log(`youngest start: ${latestStart} at ${new Date(candles[latestStart][0].t).toISOString().slice(0, 10)} · clock ≈ ${Math.min(...symbols.map((s) => candles[s].length))} bars (was 2303 with SOL)`);

const specs = [];
for (const s of symbols) for (const id of NOSTRO_BOOK_STRATEGIES) specs.push({ symbol: s, strategyId: id, candles: candles[s] });

console.log('\nTRAIN-ONLY SWEEP (70% calibration, holdout computed but not used for selection)');
const results = [];
for (const legCount of [10, 15]) {
  for (const vol of [15, 20]) {
    const r = buildBook({ symbolSpecs: specs, tf: '1d', legCount, volTargetPct: vol, bars: BARS, firm, rules: { accountSize: 100000 } });
    if (!r.ok) { console.log(` legs ${legCount} vol ${vol}%: ${r.reason}`); continue; }
    const syms = [...new Set(r.legs.map((l) => l.symbol))];
    results.push({ legCount, vol, r, syms });
    console.log(` legs ${legCount} vol ${vol}%: TRAIN pass ${r.train.passRate}% / breach ${r.train.breachRate}% / unres ${r.train.unresolvedRate}% / ${r.train.windows}w · clock ${r.split}/${r.split + 0} split · assets ${syms.length} (${syms.map((s) => s.replace('USDT', '')).join('+')}) · maxLev ${r.leverage.maxLeverageUsed}x free ${r.leverage.minFreeMarginPct}%`);
  }
}

// Pre-declared selection rule, train only: highest train pass rate, then lowest unresolved, then
// lowest leverage (a tie on completion is settled by taking less risk, not by reading the holdout).
const best = results.slice().sort((a, b) =>
  (b.r.train.passRate - a.r.train.passRate)
  || (a.r.train.unresolvedRate - b.r.train.unresolvedRate)
  || (a.r.leverage.maxLeverageUsed - b.r.leverage.maxLeverageUsed))[0];
console.log(`\nSELECTED BY TRAIN RULE: legs ${best.legCount} @ ${best.vol}% vol (train ${best.r.train.passRate}% / ${best.r.train.unresolvedRate}% unres)`);
