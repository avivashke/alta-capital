// Box Theory (Doug — The Rumers) backtest, 60-minute adaptation.
// Pre-registration: reports/box-theory-preregistration-2026-12-27.md (written before this run).
// Spec: research/notebooklm/outbox/box-method-gate-spec-2026-12-27.md
// Run: /opt/node26/bin/node --no-warnings scripts/research/a2/box_backtest.mjs
import { loadCandles, frictionModel, runStudy, TF_MS, NOTIONAL } from './harness.mjs';

const PREREG = 'reports/box-theory-preregistration-2026-12-27.md';
const etDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const utcDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });

function groupSessions(bars, fmt) {
  const map = new Map();
  for (let i = 0; i < bars.length; i++) {
    const key = fmt.format(new Date(bars[i].t));
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(i);
  }
  return [...map.entries()].map(([date, idxs]) => ({ date, idxs }));
}

// Daily aggregates per session + ATR(14) (mean true range of the 14 prior days).
function dailyAtr(bars, sessions) {
  const days = sessions.map((s) => {
    const bs = s.idxs.map((i) => bars[i]);
    return {
      h: Math.max(...bs.map((b) => b.h)),
      l: Math.min(...bs.map((b) => b.l)),
      c: bs[bs.length - 1].c,
    };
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

function closeBoxTrade({ bars, pos, exitIdx, exitPrice, reason, friction, tfMs }) {
  const barsHeld = Math.max(1, exitIdx - pos.entryIdx);
  const gross = pos.side * pos.units * (exitPrice - pos.entry);
  const exitCost = friction.exitCost(exitPrice, pos.units);
  const funding = friction.funding(barsHeld, tfMs, pos.units, pos.entry);
  const cost = pos.entryCost + exitCost + funding;
  return {
    entryIdx: pos.entryIdx, exitIdx, side: pos.side,
    entry: +pos.entry.toFixed(6), exit: +exitPrice.toFixed(6),
    units: +pos.units.toFixed(8), barsHeld, exitReason: reason,
    gross: +gross.toFixed(2), cost: +cost.toFixed(2), net: +(gross - cost).toFixed(2),
    entryAt: new Date(bars[pos.entryIdx].t).toISOString(),
    exitAt: new Date(bars[Math.min(exitIdx, bars.length - 1)].t).toISOString(),
    stopDistancePct: pos.stopDistancePct, tpDistancePct: pos.tpDistancePct, maxHoldBars: 0,
  };
}

// Shared session scaffolding: box, ATR, filter, first-bar expansion.
function sessionBoxes(bars, sessions) {
  const atrs = dailyAtr(bars, sessions);
  const out = [];
  for (let s = 1; s < sessions.length; s++) {
    const prev = sessions[s - 1].idxs.map((i) => bars[i]);
    let boxH = Math.max(...prev.map((b) => b.h));
    let boxL = Math.min(...prev.map((b) => b.l));
    const atr = atrs[s];
    if (!atr || !(boxH - boxL >= 0.5 * atr)) continue;
    const b0 = bars[sessions[s].idxs[0]];
    if (b0.h > boxH) boxH = b0.h; // expansion, first bar, once per side
    if (b0.l < boxL) boxL = b0.l;
    out.push({ s, idxs: sessions[s].idxs, boxH, boxL, mid: (boxH + boxL) / 2, atr });
  }
  return out;
}

function runBoxA(bars, venue) {
  const fmt = venue === 'crypto' ? utcDate : etDate;
  const sessions = groupSessions(bars, fmt);
  const friction = frictionModel(venue, NOTIONAL);
  const tfMs = TF_MS['1h'];
  const trades = [];
  const eligibleIndices = [];
  for (const sb of sessionBoxes(bars, sessions)) {
    eligibleIndices.push(sb.idxs[0]);
    const zoneTop = sb.boxH - 0.15 * sb.atr;
    const zoneBot = sb.boxL + 0.15 * sb.atr;
    let pos = null;
    let lastExitIdx = -1;
    let longCount = 0;
    let shortCount = 0;
    const checkBarriers = (gi) => {
      const b = bars[gi];
      const long = pos.side > 0;
      const hitSl = long ? b.l <= pos.sl : b.h >= pos.sl;
      const hitTp = long ? b.h >= pos.tp : b.l <= pos.tp;
      if (hitSl) {
        const fill = long ? Math.min(b.o, pos.sl) : Math.max(b.o, pos.sl);
        trades.push(closeBoxTrade({ bars, pos, exitIdx: gi, exitPrice: fill, reason: 'stop', friction, tfMs }));
        pos = null; lastExitIdx = gi; return true;
      }
      if (hitTp) {
        const fill = long ? Math.max(b.o, pos.tp) : Math.min(b.o, pos.tp);
        trades.push(closeBoxTrade({ bars, pos, exitIdx: gi, exitPrice: fill, reason: 'tp', friction, tfMs }));
        pos = null; lastExitIdx = gi; return true;
      }
      return false;
    };
    for (let j = 0; j < sb.idxs.length; j++) {
      const gi = sb.idxs[j];
      const b = bars[gi];
      const last = j === sb.idxs.length - 1;
      if (pos) checkBarriers(gi);
      if (!pos && !last && gi > lastExitIdx) {
        const coversBoth = b.l <= zoneBot && b.h >= zoneTop;
        if (!coversBoth) {
          if (b.l <= zoneBot && longCount < 2) {
            const fill = Math.min(b.o, zoneBot);
            const sl = sb.boxL - 0.05 * sb.atr;
            const tp = sb.mid;
            if (sl < fill && fill < tp) {
              const { units, entryCost } = friction.size(fill);
              pos = { entryIdx: gi, entry: fill, side: 1, units, entryCost, sl, tp, stopDistancePct: (fill - sl) / fill, tpDistancePct: (tp - fill) / fill };
              longCount++;
              checkBarriers(gi);
            }
          } else if (b.h >= zoneTop && shortCount < 2) {
            const fill = Math.max(b.o, zoneTop);
            const sl = sb.boxH + 0.05 * sb.atr;
            const tp = sb.mid;
            if (tp < fill && fill < sl) {
              const { units, entryCost } = friction.size(fill);
              pos = { entryIdx: gi, entry: fill, side: -1, units, entryCost, sl, tp, stopDistancePct: (sl - fill) / fill, tpDistancePct: (fill - tp) / fill };
              shortCount++;
              checkBarriers(gi);
            }
          }
        }
      }
      if (pos && last) {
        trades.push(closeBoxTrade({ bars, pos, exitIdx: gi, exitPrice: b.c, reason: 'session', friction, tfMs }));
        pos = null; lastExitIdx = gi;
      }
    }
  }
  return { trades, eligibleIndices };
}

function runBoxB(bars, venue) {
  const fmt = venue === 'crypto' ? utcDate : etDate;
  const sessions = groupSessions(bars, fmt);
  const friction = frictionModel(venue, NOTIONAL);
  const tfMs = TF_MS['1h'];
  const trades = [];
  const eligibleIndices = [];
  for (const sb of sessionBoxes(bars, sessions)) {
    eligibleIndices.push(sb.idxs[0]);
    const zoneTop = sb.boxH - 0.15 * sb.atr;
    const zoneBot = sb.boxL + 0.15 * sb.atr;
    let pos = null;
    let lastExitIdx = -1;
    let longCount = 0;
    let shortCount = 0;
    let pending = null; // { side, trigger, sl, tp, fromJ }
    const checkBarriers = (gi) => {
      const b = bars[gi];
      const long = pos.side > 0;
      const hitSl = long ? b.l <= pos.sl : b.h >= pos.sl;
      const hitTp = long ? b.h >= pos.tp : b.l <= pos.tp;
      if (hitSl) {
        const fill = long ? Math.min(b.o, pos.sl) : Math.max(b.o, pos.sl);
        trades.push(closeBoxTrade({ bars, pos, exitIdx: gi, exitPrice: fill, reason: 'stop', friction, tfMs }));
        pos = null; lastExitIdx = gi; return true;
      }
      if (hitTp) {
        const fill = long ? Math.max(b.o, pos.tp) : Math.min(b.o, pos.tp);
        trades.push(closeBoxTrade({ bars, pos, exitIdx: gi, exitPrice: fill, reason: 'tp', friction, tfMs }));
        pos = null; lastExitIdx = gi; return true;
      }
      return false;
    };
    for (let j = 0; j < sb.idxs.length; j++) {
      const gi = sb.idxs[j];
      const b = bars[gi];
      const last = j === sb.idxs.length - 1;
      if (pos) checkBarriers(gi);
      if (!pos && !last && gi > lastExitIdx) {
        if (pending && j > pending.fromJ) {
          const trig = pending.side < 0 ? b.l < pending.trigger : b.h > pending.trigger;
          if (trig) {
            const fill = pending.side < 0 ? Math.min(b.o, pending.trigger) : Math.max(b.o, pending.trigger);
            const { sl, tp } = pending;
            if (pending.side < 0 ? (tp < fill && fill < sl) : (sl < fill && fill < tp)) {
              const { units, entryCost } = friction.size(fill);
              pos = {
                entryIdx: gi, entry: fill, side: pending.side, units, entryCost, sl, tp,
                stopDistancePct: Math.abs(fill - sl) / fill, tpDistancePct: Math.abs(tp - fill) / fill,
              };
              if (pending.side < 0) shortCount++; else longCount++;
              pending = null;
              checkBarriers(gi);
            } else pending = null;
          }
        } else if (!pending && j + 1 < sb.idxs.length) {
          // setup bar = current bar trades into a zone; signal bar = next bar.
          const sig = bars[sb.idxs[j + 1]];
          const bodyFloor = Math.max(Math.abs(sig.c - sig.o), sig.o * 0.0001);
          if (b.h >= zoneTop && shortCount < 1) {
            const upperWick = sig.h - Math.max(sig.o, sig.c);
            if (sig.c <= sig.o && upperWick >= 2 * bodyFloor) {
              pending = { side: -1, trigger: sig.l, sl: sig.h + 0.05 * sb.atr, tp: sb.boxL, fromJ: j + 1 };
            }
          } else if (b.l <= zoneBot && longCount < 1) {
            const lowerWick = Math.min(sig.o, sig.c) - sig.l;
            if (sig.c >= sig.o && lowerWick >= 2 * bodyFloor) {
              pending = { side: 1, trigger: sig.h, sl: sig.l - 0.05 * sb.atr, tp: sb.boxH, fromJ: j + 1 };
            }
          }
        }
      }
      if (pos && last) {
        trades.push(closeBoxTrade({ bars, pos, exitIdx: gi, exitPrice: b.c, reason: 'session', friction, tfMs }));
        pos = null; lastExitIdx = gi;
      }
    }
  }
  return { trades, eligibleIndices };
}

const cutoffMs = Date.now();
const specsA = [];
const specsB = [];
for (const [symbol, venue] of [['SPY', 'equity'], ['QQQ', 'equity'], ['BTCUSDT', 'crypto']]) {
  const bars = loadCandles(symbol, '1h', cutoffMs);
  const a = runBoxA(bars, venue);
  specsA.push({ id: `BOX_A_${symbol}_1h`, label: `Box Theory A (blind) ${symbol} 1h`, gateClass: 'short_term', symbol, tf: '1h', venue, bars, trades: a.trades, eligibleIndices: a.eligibleIndices });
  const bres = runBoxB(bars, venue);
  specsB.push({ id: `BOX_B_${symbol}_1h`, label: `Box Theory B (confirmation) ${symbol} 1h`, gateClass: 'short_term', symbol, tf: '1h', venue, bars, trades: bres.trades, eligibleIndices: bres.eligibleIndices });
}

const notes = [
  '60-minute adaptation of a 5-minute method: this installation has no 5m/15m bars in candles_cache. Results describe the adaptation, not Doug\'s 5-minute method.',
  'Equity sessions are RTH bars only (~7/day in cache); the spec\'s pre/post range inclusion cannot be honored with this cache.',
  'Expansion rule adapted: first 1h bar extremes extend the box once per side before entries on that bar.',
  'Variant B: the spec\'s stop-to-breakeven refinement is not implemented (declared in the pre-registration); max 1 entry per side per session.',
];

const ra = runStudy({ studyId: 'box-a', title: 'Rumers Box Theory — Variant A (blind), 60m adaptation', preregPath: PREREG, specs: specsA, cutoffMs, notes });
console.log('BOX-A done:', ra.passed.map((r) => r.id).join(',') || 'no passes');
const rb = runStudy({ studyId: 'box-b', title: 'Rumers Box Theory — Variant B (confirmation), 60m adaptation', preregPath: PREREG, specs: specsB, cutoffMs, notes });
console.log('BOX-B done:', rb.passed.map((r) => r.id).join(',') || 'no passes');
