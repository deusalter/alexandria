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
fs.mkdirSync(path.join(dir, 'assets'), { recursive: true }); fs.writeFileSync(path.join(dir, 'assets', 'chart.png'), png(2000, 1250)); fs.writeFileSync(path.join(dir, 'assets', 'leaf.png'), png(120, 60)); fs.writeFileSync(path.join(dir, 'assets', 'plan.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><rect width="90" height="40"/></svg>');
const text = JSON.parse(fs.readFileSync(file, 'utf8')); text.blocks.push({ id: ID + ':903', kind: 'image', src: 'assets/plan.svg', alt: 'A plan', width: null, height: null }); text.blocks.splice(1, 0, { id: ID + ':901', kind: 'image', src: 'assets/chart.png', alt: 'A chart of the Line', caption: 'The Line, and the whales on it.' }, { id: ID + ':902', kind: 'image', src: 'assets/leaf.png', alt: 'A leaf' }); fs.writeFileSync(file, JSON.stringify(text));

const open = async (o = {}) => { const p = await t.page('#reader/' + ID, { scroll: true, ...o }); await p.waitForFunction(() => [...document.querySelectorAll('.book[data-text="t-moby-dick-44"] .plate img')].filter((i) => i.naturalWidth).length >= 2); return p; };
const now = (p) => p.evaluate(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; }, on = document.querySelector('.near-plate'), own = document.querySelector('.plate img[role=button]'), ch = own?.closest('.book'); return { open: !on.hidden && on.classList.contains('here'), pic: r('.near-pic'), stage: r('.near-stage'), own: r('.plate img[role=button]'), lent: getComputedStyle(own).opacity, size: document.querySelector('.near-foot button').textContent, top: Math.round(document.querySelector('.page-run').scrollTop - (ch?.offsetTop || 0)), on: document.activeElement === own ? 'own' : document.activeElement.textContent.slice(0, 20) || document.activeElement.className }; });
const gone = (p) => p.waitForFunction(() => document.querySelector('.near-plate').hidden), PIC = '.plate img[role=button]', THEMES = fs.readdirSync(new URL('../ui/themes', import.meta.url));

await check('a picture larger than the column can be pressed, an ornament cannot', async () => {
  const p = await open(); equal(await p.evaluate(() => [...document.querySelectorAll('.book[data-text="t-moby-dick-44"] .plate img')].slice(0, 2).map((i) => [i.getAttribute('role'), i.tabIndex, i.alt])), [['button', 0, 'A chart of the Line'], [null, -1, 'A leaf']], 'which');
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
await check('what lies behind it stays where it was: the wheel over the top bar, and Alt with a key, which closes it first', async () => {
  const p = await open(); await p.click(PIC); const { top } = await now(p); await p.mouse.move(640, 20); await p.mouse.wheel(0, 600); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); let s = await now(p); equal([s.open, s.top], [true, top], 'the page has moved behind it');
  await p.keyboard.press('Alt+c'); await p.waitForFunction(() => document.querySelector('.near-plate').hidden && !document.querySelector('aside[aria-label="Contents"]').hidden); equal((await now(p)).lent, '1', 'it is not back on its page'); await p.keyboard.press('Escape');
  await p.focus(PIC); await p.keyboard.press('Enter'); await p.waitForFunction(() => !document.querySelector('.near-plate').hidden); await p.keyboard.press('Alt+b'); await gone(p); equal(await p.evaluate((pic) => [document.activeElement === document.querySelector(pic), /^Bookmarked/.test(document.querySelector('.read-foot').textContent) || !!document.querySelector('.read-foot [aria-pressed=true]')], PIC), [true, true], 'a bookmark takes nothing from the keyboard'); await p.close();
});
await check('closed while it is held, it opens with an open hand; its button says what it does; opened again at once, it does not stand on the page as well', async () => {
  const p = await open({ reduced: false }), still = () => p.waitForFunction(() => { const e = document.querySelector('.near-plate'); return !e.getAnimations({ subtree: true }).length; }), tip = () => p.locator('.near-foot button').first().getAttribute('title'); await p.focus(PIC); await p.keyboard.press('Enter'); await still(); equal(await tip(), 'Enlarge (Z)'); await p.keyboard.press('z'); await still(); equal(await tip(), 'Whole (Z)');
  await p.mouse.move(600, 300); await p.mouse.down(); await p.mouse.move(640, 330, { steps: 4 }); equal(await p.locator('.near-stage.held').count(), 1, 'held'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); equal(await p.locator('.near-stage.held').count(), 0, 'let go'); await p.mouse.up(); await gone(p);
  await p.evaluate((s) => { const i = document.querySelector(s), press = (key) => i.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); i.focus(); press('Enter'); press('Escape'); i.focus(); press('Enter'); }, PIC); await still(); await p.evaluate(() => new Promise((r) => setTimeout(r, 60))); const s = await now(p); equal([s.open, s.lent], [true, '0'], 'it stands in both places'); await p.close();
});
await check('a drawing that gives no size can be pressed; in pages, Z leaves a picture of the next page alone', async () => {
  const p = await open(); await p.evaluate((id) => AX.state.page.flow.go(id, { block: id + ':903' }), ID); await p.waitForFunction(() => document.querySelector('.plate img[alt="A plan"]')?.getAttribute('role') === 'button');
  await p.evaluate((id) => { const f = AX.state.page.flow; f.setType({ ...f.type, turned: true, chars: 40, size: 17 }); return f.go(id); }, ID); let beside = 0;
  for (let i = 0; i < 5; i++) {
    const way = await p.evaluate(() => { document.activeElement.blur(); const f = AX.state.page.flow, box = document.querySelector('.page-run').getBoundingClientRect(); return [...document.querySelectorAll('.plate img[role=button]')].map((i) => { const r = i.getBoundingClientRect(); return { name: i.alt, seen: !!f.active.seen(i), room: r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 }; }); });
    await p.keyboard.press('z'); const got = await p.evaluate(() => (document.querySelector('.near-plate').hidden ? null : document.querySelector('.near-pic').alt)); equal(got, way.find((w) => w.seen)?.name ?? null, 'page ' + (i + 1) + ', not the one in sight: ' + JSON.stringify(way)); if (!way.some((w) => w.seen) && way.some((w) => w.room)) beside++;
    if (got) { await p.keyboard.press('Escape'); await gone(p); } await p.evaluate(() => AX.state.page.flow.turn(1));
  }
  equal(beside, 0, 'an open book shows nothing of the next page beside it'); await p.close();
});
await check('pressing Ctrl+\\ twice while a picture is open keeps #main raised so the left edge still reaches the picture', async () => {
  const p = await open();
  await p.evaluate((id) => { const f = AX.state.page.flow; f.setType({ ...f.type, turned: true }); return f.go(id); }, ID);
  await p.waitForSelector('.book.turned .plate img[role=button]');
  await p.click(PIC);
  await p.waitForFunction(() => !document.querySelector('.near-plate')?.hidden);
  await p.keyboard.press('Control+\\');
  await p.waitForFunction(() => !document.documentElement.dataset.railFolded || document.documentElement.dataset.railPeek === 'true', null, { timeout: 3000 });
  await p.keyboard.press('Control+\\');
  await p.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek, null, { timeout: 3000 });
  const raised = await p.evaluate(() => {
    const main = document.getElementById('main');
    const hit = document.elementFromPoint(4, Math.round(innerHeight / 2));
    return {
      plateOpen: main.classList.contains('plate-open'),
      zIndex: parseInt(getComputedStyle(main).zIndex, 10) || 0,
      hitsPlate: Boolean(hit && document.querySelector('.near-plate')?.contains(hit)),
    };
  });
  ok(raised.plateOpen && raised.zIndex >= 35 && raised.hitsPlate, 'left edge must still hit the open picture after Ctrl+\\ twice: ' + JSON.stringify(raised));
  await p.mouse.click(4, Math.round(p.viewportSize().height / 2));
  await gone(p);
  equal(await p.evaluate(() => !document.documentElement.dataset.railPeek), true, 'pressing the left edge over the picture must close the picture, not open the bar');
  await p.close();
});
await t.finish();
