import assert from 'node:assert/strict';
import { check, end, open } from './helpers/novel.mjs';
import { authenticateContext, launchBrowser } from './ui-harness.mjs';
import show, { prepare } from './looks/rules.mjs';

await check('Set a rule from its note, add a suggested one by keyboard and remove the first', async () => {
  const a = await open(), browser = await launchBrowser();
  try {
    prepare(a.dir);
    const ctx = await browser.newContext(), baseUrl = 'http://' + a.srv.host + ':' + a.srv.port;
    await authenticateContext(ctx, { baseUrl, token: a.srv.token });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/agents', r => r.fulfill({ json: [] }));
    await page.goto(baseUrl + '/ui/index.html?nohint#human-memory/n/The%20Estuary/Style.md');
    await page.waitForSelector('.ns-head [aria-label="This note"]');
    assert.equal(await page.locator('.project-rules').isVisible(), false, 'empty folder rules hidden until a rule exists');
    await show({ page });
    await page.getByRole('button', { name: 'Add Constitution as a rule' }).press('Enter');
    await page.locator('.project-rules').getByText('When needed').waitFor();
    await page.locator('textarea.ns-title').fill('Voice');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.endsWith('/Voice.md'));
    await page.locator('.ns-rule').press('Enter');
    await page.getByText('Remove rule', { exact: true }).press('Enter');
    await page.locator('.ns-rule').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.querySelector('.project-rules > button')?.textContent === 'Agent rules · 1');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
await end();
