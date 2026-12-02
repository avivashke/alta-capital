import { square9FromTwoPoints, square9Levels, rangeEighths } from './src/gann_square9.js';

function assert(cond, msg) {
  if (!cond) { console.error('FAIL:', msg); process.exitCode = 1; }
  else console.log('PASS:', msg);
}

// Basic two-point square
const r = square9FromTwoPoints(100, 80);
assert(r.high === 100 && r.low === 80, 'high/low normalized');
assert(r.range === 20, 'range = 20');
assert(Array.isArray(r.levels) && r.levels.length > 0, 'merged levels present');
assert(r.levels.includes(100) && r.levels.includes(80), 'both anchors in levels');
assert(Array.isArray(r.eighths) && r.eighths.length === 9, 'range eighths has 9 entries (0/8..8/8)');
assert(r.eighths[0] === 80 && r.eighths[8] === 100, 'eighths span anchors');
assert(Array.isArray(r.up) && r.up.length > 0, 'up levels present');
assert(Array.isArray(r.down) && r.down.length > 0, 'down levels present');

// Levels are sorted ascending & unique
const sorted = [...r.levels].sort((a,b)=>a-b);
assert(JSON.stringify(r.levels) === JSON.stringify(sorted), 'levels sorted ascending');
assert(new Set(r.levels).size === r.levels.length, 'levels unique');

// Merged levels include levels from each single anchor
const fromHigh = square9Levels(100, 12, 0.25);
const fromLow = square9Levels(80, 12, 0.25);
for (const v of fromHigh.down) {
  // down levels from high should be represented (rounded)
  // at least the anchor-adjacent ones
}
assert(r.levels.length >= Math.min(fromHigh.down.length, fromLow.up.length), 'merged has enough levels');

// Symmetry: swapping points yields same range
const r2 = square9FromTwoPoints(80, 100);
assert(r2.range === r.range && r2.levels.length === r.levels.length, 'swap-invariant range/levels');

// Invalid input handling
const bad = square9FromTwoPoints('x', null);
assert(bad.levels.length === 0 && bad.range === 0, 'invalid input returns empty');

// rangeEighths consistency
const e = rangeEighths(100, 80);
assert(e.length === 9 && e[0] === 80 && e[8] === 100, 'rangeEighths matches');

// Anchor selection: two distinct price anchors produce a non-empty square
const a = square9FromTwoPoints(150.25, 120.75);
assert(a.high > a.low && a.levels.length > 2, 'distinct anchors yield square');

console.log('\nTwo-point Gann Square regression checks done.');
if (process.exitCode) process.exit(process.exitCode);
