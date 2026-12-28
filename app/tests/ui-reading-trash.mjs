import { equal, ok, openReader } from './helpers/reader.mjs';
import { generateReadingState } from './looks/reading-fore-edge.mjs';

const t = await openReader(['w-moby-dick', 'w-walden-and-on-the-duty-of-civil-disobedience', 'w-frankenstein', 'w-phaedrus']), { check } = t.runner;
const meta = generateReadingState(t.dir, 'week');

await check('pressing a sitting band trims or removes it directly with one Step back, and Rules clears all', async () => {
  const p = await t.page('#your-reading', { ready: '.fe-svg .fe-book' });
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

  // Remove all via Rules -> Step back
  await p.getByRole('button', { name: 'Rules', exact: true }).click();
  await p.getByRole('button', { name: 'Remove all reading time', exact: true }).click();
  await p.getByRole('button', { name: 'Move all', exact: true }).click();
  await p.waitForSelector('.nothing');
  equal((await getRows()).length, 0, 'all moved to trash');
  await p.locator('.nothing').getByRole('button', { name: 'Step back', exact: true }).click();
  await p.waitForSelector('.fe-svg .fe-book');
  equal((await getRows()).length, before.length, 'all restored');
});

await t.finish();
