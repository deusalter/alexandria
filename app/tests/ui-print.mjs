#!/usr/bin/env node
// UI test: what is printed is the note, the days or the chapter that is open, whole and in black, and nothing of the window.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok, openReader } from './helpers/reader.mjs';

const ID = 't-moby-dick-44', t = await openReader(['w-moby-dick']), check = t.runner.check, root = path.join(t.dir, 'memory', 'notes'); fs.mkdirSync(root, { recursive: true });
const row = '| ' + Array.from({ length: 14 }, (_, i) => 'something' + i).join(' | ') + ' |';
fs.writeFileSync(path.join(root, 'Long.md'), `The first words.\n\n${row}\n${'|---'.repeat(14)}|\n${row}\n\n${Array.from({ length: 90 }, (_, i) => `Paragraph number ${i} of it.`).join('\n\n')}\n\nThe very last words.\n`);
const yours = path.join(t.dir, 'memory', 'yours'); fs.mkdirSync(yours, { recursive: true }); for (const [d, words] of [['2025-03-04', 'Fog on the estuary.'], ['2025-03-01', 'Rain, and then more of it.\n\n'.repeat(40) + 'It ended at night.']]) fs.writeFileSync(path.join(yours, d + '.md'), `---\nid: h-${d}\ndate: ${d}\ntitle: ${d}\n---\n\n${words}\n`);
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
/** The pages that come out of the printer: { words, right } for each, right being how far to the right anything stands, of the sheet's width. */
async function printed(p) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await p.pdf({ preferCSSPageSize: true, format: 'A4' })), verbosity: 0 }).promise, out = [];
  for (let n = 1; n <= doc.numPages; n++) { const page = await doc.getPage(n), { items } = await page.getTextContent(), w = page.getViewport({ scale: 1 }).width; out.push({ words: items.map((x) => x.str).join(' ').replace(/\s+/g, ' '), right: Math.max(...items.filter((x) => x.str.trim()).map((x) => (x.transform[4] + x.width) / w)) }); }
  return out;
}
const window_ = /Discoveries|Settings|Templates|Bookmark/;

await check('a note is printed whole, with its name, and a wide table stays on the sheet', async () => {
  const p = await t.page('#reader/' + ID); await p.evaluate(() => { AX.setLight('night'); location.hash = '#human-memory/n/Long.md'; }); await p.locator('.sheet', { hasText: 'The very last words.' }).waitFor();
  const all = await printed(p), words = all.map((x) => x.words).join(' '); ok(all.length > 2, all.length + ' pages'); ok(words.startsWith('Long'), words.slice(0, 80)); ok(words.includes('The very last words.')); for (let i = 0; i < 90; i++) ok(words.includes(`number ${i} of`), 'paragraph ' + i);
  ok(!window_.test(words), 'something of the window'); ok(all.every((x) => x.right <= 1), 'something is cut off at the right'); await p.emulateMedia({ media: 'print' });
  equal(await p.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector('.sheet p')).color]), ['rgb(255, 255, 255)', 'rgb(17, 17, 17)'], 'black on white, at night too');
  await p.emulateMedia({ media: 'screen' }); ok(await p.locator('#head').isVisible(), 'the window is as it was'); await p.close();
});
for (const turned of [false, true]) await check('a chapter is printed whole, read ' + (turned ? 'in pages' : 'as one long page'), async () => {
  const p = await t.page('#reader/' + ID); if (turned) { await p.evaluate(() => { const f = AX.state.page.flow; return f.setType({ ...f.type, turned: true }); }); await p.waitForSelector('.book.turned'); }
  const dir = path.join(t.dir, 'books', 'w-moby-dick', 'text'), want = fs.readdirSync(dir).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))).find((x) => x.id === ID).blocks.filter((x) => x.kind === 'p'), plain = (x) => x.replace(/[^a-z]/gi, '');
  const all = await printed(p), words = plain(all.map((x) => x.words).join('')); ok(all.length > 2, all.length + ' pages'); ok(!window_.test(all.map((x) => x.words).join(' ')), 'something of the window');
  for (const b of want.slice(1)) ok(words.includes(plain(b.text).slice(-60)), 'not there: ' + b.text.slice(-60)); await p.close();
});
await check('the days are printed one under the other', async () => {
  const p = await t.page('#reader/' + ID); await p.evaluate(() => { location.hash = '#human-memory/days'; }); await p.locator('.db', { hasText: 'It ended at night.' }).waitFor();
  const all = await printed(p), words = all.map((x) => x.words).join(' '); ok(all.length > 1, all.length + ' pages'); ok(words.includes('Fog on the estuary.') && words.includes('It ended at night.'), words.slice(0, 300)); ok(!window_.test(words), 'something of the window'); await p.close();
});
await t.finish();
