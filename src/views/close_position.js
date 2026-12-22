// Shared "close position" actions for every screen that shows an open position.
// The desk close keeps the existing analysis + confirmation modal; book and mirror
// closes share one small confirm dialog and always persist the new state.
import { store } from '../store.js';
import { h, num, pct, money, openModal, closeModal, toast } from '../ui.js';
import { quotes, realLastPrice } from '../market.js';
import { analyzeManualClose, manualCloseDesk } from '../firm.js';
import { closeBookPosition, getBook } from '../portfolio_hub.js';
import { closeTraderMirrorPosition } from '../top10_traders_portfolios.js';
import { pushStateToDatabase } from '../db.js';

async function persistClose(ui) {
  store.save(true);
  store.emit();
  try { await pushStateToDatabase(store.state); } catch { /* local state is saved */ }
  ui?.rerender?.();
}

export function openConfirmClose({ title, text, detail = '', confirmLabel = 'סגור פוזיציה', onConfirm, ui }) {
  const body = h('div', {},
    h('div', { class: 'small', style: { marginBottom: '8px' }, text }),
    detail ? h('div', { class: 'tiny muted', style: { marginBottom: '10px' }, text: detail }) : null,
    h('div', { class: 'row', style: { gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' } },
      h('button', { class: 'btn btn-ghost', onclick: () => closeModal() }, 'המשך להמתין'),
      h('button', {
        class: 'btn btn-danger',
        onclick: async (e) => {
          const btn = e.currentTarget;
          if (btn) btn.disabled = true;
          try {
            const res = await onConfirm();
            closeModal();
            if (res?.ok === false) {
              toast(res.error || res.reason || 'הסגירה נכשלה', 'bad');
              return;
            }
            await persistClose(ui);
          } catch (err) {
            closeModal();
            toast('הסגירה נכשלה: ' + (err?.message || err), 'bad');
          }
        },
      }, confirmLabel),
    ),
  );
  openModal(title, body);
}

// Desk openTrade: same analysis + confirmation that the portfolio screen always had.
export async function confirmCloseDesk(deskId, ui) {
  const analysis = await analyzeManualClose(deskId);
  if (!analysis.ok) { toast(analysis.error || 'לא ניתן לסגור פוזיציה', 'bad'); return; }
  const { desk, price, pnlPct, contradicts, reasons } = analysis;
  const dirText = desk.openTrade?.dir > 0 ? 'לונג' : 'שורט';
  const body = h('div', {},
    h('div', { class: contradicts ? 'notice bad' : 'notice', style: { marginBottom: '10px' } },
      contradicts ? 'הפעולה מנוגדת לאות האסטרטגיה הנוכחי — מומלץ לשקול המתנה' : 'בדיקת סגירה ידנית מול האסטרטגיה'),
    h('div', { class: 'small', style: { marginBottom: '8px' } },
      `${desk.label} · ${dirText} · כניסה ${num(desk.openTrade.entry, 2)} · מחיר נוכחי ${num(price, 2)} · רווח/הפסד ${pct(pnlPct)}`),
    h('div', { style: { marginBottom: '10px' } },
      ...(reasons || []).map((r) => h('div', { class: 'small muted', style: { marginBottom: '6px' }, text: '• ' + r })),
    ),
    h('div', { class: 'row', style: { gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' } },
      h('button', { class: 'btn btn-ghost', onclick: () => closeModal() }, 'המשך להמתין'),
      h('button', {
        class: 'btn ' + (contradicts ? 'btn-danger' : 'btn-primary'),
        onclick: async () => {
          const res = await manualCloseDesk(deskId, contradicts ? 'manual_override' : 'manual');
          closeModal();
          if (res.ok) toast('הפוזיציה נסגרה ידנית ונשמרה בענן', 'ok'); else toast(res.error || 'סגירה נכשלה', 'bad');
          ui?.rerender?.();
        },
      }, contradicts ? 'סגור בכל זאת' : 'סגור פוזיציה'),
    ),
  );
  openModal('סגירת פוזיציה ידנית', body);
}

// A position inside a hub book (main $50k, strategy book or mirror book).
export function confirmCloseBookPosition(bookId, symbol, ui, { label = '' } = {}) {
  const book = getBook(store.state, bookId);
  const posEntry = Object.entries(book?.pf?.positions || {}).find(([key, p]) => (p?.symbol || String(key).split('@')[0]) === symbol && Math.abs(Number(p?.quantity) || 0) > 0);
  const pos = posEntry?.[1];
  const price = realLastPrice(symbol) || Number(book?.marks?.[symbol]) || 0;
  if (!book || !pos || !(price > 0)) { toast('אין פוזיציה פתוחה לסגירה', 'bad'); return; }
  const dir = (Number(pos.dir) || 1) < 0 ? -1 : 1;
  const qty = Math.abs(Number(pos.quantity) || 0);
  const entry = Number(pos.averageEntryPrice) || price;
  const pnl = dir > 0 ? (price - entry) * qty : (entry - price) * qty;
  const pnlPct = dir > 0 ? (price / entry - 1) * 100 : (entry / price - 1) * 100;
  return openConfirmClose({
    title: `סגירת פוזיציה · ${symbol}`,
    text: `${label || book.name || bookId} · ${symbol} · ${dir > 0 ? 'לונג' : 'שורט'} · כמות ${num(qty, 6)} · כניסה ${num(entry, 2)} · מחיר נוכחי ${num(price, 2)} · רווח/הפסד ${pct(pnlPct)} (${money(pnl)})`,
    detail: 'הסגירה תבוצע בתיק הנייר במחיר השוק הנוכחי, כולל עמלה והחלקה. הפעולה אינה ניתנת לביטול.',
    onConfirm: () => {
      const res = closeBookPosition(store.state, bookId, { symbol, price, reason: 'manual' });
      if (res.ok) toast(`הפוזיציה ${symbol} נסגרה ידנית (${money(res.pnl || 0)})`, 'ok');
      return res;
    },
    ui,
  });
}

// A stock position in the $1,000 Trader-Skill paper account.
export function confirmCloseTraderSkillPosition(symbol, ui, { price, shares, entryPrice, onConfirm } = {}) {
  const px = Number(price) || 0;
  if (!(px > 0) || !(Number(shares) > 0)) { toast('אין מחיר שוק לפוזיציה הזו', 'bad'); return; }
  const pnl = (px - (Number(entryPrice) || px)) * Number(shares);
  return openConfirmClose({
    title: `סגירת פוזיציה · ${symbol}`,
    text: `${symbol} · ${num(shares, 4)} מניות · עלות ${money(entryPrice)} · מחיר נוכחי ${money(px)} · רווח/הפסד לא ממומש ${money(pnl)}`,
    detail: 'המכירה תבוצע בחשבון הנייר ($1,000) לפי כללי המס והעמלות של המודול (FIFO/HIFO, 25% מס ישראל, החלקה 8bps).',
    onConfirm,
    ui,
  });
}

// A 13F legend mirror holding (top-10 traders panel).
export function confirmCloseTraderMirrorPosition(traderId, traderName, symbol, ui, priceMap = {}) {
  const mirror = store.state?.top10Mirrors?.active?.[traderId];
  const pos = (mirror?.positions || []).find((p) => p.symbol === symbol);
  const price = Number(priceMap[symbol]) || Number(pos?.currentPrice) || Number(pos?.entryPrice) || 0;
  if (!pos || !(price > 0)) { toast('אין פוזיציה פתוחה לסגירה', 'bad'); return; }
  const shares = Number(pos.shares) || 0;
  const pnl = (price - (Number(pos.entryPrice) || price)) * shares;
  return openConfirmClose({
    title: `סגירת פוזיציה · ${symbol}`,
    text: `${traderName || traderId} · ${symbol} · ${num(shares, 4)} מניות · כניסה ${money(pos.entryPrice)} · מחיר נוכחי ${money(price)} · רווח/הפסד ${money(pnl)}`,
    detail: 'הסגירה תבוצע בתיק החיקוי במחיר השוק הנוכחי, כולל עמלת 10bps ומס משוער 25%.',
    onConfirm: () => {
      const res = closeTraderMirrorPosition(store.state, traderId, symbol, priceMap);
      if (res.ok) toast(`הפוזיציה ${symbol} נסגרה ידנית · PnL ${money(res.realizedPnlUsd)}`, 'ok');
      return res;
    },
    ui,
  });
}
