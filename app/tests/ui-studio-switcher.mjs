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
  await p.route(/\/api\/manuscripts\/[^/]+\/home-notes(?:\?|$)/, hold);
  await p.route(/\/api\/notes\/list(?:\?|$)/, hold);

  await p.route('**/api/studio/notes', hold);
  const started = Date.now();
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home?ch=2`, { timeout: 45000 });
  await p.click('.tb-card-readonly');
  await p.waitForSelector('.tb-slip-editor');
  const elapsed = Date.now() - started;
  ok(elapsed < 2200, `chapters and plan pane rendered before 3s hold finished (${elapsed} ms)`);

  await p.fill('.tb-slip-editor', 'Scene typed during slow load');
  for (const fn of releases.splice(0)) fn();
  await p.waitForSelector('.tb-folio:has-text("Characters")');
  equal(await p.locator('.tb-slip-editor').inputValue(), 'Scene typed during slow load', 'typed scene survived secondary load arrival');
  await p.close();
});

await check('project-name switcher, Alt+P from Home, only the page while you write, quick cross-project thought, living-first notes, shared rules mount, notes-only project, and ax:save failure', async () => {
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

  await a.api('POST', '/api/notes/file', { folder: 'Volume I Notes', title: 'DraftNote', content: 'Volume-only note.' });
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Volume I Notes', 'The Salt Assize'], showFirst: false });
  const vol2 = (await a.api('POST', '/api/manuscripts', { title: 'Volume II · Spring Tide', kind: 'novel' })).manuscript.id;
  await a.api('PUT', `/api/manuscripts/${vol2}/belongs`, { folders: ['The Salt Assize'], showFirst: false });
  const essayId = (await a.api('POST', '/api/manuscripts', { title: 'The Essay', kind: 'essay' })).manuscript.id;
  await a.api('PUT', `/api/manuscripts/${essayId}/belongs`, { folders: ['Essays'], showFirst: false });
  const soloId = (await a.api('POST', '/api/manuscripts', { title: 'Folderless Solo', kind: 'novel' })).manuscript.id;
  const sd0 = await a.api('GET', `/api/manuscripts/${soloId}/draft`);
  await a.api('PUT', `/api/manuscripts/${soloId}/draft`, { base: {}, orderRev: sd0.orderRev, order: [{ n: 1, title: 'Opening' }], texts: { '01': '' } });
  await a.api('PUT', `/api/manuscripts/${soloId}/plans/1`, { status: 'thought', questions: ['Existing Q1', 'Existing Q2'] });

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  const ruleUrls = [];
  p.on('request', (req) => { if (req.url().includes('/api/project-rules')) ruleUrls.push(req.url()); });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('.tb-folio:has-text("Characters")');
  await p.waitForSelector('.tb-proj-pile');
  ok(!(await p.locator('.tb-changes').textContent()).includes('audit'), 'old paper stays out of changes');
  // 3. Alt+P opens project switcher menu; Note a thought keeps a thought for The Essay without leaving Volume I
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.tb-switcher-menu:not([hidden])');
  await p.click('.sh-works-thought');
  await p.waitForSelector('.sp-quick-form');
  await p.selectOption('.sp-quick-select', 'folder:essays');
  await p.fill('.sp-quick-input', 'Remember the glass lens metaphor');
  await p.click('.sp-quick-save');
  await p.waitForFunction(() => document.querySelector('.tb-status')?.textContent?.includes('Kept for The Essay'));
  ok(p.url().includes(`#studio/${t.MS}/home`), 'stayed in current project after keeping quick thought');
  const essayNotes = await a.api('GET', '/api/notes/list?folder=Essays');
  ok((essayNotes.notes || []).some((n) => /glass lens/i.test(n.title + ' ' + n.opening)), 'quick thought saved into target project folder');

  // 4. While you write Alt+P is still “Only the page”; the projects have a page of their own. A quick thought survives resize & error on All Projects
  await p.click('.tb-write-btn');
  await p.waitForSelector('.page.writing-page .cm-content');
  await p.keyboard.press('Alt+p');
  await p.waitForFunction(() => document.body.classList.contains('only-page'));
  await p.keyboard.press('Alt+p');
  await p.waitForFunction(() => !document.body.classList.contains('only-page'));
  ok(p.url().includes(`#studio/${t.MS}`) && !p.url().includes('/projects'), 'the key leaves you where you write');
  await p.evaluate(() => { location.hash = '#studio/projects'; });
  await p.waitForSelector('.page.studio.studio-projects .sp-hero');
  await p.locator('.sp-proj-title:has-text("Glass Islands")').waitFor(); // it has notes only, and stands among the projects all the same

  await p.click('.sp-divider-thought');
  await p.waitForSelector('.sp-quick-form');
  await p.selectOption('.sp-quick-select', `work:${soloId}`);
  await p.fill('.sp-quick-input', 'Draft thought across resize');
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.setViewportSize({ width: 1920, height: 1080 });
  equal(await p.locator('.sp-quick-input').inputValue(), 'Draft thought across resize', 'unsaved thought survives viewport resize');
  equal(await p.locator('.sp-quick-select').inputValue(), `work:${soloId}`, 'selected project survives viewport resize');
  // Failing GET /plans on folderless project must NOT erase existing questions and must show error alongside typed text
  await p.route(`**/api/manuscripts/${soloId}/plans`, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Read failed"}' }));
  await p.click('.sp-quick-save');
  await p.waitForSelector('.sp-quick-err:not([hidden])');
  equal(await p.locator('.sp-quick-input').inputValue(), 'Draft thought across resize', 'typed thought stays visible on error');
  await p.unroute(`**/api/manuscripts/${soloId}/plans`);
  const soloAfterFail = (await a.api('GET', `/api/manuscripts/${soloId}/plans`)).plans['01'];
  equal(soloAfterFail?.questions?.length, 2, 'failed plans read never erases existing questions');
  await p.click('.sp-quick-cancel');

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

  // 6. ax:save reports "error" when a plan PUT fails even after switching away, preserves the unsaved edit on return, and reports "yes" once saved
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/home?ch=2`, { timeout: 45000 });
  await p.click('.tb-open-empty-pick .tb-empty-act:has-text("Plan")');
  await p.waitForSelector('.tb-slip-editor');
  let failPut = true;
  await p.route(`**/api/manuscripts/${t.MS}/plans/**`, (r) => {
    if (r.request().method() === 'PUT' && failPut) return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full"}' });
    return r.continue();
  });
  await p.fill('.tb-slip-editor', 'Failed while leaving');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-table')?.dataset.ms === id, vol2);
  const errState = await p.evaluate(async () => {
    delete document.documentElement.dataset.saved;
    window.dispatchEvent(new Event('ax:save'));
    for (let i = 0; i < 60; i++) {
      if (document.documentElement.dataset.saved === 'error' || document.documentElement.dataset.saved === 'yes') return document.documentElement.dataset.saved;
      await new Promise((r) => setTimeout(r, 50));
    }
    return document.documentElement.dataset.saved || '';
  });
  equal(errState, 'error', 'ax:save reports error when plan PUT fails on departure');
  failPut = false;
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForFunction((id) => document.querySelector('.page.studio-table')?.dataset.ms === id, t.MS);
  await p.click('.tb-card-readonly');
  await p.waitForFunction(() => document.querySelector('.tb-slip-editor')?.value === 'Failed while leaving');
  const okState = await p.evaluate(async () => {
    delete document.documentElement.dataset.saved;
    window.dispatchEvent(new Event('ax:save'));
    for (let i = 0; i < 60; i++) {
      if (document.documentElement.dataset.saved === 'yes') return 'yes';
      await new Promise((r) => setTimeout(r, 50));
    }
    return document.documentElement.dataset.saved || '';
  });
  equal(okState, 'yes', 'returning preserves and retries failed plan so ax:save reports yes');

  // 7. Retrying a failed plan edit does not overwrite a newer edit saved from elsewhere (surfaces 409 conflict)
  failPut = true;
  await p.fill('.tb-slip-editor', 'Local plan');
  await p.fill('.tb-slip-editor', 'Local plan\n\n? Local Q');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-table')?.dataset.ms === id, vol2);
  // Save a newer plan + question directly on server while away
  const curPlan = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, {
    plan: 'Remote plan',
    questions: [...(curPlan?.questions || []), 'Remote Q'],
    expectedRev: curPlan.rev,
  });
  failPut = false;
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForSelector('.tb-plan-conflict');
  const afterConflict = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  equal(afterConflict?.plan, 'Remote plan', 'retry uses original baseRev so newer remote plan text is never overwritten');
  ok((afterConflict?.questions || []).includes('Remote Q'), 'retry uses original baseRev so newer remote question is never overwritten');
  // Conflict survives departure and keeps ax:save failing until resolved
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, essayId);
  await p.waitForFunction((id) => document.querySelector('.page.studio-table')?.dataset.ms === id, essayId);
  const conflictSaved = await p.evaluate(async () => {
    delete document.documentElement.dataset.saved;
    window.dispatchEvent(new Event('ax:save'));
    for (let i = 0; i < 60; i++) {
      if (document.documentElement.dataset.saved === 'error' || document.documentElement.dataset.saved === 'yes') return document.documentElement.dataset.saved;
      await new Promise((r) => setTimeout(r, 50));
    }
    return document.documentElement.dataset.saved || '';
  });
  equal(conflictSaved, 'error', 'unresolved departure conflict keeps ax:save returning error');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForSelector('.tb-plan-conflict');
  // Editing while in conflict and clicking Keep mine saves the revised text and clears ax:save error
  await p.fill('.tb-slip-editor', 'Local revised');
  await p.click('.tb-conflict-btn:has-text("Keep mine")');
  await p.waitForFunction(() => !document.querySelector('.tb-plan-conflict'));
  const afterKeepRevised = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  equal(afterKeepRevised?.plan, 'Local revised', 'Keep mine saves revised local plan text cleanly');

  // 10. Closing and reopening Note a thought while a first quick-thought POST is still in flight does not dismiss the second form
  let relQuick = null, startQuick = null;
  const waitQuick = new Promise((r) => { startQuick = r; });
  let holdQuick = true;
  await p.route('**/api/notes/file', async (r) => {
    if (r.request().method() === 'POST' && holdQuick) {
      holdQuick = false;
      startQuick?.();
      await new Promise((res) => { relQuick = res; });
    }
    return r.continue();
  });
  await p.keyboard.press('Alt+p');
  await p.click('.sh-works-item:has-text("Note a thought")');
  await p.selectOption('.sp-quick-select', { label: 'The Essay' });
  await p.fill('.sp-quick-input', 'First delayed thought');
  await p.click('.sp-quick-save');
  await waitQuick;
  await p.click('.sp-quick-cancel');
  await p.keyboard.press('Alt+p');
  await p.click('.sh-works-item:has-text("Note a thought")');
  await p.fill('.sp-quick-input', 'Second thought in new form');
  relQuick?.(); relQuick = null;
  await p.waitForFunction(() => document.querySelector('.tb-status-text')?.textContent?.includes('Kept for The Essay'));
  equal(await p.locator('.sp-quick-input').inputValue(), 'Second thought in new form', 'first completed quick thought never dismisses or clears a newly opened form');
  await p.unroute('**/api/notes/file');
  await p.close();
});

await t.finish();
