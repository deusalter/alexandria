// Resizing across the scaling band (e.g. 1920x1080 -> 2560x1440) must sync --ax-scale before laying out margins,
// so margin notes never overlap each other, collide with the footer, or detach from their tethers.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader([]);
const dir = path.join(t.dir, 'books', 'w-scale-resize');
fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
  id: 'w-scale-resize',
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
  id: 't-scale-resize-1',
  workId: 'w-scale-resize',
  title: 'Chapter One',
  n: 1,
  blocks: Array.from({ length: 24 }, (_, i) => ({
    id: `t-scale-resize-1:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: `Section ${i + 1}. ${sentences[i % 3]} ${sentences[(i + 1) % 3]}`,
  })),
  footnotes: [],
}));
await t.restart();

const setup = await t.page('#reader/t-scale-resize-1');
for (let i = 0; i < 10; i++) {
  await setup.evaluate(async ({ i }) => {
    const b = `t-scale-resize-1:${1 + (i % 5)}`;
    const st = 11 + (i * 23) % 120;
    const r = await fetch('/api/annotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        textId: 't-scale-resize-1',
        block: b,
        start: st,
        end: st + 16,
        quote: 'harbour',
        kind: 'note',
        note: `Note #${i + 1}: examining margin stacking, folding, and line height across type sizes and themes.`,
      }),
    });
    if (!r.ok) throw new Error('POST failed: ' + r.status);
  }, { i });
}
await setup.context().close();

const settle = (p) => p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));

const inspect = (p) => p.evaluate(() => {
  const P = window.AX.state.page.flow.active;
  const foot = document.querySelector('.read-foot');
  const footR = foot && !document.body.classList.contains('book-away') ? foot.getBoundingClientRect() : null;
  const scaleCss = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ax-scale')) || 1;
  const colR = P.col.getBoundingClientRect();
  const notes = [...P.left.querySelectorAll('.note'), ...P.right.querySelectorAll('.note')]
    .filter((el) => !el.hidden && getComputedStyle(el).visibility !== 'hidden')
    .map((el) => {
      const m = el.parentElement;
      const mr = m.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const brim = m.classList.contains('brim');
      const visBottom = brim ? Math.min(r.bottom, mr.bottom) : r.bottom;
      return {
        id: el.dataset.a,
        side: m.classList.contains('left') ? 'L' : 'R',
        brim,
        zoom: el.currentCSSZoom || 1,
        l: Math.round(r.left),
        t: Math.round(r.top),
        r: Math.round(r.right),
        b: Math.round(r.bottom),
        visBottom: Math.round(visBottom),
      };
    });

  const overlaps = [];
  const hitsFoot = [];
  const hitsProse = [];
  const offScreen = [];
  for (let i = 0; i < notes.length; i++) {
    const a = notes[i];
    if (a.l < 0 || a.r > innerWidth || (!a.brim && a.b > innerHeight)) offScreen.push(a);
    if (footR && a.visBottom > footR.top + 2) hitsFoot.push({ id: a.id, visBottom: a.visBottom, footTop: Math.round(footR.top) });
    if (Math.min(a.r, colR.right) - Math.max(a.l, colR.left) > 2 && Math.min(a.b, colR.bottom) - Math.max(a.t, colR.top) > 2) hitsProse.push(a);
    for (let j = i + 1; j < notes.length; j++) {
      const b = notes[j];
      if (a.side === b.side && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) overlaps.push({ a: a.id, b: b.id, ab: a.b, bt: b.t });
    }
  }
  return { scaleCss, geoScale: window.AX.state.page.flow.geo.scale, count: notes.length, overlaps, hitsFoot, hitsProse, offScreen };
});

try {
  await t.runner.check('resizing 1920x1080 -> 2560x1440 while switching to facing keeps --ax-scale in sync with zero overlaps at type sizes 14 and 24', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['legenda', 'night']]) {
      const p = await t.page('#reader/t-scale-resize-1', { w: 1920, h: 1080, query: `?theme=${theme}&light=${light}` });
      for (const sz of [14, 24]) {
        await p.setViewportSize({ width: 1920, height: 1080 });
        await p.evaluate((size) => window.AX.state.page.flow.setType({ size, turned: false, ownSize: true }), sz);
        await settle(p);

        // Immediately resize to 2560x1440 and switch to facing pages before window resize fires separately
        await p.setViewportSize({ width: 2560, height: 1440 });
        await p.evaluate((size) => window.AX.state.page.flow.setType({ size, turned: true, ownSize: true }), sz);
        await settle(p);

        const res = await inspect(p);
        ok(res.count >= 4, `${theme} sz${sz} has visible notes: ${res.count}`);
        equal(res.scaleCss, 1.5, `${theme} sz${sz} synced --ax-scale to 1.5`);
        equal(res.geoScale, 1.5, `${theme} sz${sz} flow.geo.scale synced to 1.5`);
        equal(res.overlaps, [], `${theme} sz${sz} no note overlaps at 2560x1440`);
        equal(res.hitsFoot, [], `${theme} sz${sz} no note collides with footer at 2560x1440`);
        equal(res.hitsProse, [], `${theme} sz${sz} no note overlaps prose at 2560x1440`);
        equal(res.offScreen, [], `${theme} sz${sz} no note runs off screen at 2560x1440`);
      }
      await p.context().close();
    }
  });
} finally {
  await t.finish();
}
