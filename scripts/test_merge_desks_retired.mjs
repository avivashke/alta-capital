// A merged-away desk (status 'retired', mergedInto set) must never be resurrected by a
// stale live copy on the restart-merge path (mergeDesks / mergeFirmStates).
import assert from 'node:assert/strict';
import { mergeDesks, mergeFirmStates } from '../src/state_merge.js';

let n = 0;
const ok = (msg) => { n += 1; console.log(`ok ${n} - ${msg}`); };

const KEEPER = 'nostro_live_nostro_clone_gann_pro_eth_4h';
const DUP = 'nostro_live_nostro_clone_desk_eth_4h';

// Rich live copy: more history, live status and a newer run stamp.
const liveCopy = {
  id: DUP,
  status: 'live',
  lastRunAt: 1797944049415,
  history: [{ version: 'v1' }, { version: 'v2' }, { version: 'v3' }],
  liveTrades: [{ at: 1, dir: 1, entry: 1, exit: 2 }],
  version: 'v3',
  dryRunCycles: 10,
};
const retiredCopy = {
  id: DUP,
  status: 'retired',
  mergedInto: KEEPER,
  mergedAt: '2026-12-22T15:55:00.000Z',
  lastRunAt: 1797492485402,
};
const keeper = { id: KEEPER, status: 'live', symbol: 'ETHUSDT', tf: '4h', lastRunAt: 1797492485402 };

for (const [label, base, inc] of [
  ['base retired, incoming live', [retiredCopy, keeper], [liveCopy, keeper]],
  ['base live, incoming retired', [liveCopy, keeper], [retiredCopy, keeper]],
]) {
  const out = mergeDesks(base, inc);
  const dup = out.find((d) => d.id === DUP);
  assert.equal(dup.status, 'retired', label);
  assert.equal(dup.mergedInto, KEEPER, label);
  ok(`mergeDesks keeps retired+mergedInto (${label})`);

  const k = out.find((d) => d.id === KEEPER);
  assert.equal(k.status, 'live', label);
  ok(`mergeDesks keeps the keeper live (${label})`);
}

for (const [label, liveSide, retiredSide] of [
  ['local retired, db.json live', 'local', 'json'],
  ['local live, db.json retired', 'json', 'local'],
]) {
  const mkState = (dup) => ({
    updatedAt: '2026-12-22T15:58:00.000Z',
    stateRevision: 10,
    desks: [dup, keeper],
  });
  const base = mkState(liveSide === 'local' ? retiredCopy : liveCopy);
  const incoming = mkState(retiredSide === 'local' ? retiredCopy : liveCopy);
  const out = mergeFirmStates(base, incoming);
  const dup = out.desks.find((d) => d.id === DUP);
  assert.equal(dup.status, 'retired', label);
  assert.equal(dup.mergedInto, KEEPER, label);
  assert.equal(out.desks.filter((d) => d.status === 'live' && d.symbol === 'ETHUSDT').length, 1, label);
  ok(`mergeFirmStates keeps one live ETH desk (${label})`);
}

// A retired desk that carries mergedInto must not be changed back to live even
// when the live copy has a newer run stamp and higher progress score.
const newer = mergeDesks([retiredCopy], [{ ...liveCopy, lastRunAt: 1799999999999, history: [{ version: 'v4' }] }])[0];
assert.equal(newer.status, 'retired');
ok('stale live copy with newer stamp cannot resurrect the retired desk');

console.log(`\n${n} checks passed`);
