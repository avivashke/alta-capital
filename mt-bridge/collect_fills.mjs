// Fills collector: books REAL demo executions into the strategies' forward
// ledgers. The EA (AltaSignalBridge) appends every Alta-managed deal
// (magic >= 770001) to AltaFills.txt in the MT5 Common Files folder via
// OnTradeTransaction. This script groups deals by position; when a position
// is fully closed it writes ONE trade record into the `demoExecution`
// section of the strategy's forward ledger (magic -> strategy via
// mt-bridge/venue-config.json), with the executed prices, commission and
// swap as reported by the server, and net P/L after friction.
//
// The paper-engine sections of the ledgers are never touched. Proof counters
// for the live-data demo track live in demoExecution and advance ONLY from
// executed demo fills — never from paper trades.
// Test/pipeline fills (magic 770999, PIPELINE_PROOF) are booked to
// mt-bridge/pipeline-proof-ledger.json, never to a strategy ledger.
// Run: /opt/node26/bin/node mt-bridge/collect_fills.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = path.join(ROOT, 'mt-bridge');
const STATE_DIR = path.join(BRIDGE, 'state');
fs.mkdirSync(STATE_DIR, { recursive: true });

const cfg = JSON.parse(fs.readFileSync(path.join(BRIDGE, 'venue-config.json'), 'utf8'));
const VENUE_LABELS = {
  mt5: 'mt5-demo (MetaQuotes-Demo)',
  'binance-testnet': 'binance-spot-testnet (fake funds, live market data)',
  'alpaca-paper': 'alpaca-paper (fake funds, live market data)',
};
const byMagic = new Map();
for (const [id, s] of Object.entries(cfg.strategies || {})) byMagic.set(s.magic, { id, ...s });

const commonDir = process.env.ALTA_MT5_COMMON_FILES
  || path.join(os.homedir(), '.mt5', 'drive_c', 'users', 'aviva', 'AppData', 'Roaming', 'MetaQuotes', 'Terminal', 'Common', 'Files');
const fillsPath = path.join(commonDir, 'AltaFills.txt');
const statePath = path.join(STATE_DIR, 'fills-state.json');
const state = (() => { try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return { bookedPositions: [] }; } })();
const booked = new Set(state.bookedPositions || []);

function readJson(p, fallback) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } }
function writeJsonAtomic(p, v) { const t = `${p}.tmp`; fs.writeFileSync(t, JSON.stringify(v, null, 2) + '\n'); fs.renameSync(t, p); }

function ensureDemoSection(ledger, strat) {
  if (!ledger.demoExecution) {
    ledger.demoExecution = {
      track: 'live-data-demo-execution',
      venue: VENUE_LABELS[strat.venue] || strat.venue || 'pending-venue-approval',
      venueDetail: strat.reason || null,
      trades: [],
      closedTrades: 0,
      netPnlAfterFriction: 0,
      updatedAt: null,
    };
  }
  return ledger.demoExecution;
}

// Initialize the demoExecution section in both strategy ledgers (zero state)
// so reporting always has a stable shape to read.
for (const strat of Object.values(cfg.strategies)) {
  if (!strat.ledgerPath) continue;
  const p = path.join(ROOT, strat.ledgerPath);
  const ledger = readJson(p, null);
  if (!ledger) continue;
  const before = JSON.stringify(ledger.demoExecution || null);
  ensureDemoSection(ledger, strat);
  if (JSON.stringify(ledger.demoExecution) !== before) writeJsonAtomic(p, ledger);
}

let deals = [];
if (fs.existsSync(fillsPath)) {
  deals = fs.readFileSync(fillsPath, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
// Venue executions (Binance Spot Testnet / Alpaca paper) are appended by
// venue_executor.mjs to state/venue-fills.jsonl in the same deal shape and
// are booked through this same path (magic -> strategy via venue-config).
const venueFillsPath = path.join(STATE_DIR, 'venue-fills.jsonl');
if (fs.existsSync(venueFillsPath)) {
  const vd = fs.readFileSync(venueFillsPath, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  deals = deals.concat(vd);
}
const positions = new Map();
for (const d of deals) {
  if (!positions.has(d.position)) positions.set(d.position, []);
  positions.get(d.position).push(d);
}

const bookedNow = [];
for (const [posId, ds] of positions) {
  if (booked.has(String(posId))) continue;
  const ins = ds.filter((d) => d.entry === 0);
  const outs = ds.filter((d) => d.entry === 1);
  if (!ins.length || !outs.length) continue;
  const vIn = ins.reduce((s, d) => s + d.volume, 0);
  const vOut = outs.reduce((s, d) => s + d.volume, 0);
  if (Math.abs(vIn - vOut) > 1e-9) continue; // still open / partially closed
  const magic = ins[0].magic;
  const strat = byMagic.get(magic);
  if (!strat) continue; // unknown magic: leave unbooked, visible in fills file
  const wAvg = (arr) => arr.reduce((s, d) => s + d.price * d.volume, 0) / arr.reduce((s, d) => s + d.volume, 0);
  const gross = outs.reduce((s, d) => s + (d.profit || 0), 0);
  const commission = ds.reduce((s, d) => s + (d.commission || 0), 0);
  const swap = ds.reduce((s, d) => s + (d.swap || 0), 0);
  const trade = {
    positionId: posId,
    strategyId: strat.id,
    magic,
    symbol: ins[0].symbol,
    side: ins[0].type === 0 ? 'long' : 'short',
    volume: +vIn.toFixed(2),
    openTsServer: ins[0].tsServer,
    closeTsServer: outs[outs.length - 1].tsServer,
    openPrice: +wAvg(ins).toFixed(5),
    closePrice: +wAvg(outs).toFixed(5),
    grossProfit: +gross.toFixed(2),
    commission: +commission.toFixed(2),
    swap: +swap.toFixed(2),
    netPnl: +(gross + commission + swap).toFixed(2),
    frictionNote: 'net = server-reported profit + commission + swap; spread is inside the executed open/close prices',
    source: 'mt5-demo-fills (AltaFills.txt)',
  };
  const ledgerPath = path.join(ROOT, strat.ledgerPath);
  const ledger = readJson(ledgerPath, { ledgerId: strat.id.toLowerCase(), paperOnly: true, demoOnly: true, trades: [] });
  const sec = ensureDemoSection(ledger, strat);
  sec.trades.push(trade);
  sec.closedTrades = sec.trades.length;
  sec.netPnlAfterFriction = +sec.trades.reduce((s, t) => s + (t.netPnl || 0), 0).toFixed(2);
  sec.updatedAt = new Date().toISOString();
  writeJsonAtomic(ledgerPath, ledger);
  booked.add(String(posId));
  bookedNow.push({ positionId: posId, strategyId: strat.id, netPnl: trade.netPnl });
}
writeJsonAtomic(statePath, { bookedPositions: [...booked], updatedAt: new Date().toISOString() });
console.log(JSON.stringify({ ok: true, dealsRead: deals.length, positionsSeen: positions.size, bookedNow }));
