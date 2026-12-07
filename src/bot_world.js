// Bot World — ALTA COMMAND FLOOR · Grounded Lightweight Operations Deck
// Pure DOM + lightweight CSS/SVG architecture (zero 60fps canvas loop, ~0% idle CPU/GPU).
// Grounded 4-bay architectural floorplan connected through a central CORE AI command spine,
// with accessible workstation pods, optional CSS 3D tactical-table tilt, and a side Live Cortex HUD.

import { h, pct } from './ui.js';
import { decideBot } from './bot_lifecycle.js';

const ROOMS = [
  {
    id: 'champions',
    he: 'היכל האלופים',
    en: 'CHAMPIONS HALL',
    code: 'SEC-01',
    icon: '🏆',
    color: '#fbbf24',
    emptyText: 'עמדת האלופים מוכנה — בוטים חיים עם ציון 62+ יעלו לכאן אוטומטית.',
  },
  {
    id: 'trade',
    he: 'זירת מסחר חיה',
    en: 'LIVE TRADING DECK',
    code: 'SEC-02',
    icon: '⚡',
    color: '#22d3ee',
    emptyText: 'עמדות המסחר החי מוכנות לקליטת בוטים שיעברו את שערי האימות.',
  },
  {
    id: 'lab',
    he: 'מעבדת אופטימיזציה',
    en: 'OPTIMIZATION LAB',
    code: 'SEC-03',
    icon: '🧬',
    color: '#a855f7',
    emptyText: 'אין סוכנים בתהליך כיול או הרצה על יבש כרגע.',
  },
  {
    id: 'archive',
    he: 'ארכיון קריוגני',
    en: 'CRYO ARCHIVE',
    code: 'SEC-04',
    icon: '❄️',
    color: '#94a3b8',
    emptyText: 'אין בוטים שהוצאו מהמשחק כרגע.',
  },
];

const ROOM_BY_ID = Object.fromEntries(ROOMS.map((r) => [r.id, r]));

function shortSymbol(sym, fallback) {
  const s = String(sym || fallback || '').replace(/USDT$/i, '');
  return s.length > 7 ? s.slice(0, 7) : s;
}

function scoreTone(score) {
  if (score >= 62) return '#2ecc71';
  if (score >= 38) return '#fbbf24';
  return '#f87171';
}

function roomForBot(desk) {
  if (desk.status === 'retired') return 'archive';
  if (desk.status === 'live') return 'trade';
  return 'lab';
}

function taskForBot(desk, decision) {
  if (desk.status === 'retired') return 'CRYO · ארכיון';
  if (decision?.score >= 62 && desk.status === 'live') return 'ALLOCATE · הגדלת הקצאה';
  if (desk.status === 'live') return `TRADE · ${desk.tf || 'live'}`;
  if (desk.status === 'dry-run') return 'DRY-RUN · אימות שוק';
  return 'EVOLVE · אופטימיזציה';
}

function assignChampions(bots) {
  const live = bots
    .filter((b) => b.status === 'live')
    .sort((a, b) => b.score - a.score);
  for (const bot of live.slice(0, Math.min(3, live.length))) {
    if (bot.score >= 62) {
      bot.room = 'champions';
      bot.task = 'ALLOCATE · הקצאה מוגדלת';
      bot.color = ROOM_BY_ID.champions.color;
      bot.isChampion = true;
    }
  }
}

function botEmblemSvg(roomId) {
  if (roomId === 'champions') {
    return '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 12h10M4 10l-1-6 3.5 2.5L8 3l1.5 3.5L13 4l-1 6H4Z" stroke-linejoin="round"/></svg>';
  }
  if (roomId === 'trade') {
    return '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M9 1.5L3.5 9H8l-1 5.5L12.5 7H8l1-5.5Z" stroke-linejoin="round"/></svg>';
  }
  if (roomId === 'archive') {
    return '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M8 2v12M2.8 5l10.4 6M13.2 5L2.8 11" stroke-linecap="round"/></svg>';
  }
  return '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="2"/><circle cx="8" cy="8" r="1.8" fill="currentColor" stroke="none"/></svg>';
}

function coreEmblemSvg() {
  return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><polygon points="12,2 21,7 21,17 12,22 3,17 3,7"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/></svg>';
}

function makeGaugeSvg(score, color) {
  const clamped = Math.max(0, Math.min(100, Number(score) || 0));
  const r = 26;
  const circ = 2 * Math.PI * r;
  const dash = (clamped / 100) * circ;
  return `
    <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="rgba(148,163,184,0.18)" stroke-width="4.5" />
      <circle cx="32" cy="32" r="${r}" fill="none" stroke="${color}" stroke-width="4.5"
        stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}" />
    </svg>
  `;
}

function setChildren(el, items) {
  el.replaceChildren(...items.filter((n) => n instanceof Node));
}

/**
 * Mounts the grounded, ultra-lightweight Command Floor card.
 * Preserves `data-live-static="bot-world"` and `card bot-world-card` for DOM patching.
 */
export function renderBotWorld(state, ui) {
  const desks = Array.isArray(state.desks) ? state.desks : [];
  const bots = desks.map((desk, idx) => {
    let decision = null;
    try { decision = decideBot(desk); } catch { decision = null; }
    const roomId = roomForBot(desk);
    const roomObj = ROOM_BY_ID[roomId] || ROOM_BY_ID.lab;
    const score = Number(decision?.score ?? 0);
    return {
      idx,
      id: desk.id,
      label: desk.label || desk.short || desk.id,
      short: desk.short || desk.label || desk.id,
      badge: shortSymbol(desk.symbol, desk.short || desk.id),
      symbol: desk.symbol || '—',
      tf: desk.tf || '—',
      status: desk.status || 'optimizing',
      weight: Number(desk.weight || 0),
      decision,
      score,
      oosReturn: Number(decision?.oosReturn ?? 0),
      aiReason: desk.lifecycle?.ai?.reason || null,
      room: roomId,
      task: taskForBot(desk, decision),
      color: roomObj.color,
      isChampion: false,
    };
  });

  assignChampions(bots);

  const byRoom = Object.fromEntries(ROOMS.map((r) => [r.id, []]));
  for (const b of bots) (byRoom[b.room] || byRoom.lab).push(b);

  const avgScore = bots.length
    ? Math.round(bots.reduce((acc, b) => acc + b.score, 0) / bots.length)
    : 0;
  const liveCount = bots.filter((b) => b.status === 'live').length;
  const champCount = byRoom.champions.length;

  // Interactive UI state (pure DOM updates, zero animation loop)
  let activeFilter = 'all';
  let sortMode = 'score';
  let tilt3D = false;
  let selectedId = null;

  function sortBots(list) {
    const copy = [...list];
    if (sortMode === 'oos') {
      copy.sort((a, b) => b.oosReturn - a.oosReturn || b.score - a.score);
    } else if (sortMode === 'symbol') {
      copy.sort((a, b) => a.badge.localeCompare(b.badge) || b.score - a.score);
    } else {
      copy.sort((a, b) => b.score - a.score || b.oosReturn - a.oosReturn);
    }
    return copy;
  }

  function allOrderedBots() {
    const base = activeFilter === 'all' ? bots : (byRoom[activeFilter] || []);
    return sortBots(base);
  }

  const topBot = sortBots(bots)[0] || null;
  if (topBot) selectedId = topBot.id;

  // ---------- DOM Containers ----------
  const filterGroup = h('div', { class: 'bw-filter-group', role: 'tablist', 'aria-label': 'סינון חדרי משימה' });
  const floorStage = h('div', { class: 'bw-floor-stage' });
  const floorPlate = h('div', { class: 'bw-floor-plate' });
  floorStage.appendChild(floorPlate);
  const inspector = h('aside', { class: 'bw-inspector', 'aria-label': 'לוח מוח סוכן' });

  const sortSelect = h('select', {
    class: 'bw-select',
    'aria-label': 'מיון סוכנים',
    onchange: (e) => {
      sortMode = e.target.value;
      renderFloor();
    },
  },
    h('option', { value: 'score', text: 'מיון: לפי ציון' }),
    h('option', { value: 'oos', text: 'מיון: תשואת OOS' }),
    h('option', { value: 'symbol', text: 'מיון: שם נכס' }),
  );

  const btnTilt = h('button', {
    type: 'button',
    class: 'bw-pill-btn',
    'aria-pressed': 'false',
    title: 'הפעל/כבה הטיית שולחן אדריכלית קלה ב־CSS',
    onclick: () => {
      tilt3D = !tilt3D;
      floorStage.classList.toggle('is-3d', tilt3D);
      btnTilt.classList.toggle('is-active', tilt3D);
      btnTilt.setAttribute('aria-pressed', String(tilt3D));
      btnTilt.textContent = tilt3D ? '📐 מבט שטוח' : '🧊 שולחן 3D';
    },
  }, '🧊 שולחן 3D');

  const thoughts = [
    topBot ? `מוביל כרגע: ${topBot.symbol} (${topBot.tf}) · ציון ${topBot.score}/100` : 'מנטר את כל חדרי המשימה…',
    `${bots.length} סוכנים מחוברים · ${liveCount} במסחר חי · ${byRoom.lab.length} במעבדת אופטימיזציה`,
    'הערכת OOS, Profit Factor וחוסן משטר פעילה בכל שולחן',
    'המערכת בוחנת קידום מועמדים מהמעבדה לזירת המסחר החיה',
  ];
  let thoughtIdx = 0;
  const nexusThoughtEl = h('div', { class: 'bw-nexus-thought', text: thoughts[0] });

  // ---------- Render Helpers ----------
  function renderFilters() {
    const items = [
      h('button', {
        type: 'button',
        role: 'tab',
        class: 'bw-pill-btn' + (activeFilter === 'all' ? ' is-active' : ''),
        style: { '--pill-accent': '#38bdf8' },
        'aria-selected': String(activeFilter === 'all'),
        onclick: () => {
          activeFilter = 'all';
          renderFilters();
          renderFloor();
        },
      },
        h('span', { text: 'כל החדרים' }),
        h('span', { class: 'bw-pill-count', text: String(bots.length) }),
      ),
      ...ROOMS.map((r) => {
        const cnt = byRoom[r.id]?.length || 0;
        const isActive = activeFilter === r.id;
        return h('button', {
          type: 'button',
          role: 'tab',
          class: 'bw-pill-btn' + (isActive ? ' is-active' : ''),
          style: { '--pill-accent': r.color },
          'aria-selected': String(isActive),
          onclick: () => {
            activeFilter = activeFilter === r.id ? 'all' : r.id;
            renderFilters();
            renderFloor();
          },
        },
          h('span', { text: `${r.icon} ${r.he}` }),
          h('span', { class: 'bw-pill-count', text: String(cnt) }),
        );
      }),
    ];
    setChildren(filterGroup, items);
  }

  function renderPod(bot) {
    const isSel = selectedId === bot.id;
    const tone = scoreTone(bot.score);
    const oosSign = bot.oosReturn > 0 ? '+' : '';
    const oosText = `${oosSign}${bot.oosReturn.toFixed(1)}%`;

    return h('button', {
      type: 'button',
      class: 'bw-pod' + (isSel ? ' is-selected' : ''),
      style: { '--bay-color': bot.color, '--score-color': tone },
      'aria-pressed': String(isSel),
      'aria-label': `${bot.symbol} ${bot.tf}, ציון ${bot.score}, ${ROOM_BY_ID[bot.room]?.he || ''}`,
      onclick: () => {
        selectedId = bot.id;
        renderFloor();
        renderInspector();
      },
    },
      h('div', { class: 'bw-pod-top' },
        h('span', { class: 'bw-pod-id' },
          h('span', { class: 'bw-pod-avatar', html: botEmblemSvg(bot.room) }),
          h('span', { class: 'bw-pod-sym', text: bot.badge }),
        ),
        h('span', { class: 'bw-pod-score', style: { color: tone }, text: String(bot.score) }),
      ),
      h('div', { class: 'bw-pod-mid' },
        h('span', { text: bot.tf }),
        h('span', {
          class: 'bw-pod-oos',
          style: { color: bot.oosReturn >= 0 ? '#86efac' : '#fca5a5' },
          text: `OOS ${oosText}`,
        }),
      ),
      h('div', { class: 'bw-pod-bar' },
        h('i', { style: { width: `${Math.max(4, Math.min(100, bot.score))}%` } }),
      ),
    );
  }

  function renderBay(room, isSingle) {
    const list = sortBots(byRoom[room.id] || []);
    const roomAvg = list.length
      ? Math.round(list.reduce((acc, b) => acc + b.score, 0) / list.length)
      : 0;
    const hasSelected = list.some((b) => b.id === selectedId);
    const isDense = !isSingle && list.length > 8;

    return h('section', {
      class: 'bw-bay' + (hasSelected ? ' is-highlighted' : '') + (isDense ? ' is-dense' : ''),
      style: { '--bay-color': room.color },
      'aria-label': room.he,
    },
      h('div', { class: 'bw-bay-head' },
        h('div', { class: 'bw-bay-title-wrap' },
          h('span', { class: 'bw-bay-icon', text: room.icon }),
          h('div', { style: { minWidth: 0 } },
            h('div', { class: 'bw-bay-name', text: room.he }),
            h('div', { class: 'bw-bay-code', text: `${room.code} · ${room.en}` }),
          ),
        ),
        h('div', { class: 'bw-bay-meta' },
          list.length
            ? h('span', { class: 'tiny mono muted', text: `AVG ${roomAvg}` })
            : null,
          h('span', { class: 'bw-bay-badge', text: String(list.length) }),
        ),
      ),
      list.length
        ? h('div', { class: 'bw-pods-grid' }, ...list.map(renderPod))
        : h('div', { class: 'bw-empty-bay', text: room.emptyText }),
    );
  }

  function renderNexusSpine() {
    return h('div', { class: 'bw-nexus-spine' },
      h('div', { class: 'bw-nexus-core' },
        h('div', { class: 'bw-nexus-emblem', html: coreEmblemSvg() }),
        h('div', { class: 'bw-nexus-text' },
          h('div', { class: 'bw-nexus-title', text: 'CORE AI · צומת פיקוד מרכזי' }),
          nexusThoughtEl,
        ),
      ),
      h('div', { class: 'bw-nexus-conduits' },
        ...ROOMS.map((r) => h('span', {
          class: 'bw-conduit-node',
          style: { '--bay-color': r.color },
          title: `${r.he}: ${byRoom[r.id]?.length || 0}`,
        },
          h('i', {}),
          h('span', { text: `${r.code} (${byRoom[r.id]?.length || 0})` }),
        )),
      ),
    );
  }

  function renderFloor() {
    if (activeFilter !== 'all') {
      const target = ROOM_BY_ID[activeFilter];
      setChildren(floorPlate, [
        renderNexusSpine(),
        h('div', { class: 'bw-floor-row is-single' }, renderBay(target, true)),
      ]);
      return;
    }

    // Smart architectural proportions: if Lab has many more bots than Archive, give it wider bay space
    const labLen = byRoom.lab.length;
    const archLen = byRoom.archive.length;
    const bottomCols = labLen >= 8 && archLen <= 3
      ? 'minmax(0, 1.85fr) minmax(245px, 1fr)'
      : 'repeat(2, minmax(0, 1fr))';

    const topRow = h('div', { class: 'bw-floor-row' },
      renderBay(ROOM_BY_ID.champions, false),
      renderBay(ROOM_BY_ID.trade, false),
    );
    const bottomRow = h('div', {
      class: 'bw-floor-row',
      style: { gridTemplateColumns: bottomCols },
    },
      renderBay(ROOM_BY_ID.lab, false),
      renderBay(ROOM_BY_ID.archive, false),
    );

    setChildren(floorPlate, [topRow, renderNexusSpine(), bottomRow]);
  }

  function stepSelection(delta) {
    const list = allOrderedBots();
    if (!list.length) return;
    const curIdx = list.findIndex((b) => b.id === selectedId);
    const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
    selectedId = list[nextIdx].id;
    renderFloor();
    renderInspector();
  }

  function renderInspector() {
    const bot = bots.find((b) => b.id === selectedId) || null;
    if (!bot) {
      const fleetColor = scoreTone(avgScore);
      setChildren(inspector, [
        h('div', { class: 'bw-insp-kicker', style: { color: '#c4b5fd' } },
          h('span', { text: '🧠 CORE AI · סקירת צי' }),
          h('span', { class: 'muted', text: `${bots.length} UNITS` }),
        ),
        h('div', { class: 'bw-insp-head' },
          h('div', { style: { minWidth: 0 } },
            h('div', { class: 'bw-insp-title', text: 'מרכז הפיקוד פעיל' }),
            h('div', {
              class: 'bw-insp-label',
              text: 'לחץ על כל עמדת סוכן במפה כדי לראות את המדדים, הנימוק והחלטת ועדת ה־AI בזמן אמת.',
            }),
          ),
          h('div', { class: 'bw-gauge' },
            h('div', { html: makeGaugeSvg(avgScore, fleetColor) }),
            h('div', { style: { textAlign: 'center', zIndex: 1 } },
              h('div', { class: 'bw-gauge-val', style: { color: fleetColor }, text: String(avgScore) }),
              h('div', { class: 'bw-gauge-sub', text: 'AVG' }),
            ),
          ),
        ),
        h('div', {},
          h('div', { class: 'tiny muted', style: { marginBottom: '6px', display: 'flex', justifyContent: 'space-between' } },
            h('span', { text: 'פיזור הסוכנים בין החדרים' }),
            h('span', { class: 'mono', text: `${bots.length} TOTAL` }),
          ),
          h('div', { class: 'bw-dist-bar' },
            ...ROOMS.map((r) => {
              const cnt = byRoom[r.id]?.length || 0;
              if (!cnt) return null;
              return h('div', {
                title: `${r.he}: ${cnt}`,
                style: {
                  width: `${(cnt / Math.max(1, bots.length)) * 100}%`,
                  background: r.color,
                },
              });
            }),
          ),
        ),
        topBot
          ? h('div', { class: 'bw-note-box' },
              h('b', { text: '🏆 מוביל כרגע: ' }),
              `${topBot.symbol} (${topBot.tf}) · ציון ${topBot.score}/100`,
            )
          : null,
        h('div', { class: 'bw-insp-foot' },
          topBot
            ? h('button', {
                type: 'button',
                class: 'btn btn-sm btn-primary',
                onclick: () => {
                  selectedId = topBot.id;
                  renderFloor();
                  renderInspector();
                },
              }, `פתח מוח של ${topBot.badge}`)
            : null,
        ),
      ]);
      return;
    }

    const d = bot.decision;
    const tone = scoreTone(bot.score);
    const room = ROOM_BY_ID[bot.room];
    const statusHe =
      bot.status === 'retired'
        ? 'ארכיון'
        : bot.isChampion
          ? 'אלוף חי'
          : bot.status === 'live'
            ? 'מסחר חי'
            : bot.status === 'dry-run'
              ? 'הרצה על יבש'
              : 'אופטימיזציה';

    const titleText =
      bot.short && bot.short.toUpperCase() !== String(bot.symbol).toUpperCase()
        ? `${bot.symbol} · ${bot.short}`
        : `${bot.symbol} · ${bot.tf}`;

    const kpis = [
      ['תשואת OOS', d ? pct(d.oosReturn || 0) : '—'],
      ['Profit Factor', String(d?.profitFactor ?? '—')],
      ['PnL נייר', d ? pct(d.livePnl || 0) : '—'],
      ['הקצאת הון', pct(bot.weight * 100)],
      ['טווח זמן', bot.tf],
      ['סטטוס', statusHe],
    ];

    setChildren(inspector, [
      h('div', { class: 'bw-insp-kicker', style: { color: bot.color } },
        h('span', { text: `🧠 LIVE CORTEX · ${room?.he || ''}` }),
        h('span', { class: 'muted', text: d?.grade ? `GRADE ${d.grade}` : 'ACTIVE' }),
      ),
      h('div', { class: 'bw-insp-head' },
        h('div', { style: { minWidth: 0 } },
          h('div', { class: 'bw-insp-title', text: titleText }),
          h('div', { class: 'bw-insp-label', dir: 'auto', text: bot.label }),
          h('div', { class: 'tiny mono', style: { marginTop: '4px', color: bot.color }, text: `${room?.icon || ''} ${bot.task}` }),
        ),
        h('div', { class: 'bw-gauge' },
          h('div', { html: makeGaugeSvg(bot.score, tone) }),
          h('div', { style: { textAlign: 'center', zIndex: 1 } },
            h('div', { class: 'bw-gauge-val', style: { color: tone }, text: String(bot.score) }),
            h('div', { class: 'bw-gauge-sub', text: d?.grade || 'PTS' }),
          ),
        ),
      ),
      h('div', { class: 'bw-kpi-grid' },
        ...kpis.map(([k, v]) => h('div', { class: 'bw-kpi-box' },
          h('span', { text: k }),
          h('b', { text: v }),
        )),
      ),
      h('div', { class: 'bw-note-box' },
        h('b', { text: 'נימוק מנוע החיים: ' }),
        bot.decision?.reason || 'טרם הופק נימוק — הרץ הערכה מלאה.',
      ),
      bot.aiReason
        ? h('div', { class: 'bw-note-box is-ai' },
            h('b', { text: '🤖 ועדת AI: ' }),
            bot.aiReason,
          )
        : null,
      h('div', { class: 'bw-insp-foot' },
        h('div', { class: 'row', style: { gap: '6px' } },
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => stepSelection(-1) }, '→ הקודם'),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => stepSelection(1) }, 'הבא ←'),
        ),
        h('button', {
          type: 'button',
          class: 'btn btn-sm btn-ghost',
          onclick: () => {
            selectedId = null;
            renderFloor();
            renderInspector();
          },
        }, 'סקירת צי'),
      ),
    ]);
  }

  // ---------- Card Assembly ----------
  const card = h('div', {
    class: 'card bot-world-card',
    'data-live-static': 'bot-world',
  },
    h('div', { class: 'bw-head' },
      h('div', { class: 'bw-head-main' },
        h('div', { class: 'bw-kicker' },
          h('span', { class: 'bw-status-dot' }),
          h('span', { text: 'ALTA COMMAND FLOOR · OPERATIONS DECK' }),
        ),
        h('h2', {
          class: 'bw-title',
          text: `מרחב פיקוד וחדרי משימה · ${bots.length} סוכנים ב־${ROOMS.length} עמדות`,
        }),
        h('div', {
          class: 'bw-sub',
          text: 'מפת קומת המסחר האדריכלית: קלה במיוחד למשאבים, נגישה וברורה — לחץ על כל עמדת בוט לפתיחת המוח והמדדים שלו לצד המפה.',
        }),
      ),
      h('div', { class: 'bw-stats-bar' },
        h('div', { class: 'bw-stat-chip' }, h('span', { text: 'סוכנים' }), h('b', { text: String(bots.length) })),
        h('div', { class: 'bw-stat-chip', style: { borderColor: 'rgba(251,191,36,0.3)' } },
          h('span', { text: 'אלופים' }), h('b', { style: { color: '#fbbf24' }, text: String(champCount) })),
        h('div', { class: 'bw-stat-chip', style: { borderColor: 'rgba(34,211,238,0.3)' } },
          h('span', { text: 'מסחר חי' }), h('b', { style: { color: '#22d3ee' }, text: String(liveCount) })),
        h('div', { class: 'bw-stat-chip', style: { borderColor: 'rgba(168,85,247,0.3)' } },
          h('span', { text: 'ציון ממוצע' }), h('b', { style: { color: '#c4b5fd' }, text: `${avgScore}/100` })),
      ),
    ),

    h('div', { class: 'bw-controls' },
      filterGroup,
      h('div', { class: 'bw-action-group' }, sortSelect, btnTilt),
    ),

    h('div', { class: 'bw-workspace' },
      floorStage,
      inspector,
    ),
  );

  // Light low-frequency status ticker (no rAF, stops automatically on unmount)
  const ticker = setInterval(() => {
    if (!card.isConnected) {
      clearInterval(ticker);
      return;
    }
    thoughtIdx = (thoughtIdx + 1) % thoughts.length;
    nexusThoughtEl.textContent = thoughts[thoughtIdx];
  }, 5500);

  renderFilters();
  renderFloor();
  renderInspector();

  return card;
}
