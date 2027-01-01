// What you marked in one place comes back beside another that speaks of the same: in your margin, at the word the two
// share, as a scholar writes “cf.”. A few at most, only when there is room, and nothing in the book is touched. There it
// stays, like anything written in a margin, until you let it go: so the archive is not told that you have seen it, which
// would put it to rest.
import { on } from '../js/bus.js';
import { dropSkip, h } from './set.js';
import { rangeOf } from './offsets.js';

const MOST = 2, SETTLED = 900;   // how many; how long you are in a chapter before they are asked for

// o: { ctx, flow(), book, say(text, act) }
export function makeReturns(o) {
  const { ctx, book } = o, flow = () => o.flow(), done = new WeakSet(), lit = typeof Highlight === 'function' ? new Highlight() : null; if (lit) CSS.highlights.set('page-cf', lit);
  let timer = 0, dead = false; const there = new Map();   // what stands in a margin, and in which chapter

  // The words in this chapter that answer the mark, as the archive found them; a paragraph you linked yourself is meant as a whole.
  function placeIn(P, at) { const b = at && P.blocks.get(at.blockId); return b && { id: at.blockId, el: b.el, at: at.words || [] }; }
  const light = (place, yes) => { if (!lit) return; lit.clear(); if (yes) for (const [a, b] of place.at) { const start = Math.max(a, dropSkip(place.el)); const r = b > start ? rangeOf(place.el, start, b) : null; if (r) lit.add(r); } };

  function item(P, x, place) {
    const here = x.work.id === book.work.id, c = x.chapter || {}, where = here ? c.title || 'Chapter ' + c.n : String(c.page || '').replace(/^\[(.+)\]$/, '$1');   // as printed, without the brackets some books set about it
    const acts = h('div', { class: 'cf-acts' }, h('button', { type: 'button', onclick: () => letGo(P, it, x) }, 'Let go'));
    const el = h('div', { class: 'cf', role: 'note', 'aria-label': `You marked this in ${x.work.title}`, style: `--cloth:${ctx.A.get(x.work.id)?.spineColor || 'transparent'}` },
      h('a', { class: 'cf-from', href: x.place.route }, 'cf. ', h('cite', null, here ? where : x.work.title), !here && where ? ', ' + where : ''), h('p', { class: 'cf-quote', dir: 'auto' }, x.quote), x.note ? h('p', { class: 'cf-note', dir: 'auto' }, x.note) : '', acts);
    const it = { el, get anchor() { return (place.at[0] && rangeOf(place.el, ...place.at[0])) || place.el; }, block: place.id, kind: 'back', beside: true, order: 1, mark: x.annotationId };
    for (const [ev, yes] of [['pointerenter', true], ['pointerleave', false], ['focusin', true], ['focusout', false]]) el.addEventListener(ev, () => light(place, yes));
    return it;
  }
  async function bring(P) {
    if (done.has(P)) return; done.add(P); let r; try { r = await ctx.api('GET', `/api/scholar/returns?for=chapter&limit=${MOST}&textId=${encodeURIComponent(P.id)}`); } catch { done.delete(P); return; }
    if (dead) return; if (!P.page.isConnected || (flow().type.turned && flow().active !== P)) { done.delete(P); return; } /* you have gone on meanwhile: asked again when you are back */ if (!r.items?.length) return; const mine = r.items.map((x) => [x, placeIn(P, x.at)]).filter(([, p]) => p); if (!mine.length) return;
    flow().stay(() => { for (const [x, p] of mine) put(P, item(P, x, p)); flow().settle(P); });
  }
  const put = (P, it) => { there.set(it, P); flow().add(P, 'right', it); };
  function take(P, it) { const at = it.el.contains(document.activeElement); there.delete(it); light(null, false); flow().drop(P, it.el); flow().settle(P); if (at) flow().active?.col.focus({ preventScroll: true }); }
  // A mark you take away in its own book no longer comes back in this one.
  const off = on('archive:changed', (e) => { for (const c of e.changes || []) if (c.kind === 'annotation' && /^remove/.test(c.action)) for (const [it, P] of there) if (it.mark === c.id) take(P, it); });
  async function letGo(P, it, x) {
    const act = (action) => ctx.api('POST', `/api/scholar/returns/${encodeURIComponent(x.annotationId)}/action`, { action, workId: x.work.id });
    try { await act('let-go'); } catch { o.say('It could not be let go.'); return; } take(P, it);
    o.say('It will not come back.', { word: 'Undo', fn: async () => { try { await act('restore'); put(P, it); flow().settle(P); } catch { o.say('It could not be brought back.'); } } });
  }
  return { opened(P) { clearTimeout(timer); timer = setTimeout(() => bring(P), SETTLED); }, destroy() { dead = true; off(); clearTimeout(timer); if (lit) CSS.highlights.delete('page-cf'); } };
}
