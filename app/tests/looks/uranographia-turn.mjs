// Single moments of Uranographia: at rest, turning the sky in four steps, as a pale chart, and with Find + key.
//   node scripts/look-on-github.mjs graph/celestial lucubration night 1280x800 900x640 full do=tests/looks/uranographia-turn.mjs
import fs from 'node:fs';
import path from 'node:path';
import { seedNotesGraphFixture } from '../helpers/notes-graph-fixture.mjs';

export async function prepare(dir) {
  const notesDir = path.join(dir, 'memory', 'notes');
  if (!fs.existsSync(notesDir) || !fs.readdirSync(notesDir).length) await seedNotesGraphFixture(dir);
}

export default async ({ page, shot }) => {
  await shot('rest');
  const box = await page.locator('#graph-host').boundingBox();
  const cx = box.x + box.width * 0.5, cy = box.y + box.height * 0.45;
  const drag = async (dx, dy) => {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let s = 1; s <= 6; s++) await page.mouse.move(cx + (dx * s) / 6, cy + (dy * s) / 6);
    await page.waitForTimeout(100);
    await page.mouse.up();
  };
  await drag(70, -18);
  await shot('turn-1');
  await drag(70, 22);
  await shot('turn-2');
  await drag(-55, 58);
  await shot('turn-3');
  await drag(-85, -62);
  await shot('turn-4');
  // Back to whole sky, then ask an agent for a pale chart.
  await page.evaluate(async () => {
    const { hand } = await import('/ui/js/hand.js');
    const list = [{ agent: 'codex', verb: 'ink', target: null, params: { condition: 'chart' }, reason: 'A paper plate.' }];
    hand.direct([{ agent: 'codex', verb: 'graph.direct', target: { graph: 'celestial' }, params: { list }, reason: 'A paper plate.' }]);
  });
  await page.waitForTimeout(400);
  await shot('pale-chart');
  // Revert to night, type in Find, move focus to the graph button, then open the key.
  await page.locator('#stamp').getByRole('button', { name: /Step back/i }).click();
  await page.waitForTimeout(300);
  await page.keyboard.press('/');
  await page.keyboard.type('Walden');
  await page.waitForSelector('.gfoot-hits button');
  await page.locator('.gfoot-which').focus();
  await page.keyboard.press('l');
  await page.waitForTimeout(300);
};
