// What you marked in one place comes back beside another that speaks of the same: in your margin, at the word the two
// share, as a scholar writes “cf.”. A few at most, only when there is room, and nothing in the book is touched.
import { h } from './set.js';
import { rangeOf } from './offsets.js';

const MOST = 2, SETTLED = 900, SEEN = 2500;   // how many; how long you are in a chapter before they are asked for; how long one stands in view before it counts as seen

// o: { ctx, flow(), book, say(text, act) }
export function makeReturns(o) {
  const { ctx, book } = o, flow = () => o.flow(), done = new Map(), lit = typeof Highlight === 'function' ? new Highlight() : null; if (lit) CSS.highlights.set('page-cf', lit);
  let timer = 0, dead = false; const waits = new Map();
  const seen = new IntersectionObserver((l) => { for (const e of l) { clearTimeout(waits.get(e.target)); waits.delete(e.target); if (e.isIntersecting && !e.target._seen) waits.set(e.target, setTimeout(() => shown(e.target), SEEN)); } }, { threshold: .8 });

  // The place in this chapter that the mark speaks to: the paragraph with most of the words the two share, at the first of them.
  function placeIn(P, words) {
    const stems = words.map((w) => w.toLowerCase()).map((w) => w.slice(0, Math.max(4, w.length - 3))); let best = null;
    for (const [id, { el }] of P.blocks) {
      const t = el._text; if (!t) continue; const at = stems.map((s) => new RegExp(`(?<![\\p{L}\\p{M}])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\p{L}\\p{M}’']*`, 'iu').exec(t)).filter(Boolean);
      if (at.length && (!best || at.length > best.at.length)) best = { id, el, at: at.sort((a, b) => a.index - b.index).map((m) => [m.index, m.index + m[0].length]) };
    }
    return best;
  }
  function shown(el) { el._seen = true; seen.unobserve(el); const x = el._item; ctx.api('POST', '/api/scholar/returns/shown', { surface: 'chapter', contextRef: el._in, items: [{ annotationId: x.annotationId, workId: x.work.id, lead: false, reasonKind: x.reason.kind }] }).catch(() => { el._seen = false; }); }
  const light = (place, yes) => { if (!lit) return; lit.clear(); if (yes) for (const [a, b] of place.at) { const r = rangeOf(place.el, a, b); if (r) lit.add(r); } };

  function item(P, x, place) {
    const here = x.work.id === book.work.id, c = x.chapter || {}, where = here ? c.title || 'Chapter ' + c.n : c.page || '';
    const acts = h('div', { class: 'cf-acts' }, h('button', { type: 'button', onclick: () => letGo(P, it, x) }, 'Let go'));
    const el = h('div', { class: 'cf', role: 'note', 'aria-label': `You marked this in ${x.work.title}`, style: `--cloth:${ctx.A.get(x.work.id)?.spineColor || 'transparent'}` },
      h('a', { class: 'cf-from', href: x.place.route }, 'cf. ', h('cite', null, here ? where : x.work.title), !here && where ? ', ' + where : ''), h('p', { class: 'cf-quote', dir: 'auto' }, x.quote), x.note ? h('p', { class: 'cf-note', dir: 'auto' }, x.note) : '', acts);
    const it = { el, get anchor() { return (place.at[0] && rangeOf(place.el, ...place.at[0])) || place.el; }, block: place.id, kind: 'back', beside: true, order: 1 };
    Object.assign(el, { _item: x, _in: P.id }); for (const [ev, yes] of [['pointerenter', true], ['pointerleave', false], ['focusin', true], ['focusout', false]]) el.addEventListener(ev, () => light(place, yes));
    return it;
  }
  async function bring(P) {
    if (done.has(P.id)) return; done.set(P.id, true); let r; try { r = await ctx.api('GET', `/api/scholar/returns?for=chapter&limit=${MOST}&textId=${encodeURIComponent(P.id)}`); } catch { done.delete(P.id); return; }
    if (dead || !P.page.isConnected || !r.items?.length) return; const mine = r.items.map((x) => [x, placeIn(P, x.reason.sharedWords || [])]).filter(([, p]) => p); if (!mine.length) return;
    flow().stay(() => { for (const [x, p] of mine) { const it = item(P, x, p); flow().add(P, 'right', it); seen.observe(it.el); } flow().settle(P); });
  }
  async function letGo(P, it, x) {
    const act = (action) => ctx.api('POST', `/api/scholar/returns/${encodeURIComponent(x.annotationId)}/action`, { action, workId: x.work.id });
    try { await act('let-go'); } catch { o.say('It could not be let go.'); return; } seen.unobserve(it.el); flow().drop(P, it.el); flow().settle(P);
    o.say('It will not come back.', { word: 'Undo', fn: async () => { try { await act('restore'); flow().add(P, 'right', it); flow().settle(P); } catch { o.say('It could not be brought back.'); } } });
  }
  return { opened(P) { clearTimeout(timer); timer = setTimeout(() => bring(P), SETTLED); }, destroy() { dead = true; clearTimeout(timer); for (const t of waits.values()) clearTimeout(t); seen.disconnect(); if (lit) CSS.highlights.delete('page-cf'); } };
}
