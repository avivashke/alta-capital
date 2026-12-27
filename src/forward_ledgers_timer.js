// Pure cadence helper for the server forward-ledgers timer (paper only, opt-in via env).
// The server timer only starts when FORWARD_LEDGERS_AUTO=1 and then runs once per UTC
// weekday at/after 22:00 UTC, after the US close.

export const FORWARD_LEDGERS_ENV = 'FORWARD_LEDGERS_AUTO';
export const FORWARD_LEDGERS_SCRIPT = 'scripts/asset_ta_forward_ledgers_run.mjs';
export const FORWARD_LEDGERS_INTERVAL_MS = 60_000;
export const FORWARD_LEDGERS_RUN_HOUR_UTC = 22;

export function forwardLedgersAutoEnabled(env = process.env) {
  return String(env?.[FORWARD_LEDGERS_ENV] ?? '') === '1';
}

/**
 * Decide whether the timer should start one scheduled paper run now.
 * Returns { run: boolean, reason, today? }.
 */
export function shouldRunForwardLedgers({ now = Date.now(), lastUtcDate = null, running = false, env = process.env } = {}) {
  if (!forwardLedgersAutoEnabled(env)) return { run: false, reason: 'disabled' };
  if (running) return { run: false, reason: 'running' };
  const d = new Date(now);
  const wd = d.getUTCDay();
  if (wd === 0 || wd === 6) return { run: false, reason: 'weekend' };
  if (d.getUTCHours() < FORWARD_LEDGERS_RUN_HOUR_UTC) return { run: false, reason: 'before_close' };
  const today = d.toISOString().slice(0, 10);
  if (lastUtcDate === today) return { run: false, reason: 'already_ran' };
  return { run: true, reason: 'due', today };
}
