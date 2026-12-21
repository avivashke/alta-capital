import { store } from '../store.js';
import { h, pct, num, money, section, statusTag, chart, tag, notice, empty } from '../ui.js';
import { metricsTable, gateList, strategyName, universeTable } from './shared.js';
import { runDeskCycle, resetDesk, setDeskStatus, getPaperPortfolio, ensurePaperPortfolio, replaceLosingDeskWithNostroWinner } from '../firm.js';
import { quotes } from '../market.js';
import { runBotLifecycle, queueBotForRetune, retireDeskBot, reviveDeskBot, lifecycleSnapshot } from '../bot_lifecycle.js';
import { confirmCloseDesk } from './close_position.js';
import { deskPaperPnl } from '../desk_display.js';

function mount(root, ...children) {
  for (const child of children.flat(6)) {
    if (child == null || child === false) continue;
    root.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return root;
}

export function renderDesks(root, ui) {
  const state = store.state;
  const s = state.settings;
  const pf = getPaperPortfolio() || ensurePaperPortfolio();
  const report = pf.getReport(quotes);

  const act = async (fn, label) => {
    try { await fn(); ui.rerender(); } catch (err) { console.error(err); }
  };

  mount(root,
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'Trading desks' }),
        h('h1', { text: 'שולחנות מסחר' }),
        h('p', { text: 'כל שולחן מתמחה בטווח זמן אחר. הסוכנים מכיילים אסטרטגיה, מדדים ופרמטרים בנפרד, והרווח מוצג לאחר עמלות ומס בהתאם לתיק הנייר.' }),
      ),
      h('div', { class: 'head-actions' },
        h('span', { class: 'pill pill-quiet', text: `סה״כ הון: ${money(s.capital)}` }),
        h('span', { class: 'pill pill-quiet', text: `סיכון לעסקה: ${(Number(s.riskPerTrade || 0) * 100).toFixed(1)}%` }),
      ),
    ),
  );

  // Lightweight analytical fleet summary (zero 3D/canvas CPU overhead)
  const desksList = Array.isArray(state.desks) ? state.desks : [];
  const cLive = desksList.filter((d) => d.status === 'live').length;
  const cDry = desksList.filter((d) => d.status === 'dry-run').length;
  const cOpt = desksList.filter((d) => d.status === 'optimizing' || d.status === 'research').length;
  const cRet = desksList.filter((d) => d.status === 'retired').length;
  mount(root, h('div', { class: 'card', style: { marginBottom: '14px', padding: '10px 14px' } },
    h('div', { class: 'grid cols-4', style: { gap: '10px' } },
      h('div', { class: 'metric' }, h('span', { text: 'שולחנות חיים (LIVE)' }), h('b', { class: 'green mono', text: String(cLive) })),
      h('div', { class: 'metric' }, h('span', { text: 'הרצה על יבש (Dry-Run)' }), h('b', { class: 'mono', text: String(cDry) })),
      h('div', { class: 'metric' }, h('span', { text: 'בכיול ומחקר' }), h('b', { class: 'mono', text: String(cOpt) })),
      h('div', { class: 'metric' }, h('span', { text: 'בארכיון' }), h('b', { class: 'muted mono', text: String(cRet) })),
    ),
  ));

  mount(root, h('div', { class: 'card', style: { marginBottom: '14px' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: 'שורת רווח תיק הנייר (משותף)' }),
        h('div', { class: 'card-sub', text: 'מחושב לאחר ניכוי עמלות ומס רווחי הון (כמו בתיק מסחר).' }),
      ),
      h('span', { class: 'pill ' + (report.netPnL >= 0 ? 'pill-live' : 'pill-warn'), text: (report.netPnL >= 0 ? 'רווחי' : 'בהפסד') + ' נטו' }),
    ),
    h('div', { class: 'grid cols-4' },
      h('div', { class: 'metric' }, h('span', { text: 'רווח/הפסד נטו (לאחר עמלות ומס)' }), h('b', { class: report.netPnL >= 0 ? 'green mono' : 'red mono', text: money(report.netPnL) + ' · ' + pct(report.returnPct) })),
      h('div', { class: 'metric' }, h('span', { text: 'הון עצמי נוכחי' }), h('b', { class: 'mono', text: money(report.equity) })),
      h('div', { class: 'metric' }, h('span', { text: 'עמלות ששולמו' }), h('b', { class: 'mono', text: money(report.totalFees) })),
      h('div', { class: 'metric' }, h('span', { text: 'מס רווחי הון שנצבר' }), h('b', { class: 'mono', text: money(report.totalTax) })),
    ),
  ));

  // --- Bot lifecycle & continuous-improvement board -------------------------
  const lifeSnap = lifecycleSnapshot(state);
  const life = lifeSnap.life;
  const actionLabel = {
    'keep-trading': '🏆 ממשיך לסחור',
    'keep-watch': '👀 במעקב',
    'promote-candidate': '🚀 מועמד לקידום',
    retune: '⚙️ לכוונון',
    incubate: '🧪 בדיקה/אינקובציה',
    retire: '⛔ להוצאה מהמשחק',
    'stay-retired': '🗄️ בארכיון',
    revived: '♻️ הוחזר',
  };
  const scoreColor = (score) => (score >= 62 ? 'green' : score >= 38 ? '#fbbf24' : 'red');

  mount(root, h('div', { class: 'card', style: { marginBottom: '14px', borderColor: 'rgba(56, 189, 248, 0.3)' } },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: '🧬 מחזור חיים חכם של הבוטים · AI + Ollama' }),
        h('div', {
          class: 'card-sub',
          text: 'המוצלחים ממשיכים לסחור עם הקצאה מוגדלת · החלשים יורדים לכוונון ולשיפור · בוט שעובר רף כשלון יוצא מהמשחק ונשמר בארכיון. הציונים מחושבים מהנתונים האמיתיים, והוועדה (ענן + מודל מקומי) מסבירה את ההחלטות וכותבת לקח לזיכרון הצוות.',
        }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        h('button', {
          class: 'btn btn-sm btn-primary',
          onclick: () => act(async () => { await runBotLifecycle({ reason: 'manual', useAi: true }); }, 'lifecycle'),
        }, '🔄 הערכה מלאה (AI)'),
        h('button', {
          class: 'btn btn-sm btn-ghost',
          title: 'הערכה מהירה לפי כללי הציונים בלבד, ללא קריאת מודל',
          onclick: () => act(async () => { await runBotLifecycle({ reason: 'manual', useAi: false }); }, 'lifecycle-fast'),
        }, '⚡ הערכה מהירה'),
      ),
    ),
    h('div', { class: 'grid cols-4' },
      h('div', { class: 'metric' }, h('span', { text: 'אלופים חיים' }), h('b', { class: 'green', text: String(life.stats?.champions ?? 0) })),
      h('div', { class: 'metric' }, h('span', { text: 'בכוונון / בדיקה' }), h('b', { text: String(life.stats?.retuning ?? 0) })),
      h('div', { class: 'metric' }, h('span', { text: 'בארכיון (הוצאו)' }), h('b', { class: 'red', text: String(life.stats?.retired ?? 0) })),
      h('div', { class: 'metric' }, h('span', { text: 'בוטים שנבדקו' }), h('b', { text: `${life.stats?.evaluated ?? state.desks.length} · ${life.runs || 0} סבבים` })),
    ),
    h('div', { class: 'tiny muted', style: { marginTop: '8px' } },
      `מועד הערכה אחרון: ${life.lastRunAt ? new Date(life.lastRunAt).toLocaleString('he-IL') : 'טרם הוערך'} · מנוע AI: ${life.ai ? (life.ai.ok ? `${life.ai.provider || 'AI'}${life.ai.model ? ` · ${life.ai.model}` : ''}` : `לא זמין כרגע — כללי הבקרה המספריים פעלו לבד (${String(life.ai.error || '').slice(0, 90)}…)`) : 'טרם הופעל'}`,
    ),
    h('div', { class: 'table-wrap', style: { marginTop: '10px' } }, h('table', {},
      h('thead', {}, h('tr', {},
        h('th', { text: 'בוט / נכס' }), h('th', { text: 'סטטוס' }), h('th', { class: 'num', text: 'ציון' }),
        h('th', { text: 'החלטת מנוע' }), h('th', { text: 'נימוק' }), h('th', { text: 'פעולות' }),
      )),
      h('tbody', {}, lifeSnap.rows.map(({ desk, decision, lifecycle }) => h('tr', {},
        h('td', {},
          h('div', { class: 'small', style: { fontWeight: '600' }, text: `${desk.label} · ${desk.symbol}` }),
          h('div', { class: 'tiny muted', text: `${desk.tf} · OOS ${pct(decision.oosReturn)} · PF ${decision.profitFactor || '—'} · PnL ${pct(decision.livePnl)}` }),
        ),
        h('td', {}, statusTag(desk.status)),
        h('td', { class: 'num' }, h('b', { style: { color: scoreColor(decision.score) }, text: `${decision.score} · ${decision.grade}` })),
        h('td', { class: 'small' }, h('span', { text: actionLabel[decision.action] || decision.action })),
        h('td', { class: 'tiny muted', style: { maxWidth: '340px' } },
          h('div', { text: lifecycle?.ai?.reason ? `${decision.reason} · 🤖 ${lifecycle.ai.reason}` : decision.reason }),
          lifecycle?.notes?.length ? h('div', { style: { opacity: 0.8 }, text: lifecycle.notes.slice(0, 2).join(' · ') }) : null,
        ),
        h('td', {},
          h('div', { class: 'row wrap', style: { gap: '4px' } },
            desk.status === 'retired'
              ? h('button', {
                  class: 'btn btn-sm btn-ghost',
                  style: { fontSize: '11px' },
                  onclick: () => act(() => { const r = reviveDeskBot(desk.id); if (!r.ok) alert(r.error); }, 'revive'),
                }, '♻️ החזר מהארכיון')
              : h('button', {
                  class: 'btn btn-sm btn-ghost',
                  style: { fontSize: '11px' },
                  title: 'החזר את הבוט לכוונון ולשיפור פרמטרים',
                  onclick: () => act(() => { const r = queueBotForRetune(desk.id); if (!r.ok) alert(r.error); }, 'retune'),
                }, '⚙️ כוונון'),
            desk.status !== 'retired'
              ? h('button', {
                  class: 'btn btn-sm btn-ghost',
                  style: { fontSize: '11px', color: '#f87171' },
                  title: 'הוצא את הבוט מהמשחק ושמור אותו בארכיון',
                  onclick: () => act(() => { const r = retireDeskBot(desk.id); if (!r.ok) alert(r.error); }, 'retire'),
                }, '⛔ הוצא')
              : null,
          ),
        ),
      ))),
    )),
    (life.lessons || []).length
      ? h('div', { style: { marginTop: '10px' } },
          h('div', { class: 'small muted', style: { fontWeight: '700' } }, '📚 לקחים שנכתבו לזיכרון הצוות'),
          h('ul', { style: { margin: '4px 0 0', paddingInlineStart: '18px', fontSize: '12px', lineHeight: '1.5' } },
            ...(life.lessons || []).slice(0, 3).map((l) => h('li', { text: l.text })),
          ),
        )
      : null,
    (life.archive || []).length
      ? h('div', { class: 'tiny muted', style: { marginTop: '8px' } },
          `ארכיון אחרון: ${life.archive.slice(0, 4).map((a) => `${a.label} (${a.score})`).join(' · ')}`,
        )
      : null,
  ));

  state.desks.forEach((desk) => {
    const paper = deskPaperPnl(state, desk);
    mount(root, h('div', { class: 'card', style: { marginBottom: '14px' } },
      h('div', { class: 'row between', style: { alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px' } },
        h('div', {},
          h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
            h('h2', { text: desk.label }),
            statusTag(desk.status),
            tag(desk.symbol),
            tag(`${desk.tf} candles`),
            desk.version ? tag(desk.version, 'green') : null,
            desk.upgradedFromNostro ? tag(`⚡ מוסמך נוסטרו: ${desk.upgradedFromNostro.botName}`, 'live') : null,
            desk.marketRegime?.label ? tag(`🌡 ${desk.marketRegime.label}`, 'opt') : null,
            desk.lastAudit
              ? tag(
                  desk.lastAudit.vetoed ? `⚖ נחסם · אמיר (${desk.lastAudit.score}/100)` : `⚖ מאומת · אמיר (${desk.lastAudit.score}/100)`,
                  desk.lastAudit.vetoed ? 'paused' : 'live',
                )
              : null,
          ),
          h('div', { class: 'small muted', style: { marginTop: '4px' }, text: `${desk.mandate} · אופק: ${desk.horizon}` }),
          desk.lastAudit?.summary
            ? h('div', {
                class: 'tiny ' + (desk.lastAudit.vetoed ? 'red' : 'muted'),
                style: { marginTop: '3px' },
                text: `⚖ אמיר (מבקר אמת): ${desk.lastAudit.summary}${desk.marketRegime ? ` · ER ${desk.marketRegime.er} · תנודתיות ×${desk.marketRegime.volRatio}` : ''}`,
              })
            : null,
        ),
      ),
      h('div', { class: 'profit-strip ' + (paper.pct >= 0 ? 'up' : 'down') },
        h('div', { class: 'profit-item main' },
          h('div', { class: 'lab', text: 'ביצועי נייר (P&L %)' }),
          h('div', { class: 'val mono ' + (paper.pct >= 0 ? 'green' : 'red'), text: pct(paper.pct) }),
        ),
        h('div', { class: 'profit-item' },
          h('div', { class: 'lab', text: 'תשואת Out-of-sample' }),
          h('div', { class: 'val mono ' + (desk.bestReturn == null ? '' : desk.bestReturn >= 0 ? 'green' : 'red'), text: desk.bestReturn == null ? '—' : pct(desk.bestReturn) }),
        ),
        h('div', { class: 'profit-item' },
          h('div', { class: 'lab', text: 'תרומת הון משוערת (לפני/אחרי בתיק)' }),
          h('div', { class: 'val mono ' + (paper.pct >= 0 ? 'green' : 'red'), text: money((s.capital * (desk.weight || 0.2)) * (paper.pct / 100)) }),
        ),
        h('div', { class: 'profit-item' },
          h('div', { class: 'lab', text: 'עסקאות / חשיפה' }),
          h('div', { class: 'val mono', text: `${desk.metrics?.trades ?? 0} · ${desk.metrics?.exposurePct ?? 0}%` }),
        ),
        desk.openTrade ? h('div', { class: 'profit-item' },
          h('div', { class: 'lab', text: 'פוזיציה פתוחה' }),
          h('div', { class: 'val mono ' + ((desk.openTrade.markPct || 0) >= 0 ? 'green' : 'red'), text: `${desk.openTrade.dir > 0 ? 'לונג' : 'שורט'} ${pct(desk.openTrade.markPct || 0)}` }),
          h('button', {
            class: 'btn btn-sm btn-danger',
            style: { marginTop: '4px', padding: '3px 8px', fontSize: '11px' },
            onclick: (e) => { e.stopPropagation?.(); confirmCloseDesk(desk.id, ui); },
          }, 'סגור פוזיציה'),
        ) : null,
      ),
      h('div', { class: 'grid cols-2', style: { marginTop: '12px' } },
        h('div', {},
          h('div', { class: 'row between', style: { marginBottom: '6px' } },
            h('div', { class: 'small muted', text: `הון מוקצה: ${money(s.capital * (desk.weight || 0.2))} · ${desk.metrics?.trades ?? 0} עסקאות · חשיפה ${desk.metrics?.exposurePct ?? 0}%` }),
            h('div', { class: 'tiny muted', text: desk.lastRunAt ? `עודכן ${new Date(desk.lastRunAt).toLocaleTimeString('he-IL')}` : 'טרם רץ' }),
          ),
          chart(desk.equity, { height: 120, color: 'green', showZero: true }),
          desk.params ? h('div', { class: 'small muted', style: { marginTop: '8px' } },
            `${strategyName(desk.strategyId)} — ${Object.entries(desk.params).map(([k, v]) => `${k}=${typeof v === 'boolean' ? (v ? 'כן' : 'לא') : v}`).join(' · ')}`,
          ) : null,
        ),
        h('div', {},
          h('h3', { style: { fontSize: '13px', marginBottom: '6px' }, text: 'שערי קידום' }),
          gateList(desk, s),
          h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '10px' } },
            h('button', { class: 'btn btn-sm btn-primary', onclick: () => act(() => runDeskCycle(desk), 'run') }, 'הרץ מחזור'),
            h('button', { class: 'btn btn-sm', onclick: () => act(() => runDeskCycle(desk, { deep: true, focus: true }), 'deep') }, 'כיול מעמיק'),
            desk.status === 'dry-run'
              ? h('button', { class: 'btn btn-sm', onclick: () => act(() => setDeskStatus(desk.id, 'live'), 'live') }, 'אשר הרצה חיה')
              : null,
            desk.status === 'live'
              ? h('button', { class: 'btn btn-sm', onclick: () => act(() => setDeskStatus(desk.id, 'dry-run'), 'dry') }, 'חזור ליבש')
              : null,
            h('button', {
              class: 'btn btn-sm btn-outline',
              style: { borderColor: '#10b981', color: '#34d399', fontWeight: '700' },
              onclick: () => act(() => {
                const res = replaceLosingDeskWithNostroWinner(desk.id);
                if (!res.ok) alert(res.error || 'שגיאה בשדרוג');
              }, 'nostro_upgrade'),
              title: 'החלף שולחן זה באסטרטגיה ופרמטרים של בוט נוסטרו מוכח שעבר מבחנים',
            }, '⚡ שדרג מנוסטרו מנצח'),
            h('button', { class: 'btn btn-sm btn-ghost', onclick: () => { ui.setDesk(desk.id); ui.go('lab'); } }, 'מעבדה'),
            h('button', { class: 'btn btn-sm btn-danger', onclick: () => act(() => resetDesk(desk.id), 'reset') }, 'אפס'),
          ),
        ),
      ),
      desk.metrics ? h('div', { style: { marginTop: '12px' } }, metricsTable(desk), universeTable(desk)) : empty('אין עדיין תוצאות בקטסט לשולחן זה'),
      desk.history.length ? h('div', { style: { marginTop: '12px' } },
        h('h3', { style: { fontSize: '13px' }, text: 'גרסאות אחרונות' }),
        h('div', { class: 'table-wrap' }, h('table', {},
          h('thead', {}, h('tr', {},
            h('th', { text: 'גרסה' }), h('th', { text: 'מתי' }), h('th', { text: 'אסטרטגיה' }),
            h('th', { class: 'num', text: 'OOS' }), h('th', { class: 'num', text: 'PF' }), h('th', { class: 'num', text: 'DD' }), h('th', { text: 'הערה' }),
          )),
          h('tbody', {}, desk.history.slice(0, 4).map((v) => h('tr', {},
            h('td', {}, tag(v.version, 'green')),
            h('td', { class: 'tiny muted', text: new Date(v.at).toLocaleString('he-IL') }),
            h('td', { class: 'small', text: strategyName(v.strategyId) }),
            h('td', { class: 'num green', text: pct(v.oosReturn) }),
            h('td', { class: 'num', text: v.profitFactor }),
            h('td', { class: 'num red', text: pct(-v.maxDrawdownPct) }),
            h('td', { class: 'tiny muted', text: v.note }),
          ))),
        )),
      ) : null,
    ));
  });

  mount(root, notice('שורת הרווח בתיק מוצגת גם כאן ומשקפת רווח/הפסד נטו לאחר עמלות ומס רווחי הון. מדדי עבר אינם ערובה לביצועים עתידיים.', 'blue'));
}
