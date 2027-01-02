// Left bar always follows the project on the page (manuscript A, manuscript B,
// notes-only folder project, All projects, New project), and loose notes in a
// project folder are grouped by what they are (People, Places, Plot, History)
// on the dashboard, in the Studio drawer, and on a folder project home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-multi-proj-rail-'));
await ensureArchiveLayout(archive);

function writeFile(rel, body) {
  const full = path.join(archive, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
}

const MS_A = 'ms-salt-road';
const MS_B = 'ms-winter-harbour';

writeFile(`manuscripts/${MS_A}/manuscript.json`, JSON.stringify({
  id: MS_A,
  title: 'The Salt Road',
  kind: 'novel',
  chapters: [
    { id: `${MS_A}/01`, n: 1, title: 'Low Water', file: '01-low-water.md', status: 'draft' },
    { id: `${MS_A}/02`, n: 2, title: 'Breakwater', file: '02-breakwater.md', status: 'draft' },
  ],
}, null, 2));
writeFile(`manuscripts/${MS_A}/01-low-water.md`, 'Ines stood at the edge of the quay while the lantern burned low.\n');
writeFile(`manuscripts/${MS_A}/02-breakwater.md`, 'Reyes waited beside the harbour wall until morning.\n');
writeFile(`manuscripts/${MS_A}/belongs.json`, JSON.stringify({ folders: ['The Salt Road'] }));

writeFile(`manuscripts/${MS_B}/manuscript.json`, JSON.stringify({
  id: MS_B,
  title: 'Winter Harbour',
  kind: 'novel',
  chapters: [
    { id: `${MS_B}/01`, n: 1, title: 'First Ice', file: '01-first-ice.md', status: 'draft' },
    { id: `${MS_B}/02`, n: 2, title: 'North Pier', file: '02-north-pier.md', status: 'draft' },
  ],
}, null, 2));
writeFile(`manuscripts/${MS_B}/01-first-ice.md`, 'Maren checked the winter lines before dawn.\n');
writeFile(`manuscripts/${MS_B}/02-north-pier.md`, 'The frozen piling creaked against the hull.\n');

// Loose notes directly inside The Salt Road (no subfolders)
writeFile('memory/notes/The Salt Road/Ines Duarte.md', '# Ines Duarte\n\nThirty-four, harbour pilot and sister of the innkeeper. She keeps the ledger.\n');
writeFile('memory/notes/The Salt Road/Porto Vale.md', '# Porto Vale\n\nA walled harbour town on the northern coast, built into the salt cliffs.\n');
writeFile('memory/notes/The Salt Road/The Ending.md', '# The Ending\n\nIn the final scene the ship returns without a light.\n');
writeFile('memory/notes/The Salt Road/The 1842 Flood.md', '# The 1842 Flood\n\nForty years before the story begins, the winter storm broke the old sea wall in 1842.\n');

// Notes-only project folder with loose notes
writeFile('memory/notes/Field Sketches/Captain Hale.md', '# Captain Hale\n\nFifty-two, retired pilot who remembers every shoal.\n');
writeFile('memory/notes/Field Sketches/South Lighthouse.md', '# South Lighthouse\n\nStands on the eastern headland above the surf.\n');
writeFile('memory/notes/Field Sketches/Act Two Outline.md', '# Act Two Outline\n\nTurning point when the beacon fails in chapter four.\n');

const saltDiskBefore = fs.readdirSync(path.join(archive, 'memory/notes/The Salt Road')).sort();
const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

try {
  await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(String(e)));

  await runner.check('left bar follows each project on the page: manuscript A, manuscript B, folder project, All projects, and New project', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#studio/${MS_A}/home`, { waitUntil: 'load' });
    await page.waitForSelector('.page.studio-table .tb-open-sheet');
    await page.waitForFunction(() => document.querySelector('#rail-here .rh-title')?.textContent?.trim() === 'The Salt Road');

    const railA = await page.evaluate(() => ({
      title: document.querySelector('#rail-here .rh-title')?.textContent?.trim(),
      chapters: [...document.querySelectorAll('#rail-here .rh-ch .rh-ch-t')].map((el) => el.textContent.trim()),
      questionsHref: document.querySelector('#rail-here a[href^="#questions/"]')?.getAttribute('href'),
    }));
    assert.equal(railA.title, 'The Salt Road');
    assert.deepEqual(railA.chapters, ['Low Water', 'Breakwater']);
    assert.equal(railA.questionsHref, `#questions/${MS_A}`);

    // Switch to Manuscript B via left bar Projects list
    await page.locator('#rail-here .rh-proj-list a', { hasText: 'Winter Harbour' }).click();
    await page.waitForFunction((id) => document.querySelector('.page.studio-table')?.dataset?.ms === id, MS_B);
    await page.waitForFunction(() => document.querySelector('#rail-here .rh-title')?.textContent?.trim() === 'Winter Harbour');

    const railB = await page.evaluate(() => ({
      title: document.querySelector('#rail-here .rh-title')?.textContent?.trim(),
      chapters: [...document.querySelectorAll('#rail-here .rh-ch .rh-ch-t')].map((el) => el.textContent.trim()),
      questionsHref: document.querySelector('#rail-here a[href^="#questions/"]')?.getAttribute('href'),
      exportHref: document.querySelector('#rail-here a[href^="#export/"]')?.getAttribute('href'),
    }));
    assert.equal(railB.title, 'Winter Harbour');
    assert.deepEqual(railB.chapters, ['First Ice', 'North Pier']);
    assert.equal(railB.questionsHref, `#questions/${MS_B}`);
    assert.equal(railB.exportHref, `#export/${MS_B}`);

    // Pressing People from Winter Harbour's bar opens Winter Harbour's People panel (never Salt Road's)
    await page.locator('#rail-here .rh-tools-grid button', { hasText: 'People' }).click();
    await page.waitForSelector('.writing-page .cm-content');
    assert.ok(page.url().includes(`#studio/${MS_B}/`), `People button opened wrong manuscript: ${page.url()}`);

    // Going to Sources from Winter Harbour keeps the left bar on Winter Harbour
    await page.evaluate((id) => window.AX.go(`#studio/${id}/home`), MS_B);
    await page.waitForFunction((id) => document.querySelector('.page.studio-table')?.dataset?.ms === id, MS_B);
    await page.locator('#rail-here .rh-tools-grid a', { hasText: 'Sources' }).click();
    await page.waitForFunction(() => location.hash === '#sources');
    await page.waitForFunction(() => document.querySelector('#rail-here .rh-title')?.textContent?.trim() === 'Winter Harbour');

    // Notes-only folder project: left bar shows that folder, never another manuscript's chapters, People, or Days
    await page.evaluate(() => window.AX.go('#studio/folder/Field%20Sketches'));
    await page.waitForSelector('.page.studio-home.is-notes-only');
    await page.waitForFunction(() => document.querySelector('#rail-here .rh-title')?.textContent?.trim() === 'Field Sketches');
    const railFolder = await page.evaluate(() => ({
      title: document.querySelector('#rail-here .rh-title')?.textContent?.trim(),
      hasChapters: document.querySelectorAll('#rail-here .rh-ch').length,
      hasToolsGrid: Boolean(document.querySelector('#rail-here .rh-tools-grid')),
      items: [...document.querySelectorAll('#rail-here .rh-item')].map((el) => el.textContent.trim()),
    }));
    assert.equal(railFolder.title, 'Field Sketches');
    assert.equal(railFolder.hasChapters, 0, 'folder project must not show chapters of another manuscript');
    assert.equal(railFolder.hasToolsGrid, false, 'folder project must not show People/Days of another manuscript');
    assert.ok(!railFolder.items.includes('People') && !railFolder.items.includes('Days'), `unexpected People/Days in folder rail: ${railFolder.items.join(', ')}`);
    assert.ok(railFolder.items.includes('In Notes'), `missing In Notes link: ${railFolder.items.join(', ')}`);

    // All projects: left bar shows projects list, never one manuscript's chapters, People, or Days
    await page.evaluate(() => window.AX.go('#studio/projects'));
    await page.waitForSelector('.page.studio-projects');
    await page.waitForSelector('#rail-here .rh-scroll[data-studio-view="projects"]');
    const railAll = await page.evaluate(() => ({
      hasChapters: document.querySelectorAll('#rail-here .rh-ch').length,
      hasToolsGrid: Boolean(document.querySelector('#rail-here .rh-tools-grid')),
      items: [...document.querySelectorAll('#rail-here .rh-item')].map((el) => el.textContent.trim()),
    }));
    assert.equal(railAll.hasChapters, 0, 'All projects must not show one manuscript chapters');
    assert.equal(railAll.hasToolsGrid, false, 'All projects must not show one manuscript People/Days');
    assert.ok(railAll.items.includes('The Salt Road') && railAll.items.includes('Winter Harbour'), `All projects rail must list manuscripts: ${railAll.items.join(', ')}`);

    // New project: left bar never shows another manuscript's chapters, People, or Days
    await page.evaluate(() => window.AX.go('#studio/new'));
    await page.waitForSelector('#rail-here .rh-scroll[data-studio-view="new"]');
    const railNew = await page.evaluate(() => ({
      title: document.querySelector('#rail-here .rh-title')?.textContent?.trim(),
      hasChapters: document.querySelectorAll('#rail-here .rh-ch').length,
      hasToolsGrid: Boolean(document.querySelector('#rail-here .rh-tools-grid')),
    }));
    assert.equal(railNew.title, 'New project');
    assert.equal(railNew.hasChapters, 0, 'New project must not show another manuscript chapters');
    assert.equal(railNew.hasToolsGrid, false, 'New project must not show another manuscript People/Days');
  });

  await runner.check('loose notes in a project folder group into People, Places, Plot, History on dashboard, drawer, and folder home without moving files', async () => {
    // 1. Studio dashboard notebook
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nav=left&nohint&nopharos=1#studio/${MS_A}/home`, { waitUntil: 'load' });
    await page.waitForSelector('.tb-folio h3 a');
    const dashGroups = await page.evaluate(() => [...document.querySelectorAll('.tb-folio h3 a')].map((a) => a.textContent.trim()).sort());
    assert.deepEqual(dashGroups, ['History', 'People', 'Places', 'Plot'], `dashboard loose groups: ${dashGroups.join(', ')}`);

    // 2. Studio writing page Notes drawer tab
    await page.locator('.tb-write-btn').click();
    await page.waitForSelector('.writing-page .cm-content');
    await page.evaluate(async () => {
      window.AX.store.set('nav.keep.writing', true, { immediate: true });
      await window.AX.store.settled();
    });
    if (await page.evaluate(() => document.documentElement.dataset.railFolded === 'true')) {
      await page.locator('#rail-edge').click();
      await page.waitForFunction(() => document.documentElement.dataset.railFolded !== 'true');
    }
    await page.waitForSelector('#rail-here .pp-tab');
    await page.locator('#rail-here .pp-tab', { hasText: 'Notes' }).click();
    await page.waitForSelector('#rail-here .pp-folder .pp-folder-name');
    const drawerGroups = await page.evaluate(() => [...document.querySelectorAll('#rail-here .pp-folder .pp-folder-name')].map((el) => el.textContent.trim()).sort());
    assert.deepEqual(drawerGroups, ['History', 'People', 'Places', 'Plot'], `drawer loose groups: ${drawerGroups.join(', ')}`);

    // Opening Plot group shows The Ending
    const plotBtn = page.locator('#rail-here .pp-folder', { hasText: 'Plot' });
    if ((await plotBtn.getAttribute('aria-expanded')) !== 'true') await plotBtn.click();
    await page.locator('#rail-here .pp-note-row .pp-note-name', { hasText: 'The Ending' }).waitFor({ state: 'visible', timeout: 8000 });
    const plotNotes = await page.locator('#rail-here .pp-note-row .pp-note-name').allTextContents();
    assert.ok(plotNotes.includes('The Ending'), `expected The Ending in Plot group, got ${plotNotes.join(', ')}`);

    // 3. Notes-only folder home
    await page.evaluate(() => window.AX.go('#studio/folder/Field%20Sketches'));
    await page.waitForSelector('.page.studio-home .sh-folder-name');
    const folderGroups = await page.evaluate(() => [...document.querySelectorAll('.sh-folder-name')].map((el) => el.textContent.trim()).sort());
    assert.deepEqual(folderGroups, ['People', 'Places', 'Plot'], `folder home loose groups: ${folderGroups.join(', ')}`);

    // Verify no files moved on disk
    assert.deepEqual(fs.readdirSync(path.join(archive, 'memory/notes/The Salt Road')).sort(), saltDiskBefore, 'loose files stayed unmoved on disk');
  });

  await ctx.close();

  await runner.check('looking at a 40-chapter dashboard never moves stopped chapter to 1; card, bar, All projects, and Write all agree on chapter 40', async () => {
    const MS_FORTY = 'ms-00-forty';
    const fortyChapters = Array.from({ length: 40 }, (_, i) => {
      const n = i + 1;
      const code = String(n).padStart(2, '0');
      const title = n === 1 ? 'Harbour Fog' : n === 40 ? 'The Outer Light' : `Crossing ${n}`;
      const file = `${code}-chapter-${code}.md`;
      writeFile(`manuscripts/${MS_FORTY}/${file}`, `Prose for chapter ${n} of the long voyage along the coast.\n`);
      return { id: `${MS_FORTY}/${code}`, n, title, file, status: 'drafted', words: 11, lastEdited: '2026-12-30' };
    });
    writeFile(`manuscripts/${MS_FORTY}/manuscript.json`, JSON.stringify({
      id: MS_FORTY,
      title: 'Forty Bearings',
      kind: 'novel',
      chapters: fortyChapters,
    }, null, 2));

    const freshCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(freshCtx, srv);
    const p = await freshCtx.newPage();
    p.setDefaultTimeout(15000);
    p.on('pageerror', (e) => errors.push(String(e)));

    // 1. Fresh visit on Library: left bar word beside Studio already names chapter 40 (never chapter 1).
    await p.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=proof&light=night&nav=left&nohint&nopharos=1#library`, { waitUntil: 'load' });
    await p.waitForFunction(() => {
      const el = document.querySelector('#places .rail-resume[data-resume="studio"]');
      return el && !el.hidden && el.textContent.trim().length > 0;
    });
    const barFirst = await p.evaluate(() => {
      const el = document.querySelector('#places .rail-resume[data-resume="studio"]');
      return { label: el?.textContent?.trim(), href: el?.getAttribute('href'), lastStudio: window.AX.store.get('last.studio', '') };
    });
    assert.equal(barFirst.label, 'The Outer Light', `bar beside Studio on first visit: ${JSON.stringify(barFirst)}`);
    assert.equal(barFirst.href, `#studio/${MS_FORTY}/40`, `bar resume href on first visit: ${JSON.stringify(barFirst)}`);
    assert.equal(barFirst.lastStudio, '', 'first visit must not invent last.studio');

    // 2. Visit the 40-chapter dashboard: card shows chapter 40 and looking writes nothing to store.
    await p.evaluate((id) => window.AX.go(`#studio/${id}/home`), MS_FORTY);
    await p.waitForSelector('.page.studio-table .tb-open-title');
    const cardFirst = await p.evaluate((id) => ({
      title: document.querySelector('.page.studio-table .tb-open-title')?.textContent?.trim(),
      folio: document.querySelector('.page.studio-table .tb-folio-no')?.textContent?.trim(),
      lastStudio: window.AX.store.get('last.studio', ''),
      place: window.AX.store.get('place.' + id, null),
    }), MS_FORTY);
    assert.equal(cardFirst.title, 'The Outer Light', `dashboard card first visit: ${JSON.stringify(cardFirst)}`);
    assert.equal(cardFirst.folio, '40', `dashboard card folio first visit: ${JSON.stringify(cardFirst)}`);
    assert.equal(cardFirst.lastStudio, '', `visiting dashboard must not write last.studio: ${JSON.stringify(cardFirst)}`);
    assert.equal(cardFirst.place, null, `visiting dashboard must not write place: ${JSON.stringify(cardFirst)}`);

    // 3. Go to Library and return to Studio: bar, card, All projects Continue, and Write all still agree on chapter 40.
    await p.evaluate(() => window.AX.go('#library'));
    await p.waitForFunction(() => location.hash === '#library');
    const barAfter = await p.evaluate(() => {
      const el = document.querySelector('#places .rail-resume[data-resume="studio"]');
      return { label: el?.textContent?.trim(), href: el?.getAttribute('href') };
    });
    assert.equal(barAfter.label, 'The Outer Light', `bar after visiting dashboard: ${JSON.stringify(barAfter)}`);
    assert.equal(barAfter.href, `#studio/${MS_FORTY}/40`, `bar href after visiting dashboard: ${JSON.stringify(barAfter)}`);

    await p.evaluate(() => window.AX.go('#studio'));
    await p.waitForSelector('.page.studio-table .tb-open-title');
    const cardSecond = await p.evaluate(() => ({
      title: document.querySelector('.page.studio-table .tb-open-title')?.textContent?.trim(),
      folio: document.querySelector('.page.studio-table .tb-folio-no')?.textContent?.trim(),
    }));
    assert.equal(cardSecond.title, 'The Outer Light', `dashboard card after Library -> Studio: ${JSON.stringify(cardSecond)}`);
    assert.equal(cardSecond.folio, '40', `dashboard card folio after Library -> Studio: ${JSON.stringify(cardSecond)}`);

    // 4. All projects: the card shows the page of chapter 40 under its title, and Continue links to /40.
    await p.evaluate(() => window.AX.go('#studio/projects'));
    await p.waitForSelector('.page.studio-projects a[href*="' + MS_FORTY + '"]');
    const projContinue = await p.evaluate((id) => {
      const links = [...document.querySelectorAll('.page.studio-projects a.sp-continue-btn, .page.studio-projects a.sp-continue-quiet')];
      const match = links.find((a) => (a.getAttribute('href') || '').startsWith(`#studio/${id}/`));
      return match ? { text: match.textContent.trim(), href: match.getAttribute('href'), leaf: match.closest('.sp-folio')?.querySelector('.sp-leaf-head')?.textContent?.trim() } : null;
    }, MS_FORTY);
    assert.ok(projContinue, 'missing Continue link for Forty Bearings on All projects');
    assert.equal(projContinue.leaf, 'The Outer Light', `All projects shows another chapter's page: ${JSON.stringify(projContinue)}`);
    assert.equal(projContinue.text, 'Continue', `All projects Continue label: ${JSON.stringify(projContinue)}`);
    assert.equal(projContinue.href, `#studio/${MS_FORTY}/40`, `All projects Continue href: ${JSON.stringify(projContinue)}`);

    // 5. Return to dashboard and click Write: opens chapter 40 (never chapter 1).
    await p.evaluate((id) => window.AX.go(`#studio/${id}/home`), MS_FORTY);
    await p.waitForSelector('.page.studio-table .tb-write-btn');
    await p.locator('.page.studio-table .tb-write-btn').click();
    await p.waitForSelector('.writing-page .cm-content');
    await p.waitForFunction((id) => location.hash === `#studio/${id}/40`, MS_FORTY);

    await freshCtx.close();
  });

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
} finally {
  await browser.close().catch(() => {});
  await srv.stop().catch(() => {});
  fs.rmSync(archive, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
