import { callChat, probe, ProviderError } from './adapters.mjs';
import { get } from './db.mjs';
import { ensureKey, ensureSlot, makeSlotId, recordFailure, recordSuccess, slotStatus, syncSlotWindows } from './ledger.mjs';
import { redact } from './redact.mjs';
import { discoverKeys, isDisabled, loadRegistry, resolveBaseUrl, SPEED } from './registry.mjs';
import { estimateTokens, sleep } from './util.mjs';

export class AllProvidersFailedError extends Error {
  constructor(message, attempts = []) {
    super(message);
    this.name = 'AllProvidersFailedError';
    this.attempts = attempts;
  }
}

export function createRouter({ db, env = process.env, root, registry, fetchImpl = fetch } = {}) {
  const reg = registry || loadRegistry(root);
  const inFlight = new Map(); // providerId -> count
  const waiters = [];

  function getInFlight(providerId) {
    return inFlight.get(providerId) || 0;
  }

  function incInFlight(providerId, delta) {
    const next = Math.max(0, getInFlight(providerId) + delta);
    inFlight.set(providerId, next);
    if (delta < 0 && waiters.length) {
      while (waiters.length) waiters.shift()();
    }
  }

  function waitSlotChange(ms, signal) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(t);
        const i = waiters.indexOf(finish);
        if (i >= 0) waiters.splice(i, 1);
        resolve();
      };
      const t = setTimeout(finish, ms);
      waiters.push(finish);
      signal?.addEventListener?.('abort', finish, { once: true });
    });
  }

  function candidates({
    minContext = 0, requireTools = false, preferSpeed = false, preferQuality = true,
    provider = null, model = null, tags = null, now = Date.now(),
  } = {}) {
    syncSlotWindows(db, now);
    const out = [];

    for (const def of Object.values(reg.providers)) {
      if (provider && def.id !== provider) continue;
      if (isDisabled(def, env)) continue;
      const baseUrl = resolveBaseUrl(def, env);
      if (!baseUrl) continue;
      const keys = discoverKeys(def, env);
      if (!keys.length) continue;

      const matchingModels = reg.models.filter((m) => {
        if (m.provider !== def.id) return false;
        if (model && m.id !== model) return false;
        if (minContext && (m.context || 0) < minContext) return false;
        if (requireTools && !m.tools) return false;
        if (tags?.length && !tags.some((t) => m.tags?.includes(t))) return false;
        return true;
      });

      for (const k of keys) {
        ensureKey(db, { keyId: k.keyId, provider: def.id, envVar: k.envVar }, now);
        for (const m of matchingModels) {
          const sid = makeSlotId(def.id, k.keyId, m.id);
          ensureSlot(db, { slotId: sid, provider: def.id, keyId: k.keyId, model: m.id }, now);
          const sRow = get(db, 'SELECT * FROM slots WHERE slot_id=?', sid);
          const st = slotStatus(db, sRow, def, now);
          if (st.status !== 'ready') continue;

          const rpd = def.limits?.rpd || 1000;
          const util = (sRow.day_count || 0) / rpd;
          const speedScore = SPEED[m.speed] || 2;
          const qualScore = m.quality || 3;
          const score =
            (def.priority || 50) * 0.5 +
            (preferQuality ? qualScore * 12 : 0) +
            (preferSpeed ? speedScore * 10 : speedScore * 2) -
            util * 30;

          out.push({
            def, baseUrl, key: k, model: m, slotId: sid, slotRow: sRow,
            score, lastUsedAt: sRow.last_used_at || 0,
          });
        }
      }
    }

    out.sort((a, b) => {
      if (Math.abs(b.score - a.score) > 3) return b.score - a.score;
      if (a.lastUsedAt !== b.lastUsedAt) return a.lastUsedAt - b.lastUsedAt;
      return b.score - a.score;
    });
    return out;
  }

  async function chat({
    messages, maxTokens = 1024, temperature = 0.2, tools = null,
    minContext = 0, requireTools = false, preferSpeed = false, preferQuality = true,
    provider = null, model = null, tags = null,
    taskId = null, projectId = null, purpose = 'chat', signal = null,
  }) {
    const promptChars = messages.reduce((s, m) => s + String(m.content || '').length, 0);
    const estTokens = estimateTokens(promptChars) + Math.min(maxTokens, 512);
    const list = candidates({ minContext, requireTools, preferSpeed, preferQuality, provider, model, tags });

    if (!list.length) {
      throw new AllProvidersFailedError('No ready providers/models available (check `pool status` or env vars).', []);
    }

    const attempts = [];
    const deferred = [];

    const tryCandidate = async (cand) => {
      const cap = cand.def.concurrency || 2;
      if (getInFlight(cand.def.id) >= cap) return { busy: true };

      incInFlight(cand.def.id, 1);
      const started = Date.now();
      try {
        const res = await callChat({
          def: cand.def, baseUrl: cand.baseUrl, model: cand.model.id,
          secret: cand.key.secret, messages, maxTokens, temperature, tools,
          timeoutMs: cand.def.timeoutMs || 60_000, fetchImpl, signal, env,
        });
        const latencyMs = Date.now() - started;
        recordSuccess(db, {
          slotId: cand.slotId, keyId: cand.key.keyId, provider: cand.def.id, model: cand.model.id,
          taskId, projectId, purpose, upstream: res.upstream, latencyMs,
          usage: res.usage, promptChars, estimatedTokens: estTokens, rate: res.rate,
        });
        return {
          ok: true,
          content: res.content,
          toolCalls: res.toolCalls,
          provider: cand.def.id,
          model: cand.model.id,
          keyId: cand.key.keyId,
          upstream: res.upstream,
          latencyMs,
          usage: res.usage,
          attempts,
        };
      } catch (err) {
        if (signal?.aborted) throw err;
        const latencyMs = Date.now() - started;
        const status = err instanceof ProviderError ? err.status : 0;
        const retryAfterMs = err instanceof ProviderError ? err.retryAfterMs : null;
        const safeMsg = redact(err.message, env);
        recordFailure(db, {
          slotId: cand.slotId, keyId: cand.key.keyId, provider: cand.def.id, model: cand.model.id,
          taskId, projectId, purpose, status, error: safeMsg, latencyMs, promptChars,
          retryAfterMs, keyless: !!cand.def.keyless, limitScope: cand.def.limitScope || 'model',
        });
        attempts.push({ provider: cand.def.id, model: cand.model.id, status, error: safeMsg, latencyMs });
        return { ok: false };
      } finally {
        incInFlight(cand.def.id, -1);
      }
    };

    for (const cand of list) {
      if (signal?.aborted) throw new Error('Aborted');
      const r = await tryCandidate(cand);
      if (r.busy) { deferred.push(cand); continue; }
      if (r.ok) return r;
    }

    // If all non-busy candidates failed and some were skipped due to local concurrency cap,
    // wait for an in-flight request to finish instead of failing immediately.
    const waitDeadline = Date.now() + 180_000;
    while (deferred.length && Date.now() < waitDeadline) {
      if (signal?.aborted) throw new Error('Aborted');
      const idx = deferred.findIndex((c) => getInFlight(c.def.id) < (c.def.concurrency || 2));
      if (idx === -1) {
        await waitSlotChange(500, signal);
        continue;
      }
      const [cand] = deferred.splice(idx, 1);
      const r = await tryCandidate(cand);
      if (r.busy) {
        deferred.push(cand);
        await waitSlotChange(250, signal);
        continue;
      }
      if (r.ok) return r;
    }

    if (!attempts.length && deferred.length) {
      throw new AllProvidersFailedError('Timed out waiting for busy provider concurrency slot.', attempts);
    }

    const summary = attempts.map((a) => `${a.provider}/${a.model} (${a.status || 'err'}: ${a.error.slice(0, 80)})`).join('; ');
    throw new AllProvidersFailedError(`All ${attempts.length} candidate(s) failed: ${summary}`, attempts);
  }

  async function healthCheck({ provider = null } = {}) {
    const results = [];
    for (const def of Object.values(reg.providers)) {
      if (provider && def.id !== provider) continue;
      if (isDisabled(def, env)) {
        results.push({ provider: def.id, ok: false, status: 'disabled', models: [] });
        continue;
      }
      const baseUrl = resolveBaseUrl(def, env);
      const keys = discoverKeys(def, env);
      if (!baseUrl || !keys.length) {
        results.push({ provider: def.id, ok: false, status: 'unconfigured', models: [] });
        continue;
      }
      const res = await probe({ def, baseUrl, secret: keys[0].secret, env, fetchImpl });
      results.push({
        provider: def.id,
        ok: res.ok,
        status: res.status,
        discoveredModels: res.models?.length ?? null,
        error: res.error,
      });
    }
    return results;
  }

  return { registry: reg, candidates, chat, healthCheck, getInFlight };
}
