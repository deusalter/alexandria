#!/usr/bin/env node
// Where a book and its chapters begin: what a theme draws there moves nothing you read or write, and what the book brings itself comes first.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick', 'w-frankenstein']), { check } = t.runner, THEMES = fs.readdirSync(new URL('../ui/themes', import.meta.url)).filter((x) => fs.existsSync(new URL(`../ui/themes/${x}/theme.css`, import.meta.url)));
const texts = path.join(t.dir, 'books', 'w-frankenstein', 'text'), third = path.join(texts, fs.readdirSync(texts).find((f) => JSON.parse(fs.readFileSync(path.join(texts, f), 'utf8')).id === 't-frankenstein-3')), text = JSON.parse(fs.readFileSync(third, 'utf8'));
text.blocks.unshift({ id: 't-frankenstein-3:900', kind: 'image', src: 'assets/none.png', alt: 'A ship in the ice' }); fs.writeFileSync(third, JSON.stringify(text));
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
await t.finish();
