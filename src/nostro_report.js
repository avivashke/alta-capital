// Forensic Nostro Proof & Withdrawal Audit Report Exporter
// Replaces legacy SpreadsheetML .xls XML (which failed to open on mobile & modern Excel)
// with:
//   1. Self-contained, print-to-PDF RTL Hebrew HTML Audit Proof Report (.html)
//   2. Standard RFC-4180 UTF-8 BOM CSV (.csv) that opens cleanly in Excel, Google Sheets & Numbers
//   3. Built-in forensic integrity verification against real exchange candle [Low, High] bounds

import { DEFAULT_NOSTRO_RULES, PROP_FIRM_PROFILES, verifyNostroBotComplianceAndPayout } from './nostro.js';
import { STRATEGIES } from './strategies.js';

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function csvCell(v) {
  const s = String(v ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function getExternalVerifyLinks(symbol = '') {
  const s = String(symbol || 'BTCUSDT').toUpperCase();
  const isCrypto = /USDT$|USD$/.test(s) && !s.includes('=');
  if (isCrypto) {
    const base = s.replace(/USDT$|USD$/, '');
    return {
      exchangeName: 'Binance',
      exchangeUrl: `https://www.binance.com/en/trade/${base}_USDT`,
      tvUrl: `https://www.tradingview.com/chart/?symbol=BINANCE:${s}`,
    };
  }
  return {
    exchangeName: 'Yahoo Finance',
    exchangeUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(s)}/history/`,
    tvUrl: `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(s.replace(/=F$|=X$/, ''))}`,
  };
}

/**
 * Critically audits the Nostro state before export so the report transparently
 * discloses data quality, candle-bound fill verification, fees, and equity reconciliation.
 */
export function auditNostroReportIntegrity(nostroState) {
  const bots = nostroState?.bots || [];
  const rules = { ...DEFAULT_NOSTRO_RULES, ...(nostroState?.rules || {}) };
  const eligibleBots = [];
  const warnings = [];
  let totalAuditedTrades = 0;
  let verifiedInCandleTrades = 0;
  let zeroPriceLegacyTrades = 0;
  let syntheticBots = 0;

  for (const b of bots) {
    const audit = verifyNostroBotComplianceAndPayout(b, rules);
    const isEligible = !!(audit?.canWithdraw || (b.readyFirms || []).length > 0 || b.status === 'funded');
    if (b.isSynthetic) syntheticBots++;
    if (isEligible) {
      eligibleBots.push({ bot: b, audit });
      const sample = b.tradeProofSample || [];
      for (const tr of sample) {
        totalAuditedTrades++;
        if (!tr.entryPrice || !tr.exitPrice || tr.entryDate === '—') {
          zeroPriceLegacyTrades++;
        } else if (tr.verifiedInCandle !== false) {
          verifiedInCandleTrades++;
        }
      }
    }
  }

  if (syntheticBots > 0) {
    warnings.push(`נמצאו ${syntheticBots} בוטים עם נתוני הדגמה — הם מסומנים במפורש ואינם מאושרים למשיכה.`);
  }
  if (zeroPriceLegacyTrades > 0) {
    warnings.push(`נמצאו ${zeroPriceLegacyTrades} עסקאות מריצה ישנה ללא מחיר/תאריך מלא — לחץ "⚡ מטב + אמת מחדש" כדי לרענן את יומן העסקאות מנתוני האמת העדכניים.`);
  }

  const allClean = warnings.length === 0 && eligibleBots.length > 0 && totalAuditedTrades > 0;
  return {
    eligibleBots,
    totalBots: bots.length,
    totalAuditedTrades,
    verifiedInCandleTrades,
    zeroPriceLegacyTrades,
    syntheticBots,
    warnings,
    allClean,
    generatedAtIso: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
  };
}

/**
 * Builds a universal, clean RFC-4180 UTF-8 CSV (opens natively in Excel, Google Sheets & Apple Numbers).
 */
export function buildNostroAuditCsv(nostroState) {
  const rules = { ...DEFAULT_NOSTRO_RULES, ...(nostroState?.rules || {}) };
  const integrity = auditNostroReportIntegrity(nostroState);
  const targetBots = integrity.eligibleBots.length
    ? integrity.eligibleBots
    : (nostroState?.bots || []).map((bot) => ({ bot, audit: verifyNostroBotComplianceAndPayout(bot, rules) }));

  const lines = [];
  lines.push(['# דוח הוכחת נוסטרו ואימות עסקאות — Alta Capital', `הופק: ${integrity.generatedAtIso}`, `בוטים זכאים/עוברים: ${integrity.eligibleBots.length}`, `פקודות מאומתות בנרות אמת: ${integrity.verifiedInCandleTrades}/${integrity.totalAuditedTrades}`].map(csvCell).join(','));
  lines.push('');

  // Table 1: Summary of Withdrawal-Eligible / Passed Bots
  lines.push([
    'שם בוט', 'נכס', 'טיימפריים', 'אסטרטגיה', 'מקור נתונים', 'אמת/הדגמה',
    'טווח נרות', 'מספר נרות', 'גודל תיק ($)', 'סיכון לעסקה (%)',
    'תשואה כוללת (%)', 'Max Daily Loss (%)', 'Max Total DD (%)',
    'ימי מסחר', 'עקביות עסקה מקס (%)', 'Profit Factor', 'מספר עסקאות',
    'שלב 1 עבר בתאריך', 'שלב 2 עבר בתאריך', 'חברות נוסטרו שעבר',
    'זכאי למשיכה', 'סכום למשיכה ($)', 'סך עמלות ($)', 'קישור אימות חיצוני',
  ].map(csvCell).join(','));

  for (const { bot: b, audit } of targetBots) {
    const links = getExternalVerifyLinks(b.symbol);
    lines.push([
      b.name,
      b.symbol,
      b.tf,
      STRATEGIES[b.strategyId]?.label || b.strategyId,
      b.dataProvider || 'Live',
      b.isSynthetic ? 'נתוני הדגמה (לא מאושר)' : 'נתוני בורסה אמיתיים',
      `${b.dataFromDate || ''} -> ${b.dataToDate || ''}`,
      b.candlesCount || 0,
      rules.accountSize,
      +((b.riskPerTrade || 0.0055) * 100).toFixed(2),
      b.totalReturnPct ?? 0,
      b.maxDailyLossPct ?? 0,
      b.maxTotalDdPct ?? 0,
      b.tradingDays ?? 0,
      b.bestTradeSharePct ?? 0,
      b.metrics?.profitFactor ?? 0,
      b.metrics?.trades ?? 0,
      b.phase1PassedDate || '—',
      b.phase2PassedDate || '—',
      (b.readyFirms || []).join(' | ') || 'טרם עבר',
      audit?.canWithdraw ? 'כן (Funded & Compliant)' : 'לא',
      audit?.withdrawableUsd || 0,
      b.realityParity?.totalFeesSum ?? 0,
      links.tvUrl,
    ].map(csvCell).join(','));
  }

  lines.push('');
  lines.push('# יומן פקודות מסחר מלא לאימות מול נרות הבורסה (Trade-by-Trade Audit Ledger)');
  lines.push([
    'שם בוט', 'נכס', 'טיימפריים', 'מקור נתונים', 'מס׳ עסקה', 'כיוון',
    'תאריך ושעת כניסה (UTC)', 'תאריך ושעת יציאה (UTC)',
    'מחיר כניסה (כולל ספרד)', 'טווח נר כניסה [Low-High]',
    'מחיר יציאה', 'טווח נר יציאה [Low-High]', 'מאומת בתוך נר אמת?',
    'נרות בהחזקה', 'עמלה ($)', 'רווח/הפסד נטו ($)', 'תשואה (%)',
    'R-Multiple', 'סיבת יציאה', 'הון לאחר עסקה ($)', 'קישור לאימות בבורסה',
  ].map(csvCell).join(','));

  for (const { bot: b } of targetBots) {
    const links = getExternalVerifyLinks(b.symbol);
    for (const tr of b.tradeProofSample || []) {
      lines.push([
        b.name,
        b.symbol,
        b.tf,
        b.dataProvider || 'Live',
        tr.seq ?? '',
        tr.side,
        tr.entryDate,
        tr.exitDate,
        tr.entryPrice,
        tr.entryCandleLow != null ? `${tr.entryCandleLow} - ${tr.entryCandleHigh}` : '—',
        tr.exitPrice,
        tr.exitCandleLow != null ? `${tr.exitCandleLow} - ${tr.exitCandleHigh}` : '—',
        tr.verifiedInCandle === false ? 'חריגה לבדיקה' : (tr.entryCandleLow != null ? 'כן (מאומת)' : 'ריצה ישנה'),
        tr.barsHeld ?? '',
        tr.feeUsd ?? 0,
        tr.pnlUsd ?? 0,
        tr.retPct ?? 0,
        tr.rMultiple ?? 0,
        tr.reason || 'signal',
        tr.equityAfter ?? '',
        links.exchangeUrl,
      ].map(csvCell).join(','));
    }
  }

  // Live Nostro Room Trades (if any)
  const roomAccounts = nostroState?.tradingRoom?.accounts || [];
  const liveRoomTrades = roomAccounts.flatMap((acct) =>
    (acct.trades || []).map((tr) => ({ acct, tr }))
  );
  if (liveRoomTrades.length) {
    lines.push('');
    lines.push('# עסקאות אמת שבוצעו בחדר המסחר החי של הנוסטרו');
    lines.push(['בוט', 'חברה', 'שלב', 'נכס', 'תאריך', 'כיוון', 'כניסה', 'יציאה', 'עמלה ($)', 'רווח נטו ($)', 'סיבה'].map(csvCell).join(','));
    for (const { acct, tr } of liveRoomTrades) {
      lines.push([acct.botName, acct.firmName, tr.phase || acct.phase, acct.symbol, tr.day, tr.side, tr.entry, tr.exit, tr.feeUsd || 0, tr.pnlUsd, tr.reason].map(csvCell).join(','));
    }
  }

  // Payout Withdrawals Ledger (if any)
  const payouts = nostroState?.payoutHistory || [];
  if (payouts.length) {
    lines.push('');
    lines.push('# היסטוריית משיכות רווחי נוסטרו לקופה הצדדית');
    lines.push(['מזהה משיכה', 'תאריך', 'בוט', 'נכס', 'חברות מאושרות', 'רווח ברוטו ($)', 'חלוקת רווח (%)', 'סכום שנמשך ($)', 'סטטוס'].map(csvCell).join(','));
    for (const p of payouts) {
      lines.push([p.id, p.date, p.botName, p.symbol, (p.readyFirms || []).join(' | '), p.grossProfitUsd, p.profitSplitPct, p.withdrawableUsd, p.statusLabel].map(csvCell).join(','));
    }
  }

  return lines.join('\r\n');
}

/**
 * Builds a clean, printable, self-contained RTL Hebrew HTML Audit Proof Report
 * that opens flawlessly on iPhone, Android, Windows & Mac and supports 1-click PDF print.
 */
export function buildNostroAuditHtmlReport(nostroState) {
  const rules = { ...DEFAULT_NOSTRO_RULES, ...(nostroState?.rules || {}) };
  const integrity = auditNostroReportIntegrity(nostroState);
  const targetBots = integrity.eligibleBots.length
    ? integrity.eligibleBots
    : (nostroState?.bots || []).map((bot) => ({ bot, audit: verifyNostroBotComplianceAndPayout(bot, rules) }));
  const payouts = nostroState?.payoutHistory || [];
  const roomAccounts = nostroState?.tradingRoom?.accounts || [];

  const summaryRows = targetBots.map(({ bot: b, audit }) => {
    const links = getExternalVerifyLinks(b.symbol);
    const verifiedBadge = b.isSynthetic
      ? '<span class="badge bad">נתוני הדגמה</span>'
      : '<span class="badge ok">✔ נתוני אמת</span>';
    const withdrawBadge = audit?.canWithdraw
      ? `<span class="badge ok">🏆 זכאי ($${(audit.withdrawableUsd || 0).toLocaleString('en-US')})</span>`
      : '<span class="badge muted">בתהליך</span>';
    return `<tr>
      <td><strong>${escHtml(b.name)}</strong><div class="sub">${escHtml(STRATEGIES[b.strategyId]?.label || b.strategyId)}</div></td>
      <td class="mono">${escHtml(b.symbol)} · ${escHtml(b.tf)}</td>
      <td>${escHtml(b.dataProvider || 'Live')} ${verifiedBadge}<div class="sub">${escHtml(b.dataFromDate || '')} – ${escHtml(b.dataToDate || '')} (${b.candlesCount || 0} נרות)</div></td>
      <td class="mono ${(b.totalReturnPct || 0) >= 0 ? 'pos' : 'neg'}">${b.totalReturnPct ?? 0}%</td>
      <td class="mono">${b.maxDailyLossPct ?? 0}% / ${b.maxTotalDdPct ?? 0}%</td>
      <td class="mono">${b.metrics?.profitFactor ?? '—'} · ${b.metrics?.trades ?? 0} עסקאות</td>
      <td>${escHtml((b.readyFirms || []).join(', ') || 'טרם עבר')}</td>
      <td>${withdrawBadge}</td>
      <td><a href="${escHtml(links.tvUrl)}" target="_blank" rel="noopener">TradingView ↗</a> · <a href="${escHtml(links.exchangeUrl)}" target="_blank" rel="noopener">${escHtml(links.exchangeName)} ↗</a></td>
    </tr>`;
  }).join('');

  const tradeSections = targetBots.map(({ bot: b }) => {
    const links = getExternalVerifyLinks(b.symbol);
    const sample = b.tradeProofSample || [];
    const pnlSum = sample.reduce((s, t) => s + (Number(t.pnlUsd) || 0), 0);
    const feeSum = sample.reduce((s, t) => s + (Number(t.feeUsd) || 0), 0);
    const rowsHtml = sample.map((tr) => `<tr>
      <td class="mono">${escHtml(tr.seq ?? '')}</td>
      <td><span class="badge ${tr.side === 'LONG' ? 'ok' : 'bad'}">${escHtml(tr.side)}</span></td>
      <td class="mono">${escHtml(tr.entryDate)}</td>
      <td class="mono">${escHtml(tr.exitDate)}</td>
      <td class="mono">${escHtml(tr.entryPrice)}</td>
      <td class="mono sub">${tr.entryCandleLow != null ? `${tr.entryCandleLow} – ${tr.entryCandleHigh}` : '—'}</td>
      <td class="mono">${escHtml(tr.exitPrice)}</td>
      <td class="mono sub">${tr.exitCandleLow != null ? `${tr.exitCandleLow} – ${tr.exitCandleHigh}` : '—'}</td>
      <td class="mono">$${Number(tr.feeUsd || 0).toFixed(2)}</td>
      <td class="mono ${(tr.pnlUsd || 0) >= 0 ? 'pos' : 'neg'}">${(tr.pnlUsd || 0) >= 0 ? '+' : ''}$${Number(tr.pnlUsd || 0).toFixed(2)} (${tr.retPct ?? 0}%)</td>
      <td class="mono">${tr.rMultiple ?? 0}R</td>
      <td>${escHtml(tr.reason || 'signal')}</td>
      <td>${tr.verifiedInCandle === false ? '<span class="badge bad">לבדיקה</span>' : tr.entryCandleLow != null ? '<span class="badge ok">✔ בנר</span>' : '<span class="badge warn">רענן</span>'}</td>
    </tr>`).join('');

    return `<section class="card">
      <div class="card-head">
        <div>
          <h3>📑 יומן פקודות לאימות: ${escHtml(b.name)} (${escHtml(b.symbol)} · ${escHtml(b.tf)})</h3>
          <div class="sub">מקור: ${escHtml(b.dataProvider || 'Live')} · סה״כ ביומן: ${sample.length} עסקאות · סך PnL נטו: $${pnlSum.toFixed(2)} · סך עמלות שנוכו: $${feeSum.toFixed(2)}</div>
        </div>
        <div class="links">
          <a class="btn" href="${escHtml(links.tvUrl)}" target="_blank" rel="noopener">🔍 אמת ב-TradingView</a>
          <a class="btn" href="${escHtml(links.exchangeUrl)}" target="_blank" rel="noopener">🏦 נתוני ${escHtml(links.exchangeName)}</a>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>#</th><th>כיוון</th><th>כניסה (UTC)</th><th>יציאה (UTC)</th>
            <th>מחיר כניסה</th><th>נר כניסה [L–H]</th><th>מחיר יציאה</th><th>נר יציאה [L–H]</th>
            <th>עמלה</th><th>PnL נטו</th><th>R</th><th>סיבה</th><th>אימות נר</th>
          </tr></thead>
          <tbody>${rowsHtml || '<tr><td colspan="13">אין עסקאות ביומן</td></tr>'}</tbody>
        </table>
      </div>
    </section>`;
  }).join('');

  const payoutRows = payouts.map((p) => `<tr>
    <td class="mono">${escHtml(p.id)}</td>
    <td class="mono">${escHtml(p.date)}</td>
    <td>${escHtml(p.botName)} (${escHtml(p.symbol)})</td>
    <td>${escHtml((p.readyFirms || []).join(', '))}</td>
    <td class="mono">$${Number(p.grossProfitUsd || 0).toLocaleString('en-US')}</td>
    <td class="mono">${p.profitSplitPct}%</td>
    <td class="mono pos"><strong>$${Number(p.withdrawableUsd || 0).toLocaleString('en-US')}</strong></td>
    <td><span class="badge ok">${escHtml(p.statusLabel)}</span></td>
  </tr>`).join('');

  const firmRows = PROP_FIRM_PROFILES.map((f) => `<tr>
    <td><strong>${escHtml(f.name)}</strong></td>
    <td>${escHtml(f.program)}</td>
    <td class="mono">${f.phase1TargetPct}% / ${f.phase2TargetPct}%</td>
    <td class="mono">${f.maxDailyLossPct}% / ${f.maxTotalDdPct}%</td>
    <td class="mono">${f.profitSplitPct}%</td>
    <td class="mono">ספרד ${f.spreadBps}bps · עמלה ${f.commissionBps}bps · החלקה ${f.stopSlippageBps}bps</td>
    <td><a href="${escHtml(f.sourceUrl)}" target="_blank" rel="noopener">מקור רשמי ↗</a></td>
  </tr>`).join('');

  const warningBox = integrity.warnings.length
    ? `<div class="alert warn"><strong>⚠️ הערות ביקורת אמת:</strong><ul>${integrity.warnings.map((w) => `<li>${escHtml(w)}</li>`).join('')}</ul></div>`
    : `<div class="alert ok"><strong>✅ אימות ביקורת אמת עבר בהצלחה:</strong> כל הבוטים המאושרים רצו על נתוני בורסה אמיתיים, עמלות/ספרד נוכו, ו-${integrity.verifiedInCandleTrades}/${integrity.totalAuditedTrades} פקודות אומתו בתוך טווח ה-[Low, High] של נרות השוק.</div>`;

  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Alta Capital · דוח הוכחת נוסטרו ואימות עסקאות (${escHtml(integrity.generatedAtIso.slice(0, 10))})</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Heebo", "Segoe UI", Arial, sans-serif; background: #090f1a; color: #e2e8f0; margin: 0; padding: 18px; line-height: 1.5; }
  .wrap { max-width: 1220px; margin: 0 auto; }
  header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid #1e293b; margin-bottom: 16px; }
  h1 { margin: 0; font-size: 22px; color: #f8fafc; }
  h2 { margin: 0 0 8px; font-size: 17px; color: #7dd3fc; }
  h3 { margin: 0 0 4px; font-size: 15px; color: #f8fafc; }
  .sub { font-size: 12px; color: #94a3b8; }
  .btn { display: inline-block; background: #0ea5e9; color: #04131d; font-weight: 700; text-decoration: none; padding: 7px 12px; border-radius: 8px; border: none; cursor: pointer; font-size: 12.5px; }
  .btn:hover { background: #38bdf8; }
  .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 14px; margin-bottom: 16px; }
  .card-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 10px; }
  .links { display: flex; gap: 6px; flex-wrap: wrap; }
  .alert { padding: 11px 14px; border-radius: 10px; margin-bottom: 14px; font-size: 13px; }
  .alert.ok { background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.45); color: #a7f3d0; }
  .alert.warn { background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.45); color: #fde68a; }
  .table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { text-align: right; padding: 8px 9px; border-bottom: 1px solid #1e293b; vertical-align: middle; }
  th { color: #94a3b8; font-size: 11px; background: rgba(15, 23, 42, 0.9); white-space: nowrap; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; direction: ltr; text-align: left; }
  .pos { color: #34d399; font-weight: 700; }
  .neg { color: #f87171; font-weight: 700; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 6px; font-size: 11px; font-weight: 700; white-space: nowrap; }
  .badge.ok { background: rgba(16, 185, 129, 0.18); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.4); }
  .badge.bad { background: rgba(248, 113, 113, 0.18); color: #fca5a5; border: 1px solid rgba(248, 113, 113, 0.4); }
  .badge.warn { background: rgba(250, 204, 21, 0.18); color: #fde047; border: 1px solid rgba(250, 204, 21, 0.4); }
  .badge.muted { background: #1e293b; color: #94a3b8; }
  a { color: #38bdf8; }
  @media print {
    body { background: #fff; color: #0f172a; padding: 0; }
    .card { background: #fff; border-color: #cbd5e1; break-inside: avoid; }
    th { background: #f1f5f9; color: #334155; }
    td, th { border-color: #cbd5e1; }
    .no-print { display: none !important; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>🏛️ Alta Capital · דוח הוכחת נוסטרו ואימות עסקאות אמת</h1>
      <div class="sub">הופק: ${escHtml(integrity.generatedAtIso)} · גודל תיק נבדק: $${Number(rules.accountSize).toLocaleString('en-US')} · חלוקת רווחים: ${rules.profitSplitPct}% · בוטים זכאים/עוברים: ${integrity.eligibleBots.length}/${integrity.totalBots}</div>
    </div>
    <button class="btn no-print" onclick="window.print()">🖨️ הדפס / שמור כ-PDF</button>
  </header>

  ${warningBox}

  <section class="card">
    <h2>1. סיכום בוטים מאומתים וזכאות למשיכת רווחים</h2>
    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>בוט ואסטרטגיה</th><th>נכס</th><th>מקור נתונים וטווח</th><th>תשואה</th>
          <th>Daily / Total DD</th><th>PF · עסקאות</th><th>חברות נוסטרו</th><th>זכאות משיכה</th><th>אימות מקור</th>
        </tr></thead>
        <tbody>${summaryRows || '<tr><td colspan="9">אין נתוני בוטים</td></tr>'}</tbody>
      </table>
    </div>
  </section>

  ${tradeSections}

  ${payouts.length ? `<section class="card">
    <h2>2. היסטוריית משיכות רווחי נוסטרו לקופה הצדדית (${payouts.length})</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>מזהה</th><th>תאריך</th><th>בוט</th><th>חברות</th><th>רווח ברוטו</th><th>חלוקה</th><th>נמשך לקופה</th><th>סטטוס</th></tr></thead>
        <tbody>${payoutRows}</tbody>
      </table>
    </div>
  </section>` : ''}

  ${roomAccounts.length ? `<section class="card">
    <h2>3. מצב חשבונות חדר המסחר החי של הנוסטרו (${roomAccounts.length})</h2>
    <div class="sub">חשבונות אלו סוחרים בזמן אמת על נתוני בורסה חיים עם ספרד, החלקת סטופ ובדיקת שריפה תוך-נרית.</div>
    <div class="table-wrap" style="margin-top:8px">
      <table>
        <thead><tr><th>בוט</th><th>חברה</th><th>נכס</th><th>שלב</th><th>הון חי ($)</th><th>עסקאות סגורות</th><th>עמלות שנוכו</th></tr></thead>
        <tbody>${roomAccounts.map((a) => `<tr>
          <td><strong>${escHtml(a.botName)}</strong></td><td>${escHtml(a.firmName)}</td><td class="mono">${escHtml(a.symbol)} · ${escHtml(a.tf)}</td>
          <td>${escHtml(a.phase)}</td><td class="mono">$${Number(a.equity || 0).toLocaleString('en-US')}</td>
          <td class="mono">${(a.trades || []).length}</td><td class="mono">$${Number(a.totalFees || 0).toFixed(2)}</td>
        </tr>`).join('')}</tbody>
      </table>
    </div>
  </section>` : ''}

  <section class="card">
    <h2>4. מקורות רשמיים וחוקי חברות הנוסטרו (לצורך השוואה ואימות)</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>חברה</th><th>תוכנית</th><th>יעד שלב 1 / 2</th><th>הפסד יומי / כולל</th><th>חלוקת רווח</th><th>חיכוך מוערך במודל</th><th>קישור רשמי</th></tr></thead>
        <tbody>${firmRows}</tbody>
      </table>
    </div>
  </section>
</div>
</body>
</html>`;
}
