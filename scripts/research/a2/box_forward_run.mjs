// Forward paper runner for BOX_A_QQQ_1h (the only Box spec that passed its gates).
// Pre-registration: reports/box-theory-preregistration-2026-12-27.md
// Ledger: data/research/a2-forward-ledgers/box-a-BOX_A_QQQ_1h.json (opened by the backtest harness on PASS).
//
// Method: idempotent re-evaluation. Box A is flat at every session close, so each trade is
// fully contained in its session. Each run replays the last 40 sessions and appends trades
// from COMPLETED sessions that are not already in the ledger (key: entryAt|side|entry).
// Paper only. Refuses to run if the ledger has promotionAllowed or queueAllowed true.
// Run: /opt/node26/bin/node --no-warnings scripts/research/a2/box_forward_run.mjs [--mode=paper-dry]
import fs from 'node:fs';
import path from 'node:path';
import { loadCandles, frictionModel, TF_MS, NOTIONAL } from './harness.mjs';
import { ROOT } from './harness.mjs';

const LEDGER_PATH = path.join(ROOT, 'data', 'research', 'a2-forward-ledgers', 'box-a-BOX_A_QQQ_1h.json');
const SYMBOL = 'QQQ';
const mode = (process.argv.find((a) => a.startsWith('--mode=')) || '--mode=paper-dry').slice('--mode='.length);
if (mode !== 'paper-dry') {
  console.error(JSON.stringify({ ok: false, code: 'mode_not_allowed', mode }));
  process.exit(2);
}

const etDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const etHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hour12: false });

// Fresh 1h bars: Yahoo chart API (same free source the asset-TA ledgers use).
// Falls back to candles_cache when the fetch fails.
async function fetchYahooBars() {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/QQQ?interval=1h&range=60d&includePrePost=false';
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`yahoo http ${r.status}`);
  const j = await r.json();
  const res = j?.chart?.result?.[0];
  if (!res?.timestamp?.length) throw new Error('yahoo empty');
  const q = res.indicators.quote[0];
  const bars = [];
  for (let i = 0; i < res.timestamp.length; i++) {
    const b = { t: res.timestamp[i] * 1000, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume?.[i] || 0 };
    if ([b.o, b.h, b.l, b.c].every(Number.isFinite) && b.c > 0) bars.push(b);
  }
  return bars;
}

function groupSessions(bars) {
  const map = new Map();
  for (let i = 0; i < bars.length; i++) {
    const key = etDate.format(new Date(bars[i].t));
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(i);
  }
  return [...map.entries()].map(([date, idxs]) => ({ date, idxs }));
}

function dailyAtr(bars, sessions) {
  const days = sessions.map((s) => {
    const bs = s.idxs.map((i) => bars[i]);
    return { h: Math.max(...bs.map((b) => b.h)), l: Math.min(...bs.map((b) => b.l)), c: bs[bs.length - 1].c };
  });
  const atr = new Array(sessions.length).fill(null);
  for (let s = 0; s < sessions.length; s++) {
    if (s < 14) continue;
    let sum = 0;
    for (let k = s - 14; k < s; k++) {
      const d = days[k];
      const pc = days[k - 1] ? days[k - 1].c : d.c;
      sum += Math.max(d.h - d.l, Math.abs(d.h - pc), Math.abs(d.l - pc));
    }
    atr[s] = sum / 14;
  }
  return atr;
}

// Identical logic to box_backtest.mjs runBoxA (equity branch). Keep in sync with the backtest.
function runBoxA(bars) {
  const sessions = groupSessions(bars);
  const atrs = dailyAtr(bars, sessions);
  const friction = frictionModel('equity', NOTIONAL);
  const tfMs = TF_MS['1h'];
  const trades = [];
  const close = (pos, exitIdx, exitPrice, reason) => {
    const barsHeld = Math.max(1, exitIdx - pos.entryIdx);
    const gross = pos.side * pos.units * (exitPrice - pos.entry);
    const cost = pos.entryCost + friction.exitCost(exitPrice, pos.units) + friction.funding(barsHeld, tfMs, pos.units, pos.entry);
    return {
      entryIdx: pos.entryIdx, exitIdx, side: pos.side,
      entry: +pos.entry.toFixed(6), exit: +exitPrice.toFixed(6), units: +pos.units.toFixed(8),
      barsHeld, exitReason: reason, gross: +gross.toFixed(2), cost: +cost.toFixed(2), net: +(gross - cost).toFixed(2),
      entryAt: new Date(bars[pos.entryIdx].t).toISOString(), exitAt: new Date(bars[exitIdx].t).toISOString(),
      stopDistancePct: pos.stopDistancePct, tpDistancePct: pos.tpDistancePct, maxHoldBars: 0,
      sessionDate: etDate.format(new Date(bars[pos.entryIdx].t)),
    };
  };
  for (let s = 1; s < sessions.length; s++) {
    const prev = sessions[s - 1].idxs.map((i) => bars[i]);
    let boxH = Math.max(...prev.map((b) => b.h));
    let boxL = Math.min(...prev.map((b) => b.l));
    const atr = atrs[s];
    if (!atr || !(boxH - boxL >= 0.5 * atr)) continue;
    const idxs = sessions[s].idxs;
    const b0 = bars[idxs[0]];
    if (b0.h > boxH) boxH = b0.h;
    if (b0.l < boxL) boxL = b0.l;
    const mid = (boxH + boxL) / 2;
    const zoneTop = boxH - 0.15 * atr;
    const zoneBot = boxL + 0.15 * atr;
    let pos = null;
    let lastExitIdx = -1;
    let longCount = 0;
    let shortCount = 0;
    const barriers = (gi) => {
      const b = bars[gi];
      const long = pos.side > 0;
      if (long ? b.l <= pos.sl : b.h >= pos.sl) {
        trades.push(close(pos, gi, long ? Math.min(b.o, pos.sl) : Math.max(b.o, pos.sl), 'stop'));
        pos = null; lastExitIdx = gi; return;
      }
      if (long ? b.h >= pos.tp : b.l <= pos.tp) {
        trades.push(close(pos, gi, long ? Math.max(b.o, pos.tp) : Math.min(b.o, pos.tp), 'tp'));
        pos = null; lastExitIdx = gi;
      }
    };
    for (let j = 0; j < idxs.length; j++) {
      const gi = idxs[j];
      const b = bars[gi];
      const last = j === idxs.length - 1;
      if (pos) barriers(gi);
      if (!pos && !last && gi > lastExitIdx) {
        const coversBoth = b.l <= zoneBot && b.h >= zoneTop;
        if (!coversBoth) {
          if (b.l <= zoneBot && longCount < 2) {
            const fill = Math.min(b.o, zoneBot);
            const sl = boxL - 0.05 * atr;
            if (sl < fill && fill < mid) {
              const { units, entryCost } = friction.size(fill);
              pos = { entryIdx: gi, entry: fill, side: 1, units, entryCost, sl, tp: mid, stopDistancePct: (fill - sl) / fill, tpDistancePct: (mid - fill) / fill };
              longCount++; barriers(gi);
            }
          } else if (b.h >= zoneTop && shortCount < 2) {
            const fill = Math.max(b.o, zoneTop);
            const sl = boxH + 0.05 * atr;
            if (mid < fill && fill < sl) {
              const { units, entryCost } = friction.size(fill);
              pos = { entryIdx: gi, entry: fill, side: -1, units, entryCost, sl, tp: mid, stopDistancePct: (sl - fill) / fill, tpDistancePct: (fill - mid) / fill };
              shortCount++; barriers(gi);
            }
          }
        }
      }
      if (pos && last) {
        trades.push(close(pos, gi, b.c, 'session'));
        pos = null; lastExitIdx = gi;
      }
    }
  }
  return { trades, sessions };
}

const ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
if (ledger.promotionAllowed || ledger.queueAllowed) {
  console.error(JSON.stringify({ ok: false, code: 'promotion_or_queue_refusal' }));
  process.exit(3);
}

let bars;
let source = 'yahoo';
try {
  bars = await fetchYahooBars();
} catch (e) {
  source = 'candles_cache_fallback';
  bars = loadCandles(SYMBOL, '1h');
}
const now = Date.now();
bars = bars.filter((b) => b.t + TF_MS['1h'] <= now); // closed bars only
const { trades, sessions } = runBoxA(bars);

// A session counts as complete when its last bar closed at least 70 minutes ago
// or a later session exists.
const completeSessions = new Set();
sessions.forEach((s, i) => {
  const lastBar = bars[s.idxs[s.idxs.length - 1]];
  if (i < sessions.length - 1 || now - (lastBar.t + TF_MS['1h']) >= 10 * 60e3) completeSessions.add(s.date);
});

const have = new Set((ledger.trades || []).map((t) => `${t.entryAt}|${t.side}|${t.entry}`));
let appended = 0;
for (const t of trades) {
  if (!completeSessions.has(t.sessionDate)) continue;
  if (t.entryAt < ledger.openedAt) continue;
  const key = `${t.entryAt}|${t.side}|${t.entry}`;
  if (have.has(key)) continue;
  const { sessionDate, ...clean } = t;
  ledger.trades.push(clean);
  have.add(key);
  appended++;
}
ledger.trades.sort((a, b) => (a.entryAt < b.entryAt ? -1 : 1));
const net = ledger.trades.reduce((s, t) => s + (Number(t.net) || 0), 0);
ledger.status = `forward-paper-open — ${ledger.trades.length}/${ledger.targetClosedTrades || 30} closed trades, net $${net.toFixed(2)} (paper)`;
ledger.lastRunAt = new Date().toISOString();
ledger.lastRunSource = source;
fs.writeFileSync(LEDGER_PATH, JSON.stringify(ledger, null, 2) + '\n');
console.log(JSON.stringify({ ok: true, code: 'ok', source, appended, totalTrades: ledger.trades.length, net: +net.toFixed(2), lastSession: sessions[sessions.length - 1]?.date }));
