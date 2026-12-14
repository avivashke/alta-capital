// Comprehensive Page-Context & Visual Multimodal Extractor
// Extracts deep financial state, chart indicators, Gann/Nostro/Invo data, and visual canvas snapshots
// for the AI Advisor and Page Chat, prioritizing online models with free tiers (Gemini, Groq, Claude, OpenRouter).

import { store } from './store.js';
import { quotes, lastPrice, marketState } from './market.js';
import { addPoolEntry } from './keypool.js';
import { ROUTE_LABELS } from './config.js';
import { MAIN_BOOK_ID, GANN_PRO_BOOK_ID, hubSummary } from './portfolio_hub.js';
import { getNostroSummary } from './nostro.js';
import { h, openModal, toast } from './ui.js';

function fmtPx(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1000) return `$${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}`;
  if (Math.abs(n) >= 10) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(4)}`;
}

function fmtMoney(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '$0';
  return `${n < 0 ? '-' : ''}$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
}

function pctStr(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0.00%';
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function tfHebrew(tf) {
  const map = { '1d': 'יומי (נר אחד = יום)', '4h': '4 שעות', '1h': 'שעתי', '1w': 'שבועי (נר אחד = שבוע)' };
  return map[tf] || tf || 'יומי';
}

function toolHebrew(tool) {
  const map = {
    pan: 'הזזה ובחירת אלמנטים',
    fan: 'ציור מניפת זוויות גאן',
    square2: 'ציור ריבוע שפל↔שיא (2 נקודות)',
    square1: 'פתיחת ריבוע מאסטר מנקודה אחת',
    hline: 'קו מחיר אופקי',
    erase: 'מחיקת אלמנט בלחיצה',
  };
  return map[tool] || 'הזזה ובחירה';
}

function readLiveGannSnapshot() {
  if (typeof window === 'undefined') return { gann: null, pro: null, chart: null };
  const gann = window.__altaGannLive || null;
  const pro = window.__altaGannProLive || null;
  let chart = null;
  try {
    chart = typeof pro?.getChartState === 'function' ? pro.getChartState() : null;
  } catch { /* ignore */ }
  return { gann, pro, chart };
}

/**
 * Returns live header metadata and a change-detection fingerprint for the floating Page AI Chat.
 */
export function getLivePageHeaderMeta(route = 'overview') {
  const s = store.state || {};
  const baseLabel = ROUTE_LABELS[route] || route || 'סקירה ותיק ראשי';
  if (route === 'gann') {
    const { gann, pro, chart } = readLiveGannSnapshot();
    const sym = gann?.symbol || pro?.symbol || 'BTCUSDT';
    const tf = gann?.tf || pro?.tf || '1d';
    const mainTab = gann?.mainTab || 'pro';
    const tabLbl = gann?.mainTabLabel || '🔯 Gann Pro (Optuma+)';
    const sub = gann?.subTab ? ` · ${gann.subTab}` : '';
    const idealRank = mainTab === 'pro' ? (pro?.idealRank || 1) : 0;
    const drawings = chart?.drawingsCount || 0;
    return {
      title: `🤖 הסבר פשוט · ${baseLabel}`,
      subtitle: `${sym} (${tf}) · ${tabLbl}${sub}`,
      fingerprint: `gann|${mainTab}|${gann?.subTab || ''}|${sym}|${tf}|i${idealRank}|d${drawings}`,
    };
  }
  if (route === 'nostro') {
    const nSum = getNostroSummary(s);
    const sqPct = nSum.squadBestFirm?.payoutSuccessRatePct ?? 0;
    return {
      title: `🤖 הסבר פשוט · ${baseLabel}`,
      subtitle: `${nSum.readyBots.length}/${nSum.activeBots.length} עוברים · נבחרת ${sqPct}% · ${nSum.roomActive} בחדר המסחר`,
      fingerprint: `nostro|${nSum.readyBots.length}|${nSum.activeBots.length}|${nSum.evPositiveBots.length}|${nSum.disabledBots.length}|${nSum.roomActive}|${nSum.roomFunded}|${nSum.vaultBalance}|${sqPct}|${nSum.totalWithdrawableUsd}`,
    };
  }
  if (route === 'overview' || route === 'portfolio' || route === 'invo') {
    const hub = hubSummary(s);
    const main = hub.books.find((b) => b.id === MAIN_BOOK_ID);
    const nSum = getNostroSummary(s);
    const eq = Math.round(Number(main?.equity) || 50000);
    return {
      title: `🤖 הסבר פשוט · ${baseLabel}`,
      subtitle: `תיק ראשי ${fmtMoney(eq)} · ${hub.books.length} תיקים · נוסטרו ${nSum.readyBots.length}/${nSum.activeBots.length}`,
      fingerprint: `${route}|${eq}|${hub.books.length}|${nSum.readyBots.length}/${nSum.activeBots.length}|${nSum.roomActive}|${nSum.vaultBalance}`,
    };
  }
  if (route === 'bots' || route === 'proven') {
    const nSum = getNostroSummary(s);
    const liveDesks = (s.desks || []).filter((d) => d.status === 'live').length;
    return {
      title: `🤖 הסבר פשוט · ${baseLabel}`,
      subtitle: `${liveDesks} שולחנות חיים · נוסטרו ${nSum.readyBots.length}/${nSum.activeBots.length} עוברים`,
      fingerprint: `${route}|${liveDesks}|${(s.desks || []).length}|${nSum.readyBots.length}/${nSum.activeBots.length}|${nSum.evPositiveBots.length}|${nSum.roomActive}`,
    };
  }
  if (route === 'agents' || route === 'advisor' || route === 'academy') {
    const tel = s.aiPoolTelemetry || {};
    const nSum = getNostroSummary(s);
    return {
      title: `🤖 הסבר פשוט · ${baseLabel}`,
      subtitle: `${tel.okCalls || 0} קריאות AI · נוסטרו ${nSum.readyBots.length}/${nSum.activeBots.length}`,
      fingerprint: `${route}|${tel.okCalls || 0}|${tel.estTokensTotal || 0}|${nSum.readyBots.length}/${nSum.activeBots.length}`,
    };
  }
  return {
    title: `🤖 הסבר פשוט · ${baseLabel}`,
    subtitle: `עמוד נוכחי: ${baseLabel}`,
    fingerprint: `route|${route}|${s.stats?.cycles || 0}`,
  };
}

/**
 * Captures an image (data URL) of the active chart canvas or visual element on the page.
 */
export function captureActiveViewImage() {
  if (typeof document === 'undefined') return null;
  try {
    const view = document.getElementById('view');
    if (!view) return null;

    const canvases = view.querySelectorAll('canvas');
    for (const canvas of canvases) {
      if (canvas.width > 150 && canvas.height > 120) {
        try {
          const dataUrl = canvas.toDataURL('image/png');
          if (dataUrl && dataUrl.length > 200) return dataUrl;
        } catch (e) {
          console.warn('[captureActiveViewImage] canvas export warn:', e);
        }
      }
    }

    const svg = view.querySelector('svg');
    if (svg && (svg.clientWidth > 200 || svg.getAttribute('viewBox'))) {
      try {
        const svgStr = new XMLSerializer().serializeToString(svg);
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgStr)}`;
      } catch (e) {
        console.warn('[captureActiveViewImage] SVG export warn:', e);
      }
    }
  } catch (err) {
    console.warn('[captureActiveViewImage] failed:', err);
  }
  return null;
}

/**
 * Builds rich, live, structured context of the current screen for AI consumption.
 */
export function buildComprehensivePageContext(route = 'overview') {
  const s = store.state;
  const sections = [];
  const pageTitle = ROUTE_LABELS[route] || route || 'סקירה ותיק ראשי';

  sections.push(`📌 עמוד נוכחי: ${pageTitle} (#/${route})`);
  sections.push(`מקור נתוני שוק: ${marketState.synthetic ? 'מצב הדגמה' : `נתוני שוק חיים (${marketState.provider || 'Live'})`}`);

  if (route === 'gann') {
    const { gann, pro, chart } = readLiveGannSnapshot();
    const sym = gann?.symbol || pro?.symbol || 'BTCUSDT';
    const tf = gann?.tf || pro?.tf || '1d';
    const mainTab = gann?.mainTab || 'pro';
    const tabLbl = gann?.mainTabLabel || '🔯 Gann Pro (Optuma+)';
    const livePx = pro?.currentPrice || gann?.analysis?.currentPrice || quotes[sym]?.price || lastPrice(sym);

    sections.push(`\n🔯 מצב מודול גאן כרגע על המסך:`);
    sections.push(`- נכס נבחר: ${sym} | טווח זמן: ${tfHebrew(tf)} | מחיר חי: ${fmtPx(livePx)} | עומק היסטוריה טעונה: ${gann?.candlesCount || pro?.candlesCount || 0} נרות`);
    sections.push(`- לשונית משנה פעילה בתוך גאן: ${tabLbl}${gann?.subTab ? ` (תת-לשונית: ${gann.subTab})` : ''}`);

    if (gann?.gate) {
      sections.push(`- שער ההוכחה (בקרת איכות): ${gann.gate.open ? 'פתוח (עבר אימות)' : 'זהירות / בבדיקה'} — ${gann.gate.summary || gann.gate.label}`);
    }

    if (mainTab === 'pro' && pro && pro.symbol === sym) {
      const verdictHe = pro.signal === 'LONG' ? 'LONG (נטייה לעלייה / קנייה)' : pro.signal === 'SHORT' ? 'SHORT (נטייה לירידה / מכירה)' : 'WAIT (המתנה לאישור — לא למהר להיכנס)';
      sections.push(`\n🎯 נתוני Gann Pro בזמן אמת:`);
      sections.push(`- החלטת מערכת: ${verdictHe} | ציון התכנסות (Confluence): ${pro.scoreNow}/100 | הטיה: ${pro.bias === 'bullish' ? 'שורית (עלייה)' : pro.bias === 'bearish' ? 'דובית (ירידה)' : 'נייטרלית'}`);
      sections.push(`- מגמת סווינג (${pro.swingMode === 'bars' ? `${pro.swingBars}-Bar` : pro.swingMode}): ${pro.swingTrend === 'up' ? 'מגמת עלייה' : 'מגמת ירידה'} | מצב איזון (Overbalance): ${pro.overbalance?.dualOverbalance ? 'חריגה כפולה במחיר ובזמן (איתות אזהרה להיפוך)' : pro.overbalance?.priceOverbalance ? 'חריגת מחיר' : pro.overbalance?.timeOverbalance ? 'חריגת זמן' : 'איזון תקין'}`);
      if (pro.overbalance?.summary) sections.push(`- הסבר איזון גלים: ${pro.overbalance.summary}`);
      if (pro.nearestSupport) sections.push(`- תמיכה (רצפת מחיר קרובה): ${fmtPx(pro.nearestSupport.price)} (מרחק ${pro.nearestSupport.distPct}%, חוזק ${pro.nearestSupport.score})`);
      if (pro.nearestResist) sections.push(`- התנגדות (תקרת מחיר קרובה): ${fmtPx(pro.nearestResist.price)} (מרחק +${pro.nearestResist.distPct}%, חוזק ${pro.nearestResist.score})`);
      if (pro.nextTimeWindow) sections.push(`- חלון זמן קרוב לשינוי כיוון אפשרי: ${pro.nextTimeWindow.date} (בעוד ${pro.nextTimeWindow.daysAhead} ימים, ציון ${pro.nextTimeWindow.score}, סיבות: ${(pro.nextTimeWindow.reasons || []).slice(0, 2).join(', ')})`);
      sections.push(`- בדיקת אמינות על העבר (Walk-Forward): ${pro.walkForward?.proven ? 'מוכח סטטיסטית' : 'טרם עבר רף הוכחה מלא'} (${pro.walkForward?.priceHoldRatePct ?? '—'}% החזקת רמות)`);

      if (pro.activeIdeal) {
        const id = pro.activeIdeal;
        sections.push(`\n🟨 הסטאפ האידיאלי (ריבוע שפל↔שיא בזמן) שמוצג על הגרף (#${pro.idealRank} מתוך ${pro.idealCount}):`);
        sections.push(`- כיוון הריבוע: ${id.direction === 'up' ? 'משפל לשיא (עלייה)' : 'משיא לשפל (ירידה)'} | ציון התאמה/תהודה: ${id.resonanceScore}/100`);
        sections.push(`- עוגן 1 ← עוגן 2: ${fmtPx(id.p1?.price)} (${id.p1?.date}) ←→ ${fmtPx(id.p2?.price)} (${id.p2?.date}) | שינוי ${id.deltaPct > 0 ? '+' : ''}${id.deltaPct}% | משך ${id.deltaBars} נרות (${id.deltaDays} ימים)`);
        sections.push(`- קצב קו 1×1 טבעי: ${fmtPx(id.scale1x1)} לנר | מחזור גאן קרוב: ${id.nearestGannCycle}`);
        sections.push(`- דיוק היסטורי של הריבוע: רמות מחיר ${id.priceHitRatePct ?? '—'}% (${id.priceTouches} נגיעות), מועדי זמן ${id.timeHitRatePct ?? '—'}% (${id.timeHits}/${id.timeTested} פגיעות)`);
        if (id.futureTimeDates?.length) {
          sections.push(`- תאריכי ריבוע זמן קרובים מהסטאפ: ${id.futureTimeDates.slice(0, 3).map((ft) => `${ft.date} (${ft.label}, בעוד ${ft.barsAhead} נרות)`).join(' | ')}`);
        }
        if (id.reasonHebrew) sections.push(`- למה המערכת בחרה בריבוע הזה: ${id.reasonHebrew}`);
      }

      if (chart) {
        const activeLayers = Object.entries(chart.layers || {}).filter(([, v]) => v).map(([k]) => ({
          showIdealSetup: 'ריבוע אידיאלי',
          showSwings: 'קווי סווינג',
          showPriceZones: 'רצועות תמיכה/התנגדות',
          showGpl: 'קווים פלנטריים',
          showTimeWindows: 'חלונות זמן',
          showForecast: 'תחזית מחזורית',
          showOverbalance: 'התראות Overbalance',
        }[k] || k));
        sections.push(`\n🖼️ מצב הגרף האינטראקטיבי שהמשתמש רואה כרגע:`);
        sections.push(`- טווח מוצג על המסך: ${chart.visibleBars} נרות מתוך ${chart.totalBars} (${chart.fromDate} עד ${chart.toDate}) | טווח מחיר בגרף: ${fmtPx(chart.yMin)}–${fmtPx(chart.yMax)}`);
        sections.push(`- כלי עכבר פעיל: ${toolHebrew(chart.tool)} | נעילת זווית 1×1 גאומטרית: ${chart.lock1x1 ? 'מופעלת' : 'כבויה'} | שכבות מוצגות: ${activeLayers.join(', ') || 'נרות בלבד'}`);
        sections.push(`- ציורים ידניים שפתח המשתמש על הגרף: ${chart.drawingsCount} (מניפות: ${chart.drawingKinds?.fan || 0}, ריבועי 2 נק׳: ${chart.drawingKinds?.square2 || 0}, ריבועי מאסטר: ${chart.drawingKinds?.square1 || 0}, קווים אופקיים: ${chart.drawingKinds?.hline || 0})`);
      }

      if (pro.gannBook) {
        sections.push(`- תיק בוט Gann Pro אוטונומי ($10,000): שווי נוכחי ${fmtMoney(pro.gannBook.equity)} (${pctStr(pro.gannBook.returnPct)}), ${pro.gannBook.openCount ?? 0} פוזיציות פתוחות, ${pro.gannBook.tradesCount ?? 0} עסקאות סגורות על ${pro.gannDesksCount} שולחנות.`);
      }
    } else if (gann?.analysis) {
      const a = gann.analysis;
      sections.push(`\n📐 נתוני ניתוח גאן בלשונית ${tabLbl}:`);
      sections.push(`- עוגן מרכזי: ${fmtPx(a.anchorPivot?.price)} (${a.anchorPivot?.type === 'low' ? 'שפל' : 'שיא'}, ${a.anchorPivot?.date || '—'}) | טבעת ריבוע ה-9: #${a.ringNumber ?? '—'} | זווית גלגל: ${a.wheelAngle ?? '—'}°`);
      if (a.angle1x1) sections.push(`- קו 1×1: המחיר ${a.angle1x1.abovePrice ? 'מעל הקו (שורי)' : 'מתחת לקו (דובי)'} (מחיר הקו כיום: ${fmtPx(a.angle1x1.projectedNow)})`);
      if (a.sq9Levels?.length) sections.push(`- רמות ריבוע ה-9 (Sq9) קרובות: ${a.sq9Levels.slice(0, 4).map((l) => `${l.degree}°=${fmtPx(l.price)}`).join(', ')}`);
      if (a.futurePivots?.length) sections.push(`- מועדי מפנה קרובים: ${a.futurePivots.slice(0, 3).map((p) => `${p.date} (${p.confluenceLabel || ''})`).join(' | ')}`);
      if (a.fundamentalProof) sections.push(`- הוכחת גאן מול אירועי חדשות בעבר: ${a.fundamentalProof.matchedCount}/${a.fundamentalProof.totalInSpan} אירועים (${a.fundamentalProof.matchRatePct}%)`);
    }

    if (s.whatsappGann?.groupName) {
      sections.push(`- מודיעין קבוצת וואטסאפ: "${s.whatsappGann.groupName}" (${s.whatsappGann.relevantInsightsCount || 0} תובנות · הטיה: ${s.whatsappGann.overallBias || '—'}).`);
    }
  } else if (route === 'overview' || route === 'portfolio') {
    const hub = hubSummary(s);
    const main = hub.books.find((b) => b.id === MAIN_BOOK_ID);
    const gannBook = hub.books.find((b) => b.id === GANN_PRO_BOOK_ID);
    const stratBooks = hub.books.filter((b) => b.kind === 'strategy');
    const mirrorBooks = hub.books.filter((b) => b.kind === 'mirror');
    sections.push(`\n💼 מצב התיקים החי כרגע:`);
    if (main) {
      sections.push(`- תיק ראשי ($50,000): שווי ${fmtMoney(main.equity)} (${pctStr(main.pnlPct)}), רווח/הפסד ${fmtMoney(main.pnl)}, ${main.open ?? 0} עסקאות פתוחות, ${main.closed ?? 0} עסקאות שנסגרו${main.winRate != null ? `, אחוז הצלחה ${Math.round(main.winRate)}%` : ''}.`);
    }
    if (gannBook) {
      sections.push(`- תיק בוט Gann Pro ($10,000): שווי ${fmtMoney(gannBook.equity)} (${pctStr(gannBook.pnlPct)}), ${gannBook.open ?? 0} פתוחות, ${gannBook.closed ?? 0} נסגרו.`);
    }
    sections.push(`- תיקי אסטרטגיות נפרדים: ${stratBooks.length} תיקים | תיקי חיקוי סוחרים (Copy): ${mirrorBooks.length} תיקים | סה״כ הון מנוהל בהדמיה: ${fmtMoney(hub.books.reduce((sum, b) => sum + (Number(b.equity) || 0), 0))}.`);
  } else if (route === 'nostro') {
    const nSum = getNostroSummary(s);
    const sq = nSum.squadBestFirm;
    sections.push(`\n🏆 מצב מודול נוסטרו (Prop Firm — נתונים מסונכרנים):`);
    sections.push(`- צי בוטים פעילים: ${nSum.activeBots.length} (מתוך ${nSum.totalBots} סה״כ, ${nSum.disabledBots.length} מושבתים מדוח OOS) | עוברים כחשבון בודד: ${nSum.readyBots.length} | בעלי תוחלת חיובית (EV+): ${nSum.evPositiveBots.length}`);
    if (sq) {
      sections.push(`- נבחרת Alpha Squad (4 רגליים משולבות על תיק אחד): ${sq.payoutSuccessRatePct}% הגעה למשיכה ב-${sq.firmName}, שריפה ${sq.blownRatePct}%, תוחלת +${fmtMoney(sq.expectedValuePerAttemptUsd)} למבחן`);
    }
    sections.push(`- חדר מסחר דמה חי: ${nSum.roomActive} חשבונות פעילים (${nSum.roomFunded} Funded, ${nSum.roomTrials} Free Trial, ${nSum.roomBlown} נשרפו)`);
    sections.push(`- זכאי למשיכה כעת: ${fmtMoney(nSum.totalWithdrawableUsd)} | כספת רווחים מוגנת (Vault): יתרה ${fmtMoney(nSum.vaultBalance)}, סך משיכות ${fmtMoney(nSum.vaultTotalWithdrawn)}`);
  } else if (route === 'agents' || route === 'advisor' || route === 'academy') {
    const tel = s.aiPoolTelemetry || {};
    sections.push(`\n🤖 מצב צוות הסוכנים ובריכת ה-AI:`);
    sections.push(`- קריאות AI היום: ${tel.okCalls || 0} (ענן חינמי: ${tel.cloudCalls || 0}, Ollama מקומי: ${tel.ollamaCalls || 0}) | טוקנים חינמיים היום: ${(tel.estTokensTotal || 0).toLocaleString('en-US')}`);
    sections.push(`- מודל אחרון שענה: ${tel.lastProvider ? `${tel.lastProvider}/${tel.lastModel}` : (s.aiDirector?.model || '—')} | סך מחזורי מערכת: ${s.stats?.cycles || 0}`);
  } else if (route === 'charts') {
    const desk = s.desks?.[0];
    const sym = desk?.symbol || 'BTCUSDT';
    const p = quotes[sym]?.price || lastPrice(sym);
    sections.push(`\n📈 מצב תחנת הגרפים: נכס ${sym} (${desk?.tf || '1d'}) · מחיר ${fmtPx(p)}.`);
  } else if (route === 'invo') {
    const invo = s.invoState || {};
    const subs = invo.activeSubscriptions || [];
    sections.push(`\n👥 מודול חיקוי סוחרים (Copy-Trading): ${subs.length} סוחרים בחיקוי פעיל (${subs.join(', ') || 'טרם נבחרו'}) ממקור OKX ציבורי.`);
  } else if (route === 'desks' || route === 'lab' || route === 'research') {
    const desks = s.desks || [];
    const live = desks.filter((d) => d.status === 'live').length;
    sections.push(`\n⚗️ מחקר, מעבדה ושולחנות: ${desks.length} שולחנות (${live} פעילים). מובילים: ${desks.slice(0, 4).map((d) => `${d.symbol} ${d.tf} (${d.strategyId}, OOS ${d.oosMetrics?.returnPct ?? '—'}%)`).join(' | ')}`);
  } else if (route === 'bots' || route === 'proven') {
    const desks = (s.desks || []).filter((d) => d.status === 'live');
    sections.push(`\n🚦 בוטים וכשירות: ${desks.length} שולחנות כשירים/פעילים · מעבר לבדיקת הוכחה וחיבור לברוקרים.`);
  } else if (route === 'docs' || route === 'settings') {
    sections.push(`\n⚙ הגדרות ומדריכי חיבור לחשבון אמת ונוסטרו: ניהול מפתחות AI, סנכרון ענן/שרת בסיס, ומדריכי חיבור שלב-אחר-שלב לברוקרים ולחברות נוסטרו.`);
  }

  // Visible DOM highlights (headings + KPIs)
  if (typeof document !== 'undefined') {
    const view = document.getElementById('view');
    if (view) {
      const h1 = view.querySelector('h1')?.textContent?.trim();
      const h2s = [...view.querySelectorAll('h2')].slice(0, 4).map((el) => el.textContent.trim()).filter(Boolean);
      const metrics = [...view.querySelectorAll('.metric, .kpi')].slice(0, 6)
        .map((el) => el.innerText.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (h1 || h2s.length) sections.push(`\n🖥️ כותרות נראות על המסך: ${h1 || ''}${h2s.length ? ` [${h2s.join(' · ')}]` : ''}`);
      if (metrics.length) sections.push(`מספרים בולטים על המסך: ${metrics.join(' | ').slice(0, 450)}`);
    }
  }

  return sections.join('\n').slice(0, 2600);
}

/**
 * Generates an instant, complete-beginner-friendly Hebrew walkthrough of what is currently visible on screen.
 * Uses ZERO unexplained jargon and reflects live on-screen numbers, especially in the Gann module.
 */
export function buildBeginnerLiveBrief(route = 'overview') {
  const s = store.state;

  if (route === 'gann') {
    const { gann, pro, chart } = readLiveGannSnapshot();
    const sym = gann?.symbol || pro?.symbol || 'BTCUSDT';
    const tf = gann?.tf || pro?.tf || '1d';
    const mainTab = gann?.mainTab || 'pro';
    const tabLbl = gann?.mainTabLabel || '🔯 Gann Pro (Optuma+)';
    const livePx = pro?.currentPrice || gann?.analysis?.currentPrice || quotes[sym]?.price || lastPrice(sym);

    if (mainTab === 'pro' && pro && pro.symbol === sym) {
      const verdictSimple = pro.signal === 'LONG'
        ? `🟢 **איתות חיובי (LONG · ציון ${pro.scoreNow}/100):** כמה כלים שונים של גאן מסכימים יחד שיש סיכוי טוב לעלייה — אבל תמיד פועלים עם הגנת הפסד (סטופ).`
        : pro.signal === 'SHORT'
          ? `🔴 **איתות ירידה (SHORT · ציון ${pro.scoreNow}/100):** רוב כלי גאן מצביעים על לחץ כלפי מטה, ולכן זהירות מקנייה כרגע.`
          : `🟡 **המתנה בסבלנות (WAIT · ציון ${pro.scoreNow}/100):** כרגע עדיין אין אישור מספיק חזק לכניסה. למתחיל זה סימן מצוין פשוט לצפות ולחכות שהמחיר יגיע לרמת מפתח.`;

      const trendSimple = pro.swingTrend === 'up'
        ? 'כיוון הגלים האחרון הוא **כלפי מעלה** (קונים דוחפים).'
        : 'כיוון הגלים האחרון הוא **כלפי מטה** (מוכרים לוחצים).';

      const obSimple = pro.overbalance?.dualOverbalance
        ? '⚠️ **אזהרת שינוי קצב (Overbalance כפול):** התיקון האחרון גם ארוך יותר בזמן וגם גדול יותר במחיר מהתיקונים הרגילים — בשיטת גאן זה רמז ראשון שאולי המגמה מתהפכת.'
        : pro.overbalance?.priceOverbalance
          ? '⚡ **חריגה בגודל התנועה (Overbalance מחיר):** התנועה האחרונה גדולה מהממוצע הרגיל — שווה לשים לב.'
          : '✅ **הקצב רגיל ויציב:** התנועות במחיר ובזמן נמצאות בגבולות הרגילים של הנכס.';

      const lines = [
        `🔰 **הסבר פשוט למה שאתה רואה עכשיו בגאן (${sym} · ${tfHebrew(tf)})**`,
        `אתה נמצא בלשונית **${tabLbl}** וצופה ב-**${sym}** במחיר חי **${fmtPx(livePx)}**.`,
        '',
        `**1. השורה התחתונה כרגע:**`,
        verdictSimple,
        `• ${trendSimple}`,
        `• ${obSimple}`,
      ];

      if (pro.activeIdeal) {
        const id = pro.activeIdeal;
        const nextDt = id.futureTimeDates?.[0];
        lines.push(
          '',
          `**2. מה זה הריבוע הזהוב על הגרף ("סטאפ אידיאלי #${pro.idealRank}")?**`,
          `דמיין שהמערכת סרקה שנים אחורה ומצאה את גל המחיר הכי משמעותי: מ-**${fmtPx(id.p1?.price)}** (${id.p1?.date}) עד **${fmtPx(id.p2?.price)}** (${id.p2?.date}) — מהלך של **${id.deltaBars} נרות** (${id.deltaPct > 0 ? '+' : ''}${id.deltaPct}%).`,
          `• **קו האלכסון 1×1** בתוך הריבוע הוא כמו "קו האיזון" בין קונים למוכרים: מחיר מעליו = מומנטום חזק; מחיר מתחתיו = חולשה.`,
          `• הקווים האופקיים בתוך הריבוע (25%, 50%, 75%) הם כמו "מדרגות" שהמחיר אוהב להיעצר עליהן (בעבר רמות הריבוע הזה תפסו ב-**${id.priceHitRatePct ?? '—'}%** מהמקרים!).`,
          nextDt
            ? `• **תאריך מפנה קרוב מהריבוע:** סביב **${nextDt.date}** (${nextDt.label}, בעוד ${nextDt.barsAhead} נרות) — תאריך שבו שווה לעקוב אם המחיר משנה כיוון.`
            : `• הריבוע השלים את מחזור הזמן הראשי שלו — אפשר לעבור לסטאפ #2 או לפתוח ריבוע חדש מנקודת שפל/שיא אחרת.`,
        );
      }

      lines.push('', '**3. המספרים שהכי חשוב להכיר כרגע:**');
      if (pro.nearestSupport) {
        lines.push(`• 🟢 **רצפה קרובה (תמיכה): ${fmtPx(pro.nearestSupport.price)}** (${pro.nearestSupport.distPct}%) — אזור שבו בעבר נכנסו קונים ועצרו ירידות.`);
      }
      if (pro.nearestResist) {
        lines.push(`• 🔴 **תקרה קרובה (התנגדות): ${fmtPx(pro.nearestResist.price)}** (+${pro.nearestResist.distPct}%) — אזור שבו בעבר נכנסו מוכרים ועצרו עליות.`);
      }
      if (pro.nextTimeWindow) {
        lines.push(`• ⏳ **חלון זמן קרוב:** **${pro.nextTimeWindow.date}** (בעוד ${pro.nextTimeWindow.daysAhead} ימים) — נקודת זמן שבה כמה מחזורים נפגשים וייתכן שינוי כיוון.`);
      }
      lines.push(`• 🔬 **בדיקה על העבר (Walk-Forward):** ${pro.walkForward?.proven ? `✅ מוכח — הרמות עבדו ב-${pro.walkForward.priceHoldRatePct}% מהמבחנים על נתונים שהמערכת לא הכירה מראש.` : `⚠️ עדיין בבדיקה (${pro.walkForward?.priceHoldRatePct ?? '—'}% החזקת רמות) — לכן לא מסתמכים עליו בעיניים עצומות.`}`);

      if (chart) {
        lines.push(
          '',
          `**4. איך לשחק בגרף האינטראקטיבי שלך כרגע:**`,
          `• כרגע מוצגים **${chart.visibleBars} נרות** (${chart.fromDate} ← ${chart.toDate}) מתוך ${chart.totalBars} נרות היסטוריה${chart.drawingsCount ? `, ויש לך **${chart.drawingsCount} ציורים ידניים** פעילים` : ''}.`,
          `• **זום והזזה:** גלגל עכבר = הגדלה/הקטנה, גרירה על הגרף = הזזה, גרירה על סרגל המחיר בצד = מתיחה לגובה, ופס המיני-מפה למטה קופץ שנים אחורה.`,
          `• **לצייר בעצמך:** בחר למעלה "📐 מניפת גאן" או "⬜ ריבוע 2 נקודות" ולחץ על כל שפל ושיא שתרצה!`,
        );
      }

      lines.push('', '👇 לחץ על אחד הכפתורים למטה או שאל אותי כל שאלה במילים שלך!');
      return lines.join('\n');
    }

    // Other Gann sub-tabs (chart, calc, radar, tools, calendar, pct, proof, ai, library)
    const tabBeginnerHelp = {
      chart: 'כאן רואים את הגרף הקלאסי של הנכס עם מניפת הזוויות של גאן וקווי תמיכה/התנגדות. כל קו אלכסוני מייצג "מהירות" עלייה או ירידה של המחיר.',
      calc: 'כאן נמצאים המחשבונים של גאן וג׳נקינס — במיוחד **ריבוע ה-9 (Square of 9)**: תחשוב עליו כמו לוח מטרה ספירלי שממיר את המחיר למעלות על מעגל (90°, 180°, 360°) וכך מסמן היכן המחיר נוטה להיעצר או להסתובב.',
      radar: 'כאן מוצג "סולם המחירים" (רמות צפויות למעלה ולמטה) ותאריכי מפנה עתידיים. זה מרכז לך במקום אחד איפה הרצפה, איפה התקרה ומתי צפויה תנועה חשובה.',
      tools: 'כאן מופיעה מפת הכלי ובדיקת ההוכחה (שער הבקרה) — המערכת בודקת האם שיטת גאן באמת עבדה בעבר על הנכס הזה לפני שהיא נותנת תחזית.',
      calendar: 'כאן בודקים **מחזורי זמן ועונתיות**: גאן האמין שלשוק יש "שעון פנימי" ותאריכים חוזרים בשנה שבהם שינויי כיוון נוטים לקרות.',
      pct: 'כאן רואים יחסים הרמוניים ומעגלי מחיר (כמו תווים במוזיקה) שעוזרים לזהות נקודות איזון טבעיות של המחיר.',
      proof: 'כאן המערכת מציגה הוכחה היסטורית: היא משווה את תאריכי גאן מול אירועי חדשות אמיתיים מהעבר כדי שתראה בעיניים האם המחזורים הקדימו את הכותרות.',
      ai: 'כאן הבינה המלאכותית מסכמת את כל נתוני גאן של הנכס להצעת עבודה מסודרת עם כיוון, יעדים וניהול סיכון.',
      library: 'כאן שמורה ספריית המחקר והמושגים של גאן — אפשר לחפש כל מושג ולקרוא הסבר מסודר.',
    };
    const a = gann?.analysis;
    const lines = [
      `🔰 **הסבר פשוט לעמוד גאן כרגע (${sym} · ${tfHebrew(tf)})**`,
      `אתה צופה ב-**${sym}** במחיר **${fmtPx(livePx)}**, בלשונית **${tabLbl}**.`,
      '',
      `**מה עושים בלשונית הזו?**`,
      tabBeginnerHelp[mainTab] || 'כאן חוקרים את הקשר בין המחיר לזמן לפי שיטת W.D. Gann.',
    ];
    if (a) {
      lines.push(
        '',
        '**נתונים חיים כרגע על המסך:**',
        `• **נקודת העוגן (השפל/שיא שממנו מודדים):** ${fmtPx(a.anchorPivot?.price)} (${a.anchorPivot?.date || '—'})`,
        a.angle1x1 ? `• **מצב מול קו האיזון 1×1:** המחיר כרגע **${a.angle1x1.abovePrice ? 'מעל הקו (סימן חיובי)' : 'מתחת לקו (סימן חולשה)'}** (קו 1×1 ב-${fmtPx(a.angle1x1.projectedNow)}).` : '',
        a.futurePivots?.[0] ? `• **תאריך מפנה קרוב:** **${a.futurePivots[0].date}** (${a.futurePivots[0].confluenceLabel || 'חלון זמן גאן'}).` : '',
        a.fundamentalProof ? `• **הוכחה מול אירועי עבר:** ${a.fundamentalProof.matchedCount} מתוך ${a.fundamentalProof.totalInSpan} אירועים (${a.fundamentalProof.matchRatePct}%) נפלו בתוך חלונות גאן.` : '',
      );
    }
    lines.push('', '💡 טיפ למתחיל: תוכל תמיד לחזור ללשונית **🔯 Gann Pro (Optuma+)** כדי לראות את הגרף האינטראקטיבי ואת הריבוע האידיאלי האוטומטי!');
    return lines.filter((l) => l !== '').join('\n');
  }

  if (route === 'overview') {
    const hub = hubSummary(s);
    const main = hub.books.find((b) => b.id === MAIN_BOOK_ID);
    const gannBook = hub.books.find((b) => b.id === GANN_PRO_BOOK_ID);
    const nSum = getNostroSummary(s);
    return [
      '🔰 **הסבר פשוט למסך הסקירה הראשית**',
      'זה "חדר הבקרה" שלך — כאן רואים במבט אחד איך הכסף המדומה (הדמיה, לא כסף אמיתי) מתפקד:',
      '',
      main ? `• 💼 **התיק הראשי ($50,000):** שווי נוכחי **${fmtMoney(main.equity)}** (${pctStr(main.pnlPct)}), ${main.open ?? 0} עסקאות פתוחות כרגע ו-${main.closed ?? 0} שכבר נסגרו. התיק הזה לוקח רק אסטרטגיות שעברו בדיקות קפדניות.` : '• 💼 **התיק הראשי ($50,000):** מרכז את האסטרטגיות המוכחות בלבד.',
      gannBook ? `• 🔯 **תיק בוט גאן Pro ($10,000):** שווי נוכחי **${fmtMoney(gannBook.equity)}** (${pctStr(gannBook.pnlPct)}) — בוט נפרד שסוחר רק לפי שיטת גאן.` : '',
      `• 🏛️ **מוכנות נוסטרו:** **${nSum.readyBots.length}/${nSum.activeBots.length}** בוטים עוברים מבחן נוסטרו כחשבון בודד (${nSum.evPositiveBots.length} בעלי EV+ חיובי, ${nSum.roomActive} פעילים בחדר המסחר, כספת ${fmtMoney(nSum.vaultBalance)}).`,
      `• 🤖 **כמה תיקים פועלים במקביל:** ${hub.books.length} תיקים נפרדים (כדי שתראה איזה רובוט באמת מרוויח ואיזה לא).`,
      '',
      'שאל אותי כל שאלה למטה ואסביר בפשטות!',
    ].filter(Boolean).join('\n');
  }

  if (route === 'portfolio' || route === 'invo') {
    const hub = hubSummary(s);
    const main = hub.books.find((b) => b.id === MAIN_BOOK_ID);
    const mirrors = hub.books.filter((b) => b.kind === 'mirror');
    return [
      '🔰 **הסבר פשוט למסך התיקים וחיקוי הסוחרים**',
      'במקום לערבב הכול בסל אחד, המערכת פתחה "ארנק הדמיה" נפרד לכל רובוט ולכל סוחר מוביל כדי שתוכל להשוות תוצאות אמיתיות:',
      '',
      main ? `• 💼 **תיק ראשי:** ${fmtMoney(main.equity)} (${pctStr(main.pnlPct)})` : '',
      `• 👥 **תיקי חיקוי סוחרים (Copy):** ${mirrors.length} תיקים שעוקבים אחרי פעולות של סוחרים מובילים מ-OKX.`,
      '• ⚠️ **חשוב לדעת:** כל המסחר כאן הוא על כסף מדומה (Paper Trading) — שום פקודה לא יוצאת לחשבון בנק אמיתי בלי חיבור מפורש שלך.',
    ].filter(Boolean).join('\n');
  }

  if (route === 'nostro') {
    const nSum = getNostroSummary(s);
    const sq = nSum.squadBestFirm;
    return [
      '🔰 **הסבר פשוט למודול נוסטרו (Prop Firm)**',
      '**מה זה נוסטרו?** חברות מסחר (כמו FTMO או The5ers) נותנות לך לסחור בכסף שלהן (למשל $100,000) אם עוברים קודם מבחן משמעת: להרוויח יעד מוגדר בלי להפסיד יותר מדי ביום אחד (5%) או בסך הכול (10%).',
      '',
      sq ? `• ⚡ **המסלול המומלץ — נבחרת Alpha Squad (4 בוטים משולבים על חשבון אחד):** מגיעה למשיכת רווחים ב-**${sq.payoutSuccessRatePct}%** מהמבחנים ב-**${sq.firmName}** (שריפה: ${sq.blownRatePct}%, תוחלת רווח: +${fmtMoney(sq.expectedValuePerAttemptUsd)}).` : '',
      `• 🤖 **צי הבוטים היחידים:** **${nSum.readyBots.length} מתוך ${nSum.activeBots.length}** בוטים פעילים עוברים גם כחשבון בודד (${nSum.evPositiveBots.length} בעלי תוחלת EV+ חיובית, ו-${nSum.disabledBots.length} מושבתים כדי להגן עליך).`,
      `• 🏛️ **חדר מסחר דמה חי וכספת:** **${nSum.roomActive}** חשבונות פעילים כרגע (${nSum.roomFunded} בשלב Funded) · יתרה מוגנת בכספת: **${fmtMoney(nSum.vaultBalance)}**.`,
      '• 🔌 **רוצה לחבר לחשבון דמו חינמי (Free Trial) או אמיתי?** היכנס ללשונית "🔌 חיבור חי ו-Free Trial" למעלה.',
    ].filter(Boolean).join('\n');
  }

  if (route === 'bots' || route === 'proven') {
    const nSum = getNostroSummary(s);
    const sq = nSum.squadBestFirm;
    const liveDesks = (s.desks || []).filter((d) => d.status === 'live').length;
    return [
      `🔰 **הסבר פשוט לעמוד "${ROUTE_LABELS[route] || 'בוטים והוכחת רווחיות'}"**`,
      'כאן המערכת מפרידה בצורה שקופה בין רובוטים שהוכיחו רווחיות אמת על נתונים שלא ראו באימון (מחוץ למדגם) לבין רובוטים שמושבתים להגנתך:',
      '',
      `• 🤖 **שולחנות מסחר חיים בתיק:** **${liveDesks}** שולחנות פעילים מתוך ${(s.desks || []).length}.`,
      `• 🏛️ **צי הנוסטרו (מסונכרן 1:1 עם לשונית נוסטרו):** **${nSum.readyBots.length} מתוך ${nSum.activeBots.length}** בוטים פעילים עוברים מבחן נוסטרו כחשבון בודד (${nSum.evPositiveBots.length} בעלי EV+ חיובי, ${nSum.disabledBots.length} מושבתים, ${nSum.roomActive} פעילים בחדר המסחר).`,
      sq ? `• ⚡ **נבחרת Alpha Squad:** **${sq.payoutSuccessRatePct}%** הגעה למשיכה ב-**${sq.firmName}**.` : '',
    ].filter(Boolean).join('\n');
  }

  if (route === 'agents' || route === 'advisor' || route === 'academy') {
    const tel = s.aiPoolTelemetry || {};
    return [
      '🔰 **הסבר פשוט לצוות ה-AI ובריכת המודלים**',
      'כאן רואים את "מוח הבינה המלאכותית" שמפעיל את המערכת:',
      '',
      `• ⚡ **בריכת AI חמה היום:** **${tel.okCalls || 0} קריאות** (ענן חינמי: ${tel.cloudCalls || 0} · Intel Arc Ollama במחשב שלך: ${tel.ollamaCalls || 0}) וניצול של **${(tel.estTokensTotal || 0).toLocaleString('en-US')} טוקנים חינמיים**.`,
      '• 🟢 **כפתור החימום הירוק למעלה** בודק בלחיצה אחת שגם הענן החינמי וגם המחשב המקומי עונים.',
      '• תוכל גם לשאול את הצוות שאלות בעברית פשוטה או להריץ מחקר אוטומטי.',
    ].join('\n');
  }

  const label = ROUTE_LABELS[route] || route || 'העמוד הנוכחי';
  return [
    `🔰 **הסבר פשוט לעמוד "${label}"**`,
    'אני רואה את כל הנתונים שמוצגים כרגע על המסך שלך ויכול לתרגם אותם לעברית יומיומית פשוטה — בלי מילים מקצועיות מסובכות.',
    '',
    '👇 לחץ על אחד הכפתורים למטה או כתוב לי מה תרצה להבין!',
  ].join('\n');
}

/**
 * Opens a modal allowing the user to paste their accounts & free-tier API keys
 * (Gemini, Groq, OpenRouter, Claude, Grok) with direct registration links.
 */
export function openFreeAiConnectModal(ui) {
  const s = store.state;
  const pool = s.settings?.pool?.entries || [];

  // Find existing keys if present
  const geminiKey = pool.find((e) => e.provider === 'gemini')?.key || '';
  const groqKey = pool.find((e) => e.provider === 'groq')?.key || '';
  const cerebrasKey = pool.find((e) => e.provider === 'cerebras')?.key || '';
  const sambanovaKey = pool.find((e) => e.provider === 'sambanova')?.key || '';
  const githubKey = pool.find((e) => e.provider === 'github')?.key || '';
  const hfKey = pool.find((e) => e.provider === 'huggingface')?.key || '';
  const openRouterKey = pool.find((e) => e.provider === 'openrouter')?.key || '';
  const claudeKey = pool.find((e) => e.provider === 'anthropic')?.key || '';
  const grokKey = pool.find((e) => e.provider === 'xai')?.key || '';

  const geminiInput = h('input', { class: 'input mono', type: 'password', value: geminiKey, placeholder: 'AIzaSy...', dir: 'ltr' });
  const groqInput = h('input', { class: 'input mono', type: 'password', value: groqKey, placeholder: 'gsk_...', dir: 'ltr' });
  const cerebrasInput = h('input', { class: 'input mono', type: 'password', value: cerebrasKey, placeholder: 'csk-...', dir: 'ltr' });
  const sambanovaInput = h('input', { class: 'input mono', type: 'password', value: sambanovaKey, placeholder: 'SambaNova API key...', dir: 'ltr' });
  const githubInput = h('input', { class: 'input mono', type: 'password', value: githubKey, placeholder: 'github_pat_...', dir: 'ltr' });
  const hfInput = h('input', { class: 'input mono', type: 'password', value: hfKey, placeholder: 'hf_...', dir: 'ltr' });
  const openRouterInput = h('input', { class: 'input mono', type: 'password', value: openRouterKey, placeholder: 'sk-or-v1-...', dir: 'ltr' });
  const claudeInput = h('input', { class: 'input mono', type: 'password', value: claudeKey, placeholder: 'sk-ant-api03-...', dir: 'ltr' });
  const grokInput = h('input', { class: 'input mono', type: 'password', value: grokKey, placeholder: 'xai-...', dir: 'ltr' });

  const modalBody = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px', minWidth: '380px', maxWidth: '520px' } },
    h('div', { class: 'row between', style: { alignItems: 'center' } },
      h('h3', { style: { margin: '0', fontSize: '17px' }, text: '⚡ חיבור חשבונות AI בעדיפות עליונה' }),
      h('span', { class: 'badge', style: { background: 'rgba(16,185,129,0.15)', color: '#34d399' }, text: 'עדיפות ראשונה ליועץ' }),
    ),
    h('p', { class: 'small muted', style: { margin: '0' }, text: 'שאילתות היועץ יישלחו קודם כל למודלים האלו ברשת (טוקנים חינמיים ונדיבים, מהירות LPU ותמיכה בראייה חזותית) לפני כל מודל מקומי.' }),

    // Google Gemini (Top Priority)
    h('div', { class: 'card', style: { padding: '10px', background: 'rgba(56, 189, 248, 0.05)', borderColor: 'rgba(56, 189, 248, 0.3)' } },
      h('div', { class: 'row between', style: { marginBottom: '4px' } },
        h('b', { style: { color: '#38bdf8' }, text: '✨ Google Gemini (מומלץ ראשון · חינם לגמרי)' }),
        h('a', { href: 'https://aistudio.google.com/apikey', target: '_blank', class: 'btn-link small', text: 'קבל מפתח חינם ב-Google ↗' }),
      ),
      h('div', { class: 'small muted', style: { marginBottom: '6px' }, text: 'Gemini 2.5 Flash: מיליון טוקנים בהקשר, תמיכה מלאה בתמונות גרפים, ללא CORS.' }),
      geminiInput,
    ),

    // Groq LPU
    h('div', { class: 'card', style: { padding: '10px', background: 'rgba(245, 158, 11, 0.05)', borderColor: 'rgba(245, 158, 11, 0.3)' } },
      h('div', { class: 'row between', style: { marginBottom: '4px' } },
        h('b', { style: { color: '#f59e0b' }, text: '⚡ Groq (מהירות LPU גבוהה ביותר)' }),
        h('a', { href: 'https://console.groq.com/keys', target: '_blank', class: 'btn-link small', text: 'קבל מפתח Groq חינם ↗' }),
      ),
      h('div', { class: 'small muted', style: { marginBottom: '6px' }, text: 'Llama 3.3 70B & GPT-OSS 120B: עד 30 בקשות בדקה ו-1,000 ביום חינם.' }),
      groqInput,
    ),

    // Cerebras (1M free tokens/day)
    h('div', { class: 'card', style: { padding: '10px', background: 'rgba(16, 185, 129, 0.05)', borderColor: 'rgba(16, 185, 129, 0.3)' } },
      h('div', { class: 'row between', style: { marginBottom: '4px' } },
        h('b', { style: { color: '#34d399' }, text: '🚀 Cerebras (חינם · ~1M טוקנים ביום · 2,000 tok/s)' }),
        h('a', { href: 'https://cloud.cerebras.ai', target: '_blank', class: 'btn-link small', text: 'קבל מפתח Cerebras חינם ↗' }),
      ),
      cerebrasInput,
    ),

    // SambaNova (Free RDU)
    h('div', { class: 'card', style: { padding: '10px' } },
      h('div', { class: 'row between', style: { marginBottom: '4px' } },
        h('b', { text: '⚡ SambaNova Cloud (חינם · Llama 70B & DeepSeek V3)' }),
        h('a', { href: 'https://cloud.sambanova.ai/apis', target: '_blank', class: 'btn-link small', text: 'קבל מפתח SambaNova חינם ↗' }),
      ),
      sambanovaInput,
    ),

    // GitHub Models (Free with GitHub account)
    h('div', { class: 'card', style: { padding: '10px' } },
      h('div', { class: 'row between', style: { marginBottom: '4px' } },
        h('b', { text: '🐙 GitHub Models (חינם עם טוקן GitHub · GPT-4.1 mini)' }),
        h('a', { href: 'https://github.com/settings/tokens', target: '_blank', class: 'btn-link small', text: 'צור טוקן GitHub חינם ↗' }),
      ),
      githubInput,
    ),

    // Hugging Face Router
    h('div', { class: 'card', style: { padding: '10px' } },
      h('div', { class: 'row between', style: { marginBottom: '4px' } },
        h('b', { text: '🤗 Hugging Face Router (חינם · Qwen 72B / DeepSeek R1)' }),
        h('a', { href: 'https://huggingface.co/settings/tokens', target: '_blank', class: 'btn-link small', text: 'קבל טוקן Hugging Face ↗' }),
      ),
      hfInput,
    ),

    // OpenRouter
    h('div', { class: 'card', style: { padding: '10px' } },
      h('div', { class: 'row between', style: { marginBottom: '4px' } },
        h('b', { text: '🌐 OpenRouter (DeepSeek / Qwen / Llama Free)' }),
        h('a', { href: 'https://openrouter.ai/keys', target: '_blank', class: 'btn-link small', text: 'קבל מפתח OpenRouter ↗' }),
      ),
      openRouterInput,
    ),

    // Claude / Anthropic
    h('div', { class: 'card', style: { padding: '10px' } },
      h('div', { class: 'row between', style: { marginBottom: '4px' } },
        h('b', { text: '🎭 Anthropic Claude (Claude 3.5 Sonnet / Haiku)' }),
        h('a', { href: 'https://console.anthropic.com', target: '_blank', class: 'btn-link small', text: 'קבל מפתח Claude ↗' }),
      ),
      claudeInput,
    ),

    // Grok / xAI
    h('div', { class: 'card', style: { padding: '10px' } },
      h('div', { class: 'row between', style: { marginBottom: '4px' } },
        h('b', { text: '𝕏 xAI Grok (Grok 2 / Grok Vision)' }),
        h('a', { href: 'https://console.x.ai', target: '_blank', class: 'btn-link small', text: 'קבל מפתח xAI ↗' }),
      ),
      grokInput,
    ),

    // Save Button
    h('div', { class: 'row between', style: { marginTop: '8px' } },
      h('span', { class: 'small muted', text: 'המפתחות נשמרים מקומית בדפדפן ופונים ישירות לספקים.' }),
      h('button', {
        class: 'btn btn-primary',
        onclick: () => {
          if (geminiInput.value.trim()) {
            addPoolEntry(s, { provider: 'gemini', key: geminiInput.value.trim(), model: 'gemini-2.5-flash', weight: 100 });
          }
          if (groqInput.value.trim()) {
            addPoolEntry(s, { provider: 'groq', key: groqInput.value.trim(), model: 'llama-3.3-70b-versatile', weight: 95 });
          }
          if (cerebrasInput.value.trim()) {
            addPoolEntry(s, { provider: 'cerebras', key: cerebrasInput.value.trim(), model: 'llama-3.3-70b', weight: 95 });
          }
          if (sambanovaInput.value.trim()) {
            addPoolEntry(s, { provider: 'sambanova', key: sambanovaInput.value.trim(), model: 'Meta-Llama-3.3-70B-Instruct', weight: 92 });
          }
          if (githubInput.value.trim()) {
            addPoolEntry(s, { provider: 'github', key: githubInput.value.trim(), model: 'openai/gpt-4.1-mini', weight: 91 });
          }
          if (hfInput.value.trim()) {
            addPoolEntry(s, { provider: 'huggingface', key: hfInput.value.trim(), model: 'Qwen/Qwen2.5-72B-Instruct', weight: 88 });
          }
          if (openRouterInput.value.trim()) {
            addPoolEntry(s, { provider: 'openrouter', key: openRouterInput.value.trim(), model: 'meta-llama/llama-3.3-70b-instruct:free', weight: 90 });
          }
          if (claudeInput.value.trim()) {
            addPoolEntry(s, { provider: 'anthropic', key: claudeInput.value.trim(), model: 'claude-3-5-sonnet-20241022', weight: 85 });
          }
          if (grokInput.value.trim()) {
            addPoolEntry(s, { provider: 'xai', key: grokInput.value.trim(), model: 'grok-2-latest', weight: 80 });
          }
          store.save();
          toast('✓ חשבונות ה-AI עודכנו והוגדרו בעדיפות עליונה ליועץ!', 'ok');
          if (ui?.rerender) ui.rerender();
        },
      }, '💾 שמור והפעל בעדיפות עליונה'),
    ),
  );

  openModal(modalBody);
}
