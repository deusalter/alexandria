#!/usr/bin/env node
// UI test: an agent asked from elsewhere knows the pictures you keep, asks first, and is told what cannot be painted. The rest of -asked.
import { MADE, askedFor, must } from './helpers/pictures-asked.mjs';

await askedFor(async ({ runner, page, srv, asked, says, shows, painter, direct }) => {
  await runner.check('from the Library, an agent knows what is kept, and can put it on', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`);
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    // The app reads them by itself a moment after it has begun. (waitForFunction does not wait for what is promised.)
    const known = () => page.evaluate(async () => (await import('/ui/js/mind/compositions.js')).known().map(c => c.id));
    for (const end = Date.now() + 30000; Date.now() < end && !(await known()).length;) await page.waitForTimeout(100);
    await page.waitForTimeout(760);
    await page.keyboard.press('@');
    await page.fill('.dl-line', 'paint my graph like the sea');
    await page.keyboard.press('Enter');
    const { to, state } = await asked(1);
    must(
      to === 'arrange' && state.pictures?.[0].id === 'embers-under-glass',
      `${to}: ${JSON.stringify(state.pictures)}, and kept are ${await known()}`,
    );
    await says({
      say: 'This one is of the sea.',
      scope: 'shell',
      do: [{ verb: 'graph.wear', target: {}, params: { id: 'embers-under-glass' } }],
    });
    must(/Step back/.test(await shows(MADE.title, 'cloisonne')), 'it is not put on');
  });

  await runner.check(
    'asked while you look at another picture, you are asked first in the middle of the window, and it is signed Codex',
    async () => {
      await page.evaluate(() => (location.hash = '#graph/pictures'));
      await page.waitForSelector('.pictures[data-ready] .sh[data-here]:not(.sh-blank)');
      const before = await page.evaluate(() => window.asked.length);
      await direct([{ agent: 'codex', verb: 'graph.compose', params: { graph: 'cloisonne', wish: 'low water' } }]);
      await page.waitForFunction(() => document.activeElement?.matches('.sh-blank .mbt.main')); // Codex has not seen your graph before
      const at = await page.evaluate(() => {
        const b = document.activeElement.getBoundingClientRect();
        return [b.left, b.right, innerWidth, !!document.activeElement.closest('.sh[data-here]')];
      });
      must(at[0] >= 0 && at[1] <= at[2] && at[3], `“Send it” stands at ${at}`);
      await page.keyboard.press('Enter');
      const ask = await asked(before + 1);
      must(ask.to === 'compositions/ask' && ask.agent === 'codex', `asked ${JSON.stringify(ask).slice(0, 160)}`);
      await says({ composition: { ...MADE, title: 'Low Water' } });
      await asked(before + 2);
      await says({ done: true });
      const bar = await shows('Low Water', 'cloisonne');
      must(/^\s*Codex[\s\S]*Step back/.test(bar), `the bar says ${bar}`); // who laid something here before is named after it
      must((await painter()) === 'Codex', `painted by ${await painter()}`);
    },
  );

  await runner.check('a graph there is not is refused in words', async () => {
    const [r] = await direct([{ agent: 'codex', verb: 'graph.compose', params: { graph: 'cartography', wish: '' } }]);
    must(r.status === 'refused' && /cannot be painted. These can: Planet, Uranographia/.test(r.why), JSON.stringify(r));
  });
}, { kept: true });
