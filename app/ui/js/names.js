// The name of what the pointer rests on, or what the keys have come to: one quiet label in the theme, where the system
// drew a small white one. `title` stays in the HTML. While the pointer is over its element it is only lent, so that the
// system has nothing to draw, and it is given back when the pointer leaves.
import { on } from './bus.js';

export const WAIT = 500;
export const RAIL_WAIT = 700;
const MOVE_PX = 4;

const lent = new Map(); // element → { text, added, watch }
let label = null, timer = 0;
let owed = null; // { el, frame, byKeys, box, since }: what a label is waited for or shown for
let over = null; // what the pointer is over, with a name
let at = { x: 0, y: 0 }; // where the pointer is, in this window
let lastX = NaN, lastY = NaN, lastMoveTime = 0; // last genuine pointer movement, to spot synthetic pointerover under a still hand
let quietAt = null; // where the pointer stood when a press or key hushed tips; synthetic pointerover there stays quiet until it moves
let walked = false; // the keys last moved the focus, as Tab and the arrows do

const titled = (el) => lent.has(el) || el.hasAttribute('title');
const textOf = (el) => (lent.get(el)?.text ?? el.getAttribute('title') ?? '').trim();
const inLeftRail = (el) => Boolean(
  el?.ownerDocument === document
  && document.documentElement.dataset.nav === 'left'
  && (el.closest?.('#head')
    || (el.closest?.('#rail-corner')
      && (document.documentElement.dataset.railFolded !== 'true' || document.documentElement.dataset.railPeek === 'true')))
);
const listColumn = (el) => {
  if (el?.ownerDocument !== document) return null;
  if (inLeftRail(el)) return document.getElementById('head');
  return el.closest?.('.nt-col') || null;
};
const isRailNameRow = (el) => Boolean(
  el?.matches?.('.rail-resume, :is(#rail-here, .nt-col) :is(.rh-item, .rh-ch, .rh-title, .rh-title-link, .pp-row, .nc-note, .nc-dir, .nc-here, .nc-crumb, .nc-hit, .nc-recent a, .rh-link)')
);
function isTruncated(el) {
  const candidates = el.matches('.rail-resume')
    ? [el.firstElementChild || el]
    : [el, ...el.querySelectorAll('span, b, a')];
  for (const node of candidates) {
    if (!node || node.offsetParent === null) continue;
    const cs = getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if ((cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.textOverflow === 'ellipsis') && node.scrollWidth > node.clientWidth + 1) return true;
    const clamped = cs.webkitLineClamp && cs.webkitLineClamp !== 'none';
    if (clamped) {
      const lh = parseFloat(cs.lineHeight) || 16;
      if (node.scrollHeight > node.clientHeight + Math.max(3, lh * 0.25)) return true;
    } else if ((cs.overflowY === 'hidden' || cs.overflowY === 'clip') && node.scrollHeight > node.clientHeight + 2) {
      return true;
    }
  }
  return false;
}
const suppressedInRail = (el) => Boolean(listColumn(el)) && isRailNameRow(el) && !isTruncated(el);

function chain(node) {
  const out = [];
  for (let el = node?.nodeType === 1 ? node : node?.parentElement; el; el = el.parentElement) if (titled(el)) out.push(el);
  return out;
}

/** What a reader for the blind would lose with the title gone is said in another attribute meanwhile. */
function say(el, text) {
  if (!text) return null;
  const words = el.textContent.trim();
  const named = el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.labels?.length || words || el.querySelector('img[alt]:not([alt=""])');
  const as = !named ? 'aria-label' : text !== words && text !== el.getAttribute('aria-label') && !el.hasAttribute('aria-description') ? 'aria-description' : null;
  if (as) el.setAttribute(as, text);
  return as;
}

/** What the app has written meanwhile: a newer title is kept in the title's place, and a name it gave is its own. */
function hear(el, record, changes) {
  for (const change of changes) if (change.attributeName === record.added) record.added = null;
  if (!el.hasAttribute('title')) return;
  record.text = el.getAttribute('title');
  el.removeAttribute('title');
  const text = record.text.trim();
  if (!record.added) record.added = say(el, text);
  else if (text) el.setAttribute(record.added, text);
  else {
    el.removeAttribute(record.added);
    record.added = null;
  }
  record.watch.takeRecords(); // what was just written is ours
}

function lend(el) {
  if (lent.has(el)) return;
  const record = { text: el.getAttribute('title'), added: null, watch: null };
  lent.set(el, record);
  record.added = say(el, record.text.trim());
  el.removeAttribute('title');
  // The app may set the title again while the pointer is still there.
  record.watch = new MutationObserver((changes) => {
    hear(el, record, changes);
    if (owed?.el === el) look();
  });
  record.watch.observe(el, { attributes: true, attributeFilter: ['title', 'aria-label', 'aria-description'] });
}

function giveBack(el) {
  const record = lent.get(el);
  if (!record) return;
  hear(el, record, record.watch.takeRecords());
  record.watch.disconnect();
  lent.delete(el);
  if (record.added) el.removeAttribute(record.added);
  if (!el.hasAttribute('title')) el.setAttribute('title', record.text);
}

const shown = () => !!label?.matches(':popover-open');
const putAway = () => { if (shown()) label.hidePopover(); };
/** Where the thing stands in this window. */
function boxOf(el, frame) {
  const r = el.getBoundingClientRect(), f = frame?.getBoundingClientRect();
  return [r.left + (f?.left || 0), r.top + (f?.top || 0), r.width, r.height];
}

const ACTIVE_MS = 3000;
const SLOW_MS = 15000;

function pruneLent() {
  for (const el of [...lent.keys()]) if (!el.isConnected) giveBack(el);
  if (over && !over.isConnected) over = null;
}

function hush() {
  clearTimeout(timer);
  timer = 0;
  owed = null;
  putAway();
  pruneLent();
}

/** Silences pointer tips at the current spot until the pointer has really moved. */
function quiet() {
  quietAt = { x: at.x, y: at.y };
  over = null;
  hush();
}

/** `frame` is the frame the element is drawn in, when it is in one. */
function show() {
  const { el, frame, byKeys } = owed;
  if (!label) {
    label = document.createElement('div');
    label.className = 'name-said';
    label.popover = 'manual'; // in the top layer, over a question or a menu that is open
    label.setAttribute('aria-hidden', 'true');
    document.body.append(label);
  }
  putAway();
  const col = listColumn(el);
  const rail = Boolean(col);
  label.classList.toggle('is-rail', rail);
  label.textContent = textOf(el);
  label.style.left = label.style.top = '0px';
  label.style.maxWidth = '';
  label.showPopover();
  if (rail) {
    const cr = col.getBoundingClientRect();
    const [left, top, , height] = boxOf(el, frame);
    const roomRight = innerWidth - cr.right - 12;
    if (roomRight >= 160) {
      label.style.maxWidth = `min(calc(760 * var(--u)), ${Math.floor(roomRight)}px)`;
      const ht = label.offsetHeight;
      const x = cr.right + 8;
      const y = Math.max(4, Math.min(top + (height - ht) / 2, innerHeight - ht - 4));
      label.style.left = `${Math.round(x)}px`;
      label.style.top = `${Math.round(y)}px`;
      return;
    }
    const w = label.offsetWidth, ht = label.offsetHeight;
    const x = Math.max(4, Math.min(left, innerWidth - w - 4));
    const below = top + height + 6;
    const above = top - ht - 6;
    const y = below + ht <= innerHeight - 4 ? below : Math.max(4, above);
    label.style.left = `${Math.round(x)}px`;
    label.style.top = `${Math.round(y)}px`;
    return;
  }
  const w = label.offsetWidth, ht = label.offsetHeight;
  const [left, top, width, height] = boxOf(el, frame);
  // At the foot of the window it stands above the whole sign, not above the pointer: there it would lie on the words beside it.
  let x = at.x, y = at.y + 20, above = Math.min(at.y - ht - 8, height <= 64 ? top - ht - 6 : Infinity);
  if (byKeys) {
    x = left + width / 2 - w / 2;
    y = top + height + 6;
    above = top - ht - 6;
  }
  label.style.left = `${Math.round(Math.max(4, Math.min(x, innerWidth - w - 4)))}px`;
  label.style.top = `${Math.round(Math.max(4, y + ht > innerHeight - 4 ? above : y))}px`;
}

/** Whether any of it is there to be seen: not scrolled out of its list or out of the window, and not under something else. */
function seen(el) {
  const r = el.getClientRects()[0];
  if (!r) return false;
  const xs = [r.left + r.width / 2, r.left + 2, r.right - 2], ys = [r.top + r.height / 2, r.top + 2, r.bottom - 2];
  return xs.some((x) => ys.some((y) => el.contains(el.ownerDocument.elementFromPoint(x, y))));
}

/** Whether the control itself is actually visible (not hidden, faded away, inert, or covered). */
function visible(el) {
  if (!el?.isConnected) return false;
  if (el.closest?.('[inert]')) return false;
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
    return false;
  }
  const cs = el.ownerDocument.defaultView?.getComputedStyle(el);
  if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01)) return false;
  return seen(el);
}

/** Whether the pointer still sits directly over `el` (not covered, slid away, or outside the window). */
function underPointer(el, frame) {
  const doc = el?.ownerDocument;
  if (!doc || !el.isConnected) return false;
  if (frame && !frame.contains(document.elementFromPoint(at.x, at.y))) return false;
  const f = frame?.getBoundingClientRect();
  const px = at.x - (f?.left || 0), py = at.y - (f?.top || 0);
  const vw = doc.defaultView?.innerWidth || 0, vh = doc.defaultView?.innerHeight || 0;
  if (px < 0 || py < 0 || px > vw || py > vh) return false;
  const hit = doc.elementFromPoint(px, py);
  return Boolean(hit && el.contains(hit));
}

function scheduleLook() {
  clearTimeout(timer);
  timer = 0;
  if (!owed || document.hidden) return;
  const age = performance.now() - (shown() ? (owed.shownAt || owed.since) : owed.since);
  timer = setTimeout(look, age < ACTIVE_MS ? 50 : age < SLOW_MS ? 250 : 1000);
}

/** Checked while a label is owed: pointer tips go when the control moves, hides, or leaves the pointer, until it really moves. */
function look() {
  timer = 0;
  if (!owed) return;
  const { el, frame, byKeys } = owed;
  if (!el.isConnected || (frame && !frame.isConnected)) return byKeys ? hush() : quiet();
  const box = boxOf(el, frame);
  if (box.some((v, i) => Math.abs(v - owed.box[i]) > 1)) {
    if (!byKeys) return quiet();
    owed.box = box;
    owed.since = performance.now();
    owed.shownAt = 0;
    putAway();
    return scheduleLook();
  }
  const hidden = !box[2] || !box[3] || !visible(el) || (frame && !visible(frame));
  if (hidden || (!byKeys && !underPointer(el, frame))) {
    if (!byKeys) return quiet();
    if (shown()) {
      owed.since = performance.now();
      owed.shownAt = 0;
    }
    putAway();
    return scheduleLook();
  }
  if (!textOf(el) || suppressedInRail(el)) {
    if (shown()) {
      owed.since = performance.now();
      owed.shownAt = 0;
    }
    putAway();
    return scheduleLook();
  }
  const waitMs = listColumn(el) ? RAIL_WAIT : WAIT;
  if (shown()) {
    if (label.textContent !== textOf(el)) {
      show();
      owed.shownAt = performance.now();
    }
  } else if (performance.now() - owed.since >= waitMs) {
    show();
    owed.shownAt = performance.now();
  }
  scheduleLook();
}

function wait(el, frame, byKeys) {
  hush();
  if (suppressedInRail(el)) return;
  owed = { el, frame, byKeys, box: boxOf(el, frame), since: performance.now(), shownAt: 0 };
  scheduleLook();
}

function away() {
  for (const el of [...lent.keys()]) giveBack(el);
  over = null;
  quietAt = null;
  lastX = NaN;
  lastY = NaN;
  lastMoveTime = 0;
  hush();
}

/** Hears one document: the app's, or a graph's in its frame. */
export function watchNames(doc, frame = null) {
  const win = doc.defaultView;
  const place = (e) => {
    const f = frame?.getBoundingClientRect();
    const nx = e.clientX + (f?.left || 0), ny = e.clientY + (f?.top || 0);
    const stepped = !Number.isFinite(lastX) || Math.hypot(nx - lastX, ny - lastY) > 0.5;
    if (stepped) {
      lastX = nx;
      lastY = ny;
      lastMoveTime = performance.now();
    }
    at = { x: nx, y: ny };
    if (quietAt && Math.hypot(at.x - quietAt.x, at.y - quietAt.y) > MOVE_PX) quietAt = null;
    return stepped;
  };
  const point = (e) => {
    if (e.pointerType === 'touch') return;
    const stepped = place(e);
    const names = chain(e.target);
    for (const el of [...lent.keys()]) if (!names.includes(el) && el.ownerDocument === doc) giveBack(el);
    names.forEach(lend);
    const el = names[0] || null;
    if (quietAt) {
      if (!el) over = null;
      return;
    }
    if (el === over) return;
    const moving = stepped || performance.now() - lastMoveTime < 80;
    if (over && !moving && !(el && over.contains(el))) return quiet();
    over = el;
    if (el) wait(el, frame, false);
    else hush();
  };
  const onMove = (e) => {
    if (e.pointerType === 'touch') return;
    const wasQuiet = Boolean(quietAt);
    place(e);
    if (wasQuiet && !quietAt) point(e);
    else if (owed && !owed.byKeys && !underPointer(owed.el, owed.frame)) point(e);
  };
  const onRoute = () => { walked = false; quiet(); };
  doc.addEventListener('pointerover', point, true);
  win.addEventListener('mouseover', point); // after the element's own listeners, which may only now have named it
  doc.addEventListener('pointermove', onMove, { capture: true, passive: true });
  doc.addEventListener('pointerout', (e) => { if (!e.relatedTarget) away(); }, true);
  doc.documentElement?.addEventListener('pointerleave', away);
  doc.addEventListener('mouseleave', away);
  doc.addEventListener('pointerdown', (e) => { place(e); walked = false; quiet(); }, true);
  doc.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') return;
    place(e);
    if (quietAt) quietAt = { x: at.x, y: at.y };
  }, true);
  doc.addEventListener('click', (e) => {
    if (e.detail || e.clientX || e.clientY) place(e);
    walked = false;
    quiet();
  }, true);
  doc.addEventListener('keydown', (e) => { walked = e.key === 'Tab' || e.key.startsWith('Arrow'); quiet(); }, true);
  doc.addEventListener('scroll', look, { capture: true, passive: true }); // at once, not at the next look
  win.addEventListener('resize', () => { if (owed) look(); });
  win.addEventListener('hashchange', onRoute);
  win.addEventListener('popstate', onRoute);
  win.addEventListener('blur', quiet);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) away(); });
  // Under the keys nothing is lent: the system draws no name for them.
  doc.addEventListener('focusin', (e) => { if (walked && e.target.matches?.(':focus-visible') && titled(e.target)) wait(e.target, frame, true); }, true);
  doc.addEventListener('focusout', (e) => { if (owed?.el === e.target) hush(); }, true);
}

on('route', () => { walked = false; quiet(); });
watchNames(document);
