import { equal, ok, openReader } from './helpers/reader.mjs';
import { generateReadingState } from './looks/reading-fore-edge.mjs';

const t = await openReader(['w-moby-dick', 'w-walden-and-on-the-duty-of-civil-disobedience', 'w-frankenstein', 'w-phaedrus']), { check } = t.runner;
const meta = generateReadingState(t.dir, 'week');

await check('pressing a sitting band directly trims or removes it with one Step back', async () => {
  const p = await t.page('#your-reading', { ready: '.fe-canvas' });
  const getRows = () => p.evaluate(async () => (await (await import('/ui/js/archive.js')).api('GET', '/api/reading/sessions')).rows);
  const before = await getRows();
  const awayBefore = before.find(r => r.id === meta.awaySittingId);
  ok(awayBefore && awayBefore.seconds >= 3000, 'away sitting present');

  // Press directly on the band itself -> Trim -> Step back
  await p.locator(`.fe-band[data-band="${meta.awaySittingId}"] .fe-band-hit`).click();
  await p.waitForSelector('.fe-fix-slip');
  await p.locator('.fe-fix-slip .fe-fix-primary').click();
  await p.waitForSelector('.fe-step-back');
  const afterTrim = (await getRows()).find(r => r.id === meta.awaySittingId);
  ok(afterTrim.seconds < awayBefore.seconds, 'sitting trimmed on disk');
  await p.locator('.fe-step-back').click();
  await p.waitForSelector('.fe-step-back', { state: 'detached' });
  equal((await getRows()).find(r => r.id === meta.awaySittingId).seconds, awayBefore.seconds, 'Step back restored trimmed sitting');

  // Press directly on the band itself -> Remove sitting -> Step back
  await p.locator(`.fe-band[data-band="${meta.awaySittingId}"] .fe-band-hit`).click();
  await p.waitForSelector('.fe-fix-slip');
  await p.locator('.fe-fix-slip .fe-fix-remove').click();
  await p.waitForSelector('.fe-step-back');
  equal((await getRows()).length, before.length - 1, 'removed one sitting');
  await p.locator('.fe-step-back').click();
  await p.waitForSelector('.fe-step-back', { state: 'detached' });
  equal((await getRows()).length, before.length, 'Step back restored removed sitting');
});

await t.finish();
