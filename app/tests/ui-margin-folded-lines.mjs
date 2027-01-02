// Folded user margin notes must clamp cleanly to whole lines (never slicing glyphs mid-line),
// across Proof, Mordant, and Legenda (whose handwriting face has taller line-height), and unfold when clicked.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader([]);
const dir = path.join(t.dir, 'books', 'w-folded-lines');
fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
  id: 'w-folded-lines',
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
  id: 't-folded-lines-1',
  workId: 'w-folded-lines',
  title: 'Chapter One',
  n: 1,
  blocks: Array.from({ length: 18 }, (_, i) => ({
    id: `t-folded-lines-1:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: `Section ${i + 1}. ${sentences[i % 3]} ${sentences[(i + 1) % 3]}`,
  })),
  footnotes: [],
}));
await t.restart();

const setup = await t.page('#reader/t-folded-lines-1');
for (let i = 0; i < 12; i++) {
  await setup.evaluate(async ({ i }) => {
    const b = `t-folded-lines-1:${1 + (i % 4)}`;
    const st = 11 + (i * 19) % 130;
    const r = await fetch('/api/annotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        textId: 't-folded-lines-1',
        block: b,
        start: st,
        end: st + 16,
        quote: 'harbour',
        kind: 'note',
        note: `Crowd note #${i + 1}: verifying whole-line clamping, folding, and unfolding cleanly across Proof, Mordant, and Legenda without slicing glyphs in half.`,
      }),
    });
    if (!r.ok) throw new Error('POST failed: ' + r.status);
  }, { i });
}
await setup.context().close();

const settle = (p) => p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));

try {
  await t.runner.check('crowded folded notes end cleanly on whole lines in Proof, Mordant, and Legenda, and unfold on click', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['legenda', 'night']]) {
      const p = await t.page('#reader/t-folded-lines-1', { w: 1920, h: 1080, query: `?theme=${theme}&light=${light}` });
      await p.evaluate(() => window.AX.state.page.flow.setType({ size: 20, turned: true }));
      await settle(p);

      const info = await p.evaluate(() => {
        const folded = [...document.querySelectorAll('.book .margin .note.folded')]
          .filter((el) => !el.hidden && el.getBoundingClientRect().height > 0)
          .map((el) => {
            const nt = el.querySelector('.nt');
            const lh = parseFloat(getComputedStyle(nt).lineHeight) || 20;
            const h = nt.clientHeight;
            const lines = h / lh;
            const frac = Math.abs(lines - Math.round(lines));
            return { id: el.dataset.a, h, lh: +lh.toFixed(1), lines: +lines.toFixed(2), frac: +frac.toFixed(2) };
          });
        return { count: folded.length, cut: folded.filter((x) => x.frac > 0.14), folded };
      });
      ok(info.count > 0, `${theme}: expected folded notes in 10-note spread: ${JSON.stringify(info)}`);
      equal(info.cut, [], `${theme}: no folded note may be sliced mid-line: ${JSON.stringify(info.folded)}`);

      // Clicking a folded note unfolds it cleanly for editing.
      const firstFolded = p.locator('.book .margin .note.folded').first();
      const targetId = await firstFolded.getAttribute('data-a');
      await firstFolded.locator('.nt').click();
      await settle(p);
      const unfolded = await p.evaluate((id) => {
        const el = document.querySelector(`.book .margin .note[data-a="${id}"]`);
        return { folded: el?.classList.contains('folded'), focused: Boolean(el?.contains(document.activeElement)) };
      }, targetId);
      equal(unfolded, { folded: false, focused: true }, `${theme}: clicking a folded note unfolds and focuses it`);

      await p.context().close();
    }
  });
} finally {
  await t.finish();
}
