#!/usr/bin/env node
// Where a book and its chapters begin: what a theme draws there moves nothing you read or write, and what the book brings itself comes first.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick', 'w-frankenstein']), { check } = t.runner, THEMES = fs.readdirSync(new URL('../ui/themes', import.meta.url)).filter((x) => fs.existsSync(new URL(`../ui/themes/${x}/theme.css`, import.meta.url)));
const texts = path.join(t.dir, 'books', 'w-frankenstein', 'text'), third = path.join(texts, fs.readdirSync(texts).find((f) => JSON.parse(fs.readFileSync(path.join(texts, f), 'utf8')).id === 't-frankenstein-3')), text = JSON.parse(fs.readFileSync(third, 'utf8'));
text.blocks.unshift({ id: 't-frankenstein-3:900', kind: 'image', src: 'assets/none.png', alt: 'A ship in the ice' }); fs.writeFileSync(third, JSON.stringify(text));
const SING = 't-frankenstein-7', sings = path.join(texts, fs.readdirSync(texts).find((f) => JSON.parse(fs.readFileSync(path.join(texts, f), 'utf8')).id === SING)), list = JSON.parse(fs.readFileSync(sings, 'utf8')); Object.assign(list, { title: 'INSCRIPTIONS — One’s-Self I Sing', label: '' });
list.blocks.unshift(...['Abstraction', 'not source of ideas, 122.', 'Academic', 'philosophy, 34.', 'Action', 'and philosophy, 128.'].map((text, i) => ({ id: SING + ':' + (900 + i), kind: 'quote', text }))); fs.writeFileSync(sings, JSON.stringify(list));
const FAR = 't-frankenstein-18', far = path.join(texts, fs.readdirSync(texts).find((f) => JSON.parse(fs.readFileSync(path.join(texts, f), 'utf8')).id === FAR)), poem = JSON.parse(fs.readFileSync(far, 'utf8'));
poem.blocks.unshift({ id: FAR + ':900', kind: 'verse', lines: Array.from({ length: 24 }, (_, i) => `The ice was here, the ice was there, ${i + 1}`) }); fs.writeFileSync(far, JSON.stringify(poem));
const head = (p, id) => p.evaluate((id) => [...document.querySelectorAll(`.book[data-text="${id}"] .text-head > :not(.opens)`)].map((e) => e.textContent), id), drawn = (p) => p.waitForFunction(() => document.querySelector('.book[data-text="t-moby-dick-1"] .opens')?.children.length);

await t.together([
  () => check('the first page of a book says whose it is and what it is called, and only the first', async () => {
    const p = await t.page('#reader/t-moby-dick-pre-1'); equal(await head(p, 't-moby-dick-pre-1'), ['Herman Melville', 'Moby-Dick', 'or, The Whale', 'ETYMOLOGY'], 'what stands there');
    equal(await p.evaluate(async () => { const f = AX.state.page.flow; await f.go('t-moby-dick-1'); return document.querySelectorAll('.book-title').length <= 1 && !document.querySelector('.book[data-text="t-moby-dick-1"] .book-title'); }), true, 'a later chapter');
    const [by, name, chapter] = await p.evaluate(async () => { await AX.state.page.flow.go('t-moby-dick-pre-1'); return ['.book-by', '.book-title', '.text-title'].map((s) => parseFloat(getComputedStyle(document.querySelector('.book[data-text="t-moby-dick-pre-1"] ' + s)).fontSize)); });
    ok(name > chapter * 1.8 && chapter > by, `sizes ${by}, ${name}, ${chapter}`); await p.close();
  }),
  () => check('it is not said twice: not where the book begins with its own name, nor over its own picture', async () => {
    const p = await t.page('#reader/t-moby-dick-1'), of = (book, blocks, title) => p.evaluate(async ([b, blocks, title]) => (await import('/ui/reader/set.js')).bookOn(b, { blocks }, title), [book, blocks, title]), M = { title: 'Moby-Dick; or, The Whale', author: 'Herman Melville' }, prose = [{ kind: 'p', text: 'Call me Ishmael.' }];
    equal(await of(M, prose, 'Loomings'), { by: 'Herman Melville', main: 'Moby-Dick', rest: 'or, The Whale' }, 'in two'); equal(await of(M, prose, 'MOBY-DICK'), { by: 'Herman Melville' }, 'the chapter is called like the book');
    equal(await of(M, [{ kind: 'h', text: 'MOBY DICK' }, { kind: 'p', text: 'by Herman Melville' }, ...prose], 'Title page'), null, 'a title page of its own'); equal(await of(M, [{ kind: 'image', src: 'x.png' }, ...prose], 'Loomings'), null, 'a picture first'); equal(await of({ title: '', author: 'A' }, prose, 'One'), null, 'no name');
    equal(await of({ title: 'Walden' }, prose, 'Economy'), { main: 'Walden' }, 'nobody named'); await p.close();
  }),
  () => check('where a chapter begins with a picture nothing is drawn, and its first letter is not made large', async () => {
    const p = await t.page('#reader/t-frankenstein-3', { ready: '.book[data-text="t-frankenstein-3"] .blk' }); await p.waitForFunction(() => document.querySelector('.book[data-text="t-frankenstein-4"] .opens, .book[data-text="t-frankenstein-2"] .opens'));
    equal(await p.evaluate(() => { const b = document.querySelector('.book[data-text="t-frankenstein-3"]'); return [b.querySelectorAll('.opens').length, b.querySelectorAll('.drop').length, b.querySelectorAll('.text-title').length]; }), [0, 0, 1]); await p.close();
  }),
  () => check('no line of a title begins with a dash or breaks at a hyphen; the drawing has its lines, and ends above the first words, also where they are a list', async () => {
    const p = await t.page('#reader/' + SING, { ready: `.book[data-text="${SING}"] .blk` });
    for (const [theme, w] of [['mordant', 1280], ['selvedge', 1280], ['fairsheet', 1920], ['legenda', 760]]) {
      await p.setViewportSize({ width: w, height: 800 }); await p.evaluate(async ([theme, id]) => { AX.userSetTheme(theme); await AX.state.page.flow.go(id); }, [theme, SING]);
      await p.waitForFunction(([theme, id]) => { const o = document.querySelector(`.book[data-text="${id}"] .opens`); return o?._theme === theme && o.children.length; }, [theme, SING]); await p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
      const got = await p.evaluate((id) => {
        const b = document.querySelector(`.book[data-text="${id}"]`), title = b.querySelector('.text-title'), walk = document.createTreeWalker(title, NodeFilter.SHOW_TEXT), r = document.createRange(), lines = []; let y = null;
        for (let n; (n = walk.nextNode());) for (let i = 0; i < n.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); const q = [...r.getClientRects()].find((x) => x.width); if (!q) continue; if (y == null || Math.abs(q.top - y) > q.height / 2) { lines.push(''); y = q.top; } lines[lines.length - 1] += n.data[i]; }
        const o = b.querySelector('.opens'), vine = o.querySelector('.m-line')?.getBoundingClientRect(), first = b.querySelector('.blk').getBoundingClientRect(), line = AX.state.page.flow.geo.line, col = b.querySelector('.column').getBoundingClientRect();
        return { lines: lines.map((l) => l.trim()), drawn: JSON.parse(o._key)[1].title.lines.map((l) => l.text), low: vine ? (vine.bottom - first.top) / line : 0, over: Math.round(title.scrollWidth - title.clientWidth), wide: col.width };
      }, SING);
      equal(got.drawn, got.lines, theme + ' draws the lines that stand there'); ok(got.lines.every((l) => !/^[—–]|-$/.test(l)), theme + ': ' + got.lines.join(' / ')); ok(got.low < 8, theme + ' reaches ' + got.low + ' lines into the words'); ok(got.over <= 1, theme + ': the title is wider than the page by ' + got.over);
    }
    await p.close();
  }),
  () => check('a mark in the first paragraph leaves its large letter as the theme drew it', async () => {
    const p = await t.page('#reader/t-moby-dick-1'), own = () => p.evaluate(() => document.querySelector('.book[data-text="t-moby-dick-1"] p.drop').classList.contains('own-letter')); await p.evaluate(() => AX.userSetTheme('proof')); await p.waitForFunction(() => document.querySelector('.book[data-text="t-moby-dick-1"] p.own-letter'));
    await p.evaluate(async () => { const { rangeOf } = await import('/ui/reader/offsets.js'), s = getSelection(); s.removeAllRanges(); s.addRange(rangeOf(document.querySelector('.book[data-text="t-moby-dick-1"] p.drop'), 30, 60)); }); await p.waitForSelector('.selbar:not([hidden])'); await p.keyboard.press('m'); await p.waitForSelector('.book[data-text="t-moby-dick-1"] p.drop mark'); equal(await own(), true); await p.close();
  }),
  () => check('the large first letter is seen in every theme, also where it stands on another page than the title', async () => {
    const p = await t.page('#reader/' + FAR, { ready: `.book[data-text="${FAR}"] p.drop` }), wrong = [];
    for (const theme of THEMES) for (const turned of [false, true]) {
      await p.evaluate(async ([theme, turned, id]) => { AX.userSetTheme(theme); AX.state.page.flow.setType({ turned }); await AX.state.page.flow.go(id); }, [theme, turned, FAR]);
      const [apart, own, colour] = await p.evaluate(async ([id, theme, turned]) => {
        const b = document.querySelector(`.book[data-text="${id}"]`), h = b.querySelector('.text-head'), o = h.querySelector('.opens'), first = b.querySelector('p.drop'), left = (e) => e.getClientRects()[0].left, until = performance.now() + 15000;
        const done = () => { const c = o._theme === theme && o.children.length && JSON.parse(o._key)[1]; return c && c.turned === turned && !!c.initial === (Math.abs(left(first) - left(h)) < 9); };
        while (!done() && performance.now() < until) await new Promise(requestAnimationFrame);
        return [Math.abs(left(first) - left(h)) > 9, first.classList.contains('own-letter'), getComputedStyle(first, '::first-letter').color];
      }, [FAR, theme, turned]);
      if (apart !== turned || (colour === 'rgba(0, 0, 0, 0)') !== own || (apart && own)) wrong.push([theme, turned, apart, own, colour]);
    }
    equal(wrong, []); await p.close();
  }),
  ...[false, true].map((turned) => () => check(`in every theme the opening is drawn behind the words and moves none of them${turned ? ', on turned pages too' : ''}`, async () => {
    const p = await t.page('#reader/t-moby-dick-1'), wrong = []; if (turned) await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
    for (const theme of THEMES) {
      await p.evaluate((theme) => { if (document.documentElement.dataset.theme === theme) return; document.querySelectorAll('.opens').forEach((e) => { e.replaceChildren(); delete e._key; }); AX.userSetTheme(theme); }, theme); await drawn(p).catch(() => { throw new Error('nothing is drawn in ' + theme); }); await p.evaluate(() => document.fonts.ready);
      const got = await p.evaluate(() => { const b = document.querySelector('.book[data-text="t-moby-dick-1"]'), all = [...b.querySelectorAll('.text-head > :not(.opens), .blk')].slice(0, 6), where = () => all.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 4)); }).join(' '), was = where(), place = JSON.stringify(AX.state.page.flow.place()), high = document.querySelector('.page-run').scrollHeight;
        const r = b.querySelector('.text-title').getBoundingClientRect(), on = document.elementFromPoint(r.x + r.width * .4, r.y + r.height / 2), words = b.querySelector('.opens').textContent; b.querySelector('.opens').style.display = 'none'; const now = [where(), JSON.stringify(AX.state.page.flow.place()), document.querySelector('.page-run').scrollHeight]; b.querySelector('.opens').style.display = '';
        return { still: now[0] === was && now[1] === place && now[2] === high, title: !!on?.closest('.text-head') && !on.closest('.opens'), words }; });
      if (!got.still || !got.title || got.words) wrong.push([theme, got]);
    }
    equal(wrong, []); await p.close();
  })),
]);
await check('Proof opening returns pixel-identical plates from cache and redraws on light change', async () => {
  const p = await t.page('#reader/t-moby-dick-1');
  await p.evaluate(async () => { const { chooseLight } = await import('/ui/js/themes.js'); AX.userSetTheme('proof'); chooseLight('night'); AX.state.page.flow.setType({ turned: true }); });
  const waitProof = () => p.waitForFunction(() => document.querySelector('.book[data-text="t-moby-dick-1"] .opens canvas.pf-plates')?.width > 0);
  await waitProof();
  const snap = () => p.evaluate(() => {
    const c = document.querySelector('.book[data-text="t-moby-dick-1"] .opens canvas.pf-plates');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let nonZero = 0, hash = 2166136261;
    for (let i = 0; i < d.length; i++) {
      if (d[i]) nonZero++;
      hash = Math.imul(hash ^ d[i], 16777619) >>> 0;
    }
    return { w: c.width, h: c.height, nonZero, hash };
  });
  const first = await snap();
  ok(first.nonZero > 1000, 'Proof opening drew visible plates');
  // Force a redraw of the same chapter opening (exercises the bounded LRU cache hit)
  await p.evaluate(() => {
    const o = document.querySelector('.book[data-text="t-moby-dick-1"] .opens');
    o.replaceChildren(); delete o._key;
    AX.state.page.flow.settle(AX.state.page.flow.active);
  });
  await waitProof();
  const second = await snap();
  equal(second, first, 'cached Proof opening matches first draw pixel for pixel');
  // Switching from night to day must not serve the night plate from cache
  await p.evaluate(async () => { const { chooseLight } = await import('/ui/js/themes.js'); chooseLight('day'); });
  await p.waitForFunction((h) => {
    const c = document.querySelector('.book[data-text="t-moby-dick-1"] .opens canvas.pf-plates');
    if (!c || !c.width) return false;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let hash = 2166136261;
    for (let i = 0; i < d.length; i++) hash = Math.imul(hash ^ d[i], 16777619) >>> 0;
    return hash !== h;
  }, first.hash);
  const day = await snap();
  ok(day.nonZero > 1000 && day.hash !== first.hash, 'day plate redrawn distinctly from night plate');
  await p.close();
});
await check('long chapter opening plates stay registered after deferred composition levels the spread', async () => {
  for (const [w, h] of [[1440, 900], [1728, 1080]]) {
    const p = await t.page('#reader/t-moby-dick-42', { w, h, query: '?theme=proof' });
    await p.evaluate(async () => {
      const { chooseLight } = await import('/ui/js/themes.js');
      chooseLight('night');
      AX.store.set('type', { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: true, numbers: false });
    });
    await p.reload();
    await p.waitForSelector('.book.turned .blk');
    await p.waitForFunction(() => {
      const head = document.querySelector('.book.turned[data-text="t-moby-dick-42"] .text-head');
      const c = head?.querySelector('.opens canvas.pf-plates');
      return c && c.width > 0 && Math.abs(c.getBoundingClientRect().height - head.getBoundingClientRect().height) < 2;
    }, { timeout: 10000 });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(250);
    const got = await p.evaluate(() => {
      const head = document.querySelector('.book.turned[data-text="t-moby-dick-42"] .text-head');
      const chap = head.querySelector('.chap');
      const title = head.querySelector('.text-title');
      const c = head.querySelector('.opens canvas.pf-plates');
      const hr = head.getBoundingClientRect(), cr = chap.getBoundingClientRect(), tr = title.getBoundingClientRect(), cvr = c.getBoundingClientRect();
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const dpr = Math.min(2, devicePixelRatio || 1);
      let plateTop = Infinity;
      for (let y = Math.round(55 * dpr); y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          if (d[(y * c.width + x) * 4 + 3] > 20) { plateTop = cvr.top - hr.top + y / dpr; break; }
        }
        if (plateTop < Infinity) break;
      }
      return {
        headH: +hr.height.toFixed(1),
        canvasH: +cvr.height.toFixed(1),
        chapBot: +(cr.bottom - hr.top).toFixed(1),
        titleTop: +(tr.top - hr.top).toFixed(1),
        plateTop: +plateTop.toFixed(1),
      };
    });
    ok(Math.abs(got.canvasH - got.headH) <= 2, `${w}x${h}: canvasH ${got.canvasH} vs headH ${got.headH}`);
    ok(got.plateTop >= got.chapBot + 8, `${w}x${h}: plateTop ${got.plateTop} must clear chapBot ${got.chapBot}`);
    ok(Math.abs(got.plateTop - got.titleTop) <= 16, `${w}x${h}: plateTop ${got.plateTop} stays registered with titleTop ${got.titleTop}`);
    await p.close();
  }
});
await t.finish();
