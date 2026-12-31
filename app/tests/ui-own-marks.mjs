#!/usr/bin/env node
// UI test: what the browser would draw by itself is drawn by the page: a picture that is none, a misspelt word, a link that is carried, a box that grows, a tick.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';

const ID = 't-moby-dick-44', t = await openReader(['w-moby-dick']), check = t.runner.check, book = path.join(t.dir, 'books', 'w-moby-dick'), root = path.join(t.dir, 'memory', 'notes');
const file = path.join(book, 'text', fs.readdirSync(path.join(book, 'text')).find((f) => JSON.parse(fs.readFileSync(path.join(book, 'text', f), 'utf8')).id === ID)), GOOD = fs.readFileSync(new URL('../ui/icon.png', import.meta.url));
fs.mkdirSync(path.join(book, 'assets'), { recursive: true }); fs.writeFileSync(path.join(book, 'assets', 'torn.png'), 'no picture'); fs.mkdirSync(root, { recursive: true });
const text = JSON.parse(fs.readFileSync(file, 'utf8')); text.blocks.splice(1, 0, { id: ID + ':901', kind: 'image', src: 'assets/torn.png', alt: 'A chart', width: 400, height: 200 }, { id: ID + ':902', kind: 'image', src: 'assets/none.png', alt: '', width: null, height: null }, { id: ID + ':903', kind: 'image', src: 'assets/small.png', alt: 'A small mark that stands at the foot of the page, and is described at some length', width: 120, height: 40 }, { id: ID + ':904', kind: 'image', src: 'assets/narrow.png', alt: '', width: 40, height: 400 }); fs.writeFileSync(file, JSON.stringify(text));
fs.writeFileSync(path.join(root, 'torn.png'), 'no picture'); fs.writeFileSync(path.join(root, 'Torn.md'), 'Before.\n\n![[torn.png|The harbour]]\n\n![[torn.png]]\n\nAfter, with a [link of some words](https://example.org/a).\n');

/** A page of the app that is no book. */
const other = async (hash) => { const p = await t.page('#reader/' + ID); await p.evaluate((x) => { location.hash = x; }, hash); return p; };

await check('a picture in a book that is none leaves words in its room, and no torn leaf', async () => {
  const p = await t.page('#reader/' + ID), plates = p.locator(`.book[data-text="${ID}"] .plate`); await p.waitForFunction((id) => document.querySelectorAll(`.book[data-text="${id}"] .pic-lost`).length === 4, ID);
  equal(await plates.evaluateAll((l) => l.slice(0, 2).map((x) => [x.innerText.trim(), x.querySelector('img').checkVisibility()])), [['This picture could not be shown: A chart', false], ['This picture could not be shown.', false]]);
  const room = await plates.first().locator('.pic-lost').boundingBox(); ok(Math.abs(room.width / room.height - 2) < .05, 'its room is as it was: ' + JSON.stringify(room)); ok(await plates.nth(2).locator('.pic-lost').evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const a = r.getBoundingClientRect(), b = e.getBoundingClientRect(); return a.bottom <= b.bottom && a.top >= b.top && b.bottom <= e.closest('.plate').getBoundingClientRect().bottom + 1; }), 'the words of a small one stand in their box'); const narrow = await plates.nth(3).locator('.pic-lost').boundingBox(); ok(Math.abs(narrow.height - 400) < 2, 'a narrow one takes the room it had: ' + narrow.height); await p.close();
});
await check('the same in a note, and it comes when it is mended', async () => {
  const p = await other('#human-memory/n/Torn.md'), lost = p.locator('.sheet .pic-lost'); await lost.nth(1).waitFor(); equal(await lost.allTextContents(), ['This picture could not be shown: The harbour', 'This picture could not be shown: torn.png']);
  fs.writeFileSync(path.join(root, 'torn.png'), GOOD); await p.waitForFunction(() => !document.querySelector('.sheet .pic-lost') && [...document.querySelectorAll('.sheet .md-embed img')].filter((i) => i.naturalWidth && i.checkVisibility()).length === 2);
  fs.writeFileSync(path.join(root, 'own.png'), 'none'); await p.evaluate(() => { location.hash = '#human-memory/n/own.png'; }); await p.locator('.ns-file .pic-lost').waitFor(); await p.close();
});
await check('a card on a canvas waits for its picture, and keeps no words once it is there', async () => {
  fs.writeFileSync(path.join(root, 'Late.canvas'), JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'late.png', x: 0, y: 0, width: 300, height: 200 }], edges: [] }));
  fs.writeFileSync(path.join(root, 'late.png'), 'no picture'); const p = await other('#human-memory/n/Late.canvas'); await p.locator('.cv-node').waitFor(); await p.waitForFunction(() => !document.querySelector('.cv-node img.cv-img'));
  await p.evaluate(() => new Promise((r) => setTimeout(r, 50))); equal(await p.locator('.cv-node .pic-lost').count(), 0); fs.writeFileSync(path.join(root, 'late.png'), GOOD);
  await p.waitForFunction(() => [...document.querySelectorAll('.cv-node img')].some((i) => i.naturalWidth && i.checkVisibility())); equal(await p.locator('.cv-node .pic-lost').count(), 0); await p.close();
});
await check('a word that may be misspelt has the ink of the theme under it', async () => {
  const p = await other('#human-memory/n/Torn.md'); await p.locator('.sheet').waitFor();
  for (const theme of ['mordant', 'tacet', 'engine']) for (const light of ['day', 'night']) {
    const [marks, ink] = await p.evaluate(async ([theme, light]) => { AX.userSetTheme(theme); AX.setLight(light); while (document.documentElement.dataset.theme !== theme || document.documentElement.dataset.light !== light || !document.querySelector('.sheet p')) await new Promise(requestAnimationFrame); const room = document.createElement('div'); room.innerHTML = '<textarea></textarea><div contenteditable="true"><p>A <em>wrod</em></p></div><i style="color: var(--accent)"></i>'; document.querySelector('.sheet').append(room);
      const of = (at) => { const s = getComputedStyle(room.querySelector(at), '::spelling-error'); return s.textDecorationStyle + ' ' + s.textDecorationColor; }, got = [['textarea', 'p', 'em'].map(of), getComputedStyle(room.querySelector('i')).color]; room.remove(); return got; }, [theme, light]);
    equal(marks, Array(3).fill('dotted ' + ink), theme + ' ' + light);
  } await p.close();
});
await check('a link that is carried goes along as its words, and leaves nothing on the page', async () => {
  const p = await other('#human-memory/n/Torn.md'); await p.locator('.sheet a', { hasText: 'link of some words' }).waitFor();
  await p.waitForFunction(() => { const all = [...document.querySelectorAll('.sheet .md-embed img')]; return all.length === 2 && all.every((i) => i.naturalWidth || i.nextElementSibling?.matches('.pic-lost')); });   // the link stands under two pictures, and moves when they come
  await p.evaluate(() => { window.slips = []; const own = DataTransfer.prototype.setDragImage; DataTransfer.prototype.setDragImage = function (el, ...at) { window.slips.push([el.className, el.textContent, el.isConnected]); return own.call(this, el, ...at); }; });
  for (const link of [p.locator('.sheet a', { hasText: 'link of some words' }), p.locator('#places a.place').first()]) { const had = await p.evaluate(() => window.slips.length); /* a link that has moved away from under the hand is taken up again */ for (let n = 0; n < 5 && await p.evaluate(() => window.slips.length) === had; n++) { const b = await link.boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.mouse.move(b.x + 60, b.y + 90, { steps: 6 }); await p.mouse.up(); await p.evaluate(() => new Promise((r) => setTimeout(r, 100))); } }
  await p.waitForFunction(() => window.slips.length >= 2 && !document.querySelector('.carried-slip')); equal(await p.evaluate(() => [...new Set(window.slips.map((x) => JSON.stringify(x)))].map((x) => JSON.parse(x))), [['carried-slip', 'link of some words', true], ['carried-slip', 'Library', true]]); await p.close();
});
await check('no box has the corner of the system, and the tick of the first page is the page\'s', async () => {
  const p = await other('#library'); await p.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<div class="note editing" id="try" style="position:fixed;inset:0 auto auto 0;width:300px;z-index:99"><textarea class="note-input"></textarea></div>'); });
  const box = p.locator('#try textarea'), tall = () => box.evaluate((e) => e.offsetHeight), low = await tall(); equal(await box.evaluate((e) => getComputedStyle(e).resize), 'none'); await box.fill('one\ntwo\nthree\nfour\nfive\nsix\nseven\neight'); ok(await tall() > low + 20, 'it grows with the words');
  const q = await p.context().newPage(); await q.setContent(`<style>${fs.readFileSync(new URL('../desktop/welcome/welcome.css', import.meta.url), 'utf8')}</style><body style="--accent: rgb(200, 0, 0)"><input type="checkbox" class="starter-check">`); const tick = q.locator('input'), look = () => tick.evaluate((e) => { const s = getComputedStyle(e); return [s.appearance, s.backgroundImage]; });
  equal(await look(), ['none', 'none']); await tick.focus(); await q.keyboard.press('Space'); ok(await tick.isChecked()); ok((await look())[1].includes('rgb(200, 0, 0)')); await p.close();
});
await t.finish();
