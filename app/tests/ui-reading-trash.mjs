import { equal, openReader } from './helpers/reader.mjs';
import { readings } from './looks/reading-year.mjs';

const t = await openReader(), { check } = t.runner;
readings(t.dir, 7);
await check('one sitting, then all the days, can be brought back', async () => {
  const p = await t.page('#your-reading', { ready: '.yr-detail' });
  const press = name => p.locator('.yr-page').getByRole('button', { name, exact: true }).click();
  const count = async n => {
    await p.waitForFunction(n => document.querySelectorAll('.yr-mark').length === n, n);
    const { rows } = await p.evaluate(async () => (await import('/ui/js/archive.js')).api('GET', '/api/reading/sessions'));
    equal(rows.length, n, 'on disk');
  };
  await count(6);
  await press('Edit');
  await press('Remove all reading time');
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Done', exact: true }).waitFor();
  await p.keyboard.press('Escape');
  await press('Edit');
  await p.getByRole('button', { name: /Remove this sitting.*Moby.*7:14 pm/i }).click();
  await count(5);
  await press('Step back');
  await count(6);
  await press('Edit');
  await press('Remove all reading time');
  await press('Cancel');
  await count(6);
  await press('Remove all reading time');
  await press('Move all');
  await p.waitForSelector('.nothing');
  await count(0);
  await press('Step back');
  await count(6);
});
await t.finish();
