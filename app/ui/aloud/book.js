// A book, as the voice reads it: chapter after chapter, each beginning with its name. A place is { textId, block };
// no block is the name of the chapter. Notes, pictures and tables are passed over.
import { nameOf } from '../reader/book.js';
import { textOf } from '../reader/set.js';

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
