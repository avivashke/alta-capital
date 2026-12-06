// Central brain for copy-trading.
//
// Learns from the most successful lead traders the system observes (OKX public
// copy-trading), ranks them by a composite profitability score, promotes the
// profitable/proven ones into the shared paper (demo) portfolio, and keeps a
// "connect to a real portfolio later" switch. Nothing here sends real orders.

import { store } from './store.js';
import { getInvoState, updateInvoState } from './invo.js';
import { fetchLeaders } from './traders.js';
import { syncMirrors } from './copy_mirror.js';

const DEFAULT_BRAIN = {
  enabled: true,
  minRoiPct: 10,
  minWinRatePct: 55,
  minLeadDays: 30,
  minPnlUsd: 1000,
  maxPromoted: 10,
  promoted: [],
  lastRunAt: null,
  lastSummary: null,
  connectToRealPortfolio: false,
};

function clone(v) { return JSON.parse(JSON.stringify(v)); }

export function ensureCopyBrain(s = getInvoState()) {
  if (!s || typeof s !== 'object') return null;
  if (!s.copyBrain || typeof s.copyBrain !== 'object') {
    s.copyBrain = clone(DEFAULT_BRAIN);
  } else {
    for (const [k, v] of Object.entries(DEFAULT_BRAIN)) {
      if (!(k in s.copyBrain)) s.copyBrain[k] = clone(v);
    }
  }
  if (!Array.isArray(s.copyBrain.promoted)) s.copyBrain.promoted = [];
  return s.copyBrain;
}

export function getCopyBrain() {
  return ensureCopyBrain(getInvoState());
}

/** Composite profitability score (0-100) for a lead trader. */
export function scoreTrader(trader) {
  const roi = Number(trader?.roiPct) || 0;
  const wr = Number(trader?.winRatePct) || 0;
  const pnl = Number(trader?.pnlUsd) || 0;
  const days = Number(trader?.leadDays) || 0;
  const aum = Number(trader?.aumUsd) || 0;
  let score = 0;
  score += Math.min(40, roi * 0.8);
  score += Math.min(20, wr * 0.2);
  score += Math.min(15, Math.log10(Math.max(1, pnl)) * 3);
  score += Math.min(15, days / 12);
  score += Math.min(10, aum / 50000);
  return Math.round(Math.max(0, Math.min(100, score)));
}

function eligible(trader, brain) {
  return (Number(trader?.roiPct) || 0) >= (brain.minRoiPct || 0)
    && (Number(trader?.winRatePct) || 0) >= (brain.minWinRatePct || 0)
    && (Number(trader?.leadDays) || 0) >= (brain.minLeadDays || 0)
    && (Number(trader?.pnlUsd) || 0) >= (brain.minPnlUsd || 0);
}

export async function runCopyBrainCycle({ force = false } = {}) {
  const s = getInvoState();
  const brain = ensureCopyBrain(s);
  if (!brain) return { ok: false, reason: 'no-state' };
  if (!brain.enabled && !force) return { ok: false, reason: 'brain-disabled' };

  let data;
  try {
    data = await fetchLeaders({ force: true });
  } catch (err) {
    return { ok: false, reason: err?.message || 'fetch-failed' };
  }
  const leaders = data?.traders || [];
  const scored = leaders.map((t) => ({ ...t, score: scoreTrader(t) }));
  const eligibleList = scored
    .filter((t) => eligible(t, brain))
    .sort((a, b) => b.score - a.score)
    .slice(0, brain.maxPromoted || 5);

  const subs = new Set(s.activeSubscriptions || []);
  const promotedMap = new Map((brain.promoted || []).map((p) => [p.traderId, p]));
  let newlyPromoted = 0;
  for (const t of eligibleList) {
    if (!subs.has(t.id)) { subs.add(t.id); newlyPromoted += 1; }
    const existing = promotedMap.get(t.id);
    if (existing) {
      existing.score = t.score;
      existing.roiPct = t.roiPct;
      existing.winRatePct = t.winRatePct;
      existing.pnlUsd = t.pnlUsd;
      existing.leadDays = t.leadDays;
      existing.name = t.name;
    } else {
      promotedMap.set(t.id, {
        traderId: t.id,
        name: t.name,
        score: t.score,
        roiPct: t.roiPct,
        winRatePct: t.winRatePct,
        pnlUsd: t.pnlUsd,
        leadDays: t.leadDays,
        promotedAt: Date.now(),
        paperRealizedPnl: 0,
      });
    }
  }

  let promoted = Array.from(promotedMap.values())
    .sort((a, b) => b.score - a.score);
  if (promoted.length > (brain.maxPromoted || 5) * 2) promoted = promoted.slice(0, (brain.maxPromoted || 5) * 2);

  // Update paper realized PnL per promoted trader from replicated trades.
  const replicated = (s.replicatedTrades || []).filter((t) => t.action === 'CLOSE');
  for (const p of promoted) {
    p.paperRealizedPnl = replicated
      .filter((t) => t.traderCode === p.traderId)
      .reduce((sum, t) => sum + (Number(t.pnlUsd) || 0), 0);
  }

  const summary = {
    scanned: leaders.length,
    eligible: eligibleList.length,
    promoted: promoted.length,
    newlyPromoted,
    at: Date.now(),
  };

  updateInvoState({
    activeSubscriptions: Array.from(subs),
    copyBrain: {
      ...brain,
      promoted,
      lastRunAt: Date.now(),
      lastSummary: summary,
    },
  });

  if (subs.size) {
    try { await syncMirrors({ reason: 'brain-cycle' }); } catch (e) { /* non-fatal */ }
  }
  store.save();
  return { ok: true, ...summary };
}

let brainTimer = null;
export function startCopyBrainLoop() {
  if (brainTimer) return brainTimer;
  brainTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const b = getCopyBrain();
    if (!b || !b.enabled) return;
    runCopyBrainCycle().catch((err) => console.warn('[copy-brain]', err));
  }, 300_000);
  return brainTimer;
}

export function isCopyBrainRunning() { return !!brainTimer; }
