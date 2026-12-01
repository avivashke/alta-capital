// Does the Gann gate actually improve the forecasts the system emits — per timeframe?
//
// For every asset and every measured timeframe it compares two populations on the asset's
// own history:
//   • WITHOUT gate — every Gann configuration the module can emit (Sq9 45/90/180/360,
//     the three fan angles, the ten time cycles, confluence, box).
//   • WITH gate — only the configurations that beat their own random baseline.
// Both are sample-weighted hit rates with the same baseline, so the comparison is
// apples-to-apples. A timeframe the gate does not improve is reported as such, and a
// timeframe without enough data is reported as unmeasurable — never as a win.
//
//   node scripts/research/gann_gate_compare.mjs                  # default sample, 1d+4h
//   node scripts/research/gann_gate_compare.mjs --tf=4h           # one frame
//   node scripts/research/gann_gate_compare.mjs BTCUSDT NVDA      # specific assets

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { installFileStorage } from '../../runner/localstorage.mjs';

installFileStorage({
  cacheFile: path.join(os.tmpdir(), `alta-gann-compare-${process.pid}.json`),
  seedFile: path.join(process.cwd(), 'data', 'state.json'),
  key: 'alta-capital-firm-v1',
});

const { getCandles } = await import('../../src/market.js');
const { runGannLab } = await import('../../src/gann_lab.js');
const { catalogueSymbols } = await import('../../src/gann_gate_service.js');

const argv = process.argv.slice(2);
const tfArg = argv.find((a) => a.startsWith('--tf='));
const symbolsArg = argv.filter((a) => !a.startsWith('--'));
const DEFAULT_SAMPLE = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'LINKUSDT', 'NVDA', 'AAPL', 'SPY', 'GLD', 'EURUSD', 'JPY', 'BTC', 'ETH'];
const symbols = symbolsArg.length ? symbolsArg.map((s) => s.toUpperCase()) : DEFAULT_SAMPLE;
const tfs = tfArg ? tfArg.slice('--tf='.length).split(',').map((t) => t.trim().toLowerCase()).filter(Boolean) : ['1d', '4h'];
const MIN_BARS = 200;

function weighted(rows) {
  const total = rows.reduce((a, r) => a + (Number(r.samples) || 0), 0);
  if (!total) return { samples: 0, hitRate: 0, baseline: 0, lift: 0 };
  const hit = rows.reduce((a, r) => a + (Number(r.samples) || 0) * (Number(r.hitRate) || 0), 0) / total;
  const base = rows.reduce((a, r) => a + (Number(r.samples) || 0) * (Number(r.baseline) || 0), 0) / total;
  return {
    samples: total,
    hitRate: +hit.toFixed(4),
    baseline: +base.toFixed(4),
    lift: base > 0 ? +(hit / base).toFixed(3) : 0,
  };
}

function aggregate(perAsset) {
  const sum = (key, field) => perAsset.reduce((a, x) => a + (x[key]?.[field] || 0), 0);
  const wavg = (key, field, key2) => {
    const denom = Math.max(1, sum(key, key2));
    return perAsset.length
      ? +(perAsset.reduce((a, x) => a + x[key][field] * x[key][key2], 0) / denom).toFixed(4)
      : 0;
  };
  const agg = {
    assets: perAsset.length,
    levelSamplesWithout: sum('levelsWithout', 'samples'),
    levelSamplesWith: sum('levelsWith', 'samples'),
    levelHitWithout: wavg('levelsWithout', 'hitRate', 'samples'),
    levelHitWith: sum('levelsWith', 'samples') ? wavg('levelsWith', 'hitRate', 'samples') : null,
    levelLiftWithout: wavg('levelsWithout', 'lift', 'samples'),
    levelLiftWith: sum('levelsWith', 'samples') ? wavg('levelsWith', 'lift', 'samples') : null,
    dateSamplesWithout: sum('datesWithout', 'samples'),
    dateSamplesWith: sum('datesWith', 'samples'),
    dateHitWithout: wavg('datesWithout', 'hitRate', 'samples'),
    gatesOpen: perAsset.filter((x) => x.passed > 0).length,
    gatesClosed: perAsset.filter((x) => x.passed === 0).length,
  };
  agg.levelDeltaPct = agg.levelHitWith == null ? null : +((agg.levelHitWith - agg.levelHitWithout) * 100).toFixed(2);
  return agg;
}

function verdictFor(agg) {
  if (!agg.assets) return 'אין מספיק נתונים למדידה במסגרת הזמן הזו';
  if (agg.levelHitWith == null) return 'אין רמות מוכחות להשוואה במסגרת הזמן הזו — השער חוסם את כל הרמות';
  if (agg.levelDeltaPct > 0) return `השער משפר את דיוק הרמות ב-${agg.levelDeltaPct} נקודות אחוז`;
  if (agg.levelDeltaPct === 0) return 'השער לא שינה את דיוק הרמות (0 נקודות אחוז) — אין שיפור';
  return `השער לא שיפר את דיוק הרמות (${agg.levelDeltaPct} נקודות אחוז) — יש לדווח זאת כמו שהוא`;
}

const perTf = {};
for (const tf of tfs) {
  const perAsset = [];
  console.log(`\n===== מסגרת זמן ${tf} =====`);
  for (const symbol of symbols) {
    let candles;
    try {
      candles = await getCandles(symbol, tf, { limit: 10000, force: false });
    } catch (e) {
      console.log(`${symbol.padEnd(10)} ${tf} שגיאת נתונים: ${e.message}`);
      continue;
    }
    if (!Array.isArray(candles) || candles.length < MIN_BARS) {
      console.log(`${symbol.padEnd(10)} ${tf} מדגם קטן (${candles?.length || 0} נרות) — לא נכלל בהשוואה`);
      continue;
    }
    const lab = runGannLab(candles);
    if (!lab.ok) { console.log(`${symbol.padEnd(10)} ${tf} ${lab.error}`); continue; }

    const allRows = lab.rows;
    const provenRows = lab.rows.filter((r) => r.pass);
    const levelAll = weighted(allRows.filter((r) => ['price', 'angleBounce', 'box'].includes(r.family)));
    const levelGated = weighted(provenRows.filter((r) => ['price', 'angleBounce', 'box'].includes(r.family)));
    const timeAll = weighted(allRows.filter((r) => ['time', 'confluence'].includes(r.family)));
    const timeGated = weighted(provenRows.filter((r) => ['time', 'confluence'].includes(r.family)));

    perAsset.push({
      symbol,
      tf,
      bars: candles.length,
      tested: allRows.length,
      passed: provenRows.length,
      levelsWithout: levelAll,
      levelsWith: levelGated,
      datesWithout: timeAll,
      datesWith: timeGated,
      levelUplift: +(levelGated.hitRate - levelAll.hitRate).toFixed(4),
      liftImprovement: +(levelGated.lift - levelAll.lift).toFixed(3),
    });

    console.log(
      `${symbol.padEnd(10)} ${String(candles.length).padStart(6)} נרות · ${provenRows.length}/${allRows.length} מוכחות · ` +
      `רמות: בלי ${(levelAll.hitRate * 100).toFixed(1)}% (lift ${levelAll.lift}) → עם ${levelGated.samples ? `${(levelGated.hitRate * 100).toFixed(1)}% (lift ${levelGated.lift})` : 'אין רמות מוכחות'} · ` +
      `תאריכים: בלי ${(timeAll.hitRate * 100).toFixed(1)}% (lift ${timeAll.lift})${timeGated.samples ? ` → עם ${(timeGated.hitRate * 100).toFixed(1)}%` : ' → עם: אפס תאריכים מוכחים'}`,
    );
  }

  const agg = aggregate(perAsset);
  const verdict = verdictFor(agg);
  perTf[tf] = { tf, symbols, aggregate: agg, verdict, perAsset };

  console.log(`\n— סיכום ${tf} —`);
  console.log(`נכסים: ${agg.assets} · שער פתוח ב-${agg.gatesOpen} · סגור ב-${agg.gatesClosed}`);
  if (!agg.assets) {
    console.log('אין מספיק נתונים למדידה במסגרת הזמן הזו');
  } else {
    console.log(`רמות — בלי שער: ${(agg.levelHitWithout * 100).toFixed(2)}% מתוך ${agg.levelSamplesWithout.toLocaleString('en-US')} מבחנים · lift ${agg.levelLiftWithout}`);
    if (agg.levelHitWith == null) {
      console.log('רמות — עם שער: אין אף רמה מוכחה בנכסים שנבדקו');
    } else {
      console.log(`רמות — עם שער: ${(agg.levelHitWith * 100).toFixed(2)}% מתוך ${agg.levelSamplesWith.toLocaleString('en-US')} מבחנים · lift ${agg.levelLiftWith} · שיפור ${agg.levelDeltaPct > 0 ? '+' : ''}${agg.levelDeltaPct} נקודות אחוז`);
    }
    console.log(`תאריכים — בלי שער: ${(agg.dateHitWithout * 100).toFixed(2)}% מתוך ${agg.dateSamplesWithout.toLocaleString('en-US')} מבחנים · עם שער: ${agg.dateSamplesWith ? `${agg.dateSamplesWith.toLocaleString('en-US')} מבחנים` : 'אפס תאריכים מוכחים'}`);
  }
  console.log(`פסק דין ${tf}: ${verdict}`);
}

const primary = perTf['1d'] || perTf[tfs[0]] || { aggregate: {}, verdict: 'לא נמדד', perAsset: [], symbols };
const outPath = path.resolve('data/research/gann-gate-comparison.json');
await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, JSON.stringify({
  generatedAt: new Date().toISOString(),
  tfs,
  perTf,
  // Back-compat: the top-level fields describe the 1d measurement.
  symbols: primary.symbols,
  aggregate: primary.aggregate,
  verdict: primary.verdict,
  perAsset: primary.perAsset,
}, null, 2));
console.log(`\nנכתב ${outPath}`);

// Explicit, machine-readable statement per frame — "not improved" is a valid result.
console.log('\n===== הצהרה לכל מסגרת =====');
for (const tf of tfs) {
  const p = perTf[tf];
  const withSamples = p.aggregate.levelSamplesWith || 0;
  console.log(`${tf}: ${p.verdict}${withSamples ? ` (${withSamples} מבחנים עם שער)` : ' — אין מבחנים עם שער'}`);
}
process.exit(0);
