// Gann Academy View (#/gann-academy) — dedicated doctrine curriculum.
// Lessons come from src/gann_academy.js (same calculation logic as the integrated
// Gann engines; see reports/gann-calculation-inventory-2026-12-27.md).

import { h, mount, tag, notice } from '../ui.js';
import { GANN_ACADEMY_INTRO, GANN_ACADEMY_LESSONS } from '../gann_academy.js';

let selectedLessonId = 'ga-sq9';
const revealedAnswers = new Set();

function lessonById(id) {
  return GANN_ACADEMY_LESSONS.find((l) => l.id === id) || GANN_ACADEMY_LESSONS[0];
}

function sectionList(title, items, ordered = false) {
  if (!items || !items.length) return null;
  return h('div', { style: { marginTop: '12px' } },
    h('h3', { style: { fontSize: '14px', color: '#f8fafc', marginBottom: '6px' }, text: title }),
    h(ordered ? 'ol' : 'ul', { style: { margin: '0', paddingRight: '18px', lineHeight: '1.65', color: '#d7e3f4', fontSize: '13.5px' } },
      ...items.map((t) => h('li', { style: { margin: '3px 0' }, text: t })),
    ),
  );
}

function practiceSection(lesson, ui) {
  if (!lesson.practice || !lesson.practice.length) return null;
  return h('div', { style: { marginTop: '12px' } },
    h('h3', { style: { fontSize: '14px', color: '#f8fafc', marginBottom: '6px' }, text: '✍️ שאלות תרגול' }),
    ...lesson.practice.map((p, i) => {
      const key = lesson.id + ':' + i;
      const open = revealedAnswers.has(key);
      return h('div', { class: 'card', style: { background: 'rgba(15, 25, 42, 0.85)', padding: '10px 12px', marginTop: '8px' } },
        h('div', { style: { color: '#e2e8f0', fontSize: '13.5px', lineHeight: '1.55' }, text: `${i + 1}. ${p.q}` }),
        open
          ? h('div', { class: 'small', style: { color: '#a7f3d0', marginTop: '6px', lineHeight: '1.55' }, text: '✔ ' + p.a })
          : h('button', {
            class: 'btn btn-sm btn-ghost',
            style: { marginTop: '6px' },
            onclick: () => { revealedAnswers.add(key); ui?.rerender?.(); },
          }, 'הצג תשובה'),
      );
    }),
  );
}

function renderLesson(lesson, ui) {
  if (lesson.status === 'pending') {
    return h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(250, 204, 21, 0.45)' } },
      h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '6px' } },
        h('h2', { style: { fontSize: '17px' }, text: `שיעור ${lesson.order} · ${lesson.title}` }),
        tag('מערך בהכנה', 'opt'),
      ),
      h('div', { class: 'small muted', style: { marginBottom: '8px' }, text: lesson.source }),
      h('div', { style: { lineHeight: '1.7', color: '#e2e8f0', fontSize: '14px' }, text: lesson.pendingNote }),
    );
  }
  return h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'row between wrap', style: { gap: '8px', marginBottom: '6px' } },
      h('h2', { style: { fontSize: '17px' }, text: `שיעור ${lesson.order} · ${lesson.title}` }),
      tag('מוכן ללימוד', 'live'),
    ),
    h('div', { class: 'small muted', style: { marginBottom: '4px' }, text: 'מקור: ' + lesson.source }),
    sectionList('🎯 מטרות השיעור', lesson.objectives),
    sectionList('📐 המושגים — במלואם', lesson.concepts),
    sectionList('🧮 דוגמה מודרכת', lesson.workedExample),
    practiceSection(lesson, ui),
    sectionList('⚠️ טעויות נפוצות', lesson.mistakes),
  );
}

export function renderGannAcademy(root, ui) {
  const selected = lessonById(selectedLessonId);
  const units = [];
  for (const lesson of GANN_ACADEMY_LESSONS) {
    if (!units.includes(lesson.unit)) units.push(lesson.unit);
  }

  mount(root,
    h('div', { class: 'page-head' },
      h('div', {},
        h('div', { class: 'eyebrow', text: 'Gann Academy · W.D. Gann Doctrine · Same Engines, Taught' }),
        h('h1', { text: '🎓 אקדמיית גאן' }),
        h('p', { text: GANN_ACADEMY_INTRO.body }),
      ),
      h('div', { class: 'head-actions' },
        h('button', { class: 'btn', onclick: () => ui?.go?.('gann') }, '◬ פתח מפת גאן'),
        h('button', { class: 'btn', onclick: () => ui?.go?.('academy') }, '🎓 אקדמיית אסטרטגיות'),
      ),
    ),

    h('div', { class: 'card', style: { marginBottom: '14px' } },
      h('div', { class: 'card-head' },
        h('div', {},
          h('h2', { text: '🧮 מפת מנועי החישוב שהאקדמיה מלמדת' }),
          h('div', { class: 'card-sub', text: 'כל שיעור נלמד בלוגיקה של המנוע שמריץ אותו בפועל במערכת (מלאי: reports/gann-calculation-inventory-2026-12-27.md)' }),
        ),
      ),
      h('div', { style: { lineHeight: '1.65', fontSize: '13.5px', color: '#d7e3f4' } },
        ...GANN_ACADEMY_INTRO.engines.map((e) => h('div', { style: { margin: '4px 0' } },
          h('span', { class: 'mono', style: { color: '#7dd3fc', fontSize: '12.5px' }, text: e.ref }),
          h('span', { text: ' — ' + e.text }),
        )),
      ),
    ),

    h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', {},
          h('h2', { text: '📚 תוכנית הלימודים' }),
          h('div', { class: 'card-sub', text: 'שיעורים בסדר קבוע. בחר שיעור כדי לפתוח את המערך המלא: מטרות, מושגים, דוגמה מודרכת, תרגול וטעויות נפוצות.' }),
        ),
      ),
      ...units.map((unit) => h('div', { style: { marginTop: '10px' } },
        h('div', { class: 'small', style: { fontWeight: '800', color: '#f8fafc', marginBottom: '6px' }, text: unit }),
        h('div', { class: 'row wrap', style: { gap: '8px' } },
          ...GANN_ACADEMY_LESSONS.filter((l) => l.unit === unit).map((l) => h('button', {
            class: 'btn btn-sm' + (l.id === selected.id ? ' btn-primary' : ''),
            onclick: () => { selectedLessonId = l.id; ui?.rerender?.(); },
          }, `${l.order}. ${l.title}${l.status === 'pending' ? ' · בהכנה' : ''}`)),
        ),
      )),
    ),

    renderLesson(selected, ui),

    notice(GANN_ACADEMY_INTRO.honesty, 'blue'),
  );
}
