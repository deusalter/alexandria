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
    if (it.ignoreOutside?.(e.target)) continue;
    hit.push(it);
  }
  if (!hit.length) return;
  const onControl = isRealControl(e.target);
  if (!onControl && e.button === 0) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    armSwallow();
  }
  const reason = onControl ? 'outside-control' : 'outside-page';
  for (const it of hit) it.close({ reason, restoreFocus: onControl ? false : undefined });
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

/** Registers a calm overlay with the shared Escape stack, mutual exclusion, outside-press rule and focus return. */
export function registerOverlay({
  el,
  group = 'panel',
  coexist = false,
  dismissOutside = true,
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
    dismissOutside,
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
    },
    close({ reason = 'program', restoreFocus: wantFocus, immediate = false } = {}) {
      const idx = stack.indexOf(entry);
      if (idx < 0) return false;
      stack.splice(idx, 1);
      const hadFocus = Boolean(el?.contains?.(document.activeElement));
      const shouldFocus = wantFocus !== undefined
        ? Boolean(wantFocus)
        : Boolean(entry.defaultRestore && (reason === 'escape' || reason === 'close-button' || reason === 'toggle' || (reason === 'outside-page' && hadFocus)));
      const cameFrom = entry.cameFrom;
      entry.cameFrom = null;
      entry.onClose?.({ reason, restoreFocus: shouldFocus, cameFrom, immediate });
      if (shouldFocus && entry.handleFocus) {
        const now = document.activeElement;
        if (!now || now === document.body || el?.contains?.(now)) {
          restoreFocus(cameFrom, { pageFocus: entry.pageFocus });
        }
      }
      return true;
    },
    isOpen() {
      return stack.includes(entry);
    },
    destroy() {
      const idx = stack.indexOf(entry);
      if (idx >= 0) stack.splice(idx, 1);
    },
  };
  return api;
}
