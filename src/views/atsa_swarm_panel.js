// Alta Capital × ATSA 24/7 AI Quant Swarm Command Center Panel
// Mounted in #/bots (dedicated tab "🧬 צוות קוואנט AI") and deep-linked from #/research & #/overview.
//
// Displays:
//   1. Live Hunt Controls (Real-Market Swarm Hunt, Optional LLM Ideation, ATSA --demo Proof, JSON Bot Export)
//   2. 7-Test Brutal Robustness Funnel (including 30% unseen OOS, 2x Cost Stress & Deflated Sharpe Ratio >= 0.90)
//   3. 6 Specialist Quant Agents + Strategy Evolver Live Scorecard
//   4. Pure-Statistics Quant Analyst Brief (Hurst, Variance Ratio, Half-Life, Fair-Value Gap, Shock Study)
//   5. Active Survivors Leaderboard with Live `signal_now`, Readable DSL Rules, Cluster Variants & 1-Click Bot Binding
//   6. Fresh-Data Demotion Graveyard & Killed Overfit Traps (full transparency)

import { store } from '../store.js';
import { h, pct, num, section, tag, notice, toast, downloadFile, openModal } from '../ui.js';
import { getCandles } from '../market.js';
import { chatDetailed as callLlm } from '../llm.js';
import { detectIntelArcOllama, callOllamaArc } from '../ollama_arc.js';
import {
  DEFAULT_ATSA_GATE,
  runAtsaSwarmHunt,
  buildDemoMarkets,
} from '../atsa_quant_swarm.js';

let reportCache = null;
let loadingReport = false;
let reportAttempted = false;
let huntingLive = false;
let huntingDemo = false;
let useLlmToggle = false;
let lastRunMode = 'real'; // 'real' | 'demo'

const DEFAULT_HUNT_SYMBOLS = ['BTC', 'ETH', 'SOL', 'SPY', 'NVDA'];

export async function loadAtsaWinnersReport({ force = false } = {}) {
  if (!force && (reportCache || reportAttempted)) return reportCache;
  if (loadingReport) return reportCache;
  loadingReport = true;
  reportAttempted = true;
  try {
    const r = await fetch('./data/research/atsa-winners-latest.json', { cache: 'no-store' });
    if (r.ok) {
      reportCache = await r.json();
    }
  } catch {
    // Non-fatal; user can run a live hunt in-browser
  } finally {
    loadingReport = false;
  }
  return reportCache;
}

function getActiveReport() {
  return store.state?.atsaSwarm?.latestReport || reportCache;
}

function saveReportToState(report) {
  if (!store.state.atsaSwarm) store.state.atsaSwarm = {};
  store.state.atsaSwarm.latestReport = report;
  store.state.atsaSwarm.updatedAt = Date.now();
  store.save(true);
}

function openWinnerJsonModal(winner) {
  const jsonText = JSON.stringify(winner, null, 2);
  const body = h('div', { class: 'stack', style: { gap: '10px' } },
    notice('פורמט ATSA סטנדרטי לקריאה ישירה מכל בוט מסחר (Python / Node / Freqtrade / Webhook). מכיל את כללי ה-DSL הקריאים, אות בזמן אמת (`signal_now`) ומדדי השרידות.', 'blue'),
    h('pre', {
      dir: 'ltr',
      style: {
        margin: 0,
        padding: '12px',
        borderRadius: '8px',
        background: 'rgba(2,6,23,0.9)',
        border: '1px solid rgba(148,163,184,0.25)',
        fontSize: '11.5px',
        maxHeight: '380px',
        overflow: 'auto',
        color: '#e2e8f0',
      },
      text: jsonText,
    }),
    h('div', { class: 'row', style: { gap: '8px' } },
      h('button', {
        class: 'btn btn-primary btn-sm',
        onclick: () => {
          navigator.clipboard?.writeText(jsonText).then(() => toast('ה-JSON הועתק ללוח!', 'ok')).catch(() => {});
        },
      }, '📋 העתק JSON'),
      h('button', {
        class: 'btn btn-sm',
        onclick: () => {
          downloadFile(`atsa_winner_${winner.symbol}_${winner.id}.json`, jsonText);
          toast('קובץ האסטרטגיה הורד', 'ok');
        },
      }, '⬇ הורד קובץ JSON'),
    ),
  );
  openModal(`🏆 ATSA Bot JSON — ${winner.symbol} · ${winner.name}`, body, { wide: true });
}

function formatRuleSummary(rules) {
  const parts = [];
  if (rules?.entry_long) parts.push(`LONG: ${rules.entry_long}`);
  if (rules?.exit_long) parts.push(`EXIT: ${rules.exit_long}`);
  if (rules?.entry_short) parts.push(`SHORT: ${rules.entry_short}`);
  const meta = [];
  if (rules?.stop_loss) meta.push(`SL ${(rules.stop_loss * 100).toFixed(0)}%`);
  if (rules?.take_profit) meta.push(`TP ${(rules.take_profit * 100).toFixed(0)}%`);
  if (rules?.max_hold_bars) meta.push(`MaxHold ${rules.max_hold_bars}d`);
  if (meta.length) parts.push(meta.join(' · '));
  return parts.join(' | ');
}

function signalTag(sig) {
  if (sig === 'LONG') return tag('🟢 LONG (בפתיחה הבאה)', 'live');
  if (sig === 'SHORT') return tag('🔴 SHORT (בפתיחה הבאה)', 'paused');
  return tag('⚪ FLAT', '');
}

async function runBrowserLiveHunt(ui, { demo = false } = {}) {
  if (huntingLive || huntingDemo) return;
  if (demo) huntingDemo = true;
  else huntingLive = true;
  ui.rerender();

  try {
    let datasets = [];
    if (demo) {
      datasets = buildDemoMarkets(1600);
      lastRunMode = 'demo';
    } else {
      lastRunMode = 'real';
      const fetched = await Promise.all(
        DEFAULT_HUNT_SYMBOLS.map(async (sym) => {
          try {
            const res = await getCandles(sym, '1d');
            const bars = Array.isArray(res) ? res : (res?.candles || []);
            if (bars.length >= 200) {
              return {
                symbol: sym,
                candles: bars,
                periodsPerYear: /BTC|ETH|SOL/i.test(sym) ? 365 : 252,
                source: res?.provider || 'Live Market Feed',
              };
            }
          } catch {}
          return null;
        }),
      );
      datasets = fetched.filter(Boolean);
    }

    if (!datasets.length) {
      toast('לא ניתן היה לטעון נרות היסטוריים חיים כרגע — מוצג דוח האמת האחרון.', 'bad');
      return;
    }

    const prevWinners = demo ? [] : (getActiveReport()?.winners || []);
    const arcCheck = (!demo && useLlmToggle) ? await detectIntelArcOllama().catch(() => null) : null;
    const llmCallFn = (!demo && useLlmToggle)
      ? async ({ system, prompt }) => {
          if (arcCheck?.online && arcCheck.preferredModel) {
            const localOut = await callOllamaArc({
              system,
              prompt,
              model: store.state?.launchDesk?.ollamaModel || arcCheck.preferredModel,
              maxTokens: 900,
              temperature: 0.7,
            });
            if (localOut?.ok && localOut.text) return localOut.text;
          }
          const out = await callLlm({
            system,
            messages: [{ role: 'user', content: prompt }],
            maxTokens: 900,
            temperature: 0.7,
          });
          return out?.text || '';
        }
      : null;

    const report = await runAtsaSwarmHunt({
      datasets,
      previousWinners: prevWinners,
      gateCfg: DEFAULT_ATSA_GATE,
      generations: 3,
      llmCallFn,
    });

    if (!demo) {
      reportCache = report;
      saveReportToState(report);
    } else {
      reportCache = report;
    }

    store.log(
      'ok',
      demo ? '🧪 ATSA Demo Hunt' : '🧬 ATSA 24/7 Quant Swarm',
      `נבדקו ${report.funnel.totalTested} אסטרטגיות ב-${report.durationMs}ms · שרדו ${report.funnel.distinctSurvivors} מובחנות (DSR≥0.90) · הודחו ${report.demoted.length}`,
    );
    toast(
      `ציד הושלם ב-${(report.durationMs / 1000).toFixed(1)} שנ׳: ${report.funnel.totalTested} רעיונות → ${report.funnel.distinctSurvivors} שורדים מובחנים!`,
      'ok',
    );
  } catch (err) {
    toast(`שגיאה בהרצת צוות הקוואנט: ${err.message}`, 'bad');
  } finally {
    huntingLive = false;
    huntingDemo = false;
    ui.rerender();
  }
}

export function renderAtsaSwarmSection(ui, onBindWinner) {
  if (!reportCache && !loadingReport && !reportAttempted) {
    loadAtsaWinnersReport().then((rData) => { if (rData) ui?.rerender?.(); });
  }

  const report = getActiveReport();
  const funnel = report?.funnel;
  const winners = report?.winners || [];
  const demoted = report?.demoted || [];
  const agents = report?.agents || [];
  const briefs = report?.briefs || [];
  const killed = report?.killedSamples || [];

  const funnelSteps = funnel ? [
    { label: 'כל האסטרטגיות שנבדקו (6 סוכנים + 3 דורות אבולוציה)', count: funnel.totalTested, color: '#94a3b8' },
    { label: 'מבחן 1: מינימום 20 עסקאות (סינון מדגם מזליקי)', count: funnel.passedTrades, color: '#60a5fa' },
    { label: 'מבחן 2: Sharpe In-Sample ≥ 0.50', count: funnel.passedSharpeIs, color: '#38bdf8' },
    { label: 'מבחן 3: Sharpe Out-of-Sample ≥ 0.50 (30% אחרונים שלא נראו!)', count: funnel.passedSharpeOos, color: '#818cf8' },
    { label: 'מבחן 4: Max Drawdown ≤ 35%', count: funnel.passedDrawdown, color: '#a78bfa' },
    { label: 'מבחן 5: Walk-Forward ≥ 60% חלונות חיוביים', count: funnel.passedWf, color: '#c084fc' },
    { label: 'מבחן 6: שורד עומס ×2 עמלות וסליפג׳ (Sharpe ≥ 0.25)', count: funnel.passedStress2x, color: '#fbbf24' },
    { label: 'מבחן 7: Deflated Sharpe Ratio ≥ 0.90 (אנטי Data-Mining)', count: funnel.passedDsr, color: '#34d399' },
    { label: '🏆 שורדים מובחנים (קיבוץ קורלציה — קצה ייחודי בלבד)', count: funnel.distinctSurvivors, color: '#10b981' },
  ] : [];

  const maxCount = Math.max(1, funnel?.totalTested || 1);

  const mainCard = section(
    '🧬 צוות קוואנט AI 24/7 — ATSA (6 סוכנים · 7 מבחני שרידות · הדחה אוטומטית)',
    'שילוב מלא של ארכיטקטורת roan-maverick/ai-trading-strategy-agents: 6 סוכני מחקר מומחים + אבולוציה של 3 דורות, בדיקת DSL בטוחה ללא eval על שנות נתוני אמת, 7 מבחנים אכזריים כולל Deflated Sharpe Ratio ועומס ×2 עלויות, והדחה אוטומטית של זוכים שנשחקים על נתונים טריים.',
    h('div', { class: 'stack', style: { gap: '12px' } },
      // Controls bar
      h('div', { class: 'row between wrap', style: { gap: '8px', alignItems: 'center' } },
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          report ? tag(`נבדקו ${funnel.totalTested} אסטרטגיות ב-${report.durationMs}ms`, 'live') : tag('טוען דוח ציד אחרון…', 'opt'),
          report ? tag(`🏆 ${winners.length} שורדים מובחנים`, winners.length > 0 ? 'live' : 'opt') : null,
          demoted.length ? tag(`⚠️ ${demoted.length} הודחו על שחיקה`, 'paused') : null,
          lastRunMode === 'demo' ? tag('🧪 מצב ATSA Demo (שוק בדיקה)', 'opt') : tag('📡 נתוני אמת רב-שנתיים', 'green'),
        ),
        h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
          h('label', { class: 'row tiny muted', style: { gap: '4px', cursor: 'pointer', alignItems: 'center' } },
            h('input', {
              type: 'checkbox',
              checked: useLlmToggle,
              onchange: (e) => { useLlmToggle = !!e.target.checked; ui.rerender(); },
            }),
            h('span', { text: '🧠 שלב מודל LLM (Gemini/Claude/GPT)' }),
          ),
          h('button', {
            class: 'btn btn-primary btn-sm',
            disabled: huntingLive || huntingDemo,
            onclick: () => runBrowserLiveHunt(ui, { demo: false }),
          }, huntingLive ? '⏳ צד אסטרטגיות…' : '▶ הפעל ציד עכשיו (נתוני אמת)'),
          h('button', {
            class: 'btn btn-sm',
            disabled: huntingLive || huntingDemo,
            onclick: () => runBrowserLiveHunt(ui, { demo: true }),
          }, huntingDemo ? '⏳ מריץ Demo…' : '🧪 הרץ ATSA Demo'),
          report ? h('button', {
            class: 'btn btn-ghost btn-sm',
            onclick: () => {
              const payload = {
                generatedAt: report.generatedAt,
                engine: report.engine,
                winners: report.winners,
                demoted: report.demoted,
              };
              downloadFile('winners_latest.json', JSON.stringify(payload, null, 2));
              toast('קובץ winners_latest.json לבוטים הורד בהצלחה!', 'ok');
            },
          }, '⬇ ייצא winners_latest.json') : null,
        ),
      ),

      // 24/7 Overnight CLI Tip Banner
      notice(
        '🌙 מצב ציד 24/7 בזמן השינה (--forever): ניתן להריץ בשרת המקומי את הפקודה `npm run atsa:forever` (או `npm run atsa:hunt` להרצה חד-פעמית / `npm run atsa:demo` למבחן הדמו). המערכת מרעננת נתונים, מאמתת מחדש זוכים מאתמול ומדיחה אוטומטית כל אסטרטגיה שנשחקה.',
        'blue',
      ),

      // 7-Test Brutal Survival Funnel
      funnelSteps.length ? h('div', {
        style: {
          padding: '12px',
          borderRadius: '10px',
          background: 'rgba(15,23,42,0.75)',
          border: '1px solid rgba(56,189,248,0.28)',
        },
      },
        h('div', { class: 'row between wrap', style: { marginBottom: '8px' } },
          h('strong', { style: { fontSize: '13px' }, text: '🛡️ משפך 7 המבחנים האכזריים (Robustness Gate — קוטל מזל ו-Overfit)' }),
          h('span', { class: 'tiny muted', dir: 'ltr', text: `Survival Rate: ${((funnel.distinctSurvivors / maxCount) * 100).toFixed(1)}% (${funnel.distinctSurvivors}/${funnel.totalTested})` }),
        ),
        h('div', { class: 'stack', style: { gap: '5px' } },
          ...funnelSteps.map((st) => {
            const pctW = Math.max(2, Math.round((st.count / maxCount) * 100));
            return h('div', { class: 'row', style: { gap: '10px', alignItems: 'center' } },
              h('div', { class: 'tiny', style: { width: '310px', flexShrink: 0, color: '#cbd5e1' }, text: st.label }),
              h('div', { style: { flex: 1, height: '14px', borderRadius: '6px', background: 'rgba(255,255,255,0.06)', overflow: 'hidden' } },
                h('div', { style: { width: `${pctW}%`, height: '100%', background: st.color, transition: 'width 0.3s ease' } }),
              ),
              h('div', { class: 'mono tiny', dir: 'ltr', style: { width: '58px', textAlign: 'left', fontWeight: 700, color: st.color }, text: String(st.count) }),
            );
          }),
        ),
      ) : null,

      // 6 Specialist AI Agents + Evolver Grid
      agents.length ? h('div', {},
        h('strong', { style: { fontSize: '13px', display: 'block', marginBottom: '6px' }, text: '🤖 6 סוכני המחקר המתמחים + מנוע האבולוציה (רצים במקביל)' }),
        h('div', { class: 'grid cols-4', style: { gap: '8px' } },
          ...agents.map((ag) => h('div', {
            style: {
              padding: '9px 10px',
              borderRadius: '8px',
              background: ag.survived > 0 ? 'rgba(16,185,129,0.09)' : 'rgba(255,255,255,0.03)',
              border: `1px solid ${ag.survived > 0 ? 'rgba(52,211,153,0.4)' : 'rgba(148,163,184,0.16)'}`,
            },
          },
            h('div', { class: 'row between', style: { alignItems: 'center', marginBottom: '4px' } },
              h('strong', { style: { fontSize: '12px' }, text: `${ag.icon || '🤖'} ${ag.heTitle || ag.title}` }),
              tag(ag.survived > 0 ? `${ag.survived} שרדו` : '0 שרדו', ag.survived > 0 ? 'live' : ''),
            ),
            h('div', { class: 'tiny muted', text: `הוצעו: ${ag.pitched} אסטרטגיות` }),
            ag.bestName ? h('div', { class: 'tiny green', style: { marginTop: '3px' }, text: `מובילה: ${ag.bestName}` }) : null,
          )),
        ),
      ) : null,

      // Active Survivors Leaderboard
      h('div', { class: 'table-wrap' },
        h('div', { class: 'row between wrap', style: { marginBottom: '6px', alignItems: 'center' } },
          h('strong', { style: { fontSize: '13.5px' }, text: `🏆 לוח השורדים הפעילים — עברו את כל 7 המבחנים + אות חי (winners_latest.json)` }),
          h('span', { class: 'tiny muted', text: 'מסוננים לפי אשכולות קורלציה — רק קצוות מובחנים ולא שכפולים' }),
        ),
        winners.length ? h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { text: 'נכס + אסטרטגיה (סוכן)' }),
            h('th', { text: 'כלל DSL קריא (ללא eval)' }),
            h('th', { text: 'אות חי (Signal Now)' }),
            h('th', { class: 'num', text: 'Sharpe IS / OOS' }),
            h('th', { class: 'num', text: 'DSR (מזל)' }),
            h('th', { class: 'num', text: 'עומס ×2 SR' }),
            h('th', { class: 'num', text: 'WF% / DD' }),
            h('th', { class: 'num', text: 'עסקאות (וריאציות)' }),
            h('th', { text: 'פעולות' }),
          )),
          h('tbody', {}, winners.map((w) => h('tr', {},
            h('td', {},
              h('div', { style: { fontWeight: 700, fontSize: '12.5px' }, text: `${w.symbol} · ${w.name}` }),
              h('div', { class: 'tiny muted', text: `סוכן: ${w.agent} · דור ${w.generation || 1} · ציון ${w.score}` }),
            ),
            h('td', { class: 'tiny mono', dir: 'ltr', style: { maxWidth: '280px', wordBreak: 'break-word', color: '#93c5fd' }, text: formatRuleSummary(w.rules) }),
            h('td', {}, signalTag(w.signal_now)),
            h('td', { class: 'num mono green', dir: 'ltr', text: `${w.metrics.sharpe_in_sample} / ${w.metrics.sharpe_out_of_sample}` }),
            h('td', { class: 'num mono green', dir: 'ltr', text: `${w.metrics.deflated_sharpe}` }),
            h('td', { class: 'num mono green', dir: 'ltr', text: `${w.metrics.stress_2x_sharpe}` }),
            h('td', { class: 'num mono tiny', dir: 'ltr', text: `${w.metrics.wf_positive_pct}% / ${(w.metrics.max_drawdown * 100).toFixed(1)}%` }),
            h('td', { class: 'num mono tiny', dir: 'ltr', text: `${w.metrics.trades} (${w.variants}×)` }),
            h('td', {},
              h('div', { class: 'row', style: { gap: '4px' } },
                h('button', {
                  class: 'btn btn-sm',
                  onclick: () => openWinnerJsonModal(w),
                }, '📋 JSON'),
                typeof onBindWinner === 'function' ? h('button', {
                  class: 'btn btn-primary btn-sm',
                  onclick: () => onBindWinner(w),
                }, '🔌 חבר') : null,
              ),
            ),
          ))),
        ) : notice('לא שרדו אסטרטגיות בחתך המחמיר — לחץ "▶ הפעל ציד עכשיו" או "🧪 הרץ ATSA Demo".', 'amber'),
      ),
    ),
  );

  // Secondary Card: Pure-Statistics Quant Analyst Brief + Demotion / Killed Overfit Audit
  const intelCard = section(
    '📊 דוח קוואנט סטטיסטי (Hurst · Fair Value · Shock) + בית קברות למודחים (ATSA)',
    'סטטיסטיקה טהורה שמנחה את 6 הסוכנים (אפס ניחושים), לצד תיעוד שקוף של אסטרטגיות שהודחו או נפסלו ע״י 7 המבחנים.',
    h('div', { class: 'stack', style: { gap: '12px' } },
      // Quant Analyst Market Briefs Table
      briefs.length ? h('div', { class: 'table-wrap' },
        h('strong', { style: { fontSize: '12.5px', display: 'block', marginBottom: '4px' }, text: '🔬 בריף קוואנט סטטיסטי לכל נכס (מוזן ל-6 הסוכנים לפני יצירת אסטרטגיות)' }),
        h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { text: 'נכס (טווח אמת)' }),
            h('th', { text: 'משטר ואופי שוק' }),
            h('th', { class: 'num', text: 'Hurst' }),
            h('th', { class: 'num', text: 'Variance Ratio' }),
            h('th', { class: 'num', text: 'Half-Life' }),
            h('th', { class: 'num', text: 'פער שווי הוגן (Z)' }),
            h('th', { class: 'num', text: 'ריבאונד אחרי שוק ירידה (t)' }),
            h('th', { text: 'עונתיות מובילה' }),
          )),
          h('tbody', {}, briefs.map((b) => {
            const dn = b.shockStudy?.after_big_down_bar;
            const sea = b.bestSeasonality;
            return h('tr', {},
              h('td', {},
                h('strong', { text: b.symbol }),
                h('div', { class: 'tiny muted', dir: 'ltr', text: `${b.bars} bars · ${b.from}→${b.to}` }),
              ),
              h('td', {},
                tag(b.trend, b.trend === 'uptrend' ? 'live' : b.trend === 'downtrend' ? 'paused' : 'opt'),
                h('span', { class: 'tiny muted', style: { marginInlineStart: '6px' }, text: b.character }),
              ),
              h('td', { class: 'num mono', dir: 'ltr', text: b.hurst != null ? String(b.hurst) : '—' }),
              h('td', { class: 'num mono', dir: 'ltr', text: b.varianceRatio != null ? String(b.varianceRatio) : '—' }),
              h('td', { class: 'num mono', dir: 'ltr', text: b.halfLifeBars != null ? `${b.halfLifeBars}d` : '∞' }),
              h('td', { class: 'num mono ' + (b.mispricingZ < -1 ? 'green' : b.mispricingZ > 1 ? 'red' : ''), dir: 'ltr', text: `${b.mispricingZ >= 0 ? '+' : ''}${b.mispricingZ}σ` }),
              h('td', { class: 'num mono tiny', dir: 'ltr', text: dn?.events ? `${dn.meanFwdBps}bps (t=${dn.tStat})` : '—' }),
              h('td', { class: 'tiny mono', dir: 'ltr', text: sea ? `${sea.day}: ${sea.meanBps}bps (t=${sea.tStat})` : '—' }),
            );
          })),
        ),
      ) : null,

      // Demoted Winners on Fresh Data
      demoted.length ? h('div', {
        style: { padding: '10px 12px', borderRadius: '8px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(248,113,113,0.4)' },
      },
        h('strong', { style: { fontSize: '12.5px', color: '#f87171', display: 'block', marginBottom: '6px' }, text: `⚰️ זוכי אתמול שהודחו אוטומטית על נתונים טריים (${demoted.length})` }),
        ...demoted.slice(0, 6).map((d) => h('div', { class: 'tiny', style: { marginBottom: '4px' } },
          `⛔ ${d.symbol} · ${d.name} — סיבות הדחה: ${(d.demotionReasons || []).join(' · ')}`,
        )),
      ) : null,

      // Top Killed Overfit / Lucky Strategies (transparency proof)
      killed.length ? h('div', { class: 'table-wrap' },
        h('strong', { style: { fontSize: '12.5px', display: 'block', marginBottom: '4px' }, text: '🔪 דוגמאות לאסטרטגיות "נוצצות" שנפסלו ע״י 7 המבחנים (מניעת Overfit ומזל)' }),
        h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { text: 'נכס + אסטרטגיה' }),
            h('th', { class: 'num', text: 'IS Sharpe' }),
            h('th', { class: 'num', text: 'OOS Sharpe' }),
            h('th', { class: 'num', text: 'DSR' }),
            h('th', { text: 'למה נפסלה?' }),
          )),
          h('tbody', {}, killed.slice(0, 6).map((k) => h('tr', {},
            h('td', { class: 'small', text: `${k.symbol} · ${k.name}` }),
            h('td', { class: 'num mono', dir: 'ltr', text: String(k.isSharpe) }),
            h('td', { class: 'num mono ' + (k.oosSharpe < 0.5 ? 'red' : ''), dir: 'ltr', text: String(k.oosSharpe) }),
            h('td', { class: 'num mono ' + (k.dsr < 0.9 ? 'red' : ''), dir: 'ltr', text: String(k.dsr) }),
            h('td', { class: 'tiny red', text: (k.reasons || []).slice(0, 2).join(' · ') }),
          ))),
        ),
      ) : null,
    ),
  );

  return [mainCard, intelCard];
}
