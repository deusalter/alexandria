#!/usr/bin/env node
// UI test: Note rename shows immediately, preserves words typed during a slowed rename,
// rolls back visibly with reason when the server refuses, and Step back right after press works.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };
  const has = rel => fs.existsSync(path.join(root, rel));
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

  put('Inbox/Alpha.md', 'First line.\n');
  put('Inbox/Beta.md', 'Existing beta.\n');
  put('Inbox/Ref.md', 'Points to [[Alpha]].\n');
  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Inbox/Alpha.md`);
  await page.waitForSelector('textarea.ns-title');
  await page.waitForSelector('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]');

  await runner.check('rename shows in sidebar immediately and keeps words typed while the server move is slowed', async () => {
    let releaseMove;
    const holdMove = new Promise(r => (releaseMove = r));
    await page.route('**/api/notes/move', async route => {
      await holdMove;
      await route.continue();
    }, { times: 1 });

    await page.click('textarea.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Alpha Prime');
    await page.keyboard.press('Enter');

    // Immediately visible in sidebar & toast BEFORE the slowed server responds
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha Prime.md"]').count()) === 1, 'sidebar did not show renamed note immediately');
    await page.locator('#toast button', { hasText: 'Step back' }).waitFor({ state: 'visible' });

    // Type in the body while the rename is still held on the server
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type(' Typed during rename.');

    releaseMove();
    await waitForCondition(() => has('Inbox/Alpha Prime.md') && !has('Inbox/Alpha.md') && read('Inbox/Alpha Prime.md').includes('Typed during rename.'), 'words typed during slowed rename were lost');
    must(read('Inbox/Ref.md') === 'Points to [[Alpha Prime]].\n', 'link did not follow: ' + read('Inbox/Ref.md'));
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Inbox/Alpha Prime.md');
  });

  await runner.check('server refusal (409) during slowed rename rolls back title and sidebar with reason and keeps words typed meanwhile', async () => {
    let releaseRefuse;
    const holdRefuse = new Promise(r => (releaseRefuse = r));
    await page.route('**/api/notes/move', async route => {
      await holdRefuse;
      await route.continue();
    }, { times: 1 });

    await page.click('textarea.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Beta');
    await page.keyboard.press('Enter');

    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha Prime.md"]').count()) === 0, 'optimistic rename did not update sidebar');
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.type(' Still saved after 409.');

    releaseRefuse();
    await page.locator('#toast', { hasText: 'already a note called Beta' }).waitFor({ state: 'visible' });
    await waitForCondition(async () => (await page.locator('textarea.ns-title').inputValue()) === 'Alpha Prime', 'title did not roll back after 409');
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha Prime.md"]').count()) === 1, 'sidebar did not roll back after 409');
    await waitForCondition(() => read('Inbox/Alpha Prime.md').includes('Still saved after 409.'), 'words typed during refused rename were lost');
    must(read('Inbox/Beta.md') === 'Existing beta.\n', 'existing Beta note was touched');
  });

  await runner.check('Step back pressed right after rename while the server is still slowed restores filename and links cleanly', async () => {
    let releaseSlow;
    const holdSlow = new Promise(r => (releaseSlow = r));
    let sawFirst = false;
    await page.route('**/api/notes/move', async route => {
      if (!sawFirst) { sawFirst = true; await holdSlow; }
      await route.continue();
    });

    await page.click('textarea.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Gamma Two');
    await page.keyboard.press('Enter');

    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Gamma Two.md"]').count()) === 1, 'rename not shown immediately');
    const stepBack = page.locator('#toast button', { hasText: 'Step back' });
    await stepBack.waitFor({ state: 'visible' });
    await stepBack.click();

    // Reverted visibly before server even finishes Move 1
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha Prime.md"]').count()) === 1, 'immediate Step back did not restore sidebar row');
    await waitForCondition(async () => (await page.locator('textarea.ns-title').inputValue()) === 'Alpha Prime', 'immediate Step back did not restore title');

    releaseSlow();
    await page.locator('#toast', { hasText: 'Put back.' }).waitFor({ state: 'visible' });
    await waitForCondition(() => has('Inbox/Alpha Prime.md') && !has('Inbox/Gamma Two.md'), 'immediate Step back did not restore file on disk');
    must(read('Inbox/Ref.md') === 'Points to [[Alpha Prime]].\n', 'Step back did not restore link: ' + read('Inbox/Ref.md'));
    must(read('Inbox/Alpha Prime.md').includes('Still saved after 409.'), 'earlier words lost after Step back');
    await page.unroute('**/api/notes/move');
  });

  for (const [when, first] of [['were already being saved', true], ['begin to be saved as you leave it', false]]) await runner.check(`back at the name while the words before ${when}: the half name is not taken, and Step back gives the old one`, async () => {
    let releaseSave, saving = 0;
    const holdSave = new Promise(r => (releaseSave = r)), moves = [];
    await page.route('**/api/notes/file', async route => {
      if (route.request().method() === 'GET') return route.continue();
      saving++;
      await holdSave;
      await route.continue();
    });
    const onMove = r => { if (r.url().endsWith('/api/notes/move')) moves.push(JSON.parse(r.postData()).to); };
    page.on('request', onMove);
    await page.click('textarea.ns-title');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.md-edit:focus');
    const said = first ? 'Slowly saved.' : 'Saved on leaving.';
    await page.keyboard.type(' ' + said);
    if (first) await waitForCondition(() => saving > 0, 'nothing was being saved');
    await page.click('textarea.ns-title');
    await page.keyboard.press('Escape');
    await waitForCondition(() => saving > 0, 'leaving the name saved nothing');
    await page.click('textarea.ns-title');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Del');
    const saved = page.waitForResponse(r => r.url().endsWith('/api/notes/file') && r.request().method() !== 'GET');
    releaseSave();
    await saved;
    await waitForCondition(() => read('Inbox/Alpha Prime.md').includes(said), 'the words were not saved');
    await page.waitForTimeout(400); // long enough for the half name to have been taken
    must(!moves.length, 'a half name was taken: ' + moves);
    await page.keyboard.type('ta Four');
    await page.keyboard.press('Enter');
    await waitForCondition(() => has('Inbox/Delta Four.md'), 'the whole name was not taken');
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await waitForCondition(() => has('Inbox/Alpha Prime.md') && !has('Inbox/Delta Four.md'), 'Step back did not give the old name');
    must(moves.join() === 'Inbox/Delta Four.md,Inbox/Alpha Prime.md', 'moves: ' + moves);
    page.off('request', onMove);
    await page.unroute('**/api/notes/file');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
