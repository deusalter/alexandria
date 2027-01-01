#!/usr/bin/env node
// Legenda, the contents of a book: a fish hangs down them. Each chapter is a bone as long as the chapter is, coloured as far as
// you have read; the head has its colour when you have read the book; and it goes with the list, the theme and the page.
import { equal, ok, openStudio } from './helpers/studio.mjs';
import { createSampleEpub, importEpubApi, waitInPage } from './ui-harness.mjs';

const t = await openStudio(), check = t.runner.check, a = await t.archive();
const LONG = [900, 100, 400, 25, 900, 225], word = 'stone ', chapters = LONG.map((n, i) => ({ title: ['The Road', 'Salt', 'A name long enough to go over more than one line of the list', 'Ash', 'Harbours', 'Home'][i], body: [word.repeat(n).trim() + '.'] }));
const { work } = await importEpubApi(a.base, createSampleEpub({ title: 'A Long Walk', author: 'Ann Pell', chapters }), 'walk.epub');
const names = ['Donaudampfschifffahrtsgesellschaftskapitänsmütze', 'EXTRACTS. (Supplied by a Sub-Sub-Librarian)'], { work: { id: many } } = await importEpubApi(a.base, createSampleEpub({ title: 'Sixty', author: 'Ann Pell', chapters: Array.from({ length: 60 }, (_, i) => ({ title: names[i] || 'Stage ' + i, body: [word.repeat(20 + i * 7 % 50).trim() + '.'] })) }), 'sixty.epub');

const open = async ({ light = 'day', size = [1280, 800], theme = 'legenda', more = {}, book = work.id } = {}) => {
  const p = t.watch(await (await t.context({ viewport: { width: size[0], height: size[1] }, ...more })).newPage()); await p.goto(`${a.base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#reader/${book}`);
  await p.waitForSelector('.reading-host .col, .reading-host .page'); await p.evaluate(() => document.fonts.ready); return p;
};
/** The list, opened when you have read so much of the book. The Reader keeps its own place first, or it would write it over this one. */
const list = async (p, far) => { await p.waitForFunction(() => { const P = window.AX?.state?.page, w = P && window.ALEXANDRIA.get(P.id)?.workId; return w && window.AX.store.get('place.' + w, null)?.textId; }); await p.evaluate(async ([id, far]) => { const { store } = await import('/ui/js/store.js'), k = 'place.' + id; store.set(k, { ...store.get(k, null), book: far }); }, [work.id, far]); await p.keyboard.press('Alt+c'); await p.waitForSelector('.page-panel:not([hidden]) .pp-row'); };
const fish = (p) => p.waitForFunction(() => { const r = document.querySelectorAll('.pp-list > .pp-row'); return r.length && [...r].every((x) => x.querySelector('.lg-bone canvas')); });
/** For each chapter: where its bone ends at the left, how far its colour goes, from its root, and for the last how much colour the head has. */
const look = (p) => p.evaluate(() => [...document.querySelectorAll('.pp-list > .pp-row')].map((row) => {
  const c = row.querySelector('.lg-bone canvas'), b = c.getBoundingClientRect(), r = row.getBoundingClientRect(), k = c.width / b.width, u = document.documentElement.computedStyleMap && parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
  const scan = (y, high, x0, x1) => { const d = c.getContext('2d').getImageData(Math.round(x0 * k), Math.round((y - b.top) * k), Math.round((x1 - x0) * k), Math.round(high * k)), out = { ink: Infinity, wax: Infinity, n: 0 }; for (let i = 0; i < d.data.length; i += 4) { const [R, G, B, A] = d.data.slice(i, i + 4); if (A < 90) continue; const x = x0 + (i / 4 % d.width) / k; if (Math.abs(R - 36) < 34 && Math.abs(G - 56) < 34 && Math.abs(B - 200) < 34) out.ink = Math.min(out.ink, x); else if (A > 150) { out.wax = Math.min(out.wax, x); out.n++; } } return out; };
  const root = b.width - 15 * u, left = parseFloat(getComputedStyle(row).paddingLeft), s = scan(r.bottom - 6.5 * u, 9 * u, left - 4, root - 6 * u);
  return { long: (root - s.ink) / (root - left), read: (root - s.wax) / (root - s.ink), wax: s.n, head: row.nextElementSibling ? null : scan(r.bottom + 30 * u, 70 * u, root - 90 * u, root).n };
}));

await Promise.all([
  check('each bone is as long as its chapter, and coloured as far as you have read', async () => {
    for (const size of [[1280, 800], [1920, 1080]]) {
      const p = await open({ size }), all = LONG.reduce((x, y) => x + y), far = (900 + 100 + 200) / all; await list(p, far); await fish(p); const got = await look(p); equal(got.length, LONG.length);
      ok(await p.evaluate(() => [...document.querySelectorAll('.lg-bone')].every(b =>
        b.getBoundingClientRect().right <= b.parentElement.querySelector('.pp-p').getBoundingClientRect().left + 1)), 'the fish ends before the page numbers');
      const room = 1 - 16 / 250; got.forEach((x, i) => { const due = 1 - room + room * Math.sqrt(LONG[i] / 900); ok(Math.abs(x.long - due) < .06, `chapter ${i + 1} at ${size}: ${x.long.toFixed(2)}, ${due.toFixed(2)} by its length`); });
      ok(got[0].read > .8 && got[1].read > .8, `read: ${got[0].read}, ${got[1].read}`); ok(Math.abs(got[2].read - .5) < .12, `half read: ${got[2].read}`); equal(got.slice(3).map((x) => x.wax), [0, 0, 0], 'not read'); equal(got[5].head, 0, 'the head waits'); await p.context().close();
    }
  }),
  check('a book you have read is coloured to the head, and one you have not begun has no colour', async () => {
    const p = await open(); await list(p, .99); await fish(p); const read = await look(p); ok(read.every((x) => x.wax > 20) && read.at(-1).head > 1500, JSON.stringify(read.at(-1))); await p.keyboard.press('Escape'); await p.waitForSelector('.page-panel', { state: 'hidden' });
    await list(p, 0); await fish(p); equal((await look(p)).map((x) => x.wax + (x.head || 0)), LONG.map(() => 0)); await p.context().close();
  }),
  check('the list is the same to a reader of the screen and to the keyboard, and no name stands on the spine', async () => {
    const p = await open(), q = await open({ theme: 'mordant' });
    // The two typefaces fit different amounts of text on a page. Each must
    // agree with its own foot and with the book's page after the count settles.
    const said = x => x.evaluate(async id => {
      const { createBookPageModel } = await import('/ui/js/places/book-pages-count.js');
      const book = createBookPageModel(ALEXANDRIA.get(id));
      return [...document.querySelectorAll('.pp-list [role=option]')].map((r, i) => {
        const title = r.querySelector('.pp-t').textContent, page = r.querySelector('.pp-p').textContent;
        if (r.ariaLabel !== title + ', page ' + page || Number(page) !== book.chapterStart(i)) throw Error(JSON.stringify({ title, page, label: r.ariaLabel, book: book.chapterStart(i) }));
        return [title, r.getAttribute('aria-selected')];
      });
    }, work.id);
    for (const x of [p, q]) {
      await x.waitForFunction(() => /^1 of [\d,]+$/.test(document.querySelector('.read-n')?.textContent));
      // The foot has a number before every chapter is counted. The finished count is the one that is kept.
      await waitInPage(x, async id => (await import('/ui/js/places/book-pages-count.js')).createBookPageModel(ALEXANDRIA.get(id)).complete, work.id, 'every chapter is counted');
      await list(x, .4);
    }
    await fish(p); equal(await said(p), await said(q));
    ok(await p.evaluate(() => [...document.querySelectorAll('.lg-bone')].every((x) => x.getAttribute('aria-hidden') === 'true' && getComputedStyle(x).pointerEvents === 'none')));
    ok(await p.evaluate(() => { const l = document.querySelector('.pp-list'); return l.scrollWidth <= l.clientWidth && [...l.querySelectorAll('.pp-t')].every((t) => { const r = document.createRange(); r.selectNodeContents(t); return r.getBoundingClientRect().right <= t.closest('.pp-row').getBoundingClientRect().right - 19; }); }));
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.waitForFunction(() => document.querySelectorAll('.pp-row')[2].getAttribute('aria-selected') === 'true');
    for (const x of [p, q]) {
      const row = x.locator('.pp-row.chapter').nth(2), number = await row.locator('.pp-p').textContent();
      await row.click();
      await x.waitForFunction(() => document.querySelector('.page-panel')?.hidden);
      equal((await x.textContent('.read-n')).split(' of ')[0], number, 'chapter opens at its Contents number');
      await x.context().close();
    }
  }),
  check('where the list is of something else there is no fish, and in another theme nothing of it stays', async () => {
    const p = await open(); await list(p, .4); await fish(p); await p.keyboard.type('stone'); await p.waitForSelector('.pp-row.words'); await p.waitForFunction(() => !document.querySelector('.lg-bone, .lg-fish')); await p.fill('.pp-find', ''); await fish(p);
    await p.evaluate(async () => (await import('/ui/js/themes.js')).setLight('night')); await p.waitForFunction(() => document.documentElement.dataset.light === 'night'); await p.waitForTimeout(200); await fish(p); equal(await p.locator('.lg-bone').count(), LONG.length);
    await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant'); await p.waitForTimeout(300); equal(await p.locator('.lg-bone, .lg-fish').count(), 0);
    await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('legenda')); await fish(p); equal(await p.locator('.lg-bone').count(), LONG.length); await p.context().close();
  }),
  ...Object.entries({
    typing: async (p, { find, waits, shown }) => { await shown(); await find('stone'); await p.evaluate(() => frames45.hold()); await find(''); await waits(); await find('stone'); await find(''); },
    moving: async (p, { find, waits, shown }) => { await shown(); await p.evaluate(() => { frames45.hold(); document.querySelector('.pp-list').scrollTop = 900; }); await waits(); await find('stone'); await find(''); },
    closing: async (p, { waits }) => { await p.keyboard.press('Escape'); await p.evaluate(() => frames45.hold()); await p.keyboard.press('Alt+c'); await waits(); await p.keyboard.press('Escape'); await p.keyboard.press('Alt+c'); },
    light: async (p, { waits, shown }) => { await shown(); await p.evaluate(async () => { window.themes45 = await import('/ui/js/themes.js'); frames45.hold(); themes45.setLight('night'); }); await waits(); await p.evaluate(() => { themes45.setLight('day'); themes45.setLight('night'); }); await p.waitForTimeout(200); },
  }).map(([what, way]) => check(`it comes back when the list is made anew before it was drawn: ${what}`, async () => {
    const p = await open({ book: many }); await list(p, .4);
    // The frame in which bones are drawn is held back until it is let go, so that it always waits when the list is made anew.
    await p.evaluate(() => { const next = requestAnimationFrame, off = cancelAnimationFrame, held = new Map(); let hold = false, n = 1e9; window.requestAnimationFrame = (f) => { if (!hold || f.name !== 'work') return next(f); held.set(++n, f); return n; }; window.cancelAnimationFrame = (id) => { if (!held.delete(id)) off(id); }; window.frames45 = { hold() { hold = true; }, waits: () => held.size > 0, go() { hold = false; for (const f of held.values()) next(f); held.clear(); } }; });
    const shown = () => p.waitForFunction(() => { const l = document.querySelector('.pp-list').getBoundingClientRect(), rows = [...document.querySelectorAll('.pp-list > .chapter')].filter((x) => { const b = x.getBoundingClientRect(); return b.bottom > l.top && b.top < l.bottom; }); return rows.length > 5 && rows.every((x) => x.querySelector('.lg-bone canvas')); }, null, { timeout: 6000 });
    const find = async (x) => { await p.fill('.pp-find', x); await (x ? p.waitForSelector('.pp-row.words') : p.waitForFunction(() => document.querySelectorAll('.pp-list > .chapter').length === 60)); }, waits = () => p.waitForFunction(() => frames45.waits());
    await way(p, { find, waits, shown }); await p.evaluate(() => frames45.go()); await shown(); await p.context().close();
  })),
  check('a name ends before the spine, however long its words are, and the head is in sight when you go to the last chapter by keys', async () => {
    for (const size of [[1280, 800], [1920, 1080]]) {
      const p = await open({ book: many, size }); await list(p, .1); await p.waitForSelector('.lg-bone canvas'); const past = await p.evaluate(() => [...document.querySelectorAll('.pp-list .pp-t')].flatMap((t) => { const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1, r = document.createRange(); r.selectNodeContents(t); const over = r.getBoundingClientRect().right - (t.closest('.pp-row').getBoundingClientRect().right - 21.5 * u); return over > 0 ? [t.textContent + ' ' + over] : []; })); equal(past, [], 'at ' + size);
      for (let i = 0; i < 7; i++) await p.keyboard.press('PageDown'); await p.waitForFunction(() => document.querySelector('.pp-list > .pp-row:last-child').getAttribute('aria-selected') === 'true'); await p.waitForFunction(() => { const l = document.querySelector('.pp-list').getBoundingClientRect(), r = document.querySelector('.pp-list > .pp-row:last-child'), u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1; return r.getBoundingClientRect().bottom + 118 * u <= l.bottom; }); await p.context().close();
    }
  }),
  check('in forced colours the pen has the colour of the text', async () => {
    const p = await open({ more: { forcedColors: 'active', colorScheme: 'dark' } }); await list(p, 0); await fish(p);
    const [white, blue] = await p.evaluate(() => { const c = document.querySelector('.lg-bone canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let white = 0, blue = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { if (d[i] > 230 && d[i + 1] > 230) white++; if (d[i + 2] > d[i] + 60) blue++; } return [white, blue]; }); ok(white > 200 && !blue, `${white} white, ${blue} blue`); await p.context().close();
  }),
]);
await t.finish();
