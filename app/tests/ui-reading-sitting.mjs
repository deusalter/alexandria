import { equal, ok, openReader } from './helpers/reader.mjs';
import openSitting, { prepare } from './looks/reading-sitting.mjs';

const t = await openReader();
prepare(t.dir);
await t.runner.check('a candle counts the sitting and Edit keeps the original stretches', async () => {
  const page = await t.page('#library', { ready: '.lib-lead' });
  const requested = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/reading/phrases') requested.push(url.searchParams.get('ids').split(','));
  });
  await openSitting({ page });
  equal(await page.locator('.cd-hit').count(), 1);
  ok(/12\s+min/.test(await page.innerText('.cd-pop-head')), 'all twelve minutes');
  equal(await page.locator('.cd-pop-row').count(), 48);
  ok(await page.locator('.cd-pop-rows').evaluate(el => el.scrollWidth <= el.clientWidth), 'only scroll down');
  equal(await page.locator('.cd-trim-inline').first().innerText(), '15 sec');
  equal(await page.locator('.cd-min-input').count(), 0, 'no minute invented for each row');
  equal(await page.getByText('Clear brief visits').count(), 0);
  ok(requested.every(batch => batch.length <= 40) && requested.flat().includes('stretch-47'), 'the closing words are requested too');
  const ids = () => page.evaluate(async () => (await (await import('/ui/js/archive.js')).api('GET', '/api/reading/sessions')).rows.map(r => r.id));
  const before = await ids();
  await page.locator('.cd-pop .cd-danger').first().click();
  await page.waitForSelector('.cd-undo');
  equal(await ids(), before.slice(1), 'only the selected stretch was removed');
  await page.click('.cd-undo');
  await page.waitForSelector('.cd-undo', { state: 'detached' });
  equal(await ids(), before, 'Step back restores the row in order');
});
await t.finish();
