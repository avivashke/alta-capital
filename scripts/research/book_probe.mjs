// Explore book (portfolio) configurations on real 4h data.
// Everything printed from the first 70% is training; the holdout slice is only used when
// --holdout is passed, so no decision is ever made on data the audit later judges.
import fs from 'node:fs';
import path from 'node:path';
import { getCandles } from '../../src/market.js';
import { defaultsFor } from '../../src/strategies.js';
import { auditBookChallenges, precomputeLegs, firmCfgFor } from '../../src/book_challenge.js';
import { PROP_FIRM_PROFILES } from '../../src/nostro.js';
import { BARS_PER_YEAR } from '../../src/config.js';

const CACHE = '/tmp/alta-nostro/books';
fs.mkdirSync(CACHE, { recursive: true });

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? 'true'];
}));

const BARS = Number(args.bars || 12000);
const SYMBOLS = (args.symbols || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT').split(',');
const SETS = {
  trend: ['ema_trend', 'supertrend_adx', 'gann_swing_sq9', 'breakout', 'structure_pullback', 'vol_breakout'],
  mix: ['ema_trend', 'supertrend_adx', 'vol_breakout', 'rsi_reversion', 'mean_reversion_z', 'breakout'],
  core: ['ema_trend', 'supertrend_adx', 'vol_breakout', 'mean_reversion_z'],
};

async function load(symbol, tf) {
  const file = path.join(CACHE, `${symbol}-${tf}-${BARS}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const candles = await getCandles(symbol, tf, { limit: BARS, force: true });
  const clean = candles.filter((c) => c && typeof c.c === 'number' && Number.isFinite(c.c));
  fs.writeFileSync(file, JSON.stringify(clean));
  return clean;
}

function buildLegs({ set, symbols, candlesBySymbol, tf, accountRiskPct }) {
  const strategies = SETS[set];
  const legs = [];
  const weight = 1 / (symbols.length * strategies.length);
  for (const symbol of symbols) {
    for (const strategyId of strategies) {
      legs.push({
        symbol,
        tf,
        strategyId,
        params: defaultsFor(strategyId),
        weight,
        // riskPerTrade is a fraction of the leg's own capital; convert the account-level
        // risk we actually want into the leg's sub-account terms.
        risk: accountRiskPct / 100 / weight,
        candles: candlesBySymbol[symbol],
      });
    }
  }
  return legs;
}

const tf = args.tf || '4h';
const candlesBySymbol = {};
for (const symbol of SYMBOLS) {
  const c = await load(symbol, tf);
  candlesBySymbol[symbol] = c;
  console.log(`${symbol} ${tf}: ${c.length} real bars ${new Date(c[0].t).toISOString().slice(0, 10)} → ${new Date(c[c.length - 1].t).toISOString().slice(0, 10)}`);
}

const baseCfg = { capital: 100000, feeRate: 0.0004, makerFee: 0.00025, takerFee: 0.0004, spread: 0.001, impactFactor: 1, exchangeFee: 0, barsPerYear: BARS_PER_YEAR[tf] };
const rules = { accountSize: 100000 };
const clock = candlesBySymbol[SYMBOLS.slice().sort((a, b) => candlesBySymbol[a].length - candlesBySymbol[b].length)[0]].map((c) => c.t);
const shortest = Math.min(...Object.values(candlesBySymbol).map((c) => c.length));
const split = Math.floor(shortest * 0.7);
const from = args.holdout ? split : 60;
const to = args.holdout ? shortest : split;

const firms = args.firm ? PROP_FIRM_PROFILES.filter((f) => f.id === args.firm) : PROP_FIRM_PROFILES.filter((f) => ['ftmo', 'the5ers', 'fundednext'].includes(f.id));
const horizons = (args.horizons || '180').split(',').map((h) => (h === 'unlimited' ? 'unlimited' : Number(h)));
const risks = (args.risks || '0.5,0.75,1.0').split(',').map(Number);
const setNames = (args.sets || 'trend,mix,core').split(',');

for (const set of setNames) {
  for (const risk of risks) {
    const legs = buildLegs({ set, symbols: SYMBOLS, candlesBySymbol, tf, accountRiskPct: risk });
    for (const firm of firms) {
      const legsPre = precomputeLegs({ legs, cfg: firmCfgFor(firm, baseCfg), accountSize: rules.accountSize, clock });
      const res = auditBookChallenges({ legsPre, cfg: baseCfg, firm, rules, horizonsDays: horizons, from, to });
      const slice = args.holdout ? 'HOLDOUT' : 'train';
      console.log(`${slice} ${set.padEnd(5)} risk ${risk}% ${firm.id.padEnd(10)} pass ${String(res.passRate).padStart(5)}% breach ${String(res.breachRate).padStart(5)}% windows ${res.windows} medDD ${res.medianMaxDd}% byHorizon ${JSON.stringify(res.byHorizon)}`);
    }
  }
}
