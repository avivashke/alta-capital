import crypto from 'node:crypto';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

export const sleep = (ms, signal) => new Promise((resolve) => {
  const t = setTimeout(resolve, Math.max(0, ms));
  signal?.addEventListener?.('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

export const newId = (prefix = 't') => `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

export const dayKey = (ts) => new Date(ts).toISOString().slice(0, 10);

export function nextUtcMidnight(ts) {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export const estimateTokens = (text) => Math.ceil(String(text || '').length / 4);

/** node:sqlite only binds null/number/bigint/string/Buffer. */
export const nn = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

export function truncateMiddle(s, max = 4000) {
  s = String(s ?? '');
  if (s.length <= max) return s;
  const half = Math.floor((max - 40) / 2);
  return `${s.slice(0, half)}\n... [${s.length - 2 * half} chars truncated] ...\n${s.slice(-half)}`;
}

export const tail = (s, max = 4000) => {
  s = String(s ?? '');
  return s.length <= max ? s : `...[truncated]\n${s.slice(-max)}`;
};

export function fmtMs(ms) {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return '-';
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  return `${h}h${String(m % 60).padStart(2, '0')}m`;
}

export function table(rows, columns) {
  if (!rows.length) return '(none)';
  const cols = columns || Object.keys(rows[0]);
  const str = (v) => (v == null ? '' : String(v));
  const widths = cols.map((c) => Math.min(60, Math.max(c.length, ...rows.map((r) => str(r[c]).length))));
  const line = (vals) => vals.map((v, i) => str(v).slice(0, widths[i]).padEnd(widths[i])).join('  ');
  return [line(cols), line(widths.map((w) => '-'.repeat(w))), ...rows.map((r) => line(cols.map((c) => r[c])))].join('\n');
}
