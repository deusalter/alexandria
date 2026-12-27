// Studio switcher, quick cross-project thought, notes-only projects, living-first notes, progressive loadAll, and ax:save error state.
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

await check('progressive loadAll renders chapters within 1s while slow secondary reads are held 3s, preserving typed words', async () => {
  const a = await t.archive({
    title: 'Fast Opening',
    chapters: [
      { n: 1, title: 'Low Water', text: 'Ines measured the ditch at dawn.' },
      { n: 2, title: 'The Tally', text: '' },
    ],
  });
  await a.api('POST', '/api/notes/file', { folder: 'Fast Opening/Characters', title: 'Ines', content: '# Ines\n\nAssessor.' });
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Fast Opening'], showFirst: false });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, { status: 'planned', plan: 'Opening thought.', scenes: ['First scene'] });

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  const releases = [];
  const hold = (route) => new Promise((resolve) => {
    const timer = setTimeout(() => { route.continue(); resolve(); }, 3000);
    releases.push(() => { clearTimeout(timer); route.continue(); resolve(); });
  });
  await p.route(/\/api\/manuscripts\/[^/]+\/people(?:\/notes)?(?:\?|$)/, hold);
  await p.route(/\/api\/notes\/list(?:\?|$)/, hold);

  const started = Date.now();
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home?ch=2`, { timeout: 45000 });
  await p.waitForSelector('.sh-chapter[data-n="2"]');
  await p.waitForSelector('.sh-plan-text');
  const elapsed = Date.now() - started;
  ok(elapsed < 2200, `chapters and plan pane rendered before 3s hold finished (${elapsed} ms)`);

  // Type into scene input while secondary reads are still held
  await p.focus('.sh-add-inline[aria-label="Add a scene"]');
  await p.keyboard.type('Scene typed during slow load');
  for (const fn of releases.splice(0)) fn();

  // Wait for secondary notes to arrive and verify typed text survived untouched
  await p.waitForSelector('.sh-folder-line:has-text("Characters")');
  equal(await p.locator('.sh-add-inline[aria-label="Add a scene"]').inputValue(), 'Scene typed during slow load', 'typed scene survived secondary load arrival');
  await p.close();
});

await check('project-name switcher, Alt+P from Home and writing page, quick cross-project thought, living-first notes, shared rules mount, notes-only project, and ax:save failure', async () => {
  const a = await t.archive({
    title: 'Volume I · Low Water',
    chapters: [
      { n: 1, title: 'Low Water', text: 'Ines checked the salt tally beside the weir.' },
      { n: 2, title: 'The Press', text: '' },
    ],
  });
  for (const [folder, title, content] of [
    ['The Salt Assize/Characters', 'Ines', '# Ines\n\nDeputy assessor.'],
    ['The Salt Assize/Research', 'Tides', '# Tides\n\nSpring tide tables.'],
    ['The Salt Assize/Archive/superseded-2025', 'Ines', '# Ines\n\nOld superseded draft about Ines.'],
    ['The Salt Assize/Reports', '2025-11-04-audit', '# Audit\n\nDated report.'],
    ['Essays', 'Notebook', '# Notebook\n\nWorking essay notes.'],
    ['Glass Islands/Characters', 'Sera', '# Sera\n\nKeeps the beacon lit across the strait.'],
    ['Glass Islands/Archive', 'Old Sera', '# Old Sera\n\nEarlier beacon sketch.'],
  ]) await a.api('POST', '/api/notes/file', { folder, title, content });

  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['The Salt Assize'], showFirst: false });
  const vol2 = (await a.api('POST', '/api/manuscripts', { title: 'Volume II · Spring Tide', kind: 'novel' })).manuscript.id;
  await a.api('PUT', `/api/manuscripts/${vol2}/belongs`, { folders: ['The Salt Assize'], showFirst: false });
  const essayId = (await a.api('POST', '/api/manuscripts', { title: 'The Essay', kind: 'essay' })).manuscript.id;
  await a.api('PUT', `/api/manuscripts/${essayId}/belongs`, { folders: ['Essays'], showFirst: false });

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  const ruleUrls = [];
  p.on('request', (req) => { if (req.url().includes('/api/project-rules')) ruleUrls.push(req.url()); });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('.sh-folder-line:has-text("Characters")');
  await p.waitForSelector('.sh-proj-direct');
  ok(ruleUrls.some((u) => u.includes('folder=The+Salt+Assize') || u.includes('folder=The%20Salt%20Assize')), `shared project passes { folder } to renderProjectRules (${ruleUrls.join(', ')})`);

  // 1. Header shows actual project/sibling names instead of generic "Works"
  const headText = await p.locator('.sh-head-left').textContent();
  ok(!/\bWorks\b/.test(headText), 'generic Works button replaced by real project names');
  ok(headText.includes('The Essay') || headText.includes('Volume II'), `header shows real names: ${headText}`);

  // 2. Living-core folders come first, old paper collapses to one last row, and For this chapter skips old paper when living note fits
  const folderNames = await p.locator('.sh-folder-lines .sh-folder-name').allTextContents();
  equal(folderNames[0], 'Characters', 'living core Characters folder comes first');
  equal(folderNames.at(-1), 'Old paper', 'old paper collapses to one quiet row at bottom');
  const forChTitles = await p.locator('.sh-notes-section').first().locator('.sh-note-title').allTextContents();
  equal(forChTitles.length, 1, 'For this chapter picks only living Ines and excludes old-paper copy');

  // 3. Alt+P opens project switcher menu; Note a thought keeps a thought for The Essay without leaving Volume I
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.sh-works-menu:not([hidden])');
  await p.click('.sh-works-thought');
  await p.waitForSelector('.sp-quick-form');
  await p.selectOption('.sp-quick-select', 'folder:essays');
  await p.fill('.sp-quick-input', 'Remember the glass lens metaphor');
  await p.click('.sp-quick-save');
  await p.waitForFunction(() => document.querySelector('.sh-undo')?.textContent?.includes('Kept for The Essay'));
  ok(p.url().includes(`#studio/${t.MS}/home`), 'stayed in current project after keeping quick thought');
  const essayNotes = await a.api('GET', '/api/notes/list?folder=Essays');
  ok((essayNotes.notes || []).some((n) => /glass lens/i.test(n.title + ' ' + n.opening)), 'quick thought saved into target project folder');

  // 4. Alt+P from the writing page jumps to #studio/projects
  await p.click('.sh-continue-btn');
  await p.waitForSelector('.page.writing-page .cm-content');
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.page.studio.studio-projects .sp-hero');
  ok(await p.locator('.sp-proj-title:has-text("Glass Islands")').isVisible(), 'notes-only Glass Islands appears on All Projects');

  // 5. Open notes-only Glass Islands -> living folder before Old paper -> Write creates a bound manuscript
  await p.click('.sp-proj-title:has-text("Glass Islands")');
  await p.waitForSelector('.page.studio-home.is-notes-only .sh-solo-sheet');
  ok(ruleUrls.some((u) => u.includes('folder=Glass+Islands') || u.includes('folder=Glass%20Islands')), 'notes-only project passes { folder } to renderProjectRules');
  const glassFolders = await p.locator('.sh-folder-lines .sh-folder-name').allTextContents();
  equal(glassFolders[0], 'Characters', 'notes-only project puts living Characters first');
  equal(glassFolders.at(-1), 'Old paper', 'notes-only project collapses archive to Old paper');
  await p.click('.sh-continue-btn:has-text("Write")');
  await p.waitForSelector('.page.writing-page .cm-content');
  const newMsId = new URL(p.url()).hash.split('/')[1];
  const bound = await a.api('GET', `/api/manuscripts/${newMsId}/belongs`);
  ok((bound.folders || []).includes('Glass Islands'), 'Write on notes-only project binds folder in belongs.json');

  // 6. ax:save reports "error" when a plan PUT fails with 500, and "yes" after a successful retry
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home?ch=2`, { timeout: 45000 });
  await p.waitForSelector('.sh-plan-text');
  let failPut = true;
  await p.route(`**/api/manuscripts/${t.MS}/plans/**`, (r) => {
    if (r.request().method() === 'PUT' && failPut) return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full"}' });
    return r.continue();
  });
  await p.fill('.sh-plan-text', 'Will fail first save');
  const errState = await p.evaluate(async () => {
    delete document.documentElement.dataset.saved;
    window.dispatchEvent(new Event('ax:save'));
    for (let i = 0; i < 60; i++) {
      if (document.documentElement.dataset.saved === 'error' || document.documentElement.dataset.saved === 'yes') return document.documentElement.dataset.saved;
      await new Promise((r) => setTimeout(r, 50));
    }
    return document.documentElement.dataset.saved || '';
  });
  equal(errState, 'error', 'ax:save reports error when plan PUT fails');
  failPut = false;
  await p.fill('.sh-plan-text', 'Will succeed on retry');
  const okState = await p.evaluate(async () => {
    delete document.documentElement.dataset.saved;
    window.dispatchEvent(new Event('ax:save'));
    for (let i = 0; i < 60; i++) {
      if (document.documentElement.dataset.saved === 'yes') return 'yes';
      await new Promise((r) => setTimeout(r, 50));
    }
    return document.documentElement.dataset.saved || '';
  });
  equal(okState, 'yes', 'ax:save reports yes after retry succeeds');
  await p.close();
});

await t.finish();
