// Research data: real Binance OHLCV, cached under /tmp/alta-research.
// Usage: node scripts/research/fetch_data.mjs [symbols...]

import fs from 'node:fs/promises';
import path from 'node:path';

const OUT_DIR = '/tmp/alta-research';

export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'LINKUSDT', 'AVAXUSDT'];
export const TFS = {
  '15m': { binance: '15m', bars: 6000 },
  '1h': { binance: '1h', bars: 8000 },
  '4h': { binance: '4h', bars: 5000 },
  '1d': { binance: '1d', bars: 2500 },
};

async function fetchKlines(symbol, interval, bars) {
  const out = [];
  let end = Date.now();
  while (out.length < bars) {
    const batch = Math.min(1000, bars - out.length);
    const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${batch}&endTime=${end}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${symbol} ${interval}: HTTP ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows) || !rows.length) break;
    out.unshift(...rows.map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })));
    end = +rows[0][0] - 1;
    if (rows.length < batch) break;
  }
  return out;
}

export async function ensureData({ symbols = SYMBOLS, tfs = Object.keys(TFS), force = false } = {}) {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const datasets = [];
  for (const tf of tfs) {
    for (const symbol of symbols) {
      const file = path.join(OUT_DIR, `${symbol}-${tf}.json`);
      let candles = null;
      if (!force) {
        try {
          const raw = await fs.readFile(file, 'utf8');
          candles = JSON.parse(raw);
        } catch { candles = null; }
      }
      if (!candles || candles.length < 200) {
        candles = await fetchKlines(symbol, TFS[tf].binance, TFS[tf].bars);
        await fs.writeFile(file, JSON.stringify(candles));
        console.log(`fetched ${symbol} ${tf}: ${candles.length} bars`);
      }
      if (candles.length >= 300) datasets.push({ symbol, tf, candles });
    }
  }
  return datasets;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const symbols = process.argv.slice(2).length ? process.argv.slice(2) : SYMBOLS;
  ensureData({ symbols }).then((sets) => {
    console.log(`ready: ${sets.length} datasets`);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
