import assert from 'node:assert/strict';
import { check, end, open } from './helpers/novel.mjs';
import { authenticateContext, launchBrowser } from './ui-harness.mjs';
import show, { prepare } from './looks/skills.mjs';

await check('Choose skills from the folder and name one in a question by keyboard', async () => {
  const a = await open(), browser = await launchBrowser();
  try {
    prepare(a.dir);
    const ctx = await browser.newContext(), baseUrl = 'http://' + a.srv.host + ':' + a.srv.port;
    await authenticateContext(ctx, { baseUrl, token: a.srv.token });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'codex', installed: true }] }));
    await page.goto(baseUrl + '/ui/index.html?nohint#human-memory/n/The%20Estuary/Style.md');
    await show({ page });
    const line = page.locator('.dl-line');
    assert.equal(await page.locator('.dl-errand').isVisible(), false);
    await line.press('ArrowDown');
    await line.press('Tab');
    assert.equal(await line.inputValue(), 'Read the opening with /arrivals ');
    assert.ok(await page.locator('.dl-errand').isVisible());
    await line.press('Backspace');
    assert.equal(await line.inputValue(), 'Read the opening with ');
    await line.fill('/vo');
    await page.locator('.skill-list [role=option]').waitFor();
    await line.press('Enter');
    assert.equal(await line.inputValue(), '/voice ');
    await line.press('ArrowLeft');
    await line.press('Backspace');
    assert.equal(await line.inputValue(), ' ');
    await line.fill('and /voice');
    await line.press('Backspace');
    assert.equal(await line.inputValue(), 'and /voic');
    await line.fill('');
    await line.press('Escape');
    await page.goto(baseUrl + '/ui/index.html?nohint#human-memory/n/The%20Estuary/skills/voice/SKILL.md');
    await page.getByRole('button', { name: 'Skill', exact: true }).first().press('Enter');
    await page.getByText('Remove skill', { exact: true }).press('Enter');
    await page.locator('.ns-rule').waitFor({ state: 'hidden' });
    await page.locator('.ns-head [aria-label="This note"]').click();
    await page.getByText('Use as a skill', { exact: true }).press('Enter');
    await page.locator('.ns-rule').waitFor();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
await end();
