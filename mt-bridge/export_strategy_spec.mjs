// Export ONE registry strategy as a MetaTrader preparation package.
// Usage: /opt/node26/bin/node mt-bridge/export_strategy_spec.mjs [strategyId]
// Default: E1_SPY_RSI2_1d (the worked example — strongest forward candidate).
// Output: mt-bridge/exports/<strategyId>.strategy.json
// Preparation only: demoOnly=true, liveAllowed=false. Nothing here connects anywhere.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const strategyId = process.argv[2] || 'E1_SPY_RSI2_1d';

const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'research', 'strategy-registry.json'), 'utf8'));
const entry = registry.strategies.find((s) => s.id === strategyId);
if (!entry) {
  console.error(JSON.stringify({ ok: false, code: 'strategy_not_found', strategyId }));
  process.exit(2);
}

// Frozen rule parameters, read from the same source the forward runner uses.
let ruleSpec = null;
try {
  const rules = await import(path.join(ROOT, 'src', 'asset_ta_forward_ledgers_rules.js'));
  const spec = (rules.ASSET_LEDGER_SPECS || []).find((x) => x.specId === strategyId);
  if (spec) {
    ruleSpec = {
      technique: spec.technique, venue: spec.venue, sides: spec.sides, tf: spec.tf,
      asset: spec.asset, yahooSymbol: spec.yahooSymbol, params: spec.params, ledgerId: spec.ledgerId,
    };
  }
} catch { /* non asset-TA strategies simply have no rules-module entry */ }

// Broker symbol mapping DRAFT — broker-dependent, must be verified on the demo account.
const SYMBOL_MAP_DRAFT = {
  SPY: ['US500', 'SPX500', 'SPY'],
  QQQ: ['US100', 'USTEC', 'QQQ'],
  AUDUSD: ['AUDUSD'],
  BTCUSDT: ['BTCUSD'],
  ETHUSDT: ['ETHUSD'],
  NVDA: ['NVDA'],
  GLD: ['XAUUSD', 'GOLD'],
  SOLUSDT: ['SOLUSD'],
};
const altaSymbol = ruleSpec?.asset || (entry.instruments || [])[0] || null;

const hasParams = !!(ruleSpec && ruleSpec.params);
const hasStructuralSlTp = !!(hasParams && ruleSpec.params.slAtr && ruleSpec.params.tpAtr);
const checklist = {
  frozenParams: hasParams,
  structuralStopAndTakeProfit: hasStructuralSlTp,
  symbolAndTimeframeKnown: !!(altaSymbol && entry.timeframe),
  brokerSymbolMappingDrafted: !!(altaSymbol && SYMBOL_MAP_DRAFT[altaSymbol]),
  brokerSymbolVerifiedOnDemo: false, // owner/Windows phase
  backtestGatePassed: entry.backtest?.status === 'pass',
  forwardProofComplete: (entry.forward?.tradesClosed ?? 0) >= (entry.forward?.targetTrades ?? Infinity),
  ownerApprovalForDemoExecution: false, // Aviv, later, per strategy
};

const pkg = {
  packageVersion: 'alta-mt-export-1.0.0',
  exportedAt: new Date().toISOString(),
  demoOnly: true,
  liveAllowed: false,
  strategy: {
    id: entry.id, name: entry.name, family: entry.family,
    instruments: entry.instruments, timeframe: entry.timeframe,
    gateClass: entry.gateClass, origin: entry.origin, status: entry.status,
  },
  rules: ruleSpec
    ? {
        source: 'src/asset_ta_forward_ledgers_rules.js (same frozen spec the forward ledger runs)',
        ...ruleSpec,
        humanReadable: 'Long-only RSI(2) mean reversion: enter when RSI(2) < 10 while price is above the 200-day SMA regime filter; exit at the 5-day SMA; stop = entry - 1.5*ATR(14); take-profit = entry + 2*ATR(14).',
      }
    : { source: null, note: 'No machine-readable rule spec in the rules module for this strategy yet — an export requires one (see the architecture doc checklist).' },
  evidence: {
    backtest: entry.backtest,
    forward: entry.forward,
  },
  metatrader: {
    route: 'signal-bridge (generic AltaSignalBridge EA) — see reports/metatrader-bridge-architecture-2026-12-27.md',
    altaSymbol,
    brokerSymbolCandidates: altaSymbol ? SYMBOL_MAP_DRAFT[altaSymbol] || [] : [],
    brokerSymbolNote: 'Candidates only. The exact symbol name/suffix is broker-specific and must be verified on the demo account before any execution.',
    magic: 770000 + (registry.strategies.findIndex((s) => s.id === strategyId) + 1),
    signalSchema: 'mt-bridge/signal.schema.json',
    ea: 'mt-bridge/AltaSignalBridge.mq5',
  },
  exportabilityChecklist: checklist,
  exportable: Object.values(checklist).every(Boolean),
  blockers: Object.entries(checklist).filter(([, v]) => !v).map(([k]) => k),
};

const outDir = path.join(ROOT, 'mt-bridge', 'exports');
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `${strategyId}.strategy.json`);
fs.writeFileSync(out, JSON.stringify(pkg, null, 2) + '\n');
console.log(JSON.stringify({ ok: true, out: path.relative(ROOT, out), exportable: pkg.exportable, blockers: pkg.blockers }));
