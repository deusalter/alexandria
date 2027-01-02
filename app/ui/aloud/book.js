// A book, as the voice reads it: chapter after chapter, each beginning with its name. A place is { textId, block };
// no block is the name of the chapter. Notes and the numbers that point to them, pictures and tables are passed over.
import { nameOf } from '../reader/book.js';
import { rangeOf } from '../reader/offsets.js';
import { dropSkip, kindOf, spacedCapitals, textOf } from '../reader/set.js';
import { sentences } from './words.js';

export function bookText(book, store) {
  const { work, chapters } = book, held = new Map(), open = new Map(), SILENT = ['table', 'image', 'pdf-page', 'break'];
  function chapter(id) {
    if (!held.has(id)) { const p = book.load(id); held.set(id, p); p.then((c) => { if (held.get(id) === p) open.set(id, c); }, () => held.delete(id)); if (held.size > 3) { const old = held.keys().next().value; held.delete(old); open.delete(old); } }
    return held.get(id);
  }
  const index = (id) => chapters.findIndex((c) => c.id === id), stops = (c) => [null, ...c.blocks.filter((b) => !SILENT.includes(kindOf(b)) && textOf(b).trim()).map((b) => b.id)];
  // How far into the book a place is, as the Reader counts it: 0 to 1.
  function part(p, at) {
    const size = (c) => c.chars || 1, n = index(p.textId), blocks = open.get(p.textId)?.blocks || []; let here = 0, all = 0, there = !p.block; for (const b of blocks) { const long = textOf(b).length; if (b.id === p.block) { there = true; here = all + at; } all += long; } if (!there) here = 0;
    const sum = (l) => l.reduce((a, c) => a + size(c), 0); return Math.round((sum(chapters.slice(0, n)) + size(chapters[n]) * (all ? Math.min(1, here / all) : 0)) / sum(chapters) * 1e4) / 1e4;
  }
  return {
    /** The book has more words than before: they are read again when they are wanted. */
    anew() { held.clear(); open.clear(); },
    key: work.id, title: work.title, lang: work.lang || work.language,
    href: (p) => `#reader/${p.textId}${p.block ? '?at=' + encodeURIComponent(p.block) : ''}`,
    async get(p) {
      const c = await chapter(p.textId); if (!p.block) return { text: nameOf(chapters[index(p.textId)]), lang: c.lang, title: true };
      const b = c.blocks.find((x) => x.id === p.block); if (!b) return null; const kind = kindOf(b); const raw = textOf(b); const spaced = kind === 'h' ? spacedCapitals(raw) : null; const skip = spaced ? [...(b.own || []), ...spaced.spaces.map((at) => ({ start: at, end: at + 1 })), ...spaced.extraSpaces.map((at) => ({ start: at, end: at + 1 }))] : b.own; return { text: raw, skip, lang: b.lang || c.lang, verse: ['verse', 'letter'].includes(kind), title: kind === 'h', who: kind === 'speech' ? b.speaker : null };
    },
    async next(p, d) {
      const l = stops(await chapter(p.textId)), to = l[l.indexOf(p.block ?? null) + d]; if (to !== undefined) return { textId: p.textId, block: to };
      const c = chapters[index(p.textId) + d]; if (!c) return null; return { textId: c.id, block: d < 0 ? stops(await chapter(c.id)).at(-1) : null };
    },
    /** Where the voice is. went: it has read on while no page showed this book; then that is your reading place too, and the book
        opens there. left: the chapter you left, for whoever goes Back to it. An open page keeps its own place. */
    kept(p, at, went) {
      store.set('aloud.' + work.id, { ...p, at }); if (!went) return; const was = store.get('place.' + work.id, null), away = store.get('visiting', null), visit = away?.work === work.id && away, left = visit?.textId || was?.left || was?.textId; if (visit) store.set('visiting', null);
      store.set('place.' + work.id, { textId: p.textId, block: p.block, at, book: part(p, at), ...(left && { left }) }); store.set('last.' + work.id, p.textId);
      if (index(store.get('last.reader', null)) >= 0) store.set('last.reader', p.textId);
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
      const P = o.flow().pageOf(now.place.textId), el = elementOf(P, now.place), w = now.word; if (!P) return null; if (!now.place.block) { const head = P.col.querySelector('.text-head'), said = document.createRange(); if (!head) return null; said.selectNodeContents(head); return { said, seen: sees(P, head.querySelector('.text-title')) }; }
      if (!el) return null;
      const skip = el.classList.contains('own-letter') ? dropSkip(el) : 0;
      const word = rangeOf(el, w ? w.start : now.from, w ? w.end : now.from + 1);
      const s0 = Math.max(now.sentence.start, skip), s1 = now.sentence.end;
      const w0 = w ? Math.max(w.start, skip) : 0, w1 = w ? w.end : 0;
      return { said: s1 > s0 ? rangeOf(el, s0, s1) : null, word: w && w1 > w0 ? rangeOf(el, w0, w1) : null, seen: sees(P, word), first: now.sentence.start ? null : el };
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
