#!/usr/bin/env node
// Planet, without a window: the note you follow comes to the front of the ring, also from close to a book, where with
// reduced motion the globe is far away again at once.
import { createRunner } from './ui-harness.mjs';
import { createCamera } from '../ui/graphs/planet/js/camera.js';
import { ring } from '../ui/graphs/planet/js/yours.js';

const runner = createRunner();
const COUNT = 30, FOLDERS = 3, EACH = COUNT / FOLDERS;
const S = { W: 1280, H: 736, vcx: 640, vcy: 368, vw: 1280, vh: 736, morph: 0, exag: 1, reduced: true };
const W = { sig: [0.02, 0.02, 0.02], seaLevel: 0 };
const free = { x: 0, y: 0, w: 888, h: 736 }; // the card is at the right

for (const near of [0.374, 0.12]) {
  await runner.check(`the note you follow from ${near} above a book is not left under the card`, () => {
    const hidden = [];
    for (let n = 0; n < COUNT; n++) {
      const C = Object.assign(createCamera(S, W), { groundR: () => 1 }); // a globe without hills
      const row = () => new Float32Array(COUNT);
      const folders = Array.from({ length: FOLDERS }, (_, k) => ({ name: `Folder ${k}`, notes: Array.from({ length: EACH }, (_, q) => k * EACH + q) }));
      const notes = { count: COUNT, folders, weight: row().fill(0.4), x: row(), y: row(), r: row(), seen: row() };
      const stand = height => { C.D = height; C.update(0); };
      const mine = ring({ S, C, reduced: true })(notes);
      stand(near);
      mine.step(0.016, 1);
      mine.bring([n], free);
      stand(C.orbitD());
      for (let k = 0; k < 5; k++) mine.step(0.016, 1);
      const [x, y] = [notes.x[n], notes.y[n]];
      if (!(notes.seen[n] && x > 0 && x < free.w && y > 0 && y < free.h)) hidden.push(`${n} at ${Math.round(x)}, ${Math.round(y)}`);
    }
    if (hidden.length) throw new Error(`${hidden.length} of ${COUNT} out of sight: ${hidden.join('; ')}`);
  });
}
process.exit(runner.finish() ? 1 : 0);
