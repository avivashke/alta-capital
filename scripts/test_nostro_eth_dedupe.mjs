// Pre-registered Nostro ETH de-duplication (reports/profitability-preregistration-2026-12-22.md, C).
import assert from 'node:assert/strict';
import { mergeDuplicateNostroDesks, dedupeMergedDesks, buildNostroBotsFromExistingDesks } from '../src/nostro.js';

let n = 0;
const ok = (msg) => { n += 1; console.log(`ok ${n} - ${msg}`); };
const mk = (id, extra = {}) => ({ id, symbol: 'ETHUSDT', tf: '4h', strategyId: 'breakout', status: 'live', ...extra });

const desks = [mk('keeper', { createdAt: 1 }), mk('clone', { createdAt: 2 })];

const r = mergeDuplicateNostroDesks(desks, 'keeper', 'clone');
assert.equal(r.ok, true);
ok('merge accepts two desks with the same signature');

const clone = desks.find((d) => d.id === 'clone');
assert.equal(clone.status, 'retired');
assert.equal(clone.mergedInto, 'keeper');
ok('merged desk is retired and points to the keeper');

const keeper = desks.find((d) => d.id === 'keeper');
assert.equal(keeper.status, 'live');
ok('keeper stays live');

assert.equal(dedupeMergedDesks(desks).length, 1);
ok('dedupe drops the merged desk from exposure');

const bad = mergeDuplicateNostroDesks([mk('a'), mk('b', { tf: '1d' })], 'a', 'b');
assert.equal(bad.ok, false);
assert.equal(bad.reason, 'signature-mismatch');
ok('merge refuses desks with different signatures');

const bots = buildNostroBotsFromExistingDesks([mk('keeper', { riskPerTrade: 0.009 }), { ...mk('clone'), mergedInto: 'keeper' }], []);
assert.equal(bots.filter((b) => b.sourceDeskId === 'clone').length, 0);
ok('merged desk never becomes a Nostro clone bot');

console.log(`\n${n} checks passed`);
