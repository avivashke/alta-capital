// Read-only post-restart acceptance check for Aviv after approving between-cycles restart.
// Verifies: (1) /api/health ok, (2) 8d772f0 raw_bars ingest log active, (3) raw_bars FRESH, (4) forward prereg guard intact.
// Zero writes to data/alta.db.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readRawBarsFreshness } from '../src/raw_freshness.js';
import { verifyForwardEntryGuard } from '../src/forward_prereg.js';

const INGEST_RE = /\[Base Server\] raw_bars incremental ingest: datasets=(\d+) bars=(\d+) errors=(\d+)/g;

export function evaluatePostRestartAcceptance({
  health,
  logText = '',
  rawFreshness,
  spec,
  targetSymbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
  now = Date.now(),
} = {}) {
  const healthOk = !!(health && health.ok === true && health.mode === 'base-server');

  const matches = [...String(logText || '').matchAll(INGEST_RE)];
  const lastIngestMatch = matches.length ? matches[matches.length - 1] : null;
  const hookActive = !!(lastIngestMatch && Number(lastIngestMatch[1]) > 0 && Number(lastIngestMatch[3]) === 0);

  const tracked = (rawFreshness?.series || []).filter((s) => targetSymbols.includes(s.symbol));
  const trackedFresh = tracked.length > 0 && tracked.every((s) => s.status === 'FRESH');

  const guardRes = spec
    ? verifyForwardEntryGuard({
        spec,
        candidateSpec: spec,
        symbol: 'BTCUSDT',
        tf: spec.tf || '1d',
        barTs: Math.max(now, Number(spec.startAtTs) || 0),
        rawFreshness,
        now,
      })
    : { allow: false, code: 'missing_spec' };

  const ok = healthOk && hookActive && trackedFresh && guardRes.allow === true;
  return {
    ok,
    checks: {
      healthOk,
      hookActive,
      lastIngest: lastIngestMatch
        ? { datasets: Number(lastIngestMatch[1]), bars: Number(lastIngestMatch[2]), errors: Number(lastIngestMatch[3]) }
        : null,
      trackedSeriesCount: tracked.length,
      trackedStaleCount: tracked.filter((s) => s.status !== 'FRESH').length,
      trackedFresh,
      forwardGuardOk: guardRes.allow === true,
      forwardGuardCode: guardRes.code,
    },
  };
}

async function main() {
  let health = null;
  try {
    const res = await fetch('http://127.0.0.1:8181/api/health', { signal: AbortSignal.timeout(10_000) });
    if (res.ok) health = await res.json();
  } catch { /* offline */ }

  const logText = fs.existsSync('data/server.log') ? fs.readFileSync('data/server.log', 'utf8') : '';
  const rawFreshness = readRawBarsFreshness({ dbPath: 'data/alta.db' });
  const { spec } = JSON.parse(fs.readFileSync('reports/gann-time-cycle-forward-prereg-dryrun-2026-12-21.json', 'utf8'));

  const out = evaluatePostRestartAcceptance({ health, logText, rawFreshness, spec });
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
