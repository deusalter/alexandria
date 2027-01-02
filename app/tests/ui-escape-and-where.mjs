#!/usr/bin/env node
// Every address of the app is owned by one table (ui/js/where.js):
// - Every surface registered in ui/js/places/index.js has an entry in WHERE (so a new page cannot forget).
// - Bar highlight (and html[data-place]), window title, Back's label, and first-press Escape all read that table.
// - Escape leaves every non-main page on the first press — even when focus is in an empty field —
//   except out of a field in which something is written (first press blurs, second press leaves).
// - "Your reading" belongs to Library; Earlier days belongs to where it was opened from (Notes, Studio, or Settings);
//   Errands and Proposed notes belong to Ask; the wordmark stays the way to Morning page, and the page says where you are.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-where-'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const MS = 'ms-the-pond-in-winter';
const errors = [];
let srv = null, browser = null;

async function goRoute(page, hash) {
  await page.evaluate(async (h) => { (await import('/ui/js/router.js')).go(h); }, hash);
}

async function navState(page) {
  return page.evaluate(async () => {
    const { trail, behind, placeName, stepName } = await import('/ui/js/router.js');
    const { placeOf, escapeTarget, isMainPlace } = await import('/ui/js/where.js');
    const route = AX.state.route;
    const activePlaces = [...document.querySelectorAll('#places .place.here')].map(el => el.getAttribute('href')?.slice(1));
    const askHere = document.getElementById('ask')?.classList.contains('here') || false;
    const settingsHere = document.getElementById('to-settings')?.classList.contains('here') || false;
    const morningHere = document.querySelector('#head .wordmark')?.getAttribute('aria-current') === 'page';
    const backLabel = document.getElementById('back')?.getAttribute('aria-label') || '';
    const prev = behind();
    return {
      hash: location.hash,
      surface: route.surface,
      dataPlace: document.documentElement.dataset.place || null,
      tablePlace: placeOf(route, { trail }),
      tableMain: isMainPlace(route),
      tableEscape: escapeTarget(route, { trail, behind }),
      title: document.title,
      expectedTitle: placeName(route) + ' — Alexandria',
      backLabel,
      expectedBack: prev ? 'Back to ' + stepName(prev) : 'Back',
      activePlaces,
      askHere,
      settingsHere,
      morningHere,
    };
  });
}

function assertBarMatches(st, label) {
  assert.equal(st.dataPlace, st.tablePlace, `${label}: html[data-place] must match table (${st.dataPlace} vs ${st.tablePlace})`);
  assert.equal(st.title, st.expectedTitle, `${label}: document.title must match table`);
  assert.equal(st.backLabel, st.expectedBack, `${label}: Back label must match exact destination`);
  const expectedPlace = st.tablePlace;
  if (['library', 'reader', 'studio', 'human-memory', 'graph'].includes(expectedPlace)) {
    assert.deepEqual(st.activePlaces, [expectedPlace], `${label}: #places must highlight ${expectedPlace}`);
    assert.equal(st.askHere, false, `${label}: #ask must not be highlighted`);
    assert.equal(st.settingsHere, false, `${label}: #to-settings must not be highlighted`);
    assert.equal(st.morningHere, false, `${label}: .wordmark must not be current`);
  } else if (expectedPlace === 'ask') {
    assert.deepEqual(st.activePlaces, [], `${label}: no #places link highlighted when owned by Ask`);
    assert.equal(st.askHere, true, `${label}: #ask must be highlighted`);
    assert.equal(st.settingsHere, false);
  } else if (expectedPlace === 'settings') {
    assert.deepEqual(st.activePlaces, [], `${label}: no #places link highlighted when owned by Settings`);
    assert.equal(st.settingsHere, true, `${label}: #to-settings must be highlighted`);
    assert.equal(st.askHere, false);
  } else if (expectedPlace === 'morning') {
    assert.deepEqual(st.activePlaces, [], `${label}: no #places link highlighted on Morning page`);
    assert.equal(st.morningHere, true, `${label}: .wordmark must carry aria-current="page" on Morning page`);
  } else {
    assert.deepEqual(st.activePlaces, [], `${label}: no #places link highlighted for null ownership`);
    assert.equal(st.askHere, false);
    assert.equal(st.settingsHere, false);
  }
}

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app);
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/import/found*', r => r.fulfill({ json: { obsidian: [] } }));

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`, { waitUntil: 'load', timeout: 45000 });
  await page.waitForSelector('.page.library');

  await runner.check('every surface in places/index.js is registered in where.js with valid place, title, and escape rules', async () => {
    const audit = await page.evaluate(async () => {
      const { places } = await import('/ui/js/places/index.js');
      const { WHERE, isMainPlace, placeOf, routeTitle, escapeTarget } = await import('/ui/js/where.js');
      const surfaces = Object.keys(places);
      const missing = surfaces.filter(s => !(s in WHERE));
      const extra = Object.keys(WHERE).filter(s => !(s in places));
      const bad = [];
      if (escapeTarget(null) !== null) bad.push('Escape before the first place');
      for (const s of surfaces) {
        const r = { surface: s, arg: null, query: new URLSearchParams(), hash: '#' + s };
        if (escapeTarget(r, { menuOpen: true }) !== 'menu') bad.push(s + ': the open list must come first');
        const main = isMainPlace(r);
        const title = routeTitle(r, {});
        const esc = escapeTarget(r, { behind: () => null, trail: { entries: [], at: 0 } });
        const own = placeOf(r, { trail: { entries: [], at: 0 } });
        if (!title || typeof title !== 'string') bad.push(`${s}: empty title`);
        if (!main && !esc) bad.push(`${s}: non-main surface must declare an Escape destination`);
        if (main && esc) bad.push(`${s}: main surface must not leave on Escape`);
        if (own !== null && !['library', 'reader', 'studio', 'human-memory', 'graph', 'ask', 'settings', 'morning'].includes(own)) bad.push(`${s}: invalid place ${own}`);
      }
      return { surfaces, missing, extra, bad };
    });
    assert.deepEqual(audit.missing, [], `Surfaces missing from where.js: ${audit.missing.join(', ')}`);
    assert.deepEqual(audit.extra, [], `Stale surfaces in where.js: ${audit.extra.join(', ')}`);
    assert.deepEqual(audit.bad, [], `Invalid entries in where.js: ${audit.bad.join('; ')}`);
  });

  await runner.check('bar, title, Back label, and first-press Escape work for every non-main address of the app', async () => {
    const cases = [
      { from: '#library', to: '#your-reading', expectPlace: 'library', wait: '.page.yr-page' },
      { from: '#library', to: `#library/w-${WALDEN}/details`, expectPlace: 'library', wait: '.page.details' },
      { from: '#library', to: '#library/classics', expectPlace: 'library', wait: '.page.library .lib-act' },
      { from: '#library', to: '#library/waiting', expectPlace: 'library', wait: '.page.library' },
      { from: '#library', to: '#library/calibre', expectPlace: 'library', wait: '.page.library' },
      { from: '#human-memory', to: '#human-memory/movein', expectPlace: 'human-memory', wait: '.mv-where' },
      { from: '#library', to: '#errands', expectPlace: 'ask', wait: '.page.errands' },
      { from: '#library', to: '#errands/new', expectPlace: 'ask', wait: '.page.errands' },
      { from: '#library', to: '#proposed', expectPlace: 'ask', wait: '.page.proposed' },
      { from: '#library', to: '#two', expectPlace: 'ask', wait: '.page' },
      { from: '#library', to: '#settings', expectPlace: 'settings', wait: '.page.settings' },
      { from: '#library', to: '#settings/look', expectPlace: 'settings', wait: '.page.settings' },
      { from: '#library', to: `#export/${MS}`, expectPlace: 'studio', wait: '#main > *' },
      { from: '#library', to: '#bring-in', expectPlace: 'studio', wait: '#main > *' },
      { from: '#library', to: '#sources', expectPlace: 'studio', wait: '.page.sources .pp-find' },
      { from: '#library', to: `#questions/${MS}`, expectPlace: 'studio', wait: '.page.asking' },
      { from: '#library', to: '#versions/missing-id', expectPlace: 'library', wait: '.page.two' },
      { from: '#library', to: '#graph/pictures', expectPlace: 'graph', wait: '#main > *', expectBackHash: '#graph' },
      { from: '#library', to: '#graph/days', expectPlace: 'graph', wait: '.page.graph.past', expectBackHash: '#graph' },
      { from: '#library', to: '#morning', expectPlace: 'morning', wait: '.page.morning' },
      { from: '#library', to: '#pharos?from=settings', expectPlace: 'settings', wait: '.page.pharos' },
      { from: '#library', to: '#nowhere', expectPlace: null, wait: '.page.nowhere' },
    ];

    for (const c of cases) {
      await goRoute(page, c.from);
      await page.waitForFunction((h) => location.hash === h, c.from).catch(async () => {
        const cur = await page.evaluate(() => location.hash);
        throw new Error(`${c.to}: failed to reach starting address ${c.from}; stayed at ${cur}`);
      });
      await goRoute(page, c.to);
      await page.waitForFunction((h) => location.hash.startsWith(h.split('?')[0]), c.to).catch(async () => {
        const cur = await page.evaluate(() => location.hash);
        throw new Error(`${c.to}: failed to open address; stayed at ${cur}`);
      });
      await page.waitForSelector(c.wait).catch(async () => {
        const cur = await page.evaluate(() => location.hash);
        throw new Error(`${c.to}: selector ${c.wait} did not appear (at ${cur})`);
      });
      const st = await navState(page);
      assert.equal(st.tablePlace, c.expectPlace, `${c.to}: expected place ${c.expectPlace}, got ${st.tablePlace}`);
      assertBarMatches(st, c.to);

      if (c.to === '#morning') {
        const markText = await page.locator('.page.morning .mn-where').textContent();
        assert.equal(markText.trim(), 'Morning page', 'Morning page must say where you are');
        assert.equal(await page.locator('#head .wordmark').getAttribute('href'), '#morning', 'Wordmark stays the way to Morning page');
      }

      if (c.to === '#sources') {
        const find = page.locator('.page.sources .pp-find');
        await find.focus();
        await page.keyboard.press('Escape');
        assert.equal(await find.evaluate(el => el === document.activeElement), false, 'Escape blurs empty Find');
        assert.equal(await page.evaluate(() => location.hash), '#sources', 'Find releases focus before leaving Sources');
      }
      await page.keyboard.press('Escape');
      const expected = c.expectBackHash || c.from;
      await page.waitForFunction((h) => location.hash === h, expected, { timeout: 8000 }).catch(async () => {
        const now = await page.evaluate(() => ({ hash: location.hash, active: document.activeElement?.tagName + '#' + document.activeElement?.id }));
        throw new Error(`${c.to}: Escape did not leave to ${expected}; stayed at ${JSON.stringify(now)}`);
      });
    }
  });

  await runner.check('Earlier days belongs to where it was opened from (Notes, Studio, or Settings)', async () => {
    for (const [originHash, expectPlace] of [
      ['#human-memory', 'human-memory'],
      [`#studio/${MS}/01`, 'studio'],
      ['#settings', 'settings'],
    ]) {
      await goRoute(page, originHash);
      await page.waitForFunction((h) => location.hash.startsWith(h), originHash).catch(async () => {
        const cur = await page.evaluate(() => location.hash);
        throw new Error(`#days from ${originHash}: failed to reach ${originHash}; stayed at ${cur}`);
      });
      await goRoute(page, '#days');
      await page.waitForFunction(() => location.hash.startsWith('#days')).catch(async () => {
        const cur = await page.evaluate(() => location.hash);
        throw new Error(`#days from ${originHash}: failed to open #days; stayed at ${cur}`);
      });
      await page.waitForSelector('.page.days').catch(async () => {
        const cur = await page.evaluate(() => location.hash);
        throw new Error(`#days from ${originHash}: .page.days did not appear (at ${cur})`);
      });
      const st = await navState(page);
      assert.equal(st.tablePlace, expectPlace, `#days opened from ${originHash} must belong to ${expectPlace}`);
      assertBarMatches(st, `#days from ${originHash}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction((h) => location.hash.startsWith(h), originHash).catch(async () => {
        const cur = await page.evaluate(() => location.hash);
        throw new Error(`#days from ${originHash}: Escape did not return to ${originHash}; stayed at ${cur}`);
      });
    }
  });

  await runner.check('Escape leaves on first press from an empty field, but protects a field with text written in it', async () => {
    await goRoute(page, '#library');
    await page.waitForSelector('.page.library');
    await goRoute(page, '#errands/new');
    await page.waitForSelector('.page.errands textarea');

    // Empty field focused: first Escape leaves #errands/new immediately!
    const field = page.locator('.page.errands textarea').first();
    await field.focus();
    assert.equal(await field.inputValue(), '');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash === '#library');

    // Non-empty field focused: first Escape blurs and stays; second Escape leaves!
    await goRoute(page, '#errands/new');
    await page.waitForSelector('.page.errands textarea');
    const field2 = page.locator('.page.errands textarea').first();
    await field2.fill('Unsent question text');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.tagName !== 'TEXTAREA');
    assert.equal(await page.evaluate(() => location.hash), '#errands/new', 'First Escape must not discard a field with written text');
    assert.equal(await field2.inputValue(), 'Unsent question text');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash === '#library');

    // Notes -> From Obsidian (#human-memory/movein): typed vault path is kept on first Escape; second Escape leaves.
    await goRoute(page, '#human-memory');
    await page.waitForSelector('.page.nts');
    await goRoute(page, '#human-memory/movein');
    await page.waitForSelector('.mv-where');
    const vaultBox = page.locator('.mv-where');
    await vaultBox.fill('review-folder');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.activeElement?.classList.contains('mv-where'));
    assert.equal(await page.evaluate(() => location.hash), '#human-memory/movein', 'First Escape must not discard typed vault path');
    assert.equal(await vaultBox.inputValue(), 'review-folder');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash === '#human-memory');
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
