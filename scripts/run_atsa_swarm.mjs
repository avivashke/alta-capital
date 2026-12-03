#!/usr/bin/env node
// Alta Capital × ATSA 24/7 AI Quant Team CLI & Forever Daemon
//
// Usage:
//   node scripts/run_atsa_swarm.mjs                         # Hunt real multi-year BTC, ETH, SOL, SPY, NVDA, QQQ, GLD
//   node scripts/run_atsa_swarm.mjs --demo                  # Demo benchmark (hidden edges + noise rejection proof)
//   node scripts/run_atsa_swarm.mjs --symbols=BTC,ETH,SOL   # Custom symbol list
//   node scripts/run_atsa_swarm.mjs --forever --interval=60 # 24/7 sleep-mode hunt + automatic winner demotion
//
// Optional LLM Enhancement (works 100% with ZERO API key via Quant Swarm, or auto-enables if env key is set):
//   GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / GROQ_API_KEY

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ATSA_GATE,
  runAtsaSwarmHunt,
  buildDemoMarkets,
} from '../src/atsa_quant_swarm.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'data', 'research', 'atsa-winners-latest.json');

const CRYPTO_OKX_MAP = {
  BTC: 'BTC-USDT',
  BTCUSDT: 'BTC-USDT',
  ETH: 'ETH-USDT',
  ETHUSDT: 'ETH-USDT',
  SOL: 'SOL-USDT',
  SOLUSDT: 'SOL-USDT',
  BNB: 'BNB-USDT',
  XRP: 'XRP-USDT',
};

async function fetchOkxDaily(instId, targetBars = 1800) {
  const byTs = new Map();
  let after = null;
  for (let page = 0; page < 22 && byTs.size < targetBars; page++) {
    const endpoint = page === 0 ? 'candles' : 'history-candles';
    const qs = new URLSearchParams({ instId, bar: '1Dutc', limit: '100' });
    if (after) qs.set('after', String(after));
    const res = await fetch(`https://www.okx.com/api/v5/market/${endpoint}?${qs}`, {
      headers: { 'User-Agent': 'AltaCapital-ATSA/1.0' },
    });
    if (!res.ok) break;
    const j = await res.json();
    if (j.code !== '0' || !Array.isArray(j.data) || !j.data.length) break;
    let oldest = Infinity;
    for (const row of j.data) {
      const t = Number(row[0]);
      if (t > 0 && Number(row[4]) > 0) {
        byTs.set(t, { t, o: Number(row[1]), h: Number(row[2]), l: Number(row[3]), c: Number(row[4]), v: Number(row[5]) });
        if (t < oldest) oldest = t;
      }
    }
    if (!Number.isFinite(oldest) || oldest === after) break;
    after = oldest;
    await new Promise((r) => setTimeout(r, 85));
  }
  return Array.from(byTs.values()).sort((a, b) => a.t - b.t);
}

async function fetchYahooDaily(symbol, range = '8y') {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=${range}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 AltaCapital-ATSA/1.0' } });
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status} for ${symbol}`);
  const j = await res.json();
  const r = j?.chart?.result?.[0];
  const ts = r?.timestamp || [];
  const q = r?.indicators?.quote?.[0] || {};
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    const o = Number(q.open?.[i]);
    const h = Number(q.high?.[i]);
    const l = Number(q.low?.[i]);
    const c = Number(q.close?.[i]);
    const v = Number(q.volume?.[i]) || 0;
    if (o > 0 && c > 0 && h > 0 && l > 0) {
      out.push({ t: ts[i] * 1000, o, h, l, c, v });
    }
  }
  return out;
}

function buildOptionalNodeLlm() {
  if (process.env.GEMINI_API_KEY) {
    const model = process.env.ATSA_MODEL || 'gemini-2.5-flash';
    return async ({ system, prompt }) => {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.7, maxOutputTokens: 1200 },
        }),
      });
      const j = await r.json();
      return j?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    };
  }
  if (process.env.OPENAI_API_KEY) {
    const model = process.env.ATSA_MODEL || 'gpt-4o-mini';
    return async ({ system, prompt }) => {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: JSON.stringify({ model, temperature: 0.7, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
      });
      const j = await r.json();
      return j?.choices?.[0]?.message?.content || '';
    };
  }
  if (process.env.GROQ_API_KEY) {
    const model = process.env.ATSA_MODEL || 'llama-3.3-70b-versatile';
    return async ({ system, prompt }) => {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
        body: JSON.stringify({ model, temperature: 0.7, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
      });
      const j = await r.json();
      return j?.choices?.[0]?.message?.content || '';
    };
  }
  return null;
}

async function fetchRealDatasets(symbols) {
  const datasets = [];
  for (const rawSym of symbols) {
    const sym = rawSym.trim().toUpperCase();
    if (!sym) continue;
    try {
      if (CRYPTO_OKX_MAP[sym]) {
        const candles = await fetchOkxDaily(CRYPTO_OKX_MAP[sym], 1800);
        if (candles.length >= 200) {
          datasets.push({ symbol: sym.replace('USDT', ''), candles, periodsPerYear: 365, source: 'OKX Real Daily OHLCV' });
          console.log(`[atsa] Loaded ${sym}: ${candles.length} real daily bars (OKX)`);
        }
      } else {
        const candles = await fetchYahooDaily(sym, '8y');
        if (candles.length >= 200) {
          datasets.push({ symbol: sym, candles, periodsPerYear: 252, source: 'Yahoo Finance Real Daily OHLCV' });
          console.log(`[atsa] Loaded ${sym}: ${candles.length} real daily bars (Yahoo)`);
        }
      }
    } catch (err) {
      console.warn(`[atsa] Skipping ${sym}: ${err.message}`);
    }
  }
  return datasets;
}

async function runOneCycle({ isDemo, symbols }) {
  let prevWinners = [];
  if (!isDemo && fs.existsSync(OUT_FILE)) {
    try {
      const prev = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
      if (Array.isArray(prev?.winners)) prevWinners = prev.winners;
    } catch {}
  }

  const datasets = isDemo ? buildDemoMarkets(1600) : await fetchRealDatasets(symbols);
  if (!datasets.length) throw new Error('No market datasets could be loaded');

  const llmFn = isDemo ? null : buildOptionalNodeLlm();
  const report = await runAtsaSwarmHunt({
    datasets,
    previousWinners: prevWinners,
    gateCfg: DEFAULT_ATSA_GATE,
    generations: 3,
    llmCallFn: llmFn,
  });

  if (!isDemo) {
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2));
  }

  const f = report.funnel;
  console.log(`\n=== Alta Capital × ATSA Quant Swarm (${isDemo ? 'DEMO' : 'REAL MARKETS'}) ===`);
  console.log(`Duration: ${report.durationMs}ms | LLM: ${report.usedLlm ? 'LIVE' : 'Offline Quant Swarm'} | Symbols: ${report.briefs.map((b) => b.symbol).join(', ')}`);
  console.log(`7-Test Funnel: ${f.totalTested} tested -> ${f.passedTrades} trades>=20 -> ${f.passedSharpeIs} IS>=0.5 -> ${f.passedSharpeOos} OOS>=0.5 -> ${f.passedDrawdown} DD<=35% -> ${f.passedWf} WF>=60% -> ${f.passedStress2x} 2xCost>=0.25 -> ${f.passedDsr} DSR>=0.90 => ${f.distinctSurvivors} DISTINCT SURVIVORS`);
  console.log(`Demoted incumbents on fresh data: ${report.demoted.length}`);
  for (const w of report.winners.slice(0, 10)) {
    console.log(
      `  🏆 [${w.symbol}] ${w.name} (${w.agent}) | Sig:${w.signal_now} | OOS SR:${w.metrics.sharpe_out_of_sample} | DSR:${w.metrics.deflated_sharpe} | 2xSR:${w.metrics.stress_2x_sharpe} | DD:${(w.metrics.max_drawdown * 100).toFixed(1)}% | Trades:${w.metrics.trades} | Variants:${w.variants}`
    );
  }
  if (!isDemo) {
    console.log(`Saved universal bot JSON -> ${OUT_FILE} (${(fs.statSync(OUT_FILE).size / 1024).toFixed(1)} KB)`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const isDemo = args.includes('--demo');
  const forever = args.includes('--forever');
  const intervalMin = Number(args.find((a) => a.startsWith('--interval='))?.split('=')[1]) || 60;
  const symArg = args.find((a) => a.startsWith('--symbols='))?.split('=')[1];
  const symbols = symArg ? symArg.split(',') : ['BTC', 'ETH', 'SOL', 'SPY', 'NVDA', 'QQQ', 'GLD'];

  do {
    await runOneCycle({ isDemo, symbols });
    if (forever && !isDemo) {
      console.log(`[atsa] --forever active: sleeping ${intervalMin} min until next 24/7 hunt & re-validation cycle...`);
      await new Promise((r) => setTimeout(r, intervalMin * 60 * 1000));
    }
  } while (forever && !isDemo);
}

main().catch((err) => {
  console.error('[atsa] FAILED:', err);
  process.exit(1);
});
