#!/usr/bin/env node
// UI test: on Cloisonné a name in Chinese or Japanese, which has no spaces, stands inside its pane on as many lines as it needs, and the
// words of the names around it are whole. Which panes stand in the middle is another matter on every machine: they are gone to.
import { HAN, must, namesSuite } from './helpers/cloisonne-names.mjs';

await namesSuite(async ({ check, goTo, wheel, look, looked }) => {
  await check('names without spaces, and those around them, are whole at every step of coming closer', async () => {
    for (const [i, name] of HAN.entries()) {
      await goTo(name);
      await wheel(200, 2);
      for (let step = 0; step < 4; step++) {
        await look(`${i}-${step}`);
        await wheel(-100);
      }
    }
    const { names, cut, inTwo } = looked();
    console.log(`     ${names} names looked at`);
    must(inTwo.size, 'no name in Chinese or Japanese was seen on more than one line');
    must(!cut.size, `cut: ${[...cut].join('; ')}`);
  });
});
