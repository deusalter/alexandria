// In a facing-page margin that overflows (.brim), typing a long note scrolls the active editor and Remove button
// into sight instead of clipping them off the bottom, and the brimming margin carries soft top/bottom scroll fades.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';

const t = await openReader([]);
const dir = path.join(t.dir, 'books', 'w-brim-typing');
fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
  id: 'w-brim-typing',
  title: 'Northern Soundings',
  author: 'H. Vance',
  language: 'English',
}));

const sentences = [
  'The harbour bell sounded twice before the morning tide turned across the stone breakwater, while the lanterns along the western quay still burned pale against the grey salt mist.',
  'Old mariners watched the shoal buoy dip beneath the cross-current and recorded each sounding in the leather ledger beside the watch-house stair.',
  'Between the inner basin and the outer channel a narrow shelf of shingle shifted after every equinox, compelling the pilots to reckon their bearings by lantern and lead-line alike.',
];
fs.writeFileSync(path.join(dir, 'text', '001.json'), JSON.stringify({
  id: 't-brim-typing-1',
  workId: 'w-brim-typing',
  title: 'Chapter One',
  n: 1,
  blocks: Array.from({ length: 24 }, (_, i) => ({
    id: `t-brim-typing-1:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: `Section ${i + 1}. ${sentences[i % 3]} ${sentences[(i + 1) % 3]}`,
  })),
  footnotes: [],
}));
await t.restart();

const settle = (p) => p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));

try {
  await t.runner.check('typing a long note in a facing-page margin scrolls the editor and Remove into view and fades brimming edges', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['legenda', 'night']]) {
      const p = await t.page('#reader/t-brim-typing-1', { w: 1920, h: 1080, query: `?theme=${theme}&light=${light}` });
      await p.evaluate(async () => {
        const res = await fetch('/api/annotations?textId=t-brim-typing-1').then((r) => r.json());
        for (const a of (Array.isArray(res) ? res : res.items || res.annotations || [])) {
          await fetch('/api/annotations/' + encodeURIComponent(a.id), { method: 'DELETE' });
        }
      });
      await p.evaluate(() => window.AX.state.page.flow.setType({ size: 20, turned: true }));
      await settle(p);
      await p.keyboard.press('ArrowRight');
      await settle(p);

      const visLeft = await p.evaluate(() => {
        const col = document.querySelector('.book.turned .column').getBoundingClientRect();
        const mid = col.left + col.width / 2;
        return [...document.querySelectorAll('[data-block]')].filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.left >= col.left - 4 && r.left < mid - 10 && r.top >= col.top - 4 && r.bottom <= col.bottom + 4;
        }).map((b) => b.dataset.block);
      });
      ok(visLeft.length >= 3, `${theme}: need >=3 visible left-page blocks`);

      // Seed 3 notes on the upper paragraphs so the 4th long note triggers .margin.brim.
      for (let i = 0; i < 3; i++) {
        await p.evaluate(async ({ block, i }) => {
          await fetch('/api/annotations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              textId: 't-brim-typing-1',
              block,
              start: 11,
              end: 27,
              quote: 'harbour bell',
              kind: 'note',
              note: `Earlier note #${i + 1} on the upper passage of this page.`,
            }),
          });
        }, { block: visLeft[i], i });
      }
      await p.evaluate(() => window.AX.store.set('type', { size: 20, turned: true }));
      await p.reload();
      await p.waitForSelector('.book.turned.spread');
      await settle(p);
      // Ensure we are on the spread showing visLeft[0]
      const onTargetSpread = () => p.evaluate((id) => {
        const col = document.querySelector('.book.turned .column').getBoundingClientRect();
        const b = document.querySelector(`[data-block="${id}"]`);
        const r = b?.getBoundingClientRect();
        return Boolean(r && r.width > 0 && r.left >= col.left - 4 && r.right <= col.right + 4);
      }, visLeft[0]);
      if (!await onTargetSpread()) {
        await p.keyboard.press('ArrowRight');
        await settle(p);
      }
      const targetBlock = visLeft[Math.min(3, visLeft.length - 1)];
      const pickWord = await p.evaluate((id) => {
        const txt = document.querySelector(`[data-block="${id}"]`)?._text || '';
        return txt.includes('leather ledger') ? 'leather ledger' : (txt.includes('western quay') ? 'western quay' : 'equinox');
      }, targetBlock);
      await select(p, targetBlock, pickWord);
      await p.waitForSelector('.selbar:not([hidden]) button:text-is("Note")');
      await p.click('.selbar button:text-is("Note")');
      await p.waitForFunction(() => document.activeElement?.matches('.book .margin .note .nt'));

      const longText = 'This long note traces the acoustic motif across the estuary. '.repeat(16).trim();
      await p.keyboard.type(longText, { delay: 0 });
      await settle(p);

      const state = await p.evaluate(() => {
        const nt = document.activeElement;
        const note = nt?.closest('.note');
        const margin = note?.closest('.margin');
        const nr = note?.getBoundingClientRect();
        const mr = margin?.getBoundingClientRect();
        const remove = note?.querySelector('.note-acts button');
        const rr = remove?.getBoundingClientRect();
        return {
          brim: Boolean(margin?.classList.contains('brim')),
          scrollTop: margin?.scrollTop || 0,
          hasTopFade: Boolean(margin?.hasAttribute('data-scroll-top')),
          hasBotFade: Boolean(margin?.hasAttribute('data-scroll-bottom')),
          noteBottom: nr ? Math.round(nr.bottom) : 0,
          removeBottom: rr ? Math.round(rr.bottom) : 0,
          marginBottom: mr ? Math.round(mr.bottom) : 0,
        };
      });
      equal(state.brim, true, `${theme}: margin enters brim for long note: ${JSON.stringify(state)}`);
      ok(state.scrollTop > 0, `${theme}: brimming margin scrolled down as long note grew: ${JSON.stringify(state)}`);
      equal(state.hasTopFade, true, `${theme}: scrolled brim shows top fade marker: ${JSON.stringify(state)}`);
      ok(state.removeBottom <= state.marginBottom + 2, `${theme}: active note and Remove button remain inside brim clip: ${JSON.stringify(state)}`);

      // Scrolling back to top switches fade markers to bottom fade.
      await p.evaluate(() => {
        const m = document.activeElement?.closest('.margin') || document.querySelector('.book .margin.brim');
        if (m) m.scrollTop = 0;
      });
      await settle(p);
      const topState = await p.evaluate(() => {
        const m = document.activeElement?.closest('.margin') || document.querySelector('.book .margin.brim');
        return { brim: Boolean(m?.classList.contains('brim')), hasTopFade: Boolean(m?.hasAttribute('data-scroll-top')), hasBotFade: Boolean(m?.hasAttribute('data-scroll-bottom')) };
      });
      equal(topState, { brim: true, hasTopFade: false, hasBotFade: true }, `${theme}: at top of brim, bottom fade marker is active`);

      await p.keyboard.press('Escape');
      await p.context().close();
    }
  });
} finally {
  await t.finish();
}
