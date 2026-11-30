// Prediction-Market Intelligence (client): Polymarket · Kalshi · Manifold + top bettor positioning.
// Fetches /api/predictions (aggregated on the server) and renders a shared card used by
// the Fundamental Lab and the Gann forecast feed.

import { h, tag } from './ui.js';

const state = {
  bySymbol: {}, // symbol -> { at, data }
  loading: {}, // symbol -> true
  errors: {}, // symbol -> message
  showAll: {}, // symbol -> bool
};
const TTL_MS = 5 * 60 * 1000;
const inflight = new Map();

function symbolKey(symbol) {
  return String(symbol || '').trim().toUpperCase();
}

export function getCachedPredictions(symbol) {
  const cached = state.bySymbol[symbolKey(symbol)];
  if (!cached) return null;
  return cached.data;
}

export async function fetchPredictionMarkets(symbol, { force = false } = {}) {
  const key = symbolKey(symbol);
  const cached = state.bySymbol[key];
  if (!force && cached && Date.now() - cached.at < TTL_MS) return cached.data;
  if (inflight.has(key)) return inflight.get(key);

  const promise = (async () => {
    try {
      const res = await fetch(`/api/predictions?symbol=${encodeURIComponent(key)}${force ? '&force=1' : ''}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data?.ok) throw new Error(data?.error || 'unavailable');
      state.bySymbol[key] = { at: Date.now(), data };
      delete state.errors[key];
      return data;
    } catch (err) {
      state.errors[key] = err.message || 'שגיאת רשת';
      return null;
    } finally {
      state.loading[key] = false;
      inflight.delete(key);
    }
  })();

  state.loading[key] = true;
  inflight.set(key, promise);
  return promise;
}

export function predictionContextLines(symbol) {
  const data = getCachedPredictions(symbol);
  if (!data?.markets?.length) return [];
  const lines = [`שוקי חיזוי (${data.markets.length} שווקים): ${data.consensus?.summary || ''}`];
  for (const m of data.markets.slice(0, 5)) {
    const bettors = (m.topBettors || []).slice(0, 2)
      .map((b) => `${b.name} ${b.outcome} $${Math.round(b.amountUsd).toLocaleString('en-US')}`)
      .join(', ');
    lines.push(`- ${m.platform}: ${m.question} → YES ${m.yesProbPct}% (נפח $${Math.round(m.volumeUsd || 0).toLocaleString('en-US')})${bettors ? ` · מהמרים מובילים: ${bettors}` : ''}`);
  }
  return lines;
}

function fmtUsd(v) {
  const n = Number(v || 0);
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${Math.round(n)}`;
}

function fmtClose(iso) {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleDateString('he-IL', { day: '2-digit', month: 'short', year: '2-digit' });
}

function probabilityBar(pct, dir) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  const color = dir === 'bearish' ? '#f05b5b' : dir === 'bullish' ? '#2ecc71' : '#3b82f6';
  return h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: '150px' } },
    h('div', { style: { flex: '1', height: '8px', background: '#111c2e', borderRadius: '999px', overflow: 'hidden' } },
      h('div', { style: { width: `${p}%`, height: '100%', background: color, borderRadius: '999px' } })),
    h('b', { class: 'mono', style: { color, fontSize: '12px', minWidth: '46px', textAlign: 'left' }, text: `${p.toFixed(0)}%` }),
  );
}

function bettorChips(bettors) {
  if (!Array.isArray(bettors) || !bettors.length) return h('span', { class: 'tiny muted', text: '—' });
  return h('div', { class: 'row wrap', style: { gap: '4px' } },
    ...bettors.slice(0, 3).map((b) => h('span', {
      class: 'tiny mono',
      style: {
        padding: '2px 7px',
        borderRadius: '999px',
        border: `1px solid ${b.outcome === 'NO' ? 'rgba(240,91,91,0.45)' : 'rgba(46,204,113,0.45)'}`,
        color: b.outcome === 'NO' ? '#f8a5a5' : '#9be7c0',
        background: 'rgba(9, 15, 26, 0.75)',
        whiteSpace: 'nowrap',
      },
      title: `${b.name} · ${b.outcome} · ${fmtUsd(b.amountUsd)}`,
      text: `${b.name} ${b.outcome} ${fmtUsd(b.amountUsd)}`,
    })));
}

function sourceStatus(data) {
  const failed = (data?.sources || []).filter((s) => !s.ok);
  const okNames = (data?.sources || []).filter((s) => s.ok).map((s) => `${s.name} (${s.count})`).join(' · ');
  return h('div', { class: 'tiny muted', style: { marginTop: '8px', lineHeight: '1.6' } },
    h('span', { text: `מקורות שנטענו: ${okNames || '—'}` }),
    failed.length
      ? h('span', { text: ` · לא זמינים מהמיקום הזה: ${failed.map((s) => s.name).join(', ')}` })
      : null,
  );
}

/**
 * Shared prediction-market card. Renders cached data instantly and kicks off a
 * background load (then re-renders) the first time a symbol is opened.
 */
export function renderPredictionMarketsCard(symbol, ui, { limit = 6 } = {}) {
  const key = symbolKey(symbol);
  const data = getCachedPredictions(key);
  const loading = state.loading[key];
  const error = state.errors[key];

  if (!data && !loading) {
    setTimeout(async () => {
      await fetchPredictionMarkets(key);
      ui.rerender();
    }, 30);
  }

  const showAll = !!state.showAll[key];
  const markets = (data?.markets || []).slice(0, showAll ? 14 : limit);

  return h('div', { class: 'card', style: { marginTop: '14px', borderColor: 'rgba(56, 189, 248, 0.4)' } },
    h('div', { class: 'card-head', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', {},
        h('h2', { text: '🎲 שוקי חיזוי והימורי הון חכם (Polymarket · Kalshi · Manifold)' }),
        h('div', { class: 'card-sub', text: 'הסתברויות הימורים חיות לאירועים, מגמות ונכסים — כולל הפוזיציות של המהמרים המובילים בכל שוק.' }),
      ),
      h('div', { class: 'row wrap', style: { gap: '6px', alignItems: 'center' } },
        data?.consensus ? tag(`${data.consensus.score}/100 · ${data.consensus.bias}`, data.consensus.score >= 60 ? 'live' : data.consensus.score <= 40 ? 'red' : 'opt') : null,
        h('button', {
          class: 'btn btn-sm btn-ghost',
          onclick: async () => {
            await fetchPredictionMarkets(key, { force: true });
            ui.rerender();
          },
        }, loading ? '⏳ טוען…' : '⟳ רענן'),
      ),
    ),

    data?.consensus
      ? h('div', {
        class: 'notice',
        style: {
          marginBottom: '10px',
          fontSize: '13px',
          lineHeight: '1.6',
          background: 'linear-gradient(90deg, rgba(56,189,248,0.12), rgba(46,204,113,0.06))',
          borderRight: '4px solid #38bdf8',
        },
        text: data.consensus.summary,
      })
      : null,

    loading && !data
      ? h('div', { class: 'small muted', text: '⏳ טוען שווקי חיזוי חיים…' })
      : error && !data
        ? h('div', { class: 'small', style: { color: '#f8a5a5' }, text: `טעינת שוקי החיזוי נכשלה: ${error}` })
        : markets.length
          ? h('div', { class: 'table-wrap' },
            h('table', {},
              h('thead', {}, h('tr', {},
                h('th', { text: 'פלטפורמה' }),
                h('th', { text: 'שוק / אירוע' }),
                h('th', { text: 'הסתברות YES' }),
                h('th', { text: 'נפח' }),
                h('th', { text: 'נסגר' }),
                h('th', { text: 'מהמרים מובילים' }),
              )),
              h('tbody', {}, markets.map((m) => h('tr', {},
                h('td', {}, tag(m.platform, 'opt')),
                h('td', { class: 'small', style: { maxWidth: '360px' } },
                  h('a', { href: m.url, target: '_blank', rel: 'noopener noreferrer', style: { color: '#93c5fd', fontWeight: '600' } }, m.question),
                  h('div', { class: 'tiny muted', text: m.direction === 'bullish' ? 'כיוון הימור: עלייה' : m.direction === 'bearish' ? 'כיוון הימור: ירידה' : 'כיוון לא חד-משמעי' }),
                ),
                h('td', {}, probabilityBar(m.yesProbPct, m.direction)),
                h('td', { class: 'mono small', text: fmtUsd(m.volumeUsd) }),
                h('td', { class: 'tiny muted', text: fmtClose(m.closeDate) || '—' }),
                h('td', {}, bettorChips(m.topBettors)),
              ))),
            ),
            data.markets.length > limit
              ? h('button', {
                class: 'btn btn-sm btn-ghost',
                style: { marginTop: '8px' },
                onclick: () => { state.showAll[key] = !showAll; ui.rerender(); },
              }, showAll ? 'הצג פחות' : `הצג עוד ${data.markets.length - limit} שווקים`)
              : null,
          )
          : h('div', { class: 'small muted', text: 'לא נמצאו שווקי חיזוי רלוונטיים לנכס זה כרגע.' }),

    data ? sourceStatus(data) : null,
    h('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: data?.note || 'הסתברויות שוק החיזוי הן הערכת מהמרים, לא תחזית מובטחת. אינו ייעוץ השקעות.' }),
  );
}
