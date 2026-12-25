#!/usr/bin/env node
// Fair Sheet: under every chapter in a list of contents lies its own land, and what it shows is so: as long as the chapter is
// beside the longest, firm as far as you have read, a beacon at each paragraph you marked. A draft grows as you write.
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { createSampleEpub, importEpubApi } from './ui-harness.mjs';

const t = await openStudio(), { check } = t.runner, words = (n) => Array.from({ length: n }, (_, i) => `The tide stood at mark ${i} and nobody had moved the lamp from the wall beside it.`), near = (a, b, by, what) => ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);
const book = await t.archive(null), draft = await t.archive({ title: 'Tides', chapters: [{ n: 1, title: 'Ebb', text: 'word '.repeat(300) }, { n: 2, title: 'Flood', text: 'word '.repeat(100) }] });
await importEpubApi(book.base, createSampleEpub({ title: 'Tide Marks', chapters: [['Low', 40], ['Middle', 20], ['High', 10]].map(([title, n]) => ({ title, body: words(n) })) }));
const open = async (a, place, theme = 'fairsheet') => { const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?fresh&theme=${theme}&light=day&nohint#${place}`); return p; };
/** What is drawn: the name of a chapter, how wide its land is on the glass, how much of that is firm, and how many beacons stand on it. */
const lands = (p) => p.evaluate(() => [...document.querySelectorAll('.page-panel:not([hidden]) .pp-row')].filter((r) => r.querySelector('.fs-view')).map((r) => {
  const svg = r.querySelector('.fs-view'), wide = (c) => svg.querySelector(c)?.getBoundingClientRect(), a = wide('.firm'), b = wide('.pecked'), from = Math.min(...[a, b].filter(Boolean).map((x) => x.left)), to = Math.max(...[a, b].filter(Boolean).map((x) => x.right)), text = r.querySelector('.pp-t').firstChild, range = document.createRange(); range.selectNodeContents(text);
  return { name: text.textContent, long: to - from, firm: a ? (a.right - a.left) / (to - from) : 0, beacons: (svg.querySelector('.beacon')?.getAttribute('d').match(/M/g) || []).length, clear: svg.getBoundingClientRect().top - range.getBoundingClientRect().bottom, hidden: svg.getAttribute('aria-hidden') };
}));
const drawn = (p, n) => p.waitForFunction((n) => document.querySelectorAll('.page-panel:not([hidden]) .fs-view').length === n, n);

await check('a book: as long as its chapters are, firm as far as you have read, a beacon at each mark', async () => {
  const p = await open(book, 'library'); await p.waitForFunction(() => window.ALEXANDRIA?.works.length); const id = await p.evaluate(() => ALEXANDRIA.works[0].id);
  await p.evaluate((id) => AX.go('#reader/' + id), id); await p.waitForSelector('.book .blk'); await p.keyboard.press('Alt+c'); await drawn(p, 3);
  const chars = await p.evaluate((id) => { const A = ALEXANDRIA; return A.get(id).anchorTexts.map((x) => A.get(x).chars); }, id), first = await lands(p), most = Math.max(...chars);
  equal(first.map((x) => x.name), ['Low', 'Middle', 'High']); first.forEach((x, i) => near(x.long / first[0].long, chars[i] / most, .02, 'the length of ' + x.name)); equal(first.map((x) => x.beacons), [0, 0, 0]); ok(first.every((x) => x.hidden === 'true'));
  equal(await p.$$eval('.page-panel:not([hidden]) .pp-row', (l) => l.map((x) => x.textContent)), ['Low', 'Middle', 'High'], 'no word is added');
  // Read on to the middle of the second chapter, with two marks in the first, one of them on a paragraph that has one already.
  await p.keyboard.press('Escape'); await p.evaluate(({ id, chars }) => { const A = ALEXANDRIA, w = A.get(id), a = w.anchorTexts[0]; w.progress = (chars[0] + chars[1] / 2) / chars.reduce((x, y) => x + y, 0); for (const n of [3, 3, 9]) A.annotations.push({ id: 'a' + Math.random(), workId: id, textId: a, target: `${a}:${n}`, quote: 'tide' }); }, { id, chars });
  await p.keyboard.press('Alt+c'); await drawn(p, 3); const then = await lands(p); equal(then.map((x) => x.beacons), [2, 0, 0], 'beacons'); [1, .5, 0].forEach((v, i) => near(then[i].firm, v, .03, 'read of ' + then[i].name));
  await p.fill('.page-panel:not([hidden]) .pp-find', 'Mid'); await p.waitForFunction(() => document.querySelector('.pp-list').getAttribute('aria-label') === 'Found'); await drawn(p, 0);
  await p.fill('.page-panel:not([hidden]) .pp-find', ''); await drawn(p, 3); await p.evaluate(() => AX.userSetTheme('mordant', { quiet: true })); await p.waitForFunction(() => [...document.querySelectorAll('.fs-view')].every((x) => !x.getClientRects().length), null, { timeout: 8000 });
});
await check('a draft: each land is as long as its chapter, and grows as you write', async () => {
  const p = await open(draft, 'studio/' + t.MS + '/02'); await p.waitForFunction(() => window.AX?.state.page?.view); await p.keyboard.press('Alt+c'); await drawn(p, 2); const was = await lands(p);
  equal(was.map((x) => x.name), ['Ebb', 'Flood']); near(was[1].long / was[0].long, 1 / 3, .02, 'a third as long'); equal(was.map((x) => x.firm), [1, 1]);
  await p.evaluate(() => { const v = AX.state.page.view; v.dispatch({ changes: { from: v.state.doc.length, insert: ' word'.repeat(100) } }); });
  await p.waitForFunction((w) => { const r = [...document.querySelectorAll('.page-panel:not([hidden]) .fs-view')][1]?.querySelector('.firm')?.getBoundingClientRect(); return r && r.width > w * 1.8; }, was[1].long); const now = await lands(p); near(now[1].long / now[0].long, 2 / 3, .02, 'two thirds as long');
  ok(now.every((x) => x.clear > -4), 'the land lies under the name, not behind it: ' + now.map((x) => x.clear));
});
await t.finish();
