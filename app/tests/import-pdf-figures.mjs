#!/usr/bin/env node
// Pictures of a PDF. The words drawn into one belong to it and are not read as text; it stands over its caption, cut from the page.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { typed, read, lines, rows, rule, LEFT } from './helpers/typed-pdf.mjs';
import { createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-pdf-figures-'));
let n = 0;
const PARA = ['The boatman knew the river and the keeper knew the', 'bridge, and in the evening the two of them sat on', 'the wall and spoke of the water and of the winds.'];
const whole = PARA.join(' ');
const shown = async (page) => (await read(archive, typed([page], { title: `Figures ${++n}` }))).blocks;
const CAPTION = 'Figure 1: Boats by day.';
// Two axes, a curve, and the words around them
const CHART = [{ draw: '120 160 m 120 260 l S 120 260 m 300 260 l S 120 260 m 160 170 220 250 300 170 c S' }, ['boats', 105, 154], ['300', 98, 180], ['200', 98, 220], ['winter fleet', 190, 200], ['10', 160, 272], ['20', 220, 272], ['days', 306, 262]];

try {
  await runner.check('the words of a drawing go with it, and it stands where it was', async () => {
    const blocks = await shown([...lines(PARA), ...CHART, [CAPTION, 130, 292], ...lines(PARA, 330)]);
    assert.deepEqual(blocks.map((b) => [b.kind, b.text]), [['p', whole], ['pdf-page', ''], ['p', CAPTION], ['p', whole]]);
    const [, picture] = blocks, [x0, y0, x1, y1] = picture.crop;
    assert.deepEqual(picture.alt.split(' · ').sort(), ['10', '20', '200', '300', 'boats', 'days', 'winter fleet']);
    assert.equal(picture.picture, true);
    assert.ok(x0 < 99 && x0 > 80 && x1 > 328 && x1 < 345 && y0 < 148 && y0 > 110 && y1 > 272 && y1 < 283, picture.crop.join());
  });

  await runner.check('a drawing without a caption, and a caption without a drawing, stay as they were', async () => {
    assert.ok((await shown([...lines(PARA), ...CHART, ...lines(PARA, 330)])).every((b) => b.kind !== 'pdf-page'));
    assert.deepEqual((await shown([...lines(PARA), [CAPTION, 130, 150], ...lines(PARA, 190)])).map((b) => b.text), [whole, CAPTION, whole]);
  });

  await runner.check('text in a frame is read, also when it is called a figure', async () => {
    const blocks = await shown([...lines(PARA), { draw: '50 140 m 370 140 l 370 200 l 50 200 l 45 170 l h S' }, ...lines(PARA, 160), [CAPTION, 130, 220]]);
    assert.deepEqual(blocks.map((b) => b.text), [whole, whole, CAPTION]);
  });

  await runner.check('text that runs beside a picture is read, however far its words and its lines are apart', async () => {
    const small = { draw: '70 150 m 70 250 l S 70 250 m 90 170 150 240 190 160 c S' };
    for (const [step, words] of [[13, 1], [26, 1], [13, 3], [26, 3]]) {
      const beside = Array.from({ length: Math.floor(130 / step) }, (_, i) => ['the', 'keeper', 'counted', String(i), 'boats'].map((w, k) => [w, 205 + [0, 24, 66, 114, 126][k] * (words > 1 ? 1.25 : 1), 150 + i * step])).flat();
      const page = [...lines(PARA), ...beside, small, ['Figure 1: Boats.', 70, 268], ...lines(PARA, 310)], blocks = await shown(page);
      assert.equal(blocks.map((b) => b.text).join(' ').match(/\bkeeper counted\b|\bcounted\b/g).length, beside.length / 5, `${step} ${words}`);
      assert.ok(blocks.every((b) => !b.alt), `${step} ${words}`);
    }
  });

  await runner.check('a table that is called a figure is a table', async () => {
    const list = [['Town', 'Boats'], ['Aber', '12'], ['Brill', '31'], ['Corran', '4']];
    const blocks = await shown([...lines(PARA), rule(139), ...rows(list.slice(0, 1), [LEFT, 200], 150), rule(155), ...rows(list.slice(1), [LEFT, 200], 168), rule(200), [CAPTION, 130, 222]]);
    assert.deepEqual(blocks.map((b) => b.kind), ['p', 'table', 'p']);
    assert.deepEqual([...blocks[1].headers, ...blocks[1].rows], list);
  });

  await runner.check('the last line of a paragraph right over a picture is no word of it', async () => {
    const blocks = await shown([...lines([...PARA, 'It was cold.'], 107), ...CHART.filter((it) => it.draw), [CAPTION, 130, 292]]);
    assert.deepEqual(blocks.map((b) => [b.kind, b.text]), [['p', `${whole} It was cold.`], ['pdf-page', ''], ['p', CAPTION]]);
  });
} finally {
  await fs.rm(archive, { recursive: true, force: true });
}
runner.finish();
