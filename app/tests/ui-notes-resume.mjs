#!/usr/bin/env node
// UI test: Notes opens where you stopped (last note at its scroll place), or newest notes beside the column
// when you have never opened one. Never opens an empty Daybook with the caret trapped in it; stray letters never write.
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
  const yours = path.join(srv.archiveDir, 'memory', 'yours');
  const put = (rel, text, mtimeOffsetMs = 0) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    if (mtimeOffsetMs) {
      const t = (Date.now() + mtimeOffsetMs) / 1000;
      fs.utimesSync(abs, t, t);
    }
  };

  const longBody = Array.from({ length: 80 }, (_, i) => `Paragraph ${String(i + 1).padStart(2, '0')} of the harbour ledger. Tide measurements and lens notes kept across the winter freeze.`).join('\n\n');
  put('Novel/Characters/Clara.md', `# Clara\n\n${longBody}\n`, -60000);
  put('Novel/Places/North Quay.md', '# North Quay\n\nGranite wharf at the outer harbour.\n', -30000);
  put('Research/Optics.md', '# Optics\n\nCrown glass refractive index.\n', -5000);

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));

  const openUrl = (hash, fresh = false) => page.goto(`${srv.baseUrl}/ui/index.html?${fresh ? 'fresh&' : ''}nohint&theme=proof&light=night${hash}`);

  await runner.check('someone who never opened a note lands on the newest notes beside the column, never an empty Daybook', async () => {
    await openUrl('#human-memory', true);
    await page.waitForSelector('.fp-newest .fp-row');
    const info = await page.evaluate(() => ({
      hasDaybook: !!document.querySelector('.db'),
      activeTag: document.activeElement?.tagName,
      titles: [...document.querySelectorAll('.fp-newest .fp-row b')].map(b => b.textContent),
      folders: [...document.querySelectorAll('.fp-newest .fp-in')].map(s => s.textContent),
    }));
    must(!info.hasDaybook, 'opened empty Daybook when notes exist');
    must(info.activeTag !== 'TEXTAREA' && info.activeTag !== 'INPUT', 'focused an input on open: ' + info.activeTag);
    must(info.titles[0] === 'Optics', 'newest note not first: ' + JSON.stringify(info.titles));
    must(info.folders.includes('Novel › Characters'), 'missing folder trail: ' + JSON.stringify(info.folders));

    // Pressing stray letters never creates files in memory/yours or writes into any page
    await page.keyboard.type('qxw');
    await page.waitForTimeout(250);
    const dayFiles = fs.existsSync(yours) ? fs.readdirSync(yours).filter(f => f.endsWith('.md')) : [];
    must(dayFiles.length === 0, 'stray letters created daybook file: ' + dayFiles);
  });

  await runner.check('Notes resumes the last opened note at its saved scroll place after leaving and after reload', async () => {
    await page.locator('.fp-newest .fp-row', { hasText: 'Clara' }).click();
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Novel/Characters/Clara.md');
    await page.waitForSelector('.ns .sheet > p.md-block');

    // Scroll partway down the long note and wait for debounced save
    const targetTop = await page.evaluate(() => {
      const s = document.querySelector('.ns.scroller');
      s.scrollTop = 1400;
      return s.scrollTop;
    });
    must(targetTop >= 1200, 'note did not scroll: ' + targetTop);
    await page.waitForTimeout(450);

    // Leave to Library, then return via #human-memory (as pressing 4 / Notes link does)
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    await page.keyboard.press('4');
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Novel/Characters/Clara.md');
    await page.waitForSelector('.ns .sheet > p.md-block');
    await waitForCondition(async () => (await page.evaluate(() => Math.abs(document.querySelector('.ns.scroller').scrollTop - 1400))) < 120, 'did not restore scroll position after leaving');

    // Reload the app (without ?fresh) and go to #human-memory: still resumes Clara at its scroll place
    await openUrl('#human-memory', false);
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Novel/Characters/Clara.md');
    await page.waitForSelector('.ns .sheet > p.md-block');
    await waitForCondition(async () => (await page.evaluate(() => Math.abs(document.querySelector('.ns.scroller').scrollTop - 1400))) < 120, 'did not restore scroll position after reload');

    // A transient lookup error must not wipe the saved note or its scroll place
    let failOnce = true;
    const handler = route => {
      if (failOnce && route.request().url().includes('path=')) {
        failOnce = false;
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"busy"}' });
      }
      return route.continue();
    };
    await page.route('**/api/notes/list*', handler);
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    await page.keyboard.press('4');
    await page.waitForSelector('.fp-newest .fp-row');
    await page.unroute('**/api/notes/list*', handler);
    await page.reload();
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Novel/Characters/Clara.md');
    await page.waitForSelector('.ns .sheet > p.md-block');
    await waitForCondition(async () => (await page.evaluate(() => Math.abs(document.querySelector('.ns.scroller').scrollTop - 1400))) < 120, 'transient error erased saved note/scroll place');

    // Pressing stray letters on an open note never edits the note or creates files
    const beforeClara = fs.readFileSync(path.join(root, 'Novel/Characters/Clara.md'), 'utf8');
    await page.keyboard.type('qxz');
    await page.waitForTimeout(250);
    must(fs.readFileSync(path.join(root, 'Novel/Characters/Clara.md'), 'utf8') === beforeClara, 'stray letters modified open note');
  });

  await runner.check('a fresh archive with no notes opens Notes with New note, never an empty Daybook', async () => {
    const emptySrv = await startRealServer();
    const emptyCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    try {
      await authenticateContext(emptyCtx, emptySrv);
      const ep = await emptyCtx.newPage();
      ep.setDefaultTimeout(process.env.CI ? 20000 : 9000);
      ep.on('pageerror', e => errors.push(e.message));
      await ep.goto(`${emptySrv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory`);
      await ep.waitForSelector('.fp-newest .mbt.main');
      const state = await ep.evaluate(() => ({
        hasDaybook: !!document.querySelector('.db'),
        buttonText: document.querySelector('.fp-newest .mbt.main')?.textContent,
        activeTag: document.activeElement?.tagName,
      }));
      must(!state.hasDaybook, 'fresh archive opened empty Daybook');
      must(state.buttonText === 'New note', 'missing New note button: ' + state.buttonText);
      must(state.activeTag !== 'TEXTAREA' && state.activeTag !== 'INPUT', 'focused input on fresh open: ' + state.activeTag);
      await ep.keyboard.type('qxw');
      await ep.waitForTimeout(250);
      const emptyYours = path.join(emptySrv.archiveDir, 'memory', 'yours');
      const files = fs.existsSync(emptyYours) ? fs.readdirSync(emptyYours).filter(f => f.endsWith('.md')) : [];
      must(files.length === 0, 'stray letters on fresh archive created daybook file: ' + files);
    } finally {
      await emptyCtx.close();
      await emptySrv.stop();
    }
  });

  await runner.check('Daybook stays reachable from the column without stealing focus, and trashing the last note falls back cleanly', async () => {
    if (await page.locator('.nc-crumb[data-dest=""]').count()) await page.locator('.nc-crumb[data-dest=""]').click();
    await page.locator('.nc-day', { hasText: 'Daybook' }).click();
    await page.waitForFunction(() => location.hash === '#human-memory/daybook');
    await page.waitForSelector('.db-day.today');
    await page.waitForTimeout(200);
    must(await page.evaluate(() => !document.activeElement?.matches('textarea, input')), 'Daybook link stole focus into today');
    await page.keyboard.type('qxz');
    await page.waitForTimeout(250);
    const dayFiles = fs.existsSync(yours) ? fs.readdirSync(yours).filter(f => f.endsWith('.md')) : [];
    must(dayFiles.length === 0, 'stray letters on Daybook created file: ' + dayFiles);

    // Trash Clara on disk and open #human-memory: falls back cleanly to newest notes instead of 404
    fs.unlinkSync(path.join(root, 'Novel/Characters/Clara.md'));
    must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');
    await openUrl('#human-memory', false);
    await page.waitForSelector('.fp-newest .fp-row');
    must(!(await page.locator('.mind-empty', { hasText: 'not here' }).count()), 'showed 404 for deleted last note');
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
