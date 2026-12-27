#!/usr/bin/env node
// UI test: among your white notes in Cloisonné the chosen one is by far the brightest, at every hour.
import { chosenSuite, must } from './helpers/cloisonne-chosen.mjs';

await chosenSuite(3, async ({ check, page, open, rests, press, letGo, ends }) => {
  // The window has the light of the hour: the noon sun must not drown what the lamp at night shows.
  for (const hour of [3, 12])
    await check(`the chosen note is by far the brightest at ${hour}:00`, async () => {
      if (hour !== 3) { await open(hour); await rests(); } // it is open by that light
      await press(ends.left);
      const shot = (await page.screenshot()).toString('base64');
      const [chosen, others] = await page.evaluate(
        async ([shot, chosen]) => {
          const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), c => c.charCodeAt(0))])),
            ctx = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
          ctx.drawImage(picture, 0, 0);
          const { W, state } = window.__cloisonne;
          // the glass to both sides of the middle, where nothing is written
          const light = i => {
            const [x, y] = window.graph.at(i), off = W.incR[i] * state.zoom * 0.6;
            const at = [[0, off], [-off * 0.7, off * 0.7], [off * 0.7, off * 0.7]].map(([dx, dy]) => { const d = ctx.getImageData(x + dx, y + dy, 1, 1).data; return (d[0] + d[1] + d[2]) / 3; });
            return Math.max(...at); // a name may lie over one of them
          };
          const tied = new Set([chosen, ...W.g.edges.flatMap(e => (e.source === chosen ? [e.target] : e.target === chosen ? [e.source] : []))]);
          const rest = W.g.nodes.map((_, i) => i).filter(i => !tied.has(i) && window.graph.at(i)).map(light).sort((a, b) => a - b);
          return [light(chosen), rest[rest.length >> 1]];
        },
        [shot, ends.left],
      );
      must(chosen > others * 1.32, `it is ${Math.round(chosen)} bright and the others ${Math.round(others)}`);
      await letGo();
    });
});
