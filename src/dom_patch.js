// In-place DOM patching for live updates.
//
// Replacing #view on every data tick tears the whole page down: every CSS
// animation restarts, images reload, canvases blank out and the screen blinks.
// Patching keeps the existing nodes and only writes the text/attributes that
// actually changed, so live numbers refresh without redrawing the whole screen.

import { adoptHandlers } from './ui.js';

// Classes owned by the module sub-navigation (active tab visibility + reveal
// animation). A view render never knows which tab is open, so these must survive
// a patch — otherwise every tab's content would become visible again.
const STATE_CLASSES = ['alta-sec-hidden', 'alta-sec-enter'];

function baseClass(el) {
  const raw = el.getAttribute('class') || '';
  if (!raw) return '';
  return raw.split(/\s+/).filter((t) => t && !STATE_CLASSES.includes(t)).join(' ');
}

// Same node type and same identity: reusing a node whose tag or class changed
// would paint the wrong block in place, so those are replaced instead.
function sameShape(a, b) {
  if (!a || !b || a.nodeType !== b.nodeType) return false;
  if (a.nodeType !== 1) return true;
  return a.tagName === b.tagName
    && a.namespaceURI === b.namespaceURI
    && baseClass(a) === baseClass(b);
}

function syncFormState(cur, next) {
  const tag = cur.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    // Never touch the field the user is typing in.
    if (document.activeElement !== cur && cur.value !== next.value) cur.value = next.value;
    if (tag === 'INPUT' && cur.checked !== next.checked) cur.checked = next.checked;
  } else if (tag === 'SELECT') {
    if (document.activeElement !== cur && cur.value !== next.value) cur.value = next.value;
  } else if (tag === 'OPTION') {
    if (cur.selected !== next.selected) cur.selected = next.selected;
  }
}

function patchNode(cur, next) {
  if (cur.nodeType === 3 || cur.nodeType === 8) {
    if (cur.nodeValue !== next.nodeValue) cur.nodeValue = next.nodeValue;
    return cur;
  }
  if (cur.nodeType !== 1) return cur;
  // Self-managed widgets (3D arenas, canvases with their own loops) keep running.
  if (cur.hasAttribute('data-live-static')) return cur;
  if (cur.tagName !== next.tagName || cur.namespaceURI !== next.namespaceURI) {
    cur.replaceWith(next);
    return next;
  }

  for (const token of STATE_CLASSES) {
    if (cur.classList.contains(token) && !next.classList.contains(token)) next.classList.add(token);
  }

  const nextAttrs = next.attributes;
  for (const attr of Array.from(cur.attributes)) {
    if (!next.hasAttribute(attr.name)) cur.removeAttribute(attr.name);
  }
  for (let i = 0; i < nextAttrs.length; i++) {
    const attr = nextAttrs[i];
    if (cur.getAttribute(attr.name) !== attr.value) cur.setAttribute(attr.name, attr.value);
  }

  // Same element, fresh closures: click handlers must read the latest render.
  adoptHandlers(next, cur);
  patchNodeList(cur, Array.from(cur.childNodes), Array.from(next.childNodes));
  syncFormState(cur, next);
  return cur;
}

function patchNodeList(parent, curKids, nextKids) {
  const max = Math.max(curKids.length, nextKids.length);
  for (let i = 0; i < max; i++) {
    const cur = curKids[i];
    const next = nextKids[i];
    if (!cur) { parent.appendChild(next); continue; }
    if (!next) { cur.remove(); continue; }
    if (cur.nodeType === 1 && cur.hasAttribute('data-live-static')) continue;
    if (sameShape(cur, next)) patchNode(cur, next);
    else cur.replaceWith(next);
  }
}

/**
 * Patches a rendered view into the live DOM, keeping the sticky module sub-nav.
 * @returns {Element|null} the sub-nav bar that was preserved, if any.
 */
export function patchView(view, frag) {
  const pinnedSet = new Set(
    Array.from(view.children).filter(
      (el) => el.classList.contains('alta-subnav-bar') || el.classList.contains('alta-sibling-nav')
    )
  );
  const curKids = Array.from(view.childNodes).filter((node) => !pinnedSet.has(node));
  patchNodeList(view, curKids, Array.from(frag.childNodes));
  return Array.from(pinnedSet)[0] || null;
}
