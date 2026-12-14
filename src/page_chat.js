// Floating Static Page-Context AI Assistant Widget ("הסבר AI על העמוד")
// Explains what is currently visible on the active page in clear, complete-beginner Hebrew,
// with deep live awareness of Gann Pro (asset, timeframe, ideal Low↔High square, angles, levels, drawings)
// and every other screen in Alta Capital.

import { store } from './store.js';
import { chatDetailed } from './llm.js';
import { getAutoConnectedAiSummary } from './local_ai.js';
import { toast } from './ui.js';
import {
  buildComprehensivePageContext,
  buildBeginnerLiveBrief,
  getLivePageHeaderMeta,
  openFreeAiConnectModal,
} from './page_context.js';

const chatState = {
  open: false,
  busy: false,
  lastRoute: null,
  lastFingerprint: null,
  lastQuestion: '',
  messages: [], // { role: 'assistant' | 'user', content: string }
};

function getQuickChips(route) {
  if (route === 'gann') {
    return [
      'הסבר למתחיל מה אני רואה בגרף כרגע',
      'מה זה הריבוע הזהוב וקו 1×1 כאן?',
      'איפה הרצפה, התקרה ותאריך המפנה הבא?',
      'להיכנס לעסקה עכשיו או לחכות?',
      'איך עושים זום ופותחים ריבוע/זוויות משלי?',
    ];
  }
  if (route === 'overview' || route === 'portfolio' || route === 'invo') {
    return [
      'הסבר למתחיל מה מצב הכסף והתיקים כאן',
      'מה ההבדל בין התיק הראשי לשאר התיקים?',
      'מה הסיכונים הכי חשובים שכדאי להכיר?',
    ];
  }
  if (route === 'nostro') {
    return [
      'מה זה נוסטרו ואיך עוברים מבחן בפשטות?',
      'איזה בוט הכי קרוב למשיכת רווחים?',
      'מה אסור לעשות כדי לא להישרף במבחן?',
    ];
  }
  if (route === 'agents' || route === 'advisor' || route === 'academy') {
    return [
      'איך עובדת בריכת ה-AI החינמית + Ollama?',
      'מה צוות הסוכנים עושה עבורי ברקע?',
      'איך מפעילים בדיקת חימום עכשיו?',
    ];
  }
  return [
    'הסבר למתחיל מה אני רואה בעמוד הזה',
    'מה ההמלצה הכי פרקטית מהנתונים כאן?',
    'מה הסיכונים העיקריים שכדאי להבין?',
  ];
}

// Safe DOM formatter for **bold** segments & line breaks (zero raw markdown asterisks, XSS-safe).
function appendFormattedText(container, text) {
  const lines = String(text || '').split('\n');
  lines.forEach((line, idx) => {
    if (idx > 0) container.appendChild(document.createElement('br'));
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        const strong = document.createElement('strong');
        strong.style.color = '#f8fafc';
        strong.textContent = part.slice(2, -2);
        container.appendChild(strong);
      } else {
        container.appendChild(document.createTextNode(part));
      }
    }
  });
}

function buildSmartExternalPrompt(route, question) {
  const ctx = buildComprehensivePageContext(route);
  const q = (question || chatState.lastQuestion || 'הסבר לי בפשטות, כמו למתחיל מוחלט, מה אני רואה כרגע על המסך, מה המשמעות של כל מספר וקו בגרף, ומה כדאי לעשות.').trim();
  const s = store.state;
  return [
    'אני עובד במערכת המסחר והמחקר Alta Capital ומבקש הסבר פשוט וברור בעברית שמתאים גם למתחיל מוחלט.',
    '',
    `❓ השאלה שלי:\n${q}`,
    '',
    `🖥️ המצב החי על המסך שלי כרגע:\n${ctx}`,
    '',
    `📊 נתוני מערכת: מחזורי מערכת=${s.stats?.cycles || 0}.`,
    '',
    'אנא הסבר במילים פשוטות, תרגם כל מונח מקצועי לדימוי יומיומי, והתבסס אך ורק על המספרים שלמעלה בלי להמציא מספרים.',
  ].join('\n');
}

export function mountPageChat(ui) {
  if (document.getElementById('alta-page-chat-wrap')) return;

  const wrap = document.createElement('div');
  wrap.id = 'alta-page-chat-wrap';
  wrap.style.cssText = 'position:fixed;bottom:18px;left:18px;z-index:9999;direction:rtl;font-family:inherit;';

  const panel = document.createElement('div');
  panel.style.cssText = [
    'display:none', 'width:410px', 'max-width:calc(100vw - 28px)', 'height:540px', 'max-height:78vh',
    'background:#0c1424', 'border:1px solid #263859', 'border-radius:14px',
    'box-shadow:0 16px 40px rgba(0,0,0,0.6)', 'margin-bottom:10px',
    'flex-direction:column', 'overflow:hidden',
  ].join(';');

  // Header with live page/asset subtitle + Refresh button
  const header = document.createElement('div');
  header.style.cssText = 'padding:10px 12px;background:#111d33;border-bottom:1px solid #1e2d4a;display:flex;align-items:center;justify-content:space-between;gap:8px;';
  const titleWrap = document.createElement('div');
  titleWrap.style.cssText = 'min-width:0;flex:1;';
  const titleEl = document.createElement('div');
  titleEl.style.cssText = 'font-weight:700;font-size:13px;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
  titleEl.textContent = '🤖 הסבר פשוט לעמוד הנוכחי';
  const subEl = document.createElement('div');
  subEl.style.cssText = 'font-size:11px;color:#7dd3fc;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
  subEl.textContent = '🔰 מצב מתחילים · מתעדכן לפי מה שרואים כרגע';
  titleWrap.append(titleEl, subEl);

  const headBtns = document.createElement('div');
  headBtns.style.cssText = 'display:flex;gap:4px;flex-shrink:0;';
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'btn btn-sm';
  refreshBtn.title = 'רענן הסבר למצב הנוכחי על המסך';
  refreshBtn.style.cssText = 'font-size:11px;padding:3px 7px;';
  refreshBtn.textContent = '🔄 רענן';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-sm';
  closeBtn.textContent = '✕';
  closeBtn.onclick = () => toggle(false);
  headBtns.append(refreshBtn, closeBtn);
  header.append(titleWrap, headBtns);

  const msgBox = document.createElement('div');
  msgBox.style.cssText = 'flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:9px;font-size:12.5px;line-height:1.6;';

  const quickRow = document.createElement('div');
  quickRow.style.cssText = 'padding:6px 10px;border-top:1px solid #172338;display:flex;gap:5px;flex-wrap:wrap;background:#0a111f;';

  const form = document.createElement('form');
  form.style.cssText = 'padding:8px 10px;border-top:1px solid #1e2d4a;display:flex;gap:6px;background:#0f182a;';
  const input = document.createElement('input');
  input.className = 'input';
  input.placeholder = 'שאל במילים פשוטות על מה שמופיע כאן…';
  input.style.cssText = 'flex:1;font-size:12.5px;';
  const sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.className = 'btn btn-sm btn-primary';
  sendBtn.textContent = 'שלח';
  form.append(input, sendBtn);

  const toggleBtn = document.createElement('button');
  toggleBtn.id = 'alta-page-chat-btn';
  toggleBtn.className = 'btn btn-primary';
  toggleBtn.style.cssText = 'border-radius:999px;padding:10px 16px;font-size:13px;font-weight:700;box-shadow:0 8px 24px rgba(37,99,235,0.4);';
  toggleBtn.textContent = '💬 הסבר AI על העמוד';

  function refreshHeaderAndChips(route) {
    const meta = getLivePageHeaderMeta(route);
    titleEl.textContent = meta.title;
    subEl.textContent = `🔰 למתחיל מוחלט · ${meta.subtitle}`;
    quickRow.innerHTML = '';
    for (const q of getQuickChips(route)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'btn btn-sm';
      chip.style.cssText = 'font-size:11px;padding:3px 8px;';
      chip.textContent = q;
      chip.onclick = () => askPageAi(q);
      quickRow.appendChild(chip);
    }
    return meta;
  }

  function renderMessages() {
    msgBox.innerHTML = '';
    for (const m of chatState.messages) {
      const bubble = document.createElement('div');
      bubble.style.cssText = m.role === 'user'
        ? 'align-self:flex-start;background:#1d4ed8;color:#fff;padding:8px 11px;border-radius:10px;max-width:88%;word-break:break-word;'
        : 'align-self:flex-end;background:#152238;color:#e2e8f0;padding:10px 12px;border-radius:10px;max-width:96%;border:1px solid #223454;word-break:break-word;';
      appendFormattedText(bubble, m.content);
      msgBox.appendChild(bubble);
    }
    if (chatState.busy) {
      const loader = document.createElement('div');
      loader.style.cssText = 'align-self:flex-end;color:#93c5fd;font-size:12px;';
      loader.textContent = '⏳ קורא את המסך ומכין הסבר פשוט בשבילך…';
      msgBox.appendChild(loader);
    }
    msgBox.scrollTop = msgBox.scrollHeight;
  }

  function syncLiveIntro({ force = false } = {}) {
    const route = ui.route || 'overview';
    const meta = getLivePageHeaderMeta(route);
    const changed = chatState.lastRoute !== route || chatState.lastFingerprint !== meta.fingerprint;
    if (!force && !changed && chatState.messages.length) return;
    refreshHeaderAndChips(route);
    chatState.lastRoute = route;
    chatState.lastFingerprint = meta.fingerprint;
    chatState.messages = [{ role: 'assistant', content: buildBeginnerLiveBrief(route) }];
    renderMessages();
  }

  refreshBtn.onclick = () => {
    syncLiveIntro({ force: true });
    toast('ההסבר עודכן לפי המצב החי שעל המסך עכשיו', 'ok');
  };

  async function askPageAi(question) {
    if (!question.trim() || chatState.busy) return;
    const route = ui.route || 'overview';
    const meta = refreshHeaderAndChips(route);
    chatState.lastRoute = route;
    chatState.lastFingerprint = meta.fingerprint;
    chatState.lastQuestion = question.trim();
    chatState.messages.push({ role: 'user', content: question.trim() });
    chatState.busy = true;
    renderMessages();

    const ctxText = buildComprehensivePageContext(route);
    const system = [
      'אתה מורה סבלני וידידותי למסחר, השקעות ושיטת גאן במערכת Alta Capital, המדבר אל **מתחיל מוחלט** שאין לו שום ידע מוקדם.',
      'חוקי תשובה חובה:',
      '1. כתוב בעברית פשוטה, ברורה ויומיומית — בלי ז׳רגון מסובך. אם מופיע מונח מקצועי מהמסך (כמו 1×1, Overbalance, Confluence, Walk-Forward, Square of 9, תמיכה/התנגדות, Drawdown, OOS, סווינג) — תרגם אותו מיד במילים פשוטות או בדימוי מחיי היומיום (רצפה, תקרה, קו איזון, בדיקה על העבר).',
      '2. התבסס **אך ורק** על הנתונים החיים שמופיעים כרגע על המסך של המשתמש (הנכס, המחיר, הלשונית, הריבוע האידיאלי, התאריכים, הציורים שלו והמדדים). אל תמציא שום מספר או תאריך.',
      '3. חלק את התשובה בצורה מסודרת וקריאה (עד 10–12 שורות קצרות עם נקודות וכותרות מודגשות): מה רואים כרגע על המסך ← מה זה אומר בפועל בשפה פשוטה ← מהם המספרים/תאריכים החשובים ← מה הצעד הזהיר והנכון למתחיל. תמיד סיים במשפט שלם — עדיף תשובה קצרה וגמורה מאשר ארוכה וקטועה.',
      '4. אם המשתמש נמצא במודול גאן, הסבר במיוחד את המשמעות של מה שפתוח כרגע בגרף (הריבוע הזהוב של שפל-שיא, קו 1×1, רצפה/תקרה, תאריך המפנה הבא ואיך להזיז/לזום/לצייר על הגרף אם שאל).',
      `מצב חי ומלא מתוך המסך שהמשתמש רואה כרגע:\n${ctxText}`,
    ].join('\n\n');

    try {
      const res = await chatDetailed({
        system,
        messages: chatState.messages.slice(-6),
        maxTokens: 1100,
        preferWeb: true,
        image: null,
      });
      const via = res.label || res.model ? `\n\n— ✨ הוסבר ע״י ${res.label || res.model}` : '';
      chatState.messages.push({ role: 'assistant', content: (res.text || buildBeginnerLiveBrief(route)) + via });
    } catch (err) {
      chatState.messages.push({
        role: 'assistant',
        content: `${buildBeginnerLiveBrief(route)}\n\n(הערה: מודל ה-AI בענן עסוק כרגע — הצגתי לך סיכום חי ומיידי של מה שעל המסך שלך. שגיאה: ${err?.message || 'חיבור'})`,
      });
    } finally {
      chatState.busy = false;
      renderMessages();
    }
  }

  async function copySmartPrompt(openGemini = false) {
    const route = ui.route || 'overview';
    const prompt = buildSmartExternalPrompt(route, input.value || chatState.lastQuestion);
    try {
      await navigator.clipboard.writeText(prompt);
      toast(openGemini ? '✓ השאילתה + הנתונים החיים הועתקו — הדבק (Ctrl+V) ב-Gemini!' : '✓ השאילתה + מצב המסך החי הועתקו!', 'ok');
    } catch {
      toast('לא ניתן להעתיק אוטומטית — השאילתה הוצגה בצ׳אט להעתקה ידנית.', 'opt');
      chatState.messages.push({ role: 'assistant', content: prompt });
      renderMessages();
    }
    if (openGemini) {
      window.open('https://gemini.google.com/app', '_blank', 'noopener');
    }
  }

  const externalRow = document.createElement('div');
  externalRow.style.cssText = 'padding:5px 10px;border-top:1px solid #172338;display:flex;gap:6px;flex-wrap:wrap;background:#08101d;';

  const connectAiBtn = document.createElement('button');
  connectAiBtn.type = 'button';
  connectAiBtn.className = 'btn btn-sm btn-ghost';
  connectAiBtn.style.cssText = 'font-size:11px;padding:4px 8px;background:rgba(16,185,129,0.12);border:1px solid rgba(52,211,153,0.35);color:#6ee7b7;width:100%;margin-bottom:4px;text-align:right;';
  const refreshAiStatusPill = () => {
    const info = getAutoConnectedAiSummary(store.state);
    connectAiBtn.textContent = `${info.detailText} (${info.totalModels} מודלים)`;
    connectAiBtn.title = 'חשבונות ה-AI מחוברים אוטומטית מהמערכת — לחץ רק אם תרצה להוסיף מפתח אישי נוסף';
  };
  refreshAiStatusPill();
  connectAiBtn.onclick = () => openFreeAiConnectModal(ui);

  const geminiBtn = document.createElement('button');
  geminiBtn.type = 'button';
  geminiBtn.className = 'btn btn-sm';
  geminiBtn.style.cssText = 'font-size:11px;padding:3px 8px;border-color:rgba(88,166,255,0.45);color:#93c5fd;flex:1;';
  geminiBtn.textContent = '✨ שאל ב-Gemini (קונטקסט)';
  geminiBtn.onclick = () => copySmartPrompt(true);

  const agyBtn = document.createElement('button');
  agyBtn.type = 'button';
  agyBtn.className = 'btn btn-sm btn-ghost';
  agyBtn.style.cssText = 'font-size:11px;padding:3px 8px;border:1px solid rgba(167,139,250,0.4);color:#c4b5fd;flex:1;';
  agyBtn.textContent = '📋 העתק שאילתה';
  agyBtn.onclick = () => copySmartPrompt(false);

  externalRow.append(connectAiBtn, geminiBtn, agyBtn);

  form.onsubmit = (e) => {
    e.preventDefault();
    const q = input.value;
    input.value = '';
    askPageAi(q);
  };

  function isOnlyInitialBrief() {
    return chatState.messages.length <= 1 && (!chatState.messages[0] || chatState.messages[0].role === 'assistant');
  }

  function toggle(force) {
    chatState.open = typeof force === 'boolean' ? force : !chatState.open;
    panel.style.display = chatState.open ? 'flex' : 'none';
    toggleBtn.textContent = chatState.open ? '✖ סגור צ׳אט AI' : '💬 הסבר AI על העמוד';
    if (chatState.open) {
      refreshAiStatusPill();
      syncLiveIntro({ force: isOnlyInitialBrief() });
    }
  }

  // Keep panel synced automatically when user navigates, switches Gann asset/sub-tab, or background state updates while chat is open.
  if (typeof window !== 'undefined') {
    const onLiveChange = () => {
      refreshAiStatusPill();
      if (chatState.open && !chatState.busy) {
        setTimeout(() => syncLiveIntro({ force: false }), 120);
      }
    };
    window.addEventListener('hashchange', onLiveChange);
    window.addEventListener('alta:page-state-changed', onLiveChange);
    if (typeof store.subscribe === 'function') {
      store.subscribe(() => {
        if (chatState.open && !chatState.busy && isOnlyInitialBrief()) {
          syncLiveIntro({ force: false });
        }
      });
    }
  }

  toggleBtn.onclick = () => toggle();
  panel.append(header, msgBox, quickRow, externalRow, form);
  wrap.append(panel, toggleBtn);
  document.body.appendChild(wrap);
}
