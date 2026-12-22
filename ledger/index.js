// Ledger layer — paper trade ledger. Source of truth: firm_trades in data/alta.db,
// exposed as the SQL view ledger_entries (see src/layers.js).
import { ensureLayerSchema } from '../src/layers.js';

export async function listLedger({ deskId = null, reason = null, limit = 100 } = {}) {
  const db = await ensureLayerSchema();
  if (!db) return [];
  const where = [];
  const args = [];
  if (deskId) { where.push('desk_id = ?'); args.push(deskId); }
  if (reason) { where.push('reason = ?'); args.push(reason); }
  const sql = `SELECT id, desk_id, symbol, side, price, quantity, fee, pnl_pct, reason, ts
    FROM ledger_entries ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ts DESC LIMIT ?`;
  try { return db.prepare(sql).all(...args, Number(limit) || 100); } catch { return []; }
}

/** Per-desk summary of close rows (everything except open_paper). */
export async function ledgerSummary() {
  const db = await ensureLayerSchema();
  if (!db) return { ok: false, rows: 0, desks: [] };
  try {
    const rows = db.prepare(`SELECT desk_id,
        SUM(CASE WHEN reason = 'open_paper' THEN 1 ELSE 0 END) opens,
        SUM(CASE WHEN reason <> 'open_paper' OR reason IS NULL THEN 1 ELSE 0 END) closes,
        ROUND(SUM(CASE WHEN reason <> 'open_paper' THEN COALESCE(pnl_pct, 0) ELSE 0 END), 3) pnl_pct
      FROM ledger_entries GROUP BY desk_id ORDER BY pnl_pct ASC`).all();
    const total = db.prepare('SELECT COUNT(*) n FROM ledger_entries').get();
    return { ok: true, rows: Number(total?.n) || 0, desks: rows };
  } catch (err) {
    return { ok: false, rows: 0, desks: [], error: err.message };
  }
}
