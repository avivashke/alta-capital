// Layer 2 — features computed only from raw bars.
// Reads raw_bars (data/alta.db) or the data/raw JSON snapshots, computes
// close, ema50, ema200, atr14, atrPct, rsi14, er20, adx14, writes the SQL
// table `features` and JSON snapshots data/features/<SYMBOL>_<tf>.json.
// Usage: node scripts/layers/build_features.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureLayerSchema, writeFeatures } from '../../src/layers.js';
import { ema, atr, rsi, adx, efficiencyRatio } from '../../src/indicators.js';

const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, 'data', 'raw');
const OUT_DIR = path.join(ROOT, 'data', 'features');
const FEATURE_NAMES = ['close', 'ema50', 'ema200', 'atr14', 'atrPct', 'rsi14', 'er20', 'adx14'];

async function main() {
  const db = await ensureLayerSchema();
  if (!db) { console.error('SQLite not available'); process.exit(1); }
  await fs.mkdir(OUT_DIR, { recursive: true });
  const rawManifest = JSON.parse(await fs.readFile(path.join(RAW_DIR, '_manifest.json'), 'utf8'));
  const manifest = { updatedAt: new Date().toISOString(), features: FEATURE_NAMES, datasets: [] };
  for (const ds of rawManifest.datasets) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(RAW_DIR, ds.file), 'utf8'));
      const bars = raw.bars || [];
      if (!bars.length) continue;
      const closes = bars.map((b) => b.c);
      const e50 = ema(closes, 50);
      const e200 = ema(closes, 200);
      const a14 = atr(bars, 14);
      const r14 = rsi(closes, 14);
      const er20 = efficiencyRatio(closes, 20);
      const adx14 = adx(bars, 14);
      const rows = [];
      let written = 0;
      for (let i = 0; i < bars.length; i++) {
        const f = {
          close: closes[i],
          ema50: e50[i],
          ema200: e200[i],
          atr14: a14[i],
          atrPct: a14[i] != null && closes[i] > 0 ? (a14[i] / closes[i]) * 100 : null,
          rsi14: r14[i],
          er20: er20[i],
          adx14: adx14[i],
        };
        written += writeFeatures(db, ds.symbol, ds.tf, bars[i].t, f);
        if (i >= bars.length - 500) rows.push({ t: bars[i].t, ...f });
      }
      const file = `${ds.symbol}_${ds.tf}.json`;
      await fs.writeFile(path.join(OUT_DIR, file), JSON.stringify({ symbol: ds.symbol, tf: ds.tf, computedAt: new Date().toISOString(), rows }));
      manifest.datasets.push({ symbol: ds.symbol, tf: ds.tf, file, rows: rows.length, lastTs: bars[bars.length - 1].t });
      console.log(`  features ${ds.symbol} ${ds.tf}: ${rows.length} rows saved, ${written} values upserted`);
    } catch (err) {
      console.log(`  FAIL ${ds.symbol} ${ds.tf}: ${err.message}`);
    }
  }
  await fs.writeFile(path.join(OUT_DIR, '_manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`features layer done: ${manifest.datasets.length} datasets, table rows=${db.prepare('SELECT COUNT(*) n FROM features').get().n}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
