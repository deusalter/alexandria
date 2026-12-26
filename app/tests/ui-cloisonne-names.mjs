#!/usr/bin/env node
// UI test: on Cloisonné a name stands inside its pane with its words whole, however close you are. A name too wide for its
// pane waits until you are closer; its last letter never falls to a line of its own, nor its last line under the edge.
// Whether it can be read there is looked at in ui-cloisonne-enamel.
// Names written without spaces: -scripts.
import { must, namesSuite } from './helpers/cloisonne-names.mjs';

await namesSuite(async ({ check, goTo, wheel, rests, look, looked }) => {
  await check('the words of a name are whole, at every step of coming closer', async () => {
    await goTo('Print Typography');
    // A name breaks, if at all, when its pane has just become wide enough for it: out to the whole window, in to where
    // the first names come, and on from there in small steps.
    await wheel(240, 6);
    await rests();
    await wheel(-200, 4);
    for (let step = 0; step < 12; step++) {
      await wheel(-50);
      await look(step);
    }
    const { names, cut } = looked();
    console.log(`     ${names} names looked at`);
    must(names > 30, `only ${names} names were seen`);
    must(!cut.size, `cut: ${[...cut].join('; ')}`);
  });
});
