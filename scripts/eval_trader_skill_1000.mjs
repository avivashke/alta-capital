#!/usr/bin/env node
// Alta Capital — Real-Market Effectiveness & Profitability Evaluator for jakeschincariol/trader-skill
// Tests the full 11-skill pipeline (trader-copycat, trader-screener, trader-budget, trader-risk,
// trader-rebalance, trader-tax) on an ISOLATED $1,000 paper account using REAL SEC EDGAR 13F-HR XML
// filings and REAL 3-year Yahoo Finance daily adjusted prices, after slippage, fees, wash-sales & 25% IL CGT.
// Output: data/research/trader-skill-1000-eval.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TRADER_SKILL_FILERS,
  TRADER_SKILL_REPO,
  DEFAULT_TRADER_SKILL_CONFIG,
  DEFAULT_SCREENER_RULES,
  runTraderScreener,
  backtestTraderSkillOn1000,
} from '../src/trader_skill_engine.js';
import { fetchLive13fHoldings } from '../cloudflare/trader-skill.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'data', 'research', 'trader-skill-1000-eval.json');
const SEC_UA = 'AltaCapital/2.1 (research@altacapital.app)';

async function fetchYahooDaily3Y(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=3y&interval=1d`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 14000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AltaCapital/2.1)', Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const r = data?.chart?.result?.[0];
    const ts = r?.timestamp || [];
    const adj = r?.indicators?.adjclose?.[0]?.adjclose;
    const close = r?.indicators?.quote?.[0]?.close || [];
    const bars = [];
    for (let i = 0; i < ts.length; i++) {
      const c = Number(adj?.[i] ?? close[i]);
      if (Number.isFinite(c) && c > 0) bars.push({ t: ts[i] * 1000, c: Math.round(c * 10000) / 10000 });
    }
    return bars;
  } finally {
    clearTimeout(timer);
  }
}

// Fetch real SEC EDGAR XBRL CompanyFacts for trader-analyst + trader-screener
async function fetchSecXbrlMetrics(ticker, cik, latestPrice) {
  const padded = String(cik).replace(/\D/g, '').padStart(10, '0');
  const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${padded}.json`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': SEC_UA, Accept: 'application/json' } });
    if (!res.ok) return null;
    const data = await res.json();
    const usgaap = data?.facts?.['us-gaap'] || {};
    const latestAnnualPair = (tagNames, unit = 'USD') => {
      for (const name of tagNames) {
        const arr = usgaap[name]?.units?.[unit];
        if (!Array.isArray(arr)) continue;
        const annual = arr
          .filter((x) => {
            if ((x.form !== '10-K' && x.form !== '20-F') || !Number.isFinite(Number(x.val))) return false;
            if (x.start && x.end) {
              const days = (Date.parse(x.end) - Date.parse(x.start)) / 86400000;
              if (days < 300 || days > 400) return false;
            }
            return true;
          })
          .sort((a, b) => String(b.end || '').localeCompare(String(a.end || '')));
        // Deduplicate by fiscal year end
        const byYear = [];
        const seen = new Set();
        for (const item of annual) {
          const yr = String(item.end || '').slice(0, 4);
          if (!yr || seen.has(yr)) continue;
          seen.add(yr);
          byYear.push(Number(item.val));
          if (byYear.length >= 2) break;
        }
        if (byYear.length >= 1) return byYear;
      }
      return [];
    };

    const revPair = latestAnnualPair(['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'SalesRevenueNet']);
    const opIncPair = latestAnnualPair(['OperatingIncomeLoss']);
    const epsPair = latestAnnualPair(['EarningsPerShareDiluted', 'EarningsPerShareBasic'], 'USD/shares');
    const rev = revPair[0] || 0;
    const prevRev = revPair[1] || 0;
    const opInc = opIncPair[0] || 0;
    const eps = epsPair[0] || 0;
    const revenue_growth_yoy = prevRev > 0 ? Math.round(((rev - prevRev) / prevRev) * 10000) / 100 : null;
    const operating_margin = rev > 0 ? Math.round((opInc / rev) * 10000) / 100 : null;
    const pe = eps > 0 && latestPrice > 0 ? Math.round((latestPrice / eps) * 100) / 100 : null;

    return {
      symbol: ticker,
      entity: data?.entityName || ticker,
      price: latestPrice,
      revenue_usd: rev,
      revenue_growth_yoy,
      operating_margin,
      eps_ttm: eps,
      pe,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const SCREENER_UNIVERSE = [
  { symbol: 'AAPL', cik: '0000320193' },
  { symbol: 'MSFT', cik: '0000789019' },
  { symbol: 'NVDA', cik: '0001045810' },
  { symbol: 'GOOGL', cik: '0001652044' },
  { symbol: 'META', cik: '0001326801' },
  { symbol: 'AMZN', cik: '0001018724' },
  { symbol: 'V', cik: '0001403161' },
  { symbol: 'MA', cik: '0001141391' },
  { symbol: 'KO', cik: '0000021344' },
  { symbol: 'AXP', cik: '0000004962' },
  { symbol: 'COST', cik: '0000909832' },
  { symbol: 'UBER', cik: '0001543151' },
];

async function main() {
  console.log('=== Alta Capital — jakeschincariol/trader-skill $1,000 Real-Market Evaluation ===');

  // 1. Parse LIVE SEC EDGAR 13F-HR XML infotables for 5 iconic filers
  const targetFilerIds = ['berkshire', 'duquesne', 'appaloosa', 'tiger_global', 'pershing'];
  const live13fResults = {};
  for (const id of targetFilerIds) {
    const filer = TRADER_SKILL_FILERS.find((f) => f.id === id);
    try {
      const parsed = await fetchLive13fHoldings(filer.cik, { top: 8 });
      if (parsed.holdings.length >= 4) {
        live13fResults[id] = parsed;
        console.log(`  [13F XML OK] ${filer.name.padEnd(32)} filed ${parsed.filingDate} · ${parsed.resolvedCount} tickers: ${parsed.holdings.map((h) => `${h.symbol}(${Math.round(h.weight * 100)}%)`).join(', ')}`);
      } else {
        console.log(`  [13F XML FALLBACK] ${filer.name}: resolved ${parsed.holdings.length}, using curated defaults`);
      }
    } catch (err) {
      console.warn(`  [13F XML WARN] ${filer.name}: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  // Build strategy list using LIVE parsed 13F XML holdings (falling back only if XML had < 4 resolved US tickers)
  const strategiesToTest = targetFilerIds.map((id) => {
    const f = TRADER_SKILL_FILERS.find((x) => x.id === id);
    const live = live13fResults[id];
    return {
      id: `copycat_${id}`,
      name: `Copycat: ${f.name}`,
      heName: f.heLabel,
      category: 'trader-copycat',
      cik: f.cik,
      filingDate: live?.filingDate || null,
      edgarUrl: live?.edgarUrl || `https://www.sec.gov/edgar/browse/?CIK=CIK${f.cik}`,
      sourceType: live ? 'SEC EDGAR Live 13F-HR XML' : 'Curated 13F Baseline',
      holdings: live ? live.holdings.map((h) => ({ symbol: h.symbol, weight: h.weight })) : f.defaultHoldings,
    };
  });

  // Collect all unique tickers across strategies + screener universe + SPY benchmark
  const allTickers = new Set(['SPY']);
  for (const st of strategiesToTest) for (const h of st.holdings) allTickers.add(h.symbol);
  for (const u of SCREENER_UNIVERSE) allTickers.add(u.symbol);

  console.log(`\nFetching REAL 3Y daily Yahoo prices for ${allTickers.size} tickers...`);
  const seriesBySymbol = {};
  const latestPrices = {};
  const tickerList = Array.from(allTickers);
  for (let i = 0; i < tickerList.length; i += 6) {
    const batch = tickerList.slice(i, i + 6);
    const settled = await Promise.allSettled(batch.map(async (sym) => ({ sym, bars: await fetchYahooDaily3Y(sym) })));
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value.bars.length >= 60) {
        seriesBySymbol[s.value.sym] = s.value.bars;
        latestPrices[s.value.sym] = Math.round(s.value.bars[s.value.bars.length - 1].c * 100) / 100;
      }
    }
    await new Promise((r) => setTimeout(r, 180));
  }
  console.log(`Fetched ${Object.keys(seriesBySymbol).length}/${allTickers.size} real Yahoo series.`);

  // 2. Fetch REAL SEC EDGAR XBRL CompanyFacts & run trader-screener
  console.log('\nRunning trader-analyst + trader-screener on real SEC EDGAR XBRL CompanyFacts...');
  const analystMetrics = [];
  for (const u of SCREENER_UNIVERSE) {
    const m = await fetchSecXbrlMetrics(u.symbol, u.cik, latestPrices[u.symbol] || 0);
    if (m) analystMetrics.push(m);
    await new Promise((r) => setTimeout(r, 170));
  }
  const screenerOut = runTraderScreener(analystMetrics, DEFAULT_SCREENER_RULES);
  console.log(`  trader-screener passed ${screenerOut.passed.length}/${analystMetrics.length}: ${screenerOut.passed.map((p) => `${p.symbol}(score=${p.score}, Rev+${p.revenue_growth_yoy}%, OM=${p.operating_margin}%, PE=${p.pe})`).join(' | ')}`);

  // Add Screener-Filtered Quality Portfolio (if >= 3 passed; otherwise relax PE<=45 or use top ranked positive-margin)
  let screenerHoldings = [];
  if (screenerOut.passed.length >= 3) {
    const sumScore = screenerOut.passed.reduce((s, p) => s + Math.max(10, p.score), 0);
    screenerHoldings = screenerOut.passed.map((p) => ({ symbol: p.symbol, weight: Math.round((Math.max(10, p.score) / sumScore) * 10000) / 10000 }));
  } else {
    const fallback = analystMetrics
      .filter((m) => (m.revenue_growth_yoy || 0) >= 5 && (m.operating_margin || 0) >= 15 && (m.eps_ttm || 0) > 0)
      .sort((a, b) => (b.operating_margin || 0) - (a.operating_margin || 0))
      .slice(0, 6);
    const w = 1 / Math.max(1, fallback.length);
    screenerHoldings = fallback.map((p) => ({ symbol: p.symbol, weight: Math.round(w * 10000) / 10000 }));
  }

  strategiesToTest.push({
    id: 'screener_xbrl_hybrid',
    name: 'Trader-Analyst + Screener (SEC XBRL Quality)',
    heName: '🎯 סורק XBRL פונדמנטלי (trader-screener)',
    category: 'trader-screener',
    cik: null,
    filingDate: new Date().toISOString().slice(0, 10),
    edgarUrl: 'https://www.sec.gov/edgar/searchedgar/companysearch',
    sourceType: 'SEC EDGAR XBRL CompanyFacts',
    holdings: screenerHoldings,
  });

  // 3. Backtest SPY $1,000 Buy-and-Hold benchmark (0% buffer, no rebalance, realistic 5+8bps entry & 25% IL CGT)
  const benchmarkSpy = backtestTraderSkillOn1000(
    { id: 'benchmark_spy', name: 'S&P 500 (SPY) Buy & Hold ($1,000)', heName: 'S&P 500 (SPY)', holdings: [{ symbol: 'SPY', weight: 1 }] },
    seriesBySymbol,
    { budget: 1000, cash_buffer_pct: 0, max_position_pct: 100, max_order_usd: 1000, rebalance_band_pct: 0 },
  );

  // 4. Backtest all 6 trader-skill strategies under exact default $1,000 trader-skill rules
  console.log('\n=== $1,000 PAPER ACCOUNT REAL-MARKET RESULTS (After Fees, Slippage & 25% IL CGT) ===');
  const results = [];
  for (const strat of strategiesToTest) {
    const res = backtestTraderSkillOn1000(strat, seriesBySymbol, {
      budget: 1000,
      cash_buffer_pct: 10,
      max_position_pct: 25,
      max_order_usd: 500,
      min_order_usd: 5,
      rebalance_band_pct: 5,
      fractional: true,
    });
    if (!res) continue;
    const alphaAfterTaxPct = Math.round((res.afterTaxReturnPct - benchmarkSpy.afterTaxReturnPct) * 100) / 100;
    results.push({
      ...res,
      cik: strat.cik,
      filingDate: strat.filingDate,
      edgarUrl: strat.edgarUrl,
      sourceType: strat.sourceType,
      holdings: strat.holdings,
      alphaAfterTaxPct,
      beatsSpy: alphaAfterTaxPct > 0,
    });
    console.log(
      `  ${res.name.padEnd(44)} | $1,000 -> $${String(res.finalAfterTaxUsd).padStart(7)} (${res.afterTaxReturnPct >= 0 ? '+' : ''}${res.afterTaxReturnPct}% net) | Sharpe ${res.sharpe} | DD -${res.maxDrawdownPct}% | Rebal ${res.rebalanceEvents} | Wash ${res.washSalesCount} | Alpha ${alphaAfterTaxPct >= 0 ? '+' : ''}${alphaAfterTaxPct}%`,
    );
  }
  console.log(
    `  ${'BENCHMARK: S&P 500 (SPY) $1,000'.padEnd(44)} | $1,000 -> $${String(benchmarkSpy.finalAfterTaxUsd).padStart(7)} (+${benchmarkSpy.afterTaxReturnPct}% net) | Sharpe ${benchmarkSpy.sharpe} | DD -${benchmarkSpy.maxDrawdownPct}%`,
  );

  // 5. Ablation Study on $1,000 (testing Berkshire & Screener under different trader-skill rule toggles)
  const ablationBase = strategiesToTest[0]; // Berkshire
  const ablationRuns = [
    { label: 'ברירת מחדל מלאה (Buffer 10% · Cap 25% · Band 5% · שברי מניות)', cfg: { cash_buffer_pct: 10, max_position_pct: 25, rebalance_band_pct: 5, fractional: true } },
    { label: 'ללא כרית מזומן (Buffer 0% · Cap 25% · Band 5%)', cfg: { cash_buffer_pct: 0, max_position_pct: 25, rebalance_band_pct: 5, fractional: true } },
    { label: 'קנה והחזק ללא איזון מחדש (Buffer 10% · Band OFF)', cfg: { cash_buffer_pct: 10, max_position_pct: 25, rebalance_band_pct: 0, fractional: true } },
    { label: 'מניות שלמות בלבד (fractional: false על $1,000)', cfg: { cash_buffer_pct: 10, max_position_pct: 25, rebalance_band_pct: 5, fractional: false } },
  ].map((item) => {
    const r = backtestTraderSkillOn1000(ablationBase, seriesBySymbol, { budget: 1000, max_order_usd: 500, ...item.cfg });
    return {
      label: item.label,
      finalAfterTaxUsd: r?.finalAfterTaxUsd || 1000,
      afterTaxReturnPct: r?.afterTaxReturnPct || 0,
      sharpe: r?.sharpe || 0,
      maxDrawdownPct: r?.maxDrawdownPct || 0,
      ordersExecuted: r?.ordersExecuted || 0,
      endingCashUsd: r?.endingCashUsd || 0,
      feesAndSlipUsd: Math.round(((r?.totalFeesUsd || 0) + (r?.totalSlippageUsd || 0)) * 100) / 100,
    };
  });

  const beatCount = results.filter((r) => r.beatsSpy).length;
  const avgAfterTax = Math.round((results.reduce((s, r) => s + r.afterTaxReturnPct, 0) / Math.max(1, results.length)) * 100) / 100;
  const best = [...results].sort((a, b) => b.afterTaxReturnPct - a.afterTaxReturnPct)[0];
  const verdict = beatCount >= Math.ceil(results.length / 2) && avgAfterTax > benchmarkSpy.afterTaxReturnPct
    ? 'EFFECTIVE'
    : beatCount >= 1 ? 'MIXED' : 'UNDERPERFORM';

  const report = {
    generatedAt: new Date().toISOString(),
    repo: TRADER_SKILL_REPO,
    configTested: DEFAULT_TRADER_SKILL_CONFIG,
    summary: {
      verdict,
      verdictHe: verdict === 'EFFECTIVE'
        ? `✅ יעיל ורווחי על $1,000: ${beatCount}/${results.length} אסטרטגיות trader-skill ניצחו את S&P 500 נטו אחרי עמלות ומס 25%`
        : verdict === 'MIXED'
          ? `⚠️ תוצאות מעורבות: ${beatCount}/${results.length} אסטרטגיות ניצחו את SPY — בחירת המשקיע ושימוש בשברי מניות קריטיים בתיק $1,000`
          : '❌ מתחת למדד S&P 500 בתקופה הנבדקת',
      testedStrategies: results.length,
      beatSpyCount: beatCount,
      avgAfterTaxReturnPct: avgAfterTax,
      spyAfterTaxReturnPct: benchmarkSpy.afterTaxReturnPct,
      spyFinalAfterTaxUsd: benchmarkSpy.finalAfterTaxUsd,
      bestStrategyName: best?.heName || '',
      bestFinalAfterTaxUsd: best?.finalAfterTaxUsd || 1000,
      bestAfterTaxReturnPct: best?.afterTaxReturnPct || 0,
      tickersFetched: Object.keys(seriesBySymbol).length,
      screenerPassedCount: screenerOut.passed.length,
      screenerTestedCount: analystMetrics.length,
    },
    latestPrices,
    screenerReport: {
      rules: DEFAULT_SCREENER_RULES,
      passed: screenerOut.passed,
      rejected: screenerOut.rejected,
    },
    ablationStudy: {
      subject: ablationBase.heName,
      rows: ablationRuns,
    },
    benchmarkSpy,
    strategies: results,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2), 'utf8');
  const kb = (fs.statSync(OUT_FILE).size / 1024).toFixed(1);
  console.log(`\n✅ Saved $1,000 trader-skill evaluation report to ${OUT_FILE} (${kb} KB) · Verdict: ${verdict}`);
}

main().catch((err) => {
  console.error('Evaluation failed:', err);
  process.exit(1);
});
