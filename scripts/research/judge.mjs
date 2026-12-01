#!/usr/bin/env node
// The one step the optimizer is not allowed to do itself: judge a single candidate on the holdout.
//
// The optimizer ranks on the training slice. This tool takes exactly one candidate — by default the
// current leaderboard top under the declared rule — runs the full book ONCE on the holdout, prints
// gate (א) numbers and the payout, and records the judgment. Nothing is deployed from here.
//
//   node scripts/research/judge.mjs --top              # show the candidate that would be judged
//   node scripts/research/judge.mjs --top --confirm     # judge it (one holdout run)
//   node scripts/research/judge.mjs --id <id> --confirm # judge a specific leaderboard row

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = path.join(ROOT, 'data', 'research');
const CANDLE_DIR = path.join(DIR, 'candles');
const BOARD = path.join(DIR, 'leaderboard.json');
const TARGET_PAYOUT = 1958;

const argv = process.argv.slice(2);
const CONFIRM = argv.includes('--confirm');
const idArg = argv.indexOf('--id');
const wantId = idArg >= 0 ? argv[idArg + 1] : null;

const board = JSON.parse(fs.readFileSync(BOARD, 'utf8'));
const entries = board.entries || [];
const candidate = wantId ? entries.find((e) => e.id === wantId) : entries.find((e) => e.admissible);
if (!candidate) {
  console.log('no candidate on the leaderboard matches that selection');
  process.exit(1);
}

console.log(`candidate ${candidate.id} · ${candidate.cfg.strategies.join('+')} @ ${candidate.cfg.volTargetPct}% · legs ${candidate.cfg.legCount} · cap ${candidate.cfg.maxPerSymbol} · exits ${candidate.cfg.manage ? JSON.stringify(candidate.cfg.manage) : 'default'}`);
console.log(`WALK-FORWARD: weakest fold $${candidate.weakestFold} · median fold $${candidate.medianFold} · positive folds ${candidate.positiveFolds}`);
for (const f of candidate.folds || []) console.log(`  fold ${f.i}: pass ${f.pass}% · breach ${f.breach}% · trades ${f.trades} · cycles ${f.cycles} (passed ${f.passed}) · payout $${f.payout}`);
console.log(`TRAIN: success ${candidate.trainPass}% · breach ${candidate.trainBreach}% · payout $${candidate.trainPayout} · max lev ${candidate.maxLev}x · lev breaches ${candidate.levBreaches}`);
console.log(`params: ${JSON.stringify(candidate.cfg.params)}`);

if (!CONFIRM) {
  console.log('\n(dry run — add --confirm to spend the single holdout judgment on this candidate)');
  process.exit(0);
}

const { getCandles } = await import('../../src/market.js');
const { buildBook } = await import('../../src/book_builder.js');
const { PROP_FIRM_PROFILES, NOSTRO_DEEP_SYMBOLS, DEFAULT_NOSTRO_RULES } = await import('../../src/nostro.js');

const FIRM = PROP_FIRM_PROFILES.find((f) => f.id === 'ftmo') || PROP_FIRM_PROFILES[0];
const RULES = { ...DEFAULT_NOSTRO_RULES, accountSize: 100000 };

const universe = {};
for (const symbol of NOSTRO_DEEP_SYMBOLS) {
  const file = path.join(CANDLE_DIR, `${symbol.replace(/[^A-Za-z0-9]/g, '_')}_1d.json`);
  const cached = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  if (cached?.candles?.length > 200) universe[symbol] = cached.candles;
  else {
    try {
      const candles = await getCandles(symbol, '1d', { limit: 4000 });
      if (candles?.length > 200) universe[symbol] = candles;
    } catch { /* a missing symbol is simply not part of the book */ }
  }
}

const specs = [];
for (const symbol of Object.keys(universe)) {
  for (const id of candidate.cfg.strategies) {
    specs.push({ symbol, strategyId: id, candles: universe[symbol], params: candidate.cfg.params[id] });
  }
}

const res = buildBook({
  symbolSpecs: specs,
  tf: '1d',
  legCount: candidate.cfg.legCount,
  volTargetPct: candidate.cfg.volTargetPct,
  bars: 4000,
  maxPerSymbol: candidate.cfg.maxPerSymbol,
  manage: candidate.cfg.manage,
  firm: FIRM,
  rules: RULES,
});

if (!res.ok) {
  console.log(`judgment aborted: ${res.reason}`);
  process.exit(1);
}

const h = res.holdout;
const l = res.leverage;
const p = res.payout;
const passesGate = h.passRate >= 50 && h.breachRate <= 15 && h.windows >= 4 && l.leverageBreaches === 0;
const beatsTarget = passesGate && p.medianPayoutUsd > TARGET_PAYOUT;

console.log(`\nHOLDOUT (א): success ${h.passRate}% · unresolved ${h.unresolvedRate}% · breach ${h.breachRate}% · windows ${h.windows}`);
console.log(`leverage: max ${l.maxLeverageUsed}x · min free margin ${l.minFreeMarginPct}% · breaches ${l.leverageBreaches}`);
console.log(`payout: ${p.passed}/${p.cycles} = $${p.medianPayoutUsd}`);
console.log(`gate (א): ${passesGate ? 'PASS' : 'FAIL'} · target >$${TARGET_PAYOUT}: ${beatsTarget ? 'YES' : 'NO'}`);

const out = path.join(DIR, `judgment-${candidate.id}.json`);
fs.writeFileSync(out, JSON.stringify({
  at: Date.now(),
  candidate,
  holdout: h,
  leverage: l,
  payout: p,
  passesGate,
  beatsTarget,
  certified: res.certified,
}, null, 2));
console.log(`recorded: ${path.relative(ROOT, out)}`);
