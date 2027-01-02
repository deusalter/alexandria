// Where one of your notes quotes this book, its name stands in the margin beside those words, and leads to it.
import { enc } from '../js/address.js';
import { on } from '../js/bus.js';
import { dropSkip, h } from './set.js';
import { rangeOf } from './offsets.js';

const SETTLED = 700;   // how long you are in a chapter before they are asked for

// o: { ctx, flow() }
export function makeQuoting(o) {
  const lit = typeof Highlight === 'function' ? new Highlight() : null; if (lit) CSS.highlights.set('page-quoted', lit);
  const pages = new Map();   // chapter → what stands beside it now
  let timer = 0, dead = false; const asked = new WeakMap();   // chapter → how often it was asked about: the last answer counts

  function item(P, q) {
    // The words in each paragraph they go through. The name stands at the first of them, also when that paragraph is set again.
    const parts = () => { const ids = [...P.blocks.keys()], from = ids.indexOf(q.block); return ids.slice(from, Math.max(ids.indexOf(q.to), from) + 1).map((id, i, all) => { const el = P.blocks.get(id)?.el; if (!el) return null; const start = Math.max(i ? 0 : q.start, dropSkip(el)), stop = i < all.length - 1 || (q.to && !P.blocks.has(q.to)) ? el.textContent.length : q.stop; return stop > start ? rangeOf(el, start, stop) : null; }).filter(Boolean); }, words = () => parts()[0] || P.blocks.get(q.block)?.el || null;
    const el = h('div', { class: 'cf quoting', role: 'note', 'aria-label': 'You quote this in ' + q.notes.map((n) => n.title).join(', ') },
      ...q.notes.map((n) => h('a', { class: 'cf-from', href: '#human-memory/n/' + enc(n.path) }, n.title)));
    const light = (yes) => { if (!lit) return; lit.clear(); if (yes) for (const r of parts()) lit.add(r); };
    for (const [ev, yes] of [['pointerenter', true], ['pointerleave', false], ['focusin', true], ['focusout', false]]) el.addEventListener(ev, () => light(yes));
    return { el, anchor: words(), find: words, block: q.block, kind: 'back', beside: true, order: 2 };
  }
  async function bring(P) {
    const mine = (asked.get(P) || 0) + 1; asked.set(P, mine); let got; try { got = await o.ctx.api('GET', '/api/notes/quoting?textId=' + encodeURIComponent(P.id)); } catch { return; }
    if (dead || mine !== asked.get(P) || !P.page.isConnected) return;
    const was = pages.get(P), says = JSON.stringify(got.quotations); if ((was?.says ?? '[]') === says) return;
    const flow = o.flow(), held = was?.items.some((it) => it.el.contains(document.activeElement));
    flow.stay(() => {
      for (const it of was?.items || []) flow.drop(P, it.el);
      const items = got.quotations.filter((q) => P.blocks.has(q.block)).map((q) => item(P, q)); for (const it of items) flow.add(P, 'right', it);
      pages.set(P, { says, items }); lit?.clear(); flow.settle(P);
      if (held) P.col.focus({ preventScroll: true });
    });
  }
  const again = () => { clearTimeout(timer); timer = setTimeout(() => { for (const P of pages.keys()) if (P.page.isConnected) bring(P); else pages.delete(P); }, SETTLED); };
  // A note written meanwhile, in the other half of a divided window or by another program; and the books, once they are all read.
  const off = [on('notes:changed', again), on('elsewhere', ({ changes }) => (!changes || changes.some((c) => c.kind === 'note-doc' || c.kind === 'index')) && again())];
  return { opened(P) { if (!pages.has(P)) pages.set(P, null); again(); }, destroy() { dead = true; off.forEach((f) => f?.()); clearTimeout(timer); if (lit) CSS.highlights.delete('page-quoted'); } };
}
