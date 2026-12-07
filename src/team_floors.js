// Institutional Division Matrix — clean, static analytical overview of all agents & desks.
// Replaces animated cartoon characters with a low-CPU quantitative operations console.

import { h, tag, pct } from './ui.js';

const DIVISIONS = [
  { key: 'command', he: 'פיקוד וניהול סיכונים', en: 'COMMAND & RISK', agents: ['cio', 'risk'] },
  { key: 'quant', he: 'מחקר קוונטי ואימות', en: 'QUANT & VALIDATION', agents: ['quant', 'backtest', 'optimizer', 'auditor', 'ta'] },
  { key: 'intel', he: 'מודיעין שוק ודאטה', en: 'MARKET INTEL', agents: ['intel', 'x_fundamental', 'yt_strategy_scout'] },
  { key: 'gann', he: 'אנליטיקת גאן ומחזורים', en: 'GANN ANALYTICS', agents: ['gann_time', 'gann_geometry', 'gann_patterns', 'gann_square', 'gann_master'] },
  { key: 'ops', he: 'הנדסה וביצוע', en: 'ENGINEERING & EXEC', agents: ['dev', 'exec', 'github_scout'] },
];

const STATUS_META = {
  live: { label: 'LIVE', cls: 'live' },
  busy: { label: 'ACTIVE', cls: 'live' },
  working: { label: 'ACTIVE', cls: 'live' },
  'dry-run': { label: 'DRY-RUN', cls: 'dry' },
  optimizing: { label: 'OPT', cls: 'opt' },
  research: { label: 'RESEARCH', cls: 'opt' },
  paused: { label: 'PAUSED', cls: 'paused' },
  retired: { label: 'ARCHIVED', cls: '' },
  idle: { label: 'READY', cls: '' },
};

function statusBadge(status) {
  const meta = STATUS_META[status] || STATUS_META.idle;
  return tag(meta.label, meta.cls);
}

function renderAgentRow(agent) {
  const st = agent.status === 'busy' ? 'busy' : 'idle';
  return h('div', { class: 'ops-row', title: agent.focus || agent.task || '' },
    h('div', { class: 'ops-row-main' },
      h('span', { class: 'ops-glyph mono', text: agent.icon || '◆' }),
      h('div', {},
        h('div', { class: 'ops-name', text: agent.name || agent.id }),
        h('div', { class: 'ops-sub tiny muted', text: agent.status === 'busy' && agent.task ? agent.task : (agent.role || '') }),
      ),
    ),
    h('div', { class: 'ops-row-meta' },
      h('span', { class: 'tiny mono muted', text: `${agent.completed || 0} משימות` }),
      statusBadge(st),
    ),
  );
}

function renderDeskRow(desk) {
  const oos = desk.oosMetrics?.returnPct ?? desk.bestReturn;
  const label = desk.label && desk.label.length <= 26 ? desk.label : (desk.symbol || desk.short || desk.id);
  return h('div', { class: 'ops-row', title: `${desk.label || desk.id} · ${desk.strategyId || ''}` },
    h('div', { class: 'ops-row-main' },
      h('span', { class: 'ops-glyph mono', text: desk.tf || '—' }),
      h('div', {},
        h('div', { class: 'ops-name', text: label }),
        h('div', { class: 'ops-sub tiny muted mono', text: `${desk.symbol || ''} · ${desk.strategyId || 'במחקר'}` }),
      ),
    ),
    h('div', { class: 'ops-row-meta' },
      oos != null ? h('span', { class: `tiny mono ${oos >= 0 ? 'green' : 'red'}`, text: `OOS ${pct(oos)}` }) : null,
      statusBadge(desk.status),
    ),
  );
}

/** Analytical Division Matrix: zero animation, zero cartoon avatars. */
export function renderTeamTower(state) {
  const agents = Array.isArray(state?.agents) ? state.agents : [];
  const desks = Array.isArray(state?.desks) ? state.desks : [];
  const agentsById = Object.fromEntries(agents.map((a) => [a.id, a]));
  const activeDesks = desks.filter((d) => d.status !== 'retired');
  const retiredDesks = desks.filter((d) => d.status === 'retired');
  const liveCount = activeDesks.filter((d) => d.status === 'live').length;
  const busyCount = agents.filter((a) => a.status === 'busy').length;

  return h('div', { class: 'card ops-matrix-card' },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: 'מטריצת חטיבות הסוכנים והבוטים' }),
        h('div', { class: 'card-sub', text: 'מבנה ארגוני אנליטי וסטטוס בזמן אמת — ללא אנימציות, אפס עומס גרפי.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px' } },
        tag(`${agents.length} סוכנים · ${busyCount} פעילים`, busyCount ? 'live' : 'dry'),
        tag(`${activeDesks.length} שולחנות פעילים · ${liveCount} LIVE`, liveCount ? 'live' : 'opt'),
        retiredDesks.length ? tag(`${retiredDesks.length} בארכיון`, '') : null,
      ),
    ),

    h('div', { class: 'ops-div-grid' },
      ...DIVISIONS.map((div) => {
        const members = div.agents.map((id) => agentsById[id]).filter(Boolean);
        if (!members.length) return null;
        return h('section', { class: 'ops-div-box' },
          h('div', { class: 'ops-div-head' },
            h('div', {},
              h('strong', { text: div.he }),
              h('span', { class: 'tiny muted mono', text: ` · ${div.en}` }),
            ),
            h('span', { class: 'tiny mono muted', text: `${members.length}` }),
          ),
          h('div', { class: 'ops-list' }, ...members.map(renderAgentRow)),
        );
      }),

      h('section', { class: 'ops-div-box ops-div-wide' },
        h('div', { class: 'ops-div-head' },
          h('div', {},
            h('strong', { text: 'שולחנות מסחר פעילים' }),
            h('span', { class: 'tiny muted mono', text: ' · ACTIVE STRATEGY DESKS' }),
          ),
          h('span', { class: 'tiny mono muted', text: `${activeDesks.length} שולחנות` }),
        ),
        activeDesks.length
          ? h('div', { class: 'ops-list ops-list-cols' }, ...activeDesks.slice(0, 18).map(renderDeskRow))
          : h('div', { class: 'tiny muted', style: { padding: '8px 0' }, text: 'אין שולחנות פעילים.' }),
      ),
    ),

    retiredDesks.length
      ? h('div', { class: 'ops-archive-strip tiny muted' },
          h('span', { text: `ארכיון (${retiredDesks.length} בוטים שהוצאו משימוש): ` }),
          h('span', { class: 'mono', text: retiredDesks.slice(0, 8).map((d) => d.symbol || d.short || d.id).join(' · ') + (retiredDesks.length > 8 ? ` +${retiredDesks.length - 8}` : '') }),
        )
      : null,
  );
}
