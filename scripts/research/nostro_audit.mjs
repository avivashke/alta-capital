// Nostro prop-firm audit on real, long history.
//
// The app used to certify a bot when ONE continuous equity curve over the whole history
// reached the profit target before breaching a limit. That is a lucky-path test. Here every
// template is replayed as a real challenge: a fresh account, the firm's own costs and limits,
// started on many independent dates, with 30- and 90-day horizons — and we report how often
// it actually ends funded.
//
// Usage: node scripts/research/nostro_audit.mjs [--bars=12000] [--tag=nos]

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(new URL('../../', import.meta.url).pathname);
const OUT = '/tmp/alta-nostro';
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};
const BARS = Number(arg('bars', 12000));
const TAG = arg('tag', 'nos');

async function main() {
  const { NOSTRO_BOT_TEMPLATES, PROP_FIRM_PROFILES, DEFAULT_NOSTRO_RULES, evaluateCurveAgainstNostro, auditRollingChallenges, selectChallengeRisk } = await import(path.join(ROOT, 'src/nostro.js'));
  const { getCandles, marketState } = await import(path.join(ROOT, 'src/market.js'));
  const { runBacktest } = await import(path.join(ROOT, 'src/backtest.js'));
  const { defaultsFor, STRATEGIES } = await import(path.join(ROOT, 'src/strategies.js'));
  const { BARS_PER_YEAR } = await import(path.join(ROOT, 'src/config.js'));

  await fs.mkdir(OUT, { recursive: true });
  const results = [];

  for (const tpl of NOSTRO_BOT_TEMPLATES) {
    let candles = [];
    try {
      candles = await getCandles(tpl.symbol, tpl.tf, { limit: BARS, force: true });
    } catch (err) {
      console.log(`${tpl.id}: fetch failed ${err.message}`);
      continue;
    }
    const provider = marketState.provider || 'Live';
    const synthetic = !!marketState.synthetic;
    const params = tpl.params || defaultsFor(tpl.strategyId);
    const cfg = {
      capital: DEFAULT_NOSTRO_RULES.accountSize,
      riskPerTrade: tpl.riskPerTrade,
      feeRate: 0.0004,
      makerFee: 0.00025,
      takerFee: 0.0004,
      spread: 0.001,
      impactFactor: 1.0,
      exchangeFee: 0,
      barsPerYear: BARS_PER_YEAR[tpl.tf] || 8760,
    };
    const span = candles.length
      ? `${new Date(candles[0].t).toISOString().slice(0, 10)}→${new Date(candles.at(-1).t).toISOString().slice(0, 10)}`
      : '—';

    const supportedFirms = PROP_FIRM_PROFILES.filter((f) => (f.supportedKinds || []).includes(/USDT$/.test(tpl.symbol) ? 'crypto' : 'stock'));
    const primaryFirm = supportedFirms[0] || PROP_FIRM_PROFILES[0];
    // Same sizing decision the app makes: chosen on the first 70%, verified on the last 30%.
    const challenge = selectChallengeRisk({ candles, strategyId: tpl.strategyId, params, cfg, tf: tpl.tf, firm: primaryFirm, rules: DEFAULT_NOSTRO_RULES });
    const chosenRisk = challenge?.risk || tpl.riskPerTrade;
    cfg.riskPerTrade = chosenRisk;

    const perFirm = [];
    for (const firm of supportedFirms) {
      const firmRules = {
        accountSize: DEFAULT_NOSTRO_RULES.accountSize,
        phase1TargetPct: firm.phase1TargetPct,
        phase2TargetPct: firm.phase2TargetPct,
        maxDailyLossPct: firm.maxDailyLossPct,
        maxTotalDdPct: firm.maxTotalDdPct,
        minTrades: firm.minTrades,
        minTradingDays: firm.minTradingDays || 0,
        trailingDd: !!firm.trailingDd,
        profitSplitPct: firm.profitSplitPct,
      };
      const firmCfg = {
        ...cfg,
        feeRate: ((firm.commissionBps || 3.5) + (firm.stopSlippageBps || 4) * 0.5) / 10000,
        takerFee: ((firm.commissionBps || 3.5) + (firm.stopSlippageBps || 4) * 0.5) / 10000,
        spread: (firm.spreadBps || 5) / 10000,
      };
      // What the app certified on: one continuous curve over the whole history.
      const full = runBacktest(candles, tpl.strategyId, params, firmCfg);
      const single = evaluateCurveAgainstNostro(full.curve || [], full.trades || [], firmRules);
      const rolling = auditRollingChallenges({
        candles,
        strategyId: tpl.strategyId,
        params,
        cfg,
        tf: tpl.tf,
        firm,
        rules: DEFAULT_NOSTRO_RULES,
      });
      perFirm.push({
        firmId: firm.id,
        firmName: firm.name,
        singlePathStatus: single.status,
        singlePathBreached: single.breached || null,
        singlePathDd: single.maxTotalDdPct,
        fullReturnPct: single.totalReturnPct,
        rollingWindows: rolling.windows,
        rollingPassRate: rolling.passRate,
        rollingBreachRate: rolling.breachRate,
        rollingMedianDd: rolling.medianMaxDd,
        byHorizon: rolling.byHorizon,
      });
    }

    const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
    const row = {
      id: tpl.id,
      name: tpl.name,
      symbol: tpl.symbol,
      tf: tpl.tf,
      strategyId: tpl.strategyId,
      params,
      bars: candles.length,
      span,
      provider,
      synthetic,
      readyFirmsInApp: perFirm.filter((f) => f.singlePathStatus === 'funded').map((f) => f.firmName),
      chosenRisk,
      challenge,
      certified: !!(challenge && challenge.sufficient && challenge.testPassRate >= 50 && challenge.testBreachRate <= 15),
      avgRollingPassRate: +avg(perFirm.map((f) => f.rollingPassRate)).toFixed(1),
      worstRollingPassRate: perFirm.length ? Math.min(...perFirm.map((f) => f.rollingPassRate)) : 0,
      firms: perFirm,
    };
    results.push(row);

    console.log(`\n${tpl.symbol} ${tpl.tf} · ${STRATEGIES[tpl.strategyId]?.label || tpl.strategyId} · ${candles.length} bars ${span} · ${provider}${synthetic ? ' SYNTHETIC' : ''}`);
    console.log(`  challenge risk ${(chosenRisk * 100).toFixed(2)}% · train ${challenge?.trainPassRate ?? '-'}% pass / ${challenge?.trainBreachRate ?? '-'}% breach · TEST ${challenge?.testPassRate ?? '-'}% pass / ${challenge?.testBreachRate ?? '-'}% breach (${challenge?.testWindows ?? 0} windows) → ${row.certified ? 'CERTIFIED' : 'not certified'}`);
    for (const f of perFirm) {
      console.log(`  ${f.firmName.padEnd(12)} single-path ${String(f.singlePathStatus).padEnd(11)} | rolling ${String(f.rollingPassRate).padStart(5)}% (${f.rollingWindows} windows, breach ${f.rollingBreachRate}%, medDD ${f.rollingMedianDd}%) | 30d ${f.byHorizon?.[30]?.passRate ?? '-'}% 90d ${f.byHorizon?.[90]?.passRate ?? '-'}%`);
    }
  }

  await fs.writeFile(path.join(OUT, `nostro-audit-${TAG}.json`), JSON.stringify({ at: new Date().toISOString(), results }, null, 1));
  console.log(`\nwrote ${OUT}/nostro-audit-${TAG}.json`);

  const certifiedApp = results.filter((r) => r.readyFirmsInApp.length > 0).length;
  const wouldPass = results.filter((r) => r.certified).length;
  console.log(`templates: ${results.length} · "certified" on single-path: ${certifiedApp} · certified by the new rolling+holdout test: ${wouldPass}`);
  for (const r of results) {
    console.log(`  ${r.symbol.padEnd(9)} ${r.tf.padEnd(3)} risk ${(r.chosenRisk * 100).toFixed(2)}% · test pass ${r.challenge?.testPassRate ?? '-'}% · windows ${r.challenge?.testWindows ?? 0} · ${r.certified ? 'CERTIFIED' : 'not certified'}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
