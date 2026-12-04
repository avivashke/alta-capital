// Alta Capital — Mobile Navigation, PWA Service Worker & Install Prompt Controller
// Supports native Android/Chrome PWA install prompt, iOS Safari "Add to Home Screen" guide,
// responsive mobile bottom navigation bar, and slide-out drawer menu.

import { h, openModal, toast } from './ui.js';

let deferredInstallPrompt = null;

function isStandaloneMode() {
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator.standalone === true
  );
}

function isIosDevice() {
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function registerPwaServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err) => {
      console.warn('[PWA] Service Worker registration skipped:', err.message);
    });
  });
}

function showIosInstallGuideModal() {
  const content = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '340px' } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
      h('img', { src: './assets/icons/apple-touch-icon.png', alt: 'Alta Capital', style: { width: '48px', height: '48px', borderRadius: '12px' } }),
      h('div', {},
        h('h3', { style: { margin: '0', fontSize: '16px' }, text: 'התקנת Alta Capital באייפון' }),
        h('div', { class: 'tiny muted', text: 'אפליקציה מלאה על מסך הבית בלי דפדפן' }),
      ),
    ),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px', lineHeight: '1.5' } },
      h('div', { style: { padding: '8px 10px', background: 'rgba(255,255,255,0.05)', borderRadius: '8px' } },
        '1. לחץ על כפתור השיתוף ', h('strong', { style: { color: '#38bdf8' }, text: '⎋ (Share)' }), ' בתחתית Safari.',
      ),
      h('div', { style: { padding: '8px 10px', background: 'rgba(255,255,255,0.05)', borderRadius: '8px' } },
        '2. גלול מעט למטה ובחר ', h('strong', { style: { color: '#34d399' }, text: '״הוסף למסך הבית״ (Add to Home Screen)' }), '.',
      ),
      h('div', { style: { padding: '8px 10px', background: 'rgba(255,255,255,0.05)', borderRadius: '8px' } },
        '3. לחץ ', h('strong', { text: '״הוסף״ (Add)' }), ' — האפליקציה תיפתח במסך מלא כמו אפליקציית iOS!',
      ),
    ),
  );
  openModal(content);
}

export function initPwaInstallButton() {
  const btn = document.getElementById('btn-pwa-install');
  if (!btn) return;
  if (isStandaloneMode()) {
    btn.style.display = 'none';
    return;
  }

  // On iOS Safari, show the install button right away with a guided 2-step sheet
  if (isIosDevice()) {
    btn.style.display = 'inline-flex';
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    btn.style.display = 'inline-flex';
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    btn.style.display = 'none';
    toast('Alta Capital הותקנה כאפליקציה בהצלחה!', 'ok');
  });

  btn.addEventListener('click', async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      try {
        const choice = await deferredInstallPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          btn.style.display = 'none';
        }
      } catch { /* ignore */ }
      deferredInstallPrompt = null;
      return;
    }
    if (isIosDevice()) {
      showIosInstallGuideModal();
    } else {
      toast('בתפריט הדפדפן (⋮) בחר "התקן אפליקציה" או "הוסף למסך הבית"', 'info');
    }
  });
}

export function initMobileShell(ui) {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('mobile-drawer-backdrop');
  const openBtn = document.getElementById('btn-mobile-menu');
  const closeBtn = document.getElementById('btn-mobile-close');
  const bottomNav = document.getElementById('mobile-bottom-nav');

  const closeDrawer = () => {
    document.body.classList.remove('mobile-drawer-open');
    sidebar?.classList.remove('open');
    backdrop?.classList.remove('open');
    openBtn?.setAttribute('aria-expanded', 'false');
  };

  const openDrawer = () => {
    document.body.classList.add('mobile-drawer-open');
    sidebar?.classList.add('open');
    backdrop?.classList.add('open');
    openBtn?.setAttribute('aria-expanded', 'true');
  };

  openBtn?.addEventListener('click', () => {
    if (sidebar?.classList.contains('open')) closeDrawer();
    else openDrawer();
  });
  closeBtn?.addEventListener('click', closeDrawer);
  backdrop?.addEventListener('click', closeDrawer);

  // Close drawer automatically whenever a nav item inside sidebar is clicked
  sidebar?.addEventListener('click', (e) => {
    if (e.target.closest('.nav-item')) closeDrawer();
  });

  const MOBILE_TABS = [
    { id: 'overview', icon: '◈', label: 'סקירה' },
    { id: 'gann', icon: '◬', label: 'מפת גאן' },
    { id: 'portfolio', icon: '💼', label: 'תיק' },
    { id: 'nostro', icon: '🏛', label: 'נוסטרו' },
    { id: '__menu', icon: '☰', label: 'תפריט' },
  ];

  if (bottomNav) {
    bottomNav.innerHTML = '';
    for (const tab of MOBILE_TABS) {
      bottomNav.appendChild(
        h('button', {
          type: 'button',
          class: 'mobile-tab-btn',
          dataset: { route: tab.id },
          onclick: () => {
            if (tab.id === '__menu') {
              if (sidebar?.classList.contains('open')) closeDrawer();
              else openDrawer();
            } else {
              closeDrawer();
              ui.go(tab.id);
            }
          },
        },
          h('span', { class: 'm-ic', text: tab.icon }),
          h('span', { class: 'm-lbl', text: tab.label }),
        )
      );
    }
  }

  return {
    closeDrawer,
    updateBottomNav(activeRoute) {
      if (!bottomNav) return;
      for (const b of bottomNav.querySelectorAll('.mobile-tab-btn')) {
        b.classList.toggle('active', b.dataset.route === activeRoute);
      }
    },
  };
}
