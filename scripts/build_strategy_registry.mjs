// Strategy registry builder — assembles data/research/strategy-registry.json (+ a markdown
// report) from the system's actual evidence files. Re-run after any study/ledger change.
// Paper only. promotionAllowed=false everywhere. Nothing here promotes anything.
// Run: /opt/node26/bin/node --no-warnings scripts/build_strategy_registry.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch { return null; }
};
const warnings = [];
const need = (rel, obj) => { if (!obj) warnings.push(`missing evidence file: ${rel}`); return obj; };

const strategies = [];
const push = (e) => strategies.push({
  mtPrep: { state: 'not_started', note: '' },
  ...e,
});

const ledgerState = (rel) => {
  const d = readJson(rel);
  if (!d) return null;
  const trades = d.trades || [];
  let net = 0; let netKnown = false;
  for (const t of trades) {
    const v = t.net ?? t.netPnl ?? t.pnl ?? t.realizedPnl;
    if (typeof v === 'number') { net += v; netKnown = true; }
  }
  return {
    ref: rel, status: d.status || 'open', tradesClosed: trades.length,
    netPnl: netKnown ? +net.toFixed(2) : null,
    promotionAllowed: d.promotionAllowed === true,
  };
};

// ---------- 1. Asset-TA spec families (Rounds 1–3, gate audit 2026-12-25) ----------
const audit = need('reports/asset-ta-gate-audit-2026-12-25.json', readJson('reports/asset-ta-gate-audit-2026-12-25.json'));
if (audit) {
  for (const r of audit.results) {
    const led = ledgerState(`data/forward-ledgers/asset-ta-forward-${r.id}.json`);
    const passed = r.passesRevised === true;
    push({
      id: r.id, name: `${r.technique} · ${r.asset} (${r.round})`,
      family: 'asset_ta', instruments: [r.asset], timeframe: r.id.endsWith('_60m') ? '60m' : '1d',
      origin: `Asset-TA programme ${r.round} (pre-registered rounds)`,
      gateClass: 'short_term',
      backtest: {
        status: passed ? 'pass' : 'fail', reused: true,
        evidence: 'reports/asset-ta-gate-audit-2026-12-25.json',
        metrics: { trades: r.trades, hitRate: r.hitRate, netPnl: r.netPnl, expectancy: r.expectancy, placeboP: r.placeboP, q: r.q },
        note: passed
          ? 'Passed the owner-approved revised gate (failed only the old flat 75% hit gate). Forward ledger opened 2026-12-25.'
          : (r.failsOnlyHitGate ? 'Failed even the revised breakeven gate.' : 'Failed the gate audit (see audit file for per-spec reasons).'),
      },
      forward: led
        ? { status: 'active', ...led, targetTrades: 30, note: 'Runs in the A1 forward-ledgers scheduler (weekdays after US close).' }
        : { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'No forward ledger: gate policy opens ledgers only for passed specs.' },
      status: led ? 'in_forward_proof' : 'failed',
    });
  }
}

// ---------- 2. A2 studies (Rumers Sneaky Pivot, Ziv, US-open) ----------
const a2Studies = [
  { file: 'reports/a2-rumers-sneaky-pivot-2026-12-27.json', family: 'rumers', origin: 'The Rumers (Doug) — Sneaky Pivot, recreated spec, 60m adaptation' },
  { file: 'reports/a2-ziv-hakshorian-2026-12-27.json', family: 'ziv_cycles', origin: 'Ziv Hakshorian (Cycles Trading) — cyclic pullback, public method summaries' },
  { file: 'reports/a2-us-open-2026-12-27.json', family: 'us_open', origin: 'US cash-open family (16:30 IST), house research queue' },
];
for (const st of a2Studies) {
  const d = need(st.file, readJson(st.file));
  if (!d) continue;
  for (const r of d.results) {
    push({
      id: r.id, name: r.label || r.id, family: st.family,
      instruments: [r.symbol], timeframe: r.tf, origin: st.origin,
      gateClass: r.gateClass,
      backtest: {
        status: r.verdict === 'PASS' ? 'pass' : 'fail', reused: true, evidence: st.file,
        metrics: { trades: r.total.trades, hitRate: r.total.hitRate, netPnl: r.total.netPnl, expectancy: r.total.expectancy, placeboP: r.placebo.p, q: r.q },
        note: r.failReasons?.length ? r.failReasons.join('; ') : 'Passed all gates.',
      },
      forward: { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'No forward ledger: backtest gate failed.' },
      status: 'failed',
    });
  }
}

// ---------- 2b. Ziv weekly retest (full-corpus spec, pre-registered 2026-12-27) ----------
{
  const d = need('reports/ziv-wk-retest-proof-v2-2026-12-27.json', readJson('reports/ziv-wk-retest-proof-v2-2026-12-27.json'));
  if (d) {
    for (const r of d.results) {
      const t = r.total;
      const fails = [];
      if (!(t.trades >= 30)) fails.push(`n ${t.trades} < 30`);
      if (!(t.netPnl > 0)) fails.push(`net ${t.netPnl} <= 0`);
      if (!(t.hitRate >= 0.70)) fails.push(`hit ${(t.hitRate ?? 0).toFixed(3)} < 0.70 (gann_swing class)`);
      if (!(r.placebo.p <= 0.05)) fails.push(`placebo p ${r.placebo.p} > 0.05`);
      if (!(r.q <= 0.05)) fails.push(`BH q ${r.q} > 0.05`);
      push({
        id: r.id, name: `Ziv weekly retest \u00b7 ${r.symbol} 1w`, family: 'ziv_cycles',
        instruments: r.symbol === 'POOLED' ? ['SPY', 'QQQ', 'NVDA', 'AAPL', 'MSFT'] : [r.symbol], timeframe: '1w',
        origin: 'Ziv Hakshorian (Cycles Trading) \u2014 weekly retest system, full teaching corpus (METHOD-KB 2026-12-27)',
        gateClass: 'gann_swing',
        backtest: {
          status: 'fail', reused: false, evidence: 'reports/ziv-wk-retest-proof-v2-2026-12-27.json',
          metrics: { trades: t.trades, hitRate: t.hitRate, netPnl: t.netPnl, expectancy: t.expectancy, placeboP: r.placebo.p, q: r.q },
          note: `Failed the gate: ${fails.join('; ')}. Prereg: reports/ziv-wk-retest-preregistration-v2-2026-12-27.md. Pooled net is positive (+$99,954, PF 8.67, hit 0.407 \u2014 close to Ziv's own stated ~40% model) but the shift-placebo cannot distinguish the system from random-entry long holds in the same names (pooled placebo mean +$139,580 > real net), n=27 pooled is below 30, and the profit is concentrated in AAPL/MSFT long holds (survivorship-prone universe). No forward ledger, no MT5 export.`,
        },
        forward: { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'No forward ledger: backtest gate failed.' },
        status: 'failed',
      });
    }
  }
}

// ---------- 3. Box Theory (fresh run 2026-12-27) ----------
for (const [file, variant] of [['reports/a2-box-a-2026-12-27.json', 'A (blind)'], ['reports/a2-box-b-2026-12-27.json', 'B (confirmation)']]) {
  const d = need(file, readJson(file));
  if (!d) continue;
  for (const r of d.results) {
    const led = ledgerState(`data/research/a2-forward-ledgers/box-a-${r.id}.json`);
    push({
      id: r.id, name: `Box Theory ${variant} · ${r.symbol} 1h`, family: 'rumers_box',
      instruments: [r.symbol], timeframe: '1h',
      origin: 'Doug (The Rumers) — Box Theory, 60-minute adaptation (pre-registered 2026-12-27)',
      gateClass: 'short_term',
      backtest: {
        status: r.verdict === 'PASS' ? 'pass' : 'fail', reused: false, evidence: file,
        metrics: { trades: r.total.trades, hitRate: r.total.hitRate, netPnl: r.total.netPnl, expectancy: r.total.expectancy, placeboP: r.placebo.p, q: r.q },
        note: r.failReasons?.length ? r.failReasons.join('; ') : 'Passed all gates. Expectancy is thin (+$3.58/trade on $10k) — the forward ledger is the arbiter.',
      },
      forward: led
        ? { status: 'active', ...led, targetTrades: 30, note: 'Forward runner: scripts/research/a2/box_forward_run.mjs (systemd timer, hourly on weekdays).' }
        : { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'No forward ledger: backtest gate failed.' },
      status: led ? 'in_forward_proof' : 'failed',
    });
  }
}

// ---------- 4. Nostro templates (forward proof = challenge simulation) ----------
const NOSTRO = [
  ['nostro_iron_vol_eth4h', 'Nostro Iron · ETH 4h Vol Breakout', 'vol_breakout', 'ETHUSDT', '4h'],
  ['nostro_btc_st_4h', 'Nostro Alpha · BTC 4h Supertrend ADX', 'supertrend_adx', 'BTCUSDT', '4h'],
  ['nostro_nvda_macd_1d', 'Nostro Turbo · NVDA 1d MACD Swing', 'macd_swing', 'NVDA', '1d'],
  ['nostro_gann_pro_gld1d', 'Nostro Gold · GLD 1d Gann Pro', 'gann_pro_confluence', 'GLD', '1d'],
  ['nostro_gann_pro_btc4h', 'Nostro Gann Pro · BTC 4h Confluence', 'gann_pro_confluence', 'BTCUSDT', '4h'],
  ['nostro_eth_st_4h', 'Nostro Gamma · ETH 4h Supertrend ADX', 'supertrend_adx', 'ETHUSDT', '4h'],
  ['nostro_spy_ema_1d', 'Nostro Index · SPY 1d EMA Trend', 'ema_trend', 'SPY', '1d'],
  ['nostro_gann_pro_sol1d', 'Nostro Gann Pro · SOL 1d Confluence', 'gann_pro_confluence', 'SOLUSDT', '1d'],
];
const chal = need('data/research/nostro-challenge-status.json', readJson('data/research/nostro-challenge-status.json'));
const chalByBot = {};
for (const a of chal?.accounts || []) {
  chalByBot[a.botId] = chalByBot[a.botId] || [];
  chalByBot[a.botId].push(a);
}
for (const [id, name, strat, sym, tf] of NOSTRO) {
  const accs = chalByBot[id] || [];
  push({
    id, name, family: 'nostro', instruments: [sym], timeframe: tf,
    origin: `Nostro desk template (engine strategy: ${strat})`,
    gateClass: 'n/a',
    backtest: {
      status: 'not_run', reused: false, evidence: 'src/views/nostro.js (backtest section)',
      metrics: null,
      note: 'The UI backtest banner numbers are historical screening output, relabeled as backtests on 2026-12-27. They are NOT proof. The proof surface is the forward challenge simulation.',
    },
    forward: accs.length
      ? { status: 'active', ref: 'data/research/nostro-challenge-status.json', accounts: accs.map((a) => ({ firm: a.firmName, status: a.status || 'running', equity: a.equity ?? null })), tradesClosed: accs.reduce((s, a) => s + (a.trades || a.closedTrades || 0), 0), targetTrades: null, note: `${accs.length} simulated prop-firm challenge account(s) running 24/7 on live paper data (FTMO-style rules per firm).` }
      : { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: null, note: 'No challenge account found in the latest status snapshot.' },
    status: 'in_forward_proof',
  });
}

// ---------- 5. Gann forward ledgers ----------
for (const [specId, label, file] of [
  ['cycle_49_type_btcusdt_4h', 'Gann Cycle-49 type · BTCUSDT 4h', 'data/forward-ledgers/cycle_49_type_btcusdt_4h.json'],
  ['gann_time_cycle_voltarget_5x1d', 'Gann time-cycle vol-target · 5×1d basket', 'data/forward-ledgers/gann_time_cycle_voltarget_5x1d.json'],
]) {
  const led = ledgerState(file);
  push({
    id: specId, name: label, family: 'gann', instruments: ['BTCUSDT'], timeframe: specId.includes('4h') ? '4h' : '1d',
    origin: 'Gann programme (pre-registered 2026-12-21)', gateClass: 'gann_swing',
    backtest: {
      status: 'not_run', reused: true, evidence: 'reports/gann-forward-preregistration-btcusdt-4h-cycle-49-type-2026-12-21.json',
      metrics: null, note: 'Owner-directed forward testing under the Gann programme; judged on the forward ledger (70% gate class), not on a standalone backtest.',
    },
    forward: led
      ? { status: 'active', ...led, targetTrades: 30, note: 'Runs in the A1 forward-ledgers scheduler (Gann wrapper).' }
      : { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'Ledger file missing.' },
    status: 'in_forward_proof',
  });
}

// ---------- 6. Gann doctrine / proof-engine families ----------
push({
  id: 'gann_proof_rule_families', name: 'Gann rule families (proof engine: price/time rules, all TFs)',
  family: 'gann', instruments: ['multi'], timeframe: '1d/4h/1w',
  origin: 'Gann doctrine as codified in src/gann + gann_proof_engine', gateClass: 'gann_swing',
  backtest: {
    status: 'fail', reused: true, evidence: 'reports/gann-proof-1d-2026-12-21.json (+4h, 1w)',
    metrics: { trades: null, hitRate: null, netPnl: null, expectancy: null, placeboP: null, q: null },
    note: '391 rule tests across 1d/4h/1w: 0 passed after BH FDR (lift >= 1.15 vs both controls, p <= 0.05, q <= 0.05 required).',
  },
  forward: { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'No forward ledger: proof failed. The two owner-directed Gann ledgers above are the exception and are tracked separately.' },
  status: 'failed',
});
push({
  id: 'pltr_144_gann', name: 'PLTR 144 (Gann 144 count, analysis)',
  family: 'gann', instruments: ['PLTR'], timeframe: '1d',
  origin: 'Gann 144 analysis pipeline (Gannalyst course material)', gateClass: 'gann_swing',
  backtest: {
    status: 'fail', reused: true, evidence: 'reports/gann-proof-1d-2026-12-21.json',
    metrics: null, note: '330 samples: no symbol beat placebos under BH FDR. Remains analysis-only; count-3 reaction pending to ~26 Jan 2027.',
  },
  forward: { status: 'not_applicable', tradesClosed: 0, targetTrades: null, note: 'Analysis-only by owner decision; no trading ledger.' },
  status: 'analysis_only',
});
push({
  id: 'gann_calculation_methods', name: 'Gann calculation methods (Square of 9 / Hexagon, MSJ Jenkins, angles, time cycles)',
  family: 'gann', instruments: ['multi'], timeframe: 'multi',
  origin: 'Integrated calculation engines incl. MSJ_GannSQ9 (see inventory)', gateClass: 'n/a',
  backtest: {
    status: 'not_run', reused: true, evidence: 'reports/gann-calculation-inventory-2026-12-27.md',
    metrics: null, note: 'Calculation/teaching engines feeding the Academy and the Gann map. Not standalone trading strategies; trading rules derived from them enter only through the proof pipeline (see gann_proof_rule_families).',
  },
  forward: { status: 'not_applicable', tradesClosed: 0, targetTrades: null, note: 'Not a trading entity.' },
  status: 'analysis_only',
});
push({
  id: 'gannalyst_course_rules', name: 'Gannalyst course rules (range square, high/low square, descending angles)',
  family: 'gann', instruments: ['multi'], timeframe: 'multi',
  origin: 'Gannalyst course (ganalyst.co.il), lessons transcribed 2026-12-24/25', gateClass: 'gann_swing',
  backtest: {
    status: 'not_run', reused: true, evidence: '~/workspace/research_notes/gannalyst-course/ (notes)',
    metrics: null, note: 'Codable rules captured from the course; not yet isolated into pre-registered specs. The daily-lesson cron keeps adding material; specs must be pre-registered before any test.',
  },
  forward: { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'No ledger until a pre-registered spec passes a backtest.' },
  status: 'candidate',
});

// ---------- 7. Round 4 draft specs (awaiting owner freeze) ----------
for (const [id, name, sym] of [
  ['R4_SPY_RSI2_DEEP_1d', 'Round 4 draft · RSI(2)<5 deep-oversold above EMA200 · SPY', 'SPY'],
  ['R4_QQQ_RSI2_DEEP_1d', 'Round 4 draft · RSI(2)<5 deep-oversold above EMA200 · QQQ', 'QQQ'],
  ['R4_AUDUSD_BOLL_ADX_1d', 'Round 4 draft · Bollinger + ADX filter · AUD/USD', 'AUDUSD'],
]) {
  push({
    id, name, family: 'asset_ta', instruments: [sym], timeframe: '1d',
    origin: 'Asset-TA Round 4 draft pre-registration (in-chat, 2026-12-25)', gateClass: 'short_term',
    backtest: { status: 'not_run', reused: false, evidence: null, metrics: null, note: 'Draft only. Awaiting Aviv\'s freeze decision before any run — running an unfrozen spec would be data mining.' },
    forward: { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'Frozen specs first, backtest second, ledger only on pass.' },
    status: 'draft',
  });
}

// ---------- 8. Desk engine strategies (src/strategies.js) ----------
const DESKS = ['ema_trend', 'rsi_reversion', 'breakout', 'momentum', 'macd_swing', 'gann_swing_sq9', 'gann_time_cycle', 'gann_pro_confluence', 'supertrend_adx', 'mean_reversion_z', 'vol_breakout', 'structure_pullback', 'quant_volatility_stack', 'squeeze_breakout', 'ignition_continuation', 'regime_trend', 'regime_reversion', 'multi_ema_stack', 'sr_level_bounce', 'horizon_alignment'];
for (const id of DESKS) {
  push({
    id: `desk_${id}`, name: `Desk engine · ${id}`, family: 'desk_engine',
    instruments: ['multi'], timeframe: 'multi',
    origin: 'src/strategies.js uniform bot contract (drives the firm\'s paper books/desks)',
    gateClass: 'n/a',
    backtest: {
      status: 'not_run', reused: true, evidence: 'data/research/by-strategy.json',
      metrics: null, note: 'No standalone gate verdict: these run inside the paper firm\'s books, judged on live paper P/L per book. Fold/regime research per strategy lives in by-strategy.json.',
    },
    forward: { status: 'active', ref: 'data/alta.db (firm books)', tradesClosed: null, targetTrades: null, note: 'Forward record = the paper firm itself (110 hub books; restored snapshot main_50k realised −$1,714.07).' },
    status: 'in_forward_proof',
  });
}

// ---------- 9. Buffett-style books / basket overlay / Invo mirror ----------
for (const [id, name] of [['buffett_quality_value', 'Buffett-style Quality Value book'], ['buffett_durable_moat', 'Buffett-style Durable Moat book']]) {
  push({
    id, name, family: 'value_books', instruments: ['US equities'], timeframe: 'long-horizon',
    origin: 'A2 study 5 — fundamentals screen (SEC EDGAR + Yahoo snapshot)', gateClass: 'n/a',
    backtest: { status: 'not_run', reused: true, evidence: 'reports/a2-buffett-books-2026-12-27.md', metrics: null, note: 'A screen, not a backtested strategy; no promotion follows from a screen. Take-profit ABSENT BY METHOD (flagged, never silently added); not registered into the hub (guard conflict, owner exemption required).' },
    forward: { status: 'active', ref: 'reports/a2-buffett-books-2026-12-27.md', tradesClosed: 0, targetTrades: null, note: 'Defined as paper books (holdings listed in the study). Tracking is the book definition itself until the owner rules on hub registration.' },
    status: 'paper_book',
  });
}
push({
  id: 'basket_exit_overlay', name: 'Basket-exit overlay (B1 basket stop $2k best variant)',
  family: 'exit_overlay', instruments: ['ETHUSDT', 'NVDA', 'BTCUSDT', 'AAPL', 'SOLUSDT'], timeframe: '1d',
  origin: 'A2 study 4 — exit-timing experiment over 5 existing legs', gateClass: 'n/a',
  backtest: { status: 'not_run', reused: true, evidence: 'reports/a2-basket-exit-2026-12-27.md', metrics: { trades: 533, hitRate: 0.508, netPnl: 92617.28, expectancy: 173.77, placeboP: null, q: null }, note: 'Experiment result, not a promotion: B1 basket-stop beat the per-position baseline in replay ($92,617 vs $91,430). An overlay on other strategies, not a standalone bot.' },
  forward: { status: 'not_applicable', tradesClosed: 0, targetTrades: null, note: 'No ledger by design (experiment). Adoption into a host strategy requires its own pre-registration.' },
  status: 'candidate',
});
push({
  id: 'invo_mirror', name: 'Invo mirror portfolios (22 Hyperliquid wallets)',
  family: 'copy_mirror', instruments: ['Hyperliquid perps'], timeframe: 'continuous',
  origin: 'Invo Phase-1 verification set (22 wallets); owner overruled 0/22 qualification — paper mirror only, no money in Invo',
  gateClass: 'n/a',
  backtest: { status: 'fail', reused: true, evidence: 'reports/a2-invo-mirror-portfolios-2026-12-27.md', metrics: null, note: 'Phase-1 verification: 0/22 wallets qualified; Alta\'s own check already failed their displayed returns. The mirror exists to measure them forward, honestly.' },
  forward: { status: 'active', ref: 'src/invo_mirror_books.js', tradesClosed: null, targetTrades: null, note: '22 paper mirror books with a 60s planner (max $250/position, SL 1.5% / TP 3.5% per policy). Paper only.' },
  status: 'in_forward_proof',
});

// ---------- Indicator-combination setups, batch 1 (pre-registered 2026-12-27) ----------
{
  const d = need('reports/indicator-combos-proof-2026-12-27.json', readJson('reports/indicator-combos-proof-2026-12-27.json'));
  if (d) {
    for (const r of d.results) {
      const passed = r.verdict === 'PASS';
      push({
        id: r.series, name: `${r.setup} · ${r.symbol} ${r.tf} (indicator combos batch 1)`, family: 'indicator_combos',
        instruments: [r.symbol], timeframe: r.tf,
        origin: 'Indicator-combination programme (owner directive 2026-12-27) — pre-registered in reports/indicator-combos-preregistration-2026-12-27.md',
        gateClass: 'short_term',
        backtest: {
          status: passed ? 'pass' : 'fail', reused: false, evidence: 'reports/indicator-combos-proof-2026-12-27.json',
          metrics: { trades: r.total.trades, hitRate: r.total.hitRate, netPnl: r.total.netPnl, oosNet: r.oosNet, profitFactor: r.total.profitFactor, placeboP: r.placebo.p, q: r.q },
          note: r.failReasons?.length ? `Failed the gate: ${r.failReasons.join('; ')}. Setup: ${r.name}.` : `Passed all gates. Setup: ${r.name}.`,
        },
        forward: passed
          ? { status: 'eligible', tradesClosed: 0, targetTrades: 30, note: 'Eligible for a forward paper ledger (gate passed).' }
          : { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'No forward ledger: backtest gate failed.' },
        status: passed ? 'in_forward_proof' : 'failed',
      });
    }
  }
}


// ---------- Horizon Programme (continuous multi-horizon testing, charter 2026-12-27) ----------
{
  const stateH = readJson('data/research/horizon-programme-state.json');
  const proofFiles = fs.readdirSync(path.join(ROOT, 'reports')).filter((f) => /^horizon-programme-proof-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const bySeries = {};
  for (const f of proofFiles) {
    const d = readJson(`reports/${f}`);
    if (!d) continue;
    for (const r of d.results || []) bySeries[r.series] = { ...r, evidence: `reports/${f}` };
  }
  // Catalogue mirrors SPECS in scripts/horizon_programme.mjs — sync is asserted
  // by scripts/test_horizon_programme.mjs.
  const HSPECS = [
    { series: 'HS1_EmaFastCrossRsi_BTC_1h', spec: 'HS1', horizon: 'short', gateClass: 'short_term', symbols: ['BTCUSDT'], tf: '1h' },
    { series: 'HS1_EmaFastCrossRsi_ETH_1h', spec: 'HS1', horizon: 'short', gateClass: 'short_term', symbols: ['ETHUSDT'], tf: '1h' },
    { series: 'HS2_SqueezeBreakout_BTC_1h', spec: 'HS2', horizon: 'short', gateClass: 'short_term', symbols: ['BTCUSDT'], tf: '1h' },
    { series: 'HS2_SqueezeBreakout_ETH_1h', spec: 'HS2', horizon: 'short', gateClass: 'short_term', symbols: ['ETHUSDT'], tf: '1h' },
    { series: 'HS3_ConnorsRsi2_BTC_4h', spec: 'HS3', horizon: 'short', gateClass: 'short_term', symbols: ['BTCUSDT'], tf: '4h' },
    { series: 'HS3_ConnorsRsi2_ETH_4h', spec: 'HS3', horizon: 'short', gateClass: 'short_term', symbols: ['ETHUSDT'], tf: '4h' },
    { series: 'HS4_DonchianIgnition15m_BTC_15m', spec: 'HS4', horizon: 'short', gateClass: 'short_term', symbols: ['BTCUSDT'], tf: '15m' },
    { series: 'HS4_DonchianIgnition15m_ETH_15m', spec: 'HS4', horizon: 'short', gateClass: 'short_term', symbols: ['ETHUSDT'], tf: '15m' },
    { series: 'HM1_Rsi2AltSwing_SOL_1d', spec: 'HM1', horizon: 'medium', gateClass: 'gann_swing', symbols: ['SOLUSDT'], tf: '1d' },
    { series: 'HM1_Rsi2AltSwing_BNB_1d', spec: 'HM1', horizon: 'medium', gateClass: 'gann_swing', symbols: ['BNBUSDT'], tf: '1d' },
    { series: 'HM2_BollingerSnapback_BTC_1d', spec: 'HM2', horizon: 'medium', gateClass: 'gann_swing', symbols: ['BTCUSDT'], tf: '1d' },
    { series: 'HM2_BollingerSnapback_ETH_1d', spec: 'HM2', horizon: 'medium', gateClass: 'gann_swing', symbols: ['ETHUSDT'], tf: '1d' },
    { series: 'HL1_WeeklyEmaTrend_POOLED_1w', spec: 'HL1', horizon: 'long', gateClass: 'gann_swing', symbols: ['BTCUSDT', 'ETHUSDT'], tf: '1w' },
    { series: 'HL2_WeeklyDonchianTrend_POOLED_1w', spec: 'HL2', horizon: 'long', gateClass: 'gann_swing', symbols: ['BTCUSDT', 'ETHUSDT'], tf: '1w' },
  ];
  const HORIZON_ORIGIN = 'Horizon Programme (owner directive 2026-12-27) — charter reports/horizon-programme-charter-2026-12-27.md, pre-registered in reports/horizon-programme-preregistration-2026-12-27.md';
  for (const sp of HSPECS) {
    const r = bySeries[sp.series];
    const st = stateH?.series?.[sp.series];
    if (r) {
      const passed = r.verdict === 'PASS';
      const observing = r.verdict === 'OBSERVATION';
      const ledH = passed ? ledgerState(`data/forward-ledgers/horizon-forward-${sp.series}.json`) : null;
      push({
        id: r.series, name: `${r.spec} · ${r.symbol} ${r.tf} (horizon programme, ${r.horizon})`, family: 'horizon_programme',
        instruments: r.symbols, timeframe: r.tf, horizon: r.horizon, origin: HORIZON_ORIGIN, gateClass: r.gateClass,
        backtest: {
          status: passed ? 'pass' : observing ? 'observation' : 'fail', reused: false, evidence: r.evidence,
          metrics: { trades: r.total.trades, hitRate: r.total.hitRate, netPnl: r.total.netPnl, oosNet: r.oosNet, expectancy: r.total.expectancy, profitFactor: r.total.profitFactor, placeboP: r.placebo.p, q: r.q },
          note: `${r.name}. ${passed ? 'Passed the family gate.' : `Verdict ${r.verdict}: ${(r.failReasons || []).join('; ')}.`}`,
        },
        forward: passed
          ? (ledH
            ? { status: 'active', ...ledH, targetTrades: 30, note: 'Forward runner: scripts/horizon_forward_ledger_run.mjs (systemd timer alta-horizon-forward-hm1.timer, daily after the UTC day close).' }
            : { status: 'eligible', tradesClosed: 0, targetTrades: 30, note: 'Eligible for a forward paper ledger (gate passed). Ledger wiring is a separate step under the existing rules.' })
          : observing
            ? { status: 'not_applicable', tradesClosed: 0, targetTrades: null, note: 'Backtest observation only (pooled n < 30): no gate verdict, no ledger. Re-counted by the programme runner as history grows.' }
            : { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'No forward ledger: backtest gate failed.' },
        status: passed ? 'in_forward_proof' : observing ? 'analysis_only' : 'failed',
      });
    } else if (st) {
      const awaiting = st.status === 'awaiting_data';
      const observing = st.status === 'observing';
      push({
        id: sp.series, name: `${sp.spec} · ${sp.symbols.join('+')} ${sp.tf} (horizon programme, ${sp.horizon})`, family: 'horizon_programme',
        instruments: sp.symbols, timeframe: sp.tf, horizon: sp.horizon, origin: HORIZON_ORIGIN, gateClass: sp.gateClass,
        backtest: {
          status: observing ? 'observation' : 'not_run', reused: false, evidence: 'reports/horizon-programme-preregistration-2026-12-27.md', metrics: null,
          note: awaiting
            ? `Frozen spec, awaiting data sufficiency: ${(st.shortfalls || []).map((x) => `${x.symbol} ${x.have}/${x.need} bars`).join(', ')}. The programme runner tests it in the first run where its BH family is fully sufficient.`
            : observing
              ? `Frozen LONG spec in backtest observation: pooled trades ${st.pooledTrades ?? '—'}/30 on current history. The frozen gate runs once when both LONG-1 series reach pooled n >= 30.`
              : 'Frozen spec; data-sufficient, awaiting its family run.',
        },
        forward: observing
          ? { status: 'not_applicable', tradesClosed: 0, targetTrades: null, note: 'Observation only — no ledger.' }
          : { status: 'blocked_by_gate', tradesClosed: 0, targetTrades: 30, note: 'No ledger until the frozen spec passes its gate.' },
        status: observing ? 'analysis_only' : 'candidate',
      });
    }
  }
}

// ---------- MT prep worked example ----------
const e1 = strategies.find((s) => s.id === 'E1_SPY_RSI2_1d');
if (e1) e1.mtPrep = { state: 'spec_exported', note: 'Worked example for the MetaTrader bridge: mt-bridge/exports/E1_SPY_RSI2_1d.strategy.json (demo-only preparation).' };

// ---------- Write outputs ----------
const byStatus = {};
for (const s of strategies) byStatus[s.status] = (byStatus[s.status] || 0) + 1;
const registry = {
  version: 'strategy-registry-1.0.0',
  generatedAt: new Date().toISOString(),
  paperOnly: true,
  promotionAllowed: false,
  honestyRule: 'Backtest results are historical screening. Forward paper ledgers / challenge accounts are the proof surface. Nothing here is live.',
  gatePolicy: {
    gann_swing: 'hit >= 0.70 + net > 0 after friction + placebo p <= 0.05 + BH q <= 0.05 + n >= 30',
    short_term: 'bottom line: net > 0 after friction + positive expectancy + placebo p <= 0.05 + BH q <= 0.05 + n >= 30 (hit rate is not a criterion)',
  },
  counts: { total: strategies.length, byStatus },
  warnings,
  strategies,
};
fs.writeFileSync(path.join(ROOT, 'data', 'research', 'strategy-registry.json'), JSON.stringify(registry, null, 2) + '\n');

const L = [];
L.push('# Alta strategy registry — 2026-12-27', '');
L.push(`Generated by \`scripts/build_strategy_registry.mjs\`. Paper only; promotionAllowed=false. ${strategies.length} strategy entities.`, '');
L.push('**Honesty rule:** backtests are historical screening; forward paper ledgers and the Nostro challenge accounts are the proof surface.', '');
L.push('| Strategy | Family | TF | Backtest | Forward | Status |');
L.push('|---|---|---|---|---|---|');
for (const s of strategies) {
  const bt = s.backtest.status === 'pass' ? `PASS (net $${s.backtest.metrics?.netPnl ?? '—'})`
    : s.backtest.status === 'fail' ? `FAIL${s.backtest.metrics?.netPnl != null ? ` (net $${s.backtest.metrics.netPnl})` : ''}`
    : s.backtest.status;
  const fw = s.forward.status === 'active' ? `active (${s.forward.tradesClosed ?? '—'}${s.forward.targetTrades ? `/${s.forward.targetTrades}` : ''} trades)` : s.forward.status;
  L.push(`| ${s.name} | ${s.family} | ${s.timeframe} | ${bt} | ${fw} | ${s.status} |`);
}
L.push('', '## Counts', '', '```json', JSON.stringify(byStatus, null, 1), '```', '');
if (warnings.length) L.push('## Warnings', '', ...warnings.map((w) => `- ${w}`), '');
L.push('Full machine-readable registry: `data/research/strategy-registry.json`.', '');
fs.writeFileSync(path.join(ROOT, 'reports', 'strategy-registry-2026-12-27.md'), L.join('\n'));
console.log(JSON.stringify({ ok: true, total: strategies.length, byStatus, warnings }));
