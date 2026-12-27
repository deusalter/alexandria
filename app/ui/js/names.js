// The name of what the pointer rests on, or what the keys have come to: one quiet label in the theme, where the system
// drew a small white one. `title` stays in the HTML. While the pointer is over its element it is only lent, so that the
// system has nothing to draw, and it is given back when the pointer leaves.
export const WAIT = 500;

const lent = new Map(); // element → { text, added, watch }
let label = null, timer = 0;
let over = null; // what the pointer is over, with a name
let from = null; // what the label is for, waiting or shown
let at = { x: 0, y: 0 }; // where the pointer is, in this window
let walked = false; // the keys last moved the focus, as Tab and the arrows do
let left = null; // watches for what the label names to leave the page

const titled = (el) => lent.has(el) || el.hasAttribute('title');
const textOf = (el) => (lent.get(el)?.text ?? el.getAttribute('title') ?? '').trim();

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

function lend(el) {
  if (lent.has(el)) return;
  const record = { text: el.getAttribute('title'), added: null, watch: null };
  lent.set(el, record);
  record.added = say(el, record.text.trim());
  el.removeAttribute('title');
  // The app may set the title again while the pointer is still there: the newest is the one that is kept.
  record.watch = new MutationObserver(() => {
    if (!el.hasAttribute('title')) return;
    record.text = el.getAttribute('title');
    el.removeAttribute('title');
    if (record.added) el.setAttribute(record.added, record.text.trim());
    if (from === el && label?.matches(':popover-open')) label.textContent = record.text.trim();
  });
  record.watch.observe(el, { attributes: true, attributeFilter: ['title'] });
}

function giveBack(el) {
  const record = lent.get(el);
  if (!record) return;
  record.watch.disconnect();
  lent.delete(el);
  if (record.added) el.removeAttribute(record.added);
  if (!el.hasAttribute('title')) el.setAttribute('title', record.text);
}

function hush() {
  clearTimeout(timer);
  left?.disconnect();
  left = null;
  from = null;
  if (label?.matches(':popover-open')) label.hidePopover();
}

/** `frame` is the frame the element is drawn in, when it is in one. */
function show(el, frame, byKeys) {
  if (!el.isConnected || !textOf(el)) return;
  if (!label) {
    label = document.createElement('div');
    label.className = 'name-said';
    label.popover = 'manual'; // in the top layer, over a question or a menu that is open
    label.setAttribute('aria-hidden', 'true');
    document.body.append(label);
  }
  label.textContent = textOf(el);
  label.style.left = label.style.top = '0px';
  label.showPopover();
  const w = label.offsetWidth, ht = label.offsetHeight;
  let x = at.x, y = at.y + 20, above = at.y - ht - 8;
  if (byKeys) {
    const r = el.getBoundingClientRect(), f = frame?.getBoundingClientRect();
    x = (f?.left || 0) + r.left + r.width / 2 - w / 2;
    y = (f?.top || 0) + r.bottom + 6;
    above = (f?.top || 0) + r.top - ht - 6;
  }
  label.style.left = `${Math.round(Math.max(4, Math.min(x, innerWidth - w - 4)))}px`;
  label.style.top = `${Math.round(Math.max(4, y + ht > innerHeight - 4 ? above : y))}px`;
  left = new MutationObserver(() => { if (!el.isConnected) hush(); });
  left.observe(el.ownerDocument.documentElement, { childList: true, subtree: true });
}

function wait(el, frame, byKeys) {
  hush();
  from = el;
  timer = setTimeout(() => show(el, frame, byKeys), WAIT);
}

function away() {
  for (const el of [...lent.keys()]) giveBack(el);
  over = null;
  hush();
}

/** Hears one document: the app's, or a graph's in its frame. */
export function watchNames(doc, frame = null) {
  const win = doc.defaultView;
  const place = (e) => {
    const f = frame?.getBoundingClientRect();
    at = { x: e.clientX + (f?.left || 0), y: e.clientY + (f?.top || 0) };
  };
  const point = (e) => {
    if (e.pointerType === 'touch') return;
    place(e);
    const names = chain(e.target);
    for (const el of [...lent.keys()]) if (!names.includes(el) && el.ownerDocument === doc) giveBack(el);
    names.forEach(lend);
    const el = names[0] || null;
    if (el === over) return;
    over = el;
    if (el) wait(el, frame, false);
    else hush();
  };
  doc.addEventListener('pointerover', point, true);
  win.addEventListener('mouseover', point); // after the element's own listeners, which may only now have named it
  doc.addEventListener('pointermove', place, { capture: true, passive: true });
  doc.addEventListener('pointerout', (e) => { if (!e.relatedTarget) away(); }, true);
  doc.addEventListener('pointerdown', () => { walked = false; hush(); }, true);
  doc.addEventListener('keydown', (e) => { walked = e.key === 'Tab' || e.key.startsWith('Arrow'); hush(); }, true);
  doc.addEventListener('wheel', hush, { capture: true, passive: true });
  doc.addEventListener('scroll', hush, { capture: true, passive: true });
  win.addEventListener('blur', hush);
  // Under the keys nothing is lent: the system draws no name for them.
  doc.addEventListener('focusin', (e) => { if (walked && e.target.matches?.(':focus-visible') && titled(e.target)) wait(e.target, frame, true); }, true);
  doc.addEventListener('focusout', (e) => { if (from === e.target) hush(); }, true);
}

watchNames(document);
