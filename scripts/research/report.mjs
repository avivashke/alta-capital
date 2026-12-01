#!/usr/bin/env node
// Print the leaderboard with every number a candidate was ranked on: all five walk-forward folds
// and every regime period. No em dashes, no missing cells — if a value is not stored, compute it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const board = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/research/leaderboard.json'), 'utf8'));
const verdict = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/research/verdict.json'), 'utf8'));
const limit = Number(process.argv[2] || 5);

console.log(`rule: ${board.rule}`);
console.log(`verdict tighten: ${JSON.stringify(verdict.tighten)}`);
console.log('');
for (const [i, e] of board.entries.slice(0, limit).entries()) {
  const folds = e.folds || [];
  const regimes = e.regimes || [];
  console.log(`#${i + 1} ${e.admissible ? 'ADMIT' : 'reject'} · ${e.cfg.strategies.join('+')} @${e.cfg.volTargetPct}% · legs ${e.cfg.legCount} · cap ${e.cfg.maxPerSymbol} · exits ${e.cfg.manage ? JSON.stringify(e.cfg.manage) : 'default'}`);
  console.log(`   walk-forward: ${folds.map((f) => `F${f.i} ${f.pass}%/${f.trades}tr/$${f.payout}`).join('  ')}`);
  console.log(`   regimes: ${regimes.map((r) => `${r.label} ${r.bars}b ${r.pass}%/${r.trades}tr/$${r.payout}`).join('  ')}`);
  const weakestRegime = regimes.length ? Math.min(...regimes.map((r) => r.payout)) : 0;
  console.log(`   weakest fold $${e.weakestFold} · median fold $${e.medianFold} · weakest regime $${weakestRegime} · train $${e.trainPayout} (${e.trainPass}% pass / ${e.trainBreach}% breach) · max lev ${e.maxLev}x · levBreaches ${e.levBreaches}`);
  console.log('');
}
const adm = board.entries.filter((e) => e.admissible).length;
console.log(`entries ${board.entries.length} · admissible ${adm} · updated ${new Date(board.updatedAt).toISOString()}`);
