// Layer 1 — raw market data.
// Fetches OHLCV from Binance public (no key needed) and stores it twice:
//   - SQL  raw_bars      (data/alta.db, source of truth)
//   - JSON data/raw/<SYMBOL>_<tf>.json + data/raw/_manifest.json (AI/human friendly mirror)
// Usage: node scripts/layers/ingest_raw.mjs [--bars=1000] [--symbols=BTCUSDT,ETHUSDT] [--tfs=15m,1h,4h,1d]
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureLayerSchema, writeRawBars } from '../../src/layers.js';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};
const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'data', 'raw');
const SYMBOLS = arg('symbols', 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT').split(',').map((s) => s.trim()).filter(Boolean);
const TFS = arg('tfs', '15m,1h,4h,1d').split(',').map((s) => s.trim()).filter(Boolean);
const BARS = Math.min(20000, Math.max(50, Number(arg('bars', 1000)) || 1000));
const BASE = arg('base', 'https://data-api.binance.vision/api/v3/klines');

async function fetchPage(symbol, tf, limit, endTime) {
  const url = `${BASE}?symbol=${symbol}&interval=${tf}&limit=${limit}${endTime ? `&endTime=${endTime}` : ''}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      return rows.map((k) => ({ t: Number(k[0]), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
  return [];
}

// Paginate backwards from now in pages of 1000 (Binance max per call).
async function fetchKlines(symbol, tf, limit) {
  const out = [];
  let endTime = null;
  while (out.length < limit) {
    const page = await fetchPage(symbol, tf, Math.min(1000, limit - out.length), endTime);
    if (!page.length) break;
    out.unshift(...page);
    endTime = page[0].t - 1;
    if (page.length < Math.min(1000, limit - out.length)) break;
    if (out.length < limit) await new Promise((r) => setTimeout(r, 120));
  }
  return out.slice(-limit);
}

async function main() {
  const db = await ensureLayerSchema();
  if (!db) { console.error('SQLite not available (isLocalSql=false)'); process.exit(1); }
  await fs.mkdir(OUT_DIR, { recursive: true });
  const manifest = { updatedAt: new Date().toISOString(), source: BASE, datasets: [] };
  let totalBars = 0;
  for (const symbol of SYMBOLS) {
    for (const tf of TFS) {
      try {
        const bars = await fetchKlines(symbol, tf, BARS);
        if (!bars.length) { console.log(`  skip ${symbol} ${tf}: no bars`); continue; }
        const inserted = writeRawBars(db, symbol, tf, bars, 'binance_public');
        const file = `${symbol}_${tf}.json`;
        await fs.writeFile(path.join(OUT_DIR, file), JSON.stringify({ symbol, tf, source: 'binance_public', fetchedAt: new Date().toISOString(), bars }));
        manifest.datasets.push({ symbol, tf, file, bars: bars.length, firstTs: bars[0].t, lastTs: bars[bars.length - 1].t });
        totalBars += bars.length;
        console.log(`  raw ${symbol} ${tf}: ${bars.length} bars (${inserted} upserted) last=${new Date(bars[bars.length - 1].t).toISOString()}`);
        await new Promise((r) => setTimeout(r, 150));
      } catch (err) {
        console.log(`  FAIL ${symbol} ${tf}: ${err.message}`);
      }
    }
  }
  await fs.writeFile(path.join(OUT_DIR, '_manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`raw layer done: ${manifest.datasets.length} datasets, ${totalBars} bars, table rows=${db.prepare('SELECT COUNT(*) n FROM raw_bars').get().n}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
