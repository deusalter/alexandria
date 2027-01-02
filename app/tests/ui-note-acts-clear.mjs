// Hovering a margin note reveals its Remove action without lying over the note below it,
// in both scrolled and facing pages across themes and screen scales.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader([]);
const dir = path.join(t.dir, 'books', 'w-acts-clear');
fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
  id: 'w-acts-clear',
  title: 'Northern Soundings',
  author: 'H. Vance',
  language: 'English',
}));

const para = 'Section 1. The harbour bell sounded twice before the morning tide turned across the stone breakwater, while the lanterns along the western quay still burned pale against the grey salt mist. Old mariners watched the shoal buoy dip beneath the cross-current and recorded each sounding in the leather ledger beside the watch-house stair.';
fs.writeFileSync(path.join(dir, 'text', '001.json'), JSON.stringify({
  id: 't-acts-clear-1',
  workId: 'w-acts-clear',
  title: 'Chapter One',
  n: 1,
  blocks: Array.from({ length: 12 }, (_, i) => ({
    id: `t-acts-clear-1:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: para.replace('Section 1.', `Section ${i + 1}.`),
  })),
  footnotes: [],
}));
await t.restart();

const setup = await t.page('#reader/t-acts-clear-1');
for (const [start, end, note] of [
  [11, 22, 'First note right above.'],
  [40, 62, 'Second note right below it on the same paragraph.'],
  [90, 120, 'Third note crowding closely below.'],
]) {
  await setup.evaluate(async (body) => {
    const r = await fetch('/api/annotations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('POST failed: ' + r.status);
  }, { textId: 't-acts-clear-1', block: 't-acts-clear-1:1', start, end, quote: para.slice(start, end), kind: 'note', note });
}
await setup.context().close();

const settle = (p) => p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));

const checkHover = async (p, label) => {
  const before = await p.evaluate(() => {
    const notes = [...document.querySelectorAll('.book .margin .note')].filter((el) => !el.hidden && el.getBoundingClientRect().height > 0);
    const paths = [...document.querySelectorAll('.book svg.tethers path.tether.you')].map((el) => el.getAttribute('d') || '');
    return { secondTop: notes[1]?.getBoundingClientRect().top ?? 0, paths };
  });
  const first = p.locator('.book .margin .note:visible').first();
  await first.hover();
  await settle(p);
  const measure = () => p.evaluate(() => {
    const notes = [...document.querySelectorAll('.book .margin .note')].filter((el) => !el.hidden && el.getBoundingClientRect().height > 0);
    const hovered = notes[0];
    const acts = hovered?.querySelector('.note-acts');
    const ar = acts?.getBoundingClientRect();
    const overlaps = [];
    for (let i = 1; i < notes.length; i++) {
      const r = notes[i].getBoundingClientRect();
      if (ar && Math.min(ar.right, r.right) - Math.max(ar.left, r.left) > 1 && Math.min(ar.bottom, r.bottom) - Math.max(ar.top, r.top) > 1) {
        overlaps.push({ actsB: Math.round(ar.bottom), sibT: Math.round(r.top) });
      }
    }
    const pairOverlaps = [];
    for (let i = 0; i < notes.length; i++) {
      for (let j = i + 1; j < notes.length; j++) {
        const a = notes[i].getBoundingClientRect(), b = notes[j].getBoundingClientRect();
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
          pairOverlaps.push({ i, j });
        }
      }
    }
    const paths = [...document.querySelectorAll('.book svg.tethers path.tether.you')].map((el) => el.getAttribute('d') || '');
    return {
      count: notes.length,
      secondTop: notes[1]?.getBoundingClientRect().top ?? 0,
      shiftedCount: notes.filter((n) => n.style.translate && n.style.translate !== 'none').length,
      actsVisible: Boolean(acts && parseFloat(getComputedStyle(acts).opacity) > 0.5),
      overlaps,
      pairOverlaps,
      paths,
    };
  });
  const res = await measure();
  ok(res.count >= 3, `${label}: 3 stacked notes visible (${res.count})`);
  equal(res.actsVisible, true, `${label}: Remove action visible on hover`);
  equal(res.overlaps, [], `${label}: hovered Remove never overlaps sibling notes`);
  equal(res.pairOverlaps, [], `${label}: shifted siblings never overlap each other`);
  if (res.secondTop > before.secondTop + 1 && before.paths.length >= 2) {
    ok(res.paths.join('|') !== before.paths.join('|'), `${label}: tether lines move with shifted notes`);
  }

  // Re-laying out margins while the pointer rests on the note preserves the shift
  await p.evaluate(() => window.AX.state.page.flow.settle(window.AX.state.page));
  await settle(p);
  const afterSettle = await measure();
  equal(afterSettle.overlaps, [], `${label}: shift survives margin relayout while hovered`);

  // Moving pointer away restores notes cleanly
  await p.mouse.move(10, 10);
  await settle(p);
  const shiftedLeft = await p.evaluate(() =>
    [...document.querySelectorAll('.book .margin > *')].filter((el) => el.style.translate && el.style.translate !== 'none').length
  );
  equal(shiftedLeft, 0, `${label}: shift clears on pointer leave`);
};

try {
  await t.runner.check('hovering a stacked margin note clears Remove from the note below in scrolled and facing across themes and scales', async () => {
    for (const [theme, light, w, h] of [
      ['proof', 'night', 1920, 1080],
      ['mordant', 'day', 1920, 1080],
      ['legenda', 'night', 2560, 1440],
    ]) {
      const p = await t.page('#reader/t-acts-clear-1', { w, h, query: `?theme=${theme}&light=${light}` });
      await p.evaluate(() => window.AX.state.page.flow.setType({ turned: false }));
      await settle(p);
      await checkHover(p, `${theme}-${w}-scrolled`);

      await p.evaluate(() => window.AX.state.page.flow.setType({ turned: true }));
      await settle(p);
      await checkHover(p, `${theme}-${w}-facing`);
      await p.context().close();
    }
  });
} finally {
  await t.finish();
}
