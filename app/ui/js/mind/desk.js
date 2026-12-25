/* Your desk as an agent set it (desk.set): the chapter you are writing, and beside it the leaves you need for it. It is
   put there after the place has drawn itself, like a path (path.js), so that no place has to know of it. A leaf of a
   book opens its book beside the draft, and gives its words to it as a quotation. hand.js calls it after every drawing. */
import { A, agentName } from '../archive.js';
import { h, md } from '../dom.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { keepSettled, leaf, readFor, settleLeaf, wholeOf } from './join.js';
import { chapterFor, passageOf, workOf } from './things.js';

const LEAST = 210; // the height at which a leaf can be read without being the open one
const units = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
const whole = id => String(id || '').split('/')[0];

/** Whether the page you are on is the one the desk was set for: any chapter of that manuscript, or that chapter of a book. */
export const atDesk = p => {
  const { surface, arg } = state.route;
  return surface === 'studio' ? !!arg && whole(arg) === whole(p.chapter) : surface === 'reader' && arg === p.chapter;
};

let desk = null; // { el, key }: the one that lies there, kept while the page around it is drawn again

/** What the open manuscript can do for a leaf (places/studio.js): read its book beside the draft, quote it, take the caret back. */
const draft = () => state.place?.desk || null;

/** A new desk is seen at once: the book that stood open beside that draft gives way to it, and stands there again when the
    desk is stepped back (yes). Says whether there was one. */
export function book(p, yes) {
  const id = whole(p.chapter),
    key = 'beside.' + id;
  if (A.typeOf(id) !== 'manuscript' || store.get(key, false) === yes) return false;
  if (!(atDesk(p) && draft()?.stand(yes, true))) store.set(key, yes);
  return true;
}

/** Lays the desk, or clears it. */
export function lay(laid) {
  const main = document.getElementById('main'),
    on = !!laid && atDesk(laid),
    key = on && JSON.stringify([laid.by, laid.chapter, laid.beside, state.route.surface]);
  document.body.classList.toggle('on-desk', on);
  if (desk && desk.key !== key) {
    desk.el.remove();
    desk = null;
  }
  if (!on) return;
  if (!desk) desk = { el: make(laid), key };
  if (desk.el.parentElement !== main) main.append(desk.el);
  desk.el.settle();
}

function make({ chapter, beside, by }) {
  const writing = state.route.surface === 'studio',
    here = wholeOf(chapter);
  const pile = h('div', { class: 'dk-pile' });
  const el = h(
    'aside',
    { class: 'dk mind mk-agent even', 'data-agent': by, 'aria-label': 'On your desk' },
    h('p', { class: 'dk-by mk-name' }, agentName(by)),
    pile,
  );
  let leaves = [],
    open = 0;
  const short = l => l.words.offsetHeight > l.view.clientHeight;
  // An open leaf shows every word an agent chose: set a little smaller where it is small, and then as tall as they need.
  const fit = l => {
    const on = l.classList.contains('on');
    l.style.minHeight = '';
    settleLeaf(l, 0.4, on ? 0.76 : 1);
    if (!on || !short(l)) return;
    l.style.minHeight = `${l.offsetHeight - l.view.clientHeight + l.words.offsetHeight + 2}px`;
    settleLeaf(l, 0.4, 0.76);
  };
  const show = all => {
    leaves.forEach((l, i) => l.classList.toggle('on', all || i === open));
    leaves.forEach(fit);
    if (all) leaves.forEach(fit); // one that grew took its room from the others
  };
  // All of them are open where each has room for its words, and otherwise one.
  const settle = () => {
    const row = getComputedStyle(pile).flexDirection === 'row',
      room = pile.clientHeight / leaves.length >= LEAST * units();
    pile.classList.add('still');
    show(row || room);
    if (!row && room && leaves.length > 1 && pile.scrollHeight > pile.clientHeight + 1) show(false);
    pile.classList.remove('still');
  };
  const sizes = new ResizeObserver(changed => changed.forEach(c => c.target.isConnected && fit(c.target))); // while one opens and another closes
  const raise = i => {
    if (i === open || !leaves[i]) return;
    open = i;
    if (!leaves.every(l => l.classList.contains('on'))) show(false);
  };
  const draw = () => {
    const held = leaves.findIndex(l => l.contains(document.activeElement));
    leaves = beside.map((ref, i) => {
      const p = passageOf({ ref }),
        l = leaf(p, 'r'),
        head = l.querySelector('a.lf-head'),
        text = chapterFor(p.ref),
        work = text && workOf(p.ref);
      l.classList.toggle('near', !!here && wholeOf(p.ref) === here && !!l.querySelector('.lf-chapter').textContent); // of what you are in: it goes by its chapter
      if (p.note) l.append(h('p', { class: 'ga-note mk-you', html: md(p.note) }));
      if (writing && work?.id && !p.yours) {
        const place = { text, block: p.ref === text ? null : p.ref, start: p.start, end: p.end };
        head?.addEventListener('click', e => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
          e.preventDefault();
          draft()?.readAt(work.id, place);
        });
        const quote = () => draft()?.quote({ text: p.quote, work, textId: text, block: place.block, start: p.start, end: p.end });
        l.append(h('div', { class: 'dk-acts' }, h('button', { type: 'button', class: 'mbt', onclick: quote }, 'Quote')));
      }
      l.addEventListener('focusin', () => raise(i));
      l.addEventListener('click', () => raise(i));
      l.dataset.id = ref;
      return l;
    });
    sizes.disconnect();
    pile.replaceChildren(...leaves);
    settle();
    leaves.forEach(l => sizes.observe(l));
    leaves[held]?.querySelector('a, button')?.focus({ preventScroll: true });
  };
  // Along the leaves, down a pile taller than its place, and back to the writing.
  el.addEventListener('keydown', e => {
    const way = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key],
      at = leaves.findIndex(l => l.contains(document.activeElement));
    if (way && at >= 0) leaves[at + way]?.querySelector('a, button')?.focus();
    else if (/^Page(Up|Down)$/.test(e.key) && pile.scrollHeight > pile.clientHeight + 1)
      pile.scrollTop += (e.key === 'PageDown' ? 0.85 : -0.85) * pile.clientHeight;
    else if (e.key === 'Escape' && writing) draft()?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  queueMicrotask(() => {
    draw();
    keepSettled(pile, settle);
    readFor(beside.map(ref => ({ ref: chapterFor(ref) || ref }))).then(came => came && desk?.el === el && draw());
  });
  return Object.assign(el, { settle });
}
