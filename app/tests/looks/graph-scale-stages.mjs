// Three-stage scaling pictures on the realistic made-up archive
// (2,300 notes in 190 folders with 6,800 links, 1 work of 2 chapters, 30 books: 8 lit + 22 unopened):
//   1. far       — first look from far away (great regions + lit books + quiet unopened ground count)
//   2. nearer    — one step nearer (individual lit books and note folders open up, <= 40 names)
//   3. one-thing — standing at one thing (Walden, with its chapters, marked passages, and direct ties)
// Run from app/:
//   node scripts/look-on-github.mjs graph/celestial mordant day night 1920x1080 empty do=tests/looks/graph-scale-stages.mjs
//   node scripts/look-on-github.mjs graph/cloisonne mordant day night 1920x1080 empty do=tests/looks/graph-scale-stages.mjs
import { seedLargeScaleFixture } from '../helpers/large-scale-fixture.mjs';

export async function prepare(dir) {
  await seedLargeScaleFixture(dir);
}

export default async ({ page, shot }) => {
  const send = async (msg) => {
    await page.evaluate((m) => {
      const f = [...document.querySelectorAll('#graph-host iframe')].find((el) => !el.hidden);
      f?.contentWindow?.postMessage({ type: 'graph.control', ...m }, '*');
    }, msg);
  };
  const rest = async () => {
    await page.waitForTimeout(350);
    await page.waitForFunction(() => {
      const f = [...document.querySelectorAll('#graph-host iframe')].find((el) => !el.hidden);
      const w = f?.contentWindow;
      return !!w?.graph && (!w.graph.resting || w.graph.resting());
    }, null, { timeout: 30000 });
    await page.waitForTimeout(250);
  };

  // Stage 1: First look from far
  await rest();
  await shot('far');

  // Stage 2: One step nearer (two 1.5x zoom steps = 2.25x, opening regions into folders & books)
  await send({ op: 'nearer' });
  await page.waitForTimeout(200);
  await send({ op: 'nearer' });
  await rest();
  await shot('nearer');

  // Stage 3: One thing with what belongs to it (Walden: chapters, marks, and connected notes)
  await send({ op: 'go', id: 'w-walden' });
  await page.waitForTimeout(800);
  await page.waitForFunction(() => {
    const f = [...document.querySelectorAll('#graph-host iframe')].find((el) => !el.hidden);
    const w = f?.contentWindow;
    return !!w?.graph && (!w.graph.resting || w.graph.resting());
  }, null, { timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(400);
};
