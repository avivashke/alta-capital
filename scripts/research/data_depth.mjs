// What history do we actually have? Every provider is asked for its deepest 1d and 4h series,
// and the answer is printed as years of coverage, which is the only thing that shrinks the
// truncated-window problem.
import { getCandles } from '../../src/market.js';

const CRYPTO = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'LTCUSDT', 'LINKUSDT', 'AVAXUSDT', 'DOTUSDT'];
const ETF = ['SPY', 'QQQ', 'DIA', 'IWM'];
const STOCK = ['NVDA', 'AAPL', 'MSFT', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AMD', 'NFLX'];
const COMMODITY = ['GC=F'];
const ALL = [...CRYPTO, ...ETF, ...STOCK, ...COMMODITY];

const depth = async (symbol, tf, limit) => {
  try {
    const c = await getCandles(symbol, tf, { limit, force: true });
    if (!Array.isArray(c) || c.length < 30) return null;
    const days = (c[c.length - 1].t - c[0].t) / 86400000;
    return {
      n: c.length,
      years: +(days / 365).toFixed(1),
      from: new Date(c[0].t).toISOString().slice(0, 10),
      provider: c.__provider || '?',
      synthetic: !!c.__synthetic,
    };
  } catch (e) {
    return { error: e.message };
  }
};

const rows = [];
for (const symbol of ALL) {
  const d1 = await depth(symbol, '1d', 12000);
  const h4 = await depth(symbol, '4h', 4000);
  rows.push({ symbol, d1, h4 });
  const f = (x) => (x && x.n ? `${String(x.n).padStart(5)} bars · ${String(x.years).padStart(5)}y · ${x.from} · ${x.provider}${x.synthetic ? ' SYNTH' : ''}` : `unavailable ${x?.error || ''}`);
  console.log(`${symbol.padEnd(9)} 1d: ${f(d1).padEnd(48)} | 4h: ${f(h4)}`);
}

console.log('\nDeepest 1d coverage:');
for (const r of [...rows].sort((a, b) => (b.d1?.years || 0) - (a.d1?.years || 0))) {
  if (r.d1?.n) console.log(`  ${r.symbol.padEnd(9)} ${r.d1.years}y from ${r.d1.from} (${r.d1.n} bars)`);
}
