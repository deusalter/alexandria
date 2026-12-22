/* Your desk as an agent set it (desk.set): the chapter you are writing, and beside it the leaves you need for it. It is
   put there after the place has drawn itself, like a path (path.js), so that no place has to know of it. A leaf of a
   book opens its book beside the draft, and gives its words to it as a quotation. hand.js calls it after every drawing. */
import { agentName, chapterOf } from '../archive.js';
import { h, md } from '../dom.js';
import { state } from '../state.js';
import { keepSettled, leaf, readFor, settleLeaf } from './join.js';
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

function make({ beside, by }) {
  const writing = state.route.surface === 'studio';
  const pile = h('div', { class: 'dk-pile' });
  const el = h(
    'aside',
    { class: 'dk mind mk-agent even', 'data-agent': by, 'aria-label': 'On your desk' },
    h('p', { class: 'dk-by mk-name' }, agentName(by)),
    pile,
  );
  let leaves = [],
    open = 0;
  const fit = l => settleLeaf(l, 0.4, l.classList.contains('on') ? 0.76 : 1);
  const settle = () => {
    const all = pile.clientHeight / leaves.length >= LEAST * units() || getComputedStyle(pile).flexDirection === 'row';
    leaves.forEach((l, i) => l.classList.toggle('on', all || i === open));
    leaves.forEach(fit);
  };
  const sizes = new ResizeObserver(changed => changed.forEach(c => c.target.isConnected && fit(c.target))); // while one opens and another closes
  const raise = i => {
    if (i === open || !leaves[i]) return;
    open = i;
    settle();
  };
  const draw = () => {
    const held = leaves.findIndex(l => l.contains(document.activeElement));
    leaves = beside.map((ref, i) => {
      const p = passageOf({ ref }),
        l = leaf(p, 'r'),
        head = l.querySelector('a.lf-head'),
        work = chapterOf(p.ref) && workOf(p.ref);
      if (p.note) l.append(h('p', { class: 'ga-note mk-you', html: md(p.note) }));
      if (writing && work?.id && !p.yours) {
        const place = { text: chapterOf(p.ref), block: p.ref, start: p.start, end: p.end };
        head?.addEventListener('click', e => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
          e.preventDefault();
          draft()?.readAt(work.id, place);
        });
        const quote = () => draft()?.quote({ text: p.quote, work, textId: place.text, block: p.ref, start: p.start, end: p.end });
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
  // Along the leaves, and back to the writing.
  el.addEventListener('keydown', e => {
    const way = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key],
      at = leaves.findIndex(l => l.contains(document.activeElement));
    if (way && at >= 0) leaves[at + way]?.querySelector('a, button')?.focus();
    else if (e.key === 'Escape' && writing) draft()?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  queueMicrotask(() => {
    draw();
    keepSettled(pile, settle);
    readFor(beside.map(ref => ({ ref: chapterFor(ref) || ref }))).then(came => came && el.isConnected && draw());
  });
  return Object.assign(el, { settle });
}
