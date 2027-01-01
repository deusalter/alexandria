import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', 'removing rule via .ns-rule must not drop focus to BODY');
    await page.waitForFunction(() => document.querySelector('.project-rules > button')?.textContent === 'Agent rules · 1');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

await check('Attach an existing shared skill to a folder with no rules without showing an empty box, and removing the last rule keeps focus', async () => {
  const a = await open(), browser = await launchBrowser();
  try {
    prepare(a.dir);
    const skillDir = path.join(a.dir, 'memory/notes/skills/listen');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: listen\ndescription: Read dialogue aloud.\n---\n\nListen to the cadence.\n');
    const ctx = await browser.newContext(), baseUrl = 'http://' + a.srv.host + ':' + a.srv.port;
    await authenticateContext(ctx, { baseUrl, token: a.srv.token });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/agents', r => r.fulfill({ json: [] }));

    await page.goto(baseUrl + '/ui/index.html?nohint#human-memory/n/The%20Estuary/Style.md');
    await page.waitForSelector('.nc-here-row .nc-more');
    // Folder with no rules shows no empty Agent rules box
    assert.equal(await page.locator('.project-rules').isVisible(), false, 'empty folder rules must stay hidden until asked');

    // Open Agent rules from This folder menu and attach the shared /listen skill
    await page.locator('.nc-here-row .nc-more').click();
    await page.getByRole('menuitem', { name: 'Agent rules' }).click();
    await page.locator('.project-rules').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Add /listen as a rule' }).click();
    await page.waitForFunction(() => document.querySelector('.project-rules > button')?.textContent === 'Agent rules · 1');
    await page.locator('.project-rules .pr-row button', { hasText: 'Skill' }).waitFor({ state: 'visible' });

    // Remove the last rule from inside .project-rules -> focus stays inside .project-rules (never BODY)
    await page.locator('.project-rules .pr-row button', { hasText: 'Skill' }).click();
    await page.getByRole('menuitem', { name: 'Remove rule' }).click();
    await page.waitForFunction(() => document.querySelector('.project-rules > button')?.textContent === 'Agent rules');
    const afterRemove = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      inRules: Boolean(document.activeElement?.closest('.project-rules')),
    }));
    assert.equal(afterRemove.inRules, true, `removing the last rule dropped focus out of .project-rules: ${JSON.stringify(afterRemove)}`);

    // Collapsing the now-empty Agent rules hides the box again without dropping focus to BODY
    await page.locator('.project-rules > button').click();
    await page.locator('.project-rules').waitFor({ state: 'hidden' });
    const afterCollapse = await page.evaluate(() => document.activeElement?.tagName);
    assert.notEqual(afterCollapse, 'BODY', 'collapsing empty Agent rules must not drop focus to BODY');

    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
await end();
