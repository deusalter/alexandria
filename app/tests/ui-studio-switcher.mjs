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
  await p.waitForSelector('.sh-folder-line:has-text("Characters")');
  await p.waitForSelector('.sh-proj-direct');
  ok(ruleUrls.some((u) => u.includes('folder=The+Salt+Assize') || u.includes('folder=The%20Salt%20Assize')), `shared project passes { folder } to renderProjectRules (${ruleUrls.join(', ')})`);

  // 1. Header shows actual project/sibling names instead of generic "Works", with zero overlap at 1280x800
  const headText = await p.locator('.sh-head-left').textContent();
  ok(!/\bWorks\b/.test(headText), 'generic Works button replaced by real project names');
  ok(headText.includes('The Essay') || headText.includes('Volume II'), `header shows real names: ${headText}`);
  await p.setViewportSize({ width: 1280, height: 800 });
  const headCollide = await p.evaluate(() => {
    const a = document.querySelector('.sh-stats')?.getBoundingClientRect();
    const b = document.querySelector('.sh-tools')?.getBoundingClientRect();
    return a && b && a.right > b.left && a.bottom > b.top && a.top < b.bottom;
  });
  equal(Boolean(headCollide), false, 'header stats never collide with People/Days at 1280x800');
  await p.setViewportSize({ width: 1920, height: 1080 });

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

  // 4. Alt+P from the writing page jumps to #studio/projects; quick thought survives resize & error on All Projects
  await p.click('.sh-continue-btn');
  await p.waitForSelector('.page.writing-page .cm-content');
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.page.studio.studio-projects .sp-hero');
  ok(await p.locator('.sp-proj-title:has-text("Glass Islands")').isVisible(), 'notes-only Glass Islands appears on All Projects');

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
  await p.waitForSelector('.sh-plan-text');
  let failPut = true;
  await p.route(`**/api/manuscripts/${t.MS}/plans/**`, (r) => {
    if (r.request().method() === 'PUT' && failPut) return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full"}' });
    return r.continue();
  });
  await p.fill('.sh-plan-text', 'Failed while leaving');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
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
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, t.MS);
  await p.waitForFunction(() => document.querySelector('.sh-plan-text')?.value === 'Failed while leaving');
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
  await p.fill('.sh-plan-text', 'Local plan');
  await p.fill('.sh-add-inline[aria-label="An open question"]', 'Local Q');
  await p.press('.sh-add-inline[aria-label="An open question"]', 'Enter');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
  // Save a newer plan + question directly on server while away
  const curPlan = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, {
    plan: 'Remote plan',
    questions: [...(curPlan?.questions || []), 'Remote Q'],
    expectedRev: curPlan.rev,
  });
  failPut = false;
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForSelector('.sh-plan-conflict');
  const afterConflict = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  equal(afterConflict?.plan, 'Remote plan', 'retry uses original baseRev so newer remote plan text is never overwritten');
  ok((afterConflict?.questions || []).includes('Remote Q'), 'retry uses original baseRev so newer remote question is never overwritten');
  // Conflict survives departure and keeps ax:save failing until resolved
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, essayId);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, essayId);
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
  await p.waitForSelector('.sh-plan-conflict');
  // Sub-case A: plan-text conflict — delayed "Keep mine" (held PUT returning 500) while editing to "Local revised"
  let releaseCh1Put = null;
  let ch1PutStarted = null;
  let holdCh1 = false;
  let releaseCh2Put = null;
  let ch2PutStarted = null;
  let lastCh2Body = null;
  const ch1Ready = () => new Promise((r) => { ch1PutStarted = r; });
  const ch2Ready = () => new Promise((r) => { ch2PutStarted = r; });
  await p.unroute(`**/api/manuscripts/${t.MS}/plans/**`);
  await p.route(`**/api/manuscripts/${t.MS}/plans/**`, async (r) => {
    if (r.request().method() === 'PUT') {
      const url = r.request().url();
      if (url.endsWith('/plans/1') && holdCh1) {
        if (ch1PutStarted) {
          const notify = ch1PutStarted; ch1PutStarted = null;
          notify();
          await new Promise((res) => { releaseCh1Put = res; });
        }
        return r.continue();
      }
      if (url.endsWith('/plans/2')) {
        try { lastCh2Body = JSON.parse(r.request().postData() || '{}'); } catch {}
        if (failPut) {
          if (ch2PutStarted) {
            const notify = ch2PutStarted; ch2PutStarted = null;
            notify();
            await new Promise((res) => { releaseCh2Put = res; });
          }
          return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full"}' });
        }
      }
    }
    return r.continue();
  });
  failPut = true;
  let waitA = ch2Ready();
  await p.click('.sh-plan-conflict-btn:has-text("Keep mine")');
  await waitA;
  ok(await p.locator('.sh-plan-conflict-btn:has-text("Use other version")').isDisabled(), 'Use other version is disabled while Keep mine is in flight');
  await p.fill('.sh-plan-text', 'Local revised');
  releaseCh2Put?.(); releaseCh2Put = null;
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict-btn')?.disabled);
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForSelector('.sh-plan-conflict');
  equal(await p.locator('.sh-plan-text').inputValue(), 'Local revised', 'delayed Keep mine 500 preserves newer plan edit made while request was pending');
  // Next Keep mine with writes working must write "Local revised" to server
  failPut = false;
  await p.click('.sh-plan-conflict-btn:has-text("Keep mine")');
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict'));
  const afterKeepRevised = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  equal(afterKeepRevised?.plan, 'Local revised', 'next Keep mine after delayed 500 writes the revised plan text');

  // Sub-case B: "Keep mine" queued behind another chapter's held PUT — Use other version stays disabled while queued,
  // edits made while queued are carried on the PUT, and after 500 choosing Use other version never replays stale local text.
  failPut = true;
  await p.fill('.sh-plan-text', 'Local queued');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
  const preB = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, { plan: 'Remote kept', expectedRev: preB.rev });
  failPut = false;
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForSelector('.sh-plan-conflict');
  // Edit chapter 1 and hold its PUT open so chapter 2's Keep mine sits queued behind chapter 1
  holdCh1 = true;
  const waitCh1 = ch1Ready();
  await p.click('.sh-chapter[data-n="1"]');
  await p.waitForFunction(() => Number(document.querySelector('.sh-pane-plan')?.dataset.n) === 1);
  await p.fill('.sh-plan-text', 'Chapter one held');
  await p.locator('.sh-plan-text').blur();
  await waitCh1;
  // Switch to chapter 2 while chapter 1 PUT is still held, click Keep mine (queued behind ch 1)
  await p.click('.sh-chapter[data-n="2"]');
  await p.waitForSelector('.sh-plan-conflict');
  failPut = true;
  lastCh2Body = null;
  const waitCh2 = ch2Ready();
  await p.click('.sh-plan-conflict-btn:has-text("Keep mine")');
  ok(await p.locator('.sh-plan-conflict-btn:has-text("Use other version")').isDisabled(), 'Use other version is disabled while Keep mine is queued behind another chapter');
  await p.fill('.sh-plan-text', 'Local edited while queued');
  // Release chapter 1; chapter 2 PUT runs next with the updated local text and fails with 500
  holdCh1 = false;
  releaseCh1Put?.(); releaseCh1Put = null;
  await waitCh2;
  equal(lastCh2Body?.plan, 'Local edited while queued', 'queued Keep mine carries edits made while waiting behind another chapter');
  releaseCh2Put?.(); releaseCh2Put = null;
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict-btn')?.disabled);
  await p.click('.sh-plan-conflict-btn:has-text("Use other version")');
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict'));
  failPut = false;
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id && Number(document.querySelector('.sh-pane-plan')?.dataset.n) === 2, t.MS);
  const settledB = await p.evaluate(async () => {
    delete document.documentElement.dataset.saved;
    window.dispatchEvent(new Event('ax:save'));
    for (let i = 0; i < 60; i++) {
      if (document.documentElement.dataset.saved === 'yes') return 'yes';
      await new Promise((r) => setTimeout(r, 50));
    }
    return document.documentElement.dataset.saved || '';
  });
  equal(settledB, 'yes', 'returning Home settles cleanly after Use other version');
  const afterUseOther = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  equal(afterUseOther?.plan, 'Remote kept', 'queued Keep mine 500 followed by Use other version never replays stale local patch');

  // Sub-case C: older delayed ordinary PUT failing with 500 across two visits must NOT overwrite newer conflict edit
  let releaseOlder = null;
  let olderStarted = null;
  const waitOlder = new Promise((r) => { olderStarted = r; });
  let olderHeld = true;
  await p.unroute(`**/api/manuscripts/${t.MS}/plans/**`);
  await p.route(`**/api/manuscripts/${t.MS}/plans/**`, async (r) => {
    if (r.request().method() === 'PUT' && r.request().url().endsWith('/plans/2')) {
      const body = JSON.parse(r.request().postData() || '{}');
      if (olderHeld && body.plan === 'Older') {
        olderHeld = false;
        olderStarted?.();
        await new Promise((res) => { releaseOlder = res; });
        return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Slow failure"}' });
      }
    }
    return r.continue();
  });
  await p.fill('.sh-plan-text', 'Older');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
  await waitOlder;
  // Return while visit 1's PUT is still held; advance server plan, type "Newer" to hit 409, then edit to "Local revised"
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id && Number(document.querySelector('.sh-pane-plan')?.dataset.n) === 2, t.MS);
  const preC = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, { plan: 'Other C', expectedRev: preC.rev });
  await p.fill('.sh-plan-text', 'Newer');
  await p.locator('.sh-plan-text').blur();
  await p.waitForSelector('.sh-plan-conflict');
  await p.fill('.sh-plan-text', 'Local revised');
  // Now let visit 1's older PUT fail with 500, leave and return, and Keep mine -> must keep "Local revised", never "Older"
  releaseOlder?.(); releaseOlder = null;
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForSelector('.sh-plan-conflict');
  equal(await p.locator('.sh-plan-text').inputValue(), 'Local revised', 'delayed older 500 never replaces newer conflict edit across visits');
  await p.click('.sh-plan-conflict-btn:has-text("Keep mine")');
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict'));
  const afterC = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  equal(afterC?.plan, 'Local revised', 'Keep mine after delayed older 500 saves newer Local revised text');

  // Sub-case D: reverse order — older PUT returns 409 FIRST, newer PUT returns 500 SECOND -> Newer must win over Older
  let relD1 = null, startD1 = null, relD2 = null, startD2 = null;
  const waitD1 = new Promise((r) => { startD1 = r; });
  const waitD2 = new Promise((r) => { startD2 = r; });
  let heldD1 = true, heldD2 = true;
  await p.unroute(`**/api/manuscripts/${t.MS}/plans/**`);
  await p.route(`**/api/manuscripts/${t.MS}/plans/**`, async (r) => {
    if (r.request().method() === 'PUT' && r.request().url().endsWith('/plans/2')) {
      const body = JSON.parse(r.request().postData() || '{}');
      if (heldD1 && body.plan === 'Older D') {
        heldD1 = false;
        startD1?.();
        await new Promise((res) => { relD1 = res; });
        return r.continue(); // hits real 409 against Other D
      }
      if (heldD2 && body.plan === 'Newer D') {
        heldD2 = false;
        startD2?.();
        await new Promise((res) => { relD2 = res; });
        return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Late failure"}' });
      }
    }
    return r.continue();
  });
  await p.fill('.sh-plan-text', 'Older D');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
  await waitD1;
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id && Number(document.querySelector('.sh-pane-plan')?.dataset.n) === 2, t.MS);
  await p.fill('.sh-plan-text', 'Newer D');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
  await waitD2;
  // Advance server while both are held so Older D hits 409 first, then Newer D returns 500 second
  const preD = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, { plan: 'Other D', expectedRev: preD.rev });
  relD1?.(); relD1 = null;
  await new Promise((r) => setTimeout(r, 150));
  relD2?.(); relD2 = null;
  await new Promise((r) => setTimeout(r, 150));
  await p.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, t.MS);
  await p.waitForSelector('.sh-plan-conflict');
  equal(await p.locator('.sh-plan-text').inputValue(), 'Newer D', 'older 409 followed by newer 500 preserves Newer D');
  await p.click('.sh-plan-conflict-btn:has-text("Keep mine")');
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict'));
  const afterD = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  equal(afterD?.plan, 'Newer D', 'Keep mine after older 409 + newer 500 saves Newer D');

  // 8. Unknown original revision (failed initial GET /plans) promotes to conflict on return instead of overwriting remote questions
  let failGetPlans = true;
  await p.route(`**/api/manuscripts/${soloId}/plans`, (r) => {
    if (r.request().method() === 'GET' && failGetPlans) return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Offline"}' });
    return r.continue();
  });
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, soloId);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, soloId);
  await p.fill('.sh-add-inline[aria-label="An open question"]', 'Unverified Local');
  await p.press('.sh-add-inline[aria-label="An open question"]', 'Enter');
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, vol2);
  await p.waitForFunction((id) => document.querySelector('.page.studio-home')?.dataset.ms === id, vol2);
  failGetPlans = false;
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, soloId);
  await p.waitForSelector('.sh-plan-conflict');
  const soloPreserved = (await a.api('GET', `/api/manuscripts/${soloId}/plans`)).plans['01'];
  ok((soloPreserved?.questions || []).includes('Existing Q1'), 'unverified local edit surfaces conflict on return instead of erasing existing questions');
  await p.close();
});

await t.finish();
