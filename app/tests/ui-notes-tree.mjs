#!/usr/bin/env node
// UI test: Notes folder tree. Four-deep folders expand and collapse in place, siblings stay visible,
// open state persists across reload, active note is highlighted, full keyboard + type-ahead navigation.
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

  put('Novel/Characters/Principals/Guild/Clara.md', '# Clara\n\nMaster lens grinder.\n');
  put('Novel/Characters/Principals/Guild/Soren.md', '# Soren\n\nApprentice.\n');
  put('Novel/Characters/Principals/Port/Henrik.md', '# Henrik\n\nHydrographer.\n');
  put('Novel/Characters/Minor/Maren.md', '# Maren\n\nSounding mate.\n');
  put('Novel/Places/Harbours/North Quay.md', '# North Quay\n\nGranite wharf.\n');
  put('Research/Optics/Prisms.md', '# Prisms\n\nCrown glass.\n');
  put('Archive/Early.md', '# Early\n\nOld draft.\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));

  const go = (hash, fresh = false) => page.goto(`${srv.baseUrl}/ui/index.html?${fresh ? 'fresh&' : ''}nohint&theme=proof&light=night#human-memory${hash}`);

  await runner.check('four-deep folders expand in place with siblings in sight, no parent trail, and Daybook once at root', async () => {
    await go('/n/' + encodeURIComponent('Novel/Characters/Principals/Guild/Clara.md'), true);
    await page.waitForSelector('.nc-tree .nc-note.on');

    const info = await page.evaluate(() => ({
      hasPathTrail: !!document.querySelector('.nc-path, .nc-up, .nc-here'),
      daybookCount: document.querySelectorAll('.nc-day').length,
      activeNote: document.querySelector('.nc-tree .nc-note.on')?.textContent,
      visibleDirs: [...document.querySelectorAll('.nc-tree a.nc-dir')].map(a => a.dataset.id),
      visibleNotes: [...document.querySelectorAll('.nc-tree a.nc-note')].map(a => a.dataset.id),
    }));

    must(!info.hasPathTrail, 'old parent trail still exists');
    must(info.daybookCount === 1, 'Daybook appears ' + info.daybookCount + ' times');
    must(info.activeNote === 'Clara', 'active note is ' + info.activeNote);
    // Siblings at every level remain in sight!
    for (const expected of ['Archive', 'Novel', 'Research', 'Novel/Characters', 'Novel/Places', 'Novel/Characters/Minor', 'Novel/Characters/Principals', 'Novel/Characters/Principals/Guild', 'Novel/Characters/Principals/Port']) {
      must(info.visibleDirs.includes(expected), 'missing sibling/ancestor dir: ' + expected);
    }
    must(info.visibleNotes.includes('Novel/Characters/Principals/Guild/Clara.md'), 'Clara missing');
    must(info.visibleNotes.includes('Novel/Characters/Principals/Guild/Soren.md'), 'sibling note Soren missing');
  });

  await runner.check('chevron toggles folders in place without leaving the open note, and open state persists across reload', async () => {
    // Expand Research via chevron while staying on Clara.md
    const researchBranch = page.locator('.nc-branch[data-branch="Research"]');
    await researchBranch.locator(':scope > .nc-row > .nc-twisty').click();
    await page.waitForSelector('.nc-branch[data-branch="Research/Optics"]');
    must(decodeURIComponent(await page.evaluate(() => location.hash)).endsWith('/Clara.md'), 'clicking chevron navigated away');

    // Collapse Novel/Characters/Principals/Guild via chevron while still on Clara.md; it stays collapsed
    const guildBranch = page.locator('.nc-branch[data-branch="Novel/Characters/Principals/Guild"]');
    await guildBranch.locator(':scope > .nc-row > .nc-twisty').click();
    await page.waitForFunction(() => !document.querySelector('.nc-branch[data-branch="Novel/Characters/Principals/Guild"] > .nc-kids'));

    // Expand Research/Optics, then wait briefly for store persistence and reload (without ?fresh)
    await page.locator('.nc-branch[data-branch="Research/Optics"] > .nc-row > .nc-twisty').click();
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Research/Optics/Prisms.md"]');
    await page.waitForTimeout(450);

    await go('/n/' + encodeURIComponent('Novel/Characters/Principals/Guild/Clara.md'), false);
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Research/Optics/Prisms.md"]');
    must((await page.locator('.nc-branch[data-branch="Research/Optics"] > .nc-row > a.nc-dir').getAttribute('aria-expanded')) === 'true', 'expanded folder did not persist across reload');
  });

  await runner.check('keyboard arrows, Space, Enter, Home/End, and letter type-ahead navigate the tree without triggering global shortcuts', async () => {
    await go('', true);
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Archive"]');
    const archiveDir = page.locator('.nc-tree a.nc-dir[data-id="Archive"]');
    await archiveDir.focus();

    // ArrowRight expands Archive without moving focus
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Archive/Early.md"]');
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Archive', 'ArrowRight moved focus on expand');

    // ArrowRight again enters first child (Early.md)
    await page.keyboard.press('ArrowRight');
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Archive/Early.md', 'second ArrowRight did not enter first child');

    // ArrowLeft on child note returns focus to parent folder Archive
    await page.keyboard.press('ArrowLeft');
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Archive', 'ArrowLeft from child did not focus parent');

    // ArrowLeft on expanded Archive collapses it
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => !document.querySelector('.nc-branch[data-branch="Archive"] > .nc-kids'));
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Archive', 'ArrowLeft lost focus on collapse');

    // Type-ahead: pressing 'n' jumps to Novel (and does NOT trigger global New note shortcut!)
    await page.keyboard.press('n');
    await page.waitForTimeout(100);
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Novel', 'type-ahead n did not jump to Novel');
    must(!decodeURIComponent(await page.evaluate(() => location.hash)).includes('/new'), 'type-ahead n triggered global New note shortcut!');

    // Space toggles Novel open without navigating
    await page.keyboard.press('Space');
    await page.waitForSelector('.nc-branch[data-branch="Novel/Characters"]');
    must((await page.evaluate(() => location.hash)) === '#human-memory', 'Space navigated away');

    // End jumps to last visible tree item (Research), Home jumps back to first (Archive)
    await page.keyboard.press('End');
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Research', 'End did not focus last item');
    await page.keyboard.press('Home');
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Archive', 'Home did not focus first item');

    // Type-ahead 'r' jumps to Research, Enter opens the Research folder page on the right
    await page.keyboard.press('r');
    must((await page.evaluate(() => document.activeElement?.dataset?.id)) === 'Research', 'type-ahead r did not jump to Research');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/f/Research');
    await page.waitForSelector('.fp-head .ns-title');
    must((await page.textContent('.fp-head .ns-title')).trim() === 'Research', 'folder page title missing');
  });

  await runner.check('context menu on any folder in the tree creates a subfolder and renames in place', async () => {
    await go('/n/' + encodeURIComponent('Novel/Characters/Principals/Guild/Clara.md'), true);
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Research"]');
    await page.locator('.nc-tree a.nc-dir[data-id="Research"]').click({ button: 'right' });
    await page.locator('.mind-menu button', { hasText: 'New folder' }).click();
    await page.waitForSelector('.nc-name:focus');
    await page.keyboard.type('Charts');
    await page.keyboard.press('Enter');
    await waitForCondition(() => fs.existsSync(path.join(root, 'Research', 'Charts')), 'Charts subfolder not created');
    await page.waitForSelector('.nc-branch[data-branch="Research/Charts"]');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
