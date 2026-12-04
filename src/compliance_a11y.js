// Israeli Legal Compliance (Amendment 13, Investment Advice Law 1995, IS 5568 Accessibility)
// Zero-dependency native accessibility toolbar, privacy/storage consent banner, and legal modals.

import { h, openModal, closeModal, toast } from './ui.js';

const A11Y_KEY = 'alta_a11y_prefs_v1';
const CONSENT_KEY = 'alta_privacy_consent_v1';

const DEFAULT_A11Y = {
  fontScale: 100,
  highContrast: false,
  grayscale: false,
  highlightLinks: false,
  readableFont: false,
  reducedMotion: false,
  largeCursor: false,
};

function loadA11yPrefs() {
  try {
    const raw = localStorage.getItem(A11Y_KEY);
    if (!raw) return { ...DEFAULT_A11Y };
    return { ...DEFAULT_A11Y, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_A11Y };
  }
}

function saveA11yPrefs(prefs) {
  try {
    localStorage.setItem(A11Y_KEY, JSON.stringify(prefs));
  } catch { /* ignore */ }
}

function applyA11yPrefs(prefs) {
  const root = document.documentElement;
  root.style.setProperty('--a11y-font-scale', `${prefs.fontScale}%`);
  root.style.fontSize = `${Math.round((prefs.fontScale / 100) * 16)}px`;
  root.dataset.a11yContrast = prefs.highContrast ? 'high' : 'normal';
  root.dataset.a11yGrayscale = prefs.grayscale ? 'true' : 'false';
  root.dataset.a11yLinks = prefs.highlightLinks ? 'true' : 'false';
  root.dataset.a11yReadable = prefs.readableFont ? 'true' : 'false';
  root.dataset.a11yReducedMotion = prefs.reducedMotion ? 'true' : 'false';
  root.dataset.a11yCursor = prefs.largeCursor ? 'large' : 'normal';
}

export function openAccessibilityStatementModal() {
  const body = h('div', { class: 'legal-modal-body' },
    h('p', {}, 'אתר ומערכת ', h('strong', {}, 'Alta Capital'), ' הותאמו להנגשה בהתאם לתקן הישראלי ', h('strong', {}, 'ת״י 5568 ברמת AA'), ' ולהנחיות ', h('strong', {}, 'WCAG 2.1 AA'), ' ולתקנות שוויון זכויות לאנשים עם מוגבלות (התאמות נגישות לשירות), התשע״ג-2013.'),
    h('h3', {}, 'התאמות הנגישות שבוצעו במערכת'),
    h('ul', {},
      h('li', {}, 'תפריט נגישות מובנה (קיצור מקלדת Alt+A) להגדלת גופן עד 140%, ניגודיות גבוהה, גווני אפור, הדגשת קישורים וכותרות, גופן קריא, עצירת הנפשות וסמן מוגדל.'),
      h('li', {}, 'ניווט מלא במקלדת, קישור "דלג לתוכן הראשי", מדגישי מיקוד בולטים (:focus-visible) ולכידת פוקוס בחלונות מודאליים (Escape לסגירה).'),
      h('li', {}, 'מבנה סמנטי RTL מלא (lang="he" dir="rtl"), אזורי ציון דרך (Landmarks) ותיאורים נגישים (ARIA) לכפתורים ולתרשימים.'),
      h('li', {}, 'תמיכה בהעדפת מערכת להפחתת תנועה (prefers-reduced-motion).'),
    ),
    h('h3', {}, 'תאימות דפדפנים וטכנולוגיות מסייעות'),
    h('p', {}, 'המערכת נבדקה לתאימות בדפדפנים מודרניים (Chrome, Edge, Firefox, Safari) ובשילוב קוראי מסך כגון NVDA ו-VoiceOver.'),
    h('h3', {}, 'מגבלות נגישות ידועות'),
    h('p', {}, 'תרשימי קנבס אינטראקטיביים (Lightweight Charts) ותצוגות מסחר מתקדמות כוללים חלופות טקסטואליות/טבלאיות בדפי הסקירה והתיק; תכנים חיצוניים מצד שלישי אינם בשליטתנו המלאה.'),
    h('h3', {}, 'רכז נגישות ופניות ציבור'),
    h('p', {}, 'אחראי נגישות: ', h('strong', {}, 'אביב אשכנזי (Aviv Ashkenazi)'), ' · דוא״ל: ', h('a', { href: 'mailto:avivashke95@gmail.com' }, 'avivashke95@gmail.com'), ' · התחייבות למענה תוך 5 ימי עסקים.'),
    h('p', { class: 'tiny muted' }, 'תאריך עדכון הצהרה אחרון: 04.12.2026'),
  );
  openModal('הצהרת נגישות · ת״י 5568 (AA)', body, { wide: false });
}

export function openPrivacyPolicyModal() {
  const body = h('div', { class: 'legal-modal-body' },
    h('p', {}, 'מדיניות זו מפרטת את אופן איסוף המידע, שמירתו ועיבודו במערכת ', h('strong', {}, 'Alta Capital'), ' בהתאם ל', h('strong', {}, 'חוק הגנת הפרטיות, התשמ״א-1981 (כולל תיקון 13, 2025)'), ' ותקנות הגנת הפרטיות (אבטחת מידע), התשע״ז-2017.'),
    h('h3', {}, '1. זהות בעל השליטה במאגר ויצירת קשר'),
    h('p', {}, 'בעל השליטה: ', h('strong', {}, 'אביב אשכנזי'), ' · דוא״ל לפניות פרטיות: ', h('a', { href: 'mailto:avivashke95@gmail.com' }, 'avivashke95@gmail.com'), '.'),
    h('h3', {}, '2. יידוע לפי סעיף 11 וסוגי המידע המעובד'),
    h('p', {}, 'השימוש במערכת הוא וולונטרי ואינו נובע מחובה חוקית. בעת השימוש נשמרים מקומית בדפדפן (localStorage) מצב תיק ההדמיה, העדפות ממשק ונגישות. מפתחות API או פרטי חיבור לברוקרים שתבחר להזין נשמרים בדפדפן או מועברים דרך פרוקסי מאובטח לפי בחירתך בלבד.'),
    h('h3', {}, '3. ספקי תשתית והעברת מידע לחו״ל'),
    h('p', {}, 'תשתיות ענן אופציונליות עשויות לפעול בשרתים מחוץ לישראל (Cloudflare Workers/D1/Pages, Supabase, וספקי נתוני שוק/AI כגון Yahoo Finance, CoinGecko, Workers AI) לצורכי אבטחה, סנכרון וחישוב בקטסטים בלבד.'),
    h('h3', {}, '4. תקופת שמירה וזכויות נושא המידע (סעיפים 13–14)'),
    h('p', {}, 'עומדת לך הזכות לעיין במידע, לבקש תיקון או מחיקה. באפשרותך למחוק את כל המידע המקומי בדפדפן בלחיצת כפתור למטה, או לפנות אלינו בדוא״ל למחיקת רשומות סנכרון בענן.'),
    h('div', { class: 'legal-actions-row' },
      h('button', {
        type: 'button',
        class: 'btn btn-danger btn-sm',
        onclick: () => {
          clearLocalUserData();
          closeModal(true);
        },
      }, 'מחק נתוני אחסון מקומיים בדפדפן'),
    ),
  );
  openModal('מדיניות פרטיות · תיקון 13 לחוק הגנת הפרטיות', body, { wide: false });
}

export function openTermsAndInvestmentNoticeModal() {
  const body = h('div', { class: 'legal-modal-body' },
    h('div', { class: 'notice bad', style: { marginBottom: '12px' } },
      h('span', { class: 'ic', 'aria-hidden': 'true' }, '⚠'),
      h('span', {}, 'גילוי רגולטורי — חוק הסדרת העיסוק בייעוץ השקעות, בשיווק השקעות ובניהול תיקי השקעות, התשנ״ה-1995: המערכת היא כלי מחקר כמותי, בקטסט והדמיה על נייר (Paper Trading) בקוד פתוח בלבד. המידע, האותות ותוצרי ה-AI אינם מהווים ייעוץ השקעות, שיווק השקעות או תחליף לייעוץ אישי בידי בעל רישיון כדין.'),
    ),
    h('h3', {}, '1. היעדר אחריות וסיכוני שוק'),
    h('p', {}, 'תשואות עבר ובדיקות היסטוריות (Backtest / Walk-Forward) אינן מבטיחות תשואה עתידית. מסחר בנכסים פיננסיים ובמטבעות קריפטו כרוך בסיכון ממשי לאובדן מלוא ההון. המערכת מסופקת במתכונת AS-IS תחת רישיון MIT.'),
    h('h3', {}, '2. גישרי ביצוע והתאמה עצמית'),
    h('p', {}, 'המערכת מוגדרת כברירת מחדל למסחר על נייר (Dry-Run / Paper). כל חיבור ידני של מפתחות ברוקר או חשבון נוסטרו חיצוני נעשה באחריותו הבלעדית של המשתמש.'),
    h('h3', {}, '3. דין חל וסמכות שיפוט'),
    h('p', {}, 'על תנאי שימוש אלה יחולו דיני מדינת ישראל בלבד. סמכות השיפוט הבלעדית נתונה לבתי המשפט המוסמכים במחוז תל אביב-יפו.'),
    h('p', { class: 'tiny muted' }, 'יצירת קשר: avivashke95@gmail.com · עדכון אחרון: 04.12.2026'),
  );
  openModal('תנאי שימוש וגילוי נאות · שוק ההון בישראל', body, { wide: false });
}

function clearLocalUserData() {
  const preserve = [A11Y_KEY];
  try {
    const keys = Object.keys(localStorage);
    for (const k of keys) {
      if (!preserve.includes(k)) localStorage.removeItem(k);
    }
    sessionStorage.clear();
  } catch { /* ignore */ }
  toast('הנתונים המקומיים ומפתחות הסנכרון בדפדפן נמחקו בהצלחה.', 'ok');
}

function openConsentSettingsModal(bannerEl) {
  let analyticsAllowed = false;
  try {
    const saved = JSON.parse(localStorage.getItem(CONSENT_KEY) || '{}');
    analyticsAllowed = !!saved.optionalExternal;
  } catch { /* ignore */ }

  const chk = h('input', { type: 'checkbox', id: 'alta-consent-opt', checked: analyticsAllowed });
  const body = h('div', { class: 'legal-modal-body' },
    h('p', {}, 'אנו משתמשים באחסון מקומי חיוני (localStorage) לשמירת הגדרות נגישות, העדפות ממשק ותיק הדמיה. רכיבים אופציונליים של שירותים חיצוניים כבויים כברירת מחדל.'),
    h('div', { class: 'a11y-opt-card' },
      h('strong', {}, 'אחסון חיוני למערכת (פעיל תמיד)'),
      h('p', { class: 'tiny muted' }, 'שומר הגדרות תצוגה, תיק מחקר מקומי והצהרות הסכמה.'),
    ),
    h('label', { class: 'a11y-opt-card', for: 'alta-consent-opt', style: { display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' } },
      chk,
      h('span', {},
        h('strong', {}, 'אפשר בקשות AI / גופנים חיצוניים אופציונליים'),
        h('span', { class: 'tiny muted', style: { display: 'block' } }, 'מאפשר טעינת שירותי AI ונתוני שוק חיצוניים משרתי צד ג׳.'),
      ),
    ),
    h('div', { class: 'legal-actions-row' },
      h('button', {
        type: 'button',
        class: 'btn btn-sm',
        onclick: () => {
          localStorage.setItem(CONSENT_KEY, JSON.stringify({ essential: true, optionalExternal: !!chk.checked, updatedAt: '2026-12-04' }));
          if (bannerEl) bannerEl.hidden = true;
          closeModal(true);
          toast('העדפות הפרטיות נשמרו.', 'ok');
        },
      }, 'שמור העדפות'),
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-sm',
        onclick: () => {
          clearLocalUserData();
          closeModal(true);
        },
      }, 'מחק נתונים מקומיים'),
    ),
  );
  openModal('הגדרות פרטיות, עוגיות ואחסון מקומי', body, { wide: false });
}

function openAccessibilityMenu() {
  const prefs = loadA11yPrefs();

  const update = (patch) => {
    Object.assign(prefs, patch);
    saveA11yPrefs(prefs);
    applyA11yPrefs(prefs);
    renderContent();
  };

  const container = h('div', { class: 'a11y-panel' });

  function renderContent() {
    container.innerHTML = '';
    const toggleBtn = (label, active, key) => h('button', {
      type: 'button',
      class: 'a11y-tile' + (active ? ' active' : ''),
      'aria-pressed': active ? 'true' : 'false',
      onclick: () => update({ [key]: !prefs[key] }),
    }, label);

    container.append(
      h('div', { class: 'a11y-font-row' },
        h('span', {}, `גודל גופן: ${prefs.fontScale}%`),
        h('div', { class: 'a11y-font-btns' },
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': 'הקטן גופן', onclick: () => update({ fontScale: Math.max(90, prefs.fontScale - 10) }) }, 'א-'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': 'גודל גופן רגיל', onclick: () => update({ fontScale: 100 }) }, '100%'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': 'הגדל גופן', onclick: () => update({ fontScale: Math.min(140, prefs.fontScale + 10) }) }, 'א+'),
        ),
      ),
      h('div', { class: 'a11y-grid' },
        toggleBtn('ניגודיות גבוהה', prefs.highContrast, 'highContrast'),
        toggleBtn('גווני אפור', prefs.grayscale, 'grayscale'),
        toggleBtn('הדגשת קישורים וכותרות', prefs.highlightLinks, 'highlightLinks'),
        toggleBtn('גופן קריא', prefs.readableFont, 'readableFont'),
        toggleBtn('עצירת הנפשות', prefs.reducedMotion, 'reducedMotion'),
        toggleBtn('סמן עכבר מוגדל', prefs.largeCursor, 'largeCursor'),
      ),
      h('div', { class: 'legal-actions-row' },
        h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          onclick: () => update({ ...DEFAULT_A11Y }),
        }, 'איפוס הגדרות נגישות'),
        h('button', {
          type: 'button',
          class: 'btn btn-sm',
          onclick: () => openAccessibilityStatementModal(),
        }, 'הצהרת נגישות'),
      ),
      h('p', { class: 'tiny muted', style: { marginTop: '8px' } }, 'קיצור מקלדת לפתיחת תפריט זה: Alt + A · תקן ת״י 5568 (AA)'),
    );
  }

  renderContent();
  openModal('תפריט נגישות · Alta Capital', container, { wide: false });
}

export function initComplianceAndA11y() {
  applyA11yPrefs(loadA11yPrefs());

  // Floating A11y button
  if (!document.getElementById('alta-a11y-fab')) {
    const fab = h('button', {
      id: 'alta-a11y-fab',
      type: 'button',
      class: 'a11y-fab',
      'aria-label': 'פתח תפריט נגישות (Alt+A)',
      'aria-haspopup': 'dialog',
      title: 'נגישות (Alt+A)',
      onclick: () => openAccessibilityMenu(),
    }, h('span', { 'aria-hidden': 'true' }, '♿'), ' נגישות');
    document.body.appendChild(fab);
  }

  document.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'a' || e.key === 'A' || e.key === 'ש')) {
      e.preventDefault();
      openAccessibilityMenu();
    }
  });

  // Consent Banner (if not yet set)
  let banner = document.getElementById('alta-consent-banner');
  const hasConsent = !!localStorage.getItem(CONSENT_KEY);
  if (!banner) {
    banner = h('aside', {
      id: 'alta-consent-banner',
      class: 'consent-banner',
      'aria-label': 'הודעת פרטיות ואחסון מקומי',
      hidden: hasConsent,
    },
      h('div', { class: 'consent-text' },
        h('strong', {}, 'שקיפות פרטיות ואחסון מקומי (תיקון 13): '),
        'המערכת שומרת הגדרות נגישות ותיק הדמיה באחסון הדפדפן החיוני. רכיבים חיצוניים אופציונליים מופעלים רק בהסכמתך. ',
        h('button', { type: 'button', class: 'link-btn', onclick: openPrivacyPolicyModal }, 'מדיניות פרטיות'),
      ),
      h('div', { class: 'consent-btns' },
        h('button', {
          type: 'button',
          class: 'btn btn-sm',
          onclick: () => {
            localStorage.setItem(CONSENT_KEY, JSON.stringify({ essential: true, optionalExternal: true, updatedAt: '2026-12-04' }));
            banner.hidden = true;
          },
        }, 'אישור הכל'),
        h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          onclick: () => {
            localStorage.setItem(CONSENT_KEY, JSON.stringify({ essential: true, optionalExternal: false, updatedAt: '2026-12-04' }));
            banner.hidden = true;
          },
        }, 'חיוני בלבד'),
        h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          onclick: () => openConsentSettingsModal(banner),
        }, 'הגדרות'),
      ),
    );
    document.body.appendChild(banner);
  }

  // Wire legal footer buttons
  document.getElementById('btn-legal-a11y-menu')?.addEventListener('click', openAccessibilityMenu);
  document.getElementById('btn-legal-a11y-stmt')?.addEventListener('click', openAccessibilityStatementModal);
  document.getElementById('btn-legal-privacy')?.addEventListener('click', openPrivacyPolicyModal);
  document.getElementById('btn-legal-terms')?.addEventListener('click', openTermsAndInvestmentNoticeModal);
  document.getElementById('btn-legal-cookies')?.addEventListener('click', () => openConsentSettingsModal(banner));
}
