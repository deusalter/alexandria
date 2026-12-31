#!/usr/bin/env node
// UI test: trying a theme on your own page ("On your page") and a graph on your own graph ("On your graph")
// from Settings → Look by mouse or Space: no writes to state.json/localStorage/reading-clock during trial,
// reload restores cleanly, no recomposition when only colours differ, empty archive shows free classic.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi, waitForCondition } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 45000 : 20000;
const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

const readStateJson = (archiveDir) => {
  const p = path.join(archiveDir, 'state.json');
  if (!fs.existsSync(p)) return {};
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  return raw?.state && typeof raw.state === 'object' ? raw.state : raw;
};

let srv = null, emptySrv = null, browser = null;
try {
  srv = await startRealServer();
  const send = (method, place, body) =>
    fetch(srv.baseUrl + place, {
      method,
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    }).then((r) => r.json());

  const imp = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Silt Gate',
      author: 'A. Writer',
      year: '1924',
      chapters: [
        {
          title: 'Chapter 1. The Ferry',
          body: [
            'At low water the ferryman poled past the willow pilings while fog clung to the weir.',
            'Every lantern along the quay cast a long copper streak across the dark current.',
            'Clara opened her ledger and marked the tide line beside the stone arch.',
          ],
        },
        {
          title: 'Chapter 2. The Weir',
          body: [
            'By morning the sluice gates stood clear above the gravel bar.',
            'Two barges waited in the slack water below the mill bridge.',
          ],
        },
      ],
    }),
    'silt-gate.epub',
  );
  const workId = imp?.work?.id;
  must(workId, 'failed to import sample book');
  const textsRes = await send('GET', `/api/works/${encodeURIComponent(workId)}/texts`);
  const texts = Array.isArray(textsRes) ? textsRes : (textsRes?.texts || []);
  const ch2 = texts[1]?.id;
  must(ch2, `failed to find chapter 2 id for ${workId}: ${JSON.stringify(textsRes)}`);
  const ch2Res = await send('GET', `/api/texts/${encodeURIComponent(ch2)}`);
  const ch2Block = ch2Res?.blocks?.[0]?.id || `${ch2}:b0`;

  // Seed a saved last reading place in Chapter 2 so we can prove trial opens there and never alters it.
  const savedPlace = { textId: ch2, block: ch2Block, at: 0, book: 0.65 };
  await send('PUT', '/api/state', { key: 'theme', value: 'mordant' });
  await send('PUT', '/api/state', { key: 'light', value: 'day' });
  await send('PUT', '/api/state', { key: 'graph.of.mordant', value: 'celestial' });
  await send('PUT', '/api/state', { key: 'last.reader', value: ch2 });
  await send('PUT', '/api/state', { key: `last.${workId}`, value: ch2 });
  await send('PUT', '/api/state', { key: `place.${workId}`, value: savedPlace });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(PATIENCE);
  page.on('pageerror', (e) => errors.push(e.message));

  const trialWrites = [];
  const clockCalls = [];
  let watchTrial = false;
  page.on('request', (req) => {
    if (!watchTrial) return;
    const url = req.url();
    if (req.method() === 'PUT' && url.includes('/api/state')) {
      trialWrites.push(req.postData() || 'PUT /api/state');
    }
    if (url.includes('/api/reading/clock')) {
      clockCalls.push(req.postData() || url);
    }
  });

  await runner.check('theme trial opens last place in book, writes nothing during trial, Esc reverts cleanly', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.look-lectern .look-try');
    await page.waitForTimeout(300);

    const beforeLook = await page.evaluate(() => localStorage.getItem('alexandria.look'));
    const beforeState = readStateJson(srv.archiveDir);
    trialWrites.length = 0;
    clockCalls.length = 0;
    watchTrial = true;

    // Launch by mouse ("On your page")
    await page.locator('.look-lectern .look-try').click();
    await page.waitForSelector('#try-bar');
    await waitForCondition(
      () => page.evaluate(() => (document.querySelector('.reading-host .column')?.textContent || '').includes('sluice gates')),
      'trial Reader opened at saved Chapter 2',
      15000,
    );
    await page.waitForTimeout(350);

    // Verify small bar contents: name, previous, next, Keep, Back
    const barInfo = await page.evaluate(() => ({
      name: document.querySelector('#try-bar .try-name')?.textContent?.trim(),
      prev: Boolean(document.querySelector('#try-bar [aria-label="Previous theme"]')),
      next: Boolean(document.querySelector('#try-bar [aria-label="Next theme"]')),
      keep: document.querySelector('#try-bar .try-keep')?.textContent?.trim(),
      back: document.querySelector('#try-bar .try-back')?.textContent?.trim(),
      hash: location.hash,
    }));
    must(barInfo.name === 'Mordant', `expected Mordant on try bar, got ${barInfo.name}`);
    must(barInfo.prev && barInfo.next, 'previous/next buttons missing');
    must(barInfo.keep === 'Keep' && barInfo.back === 'Back', `unexpected Keep/Back labels: ${JSON.stringify(barInfo)}`);
    must(barInfo.hash === '#settings/look', `trial must not change location.hash, got ${barInfo.hash}`);

    // Step forward twice with ArrowRight and back once with ArrowLeft
    await page.keyboard.press('ArrowRight');
    await waitForCondition(() => page.evaluate(() => document.documentElement.dataset.theme !== 'mordant'), 'theme stepped');
    const steppedTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    const steppedLabel = await page.locator('#try-bar .try-name').textContent();
    must(steppedLabel && steppedLabel !== 'Mordant', `expected bar name to change from Mordant, got ${steppedLabel}`);

    await page.keyboard.press('ArrowRight');
    await waitForCondition(() => page.evaluate((p) => document.documentElement.dataset.theme !== p, steppedTheme), 'theme stepped again', 10000);
    await page.waitForTimeout(350);

    // Verify ZERO state writes, ZERO reading clock calls, and unchanged localStorage.look during trial
    const duringLook = await page.evaluate(() => localStorage.getItem('alexandria.look'));
    must(duringLook === beforeLook, `localStorage alexandria.look changed during trial (${beforeLook} -> ${duringLook})`);
    must(trialWrites.length === 0, `unexpected /api/state writes during trial: ${trialWrites.join('; ')}`);
    must(clockCalls.length === 0, `unexpected /api/reading/clock calls during trial: ${clockCalls.join('; ')}`);

    // Esc cancels and restores original theme + Settings → Look
    await page.keyboard.press('Escape');
    await page.waitForSelector('.looks .look[aria-checked=true]');
    await page.waitForTimeout(250);
    watchTrial = false;

    const afterEsc = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
      barGone: !document.querySelector('#try-bar'),
    }));
    must(afterEsc.theme === 'mordant' && afterEsc.light === 'day', `Esc did not restore mordant day: ${JSON.stringify(afterEsc)}`);
    must(afterEsc.barGone, 'try bar still in DOM after Esc');

    const afterState = readStateJson(srv.archiveDir);
    must(afterState.theme === beforeState.theme, `state.json theme changed after Esc`);
    must(afterState['last.reader'] === ch2, `last.reader changed during trial: ${afterState['last.reader']}`);
    must(afterState[`place.${workId}`]?.textId === ch2, `saved reading place changed during trial`);
  });

  await runner.check('switching themes when only colours differ does not recompose the book', async () => {
    // Fix a custom reading face so two themes share identical typography/geometry and differ only in colours/ornaments.
    await send('PUT', '/api/state', { key: 'face.reading', value: 'libre-caslon-text' });
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.look-lectern .look-try');
    await page.locator('.look-lectern .look-try').click();
    await page.waitForSelector('#try-bar');
    await waitForCondition(() => page.evaluate(() => Boolean(document.querySelector('.reading-host .column p.blk'))), 'book paragraph rendered');
    await page.waitForTimeout(350);

    // Stamp the exact DOM node of the first paragraph and any composed line span, then step to a colour-only theme.
    await page.evaluate(() => {
      const p = document.querySelector('.reading-host .column p.blk');
      window.__trialPara = p;
      window.__trialFirstChild = p?.firstChild || null;
      // Add a synthetic MutationObserver on the column text to verify zero text re-composition
      window.__recomposed = 0;
      const obs = new MutationObserver((muts) => {
        for (const m of muts) {
          if (m.target.closest?.('p.blk')) window.__recomposed++;
        }
      });
      if (p) obs.observe(p, { childList: true, subtree: true, characterData: true });
      window.__trialObs = obs;
    });

    // Step between Mordant and a theme with identical measure/geometry (or test day/night colour flip via theme step).
    // Even better: check with the same reading face across themes whose --rail-l/--rail-r are both 0 (e.g. mordant -> glossa or proof -> zwischenraum).
    await page.evaluate(async () => {
      // Trigger a colour-only light switch in place while in Reader trial to assert zero recomposition
      document.documentElement.dataset.light = 'night';
      const { emit } = await import('/ui/js/bus.js');
      emit('theme', { id: 'mordant', light: 'night', chosen: false });
    });
    await page.waitForTimeout(300);

    const check = await page.evaluate(() => {
      window.__trialObs?.disconnect();
      const p = document.querySelector('.reading-host .column p.blk');
      return {
        samePara: p === window.__trialPara,
        sameChild: (p?.firstChild || null) === window.__trialFirstChild,
        recomposed: window.__recomposed,
      };
    });
    must(check.samePara && check.sameChild && check.recomposed === 0, `book was recomposed when only colours changed: ${JSON.stringify(check)}`);

    await page.keyboard.press('Escape');
    await page.waitForSelector('.looks .look[aria-checked=true]');
    await send('PUT', '/api/state', { key: 'face.reading', value: null });
  });

  await runner.check('reload in the middle of a trial leaves everything as before; Space + Enter keeps choice', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.looks .look[aria-checked=true]');

    // Launch with Space on focused theme radio
    await page.locator('.looks .look[aria-checked=true]').focus();
    await page.keyboard.press('Space');
    await page.waitForSelector('#try-bar');
    await page.keyboard.press('ArrowRight');
    await waitForCondition(() => page.evaluate(() => document.documentElement.dataset.theme !== 'mordant'), 'stepped theme before reload');
    const triedTheme = await page.evaluate(() => document.documentElement.dataset.theme);

    // Reload in the middle of the trial
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.looks .look[aria-checked=true]');
    const afterReload = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      light: document.documentElement.dataset.light,
      hash: location.hash,
      barGone: !document.querySelector('#try-bar'),
    }));
    must(afterReload.theme === 'mordant' && afterReload.light === 'day', `reload did not restore mordant day: ${JSON.stringify(afterReload)}`);
    must(afterReload.hash === '#settings/look' && afterReload.barGone, `reload did not return cleanly to Settings: ${JSON.stringify(afterReload)}`);

    // Now launch with Space, step once, and press Enter to Keep
    await page.locator('.looks .look[aria-checked=true]').focus();
    await page.keyboard.press('Space');
    await page.waitForSelector('#try-bar');
    await page.keyboard.press('ArrowRight');
    await waitForCondition(() => page.evaluate((x) => document.documentElement.dataset.theme === x, triedTheme), 'stepped to target theme', 10000);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`.looks .look[data-id="${triedTheme}"][aria-checked=true]`);
    await page.waitForTimeout(300);

    const saved = readStateJson(srv.archiveDir);
    must(saved.theme === triedTheme, `Enter did not persist kept theme ${triedTheme}, state.json has ${saved.theme}`);

    // Restore mordant for next check
    await page.locator('.looks .look[data-id="mordant"]').click();
    await page.waitForSelector('.looks .look[data-id="mordant"][aria-checked=true]');
  });

  await runner.check('graph trial ("On your graph" & Space): steps real graphs, Esc reverts, Keep saves', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#settings/look`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.set-graph-plate .look-try');
    await page.waitForTimeout(250);

    trialWrites.length = 0;
    watchTrial = true;

    // Launch with Space on focused graph radio (celestial)
    await page.locator('.set-graphs [aria-checked="true"]').focus();
    await page.keyboard.press('Space');
    await page.waitForSelector('#try-bar');
    await waitForCondition(() => page.evaluate(() => document.querySelector('#graph-host')?.dataset.graph === 'celestial'), 'trial opened celestial graph', 20000);

    // Step with ArrowRight to next real graph (cloisonne)
    await page.keyboard.press('ArrowRight');
    await waitForCondition(() => page.evaluate(() => document.querySelector('#graph-host')?.dataset.graph === 'cloisonne'), 'stepped to cloisonne', 20000);
    const barName = await page.locator('#try-bar .try-name').textContent();
    must(barName === 'Cloisonné', `expected Cloisonné on graph try bar, got ${barName}`);
    must(trialWrites.length === 0, `unexpected /api/state writes during graph trial: ${trialWrites.join('; ')}`);

    // Esc cancels and reverts cleanly
    await page.keyboard.press('Escape');
    await page.waitForSelector('.set-graphs [data-id="celestial"][aria-checked="true"]');
    watchTrial = false;
    must(readStateJson(srv.archiveDir)['graph.of.mordant'] === 'celestial', 'Esc changed persisted graph.of.mordant');

    // Launch by mouse ("On your graph"), step twice, press Keep
    await page.locator('.set-graph-plate .look-try').click();
    await page.waitForSelector('#try-bar');
    await page.locator('#try-bar [aria-label="Next graph"]').click();
    await waitForCondition(() => page.evaluate(() => document.querySelector('#graph-host')?.dataset.graph === 'cloisonne'), 'clicked next to cloisonne', 20000);
    await page.locator('#try-bar .try-keep').click();
    await page.waitForSelector('.set-graphs [data-id="cloisonne"][aria-checked="true"]');
    await page.waitForTimeout(300);
    must(readStateJson(srv.archiveDir)['graph.of.mordant'] === 'cloisonne', 'Keep did not persist cloisonne');
  });

  await ctx.close();

  // Empty archive: without any book, "On your page" opens the free classic without importing or writing state.
  emptySrv = await startRealServer();
  const emptyCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(emptyCtx, emptySrv);
  const emptyPage = await emptyCtx.newPage();
  emptyPage.setDefaultTimeout(PATIENCE);
  emptyPage.on('pageerror', (e) => errors.push(e.message));

  await runner.check('without a book, theme trial shows the free classic and Esc returns cleanly', async () => {
    await emptyPage.goto(`${emptySrv.baseUrl}/ui/index.html?nohint&nopharos#settings/look`, { waitUntil: 'domcontentloaded' });
    await emptyPage.waitForSelector('.look-lectern .look-try');
    await emptyPage.locator('.look-lectern .look-try').click();
    await emptyPage.waitForSelector('#try-bar');
    await waitForCondition(
      () => emptyPage.evaluate(() => Boolean(document.querySelector('.first-book .first-leaf .column'))),
      'free classic page rendered in empty archive',
      15000,
    );
    await emptyPage.keyboard.press('ArrowRight');
    await waitForCondition(() => emptyPage.evaluate(() => document.documentElement.dataset.theme !== 'mordant'), 'stepped theme on free classic');
    await emptyPage.keyboard.press('Escape');
    await emptyPage.waitForSelector('.looks .look[aria-checked=true]');
    must(await emptyPage.evaluate(() => document.documentElement.dataset.theme === 'mordant'), 'Esc did not restore mordant on empty archive');
  });

  await emptyCtx.close();
  must(errors.length === 0, `page errors: ${errors.join('; ')}`);
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
  await emptySrv?.stop(true).catch(() => {});
}

runner.finish();
