/* Calm entry and exit for overlays: menus, sheets, drawers, leaves and toasts.
   One escape stack, one press-beside rule (agreed with frame/no-swallowed-press),
   one accessible close button, and GPU-only (transform + opacity) motion driven by theme tokens. */
import { h } from './dom.js';

export const CHROME = '#head, #ways, .read-foot, .read-thread, .way-back, :not(html)[data-nav]';
export const CONTROL = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="radio"]';

export const isRealControl = (target) => {
  if (target?.nodeType !== 1) return false;
  if (target.closest?.('.turner')) return false;
  return Boolean(target.closest?.(`${CHROME}, ${CONTROL}`));
};
export const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const parseMs = (raw) => {
  const parts = String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
  let max = 0;
  for (const p of parts) {
    const n = parseFloat(p);
    if (!Number.isFinite(n) || n <= 0) continue;
    max = Math.max(max, /ms$/i.test(p) ? n : n * 1000);
  }
  return max;
};

/** Marks an element as a calm overlay driven by pieces.css (.ov) and theme motion tokens. */
export function calm(el, { from = 'fade', pace = 'normal', fadeOnly = false } = {}) {
  if (!el) return el;
  el.classList.add('ov');
  el.dataset.ovFrom = from;
  if (pace === 'quick') el.dataset.ovPace = 'quick';
  else delete el.dataset.ovPace;
  if (fadeOnly) el.dataset.ovFade = 'true';
  else delete el.dataset.ovFade;
  return el;
}

/** Aims an overlay's transform origin (and small gentle offset) at the trigger or word that called it. */
export function setOrigin(el, rect, { edge = null, maxShift = 10 } = {}) {
  if (!el) return;
  const box = el.getBoundingClientRect();
  if (!rect || !box.width || !box.height) {
    el.style.removeProperty('--ov-ox');
    el.style.removeProperty('--ov-oy');
    return;
  }
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const ox = Math.max(0, Math.min(100, ((cx - box.left) / box.width) * 100));
  const oy = Math.max(0, Math.min(100, ((cy - box.top) / box.height) * 100));
  el.style.setProperty('--ov-ox', `${ox.toFixed(1)}%`);
  if (edge === 'down') {
    el.style.setProperty('--ov-oy', '0%');
  } else if (edge === 'up') {
    el.style.setProperty('--ov-oy', '100%');
  } else if (edge === 'word') {
    el.style.setProperty('--ov-oy', `${oy.toFixed(1)}%`);
    const dx = Math.max(-maxShift, Math.min(maxShift, (cx - (box.left + box.width / 2)) * 0.08));
    const dy = Math.max(-maxShift, Math.min(maxShift, (cy - (box.top + box.height / 2)) * 0.08));
    el.style.setProperty('--ov-x', `${dx.toFixed(1)}px`);
    el.style.setProperty('--ov-y', `${dy.toFixed(1)}px`);
  } else {
    el.style.setProperty('--ov-oy', `${oy.toFixed(1)}%`);
  }
}

/** An accessible close button drawn by the theme, at least 24 px, with no visible explanation. */
export function closeButton(onClick, { label = 'Close', compact = false, className = '' } = {}) {
  const cls = ['ov-close', compact ? 'compact' : '', className].filter(Boolean).join(' ');
  return h('button', { type: 'button', class: cls, 'aria-label': label, onclick: onClick },
    h('span', { 'aria-hidden': 'true' }, '×'));
}

/** Smoothly animates a transient overlay (such as a menu) out, then removes it from the DOM.
    Immediately strips its ARIA role and interactivity so keyboard, pointer and tests never hit a leaving node. */
export function leaveAndRemove(el, onDone) {
  if (!el || !el.isConnected) { onDone?.(); return { finish() {} }; }
  let done = false;
  let timer = 0;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    el.removeEventListener('transitionend', onEnd);
    el.remove();
    window.dispatchEvent(new CustomEvent('alexandria:rail-corner'));
    onDone?.();
  };
  const onEnd = (e) => {
    if (e.target === el && (e.propertyName === 'opacity' || e.propertyName === 'transform')) finish();
  };
  el.removeAttribute('role');
  el.setAttribute('aria-hidden', 'true');
  el.inert = true;
  if (el.contains(document.activeElement)) document.activeElement.blur();
  el.dataset.ovLeaving = '';
  const dur = prefersReducedMotion() ? 0 : parseMs(getComputedStyle(el).transitionDuration);
  if (dur <= 0) {
    finish();
    return { finish };
  }
  el.addEventListener('transitionend', onEnd);
  timer = setTimeout(finish, Math.ceil(dur) + 50);
  return { finish };
}

const LEAVE_TRANSFORM = {
  down: 'translate3d(0, -3px, 0) scale(.985)',
  up: 'translate3d(0, 3px, 0) scale(.985)',
  foot: 'translate3d(0, 6px, 0)',
  left: 'translate3d(-14px, 0, 0)',
  right: 'translate3d(14px, 0, 0)',
  bottom: 'translate3d(0, 12px, 0)',
  top: 'translate3d(0, -10px, 0)',
  word: 'scale(.985)',
  fade: 'none',
};

const activeGhosts = new Set();
export function clearGhosts() {
  for (const finish of [...activeGhosts]) finish();
}

/** Animates a visual-only, non-interactive clone out when an overlay must flip to display:none or detach immediately.
    Zero duration and no DOM work under reduced motion. */
export function leaveGhost(el) {
  const noop = { finish() {} };
  if (!el || !el.isConnected || el.hidden || prefersReducedMotion()) return noop;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return noop;
  const rootCs = getComputedStyle(document.documentElement);
  const m1 = parseMs(rootCs.getPropertyValue('--m-1')) || 120;
  const outMs = el.dataset.ovPace === 'quick' ? Math.round(m1 * 0.65) : m1;
  if (outMs <= 0) return noop;
  const cs = getComputedStyle(el);
  const ease = cs.getPropertyValue('--ease').trim() || rootCs.getPropertyValue('--ease').trim() || 'cubic-bezier(.2, .7, .2, 1)';
  const ghost = document.createElement('div');
  ghost.className = 'ov-ghost even';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  const isPop = el.hasAttribute('popover') && el.matches?.(':popover-open');
  if (isPop) ghost.setAttribute('popover', 'manual');
  ghost.style.cssText = [
    'position:fixed',
    `left:${r.left}px`,
    `top:${r.top}px`,
    `width:${r.width}px`,
    `height:${r.height}px`,
    'margin:0',
    'box-sizing:border-box',
    'pointer-events:none',
    `z-index:${cs.zIndex === 'auto' ? 60 : cs.zIndex}`,
    `background:${cs.background}`,
    `color:${cs.color}`,
    `border:${cs.border}`,
    `padding:${cs.padding}`,
    `font:${cs.font}`,
    `display:${cs.display === 'none' ? 'block' : cs.display}`,
    `flex-direction:${cs.flexDirection}`,
    `align-items:${cs.alignItems}`,
    `gap:${cs.gap}`,
    'overflow:hidden',
    `transform-origin:${cs.transformOrigin}`,
  ].join(';');
  ghost.innerHTML = el.innerHTML;
  for (const node of ghost.querySelectorAll('[id], [role], [aria-live], [tabindex]')) {
    node.removeAttribute('id');
    node.removeAttribute('role');
    node.removeAttribute('aria-live');
    node.removeAttribute('tabindex');
  }
  document.body.append(ghost);
  if (isPop) { try { ghost.showPopover(); } catch {} }
  const endTx = el.dataset.ovFade === 'true' ? 'none' : (LEAVE_TRANSFORM[el.dataset.ovFrom] || 'none');
  const anim = ghost.animate?.(
    [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: endTx }],
    { duration: outMs, easing: ease, fill: 'forwards' },
  );
  let timer = 0;
  const done = () => {
    clearTimeout(timer);
    activeGhosts.delete(done);
    ghost.remove();
  };
  activeGhosts.add(done);
  if (anim) anim.onfinish = anim.oncancel = done;
  timer = setTimeout(done, outMs + 60);
  return { finish: done };
}

const isPageHost = (el) => !el || el === document.body || el === document.documentElement || el.id === 'main' || el.classList?.contains('page-run');
const isFocusable = (el) => Boolean(el?.isConnected && typeof el.focus === 'function' && !el.disabled && !el.closest?.('[hidden], [inert]') && el.getClientRects?.().length > 0);

/** Returns focus cleanly to what called the overlay, or back to the page without scrolling. Never leaves focus on body. */
export function restoreFocus(cameFrom, { pageFocus = null } = {}) {
  if (!isPageHost(cameFrom) && isFocusable(cameFrom)) {
    cameFrom.focus({ preventScroll: true });
    return true;
  }
  if (typeof pageFocus === 'function') {
    pageFocus();
    if (document.activeElement && document.activeElement !== document.body) return true;
  }
  if (cameFrom?.isConnected && typeof cameFrom.focus === 'function' && cameFrom !== document.body && !cameFrom.closest?.('[hidden], [inert]')) {
    cameFrom.focus({ preventScroll: true });
    return true;
  }
  const main = document.getElementById('main');
  if (main) main.focus({ preventScroll: true });
  return false;
}

// ---------- single overlay stack & outside-press coordinator ----------
const stack = []; // oldest -> newest (top is stack[stack.length - 1])

function prune() {
  for (let i = stack.length - 1; i >= 0; i--) {
    const it = stack[i];
    if (!it.el?.isConnected || (it.isOpen && !it.isOpen())) stack.splice(i, 1);
  }
}

function canCoexist(a, b) {
  if (a === b) return true;
  if (a.el?.contains?.(b.el) || b.el?.contains?.(a.el)) return true;
  if (a.coexist === true || b.coexist === true) return true;
  if (Array.isArray(a.coexist) && a.coexist.includes(b.group)) return true;
  if (Array.isArray(b.coexist) && b.coexist.includes(a.group)) return true;
  return false;
}

// One-shot swallow for a press on the bare page that dismissed an overlay:
// prevents page turns, margin notes and caret moves without ever affecting the next press.
let swallowTimer = 0;
let swallowing = false;
const SWALLOW_EVENTS = ['mousedown', 'pointerup', 'pointercancel', 'click'];

function disarmSwallow() {
  if (!swallowing) return;
  swallowing = false;
  clearTimeout(swallowTimer);
  swallowTimer = 0;
  for (const type of SWALLOW_EVENTS) removeEventListener(type, swallowHandler, true);
  removeEventListener('blur', disarmSwallow);
}

function swallowHandler(e) {
  if (isRealControl(e.target)) { disarmSwallow(); return; }
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  if (e.type === 'click' || e.type === 'pointercancel') {
    disarmSwallow();
  } else if (e.type === 'pointerup') {
    clearTimeout(swallowTimer);
    swallowTimer = setTimeout(disarmSwallow, 150);
  }
}

function armSwallow() {
  disarmSwallow();
  swallowing = true;
  for (const type of SWALLOW_EVENTS) addEventListener(type, swallowHandler, true);
  addEventListener('blur', disarmSwallow);
}

/** What answers the first press on a page even while something is open: the text itself, notes and marks. */
export const PAGE_THINGS = '.column, .note, .fnote, .fnref, .gloss, mark.hl, .mark-sign';

// The press that closed something on its way to one of those; it is not also a tap on the page.
let closedBy = null;
export const pressClosed = (e) => Boolean(e && e === closedBy);

/** After a press beside something open has closed it: on a thing of the page the press goes on, on the bare page it ends here. */
export function endPress(e) {
  if (e?.target?.closest?.(PAGE_THINGS)) { closedBy = e; return false; }
  return swallowPress(e);
}

/** Swallows the rest of a non-control press (mousedown, pointerup, click) after it finishes or closes something. */
export function swallowPress(e, { stopDown = true } = {}) {
  if (e && e.button != null && e.button !== 0) return false;
  if (isRealControl(e?.target)) return false;
  if (stopDown && e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }
  armSwallow();
  return true;
}

if (typeof addEventListener === 'function') addEventListener('pointerdown', (e) => {
  disarmSwallow();
  prune();
  if (!stack.length) return;
  const hit = [];
  for (let i = stack.length - 1; i >= 0; i--) {
    const it = stack[i];
    if (!it.dismissOutside) continue;
    if (it.el.contains(e.target)) continue;
    if (it.trigger?.contains?.(e.target)) continue;
    if (it.ignoreOutside?.(e.target, e)) continue;
    hit.push(it);
  }
  if (!hit.length) return;
  const onControl = isRealControl(e.target);
  const passPage = !onControl && e.button === 0 && hit.every((it) => it.swallowPress === false);
  if (!onControl && e.button === 0) {
    if (passPage) endPress(e);
    else swallowPress(e);
  }
  const passed = passPage && pressClosed(e);
  const reason = onControl ? 'outside-control' : 'outside-page';
  for (const it of hit) it.close({ reason, restoreFocus: (onControl || passed) ? false : undefined, event: e });
}, true);

/** Closes the topmost open overlay (or topmost in a given group). Returns true if one closed. */
export function closeTopOverlay(group = null) {
  prune();
  for (let i = stack.length - 1; i >= 0; i--) {
    const it = stack[i];
    if (group && it.group !== group) continue;
    it.close({ reason: 'escape', restoreFocus: true });
    return true;
  }
  return false;
}

/** Whether any overlay (or any in a given group) is currently open. */
export function overlayOpen(group = null) {
  prune();
  return group ? stack.some((it) => it.group === group) : stack.length > 0;
}

/** What lies over the page now: everything registered and open, save what only keeps it company (`lies: false`). */
export function liesOver() {
  prune();
  return stack.filter((it) => it.lies).map((it) => it.el);
}

/** Registers a calm overlay with the shared Escape stack, mutual exclusion, outside-press rule and focus return. */
export function registerOverlay({
  el,
  group = 'panel',
  coexist = false,
  lies = true,
  dismissOutside = true,
  swallowPress = true,
  trigger = null,
  ignoreOutside = null,
  onClose = null,
  restoreFocus: defaultRestore = true,
  handleFocus = true,
  pageFocus = null,
  isOpen = null,
} = {}) {
  const entry = {
    el,
    group,
    coexist,
    lies,
    dismissOutside,
    swallowPress,
    trigger,
    ignoreOutside,
    onClose,
    defaultRestore,
    handleFocus,
    pageFocus,
    isOpen,
    cameFrom: null,
    close(opts = {}) { return api.close(opts); },
  };

  const api = {
    open({ from = null, trigger: nextTrigger, pageFocus: nextPageFocus } = {}) {
      clearGhosts();
      prune();
      if (nextTrigger !== undefined) entry.trigger = nextTrigger;
      if (nextPageFocus !== undefined) entry.pageFocus = nextPageFocus;
      const active = document.activeElement;
      entry.cameFrom = from || entry.trigger || (active && !el?.contains?.(active) ? active : null);
      // One panel at a time unless both were meant to coexist.
      const toClose = stack.filter((other) => {
        if (other === entry) return false;
        if (other.el?.contains?.(el) || el?.contains?.(other.el)) return false;
        if (other.group === 'menu' && group !== 'menu') return true;
        return !canCoexist(entry, other) && other.group === group;
      });
      for (const other of toClose) {
        other.close({ reason: 'replace', restoreFocus: false, immediate: other.group === 'menu' && group === 'menu' });
      }
      const idx = stack.indexOf(entry);
      if (idx >= 0) stack.splice(idx, 1);
      stack.push(entry);
      window.dispatchEvent(new CustomEvent('alexandria:rail-corner'));
    },
    close({ reason = 'program', restoreFocus: wantFocus, immediate = false, event = null } = {}) {
      const idx = stack.indexOf(entry);
      if (idx < 0) return false;
      stack.splice(idx, 1);
      const hadFocus = Boolean(el?.contains?.(document.activeElement));
      const shouldFocus = wantFocus !== undefined
        ? Boolean(wantFocus)
        : Boolean(entry.defaultRestore && (reason === 'escape' || reason === 'close-button' || reason === 'toggle' || (reason === 'outside-page' && hadFocus)));
      const cameFrom = entry.cameFrom;
      entry.cameFrom = null;
      entry.onClose?.({ reason, restoreFocus: shouldFocus, cameFrom, immediate, event });
      if (shouldFocus && entry.handleFocus) {
        const now = document.activeElement;
        if (!now || now === document.body || el?.contains?.(now)) {
          restoreFocus(cameFrom, { pageFocus: entry.pageFocus });
        }
      }
      window.dispatchEvent(new CustomEvent('alexandria:rail-corner'));
      return true;
    },
    isOpen() {
      return stack.includes(entry);
    },
    destroy() {
      const idx = stack.indexOf(entry);
      if (idx >= 0) { stack.splice(idx, 1); window.dispatchEvent(new CustomEvent('alexandria:rail-corner')); }
    },
  };
  return api;
}

/* A text box you come back to keeps your place in it. A page has one selection only, so once it has gone elsewhere (Search, a
   button) the browser gives a box its caret back at the start. Fields of a form keep their own. */
const places = new WeakMap();
let pressed = false;
function standing(el) {
  if (!el?.isContentEditable) return;
  const s = getSelection();
  if (s.rangeCount && el.contains(s.anchorNode) && el.contains(s.focusNode)) places.set(el, { at: [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset], words: el.textContent });
}
// Where the browser itself puts the caret of a box that is given the focus.
function atStart(el, s) {
  if (!s.anchorNode || !el.contains(s.anchorNode)) return true;
  if (!s.isCollapsed) return false;
  const r = document.createRange();
  r.setStart(el, 0); r.setEnd(s.anchorNode, s.anchorOffset);
  return !r.toString();
}
function comeBack(e) {
  const el = e.target, was = el?.isContentEditable && !pressed && places.get(el), s = was && getSelection();
  if (!was || was.words !== el.textContent) return;   // a press puts the caret where it is; other words have no old place
  const [a, i, f, j] = was.at;
  if (!el.contains(a) || !el.contains(f) || !atStart(el, s)) return;   // a caret put anywhere else was put there on purpose
  s.setBaseAndExtent(a, Math.min(i, a.length ?? a.childNodes.length), f, Math.min(j, f.length ?? f.childNodes.length));
}
if (typeof addEventListener === 'function') {
  // On each key, press and letter too: selectionchange comes a little later, and by then the box may already have been left.
  for (const what of ['selectionchange', 'input', 'keydown']) addEventListener(what, () => standing(document.activeElement), true);
  addEventListener('focusin', comeBack, true);
  addEventListener('pointerdown', () => { standing(document.activeElement); pressed = true; }, true);
  for (const what of ['pointerup', 'pointercancel']) addEventListener(what, () => { pressed = false; }, true);
  addEventListener('blur', () => { pressed = false; });
}
