import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const WORN = { planet: 'moss-garden-first-maple', murmuration: 'cinnabar-in-sea-salt-fog', celestial: 'the-glasshouse-in-january', pixelfield: 'the-ice-remembers-august', cloisonne: 'the-tide-left-these' };
const kept = fileURLToPath(new URL('./kept', import.meta.url));
export function prepare(dir) {
  const to = path.join(dir, 'compositions');
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(kept)) fs.copyFileSync(path.join(kept, f), path.join(to, f));
}
export default async ({ page }) => {
  const graph = await page.evaluate(() => document.getElementById('graph-host').dataset.graph), id = WORN[graph];
  const { agent } = JSON.parse(fs.readFileSync(path.join(kept, id + '.json'), 'utf8')); // each is put on by whoever painted it
  const said = await page.evaluate(async ([id, agent]) => (await window.alexandria.direct([{ agent, verb: 'graph.wear', params: { id } }]))[0], [id, agent]);
  if (said.status !== 'applied') throw new Error(JSON.stringify(said));
  await page.waitForSelector(`#graph-host[data-state=ready][data-graph=${graph}]`, { timeout: 90000 });
  await page.waitForTimeout(3000);
  await page.waitForFunction(() => { const w = document.querySelector('#graph-host iframe').contentWindow; return document.getElementById('toast').hidden && w.document.fonts.status === 'loaded' && w.graph?.resting?.(); }, null, { timeout: 90000 }).catch(() => {});
};
