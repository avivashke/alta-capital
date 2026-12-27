#!/usr/bin/env node
// Nostro forward challenge simulation runner (paper only, 24/7).
// Usage:
//   node scripts/nostro_challenge_run.mjs --once
//   node scripts/nostro_challenge_run.mjs --forever --interval=900
// State: SQLite tables nostro_challenge_* in data/alta.db + the UI snapshot at
// data/research/nostro-challenge-status.json. See src/nostro_challenge.js.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { runChallengeCycle } from "../src/nostro_challenge.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const forever = args.includes("--forever");
const intervalArg = args.find((a) => a.startsWith("--interval="));
const intervalSec = Math.max(60, Number(intervalArg?.split("=")[1]) || 900);

function log(event, data = {}) {
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }));
}

async function cycle() {
  const started = Date.now();
  try {
    const res = await runChallengeCycle({ rootDir });
    const advanced = res.results.filter((r) => !r.skipped && !r.error).length;
    const skipped = res.results.filter((r) => r.skipped).length;
    const errors = res.results.filter((r) => r.error);
    log("cycle_done", {
      ms: Date.now() - started, accounts: res.accounts, advanced, skipped,
      errors: errors.map((e) => ({ accountId: e.accountId, error: e.error })),
      summary: res.summary,
    });
  } catch (e) {
    log("cycle_error", { error: e.message, stack: String(e.stack || "").split("\n").slice(0, 4).join(" | ") });
  }
}

if (!forever) {
  await cycle();
  process.exit(0);
}

log("runner_started", { intervalSec, rootDir });
let stopping = false;
process.on("SIGTERM", () => { stopping = true; log("runner_stopping", {}); });
process.on("SIGINT", () => { stopping = true; log("runner_stopping", {}); });
while (!stopping) {
  await cycle();
  const waitUntil = Date.now() + intervalSec * 1000;
  while (!stopping && Date.now() < waitUntil) {
    await new Promise((r) => setTimeout(r, Math.min(5000, waitUntil - Date.now())));
  }
}
log("runner_stopped", {});
process.exit(0);
