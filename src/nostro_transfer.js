// Nostro -> regular book transfer, plus clean-up of runaway nostro clones.
//  * pruneNostroBloat: keeps only the best unique nostro desks (state used to grow to 400+ clones-of-clones,
//    a 14 MB state that froze pages) and leaves tombstones so merges never resurrect the pruned desks.
//  * adoptNostroChampions: when a nostro bot clearly outperforms a regular desk (same timeframe / asset class),
//    its strategy and parameters are transplanted onto that regular desk. The desk then re-verifies through the
//    normal ladder (walk-forward -> auditor -> dry-run -> live), so risk gates still apply.
// Pure functions over the state object (no store import) so they run in the browser, Node and Workers.
import { STRATEGIES } from './strategies.js';

const isNostroDesk = (d) => /^nostro_/.test(d?.id || '');
const roundParams = (p = {}) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v]));
const sig = (d) => `${d.strategyId || ''}|${d.symbol || ''}|${d.tf || ''}|${JSON.stringify(roundParams(d.params || {}))}`;
const oosOf = (d) => Number(d.oosMetrics?.returnPct ?? d.metrics?.returnPct) || 0;
const assetClass = (s) => (/USDT$/i.test(s || '') ? 'crypto' : 'stock');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const score = (d) => oosOf(d) * 0.6 + (Number(d.metrics?.profitFactor) || 0) * 8 - (Number(d.metrics?.maxDrawdownPct) || 0) * 0.7 + Math.min(40, (Number(d.metrics?.trades) || 0) / 5);
const noop = () => {};

export function pruneNostroBloat(state, { keep = 16, botsKeep = 40, log = noop } = {}) {
  if (!state) return { removed: 0 };
  const desks = state.desks || [];
  const nostro = desks.filter(isNostroDesk);
  let removedCount = 0;

  if (nostro.length > keep) {
    const bySig = new Map();
    for (const d of nostro) {
      const k = sig(d);
      const cur = bySig.get(k);
      if (!cur || score(d) > score(cur)) bySig.set(k, d);
    }
    const reps = [...bySig.values()].sort((a, b) => score(b) - score(a)).slice(0, keep);
    const keepIds = new Set(reps.map((d) => d.id));
    for (const d of nostro) if (d.openTrade) keepIds.add(d.id); // never orphan an open paper position
    const removed = nostro.filter((d) => !keepIds.has(d.id));
    if (removed.length) {
      const dead = new Set([...(state.prunedDeskIds || []), ...removed.map((d) => d.id)]);
      state.prunedDeskIds = [...dead].slice(-6000);
      const gone = new Set(removed.map((d) => d.id));
      state.desks = desks.filter((d) => !gone.has(d.id));
      removedCount = removed.length;
      log('ok', 'אוריה · CIO', `נוקו ${removed.length} שולחני נוסטרו משוכפלים (נשארו ${keepIds.size} הטובים והייחודיים) — המערכת נעשית קלה ומהירה יותר`);
    }
  }

  const bots = state.nostro?.bots;
  if (Array.isArray(bots) && bots.length > botsKeep) {
    const seen = new Map();
    for (const b of bots) {
      const k = `${b.strategyId}|${b.symbol}|${b.tf}|${JSON.stringify(roundParams(b.params || {}))}`;
      const cur = seen.get(k);
      if (!cur || (b.totalReturnPct || 0) > (cur.totalReturnPct || 0)) seen.set(k, b);
    }
    state.nostro.bots = [...seen.values()].sort((a, b) => (b.totalReturnPct || 0) - (a.totalReturnPct || 0)).slice(0, botsKeep);
  }
  return { removed: removedCount };
}

export function adoptNostroChampions(state, { maxPerRun = 2, cooldownMs = 12 * 3600 * 1000, log = noop } = {}) {
  if (!state) return { adopted: 0 };
  const desks = state.desks || [];
  const now = Date.now();

  const seen = new Set();
  const champs = desks
    .filter((d) => isNostroDesk(d) && d.metrics && d.status !== 'paused' && STRATEGIES[d.strategyId] && !d.lastAudit?.vetoed
      && oosOf(d) >= 10 && (Number(d.metrics.profitFactor) || 0) >= 1.5 && (Number(d.metrics.maxDrawdownPct) || 99) <= 15
      && (Number(d.metrics.trades) || 0) >= 50 && (d.assessment?.robustness ?? 60) >= 50)
    .sort((a, b) => score(b) - score(a))
    .filter((d) => { const k = sig(d); if (seen.has(k)) return false; seen.add(k); return true; });
  if (!champs.length) return { adopted: 0, champions: 0 };

  // Live desks keep the strategy and proof they were promoted with; a champion
  // swap has no Stage 6 gate verdict, so it is limited to non-live desks.
  const targets = desks
    .filter((d) => !isNostroDesk(d) && d.id && d.tf && d.symbol && d.status !== 'live')
    .sort((a, b) => oosOf(a) - oosOf(b));

  const adopted = [];
  for (const t of targets) {
    if (adopted.length >= maxPerRun) break;
    if (t.adoptedFromNostro && now - t.adoptedFromNostro.at < cooldownMs) continue;
    const tOos = oosOf(t);
    const healthy = t.status === 'live' && tOos >= 15 && !t.lastAudit?.vetoed && (Number(t.metrics?.profitFactor) || 0) >= 1.5;
    if (healthy) continue;

    const sameTf = champs.filter((c) => c.tf === t.tf);
    const pick = sameTf.find((c) => c.symbol === t.symbol) || sameTf.find((c) => assetClass(c.symbol) === assetClass(t.symbol));
    const brokenDesk = t.lastAudit?.vetoed || (Number(t.metrics?.returnPct) || 0) < 0 || tOos < 5;
    if (!pick) {
      // No nostro champion on this timeframe: hand over only the proven strategy FAMILY; the optimizer re-tunes it here.
      if (!brokenDesk || t.lockedStrategy) continue;
      const fam = champs.find((c) => assetClass(c.symbol) === assetClass(t.symbol) && c.strategyId !== t.strategyId);
      if (!fam) continue;
      t.aiPlan = {
        strategyId: fam.strategyId,
        rationale: `משפחת אסטרטגיה מוכחת מהנוסטרו (${fam.strategyId}, OOS ${oosOf(fam).toFixed(1)}% ב-${fam.tf}) — הפרמטרים יכוילו מחדש ל-${t.tf}.`,
        at: now,
        consumed: false,
        source: 'nostro_family',
      };
      t.adoptedFromNostro = { at: now, botId: fam.id, strategyId: fam.strategyId, familyOnly: true, oosReturnPct: +oosOf(fam).toFixed(2), prev: { strategyId: t.strategyId, oosReturnPct: tOos } };
      t.dryRunCycles = 0;
      if (t.status !== 'live') t.status = 'optimizing';
      adopted.push({ desk: t.id, from: fam.id, familyOnly: true });
      log('ok', 'אוריה · CIO', `🧬 ${t.label || t.id}: בלי בוט נוסטרו מנצח ב-${t.tf}, אומצה משפחת האסטרטגיה המוכחת (${fam.strategyId}) והאופטימייזר יכייל אותה מחדש.`);
      continue;
    }

    const broken = t.lastAudit?.vetoed || (Number(t.metrics?.returnPct) || 0) < 0;
    const needed = broken ? 0 : tOos * 1.25 + 3;
    if (oosOf(pick) <= needed) continue;
    if (pick.strategyId === t.strategyId && sig(pick).split('|')[3] === sig(t).split('|')[3]) continue;

    const space = STRATEGIES[pick.strategyId]?.space || {};
    const paramBias = {};
    for (const [k, v] of Object.entries(pick.params || {})) {
      const sp = space[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || !sp || sp.type === 'bool') continue;
      let lo = clamp(Math.min(v * 0.8, v * 1.2), sp.min, sp.max);
      let hi = clamp(Math.max(v * 0.8, v * 1.2), sp.min, sp.max);
      if (sp.type === 'int') { lo = Math.round(lo); hi = Math.round(hi); }
      paramBias[k] = [lo, Math.max(lo, hi)];
    }
    const prev = { strategyId: t.strategyId, oosReturnPct: tOos };
    t.strategyId = pick.strategyId;
    t.params = JSON.parse(JSON.stringify(pick.params || {}));
    t.aiPlan = {
      strategyId: pick.strategyId,
      paramBias,
      rationale: `אומץ מבוט נוסטרו מנצח (${pick.symbol} ${pick.tf}): OOS ${oosOf(pick).toFixed(1)}% · PF ${pick.metrics.profitFactor} · DD ${pick.metrics.maxDrawdownPct}% · ${pick.metrics.trades} עסקאות.`,
      at: now,
      consumed: false,
      source: 'nostro_champion',
    };
    t.adoptedFromNostro = {
      at: now,
      botId: pick.id,
      strategyId: pick.strategyId,
      oosReturnPct: +oosOf(pick).toFixed(2),
      profitFactor: pick.metrics.profitFactor,
      maxDrawdownPct: pick.metrics.maxDrawdownPct,
      prev,
    };
    t.dryRunCycles = 0;
    if (t.status !== 'live') t.status = 'optimizing';
    adopted.push({ desk: t.id, from: pick.id });
    log('ok', 'אוריה · CIO', `⚡ ${t.label || t.id}: אומצה האסטרטגיה המנצחת מהנוסטרו (${pick.strategyId}, OOS ${oosOf(pick).toFixed(1)}% מול ${tOos.toFixed(1)}% קודם). השולחן עובר אימות מחדש לפני מסחר חי.`);
  }
  return { adopted: adopted.length, champions: champs.length, details: adopted };
}