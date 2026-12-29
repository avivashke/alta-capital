// Self-test for the shadow checker's comparator, using REAL recorded data:
// the 77 HM1 backtest trades from the frozen gate proof
// (reports/horizon-programme-proof-2026-12-27.json, extracted verbatim into
// fixtures/hm1-proof-trades.json). This exercises ONLY the checker's own
// comparison logic (compareExecution in shadow-check.mjs) — no repo strategy
// code is imported or executed here. The full replay self-test lives in
// shadow-check.mjs --selftest-replay and runs on the ASUS at install time.
//
// Run: node selftest-comparator.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareExecution } from './shadow-check.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOUR = 3600e3;
const DAY = 24 * HOUR;
let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
};

const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'hm1-proof-trades.json'), 'utf8'));
check('fixture carries the full recorded proof', fixture.trades.length === 77 && fixture.total.trades === 77,
  `${fixture.trades.length} recorded trades, gate verdict ${fixture.verdict}`);

// Expected signals in the checker's shape, straight from the recorded proof.
const expectedAll = fixture.trades.map((t) => ({
  entryAt: t.entryAt, side: t.side, entryPx: null, exitAt: t.exitAt, exitPx: null,
}));
// A demo venue that executed a position 6h after the paper entry and closed
// it 6h after the paper exit — inside every tolerance the checker allows.
const asActual = (e, i) => ({
  openTs: new Date(Date.parse(e.entryAt) + 6 * HOUR).toISOString(),
  closeTs: e.exitAt ? new Date(Date.parse(e.exitAt) + 6 * HOUR).toISOString() : null,
  side: e.side, openPrice: null, closePrice: null, positionId: `fixture-${i}`,
});
const demoStartTs = Date.parse('2018-01-01T00:00:00.000Z');
const afterAll = Date.parse('2026-12-01T00:00:00.000Z'); // after every fixture trade closed

// 1) Quiet window: the strategy produced no signal and nothing executed.
{
  const r = compareExecution([], [], [], { demoStartTs, now: afterAll });
  check('quiet window -> match, no mismatches', r.verdict === 'match' && r.mismatches.length === 0 && r.matched === 0);
}

// 2) Full history, everything executed: all 77 recorded trades match.
{
  const actual = expectedAll.map(asActual);
  const r = compareExecution(expectedAll, actual, [], { demoStartTs, now: afterAll });
  check('all 77 recorded trades executed -> match', r.verdict === 'match' && r.matched === 77 && r.mismatches.length === 0,
    `matched ${r.matched}/77`);
}

// 3) One recorded trade never executed -> exactly one expected-not-executed.
{
  const victim = expectedAll[40];
  const actual = expectedAll.filter((_, i) => i !== 40).map(asActual);
  const r = compareExecution(expectedAll, actual, [], { demoStartTs, now: afterAll });
  const hits = r.mismatches.filter((m) => m.kind === 'expected-not-executed');
  check('one missing execution -> missed-trade, exactly one hit', r.verdict === 'missed-trade' && hits.length === 1 && hits[0].entryAt === victim.entryAt,
    `victim entry ${victim.entryAt}, hits ${JSON.stringify(hits.map((h) => h.entryAt))}`);
}

// 4) A real signal window with NO trades in it stays quiet: the recorded
//    proof has a signal gap between 2026-01-28 (exit) and 2026-10-09 (entry).
{
  const gapExpected = expectedAll.filter((e) => e.entryAt >= '2026-02-01' && e.entryAt < '2026-10-01');
  check('fixture gap window really is empty', gapExpected.length === 0);
  const r = compareExecution(gapExpected, [], [], { demoStartTs: Date.parse('2026-02-01T00:00:00.000Z'), now: Date.parse('2026-09-01T00:00:00.000Z') });
  check('gap window -> match (strategy quiet, correctly reported)', r.verdict === 'match' && r.mismatches.length === 0);
}

// 5) Strategy exited but the demo position was never closed.
{
  const e = { entryAt: '2026-11-01T00:00:00.000Z', side: 1, entryPx: 100, exitAt: '2026-11-05T00:00:00.000Z', exitPx: 101 };
  const a = [{ openTs: '2026-11-01T06:00:00.000Z', closeTs: null, side: 1, openPrice: 100, closePrice: null, positionId: 'x1' }];
  const r = compareExecution([e], [], a, { demoStartTs: Date.parse('2026-10-01T00:00:00.000Z'), now: Date.parse('2026-11-20T00:00:00.000Z') });
  check('unclosed demo position -> missed-trade (close-not-executed)',
    r.verdict === 'missed-trade' && r.mismatches.length === 1 && r.mismatches[0].kind === 'close-not-executed');
}

// 6) A position the strategy opened 12h ago, still open, no fill yet: inside
//    the execution grace window — pending, NOT a fault.
{
  const now = Date.parse('2026-12-29T00:00:00.000Z');
  const e = { entryAt: new Date(now - 12 * HOUR).toISOString(), side: 1, entryPx: 100, exitAt: null, exitPx: null };
  const r = compareExecution([e], [], [], { demoStartTs: now - 30 * DAY, now });
  check('fresh expected position inside grace -> match with pending note',
    r.verdict === 'match' && r.mismatches.length === 0 && r.pending.length === 1);
}

// 7) An execution with no strategy signal behind it is a fault too.
{
  const a = [{ openTs: '2026-11-02T06:00:00.000Z', closeTs: '2026-11-03T06:00:00.000Z', side: 1, openPrice: 100, closePrice: 99, positionId: 'rogue' }];
  const r = compareExecution([], a, [], { demoStartTs: Date.parse('2026-10-01T00:00:00.000Z'), now: afterAll });
  check('rogue execution -> missed-trade (executed-not-expected)',
    r.verdict === 'missed-trade' && r.mismatches.length === 1 && r.mismatches[0].kind === 'executed-not-expected');
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
