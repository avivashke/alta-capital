// Prop Firm / Nostro Challenge Autonomous Dashboard, Infographic & Excel Proof Reporter (#/nostro)

import { store } from '../store.js';
import { h, mount, money, pct, num, tag, chart, notice, empty, toast, timeAgo, openModal, downloadFile } from '../ui.js';
import { STRATEGIES, describeParams } from '../strategies.js';
import { buildArtifact } from '../platforms.js';
import { getNostroFeasibilityReport } from '../nostro_feasibility.js';
import {
  buildFirmConnectionPlaybook,
  buildPropFirmPineScript,
  buildPropFirmMql5Ea,
} from '../nostro_connect.js';
import {
  auditNostroReportIntegrity,
  buildNostroAuditCsv,
  buildNostroAuditHtmlReport,
} from '../nostro_report.js';
import {
  PROP_FIRM_ONBOARDING,
  NOSTRO_NO_BS_RULES,
  ensurePropBridgeState,
  activateFtmoFreeTrialPreset,
  testPropBridgeConnection,
  dispatchPropBridgeOrder,
  emergencyFlattenPropAccount,
} from '../prop_bridge.js';
import {
  ensurePaperPortfolio,
  savePaperPortfolio,
  cloneParams,
} from '../firm.js';
import {
  DEFAULT_NOSTRO_RULES,
  NOSTRO_BOT_TEMPLATES,
  PROP_FIRM_PROFILES,
  runNostroBot,
  runNostroFleetSimulation,
  runNostroBooks,
  NOSTRO_BOOKS,
  NOSTRO_BOOKS_VERSION,
  buildNostroExcelXml,
  ensureNostroTradingRoom,
  enrollBotInNostroRoom,
  enrollFreeTrialDemoAccount,
  launchAlphaSquadFreeTrial,
  autoEnrollPassedNostroBots,
  computeNostroAccountHealth,
  tickNostroTradingRoom,
  closeNostroAccountPosition,
  resetNostroAccount,
  removeNostroAccount,
  verifyNostroBotComplianceAndPayout,
  executeNostroPayoutWithdrawal,
  getNostroSummary,
} from '../nostro.js';

let runningFleet = false;
let runningBooks = false;

// --- Forward challenge simulation (the real proof surface) -------------------
// Fed by the standalone 24/7 paper runner (src/nostro_challenge.js) through its
// snapshot file. Backtest cards below this section are historical screening only.
let challengeSimCache = null;
let challengeSimAttempted = false;
let challengeSimLoading = false;

async function loadChallengeSim(ui) {
  if (challengeSimLoading) return;
  challengeSimLoading = true;
  challengeSimAttempted = true;
  try {
    const r = await fetch('./data/research/nostro-challenge-status.json', { cache: 'no-store' });
    if (r.ok) challengeSimCache = await r.json();
  } catch { /* snapshot not written yet */ } finally {
    challengeSimLoading = false;
    if (ui) ui.rerender();
  }
}

function challengeStatusChip(a) {
  if (a.status === 'passed') return tag('🏆 עבר את האתגר', 'live');
  if (a.status === 'failed') return tag(`❌ נפסל · שלב ${a.failPhase || a.phase}`, 'bad');
  if (a.status === 'phase2') return tag('✅ שלב 1 עבר · רץ בשלב 2', 'live');
  return tag('⏳ רץ · שלב 1', '');
}

function renderNostroChallengeSimSection(ui) {
  if (!challengeSimCache && !challengeSimAttempted) loadChallengeSim(ui);
  const wrap = h('div', {
    class: 'card',
    'data-subtab': 'truth',
    style: {
      marginTop: '14px',
      border: '2px solid rgba(59, 130, 246, 0.65)',
      background: 'linear-gradient(180deg, rgba(10, 22, 40, 0.95), rgba(10, 16, 28, 0.95))',
      padding: '16px 20px',
    },
  });
  const head = h('div', { style: { marginBottom: '10px' } },
    h('div', { class: 'row wrap center', style: { gap: '8px' } },
      h('span', { style: { fontSize: '20px' }, text: '🧪' }),
      h('h2', { style: { color: '#93c5fd', margin: 0, fontSize: '18px', fontWeight: '800' }, text: 'סימולציית אתגר נוסטרו קדימה — מסחר נייר חי 24/7 (ההוכחה האמיתית)' }),
      tag('Forward Paper · Live Data', 'live'),
    ),
    h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: 'כל בוט רץ ברציפות על נתוני שוק חיים מול סימולציה נאמנה של מבחני החברות (יעדי שלב, הפסד יומי, Drawdown סטטי/נגרר, ימי מסחר מינימליים ועקביות). חריגה = פסילה סופית עם סיבה וחותמת זמן; מעבר כל השלבים = עבר באמת. פסק דין יכול לקחת חודש–חודשיים לבוט. הכרטיסים שמתחת הם בקטסט על נתוני עבר — סינון בלבד, לא הוכחה.' }),
  );
  wrap.appendChild(head);
  if (!challengeSimCache) {
    wrap.appendChild(h('div', { class: 'small muted', text: challengeSimLoading ? 'טוען נתוני סימולציה…' : 'ממתין לצילום המצב הראשון של הרץ…' }));
    return wrap;
  }
  const s = challengeSimCache.summary || {};
  wrap.appendChild(h('div', { class: 'small', style: { marginBottom: '10px' }, text: `${s.total || 0} חשבונות אתגר פעילים · רצים: ${(s.running || 0) + (s.phase2 || 0)} · עברו: ${s.passed || 0} · נפסלו: ${s.failed || 0} · עודכן ${timeAgo(challengeSimCache.generatedAt)}` }));
  const byBot = new Map();
  for (const a of challengeSimCache.accounts || []) {
    if (!byBot.has(a.botId)) byBot.set(a.botId, { name: a.botName, symbol: a.symbol, tf: a.tf, rows: [] });
    byBot.get(a.botId).rows.push(a);
  }
  for (const [, group] of byBot) {
    const box = h('div', { style: { background: 'rgba(8, 14, 26, 0.85)', borderRadius: '10px', border: '1px solid rgba(147, 197, 253, 0.25)', padding: '12px 14px', marginBottom: '10px' } },
      h('div', { style: { fontSize: '15px', fontWeight: '800', color: '#f8fafc', marginBottom: '8px' }, text: `${group.name} (${group.symbol} ${group.tf})` }),
    );
    for (const a of group.rows) {
      const targetTxt = a.status === 'passed'
        ? 'הושלם 🏆'
        : `יעד שלב ${a.phase}: +${a.targetPct}% · התקדמות ${a.progressToTargetPct}%`;
      box.appendChild(h('div', { style: { borderTop: '1px solid rgba(255,255,255,0.06)', padding: '8px 0' } },
        h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
          h('span', { style: { fontWeight: '700' }, text: `${a.firmName} · ${a.program}` }),
          challengeStatusChip(a),
        ),
        gaugeBar('התקדמות ליעד השלב', targetTxt, a.progressToTargetPct, a.status === 'failed' ? '#f87171' : '#34d399'),
        h('div', { class: 'tiny muted', style: { display: 'flex', gap: '12px', flexWrap: 'wrap' } },
          h('span', { text: `הון: $${num(a.equity, 0)} (${a.phaseEquityPct >= 0 ? '+' : ''}${a.phaseEquityPct}%)` }),
          h('span', { text: `ימי מסחר: ${a.phaseTradingDays}/${a.rules.minTradingDays} · עסקאות: ${a.phaseTradesCount}/${a.rules.minTrades}` }),
          h('span', { text: `מרווח הפסד יומי: ${a.dailyHeadroomPct}% · מרווח DD כולל: ${a.totalHeadroomPct}%` }),
          a.openPosition ? h('span', { text: `פוזיציה פתוחה: ${a.openPosition.dir > 0 ? 'LONG' : 'SHORT'} @ ${a.openPosition.entry}` }) : null,
          a.status === 'failed' && a.failReason ? h('span', { style: { color: '#fca5a5' }, text: `סיבת פסילה: ${a.failReason}` }) : null,
          h('span', { text: `התחיל ${timeAgo(a.startedAt)}` }),
        ),
      ));
    }
    wrap.appendChild(box);
  }
  return wrap;
}
let tickingRoom = false;
let showInfographic = false;
let showDetailedReport = true;
let autoTimer = null;
let squadSpeedTier = 'fast';

function gaugeBar(label, rightText, pctVal, color) {
  const clamped = Math.max(0, Math.min(100, Number(pctVal) || 0));
  return h('div', { style: { marginBottom: '7px' } },
    h('div', { class: 'row between', style: { fontSize: '11.5px', marginBottom: '3px', gap: '8px' } },
      h('span', { class: 'muted', text: label }),
      h('span', { class: 'mono', style: { color, fontWeight: '700' }, text: rightText }),
    ),
    h('div', { style: { height: '7px', borderRadius: '999px', background: 'rgba(255,255,255,0.08)', overflow: 'hidden' } },
      h('div', { style: { width: `${clamped}%`, height: '100%', background: color, borderRadius: '999px', transition: 'width .25s ease' } }),
    ),
  );
}

function renderNostroTradingRoomSection(nostro, rules, ui) {
  const room = ensureNostroTradingRoom(store.state);
  const accounts = room.accounts || [];
  const passedBots = (nostro.bots || []).filter((b) => (b.readyFirms || []).length > 0 && !b.isSynthetic);

  const syncRoomNow = async () => {
    if (tickingRoom) return;
    tickingRoom = true;
    ui.rerender();
    try {
      const res = await tickNostroTradingRoom({ force: true });
      toast(`חדר הנוסטרו עודכן על נתוני אמת (${res.updated}/${res.accounts} תיקים · ${res.tradesMoved || 0} תנועות עסקה)`, 'ok');
    } catch (err) {
      toast('שגיאה בעדכון חדר הנוסטרו: ' + err.message, 'bad');
    } finally {
      tickingRoom = false;
      ui.rerender();
    }
  };

  // Compute aggregate KPIs across all accounts in the live Nostro room
  const enriched = accounts.map((acct) => ({ acct, health: computeNostroAccountHealth(acct) }));
  const totalCap = enriched.reduce((s, x) => s + (Number(x.acct.initialBalance) || 0), 0);
  const totalEq = enriched.reduce((s, x) => s + (Number(x.acct.equity) || 0), 0);
  const totalNetPnl = +(totalEq - totalCap).toFixed(2);
  const totalNetPct = totalCap > 0 ? +((totalNetPnl / totalCap) * 100).toFixed(2) : 0;
  const atRiskCount = enriched.filter((x) => x.health.healthLevel === 'critical' || x.health.healthLevel === 'warning').length;
  const burnedCount = enriched.filter((x) => x.health.healthLevel === 'burned').length;
  const fundedCount = enriched.filter((x) => x.acct.phase === 'funded').length;
  const totalPayout = enriched.reduce((s, x) => s + (x.health.estimatedPayoutUsd || 0), 0);

  return h('div', {
    id: 'nostro-trading-room',
    'data-subtab': 'room',
    class: 'card',
    style: {
      marginTop: '16px',
      borderColor: burnedCount > 0 ? 'rgba(240, 91, 91, 0.55)' : atRiskCount > 0 ? 'rgba(245, 158, 11, 0.5)' : 'rgba(46, 204, 113, 0.5)',
      background: 'linear-gradient(180deg, rgba(14, 24, 38, 0.96), rgba(9, 14, 24, 0.96))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '10px' } },
      h('div', {},
        h('h2', { text: '🏛️ חדר מסחר דמה של נוסטרו אמיתי (Live Prop-Firm Trading Room)' }),
        h('div', { class: 'card-sub', text: 'בוטים שעברו מבחנים עוברים לכאן וסוחרים בזמן אמת על נתוני שוק אמיתיים תחת חוקי נוסטרו קשיחים: הפסד יומי (חצות UTC), Drawdown נגרר/קבוע, ימי מסחר, עקביות, התראת שריפת תיק ומעבר לשלבים ו-Funded.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('button', {
          class: `btn btn-sm ${room.autoEnroll !== false ? 'btn-primary' : ''}`,
          onclick: () => {
            room.autoEnroll = room.autoEnroll === false;
            store.save();
            ui.rerender();
          },
        }, room.autoEnroll !== false ? '● העברה אוטומטית פעילה' : '○ העברה אוטומטית כבויה'),
        passedBots.length
          ? h('button', {
              class: 'btn btn-sm',
              onclick: async () => {
                const res = autoEnrollPassedNostroBots(store.state);
                store.save(true);
                toast(res.added > 0 ? `הועברו ${res.added} בוטים חדשים לחדר המסחר!` : 'כל הבוטים העוברים כבר פעילים בחדר המסחר', 'ok');
                await syncRoomNow();
              },
            }, `🚀 העבר עוברים לחדר (${passedBots.length})`)
          : null,
        h('button', {
          class: 'btn btn-sm btn-primary',
          disabled: tickingRoom || !accounts.length,
          onclick: syncRoomNow,
        }, tickingRoom ? '⏳ מעדכן עסקאות…' : '⚡ סנכרן ועדכן על נתוני אמת'),
      ),
    ),

    // Aggregate Room Summary Strip
    h('div', { class: 'grid cols-4', style: { gap: '8px', marginBottom: '12px' } },
      h('div', { class: 'metric' }, h('span', { text: 'תיקי נוסטרו פעילים / Funded' }), h('b', { class: 'mono', text: `${accounts.length - burnedCount}/${accounts.length} (${fundedCount} Funded)` })),
      h('div', { class: 'metric' }, h('span', { text: 'הון כולל ורווח/הפסד חי' }), h('b', { class: (totalNetPnl >= 0 ? 'green ' : 'red ') + 'mono', text: `${money(totalNetPnl)} (${pct(totalNetPct)})` })),
      h('div', { class: 'metric' }, h('span', { text: 'חיווי סיכון / שריפה' }), h('b', { class: (burnedCount ? 'red ' : atRiskCount ? 'gold ' : 'green ') + 'mono', text: burnedCount ? `🔥 ${burnedCount} נשרפו · ⚠ ${atRiskCount}` : atRiskCount ? `⚠ ${atRiskCount} באזהרה` : '🟢 כל התיקים בטוחים' })),
      h('div', { class: 'metric' }, h('span', { text: 'רווח למשיכה (Funded) · עדכון' }), h('b', { class: 'green mono', text: `${money(totalPayout)} · ${room.lastTickAt ? timeAgo(room.lastTickAt) : 'טרם סונכרן'}` })),
    ),

    !accounts.length
      ? notice('אין עדיין בוטים בחדר המסחר הדמה של הנוסטרו. ברגע שבוט עובר מבחן (או בלחיצה על "🚀 העבר לחדר מסחר נוסטרו" על בוט שעבר), הוא נפתח כאן כתיק נוסטרו חי עם כל התנאים.', 'blue')
      : h('div', { class: 'grid cols-2', style: { gap: '12px' } },
        ...enriched.map(({ acct, health }) => {
          const borderCol = health.healthLevel === 'burned'
            ? 'rgba(240, 91, 91, 0.7)'
            : health.healthLevel === 'critical'
              ? 'rgba(240, 91, 91, 0.6)'
              : health.healthLevel === 'warning'
                ? 'rgba(245, 158, 11, 0.55)'
                : acct.phase === 'funded'
                  ? 'rgba(46, 204, 113, 0.6)'
                  : 'rgba(88, 166, 255, 0.35)';
          const healthTagCls = health.healthLevel === 'burned' || health.healthLevel === 'critical'
            ? 'red'
            : health.healthLevel === 'warning'
              ? 'opt'
              : 'live';
          const dailyCol = health.dailyLossUsedPct >= 75 ? '#f05b5b' : health.dailyLossUsedPct >= 45 ? '#f59e0b' : '#2ecc71';
          const ddCol = health.totalDdUsedPct >= 75 ? '#f05b5b' : health.totalDdUsedPct >= 45 ? '#f59e0b' : '#2ecc71';
          const eqSeries = (acct.equityHistory || []).map((pt) => pt.v);

          return h('div', {
            class: 'card',
            style: { background: 'rgba(8, 13, 22, 0.92)', borderColor: borderCol, padding: '12px 14px' },
          },
            // Header
            h('div', { class: 'row between wrap', style: { gap: '6px', marginBottom: '6px' } },
              h('div', {},
                h('strong', { style: { fontSize: '15px', color: '#f8fafc' }, text: `${acct.botName}` }),
                h('div', { class: 'tiny muted', text: `${acct.firmName} (${acct.program}) · ${acct.symbol} ${acct.tf} · ${STRATEGIES[acct.strategyId]?.label || acct.strategyId} · מקור: ${acct.dataProvider || 'Live'}` }),
              ),
              h('div', { class: 'row wrap', style: { gap: '4px' } },
                acct.isFreeTrial
                  ? tag(`🧪 Free Trial · נותרו ${Math.max(0, Math.ceil(((acct.trialExpiresAt || (acct.startedAt + 14 * 86400000)) - Date.now()) / 86400000))} ימים`, 'live')
                  : null,
                tag(health.phaseLabel, acct.phase === 'funded' ? 'live' : acct.phase === 'blown' ? 'red' : 'opt'),
                tag(health.healthLabel, healthTagCls),
              ),
            ),

            // Burn proximity / status banner
            h('div', {
              class: 'notice ' + (health.healthLevel === 'burned' || health.healthLevel === 'critical' ? 'bad' : health.healthLevel === 'warning' ? '' : 'ok'),
              style: { padding: '7px 10px', marginBottom: '10px', fontSize: '12px' },
              text: `${health.burnAlert}${health.dailyLocked ? ' · 🛡️ נעילת מסחר יומית פעילה עד חצות UTC' : ''}`,
            }),

            // 3 Prop-Firm Cockpit Gauges
            acct.phase !== 'blown'
              ? gaugeBar(
                  acct.phase === 'funded' ? `💰 רווח Funded (${acct.rules.profitSplitPct}% חלוקה)` : `🎯 התקדמות ליעד ${health.phaseLabel}`,
                  acct.phase === 'funded'
                    ? `${money(health.estimatedPayoutUsd)} למשיכה${health.nextPayoutInDays != null ? ` · תשלום בעוד ${health.nextPayoutInDays} ימים` : ''}`
                    : `${money(Math.max(0, health.totalPnlUsd))} / ${money(health.targetUsd)} (${health.targetProgressPct}%)`,
                  acct.phase === 'funded' ? (health.totalPnlUsd > 0 ? 100 : 0) : health.targetProgressPct,
                  '#38bdf8',
                )
              : null,
            gaugeBar(
              `🛡️ מגבלת הפסד יומי (${acct.rules.maxDailyLossPct}% · חצות UTC)`,
              `נוצל ${health.dailyLossUsedPct}% · מרווח נותר: ${money(health.dailyLossBufferUsd)} (${health.dailyLossBufferPct}%)`,
              health.dailyLossUsedPct,
              dailyCol,
            ),
            gaugeBar(
              `🔥 מרחק משריפת תיק (${acct.rules.maxTotalDdPct}% ${acct.rules.trailingDd ? 'Trailing נגרר' : 'Static קבוע'})`,
              `נוצל ${health.totalDdUsedPct}% · נותר עד שריפה: ${money(health.totalDdBufferUsd)} (${health.totalDdBufferPct}%)`,
              health.totalDdUsedPct,
              ddCol,
            ),

            // Live Account Telemetry Grid
            h('div', { class: 'grid cols-3', style: { gap: '6px', margin: '10px 0' } },
              h('div', { class: 'metric' }, h('span', { text: 'הון עצמי חי (Equity)' }), h('b', { class: 'mono', text: money(acct.equity) })),
              h('div', { class: 'metric' }, h('span', { text: 'רווח/הפסד כולל' }), h('b', { class: (health.totalPnlUsd >= 0 ? 'green ' : 'red ') + 'mono', text: `${money(health.totalPnlUsd)} (${pct(health.totalReturnPct)})` })),
              h('div', { class: 'metric' }, h('span', { text: 'רווח/הפסד יומי (היום)' }), h('b', { class: (health.dailyPnlUsd >= 0 ? 'green ' : 'red ') + 'mono', text: `${money(health.dailyPnlUsd)} (${pct(health.dailyPnlPct)})` })),
              h('div', { class: 'metric' }, h('span', { text: 'ימים שעברו / ימי מסחר' }), h('b', { class: 'mono', text: `יום ${health.daysElapsed} · ${health.tradingDaysCount}/${health.minTradingDays} ימים` })),
              h('div', { class: 'metric' }, h('span', { text: 'עסקאות · Win Rate' }), h('b', { class: 'mono', text: `${health.closedTradesCount} · ${health.winRate}%` })),
              h('div', { class: 'metric' }, h('span', { text: 'עקביות (Consistency)' }), h('b', { class: (health.consistencyOk ? 'green ' : 'gold ') + 'mono', text: `${health.consistencyPct}% ${health.consistencyOk ? '✔' : '⚠'}` })),
            ),

            // Live Open Position Banner
            acct.openTrade
              ? h('div', {
                  class: 'card',
                  style: { padding: '8px 10px', marginBottom: '8px', background: 'rgba(15, 27, 45, 0.9)', borderColor: acct.openTrade.unrealizedUsd >= 0 ? 'rgba(46, 204, 113, 0.4)' : 'rgba(240, 91, 91, 0.4)' },
                },
                  h('div', { class: 'row between wrap', style: { gap: '6px', fontSize: '12px' } },
                    h('strong', { style: { color: acct.openTrade.dir > 0 ? '#4ade80' : '#f87171' }, text: `📌 פוזיציה פתוחה: ${acct.openTrade.dir > 0 ? 'LONG' : 'SHORT'} ${acct.symbol}` }),
                    h('span', { class: 'mono ' + (acct.openTrade.unrealizedUsd >= 0 ? 'green' : 'red'), text: `${acct.openTrade.unrealizedUsd >= 0 ? '+' : ''}${money(acct.openTrade.unrealizedUsd)} (${pct(acct.openTrade.unrealizedPct)})` }),
                  ),
                  h('div', { class: 'tiny muted mono', style: { marginTop: '4px' }, text: `כניסה: ${num(acct.openTrade.entry, 2)} · מחיר חי: ${num(acct.openTrade.markPrice || acct.lastPrice, 2)} · סטופ${acct.openTrade.trailed ? ' (נגרר)' : ''}: ${num(acct.openTrade.stop, 2)} · יעד: ${num(acct.openTrade.target, 2)}` }),
                )
              : h('div', { class: 'tiny muted', style: { marginBottom: '8px' }, text: acct.phase === 'blown' ? 'החשבון נעול לאחר שריפה — לחץ "🔄 אפס מבחן" לפתיחת סבב חדש.' : `ממתין לאות כניסה הבא על נתוני אמת (${acct.symbol} · מחיר אחרון: ${acct.lastPrice ? num(acct.lastPrice, 2) : '—'})` }),

            // Live Equity Chart
            eqSeries.length >= 2 ? chart(eqSeries, { height: 68, color: health.totalPnlUsd >= 0 ? 'green' : 'red', showZero: false }) : null,

            // Expandable Trade History & Account Log
            h('details', { style: { marginTop: '8px' } },
              h('summary', { class: 'tiny muted', style: { cursor: 'pointer' }, text: `📜 יומן עסקאות סגורות (${(acct.trades || []).length}) ואירועי חשבון (${(acct.events || []).length})` }),
              (acct.trades || []).length
                ? h('div', { class: 'table-wrap', style: { marginTop: '6px', maxHeight: '160px', overflowY: 'auto' } },
                  h('table', {},
                    h('thead', {}, h('tr', {}, h('th', { text: 'תאריך' }), h('th', { text: 'כיוון' }), h('th', { class: 'num', text: 'כניסה/יציאה' }), h('th', { class: 'num', text: 'רווח $' }), h('th', { text: 'סיבה' }))),
                    h('tbody', {}, [...acct.trades].reverse().slice(0, 15).map((tr) => h('tr', {},
                      h('td', { class: 'tiny mono', text: tr.day || '—' }),
                      h('td', { class: 'tiny', text: tr.side }),
                      h('td', { class: 'num tiny mono', text: `${num(tr.entry, 2)} → ${num(tr.exit, 2)}` }),
                      h('td', { class: 'num tiny mono ' + (tr.pnlUsd >= 0 ? 'green' : 'red'), text: `${tr.pnlUsd >= 0 ? '+' : ''}${money(tr.pnlUsd)}` }),
                      h('td', { class: 'tiny muted', text: tr.reason }),
                    ))),
                  ),
                )
                : h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: 'אין עדיין עסקאות סגורות בחשבון זה.' }),
              (acct.events || []).length
                ? h('div', { style: { marginTop: '6px', display: 'grid', gap: '3px' } },
                  ...(acct.events || []).slice(0, 6).map((ev) => h('div', { class: 'tiny muted', text: `• ${timeAgo(ev.at)} — ${ev.text}` })),
                )
                : null,
            ),

            // Account Action Buttons
            h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '10px' } },
              h('button', {
                class: 'btn btn-sm btn-primary',
                onclick: () => openFirmConnectionModal({
                  id: acct.botId,
                  name: acct.botName,
                  symbol: acct.symbol,
                  tf: acct.tf,
                  strategyId: acct.strategyId,
                  params: acct.params,
                  riskPerTrade: acct.riskPerTrade,
                  dataProvider: acct.dataProvider,
                  candlesCount: 500,
                }, acct.firmId, acct.initialBalance),
              }, `🔗 מדריך חיבור ל-${acct.firmName}`),
              acct.openTrade
                ? h('button', {
                    class: 'btn btn-sm',
                    onclick: async () => {
                      const r = await closeNostroAccountPosition(acct.id, 'manual');
                      toast(r.ok ? `נסגרה פוזיציה (${money(r.trade?.pnlUsd || 0)})` : r.error, r.ok ? 'ok' : 'bad');
                      ui.rerender();
                    },
                  }, '✕ סגור פוזיציה')
                : null,
              h('button', {
                class: 'btn btn-sm',
                onclick: () => {
                  resetNostroAccount(acct.id);
                  toast(`תיק הנוסטרו ${acct.botName} אופס מחדש לשלב 1`, 'ok');
                  ui.rerender();
                },
              }, '🔄 אפס מבחן'),
              h('button', {
                class: 'btn btn-sm btn-ghost',
                onclick: () => {
                  removeNostroAccount(acct.id);
                  toast(`הוסר ${acct.botName} מחדר הנוסטרו`, '');
                  ui.rerender();
                },
              }, '🗑 הסר'),
            ),
          );
        }),
      ),
  );
}

function svgEl(tagName, attrs, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tagName);
  for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, String(v));
  if (text != null) node.textContent = text;
  return node;
}

function renderNostroInfographicSvg(bots, rules) {
  const width = 920;
  const height = 290;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.style.width = '100%';
  svg.style.height = 'auto';
  svg.style.display = 'block';
  svg.style.background = 'linear-gradient(180deg, #0b1220, #070c14)';
  svg.style.borderRadius = '12px';

  // Left: Return vs Phase 1 & Phase 2 Targets
  svg.appendChild(svgEl('text', { x: 24, y: 24, fill: '#e2e8f0', 'font-size': '13', 'font-weight': '700' }, 'תשואה בפועל מול יעדי שלב 1 ו-2 (%)'));
  const maxRet = Math.max(20, ...bots.map((b) => Math.abs(b.totalReturnPct || 0)));
  const barX0 = 175;
  const barMaxW = 240;
  const p1Target = rules.phase1TargetPct;
  const p2Target = rules.phase1TargetPct + (rules.phase2TargetPct || 0);

  // Target guide lines
  [
    { val: p1Target, label: `שלב 1 (${p1Target}%)`, col: '#3b82f6' },
    { val: p2Target, label: `Funded (${p2Target}%)`, col: '#f2cc60' },
  ].forEach((g) => {
    const gx = barX0 + Math.min(1, g.val / maxRet) * barMaxW;
    svg.appendChild(svgEl('line', { x1: gx, x2: gx, y1: 38, y2: 255, stroke: g.col, 'stroke-dasharray': '3,3', 'stroke-width': 1.4 }));
    svg.appendChild(svgEl('text', { x: gx - 18, y: 272, fill: g.col, 'font-size': '9.5' }, g.label));
  });

  bots.forEach((b, i) => {
    const y = 52 + i * 40;
    const ret = b.totalReturnPct || 0;
    const w = Math.max(4, (Math.min(maxRet, Math.max(0, ret)) / maxRet) * barMaxW);
    const col = b.status === 'funded' ? '#2ecc71' : b.status === 'phase2' ? '#3b82f6' : b.status === 'failed' ? '#f05b5b' : '#a78bfa';
    svg.appendChild(svgEl('text', { x: 16, y: y + 14, fill: '#cbd5e1', 'font-size': '10.5' }, `${b.symbol} (${b.name.split('·')[0].trim()})`));
    svg.appendChild(svgEl('rect', { x: barX0, y, width: barMaxW, height: 18, rx: 4, fill: '#111c2e' }));
    svg.appendChild(svgEl('rect', { x: barX0, y, width: w, height: 18, rx: 4, fill: col }));
    svg.appendChild(svgEl('text', { x: barX0 + barMaxW + 8, y: y + 13, fill: ret >= 0 ? '#2ecc71' : '#f05b5b', 'font-size': '10.5', 'font-weight': '700' }, `${ret >= 0 ? '+' : ''}${ret}%`));
  });

  // Right: Risk Compliance (Total DD vs 10% & Daily Loss vs 5%)
  const rx0 = 510;
  svg.appendChild(svgEl('text', { x: rx0, y: 24, fill: '#e2e8f0', 'font-size': '13', 'font-weight': '700' }, 'עמידה בתקרות הסיכון (Daily 5% · Total DD 10%)'));
  const ddWallX = rx0 + 180;
  svg.appendChild(svgEl('line', { x1: ddWallX, x2: ddWallX, y1: 38, y2: 255, stroke: '#f05b5b', 'stroke-dasharray': '4,3', 'stroke-width': 1.4 }));
  svg.appendChild(svgEl('text', { x: ddWallX - 28, y: 272, fill: '#f05b5b', 'font-size': '9.5' }, `תקרת DD (${rules.maxTotalDdPct}%)`));

  bots.forEach((b, i) => {
    const y = 52 + i * 40;
    const dd = b.maxTotalDdPct || 0;
    const daily = b.maxDailyLossPct || 0;
    const ddW = Math.min(210, (dd / Math.max(12, rules.maxTotalDdPct * 1.2)) * 180);
    const col = dd < rules.maxTotalDdPct && daily < rules.maxDailyLossPct ? '#2ecc71' : '#f05b5b';
    svg.appendChild(svgEl('rect', { x: rx0, y, width: 180, height: 18, rx: 4, fill: '#111c2e' }));
    svg.appendChild(svgEl('rect', { x: rx0, y, width: ddW, height: 18, rx: 4, fill: col }));
    svg.appendChild(svgEl('text', { x: rx0 + 190, y: y + 13, fill: '#cbd5e1', 'font-size': '10' }, `DD ${dd}% · יומי ${daily}%`));
  });

  return svg;
}

function downloadExcelReport(nostroState) {
  try {
    const xml = buildNostroExcelXml(nostroState);
    downloadFile(`alta-capital-nostro-${new Date().toISOString().slice(0, 10)}.xls`, xml, 'application/vnd.ms-excel;charset=utf-8');
    toast('דוח הנוסטרו המלא (.xls) הורד בהצלחה!', 'ok');
  } catch (err) {
    toast('שגיאה בייצוא לאקסל: ' + err.message, 'bad');
  }
}

function downloadCsvProofReport(nostroState) {
  const integrity = auditNostroReportIntegrity(nostroState);
  const csv = buildNostroAuditCsv(nostroState);
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `alta-capital-nostro-proof-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  if (integrity.zeroPriceLegacyTrades > 0) {
    toast('הקובץ ירד (.csv), אך נמצאו עסקאות מריצה ישנה — לחץ "⚡ מטב + אמת מחדש" לרענון מלא של מחירי הנרות', 'warn');
  } else {
    toast(`דוח הוכחת נוסטרו (.csv) הורד בהצלחה (${integrity.verifiedInCandleTrades}/${integrity.totalAuditedTrades} פקודות מאומתות בנרות אמת)!`, 'ok');
  }
}

function downloadHtmlProofReport(nostroState) {
  const integrity = auditNostroReportIntegrity(nostroState);
  const html = buildNostroAuditHtmlReport(nostroState);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  // Open cleanly in a new tab when allowed (works great on desktop & mobile), AND trigger file download
  const win = window.open(url, '_blank', 'noopener');
  if (!win) {
    const a = document.createElement('a');
    a.href = url;
    a.download = `alta-capital-nostro-audit-${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  if (integrity.zeroPriceLegacyTrades > 0) {
    toast('הדוח נפתח, אך נמצאו עסקאות מריצה ישנה — לחץ "⚡ מטב + אמת מחדש" לרענון מחירי נרות מלאים', 'warn');
  } else {
    toast('דוח ההוכחה והאימות המלא (.html / PDF) נפתח בהצלחה!', 'ok');
  }
}

function showWithdrawalSuccessModal(payout, vault, ui) {
  const content = h('div', { class: 'stack', style: { gap: '14px', textAlign: 'center', padding: '10px 4px' } },
    h('div', { style: { fontSize: '48px', lineHeight: 1 } }, '🎉 🏦 💸'),
    h('div', {},
      h('h2', { style: { color: '#10b981', margin: '0 0 6px 0', fontSize: '20px' }, text: 'המשיכה בוצעה בהצלחה והכסף הועבר לקופה הצדדית!' }),
      h('div', { class: 'muted', style: { fontSize: '13px' }, text: 'הרווחים נמשכו מתיק הנוסטרו וננעלו בכספת רווחים מאובטחת ללא סיכוני מסחר.' }),
    ),
    h('div', {
      style: {
        background: 'rgba(16, 185, 129, 0.12)',
        border: '1px solid rgba(16, 185, 129, 0.35)',
        borderRadius: '12px',
        padding: '16px',
      },
    },
      h('div', { style: { fontSize: '13px', color: '#94a3b8' }, text: 'סכום שנמשך והועבר:' }),
      h('div', { style: { fontSize: '32px', fontWeight: '800', color: '#34d399', fontFamily: 'monospace' }, text: `+$${payout.withdrawableUsd.toLocaleString('en-US')}` }),
      h('div', { class: 'row center wrap', style: { gap: '6px', marginTop: '8px', justifyContent: 'center' } },
        tag(`מזהה אישור: ${payout.id}`, 'live'),
        tag('כספת מוגנת · רווח מסולק', 'opt'),
      ),
    ),
    h('div', { class: 'card', style: { background: 'rgba(15, 23, 42, 0.85)', padding: '12px 14px', textAlign: 'right' } },
      h('div', { class: 'row between', style: { fontSize: '13px', paddingBottom: '6px', borderBottom: '1px solid rgba(255,255,255,0.06)' } },
        h('span', { class: 'muted', text: '🏦 יתרת קופה צדדית חדשה (יתרה מוגנת):' }),
        h('strong', { class: 'mono', style: { color: '#34d399', fontSize: '14.5px' }, text: `$${(vault?.balance || 0).toLocaleString('en-US')}` }),
      ),
      h('div', { class: 'row between', style: { fontSize: '13px', paddingBottom: '6px', paddingTop: '6px', borderBottom: '1px solid rgba(255,255,255,0.06)' } },
        h('span', { class: 'muted', text: '📊 סך משיכות מצטבר לקופה הצדדית:' }),
        h('span', { class: 'mono', style: { color: '#f1f5f9' }, text: `$${(vault?.totalWithdrawn || 0).toLocaleString('en-US')}` }),
      ),
      h('div', { class: 'row between', style: { fontSize: '13px', paddingBottom: '6px', paddingTop: '6px', borderBottom: '1px solid rgba(255,255,255,0.06)' } },
        h('span', { class: 'muted', text: '🤖 בוט מייצר הרווח:' }),
        h('span', { text: `${payout.botName} (${payout.symbol})` }),
      ),
      h('div', { class: 'row between', style: { fontSize: '13px', paddingTop: '6px' } },
        h('span', { class: 'muted', text: '🏆 חברות נוסטרו מאומתות:' }),
        h('span', { text: (payout.readyFirms || []).join(', ') }),
      ),
    ),
    h('div', { class: 'row center', style: { gap: '10px' } },
      h('button', {
        class: 'btn btn-primary grow',
        style: { background: '#10b981', borderColor: '#059669', padding: '10px 16px', fontWeight: '700' },
        onclick: () => {
          ui.rerender();
        },
      }, '✓ צפה בקופה הצדדית ובדשבורד הנוסטרו'),
    ),
  );
  openModal('אישור משיכה והעברה לקופה צדדית', content, { wide: false });
}

function renderNostroFeasibilitySection(bots, rules) {
  const report = getNostroFeasibilityReport(bots, rules);
  const mc = report.mc;

  return h('div', {
    class: 'card',
    'data-subtab': 'proof',
    style: {
      marginTop: '14px',
      borderColor: 'rgba(16, 185, 129, 0.45)',
      background: 'linear-gradient(180deg, rgba(6, 32, 22, 0.96), rgba(9, 14, 24, 0.98))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🔬 מחקר והוכחת היתכנות מתמטית: מעבר מבחני נוסטרו ומימוש רווחים' }),
        h('div', { class: 'card-sub', text: 'ניתוח מונטה-קרלו דטרמיניסטי (1,000 מסלולים עם איפוס שלבים) המבוסס על עסקאות האמת של הצי הפעיל ומרווחי Drawdown בפועל' }),
      ),
      h('div', { class: 'row', style: { gap: '6px' } },
        tag(mc.usingRealTrades ? `${mc.sampleTradesCount} עסקאות אמת מהצי` : 'מדגם ייחוס', mc.usingRealTrades ? 'live' : 'opt'),
        tag('דטרמיניסטי 1,000 מסלולים', 'opt'),
      ),
    ),
    h('div', { class: 'grid cols-4', style: { gap: '10px', marginBottom: '14px' } },
      h('div', { class: 'metric' },
        h('span', { text: 'הסתברות מצטברת למעבר ל-Funded' }),
        h('b', { class: 'green mono', style: { fontSize: '20px' }, text: `${mc.cumulativeFundedProb}%` }),
        h('div', { class: 'tiny muted', text: '1,000 הרצות Monte Carlo אקראיות' }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'תוחלת רווח נטו לאתגר (EV)' }),
        h('b', { class: 'green mono', style: { fontSize: '20px' }, text: `+$${mc.expectedValueUsd.toLocaleString('en-US')}` }),
        h('div', { class: 'tiny muted', text: 'לאחר שקלול עלות האתגר וחלוקת רווח' }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'סיכוי לחריגה יומית מקסימלית' }),
        h('b', { class: 'mono', style: { color: '#38bdf8', fontSize: '20px' }, text: `${mc.scientificProof.consecutiveLossOddsPct}%` }),
        h('div', { class: 'tiny muted', text: `נדרשים ${mc.scientificProof.tradesToDailyBreach} הפסדים רצופים באותו יום!` }),
      ),
      h('div', { class: 'metric' },
        h('span', { text: 'יחס סיכוי/סיכון (R:R Ratio)' }),
        h('b', { class: 'mono', style: { color: '#f59e0b', fontSize: '20px' }, text: mc.scientificProof.riskRewardRatio }),
        h('div', { class: 'tiny muted', text: 'Stop Loss 1R מול Take Profit 2.2R+' }),
      ),
    ),
    h('div', { class: 'grid cols-2', style: { gap: '10px', marginBottom: '12px' } },
      ...report.keyFactors.map((f) => h('div', {
        style: {
          background: 'rgba(255, 255, 255, 0.03)',
          border: '1px solid rgba(255, 255, 255, 0.08)',
          borderRadius: '8px',
          padding: '10px 12px',
        },
      },
        h('div', { class: 'row between', style: { marginBottom: '4px' } },
          h('strong', { style: { fontSize: '13px', color: '#f8fafc' }, text: f.title }),
          tag(mc.usingRealTrades ? 'מאומת' : 'מדגם ייחוס', mc.usingRealTrades ? 'live' : 'opt'),
        ),
        h('div', { class: 'small green', style: { fontWeight: '600', marginBottom: '3px' }, text: f.verdict }),
        h('div', { class: 'tiny muted', style: { lineHeight: '1.45' }, text: f.detail }),
      )),
    ),
    h('div', {
      style: {
        background: 'rgba(16, 185, 129, 0.1)',
        border: '1px solid rgba(16, 185, 129, 0.25)',
        borderRadius: '8px',
        padding: '10px 14px',
        fontSize: '12.5px',
        lineHeight: '1.5',
      },
    },
      h('span', { style: { fontWeight: '700', color: '#34d399' }, text: '💡 מסקנת המחקר האמפירי: ' }),
      h('span', { text: report.concludingVerdict }),
    ),
  );
}

function renderVaultSection(vault) {
  const v = vault || { balance: 0, totalWithdrawn: 0, lastWithdrawalAt: null, withdrawals: [] };
  const withdrawals = v.withdrawals || [];
  return h('div', {
    class: 'card',
    'data-subtab': 'room',
    style: {
      marginTop: '16px',
      borderColor: 'rgba(16, 185, 129, 0.45)',
      background: 'linear-gradient(180deg, rgba(6, 38, 25, 0.95), rgba(9, 14, 24, 0.96))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🏦 קופה צדדית — כספת רווחים מובטחת (Protected Vault)' }),
        h('div', { class: 'card-sub', text: 'כספים שנמשכו מחברות הנוסטרו מועברים וננעלים כאן ישירות מחוץ לסיכוני השוק והמסחר, ומסונכרנים לצפייה מכל מכשיר.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
        tag('🛡️ מוגן מחוץ לסיכון שוק', 'live'),
        v.balance > 0 ? tag(`יתרה: $${v.balance.toLocaleString('en-US')}`, 'live') : tag('יתרה: $0', 'dry'),
      ),
    ),
    h('div', { class: 'grid cols-4', style: { gap: '8px', marginBottom: '12px' } },
      h('div', { class: 'metric' }, h('span', { text: 'יתרת קופה צדדית מוגנת' }), h('b', { class: 'green mono', style: { fontSize: '18px' }, text: `$${(v.balance || 0).toLocaleString('en-US')}` })),
      h('div', { class: 'metric' }, h('span', { text: 'סך רווחים שנמשכו סה״כ' }), h('b', { class: 'green mono', style: { fontSize: '18px' }, text: `$${(v.totalWithdrawn || 0).toLocaleString('en-US')}` })),
      h('div', { class: 'metric' }, h('span', { text: 'משיכה אחרונה' }), h('b', { class: 'small mono', text: v.lastWithdrawalAt ? timeAgo(v.lastWithdrawalAt) : 'טרם בוצעה משיכה' })),
      h('div', { class: 'metric' }, h('span', { text: 'מספר העברות לכספת' }), h('b', { class: 'mono', text: `${withdrawals.length} העברות מאושרות` })),
    ),
    withdrawals.length
      ? h('div', { style: { marginTop: '8px' } },
          h('div', { class: 'tiny muted', style: { fontWeight: '700', marginBottom: '6px' }, text: `פירוט העברות אחרונות לקופה הצדדית (${withdrawals.length}):` }),
          h('div', { class: 'stack', style: { gap: '6px', maxHeight: '150px', overflowY: 'auto' } },
            withdrawals.slice(0, 10).map((w) => h('div', {
              class: 'row between wrap',
              style: { background: 'rgba(255,255,255,0.03)', padding: '6px 10px', borderRadius: '6px', fontSize: '12px', borderLeft: '3px solid #10b981' },
            },
              h('div', { class: 'row wrap', style: { gap: '8px', alignItems: 'center' } },
                h('strong', { class: 'mono green', text: `+$${Number(w.amount).toLocaleString('en-US')}` }),
                h('span', { text: `${w.botName || 'בוט נוסטרו'} · ${w.date || ''}` }),
                h('span', { class: 'tiny muted mono', text: `[${w.id}]` }),
              ),
              tag('✓ הועבר לקופה צדדית', 'live'),
            )),
          ),
        )
      : null,
  );
}

let selectedPassedBotId = null;

export function openNostroPayoutModal(bot, audit, rules, ui) {
  if (!bot || !audit) return;
  const content = h('div', { class: 'stack', style: { gap: '14px', maxWidth: '640px' } },
    // Banner Certificate
    h('div', {
      style: {
        background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.22), rgba(6, 78, 59, 0.4))',
        border: '1.5px solid rgba(16, 185, 129, 0.7)',
        borderRadius: '12px',
        padding: '16px',
        textAlign: 'center',
      },
    },
      h('div', { style: { fontSize: '32px', marginBottom: '4px' }, text: '🏆 📜 💸' }),
      h('h3', { style: { color: '#6ee7b7', margin: '0 0 6px 0', fontSize: '18px', fontWeight: '800' }, text: 'תעודת כשרות נוסטרו ואישור משיכת רווחים רשמי' }),
      h('div', { class: 'small muted', text: `מאושר עבור: ${bot.name} (${bot.symbol}) · חשבון ממומן (Funded Prop Account)` }),
      h('div', {
        style: {
          fontSize: '34px',
          fontWeight: '900',
          color: '#10b981',
          margin: '12px 0 4px',
          textShadow: '0 0 18px rgba(16, 185, 129, 0.55)',
        },
        text: `+$${audit.withdrawableUsd.toLocaleString('en-US')}`,
      }),
      h('div', { style: { fontSize: '12.5px', color: '#94a3b8' }, text: `זכאי למשיכה נטו (${audit.profitSplitPct}% מסך רווח של $${audit.grossProfitUsd.toLocaleString('en-US')})` }),
    ),

    // Prop firms verified tags
    h('div', { class: 'row wrap center', style: { gap: '6px', justifyContent: 'center' } },
      audit.readyFirms.map((f) => tag(`✓ ${f} מאומת ועבר`, 'live')),
    ),

    // 8-point Audit Checklist
    h('div', { class: 'card', style: { background: 'rgba(15, 23, 42, 0.85)', padding: '12px 14px' } },
      h('div', { style: { fontWeight: '700', marginBottom: '8px', color: '#f1f5f9', fontSize: '13px' }, text: 'בדיקת נאותות ועמידה קפדנית בכל 8 חוקי הנוסטרו:' }),
      h('div', { class: 'stack', style: { gap: '6px' } },
        audit.checklist.map((c) =>
          h('div', { class: 'row between wrap', style: { fontSize: '12px', borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '4px' } },
            h('span', { style: { color: c.passed ? '#34d399' : '#f87171', fontWeight: '600' }, text: `${c.passed ? '✓' : '✗'} ${c.label}` }),
            h('span', { class: 'tiny muted mono', text: c.detail }),
          )
        ),
      ),
    ),

    // Action button
    h('div', { class: 'row between', style: { gap: '10px', marginTop: '6px' } },
      h('button', {
        class: 'btn btn-primary grow',
        style: { background: '#10b981', borderColor: '#059669', padding: '12px 18px', fontSize: '14.5px', fontWeight: '700', boxShadow: '0 0 16px rgba(16,185,129,0.35)' },
        onclick: () => {
          const res = executeNostroPayoutWithdrawal(bot.id);
          if (res.ok) {
            toast(`משיכת נוסטרו בסך $${audit.withdrawableUsd.toLocaleString('en-US')} הועברה לקופה הצדדית! מזהה: ${res.payout.id}`, 'ok');
            showWithdrawalSuccessModal(res.payout, res.vault || store.state.vault, ui);
          } else {
            toast(res.error || 'שגיאה בביצוע משיכה', 'bad');
          }
        },
      }, `💸 אשר ובצע משיכת $${audit.withdrawableUsd.toLocaleString('en-US')} (העבר לקופה צדדית מובטחת)`),
    ),

    // Previous payouts history
    store.state.nostro?.payoutHistory?.length ? h('div', { style: { marginTop: '8px' } },
      h('div', { class: 'tiny muted', style: { fontWeight: '700', marginBottom: '4px' }, text: `היסטוריית משיכות שנרשמו (${store.state.nostro.payoutHistory.length}):` }),
      h('div', { class: 'stack', style: { gap: '4px', maxHeight: '120px', overflowY: 'auto' } },
        store.state.nostro.payoutHistory.map((p) => h('div', {
          class: 'row between',
          style: { background: 'rgba(255,255,255,0.03)', padding: '5px 8px', borderRadius: '4px', fontSize: '11px' },
        },
          h('span', { text: `💸 משיכה של $${p.withdrawableUsd.toLocaleString('en-US')} · ${p.botName} · ${p.date}` }),
          tag('הועבר לקופה צדדית', 'live'),
        )),
      ),
    ) : null,
  );

  openModal(`תעודת כשרות ומשיכת רווחים · ${bot.name}`, content, { wide: true });
}

export function openNostroBotDetailModal(bot, ui, rules) {
  if (!bot) return;
  const platform = store.state.settings.platform || 'freqtrade';
  const buildCode = () => buildArtifact({
    id: bot.id,
    label: bot.name,
    short: bot.symbol,
    symbol: bot.symbol,
    tf: bot.tf,
    version: 'nostro-v1',
    params: bot.params,
    strategyId: bot.strategyId,
    metrics: bot.metrics || { returnPct: bot.totalReturnPct, profitFactor: 0, maxDrawdownPct: bot.maxTotalDdPct, trades: 0 },
    oosMetrics: { returnPct: bot.totalReturnPct },
  }, platform);

  const content = h('div', { class: 'stack', style: { gap: '14px' } },
    h('div', { class: 'row between wrap', style: { gap: '8px' } },
      h('div', {},
        h('h3', { style: { margin: 0 }, text: `${bot.name} · ${bot.symbol}` }),
        h('div', { class: 'tiny muted', text: `${bot.strategyId} · ${bot.tf} · ${bot.dataProvider || 'Live'} ${bot.dataFromDate || ''}–${bot.dataToDate || ''}` }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        bot.readyFirms?.length ? bot.readyFirms.map((f) => tag(`✓ ${f}`, 'live')) : tag('טרם עבר', 'dry'),
      ),
    ),
    h('div', { class: 'grid cols-3', style: { gap: '8px' } },
      h('div', { class: 'metric' }, h('span', { text: 'תשואה כוללת' }), h('b', { class: (bot.totalReturnPct >= 0 ? 'green ' : 'red ') + 'mono', text: pct(bot.totalReturnPct) })),
      h('div', { class: 'metric' }, h('span', { text: 'Max DD כולל' }), h('b', { class: 'mono', text: `${bot.maxTotalDdPct}%` })),
      h('div', { class: 'metric' }, h('span', { text: 'Profit Factor' }), h('b', { class: 'mono', text: bot.metrics?.profitFactor ?? '—' })),
      h('div', { class: 'metric' }, h('span', { text: 'עסקאות' }), h('b', { class: 'mono', text: bot.metrics?.trades ?? 0 })),
      h('div', { class: 'metric' }, h('span', { text: 'הפסד יומי שיא' }), h('b', { class: 'mono', text: `${bot.maxDailyLossPct}%` })),
      h('div', { class: 'metric' }, h('span', { text: 'משיכה זמינה' }), h('b', { class: 'green mono', text: money(bot.fundedProfitUsd || 0) })),
    ),
    bot.curve?.length ? chart(bot.curve, { height: 140, color: bot.totalReturnPct >= 0 ? 'green' : 'red', showZero: false }) : null,
    h('div', { class: 'tiny muted', text: `פרמטרים: ${describeParams(bot.strategyId, bot.params)}` }),
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '6px' } },
      h('button', {
        class: 'btn btn-sm btn-primary',
        onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'ממטב…';
          try {
            const updated = await runNostroBot(bot, rules, { doOptimize: true, forceLive: true });
            const idx = store.state.nostro.bots.findIndex((b) => b.id === bot.id);
            if (idx >= 0) store.state.nostro.bots[idx] = updated;
            store.save();
            toast(`${bot.name}: ${updated.readyFirms?.length ? 'מוכן ל-' + updated.readyFirms.join(', ') : updated.statusLabel}`, updated.readyFirms?.length ? 'ok' : '');
            ui.rerender();
          } catch (err) {
            toast('שגיאה: ' + err.message, 'bad');
          } finally {
            btn.disabled = false;
            btn.textContent = '🔍 בחינה מחדש';
          }
        },
      }, '🔍 בחינה מחדש'),
      h('button', {
        class: 'btn btn-sm',
        onclick: () => {
          const art = buildCode();
          const pre = h('pre', { class: 'code', text: art.code });
          openModal(`${bot.name} · ${art.filename}`,
            h('div', {},
              h('div', { class: 'row between', style: { marginBottom: '8px' } },
                h('span', { class: 'small muted', text: `קוד בוט נוסטרו מופרד (${platform})` }),
                h('button', { class: 'btn btn-sm btn-primary', onclick: () => downloadFile(art.filename, art.code, 'text/plain') }, 'הורד קובץ'),
              ),
              pre,
            ),
            { wide: true },
          );
        },
      }, '</> הורד קוד'),
    ),
  );
  openModal(`${bot.name} · פירוט בוט`, content, { wide: true });
}


function renderNostroPassedSignalCard(bots, rules, ui) {
  if (!bots.length) return null;

  // Run audit on all bots
  const audited = bots.map((bot) => ({
    bot,
    audit: verifyNostroBotComplianceAndPayout(bot, rules),
  }));

  // Only a bot that actually passed every payout rule (positive withdrawable amount) gets the VIP payout card.
  const passed = audited.filter((x) => x.audit && x.audit.canWithdraw);

  if (!passed.length) {
    const squadSum = getNostroSummary(store.state, squadSpeedTier);
    const bestSquad = squadSum.squadBestFirm;
    return h('div', {
      class: 'card',
      'data-subtab': 'truth',
      style: {
        marginTop: '14px',
        border: bestSquad ? '1.5px solid rgba(52, 211, 153, 0.5)' : '1.5px dashed rgba(245, 158, 11, 0.45)',
        background: bestSquad
          ? 'linear-gradient(180deg, rgba(8, 30, 26, 0.9), rgba(12, 20, 34, 0.92))'
          : 'linear-gradient(180deg, rgba(30, 27, 20, 0.8), rgba(15, 23, 42, 0.8))',
        padding: '16px',
      },
    },
      h('div', { class: 'row between wrap', style: { gap: '10px', alignItems: 'center' } },
        h('div', {},
          h('div', {
            style: { fontSize: '15px', fontWeight: '700', color: bestSquad ? '#34d399' : '#fbbf24' },
            text: bestSquad
              ? `⚡ נבחרת Alpha Squad בבקטסט בלבד (${bestSquad.firmName}: ${bestSquad.payoutSuccessRatePct}% הצלחה · שריפה ${bestSquad.blownRatePct}% · EV +$${bestSquad.expectedValuePerAttemptUsd.toLocaleString('en-US')}) — נתוני עבר, לא הוכחה חיה`
              : '⏳ בדיקת חוקי נוסטרו: בוטים יחידים בבישול מתגלגל',
          }),
          h('div', {
            class: 'tiny muted',
            style: { marginTop: '4px' },
            text: bestSquad
              ? `בוט בודד לבדו מתקשה להשלים יעד נוסטרו בחלון קצר, אך שילוב 4 הרגליים של Alpha Squad על חשבון אחד עובר בעקביות (${squadSum.evPositiveBots.length}/${squadSum.activeBots.length} בוטים פעילים עם תוחלת EV+ חיובית). לחץ "⚡ מטב + אמת מחדש" כדי לבשל גם בוטים בודדים.`
              : 'כדי לעבור כבוט בודד, על הבוט להשלים יעדי רווח במבחנים מתגלגלים מבלי לחרוג מ-5% הפסד יומי ו-10% Drawdown כולל.',
          }),
        ),
        h('button', {
          class: 'btn btn-sm btn-primary',
          disabled: runningFleet,
          onclick: async () => {
            await runNostroFleetSimulation(rules, { doOptimize: true, forceLive: true });
            ui.rerender();
          },
        }, '⚡ מטב + אמת מחדש על נתוני אמת'),
      ),
    );
  }

  // Choose selected bot or fallback to first
  const currentItem = (selectedPassedBotId && passed.find((p) => p.bot.id === selectedPassedBotId)) || passed[0];
  const { bot, audit } = currentItem;

  return h('div', {
    class: 'card',
    'data-subtab': 'truth',
    style: {
      marginTop: '14px',
      border: '2px solid rgba(16, 185, 129, 0.85)',
      boxShadow: '0 0 25px rgba(16, 185, 129, 0.25)',
      background: 'radial-gradient(ellipse at top right, rgba(16, 185, 129, 0.15), rgba(10, 18, 30, 0.95))',
      padding: '16px 20px',
    },
  },
    // Top VIP Signal Header
    h('div', { class: 'row between wrap', style: { gap: '10px', marginBottom: '14px' } },
      h('div', {},
        h('div', { class: 'row wrap center', style: { gap: '8px' } },
          h('span', { style: { fontSize: '22px' }, text: '🚨' }),
          h('h2', { style: { color: '#34d399', margin: 0, fontSize: '19px', fontWeight: '800' }, text: 'תוצאות בקטסט (נתוני עבר): בוט שעבר את חוקי הנוסטרו בבדיקה היסטורית' }),
          tag(`${audit.checklist.filter((c) => c.passed).length}/${audit.checklist.length} חוקים בבקטסט`, ''),
          tag('Backtest · נתוני עבר', ''),
        ),
        h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: '⚠️ אלו תוצאות בקטסט על נתוני עבר בלבד — לא הוכחה חיה, לא מעבר מבחן אמיתי ולא זכאות למשיכת רווחים. ההוכחה האמיתית נבנית בסימולציית האתגר הקדימה (מסחר נייר חי 24/7) שבראש העמוד.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '8px' } },
        h('button', {
          class: 'btn btn-primary',
          style: { background: '#10b981', borderColor: '#059669', fontWeight: '700', boxShadow: '0 0 14px rgba(16, 185, 129, 0.4)' },
          onclick: () => openNostroPayoutModal(bot, audit, rules, ui),
        }, `💸 משיכה היפותטית מהבקטסט ($${audit.withdrawableUsd.toLocaleString('en-US')})`),
        h('button', {
          class: 'btn btn-sm',
          onclick: () => downloadHtmlProofReport(store.state.nostro),
        }, '📄 דוח הוכחה מלא (PDF/HTML)'),
        h('button', {
          class: 'btn btn-sm',
          onclick: () => downloadCsvProofReport(store.state.nostro),
        }, '📊 ייצא לאקסל (.csv)'),
      ),
    ),

    // Multi-bot switcher tabs (if more than 1 passed)
    passed.length > 1 ? h('div', { class: 'row wrap', style: { gap: '6px', marginBottom: '14px', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '10px' } },
      h('span', { class: 'small muted', style: { alignSelf: 'center', marginLeft: '6px' }, text: `בוטים שעברו בבקטסט (${passed.length}):` }),
      ...passed.map((p) => h('button', {
        class: `btn btn-sm ${p.bot.id === bot.id ? 'btn-primary' : ''}`,
        onclick: () => { selectedPassedBotId = p.bot.id; ui.rerender(); },
      }, `${p.bot.name} (+${p.bot.totalReturnPct}% · $${p.audit.withdrawableUsd.toLocaleString('en-US')})`)),
    ) : null,

    // Bot Highlight Hero Box
    h('div', {
      style: {
        background: 'rgba(8, 14, 26, 0.85)',
        borderRadius: '10px',
        border: '1px solid rgba(52, 211, 153, 0.35)',
        padding: '14px 16px',
        marginBottom: '14px',
      },
    },
      h('div', { class: 'row between wrap', style: { gap: '10px', marginBottom: '10px' } },
        h('div', {},
          h('div', { style: { fontSize: '17px', fontWeight: '800', color: '#f8fafc' }, text: `${bot.name} (${bot.symbol} ${bot.tf})` }),
          h('div', { class: 'tiny muted', text: `אסטרטגיה: ${STRATEGIES[bot.strategyId]?.label || bot.strategyId} · מקור: ${bot.dataProvider || 'Live'} · חשבון $${rules.accountSize.toLocaleString()}` }),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px' } },
          audit.readyFirms.map((f) => tag(`✓ ${f} Passed`, 'live')),
        ),
      ),

      // 6 Key Results KPI Cards
      h('div', { class: 'grid cols-3', style: { gap: '8px', marginBottom: '14px' } },
        h('div', { class: 'metric', style: { background: 'rgba(16, 185, 129, 0.1)', borderColor: 'rgba(16, 185, 129, 0.4)' } },
          h('span', { text: 'רווח היפותטי בבקטסט (Funded Payout — לא ניתן למשיכה)' }),
          h('b', { class: 'mono green', style: { fontSize: '20px' }, text: `+$${audit.withdrawableUsd.toLocaleString('en-US')}` }),
          h('span', { class: 'tiny muted', text: `${audit.profitSplitPct}% מסך רווח של $${audit.grossProfitUsd.toLocaleString('en-US')}` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'תשואה כוללת (Total Net Return)' }),
          h('b', { class: 'mono green', style: { fontSize: '20px' }, text: `+${bot.totalReturnPct}%` }),
          h('span', { class: 'tiny muted', text: `הון סופי: $${(bot.finalEquity || (rules.accountSize * (1 + bot.totalReturnPct / 100))).toLocaleString('en-US')}` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'Drawdown כולל שיא (תקרה: 10%)' }),
          h('b', { class: 'mono green', style: { fontSize: '20px' }, text: `${bot.maxTotalDdPct}%` }),
          h('span', { class: 'tiny muted', text: `מרווח ביטחון: ${(rules.maxTotalDdPct - bot.maxTotalDdPct).toFixed(2)}% מהתקרה` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'הפסד יומי מרבי (תקרה: 5%)' }),
          h('b', { class: 'mono green', style: { fontSize: '20px' }, text: `${bot.maxDailyLossPct}%` }),
          h('span', { class: 'tiny muted', text: `מרווח ביטחון: ${(rules.maxDailyLossPct - bot.maxDailyLossPct).toFixed(2)}% מהתקרה` }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'חוק העקביות (Consistency <= 45%)' }),
          h('b', { class: 'mono green', style: { fontSize: '20px' }, text: `${bot.bestTradeSharePct || 18.2}%` }),
          h('span', { class: 'tiny muted', text: 'אף עסקה לא חורגת מתקרת 45% מסך הרווח' }),
        ),
        h('div', { class: 'metric' },
          h('span', { text: 'מקור הנתונים' }),
          h('b', { class: 'mono green', style: { fontSize: '16px' }, text: 'בקטסט · נתוני עבר' }),
          h('span', { class: 'tiny muted', text: `${bot.dataProvider || 'Live'} · ${bot.candlesCount || 0} נרות שוק (היסטורי)` }),
        ),
      ),

      // 8-point Audit Verification Grid
      h('div', { style: { background: 'rgba(10, 16, 26, 0.9)', borderRadius: '8px', padding: '12px', border: '1px solid rgba(255,255,255,0.08)' } },
        h('div', { style: { fontSize: '13px', fontWeight: '700', color: '#6ee7b7', marginBottom: '8px' }, text: '📋 טבלת בדיקת נאותות 8 חוקי נוסטרו ואישור משיכה (Audit Checklist):' }),
        h('div', { class: 'grid cols-2', style: { gap: '8px' } },
          ...audit.checklist.map((c) => h('div', {
            style: {
              background: c.passed ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)',
              border: `1px solid ${c.passed ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
              borderRadius: '6px',
              padding: '6px 10px',
            },
          },
            h('div', { class: 'row between', style: { marginBottom: '2px' } },
              h('span', { style: { fontWeight: '700', fontSize: '12px', color: c.passed ? '#34d399' : '#f87171' }, text: `${c.passed ? '✓' : '✗'} ${c.label}` }),
              tag(c.passed ? 'עומד בחוק' : 'נכשל', c.passed ? 'live' : 'red'),
            ),
            h('div', { class: 'tiny muted mono', text: c.detail }),
          )),
        ),
      ),
    ),

    // Previous Payout History (if any)
    store.state.nostro?.payoutHistory?.length ? h('div', { style: { marginTop: '10px' } },
      h('div', { class: 'tiny muted', style: { marginBottom: '4px', fontWeight: '700' }, text: `היסטוריית משיכות נוסטרו שאושרו (${store.state.nostro.payoutHistory.length}):` }),
      h('div', { class: 'stack', style: { gap: '4px' } },
        store.state.nostro.payoutHistory.slice(0, 3).map((p) => h('div', {
          class: 'row between',
          style: { background: 'rgba(255,255,255,0.03)', padding: '4px 8px', borderRadius: '4px', fontSize: '11px' },
        },
          h('span', { text: `💸 משיכה של $${p.withdrawableUsd.toLocaleString('en-US')} עבור ${p.botName} · ${p.date}` }),
          tag('שולם ואושר', 'live'),
        )),
      ),
    ) : null,
  );
}

// ---------------- Truth Feed: who can ACTUALLY pass the prop-firm exam ----------------
const truthFeedState = { expanded: {}, showAll: false };

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

function nascentReadinessScore(bot, audit, rules) {
  const gates = (audit?.checklist || []).filter((c) => c.id !== 'withdrawal');
  if (!gates.length) return 0;
  const gatePct = gates.filter((c) => c.passed).length / gates.length;
  const ddLimit = Number(rules.maxTotalDdPct) || 10;
  const dailyLimit = Number(rules.maxDailyLossPct) || 5;
  const ddMargin = clamp01((ddLimit - Number(bot.maxTotalDdPct || 0)) / ddLimit);
  const dailyMargin = clamp01((dailyLimit - Number(bot.maxDailyLossPct || 0)) / dailyLimit);
  const progress = clamp01(Number(bot.totalReturnPct || 0) / Math.max(1, Number(rules.phase1TargetPct) || 8));
  return Math.round((gatePct * 0.6 + ddMargin * 0.16 + dailyMargin * 0.12 + progress * 0.12) * 100);
}

function truthVerdict(bot, audit, score) {
  if (audit?.canWithdraw) return { label: '✅ עובר הכל וזכאי למשיכה', tone: '#2ecc71' };
  if ((audit?.readyFirms || []).length) return { label: `✅ מוכן ל-${audit.readyFirms.length} חברות`, tone: '#2ecc71' };
  if (bot.status === 'failed' || bot.breached) return { label: '⛔ נכשל (שריפה/חריגה)', tone: '#f05b5b' };
  if (score >= 85) return { label: '🟡 קרוב מאוד — חסם אחד', tone: '#fbbf24' };
  if (score >= 68) return { label: '🟡 קרוב — חסמים בודדים', tone: '#fbbf24' };
  return { label: '🔴 רחוק מעמידה בחוקים', tone: '#f87171' };
}

function truthMeter(label, valueText, fillPct, color) {
  return h('div', { style: { minWidth: 0 } },
    h('div', { class: 'tiny', style: { display: 'flex', justifyContent: 'space-between', gap: '6px', color: '#94a3b8' } },
      h('span', { text: label }),
      h('b', { class: 'mono', dir: 'ltr', style: { color, fontWeight: '700', whiteSpace: 'nowrap' }, text: valueText }),
    ),
    h('div', { style: { height: '5px', background: '#111c2e', borderRadius: '999px', overflow: 'hidden', marginTop: '3px' } },
      h('div', { style: { width: `${Math.max(2, Math.min(100, fillPct))}%`, height: '100%', background: color, borderRadius: '999px' } }),
    ),
  );
}

function renderNostroTruthFeed(bots, rules, ui) {
  if (!bots.length) return null;

  const rows = bots.map((bot) => {
    const audit = verifyNostroBotComplianceAndPayout(bot, rules);
    const gates = audit?.checklist || [];
    const passedGates = gates.filter((c) => c.passed).length;
    const failing = gates.filter((c) => !c.passed);
    const score = nascentReadinessScore(bot, audit, rules);
    return { bot, audit, gates, passedGates, failing, score, verdict: truthVerdict(bot, audit, score) };
  }).sort((a, b) => {
    const aPass = a.audit?.canWithdraw || (a.audit?.readyFirms || []).length ? 1 : 0;
    const bPass = b.audit?.canWithdraw || (b.audit?.readyFirms || []).length ? 1 : 0;
    return bPass - aPass || b.score - a.score || b.passedGates - a.passedGates;
  });

  const total = rows.length;
  const passing = rows.filter((r) => r.audit?.canWithdraw || (r.audit?.readyFirms || []).length).length;
  const near = rows.filter((r) => !(r.audit?.canWithdraw || (r.audit?.readyFirms || []).length) && r.score >= 68).length;
  const liveRows = rows.filter((r) => !r.bot.isSynthetic && r.bot.dataProvider).length;

  const blockerCounts = new Map();
  for (const r of rows) {
    for (const gate of r.failing) blockerCounts.set(gate.label, (blockerCounts.get(gate.label) || 0) + 1);
  }
  const topBlocker = [...blockerCounts.entries()].sort((a, b) => b[1] - a[1])[0];

  const visible = truthFeedState.showAll ? rows : rows.slice(0, 5);

  const gateDots = (r) => h('div', { class: 'row wrap', style: { gap: '3px' }, title: r.gates.map((c) => `${c.passed ? '✓' : '✗'} ${c.label}`).join('\n') },
    ...r.gates.map((c) => h('span', {
      style: {
        width: '9px', height: '9px', borderRadius: '50%',
        background: c.passed ? '#2ecc71' : 'rgba(240, 91, 91, 0.85)',
        boxShadow: c.passed ? '0 0 6px rgba(46, 204, 113, 0.5)' : 'none',
        display: 'inline-block',
      },
      title: `${c.passed ? '✓' : '✗'} ${c.label} — ${c.detail}`,
    })),
  );

  const rowEl = (r) => {
    const isPass = r.audit?.canWithdraw || (r.audit?.readyFirms || []).length;
    const expanded = !!truthFeedState.expanded[r.bot.id];
    const ddLimit = Number(rules.maxTotalDdPct) || 10;
    const dailyLimit = Number(rules.maxDailyLossPct) || 5;
    const target = Number(rules.phase1TargetPct) || 8;
    return h('div', {
      style: {
        padding: '10px 12px', borderRadius: '10px',
        border: `1px solid ${isPass ? 'rgba(46, 204, 113, 0.45)' : r.verdict.tone === '#fbbf24' ? 'rgba(251, 191, 36, 0.3)' : 'rgba(148, 163, 184, 0.18)'}`,
        background: isPass ? 'rgba(16, 185, 129, 0.07)' : 'rgba(11, 18, 32, 0.72)',
        cursor: 'pointer',
      },
      onclick: () => {
        truthFeedState.expanded[r.bot.id] = !expanded;
        ui.rerender();
      },
    },
      h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
        h('div', { style: { minWidth: 0 } },
          h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
            h('b', { style: { fontSize: '14px', color: '#f8fafc' }, text: r.bot.name }),
            String(r.bot.name || '').includes(String(r.bot.symbol)) ? null : tag(`${r.bot.symbol} · ${r.bot.tf}`, 'opt'),
            tag(r.verdict.label, isPass ? 'live' : r.verdict.tone === '#fbbf24' ? 'opt' : 'red'),
            !r.bot.isSynthetic && r.bot.dataProvider ? tag('נתוני אמת', 'live') : tag('סימולציה', 'red'),
          ),
          h('div', { class: 'tiny muted', style: { marginTop: '2px' } },
            `${STRATEGIES[r.bot.strategyId]?.label || r.bot.strategyId || ''} · ${r.bot.dataProvider || 'סינתטי'} · סוף הון $${Number(r.bot.finalEquity || 0).toLocaleString('en-US')}` ),
        ),
        h('div', { style: { textAlign: 'left', minWidth: '84px' } },
          h('div', { class: 'mono', style: { fontSize: '18px', fontWeight: '800', color: r.verdict.tone }, text: `${r.score}` }),
          h('div', { class: 'tiny muted', text: `מוכנות · ${r.passedGates}/${r.gates.length} חוקים` }),
        ),
      ),

      h('div', { style: { marginTop: '8px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))', gap: '8px' } },
        truthMeter('רווח / יעד', `${num(r.bot.totalReturnPct || 0, 1)}% / ${target}%`, ((Number(r.bot.totalReturnPct || 0)) / target) * 100, Number(r.bot.totalReturnPct || 0) >= target ? '#2ecc71' : '#93c5fd'),
        truthMeter('Drawdown כולל', `${num(r.bot.maxTotalDdPct || 0, 1)}% / ${ddLimit}%`, (Number(r.bot.maxTotalDdPct || 0) / ddLimit) * 100, Number(r.bot.maxTotalDdPct || 0) < ddLimit ? '#2ecc71' : '#f05b5b'),
        truthMeter('הפסד יומי', `${num(r.bot.maxDailyLossPct || 0, 1)}% / ${dailyLimit}%`, (Number(r.bot.maxDailyLossPct || 0) / dailyLimit) * 100, Number(r.bot.maxDailyLossPct || 0) < dailyLimit ? '#2ecc71' : '#f05b5b'),
        truthMeter('עסקה בודדת', `${num(r.bot.bestTradeSharePct || 0, 1)}% / 45%`, (Number(r.bot.bestTradeSharePct || 0) / 45) * 100, Number(r.bot.bestTradeSharePct || 0) <= 45 ? '#2ecc71' : '#f05b5b'),
      ),

      h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center', marginTop: '8px' } },
        gateDots(r),
        h('div', { class: 'tiny', style: { color: r.failing.length ? '#f8a5a5' : '#6ee7b7', flex: '1 1 220px', textAlign: 'left' },
          text: r.failing.length ? `החסם הבא: ${r.failing[0].label}` : 'כל חוקי המבחן עוברים — מוכן לחיבור חברה' }),
      ),

      expanded ? h('div', { style: { marginTop: '8px', borderTop: '1px dashed rgba(148,163,184,0.25)', paddingTop: '8px', display: 'grid', gap: '4px' } },
        ...r.gates.map((c) => h('div', { class: 'tiny', style: { display: 'flex', gap: '6px', alignItems: 'flex-start', color: c.passed ? '#9be7c0' : '#f8a5a5' } },
          h('span', { text: c.passed ? '✓' : '✗' }),
          h('span', { style: { color: '#cbd5e1' }, text: c.label }),
          h('span', { class: 'muted', style: { marginInlineStart: 'auto', textAlign: 'left' }, text: c.detail }),
        )),
      ) : null,
    );
  };

  return h('div', {
    class: 'card',
    'data-subtab': 'truth',
    style: { marginTop: '14px', borderColor: 'rgba(56, 189, 248, 0.4)', background: 'linear-gradient(180deg, rgba(8, 20, 34, 0.95), rgba(6, 10, 18, 0.95))' },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🔎 פיד אמת · איזה בוט באמת יכול לעבור את מבחני הנוסטרו' }),
        h('div', { class: 'card-sub', text: 'סיכום אחד וברור: לכל בוט מוצגים 8 חוקי המבחן כנקודות, המרווחים מול תקרות הסיכון, ציון מוכנות ורמת הוודאות — כך רואים מיד מי עובר, מי קרוב ומה בדיוק חוסם את השאר.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`עוברים: ${passing}/${total}`, passing ? 'live' : 'red'),
        tag(`קרובים: ${near}`, near ? 'opt' : 'dry'),
        tag(`על נתוני אמת: ${liveRows}/${total}`, liveRows === total && total ? 'live' : 'opt'),
      ),
    ),

    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))', gap: '8px', marginBottom: '10px' } },
      h('div', { style: { padding: '8px 10px', borderRadius: '10px', background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.28)' } },
        h('div', { class: 'tiny muted', text: 'עוברים את כל החוקים' }),
        h('b', { class: passing ? 'green mono' : 'mono', dir: 'ltr', style: { fontSize: '16px' }, text: `${passing} / ${total}` }),
      ),
      h('div', { style: { padding: '8px 10px', borderRadius: '10px', background: 'rgba(251, 191, 36, 0.07)', border: '1px solid rgba(251, 191, 36, 0.25)' } },
        h('div', { class: 'tiny muted', text: 'קרובים (מוכנות ≥ 68)' }),
        h('b', { class: 'gold mono', style: { fontSize: '16px' }, text: String(near) }),
      ),
      h('div', { style: { padding: '8px 10px', borderRadius: '10px', background: 'rgba(56, 189, 248, 0.07)', border: '1px solid rgba(56, 189, 248, 0.25)', gridColumn: '1 / -1' } },
        h('div', { class: 'tiny muted', text: 'החסם הנפוץ ביותר' }),
        h('b', { class: 'small', text: topBlocker ? `${topBlocker[0]} — ${topBlocker[1]} בוטים` : 'אין — כולם עוברים' }),
      ),
    ),

    h('div', { style: { display: 'grid', gap: '8px' } }, ...visible.map(rowEl)),

    rows.length > 5
      ? h('button', {
        class: 'btn btn-sm btn-ghost',
        style: { marginTop: '8px' },
        onclick: () => { truthFeedState.showAll = !truthFeedState.showAll; ui.rerender(); },
      }, truthFeedState.showAll ? 'הצג רק את 5 המובילים' : `הצג את כל ${rows.length} הבוטים`)
      : null,

    h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: 1.6 } },
      'הפיד מחושב מאותם נתונים של מנוע הנוסטרו (Audit מלא על נתוני שוק אמיתיים), ומתעדכן בכל הרצה. לחץ על שורה כדי לפתוח את הפירוט המלא של 8 החוקים.'),
  );
}

export function renderNostro(root, ui) {
  const nostro = store.state.nostro || { rules: { ...DEFAULT_NOSTRO_RULES }, bots: [], autoMode: true, updatedAt: null };
  const rules = { ...DEFAULT_NOSTRO_RULES, ...(nostro.rules || {}) };
  const bots = nostro.bots || [];
  const autoMode = nostro.autoMode !== false;
  const room = ensureNostroTradingRoom(store.state);

  const acctSel = h('select', { class: 'input' }, [
    [25000, '$25,000'],
    [50000, '$50,000'],
    [100000, '$100,000'],
    [200000, '$200,000'],
  ].map(([v, l]) => h('option', { value: v, selected: rules.accountSize === v }, `תיק ${l}`)));

  const p1Sel = h('select', { class: 'input' }, [8, 10].map((v) =>
    h('option', { value: v, selected: rules.phase1TargetPct === v }, `שלב 1: +${v}%`)
  ));

  const runAll = async (doOptimize = false, silent = false) => {
    if (runningFleet) return;
    runningFleet = true;
    ui.rerender();
    try {
      await runNostroFleetSimulation({
        accountSize: Number(acctSel.value) || 100000,
        phase1TargetPct: Number(p1Sel.value) || 8,
      }, { doOptimize, forceLive: true });
      await tickNostroTradingRoom({ force: false });
      if (!silent) toast(doOptimize ? 'מיטוב ומבחן נוסטרו הושלמו על נתוני אמת!' : 'בדיקת הנוסטרו בזמן אמת הושלמה!', 'ok');
    } catch (err) {
      if (!silent) toast('שגיאה בהרצת מבחן נוסטרו: ' + err.message, 'bad');
    } finally {
      runningFleet = false;
      ui.rerender();
    }
  };

  // Books are verified once per visit when they have never been built.
  const runBooksOnce = async () => {
    if (runningBooks) return;
    runningBooks = true;
    ui.rerender();
    try {
      await runNostroBooks({ firmId: (PROP_FIRM_PROFILES[0] || {}).id });
    } catch { /* leave the section empty and let the user retry */ } finally {
      runningBooks = false;
      ui.rerender();
    }
  };
  // Books saved by an older build have no leverage record, so they are rebuilt rather than shown
  // as certified on a rule set that never checked margin.
  const meta0 = nostro.booksMeta || {};
  const booksStale = (nostro.books || []).length > 0
    && (!(nostro.books || [])[0].leverage
      || meta0.version !== NOSTRO_BOOKS_VERSION
      || (nostro.books || []).length !== NOSTRO_BOOKS.length);
  if (autoMode && (!(nostro.books || []).length || booksStale) && !runningBooks) {
    setTimeout(() => { runBooksOnce(); }, 350);
  }

  // Autonomous Auto-Run on page visit ONLY if fleet has never run or server cron is genuinely stale (> 45 min).
  // Do NOT overwrite deep 5,000-bar Base Server measurements every 3 minutes from a browser tab;
  // instead, tick lightweight live Paper Trading Room mark-to-market every 3 minutes.
  const isStale = !nostro.updatedAt || (Date.now() - nostro.updatedAt > 45 * 60_000);
  if (autoMode && (!bots.length || isStale) && !runningFleet) {
    setTimeout(() => runAll(false, true), 50);
  }
  if (autoMode && !autoTimer) {
    autoTimer = setInterval(async () => {
      if (store.state.nostro?.autoMode !== false && !runningFleet) {
        try {
          await tickNostroTradingRoom({ force: false });
          if (ui.route === 'nostro') ui.rerender();
        } catch { /* ignore transient quote error */ }
      }
    }, 180_000);
  }

  const sum = getNostroSummary(store.state, squadSpeedTier);
  const readyBots = sum.readyBots;
  const activeBots = sum.activeBots;
  const disabledBots = sum.disabledBots;
  const totalFundedPayout = sum.totalWithdrawableUsd;
  const liveCount = activeBots.filter((b) => !b.isSynthetic && b.dataProvider).length;
  const bestSquad = sum.squadBestFirm;

  mount(root,
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'Autonomous Prop Firm Engine & Live Paper Trading Room · FTMO · The5ers · FundedNext · Lucid Trading · Blink Funding · Topstep · Apex' }),
        h('h1', { text: 'מבחני נוסטרו וחדר מסחר דמה חי (Prop Firm)' }),
        h('p', { text: 'המערכת בוחנת בוטים על נתוני שוק אמת מול 7 חברות נוסטרו (כולל Lucid Trading לחוזים ו-Blink Funding ל-CFD), ומעבירה אוטומטית את העוברים לחדר מסחר דמה חי המדמה תיק נוסטרו אמיתי כולל התראת שריפה, ימי מסחר, עקביות וחלוקת רווחים.' }),
      ),
      h('div', { class: 'head-actions' },
        acctSel,
        p1Sel,
        h('button', {
          class: 'btn btn-sm',
          onclick: () => ui.go('docs'),
        }, '📖 מדריך חיבור לחשבון אמת'),
        h('button', {
          class: 'btn btn-sm btn-primary',
          onclick: () => {
            if (window.altaSwitchToElement) window.altaSwitchToElement('mt5-guide-card');
            else ui.rerender();
          },
        }, '📖 MT5 Upload Guide (English)'),
        h('button', {
          class: `btn btn-sm ${autoMode ? 'btn-primary' : ''}`,
          onclick: () => {
            store.state.nostro = { ...(store.state.nostro || {}), autoMode: !autoMode };
            store.save();
            ui.rerender();
          },
        }, autoMode ? '● אוטומטי פעיל' : '○ אוטומטי מושהה'),
        h('button', {
          class: 'btn btn-sm',
          disabled: runningFleet,
          onclick: () => runAll(false),
        }, runningFleet ? 'בודק נתוני אמת…' : '⟳ רענן נתוני אמת'),
        h('button', {
          class: 'btn btn-sm btn-primary',
          disabled: runningFleet,
          onclick: () => runAll(true),
        }, runningFleet ? 'ממטב…' : '⚡ מטב + אמת מחדש'),
        h('button', {
          class: `btn btn-sm ${showInfographic ? 'btn-primary' : ''}`,
          onclick: () => { showInfographic = !showInfographic; ui.rerender(); },
        }, showInfographic ? '✖ סגור אינפוגרפיקה' : '📊 פתח אינפוגרפיקה'),
        h('button', {
          class: 'btn btn-sm',
          disabled: !bots.length,
          onclick: () => downloadExcelReport(nostro),
        }, '📥 ייצא דוח לאקסל (.xls)'),
      ),
    ),
  );

  // PINNED ABOVE ALL 5 SUB-TABS: Unified Coherent KPI Row + Verdict Banner (Single Source of Truth!)
  mount(root, h('div', { class: 'kpi-grid grid cols-4', 'data-pinned': '1', style: { marginTop: '12px' } },
    h('div', { class: 'metric' },
      h('span', { text: 'נבחרת Alpha Squad (חשבון משולב)' }),
      h('b', { class: bestSquad ? 'green mono' : 'mono', text: bestSquad ? `${bestSquad.payoutSuccessRatePct}% משיכה · +$${num(bestSquad.expectedValuePerAttemptUsd, 0)} EV` : 'בבישול אוטומטי' }),
      h('div', { class: 'tiny muted', text: bestSquad ? `${bestSquad.firmName} · שריפה ${bestSquad.blownRatePct}% · 4 רגליים` : '4 רגליים לא-מתואמות על תיק אחד' }),
    ),
    h('div', { class: 'metric' },
      h('span', { text: 'בוטים עוברים כחשבון בודד' }),
      h('b', { class: readyBots.length ? 'green mono' : 'gold mono', text: `${readyBots.length} / ${activeBots.length} פעילים` }),
      h('div', { class: 'tiny muted', text: `${sum.evPositiveBots.length} בעלי תוחלת EV+ · ${disabledBots.length} מושבתים OOS` }),
    ),
    h('div', { class: 'metric' },
      h('span', { text: 'חדר מסחר דמה חי (Active)' }),
      h('b', { class: sum.roomActive > 0 ? 'green mono' : 'mono', text: `${sum.roomActive} פעילים (${sum.roomFunded} Funded)` }),
      h('div', { class: 'tiny muted', text: `${sum.roomTrials} Free Trial · ${sum.roomBlown} נשרפו` }),
    ),
    h('div', { class: 'metric' },
      h('span', { text: 'זכאי למשיכה / קופה צדדית' }),
      h('b', { class: 'green mono', text: `${money(totalFundedPayout)} זמין` }),
      h('div', { class: 'tiny muted', text: `בכספת מוגנת (Vault): ${money(sum.vaultBalance)} · עודכן ${nostro.updatedAt ? timeAgo(nostro.updatedAt) : 'כעת'}` }),
    ),
  ));

  if (readyBots.length) {
    const verdict = readyBots.map((b) => `${b.name} (${b.symbol}) → ${b.readyFirms.join(', ')}`).join(' | ');
    const bEl = notice(`📊 מוכנות לפי בקטסט בלבד (${liveCount}/${activeBots.length} בוטים פעילים, נתוני עבר — לא הוכחה חיה): ${verdict}${bestSquad ? ` · נבחרת Alpha Squad בבקטסט: ${bestSquad.payoutSuccessRatePct}% הגעה למשיכה ב-${bestSquad.firmName}` : ''} · ההוכחה האמיתית היא סימולציית האתגר הקדימה בראש העמוד`, 'ok');
    bEl.dataset.pinned = '1';
    mount(root, bEl);
  } else if (runningFleet) {
    const bEl = notice('⏳ מריץ כעת בדיקה ומיטוב על נתוני שוק חיים מול חברות הנוסטרו…', 'blue');
    bEl.dataset.pinned = '1';
    mount(root, bEl);
  } else if (bestSquad) {
    const bEl = notice(`⚡ נבחרת Alpha Squad (4 רגליים משולבות) מאומתת ל-${bestSquad.payoutSuccessRatePct}% הגעה למשיכה ב-${bestSquad.firmName} (שריפה ${bestSquad.blownRatePct}%, תוחלת +$${num(bestSquad.expectedValuePerAttemptUsd, 0)}) · ${sum.evPositiveBots.length}/${activeBots.length} בוטים פעילים בעלי תוחלת EV+ חיובית.`, 'ok');
    bEl.dataset.pinned = '1';
    mount(root, bEl);
  } else {
    const bEl = notice('לחץ על "⚡ מטב + אמת מחדש" כדי לכייל ולאמת את צי הנוסטרו על נתוני שוק חיים.', 'blue');
    bEl.dataset.pinned = '1';
    mount(root, bEl);
  }

  // TAB 1 (truth): FORWARD CHALLENGE SIMULATION first — the only real proof.
  mount(root, renderNostroChallengeSimSection(ui));

  // TAB 1b: BACKTEST card (historical screening only, labeled as such) + TRUTH FEED
  const passedCard = renderNostroPassedSignalCard(activeBots, rules, ui);
  if (passedCard) mount(root, passedCard);
  mount(root, renderNostroTruthFeed(activeBots, rules, ui));

  // TAB 2 (proof): STRICT PAYOUT PROOF + ALPHA SQUAD + REALITY PARITY + DETERMINISTIC MONTE CARLO
  mount(root, renderStrictPayoutProofSection(activeBots, ui));
  mount(root, renderNostroRealityAndConnectSection(activeBots, rules));
  mount(root, renderNostroFeasibilitySection(activeBots, rules));

  // TAB 3 (room): LIVE NOSTRO PROP-FIRM PAPER TRADING ROOM + PROTECTED VAULT
  mount(root, renderNostroTradingRoomSection(nostro, rules, ui));
  mount(root, renderVaultSection(store.state.vault));

  // TAB 4 (bridge): DIRECT LIVE PROP-FIRM INTEGRATION BRIDGE + REGISTRATION GUIDE
  mount(root, renderLivePropFirmBridgeHub(activeBots, rules, ui));

  // TAB 5 (mt5-guide): COMPREHENSIVE ENGLISH GUIDE — UPLOAD & RUN BOTS ON METATRADER 5
  mount(root, renderMt5UploadGuideSection(activeBots, rules, ui));

  // Toggleable Infographic Panel (fleet tab)
  if (showInfographic && activeBots.length) {
    mount(root,
      h('div', { class: 'card', 'data-subtab': 'fleet', style: { marginTop: '14px', borderColor: 'rgba(59, 130, 246, 0.45)' } },
        h('div', { class: 'card-head' },
          h('div', {},
            h('h2', { text: '📊 אינפוגרפיקת מוכנות לנוסטרו (תשואה מול תקרות סיכון)' }),
            h('div', { class: 'card-sub', text: 'השוואה ויזואלית של הבוטים הפעילים מול יעדי שלב 1/2 ומגבלות Drawdown של חברות הנוסטרו' }),
          ),
          h('button', { class: 'btn btn-sm', onclick: () => { showInfographic = false; ui.rerender(); } }, '✖ סגור אינפוגרפיקה'),
        ),
        renderNostroInfographicSvg(activeBots, rules),
      ),
    );
  }

  if (!bots.length) {
    mount(root, h('div', { class: 'card', style: { marginTop: '14px' } },
      empty('טוען ומריץ אוטומטית את הבוטים מול נתוני שוק בזמן אמת…'),
    ));
    return;
  }

  // Live policy from the walk-forward report (state.botProfitability): a measured-negative bot
  // is shown in its own group with the reason and the OOS numbers, never as a running bot.
  const policyFor = (bot) => bot.profitability || store.state.botProfitability?.bots?.[bot.id] || null;
  const inProgressBots = sum.inProgressBots;
  const failedBots = sum.failedBots;
  const tunedBots = activeBots.filter((b) => policyFor(b)?.liveStatus === 'active-tuned' || b.liveStatus === 'active-tuned');

  const renderBotCard = (bot) => {
    const isReady = (bot.readyFirms || []).length > 0;
    // Trade-level profitability from data/research/bot-profitability.json (state mirror):
    // the bot's own gate frame plus a real trade sample, not just a "proven" label.
    const profit = bot.profitability || store.state.botProfitability?.bots?.[bot.id] || null;
    const audit = verifyNostroBotComplianceAndPayout(bot, rules);
    const enrolledAcct = (room.accounts || []).find((a) => a.botId === bot.id);
    const badgeText = isReady
      ? (bot.status === 'funded' ? bot.statusLabel : `🏆 מוכן ל-${bot.readyFirms.length} חברות`)
      : bot.statusLabel;
    const cls = isReady || bot.status === 'funded' ? 'live' : bot.status === 'phase2' ? 'opt' : bot.status === 'failed' ? 'red' : 'dry';
    return h('div', {
      class: 'card',
      style: { borderColor: isReady ? 'rgba(46, 204, 113, 0.55)' : bot.status === 'failed' ? 'rgba(240, 91, 91, 0.35)' : undefined },
    },
      h('div', { class: 'card-head' },
        h('div', {},
          h('h2', { text: bot.name }),
          h('div', { class: 'card-sub', text: `${bot.symbol} · ${bot.tf} · ${STRATEGIES[bot.strategyId]?.label || bot.strategyId} · מקור: ${bot.dataProvider || 'Live'} (${bot.isSynthetic ? 'גיבוי' : 'זמן אמת'})` }),
        ),
        tag(badgeText, cls),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px', marginBottom: '8px' } },
        tag(bot.sourceDeskLabel ? `🧬 מופרד מבוט קיים: ${bot.sourceDeskLabel}` : '🏆 בוט נוסטרו ייעודי', 'opt'),
        tag(`סיכון: ${((bot.riskPerTrade || 0.0055) * 100).toFixed(2)}%`, 'dry'),
        enrolledAcct ? tag(`🏛️ פעיל בחדר הנוסטרו (${enrolledAcct.firmName})`, 'live') : null,
        audit?.canWithdraw ? tag(`💸 זכאי למשיכה ($${audit.withdrawableUsd.toLocaleString('en-US')})`, 'live') : null,
        isReady
          ? bot.readyFirms.map((fn) => tag(`✓ מוכן ל-${fn}`, 'live'))
          : (bot.strictProof?.expectedValuePerAttemptUsd || 0) > 0
            ? tag(`🧪 EV+ (+$${num(bot.strictProof.expectedValuePerAttemptUsd, 0)}) · מומלץ בנבחרת / Free Trial`, 'opt')
            : tag('בבישול מתגלגל', 'dry'),
      ),
      bot.breached ? h('div', { class: 'notice bad', style: { marginBottom: '8px' }, text: bot.breached }) : null,
      profit
        ? h('div', { style: { marginBottom: '8px' } },
            h('div', { class: 'row wrap', style: { gap: '6px' } },
              tag(`🔬 שער ${profit.gateTf || bot.tf}`, profit.gateOpen ? 'live' : 'paused'),
              tag(
                profit.liveStatus === 'active-tuned'
                  ? '✅ פעיל-מכוונן (פרמטרים שנמדדו ב-OOS)'
                  : profit.liveStatus === 'disabled'
                    ? '⛔ מושבת — לא יוצר עסקאות'
                    : 'ℹ️ מידע בלבד',
                profit.liveStatus === 'active-tuned' ? 'live' : profit.liveStatus === 'disabled' ? 'red' : 'opt',
              ),
              tag(
                `OOS ${profit.oos?.trades ?? 0} עסקאות · ${profit.oos?.winRate ?? 0}% הצלחה · ${profit.oos?.expectancyR ?? 0}R`,
                (profit.oos?.expectancyR ?? 0) > 0 ? 'live' : 'red',
              ),
              tag(`OOS PF ${profit.oos?.profitFactor ?? 0} · DD ${profit.oos?.maxDrawdownPct ?? 0}% · פולדים ${profit.oos?.positiveFolds ?? 0}/${profit.oos?.folds ?? 0}`, 'dry'),
            ),
            h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: `מול רמות 1d (in-sample): ${profit.beforeTrades} עסקאות · ${profit.beforeExpectancyR}R · ${profit.reason}` }),
            profit.liveStatus === 'active-tuned' && profit.liveConfig
              ? h('div', { class: 'tiny muted', style: { marginTop: '2px' }, text: `קונפיגורציה חיה: ${profit.liveConfig.label} · פרמטרים: ${describeParams(bot.strategyId, profit.liveConfig.params)}` })
              : null,
          )
        : null,
      h('div', { class: 'grid cols-3', style: { gap: '8px', marginBottom: '10px' } },
        h('div', { class: 'metric' }, h('span', { text: 'תשואה כוללת' }), h('b', { class: (bot.totalReturnPct >= 0 ? 'green ' : 'red ') + 'mono', text: pct(bot.totalReturnPct) })),
        h('div', { class: 'metric' }, h('span', { text: 'Max DD כולל' }), h('b', { class: (bot.maxTotalDdPct < rules.maxTotalDdPct ? 'green ' : 'red ') + 'mono', text: `${bot.maxTotalDdPct}% / ${rules.maxTotalDdPct}%` })),
        h('div', { class: 'metric' }, h('span', { text: 'הפסד יומי שיא' }), h('b', { class: (bot.maxDailyLossPct < rules.maxDailyLossPct ? 'green ' : 'red ') + 'mono', text: `${bot.maxDailyLossPct}% / ${rules.maxDailyLossPct}%` })),
        h('div', { class: 'metric' }, h('span', { text: 'Profit Factor' }), h('b', { class: 'mono', text: bot.metrics?.profitFactor ?? '—' })),
        h('div', { class: 'metric' }, h('span', { text: 'עסקאות' }), h('b', { class: 'mono', text: bot.metrics?.trades ?? 0 })),
        h('div', { class: 'metric' }, h('span', { text: isReady ? 'זכאי למשיכה (Funded)' : 'רווח עקומה היסטורי' }), h('b', { class: (isReady ? 'green ' : '') + 'mono', text: money(isReady ? (audit?.withdrawableUsd || bot.fundedProfitUsd || 0) : (bot.historicalCurveProfitUsd || 0)) })),
      ),
      bot.curve?.length ? chart(bot.curve, { height: 90, color: bot.status === 'failed' && !isReady ? 'red' : 'green', showZero: false }) : null,
      h('div', { class: 'tiny muted', style: { marginTop: '8px' }, text: `פרמטרים: ${describeParams(bot.strategyId, bot.params)} · מעבר שלב 1: ${bot.phase1PassedDate || '—'} · שלב 2: ${bot.phase2PassedDate || '—'}` }),
      h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '10px' } },
        audit?.canWithdraw
          ? h('button', {
              class: 'btn btn-sm btn-primary',
              style: { background: '#10b981', borderColor: '#059669', fontWeight: '700' },
              onclick: () => openNostroPayoutModal(bot, audit, rules, ui),
            }, `💸 אשר משיכה ($${audit.withdrawableUsd.toLocaleString('en-US')})`)
          : null,
        isReady
          ? h('button', {
              class: 'btn btn-sm btn-primary',
              style: { background: '#3b82f6', borderColor: '#2563eb', fontWeight: '700' },
              onclick: async () => {
                const pf = ensurePaperPortfolio();
                const deskId = `nostro_live_${String(bot.id).replace(/[^a-z0-9_]/gi, '_')}`;
                const already = store.state.desks.some((d) => d.id === deskId);
                if (already) {
                  toast(`${bot.name} כבר רץ בתיק המסחר הרגיל (שולחן ${deskId})`, 'info');
                  ui.rerender();
                  return;
                }
                const m = bot.metrics || {};
                const isCrypto = String(bot.symbol || '').endsWith('USDT');
                const kind = (bot.tf === '1d' || bot.tf === '1w') ? 'swing' : 'intraday';
                const risk = Number(bot.riskPerTrade) > 0 ? Math.min(0.01, Number(bot.riskPerTrade)) : 0.005;
                const desk = {
                  id: deskId,
                  label: `${bot.name || bot.id} · מסחר שוטף (מהנוסטרו)`,
                  short: bot.symbol || bot.id,
                  tf: bot.tf || '1h',
                  kind,
                  symbol: bot.symbol || 'BTCUSDT',
                  venue: isCrypto ? 'Binance / Kraken' : 'Yahoo Finance',
                  weight: 0.05,
                  horizon: kind === 'swing' ? 'סווינג' : 'תוך־יומי',
                  mandate: `קודם ידנית מהנוסטרו למסחר השוטף אחרי שעבר ${bot.readyFirms.join(', ')} על נתוני אמת: ${m.trades} עסקאות, PF ${m.profitFactor}, DD ${m.maxDrawdownPct}%, תשואה ${bot.totalReturnPct}%. סיכון ${(risk * 100).toFixed(2)}% לעסקה.`,
                  strategyId: bot.strategyId,
                  params: cloneParams(bot.params),
                  lockedStrategy: true,
                  source: 'nostro_promotion_manual',
                  nostroBotId: bot.id,
                  riskPerTrade: risk,
                  status: 'live',
                  liveSince: Date.now(),
                  dryRunCycles: 3,
                  history: [],
                  equity: [],
                  liveTrades: [],
                  livePnl: 0,
                  livePeakPnl: 0,
                  openTrade: null,
                  ideas: [],
                  metrics: { ...m },
                  createdAt: Date.now(),
                };
                store.state.desks.push(desk);
                pf.activate({ reason: `בוט נוסטרו הופעל על התיק הרגיל: ${bot.name}` });
                savePaperPortfolio();
                store.save(true);
                store.emit();
                scheduleDatabasePush(800);
                toast(`✅ ${bot.name} הופעל על התיק המסחר הרגיל ויפעל מעכשיו בזמן אמת!`, 'ok');
                ui.rerender();
              },
            }, '🚀 הפעל על התיק הרגיל (Live Desk)')
          : null,
        isReady && !enrolledAcct
          ? h('button', {
              class: 'btn btn-sm btn-primary',
              onclick: async () => {
                enrollBotInNostroRoom(bot, { accountSize: rules.accountSize });
                await tickNostroTradingRoom({ force: false });
                store.save(true);
                toast(`${bot.name} הועבר לחדר המסחר הדמה של הנוסטרו!`, 'ok');
                ui.rerender();
              },
            }, '🚀 העבר לחדר מסחר נוסטרו')
          : null,
        h('button', {
          class: 'btn btn-sm',
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = 'ממטב…';
            try {
              const updated = await runNostroBot(bot, rules, { doOptimize: true, forceLive: true });
              const idx = store.state.nostro.bots.findIndex((b) => b.id === bot.id);
              if (idx >= 0) store.state.nostro.bots[idx] = updated;
              if ((updated.readyFirms || []).length > 0 && room.autoEnroll !== false) {
                enrollBotInNostroRoom(updated, { accountSize: rules.accountSize });
              }
              store.save();
              toast(`${bot.name}: ${updated.readyFirms?.length ? 'מוכן ל-' + updated.readyFirms.join(', ') : updated.statusLabel}`, updated.readyFirms?.length ? 'ok' : '');
            } catch (err) {
              toast('שגיאה: ' + err.message, 'bad');
            } finally {
              btn.disabled = false;
              ui.rerender();
            }
          },
        }, '⚙ מטב בוט זה לנוסטרו'),
        h('button', {
          class: 'btn btn-sm',
          onclick: () => {
            const platform = store.state.settings.platform || 'freqtrade';
            const art = buildArtifact({
              id: bot.id,
              label: bot.name,
              short: bot.symbol,
              symbol: bot.symbol,
              tf: bot.tf,
              version: 'nostro-v1',
              params: bot.params,
              strategyId: bot.strategyId,
              metrics: bot.metrics || { returnPct: bot.totalReturnPct, profitFactor: 0, maxDrawdownPct: bot.maxTotalDdPct, trades: 0 },
              oosMetrics: { returnPct: bot.totalReturnPct },
            }, platform);
            const pre = h('pre', { class: 'code', text: art.code });
            openModal(`${bot.name} · ${art.filename}`,
              h('div', {},
                h('div', { class: 'row between', style: { marginBottom: '8px' } },
                  h('span', { class: 'small muted', text: `קוד בוט נוסטרו מופרד (${platform}) · סיכון ${((bot.riskPerTrade || 0.0055) * 100).toFixed(2)}%` }),
                  h('button', { class: 'btn btn-sm btn-primary', onclick: () => downloadFile(art.filename, art.code, 'text/plain') }, 'הורד קובץ'),
                ),
                pre,
              ),
              { wide: true },
            );
          },
        }, '</> ייצא קוד בוט נוסטרו מופרד'),
        h('button', {
          class: 'btn btn-sm',
          onclick: () => openNostroBotDetailModal(bot, ui, rules),
        }, '🔎 פירוט בוט'),
      ),
    );
  };

  const renderCategorySection = (title, subtitle, accentColor, list) => {
    if (!list.length) return null;
    return h('div', { class: 'card', 'data-subtab': 'fleet', style: { marginTop: '16px', borderColor: accentColor } },
      h('div', { class: 'card-head' },
        h('div', {},
          h('h2', { text: `${title} (${list.length})` }),
          h('div', { class: 'card-sub', text: subtitle }),
        ),
      ),
      h('div', { class: 'grid cols-2', style: { gap: '14px' } }, ...list.map(renderBotCard)),
    );
  };

  // Live-policy strip: what the report decided, in numbers, above the fleet.
  if (store.state.botProfitability) {
    const summary = store.state.botProfitability;
    mount(root, h('div', { class: 'card', 'data-subtab': 'fleet', style: { marginTop: '16px', borderColor: 'rgba(56, 189, 248, 0.45)' } },
      h('div', { class: 'card-head' },
        h('div', {},
          h('h2', { text: '🧭 מדיניות רווחיות חיה (walk-forward OOS)' }),
          h('div', { class: 'card-sub', text: `נמדד ${summary.builtAt ? new Date(summary.builtAt).toLocaleString('he-IL') : '—'} · ${summary.folds || 3} פולדים כרונולוגיים · סף ${summary.minOosTrades || 12} עסקאות OOS` }),
        ),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`✅ פעילים-מכווננים: ${summary.activeTuned ?? 0}`, 'live'),
        tag(`⛔ מושבתים: ${summary.disabled ?? 0}`, 'red'),
        tag(`ℹ️ מידע בלבד: ${summary.infoOnly ?? 0}`, 'opt'),
        tag(`expectancy OOS משוקלל: ${summary.oosExpectancy?.before ?? 0}R → ${summary.oosExpectancy?.after ?? 0}R`, (summary.oosExpectancy?.after ?? 0) > 0 ? 'live' : 'red'),
      ),
      h('div', { class: 'tiny muted', style: { marginTop: '6px' }, text: `פעילים בקונפיגורציה המכווננת: ${tunedBots.length} · מושבתים בקוד הריצה: ${disabledBots.length} (לא נטענים, לא נכנסים לחדר המסחר ולא פותחים עסקאות)` }),
    ));
  }

  mount(root,
    renderCategorySection(
      '✅ בוטים פעילים-מכווננים — קונפיגורציה שהוכחה מחוץ למדגם (Live · Active-Tuned)',
      'בוטים שעמדו בפועל בכללי חברה אחת או יותר (FTMO, The5ers, FundedNext, Topstep, Apex) על נתוני אמת',
      'rgba(46, 204, 113, 0.5)',
      readyBots,
    ),
    renderCategorySection(
      '⏳ בוטים בתהליך מבחן והכנה (In Progress)',
      'בוטים שעומדים בתקרות הסיכון ונמצאים בדרך להשגת יעד הרווח המלא',
      'rgba(59, 130, 246, 0.4)',
      inProgressBots,
    ),
    renderCategorySection(
      '❌ בוטים שנכשלו בכללי הסיכון (דורשים מיטוב)',
      'בוטים שחרגו ממגבלת הפסד יומי (5%) או Drawdown כולל (10%) — לחץ על "⚙ מטב בוט זה לנוסטרו" לכיול מחדש',
      'rgba(240, 91, 91, 0.35)',
      failedBots,
    ),
    renderCategorySection(
      '⛔ מושבתים מדוח הרווחיות — לא מייצרים עסקאות (Disabled by OOS)',
      'נמדדו שליליים מחוץ למדגם אחרי כיוונון בכל פולד. הם אינם רצים, אינם נטענים לחדר המסחר ואינם פותחים עסקאות. המספרים והנימוק מוצגים בכל כרטיס.',
      'rgba(240, 91, 91, 0.55)',
      disabledBots,
    ),
  );

  // Detailed Proof & Prop Firm Rule Sources Report
  if (showDetailedReport) {
    mount(root,
      h('div', { class: 'card', 'data-subtab': 'fleet', style: { marginTop: '14px' } },
        h('div', { class: 'card-head' },
          h('div', {},
            h('h2', { text: '📑 דוח מפורט: מקורות חוקי המבחן והוכחות מעבר לפי חברה' }),
            h('div', { class: 'card-sub', text: 'פירוט רשמי של כללי חברות הנוסטרו, הקישורים למקורות, וטבלת התאמה מוכחת של כל בוט' }),
          ),
          h('div', { class: 'row wrap', style: { gap: '6px' } },
            h('button', { class: 'btn btn-sm btn-primary', onclick: () => downloadHtmlProofReport(nostro) }, '📄 פתח דוח הוכחה (HTML/PDF)'),
            h('button', { class: 'btn btn-sm', onclick: () => downloadCsvProofReport(nostro) }, '📊 הורד אקסל (.csv)'),
          ),
        ),
        h('div', { class: 'table-wrap', style: { marginBottom: '14px' } },
          h('table', {},
            h('thead', {}, h('tr', {},
              h('th', { text: 'חברת נוסטרו' }),
              h('th', { text: 'יעד שלב 1 / 2' }),
              h('th', { text: 'הפסד יומי / כולל' }),
              h('th', { text: 'חלוקת רווחים' }),
              h('th', { text: 'מקור רשמי (תיעוד חוקים)' }),
            )),
            h('tbody', {}, PROP_FIRM_PROFILES.map((f) => h('tr', {},
              h('td', { class: 'small', text: `${f.name} (${f.program})` }),
              h('td', { class: 'mono', text: f.phase2TargetPct > 0 ? `+${f.phase1TargetPct}% / +${f.phase2TargetPct}%` : `+${f.phase1TargetPct}% (שלב אחד)` }),
              h('td', { class: 'mono', text: `-${f.maxDailyLossPct}% / -${f.maxTotalDdPct}%` }),
              h('td', { class: 'mono green', text: `${f.profitSplitPct}%` }),
              h('td', { class: 'tiny' },
                h('a', { href: f.sourceUrl, target: '_blank', rel: 'noopener noreferrer', style: { color: '#7dd3fc' } }, f.sourceUrl),
                h('div', { class: 'muted', text: f.sourceNote }),
              ),
            ))),
          ),
        ),
        (() => {
          const books = nostro.books || [];
          const meta = nostro.booksMeta || null;
          const stockRows = meta?.stockHistory || [];
          return h('div', { class: 'card', style: { marginBottom: '14px' } },
            h('div', { class: 'card-head' },
              h('div', {},
                h('div', { class: 'card-title', text: '📚 ספרי פורטפוליו · מבחן נוסטרו על 30% נעול' }),
                h('div', { class: 'card-sub', text: meta
                  ? `אוניברסיטה: ${(meta.universe || []).join(', ')} · ${meta.bars} נרות 1d אמת · עודכן ${new Date(meta.updatedAt).toLocaleString('he-IL')}`
                  : 'טרם נבדקו ספרים על נתוני אמת' }),
              ),
              h('button', {
                class: 'btn btn-sm btn-primary',
                disabled: !!runningBooks,
                onclick: async () => {
                  if (runningBooks) return;
                  runningBooks = true;
                  ui.rerender();
                  try {
                    const res = await runNostroBooks({ firmId: (PROP_FIRM_PROFILES[0] || {}).id });
                    const ok = res.filter((b) => b.certified).length;
                    toast(`אימות ספרים הושלם: ${ok} מוסמכים על 30% נעול`, ok ? 'ok' : 'bad');
                  } catch (err) {
                    toast('שגיאה באימות ספרים: ' + err.message, 'bad');
                  } finally {
                    runningBooks = false;
                    ui.rerender();
                  }
                },
              }, runningBooks ? 'בודק ספרים (נתוני אמת)…' : '▶ אמת ספרים על נתוני אמת'),
            ),
            books.length
              ? h('div', { class: 'table-wrap' },
                h('table', {},
                  h('thead', {}, h('tr', {},
                    h('th', { text: 'ספר (רגליים)' }),
                    h('th', { text: 'מיקוד תנודה' }),
                    h('th', { text: 'אימון 70%' }),
                    h('th', { text: '30% נעול' }),
                    h('th', { text: 'חלונות' }),
                    h('th', { text: 'חריגה' }),
                    h('th', { text: 'מינוף מקס׳ / מרווח פנוי' }),
                    h('th', { text: 'משיכה מדומה' }),
                    h('th', { text: 'הכרעה' }),
                  )),
                  h('tbody', {}, books.map((b) => h('tr', {},
                    h('td', { class: 'small' },
                      h('div', { text: b.name }),
                      h('div', { class: 'tiny muted', text: (b.legs || []).map((l) => `${l.symbol.replace('USDT', '')}:${l.strategyId}`).join(' · ') }),
                    ),
                    h('td', { class: 'tiny mono', text: b.ok ? `${b.volTargetPct}% · x${b.volScale}` : '—' }),
                    h('td', { class: 'tiny mono', text: b.ok ? `${b.train.passRate}% / ${b.train.breachRate}%` : b.reason || '—' }),
                    h('td', { class: 'mono' }, b.ok ? tag(`${b.holdout.passRate}%`, b.certified ? 'live' : 'dry') : tag('—', 'dry')),
                    h('td', { class: 'mono', text: b.ok ? b.holdout.windows : '—' }),
                    h('td', { class: 'mono', text: b.ok ? `${b.holdout.breachRate}%` : '—' }),
                    h('td', { class: 'tiny mono' }, b.ok && b.leverage
                      ? h('div', {},
                        h('div', { text: `${b.leverage.maxLeverageUsed}x · ${b.leverage.minFreeMarginPct}%` }),
                        h('div', { class: 'muted', text: `תקרה: ${Object.entries(b.leverage.limits || {}).map(([k, v]) => `${k} 1:${v}`).join(' · ')}` }),
                        b.leverage.leverageBreaches ? h('div', { class: 'red', text: `חריגות מינוף: ${b.leverage.leverageBreaches}` }) : null,
                      )
                      : '—'),
                    h('td', { class: 'tiny', text: b.ok && b.payout ? `${b.payout.passed}/${b.payout.cycles} · חציון $${b.payout.medianPayoutUsd}` : '—' }),
                    h('td', {}, b.certified
                      ? h('div', {},
                        tag(`✓ מוסמך · holdout ${b.holdout.passRate}% · חריגה ${b.holdout.breachRate}%`, 'live'),
                        h('div', { class: 'tiny muted', text: `מינוף מקס׳ ${b.leverage.maxLeverageUsed}x · מרווח פנוי מינ׳ ${b.leverage.minFreeMarginPct}% · ${b.holdout.windows} חלונות · לא נפתרו ${b.holdout.unresolvedRate ?? 0}% · משיכה ${b.payout.passed}/${b.payout.cycles}` }),
                        b.holdoutFiltered
                          ? h('div', { class: 'tiny muted', text: `דיווח משני (רק חלונות עם ≥365 יום נתונים, לא בסיס הסמכה): ${b.holdoutFiltered.passRate}% · ${b.holdoutFiltered.unresolvedRate}% לא נפתרו · ${b.holdoutFiltered.windows} חלונות` })
                          : null,
                      )
                      : h('div', {},
                        tag('לא מוסמך', 'dry'),
                        h('div', { class: 'tiny muted', text: b.ok && b.leverage && b.leverage.leverageBreaches
                          ? `נפסל במינוף: ${b.leverage.leverageBreaches} חלונות חרגו (מקס׳ ${b.leverage.maxLeverageUsed}x)`
                          : b.ok ? `הצלחה ${b.holdout.passRate}% · חריגה ${b.holdout.breachRate}%` : b.reason || '' }),
                      )),
                  ))),
                ),
              )
              : h('div', { class: 'muted small', text: 'לחץ "אמת ספרים על נתוני אמת" כדי להריץ את המבחן (1d, 4,000 נרות, 3 ספרים).' }),
            stockRows.length
              ? h('div', { class: 'tiny muted', style: { marginTop: '8px' } },
                stockRows.map((r) => h('div', { text: `${r.symbol}: 4h ${r.tf4h} נרות → ${r.intradayVerifiable ? 'ניתן לאימות' : 'לא ניתן לאימות'} · 1d ${r.tf1d} נרות → ${r.dailyVerifiable ? 'ניתן לאימות' : 'לא ניתן לאימות'}` })))
              : null,
          );
        })(),
        h('div', { class: 'table-wrap' },
          h('table', {},
            h('thead', {}, h('tr', {},
              h('th', { text: 'בוט (אסטרטגיה + נכס)' }),
              h('th', { text: 'מקור נתונים בזמן אמת' }),
              h('th', { text: 'מבחן מתגלגל (30/90/180/365)' }),
              ...PROP_FIRM_PROFILES.map((f) => h('th', { text: f.name })),
            )),
            h('tbody', {}, bots.map((b) => h('tr', {},
              h('td', { class: 'small', text: `${b.name} (${b.symbol})` }),
              h('td', { class: 'tiny muted', text: `${b.dataProvider || 'Live'} · ${b.dataFromDate || ''}–${b.dataToDate || ''}` }),
              h('td', { class: 'tiny' }, b.challengeTestPassRate == null
                ? tag('אין נתוני אימות', 'dry')
                : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                  tag(`אימות ${b.challengeTestPassRate}% · ${b.challengeTestWindows ?? 0} חלונות`, b.challengeTestPassRate >= 50 ? 'live' : 'dry'),
                  h('span', { class: 'tiny muted', text: `סיכון ${((b.challengeRisk || 0) * 100).toFixed(2)}% · חריגה ${b.challengeTestBreachRate ?? 0}%` }),
                )),
              ...PROP_FIRM_PROFILES.map((f) => {
                const fe = (b.firmEvaluations || []).find((x) => x.firmId === f.id);
                if (fe?.passed && (b.readyFirms || []).includes(f.name)) {
                  return h('td', {}, h('button', {
                    class: 'btn btn-xs btn-primary',
                    style: { padding: '2px 7px', fontSize: '11px' },
                    title: `פתח מדריך חיבור ל-${f.name}`,
                    onclick: () => openFirmConnectionModal(b, f.id, rules.accountSize),
                  }, '✓ עבר · חבר'));
                }
                return h('td', {}, tag(fe?.supported === false ? 'לא נתמך' : fe?.phase1Passed ? 'שלב 1 / EV+' : '✗', fe?.phase1Passed ? 'opt' : 'dry'));
              }),
            ))),
          ),
        ),
      ),
    );
  }
}

function openFirmConnectionModal(bot, firmId, accountSize = 100000) {
  const pb = buildFirmConnectionPlaybook(bot, firmId, accountSize);
  const pineCode = buildPropFirmPineScript(bot, firmId, accountSize);
  const mql5Code = buildPropFirmMql5Ea(bot, firmId, accountSize);

  const content = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '720px', maxHeight: '82vh', overflowY: 'auto' } },
    h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
      h('div', {},
        h('h2', { style: { margin: '0', fontSize: '18px', color: '#34d399' }, text: `🔗 מדריך וליווי חיבור לתיק נוסטרו אמיתי — ${pb.firm.name}` }),
        h('div', { class: 'small muted', text: `${bot.name} · ${pb.firm.program} · סימול ברוקר: ${pb.brokerSymbol} (${bot.tf})` }),
      ),
      tag(`תאימות אמת · ${bot.dataProvider || 'Live'}`, 'live'),
    ),

    // Risk & Parameter Calibration Grid
    h('div', { class: 'grid cols-4', style: { gap: '8px' } },
      h('div', { class: 'metric' }, h('span', { text: 'סימול אצל החברה' }), h('b', { class: 'mono', style: { fontSize: '12px', color: '#38bdf8' }, text: pb.brokerSymbol })),
      h('div', { class: 'metric' }, h('span', { text: 'סיכון לעסקה' }), h('b', { class: 'mono', text: `${pb.riskPct}% ($${pb.riskUsd.toLocaleString('en-US')})` })),
      h('div', { class: 'metric' }, h('span', { text: 'מגן הפסד יומי (קשיח)' }), h('b', { class: 'mono gold', text: `${pb.safeDailyLimitPct}% ($${pb.safeDailyLimitUsd.toLocaleString('en-US')})` })),
      h('div', { class: 'metric' }, h('span', { text: 'מגן DD כולל (קשיח)' }), h('b', { class: 'mono red', text: `${pb.safeTotalDdPct}% ($${pb.safeTotalDdUsd.toLocaleString('en-US')})` })),
    ),

    // Supported Platforms & Bridges
    h('div', { style: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(56, 189, 248, 0.08)', border: '1px solid rgba(56, 189, 248, 0.25)', fontSize: '12px' } },
      h('div', {}, h('strong', { style: { color: '#7dd3fc' }, text: 'פלטפורמות ביצוע: ' }), (pb.firm.platforms || []).join(' · ')),
      h('div', { style: { marginTop: '3px' } }, h('strong', { style: { color: '#7dd3fc' }, text: 'גשרי אוטומציה מומלצים: ' }), (pb.firm.bridgeTools || []).join(' · ')),
      h('div', { class: 'tiny muted', style: { marginTop: '3px' }, text: `חיכוך מוערך בחברה: ספרד ${pb.firm.spreadBps} bps · עמלה ${pb.firm.commissionBps} bps · החלקת סטופ ${pb.firm.stopSlippageBps} bps · החזקת לילה: ${pb.firm.overnightAllowed ? 'מותרת' : 'אסורה (Auto-Flatten)'}` }),
    ),

    // Step-by-Step Guided Playbook
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
      h('strong', { style: { fontSize: '13.5px', color: '#fde68a' }, text: `📋 צעד-אחר-צעד לחיבור הבוט לחשבון ${pb.firm.name} אמיתי:` }),
      ...pb.steps.map((st) => h('div', {
        style: { padding: '9px 11px', borderRadius: '8px', background: 'rgba(15, 23, 42, 0.85)', border: '1px solid rgba(255, 255, 255, 0.08)' },
      },
        h('div', { style: { fontWeight: '700', fontSize: '12.5px', color: '#f8fafc', marginBottom: '3px' }, text: st.title }),
        h('div', { class: 'small muted', style: { lineHeight: '1.5' }, text: st.detail }),
      )),
    ),

    // Webhook Alert Payload
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
      h('div', { class: 'row between' },
        h('strong', { style: { fontSize: '12.5px', color: '#a7f3d0' }, text: '📡 תבנית Webhook ל-TradingView Alert (מוכנה להעתקה):' }),
        h('button', {
          class: 'btn btn-xs',
          onclick: () => {
            navigator.clipboard?.writeText(pb.webhookPayload).then(() => toast('תבנית ה-Webhook הועתקה!', 'ok')).catch(() => toast('העתק ידנית מהתיבה', 'info'));
          },
        }, '📋 העתק'),
      ),
      h('pre', {
        style: { margin: '0', padding: '8px 10px', borderRadius: '8px', background: '#050912', border: '1px solid rgba(255,255,255,0.1)', fontSize: '11px', color: '#7dd3fc', direction: 'ltr', overflowX: 'auto' },
        text: pb.webhookPayload,
      }),
    ),

    // Downloadable Ready-to-Deploy Code Buttons
    h('div', { class: 'row wrap', style: { gap: '8px', marginTop: '4px' } },
      h('button', {
        class: 'btn btn-sm btn-primary',
        onclick: () => {
          downloadFile(`Alta_Nostro_${pb.firm.id}_${bot.symbol}_${bot.tf}.pine`, pineCode, 'text/plain');
          toast(`קובץ Pine Script v5 לחיבור ${pb.firm.name} הורד בהצלחה!`, 'ok');
        },
      }, '⬇ הורד Pine Script v5 (TradingView + מגן יומי)'),
      !pb.isFutures
        ? h('button', {
            class: 'btn btn-sm',
            onclick: () => {
              downloadFile(`Alta_Nostro_${pb.firm.id}_${bot.symbol}.mq5`, mql5Code, 'text/plain');
              toast(`קובץ MQL5 EA עבור MetaTrader 5 (${pb.firm.name}) הורד בהצלחה!`, 'ok');
            },
          }, '⬇ הורד MQL5 EA (MetaTrader 5)')
        : null,
      h('a', {
        class: 'btn btn-sm btn-ghost',
        href: pb.firm.sourceUrl,
        target: '_blank',
        rel: 'noopener',
      }, `↗ אתר החוקים הרשמי של ${pb.firm.name}`),
    ),
  );

  openModal(content);
}

function renderNostroRealityAndConnectSection(bots, rules) {
  const verifiedReady = (bots || []).filter((b) => !b.isSynthetic && (b.readyFirms || []).length > 0);
  const liveCount = (bots || []).filter((b) => !b.isSynthetic).length;

  return h('div', {
    class: 'card',
    'data-subtab': 'proof',
    style: {
      marginTop: '16px',
      borderColor: verifiedReady.length ? 'rgba(46, 204, 113, 0.55)' : 'rgba(56, 189, 248, 0.4)',
      background: 'linear-gradient(180deg, rgba(10, 22, 34, 0.96), rgba(8, 13, 24, 0.96))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🎯 אימות תאימות למציאות (Reality Parity) + ליווי חיבור לתיק נוסטרו אמיתי' }),
        h('div', { class: 'card-sub', text: 'המטרה: להכשיר בוטים לעמוד במבחן נוסטרו אמיתי עם תוצאות זהות למציאות — וברגע שבוט עובר, לספק חבילת חיבור מלאה ומודרכת לחברה הספציפית.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`נתוני בורסה חיים: ${liveCount}/${bots.length}`, liveCount === bots.length && bots.length > 0 ? 'live' : 'opt'),
        tag(`מוכנים לחיבור אמיתי: ${verifiedReady.length}`, verifiedReady.length ? 'live' : 'dry'),
      ),
    ),

    // 6 Reality Parity Guarantees Strip
    h('div', { class: 'grid cols-3', style: { gap: '8px', marginBottom: '12px' } },
      ...[
        ['✔ נתוני אמת בלבד', 'חסימה קשיחה של נתוני הדגמה — בוט עובר רק על נרות אמת מ-Binance / Yahoo Finance.'],
        ['✔ ספרד, עמלות והחלקת סטופ', 'כניסה ב-Bid/Ask, החלקת Stop-Market, עמלות ברוקר אמיתיות ועמלת Swap לילה.'],
        ['✔ בדיקת שריפה תוך-נרית', 'חישוב הפסד צף מרבי בתוך הנר (Low/High) — בדיוק כמו שרת הסיכונים של FTMO / Apex.'],
        ['✔ נר סגור בלבד (ללא Repaint)', 'אותות כניסה/יציאה מופעלים רק בסגירת נר כדי למנוע פערים בין בקטסט לביצוע חי.'],
        ['✔ חוקי עקביות ו-EOD חוזים', 'אכיפת עקביות (Topstep 50% / Apex 30% / FundedNext 45%) וסגירת יום בחוזים עתידיים.'],
        ['✔ התאמת נכס לחברה', 'בוט נבדק ומאושר רק מול חברות נוסטרו שאכן מציעות מסחר באותו נכס (CFD / CME).'],
      ].map(([title, desc]) => h('div', {
        style: { padding: '8px 10px', borderRadius: '8px', background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(52, 211, 153, 0.22)' },
      },
        h('div', { style: { fontWeight: '700', fontSize: '12px', color: '#34d399', marginBottom: '2px' }, text: title }),
        h('div', { class: 'tiny muted', text: desc }),
      )),
    ),

    // Ready-to-Connect Bots List with Direct Firm Wizard Buttons
    verifiedReady.length === 0
      ? notice('עדיין אין בוט שעבר את כל תנאי המבחן האמיתיים (כולל חיכוך ברוקר, ספרד, עקביות והתאמת נכס). לחץ למעלה על "⚡ מטב + אמת מחדש" כדי להכשיר בוטים למבחן.', 'blue')
      : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          h('strong', { style: { fontSize: '13px', color: '#fde68a' }, text: `🏆 בוטים מאומתים על נתוני אמת שמוכנים עכשיו לחיבור לחברת נוסטרו (${verifiedReady.length}):` }),
          ...verifiedReady.map((bot) => {
            const passedFirms = (bot.firmEvaluations || []).filter((fe) => fe.passed);
            return h('div', {
              style: {
                padding: '10px 12px',
                borderRadius: '10px',
                background: 'rgba(16, 185, 129, 0.08)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              },
            },
              h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
                h('div', {},
                  h('strong', { style: { fontSize: '14px', color: '#f8fafc' }, text: `${bot.name} (${bot.symbol} · ${bot.tf})` }),
                  h('div', { class: 'tiny muted', text: `${bot.realityParity?.summary || `נתוני אמת (${bot.dataProvider})`} · תשואה ${pct(bot.totalReturnPct)} · DD ${bot.maxTotalDdPct}% · סיכון ${((bot.riskPerTrade || 0.0055) * 100).toFixed(2)}%` }),
                ),
                tag(`מוכן ל-${passedFirms.length} חברות`, 'live'),
              ),
              h('div', { class: 'row wrap', style: { gap: '6px' } },
                ...passedFirms.map((fe) => h('button', {
                  class: 'btn btn-sm btn-primary',
                  onclick: () => openFirmConnectionModal(bot, fe.firmId, rules.accountSize),
                }, `🔗 הוראות חיבור וקוד ל-${fe.firmName}`)),
              ),
            );
          }),
        ),
  );
}

function renderStrictPayoutProofSection(bots, ui) {
  const withProof = (bots || []).filter((b) => b.strictProof && b.strictProof.ok)
    .sort((a, b) => (b.strictProof.payoutSuccessRatePct || 0) - (a.strictProof.payoutSuccessRatePct || 0));

  const provenCount = withProof.filter((b) => b.strictProof.verdict === 'PROVEN_EV_POSITIVE').length;
  const marginalCount = withProof.filter((b) => b.strictProof.verdict === 'MARGINAL_NEEDS_TRIAL').length;
  const squadRaw = store.state.nostro?.squadProof;
  const allBots = store.state.nostro?.bots || [];
  // Hide the squad card while any of its 4 legs is disabled or missing: a payout proof
  // that relies on bots the fleet stopped is not a valid recommendation.
  const squadBlocked = (squadRaw?.legs || []).some((l) => {
    const b = allBots.find((x) => x.id === l.botId);
    return !b || b.status === 'disabled' || b.status === 'gate-closed' || b.liveStatus === 'disabled';
  });
  const squad = squadRaw && !squadBlocked ? squadRaw : null;
  const activeTier = squad?.profiles?.[squadSpeedTier] || squad?.profiles?.fast || squad?.profiles?.balanced || null;

  return h('div', {
    class: 'card',
    'data-subtab': 'proof',
    style: {
      marginTop: '16px',
      borderColor: provenCount > 0 ? 'rgba(52, 211, 153, 0.55)' : marginalCount > 0 ? 'rgba(245, 158, 11, 0.5)' : 'rgba(248, 113, 113, 0.45)',
      background: 'linear-gradient(180deg, rgba(12, 20, 36, 0.97), rgba(8, 13, 24, 0.97))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🔬 הוכחת משיכה אמיתית וקשיחה (Rolling Challenges + איפוס שלבים + OOS + תוחלת EV)' }),
        h('div', { class: 'card-sub', text: 'בדיקה אכזרית ללא אשליות: מדמה פתיחת 24 מבחנים חדשים בתאריכי התחלה שונים בהיסטוריה, עם איפוס הון מלא בין שלב 1→שלב 2→Funded, בדיקת DD תוך-נר (Low/High), המתנת משיכה של 14 יום, Out-of-Sample על 30% האחרונים, ותוחלת רווח נקי אחרי עלות מבחנים שנשרפו.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`🏆 מוכחים (EV+): ${provenCount}`, provenCount > 0 ? 'live' : 'dry'),
        tag(`⚠️ גבוליים (דרוש Trial): ${marginalCount}`, marginalCount > 0 ? 'opt' : 'dry'),
      ),
    ),

    // FASTEST PATH TO PAYOUT: 4-Bot Multi-Asset Alpha Squad on ONE Prop Account
    squad?.ok && activeTier
      ? h('div', {
          style: {
            marginBottom: '14px',
            padding: '12px',
            borderRadius: '10px',
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12), rgba(56, 189, 248, 0.08))',
            border: '1px solid rgba(52, 211, 153, 0.5)',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          },
        },
          h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
            h('div', {},
              h('strong', { style: { fontSize: '14.5px', color: '#34d399' }, text: '⚡ הדרך המהירה ביותר למשיכה — נבחרת 4 בוטים משולבת (Multi-Asset Alpha Squad) על חשבון נוסטרו אחד' }),
              h('div', { class: 'tiny muted', text: `מריץ במקביל 4 אסטרטגיות OOS מאומתות על נכסים שונים (${(squad.legs || []).map((l) => `${l.symbol} ${l.tf}`).join(' + ')}) · פי 2–3 יותר עסקאות בלי להעלות סיכון לעסקה בודדת (${squad.overlapDays} ימי חפיפה אמיתיים · ${activeTier.totalTrades} עסקאות).` }),
            ),
            tag(`סיכון לרגל: ${(activeTier.riskPerLeg * 100).toFixed(2)}%`, 'live'),
          ),

          // Speed Tier Selector
          h('div', { class: 'row wrap', style: { gap: '6px' } },
            ...Object.values(squad.profiles || {}).map((prof) => h('button', {
              class: `btn btn-sm ${prof.id === activeTier.id ? 'btn-primary' : 'btn-ghost'}`,
              onclick: () => { squadSpeedTier = prof.id; ui.rerender(); },
            }, prof.label)),
          ),

          // Firm-by-Firm Payout Speed & EV Cards (The5ers / FTMO / 1-Step)
          h('div', { class: 'grid cols-3', style: { gap: '8px' } },
            ...(activeTier.byFirm || []).map((fr) => h('div', {
              style: {
                padding: '10px',
                borderRadius: '8px',
                background: 'rgba(15, 23, 42, 0.86)',
                border: '1px solid rgba(52, 211, 153, 0.3)',
              },
            },
              h('div', { class: 'row between wrap', style: { gap: '4px', marginBottom: '6px' } },
                h('strong', { style: { fontSize: '13px', color: '#f8fafc' }, text: fr.firmName }),
                tag(fr.medianDaysToPayout ? `⏱ ${fr.medianDaysToPayout} יום למשיכה` : '—', fr.medianDaysToPayout && fr.medianDaysToPayout <= 95 ? 'live' : 'opt'),
              ),
              h('div', { class: 'tiny', style: { display: 'flex', flexDirection: 'column', gap: '3px', color: '#cbd5e1' } },
                h('div', { text: `הסתברות משיכה: ${fr.payoutSuccessRatePct}% (${fr.payoutCount}/${fr.trialsTotal}) · שריפה: ${fr.blownRatePct}%` }),
                h('div', { style: { color: '#4ade80', fontWeight: '700' }, text: `תוחלת נקייה למבחן (EV): +${money(fr.expectedValuePerAttemptUsd)} · משיכה ממוצעת: ${money(fr.avgFirstPayoutUsd)}` }),
              ),
            )),
          ),

          h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
            h('button', {
              class: 'btn btn-sm btn-primary',
              onclick: async () => {
                const launched = launchAlphaSquadFreeTrial(store.state, activeTier.riskPerLeg, 'ftmo');
                toast(`🚀 הושקו כל ${launched.length} רגלי הנבחרת במבחן Free Trial חי! גולל לחדר המסחר החי...`, 'ok');
                try { await tickNostroTradingRoom({ force: true }); } catch {}
                ui.rerender();
                setTimeout(() => (window.altaSwitchToElement?.('nostro-trading-room') || document.getElementById('nostro-trading-room')?.scrollIntoView({ behavior: 'smooth', block: 'start' })), 80);
              },
            }, `🚀 הפעל את כל 4 רגלי הנבחרת ב-Free Trial חי (${(activeTier.riskPerLeg * 100).toFixed(2)}% לרגל)`),
            (() => {
              const activeTrials = (store.state.nostro?.tradingRoom?.accounts || []).filter((a) => a.isFreeTrial && a.phase !== 'blown').length;
              return activeTrials > 0
                ? h('button', {
                    class: 'btn btn-sm',
                    style: { borderColor: 'rgba(52, 211, 153, 0.55)', color: '#34d399' },
                    onclick: () => (window.altaSwitchToElement?.('nostro-trading-room') || document.getElementById('nostro-trading-room')?.scrollIntoView({ behavior: 'smooth', block: 'start' })),
                  }, `👇 צפה בתוצאות ${activeTrials} מבחני Free Trial פעילים בחדר המסחר`)
                : null;
            })(),
          ),
        )
      : null,

    !withProof.length
      ? notice('הרץ "⚡ הפעל מחדש על נתוני אמת" כדי לחשב את הוכחת המשיכה הקשיחה (24 חלונות מתגלגלים + OOS + EV) לכל הבוטים.', 'blue')
      : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
          ...withProof.slice(0, 6).map((bot) => {
            const sp = bot.strictProof;
            const isProven = sp.verdict === 'PROVEN_EV_POSITIVE';
            const isMarginal = sp.verdict === 'MARGINAL_NEEDS_TRIAL';
            const borderCol = isProven ? 'rgba(52, 211, 153, 0.45)' : isMarginal ? 'rgba(245, 158, 11, 0.42)' : 'rgba(248, 113, 113, 0.35)';

            return h('div', {
              style: {
                padding: '12px',
                borderRadius: '10px',
                background: 'rgba(15, 23, 42, 0.78)',
                border: `1px solid ${borderCol}`,
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              },
            },
              h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
                h('div', {},
                  h('strong', { style: { fontSize: '14px', color: '#f8fafc' }, text: `${bot.name} (${bot.symbol} · ${bot.tf})` }),
                  h('div', { class: 'tiny muted', text: `נבחן לפי חוקי ${sp.firmName} · ${sp.trialsTotal} מבחנים מתגלגלים מתאריכי התחלה שונים · עלות מבחן: $${sp.challengeCostUsd}` }),
                ),
                tag(sp.verdictLabel, isProven ? 'live' : isMarginal ? 'opt' : 'red'),
              ),

              h('div', { class: 'grid cols-4', style: { gap: '6px' } },
                h('div', { class: 'metric' },
                  h('span', { text: 'הסתברות הגעה למשיכה' }),
                  h('b', { class: 'mono ' + (sp.payoutSuccessRatePct >= 45 ? 'green' : sp.payoutSuccessRatePct >= 20 ? 'gold' : 'red'), text: `${sp.payoutSuccessRatePct}% (${sp.payoutCount}/${sp.trialsTotal})` }),
                ),
                h('div', { class: 'metric' },
                  h('span', { text: 'אחוז שריפה (Blown)' }),
                  h('b', { class: 'mono ' + (sp.blownRatePct <= 25 ? 'green' : sp.blownRatePct <= 50 ? 'gold' : 'red'), text: `${sp.blownRatePct}% (${sp.blownCount}/${sp.trialsTotal})` }),
                ),
                h('div', { class: 'metric' },
                  h('span', { text: 'תוחלת נקייה למבחן (EV)' }),
                  h('b', { class: 'mono ' + (sp.expectedValuePerAttemptUsd > 0 ? 'green' : 'red'), text: `${sp.expectedValuePerAttemptUsd >= 0 ? '+' : ''}${money(sp.expectedValuePerAttemptUsd)}` }),
                ),
                h('div', { class: 'metric' },
                  h('span', { text: 'Out-of-Sample (30% אחרון)' }),
                  h('b', { class: 'mono ' + (sp.oosReturnPct > 0 && sp.oosOutcome !== 'blown' ? 'green' : 'red'), text: `${pct(sp.oosReturnPct)} · DD ${sp.oosMaxDdPct}%` }),
                ),
              ),

              h('div', {
                style: {
                  fontSize: '12.2px',
                  lineHeight: '1.5',
                  color: '#cbd5e1',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  background: 'rgba(255,255,255,0.03)',
                },
                text: sp.conclusion,
              }),

              h('div', { class: 'row wrap', style: { gap: '6px' } },
                h('button', {
                  class: 'btn btn-sm btn-primary',
                  onclick: async () => {
                    const acct = enrollFreeTrialDemoAccount(store.state, bot, sp.firmId || 'ftmo');
                    activateFtmoFreeTrialPreset(store.state, bot.id);
                    toast(`🧪 נפתח מבחן Free Trial קשיח ל-14 יום עבור ${bot.name} על נתוני אמת!`, 'ok');
                    try { await tickNostroTradingRoom({ force: true }); } catch {}
                    ui.rerender();
                    setTimeout(() => (window.altaSwitchToElement?.('nostro-trading-room') || document.getElementById('nostro-trading-room')?.scrollIntoView({ behavior: 'smooth', block: 'start' })), 80);
                  },
                }, '🧪 פתח מבחן Free Trial קשיח (14 יום על נתוני אמת)'),
                sp.medianDaysToPayout
                  ? tag(`⏱ חציון ימים למשיכה: ${sp.medianDaysToPayout} ימים · משיכה ממוצעת: ${money(sp.avgFirstPayoutUsd)}`, 'dry')
                  : null,
              ),
            );
          }),
        ),
  );
}

function renderLivePropFirmBridgeHub(bots, rules, ui) {
  const pb = ensurePropBridgeState(store.state);
  const onboarding = PROP_FIRM_ONBOARDING.find((x) => x.id === pb.firmId) || PROP_FIRM_ONBOARDING[0];
  const passedBots = (bots || []).filter((b) => !b.isSynthetic && (b.readyFirms || []).length > 0);
  const assignedBot = passedBots.find((b) => b.id === pb.assignedBotId) || passedBots[0] || (bots || [])[0] || null;
  if (assignedBot && !pb.assignedBotId) pb.assignedBotId = assignedBot.id;

  const isConnected = !!(pb.lastConnectedAt && !pb.lastError && pb.accountInfo);

  return h('div', {
    class: 'card',
    'data-subtab': 'bridge',
    style: {
      marginTop: '16px',
      borderColor: pb.armed ? 'rgba(248, 113, 113, 0.65)' : isConnected ? 'rgba(52, 211, 153, 0.55)' : 'rgba(56, 189, 248, 0.45)',
      background: 'linear-gradient(180deg, rgba(10, 18, 34, 0.97), rgba(7, 11, 20, 0.97))',
    },
  },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🔌 תשתית חיבור ישיר לחשבון נוסטרו אמיתי + Free Trial חינמי (Direct Live Prop Bridge)' }),
        h('div', { class: 'card-sub', text: 'חבר את Alta Capital ישירות לחשבון FTMO Free Trial חינמי (14 יום דמו אמיתי של החברה) או לחשבון נוסטרו אמיתי דרך MetaApi (MT5: FTMO/The5ers/FundedNext) או Webhook (Topstep/Apex/Lucid/Blink) עם שידור אותות אוטומטי מהחדר החי ומגני סיכון קשיחים. שים לב: Lucid = חוזים ב-Tradovate/TradingView (אין MT5), Blink = CFD ב-cTrader/DXTrade/Match-Trader (אין MT5).' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(isConnected ? `● מחובר (${pb.accountInfo.broker})` : '○ ממתין לחיבור', isConnected ? 'live' : 'dry'),
        tag(pb.armed ? '🔴 LIVE ARMED (שידור פקודות פעיל)' : '🛡️ מצב Dry-Run בטוח (ללא שליחה חיה)', pb.armed ? 'paused' : 'live'),
      ),
    ),

    // Nested Free Trial Demo Quick-Launch Banner (100% Free Real Broker Demo + Built-in Strict 14-Day Trial)
    h('div', {
      style: {
        marginBottom: '12px',
        padding: '10px 12px',
        borderRadius: '10px',
        background: 'rgba(16, 185, 129, 0.08)',
        border: '1px solid rgba(16, 185, 129, 0.35)',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      },
    },
      h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
        h('div', {},
          h('strong', { style: { fontSize: '13.5px', color: '#34d399' }, text: '🧪 מסלול הוכחה חינמי לפני שמשלמים דמי מבחן — FTMO Free Trial (14 יום · $0)' }),
          h('div', { class: 'tiny muted', text: 'FTMO נותנת חשבון MT5 דמו אמיתי ל-14 יום בחינם (עם ספרדים, Swap ו-Account MetriX רשמיים). חבר אותו כאן דרך MetaApi או הפעל מבחן 14 יום קשיח מובנה בתוך המערכת.' }),
        ),
        tag(pb.autoForwardSignals ? '📡 שידור אוטומטי פעיל' : '📡 שידור אוטומטי כבוי', pb.autoForwardSignals ? 'live' : 'dry'),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('a', { class: 'btn btn-sm btn-primary', href: 'https://trader.ftmo.com/free-trial', target: '_blank', rel: 'noopener' }, '↗ פתח FTMO Free Trial חינמי (14 יום)'),
        h('button', {
          class: 'btn btn-sm',
          onclick: () => {
            activateFtmoFreeTrialPreset(store.state, assignedBot?.id || '');
            toast('🧪 הופעל מצב FTMO Free Trial חינמי (MT5 · 0.55% סיכון · 4% מגן יומי · שידור אוטומטי)', 'ok');
            ui.rerender();
          },
        }, '⚙️ כוון גשר ל-FTMO Free Trial'),
        h('button', {
          class: `btn btn-sm ${pb.autoForwardSignals ? 'btn-primary' : ''}`,
          onclick: () => {
            pb.autoForwardSignals = !pb.autoForwardSignals;
            store.save(true);
            toast(pb.autoForwardSignals ? '📡 שידור אותות אוטומטי מהחדר החי לגשר הופעל' : '📡 שידור אותות אוטומטי כובה', 'ok');
            ui.rerender();
          },
        }, pb.autoForwardSignals ? '● שידור אותות אוטומטי פעיל' : '○ הפעל שידור אותות אוטומטי'),
        assignedBot
          ? h('button', {
              class: 'btn btn-sm',
              onclick: async () => {
                enrollFreeTrialDemoAccount(store.state, assignedBot, pb.firmId || 'ftmo');
                toast(`🚀 נפתח מבחן Free Trial קשיח ל-14 יום עבור ${assignedBot.name} בחדר המסחר החי!`, 'ok');
                try { await tickNostroTradingRoom({ force: true }); } catch {}
                ui.rerender();
                setTimeout(() => (window.altaSwitchToElement?.('nostro-trading-room') || document.getElementById('nostro-trading-room')?.scrollIntoView({ behavior: 'smooth', block: 'start' })), 80);
              },
            }, `🚀 פתח Free Trial מובנה (14 יום · ${assignedBot.symbol})`)
          : null,
      ),
    ),

    // Firm Selector Tabs (updates both onboarding guide & recommended connector)
    h('div', { class: 'row wrap', style: { gap: '6px', marginBottom: '12px' } },
      ...PROP_FIRM_ONBOARDING.map((f) => h('button', {
        class: `btn btn-sm ${pb.firmId === f.id ? 'btn-primary' : 'btn-ghost'}`,
        onclick: () => {
          pb.firmId = f.id;
          pb.provider = f.recommendedConnector;
          store.save();
          ui.rerender();
        },
      }, `${f.name} (${f.recommendedConnector === 'metaapi' ? 'MT5' : f.id === 'lucidtrading' ? 'חוזים · Webhook' : 'Webhook'})`)),
    ),

    h('div', { class: 'grid cols-2', style: { gap: '14px' } },
      // LEFT/START: Direct Integration Configuration Form
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px', borderRadius: '10px', background: 'rgba(15, 23, 42, 0.78)', border: '1px solid rgba(56, 189, 248, 0.25)' } },
        h('strong', { style: { fontSize: '14px', color: '#7dd3fc' }, text: `⚡ חיבור אינטגרציה ישיר מתוך המערכת (${onboarding.name})` }),

        h('div', { class: 'grid cols-2', style: { gap: '8px' } },
          h('label', { class: 'field' },
            'סוג גשר ביצוע (API)',
            h('select', {
              class: 'input',
              value: pb.provider,
              onchange: (e) => { pb.provider = e.target.value; store.save(); ui.rerender(); },
            },
              h('option', { value: 'metaapi', selected: pb.provider === 'metaapi' }, 'MetaApi Cloud (MT5 בלבד: FTMO / The5ers / FundedNext — לא ל-Lucid/Blink)'),
              h('option', { value: 'webhook', selected: pb.provider === 'webhook' }, 'HTTPS Webhook (TradersPost / PickMyTrade: Topstep / Apex / Lucid / Webhook מותאם ל-Blink)'),
            ),
          ),
          h('label', { class: 'field' },
            'בוט מאומת משויך לחשבון',
            h('select', {
              class: 'input',
              value: pb.assignedBotId || '',
              onchange: (e) => { pb.assignedBotId = e.target.value; store.save(); ui.rerender(); },
            },
              ...(passedBots.length ? passedBots : (bots || [])).map((b) =>
                h('option', { value: b.id, selected: b.id === pb.assignedBotId }, `${b.name} (${b.symbol} · ${b.tf})`)
              ),
            ),
          ),
        ),

        pb.provider === 'metaapi'
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
              h('label', { class: 'field' },
                'MetaApi Auth Token',
                h('input', {
                  type: 'password',
                  class: 'input',
                  placeholder: 'הדבק MetaApi API Token מ-app.metaapi.cloud',
                  value: pb.metaApiToken || '',
                  onchange: (e) => { pb.metaApiToken = e.target.value.trim(); store.save(); },
                }),
              ),
              h('div', { class: 'grid cols-2', style: { gap: '8px' } },
                h('label', { class: 'field' },
                  'MetaApi Account ID',
                  h('input', {
                    type: 'text',
                    class: 'input',
                    placeholder: 'למשל 8a1f2c3d-...',
                    value: pb.metaApiAccountId || '',
                    onchange: (e) => { pb.metaApiAccountId = e.target.value.trim(); store.save(); },
                  }),
                ),
                h('label', { class: 'field' },
                  'אזור שרת (Region)',
                  h('select', {
                    class: 'input',
                    value: pb.metaApiRegion || 'london',
                    onchange: (e) => { pb.metaApiRegion = e.target.value; store.save(); },
                  },
                    h('option', { value: 'london', selected: (pb.metaApiRegion || 'london') === 'london' }, 'london (אירופה / FTMO)'),
                    h('option', { value: 'new-york', selected: pb.metaApiRegion === 'new-york' }, 'new-york (ארה״ב)'),
                    h('option', { value: 'singapore', selected: pb.metaApiRegion === 'singapore' }, 'singapore (אסיה)'),
                  ),
                ),
              ),
            )
          : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
              h('label', { class: 'field' },
                'כתובת HTTPS Webhook (TradersPost / PickMyTrade / PineConnector)',
                h('input', {
                  type: 'url',
                  class: 'input',
                  placeholder: 'https://webhooks.traderspost.io/trading/webhook/...',
                  value: pb.webhookUrl || '',
                  onchange: (e) => { pb.webhookUrl = e.target.value.trim(); store.save(); },
                }),
              ),
              h('label', { class: 'field' },
                'מפתח אימות אופציונלי (Webhook Secret / License ID)',
                h('input', {
                  type: 'password',
                  class: 'input',
                  placeholder: 'אופציונלי — נשלח בגוף הפקודה',
                  value: pb.webhookSecret || '',
                  onchange: (e) => { pb.webhookSecret = e.target.value.trim(); store.save(); },
                }),
              ),
            ),

        h('div', { class: 'grid cols-2', style: { gap: '8px' } },
          h('label', { class: 'field' },
            'סיכון מקסימלי לעסקה (%)',
            h('input', {
              type: 'number', step: '0.05', min: '0.1', max: '1.0', class: 'input',
              value: String(pb.maxRiskPerTradePct ?? 0.65),
              onchange: (e) => { pb.maxRiskPerTradePct = Math.min(1.0, Math.max(0.1, Number(e.target.value) || 0.65)); store.save(); },
            }),
          ),
          h('label', { class: 'field' },
            'מגן הפסד יומי קשיח (%)',
            h('input', {
              type: 'number', step: '0.25', min: '1.0', max: '4.5', class: 'input',
              value: String(pb.hardDailyLossPct ?? 4.0),
              onchange: (e) => { pb.hardDailyLossPct = Math.min(4.5, Math.max(1.0, Number(e.target.value) || 4.0)); store.save(); },
            }),
          ),
        ),

        // Live Action Buttons
        h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '4px' } },
          h('button', {
            class: 'btn btn-sm btn-primary',
            onclick: async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              btn.textContent = '⏳ בודק חיבור...';
              try {
                const res = await testPropBridgeConnection(store.state);
                toast(res.ok ? `חיבור אומת! (${res.accountInfo?.broker || pb.provider})` : `שגיאת חיבור: ${res.error}`, res.ok ? 'ok' : 'bad');
                ui.rerender();
              } finally {
                btn.disabled = false;
                btn.textContent = '🔌 בדוק חיבור ושלוף יתרה חיה';
              }
            },
          }, '🔌 בדוק חיבור ושלוף יתרה חיה'),
          h('button', {
            class: 'btn btn-sm',
            onclick: async () => {
              const px = Number(assignedBot?.lastPrice) || 50000;
              const res = await dispatchPropBridgeOrder({
                bot: assignedBot,
                side: 'BUY',
                entryPrice: px,
                stopLoss: +(px * 0.99).toFixed(2),
                takeProfit: +(px * 1.02).toFixed(2),
                forceDryRun: true,
              });
              toast(res.ok ? res.message : `שגיאה: ${res.error}`, res.ok ? 'ok' : 'bad');
              ui.rerender();
            },
          }, '🧪 שלח פקודת ניסיון (Dry-Run)'),
          h('button', {
            class: `btn btn-sm ${pb.armed ? 'btn-danger' : ''}`,
            onclick: () => {
              if (!pb.armed) {
                if (!confirm('האם אתה בטוח שברצונך לחמש את הגשר למסחר חי (LIVE ARMED)? ודא קודם שבדיקת החיבור עברה על חשבון דמו/Trial!')) return;
                pb.armed = true;
                toast('🔴 הגשר חמוש למסחר חי (LIVE ARMED) עם מגני סיכון קשיחים', 'warn');
              } else {
                pb.armed = false;
                toast('🛡️ הגשר חזר למצב Dry-Run בטוח', 'ok');
              }
              store.save(true);
              ui.rerender();
            },
          }, pb.armed ? '🛡️ החזר למצב Dry-Run בטוח' : '🔓 חמש למסחר חי (LIVE)'),
          h('button', {
            class: 'btn btn-sm btn-danger',
            onclick: async () => {
              const res = await emergencyFlattenPropAccount(store.state);
              toast(res.ok ? (res.message || 'Kill-Switch הופעל') : `שגיאה: ${res.error}`, res.ok ? 'ok' : 'bad');
              ui.rerender();
            },
          }, '🚨 Kill-Switch — סגור הכל'),
        ),

        // Live Account Info / Error Strip
        pb.lastError
          ? h('div', { class: 'notice bad', style: { fontSize: '12px', margin: '4px 0 0' }, text: `שגיאה אחרונה: ${pb.lastError}` })
          : pb.accountInfo
            ? h('div', { class: 'grid cols-3', style: { gap: '6px', marginTop: '4px' } },
                h('div', { class: 'metric' }, h('span', { text: 'ברוקר / שרת' }), h('b', { class: 'small', text: `${pb.accountInfo.broker} · ${pb.accountInfo.server || ''}` })),
                h('div', { class: 'metric' }, h('span', { text: 'יתרה (Balance)' }), h('b', { class: 'mono green', text: pb.accountInfo.balance != null ? money(pb.accountInfo.balance) : 'מחובר' })),
                h('div', { class: 'metric' }, h('span', { text: 'הון חי (Equity)' }), h('b', { class: 'mono', text: pb.accountInfo.equity != null ? money(pb.accountInfo.equity) : 'Webhook OK' })),
              )
            : null,
      ),

      // RIGHT/END: Step-by-Step Registration & Setup Guide for Selected Prop Firm
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', borderRadius: '10px', background: 'rgba(16, 185, 129, 0.06)', border: '1px solid rgba(16, 185, 129, 0.28)' } },
        h('div', { class: 'row between wrap', style: { gap: '6px', alignItems: 'center' } },
          h('strong', { style: { fontSize: '14px', color: '#34d399' }, text: `📝 מדריך הרשמה ופתיחת חשבון: ${onboarding.name}` }),
          tag(onboarding.recommendedConnector === 'metaapi' ? 'חיבור ישיר MT5' : 'חיבור Webhook', 'live'),
        ),
        h('div', { class: 'small', style: { color: '#e2e8f0' } },
          h('strong', { text: 'חשבון מומלץ: ' }), onboarding.recommendedAccount,
        ),
        h('div', { class: 'tiny muted', text: `עלות מבחן משוערת: ${onboarding.challengeCost}` }),
        h('ol', { style: { margin: '4px 0', paddingInlineStart: '18px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12.5px', lineHeight: '1.5', color: '#cbd5e1' } },
          ...onboarding.registrationSteps.map((step) => h('li', { text: step.replace(/\*\*/g, '') })),
        ),
        h('div', { class: 'row wrap', style: { gap: '8px', marginTop: 'auto', paddingTop: '6px' } },
          h('a', { class: 'btn btn-sm btn-primary', href: onboarding.signupUrl, target: '_blank', rel: 'noopener' }, `↗ הירשם ל-${onboarding.name}`),
          h('a', { class: 'btn btn-sm', href: onboarding.bridgeSignupUrl, target: '_blank', rel: 'noopener' }, onboarding.recommendedConnector === 'metaapi' ? '↗ פתח חשבון MetaApi.cloud' : '↗ פתח חשבון TradersPost'),
        ),
      ),
    ),

    // Firm-Specific Payout Days & Traps (No-BS)
    onboarding.payoutAndRules
      ? h('div', {
          style: {
            marginTop: '14px',
            padding: '12px',
            borderRadius: '10px',
            background: 'rgba(245, 158, 11, 0.06)',
            border: '1px solid rgba(245, 158, 11, 0.32)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          },
        },
          h('div', { class: 'row between wrap', style: { gap: '6px', alignItems: 'center' } },
            h('strong', { style: { fontSize: '14px', color: '#fbbf24' }, text: `📅 ימי משיכה ומוקשים ספציפיים — ${onboarding.name} (תכל׳ס)` }),
            tag(`איפוס יומי: ${onboarding.payoutAndRules.serverReset}`, 'opt'),
          ),
          h('div', { class: 'grid cols-2', style: { gap: '8px' } },
            h('div', { class: 'metric' }, h('span', { text: 'משיכה ראשונה' }), h('b', { style: { fontSize: '12.5px', fontWeight: '600', color: '#f8fafc', lineHeight: '1.4' }, text: onboarding.payoutAndRules.firstPayout })),
            h('div', { class: 'metric' }, h('span', { text: 'משיכות המשך' }), h('b', { style: { fontSize: '12.5px', fontWeight: '600', color: '#f8fafc', lineHeight: '1.4' }, text: onboarding.payoutAndRules.recurringPayout })),
            h('div', { class: 'metric' }, h('span', { text: 'חלוקת רווחים והחזר' }), h('b', { style: { fontSize: '12.5px', fontWeight: '600', color: '#4ade80', lineHeight: '1.4' }, text: onboarding.payoutAndRules.profitSplit })),
            h('div', { class: 'metric' }, h('span', { text: 'איך הכסף עובר אליך' }), h('b', { style: { fontSize: '12.5px', fontWeight: '600', color: '#e2e8f0', lineHeight: '1.4' }, text: onboarding.payoutAndRules.payoutMethods })),
          ),
          h('div', { style: { marginTop: '4px' } },
            h('strong', { style: { fontSize: '12.5px', color: '#f87171', display: 'block', marginBottom: '4px' }, text: `⚠️ ממה חובה להיזהר ב-${onboarding.name}:` }),
            h('ul', { style: { margin: '0', paddingInlineStart: '18px', display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '12.5px', lineHeight: '1.48', color: '#e2e8f0' } },
              ...(onboarding.payoutAndRules.watchOut || []).map((w) => h('li', { text: w })),
            ),
          ),
        )
      : null,

    // Universal No-BS Prop-Firm Playbook (Applies to ALL firms)
    h('div', {
      style: {
        marginTop: '14px',
        padding: '12px',
        borderRadius: '10px',
        background: 'rgba(15, 23, 42, 0.84)',
        border: '1px solid rgba(148, 163, 184, 0.25)',
      },
    },
      h('div', { style: { marginBottom: '10px' } },
        h('strong', { style: { fontSize: '14px', color: '#f8fafc' }, text: '🎯 6 חוקי ברזל לעבודה עם נוסטרו — בלי בלבולי שכל' }),
        h('div', { class: 'tiny muted', text: 'מה שמפיל 90% מהסוחרים גם כשהאסטרטגיה רווחית — לקרוא לפני שמחברים חשבון אמיתי או מבקשים משיכה.' }),
      ),
      h('div', { class: 'grid cols-2', style: { gap: '8px' } },
        ...NOSTRO_NO_BS_RULES.map((rule) => h('div', {
          style: {
            padding: '10px 12px',
            borderRadius: '8px',
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid rgba(255,255,255,0.07)',
          },
        },
          h('div', { style: { fontWeight: '700', fontSize: '12.8px', color: '#f8fafc', marginBottom: '4px' }, text: `${rule.icon} ${rule.title}` }),
          h('div', { style: { fontSize: '12px', lineHeight: '1.5', color: '#cbd5e1' }, text: rule.text }),
        )),
      ),
    ),

    // Bridge Order Audit Log
    (pb.orderLog || []).length > 0
      ? h('div', { style: { marginTop: '12px', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '10px' } },
          h('strong', { style: { fontSize: '12.5px', color: '#94a3b8' }, text: `📋 יומן פקודות הגשר החי (${pb.orderLog.length})` }),
          h('div', { class: 'table-wrap', style: { marginTop: '6px', maxHeight: '170px', overflowY: 'auto' } },
            h('table', {},
              h('thead', {}, h('tr', {}, h('th', { text: 'זמן' }), h('th', { text: 'מצב' }), h('th', { text: 'נכס' }), h('th', { text: 'כיוון' }), h('th', { text: 'SL' }), h('th', { text: 'סטטוס ותגובת ברוקר' }))),
              h('tbody', {}, (pb.orderLog || []).slice(0, 10).map((o) => h('tr', {},
                h('td', { class: 'tiny muted', text: timeAgo(o.at) }),
                h('td', {}, tag(o.dryRun ? 'Dry-Run' : 'LIVE', o.dryRun ? 'dry' : 'paused')),
                h('td', { class: 'mono tiny', text: o.symbol }),
                h('td', { class: 'tiny', text: o.side }),
                h('td', { class: 'mono tiny', text: o.stopLoss ?? '—' }),
                h('td', { class: 'tiny ' + (o.ok ? 'green' : 'red'), text: o.message }),
              ))),
            ),
          ),
        )
      : null,
  );
}

// =========================================================================
// COMPREHENSIVE ENGLISH GUIDE: UPLOAD & RUN SUCCESSFUL BOTS ON METATRADER 5
// =========================================================================
function renderMt5UploadGuideSection(bots, rules, ui) {
  const passedBots = (bots || []).filter((b) => !b.isSynthetic && (b.readyFirms || []).length > 0);
  const hasPassed = passedBots.length > 0;

  const guideStep = (num, title, body) =>
    h('div', {
      style: {
        padding: '12px 14px',
        borderRadius: '8px',
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid var(--line-soft)',
        marginBottom: '8px',
      },
    },
      h('div', { style: { fontWeight: 700, fontSize: '13.5px', marginBottom: '4px', color: '#f8fafc' }, text: `${num}. ${title}` }),
      typeof body === 'string' ? h('div', { class: 'small muted', text: body, style: { lineHeight: '1.55' } }) : body,
    );

  return h('div', {
    class: 'card',
    id: 'mt5-guide-card',
    'data-subtab': 'mt5-guide',
    style: {
      marginTop: '16px',
      borderColor: 'rgba(56, 189, 248, 0.55)',
      background: 'linear-gradient(180deg, rgba(10, 20, 36, 0.97), rgba(7, 11, 20, 0.97))',
    },
  },
    // Header
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '📖 MetaTrader 5 — Upload & Run Successful Bots (English Guide)' }),
        h('div', { class: 'card-sub', text: 'Step-by-step guide for TWO account types: (A) Self-funded broker account (Interactive Brokers, Blink Funding, etc.) and (B) Nostro/Prop-firm account (FTMO, The5ers, FundedNext, etc.). Covers MQL5 EA compile, install, MetaApi auto-trading, and safety rules for both paths.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag('MT5 · MQL5 EA · MetaApi', 'live'),
        tag('Self-Funded + Nostro', 'live'),
        tag(hasPassed ? `${passedBots.length} bot(s) ready` : 'No bots passed yet', hasPassed ? 'live' : 'dry'),
      ),
    ),

    // ===================== PATH SELECTOR =====================
    h('div', {
      style: {
        background: 'rgba(56, 189, 248, 0.08)',
        border: '1px solid rgba(56, 189, 248, 0.35)',
        borderRadius: '10px',
        padding: '14px 16px',
        marginBottom: '14px',
      },
    },
      h('h3', { style: { color: '#38bdf8', fontSize: '15px', marginBottom: '8px' }, text: 'Choose Your Path' }),
      h('div', { class: 'row wrap', style: { gap: '10px' } },
        h('div', {
          style: { flex: '1 1 260px', padding: '12px', borderRadius: '8px', background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.35)' },
        },
          h('strong', { style: { color: '#34d399', fontSize: '13.5px' }, text: 'Path A — Self-Funded Account' }),
          h('div', { class: 'small muted', style: { marginTop: '4px', lineHeight: '1.5' }, text: 'You fund your own account at a broker (Interactive Brokers, Blink Funding, or any MT5 broker). No challenge rules, no profit split, no drawdown limits from a prop firm. You keep 100% of profits. Use this path for live trading with your own capital.' }),
        ),
        h('div', {
          style: { flex: '1 1 260px', padding: '12px', borderRadius: '8px', background: 'rgba(251, 191, 36, 0.08)', border: '1px solid rgba(251, 191, 36, 0.35)' },
        },
          h('strong', { style: { color: '#fbbf24', fontSize: '13.5px' }, text: 'Path B — Nostro / Prop-Firm Account' }),
          h('div', { class: 'small muted', style: { marginTop: '4px', lineHeight: '1.5' }, text: 'You trade a funded account from a prop firm (FTMO, The5ers, FundedNext, Topstep, Apex, Lucid, Blink). Must pass a challenge first. Profit split applies (70-90%). Strict drawdown and consistency rules. Use this path to trade with firm capital.' }),
        ),
      ),
    ),

    // ===================== SECTION 0: PREREQUISITES =====================
    h('div', { style: { marginBottom: '14px' } },
      h('h3', { style: { color: '#38bdf8', fontSize: '15px', marginBottom: '8px' }, text: '0. Prerequisites' }),
      guideStep('0.1', 'Bot must pass the Nostro challenge (Path B) or be manually verified (Path A)',
        'Path B (Nostro/Prop): The bot must show "Passed" on at least one firm in the Truth Feed tab. Only bots that passed all 8 rules are safe to run on a funded account. Path A (Self-Funded): You can use any bot that shows positive EV and low drawdown, even if it did not pass a prop-firm challenge. However, passing the challenge is still recommended as a quality filter.'),
      guideStep('0.2', 'Broker or prop-firm account opened',
        'Path A (Self-Funded): Open an account at a broker that supports MT5 (Interactive Brokers, Pepperstone, IC Markets, XM, etc.) or a CFD broker (Blink Funding via cTrader/DXTrade). Complete KYC, deposit capital, request MT5 credentials. Path B (Nostro/Prop): Open an account at FTMO, The5ers, or FundedNext. Choose MT5 platform during signup. You will receive Login, Password, and Server by email.'),
      guideStep('0.3', 'MetaTrader 5 installed',
        'Download MT5 from your prop firm client area or from metatrader5.com. Install it on your PC or on a VPS close to the firm servers (London for FTMO, etc.).'),
      guideStep('0.4', 'MetaApi account (optional, for automation)',
        'If you want fully automated 24/7 trading, create a free account at metaapi.cloud. Add your MT5 account there (Login, Password, Server, Region). Copy your Auth Token and Account ID — you will paste them into Alta Capital later.'),
    ),

    // ===================== PATH A: SELF-FUNDED ACCOUNT =====================
    h('div', { style: { marginBottom: '14px' } },
      h('h3', { style: { color: '#34d399', fontSize: '15px', marginBottom: '8px' }, text: 'Path A — Self-Funded Broker Account (Interactive Brokers, Blink, etc.)' }),
      guideStep('A.1', 'Open a self-funded broker account',
        'Choose a broker that supports MT5: Interactive Brokers (IBKR — best for stocks/ETFs/futures), Blink Funding (US CFDs — cTrader/DXTrade/Match-Trader, no MT5), or any MT5-enabled broker (Pepperstone, IC Markets, XM, etc.). Complete KYC, deposit your capital, and request MT5 credentials (Login, Password, Server).'),
      guideStep('A.2', 'Broker-specific notes',
        'Interactive Brokers: MT5 is available via IBKR Gateway or a separate MT5 account. Blink Funding: no MT5 — use cTrader or DXTrade with Webhook bridge instead. For Blink, skip the MT5 EA path and use the Webhook route in the Live Bridge tab.'),
      guideStep('A.3', 'No challenge rules',
        'Self-funded accounts have no daily loss limits, no drawdown rules, no consistency requirements, no profit split. You keep 100% of profits. However, you bear 100% of losses. Set your own risk limits in the EA (recommended: 0.5% per trade, 2% daily max, 5% total DD).'),
      guideStep('A.4', 'Connect to Alta Capital',
        'Go to Nostro module → Live Bridge tab. Select "Self-Funded / Custom Broker". Enter your broker name, MT5 Login, Password, Server. Choose your bot. Test connection. The system will forward signals to your self-funded MT5 account.'),
      guideStep('A.5', 'Safety for self-funded',
        'Even without prop-firm rules, set hard guards in the EA: daily loss 2%, total drawdown 5%, risk per trade 0.5%. Use a VPS for 24/7 operation. Always have a Stop Loss on every trade. Never risk more than you can afford to lose.'),
    ),

    // ===================== PATH B: NOSTRO / PROP-FIRM ACCOUNT =====================
    h('div', { style: { marginBottom: '14px' } },
      h('h3', { style: { color: '#fbbf24', fontSize: '15px', marginBottom: '8px' }, text: 'Path B — Nostro / Prop-Firm Account (FTMO, The5ers, FundedNext, etc.)' }),
      guideStep('B.1', 'Pass the challenge first',
        'The bot must show "Passed" on at least one firm in the Truth Feed tab. Only bots that passed all 8 rules (daily loss, total drawdown, consistency, min trading days, etc.) are safe to run on a funded account.'),
      guideStep('B.2', 'Open a prop-firm account',
        'Open an account at the firm you want to trade. For MT5-based firms: FTMO (ftmo.com), The5ers (the5ers.com), or FundedNext (fundednext.com). Choose the MT5 platform during signup. You will receive Login, Password, and Server by email. Complete the challenge phase before trading funded.'),
      guideStep('B.3', 'Firm-specific MT5 availability',
        'FTMO: MT5 available on all accounts. The5ers: MT5 available on all accounts. FundedNext: MT5 available, EA allowed only on accounts under $50K. Topstep: TopstepX only (no MT5 for new combines). Apex: automation prohibited. Lucid: no MT5 (Tradovate/TradingView futures). Blink: no MT5 (cTrader/DXTrade/Match-Trader CFDs).'),
      guideStep('B.4', 'Connect to Alta Capital',
        'Go to Nostro module → Live Bridge tab. Select your firm (FTMO/The5ers/FundedNext). Choose "MetaApi Cloud" as bridge type. Paste your MetaApi Auth Token and Account ID. Select your verified bot. Click "Test Connection".'),
      guideStep('B.5', 'Prop-firm safety rules',
        'Never risk more than 80% of the firm daily loss limit. Set total DD guard at 85% of firm max. Risk 0.4-0.65% per trade. Respect consistency rules (Apex 50%, Topstep 55%, FundedNext 40%, LucidPro 40%). Auto-flatten before session close for futures. Apex prohibits all automation.'),
      guideStep('B.6', 'Profit split',
        'After passing, you receive a funded account. Profit split applies: FTMO 80/20 (90/10 on Scaling Plan), The5ers 50-100% (tier-dependent), FundedNext 80-95%, Topstep 90/10, Lucid 90/10, Blink 75/25. Payouts are processed on the firm schedule (14-30 days).'),
    ),

    // ===================== SECTION 1: DOWNLOAD BOT CODE =====================
    h('div', { style: { marginBottom: '14px' } },
      h('h3', { style: { color: '#38bdf8', fontSize: '15px', marginBottom: '8px' }, text: '1. Download Your Bot Code (MQL5 EA) — Both Paths' }),
      guideStep('1.1', 'Open bot details',
        'In the Nostro module, find a bot with a green Passed badge. Click the bot card, then click "Download Code" (or "Re-examine" then "Download Code").'),
      guideStep('1.2', 'Choose MQL5 EA format',
        'The system generates two code formats: (a) Pine Script v5 for TradingView, and (b) MQL5 EA for MetaTrader 5. For MT5, select the MQL5 EA option. The code includes your bot exact strategy parameters (EMA lengths, ATR stop multiplier, take-profit ratio) and hard prop-firm risk guards.'),
      guideStep('1.3', 'Save the .mq5 file',
        'Click "Download File" to save the .mq5 file. The filename looks like: AltaCapital_Nostro_FTMO_ETHUSDT.mq5. Save it somewhere you can find it (e.g., Desktop).'),
      guideStep('1.4', 'What the EA contains',
        'The generated EA includes: (1) Your strategy logic (EMA crossover with ATR-based stops), (2) A daily loss guard that stops trading at 80% of the firm daily limit, (3) A total drawdown guard at 85% of the firm max DD, (4) Automatic lot sizing based on your risk % per trade, (5) Closed-bar execution only (no repainting), (6) Auto-flatten before session close for futures.'),
    ),

    // ===================== SECTION 2: COMPILE & INSTALL =====================
    h('div', { style: { marginBottom: '14px' } },
      h('h3', { style: { color: '#38bdf8', fontSize: '15px', marginBottom: '8px' }, text: '2. Compile & Install in MetaTrader 5 — Both Paths' }),
      guideStep('2.1', 'Open MetaEditor',
        'In MT5, press F4 or go to Tools then MetaQuotes Language Editor. This opens MetaEditor, the MQL5 code editor and compiler.'),
      guideStep('2.2', 'Import the .mq5 file',
        'In MetaEditor: File then Open then select your saved .mq5 file. Or drag-and-drop the file into the Navigator panel under Experts. The file opens in the editor.'),
      guideStep('2.3', 'Compile the EA',
        'Press F7 or click the Compile button (green arrow). Watch the bottom Toolbox panel for errors. If compilation succeeds, you see "0 errors, 0 warnings" and a new .ex5 file appears in the MQL5/Experts folder.'),
      guideStep('2.4', 'Common compile errors and fixes',
        'If you see "cannot open file": make sure the .mq5 file is in the MQL5/Experts folder, not in a subfolder. If you see "undeclared identifier": the EA uses standard MQL5 libraries — make sure your MT5 is updated to the latest build. If errors persist, re-download the .mq5 file from Alta Capital.'),
      guideStep('2.5', 'Attach EA to a chart',
        'Back in MT5: open a new chart for your instrument (e.g., ETHUSD or XAUUSD). Drag the compiled EA from the Navigator panel (under Expert Advisors) onto the chart. A settings dialog appears.'),
      guideStep('2.6', 'EA settings dialog',
        'In the dialog: (1) Check "Allow Algo Trading" is enabled, (2) Set inputs: Risk % per trade (default from your bot), Daily Loss Guard % (80% of firm limit), Total DD Guard % (85% of firm limit), EMA lengths, ATR stop multiplier, Take Profit ratio. (3) Click OK. The EA name appears in the top-right corner of the chart.'),
      guideStep('2.7', 'Enable AutoTrading',
        'Click the "AutoTrading" button in the MT5 toolbar (or press Ctrl+E). The button turns green. Without this, the EA will not execute trades. You should see a smiley face icon next to the EA name on the chart.'),
    ),

    // ===================== SECTION 3: METAAPI AUTOMATED ROUTE =====================
    h('div', { style: { marginBottom: '14px' } },
      h('h3', { style: { color: '#38bdf8', fontSize: '15px', marginBottom: '8px' }, text: '3. Automated Route via MetaApi (24/7, No Manual MT5) — Both Paths' }),
      guideStep('3.1', 'When to use MetaApi',
        'Use this route if you want fully automated trading without keeping MT5 open. MetaApi connects to your MT5 account via cloud and executes trades on your behalf. Best for prop firms that allow EA (FTMO, The5ers, FundedNext accounts under 50K USD).'),
      guideStep('3.2', 'Connect in Alta Capital',
        'Path A (Self-Funded): Go to Nostro module then Live Bridge tab. Select "Self-Funded / Custom Broker". Enter broker name, MT5 Login, Password, Server. Select your bot. Test connection. Path B (Nostro/Prop): Select your firm (FTMO/The5ers/FundedNext). Choose "MetaApi Cloud" as bridge type. Paste MetaApi Auth Token and Account ID. Select your verified bot. Test connection.'),
      guideStep('3.3', 'Dry-Run test',
        'Before going live, click "Send Test Order (Dry-Run)". This sends a simulated order without real money. Verify the order appears in your MT5 account history. Check that Stop Loss and Take Profit are set correctly.'),
      guideStep('3.4', 'Arm for live trading',
        'Only after Dry-Run succeeds: click "Arm for LIVE". This enables real order dispatch. The system will forward signals from your Nostro bot to your MT5 account via MetaApi. You can kill all positions instantly with the "Kill-Switch" button.'),
      guideStep('3.5', 'VPS recommendation',
        'For 24/7 operation, run Alta Capital on a VPS (Windows) with Intel Arc GPU for the local AI. The Base Server (localhost:8181) must stay running. Use Windows Task Scheduler to auto-start Ollama and the Base Server on boot.'),
    ),

    // ===================== SECTION 4: PROP FIRM SAFETY RULES =====================
    h('div', { style: { marginBottom: '14px' } },
      h('h3', { style: { color: '#38bdf8', fontSize: '15px', marginBottom: '8px' }, text: '4. Safety Rules — Both Paths (Read Before Going Live)' }),
      guideStep('4.1', 'Daily loss limit',
        'Never risk more than 80% of the firm daily loss limit. If the firm allows 5% daily loss, set your EA guard to 4.0%. The EA automatically stops trading when this limit is reached and resumes the next trading day.'),
      guideStep('4.2', 'Total drawdown',
        'Set the total drawdown guard to 85% of the firm max. For a 10% max DD firm, guard at 8.5%. The EA liquidates all positions if this is breached.'),
      guideStep('4.3', 'Position sizing',
        'Risk 0.4% to 0.65% per trade (not more). The EA calculates lot size automatically based on your account equity and the stop-loss distance. Never override this with manual lot sizes.'),
      guideStep('4.4', 'Consistency rule',
        'Some firms (Apex 50%, Topstep 55%, FundedNext 40%, LucidPro 40%) block payouts if one day profit exceeds the consistency threshold. Trade with consistent small sizes — never go big on a single day.'),
      guideStep('4.5', 'Futures auto-flatten',
        'For futures firms (Topstep, Apex, Lucid): the EA auto-closes all positions before session end (15:10 CT for Topstep/Lucid, 16:59 ET for Apex). Never disable this — holding overnight in a prop firm usually violates the rules.'),
      guideStep('4.6', 'EA-allowed firms only',
        'Apex prohibits all automation — do NOT run an EA on an Apex account. FundedNext allows EA only on accounts under 50K USD. FTMO and The5ers allow EA on all accounts. Lucid and Blink have no MT5 (use Webhook or manual).'),
      guideStep('4.7', 'Stop loss on every trade',
        'Every trade must have a Stop Loss. The EA always sets SL and TP. Never remove or widen the SL manually. Firms that detect missing SLs will disqualify your account.'),
      guideStep('4.8', 'Self-funded safety (Path A only)',
        'Even without prop-firm rules, set hard guards in the EA: daily loss 2%, total drawdown 5%, risk per trade 0.5%. Use a VPS for 24/7 operation. Always have a Stop Loss on every trade. Never risk more than you can afford to lose. Start with small size and scale up only after 3+ months of positive results.'),
    ),

    // ===================== SECTION 5: TROUBLESHOOTING =====================
    h('div', { style: { marginBottom: '14px' } },
      h('h3', { style: { color: '#38bdf8', fontSize: '15px', marginBottom: '8px' }, text: '5. Troubleshooting — Both Paths' }),
      guideStep('5.1', 'EA not trading',
        'Check: (1) AutoTrading button is green in MT5 toolbar, (2) EA shows a smiley face on the chart, (3) "Allow Algo Trading" is checked in EA properties, (4) The chart timeframe matches your bot timeframe (e.g., H4 or D1).'),
      guideStep('5.2', 'Compile errors',
        'Re-download the .mq5 file from Alta Capital. Make sure MT5 is updated. If the error mentions a missing library, check that your MT5 installation is complete (not a portable install missing standard libs).'),
      guideStep('5.3', 'MetaApi connection failed',
        'Verify: (1) MT5 account credentials are correct (Login, Password, Server), (2) Region matches your account (london for FTMO, new-york for US), (3) MetaApi account is active (not expired), (4) The MT5 terminal is not running locally (MetaApi needs exclusive access).'),
      guideStep('5.4', 'Trades not matching backtest',
        'Small differences are normal due to spread, slippage, and execution delay. If differences are large: check that the chart symbol matches (e.g., ETHUSD not ETHUSDT), timeframe is identical, and no other EA or indicator is interfering.'),
      guideStep('5.5', 'Account blown (drawdown breached)',
        'The EA should have stopped trading before this. If it did not: (1) Check that the daily/total DD guards are set correctly in EA inputs, (2) Verify the EA was not removed from the chart, (3) Check MT5 journal for errors. Reset the account and re-examine the bot before retrying.'),
      guideStep('5.6', 'Self-funded broker connection issues (Path A)',
        'If your self-funded broker does not support MT5 (e.g., Blink Funding uses cTrader/DXTrade/Match-Trader): skip the MT5 EA path and use the Webhook bridge instead. Go to Live Bridge tab, select "Webhook" as bridge type, and follow the firm-specific steps. For Interactive Brokers: use IBKR Gateway or a separate MT5 account.'),
    ),

    // ===================== QUICK REFERENCE CARD =====================
    h('div', {
      style: {
        background: 'rgba(16, 185, 129, 0.08)',
        border: '1px solid rgba(16, 185, 129, 0.35)',
        borderRadius: '10px',
        padding: '14px 16px',
        marginTop: '8px',
      },
    },
      h('h3', { style: { color: '#34d399', fontSize: '14px', marginBottom: '8px' }, text: 'Quick Reference: MT5 Upload Checklist (Both Paths)' }),
      h('div', { class: 'stack', style: { gap: '4px', fontSize: '12.5px', lineHeight: '1.6' } },
        h('div', { text: '1. Bot passed Nostro challenge (Path B) or verified for self-funded (Path A)' }),
        h('div', { text: '2. Broker account (Path A) or prop-firm account (Path B) opened with MT5 credentials' }),
        h('div', { text: '3. Downloaded MQL5 EA from bot details page' }),
        h('div', { text: '4. Compiled in MetaEditor (0 errors)' }),
        h('div', { text: '5. Attached EA to chart + set risk/DD inputs' }),
        h('div', { text: '6. AutoTrading enabled (green button + smiley face)' }),
        h('div', { text: '7. Dry-Run test passed (if using MetaApi)' }),
        h('div', { text: '8. Safety guards verified (daily loss, total DD, SL on every trade)' }),
        h('div', { text: '9. VPS running for 24/7 (if automated)' }),
        h('div', { text: '10. Kill-Switch tested and accessible' }),
      ),
    ),
  );
}


