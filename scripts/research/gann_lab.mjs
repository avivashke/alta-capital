// Headless Gann proof lab: runs every configuration on real history for a set of assets
// and writes the verdicts to data/research/gann-lab.json. Same code path as the UI card,
// so the numbers in the panel can be reproduced from the terminal.
//
//   node scripts/research/gann_lab.mjs                 # default asset set
//   node scripts/research/gann_lab.mjs BTCUSDT NVDA    # specific assets
import fs from 'node:fs/promises';
import path from 'node:path';
import { getCandles } from '../../src/market.js';
import { runGannLab, gannLabHeadline, GANN_LAB_GATES } from '../../src/gann_lab.js';

const DEFAULT_ASSETS = ['BTCUSDT', 'ETHUSDT', 'NVDA', 'SPY', 'GLD', 'EURUSD'];
const assets = process.argv.slice(2).filter((x) => !x.startsWith('--'));
const list = assets.length ? assets : DEFAULT_ASSETS;
const outPath = path.resolve('data/research/gann-lab.json');

const report = {
  generatedAt: new Date().toISOString(),
  gates: GANN_LAB_GATES,
  assets: [],
};

for (const symbol of list) {
  try {
    const candles = await getCandles(symbol, '1d', { limit: 10000, force: false });
    if (!Array.isArray(candles) || candles.length < 200) {
      console.log(`${symbol.padEnd(10)} אין מספיק נרות (${candles?.length || 0}) — דילוג`);
      continue;
    }
    const lab = runGannLab(candles);
    if (!lab.ok) {
      console.log(`${symbol.padEnd(10)} ${lab.error}`);
      continue;
    }
    const passes = lab.rows.filter((r) => r.pass);
    console.log(
      `${symbol.padEnd(10)} ${String(candles.length).padStart(6)} נרות · ${lab.passed}/${lab.tested} מוכחות · ` +
      passes.map((r) => `${r.label} ${Math.round(r.hitRate * 100)}%/lift ${r.lift} (n=${r.samples})`).join(' · '),
    );
    console.log(`           ${gannLabHeadline(lab)}`);
    report.assets.push({
      symbol,
      bars: candles.length,
      from: new Date(lab.from).toISOString().slice(0, 10),
      to: new Date(lab.to).toISOString().slice(0, 10),
      provider: lab.provider,
      synthetic: lab.synthetic,
      pivots: lab.pivots,
      tested: lab.tested,
      passed: lab.passed,
      headline: gannLabHeadline(lab),
      proven: passes.map((r) => ({
        id: r.id, label: r.label, family: r.family, samples: r.samples,
        hitRate: r.hitRate, baseline: r.baseline, lift: r.lift, rule: r.rule,
      })),
      forecast: {
        dates: lab.forecast.dates,
        watch: lab.forecast.watch,
        levels: lab.forecast.levels,
        bias: lab.forecast.bias,
        box: lab.forecast.box,
      },
      rows: lab.rows.map((r) => ({
        id: r.id, label: r.label, family: r.family, samples: r.samples, hits: r.hits,
        hitRate: r.hitRate, baseline: r.baseline, lift: r.lift, pass: r.pass, reasons: r.reasons,
      })),
    });
  } catch (e) {
    console.log(`${symbol.padEnd(10)} שגיאה: ${e.message}`);
  }
}

await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, JSON.stringify(report, null, 2));
console.log(`\nנכתב ${outPath} · ${report.assets.length} נכסים`);
