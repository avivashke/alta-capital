// Bootstrap: routing, nav, top bar, autopilot clock.

import { store } from './store.js';
import { NAV, ROUTE_PARENT, ROUTE_SIBLINGS, ROUTE_LABELS } from './config.js';
import { ensureDeskFields, startMarketFeed, tick, catchUp, rehydratePaperPortfolio } from './firm.js';
import { runAutoActions } from './autopilot_actions.js';
import { marketState, onQuotes, quotes } from './market.js';
import { openingMessage } from './advisor.js';
import { syncFromCloud, applyMagicSyncFromHash } from './remote.js';
import { dbState, pushStateToDatabase, checkBaseServerHealth, scheduleDatabasePush } from './db.js';
import { autoConnectAiAccounts } from './local_ai.js';
import { mountPageChat } from './page_chat.js';
import { registerPwaServiceWorker, initPwaInstallButton, initMobileShell } from './pwa.js';
import { initComplianceAndA11y } from './compliance_a11y.js';
import { applyModuleSubnav } from './module_subnav.js';
import { h, timeAgo, num, toast } from './ui.js';
import { patchView } from './dom_patch.js';
import { alignResearchDesks } from './research_book.js';

import { renderOverview } from './views/overview.js';
import { renderProven } from './views/proven.js';
import { renderDesks } from './views/desks.js';
import { renderAgents } from './views/agents.js';
import { renderLab } from './views/lab.js';
import { renderBots } from './views/bots.js';
import { renderResearch } from './views/research.js';
import { renderSentiment } from './views/sentiment.js';
import { renderAdvisor } from './views/advisor.js';
import { renderSettings } from './views/settings.js';
import { renderDocs } from './views/docs.js';
import { renderPortfolio } from './views/portfolio.js';
import { renderCharts } from './views/charts.js';
import { renderGann } from './views/gann.js';
import { renderFundamentals } from './views/fundamentals.js';
import { renderNostro } from './views/nostro.js';
import { renderInvo } from './views/invo.js';
import { renderAcademy } from './views/academy.js';
import { renderGannAcademy } from './views/gann_academy.js';
import { renderTraderSkill } from './views/trader_skill.js';
import { renderDayTrader } from './views/day_trader.js';
import { renderStrategies } from './views/strategies.js';

const VIEWS = {
  overview: renderOverview,
  proven: renderProven,
  desks: renderDesks,
  agents: renderAgents,
  lab: renderLab,
  bots: renderBots,
  research: renderResearch,
  sentiment: renderSentiment,
  advisor: renderAdvisor,
  academy: renderAcademy,
  'gann-academy': renderGannAcademy,
  gann: renderGann,
  fundamentals: renderFundamentals,
  nostro: renderNostro,
  invo: renderInvo,
  settings: renderSettings,
  docs: renderDocs,
  portfolio: renderPortfolio,
  'trader-skill': renderTraderSkill,
  'day-trader': renderDayTrader,
  strategies: renderStrategies,
  charts: renderCharts,
};

const STATIC_ROUTES = new Set([
  'proven', 'gann', 'gann-academy', 'academy', 'settings', 'docs', 'charts', 'fundamentals', 'nostro', 'advisor', 'strategies',
]);
const BG_RENDER_MIN_MS = 4000;
const BG_RENDER_AGENTS_MS = 10000;
const SCROLL_SETTLE_MS = 1400;

let isPointerDown = false;
let lastScrollAt = 0;
let lastRenderAt = 0;
let bgRenderTimer = null;

const ui = {
  route: 'overview',
  selectedDesk: null,
  go(route) {
    if (!VIEWS[route]) route = 'overview';
    if (location.hash === '#/' + route) render({ force: true, resetScroll: false });
    else location.hash = '#/' + route;
  },
  setDesk(id) {
    ui.selectedDesk = id;
    render({ force: true });
  },
  rerender() {
    render({ force: true });
  },
  refresh() {
    render({ force: true });
  },
};

let renderQueued = false;
let pendingBgRender = false;

function routeFromHash() {
  const route = location.hash.replace(/^#\/?/, '');
  return VIEWS[route] ? route : 'overview';
}

function buildNav() {
  const nav = document.getElementById('nav');
  nav.innerHTML = '';
  let lastGroup = null;
  for (const item of NAV) {
    if (item.group && item.group !== lastGroup) {
      if (lastGroup !== null) nav.appendChild(h('div', { class: 'nav-sep' }));
      nav.appendChild(h('div', { class: 'nav-group-label', text: item.group }));
      lastGroup = item.group;
    }
    nav.appendChild(h('button', {
      type: 'button',
      class: 'nav-item',
      dataset: { route: item.id },
      onclick: () => ui.go(item.id),
    }, h('span', { class: 'ic', 'aria-hidden': 'true', text: item.icon }), item.label));
  }
}

let mobileShell = null;

function updateNav() {
  const activeParent = ROUTE_PARENT[ui.route] || ui.route;
  for (const btn of document.querySelectorAll('.nav-item')) {
    const active = btn.dataset.route === activeParent;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
  mobileShell?.updateBottomNav(activeParent);
}

function applySiblingNav(view, route) {
  view.querySelectorAll(':scope > .alta-sibling-nav').forEach((n) => n.remove());
  const parentId = ROUTE_PARENT[route] || route;
  const siblings = ROUTE_SIBLINGS[parentId];
  if (!siblings || siblings.length < 2) return;
  const bar = h('nav', { class: 'alta-sibling-nav', 'aria-label': 'ניווט תתי-מסכים' },
    ...siblings.map((s) => h('button', {
      type: 'button',
      class: 'alta-sibling-btn' + (s.id === route ? ' active' : ''),
      'aria-current': s.id === route ? 'page' : null,
      onclick: () => ui.go(s.id),
    }, s.label)),
  );
  view.prepend(bar);
}

function updateTopbar() {
  const state = store.state;
  const s = state.settings;
  const dataPill = document.getElementById('pill-data');
  if (dataPill) {
    const price = quotes.BTCUSDT?.price;
    const source = marketState.synthetic ? 'נתוני הדגמה' : (marketState.provider || '—');
    dataPill.textContent = price ? `${source} · BTC ${num(price, 0)}$` : source;
    dataPill.className = 'pill ' + (marketState.synthetic ? 'pill-sim' : '');
    dataPill.title = marketState.error ? String(marketState.error).slice(0, 240) : 'מקור נתוני השוק';
  }
  const cloud = state.remote?.updatedAt && s.cloudSync ? state.remote : null;
  const ap = document.getElementById('pill-autopilot');
  if (ap) {
    if (dbState.baseServerConnected && dbState.uiOnlyCloudMirror) {
      ap.textContent = 'מנוע מקומי (PC) · ממשק Cloudflare';
    } else if (dbState.baseServerConnected && (dbState.supabaseConnected || dbState.cloudApiConnected)) {
      ap.textContent = 'מנוע מקומי 24/7 + שיקוף ענן';
    } else if (dbState.baseServerConnected) {
      ap.textContent = 'מנוע מקומי 24/7 · פעיל';
    } else if (dbState.uiOnlyCloudMirror) {
      ap.textContent = 'ממשק Cloudflare · שיקוף מהמחשב';
    } else if (dbState.supabaseConnected || cloud) {
      ap.textContent = 'ענן 24/7 · מסונכרן';
    } else {
      ap.textContent = s.autopilot ? 'אוטופיילוט מקומי' : 'אוטופיילוט מושהה';
    }
    ap.className = 'pill ' + (dbState.connected || cloud || s.autopilot ? '' : 'pill-off');
    const syncInfo = dbState.lastSyncAt ? `סנכרון אחרון ${timeAgo(dbState.lastSyncAt)} (${dbState.provider})` : '';
    ap.title = syncInfo || (cloud ? `עדכון אחרון ${timeAgo(Date.parse(cloud.updatedAt))}` : 'מצב סנכרון');
  }
  const tickPill = document.getElementById('pill-tick');
  if (tickPill) {
    tickPill.textContent = state.lastTickAt
      ? `${dbState.connected || cloud ? 'מסונכרן' : 'מחזור'} ${timeAgo(state.lastTickAt)}`
      : 'טרם רץ מחזור';
  }
  const cycles = document.getElementById('foot-cycles');
  if (cycles) cycles.textContent = num(state.stats.cycles || 0);
  const backtests = document.getElementById('foot-backtests');
  if (backtests) backtests.textContent = num(state.stats.backtests || 0);
}

function errorBox(err) {
  return h('div', { class: 'card', style: { borderColor: 'rgba(240,91,91,.4)' } },
    h('h2', { text: 'שגיאה ברינדור המסך' }),
    h('div', { class: 'small muted', text: String(err?.message || err) }),
    h('div', { class: 'small muted', style: { marginTop: '8px' }, text: 'פתח את קונסולת הדפדפן (F12) כדי לראות את ה-stack. שאר המסכים ממשיכים לעבוד.' }),
    h('button', { class: 'btn btn-sm', style: { marginTop: '10px' }, onclick: () => ui.go('overview') }, 'חזור לסקירה'),
  );
}

function isUserBusy(view) {
  if (isPointerDown) return true;
  if (Date.now() - lastScrollAt < SCROLL_SETTLE_MS) return true;
  const modalRoot = document.getElementById('modal-root');
  if (modalRoot && modalRoot.childElementCount > 0) return true;
  const sel = window.getSelection?.();
  if (sel && sel.toString().trim().length > 0) return true;
  const active = document.activeElement;
  if (active && view && view.contains(active) && (/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) || active.isContentEditable)) {
    return true;
  }
  return false;
}

function captureViewUiState(view) {
  const mainEl = view?.closest('main') || document.querySelector('main');
  const scrollables = [...(view?.querySelectorAll('.table-wrap, .chat, .edu-chat-scroll, .card-body') || [])]
    .map((el) => ({ top: el.scrollTop, left: el.scrollLeft }));
  const detailsOpen = [...(view?.querySelectorAll('details') || [])].map((el) => !!el.open);
  const winX = window.scrollX || window.pageXOffset || (document.documentElement ? document.documentElement.scrollLeft : 0) || (document.body ? document.body.scrollLeft : 0) || 0;
  const winY = window.scrollY || window.pageYOffset || (document.documentElement ? document.documentElement.scrollTop : 0) || (document.body ? document.body.scrollTop : 0) || 0;
  return {
    winX,
    winY,
    mainTop: mainEl ? mainEl.scrollTop : 0,
    viewTop: view ? view.scrollTop : 0,
    scrollables,
    detailsOpen,
  };
}

function restoreViewUiState(view, snap) {
  if (!snap || !view) return;
  const details = view.querySelectorAll('details');
  snap.detailsOpen.forEach((open, i) => {
    if (details[i]) details[i].open = open;
  });
  const scrollables = view.querySelectorAll('.table-wrap, .chat, .edu-chat-scroll, .card-body');
  snap.scrollables.forEach((pos, i) => {
    if (scrollables[i]) {
      scrollables[i].scrollTop = pos.top;
      scrollables[i].scrollLeft = pos.left;
    }
  });
  const mainEl = view.closest('main') || document.querySelector('main');
  const applyScroll = () => {
    if (mainEl && snap.mainTop) mainEl.scrollTop = snap.mainTop;
    if (snap.viewTop) view.scrollTop = snap.viewTop;
    if (snap.winY || snap.winX) {
      window.scrollTo({ top: snap.winY, left: snap.winX, behavior: 'instant' });
      if (document.documentElement) {
        document.documentElement.scrollTop = snap.winY;
        document.documentElement.scrollLeft = snap.winX;
      }
      if (document.body) {
        document.body.scrollTop = snap.winY;
        document.body.scrollLeft = snap.winX;
      }
    }
  };
  applyScroll();
  requestAnimationFrame(applyScroll);
  setTimeout(applyScroll, 40);
}

function render({ force = false, resetScroll = false } = {}) {
  const view = document.getElementById('view');
  if (!view) return;
  const nextRoute = routeFromHash();
  const routeChanged = nextRoute !== ui.route;

  if (!force && !routeChanged && isUserBusy(view)) {
    pendingBgRender = true;
    return;
  }
  // Even on forced rerender of same route, never yank focus from an active input inside #view unless route changed
  const active = document.activeElement;
  if (!routeChanged && !force && active && view.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) {
    pendingBgRender = true;
    return;
  }

  pendingBgRender = false;
  // Same route on screen → patch the existing DOM in place, so live data only
  // rewrites the values that changed instead of blinking the whole page.
  const canPatch = !routeChanged && !resetScroll && view.childElementCount > 0;
  const prevSnap = (!canPatch && !routeChanged && !resetScroll) ? captureViewUiState(view) : null;
  ui.route = nextRoute;
  updateNav();

  // Build offscreen fragment first (atomic, no height-collapse jitter)
  const frag = document.createDocumentFragment();
  const fn = VIEWS[ui.route] || renderOverview;
  ui.__patch = canPatch;
  try {
    fn(frag, ui);
  } catch (err) {
    console.error('[render]', err);
    frag.appendChild(errorBox(err));
  } finally {
    ui.__patch = false;
  }

  let patched = false;
  const prevSectionCount = Array.from(view.children).filter(
    (el) => !el.classList.contains('alta-subnav-bar') && !el.classList.contains('alta-sibling-nav') && el.tagName !== 'DATALIST'
  ).length;
  const nextSectionCount = Array.from(frag.children).filter((el) => el.tagName !== 'DATALIST').length;
  if (canPatch && prevSectionCount === nextSectionCount) {
    try {
      patchView(view, frag);
      patched = true;
    } catch (err) {
      console.error('[patch]', err);
    }
  }
  if (!patched) {
    view.replaceChildren(frag);
    try { applySiblingNav(view, ui.route); } catch (err) { console.warn('[sibling-nav]', err); }
    try { applyModuleSubnav(view, ui.route); } catch (err) { console.warn('[subnav]', err); }
  }
  lastRenderAt = Date.now();

  if (prevSnap) {
    restoreViewUiState(view, prevSnap);
  } else if (routeChanged || resetScroll) {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }

  updateTopbar();
  const label = ROUTE_LABELS[ui.route] || NAV.find((n) => n.id === ui.route)?.label || '';
  document.title = `Alta Capital · ${label}`;
}

function scheduleBackgroundRender() {
  updateTopbar();
  const route = routeFromHash();
  // Never wipe interactive/reading tabs on background autopilot or sync ticks
  if (STATIC_ROUTES.has(route)) return;

  const minGap = route === 'agents' ? BG_RENDER_AGENTS_MS : BG_RENDER_MIN_MS;
  const elapsed = Date.now() - lastRenderAt;
  const run = () => {
    bgRenderTimer = null;
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      render({ force: false });
    });
  };

  if (elapsed >= minGap) {
    if (!bgRenderTimer) bgRenderTimer = setTimeout(run, 180);
  } else if (!bgRenderTimer) {
    bgRenderTimer = setTimeout(run, Math.max(200, minGap - elapsed));
  }
}

// The research book is the parameters' owner, not any saved copy of a desk: repair every research
// desk against the file on disk at boot and every minute, so a cloud merge, a stale local state or
// a local measurement cannot leave a bot labelled with a book it no longer runs.
const RESEARCH_ALIGN_MS = 15_000;
function alignResearch(immediate = false) {
  alignResearchDesks(store.state.desks)
    .then((n) => {
      if (!n) return;
      store.save(immediate);
      render({ force: true });
    })
    .catch(() => {});
}

function boot() {
  store.load();
  const magicSync = applyMagicSyncFromHash(store.state);
  ensureDeskFields();
  alignResearch(true);
  setInterval(() => alignResearch(false), RESEARCH_ALIGN_MS);
  ui.selectedDesk = store.state.desks[0]?.id || null;
  if (!store.state.advisor.messages.length) {
    store.state.advisor.messages.push(openingMessage());
    store.save();
  }
  if (!location.hash) history.replaceState(null, '', '#/overview');

  buildNav();
  render({ force: true });
  if (magicSync.applied) {
    toast('🔗 קישור הסנכרון הוחל! המכשיר הזה מחובר כעת למסד הנתונים המשותף ומסתנכרן…', 'ok');
  }
  mountPageChat(ui);
  startMarketFeed();
  onQuotes(updateTopbar);
  store.subscribe(scheduleBackgroundRender);
  window.addEventListener('hashchange', () => {
    const ms = applyMagicSyncFromHash(store.state);
    if (ms.applied) {
      toast('🔗 קישור הסנכרון הוחל! טוען נתונים משותפים מהענן…', 'ok');
      syncFromCloud({ force: true }).then(() => render({ force: true })).catch(() => {});
      return;
    }
    render({ force: true, resetScroll: true });
  });

  // Track user interactions so background ticks never interrupt scrolling, clicking, or typing
  window.addEventListener('pointerdown', () => { isPointerDown = true; }, { passive: true });
  const releasePointer = () => {
    isPointerDown = false;
    if (pendingBgRender) {
      setTimeout(() => { if (pendingBgRender && !isUserBusy(document.getElementById('view'))) render({ force: false }); }, 350);
    }
  };
  window.addEventListener('pointerup', releasePointer, { passive: true });
  window.addEventListener('pointercancel', releasePointer, { passive: true });
  window.addEventListener('scroll', () => { lastScrollAt = Date.now(); }, { passive: true, capture: true });

  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (pendingBgRender && !isUserBusy(document.getElementById('view'))) render({ force: false });
    }, 120);
  });

  document.getElementById('btn-quick-tick')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await tick({ reason: 'manual' });
    } catch (err) {
      console.error(err);
    } finally {
      btn.disabled = false;
    }
  });

  registerPwaServiceWorker();
  initPwaInstallButton();
  mobileShell = initMobileShell(ui);
  mobileShell?.updateBottomNav(ui.route);
  initComplianceAndA11y();

  let cloudReady = false;
  // When the Base Server / Cloudflare UI-only mirror is present, the server owns the trading
  // engine (cycles, cron, brain). Browser tabs must only push user actions and display state.
  const engineOwnedByServer = () => !!(dbState.baseServerConnected || dbState.uiOnlyCloudMirror || dbState.autoLocalBaseUrl);

  setInterval(() => {
    updateTopbar();
    if (!cloudReady || engineOwnedByServer()) return;
    const s = store.state.settings;
    if (!s.autopilot) return;
    const cloudMode = !!(store.state.remote?.updatedAt && s.cloudSync);
    const gap = Date.now() - (store.state.lastTickAt || 0);
    const interval = Math.max(3, Number(s.tickSeconds || 4)) * 1000;
    if (gap >= interval) {
      tick({ reason: cloudMode ? 'local-nudge' : 'auto' }).catch((err) => console.warn('[autopilot]', err));
    }
  }, 1000);

  // Every user action that changes the store is pushed to the canonical database (debounced).
  // Remote merges set applyingRemote so they never echo back as new pushes.
  store.subscribe(() => {
    if (!dbState.initialSyncDone || dbState.applyingRemote) return;
    scheduleDatabasePush(1200);
  });

  // The recommended actions run by themselves (checked every minute, executed at most every 4 minutes)
  setInterval(() => { if (cloudReady && !engineOwnedByServer()) runAutoActions().catch((err) => console.warn('[auto-actions]', err)); }, 60000);
  setTimeout(() => { if (cloudReady && !engineOwnedByServer()) runAutoActions({ force: true }).catch(() => {}); }, 25000);

  // Periodic cross-device sync every 15s so phone/PC/Base Server stay aligned
  setInterval(() => {
    if (cloudReady) syncFromCloud().catch(() => {});
  }, 15000);

  // Flush local changes immediately when leaving/switching tabs or closing on mobile
  const flushOnExit = () => {
    store.save(true);
    if (cloudReady) {
      pushStateToDatabase(store.state, { keepalive: true }).catch(() => {});
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      startMarketFeed();
      syncFromCloud().catch(() => {});
    } else if (document.visibilityState === 'hidden') {
      flushOnExit();
    }
  });
  window.addEventListener('pagehide', flushOnExit);

  // Auto-connect ALL available AI accounts (Local Intel Arc Ollama + Base Server /api/llm + Cloudflare Free AI Pool)
  // automatically on boot and every 5 minutes — zero manual clicks needed.
  const attachLocalAiToPool = async ({ silent = false } = {}) => {
    try {
      const currentBaseUrl = store.state.settings?.db?.baseServerUrl || dbState.autoLocalBaseUrl || '';
      const res = await autoConnectAiAccounts(store.state, { baseServerUrl: currentBaseUrl });
      if (res?.ok) {
        if (res.addedCount > 0 || res.updatedCount > 0) {
          store.save();
        }
        if (!silent && res.addedCount > 0) {
          toast(`✅ חוברו אוטומטית ${res.totalModels} מודלי AI (${res.providerNames.slice(0, 4).join(' · ')})`, 'ok');
        }
      }
    } catch { /* ignore transient discovery errors */ }
  };

  const baseUrl = store.state.settings?.db?.baseServerUrl || '';
  checkBaseServerHealth(baseUrl).then(() => {
    updateTopbar();
    if (dbState.autoLocalBaseUrl) {
      attachLocalAiToPool({ silent: true });
    }
  }).catch(() => {});
  attachLocalAiToPool({ silent: false });
  setInterval(() => { attachLocalAiToPool({ silent: true }); }, 5 * 60_000);

  syncFromCloud()
    .then((res) => {
      rehydratePaperPortfolio();
      if (res?.ok) {
        toast(`נטען מצב התיק וההיסטוריה (${res.source || 'ענן'})`, 'ok');
      }
    })
    .catch((err) => console.warn('[cloud]', err))
    .finally(() => {
      rehydratePaperPortfolio();
      // Re-attach local Intel Arc Ollama after cloud D1 merge so remote pulls never drop local GPU entries
      attachLocalAiToPool({ silent: true }).then(() => render({ force: true })).catch(() => {});
      cloudReady = true;
      render({ force: true });
      if (store.state.settings.autopilot && !engineOwnedByServer()) {
        tick({ reason: 'boot' }).catch(() => {});
        const cloudMode = !!(store.state.remote?.updatedAt && store.state.settings.cloudSync);
        if (!cloudMode) catchUp().catch((err) => console.warn('[catchup]', err));
      }
    });
}

boot();
