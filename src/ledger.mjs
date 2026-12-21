import { all, get, run, tx } from './db.mjs';
import { redact } from './redact.mjs';
import { discoverKeys, isDisabled, resolveBaseUrl } from './registry.mjs';
import { dayKey, fmtMs, HOUR, MINUTE, nextUtcMidnight } from './util.mjs';

export const makeSlotId = (provider, keyId, model) => `${provider}|${keyId}|${model}`;

export function ensureKey(db, { keyId, provider, envVar = null }, now = Date.now()) {
  run(
    db,
    `INSERT INTO keys(key_id, provider, env_var, disabled, cooldown_until, updated_at)
     VALUES (?, ?, ?, 0, 0, ?)
     ON CONFLICT(key_id) DO UPDATE SET provider=excluded.provider, env_var=excluded.env_var, updated_at=excluded.updated_at`,
    keyId, provider, envVar, now,
  );
}

export function ensureSlot(db, { slotId, provider, keyId, model }, now = Date.now()) {
  const today = dayKey(now);
  run(
    db,
    `INSERT INTO slots(slot_id, provider, key_id, model, minute_start, day)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(slot_id) DO NOTHING`,
    slotId, provider, keyId, model, now, today,
  );
}

export function syncSlotWindows(db, now = Date.now()) {
  const today = dayKey(now);
  tx(db, () => {
    run(db, `UPDATE slots SET minute_start=?, minute_count=0, minute_tokens=0 WHERE ? - minute_start >= ?`, now, now, MINUTE);
    run(db, `UPDATE slots SET day=?, day_count=0, day_tokens=0, fail_streak=0 WHERE day IS NULL OR day != ?`, today, today);
  });
}

export function slotStatus(db, slotRow, providerDef, now = Date.now()) {
  const keyRow = get(db, 'SELECT disabled, disabled_reason, cooldown_until FROM keys WHERE key_id=?', slotRow.key_id);
  if (keyRow?.disabled) return { status: 'disabled', reason: keyRow.disabled_reason || 'disabled', retryInMs: null };
  if (keyRow?.cooldown_until > now) {
    return { status: 'cooling', reason: 'key cooldown', retryInMs: keyRow.cooldown_until - now };
  }
  if (slotRow.unavailable_until > now) {
    return { status: 'unavailable', reason: slotRow.last_error || 'model unavailable', retryInMs: slotRow.unavailable_until - now };
  }
  if (slotRow.cooldown_until > now) {
    return { status: 'cooling', reason: slotRow.last_error || 'slot cooldown', retryInMs: slotRow.cooldown_until - now };
  }

  const lim = providerDef?.limits || {};
  const scopeKey = providerDef?.limitScope === 'key';
  let minCount = slotRow.minute_count || 0;
  let dayCount = slotRow.day_count || 0;
  let minTokens = slotRow.minute_tokens || 0;
  let dayTokens = slotRow.day_tokens || 0;

  if (scopeKey) {
    const agg = get(
      db,
      `SELECT COALESCE(SUM(minute_count),0) mc, COALESCE(SUM(day_count),0) dc,
              COALESCE(SUM(minute_tokens),0) mt, COALESCE(SUM(day_tokens),0) dt
       FROM slots WHERE key_id=?`,
      slotRow.key_id,
    );
    if (agg) {
      minCount = agg.mc;
      dayCount = agg.dc;
      minTokens = agg.mt;
      dayTokens = agg.dt;
    }
  }

  if (lim.rpd && dayCount >= lim.rpd) {
    return { status: 'exhausted', reason: `RPD ${dayCount}/${lim.rpd}`, retryInMs: nextUtcMidnight(now) - now };
  }
  if (lim.tpd && dayTokens >= lim.tpd) {
    return { status: 'exhausted', reason: `TPD ${dayTokens}/${lim.tpd}`, retryInMs: nextUtcMidnight(now) - now };
  }
  if (lim.rpm && minCount >= lim.rpm) {
    const left = Math.max(1000, MINUTE - (now - (slotRow.minute_start || now)));
    return { status: 'throttled', reason: `RPM ${minCount}/${lim.rpm}`, retryInMs: left };
  }
  if (lim.tpm && minTokens >= lim.tpm) {
    const left = Math.max(1000, MINUTE - (now - (slotRow.minute_start || now)));
    return { status: 'throttled', reason: `TPM ${minTokens}/${lim.tpm}`, retryInMs: left };
  }

  return { status: 'ready', reason: null, retryInMs: 0, dayCount, minCount };
}

export function recordSuccess(db, {
  slotId, keyId, provider, model, taskId = null, projectId = null, purpose = 'chat',
  upstream = null, latencyMs = 0, usage = null, promptChars = 0, estimatedTokens = 0, rate = null,
}, now = Date.now()) {
  const promptTok = usage?.prompt_tokens ?? null;
  const compTok = usage?.completion_tokens ?? null;
  const totalTok = usage?.total_tokens ?? (promptTok != null && compTok != null ? promptTok + compTok : estimatedTokens);
  const isEst = usage?.total_tokens != null ? 0 : 1;
  const remoteRem = rate?.remaining ?? null;
  const remoteReset = rate?.resetMs != null ? now + rate.resetMs : null;

  tx(db, () => {
    syncSlotWindows(db, now);
    run(
      db,
      `UPDATE slots SET
        minute_count = minute_count + 1,
        minute_tokens = minute_tokens + ?,
        day_count = day_count + 1,
        day_tokens = day_tokens + ?,
        total_count = total_count + 1,
        total_tokens = total_tokens + ?,
        cooldown_until = 0,
        unavailable_until = 0,
        fail_streak = 0,
        last_status = 200,
        last_error = NULL,
        last_used_at = ?,
        last_ok_at = ?,
        remote_remaining = COALESCE(?, remote_remaining),
        remote_reset_at = COALESCE(?, remote_reset_at)
       WHERE slot_id = ?`,
      totalTok || 0, totalTok || 0, totalTok || 0, now, now, remoteRem, remoteReset, slotId,
    );
    run(db, `UPDATE keys SET cooldown_until = 0, updated_at = ? WHERE key_id = ?`, now, keyId);
    run(
      db,
      `INSERT INTO calls(ts, task_id, project_id, purpose, provider, model, key_id, upstream, ok, http_status,
        latency_ms, prompt_tokens, completion_tokens, total_tokens, tokens_estimated, prompt_chars, error)
       VALUES (?,?,?,?,?,?,?,?,1,200,?,?,?,?,?,?,NULL)`,
      now, taskId, projectId, purpose, provider, model, keyId, upstream, latencyMs,
      promptTok, compTok, totalTok, isEst, promptChars,
    );
  });
}

export function recordFailure(db, {
  slotId, keyId, provider, model, taskId = null, projectId = null, purpose = 'chat',
  status = 0, error = '', latencyMs = 0, promptChars = 0, retryAfterMs = null,
  keyless = false, limitScope = 'model',
}, now = Date.now()) {
  const safeErr = redact(String(error || `HTTP ${status}`)).slice(0, 300);

  return tx(db, () => {
    syncSlotWindows(db, now);
    const cur = get(db, 'SELECT fail_streak FROM slots WHERE slot_id=?', slotId);
    const streak = (cur?.fail_streak || 0) + 1;

    let slotCooldown = 0;
    let keyCooldown = 0;
    let unavailableUntil = 0;
    let disableKey = false;

    if (status === 401 && !keyless) {
      disableKey = true;
    } else if (status === 401 || status === 403) {
      slotCooldown = Math.min(6 * HOUR, 10 * MINUTE * Math.pow(2, Math.min(streak - 1, 4)));
    } else if (status === 429 || status === 402) {
      const base = retryAfterMs != null ? Math.max(retryAfterMs, 15_000) : (status === 402 && !keyless ? 6 * HOUR : MINUTE);
      slotCooldown = retryAfterMs != null ? base : Math.min(6 * HOUR, base * Math.pow(2, Math.min(streak - 1, 5)));
      if (status === 429 && limitScope === 'key') keyCooldown = slotCooldown;
    } else if ((status === 404 || status === 410) && /model|not found|unavailable|does not exist|retired/i.test(safeErr)) {
      unavailableUntil = now + 6 * HOUR;
    } else {
      slotCooldown = Math.min(HOUR, 15_000 * Math.pow(2, Math.min(streak - 1, 4)));
    }

    run(
      db,
      `UPDATE slots SET
        fail_streak = ?,
        cooldown_until = CASE WHEN ? > 0 THEN ? ELSE cooldown_until END,
        unavailable_until = CASE WHEN ? > 0 THEN ? ELSE unavailable_until END,
        last_status = ?,
        last_error = ?,
        last_used_at = ?
       WHERE slot_id = ?`,
      streak,
      slotCooldown, now + slotCooldown,
      unavailableUntil, now + unavailableUntil,
      status, safeErr, now, slotId,
    );

    if (disableKey) {
      run(db, `UPDATE keys SET disabled=1, disabled_reason=?, updated_at=? WHERE key_id=?`, safeErr, now, keyId);
    } else if (keyCooldown > 0) {
      run(db, `UPDATE keys SET cooldown_until=?, updated_at=? WHERE key_id=?`, now + keyCooldown, now, keyId);
    }

    run(
      db,
      `INSERT INTO calls(ts, task_id, project_id, purpose, provider, model, key_id, upstream, ok, http_status,
        latency_ms, prompt_tokens, completion_tokens, total_tokens, tokens_estimated, prompt_chars, error)
       VALUES (?,?,?,?,?,?,?,NULL,0,?,?,NULL,NULL,0,1,?,?)`,
      now, taskId, projectId, purpose, provider, model, keyId, status, latencyMs, promptChars, safeErr,
    );

    return { streak, slotCooldown, keyCooldown, unavailableUntil, disableKey };
  });
}

export function resetCooldowns(db, { includeDisabled = false } = {}, now = Date.now()) {
  tx(db, () => {
    run(db, `UPDATE slots SET cooldown_until=0, unavailable_until=0, fail_streak=0, last_error=NULL`);
    if (includeDisabled) {
      run(db, `UPDATE keys SET cooldown_until=0, disabled=0, disabled_reason=NULL, updated_at=?`, now);
    } else {
      run(db, `UPDATE keys SET cooldown_until=0, updated_at=?`, now);
    }
  });
}

export function quotaReport(db, { providers, models, env = process.env }, now = Date.now()) {
  syncSlotWindows(db, now);
  const rows = [];
  for (const def of Object.values(providers)) {
    const disabled = isDisabled(def, env);
    const baseUrl = resolveBaseUrl(def, env);
    const keys = discoverKeys(def, env);
    const pModels = models.filter((m) => m.provider === def.id);
    if (disabled || !baseUrl || !keys.length) {
      rows.push({
        provider: def.id,
        configured: false,
        status: disabled ? 'disabled' : 'unconfigured',
        envVars: (def.keyless ? def.requiresEnv : def.envKeys)?.join(' | ') || '-',
        rpm: def.limits?.rpm ? `0/${def.limits.rpm}` : 'unlim',
        rpd: def.limits?.rpd ? `0/${def.limits.rpd}` : 'unlim',
        cooldown: '-',
        models: pModels.length,
      });
      continue;
    }

    for (const k of keys) {
      ensureKey(db, { keyId: k.keyId, provider: def.id, envVar: k.envVar }, now);
      let readyCount = 0;
      let minRetry = null;
      let maxDay = 0;
      let maxMin = 0;
      let worstStatus = 'ready';
      for (const m of pModels) {
        const sid = makeSlotId(def.id, k.keyId, m.id);
        ensureSlot(db, { slotId: sid, provider: def.id, keyId: k.keyId, model: m.id }, now);
        const sRow = get(db, 'SELECT * FROM slots WHERE slot_id=?', sid);
        const st = slotStatus(db, sRow, def, now);
        if (st.status === 'ready') readyCount++;
        else {
          worstStatus = st.status;
          if (st.retryInMs != null) minRetry = minRetry == null ? st.retryInMs : Math.min(minRetry, st.retryInMs);
        }
        maxDay = Math.max(maxDay, sRow.day_count || 0);
        maxMin = Math.max(maxMin, sRow.minute_count || 0);
      }
      const lim = def.limits || {};
      rows.push({
        provider: def.id,
        configured: true,
        key: k.envVar || 'local',
        status: readyCount > 0 ? `ready (${readyCount}/${pModels.length})` : worstStatus,
        rpm: lim.rpm ? `${Math.max(0, lim.rpm - maxMin)}/${lim.rpm}` : 'unlim',
        rpd: lim.rpd ? `${Math.max(0, lim.rpd - maxDay)}/${lim.rpd}` : 'unlim',
        cooldown: readyCount > 0 ? '-' : fmtMs(minRetry),
        models: pModels.length,
      });
    }
  }
  return rows;
}
