#!/usr/bin/env node
import fs from 'node:fs'; import path from 'node:path';
import { openReader } from './helpers/reader.mjs'; import { select } from './helpers/reader.mjs'; import { openStudio } from './helpers/studio.mjs';
const T0 = Date.now(), say = (...a) => console.log('FAIL PROBE', ((Date.now() - T0) / 1000).toFixed(1), ...a.map((x) => typeof x === 'string' ? x : JSON.stringify(x))), t = await openReader(['w-moby-dick']), M = '#reader/t-moby-dick-';
const settle = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)))), press = async (p, ...keys) => { for (const k of keys) { await p.keyboard.press(k); await settle(p); } };
const gloss = (agent, id, target, text) => { const dir = path.join(t.dir, 'memory', 'agents', agent); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'interpretations.jsonl'), JSON.stringify({ id, agent, kind: 'interpretation', date: '2026-12-20', target, title: 'A title', text }) + '\n'); };
const EMPTY = 't-moby-dick-100', dir = path.join(t.dir, 'books', 'w-moby-dick', 'text'), read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), none = fs.readdirSync(dir).find((f) => f.endsWith('.json') && read(f).id === EMPTY); fs.writeFileSync(path.join(dir, none), JSON.stringify({ ...read(none), blocks: [], footnotes: [] }));
gloss('antigravity', 'ag-i-33', 't-moby-dick-33:3', 'Words of an agent beside the page.'); gloss('claude', 'cl-i-33', 't-moby-dick-33:2', 'Words of an agent that take more than one line in the margin beside the page.');
const safe = (name, f) => async () => { try { await f(); } catch (e) { say(name, 'THREW', e.message.split('\n')[0]); } };
await t.together([
  safe('A', async () => {
    const p = await t.page(M + '33', { w: 1920, h: 1160 }); await p.waitForSelector('.margin.left .gloss'); await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await settle(p);
    for (const theme of ['mordant', 'fairsheet', 'tacet', 'glossa']) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x, theme); await p.evaluate(() => document.fonts.ready); await settle(p); await settle(p);
      say('A', theme, await p.evaluate(() => { const P = AX.state.page, b = P.col.querySelector('[data-block="t-moby-dick-33:3"]'); return { page: P.id, items: P.items.left.map((x) => [x.block, !!x._shown]), rects: [...b.getClientRects()].map((r) => [r.x, r.y, r.width, r.height].map(Math.round)), sheets: P.sheets, col: P.col.getBoundingClientRect().toJSON(), title: P.col.querySelector('.text-title').getBoundingClientRect().toJSON() }; })); }
  }),
  safe('B', async () => {
    const p = await t.page(M + '33', { w: 1920, h: 1080 }); say('B', 'open'); await p.waitForFunction(() => document.querySelectorAll('.book').length > 1); say('B', 'two books'); await p.waitForSelector('.margin.left .gloss'); say('B', 'gloss');
    for (const [n, w] of [[1, 'Concerning the officers'], [2, 'The large importance']]) { await select(p, 't-moby-dick-33:' + n, w); say('B', n, await p.evaluate(() => { const g = getSelection(), r = g.getRangeAt(0).getBoundingClientRect(); return [g.toString(), r.toJSON(), document.activeElement.className, document.querySelector('.page-run').scrollTop, AX.state.page.id, document.querySelector('.sel-bar, .selbar, [class*=sel]')?.className]; })); await p.keyboard.press('n'); await settle(p); await settle(p); say('B', 'after n', await p.evaluate(() => [document.activeElement.className, document.activeElement.tagName, getSelection().toString()])); await p.keyboard.type('A note that is as long as it takes to fill two or three lines of the margin, and then goes on for a while.'); await press(p, 'Escape'); }
    for (const theme of await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder)) { await p.evaluate((x) => AX.userSetTheme(x), theme); await settle(p); say('B', theme, await p.evaluate(() => [document.documentElement.dataset.theme, document.querySelectorAll('.book .blk').length])); }
  }),
  safe('C', async () => {
    const p = await t.page('#reader/' + EMPTY, { ready: `.book[data-text="${EMPTY}"] .text-title` }); await settle(p);
    for (const theme of await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder)) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x, theme); await settle(p); await settle(p);
      say('C', theme, await p.evaluate((id) => { const P = document.querySelector(`.book[data-text="${id}"]`), b = (e) => e && [e.getBoundingClientRect().top, e.getBoundingClientRect().bottom].map(Math.round); return { book: b(P), title: b(P.querySelector('.text-title')), head: b(P.querySelector('.text-head')), next: b(P.nextElementSibling), opens: P.querySelector('.opens')?.innerHTML.length, nan: /NaN/.test(P.querySelector('.opens')?.innerHTML || '') }; }, EMPTY)); }
  }),
]);
const s = await openStudio(), LONG = 'Salt keeps what it is laid on, and the road keeps what is carried over it. '.repeat(12).trim();
const a = await s.archive({ title: 'The Salt Road', chapters: [{ n: 1, title: 'The Coast', text: LONG + '\n\n' + LONG }, { n: 2, title: 'What the ledger leaves out of the winter in which the bridge was mended', text: LONG }, { n: 3, title: 'Salt', text: 'White on the sleeve.' }] }), c = await s.context();
for (const theme of ['zwischenraum', 'mordant', 'selvedge', 'zwischenraum', 'zwischenraum']) {
  const p = s.watch(await c.newPage()); await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=day&nohint#studio/${s.MS}/03`); await p.waitForSelector('.cm-content');
  for (const ms of [0, 300, 1500]) { await p.waitForTimeout(ms); say('D', theme, ms, await p.evaluate(() => { const x = document.querySelector('.cm-scroller'), l = [...document.querySelectorAll('.cm-line.ed-opening')].map((e) => [e.textContent.slice(0, 24), Math.round(e.getBoundingClientRect().top)]); return [x.scrollTop, x.scrollHeight, l]; })); } await p.close();
}
process.exitCode = 1; setTimeout(() => process.exit(1), 500);
