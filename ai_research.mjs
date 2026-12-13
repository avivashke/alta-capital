// Autonomous AI Research Analyst (runs on the Base Server, uses the local Ollama compute).
// Every few minutes it studies the firm's desks + paper portfolio, asks the local model for
// findings / parameter ideas / risk flags aimed at improving profit, and stores the notes in
// the local SQLite DB so the whole team (and the UI) can read them.
import { readDbFile, getSqlDb, isLocalSql } from './netlify/functions/db.mjs';
import { buildResearchDigest, buildSystemPrompt, parseJson, normalizeNote } from './src/research_digest.js';

const OLLAMA = () => (process.env.OLLAMA_BASE_URL || process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const CF_BRIDGE = () => (process.env.CLOUDFLARE_AI_BRIDGE_URL || 'https://alta-capital.avivashke95.workers.dev/api/llm').replace(/\/+$/, '');
const MODEL = () => process.env.OLLAMA_RESEARCH_MODEL || 'qwen2.5:3b';
const INTERVAL_MIN = () => Math.max(2, Number(process.env.AI_RESEARCH_INTERVAL_MIN) || 10);
const KEEP = 40;

let running = false;
let researchSeq = 0;
let lastRun = { at: 0, ok: null, error: null, ms: 0 };

function ensureTable() {
  if (!isLocalSql()) return null;
  const d = getSqlDb();
  d.exec(`CREATE TABLE IF NOT EXISTS ai_research (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    model TEXT,
    kind TEXT DEFAULT 'pass',
    data TEXT NOT NULL);`);
  return d;
}

function compactDigestForLocalGpu(digest) {
  return {
    totals: digest.totals,
    paper: digest.paper,
    bestDesks: (digest.bestDesks || []).slice(0, 3),
    worstDesks: (digest.worstDesks || []).slice(0, 3),
    families: (digest.families || []).slice(0, 5),
  };
}

async function askCloudPool(digest) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  const compact = compactDigestForLocalGpu(digest);
  try {
    const res = await fetch(CF_BRIDGE(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        action: 'env_chat',
        system: `${buildSystemPrompt('en')}\nReturn valid JSON only.`,
        messages: [{ role: 'user', content: `תקציר נתונים:\n${JSON.stringify(compact)}` }],
        maxTokens: 650,
        temperature: 0.2,
      }),
    });
    if (!res.ok) throw new Error(`Cloud AI HTTP ${res.status}`);
    const j = await res.json();
    if (!j?.ok || !j?.text) throw new Error(j?.error || 'Cloud AI empty');
    return { text: j.text, model: `${j.provider || 'cloud'}/${j.model || 'auto'}` };
  } finally {
    clearTimeout(timer);
  }
}

async function askLocalModel(digest) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  const compact = compactDigestForLocalGpu(digest);
  try {
    const res = await fetch(`${OLLAMA()}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: MODEL(),
        temperature: 0.2,
        max_tokens: 380,
        stream: false,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildSystemPrompt('en') },
          { role: 'user', content: `תקציר נתונים:\n${JSON.stringify(compact)}` },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const j = await res.json();
    return { text: j?.choices?.[0]?.message?.content || '', model: `ollama/${MODEL()}` };
  } finally {
    clearTimeout(timer);
  }
}

async function askHybridResearchModel(digest) {
  researchSeq += 1;
  // 2 of 3 research passes use Free Cloud Pool (fast <2s, frontier 70B-550B models, zero GPU queue lock);
  // every 3rd pass uses Local Intel Arc Ollama with a compact digest so both compute tiers stay warm!
  const localTurn = researchSeq % 3 === 0;
  const order = localTurn ? [askLocalModel, askCloudPool] : [askCloudPool, askLocalModel];
  let lastErr = null;
  for (const fn of order) {
    try {
      const out = await fn(digest);
      if (out?.text) return out;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Hybrid research AI failed');
}

// If the Cloudflare analyst has no fresh note (Workers AI quota/outage), hand ours to the cloud.
async function pushToCloudIfStale(note, model) {
  const base = (process.env.ALTA_CLOUD_URL || '').replace(/\/+$/, '');
  const token = process.env.ALTA_CLOUD_INGEST_TOKEN || '';
  if (!base || !token) return { pushed: false, reason: 'not-configured' };
  try {
    const r = await fetch(`${base}/api/ai-research?limit=1`, { signal: AbortSignal.timeout(15_000) });
    const j = await r.json();
    const latest = j?.notes?.[0];
    const ageMin = latest ? (Date.now() - Date.parse(latest.createdAt)) / 60000 : Infinity;
    if (ageMin < 100) return { pushed: false, reason: 'cloud-fresh' };
    const res = await fetch(`${base}/api/ai-research/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ note, model }),
      signal: AbortSignal.timeout(20_000),
    });
    return { pushed: res.ok, status: res.status };
  } catch (err) {
    return { pushed: false, reason: err.message };
  }
}
export async function runResearchPass() {
  if (running) return { ok: false, reason: 'busy' };
  const d = ensureTable();
  if (!d) return { ok: false, reason: 'local-sql-disabled' };
  running = true;
  const t0 = Date.now();
  try {
    const digest = buildResearchDigest(readDbFile().state);
    if (!digest.totals.desks) throw new Error('no desks with metrics yet');
    const { text: raw, model: usedModel } = await askHybridResearchModel(digest);
    const parsed = parseJson(raw);
    if (!parsed) throw new Error('model returned non-JSON');
    const note = normalizeNote(parsed, digest);
    d.prepare('INSERT INTO ai_research (created_at, model, data) VALUES (?,?,?)')
      .run(new Date().toISOString(), usedModel || MODEL(), JSON.stringify(note));
    d.exec(`DELETE FROM ai_research WHERE id NOT IN (SELECT id FROM ai_research ORDER BY id DESC LIMIT ${KEEP})`);
    const cloud = await pushToCloudIfStale(note, usedModel || MODEL());
    lastRun = { at: Date.now(), ok: true, error: null, ms: Date.now() - t0, model: usedModel, cloud };
    return { ok: true, note, model: usedModel, cloud };
  } catch (err) {
    lastRun = { at: Date.now(), ok: false, error: err.message, ms: Date.now() - t0 };
    return { ok: false, reason: err.message };
  } finally {
    running = false;
  }
}

export function getResearchNotes(limit = 10) {
  const d = ensureTable();
  if (!d) return { ok: false, reason: 'local-sql-disabled', notes: [] };
  const rows = d.prepare('SELECT id, created_at, model, data FROM ai_research ORDER BY id DESC LIMIT ?').all(Math.min(40, limit));
  return {
    ok: true,
    model: MODEL(),
    intervalMin: INTERVAL_MIN(),
    running,
    lastRun,
    notes: rows.map((r) => ({ id: r.id, createdAt: r.created_at, model: r.model, ...JSON.parse(r.data) })),
  };
}

export function startResearchWorker() {
  if (!isLocalSql()) return;
  ensureTable();
  const loop = () => { runResearchPass().catch(() => {}); };
  setTimeout(loop, 60_000);
  setInterval(loop, INTERVAL_MIN() * 60_000);
  console.log(`  AI Research Analyst: ON (hybrid Free Cloud + Intel Arc ${MODEL()}, every ${INTERVAL_MIN()}m)`);
}
