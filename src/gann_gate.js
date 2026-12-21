// The single gate every Gann forecast in the system must pass through.
//
// The proof lab (src/gann_lab.js) measures each Gann configuration on an asset's own
// history. This module turns that measurement into one immutable gate object per asset,
// annotates analysis output with proof labels, and answers the only question the rest of
// the system is allowed to ask: "is this level/date proven on this asset, yes or no?".
//
// No I/O here: the catalogue run lives in scripts/research/gann_gate_build.mjs and stores
// the gates in state.gannGate, so bots, panels and CLIs all read the same snapshot.

import { runGannLab, GANN_LAB_GATES } from './gann_lab.js';

export const GANN_GATE_MIN_BARS = 120;
export const GANN_PROVEN_LABEL = 'מוכח היסטורית';
export const GANN_UNPROVEN_LABEL = 'לא מוכח';
// Proof-engine rule (2026-12-21): the old lab gate (runGannLab) is not proof. It has no
// pre-registered rules, no fold-consistency gate and no Benjamini-Hochberg FDR. A Gann
// strategy may trade or be promoted only when the gate carries a proof-engine verdict
// that passed BOTH the engine gates and BH FDR q <= 0.05. Old gate snapshots have no
// such verdict, so they fail closed.
export const GANN_PROOF_ENGINE_REQUIRED = true;

/** Adds a proof-engine + FDR verdict to a gate object (used only by a verified proof run). */
export function stampProofEngineVerdict(gate, verdict = {}) {
  if (!gate || typeof gate !== 'object') return gate;
  const enginePass = verdict.enginePass === true;
  const fdrPass = verdict.fdrPass === true;
  return {
    ...gate,
    proofEngineVerified: enginePass && fdrPass,
    enginePass,
    fdrPass,
    proofEngineVersion: verdict.engineVersion || null,
    proofRuleId: verdict.ruleId || null,
    proofAt: verdict.at || null,
  };
}

/** True only when the gate carries a proof-engine pass AND a BH FDR pass. */
export function proofEngineVerified(gate) {
  return !!gate && gate.ok === true && gate.proofEngineVerified === true
    && gate.enginePass === true && gate.fdrPass === true;
}

const DAY = 86400000;

/** Builds the gate for one asset from its candles. Pure and deterministic. */
export function buildGannGate(candles, { symbol = '', tf = '1d', lookback = 12 } = {}) {
  const bars = Array.isArray(candles) ? candles.length : 0;
  const builtAt = new Date().toISOString();
  if (bars < GANN_GATE_MIN_BARS) {
    return {
      symbol, tf, builtAt, bars,
      ok: false,
      reason: `מדגם קטן מדי (${bars} נרות, נדרש ${GANN_GATE_MIN_BARS}) — אין תחזית מותרת`,
      passed: 0, tested: 0,
      provenDegrees: [], provenRatios: [], provenCycles: [],
      levels: [], dates: [], bias: [], watch: [],
      cycleProven: false,
      proofEngineVerified: false,
      enginePass: false,
      fdrPass: false,
      label: `🔬 אין הוכחה · מדגם ${bars} נרות`,
      gateOpen: false,
    };
  }
  const lab = runGannLab(candles, { lookback });
  if (!lab.ok) {
    return {
      symbol, tf, builtAt, bars,
      ok: false, reason: lab.error || 'המעבדה לא החזירה תוצאה',
      passed: 0, tested: 0,
      provenDegrees: [], provenRatios: [], provenCycles: [],
      levels: [], dates: [], bias: [], watch: [],
      cycleProven: false,
      proofEngineVerified: false,
      enginePass: false,
      fdrPass: false,
      label: '🔬 אין הוכחה',
      gateOpen: false,
    };
  }
  const passing = lab.rows.filter((r) => r.pass);
  const gate = {
    symbol,
    tf,
    builtAt,
    bars,
    ok: true,
    from: new Date(lab.from).toISOString().slice(0, 10),
    to: new Date(lab.to).toISOString().slice(0, 10),
    provider: lab.provider,
    synthetic: lab.synthetic,
    passed: lab.passed,
    tested: lab.tested,
    provenDegrees: passing.filter((r) => r.family === 'price' || r.family === 'jenkinsSqrt').map((r) => Math.abs(Number(r.degree))),
    provenRatios: passing.filter((r) => r.family === 'angle' || r.family === 'angleBounce' || r.family === 'jenkinsWave').map((r) => Number(r.ratio ?? 1)),
    provenCycles: passing.filter((r) => r.family === 'time' || r.family === 'confluence' || r.family === 'jenkinsTime').map((r) => r.id),
    levels: (lab.forecast.levels || []).map((l) => ({ ...l, proven: true, label: GANN_PROVEN_LABEL })),
    dates: (lab.forecast.dates || []).map((d) => ({ ...d, proven: true, label: GANN_PROVEN_LABEL })),
    bias: (lab.forecast.bias || []).map((b) => ({ ...b, proven: true, label: GANN_PROVEN_LABEL })),
    watch: (lab.forecast.watch || []).map((w) => ({ ...w, proven: false, label: GANN_UNPROVEN_LABEL })),
    cycleProven: (lab.forecast.dates || []).length > 0,
    samples: {
      price: Math.max(0, ...lab.rows.filter((r) => r.family === 'price').map((r) => Number(r.samples) || 0)),
      time: Math.max(0, ...lab.rows.filter((r) => r.family === 'time').map((r) => Number(r.samples) || 0)),
    },
    gates: GANN_LAB_GATES,
    scores: lab.rows.map((r) => ({ id: r.id, family: r.family, samples: r.samples, hitRate: r.hitRate, baseline: r.baseline, lift: r.lift, pass: r.pass })),
  };
  gate.label = gate.passed > 0
    ? `🔬 מוכחות ${gate.passed}/${gate.tested} · ${gate.levels.length} רמות`
    : `🔬 0/${gate.tested} מוכחות — אין תחזית מותרת`;
  gate.gateOpen = gate.passed > 0;
  // The old lab never sets a proof-engine/FDR verdict; it can describe levels but cannot
  // allow trading or promotion. A verified proof run must call stampProofEngineVerdict.
  gate.proofEngineVerified = false;
  gate.enginePass = false;
  gate.fdrPass = false;
  return gate;
}

/** A closed gate with an explicit reason (no data, too few bars, or a frame mismatch). */
export function closedGate({ symbol = '', tf = '1d', reason = '' } = {}) {
  return {
    symbol,
    tf,
    ok: false,
    reason: reason || `אין תחזית מוכחת ב-${tf}`,
    passed: 0,
    tested: 0,
    bars: 0,
    provenDegrees: [],
    provenRatios: [],
    provenCycles: [],
    levels: [],
    dates: [],
    bias: [],
    watch: [],
    cycleProven: false,
    proofEngineVerified: false,
    enginePass: false,
    fdrPass: false,
    label: `🔬 אין הוכחה · ${tf}`,
    gateOpen: false,
  };
}

/**
 * Reads the stored gate for a symbol **on its own timeframe**.
 *
 * The snapshot keeps one bucket per timeframe (state.gannGate.byTf) because a level proven
 * on daily bars is not proven on 4h bars. A gate built for another frame is never returned
 * as valid proof: it degrades to an explicitly closed gate instead.
 */
export function gateForSymbol(state, symbol, tf = '1d') {
  const key = String(symbol || '').toUpperCase();
  const want = String(tf || '1d').toLowerCase();
  const snap = state?.gannGate;
  if (!snap) return null;
  const buckets = snap.byTf && typeof snap.byTf === 'object' ? snap.byTf : null;
  const bucket = buckets?.[want] || null;
  const raw = bucket
    ? bucket.bySymbol?.[key]
    : (want === '1d' ? snap.bySymbol?.[key] : null);
  if (!raw || typeof raw !== 'object') {
    if (!bucket && want !== '1d') {
      return closedGate({ symbol: key, tf: want, reason: `אין שער הוכחה ל-${want} לנכס — נדרש שער נפרד לכל מסגרת זמן, ואין תחזית מוכחת` });
    }
    return null;
  }
  if (raw.tf && String(raw.tf).toLowerCase() !== want) {
    return closedGate({ symbol: key, tf: want, reason: `השער השמור הוא ל-${raw.tf} ולא ל-${want} — רמה שהוכחה ב-${raw.tf} אינה מוכחת ב-${want}` });
  }
  return raw;
}

export function gateForDesk(state, desk) {
  return gateForSymbol(state, desk?.symbol, desk?.tf || '1d');
}

/** Annotates an analysis object in place so every downstream view sees proof labels. */
export function annotateGannAnalysis(a, gate) {
  if (!a || !a.ok) return a;
  // A gate from another timeframe is not proof for this analysis.
  if (gate && gate.tf && a.tf && String(gate.tf).toLowerCase() !== String(a.tf).toLowerCase()) {
    gate = closedGate({ symbol: gate.symbol, tf: a.tf, reason: `השער הוא ל-${gate.tf} ולא ל-${a.tf} — אין תחזית מוכחת` });
  }
  if (!gate) {
    a.gate = { ok: false, reason: 'לא נבנה שער הוכחה לנכס', label: '🔬 ללא שער הוכחה', gateOpen: false, provenDegrees: [], provenRatios: [], levels: [], dates: [], cycleProven: false };
  } else {
    a.gate = gate;
  }
  const proven = new Set((a.gate.provenDegrees || []).map((d) => String(Math.abs(Number(d)))));
  const provenRatios = new Set((a.gate.provenRatios || []).map((r) => String(Number(r))));
  const provenDates = (a.gate.dates || []).map((d) => Date.parse(`${d.date}T00:00:00Z`)).filter(Number.isFinite);

  a.sq9Levels = (a.sq9Levels || []).map((l) => ({
    ...l,
    proven: proven.has(String(Math.abs(Number(l.degree)))),
    gateLabel: proven.has(String(Math.abs(Number(l.degree)))) ? GANN_PROVEN_LABEL : GANN_UNPROVEN_LABEL,
  }));
  a.hexLevels = (a.hexLevels || []).map((l) => ({ ...l, proven: false, gateLabel: GANN_UNPROVEN_LABEL }));
  a.futurePivots = (a.futurePivots || []).map((p) => {
    const ts = Date.parse(`${p.date}T00:00:00Z`);
    const hit = a.gate.cycleProven && provenDates.some((t) => Math.abs(t - ts) <= 3 * DAY);
    return { ...p, proven: hit, gateLabel: hit ? GANN_PROVEN_LABEL : GANN_UNPROVEN_LABEL };
  });
  a.provenGateLevels = a.gate.levels || [];
  a.provenGateBias = a.gate.bias || [];
  a.proposals = (a.proposals || []).map((p) => ({
    ...p,
    proven: /\bSq9\s*(45|90|180|360)°/.test(String(p.detail)) ? proven.size > 0 : false,
  }));
  return a;
}

/** Labels forecast windows (Gann Times / integral proof) against the gate. */
export function gateWindows(windows, gate) {
  if (!Array.isArray(windows)) return [];
  const dates = (gate?.dates || []).map((d) => Date.parse(`${d.date}T00:00:00Z`)).filter(Number.isFinite);
  return windows.map((w) => {
    const ts = Date.parse(`${w.date}T00:00:00Z`);
    const proven = !!gate?.cycleProven && Number.isFinite(ts) && dates.some((t) => Math.abs(t - ts) <= 3 * DAY);
    return {
      ...w,
      proven,
      gateLabel: proven ? GANN_PROVEN_LABEL : GANN_UNPROVEN_LABEL,
      gateNote: gate?.ok
        ? (proven ? `חלון שאושר על ידי ${gate.passed}/${gate.tested} קונפיגורציות` : `מחזורי הזמן לא עמדו בשער ההוכחה על הנכס (${gate.passed}/${gate.tested})`)
        : (gate?.reason || 'אין שער הוכחה לנכס'),
    };
  });
}

/** Labels arbitrary price levels: proven only when the gate verifies that exact price. */
export function gateLevels(levels, gate, { tolerance = 0.004 } = {}) {
  const proven = gate?.levels || [];
  return (levels || []).map((l) => {
    const price = Number(l.price);
    const match = proven.find((g) => Number.isFinite(price) && Math.abs(g.price - price) / Math.max(1e-9, price) <= tolerance);
    return {
      ...l,
      proven: !!match,
      gateLabel: match ? GANN_PROVEN_LABEL : GANN_UNPROVEN_LABEL,
      gateSource: match ? match.config : null,
      gateHoldRate: match ? match.holdRate : null,
    };
  });
}

/** Bots may only trade a Gann technique that passed the proof engine AND BH FDR. */
export function strategyGate(strategyId, gate) {
  const id = String(strategyId || '');
  const proofOk = proofEngineVerified(gate);
  const proofWhy = proofOk
    ? `מנוע הוכחה ${gate.proofEngineVersion || ''} · BH FDR עבר`
    : 'אין אישור מנוע-הוכחה + BH FDR (שער הגאן הישן אינו הוכחה) — אסור לסחור או לקדם גאן';
  if (id === 'gann_swing_sq9') {
    return proofOk && (gate.provenDegrees || []).length > 0
      ? { allowed: true, reason: `Sq9 מוכח ${gate.label} · ${proofWhy}`, label: `🔬 ${gate.label}` }
      : { allowed: false, reason: proofOk ? (gate?.reason || 'אין הוכחת Sq9 לנכס — אסור לסחור גאן') : proofWhy, label: `🔬 ${gate?.label || 'אין הוכחה'}` };
  }
  if (id === 'gann_time_cycle') {
    return proofOk && gate.cycleProven
      ? { allowed: true, reason: `מחזור זמן מוכח ${gate.label} · ${proofWhy}`, label: `🔬 ${gate.label}` }
      : { allowed: false, reason: proofOk ? 'מחזורי הזמן לא עמדו בשער ההוכחה ההיסטורי — אסור לסחור גאן' : proofWhy, label: `🔬 ${gate?.label || 'אין הוכחה'}` };
  }
  return { allowed: true, reason: 'לא אסטרטגיית גאן', label: '' };
}

/** Human line for any surface that shows a forecast. */
export function gateSummaryLine(gate, symbol = '') {
  const who = `${symbol}${gate?.tf ? ` ${gate.tf}` : ''}`;
  if (!gate) return `🔬 ${who}: אין שער הוכחה — כל רמה/תאריך מוצגים כלא־מוכחים`;
  if (!gate.ok) return `🔬 ${who}: ${gate.reason}`;
  return `🔬 ${who}: ${gate.passed}/${gate.tested} קונפיגורציות מוכחות · ${gate.levels.length} רמות מוכחות · ${gate.dates.length ? gate.dates[0].date + ' חלון זמן מוכח' : 'אין חלון זמן מוכח'}`;
}
