/* The one menu: a short list at the button that opened it, the same by hand and by key in every place.
   Its look is in css/pieces.css. */
import { emit, on } from './bus.js';
import { h } from './dom.js';
import { headSpace } from './head-space.js';
import { calm, leaveAndRemove, registerOverlay, setOrigin } from './overlay.js';
import { state } from './state.js';

const hashNow = () => (typeof location === 'object' ? String(location.hash || '') : '');
const queryOf = hash => { const i = hash.indexOf('?'); return i >= 0 ? hash.slice(i + 1) : ''; };
/** Which Studio manuscript is open for writing at an address, or null for any other place
    (including Studio dashboards, project list, and folders). */
function studioWritingOf(hash) {
  const parts = hash.replace(/^#/, '').split('?')[0].split('/');
  if (parts[0] !== 'studio') return null;
  const [, id, tail] = parts;
  if (!id || id === 'projects' || id === 'folder' || tail === 'home' || tail === 'table' || tail === 'letters') return null;
  return id;
}

let open = null; // { el, button, reg, prevFocus }
let leaving = null; // finish handle for a menu still fading out
export const menuOpen = () => !!open;

function tookFocus(el, menuEl) {
  const cur = document.activeElement;
  if (!cur || cur === document.body || cur === document.documentElement || menuEl?.contains(cur)) return false;
  return !el || cur === el || el.contains(cur);
}

function restoreFocus(button, fallback, menuEl) {
  if (button?.isConnected && typeof button.focus === 'function') {
    button.focus({ preventScroll: true });
    if (tookFocus(null, menuEl)) return;
  }
  for (let el = button?.isConnected ? button.parentElement : null; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    if (typeof el.focus === 'function') {
      el.focus({ preventScroll: true });
      if (tookFocus(el, menuEl)) return;
    }
  }
  if (fallback?.isConnected && fallback !== document.body && fallback !== document.documentElement && !menuEl?.contains(fallback) && typeof fallback.focus === 'function') {
    fallback.focus({ preventScroll: true });
  }
}

function shut({ focus = true, immediate = false } = {}) {
  if (!open) return false;
  const { el, button, prevFocus } = open;
  open = null;
  button?.setAttribute('aria-expanded', 'false');
  if (focus) restoreFocus(button, prevFocus, el);
  emit('menu:shut');
  if (immediate) {
    el.remove();
  } else {
    leaving?.finish();
    let done = false;
    let next = null;
    next = leaveAndRemove(el, () => {
      done = true;
      if (next && leaving === next) leaving = null;
    });
    leaving = done ? null : next;
  }
  return true;
}

/** Closes it and says whether one was open. The focus goes back to its button, unless focus is false. */
export function closeMenu(focus = true, { immediate = false } = {}) {
  if (!open) return false;
  return open.reg.close({ reason: 'program', restoreFocus: focus, immediate });
}

// A button that says it has a menu opens it with the arrow down as well, in every place. Only on the Graph the arrows walk the drawing, also from here.
if (typeof document !== 'undefined') document.addEventListener('keydown', e => {
  const button = e.key === 'ArrowDown' && !(e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) && e.target.closest?.('button[aria-haspopup="menu"]:not(.gfoot-which, .sf-switch)'); // .sf-switch hears its own (studio/switcher.js)
  if (!button) return;
  e.preventDefault(); e.stopPropagation();
  if (!e.repeat && open?.button !== button) button.click();
}, true);

/** The arrow of a button that opens a menu, or goes 'back' or 'on'. It is drawn: not every face of the app has the letter, so it looked
    different on every computer. */
export const arrow = way => h('i', { class: 'arrow' + (way ? ' ' + way : ''), 'aria-hidden': 'true' });

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Three dots for a row or folder menu button. Drawn in SVG so no face falls back to a system font for U+22EF. */
export function dots() {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('class', 'more-dots');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('width', '14');
  s.setAttribute('height', '14');
  s.setAttribute('aria-hidden', 'true');
  for (const cx of [3, 8, 13]) {
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', '8');
    c.setAttribute('r', '1.35');
    c.setAttribute('fill', 'currentColor');
    s.append(c);
  }
  return s;
}

/** Opens a menu at a button; the same button closes it again.
    items: { label, act, on }, or null for a line between. on (true or false) makes it one of a few to choose from.
    within: the element whose inks it takes; the page's own if there is none. label: its spoken name.
    Arrows, Home, End and first letters move; Enter chooses; Esc, Tab or a press outside closes. */
export function openMenu(button, items, { within = document.body, label = button?.textContent?.trim() || 'Choose', first = false } = {}) {
  const anchored = Boolean(button && button.isConnected);
  if (anchored && open && open.button === button) { closeMenu(); return; }
  const prevFocus = open ? open.prevFocus : document.activeElement;
  closeMenu(false, { immediate: true });
  leaving?.finish();
  leaving = null;
  const el = h('div', { class: 'menu-list mind-menu even', role: 'menu', popover: 'manual', 'aria-label': label }, items.map(i => (i
    ? h('button', {
      type: 'button', tabindex: -1, class: [i.on ? 'on' : '', i.disabled ? 'is-disabled' : ''].filter(Boolean).join(' ') || null,
      role: i.on == null ? 'menuitem' : 'menuitemradio', 'aria-checked': i.on == null ? null : String(!!i.on),
      disabled: i.disabled ? true : null, 'aria-disabled': i.disabled ? 'true' : null,
      onclick: i.disabled ? null : () => { closeMenu(); i.act(); },
    }, i.label, i.note ? h('span', { class: 'menu-note' }, i.note) : null)
    : h('hr'))));
  const b = anchored ? button.getBoundingClientRect() : null, gap = 4;
  const below = b ? innerHeight - b.bottom - 2 * gap : innerHeight - 2 * gap;
  const above = b ? b.top - 2 * gap : 0;
  const guessDown = !b || items.length * 36 + 12 <= below || below >= above;
  calm(el, { from: guessDown ? 'down' : 'up', pace: 'quick' });
  const rows = [...el.querySelectorAll('button:not(:disabled)')];
  el.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) { if (!/^(Control|Alt|Meta|Shift|AltGraph)$/.test(e.key)) closeMenu(); return; } // a command: it finds the page as it was
    const at = rows.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, PageUp: 0, End: -1, PageDown: -1 }[e.key];
    const starts = r => r.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase());
    if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); return; } // it presses the row, and nothing behind it
    if (to != null) rows[(to + rows.length) % rows.length].focus();
    else if (e.key === 'Escape' || e.key === 'Tab') closeMenu();
    else if (/^[\p{L}\d]$/u.test(e.key) && rows.some(starts)) ([...rows.slice(at + 1), ...rows.slice(0, at + 1)].find(starts)).focus();
    else if (!/^([^\d]|Arrow.*)$/u.test(e.key)) return; // of the page's own keys only the numbers of the places still work, where no row begins with one
    e.preventDefault(); e.stopPropagation();
  });
  // Something else took the focus (Search, by its key): the menu does not stay on top of it.
  el.addEventListener('focusout', e => { if (open?.el === el && e.relatedTarget && e.relatedTarget !== button && !el.contains(e.relatedTarget)) closeMenu(false); });
  el.addEventListener('pointermove', e => { const r = e.target.closest('button:not(:disabled)'); if (r) r.focus({ preventScroll: true }); }); // one row lit, by hand or by key
  el.addEventListener('mousedown', e => { if (!e.target.closest('button')) e.preventDefault(); }); // its edge, a line or its scroll bar: the focus stays in the row
  within.append(el);
  if (anchored) {
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'true');
  }
  const reg = registerOverlay({
    el,
    group: 'menu',
    coexist: true,
    dismissOutside: true,
    trigger: anchored ? button : null,
    handleFocus: false,
    onClose: ({ restoreFocus, immediate }) => shut({ focus: restoreFocus, immediate }),
  });
  const openedHash = hashNow();
  open = { el, button: anchored ? button : null, reg, prevFocus, studioProject: studioWritingOf(openedHash), query: queryOf(openedHash), bx: b ? b.left : 0, by: b ? b.top : 0 };
  reg.open({ from: anchored ? button : null, trigger: anchored ? button : null });
  el.showPopover();
  // Under the button, or over it when there is more room there; from its left edge, or up to its right one where
  // the margin of the page would be crossed; always whole inside the window and clear of an open left column.
  // When opened without a live anchor button, place it centered in the free viewport area.
  const head = document.getElementById('head');
  const inHead = Boolean(anchored && head && head.contains(button));
  const hs = inHead ? { top: 0, left: 0 } : headSpace();
  const minLeft = hs.left ? Math.max(gap, hs.left + gap) : gap;
  if (hs.left) el.style.maxWidth = Math.max(160, innerWidth - minLeft - gap) + 'px';
  if (!b) {
    el.dataset.ovFrom = 'down';
    el.style.maxHeight = Math.max(innerHeight - 2 * gap - (hs.top || 0), 80) + 'px';
    const availW = Math.max(0, innerWidth - minLeft - gap);
    const left = minLeft + Math.max(0, Math.round((availW - el.offsetWidth) / 2));
    const minTop = Math.max(gap, (hs.top || 0) + gap);
    const availH = Math.max(0, innerHeight - minTop - gap);
    const top = minTop + Math.max(0, Math.round((availH - el.offsetHeight) / 2));
    el.style.left = Math.max(minLeft, Math.min(left, innerWidth - el.offsetWidth - gap)) + 'px';
    el.style.top = Math.max(minTop, Math.min(top, innerHeight - el.offsetHeight - gap)) + 'px';
  } else {
    const down = el.offsetHeight <= below || below >= above;
    el.dataset.ovFrom = down ? 'down' : 'up';
    el.style.maxHeight = Math.max(down ? below : above, 80) + 'px';
    // Let the first letters of the menu begin directly under the first letters of its button.
    const alignText = button.tagName === 'BUTTON' && b.width > 0 && rows[0];
    const shift = alignText
      ? Math.max(0, (parseFloat(getComputedStyle(rows[0]).paddingLeft) || 0) + (parseFloat(getComputedStyle(el).borderLeftWidth) || 0)
        - (parseFloat(getComputedStyle(button).paddingLeft) || 0) - (parseFloat(getComputedStyle(button).borderLeftWidth) || 0))
      : 0;
    const aligned = b.left - shift;
    const from = aligned + el.offsetWidth <= innerWidth - 32 ? aligned : b.right - el.offsetWidth;
    el.style.left = Math.max(minLeft, Math.min(from, innerWidth - el.offsetWidth - gap)) + 'px';
    el.style.top = (down ? b.bottom + gap : b.top - gap - el.offsetHeight) + 'px';
    setOrigin(el, b, { edge: down ? 'down' : 'up' });
  }
  ((!first && rows.find(r => r.classList.contains('on'))) || rows[0])?.focus();
  return el;
}

const sameStudioProject = () => {
  if (!open || !open.studioProject || !open.button?.isConnected) return false;
  const h = hashNow();
  return studioWritingOf(h) === open.studioProject && queryOf(h) === open.query;
};

// A press inside a graph's frame is not seen from here, but the window loses the focus to it.
if (typeof addEventListener === 'function') {
  addEventListener('blur', () => { if (open) closeMenu(open.el.contains(document.activeElement)); });
  addEventListener('resize', e => {
    if (!open) return;
    if (!e.isTrusted && open.button?.isConnected) {
      const r = open.button.getBoundingClientRect();
      if (Math.abs(r.left - open.bx) < 2 && Math.abs(r.top - open.by) < 2) return;
    }
    closeMenu(true, { immediate: true });
  });
  addEventListener('hashchange', () => { if (!sameStudioProject()) closeMenu(false, { immediate: true }); });
}
on('route', o => {
  if (sameStudioProject() && !state.route?.dir && o?.restore == null) return;
  closeMenu(false, { immediate: true });
});
on('theme', () => closeMenu(false, { immediate: true }));
