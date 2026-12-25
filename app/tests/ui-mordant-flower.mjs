// Mordant's Reader: the flower at the head of a chapter shows how much you marked there, and the vine leaves at your notes.
import { equal, ok, openReader, select } from './helpers/reader.mjs';

const t = await openReader(['w-phaedrus', 'w-moby-dick']), check = t.runner.check, CH = 't-moby-dick-42';
const chosen = (p, light = 'day') => p.evaluate((l) => { AX.userSetTheme('mordant', { quiet: true }); if (document.documentElement.dataset.light !== l) document.documentElement.dataset.light = l; }, light);
const flower = (p) => p.evaluate((id) => { const v = document.querySelector(`.book[data-text="${id}"] .m-vine`); return { open: v.querySelectorAll('.m-open').length, bud: v.querySelectorAll('.m-bud').length }; }, CH);
const stands = (p, open, bud) => p.waitForFunction(([id, o, b]) => { const v = document.querySelector(`.book[data-text="${id}"] .m-vine`); return v && v.querySelectorAll('.m-open').length === o && v.querySelectorAll('.m-bud').length === b; }, [CH, open, bud], { timeout: 8000 }).catch(async () => { throw new Error(`expected ${open} open and ${bud} in bud, there is ${JSON.stringify(await flower(p))}`); });

await check('a chapter you marked nothing in has a bud; each passage you mark opens a blossom, and one you take back closes again', async () => {
  const p = await t.page('#reader/' + CH); await chosen(p); await stands(p, 0, 1);
  await select(p, CH + ':1', 'What the white whale was to Ahab'); await p.keyboard.press('m'); await stands(p, 1, 0);
  await select(p, CH + ':2', 'Aside from those'); await p.keyboard.press('m'); await stands(p, 2, 0);
  await select(p, CH + ':2', 'Aside from those'); await p.keyboard.press('m'); await stands(p, 1, 0); await p.close();
});
await check('a blossom, a bud and a leaf are painted, and nothing flat is left under the paint', async () => {
  const p = await t.page('#reader/' + CH); await chosen(p); await p.waitForSelector('.m-vine .m-tint', { state: 'attached' });
  await p.waitForFunction(() => [...document.querySelectorAll('.m-vine .m-tint')].every((e) => e.getAttribute('href')?.startsWith('data:image/png') && !e.previousElementSibling)); await p.close();
});
await check('a leaf in colour grows out of the stem at your note; at a footnote of the book the leaves are bare', async () => {
  const p = await t.page('#reader/' + CH); await chosen(p); await select(p, CH + ':2', 'more obvious'); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Mine.'); await p.keyboard.press('Escape');
  await p.waitForFunction((id) => document.querySelectorAll(`.book[data-text="${id}"] .m-vine .m-leaf:has(.m-tint)`).length === 3, CH); // one below the flower, two at the note
  const off = await p.evaluate((id) => {
    const v = document.querySelector(`.book[data-text="${id}"] .m-vine`), stem = v.querySelector('path'), M = v.getScreenCTM(), all = [...v.querySelectorAll('.m-leaf:has(.m-tint)')].slice(0, -1), note = document.querySelector(`.book[data-text="${id}"] .margin.right .note`).getBoundingClientRect(), long = stem.getTotalLength();
    return all.map((e) => { const q = ((m) => ({ x: m.a * -13 + m.e, y: m.b * -13 + m.f }))(e.getScreenCTM()); let near = 1e9; for (let s = 0; s < long; s += 2) { const s0 = stem.getPointAtLength(s), r = Math.hypot(s0.x + M.e - q.x, s0.y + M.f - q.y); if (r < near) near = r; } return [near, Math.abs(q.y - note.top)]; });
  }, CH);
  ok(off.length === 2 && off.every(([stem, note]) => stem < 4 && note < 40), 'from the stem and from the note: ' + JSON.stringify(off)); ok(await p.evaluate(() => document.querySelectorAll('.m-vine .m-leaf:not(:has(.m-tint))').length) >= 2, 'the footnotes have their leaves');
  // A note written later at an earlier place comes first once the page is read again, and each still has its colour.
  const five = () => p.waitForFunction((id) => document.querySelectorAll(`.book[data-text="${id}"] .m-vine .m-leaf:has(.m-tint)`).length === 5, CH);
  const tints = () => p.evaluate((id) => { const at = (e) => e.getBoundingClientRect().top; return [...document.querySelectorAll(`.book[data-text="${id}"] .m-leaf:has(.m-tint)`)].slice(0, -1).sort((a, b) => at(a) - at(b)).map((e) => e.querySelector('.m-tint').dataset.cell); }, CH);
  await select(p, CH + ':1', 'What the white whale'); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Before it.'); await p.keyboard.press('Escape'); await five();
  await p.waitForFunction(() => AX.state.page.chapter.marks.filter((m) => m.note).length === 2 && AX.state.page.chapter.marks.every((m) => !m.draft)); const was = await tints(); await p.reload(); await p.waitForFunction(() => window.AX?.state.page); await chosen(p); await five(); equal(await tints(), was, 'the same colours after a reload'); await p.close();
});
await check('when pages are turned, the flower stands where the chapter begins and on no other page', async () => {
  const p = await t.page('#reader/' + CH); await chosen(p); await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await p.waitForFunction(() => document.querySelector('.m-vine :is(.m-open, .m-bud)'));
  await p.keyboard.press('ArrowRight'); await p.waitForFunction(() => document.querySelector('.m-vine') && !document.querySelector('.m-vine :is(.m-open, .m-bud)'));
  await p.keyboard.press('ArrowLeft'); await p.waitForFunction(() => document.querySelector('.m-vine :is(.m-open, .m-bud)')); await p.evaluate(() => AX.state.page.flow.setType({ turned: false })); await p.close();
});
await check('by day no colour from behind shows through the sheet you read from', async () => {
  const p = await t.page('#reader/' + CH); await chosen(p);
  equal(await p.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(document.querySelector('.reading-body'), '::after').backgroundColor; c.fillRect(0, 0, 1, 1); return c.getImageData(0, 0, 1, 1).data[3]; }), 255, 'opaque'); await p.close();
});
await t.finish();
