// A picture in a book, brought nearer: it leaves its place on the page, grows under the hand, and goes back.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { openReader, equal, ok } from './helpers/reader.mjs';

/** A made-up picture of this size: squares, so that it is not one colour. */
function png(w, h) {
  const row = (y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, (_, x) => ((x >> 6) + (y >> 6)) % 2 ? 40 : 210))]), table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const sum = (b) => { let c = ~0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; }, part = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(sum(body)); return Buffer.concat([n, body, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, (_, y) => row(y))))), part('IEND', Buffer.alloc(0))]);
}
const t = await openReader(['w-moby-dick']), check = t.runner.check, ID = 't-moby-dick-44', dir = path.join(t.dir, 'books', 'w-moby-dick'), file = path.join(dir, 'text', fs.readdirSync(path.join(dir, 'text')).find((f) => JSON.parse(fs.readFileSync(path.join(dir, 'text', f), 'utf8')).id === ID));
fs.mkdirSync(path.join(dir, 'assets'), { recursive: true }); fs.writeFileSync(path.join(dir, 'assets', 'chart.png'), png(2000, 1250)); fs.writeFileSync(path.join(dir, 'assets', 'leaf.png'), png(120, 60));
const text = JSON.parse(fs.readFileSync(file, 'utf8')); text.blocks.splice(1, 0, { id: ID + ':901', kind: 'image', src: 'assets/chart.png', alt: 'A chart of the Line', caption: 'The Line, and the whales on it.' }, { id: ID + ':902', kind: 'image', src: 'assets/leaf.png', alt: 'A leaf' }); fs.writeFileSync(file, JSON.stringify(text));

const open = async (o) => { const p = await t.page('#reader/' + ID, o); await p.waitForFunction(() => [...document.querySelectorAll('.book[data-text="t-moby-dick-44"] .plate img')].filter((i) => i.naturalWidth).length === 2); return p; };
const now = (p) => p.evaluate(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; }, on = document.querySelector('.near-plate'), own = document.querySelector('.plate img[role=button]'); return { open: !on.hidden && on.classList.contains('here'), pic: r('.near-pic'), stage: r('.near-stage'), own: r('.plate img[role=button]'), lent: getComputedStyle(own).opacity, size: document.querySelector('.near-foot button').textContent, top: document.querySelector('.page-run').scrollTop, on: document.activeElement === own ? 'own' : document.activeElement.textContent.slice(0, 20) || document.activeElement.className }; });
const gone = (p) => p.waitForFunction(() => document.querySelector('.near-plate').hidden), PIC = '.plate img[role=button]', THEMES = fs.readdirSync(new URL('../ui/themes', import.meta.url));

await check('a picture larger than the column can be pressed, an ornament cannot', async () => {
  const p = await open(); equal(await p.evaluate(() => [...document.querySelectorAll('.book[data-text="t-moby-dick-44"] .plate img')].map((i) => [i.getAttribute('role'), i.tabIndex, i.alt])), [['button', 0, 'A chart of the Line'], [null, -1, 'A leaf']], 'which');
  await p.close();
});
await check('pressed, it stands alone and whole, with its words; pressed again it is larger where you pressed, and follows the hand', async () => {
  const p = await open(), before = await now(p); await p.click(PIC); let s = await now(p);
  const { top } = s; ok(s.open && s.lent === '0', 'it is not taken from the page'); ok(s.pic.w > before.own.w * 1.3 && s.pic.x > s.stage.x && s.pic.r < s.stage.r && s.pic.y > s.stage.y && s.pic.b < s.stage.b, 'not larger, or not whole: ' + JSON.stringify(s)); equal(await p.textContent('.near-name'), 'The Line, and the whales on it.', 'its words'); equal(await p.getAttribute('.near-plate', 'aria-label'), 'A chart of the Line', 'its name');
  const at = { x: s.pic.x + s.pic.w * .75, y: s.pic.y + s.pic.h * .3 }; await p.mouse.click(at.x, at.y); s = await now(p); equal(s.size, 'Whole', 'closer'); ok(s.pic.w >= 1999, 'not as large as it was drawn: ' + s.pic.w);
  ok(Math.abs((at.x - s.pic.x) / s.pic.w - .75) < .01 && Math.abs((at.y - s.pic.y) / s.pic.h - .3) < .01, 'what was pressed has moved away'); const was = s.pic;
  await p.mouse.move(600, 300); await p.mouse.down(); await p.mouse.move(640, 330, { steps: 4 }); await p.mouse.up(); s = await now(p); ok(Math.abs(s.pic.x - was.x - 40) < 1.5 && Math.abs(s.pic.y - was.y - 30) < 1.5, 'it does not follow the hand'); equal(s.size, 'Whole', 'a hand that moved it did not press it');
  await p.mouse.move(600, 300); await p.mouse.down(); await p.mouse.move(6000, 3000, { steps: 3 }); await p.mouse.up(); s = await now(p); ok(s.pic.x < s.stage.x + 60 && s.pic.y < s.stage.y + 60, 'it can be thrown off the page');
  await p.mouse.click(600, 300); s = await now(p); equal(s.size, 'Enlarge', 'the whole again'); await p.mouse.click(s.stage.x + 6, s.stage.y + 6); await gone(p); s = await now(p); equal([s.lent, s.top, s.on], ['1', top, 'own'], 'back in its place, and the keyboard with it'); await p.close();
});
await check('by keyboard: Enter on it or Z, arrows, Escape twice, and no key turns the page behind', async () => {
  const p = await open(); await p.focus(PIC); const { top } = await now(p); await p.keyboard.press('Enter'); let s = await now(p); ok(s.open, 'Enter'); await p.keyboard.press('c'); await p.keyboard.press('PageDown'); await p.keyboard.press('ArrowDown'); s = await now(p); ok(s.open && s.top === top && await p.locator('aside[aria-label="Contents"]').isHidden(), 'a key went to the page behind');
  await p.keyboard.press('z'); const near = await now(p); await p.keyboard.press('ArrowRight'); s = await now(p); equal(near.size, 'Whole', 'z'); ok(near.pic.x - s.pic.x > 40, 'an arrow'); for (const [arrow, way, by] of [['ArrowLeft', 'x', 1], ['ArrowDown', 'y', -1], ['ArrowUp', 'y', 1]]) { const was = (await now(p)).pic; await p.keyboard.press(arrow); ok(((await now(p)).pic[way] - was[way]) * by > 40, arrow); } const seen = []; for (let i = 0; i < 3; i++) { await p.keyboard.press('Tab'); seen.push((await now(p)).on); } equal(seen, ['Whole', 'Close', 'Whole'], 'Tab goes round');
  await p.keyboard.press('Escape'); s = await now(p); equal([s.open, s.size], [true, 'Enlarge'], 'the whole first'); await p.keyboard.press('Escape'); await gone(p); equal((await now(p)).on, 'own', 'the keyboard is where it was');
  await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press('z'); ok((await now(p)).open, 'Z takes the one in sight'); await p.keyboard.press('Control+f'); await p.waitForFunction(() => document.querySelector('.near-plate').hidden && !document.querySelector('aside[aria-label="Contents"]').hidden); await p.close();
});
await check('at night it gives less light than on the page once it fills the window, in every theme', async () => {
  const p = await open(), light = () => p.evaluate(() => { const of = (s) => { const c = getComputedStyle(document.querySelector(s)); return [c.filter, c.mixBlendMode]; }; return { page: of('.plate img[role=button]'), near: of('.near-pic') }; });
  for (const theme of THEMES) {
    await p.evaluate((t) => Object.assign(document.documentElement.dataset, { theme: t, light: 'night' }), theme); await p.focus(PIC); await p.keyboard.press('Enter'); let s = await light(); equal(s.near, s.page, theme + ': whole, it is as on the page');
    await p.keyboard.press('z'); s = await light(); equal([s.page[0], s.near[0]], ['brightness(0.86)', 'brightness(0.82)'], theme + ': close'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await gone(p);
  }
  await p.evaluate(() => { document.documentElement.dataset.light = 'day'; }); await p.focus(PIC); await p.keyboard.press('Enter'); await p.keyboard.press('z'); const s = await light(); equal(s.near, s.page, 'by day it is as on the page'); await p.close();
});
await check('in pages too, with its flight, and when the chapter is left meanwhile', async () => {
  const p = await open({ reduced: false }); await p.evaluate((id) => { const f = AX.state.page.flow; f.setType({ ...f.type, turned: true }); return f.go(id, { block: id + ':901' }); }, ID); await p.keyboard.press('z'); await p.waitForFunction(() => { const e = document.querySelector('.near-plate'); return !e.hidden && !e.getAnimations({ subtree: true }).length; }); const s = await now(p), sheet = await p.evaluate(() => AX.state.page.flow.place().sheet); ok(s.open && s.pic.w > s.own.w, 'larger');
  await p.keyboard.press(' '); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await gone(p); equal([await p.evaluate(() => AX.state.page.flow.place().sheet), (await now(p)).lent], [sheet, '1'], 'the same page');
  await p.keyboard.press('z'); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-45'; }); await p.waitForFunction(() => AX.state.page.id === 't-moby-dick-45' && document.querySelector('.near-plate').hidden); await p.close();
});
await t.finish();
