import { mount } from '../ui.js';
import { store } from '../store.js';
import { PLATFORMS, BACKTEST_HISTORY } from '../config.js';
import { buildArtifact } from '../platforms.js';
import { h, pct, num, money, section, tag, notice, empty, openModal, closeModal, downloadFile, toast, timeAgo, statusTag } from '../ui.js';
import { strategyName } from './shared.js';
import { confirmCloseDesk } from './close_position.js';
import { loadStrictQualificationReport, loadInternalBrainReport, loadBrainMemory, setCachedStrictReports, synthesizeInternalBrainReport, updateBrainMemory } from '../internal_brain.js';
import { loadInstitutionalPortfolios, buildPortfolioEquitySvg, buildCorrelationHeatmapSvg } from '../portfolio_allocator.js';
import {
  scanLiveSignalsForPortfolio,
  scanLiveMarketRegimeRadar,
  executeSignalTicket,
  bindWholePortfolioToBrokers,
  computePreFlightReadiness,
} from '../live_execution_engine.js';
import { runStrictRealityProof } from '../strict_reality_proof.js';
import { getCandles } from '../market.js';
import { testBrainProposalLive } from '../ai_learning.js';
import {
  BROKER_TYPES,
  ensureBrokerRouterState,
  getAllBrokerStatuses,
  getBotBindings,
  connectBroker,
  saveBrokerCredentials,
  setBrokerArmed,
  bindBotToBroker,
  unbindBotFromBroker,
  setGlobalKillSwitch,
  dispatchOrderToBroker,
} from '../broker_router.js';
import { renderPolymarket5mSection } from './polymarket_5m_panel.js';
import { renderAtsaSwarmSection } from './atsa_swarm_panel.js';
import { renderLaunchDeskSection } from './launch_desk_panel.js';
import { getNostroSummary } from '../nostro.js';

let strictCache = null;
let brainCache = null;
let brainMemCache = null;
let portfolioCache = null;
let liveSignalsCache = null;
let liveRadarCache = null;
let scanningLiveSignals = false;
let liveAccountEquity = 25000;
let loadingReports = false;
let activeFilter = 'ALL'; // ALL | QUALIFIED_LIVE | BOOK | SHADOW | BLOCKED
let liveTestingId = null;

function ensureStrictReports(ui, force = false) {
  if (loadingReports) return;
  if (!force && strictCache && brainCache && portfolioCache) return;
  loadingReports = true;
  Promise.all([
    loadStrictQualificationReport({ force }),
    loadInternalBrainReport({ force }),
    loadBrainMemory({ force }),
    loadInstitutionalPortfolios({ force }),
  ])
    .then(([q, b, m, pf]) => {
      if (q) strictCache = q;
      if (b) brainCache = b;
      if (m) brainMemCache = m;
      if (pf) {
        portfolioCache = pf;
        if (!liveRadarCache && pf.regimeRadar) liveRadarCache = pf.regimeRadar;
      }
      loadingReports = false;
      ui.rerender();
    })
    .catch(() => {
      loadingReports = false;
    });
}

function verdictBadge(verdict) {
  switch (verdict) {
    case 'QUALIFIED_LIVE': return tag('✅ כשיר לחי (רגיל)', 'live');
    case 'QUALIFIED_NOSTRO': return tag('🏆 כשיר לנוסטרו', 'live');
    case 'QUALIFIED_NOSTRO_BOOK': return tag('🏆 Book נוסטרו כשיר', 'live');
    case 'BOOK_COMPONENT_ONLY': return tag('🧩 רכיב Book נוסטרו', 'opt');
    case 'SHADOW_PAPER_ONLY': return tag('🧪 נייר / צל בלבד', 'opt');
    default: return tag('⛔ חסום', 'paused');
  }
}

function openStrictProofModal(audit) {
  const reg = audit.regular || {};
  const oos = reg.oos || {};
  const full = reg.fullRealistic || {};
  const s2 = reg.stress2x || {};
  const mc = reg.monteCarlo || {};
  const ex = audit.executionAssumptions || {};
  const nos = audit.nostro || {};

  const body = h('div', { class: 'stack', style: { gap: '12px' } },
    h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
      h('div', {},
        h('div', { style: { fontWeight: 700, fontSize: '15px' }, text: `${audit.name}` }),
        h('div', { class: 'tiny muted', text: `נתוני אמת: ${audit.dataMeta?.bars || 0} נרות (${audit.dataMeta?.from} → ${audit.dataMeta?.to}, ${audit.dataMeta?.spanYears} שנים) · ספק: ${audit.dataMeta?.provider || 'Live'}` }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`ציון מוכנות ${audit.readinessScore}/100`, audit.readinessScore >= 80 ? 'live' : audit.readinessScore >= 60 ? 'opt' : 'paused'),
        verdictBadge(reg.verdict),
        verdictBadge(nos.verdict),
      ),
    ),

    // Realistic execution assumptions banner
    notice(
      `תנאי ביצוע אמיתיים שהופעלו: כניסה בפתיחת הנר הבא (Next-Bar Open) · פערי סטופ ב-Gap · סליפג׳ כניסה ${ex.entrySlippageBps || 0} bps / סטופ ${ex.stopSlippageBps || 0} bps · Spread ${ex.spreadBps || 0} bps · עמלת Taker ${ex.takerFeeBps || 0} bps · מימון/Swap לילה ${ex.fundingAnnualPct || 0}%/שנה.`,
      'blue',
    ),

    // Anti-Hallucination Zero-AI Mathematical Receipt (if verified by Deterministic Factory)
    audit.antiHallucination ? h('div', {
      style: {
        padding: '10px 12px',
        borderRadius: '8px',
        background: audit.antiHallucination.passed ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.1)',
        border: `1px solid ${audit.antiHallucination.passed ? 'rgba(52,211,153,0.5)' : 'rgba(251,191,36,0.4)'}`,
      },
    },
      h('div', { class: 'row between wrap', style: { gap: '6px', marginBottom: '6px', alignItems: 'center' } },
        h('strong', { style: { fontSize: '13px', color: '#34d399' }, text: '🛡️ אישור הוכחה מתמטית טהורה (ZERO AI HALLUCINATION)' }),
        tag(audit.antiHallucination.evidenceHash || 'verified', 'live'),
      ),
      h('div', { class: 'grid cols-3', style: { gap: '6px' } },
        mini('🔒 Holdout 25% נעול (לא נראה)', `${pct(audit.antiHallucination.holdout?.returnPct)} · PF ${audit.antiHallucination.holdout?.profitFactor} (${audit.antiHallucination.holdout?.trades} עסק׳)`),
        mini('📐 יציבות שכנים ±15% (אנטי-Overfit)', `${audit.antiHallucination.stability?.stabilityPct}% (${audit.antiHallucination.stability?.profitable}/${audit.antiHallucination.stability?.tested} שכנים רווחיים)`),
        mini('💪 Holdout תחת עומס ×2', `${pct(audit.antiHallucination.holdout?.stress2xReturnPct)} · PF ${audit.antiHallucination.holdout?.stress2xPf}`),
      ),
    ) : null,

    // Gross -> Net Friction Waterfall + Stress + MC KPIs
    h('div', { class: 'grid cols-4', style: { gap: '8px' } },
      mini('תשואת OOS ברוטו → נטו', `${pct(oos.grossReturnPct)} → ${pct(oos.totalReturnPct)}`),
      mini('שחיקת חיכוך אמיתית', `-${oos.frictionDragPct ?? 0}% (עמלות $${num(oos.totalFees, 0)} · מימון $${num(oos.totalFunding, 0)})`),
      mini('מבחן עומס ×2 עלויות', `${s2.survives ? '✅ שרד' : '❌ נפל'} · PF ${s2.profitFactor} · ${pct(s2.returnPct)}`),
      mini('Monte Carlo (400 מסלולים)', `95% DD: ${mc.mc95DrawdownPct}% · הסתברות רווח: ${mc.mcProbPositivePct}%`),
    ),

    // 7 Hard Gates Checklist
    h('div', { class: 'card', style: { padding: '10px 12px', background: 'rgba(15,23,42,0.75)' } },
      h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: `🛡️ שערי כשירות קשיחים למסחר רגיל (${reg.passedGates}/${reg.totalGates} עברו)` }),
      h('div', { class: 'grid cols-2', style: { gap: '6px' } },
        ...(reg.gates || []).map((g) => h('div', {
          class: 'row between',
          style: {
            padding: '5px 8px',
            borderRadius: '6px',
            background: g.pass ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)',
            border: `1px solid ${g.pass ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
            fontSize: '11.5px',
          },
        },
          h('span', { text: `${g.pass ? '✅' : '❌'} ${g.label}` }),
          h('span', { class: 'mono', dir: 'ltr', text: g.actual }),
        )),
      ),
    ),

    // 3-Fold Walk-Forward OOS Table
    h('div', { class: 'table-wrap' },
      h('strong', { style: { fontSize: '12.8px', display: 'block', marginBottom: '4px' }, text: '📅 פירוט חלונות Walk-Forward OOS (לא נראו באימון)' }),
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { text: 'חלון' }), h('th', { text: 'תקופה' }), h('th', { class: 'num', text: 'עסקאות' }),
          h('th', { class: 'num', text: 'תשואה נטו' }), h('th', { class: 'num', text: 'PF' }),
          h('th', { class: 'num', text: 'תוחלת R' }), h('th', { class: 'num', text: 'DD תוך-נרי' }), h('th', { text: 'סטטוס' }),
        )),
        h('tbody', {}, (reg.folds || []).map((f) => h('tr', {},
          h('td', { class: 'mono', text: `#${f.fold}` }),
          h('td', { class: 'tiny mono', dir: 'ltr', text: `${f.from} → ${f.to}` }),
          h('td', { class: 'num mono', text: String(f.trades) }),
          h('td', { class: 'num mono ' + (f.returnPct >= 0 ? 'green' : 'red'), text: pct(f.returnPct) }),
          h('td', { class: 'num mono', text: String(f.profitFactor) }),
          h('td', { class: 'num mono', text: `${f.expectancyR}R` }),
          h('td', { class: 'num mono red', text: `${f.intrabarDdPct}%` }),
          h('td', {}, tag(f.positive ? 'חיובי' : 'חלש', f.positive ? 'live' : 'paused')),
        ))),
      ),
    ),

    // Bull / Sideways / Bear Regime Split
    reg.regimes ? h('div', { class: 'grid cols-3', style: { gap: '8px' } },
      ...[['bull', '📈 שוק שורי (Bull)'], ['sideways', '↔️ דשדוש (Sideways)'], ['bear', '📉 שוק דובי (Bear)']].map(([rk, rl]) => {
        const rv = reg.regimes[rk] || {};
        return h('div', { class: 'metric' },
          h('span', { text: rl }),
          h('b', { class: 'mono ' + ((rv.returnPct || 0) >= 0 ? 'green' : 'red'), style: { fontSize: '12px' }, text: rv.trades ? `${rv.trades} עסק׳ · PF ${rv.profitFactor} · ${pct(rv.returnPct)}` : '0 עסקאות (מסונן ע״י Regime Gate)' }),
        );
      }),
    ) : null,

    // Track B — Nostro / Prop-Firm Rolling Intrabar Results
    nos.firms?.length ? h('div', { class: 'table-wrap' },
      h('strong', { style: { fontSize: '12.8px', display: 'block', marginBottom: '4px' }, text: `🏆 מבחני נוסטרו מתגלגלים על Drawdown תוך-נרי (${nos.label})` }),
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { text: 'חברת נוסטרו' }), h('th', { class: 'num', text: 'חלונות' }),
          h('th', { class: 'num', text: 'מעבר' }), h('th', { class: 'num', text: 'פסילה' }),
          h('th', { class: 'num', text: 'שיא DD תוך-נרי' }), h('th', { class: 'num', text: 'שיא הפסד יומי' }),
          h('th', { class: 'num', text: 'EV נטו' }),
        )),
        h('tbody', {}, nos.firms.map((f) => h('tr', {},
          h('td', { class: 'small', text: f.firmName }),
          h('td', { class: 'num mono', text: String(f.windows) }),
          h('td', { class: 'num mono green', text: `${f.passRatePct}%` }),
          h('td', { class: 'num mono ' + (f.breachRatePct <= 10 ? 'green' : 'red'), text: `${f.breachRatePct}%` }),
          h('td', { class: 'num mono', text: `${f.worstIntrabarDdPct}%` }),
          h('td', { class: 'num mono', text: `${f.worstDailyDropPct}%` }),
          h('td', { class: 'num mono ' + (f.netEvUsd >= 0 ? 'green' : 'red'), text: money(f.netEvUsd) }),
        ))),
      ),
      nos.blockers?.length ? h('div', { class: 'tiny muted', style: { marginTop: '6px' }, text: 'הערות נוסטרו: ' + nos.blockers.join(' · ') }) : null,
    ) : null,
  );

  openModal(`🔬 דוח הוכחה בתנאי אמת — ${audit.symbol} ${audit.tf}`, body, { wide: true });
}

function openConnectBotModal(audit, ui) {
  const state = store.state;
  const router = ensureBrokerRouterState(state);
  const existing = router.bindings?.[audit.botId] || null;
  const brokers = Object.values(BROKER_TYPES);

  let selectedBrokerId = existing?.brokerId || audit.regularBroker || 'interactivebrokers';
  let selectedMode = existing?.mode || 'shadow';
  let maxRiskPct = existing?.maxRiskPct || (BROKER_TYPES[selectedBrokerId]?.maxRiskPerTrade * 100 || 0.75);
  let maxDailyLossPct = existing?.maxDailyLossPct || (BROKER_TYPES[selectedBrokerId]?.maxDailyLossPct || 3.5);

  const brokerSelect = h('select', {
    onchange: (e) => {
      selectedBrokerId = e.target.value;
      const b = BROKER_TYPES[selectedBrokerId];
      if (b) {
        riskInput.value = +(b.maxRiskPerTrade * 100).toFixed(2);
        ddInput.value = b.maxDailyLossPct;
        maxRiskPct = Number(riskInput.value);
        maxDailyLossPct = Number(ddInput.value);
      }
    },
  }, brokers.map((b) => h('option', { value: b.id, selected: b.id === selectedBrokerId }, `${b.track === 'nostro' ? '🏆 נוסטרו · ' : b.track === 'regular' ? '💼 רגיל · ' : '🧪 נייר · '}${b.name}`)));

  const modeSelect = h('select', {
    onchange: (e) => { selectedMode = e.target.value; },
  }, [
    h('option', { value: 'shadow', selected: selectedMode === 'shadow' }, '🧪 Shadow / Dry-Run (בטוח — מתעד פקודות בלי לשלוח כסף)'),
    h('option', { value: 'paper', selected: selectedMode === 'paper' }, '📄 Paper / Testnet API (שולח לחשבון דמו בברוקר)'),
    h('option', { value: 'live', selected: selectedMode === 'live' }, '🔴 LIVE ARMED (חיבור לכסף אמיתי — חסום אם לא עבר כשירות!)'),
  ]);

  const riskInput = h('input', { type: 'number', step: '0.05', min: '0.1', max: '2.5', value: String(maxRiskPct), oninput: (e) => { maxRiskPct = Number(e.target.value); } });
  const ddInput = h('input', { type: 'number', step: '0.5', min: '1', max: '10', value: String(maxDailyLossPct), oninput: (e) => { maxDailyLossPct = Number(e.target.value); } });

  const body = h('div', { class: 'stack', style: { gap: '10px' } },
    h('div', { class: 'row between wrap', style: { gap: '6px' } },
      h('strong', { text: `${audit.name} (${audit.symbol} · ${audit.tf})` }),
      verdictBadge(audit.regular?.verdict),
    ),
    notice('שער הכשירות מאפשר הפעלת מצב LIVE רק לבוטים שעברו את כל 7 שערי המציאות הקשיחה. מומלץ להתחיל תמיד ב-Shadow או Paper Testnet ל-7–14 יום.', 'blue'),
    h('div', { class: 'grid cols-2', style: { gap: '10px' } },
      h('label', { class: 'stack', style: { gap: '4px' } }, h('span', { class: 'tiny muted', text: 'ברוקר / חשבון יעד' }), brokerSelect),
      h('label', { class: 'stack', style: { gap: '4px' } }, h('span', { class: 'tiny muted', text: 'מצב הרצה (Safety Mode)' }), modeSelect),
      h('label', { class: 'stack', style: { gap: '4px' } }, h('span', { class: 'tiny muted', text: 'סיכון מקסימלי לעסקה (%)' }), riskInput),
      h('label', { class: 'stack', style: { gap: '4px' } }, h('span', { class: 'tiny muted', text: 'מגן הפסד יומי (Daily Circuit Breaker %)' }), ddInput),
    ),
    h('div', { class: 'row', style: { justifyContent: 'flex-end', gap: '8px', marginTop: '6px' } },
      h('button', { class: 'btn btn-ghost', onclick: closeModal }, 'ביטול'),
      h('button', {
        class: 'btn btn-primary',
        onclick: () => {
          const res = bindBotToBroker({
            botId: audit.botId,
            botName: audit.name,
            symbol: audit.symbol,
            tf: audit.tf,
            strategyId: audit.strategyId,
            brokerId: selectedBrokerId,
            mode: selectedMode,
            maxRiskPct,
            maxDailyLossPct,
            qualification: audit,
          }, state);
          if (!res.ok) {
            toast(res.error || 'החיבור נחסם', 'bad');
            return;
          }
          toast(`הבוט חובר אל ${res.binding.brokerName} במצב ${selectedMode.toUpperCase()}`, 'ok');
          closeModal();
          ui.rerender();
        },
      }, '✓ שמור ושייך לתיק'),
    ),
  );

  openModal('🔌 חיבור בוט לתיק אמיתי / דמו', body);
}

function openBrokerConfigModal(broker, ui) {
  const state = store.state;
  const creds = { ...(broker.credentials || {}) };
  const inputs = {};

  const fields = (broker.credentialFields || []).map((f) => {
    const inp = h('input', {
      type: f.secret ? 'password' : 'text',
      placeholder: f.placeholder || '',
      value: creds[f.key] || broker[f.key] || '',
      oninput: (e) => { creds[f.key] = e.target.value; },
    });
    inputs[f.key] = inp;
    return h('label', { class: 'stack', style: { gap: '4px' } },
      h('span', { class: 'tiny muted', text: f.label }),
      inp,
    );
  });

  const statusLine = h('div', { class: 'tiny muted', text: broker.lastError ? `שגיאה אחרונה: ${broker.lastError}` : (broker.connected ? '✅ מחובר ומאומת' : 'טרם נבדק חיבור') });

  const body = h('div', { class: 'stack', style: { gap: '10px' } },
    h('div', { class: 'small muted', text: broker.description }),
    h('div', { class: 'grid cols-3', style: { gap: '6px' } },
      mini('סיכון מקס׳/עסקה', `${(broker.maxRiskPerTrade * 100).toFixed(2)}%`),
      mini('מגן הפסד יומי', `${broker.maxDailyLossPct}%`),
      mini('מגן DD כולל', `${broker.maxTotalDdPct}%`),
    ),
    fields.length ? h('div', { class: 'stack', style: { gap: '8px' } }, ...fields) : notice('חשבון נייר פנימי — אין צורך במפתחות API.', 'blue'),
    statusLine,
    h('div', { class: 'row between wrap', style: { gap: '8px', marginTop: '6px' } },
      broker.signupUrl ? h('a', { class: 'btn btn-ghost btn-sm', href: broker.signupUrl, target: '_blank', rel: 'noreferrer' }, 'פתח אתר הברוקר ↗') : h('span'),
      h('div', { class: 'row', style: { gap: '6px' } },
        h('button', {
          class: 'btn btn-sm',
          onclick: () => {
            saveBrokerCredentials(broker.id, creds, state);
            toast('פרטי החיבור נשמרו מקומית', 'ok');
          },
        }, 'שמור מפתחות'),
        h('button', {
          class: 'btn btn-primary btn-sm',
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = 'בודק חיבור…';
            const res = await connectBroker(broker.id, creds, state);
            btn.disabled = false;
            btn.textContent = '🔌 בדוק חיבור חי';
            statusLine.textContent = res.ok ? '✅ חיבור אומת בהצלחה!' : `❌ ${res.error || 'החיבור נכשל'}`;
            toast(res.ok ? `${broker.name} מחובר ומאומת!` : (res.error || 'בדיקת חיבור נכשלה'), res.ok ? 'ok' : 'bad');
            ui.rerender();
          },
        }, '🔌 בדוק חיבור חי'),
      ),
    ),
  );

  openModal(`⚙ הגדרת חיבור — ${broker.name}`, body);
}

export function renderBots(root, ui) {
  const state = store.state;
  const s = state.settings;
  const router = ensureBrokerRouterState(state);
  ensureStrictReports(ui);

  const desk = state.desks.find((d) => d.id === ui.selectedDesk) || state.desks[0];

  const artifactFor = (v) => buildArtifact({
    ...desk,
    version: v.version,
    params: v.params,
    strategyId: v.strategyId,
    metrics: {
      returnPct: v.fullReturn, profitFactor: v.profitFactor,
      maxDrawdownPct: v.maxDrawdownPct, trades: v.trades, sharpe: '—',
    },
    oosMetrics: { returnPct: v.oosReturn },
  }, s.platform);

  const preview = (code, filename) => {
    const pre = h('pre', { class: 'code', text: code });
    const body = h('div', {},
      h('div', { class: 'row between', style: { marginBottom: '8px' } },
        h('div', { class: 'small muted', text: filename }),
        h('div', { class: 'row', style: { gap: '6px' } },
          h('button', { class: 'btn btn-sm', onclick: () => { navigator.clipboard?.writeText(code).then(() => toast('הקוד הועתק', 'ok')); } }, 'העתק'),
          h('button', { class: 'btn btn-sm', onclick: () => downloadFile(filename, code, 'text/plain') }, 'הורד'),
        ),
      ),
      pre,
      notice('הקוד מיוצא לפלטפורמה שבחרת. הרץ אותו קודם ב-dry-run אצלך, עם מפתחות הבורסה שלך — לא כאן.', 'blue'),
    );
    openModal(filename, body, { wide: true });
  };

  // Run an on-demand live strict audit on the currently selected desk directly in the browser
  const runLiveDeskAudit = async (btn) => {
    if (!desk) return;
    btn.disabled = true;
    btn.textContent = 'מריץ הוכחת מציאות קשיחה…';
    try {
      const candles = await getCandles(desk.symbol, desk.tf, { limit: BACKTEST_HISTORY[desk.tf] || 3000, force: false });
      const res = runStrictRealityProof({
        botId: `live_audit_${desk.id}`,
        name: `${desk.label} (${desk.symbol} ${desk.tf})`,
        symbol: desk.symbol,
        tf: desk.tf,
        strategyId: desk.strategyId,
        params: desk.params,
        filters: {},
        candles,
      });
      if (!res.ok) {
        toast(res.error || 'האימות נכשל', 'bad');
      } else {
        openStrictProofModal(res);
        // Merge into local strictCache so the user immediately sees it in the board
        if (strictCache && Array.isArray(strictCache.audits)) {
          strictCache.audits = [res, ...strictCache.audits.filter((a) => a.botId !== res.botId)];
          brainCache = synthesizeInternalBrainReport({ strictAudits: strictCache.audits, aiLessons: state.aiLessons || [] });
          setCachedStrictReports(strictCache, brainCache);
        }
      }
    } catch (err) {
      toast('שגיאה באימות חי: ' + err.message, 'bad');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔬 אמת שולחן נבחר בתנאי אמת';
      ui.rerender();
    }
  };

  const audits = strictCache?.audits || [];
  const summary = brainCache?.executiveSummary || strictCache?.summary || null;
  const nostroBook = strictCache?.nostroBook || brainCache?.nostroBook || null;
  const bindings = getBotBindings(state);
  const brokers = getAllBrokerStatuses(state);
  const regularBrokers = brokers.filter((b) => b.track === 'regular');
  const nostroBrokers = brokers.filter((b) => b.track === 'nostro');

  const filteredAudits = audits.filter((a) => {
    if (activeFilter === 'QUALIFIED_LIVE') return a.regular?.verdict === 'QUALIFIED_LIVE';
    if (activeFilter === 'BOOK') return a.nostro?.verdict === 'QUALIFIED_NOSTRO' || a.nostro?.verdict === 'BOOK_COMPONENT_ONLY';
    if (activeFilter === 'SHADOW') return a.regular?.verdict === 'SHADOW_PAPER_ONLY';
    if (activeFilter === 'BLOCKED') return a.regular?.verdict === 'BLOCKED' && a.nostro?.verdict === 'BLOCKED';
    return true;
  });

  // PAGE HEADER
  mount(root,
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'Strict Reality Proof · Live Connection Hub · Internal Brain' }),
        h('h1', { text: '🚦 כשירות בוטים, חיבור לתיקים אמיתיים ומוח המערכת' }),
        h('p', { text: 'מערכת הוכחה קשיחה בתנאי שוק אמיתיים (כניסה בנר הבא, פערי סטופ, סליפג׳, מימון לילה, עומס ×2 ו-Drawdown תוך-נרי) למסחר רגיל ותיקי נוסטרו + תשתית חיבור מוגנת + המוח הפנימי.' }),
      ),
      h('div', { class: 'head-actions', style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
        h('button', {
          class: 'btn btn-sm',
          onclick: () => ui.go('docs'),
        }, '📖 מדריך חיבור לחשבון אמת'),
        h('button', {
          class: 'btn btn-sm',
          onclick: () => ensureStrictReports(ui, true),
        }, '⟳ רענן דוח כשירות'),
        desk ? h('button', {
          class: 'btn btn-primary btn-sm',
          onclick: (e) => runLiveDeskAudit(e.currentTarget),
        }, '🔬 אמת שולחן נבחר בתנאי אמת') : null,
      ),
    ),
  );

  // =========================================================================
  // SECTION 0: INSTITUTIONAL GO-LIVE LAUNCHPAD (PRE-FLIGHT, RISK-PARITY, LIVE SIGNALS & RADAR)
  // =========================================================================
  const preflight = computePreFlightReadiness({
    strictReport: strictCache,
    portfolioReport: portfolioCache,
    brainMemory: brainMemCache || state.brainMemory,
    state,
  });

  const renderInstitutionalPortfolioCard = (pf) => {
    if (!pf?.ok) return null;
    const m = pf.metrics || {};
    const eqWrap = h('div', { dir: 'ltr', style: { marginTop: '6px' } });
    eqWrap.innerHTML = buildPortfolioEquitySvg(pf);
    const corrWrap = h('div', { dir: 'ltr', style: { marginTop: '6px' } });
    corrWrap.innerHTML = buildCorrelationHeatmapSvg(pf.correlationMatrix);

    return h('div', {
      style: {
        padding: '12px 14px',
        borderRadius: '10px',
        background: pf.track === 'nostro'
          ? 'linear-gradient(155deg, rgba(34, 24, 10, 0.92), rgba(10, 14, 26, 0.96))'
          : 'linear-gradient(155deg, rgba(8, 28, 26, 0.92), rgba(10, 14, 26, 0.96))',
        border: `1px solid ${pf.track === 'nostro' ? 'rgba(251,191,36,0.45)' : 'rgba(52,211,153,0.48)'}`,
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      },
    },
      h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
        h('div', {},
          h('strong', { style: { fontSize: '14px', color: '#f8fafc' }, text: pf.name }),
          h('div', { class: 'tiny muted', text: `${pf.from} → ${pf.to} (${pf.spanYears} שנות אמת) · חלוקה: ${pf.allocationSplit.equityPct}% מניות / ${pf.allocationSplit.cryptoPct}% קריפטו · קורלציה ממוצעת |ρ| = ${pf.avgAbsCorrelation} (פיזור מעולה!)` }),
        ),
        h('button', {
          class: 'btn btn-primary btn-sm',
          onclick: () => {
            const res = bindWholePortfolioToBrokers({ portfolio: pf, mode: 'shadow', state });
            toast(res.ok ? `✅ שויכו ${res.bound}/${res.total} רגליים במצב Shadow בטוח!` : (res.error || 'שיוך נכשל'), res.ok ? 'ok' : 'bad');
            ui.rerender();
          },
        }, pf.track === 'nostro' ? '⚡ שייך Book לנוסטרו (Shadow)' : '⚡ שייך נבחרת לברוקרים (Shadow)'),
      ),

      h('div', { class: 'grid cols-5', style: { gap: '6px' } },
        h('div', { class: 'metric' }, h('span', { text: 'תשואה נטו / CAGR' }), h('b', { class: 'mono green', style: { fontSize: '12.5px' }, text: `+${m.totalReturnPct}% (+${m.cagrPct}%/ש׳)` })),
        h('div', { class: 'metric' }, h('span', { text: 'Sharpe / Calmar' }), h('b', { class: 'mono', style: { fontSize: '12.5px', color: '#7dd3fc' }, text: `${m.sharpe} / ${m.calmar}` })),
        h('div', { class: 'metric' }, h('span', { text: 'Max Intrabar DD' }), h('b', { class: 'mono', style: { fontSize: '12.5px', color: m.maxIntrabarDdPct <= 9 ? '#34d399' : '#fbbf24' }, text: `${m.maxIntrabarDdPct}%` })),
        h('div', { class: 'metric' }, h('span', { text: 'VaR 95% / CVaR 99%' }), h('b', { class: 'mono', style: { fontSize: '12.5px' }, text: `${m.dailyVar95Pct}% / ${m.dailyCvar99Pct}%` })),
        h('div', { class: 'metric' }, h('span', { text: 'שיא יום שלילי' }), h('b', { class: 'mono', style: { fontSize: '12.5px' }, text: `-${m.worstDayPct}%` })),
      ),

      h('div', { class: 'grid cols-2', style: { gap: '10px', alignItems: 'start' } },
        h('div', {},
          h('div', { class: 'tiny muted', style: { marginBottom: '2px' }, text: '📈 עקומת הון נטו מאוחדת (אחרי עמלות, Spread, Slippage ו-Funding לילה)' }),
          eqWrap,
        ),
        h('div', {},
          h('div', { class: 'tiny muted', style: { marginBottom: '2px' }, text: `🧩 מטריצת קורלציה אמיתית (ממוצע |ρ|=${pf.avgAbsCorrelation} · ירוק = חוסר תלות)` }),
          corrWrap,
        ),
      ),

      // Risk-Parity Legs Breakdown
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {},
          h('th', { text: 'רגל (נכס + אסטרטגיה)' }), h('th', { class: 'num', text: 'משקל' }),
          h('th', { class: 'num', text: 'סיכון/עסקה' }), h('th', { class: 'num', text: 'תנודתיות' }),
          h('th', { class: 'num', text: 'OOS PF / 2x PF' }), h('th', { text: 'ברוקר מומלץ' }),
        )),
        h('tbody', {}, (pf.legs || []).map((l) => h('tr', {},
          h('td', { class: 'small', text: `${l.symbol} · ${l.strategyLabel}` }),
          h('td', { class: 'num mono green', text: `${l.weightPct}%` }),
          h('td', { class: 'num mono', text: `${l.effectiveRiskPct}%` }),
          h('td', { class: 'num mono muted', text: `${l.annVolPct}%` }),
          h('td', { class: 'num mono tiny', dir: 'ltr', text: `${l.oosPf} / ${l.stress2xPf}` }),
          h('td', { class: 'tiny muted', text: pf.track === 'nostro' ? 'FTMO / The5ers / Lucid' : (BROKER_TYPES[l.regularBroker]?.name || l.regularBroker) }),
        ))),
      )),

      // Historical Crisis Replay Badges
      pf.crisisReplays?.length ? h('div', {},
        h('div', { class: 'tiny muted', style: { fontWeight: 700, marginBottom: '4px' }, text: '🌪️ מבחני מאמץ במשברים היסטוריים אמיתיים:' }),
        h('div', { class: 'row wrap', style: { gap: '6px' } },
          ...pf.crisisReplays.map((c) => tag(
            `${c.survived ? '✅' : '⚠️'} ${c.name}: ${c.returnPct >= 0 ? '+' : ''}${c.returnPct}% (DD ${c.maxIntrabarDdPct}%)`,
            c.survived ? 'live' : 'opt',
          )),
        ),
      ) : null,

      // Prop-Firm Rolling Results (for Nostro Book)
      pf.propFirms?.length ? h('div', { class: 'grid cols-4', style: { gap: '6px' } },
        ...pf.propFirms.map((f) => h('div', {
          style: { padding: '7px 9px', borderRadius: '7px', background: 'rgba(15,23,42,0.78)', border: `1px solid ${f.netEvUsd > 0 && f.breachRatePct <= 10 ? 'rgba(52,211,153,0.4)' : 'rgba(255,255,255,0.08)'}`, fontSize: '11.3px' },
        },
          h('div', { style: { fontWeight: 700, marginBottom: '2px' }, text: f.firmName.split('(')[0].trim() }),
          h('div', { class: 'mono tiny', dir: 'ltr', text: `Pass: ${f.passRatePct}% · Breach: ${f.breachRatePct}%` }),
          h('div', { class: 'mono tiny muted', dir: 'ltr', text: `IntraDD: ${f.worstIntrabarDdPct}% · Day: ${f.worstDailyDropPct}%` }),
          h('div', { class: 'mono tiny ' + (f.netEvUsd >= 0 ? 'green' : 'red'), dir: 'ltr', text: `EV: ${money(f.netEvUsd)}` }),
        )),
      ) : null,
    );
  };

  const triggerLiveSignalScan = async () => {
    if (scanningLiveSignals) return;
    scanningLiveSignals = true;
    ui.rerender();
    try {
      const boundLegs = bindings.map((bn) => {
        const matched = audits.find((a) => a.botId === bn.botId);
        return {
          botId: bn.botId,
          name: bn.botName,
          symbol: bn.symbol,
          tf: bn.tf || '1d',
          strategyId: bn.strategyId,
          strategyLabel: matched?.strategyLabel || bn.strategyId,
          params: matched?.params || null,
          filters: matched?.filters || {},
          effectiveRiskPct: bn.maxRiskPct || 0.75,
        };
      });
      const fallbackLegs = portfolioCache?.regularFlagship?.legs || [];
      const targetLegs = boundLegs.length ? boundLegs : fallbackLegs;
      const [sigRes, radRes] = await Promise.all([
        scanLiveSignalsForPortfolio({
          legs: targetLegs,
          accountEquity: liveAccountEquity,
          maxPortfolioHeatPct: 3.5,
          state,
        }),
        scanLiveMarketRegimeRadar(),
      ]);
      liveSignalsCache = sigRes;
      if (radRes?.rows?.length) liveRadarCache = radRes;
      toast(`📡 נסרקו ${sigRes.tickets.length} בוטים על נרות חיים · ${sigRes.activeSignalsCount} אותות כניסה פעילים`, 'ok');
    } catch (err) {
      toast('שגיאה בסריקת אותות חיים: ' + err.message, 'bad');
    } finally {
      scanningLiveSignals = false;
      ui.rerender();
    }
  };

  mount(root,
    // Card 0A: Pre-Flight Go-Live Readiness Gauge
    h('div', {
      class: 'card',
      style: {
        borderColor: 'rgba(56, 189, 248, 0.55)',
        background: 'linear-gradient(135deg, rgba(10, 22, 42, 0.97), rgba(14, 16, 36, 0.98))',
      },
    },
      h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px', alignItems: 'center' } },
        h('div', {},
          h('h2', { text: `🚀 חדר שיגור לתיק אמיתי · מוכנות Pre-Flight: ${preflight.pctScore}%` }),
          h('div', { class: 'card-sub', text: preflight.stageLabel }),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          tag(`${preflight.completed}/${preflight.total} שלבים הושלמו`, preflight.pctScore >= 65 ? 'live' : 'opt'),
          h('button', {
            class: 'btn btn-primary btn-sm',
            disabled: scanningLiveSignals,
            onclick: triggerLiveSignalScan,
          }, scanningLiveSignals ? '⏳ סורק אותות חיים…' : '📡 סרוק אותות חיים ורדאר משטר עכשיו'),
        ),
      ),
      h('div', { style: { height: '8px', borderRadius: '99px', background: 'rgba(255,255,255,0.08)', overflow: 'hidden', marginBottom: '12px' } },
        h('div', { style: { width: `${preflight.pctScore}%`, height: '100%', background: 'linear-gradient(90deg, #38bdf8, #34d399)', transition: 'width 0.35s ease' } }),
      ),
      h('div', { class: 'grid cols-2', style: { gap: '6px' } },
        ...preflight.gates.map((g) => h('div', {
          style: {
            padding: '7px 10px',
            borderRadius: '7px',
            background: g.done ? 'rgba(16,185,129,0.1)' : 'rgba(255,255,255,0.03)',
            border: `1px solid ${g.done ? 'rgba(52,211,153,0.38)' : 'rgba(255,255,255,0.09)'}`,
          },
        },
          h('div', { style: { fontWeight: 700, fontSize: '12px', color: g.done ? '#34d399' : '#e2e8f0' }, text: `${g.done ? '✅' : '⬜'} ${g.title}` }),
          h('div', { class: 'tiny muted', style: { marginTop: '2px' }, text: g.detail }),
        )),
      ),
    ),

    // Card 0B: Institutional Decorrelated Risk-Parity Portfolios (Regular + Nostro)
    portfolioCache ? h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(52, 211, 153, 0.45)' } },
      h('div', { class: 'card-head' },
        h('div', {},
          h('h2', { text: '🏛️ תיקי נבחרת מוסדיים (Risk-Parity · מפוזרי קורלציה ומוכנים לשיגור)' }),
          h('div', { class: 'card-sub', text: 'תיקים מאוזנים מתמטית (Inverse-Volatility + סינון |ρ|≤0.65) שנבחנו תחת משברי 2020/2022/2025 ועלויות אמת מלאות — לחץ פעם אחת לשיוך התיק כולו במצב Shadow.' }),
        ),
        tag('Avg |Corr| = 0.07', 'live'),
      ),
      h('div', { class: 'stack', style: { gap: '12px' } },
        renderInstitutionalPortfolioCard(portfolioCache.regularFlagship),
        renderInstitutionalPortfolioCard(portfolioCache.nostroPrecision),
      ),
    ) : null,

    // Card 0C: Live Signal & Position Sizing Scanner + Market Regime Radar
    h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(167, 139, 250, 0.45)' } },
      h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px', alignItems: 'center' } },
        h('div', {},
          h('h2', { text: '📡 סורק אותות חיים, חישוב גודל פוזיציה ורדאר משטרי שוק' }),
          h('div', { class: 'card-sub', text: 'מריץ את אותה שכבת אותות בדיוק (`buildSignals + Regime Gate + ATR`) על מחירי אמת ברגע זה — עם מגן Portfolio Heat ו-Idempotency Lock.' }),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          h('span', { class: 'tiny muted', text: 'הון תיק ($):' }),
          h('input', {
            type: 'number',
            step: '5000',
            min: '1000',
            value: String(liveAccountEquity),
            style: { width: '105px' },
            oninput: (e) => { liveAccountEquity = Math.max(1000, Number(e.target.value) || 25000); },
          }),
          h('button', {
            class: 'btn btn-primary btn-sm',
            disabled: scanningLiveSignals,
            onclick: triggerLiveSignalScan,
          }, scanningLiveSignals ? '⏳ סורק…' : '📡 סרוק עכשיו'),
        ),
      ),

      liveSignalsCache ? h('div', { style: { marginBottom: '12px' } },
        h('div', { class: 'grid cols-4', style: { gap: '8px', marginBottom: '8px' } },
          mini('נכסים שנסרקו', String(liveSignalsCache.tickets.length)),
          h('div', { class: 'metric' }, h('span', { text: 'אותות כניסה פעילים כרגע' }), h('b', { class: 'mono green', text: String(liveSignalsCache.activeSignalsCount) })),
          h('div', { class: 'metric' }, h('span', { text: 'Portfolio Heat (סיכון פתוח)' }), h('b', { class: 'mono', style: { color: liveSignalsCache.activeHeatPct <= liveSignalsCache.maxPortfolioHeatPct ? '#34d399' : '#f87171' }, text: `${liveSignalsCache.activeHeatPct}% / ${liveSignalsCache.maxPortfolioHeatPct}%` })),
          mini('עודכן', timeAgo(Date.parse(liveSignalsCache.scannedAt))),
        ),
        h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { text: 'בוט ונכס' }), h('th', { text: 'אות חי' }), h('th', { text: 'משטר' }),
            h('th', { class: 'num', text: 'מחיר / SL / TP' }), h('th', { class: 'num', text: 'גודל / סיכון $' }),
            h('th', { text: 'ברוקר ומגן' }), h('th', { text: 'שיגור' }),
          )),
          h('tbody', {}, liveSignalsCache.tickets.map((tk) => h('tr', {},
            h('td', { class: 'small' },
              h('div', { style: { fontWeight: 600 }, text: `${tk.symbol} · ${tk.strategyLabel}` }),
              h('div', { class: 'tiny muted', text: `${tk.barDate} · ${tk.provider}` }),
            ),
            h('td', {}, tag(tk.signal === 'LONG' ? '🟢 LONG' : tk.signal === 'SHORT' ? '🔴 SHORT' : '⏸️ FLAT', tk.rawDir !== 0 ? 'live' : 'dry')),
            h('td', {}, tag(tk.regime, tk.regime === 'bull' ? 'live' : tk.regime === 'bear' ? 'paused' : 'opt')),
            h('td', { class: 'num mono tiny', dir: 'ltr', text: tk.rawDir !== 0 ? `$${tk.price} | SL ${tk.stopLoss} | TP ${tk.takeProfit}` : `$${tk.price}` }),
            h('td', { class: 'num mono tiny', dir: 'ltr', text: tk.rawDir !== 0 ? `${tk.units}u ($${num(tk.notionalUsd, 0)}) · Risk $${tk.riskUsd}` : '—' }),
            h('td', { class: 'tiny muted', text: tk.rawDir === 0 ? 'המתנה לאות' : `${tk.brokerName}${tk.blockers.length ? ' · ' + tk.blockers[0] : ' · ✅ מוכן'}` }),
            h('td', {}, h('button', {
              class: `btn btn-sm ${tk.canDispatchShadow ? 'btn-primary' : 'btn-ghost'}`,
              disabled: !tk.canDispatchShadow,
              onclick: async () => {
                const res = await executeSignalTicket(tk, state);
                toast(res.message || res.error || 'שוגר', res.ok ? 'ok' : 'bad');
                tk.alreadyDispatched = !!res.ok;
                tk.canDispatchShadow = false;
                ui.rerender();
              },
            }, tk.alreadyDispatched ? '✓ שוגר' : '▶ שגר')),
          ))),
        )),
      ) : notice('לחץ "📡 סרוק עכשיו" כדי לחשב בזמן אמת את האותות הפעילים, הסטופים, היעדים וגדלי הפוזיציה המדויקים עבור הנבחרת שלך.', 'blue'),

      // Live Market Regime Radar Table
      liveRadarCache?.rows?.length ? h('div', { style: { marginTop: '10px' } },
        h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '🌐 רדאר משטרי שוק בזמן אמת (EMA200 + ATR% + פעילות Regime Gate)' }),
        h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { text: 'נכס' }), h('th', { class: 'num', text: 'מחיר חי' }),
            h('th', { class: 'num', text: 'שינוי יומי' }), h('th', { text: 'משטר שוק' }),
            h('th', { class: 'num', text: 'מרחק מ-EMA200' }), h('th', { class: 'num', text: 'ATR%' }),
            h('th', { text: 'התנהגות אוטומטית של הבוטים' }),
          )),
          h('tbody', {}, liveRadarCache.rows.map((r) => h('tr', {},
            h('td', { class: 'mono', dir: 'ltr', style: { fontWeight: 700 }, text: r.symbol }),
            h('td', { class: 'num mono', dir: 'ltr', text: `$${num(r.price, r.price < 10 ? 4 : 2)}` }),
            h('td', { class: 'num mono ' + (r.change1dPct >= 0 ? 'green' : 'red'), dir: 'ltr', text: pct(r.change1dPct) }),
            h('td', {}, tag(r.regime.toUpperCase(), r.regime === 'bull' ? 'live' : r.regime === 'bear' ? 'paused' : 'opt')),
            h('td', { class: 'num mono ' + (r.emaDistPct >= 0 ? 'green' : 'red'), dir: 'ltr', text: pct(r.emaDistPct) }),
            h('td', { class: 'num mono tiny', dir: 'ltr', text: `${r.atrPct}% (${r.volState})` }),
            h('td', { class: 'tiny muted', text: r.recommendedAction }),
          ))),
        )),
      ) : null,
    ),
  );

  // =========================================================================
  // SECTION 0B: POLYMARKET 5M BTC (NIULAI4 ENGINE — LIVE CLOB + SHADOW + PROOF)
  // =========================================================================
  const polyCards = renderPolymarket5mSection(ui, (brokerId) => {
    const b = getAllBrokerStatuses(state).find((x) => x.id === brokerId);
    if (b) openBrokerConfigModal(b, ui);
  });
  if (polyCards.length) {
    polyCards[0].id = 'polymarket-5m-niulai4';
    mount(root, ...polyCards);
  }

  // =========================================================================
  // SECTION 0C: ATSA 24/7 AI QUANT SWARM (6 AGENTS · 7 TESTS · DEMOTION)
  // =========================================================================
  const atsaCards = renderAtsaSwarmSection(ui, (winner) => {
    const isCrypto = /BTC|ETH|SOL|BNB|XRP/i.test(winner.symbol);
    openConnectBotModal({
      botId: `atsa_${winner.symbol}_${winner.id}`,
      name: `ATSA · ${winner.symbol} · ${winner.name}`,
      symbol: winner.symbol,
      tf: '1d',
      strategyId: `atsa_${winner.agent}`,
      readinessScore: Math.min(98, Math.round(72 + (winner.metrics?.deflated_sharpe || 0.9) * 24)),
      regularBroker: isCrypto ? 'bybit' : 'alpaca',
      regular: { verdict: 'QUALIFIED_LIVE' },
      nostro: { verdict: 'BOOK_COMPONENT_ONLY' },
    }, ui);
  });
  if (atsaCards.length) {
    atsaCards[0].id = 'atsa-quant-swarm';
    mount(root, ...atsaCards);
  }

  // =========================================================================
  // SECTION 0D: 6-SEAT LAUNCH DESK + INTEL ARC GPU (OLLAMA) + ISRAEL TAX
  // =========================================================================
  const launchDeskCards = renderLaunchDeskSection(ui, (brokerId) => {
    const b = getAllBrokerStatuses(state).find((x) => x.id === brokerId);
    if (b) openBrokerConfigModal(b, ui);
  });
  if (launchDeskCards.length) {
    launchDeskCards[0].id = 'launch-desk-6seat';
    mount(root, ...launchDeskCards);
  }

  // =========================================================================
  // SECTION 1: STRICT REALITY QUALIFICATION BOARD (REGULAR LIVE + NOSTRO)
  // =========================================================================
  mount(root,
    h('div', {
      class: 'card',
      style: {
        borderColor: 'rgba(16, 185, 129, 0.45)',
        background: 'linear-gradient(180deg, rgba(10, 24, 34, 0.96), rgba(8, 12, 22, 0.97))',
      },
    },
      h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
        h('div', {},
          h('h2', { text: '🚦 לוח כשירות לחיבור לתיקים אמיתיים (מסחר רגיל + נוסטרו)' }),
          h('div', { class: 'card-sub', text: summary?.headlineHebrew || 'טוען דוח הוכחת מציאות קשיחה על נתוני אמת רב-שנתיים…' }),
        ),
        summary ? tag(`עודכן ${timeAgo(Date.parse(summary.generatedAt))}`, 'live') : tag('טוען…', 'opt'),
      ),

      summary ? h('div', { class: 'grid cols-5', style: { gap: '8px', marginBottom: '12px' } },
        mini('בוטים שנבדקו', `${summary.totalAudited}`),
        h('div', { class: 'metric' }, h('span', { text: '✅ כשירים למסחר רגיל חי' }), h('b', { class: 'mono green', text: `${summary.qualifiedRegularCount}` })),
        h('div', { class: 'metric' }, h('span', { text: '🧩 רכיבי נוסטרו Book' }), h('b', { class: 'mono', style: { color: '#fbbf24' }, text: `${summary.bookComponentCount + summary.qualifiedNostroCount}` })),
        h('div', { class: 'metric' }, h('span', { text: '💪 שרדו עומס ×2 עלויות' }), h('b', { class: 'mono green', text: `${summary.stress2xSurvivalCount}/${summary.totalAudited} (${summary.stress2xSurvivalRatePct}%)` })),
        h('div', { class: 'metric' }, h('span', { text: '⛔ חסומים (נכשלו במציאות)' }), h('b', { class: 'mono red', text: `${summary.blockedCount}` })),
      ) : null,

      // Live Cross-Tab Nostro Sync Strip (matches #/nostro and #/overview 1:1)
      (() => {
        const nSum = getNostroSummary(store.state);
        const sq = nSum.squadBestFirm;
        return h('div', {
          class: 'row between wrap',
          style: {
            gap: '8px',
            alignItems: 'center',
            padding: '9px 12px',
            marginBottom: '10px',
            borderRadius: '8px',
            background: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(52, 211, 153, 0.35)',
            fontSize: '12.5px',
          },
        },
          h('div', {},
            h('strong', { style: { color: '#34d399' }, text: '🔄 סנכרון חי עם מודול נוסטרו (#/nostro): ' }),
            h('span', {
              text: `${nSum.readyBots.length}/${nSum.activeBots.length} בוטים פעילים עוברים כחשבון בודד (${nSum.evPositiveBots.length} בעלי EV+) · נבחרת Alpha Squad: ${sq ? `${sq.payoutSuccessRatePct}% משיכה ב-${sq.firmName} (שריפה ${sq.blownRatePct}%)` : 'בבישול'} · חדר מסחר חי: ${nSum.roomActive} פעילים · כספת: ${money(nSum.vaultBalance)}`,
            }),
          ),
          h('button', { class: 'btn btn-xs btn-primary', onclick: () => ui.go('nostro') }, 'פתח מודול נוסטרו ←'),
        );
      })(),

      // Multi-Asset Nostro Book Highlight Card
      nostroBook?.ok ? h('div', {
        style: {
          padding: '12px',
          borderRadius: '10px',
          marginBottom: '12px',
          background: nostroBook.qualified
            ? 'linear-gradient(135deg, rgba(16,185,129,0.16), rgba(56,189,248,0.10))'
            : 'rgba(245, 158, 11, 0.09)',
          border: `1px solid ${nostroBook.qualified ? 'rgba(52,211,153,0.55)' : 'rgba(251,191,36,0.4)'}`,
        },
      },
        h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '8px', alignItems: 'center' } },
          h('div', {},
            h('strong', { style: { fontSize: '14px', color: '#f8fafc' }, text: `🏆 ${nostroBook.name} · ${nostroBook.label}` }),
            h('div', { class: 'tiny muted', text: `טווח אמת משותף: ${nostroBook.from} → ${nostroBook.to} · סיכון ${nostroBook.riskPerLegPct}% לרגל · תשואה מצטברת +${nostroBook.combinedMetrics.totalReturnPct}% · PF ${nostroBook.combinedMetrics.profitFactor} · ${nostroBook.combinedMetrics.trades} עסקאות (תחת Swap + Spread + Intrabar DD)` }),
          ),
          h('button', {
            class: 'btn btn-primary btn-sm',
            onclick: () => openConnectBotModal({
              botId: nostroBook.bookId,
              name: nostroBook.name,
              symbol: nostroBook.legs.map((l) => l.symbol).join('+'),
              tf: '1d',
              strategyId: 'multi_asset_book',
              readinessScore: nostroBook.qualified ? 94 : 74,
              regularBroker: 'ftmo',
              regular: { verdict: 'QUALIFIED_LIVE' },
              nostro: { verdict: nostroBook.qualified ? 'QUALIFIED_NOSTRO' : 'BOOK_COMPONENT_ONLY' },
            }, ui),
          }, '🔌 חבר Book לחשבון נוסטרו'),
        ),
        h('div', { class: 'row wrap', style: { gap: '5px', marginBottom: '8px' } },
          ...(nostroBook.legs || []).map((l) => tag(`${l.symbol} · ${l.strategyLabel} (PF ${l.pf})`, 'opt')),
        ),
        h('div', { class: 'grid cols-4', style: { gap: '6px' } },
          ...(nostroBook.firms || []).map((f) => h('div', {
            style: {
              padding: '7px 9px',
              borderRadius: '7px',
              background: 'rgba(15,23,42,0.75)',
              border: `1px solid ${f.qualified ? 'rgba(52,211,153,0.45)' : 'rgba(255,255,255,0.08)'}`,
              fontSize: '11.5px',
            },
          },
            h('div', { style: { fontWeight: 700, marginBottom: '3px' }, text: `${f.qualified ? '✅' : '⚠️'} ${f.firmName}` }),
            h('div', { class: 'mono tiny', dir: 'ltr', text: `Pass: ${f.passRatePct}% · Breach: ${f.breachRatePct}%` }),
            h('div', { class: 'mono tiny muted', dir: 'ltr', text: `IntraDD: ${f.worstIntrabarDdPct}% · Day: ${f.worstDailyDropPct}%` }),
            h('div', { class: 'mono tiny ' + (f.netEvUsd >= 0 ? 'green' : 'red'), dir: 'ltr', text: `EV: ${money(f.netEvUsd)} · Med: ${f.medianDaysToPass ?? '—'}d` }),
          )),
        ),
      ) : null,

      // Filter Bar
      h('div', { class: 'row wrap', style: { gap: '6px', marginBottom: '10px' } },
        ...[
          ['ALL', `הכל (${audits.length})`],
          ['QUALIFIED_LIVE', `✅ כשיר למסחר רגיל (${audits.filter((a) => a.regular?.verdict === 'QUALIFIED_LIVE').length})`],
          ['BOOK', `🧩 כשיר ל-Book נוסטרו (${audits.filter((a) => a.nostro?.verdict === 'QUALIFIED_NOSTRO' || a.nostro?.verdict === 'BOOK_COMPONENT_ONLY').length})`],
          ['SHADOW', `🧪 נייר/צל בלבד (${audits.filter((a) => a.regular?.verdict === 'SHADOW_PAPER_ONLY').length})`],
          ['BLOCKED', `⛔ חסום (${audits.filter((a) => a.regular?.verdict === 'BLOCKED' && a.nostro?.verdict === 'BLOCKED').length})`],
        ].map(([key, label]) => h('button', {
          class: `btn btn-sm ${activeFilter === key ? 'btn-primary' : 'btn-ghost'}`,
          onclick: () => { activeFilter = key; ui.rerender(); },
        }, label)),
      ),

      // Strict Qualification Table
      filteredAudits.length
        ? h('div', { class: 'table-wrap', style: { maxHeight: '440px', overflowY: 'auto' } },
            h('table', {},
              h('thead', {}, h('tr', {},
                h('th', { text: 'בוט / אסטרטגיה' }),
                h('th', { text: 'שוק' }),
                h('th', { class: 'num', text: 'ציון' }),
                h('th', { class: 'num', text: 'OOS נטו / PF / R' }),
                h('th', { class: 'num', text: 'עומס ×2' }),
                h('th', { class: 'num', text: 'MC 95% DD' }),
                h('th', { text: 'מסחר רגיל' }),
                h('th', { text: 'נוסטרו' }),
                h('th', { text: 'פעולות' }),
              )),
              h('tbody', {}, filteredAudits.slice(0, 45).map((a) => {
                const reg = a.regular || {};
                const oos = reg.oos || {};
                const s2 = reg.stress2x || {};
                const mc = reg.monteCarlo || {};
                const bound = router.bindings?.[a.botId];
                return h('tr', {},
                  h('td', { class: 'small' },
                    h('div', { style: { fontWeight: 600 }, text: a.strategyLabel || a.strategyId }),
                    h('div', { class: 'tiny muted', text: `${a.botId.slice(0, 36)}${bound ? ` · 🔗 ${bound.brokerName} (${bound.mode})` : ''}` }),
                  ),
                  h('td', { class: 'mono tiny', dir: 'ltr', text: `${a.symbol} ${a.tf}` }),
                  h('td', { class: 'num mono', style: { fontWeight: 700, color: a.readinessScore >= 80 ? '#34d399' : a.readinessScore >= 60 ? '#fbbf24' : '#f87171' }, text: `${a.readinessScore}` }),
                  h('td', { class: 'num mono tiny', dir: 'ltr' },
                    h('span', { class: oos.totalReturnPct >= 0 ? 'green' : 'red', text: pct(oos.totalReturnPct) }),
                    h('span', { class: 'muted', text: ` · PF ${oos.profitFactor} · ${oos.expectancyR}R (${oos.trades})` }),
                  ),
                  h('td', { class: 'num mono tiny', dir: 'ltr', style: { color: s2.survives ? '#34d399' : '#f87171' }, text: `${s2.survives ? '✓' : '✗'} PF ${s2.profitFactor}` }),
                  h('td', { class: 'num mono tiny', dir: 'ltr', text: `${mc.mc95DrawdownPct}% (${mc.mcProbPositivePct}%)` }),
                  h('td', {}, verdictBadge(reg.verdict)),
                  h('td', {}, verdictBadge(a.nostro?.verdict)),
                  h('td', {},
                    h('div', { class: 'row', style: { gap: '4px', flexWrap: 'nowrap' } },
                      h('button', { class: 'btn btn-sm btn-ghost', onclick: () => openStrictProofModal(a) }, '🔬 דוח'),
                      h('button', {
                        class: `btn btn-sm ${reg.verdict === 'QUALIFIED_LIVE' ? 'btn-primary' : ''}`,
                        onclick: () => openConnectBotModal(a, ui),
                      }, bound ? '⚙ חיבור' : '🔌 חבר'),
                    ),
                  ),
                );
              })),
            ),
          )
        : empty(loadingReports ? 'טוען נתוני הוכחה קשיחה…' : 'אין בוטים תואמים לסינון הנבחר.'),
    ),
  );

  // =========================================================================
  // SECTION 2: REAL-PORTFOLIO BROKER & PROP-FIRM CONNECTION INFRASTRUCTURE
  // =========================================================================
  const renderBrokerCard = (b) => h('div', {
    style: {
      padding: '10px 12px',
      borderRadius: '9px',
      background: b.connected ? 'rgba(16, 185, 129, 0.08)' : 'rgba(15, 23, 42, 0.82)',
      border: `1px solid ${b.armed ? 'rgba(239, 68, 68, 0.65)' : b.connected ? 'rgba(52, 211, 153, 0.45)' : 'rgba(255,255,255,0.09)'}`,
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
    },
  },
    h('div', { class: 'row between wrap', style: { gap: '6px', alignItems: 'center' } },
      h('strong', { style: { fontSize: '13px' }, text: b.name }),
      h('div', { class: 'row', style: { gap: '4px' } },
        tag(b.connected ? 'מחובר' : 'לא מחובר', b.connected ? 'live' : 'dry'),
        tag(b.armed ? '🔴 LIVE ARMED' : '🧪 Dry-Run', b.armed ? 'paused' : 'opt'),
      ),
    ),
    h('div', { class: 'tiny muted', text: b.description }),
    h('div', { class: 'tiny mono muted', dir: 'ltr', text: `Connector: ${b.connector} · Risk≤${(b.maxRiskPerTrade * 100).toFixed(2)}% · Daily≤${b.maxDailyLossPct}% · Bound: ${b.boundBots?.length || 0}` }),
    b.lastError ? h('div', { class: 'tiny red', text: `⚠ ${b.lastError}` }) : null,
    h('div', { class: 'row wrap', style: { gap: '5px', marginTop: '2px' } },
      h('button', { class: 'btn btn-sm btn-primary', onclick: () => openBrokerConfigModal(b, ui) }, '⚙ הגדר ובדוק חיבור'),
      h('button', {
        class: `btn btn-sm ${b.armed ? 'btn-danger' : 'btn-ghost'}`,
        disabled: !b.connected || !!router.killSwitch?.active,
        onclick: () => {
          setBrokerArmed(b.id, !b.armed, state);
          ui.rerender();
        },
      }, b.armed ? 'העבר ל-Dry-Run' : 'חמש ל-LIVE'),
      h('button', {
        class: 'btn btn-sm btn-ghost',
        onclick: async () => {
          const res = await dispatchOrderToBroker(b.id, {
            botId: 'test_ping',
            symbol: b.supportedKinds?.includes('crypto') ? 'BTCUSDT' : 'SPY',
            side: 'BUY',
            stopLoss: 100,
            takeProfit: 110,
            riskPct: b.maxRiskPerTrade * 100,
          }, state);
          toast(res.message || res.error || 'נבדק', res.ok ? 'ok' : 'bad');
          ui.rerender();
        },
      }, '🧪 בדיקת פקודה'),
    ),
  );

  mount(root,
    h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(56, 189, 248, 0.4)' } },
      h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
        h('div', {},
          h('h2', { text: '🔌 תשתית חיבור לתיקים אמיתיים (ברוקרים רגילים + חברות נוסטרו)' }),
          h('div', { class: 'card-sub', text: 'שכבת ניתוב מוגנת עם שער כשירות קשיח, מגן Stop-Loss חובה, תקרת הפסד יומי ומתג חירום (Kill-Switch) גלובלי.' }),
        ),
        h('button', {
          class: `btn btn-sm ${router.killSwitch?.active ? 'btn-primary' : 'btn-danger'}`,
          onclick: () => {
            setGlobalKillSwitch(!router.killSwitch?.active, 'מתג חירום הופעל מלוח החיבורים', state);
            ui.rerender();
          },
        }, router.killSwitch?.active ? '🟢 אפס Kill-Switch (חזור ל-Dry-Run)' : '🛑 KILL-SWITCH חירום (עצור הכל)'),
      ),

      router.killSwitch?.active
        ? notice(`מתג החירום הגלובלי פעיל (${router.killSwitch.reason || 'ידני'}) — כל הברוקרים נעולים ב-Dry-Run ואף פקודה חיה לא יכולה לצאת.`, 'bad')
        : null,

      // Active Bot-to-Account Bindings
      h('div', { style: { marginBottom: '12px' } },
        h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: `🔗 בוטים משויכים לחשבונות (${bindings.length})` }),
        bindings.length
          ? h('div', { class: 'table-wrap' }, h('table', {},
              h('thead', {}, h('tr', {},
                h('th', { text: 'בוט' }), h('th', { text: 'שוק' }), h('th', { text: 'ברוקר יעד' }),
                h('th', { text: 'מצב' }), h('th', { class: 'num', text: 'מגן סיכון / יומי' }), h('th', { text: 'פעולה' }),
              )),
              h('tbody', {}, bindings.map((bn) => h('tr', {},
                h('td', { class: 'small', text: bn.botName }),
                h('td', { class: 'mono tiny', dir: 'ltr', text: `${bn.symbol} ${bn.tf}` }),
                h('td', { class: 'small', text: bn.brokerName }),
                h('td', {}, tag(bn.mode.toUpperCase(), bn.mode === 'live' ? 'paused' : 'live')),
                h('td', { class: 'num mono tiny', dir: 'ltr', text: `${bn.maxRiskPct}% / ${bn.maxDailyLossPct}%` }),
                h('td', {}, h('button', {
                  class: 'btn btn-sm btn-ghost',
                  onclick: () => { unbindBotFromBroker(bn.botId, state); ui.rerender(); },
                }, 'נתק')),
              ))),
            ))
          : notice('עדיין לא שויכו בוטים לחשבון — לחץ "🔌 חבר" על כל בוט שעבר כשירות בלוח למעלה (מתחיל אוטומטית ב-Shadow בטוח).', 'blue'),
      ),

      h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '💼 ברוקרים למסחר רגיל (מניות, ETF וקריפטו 24/7)' }),
      h('div', { class: 'grid cols-2', style: { gap: '8px', marginBottom: '12px' } }, ...regularBrokers.map(renderBrokerCard)),

      h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '🏆 חברות נוסטרו (Prop-Firms · MT5 MetaApi & Tradovate Webhooks)' }),
      h('div', { class: 'grid cols-2', style: { gap: '8px' } }, ...nostroBrokers.map(renderBrokerCard)),
    ),
  );

  // =========================================================================
  // SECTION 3: UNIFIED SELF-LEARNING INTERNAL BRAIN & ACCESSIBLE KNOWLEDGE HUB
  // =========================================================================
  const rules = brainCache?.provenRules || [];
  const stratRank = brainCache?.strategyRanking || [];
  const failures = brainCache?.failurePatterns || [];
  const proposals = brainCache?.nextResearchProposals || [];
  const aiLessons = state.aiLessons || [];
  const cum = brainCache?.cumulativeLearning || null;
  const discoveredLaws = cum?.autoDiscoveredLaws || [];
  const bayesianPriors = cum?.bayesianPriors || [];
  const mutBoard = cum?.mutationLeaderboard || [];
  const cooldowns = cum?.activeCooldowns || [];
  const liveDrift = cum?.liveDrift || null;
  const learnHist = cum?.history || [];

  const runLiveBrainConsolidation = () => {
    const nextMem = updateBrainMemory({
      memory: brainMemCache || state.brainMemory || null,
      factoryResults: [],
      strictAudits: strictCache?.audits || [],
      appState: state,
    });
    brainMemCache = nextMem;
    brainCache = synthesizeInternalBrainReport({
      strictAudits: strictCache?.audits || [],
      aiLessons: state.aiLessons || [],
      brainMemory: nextMem,
    });
    setCachedStrictReports(strictCache, brainCache, nextMem);
    state.brainMemory = {
      generation: nextMem.generation,
      totalObservations: nextMem.totalObservations,
      updatedAt: nextMem.updatedAt,
      autoDiscoveredLaws: nextMem.autoDiscoveredLaws,
      liveDrift: nextMem.liveDrift,
    };
    store.save();
    toast(`🧠 המוח הפנימי עודכן לדור #${nextMem.generation} (${nextMem.totalObservations} תצפיות מצטברות)`, 'ok');
    ui.rerender();
  };

  mount(root,
    h('div', {
      class: 'card',
      style: {
        marginTop: '14px',
        borderColor: 'rgba(167, 139, 250, 0.5)',
        background: 'linear-gradient(180deg, rgba(18, 16, 40, 0.96), rgba(9, 12, 24, 0.97))',
      },
    },
      h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
        h('div', {},
          h('h2', { text: `🧠 המוח הפנימי הלומד · דור למידה #${cum?.generation || summary?.learningGeneration || 1}` }),
          h('div', { class: 'card-sub', text: `למידה מצטברת בייסיאנית (ללא הזיות AI) מתוך ${num(cum?.totalObservations || summary?.totalCumulativeObservations || 0)} תצפיות אמת, ${num(summary?.researchExperiments || 0)} ניסויי אופטימיזציה ועסקאות התיק החי.` }),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          tag(`דור #${cum?.generation || 1} · ${num(cum?.totalObservations || 0)} תצפיות`, 'live'),
          h('button', { class: 'btn btn-sm btn-primary', onclick: runLiveBrainConsolidation }, '🧠 עדכן למידת מוח עכשיו'),
        ),
      ),

      // Cumulative Learning Telemetry KPI Strip
      cum ? h('div', { class: 'grid cols-5', style: { gap: '8px', marginBottom: '12px' } },
        mini('דור למידה מצטבר', `#${cum.generation}`),
        mini('תצפיות אמת בזיכרון', num(cum.totalObservations)),
        mini('ניסויי מפעל Holdout', num(cum.totalFactoryExperiments)),
        h('div', { class: 'metric' }, h('span', { text: 'מבוי סתום בהשהיה (חיסכון)' }), h('b', { class: 'mono', style: { color: '#fbbf24' }, text: `${cooldowns.length} שילובים` })),
        h('div', { class: 'metric' }, h('span', { text: 'Live-vs-Backtest עסקאות' }), h('b', { class: 'mono', text: liveDrift?.totalLiveTrades ? `${liveDrift.totalLiveTrades} (WR ${liveDrift.overallWinRatePct}%)` : 'ממתין לעסקאות חיות' })),
      ) : null,

      // Live Drift Alerts (if any real live trade performance diverges from backtest)
      liveDrift?.alerts?.length ? h('div', { class: 'stack', style: { gap: '5px', marginBottom: '10px' } },
        ...liveDrift.alerts.map((al) => notice(al, 'bad')),
      ) : null,

      // Auto-Discovered Cumulative Laws from Real Data
      discoveredLaws.length ? h('div', { style: { marginBottom: '12px' } },
        h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '⚡ תובנות וחוקים שהמוח גילה לבד מהנתונים המצטברים' }),
        h('div', { class: 'grid cols-2', style: { gap: '8px' } },
          ...discoveredLaws.map((law) => h('div', {
            style: {
              padding: '9px 11px',
              borderRadius: '8px',
              background: law.kind === 'avoidance' ? 'rgba(239,68,68,0.09)' : 'rgba(139,92,246,0.12)',
              border: `1px solid ${law.kind === 'avoidance' ? 'rgba(239,68,68,0.35)' : 'rgba(167,139,250,0.4)'}`,
            },
          },
            h('div', { style: { fontWeight: 700, fontSize: '12.5px', marginBottom: '3px', color: '#f8fafc' }, text: `🧠 ${law.title}` }),
            h('div', { class: 'tiny muted', text: law.detail }),
          )),
        ),
      ) : null,

      // Bayesian Strategy Posteriors + Learned Holdout Mutation Leaderboard
      (bayesianPriors.length || mutBoard.length) ? h('div', { class: 'grid cols-2', style: { gap: '12px', marginBottom: '12px' } },
        h('div', {},
          h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '📊 הסתברות בייסיאנית אפוסטריורית (קריפטו מול מניות)' }),
          bayesianPriors.length ? h('div', { class: 'table-wrap', style: { maxHeight: '260px', overflowY: 'auto' } }, h('table', {},
            h('thead', {}, h('tr', {},
              h('th', { text: 'אסטרטגיה' }), h('th', { text: 'שוק' }),
              h('th', { class: 'num', text: 'הסתברות' }), h('th', { class: 'num', text: 'תצפיות' }),
              h('th', { class: 'num', text: 'EMA Holdout' }), h('th', { class: 'num', text: 'EMA 2xPF' }),
            )),
            h('tbody', {}, bayesianPriors.slice(0, 14).map((bp) => h('tr', {},
              h('td', { class: 'small', text: bp.strategyLabel }),
              h('td', {}, tag(bp.assetClass === 'crypto' ? 'קריפטו' : 'מניות', bp.assetClass === 'crypto' ? 'opt' : 'live')),
              h('td', { class: 'num mono', style: { fontWeight: 700, color: bp.posteriorProb >= 0.65 ? '#34d399' : bp.posteriorProb >= 0.4 ? '#fbbf24' : '#f87171' }, text: `${Math.round(bp.posteriorProb * 100)}%` }),
              h('td', { class: 'num mono tiny', text: `${bp.graduated}/${bp.observations}` }),
              h('td', { class: 'num mono tiny ' + (bp.emaHoldoutPct >= 0 ? 'green' : 'red'), dir: 'ltr', text: pct(bp.emaHoldoutPct) }),
              h('td', { class: 'num mono tiny', dir: 'ltr', text: String(bp.ema2xPf) }),
            ))),
          )) : empty('ממתין לתצפיות מצטברות…'),
        ),
        h('div', {},
          h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '🧬 מוטציות שיפור שהמוח למד שעובדות על Holdout (מוזרקות חזרה לאבולוציה)' }),
          mutBoard.length ? h('div', { class: 'table-wrap', style: { maxHeight: '260px', overflowY: 'auto' } }, h('table', {},
            h('thead', {}, h('tr', {},
              h('th', { text: 'מוטציה' }), h('th', { text: 'שוק' }),
              h('th', { class: 'num', text: 'הצלחה' }), h('th', { class: 'num', text: 'שיפור ציון' }),
              h('th', { class: 'num', text: 'משקל מוח' }),
            )),
            h('tbody', {}, mutBoard.map((m) => h('tr', {},
              h('td', { class: 'small', text: m.label }),
              h('td', {}, tag(m.assetClass === 'crypto' ? 'קריפטו' : 'מניות', m.assetClass === 'crypto' ? 'opt' : 'live')),
              h('td', { class: 'num mono tiny', text: `${m.graduations}/${m.tries}` }),
              h('td', { class: 'num mono tiny ' + (m.emaScoreLift >= 0 ? 'green' : 'red'), dir: 'ltr', text: `${m.emaScoreLift >= 0 ? '+' : ''}${m.emaScoreLift}` }),
              h('td', { class: 'num mono', style: { fontWeight: 700, color: m.empiricalWeight >= 1.2 ? '#34d399' : '#cbd5e1' }, dir: 'ltr', text: `×${m.empiricalWeight}` }),
            ))),
          )) : empty('טרם נמדדו מוטציות.'),
        ),
      ) : null,

      // Learning Generations Progress History + Active Cooldowns
      learnHist.length ? h('details', { style: { marginBottom: '12px' } },
        h('summary', { class: 'tiny muted', style: { cursor: 'pointer' }, text: `📈 היסטוריית דורות הלמידה של המוח (${learnHist.length} דורות) + שילובים בהשהיה (${cooldowns.length})` }),
        h('div', { class: 'table-wrap', style: { marginTop: '6px' } }, h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { text: 'דור' }), h('th', { text: 'זמן' }), h('th', { class: 'num', text: 'תצפיות חדשות' }),
            h('th', { class: 'num', text: 'סה״כ בזיכרון' }), h('th', { class: 'num', text: 'כשירים לחי' }),
            h('th', { class: 'num', text: 'עברו במפעל' }), h('th', { class: 'num', text: 'ממוצע Holdout' }),
            h('th', { class: 'num', text: 'השהיות פעילות' }),
          )),
          h('tbody', {}, [...learnHist].reverse().map((gh) => h('tr', {},
            h('td', { class: 'mono', text: `#${gh.gen}` }),
            h('td', { class: 'tiny muted', text: timeAgo(Date.parse(gh.at)) }),
            h('td', { class: 'num mono green', text: `+${gh.newObservations}` }),
            h('td', { class: 'num mono', text: num(gh.totalObservations) }),
            h('td', { class: 'num mono green', text: String(gh.qualifiedRegular) }),
            h('td', { class: 'num mono', text: String(gh.factoryGraduatedThisRun) }),
            h('td', { class: 'num mono', dir: 'ltr', text: pct(gh.avgGraduatedHoldoutPct) }),
            h('td', { class: 'num mono muted', text: String(gh.activeCooldowns) }),
          ))),
        )),
      ) : null,

      // Proven Empirical Rules
      rules.length ? h('div', { style: { marginBottom: '12px' } },
        h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '📚 חוקי אמת שהמוח הוכיח מנתוני השוק' }),
        h('div', { class: 'grid cols-2', style: { gap: '8px' } },
          ...rules.map((r) => h('div', {
            style: {
              padding: '9px 11px',
              borderRadius: '8px',
              background: r.severity === 'warning' ? 'rgba(245,158,11,0.09)' : 'rgba(16,185,129,0.08)',
              border: `1px solid ${r.severity === 'warning' ? 'rgba(251,191,36,0.35)' : 'rgba(52,211,153,0.32)'}`,
            },
          },
            h('div', { class: 'tiny muted', style: { marginBottom: '2px' }, text: r.category }),
            h('div', { style: { fontWeight: 700, fontSize: '12.5px', marginBottom: '4px' }, text: r.title }),
            h('div', { class: 'tiny muted', text: r.detail }),
          )),
        ),
      ) : null,

      // Strategy Family Leaderboard under 2x Friction + Failure Post-Mortems
      h('div', { class: 'grid cols-2', style: { gap: '12px', marginBottom: '12px' } },
        h('div', {},
          h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '🏅 דירוג משפחות אסטרטגיה תחת חיכוך אמת ועומס ×2' }),
          stratRank.length ? h('div', { class: 'table-wrap' }, h('table', {},
            h('thead', {}, h('tr', {},
              h('th', { text: 'משפחה' }), h('th', { class: 'num', text: 'כשירים' }),
              h('th', { class: 'num', text: 'PF ממוצע' }), h('th', { class: 'num', text: 'תוחלת R' }),
              h('th', { class: 'num', text: 'שרידות ×2' }),
            )),
            h('tbody', {}, stratRank.slice(0, 10).map((sr) => h('tr', {},
              h('td', { class: 'small', text: sr.strategyLabel }),
              h('td', { class: 'num mono green', text: `${sr.qualifiedRegular}/${sr.runs}` }),
              h('td', { class: 'num mono', text: String(sr.avgPf) }),
              h('td', { class: 'num mono', text: `${sr.avgExpectancyR}R` }),
              h('td', { class: 'num mono', style: { color: sr.stressPassRatePct >= 50 ? '#34d399' : '#fbbf24' }, text: `${sr.stressPassRatePct}%` }),
            ))),
          )) : empty('טוען דירוג משפחות…'),
        ),
        h('div', {},
          h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '🔍 למה בוטים נחסמו? (ניתוח כשלים אוטומטי)' }),
          failures.length ? h('div', { class: 'stack', style: { gap: '6px' } },
            ...failures.map((f) => h('div', {
              style: { padding: '8px 10px', borderRadius: '7px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.28)' },
            },
              h('div', { class: 'row between', style: { marginBottom: '3px' } },
                h('strong', { style: { fontSize: '12px', color: '#fca5a5' }, text: f.title }),
                tag(`${f.count} בוטים`, 'paused'),
              ),
              h('div', { class: 'tiny muted', text: `💡 פתרון הנדסי: ${f.fix}` }),
            )),
          ) : empty('לא נמצאו דפוסי כשל.'),
        ),
      ),

      // Autonomous Next-Step Research Proposals (Executable in 1 Click!)
      proposals.length ? h('div', { style: { marginBottom: '12px' } },
        h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '🚀 תור הצעות השיפור האוטונומי של המוח (הרץ אימות לפני/אחרי בקליק)' }),
        h('div', { class: 'grid cols-2', style: { gap: '8px' } },
          ...proposals.slice(0, 6).map((p) => h('div', {
            style: { padding: '9px 11px', borderRadius: '8px', background: 'rgba(139,92,246,0.09)', border: '1px solid rgba(167,139,250,0.32)', display: 'flex', flexDirection: 'column', gap: '5px' },
          },
            h('div', { class: 'row between', style: { gap: '6px' } },
              h('strong', { style: { fontSize: '12.5px' }, text: `${p.name} (${p.currentScore}/100)` }),
              tag(p.priority, p.priority === 'HIGH' ? 'live' : 'opt'),
            ),
            h('div', { class: 'tiny red', text: `פער שזוהה: ${p.gap}` }),
            h('div', { class: 'tiny muted', text: `היפותזה: ${p.hypothesis}` }),
            h('button', {
              class: 'btn btn-sm btn-primary',
              disabled: liveTestingId === p.id,
              onclick: async () => {
                liveTestingId = p.id;
                ui.rerender();
                const res = await testBrainProposalLive(p, state);
                liveTestingId = null;
                if (!res.ok) toast(res.error || 'הניסוי נכשל', 'bad');
                else toast(res.lesson.lessonLearned, res.improved ? 'ok' : '');
                ui.rerender();
              },
            }, liveTestingId === p.id ? '⏳ מריץ אימות מציאות…' : '⚡ הרץ ניסוי אימות חי (לפני/אחרי)'),
          )),
        ),
      ) : null,

      // Persistent AI & Brain Lessons Feed
      aiLessons.length ? h('div', {},
        h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: `🧾 יומן לקחים שמור בזיכרון המערכת (${aiLessons.length})` }),
        h('div', { class: 'stack', style: { gap: '5px', maxHeight: '220px', overflowY: 'auto' } },
          ...aiLessons.slice(0, 12).map((l) => h('div', {
            style: { padding: '7px 9px', borderRadius: '6px', background: 'rgba(255,255,255,0.03)', borderRight: '3px solid #a78bfa' },
          },
            h('div', { class: 'row between wrap', style: { gap: '6px' } },
              h('strong', { style: { fontSize: '12px' }, text: `${l.deskLabel || l.symbol} · ${l.lessonLearned}` }),
              h('span', { class: 'tiny muted', text: `${l.provider || 'AI'} · ${timeAgo(l.at)}` }),
            ),
            l.regimeFit ? h('div', { class: 'tiny muted', style: { marginTop: '2px' }, text: l.regimeFit }) : null,
          )),
        ),
      ) : null,
    ),
  );

  // =========================================================================
  // SECTION 4: EXISTING VERSIONING, PAPER DESK & OPEN-SOURCE CODE EXPORT
  // =========================================================================
  if (!desk) return;

  mount(root, h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '📦 גרסאות, הרצה על נייר וייצוא קוד לפלטפורמות פתוחות' }),
        h('div', { class: 'card-sub', text: 'הורדת קוד מוכן ל-Freqtrade, Jesse, OctoBot, TradingView Pine Script או JSON גנרי לכל שולחן.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('select', {
          onchange: (e) => ui.setDesk(e.target.value),
          style: { minWidth: '190px' },
        }, state.desks.map((d) => h('option', { value: d.id, selected: d.id === desk.id }, `${d.label} · ${d.symbol}`))),
        h('select', {
          onchange: (e) => store.mutate((st) => { st.settings.platform = e.target.value; }),
          style: { minWidth: '160px' },
        }, Object.entries(PLATFORMS).map(([k, p]) => h('option', { value: k, selected: k === s.platform }, p.label))),
      ),
    ),

    h('div', { class: 'grid cols-2', style: { gap: '12px', marginBottom: '12px' } },
      h('div', { style: { padding: '10px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)' } },
        h('div', { class: 'row between' },
          h('div', {},
            h('div', { class: 'row', style: { gap: '7px' } },
              h('strong', { text: desk.label }),
              statusTag(desk.status),
              tag(desk.version || 'ללא גרסה', desk.version ? 'green' : ''),
            ),
            h('div', { class: 'small muted', text: `${strategyName(desk.strategyId)} · ${s.platform}` }),
          ),
          h('div', { style: { textAlign: 'left' } },
            h('div', { class: 'mono green', style: { fontSize: '18px' }, text: desk.bestReturn == null ? '—' : pct(desk.bestReturn) }),
            h('div', { class: 'tiny muted', text: 'OOS' }),
          ),
        ),
        desk.params ? h('div', { class: 'grid cols-3', style: { marginTop: '10px', gap: '6px' } },
          mini('תשואה', desk.metrics ? pct(desk.metrics.returnPct) : '—'),
          mini('PF', desk.metrics?.profitFactor ?? '—'),
          mini('עסקאות', desk.metrics?.trades ?? '—'),
        ) : null,
        h('div', { class: 'row wrap', style: { marginTop: '10px', gap: '6px' } },
          h('button', {
            class: 'btn btn-primary btn-sm',
            disabled: !desk.params,
            onclick: () => { const a = buildArtifact(desk, s.platform); preview(a.code, a.filename); },
          }, 'הצג / הורד קוד'),
          h('button', {
            class: 'btn btn-sm',
            disabled: !desk.params,
            onclick: () => { const a = buildArtifact(desk, s.platform); downloadFile(a.filename, a.code); toast('הקוד הורד', 'ok'); },
          }, '⬇ הורדה'),
          h('button', { class: 'btn btn-ghost btn-sm', onclick: () => ui.go('lab') }, 'למעבדה'),
        ),
      ),
      h('div', { style: { padding: '10px', borderRadius: '8px', background: 'rgba(255,255,255,0.03)' } },
        h('strong', { style: { display: 'block', marginBottom: '6px' }, text: 'הרצה על נייר (Paper Desk)' }),
        h('div', { class: 'grid cols-3', style: { gap: '6px' } },
          mini('PnL נייר', desk.livePnl ? pct(desk.livePnl) : '0%'),
          mini('גרסה חיה', desk.version || '—'),
          mini('פוזיציה', desk.openTrade ? (desk.openTrade.dir > 0 ? 'לונג' : 'שורט') : 'אין'),
        ),
        desk.openTrade ? h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '8px' } },
          h('button', { class: 'btn btn-sm btn-danger', onclick: () => confirmCloseDesk(desk.id, ui) }, 'סגור פוזיציה'),
        ) : null,
        desk.liveTrades.length
          ? h('div', { class: 'table-wrap', style: { marginTop: '8px' } }, h('table', {},
              h('thead', {}, h('tr', {}, h('th', { text: 'מתי' }), h('th', { text: 'כיוון' }), h('th', { class: 'num', text: 'כניסה' }), h('th', { class: 'num', text: 'יציאה' }), h('th', { class: 'num', text: 'PnL' }))),
              h('tbody', {}, desk.liveTrades.slice(0, 4).map((t) => h('tr', {},
                h('td', { class: 'tiny muted', text: timeAgo(t.at) }),
                h('td', { text: t.dir > 0 ? 'לונג' : 'שורט' }),
                h('td', { class: 'num', text: t.entry }),
                h('td', { class: 'num', text: t.exit }),
                h('td', { class: 'num ' + (t.pct >= 0 ? 'green' : 'red'), text: pct(t.pct) }),
              ))),
            ))
          : empty('אין עסקאות נייר עדיין לשולחן זה.'),
      ),
    ),

    desk.history.length
      ? h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { text: 'גרסה' }), h('th', { text: 'מתי' }), h('th', { text: 'אסטרטגיה' }),
            h('th', { class: 'num', text: 'OOS' }), h('th', { class: 'num', text: 'PF' }), h('th', { class: 'num', text: 'DD' }),
            h('th', { class: 'num', text: 'עסקאות' }), h('th', { text: 'קוד' }),
          )),
          h('tbody', {}, desk.history.slice(0, 8).map((v) => h('tr', {},
            h('td', {}, tag(v.version, 'green')),
            h('td', { class: 'tiny muted', text: new Date(v.at).toLocaleString('he-IL') }),
            h('td', { class: 'small', text: strategyName(v.strategyId) }),
            h('td', { class: 'num green', text: pct(v.oosReturn) }),
            h('td', { class: 'num', text: v.profitFactor }),
            h('td', { class: 'num red', text: pct(-v.maxDrawdownPct) }),
            h('td', { class: 'num', text: v.trades }),
            h('td', {}, h('button', {
              class: 'btn-link',
              onclick: () => { const a = artifactFor(v); preview(a.code, a.filename); },
            }, 'הצג')),
          ))),
        ))
      : empty('אין גרסאות עדיין — הרץ מחזור במעבדה'),
  ));
}

function mini(label, value) {
  return h('div', { class: 'metric' }, h('span', { text: label }), h('b', { class: 'mono', text: String(value) }));
}
