// Long chapters entered directly in Pages should give input a turn while
// choosing lines, and keep the same words and page numbers as a full reflow.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';
import { readings } from './looks/reading-year.mjs';

const t = await openReader([]);
t.timezoneId = 'UTC';
const dir = path.join(t.dir, 'books', 'w-island');
fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ id: 'w-island', title: 'Island' }));
const text = 'We came over the rise on the fourth day. The view down the valley was clear and for the first time we could see the river winding north to the sea. ';
const blocks = Array.from({ length: 75 }, (_, i) => ({ kind: 'p', id: 't-island:' + (i + 1), n: i + 1, text: i + '. ' + text.repeat(3).trim() }));
fs.writeFileSync(path.join(dir, 'text', '001.json'), JSON.stringify({ id: 't-island', workId: 'w-island', title: 'Reach', n: 1, blocks }));
readings(t.dir, 1);
await t.restart();

async function begin(leave = false) {
  const p = await t.page('#your-reading', { w: 1920, h: 1080, ready: '.cd-cap-book' });
  await p.evaluate(leave => {
    AX.store.set('type', { turned: true });
    window.breaks = 0;
    const resume = window.scheduler.yield.bind(window.scheduler);
    window.scheduler.yield = async () => {
      await resume();
      if (document.querySelector('.book[data-text="t-island"][inert]')) {
        window.breaks++;
        if (leave) { location.hash = '#your-reading'; await resume(); }
      }
    };
    document.querySelector('.cd-cap-book').click();
  }, leave);
  return p;
}

await t.runner.check('from Your reading to a long chapter in facing pages', async () => {
  const p = await begin();
  await p.waitForSelector('.book.turned.spread .blk');
  await p.evaluate(() => document.fonts.ready);
  ok(await p.evaluate(() => window.breaks > 0), 'there was a turn for input during composition');
  const result = await p.evaluate(() => {
    const page = AX.state.page.flow.active;
    const shape = () => [page.sheets, page.col.scrollWidth, page.col.textContent];
    const before = shape();
    const lines = [...page.col.querySelectorAll('p.blk')].filter(el => el._held);
    const held = lines.map(el => el._held);
    document.fonts.dispatchEvent(new window.FontFaceSetLoadEvent('loadingdone', { fontfaces: [new window.FontFace('Elsewhere', 'local("Elsewhere")')] }));
    const stayed = lines.filter((el, i) => el._held === held[i]).length;
    document.fonts.dispatchEvent(new Event('loadingdone'));
    return { same: JSON.stringify(before) === JSON.stringify(shape()), stayed, words: [...page.blocks.values()].map(b => b.el._text) };
  });
  ok(result.same, 'the same lines, width and sheet count after a full reflow');
  ok(result.stayed > 30, 'unrelated fonts leave the body of the chapter alone');
  equal(result.words, blocks.map(b => b.text), 'original words');
});

await t.runner.check('leaving during composition cannot bring the chapter back', async () => {
  const p = await begin(true);
  await p.waitForFunction(() => window.breaks && location.hash === '#your-reading' && document.querySelector('.cd-cap-book'));
  equal(await p.locator('.book[data-text="t-island"]').count(), 0, 'no stranded page');
});
await t.finish();
