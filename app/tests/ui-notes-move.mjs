#!/usr/bin/env node
// UI test: Moving notes & folders — drag in the tree (one or many), Shift/Ctrl multi-select,
// folder-by-name finder field, staying where you were, and one Step back for the whole move.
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

  put('Inbox/Alpha.md', '# Alpha\n\nFirst draft.\n');
  put('Inbox/Beta.md', '# Beta\n\nSecond draft.\n');
  put('Inbox/Gamma.md', '# Gamma\n\nThird draft.\n');
  put('Inbox/Delta.md', '# Delta\n\nFourth draft.\n');
  put('Inbox/Ref.md', 'Relative [beta](./Beta.md) and [[inbox/delta]] and [[Alpha]].\n');
  put('Inbox/Sub/Keep.md', '# Keep\n\nInside subfolder.\n');
  put('Inbox/Conflict/Alpha.md', '# Alpha\n\nAnother note also called Alpha.\n');
  put('Projects/Alpha.md', '# Alpha\n\nAnother note also called Alpha.\n');
  put('Projects/Deep/Target.md', '# Target\n\nSee [[Inbox/Alpha]] and [[Beta]].\n');
  put('Archive/Old.md', '# Old\n\nKept here.\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/f/Inbox`);
  await page.waitForSelector('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]');

  await runner.check('Ctrl and Shift choose several notes in the tree, folder-by-name moves all of them while staying where you were, and one Step back undoes the whole move', async () => {
    // Alphabetical order in Inbox: Alpha, Beta, Delta, Gamma.
    // Ctrl-click Alpha, then Shift-click Delta to select Alpha, Beta, Delta (leaving Gamma unselected).
    const alpha = page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]');
    const delta = page.locator('.nc-tree a.nc-note[data-id="Inbox/Delta.md"]');
    await alpha.click({ modifiers: ['Control'] });
    await page.waitForSelector('.nc-picked:not([hidden])');
    must((await page.locator('.nc-picked-n').textContent()) === '1 selected', 'expected 1 selected');

    await delta.click({ modifiers: ['Shift'] });
    await waitForCondition(async () => (await page.locator('.nc-picked-n').textContent()) === '3 selected', 'Shift-click did not select 3 notes');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'multi-select navigated away from Inbox');

    // Click Move in selection bar -> focuses folder-by-name finder
    await page.locator('.nc-picked button', { hasText: 'Move' }).click();
    await page.waitForSelector('.nc-dest:focus');
    await page.keyboard.type('Deep');
    await page.waitForSelector('.nc-dest-hit[data-dest="Projects/Deep"]');
    await page.keyboard.press('Enter');

    await waitForCondition(() => has('Projects/Deep/Alpha.md') && has('Projects/Deep/Beta.md') && has('Projects/Deep/Delta.md'), 'batch move did not move all 3 notes');
    must(!has('Inbox/Alpha.md') && !has('Inbox/Beta.md') && !has('Inbox/Delta.md'), 'source files still in Inbox');
    must(has('Inbox/Gamma.md'), 'unselected Gamma should stay in Inbox');

    // Stayed on Inbox!
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'moved navigated away from Inbox: ' + await page.evaluate(() => location.hash));

    const refBefore = read('Inbox/Ref.md');
    const targetBefore = read('Projects/Deep/Target.md');
    // One Step back undoes the whole batch move and restores rewritten link text verbatim
    const stepBack = page.locator('#toast button', { hasText: 'Step back' });
    await stepBack.waitFor({ state: 'visible' });
    await stepBack.click();
    await page.locator('#toast', { hasText: 'Put back.' }).waitFor({ state: 'visible' });
    await waitForCondition(() => has('Inbox/Alpha.md') && has('Inbox/Beta.md') && has('Inbox/Delta.md'), 'Step back did not restore all 3 notes');
    must(!has('Projects/Deep/Alpha.md') && !has('Projects/Deep/Beta.md') && !has('Projects/Deep/Delta.md'), 'Step back left copies in Projects/Deep');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'Step back navigated away from Inbox');
    must(read('Inbox/Ref.md') === 'Relative [beta](./Beta.md) and [[inbox/delta]] and [[Alpha]].\n', 'Step back left rewritten links in Inbox/Ref.md: ' + JSON.stringify(read('Inbox/Ref.md')) + ' (was during move: ' + JSON.stringify(refBefore) + ')');
    must(read('Projects/Deep/Target.md') === '# Target\n\nSee [[Inbox/Alpha]] and [[Beta]].\n', 'Step back left rewritten links in Target.md: ' + JSON.stringify(read('Projects/Deep/Target.md')) + ' (was during move: ' + JSON.stringify(targetBefore) + ')');
  });

  await runner.check('dragging one or many notes onto a folder row moves them, stays where you were, and one Step back undoes it', async () => {
    // Select Alpha and Delta with Ctrl-click, then drag Alpha onto Inbox/Sub
    const alpha = page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]');
    const delta = page.locator('.nc-tree a.nc-note[data-id="Inbox/Delta.md"]');
    await alpha.click({ modifiers: ['Control'] });
    await delta.click({ modifiers: ['Control'] });
    await waitForCondition(async () => (await page.locator('.nc-picked-n').textContent()) === '2 selected', 'Ctrl-click did not select 2 notes');

    // Drag Alpha onto Inbox/Sub folder row
    await page.evaluate(() => {
      const src = document.querySelector('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]');
      const dst = document.querySelector('.nc-row[data-branch="Inbox/Sub"]');
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });

    await waitForCondition(() => has('Inbox/Sub/Alpha.md') && has('Inbox/Sub/Delta.md'), 'drag move did not move both selected notes');
    must(!has('Inbox/Alpha.md') && !has('Inbox/Delta.md'), 'dragged notes still in Inbox');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'drag navigated away from Inbox');

    // One Step back undoes both dragged notes
    const stepBack = page.locator('#toast button', { hasText: 'Step back' });
    await stepBack.waitFor({ state: 'visible' });
    await stepBack.click();
    await waitForCondition(() => has('Inbox/Alpha.md') && has('Inbox/Delta.md'), 'Step back after drag did not restore both notes');
    must(!has('Inbox/Sub/Alpha.md') && !has('Inbox/Sub/Delta.md'), 'Step back after drag left notes in Inbox/Sub');
  });

  await runner.check('dragging a single note onto a crumb in the way back moves it without prior selection and updates links', async () => {
    await page.evaluate(() => {
      const src = document.querySelector('.nc-tree a.nc-note[data-id="Inbox/Beta.md"]');
      const dst = document.querySelector('.nc-crumb[data-dest=""]');
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await waitForCondition(() => has('Beta.md') && !has('Inbox/Beta.md'), 'crumb drag did not move Beta to root');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Inbox', 'single drag navigated away from Inbox');
    // Links in Target.md still resolve (wikilink [[Beta]] stays intact)
    must(read('Projects/Deep/Target.md').includes('[[Beta]]'), 'wikilink broken');
    const undo = page.locator('#toast button', { hasText: 'Step back' });
    await undo.waitFor();
    fs.appendFileSync(path.join(root, 'Inbox/Ref.md'), 'Written after moving.\n');
    await undo.click();
    await waitForCondition(() => has('Inbox/Beta.md') && !read('Inbox/Ref.md').includes('../Beta.md'), 'relative link did not follow Beta back');
    must(read('Inbox/Ref.md').endsWith('Written after moving.\n'), 'Step back erased a later edit');
  });

  await runner.check('slowed server: move shows at once, rolls back visibly with reason on refusal, queues two quick moves, and Step back right after press works', async () => {
    const drag = (fromId, dstSelector) => page.evaluate(([srcId, sel]) => {
      const src = document.querySelector(`.nc-tree a.nc-note[data-id="${CSS.escape(srcId)}"]`);
      const dst = document.querySelector(sel);
      if (!src || !dst) throw new Error(`missing drag nodes: ${srcId} -> ${sel}`);
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, [fromId, dstSelector]);

    // 1. Server refusal (409: Inbox/Conflict/Alpha.md already exists) on a slowed server:
    //    optimistic move appears immediately, then visibly reverts with the server's reason.
    let releaseRefuse;
    const holdRefuse = new Promise(r => (releaseRefuse = r));
    await page.route('**/api/notes/move', async route => {
      await holdRefuse;
      await route.continue();
    }, { times: 1 });
    await drag('Inbox/Alpha.md', '.nc-row[data-branch="Inbox/Conflict"]');
    // Immediately removed from Inbox in tree before server responds
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]').count()) === 0, 'optimistic move did not hide source row immediately');
    releaseRefuse();
    // Server returns 409 -> Alpha visibly returns to Inbox and error reason is shown
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Alpha.md"]').count()) === 1, 'refused move did not visibly roll back source row');
    await page.locator('#toast', { hasText: 'already a note called Alpha' }).waitFor({ state: 'visible' });
    must(has('Inbox/Alpha.md'), 'Alpha missing on disk after 409');

    // 2. Two quick moves one after the other on a slowed server:
    //    Move 1: Inbox/Delta.md -> Inbox/Sub; Move 2 (while Move 1 is still held): Inbox/Sub/Delta.md -> Notes root crumb
    let releaseFirst;
    const holdFirst = new Promise(r => (releaseFirst = r));
    let moveCalls = 0;
    await page.route('**/api/notes/move', async route => {
      moveCalls++;
      if (moveCalls === 1) await holdFirst;
      await route.continue();
    });
    await drag('Inbox/Delta.md', '.nc-row[data-branch="Inbox/Sub"]');
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Delta.md"]').count()) === 0, 'first move not removed immediately from Inbox');
    await page.locator('.nc-tree a.nc-dir[data-id="Inbox/Sub"]').click();
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Inbox/Sub/Delta.md"]');
    // While Move 1 is still held on server, immediately drag Inbox/Sub/Delta.md onto Notes crumb!
    await drag('Inbox/Sub/Delta.md', '.nc-crumb[data-dest=""]');
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Sub/Delta.md"]').count()) === 0, 'second quick move not shown immediately');
    releaseFirst();
    await waitForCondition(() => has('Delta.md') && !has('Inbox/Delta.md') && !has('Inbox/Sub/Delta.md'), 'two quick moves did not settle cleanly at root');
    await page.unroute('**/api/notes/move');
    await page.locator('.nc-crumb[data-dest="Inbox"]').click();
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Inbox/Gamma.md"]');

    // 3. Step back pressed RIGHT AFTER move while server is still slowed
    let releaseSlow;
    const holdSlow = new Promise(r => (releaseSlow = r));
    let sawSlow = false;
    await page.route('**/api/notes/move', async route => {
      if (!sawSlow) { sawSlow = true; await holdSlow; }
      await route.continue();
    });
    await drag('Inbox/Gamma.md', '.nc-row[data-branch="Inbox/Sub"]');
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Gamma.md"]').count()) === 0, 'slow move did not update immediately');
    const stepBack = page.locator('#toast button', { hasText: 'Step back' });
    await stepBack.waitFor({ state: 'visible' });
    await stepBack.click();
    // Visibly back in Inbox before server even finishes Move 1
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Inbox/Gamma.md"]').count()) === 1, 'immediate Step back did not restore row in tree');
    releaseSlow();
    await page.locator('#toast', { hasText: 'Put back.' }).waitFor({ state: 'visible' });
    await waitForCondition(() => has('Inbox/Gamma.md') && !has('Inbox/Sub/Gamma.md'), 'immediate Step back did not restore Gamma on disk');
    await page.unroute('**/api/notes/move');

    // 4. Trash on a slowed server: refusal rolls back visibly with reason, and immediate Undo restores on disk
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Inbox/Gamma.md`);
    await page.waitForSelector('.ns-head .nc-more');
    let releaseFailTrash;
    const holdFailTrash = new Promise(r => (releaseFailTrash = r));
    await page.route('**/api/notes/trash', async route => {
      await holdFailTrash;
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Trash storage full.' }) });
    }, { times: 1 });
    await page.click('.ns-head .nc-more');
    await page.click('.mind-menu >> text=Move to the trash');
    await page.locator('#toast', { hasText: 'In the trash.' }).waitFor({ state: 'visible' });
    releaseFailTrash();
    await page.locator('#toast', { hasText: 'Trash storage full.' }).waitFor({ state: 'visible' });
    await waitForCondition(async () => decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/n/Inbox/Gamma.md', 'failed trash did not return to note');
    must(has('Inbox/Gamma.md'), 'Gamma missing after refused trash');

    // Immediate Undo while Trash is slowed on server
    let releaseSlowTrash;
    const holdSlowTrash = new Promise(r => (releaseSlowTrash = r));
    await page.route('**/api/notes/trash', async route => {
      await holdSlowTrash;
      await route.continue();
    }, { times: 1 });
    await page.click('.ns-head .nc-more');
    await page.click('.mind-menu >> text=Move to the trash');
    const undoBtn = page.locator('#toast button', { hasText: 'Undo' });
    await undoBtn.waitFor({ state: 'visible' });
    await undoBtn.click();
    releaseSlowTrash();
    await waitForCondition(async () => has('Inbox/Gamma.md') && decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/n/Inbox/Gamma.md', 'immediate Undo during slowed trash did not restore Gamma');
    must(read('Inbox/Gamma.md') === '# Gamma\n\nThird draft.\n', 'Gamma content changed after slowed trash + Undo');
  });

  await runner.check('Move inside the left bar gives the note name its own line, keeps Cancel clear of the right edge, and never overlaps Find folder', async () => {
    put('Inbox/Lantern Draft.md', '# Lantern Draft\n\nOil lasted six hours.\n');
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');
    for (const [theme, light, w, h] of [['proof', 'night', 1920, 1080], ['mordant', 'day', 1280, 800]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}#human-memory/n/Inbox/Lantern%20Draft.md`);
      await page.waitForSelector('.ns-head .nc-more');
      await page.click('.ns-head .nc-more');
      await page.getByRole('menuitem', { name: 'Move', exact: true }).click();
      await page.waitForSelector('#rail-here .nc-top-move');
      await page.evaluate(() => document.fonts.ready);
      const got = await page.evaluate(() => {
        const rail = document.querySelector('#head').getBoundingClientRect();
        const nameEl = document.querySelector('#rail-here .nc-moving');
        const name = nameEl.getBoundingClientRect();
        const acts = document.querySelector('#rail-here .nc-move-acts').getBoundingClientRect();
        const dest = document.querySelector('#rail-here .nc-dest-wrap').getBoundingClientRect();
        const cancel = [...document.querySelectorAll('#rail-here .nc-move-acts button')].find(b => b.textContent.trim() === 'Cancel').getBoundingClientRect();
        return {
          nameTruncated: nameEl.scrollWidth > nameEl.clientWidth + 1,
          nameAboveActs: name.bottom <= acts.top + 1,
          actsAboveDest: acts.bottom <= dest.top + 1,
          cancelRightGap: Math.round(rail.right - cancel.right),
        };
      });
      must(!got.nameTruncated, `${theme} ${w}x${h}: note name truncated`);
      must(got.nameAboveActs, `${theme} ${w}x${h}: note name did not sit on its own line above buttons`);
      must(got.actsAboveDest, `${theme} ${w}x${h}: move actions overlapped Find folder`);
      must(got.cancelRightGap >= 12, `${theme} ${w}x${h}: Cancel too close to rail right edge (${got.cancelRightGap}px)`);
      await page.locator('#rail-here .nc-move-acts button', { hasText: 'Cancel' }).click();
    }
  });

  await runner.check('Move header in the left bar clears Find folder and keeps Put it here and Cancel inside the rail', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Inbox/Gamma.md`);
    await page.waitForSelector('.ns-head .nc-more');
    await page.click('.ns-head .nc-more');
    await page.click('.mind-menu >> text=Move');
    await page.waitForSelector('#rail-here.is-notes .nc-top-move');
    await page.waitForSelector('#rail-here.is-notes .nc-dest');
    const box = await page.evaluate(() => {
      const rail = document.getElementById('rail-here').getBoundingClientRect();
      const top = document.querySelector('#rail-here .nc-top-move').getBoundingClientRect();
      const dest = document.querySelector('#rail-here .nc-dest-wrap').getBoundingClientRect();
      const btns = [...document.querySelectorAll('#rail-here .nc-move-acts button')].map(b => ({
        text: b.textContent.trim(),
        r: b.getBoundingClientRect(),
      }));
      return {
        railRight: rail.right,
        topBottom: top.bottom,
        destTop: dest.top,
        btns: btns.map(({ text, r }) => ({ text, bottom: r.bottom, right: r.right, left: r.left })),
      };
    });
    must(box.topBottom <= box.destTop + 1, `Move header overlaps Find folder: ${JSON.stringify(box)}`);
    for (const b of box.btns) {
      must(b.bottom <= box.destTop + 1, `${b.text} overlaps Find folder: ${JSON.stringify(box)}`);
      must(b.right <= box.railRight + 1, `${b.text} clips past left rail right edge: ${JSON.stringify(box)}`);
    }
    await page.locator('#rail-here .nc-move-acts button', { hasText: 'Cancel' }).click();
    await page.waitForSelector('#rail-here .nc-find');
  });

  await runner.check('moving an open note via drag or Move menu triggers no stray 404 on /api/notes/file', async () => {
    put('Inbox/Tide Table.md', '# Tide Table\n\nSpring tide at dusk.\n');
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');
    const dragNote = (fromId, dstBranch) => page.evaluate(([srcId, branch]) => {
      const src = document.querySelector(`.nc-tree a.nc-note[data-id="${CSS.escape(srcId)}"]`);
      const dst = document.querySelector(`.nc-row[data-branch="${CSS.escape(branch)}"]`);
      if (!src || !dst) throw new Error(`missing drag nodes: ${srcId} -> ${branch}`);
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, [fromId, dstBranch]);
    const stray404 = [];
    const onResp = (r) => {
      if (r.status() === 404 && r.url().includes('/api/notes/file')) stray404.push(r.url());
    };
    page.on('response', onResp);
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/Inbox/Tide%20Table.md`);
      await page.waitForSelector('.ns-head .nc-more');
      await page.waitForSelector('.nc-tree a.nc-note[data-id="Inbox/Tide Table.md"]');
      await page.waitForSelector('.nc-row[data-branch="Inbox/Sub"]');
      // 1. Drag-move the open note to Inbox/Sub
      await dragNote('Inbox/Tide Table.md', 'Inbox/Sub');
      await waitForCondition(async () => decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/n/Inbox/Sub/Tide Table.md', 'drag move did not shift open note');
      await page.waitForTimeout(350);
      // 2. Move the open note via Note menu -> Move -> Find folder -> Projects
      await page.click('.ns-head .nc-more');
      await page.click('.mind-menu >> text=Move');
      await page.waitForSelector('#rail-here.is-notes .nc-dest');
      await page.fill('#rail-here.is-notes .nc-dest', 'Projects');
      await page.waitForSelector('.nc-dest-hit[data-dest="Projects"]');
      await page.locator('.nc-dest-hit[data-dest="Projects"]').click();
      await waitForCondition(async () => decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/n/Projects/Tide Table.md', 'Move menu did not shift open note');
      await page.waitForTimeout(350);
      must(stray404.length === 0, `stray 404 on /api/notes/file during note move: ${stray404.join(', ')}`);
    } finally {
      page.off('response', onResp);
    }
  });

  await runner.check('moving a note two levels down by keyboard keeps focus on subfolders until a leaf folder, then focuses Put it here', async () => {
    put('Tides.md', '# Tides\n\nOne hour.\n');
    put('Harbours/First/Pier.md', '# Pier\n\nStone.\n');
    put('Harbours/Old/Deeper/Lantern.md', '# Lantern\n\nOil.\n');
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/Tides.md`);
    await page.waitForSelector('.ns-title, .nt-leaf h1');
    await page.getByRole('button', { name: 'This note' }).focus();
    await page.keyboard.press('Enter');
    await page.locator('[role=menu] button', { hasText: 'Move' }).first().focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.nc-moving');

    // Enter Harbours (has two subfolders: First and Old) -> focus lands on First, announcement names Harbours and Put it here
    await page.locator('.nc-list a, .nc a', { hasText: 'Harbours' }).first().focus();
    await page.keyboard.press('Enter');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.getAttribute('data-id') === 'Harbours/First'), 'focus should land on first subfolder Harbours/First, got: ' + await page.evaluate(() => document.activeElement?.outerHTML));
    const say1 = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    must(say1.includes('Harbours') && say1.includes('Put it here'), 'announcement in Harbours should name Harbours and Put it here: ' + JSON.stringify(say1));

    // Walk to Old with ArrowDown and descend into Old (has subfolder Deeper) -> focus lands on Deeper, announcement names Old
    await page.keyboard.press('ArrowDown');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.getAttribute('data-id') === 'Harbours/Old'), 'ArrowDown should move to Harbours/Old');
    await page.keyboard.press('Enter');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.getAttribute('data-id') === 'Harbours/Old/Deeper'), 'focus should land on subfolder Harbours/Old/Deeper, got: ' + await page.evaluate(() => document.activeElement?.outerHTML));
    const say2 = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    must(say2.includes('Old') && say2.includes('Put it here'), 'announcement in Old should name Old and Put it here: ' + JSON.stringify(say2));

    // Backspace returns to Harbours on Old and announces Harbours
    await page.keyboard.press('Backspace');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.getAttribute('data-id') === 'Harbours/Old'), 'Backspace should return to Harbours/Old');
    const sayBack1 = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    must(sayBack1.includes('Harbours') && !sayBack1.includes('Old') && sayBack1.includes('Put it here'), 'announcement after Backspace to Harbours should name Harbours: ' + JSON.stringify(sayBack1));

    // Re-enter Old -> enter leaf folder Deeper (no subfolders) -> focuses Put it here and announces Deeper
    await page.keyboard.press('Enter');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.getAttribute('data-id') === 'Harbours/Old/Deeper'), 're-entering Old should focus Deeper');
    await page.keyboard.press('Enter');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Put it here'), 'leaf folder Deeper should focus Put it here, got: ' + await page.evaluate(() => document.activeElement?.outerHTML));
    const sayLeaf = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    must(sayLeaf.includes('Deeper') && sayLeaf.includes('Put it here'), 'announcement in leaf folder Deeper should name Deeper and Put it here: ' + JSON.stringify(sayLeaf));

    // Backspace from Put it here in leaf folder Deeper goes back up to Old and announces Old
    await page.keyboard.press('Backspace');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.getAttribute('data-id') === 'Harbours/Old/Deeper'), 'Backspace from Put it here in Deeper should return to Old on Deeper');
    const sayBack2 = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    must(sayBack2.includes('Old') && !sayBack2.includes('Deeper') && sayBack2.includes('Put it here'), 'announcement after Backspace from Deeper should name Old: ' + JSON.stringify(sayBack2));

    // Re-enter Deeper and press Enter on Put it here to file the note in Harbours/Old/Deeper
    await page.keyboard.press('Enter');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Put it here'), 're-entering leaf folder Deeper should focus Put it here');
    await page.keyboard.press('Enter');
    await waitForCondition(() => has('Harbours/Old/Deeper/Tides.md') && !has('Tides.md'), 'note was not filed in Harbours/Old/Deeper');
    await waitForCondition(async () => decodeURIComponent(await page.evaluate(() => location.hash)).endsWith('Harbours/Old/Deeper/Tides.md'), 'hash did not update to Harbours/Old/Deeper/Tides.md');
  });

  await runner.check('during Move, clicking a folder and pressing Enter on its heading still allows arrows and Backspace from Put it here', async () => {
    put('HarbourLight.md', '# Harbour Light\n\nStill burning.\n');
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/HarbourLight.md`);
    await page.waitForSelector('.ns-title, .nt-leaf h1');
    await page.getByRole('button', { name: 'This note' }).click();
    await page.locator('[role=menu] button', { hasText: 'Move' }).first().click();
    await page.waitForSelector('.nc-moving');

    // Click Harbours with the mouse -> focus lands on its heading (.nc-here)
    await page.locator('.nc-tree a.nc-dir[data-id="Harbours"]').click();
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.classList.contains('nc-here') && document.activeElement?.getAttribute('data-id') === 'Harbours'), 'mouse click on Harbours should focus its heading');

    // Press Enter on the folder heading -> navigates to folder page and focuses Put it here
    await page.keyboard.press('Enter');
    await waitForCondition(async () => decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Harbours', 'Enter on heading did not open Harbours');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Put it here'), 'Enter on heading did not focus Put it here');
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Harbours/First"]');

    // ArrowDown walks down from Put it here through the bar into the subfolders, and ArrowUp returns to Put it here
    const seen = [];
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('ArrowDown');
      seen.push(await page.evaluate(() => document.activeElement?.getAttribute('data-id') || document.activeElement?.getAttribute('data-dest') || document.activeElement?.textContent?.trim()));
    }
    must(seen.includes('Harbours/First') && seen.includes('Harbours/Old'), 'ArrowDown from Put it here did not walk into subfolders: ' + JSON.stringify(seen));
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Put it here'), 'ArrowUp did not return to Put it here');

    // From the empty field, ArrowUp goes straight to Put it here
    await page.locator('.nc-dest').focus();
    await page.keyboard.press('ArrowUp');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Put it here'), 'ArrowUp in the empty field did not go to Put it here');

    // Backspace from Put it here leaves Harbours, focuses Harbours in root, and announces Notes
    await page.keyboard.press('Backspace');
    await waitForCondition(async () => await page.evaluate(() => document.activeElement?.getAttribute('data-id') === 'Harbours' && document.activeElement?.classList.contains('nc-dir')), 'Backspace from Put it here did not return to root on Harbours');
    const sayRoot = await page.evaluate(() => document.getElementById('say')?.textContent || '');
    must(sayRoot.includes('Notes') && sayRoot.includes('Put it here'), 'announcement after Backspace to root should name Notes: ' + JSON.stringify(sayRoot));

    await page.keyboard.press('Escape');
    await waitForCondition(async () => (await page.locator('.nc-moving').count()) === 0, 'Escape did not cancel Move');
  });

  await runner.check('Put it here on a single note or folder stays where you are, removes it from the list, tells where it went, and one Step back undoes it', async () => {
    put('Shelf/One.md', '# One\n\nStill reading this.\n');
    put('Shelf/Two.md', '# Two\n\nMoving note.\n');
    put('Shelf/Bundle/Inside.md', '# Inside\n\nFolder child.\n');
    put('Vault/Place.md', '# Place\n\nDestination folder.\n');
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

    // 1. Folder page: move one note (Shelf/Two.md) into Vault via "Put it here"
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/f/Shelf`);
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Shelf/Two.md"]');
    await page.waitForSelector('.fp .fp-row[data-id="Shelf/Two.md"]');
    await page.locator('.nc-note-row[data-note-row="Shelf/Two.md"] .nc-row-act').click({ force: true });
    await page.locator('[role=menu] button', { hasText: /^Move$/ }).first().click();
    await page.waitForSelector('.nc-moving');
    await page.locator('.nc-crumb[data-dest=""]').click();
    await page.locator('.nc-tree a.nc-dir[data-id="Vault"]').click();
    await waitForCondition(async () => await page.evaluate(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Vault'), 'did not enter Vault during note move');
    await page.locator('.nc-move-acts button', { hasText: 'Put it here' }).click();

    await waitForCondition(() => has('Vault/Two.md') && !has('Shelf/Two.md'), 'single note did not move to Vault');
    await page.waitForTimeout(180);
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Shelf', 'Put it here on a single note must stay on Shelf, got: ' + await page.evaluate(() => location.hash));
    await waitForCondition(async () => await page.evaluate(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Shelf'), 'column did not stay on Shelf after single-note Put it here');
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Shelf/Two.md"]').count()) === 0, 'moved note stayed in Shelf tree');
    await waitForCondition(async () => (await page.locator('.fp .fp-row[data-id="Shelf/Two.md"]').count()) === 0, 'moved note stayed in Shelf folder page');
    const noteToast = await page.locator('#toast').innerText();
    must(noteToast.includes('Two') && noteToast.includes('Vault'), 'toast must tell where note went: ' + JSON.stringify(noteToast));
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.locator('#toast', { hasText: 'Put back.' }).waitFor({ state: 'visible' });
    await waitForCondition(() => has('Shelf/Two.md') && !has('Vault/Two.md'), 'Step back did not restore Shelf/Two.md');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Shelf', 'Step back navigated away from Shelf');
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Shelf/Two.md"]');
    await page.waitForSelector('.fp .fp-row[data-id="Shelf/Two.md"]');

    // 2. Folder page: move one subfolder (Shelf/Bundle) into Vault via "Put it here"
    await page.locator('.nc-row[data-branch="Shelf/Bundle"] .nc-row-act').click({ force: true });
    await page.locator('[role=menu] button', { hasText: /^Move$/ }).first().click();
    await page.waitForSelector('.nc-moving');
    await page.locator('.nc-crumb[data-dest=""]').click();
    await page.locator('.nc-tree a.nc-dir[data-id="Vault"]').click();
    await waitForCondition(async () => await page.evaluate(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Vault'), 'did not enter Vault during folder move');
    await page.locator('.nc-move-acts button', { hasText: 'Put it here' }).click();

    await waitForCondition(() => has('Vault/Bundle/Inside.md') && !has('Shelf/Bundle'), 'single folder did not move to Vault');
    await page.waitForTimeout(180);
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Shelf', 'Put it here on a single folder must stay on Shelf, got: ' + await page.evaluate(() => location.hash));
    await waitForCondition(async () => await page.evaluate(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Shelf'), 'column did not stay on Shelf after single-folder Put it here');
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-dir[data-id="Shelf/Bundle"]').count()) === 0, 'moved folder stayed in Shelf tree');
    await waitForCondition(async () => (await page.locator('.fp .fp-dir[data-id="Shelf/Bundle"]').count()) === 0, 'moved folder stayed in Shelf folder page');
    const folderToast = await page.locator('#toast').innerText();
    must(folderToast.includes('Bundle') && folderToast.includes('Vault'), 'toast must tell where folder went: ' + JSON.stringify(folderToast));
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.locator('#toast', { hasText: 'Put back.' }).waitFor({ state: 'visible' });
    await waitForCondition(() => has('Shelf/Bundle/Inside.md') && !has('Vault/Bundle'), 'Step back did not restore Shelf/Bundle');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/f/Shelf', 'Step back after folder move navigated away from Shelf');
    await page.waitForSelector('.nc-tree a.nc-dir[data-id="Shelf/Bundle"]');
    await page.waitForSelector('.fp .fp-dir[data-id="Shelf/Bundle"]');

    // 3. Reading another note (Shelf/One.md): move Shelf/Two.md into Vault via "Put it here" stays on Shelf/One.md
    await page.locator('.nc-tree a.nc-note[data-id="Shelf/One.md"]').click();
    await waitForCondition(async () => decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/n/Shelf/One.md', 'did not open Shelf/One.md');
    await page.locator('.nc-note-row[data-note-row="Shelf/Two.md"] .nc-row-act').click({ force: true });
    await page.locator('[role=menu] button', { hasText: /^Move$/ }).first().click();
    await page.waitForSelector('.nc-moving');
    await page.locator('.nc-crumb[data-dest=""]').click();
    await page.locator('.nc-tree a.nc-dir[data-id="Vault"]').click();
    await waitForCondition(async () => await page.evaluate(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Vault'), 'did not enter Vault while reading One');
    await page.locator('.nc-move-acts button', { hasText: 'Put it here' }).click();

    await waitForCondition(() => has('Vault/Two.md') && !has('Shelf/Two.md'), 'note move while reading One failed');
    await page.waitForTimeout(180);
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/n/Shelf/One.md', 'Put it here while reading another note must stay on Shelf/One.md, got: ' + await page.evaluate(() => location.hash));
    await waitForCondition(async () => await page.evaluate(() => document.querySelector('.nc-way .nc-here')?.textContent.trim() === 'Shelf'), 'column did not return to Shelf while reading One');
    await waitForCondition(async () => (await page.locator('.nc-tree a.nc-note[data-id="Shelf/Two.md"]').count()) === 0, 'moved note stayed in Shelf tree while reading One');
    const readingToast = await page.locator('#toast').innerText();
    must(readingToast.includes('Two') && readingToast.includes('Vault'), 'toast while reading One must tell where note went: ' + JSON.stringify(readingToast));
    await page.locator('#toast button', { hasText: 'Step back' }).click();
    await page.locator('#toast', { hasText: 'Put back.' }).waitFor({ state: 'visible' });
    await waitForCondition(() => has('Shelf/Two.md') && !has('Vault/Two.md'), 'Step back while reading One did not restore Shelf/Two.md');
    must(decodeURIComponent(await page.evaluate(() => location.hash)) === '#human-memory/n/Shelf/One.md', 'Step back while reading One navigated away');
    await page.waitForSelector('.nc-tree a.nc-note[data-id="Shelf/Two.md"]');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
