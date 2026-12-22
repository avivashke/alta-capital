// Layer manifest + report — counts every layer table and the JSON snapshots,
// writes reports/layers-manifest.json and logs a report row.
// Usage: DB_MODE=local node scripts/layers/manifest.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { layerSummary, logReport } from '../../src/layers.js';

const files = async (dir) => { try { return (await fs.readdir(dir)).filter((f) => !f.startsWith('_') && f !== 'README.md'); } catch { return []; } };

const summary = await layerSummary();
const out = { generatedAt: new Date().toISOString(), layers: summary.layers, files: {} };
for (const [key, def] of Object.entries((await import('../../src/layers.js')).LAYERS)) {
  if (key === 'raw' || key === 'features') out.files[key] = (await files(def.folder)).length;
}
await fs.mkdir('reports', { recursive: true });
await fs.writeFile(path.join('reports', 'layers-manifest.json'), JSON.stringify(out, null, 2));
await logReport({ name: 'layers-manifest', kind: 'stage4', path: 'reports/layers-manifest.json', summary: Object.fromEntries(Object.entries(summary.layers).map(([k, v]) => [k, v.rows])) });
console.log(JSON.stringify(out, null, 1));
