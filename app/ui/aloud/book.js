// A book, as the voice reads it: chapter after chapter, each beginning with its name. A place is { textId, block };
// no block is the name of the chapter. Notes, pictures and tables are passed over.
import { nameOf } from '../reader/book.js';
import { rangeOf } from '../reader/offsets.js';
import { textOf } from '../reader/set.js';
import { sentences } from './words.js';

export function bookText(book, store) {
  const { work, chapters } = book, held = new Map(), chars = chapters.map((c) => c.chars || 1), all = chars.reduce((a, b) => a + b, 0);
  function chapter(id) {
    if (!held.has(id)) { const p = book.load(id); held.set(id, p); p.catch(() => held.delete(id)); if (held.size > 3) held.delete(held.keys().next().value); }
    return held.get(id);
  }
  const index = (id) => chapters.findIndex((c) => c.id === id), stops = (c) => [null, ...c.blocks.filter((b) => textOf(b).trim()).map((b) => b.id)];
  return {
    key: work.id, title: work.title, lang: work.lang || work.language,
    href: (p) => `#reader/${p.textId}${p.block ? '?at=' + encodeURIComponent(p.block) : ''}`,
    async get(p) {
      const c = await chapter(p.textId); if (!p.block) return { text: nameOf(chapters[index(p.textId)]), lang: c.lang };
      const b = c.blocks.find((x) => x.id === p.block); return b ? { text: textOf(b), skip: b.own, lang: c.lang } : null;
    },
    async next(p, d) {
      const l = stops(await chapter(p.textId)), to = l[l.indexOf(p.block ?? null) + d]; if (to !== undefined) return { textId: p.textId, block: to };
      const c = chapters[index(p.textId) + d]; if (!c) return null; return { textId: c.id, block: d < 0 ? stops(await chapter(c.id)).at(-1) : null };
    },
    /** Where the voice is. away: the page does not show this book, so the book is opened there next time. */
    kept(p, at, away) {
      store.set('aloud.' + work.id, { ...p, at }); if (!away) return; const i = index(p.textId), c = held.get(p.textId); if (i < 0 || !c) return;
      c.then((x) => {
        let n = 0; for (const b of x.blocks) { if (b.id === p.block) break; n += textOf(b).length; }
        const before = chars.slice(0, i).reduce((a, b) => a + b, 0), was = store.get('last.reader', null);
        store.set('place.' + work.id, { textId: p.textId, block: p.block, at, book: Math.round((before + (p.block ? Math.min(chars[i], n + at) : 0)) / all * 1e4) / 1e4 });
        store.set('last.' + work.id, p.textId); if (chapters.some((y) => y.id === was)) store.set('last.reader', p.textId);
      }, () => {});
    },
  };
}

/** An open book in the Reader. o: { voice, text, store, scroller, foot, flow(), chosen() → { block, start } | null } */
export function bookPage(o) {
  const { voice, text } = o, elementOf = (P, place) => (P && place.block ? P.blocks.get(place.block)?.el : null);
  function sees(P, range) {
    const flow = o.flow(), r = range?.getClientRects(), a = r?.[0], b = r?.[r.length - 1]; if (!a || !P.page.isConnected || (flow.type.turned && flow.active !== P)) return false; const s = o.scroller.getBoundingClientRect(), c = flow.type.turned ? P.col.getBoundingClientRect() : s;
    return a.left >= c.left - 2 && b.right <= c.right + 8 && a.top >= s.top && b.bottom <= s.bottom - o.foot.offsetHeight;
  }
  return {
    show(now) {
      const P = o.flow().pageOf(now.place.textId), el = elementOf(P, now.place), w = now.word; if (!P) return null; if (!now.place.block) return { seen: sees(P, P.col.querySelector('.text-title')) };
      if (!el) return null; const word = rangeOf(el, w ? w.start : now.from, w ? w.end : now.from + 1); return { said: w && rangeOf(el, now.sentence.start, w.end), word: w && word, seen: sees(P, word) };
    },
    follow(now) {
      const flow = o.flow(), P = flow.pageOf(now.place.textId), el = elementOf(P, now.place), at = now.word?.start ?? now.from; if (P && !now.place.block && flow.active === P && flow.place()?.block == null) return; if (el && flow.active === P) return flow.reveal(P, rangeOf(el, at, now.word?.end ?? at + 1));
      return flow.go(now.place.textId, { block: now.place.block, at, top: .28 });
    },
    begin() {
      const flow = o.flow(), P = flow.active; if (!P) return; const is = o.chosen(); if (is) return voice.read(text, { textId: P.id, block: is.block }, is.start);
      const was = o.store.get('aloud.' + text.key, null), Q = was && flow.pageOf(was.textId), el = was && elementOf(Q, was); if (el && sees(Q, rangeOf(el, was.at, was.at + 1))) return voice.read(text, { textId: was.textId, block: was.block }, was.at);
      const p = flow.place(), x = p.block && P.blocks.get(p.block)?.el?._text; let at = p.at || 0; if (x && at) at = sentences(x, P.chapter.lang).find((s) => s.start >= at && s.start < at + 400)?.start ?? at;   // where a sentence begins, not in the middle of one
      return voice.read(text, { textId: P.id, block: p.block ?? null }, at);
    },
  };
}
