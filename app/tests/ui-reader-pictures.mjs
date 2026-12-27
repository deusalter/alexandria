// A drawing on white paper, by day: its white becomes the paper of the page, in every theme, scrolled and turned.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { openReader, ok } from './helpers/reader.mjs';

const THEMES = ['mordant', 'legenda', 'glossa', 'tacet', 'zwischenraum', 'fairsheet', 'selvedge', 'habitus', 'lucubration', 'proof', 'engine'];
const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xEDB88320 : c >>> 1; } return ~c >>> 0; };
const chunk = (name, data) => { const b = Buffer.concat([Buffer.from(name), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(crc(b)); return Buffer.concat([n, b, c]); };
/** A white sheet with one black line across its middle. */
export function drawing(w, h) {
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc((w + 1) * h, 255); for (let y = 0; y < h; y++) rows[y * (w + 1)] = 0; rows.fill(0, (w + 1) * (h >> 1) + 1, (w + 1) * ((h >> 1) + 1));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
/** The colour of one point of a picture of the page. */
function point(png) {
  const parts = []; let at = 8, type = 0; while (at < png.length) { const n = png.readUInt32BE(at), name = png.toString('latin1', at + 4, at + 8); if (name === 'IHDR') type = png[at + 17]; if (name === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + n)); at += n + 12; }
  ok(type === 2 || type === 6, 'a picture in colours'); return [...zlib.inflateSync(Buffer.concat(parts)).subarray(1, 4)];   // the first point of the first row is written as it is, whatever the filter
}
const BOOK = 'w-heart-of-darkness', t = await openReader([BOOK]), dir = path.join(t.dir, 'books', BOOK), file = path.join(dir, 'text', '002.json');
const ch = JSON.parse(fs.readFileSync(file, 'utf8')), png = drawing(400, 300), src = `assets/${createHash('sha256').update(png).digest('hex')}.png`;
fs.mkdirSync(path.join(dir, 'assets'), { recursive: true }); fs.writeFileSync(path.join(dir, src), png);
ch.blocks.splice(1, 0, { id: ch.blocks[0].id + '-drawing', kind: 'image', src, alt: 'A line', width: 400, height: 300, text: '' }); fs.writeFileSync(file, JSON.stringify(ch));
// Another chapter has a drawing after every second paragraph.
const many = path.join(dir, 'text', '003.json'), full = JSON.parse(fs.readFileSync(many, 'utf8'));
full.blocks = full.blocks.slice(0, 40).flatMap((b, i) => i % 2 ? [b, { id: b.id + '-drawing', kind: 'image', src, alt: 'A line', width: 400, height: 300, text: '', ...(i % 4 === 1 && { caption: 'A line across a sheet' }) }] : [b]); fs.writeFileSync(many, JSON.stringify(full));

for (const turned of [false, true]) {
  const set = await t.page('#reader/' + ch.id); await set.evaluate((v) => AX.store.set('type', { turned: v }), turned); await set.reload(); await set.waitForSelector(turned ? '.book.turned .blk' : '.book.scrolled .blk'); await set.waitForTimeout(600); await set.close();
  await t.together(THEMES.map((theme) => () => t.runner.check(`${theme}: the white of a drawing is the paper of the page, ${turned ? 'turned' : 'scrolled'}`, async () => {
    const p = await t.page(`#reader/${ch.id}?at=${ch.blocks[2].id}`, { query: `?theme=${theme}&light=day` }); await p.waitForFunction(() => { const i = document.querySelector('.plate img'); return i?.complete && i.naturalWidth; });
    if (!turned) await p.evaluate(() => document.querySelector('.plate').scrollIntoView({ block: 'center' })); else await p.evaluate(() => { const { page } = AX.state, el = document.querySelector('.plate'); page.flow.reveal(page, el); });
    const spot = () => p.evaluate(() => { const r = document.querySelector('.plate img').getBoundingClientRect(); return r.left > 0 && r.right < innerWidth && r.top > 0 && r.top < innerHeight ? [r.left, r.top, r.width, r.height] : null; });
    let b = null; for (let i = 0; i < 40 && !b; i++, await p.waitForTimeout(50)) b = await spot(); ok(b, 'the drawing is in sight');
    const colour = async (x, y) => point(await p.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 2, height: 2 } })), y = b[1] + b[3] * .3, on = await colour(b[0] + 12, y), beside = await colour(b[0] - 12, y);
    ok(on.every((v, i) => Math.abs(v - beside[i]) <= 5), `on the drawing ${on}, beside it ${beside}`);
  })));
}
await t.runner.check('on pages that turn no drawing leaves a hole it could have filled, and the lines under it stay level', async () => {
  for (const [w, h] of [[1280, 800], [1920, 1080]]) {
    const p = await t.page('#reader/' + full.id, { w, h }); await p.waitForSelector('.book.turned'); await p.waitForFunction(() => AX.state.page.flow?.place());
    const seen = await p.evaluate(() => {
      const { page } = AX.state, { geo } = page.flow, c = page.col.getBoundingClientRect(), out = { plates: 0, smaller: 0, holes: [], uneven: [] };
      for (const el of page.col.querySelectorAll('.plate')) {
        const above = [...el.previousElementSibling.getClientRects()].at(-1), at = el.getBoundingClientRect(), own = Math.min(300, geo.measure * .75), high = el.querySelector('img').getBoundingClientRect().height, more = at.height - high;
        out.plates++; if (high < own - 2 && Math.abs(at.top - c.top) < 4) out.holes.push('smaller for nothing'); if (high < own - 2) out.smaller++; if (high < own * .54) out.holes.push('too small ' + high);
        if (at.left - above.left > geo.measure && c.top + geo.pageH - above.bottom - 2 * geo.line - more > Math.max(own * .56, geo.line * 5)) out.holes.push(Math.round(c.top + geo.pageH - above.bottom));
      }
      for (const el of page.col.querySelectorAll('.plate + p.blk')) { const d = (el.getClientRects()[0].top - c.top) / geo.line, off = Math.abs(d - Math.round(d)); if (off > .06) out.uneven.push(off.toFixed(2)); }
      return out;
    });
    ok(seen.plates === 20 && seen.smaller > 0 && !seen.holes.length && !seen.uneven.length, `${w}: ${JSON.stringify(seen)}`); await p.close();
  }
});
await t.runner.check('they have their own size again when the text scrolls', async () => {
  const p = await t.page('#reader/' + full.id); await p.waitForSelector('.book.turned'); await p.waitForFunction(() => AX.state.page.flow?.place()); const high = () => p.locator('.plate img').evaluateAll((all) => all.filter((x) => x.getBoundingClientRect().height < 290).length);
  ok(await high() > 0, 'some are smaller'); await p.evaluate(() => { const { flow } = AX.state.page; flow.setType({ ...flow.type, turned: false }); }); ok(await high() === 0, 'all are large'); await p.close();
});
await t.runner.check('a chapter full of drawings is laid only a few times', async () => {
  const p = await t.page('#reader/' + full.id); await p.waitForSelector('.book.turned'); await p.waitForFunction(() => AX.state.page.flow?.place());
  const reads = await p.evaluate(() => { // each picture's place is asked once for each time the page is laid
    const { page } = AX.state, real = Element.prototype.getBoundingClientRect, one = page.col.querySelectorAll('.plate')[7]; let n = 0; Element.prototype.getBoundingClientRect = function () { if (this === one) n++; return real.call(this); };
    try { page.flow.reflow(); } finally { Element.prototype.getBoundingClientRect = real; } return n;
  }); ok(reads > 0 && reads <= 24, `${reads} times`); await p.close();
});
await t.finish();
