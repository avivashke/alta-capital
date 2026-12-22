// Universal Module Sub-Navigation & Tabbed Layout Engine
// Eliminates infinite scrolling and visual clutter across EVERY module (#/nostro, #/gann, #/agents, #/settings, etc.)
// by automatically organizing top-level module sections into a sticky, swipeable internal tab bar while preserving
// active tab state across background re-renders and allowing deep-link jumps between tabs.

const activeTabByRoute = new Map();

// Clean short Hebrew tab label from a DOM card/section heading
function extractSectionTitle(el, idx) {
  const h = el.querySelector('h2, h3, .card-head strong');
  let raw = (h?.textContent || '').replace(/\s+/g, ' ').trim();
  if (!raw) return `חלק ${idx + 1}`;
  // Strip parenthetical English subtitles to keep pill tabs concise & scannable
  raw = raw.replace(/\s*\([^)]*[A-Za-z][^)]*\)\s*/g, ' ').trim();
  // Strip long suffixes after dash/colon if still verbose
  if (raw.length > 34) {
    const cut = raw.split(/\s*[—–·:]\s*/)[0].trim();
    if (cut.length >= 6) raw = cut;
  }
  if (raw.length > 32) raw = raw.slice(0, 31).trim() + '…';
  return raw;
}

// Curated semantic tab groups for our largest multi-section modules so tabs are always intuitive & well-balanced
const CURATED_GROUPS = {
  nostro: [
    { key: 'truth', label: '🔎 פיד אמת ומוכנות', match: /פיד אמת|אות VIP מאומת|בדיקת חוקי נוסטרו/i },
    { key: 'proof', label: '🏆 הוכחת משיכה ונבחרת', match: /הוכחת משיכה|אימות תאימות למציאות|מוכנים לחיבור|נבחרת|Alpha Squad|היתכנות מתמטית/i },
    { key: 'room', label: '🏛️ חדר מסחר חי וכספת', match: /חדר מסחר דמה|Trading Room|קופה צדדית|Protected Vault/i, idMatch: 'nostro-trading-room' },
    { key: 'bridge', label: '🔌 חיבור חי ו-Free Trial', match: /תשתית חיבור ישיר|Free Trial|Direct Live Prop Bridge/i },
    { key: 'mt5-guide', label: '📖 MT5 Upload Guide', match: /MetaTrader 5 — Upload|MT5 Upload/i },
    { key: 'fleet', label: '🤖 צי הבוטים ודוחות', match: /צי הבוטים|טבלת השוואה|דוח|מבחני נוסטרו|חוקי|כללי|מדיניות רווחיות|אינפוגרפיקה/i },
  ],
  gann: [
    { key: 'integral', label: '🔬 הוכחה ותחזיות (1M–5Y)', match: /מערכת הוכחה אינטגרלית|תקציר תחזית|Executive|שורה תחתונה/i },
    { key: 'feed', label: '📰 Gann Times', match: /Gann Times|פיד תחזיות/i },
    { key: 'chart', label: '📈 גרף גאן ומפה', match: /מפת חיזוי|מפת גאן|אכלוס חכם|גרף|TradingView|Smart Auto/i },
    { key: 'tools', label: '🧭 מחשבונים, רדאר וגלגלים', match: /רדאר|מחשבון|גאן|ג׳נקינס|Gannzilla|Square of 9|אוקטבות|מחזורים|שעון|גלגל/i },
    { key: 'intel', label: '📡 קבוצות, יוטיוב וספרייה', match: /וואטסאפ|WhatsApp|YouTube|יוטיוב|ספריית|סריקת|אירועים פונדמנטליים/i },
  ],
  agents: [
    { key: 'team', label: '🤖 צוות הסוכנים ו-AI', match: /צוות|סוכן|קונסיליום|AI|שולחנות|למידה|מיטוב/i },
    { key: 'actions', label: '⚡ אוטומציה ופעולות', match: /אוטומ|פעולות|יומן|לוג|דוח|המלצות/i },
  ],
  settings: [
    { key: 'keys', label: '🔑 מפתחות API וספקים', match: /מפתחות|API|Groq|Gemini|OpenAI|Anthropic|LLM|AI|מקומי/i },
    { key: 'trading', label: '⚙️ פרמטרי מסחר וסיכון', match: /סיכון|עמלות|מסחר|שולחן|ברירת מחדל|סנכרון|ענן|גיבוי/i },
    { key: 'integrations', label: '📱 ערוצים ואינטגרציות', match: /WhatsApp|וואטסאפ|X |טוויטר|Telegram|טלגרם|PWA|אפליקציה/i },
  ],
  bots: [
    { key: 'launch', label: '🚀 חדר שיגור לתיק אמיתי', match: /חדר שיגור|Pre-Flight|תיקי נבחרת מוסדיים|סורק אותות חיים/i },
    { key: 'poly5m', label: '⚡ פולימרקט 5m (NIULAI4)', match: /פולימרקט 5m|NIULAI4/i },
    { key: 'atsa', label: '🧬 צוות קוואנט AI (ATSA)', match: /צוות קוואנט AI|ATSA/i },
    { key: 'launch_desk', label: '🛡️ דסק השקות + Intel Arc GPU', match: /דסק השקות|מאיץ GPU מקומי|השקות סולאנה/i },
    { key: 'qual', label: '🚦 לוח כשירות (רגיל + נוסטרו)', match: /לוח כשירות|הוכחת מציאות/i },
    { key: 'connect', label: '🔌 חיבור ברוקרים ותיקים', match: /תשתית חיבור לתיקים/i },
    { key: 'brain', label: '🧠 המוח הפנימי והידע', match: /המוח הפנימי|מרכז הידע/i },
    { key: 'code', label: '📦 גרסאות וקוד פתוח', match: /גרסאות|קוד לפלטפורמות/i },
  ],
  portfolio: [
    { key: 'top10', label: '🏆 10 הסוחרים הרווחיים בעולם', match: /10 הסוחרים הרווחיים|10 סוחרי הקריפטו|OKX Public Copy-Trading|SEC EDGAR 13F/i, idMatch: 'top10-world-traders' },
    { key: 'firm', label: '💼 תיק החברה ופוזיציות חיות', match: /.*/i },
  ],
  'trader-skill': [
    { key: 'paper1000', label: '💵 חשבון נייר $1,000 חי', match: /חשבון נייר מבודד/i, idMatch: 'ts-paper-1000' },
    { key: 'proof', label: '📊 הוכחת יעילות ורווחיות ($1,000)', match: /בחינת יעילות ורווחיות/i, idMatch: 'ts-eval-proof' },
    { key: 'intel', label: '🔍 23 קרנות 13F + קונגרס + סורק', match: /23 משקיעי 13F/i, idMatch: 'ts-filers-intel' },
    { key: 'risk', label: '🛡️ חומת סיכונים, מס ו־11 מיומנויות', match: /חומת סיכונים/i, idMatch: 'ts-risk-tax-alerts' },
  ],
  'day-trader': [
    { key: 'scanner', label: '🔍 סורק ORB וכניסה', match: /סורק ORB/i, idMatch: 'dt-scanner' },
    { key: 'timemachine', label: '⏳ מכונת הזמן (10,000x)', match: /מכונת הזמן/i, idMatch: 'dt-timemachine' },
    { key: 'risk', label: '🛡️ סיכון, פקודה ותיק ($5,000)', match: /חומת סיכונים/i, idMatch: 'dt-risk-broker' },
    { key: 'intel', label: '📰 חדשות, XBRL ו־11 מיומנויות', match: /חדשות 8-K/i, idMatch: 'dt-intel-skills' },
  ],
};

function classifyElement(el, route) {
  const groups = CURATED_GROUPS[route];
  if (!groups) return null;
  if (el.dataset?.subtab && groups.some((g) => g.key === el.dataset.subtab)) {
    return el.dataset.subtab;
  }
  if (el.id) {
    const byId = groups.find((g) => g.idMatch === el.id);
    if (byId) return byId.key;
  }
  const heading = (el.querySelector('h2, h3, .card-head strong')?.textContent || el.querySelector('.eyebrow')?.textContent || '').trim();
  const sampleText = heading || (el.textContent || '').slice(0, 140);
  for (const g of groups) {
    if (g.match.test(sampleText)) return g.key;
  }
  return groups[groups.length - 1].key;
}

/**
 * Enhances a rendered module view inside `#view` with a sticky internal tab bar
 * when the view contains 3 or more top-level sections/cards.
 */
export function applyModuleSubnav(viewEl, route) {
  if (!viewEl || !route) return;

  // Idempotent cleanup if re-invoked on an already-tabbed view
  viewEl.querySelectorAll(':scope > .alta-subnav-bar').forEach((n) => n.remove());

  // Identify direct children of #view
  const children = Array.from(viewEl.children).filter(
    (el) => el.nodeType === 1 && !el.classList.contains('alta-subnav-bar') && !el.classList.contains('alta-sibling-nav') && el.tagName !== 'DATALIST'
  );
  children.forEach((el) => el.classList.remove('alta-sec-hidden', 'alta-sec-enter'));
  if (children.length < 4) return; // Small, clean views don't need extra tabs

  // Keep `.page-head` (and any immediate compact KPI strip / toolbar right under `.page-head`) always visible above tabs
  let anchorIdx = children.findIndex((el) => el.classList.contains('page-head'));
  if (anchorIdx < 0) anchorIdx = 0;

  // Any top-level control bar immediately after .page-head (like Gann manual anchor bar or Nostro top KPIs)
  // stays pinned above the tab bar ONLY if it is NOT a full `.card` with an `h2`
  let firstTabChildIdx = anchorIdx + 1;
  while (firstTabChildIdx < children.length) {
    const c = children[firstTabChildIdx];
    const explicitlyPinned = c.dataset?.pinned === '1';
    const isSmallControlBar =
      explicitlyPinned ||
      (!c.classList.contains('card') &&
        !c.querySelector('h2') &&
        (c.classList.contains('kpis') || c.classList.contains('kpi-grid') || c.classList.contains('row') || c.classList.contains('notice')));
    if (isSmallControlBar && firstTabChildIdx - anchorIdx <= 3) {
      firstTabChildIdx++;
    } else {
      break;
    }
  }

  const contentBlocks = children.slice(firstTabChildIdx);
  if (contentBlocks.length < 3) return;

  // Build tabs either from CURATED_GROUPS or automatically from section headings
  const curated = CURATED_GROUPS[route];
  const tabs = []; // { key, label, els: Element[] }
  const tabMap = new Map();

  if (curated) {
    for (const g of curated) {
      const obj = { key: g.key, label: g.label, els: [] };
      tabs.push(obj);
      tabMap.set(g.key, obj);
    }
    for (const el of contentBlocks) {
      const key = classifyElement(el, route) || curated[curated.length - 1].key;
      tabMap.get(key)?.els.push(el);
    }
  } else {
    // Generic auto-grouping: group consecutive blocks into clean tabs (max 6 tabs)
    const maxTabs = 6;
    if (contentBlocks.length <= maxTabs) {
      contentBlocks.forEach((el, i) => {
        const key = `sec_${i}`;
        const obj = { key, label: extractSectionTitle(el, i), els: [el] };
        tabs.push(obj);
        tabMap.set(key, obj);
      });
    } else {
      const perTab = Math.ceil(contentBlocks.length / maxTabs);
      for (let i = 0; i < contentBlocks.length; i += perTab) {
        const slice = contentBlocks.slice(i, i + perTab);
        const key = `grp_${i}`;
        const obj = { key, label: extractSectionTitle(slice[0], i), els: slice };
        tabs.push(obj);
        tabMap.set(key, obj);
      }
    }
  }

  // Filter out empty curated tabs
  const nonEmptyTabs = tabs.filter((t) => t.els.length > 0);
  if (nonEmptyTabs.length < 2) return;

  // Add "All" option at the end for power users who want the full scroll view
  nonEmptyTabs.push({ key: '__all__', label: '📋 הכל', els: contentBlocks });

  // Restore active tab for this route (or default to first tab)
  let currentKey = activeTabByRoute.get(route);
  if (!currentKey || !nonEmptyTabs.some((t) => t.key === currentKey)) {
    currentKey = nonEmptyTabs[0].key;
    activeTabByRoute.set(route, currentKey);
  }

  // Build sticky glassmorphic sub-navigation bar
  const bar = document.createElement('nav');
  bar.className = 'alta-subnav-bar';
  bar.setAttribute('aria-label', 'ניווט פנימי במודול');

  const btnByKey = new Map();

  const applySelection = (key, { scrollTop = false } = {}) => {
    currentKey = key;
    activeTabByRoute.set(route, key);
    const showAll = key === '__all__';

    for (const el of contentBlocks) {
      el.classList.toggle('alta-sec-hidden', !showAll);
      el.classList.remove('alta-sec-enter');
    }
    if (!showAll) {
      const targetTab = nonEmptyTabs.find((t) => t.key === key);
      for (const el of (targetTab?.els || [])) {
        el.classList.remove('alta-sec-hidden');
      }
    }

    for (const [k, btn] of btnByKey.entries()) {
      const active = k === key;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }

    // Trigger resize event so any canvas/TradingView chart inside a newly revealed tab recalculates width
    setTimeout(() => window.dispatchEvent(new Event('resize')), 40);

    if (scrollTop) {
      const barTop = bar.getBoundingClientRect().top + window.scrollY - 68;
      if (window.scrollY > barTop + 20) {
        window.scrollTo({ top: Math.max(0, barTop), behavior: 'smooth' });
      }
    }
  };

  for (const t of nonEmptyTabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'alta-subnav-tab';
    const countBadge = t.key !== '__all__' && t.els.length > 1
      ? `<span class="alta-subnav-count">${t.els.length}</span>`
      : '';
    btn.innerHTML = `<span>${t.label}</span>${countBadge}`;
    btn.addEventListener('click', () => applySelection(t.key, { scrollTop: true }));
    bar.appendChild(btn);
    btnByKey.set(t.key, btn);
  }

  // Insert right before the first tabbed content block
  const insertTarget = contentBlocks[0];
  viewEl.insertBefore(bar, insertTarget);

  // Apply initial tab selection
  applySelection(currentKey, { scrollTop: false });

  // Expose global helper so buttons inside any tab (like Free Trial launch -> #nostro-trading-room)
  // can jump directly to the right tab and reveal the target element!
  window.altaSwitchToElement = (elementId) => {
    const targetEl = document.getElementById(elementId);
    if (!targetEl) return false;
    const ownerTab = nonEmptyTabs.find(
      (t) => t.key !== '__all__' && t.els.some((el) => el === targetEl || el.contains(targetEl))
    );
    if (ownerTab) {
      applySelection(ownerTab.key, { scrollTop: false });
    }
    setTimeout(() => {
      document.getElementById(elementId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
    return true;
  };
}
