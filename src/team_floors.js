// Team Tower — a floor-by-floor view of the whole crew.
// Every character gets a distinct silhouette + colour from its ROLE, and every
// floor is one TEAM with its own neon identity, so the team reads as a building
// instead of a flat list.

import { h } from './ui.js';

// Role = the look of the individual. Shapes differ (helmet clip, torso clip,
// posture, emblem) and so do colours, so a character is recognisable by role
// even before its name is read.
const ROLES = {
  commander: { he: 'מפקד המשימה', en: 'COMMANDER', color: '#ff2f6d', glyph: '★', note: 'הקצאת הון, כיוון התיק והחלטת העל' },
  risk: { he: 'אוכף סיכון', en: 'RISK ENFORCER', color: '#ef4444', glyph: '⛨', note: 'וטו על סטיית drawdown וחשיפה' },
  quant: { he: 'צלף קוונטי', en: 'QUANT SNIPER', color: '#22d3ee', glyph: '◎', note: 'כניסה מדויקת לפי אות סטטיסטי מחושב' },
  reversion: { he: 'טייס חזרה', en: 'REVERSION PILOT', color: '#38bdf8', glyph: '≈', note: 'מסחר סביב ממוצע, קצוות וסטיות יתר' },
  execution: { he: 'רוח ביצוע', en: 'EXECUTION GHOST', color: '#a78bfa', glyph: '➤', note: 'ביצוע שקט, בלי סליפייג׳ מורגש' },
  gann: { he: 'אמן מחזורים', en: 'CYCLE ARTIST', color: '#e0b64a', glyph: '⊞', note: 'זמן, זווית וגיאומטריית מחיר לפי גאן' },
  scout: { he: 'סייר פריצות', en: 'BREAKOUT SCOUT', color: '#fb923c', glyph: '▲', note: 'פריצות, מומנטום ומבנה מגמה' },
  sentiment: { he: 'טורף סנטימנט', en: 'SENTIMENT PREDATOR', color: '#ff2fd0', glyph: '◉', note: 'ציד מהפכים לפי זרימת הרגש בשוק' },
  system: { he: 'שליט המערכת', en: 'SYSTEM OVERLORD', color: '#7cf03b', glyph: '⌬', note: 'תשתית, גרסאות ואוטומציה של הבוטים' },
};

const AGENT_ROLE = {
  cio: 'commander',
  risk: 'risk',
  quant: 'quant',
  backtest: 'quant',
  optimizer: 'quant',
  auditor: 'quant',
  ta: 'scout',
  intel: 'sentiment',
  exec: 'execution',
  dev: 'system',
  github_scout: 'system',
  x_fundamental: 'sentiment',
  yt_strategy_scout: 'sentiment',
  gann_time: 'gann',
  gann_geometry: 'gann',
  gann_patterns: 'gann',
  gann_square: 'gann',
  gann_master: 'gann',
};

const STRATEGY_ROLE = {
  rsi_reversion: 'reversion',
  mean_reversion_z: 'reversion',
  regime_reversion: 'reversion',
  vol_breakout: 'scout',
  squeeze_breakout: 'scout',
  breakout: 'scout',
  ema_trend: 'scout',
  supertrend_adx: 'scout',
  macd_swing: 'scout',
  momentum: 'execution',
  ignition_continuation: 'execution',
  structure_pullback: 'quant',
  horizon_alignment: 'quant',
  regime_trend: 'system',
  gann_swing_sq9: 'gann',
};

// Teams = the floors of the building, top to bottom.
const TEAMS = [
  {
    key: 'command', he: 'קומת הפיקוד', en: 'COMMAND DECK', icon: '⌘', color: '#ff2f6d',
    note: 'החלטת העל: כמה הון נכנס לכל בוט ומתי מכבים',
    agents: ['cio', 'risk'],
  },
  {
    key: 'quant', he: 'קומת המחקר הקוונטי', en: 'QUANT FLOOR', icon: '∑', color: '#22d3ee',
    note: 'אותות, בקטסטים, אופטימיזציה וביקורת אמת',
    agents: ['quant', 'backtest', 'optimizer', 'auditor'],
  },
  {
    key: 'intel', he: 'קומת המודיעין', en: 'INTEL FLOOR', icon: '◎', color: '#ff2fd0',
    note: 'סנטימנט, פונדמנטלס, יוטיוב ו־GitHub — הקלט מהעולם',
    agents: ['intel', 'x_fundamental', 'yt_strategy_scout'],
  },
  {
    key: 'gann', he: 'קומת הגאן', en: 'GANN ATRIUM', icon: '⊞', color: '#e0b64a',
    note: 'מחזורי זמן, זוויות, ריבוע התשע ותבניות',
    agents: ['gann_time', 'gann_geometry', 'gann_patterns', 'gann_square', 'gann_master'],
  },
  {
    key: 'ops', he: 'קומת התפעול', en: 'OPS FLOOR', icon: '⌬', color: '#7cf03b',
    note: 'גרסאות, ביצוע ואוטומציה של הצי',
    agents: ['dev', 'exec', 'github_scout'],
  },
  {
    key: 'intraday', he: 'קומת המסחר התוך־יומי', en: 'INTRADAY PIT', icon: '⚡', color: '#38bdf8',
    note: 'בוטים קצרי טווח — פריצות, מומנטום וסקאלפ',
  },
  {
    key: 'swing', he: 'קומת הסווינג', en: 'SWING TOWER', icon: '◈', color: '#a78bfa',
    note: 'בוטים על יומי/שבועי — מגמה, מבנה וחזרה לממוצע',
  },
  {
    key: 'cryo', he: 'הארכיון הקריוגני', en: 'CRYO ARCHIVE', icon: '❄', color: '#64748b',
    note: 'בוטים שהוצאו מהמשחק — נשמרים ללמידה',
  },
];

const STATUS = {
  live: { he: 'חי', color: '#2ecc71' },
  research: { he: 'מחקר', color: '#38bdf8' },
  'dry-run': { he: 'יבש', color: '#a1a1aa' },
  optimizing: { he: 'באופטימיזציה', color: '#f59e0b' },
  retired: { he: 'בארכיון', color: '#64748b' },
  idle: { he: 'בהמתנה', color: '#8695a8' },
  working: { he: 'בעבודה', color: '#2ecc71' },
};

function roleOf(agent) {
  return ROLES[AGENT_ROLE[agent.id]] ? AGENT_ROLE[agent.id] : 'quant';
}

function deskRole(desk) {
  return ROLES[STRATEGY_ROLE[desk.strategyId]] ? STRATEGY_ROLE[desk.strategyId] : 'quant';
}

function character({ name, roleKey, status, team, index, sub }) {
  const role = ROLES[roleKey];
  const st = STATUS[status] || STATUS.idle;
  const label = `${name} · ${role.he}${sub ? ` · ${sub}` : ''}`;
  return h('div', {
    class: 'tower-char',
    'data-role': roleKey,
    'data-status': status,
    role: 'listitem',
    tabindex: '0',
    title: label,
    'aria-label': `${label} · ${st.he}`,
    style: { '--c': role.color, '--team': team.color, '--i': String(index) },
  },
    h('span', { class: 'tc-aura', 'aria-hidden': 'true' }),
    h('span', { class: 'tc-figure', 'aria-hidden': 'true' },
      h('i', { class: 'tc-head' }),
      h('i', { class: 'tc-body' }),
      h('i', { class: 'tc-badge', text: role.glyph }),
    ),
    h('span', { class: 'tc-shadow', 'aria-hidden': 'true' }),
    h('span', { class: 'tc-name', text: name }),
    h('span', { class: 'tc-role', text: role.he }),
  );
}

// Each bot lives on exactly one floor: cryo if retired, the intraday pit on
// 5m-4h, the swing tower on daily/weekly.
function teamKeyForDesk(desk) {
  if (desk.status === 'retired') return 'cryo';
  return ['5m', '15m', '1h', '4h'].includes(desk.tf) ? 'intraday' : 'swing';
}

function crewFor(team, agentsById, desks) {
  const crew = [];
  for (const id of team.agents || []) {
    const agent = agentsById[id];
    if (!agent) continue;
    crew.push({ name: agent.name || id, roleKey: roleOf(agent), status: agent.status || 'idle', sub: agent.role });
  }
  for (const desk of (desks || []).filter((d) => teamKeyForDesk(d) === team.key)) {
    const label = desk.label && desk.label.length <= 16 ? desk.label : (desk.symbol || desk.short || desk.id);
    crew.push({
      name: label,
      roleKey: deskRole(desk),
      status: desk.status || 'idle',
      sub: `${desk.tf || ''} · ${desk.strategyId || ''}`.replace(/^ · /, ''),
    });
  }
  return crew;
}

function floorEl(team, level, crew) {
  const live = crew.filter((c) => c.status === 'live').length;
  return h('section', {
    class: 'tower-floor',
    'data-team': team.key,
    style: { '--team': team.color },
    'aria-label': `${team.he} · ${crew.length} דמויות`,
  },
    h('div', { class: 'tf-rail', 'aria-hidden': 'true' },
      h('span', { class: 'tf-level', text: `F${level}` }),
      h('span', { class: 'tf-glint' }),
    ),
    h('div', { class: 'tf-main' },
      h('div', { class: 'tf-head' },
        h('div', { class: 'tf-title' },
          h('span', { class: 'tf-icon', text: team.icon, 'aria-hidden': 'true' }),
          h('div', {},
            h('h3', { text: team.he }),
            h('span', { class: 'tf-en', text: team.en }),
          ),
        ),
        h('div', { class: 'tf-meta' },
          h('span', { class: 'tf-count', text: `${crew.length} דמויות` }),
          live ? h('span', { class: 'tf-count live', text: `${live} חי` }) : null,
        ),
      ),
      h('div', { class: 'tf-stage' },
        h('div', { class: 'tf-plane', 'aria-hidden': 'true' },
          h('span', { class: 'tf-sigil', text: team.icon }),
        ),
        h('div', { class: 'tf-crew', role: 'list' },
          ...crew.map((c, i) => character({ ...c, team, index: i })),
        ),
      ),
      h('div', { class: 'tf-note', text: team.note }),
    ),
  );
}

/** The whole building: one floor per team, one look per role. */
export function renderTeamTower(state) {
  const agents = Array.isArray(state.agents) ? state.agents : [];
  const desks = Array.isArray(state.desks) ? state.desks : [];
  const agentsById = Object.fromEntries(agents.map((a) => [a.id, a]));

  const floors = [];
  TEAMS.forEach((team, i) => {
    const crew = crewFor(team, agentsById, desks);
    if (!crew.length) return;
    floors.push(floorEl(team, TEAMS.length - i, crew));
  });

  return h('div', { class: 'card team-tower-card' },
    h('div', { class: 'card-head' },
      h('div', {},
        h('h2', { text: 'מגדל הצוותים · קומה לכל צוות, חזות לכל תפקיד' }),
        h('div', {
          class: 'card-sub',
          text: 'כל דמות מצוירת לפי התפקיד שלה — צבע, צללית, קסדה וסמל שונים לכל אחד מתשעת התפקידים. הקומות מסודרות לפי צוות, מלמעלה למטה: פיקוד, מחקר, מודיעין, גאן, תפעול, מסחר תוך־יומי, סווינג וארכיון.',
        }),
      ),
      h('div', { class: 'tower-legend' },
        ...Object.entries(ROLES).map(([key, r]) => h('span', {
          class: 'lg-item',
          style: { '--c': r.color },
          title: r.note,
        }, h('i', { class: 'lg-dot', 'aria-hidden': 'true' }), r.he)),
      ),
    ),
    h('div', { class: 'tower', role: 'list' }, ...floors),
  );
}
