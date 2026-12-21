import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/alta.db');
const one = (sql) => { try { return db.prepare(sql).get(); } catch (e) { return { err: String(e.message).slice(0, 80) }; } };
console.log(JSON.stringify({
  ai_lessons_db: one('SELECT COUNT(*) n FROM ai_lessons_db'),
  lessons_improved1_old: one('SELECT COUNT(*) n FROM ai_lessons_db WHERE improved = 1'),
  lessons_proven_new: one('SELECT COUNT(*) n FROM ai_lessons_db WHERE improved = 1 AND oos_after >= 1.5 AND oos_delta >= 1.0 AND oos_trades >= 12 AND measurements >= 2'),
  lessons_with_trades_col: one('SELECT COUNT(*) n FROM ai_lessons_db WHERE oos_trades IS NOT NULL'),
  lessons_measured: one('SELECT COUNT(*) n FROM ai_lessons_db WHERE oos_after IS NOT NULL'),
  signal_log: one('SELECT COUNT(*) n FROM signal_log'),
  risk_log: one('SELECT COUNT(*) n FROM risk_log'),
  order_log: one('SELECT COUNT(*) n FROM order_log'),
  firm_trades: one('SELECT COUNT(*) n FROM firm_trades'),
  signal_dup_groups: one('SELECT COUNT(*) n FROM (SELECT desk_id, symbol, tf, dir, price, COUNT(*) c FROM signal_log GROUP BY desk_id, symbol, tf, dir, price HAVING c > 1)'),
  order_dup_groups: one('SELECT COUNT(*) n FROM (SELECT intent_id, COUNT(*) c FROM order_log WHERE intent_id IS NOT NULL GROUP BY intent_id HAVING c > 1)'),
}, null, 1));
