#!/usr/bin/env node
// UI test: what you press in Cloisonné is in sight. If the card that opens would lie over it the window moves aside, and when you
// let go it is exactly where it was. That the chosen one stands out: -bright.
import { CARD, chosenSuite, must, SIZE } from './helpers/cloisonne-chosen.mjs';

await chosenSuite(3, async ({ check, page, open, control, rests, press, letGo, view, ends }) => {
  await check('what you press under the card comes out from under it, and the window goes back', async () => {
    const before = await view();
    must((await page.evaluate(i => window.graph.at(i), ends.right))[0] > SIZE.width - CARD, 'the pane was not where the card is');
    await press(ends.right);
    const [x] = await page.evaluate(i => window.graph.at(i), ends.right);
    must(x < SIZE.width - CARD, `it is at ${Math.round(x)}, under the card`);
    await letGo();
    must(JSON.stringify(await view()) === JSON.stringify(before), 'the window is somewhere else');
  });
  await check('what you press beside the card stays where you pressed it', async () => {
    const before = await view();
    await press(ends.left);
    must(JSON.stringify(await view()) === JSON.stringify(before), 'the window moved');
    await letGo();
  });
  await check('a second press while the window moves aside does not lose the place to go back to', async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await open(3);
    await rests();
    for (let i = 0; i < 2; i++) await control({ op: 'nearer' }); // the whole window would come back to the middle by itself
    await rests();
    const before = await view(),
      pane = await page.evaluate(w => {
        const x = i => window.graph.at(i)?.[0] ?? 0;
        return window.__cloisonne.W.g.nodes.map((_, i) => i).filter(i => x(i) < w - 60).sort((a, b) => x(b) - x(a))[0];
      }, SIZE.width),
      there = () => page.evaluate(i => window.graph.at(i), pane);
    await page.mouse.click(...(await there()), { button: 'right' });
    await control({ op: 'room', left: 0, top: 0, right: CARD, bottom: 0 });
    // slowly, so that the press comes midway on any computer
    await page.waitForFunction(() => {
      const { fly } = window.__cloisonne.state;
      if (fly) fly.T = 8;
      return fly?.t > 0.35;
    });
    await page.mouse.down();
    const [x] = await there();
    must(x > SIZE.width - CARD && JSON.stringify(await view()) !== JSON.stringify(before), 'the press did not hold it midway');
    await page.mouse.up();
    await control({ op: 'room', left: 0, top: 0, right: CARD, bottom: 0 });
    await rests();
    await letGo();
    const now = await view(),
      off = Math.hypot(now.cx - before.cx, now.cy - before.cy) * before.zoom;
    must(off < 2, `the window is ${Math.round(off)} px from where it was`);
  });
});
