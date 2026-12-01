// End-to-end verification of the per-timeframe Gann proof gate.
//
//   node scripts/research/gann_gate_verify.mjs                     # 1d + 4h on BTC and DOGE
//   node scripts/research/gann_gate_verify.mjs BTCUSDT:4h NVDA:1d  # explicit asset:frame pairs
//
// Checks, per asset×frame:
//   • the stored gate exists FOR THAT FRAME (gate.tf === frame) and comes from the DB snapshot
//   • every Sq9 level / time window carries an explicit proof label consistent with the gate
//   • the executive forecast carries the gate
//   • a Gann bot is allowed only when its technique is proven on that frame
//   • a gate from another frame can never make a level "proven"
//   • an asset with too few bars on that frame is vetoed with the sample size

import os from 'node:os';
import path from 'node:path';
import { installFileStorage } from '../../runner/localstorage.mjs';

installFileStorage({
  cacheFile: path.join(os.tmpdir(), `alta-gann-verify-${process.pid}.json`),
  seedFile: path.join(process.cwd(), 'data', 'state.json'),
  key: 'alta-capital-firm-v1',
});

const { store } = await import('../../src/store.js');
const { handleDbRequest } = await import('../../netlify/functions/db.mjs');
const { mergeFirmStates } = await import('../../src/state_merge.js');
const { getCandles } = await import('../../src/market.js');
const { analyzeGannHistoryAndForecast } = await import('../../src/gann.js');
const { gateForSymbol, strategyGate, gateSummaryLine, buildGannGate, GANN_GATE_MIN_BARS } = await import('../../src/gann_gate.js');
const { buildGannExecutiveForecast } = await import('../../src/gann_guide.js');

store.load();
const pulled = await handleDbRequest('GET', { action: 'pull' });
if (pulled?.state && Array.isArray(pulled.state.desks) && pulled.state.desks.length) {
  const merged = mergeFirmStates(store.state, pulled.state);
  store.state = { ...store.state, ...merged, settings: { ...store.state.settings, ...(pulled.state.settings || {}) } };
}

const argv = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const pairs = argv.length
  ? argv.map((a) => {
      const [s, t] = a.split(':');
      return { symbol: s.toUpperCase(), tf: (t || '1d').toLowerCase() };
    })
  : [
      { symbol: 'BTCUSDT', tf: '1d' },
      { symbol: 'BTCUSDT', tf: '4h' },
      { symbol: 'DOGEUSDT', tf: '1d' },
      { symbol: 'DOGEUSDT', tf: '4h' },
    ];

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` · ${detail}` : ''}`);
  if (!ok) failures += 1;
};

// --- Snapshot structure: every asset × every frame lives in the DB ------------------------
console.log('===== מבנה ה-snapshot (state.gannGate.byTf) =====');
const snap = store.state.gannGate;
const frames = Object.keys(snap?.byTf || {});
check('ה-snapshot מכיל 1d', !!snap?.byTf?.['1d']?.bySymbol);
check('ה-snapshot מכיל 4h', !!snap?.byTf?.['4h']?.bySymbol);
check('ה-snapshot מכיל גם 1h', !!snap?.byTf?.['1h']?.bySymbol);
const counts = frames.map((f) => `${f}:${Object.keys(snap.byTf[f].bySymbol || {}).length}`);
console.log(`  מסגרות שנשמרו: ${counts.join(' · ')}`);
check('לכל מסגרת רשומה לכל נכסי הקטלוג', frames.every((f) => {
  const have = new Set(Object.keys(snap.byTf[f].bySymbol || {}));
  return (pulled?.state?.gannGate ? Object.keys(pulled.state.gannGate.byTf?.[f]?.bySymbol || {}) : []).length >= 60
    && have.size >= 60;
}), counts.join(' · '));
console.log('');

for (const { symbol, tf } of pairs) {
  console.log(`===== ${symbol} · ${tf} =====`);
  let candles = [];
  try {
    candles = await getCandles(symbol, tf, { limit: 10000, force: false });
  } catch (e) {
    console.log(`  ❌ לא נטענו נרות ${tf}: ${e.message}`);
    failures += 1;
    continue;
  }
  const gate = gateForSymbol(store.state, symbol, tf);
  if (!gate) {
    console.log(`  ❌ אין שער שמור ל-${tf}`);
    failures += 1;
    continue;
  }
  console.log(`  שער: ${gateSummaryLine(gate, symbol)}`);
  console.log(`  מדגם: ${gate.bars} נרות ${tf} · ${gate.passed}/${gate.tested} מוכחות · ${gate.reason || 'ללא פסילה'}`);
  check(`השער הוא של המסגרת ${tf}`, String(gate.tf).toLowerCase() === tf, `gate.tf=${gate.tf}`);

  const a = analyzeGannHistoryAndForecast(candles, { lookback: 10, gate, tf });
  if (!a.ok) {
    console.log(`  ❌ הניתוח נכשל: ${a.error}`);
    failures += 1;
    continue;
  }
  check(`הניתוח נושא שער ${tf}`, a.gate?.tf === tf && a.tf === tf, `${a.gate.label}`);
  const sq9Proven = (a.sq9Levels || []).filter((l) => l.proven).length;
  const pivotsProven = (a.futurePivots || []).filter((p) => p.proven).length;
  const labelsPresent = [...(a.sq9Levels || []), ...(a.futurePivots || [])]
    .every((x) => x.gateLabel === 'מוכח היסטורית' || x.gateLabel === 'לא מוכח');
  console.log(`  רמות Sq9: ${sq9Proven} מוכחות · ${(a.sq9Levels || []).length - sq9Proven} לא מוכחות · חלונות זמן מוכחים: ${pivotsProven}`);
  check('לכל רמה/תאריך יש תווית מפורשת', labelsPresent);
  check('התוויות תואמות את השער', gate.gateOpen ? sq9Proven > 0 : sq9Proven === 0,
    gate.gateOpen ? 'שער פתוח ולכן יש רמות מוכחות' : 'שער סגור ולכן אפס רמות מוכחות');

  const fc = buildGannExecutiveForecast(a, symbol, store.state, gate);
  console.log(`  תחזית: ${fc.directionLabel} · שער ${fc.labGate ? `${fc.labGate.passed}/${fc.labGate.tested}` : 'חסר'}`);
  console.log(`  יעד: ${fc.target1 ? `${fc.target1.price} ${fc.target1.proven ? '✓ מוכח' : '✗ לא מוכח'}` : '—'} · תמיכה: ${fc.support1 ? `${fc.support1.price} ${fc.support1.proven ? '✓ מוכח' : '✗ לא מוכח'}` : '—'}`);
  check('לתחזית יש שער ותווית', !!fc.labGate);
  check('יעד מוצג עם תווית הוכחה', !!fc.target1 && typeof fc.target1.proven === 'boolean');

  const swing = strategyGate('gann_swing_sq9', gate);
  const cycle = strategyGate('gann_time_cycle', gate);
  console.log(`  בוט Sq9: ${swing.allowed ? 'מותר' : 'חסום'} — ${swing.reason}`);
  console.log(`  בוט מחזורי זמן: ${cycle.allowed ? 'מותר' : 'חסום'} — ${cycle.reason}`);
  check('בוט Sq9 נפתח רק כשיש הוכחת Sq9 במסגרת', swing.allowed === !!(gate.ok && (gate.provenDegrees || []).length));
  check('בוט מחזורי זמן נפתח רק כשיש מחזור מוכח במסגרת', cycle.allowed === !!(gate.ok && gate.cycleProven));

  // Cross-frame guard: the same analysis fed a different frame's gate must prove nothing.
  const otherTf = tf === '1d' ? '4h' : '1d';
  const otherGate = gateForSymbol(store.state, symbol, otherTf);
  if (otherGate) {
    const cross = analyzeGannHistoryAndForecast(candles, { lookback: 10, gate: otherGate, tf });
    const crossProven = [...(cross.sq9Levels || []), ...(cross.futurePivots || [])].some((x) => x.proven);
    const crossClosed = cross.gate?.gateOpen === false && cross.gateFrameOk === false && String(cross.gate?.tf) === tf;
    console.log(`  הגנת מסגרת: שער ${otherTf} הוזן לניתוח ${tf} → ${crossClosed ? 'נדחה (סגור)' : 'לא נדחה (!)'} · ${cross.gate?.reason || ''}${crossProven ? ' · יש רמות מוכחות (!)' : ' · אפס רמות מוכחות'}`);
    check(`שער ${otherTf} נדחה ולא מסמן הוכחה בניתוח ${tf}`, !crossProven && crossClosed);
  }

  // Sample-size veto on this frame: the same asset truncated below the minimum.
  const shortGate = buildGannGate(candles.slice(-40), { symbol: `${symbol}_SHORT`, tf });
  check(`מדגם קצר ב-${tf} נפסל עם סיבה`, shortGate.ok === false && /מדגם/.test(String(shortGate.reason)),
    `נרות ${shortGate.bars} < ${GANN_GATE_MIN_BARS} · ${shortGate.reason}`);
  check(`אין רמות מוכחות במדגם קצר ב-${tf}`, (shortGate.levels || []).length === 0 && (shortGate.dates || []).length === 0);
  console.log('');
}

console.log('===== תוצאה =====');
if (failures) {
  console.log(`❌ ${failures} בדיקות נכשלו`);
  process.exit(1);
}
console.log('✅ כל בדיקות השער עברו (כל נכס × כל מסגרת זמן)');
process.exit(0);
