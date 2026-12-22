#!/usr/bin/env node
// Lazy startup (ui/js/loader.js): at open only the worn theme and the opening screen are fetched. No screen may
// stand without a stylesheet it needs, and no change of theme may show a page whose sheet is not here yet.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-lazy-'));
await generateSyntheticArchive({ archiveDir: archive, books: 3, chapters: 3, notes: 6, manuscripts: 1, memories: 4, seed: 11, force: true });
const srv = await startRealServer({ archiveDir: archive, keepArchive: true });
const browser = await launchBrowser();
const errors = [];

// still: the app never gets quiet, so nothing is fetched that the screen itself did not ask for.
async function open(hash, { query = 'theme=mordant&light=day&fresh=1', still = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  if (still) await ctx.addInitScript(() => { window.requestIdleCallback = () => 0; });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${hash}: ${e.message}`));
  const asked = [];
  page.on('request', r => asked.push(new URL(r.url()).pathname));
  await page.goto(`${srv.baseUrl}/ui/index.html?${query}${hash}`);
  await drawn(page, hash.slice(1).split('/')[0]);
  return { ctx, page, asked };
}
const drawn = (page, surface) => page.waitForFunction(
  s => document.documentElement.dataset.surface === s && document.querySelector('#main > *'), surface, { timeout: 20000 })
  .catch(e => { throw new Error(`#${surface} was never drawn: ${e.message.split('\n')[0]} ${errors.join('; ')}`); });
const settle = page => page.evaluate(() => new Promise(r => setTimeout(r, 700)));
// Rules in sheets that are not here which something on the page would have matched.
const missing = page => page.evaluate(async () => {
  const found = [];
  for (const link of document.querySelectorAll('link[data-lazy^="css/"]')) {
    if (link.sheet) continue;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(await (await fetch(link.dataset.lazy)).text());
    const walk = rules => {
      for (const rule of rules) {
        if (rule.cssRules?.length) walk(rule.cssRules);
        if (!rule.selectorText) continue;
        const selector = rule.selectorText.replace(/::[\w-]+(\([^)]*\))?|:(hover|focus-visible|focus-within|focus|active)\b/g, '');
        try { if (document.querySelector(selector)) found.push(`${link.dataset.lazy}: ${rule.selectorText}`); } catch { /* a pseudo-element alone */ }
      }
    };
    walk(sheet.cssRules);
  }
  return found;
});

try {
  const first = await open('#library');
  const work = await first.page.evaluate(() => window.ALEXANDRIA.texts[0].id);
  const manuscript = await first.page.evaluate(() => window.ALEXANDRIA.manuscripts[0].id);

  await runner.check('opening the Library fetches the worn theme and the Library, and nothing of the other screens', async () => {
    const got = re => first.asked.filter(p => re.test(p));
    assert.deepEqual(got(/themes\/[^/]+\/theme\.css$/), ['/ui/themes/mordant/theme.css']);
    assert.deepEqual(got(/\/(reader|studio|desk|vendor\/codemirror)\//), []);
    assert.deepEqual(got(/js\/places\/(reader|studio|settings|sources|export)\.js$/), []);
    const blocking = await first.page.evaluate(() => performance.getEntriesByType('resource')
      .find(e => e.name.endsWith('themes/mordant/theme.css')).renderBlockingStatus);
    assert.equal(blocking, 'blocking', 'the worn theme must be here before anything is painted');
  });
  await first.ctx.close();

  const screens = ['library', 'morning', `reader/${work}`, 'studio', 'human-memory', 'agent-memory', 'discovery', 'graph', // side by side needs an agent's table: ui-arrange opens it
    'settings', 'settings/agents', `export/${manuscript}`, 'bring-in', 'sources', `questions/${manuscript}`, 'versions/none'];
  await runner.check('every screen opened straight away has the sheets it needs', async () => {
    const bare = [];
    for (const address of screens) {
      const { ctx, page } = await open('#' + address);
      await settle(page);
      for (const rule of await missing(page)) bare.push(`#${address} lacks ${rule}`);
      await ctx.close();
    }
    assert.deepEqual(bare, []);
  });

  await runner.check('changing theme before the others are here never shows a page without its sheet', async () => {
    const { ctx, page } = await open('#library');
    const themes = await page.evaluate(() => [...document.querySelectorAll('link[data-lazy^="themes/"]')].map(l => l.dataset.lazy.split('/')[1]));
    assert.equal(themes.length, 11);
    await page.evaluate(() => {
      window.bare = [];
      const root = document.documentElement;
      new MutationObserver(() => {
        const link = document.querySelector(`link[data-lazy="themes/${root.dataset.theme}/theme.css"]`);
        if (!link.sheet) window.bare.push(root.dataset.theme);
      }).observe(root, { attributeFilter: ['data-theme'] });
    });
    for (const id of themes.slice(1)) {
      await page.evaluate(t => window.AX.userSetTheme(t), id);
      await page.waitForFunction(t => document.documentElement.dataset.theme === t && document.querySelector('#main > *'), id);
    }
    assert.deepEqual(await page.evaluate(() => window.bare), []);
    await ctx.close();
  });

  await runner.check('a screen that does not say what it needs still works', async () => {
    const { ctx, page } = await open('#library');
    await page.evaluate(async () => {
      const { places } = await import('/ui/js/places/index.js');
      places.gathered = { mount: main => { const p = document.createElement('p'); p.className = 'plain-screen'; main.append(p); } };
      window.AX.go('#gathered');
    });
    await page.waitForSelector('.plain-screen', { state: 'attached' });
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('link[data-lazy]')].filter(l => !l.sheet).length), 0);
    await ctx.close();
  });

  await runner.check('a sheet that fails is asked for again, and two themes chosen in a row never show the second bare', async () => {
    const { ctx, page, asked } = await open('#library');
    let fail = true;
    await page.route(/css\/settings\.css/, route => (fail ? (fail = false, route.abort()) : route.continue()));
    await page.evaluate(() => window.AX.go('#settings'));
    await drawn(page, 'settings');
    await page.evaluate(() => window.AX.go('#library'));
    await drawn(page, 'library');
    await page.evaluate(() => window.AX.go('#settings'));
    await page.waitForFunction(() => document.querySelector('link[data-lazy="css/settings.css"]').sheet?.cssRules.length);
    assert.equal(asked.filter(a => a.endsWith('/css/settings.css')).length, 2);
    await page.evaluate(() => window.AX.go('#library'));
    await drawn(page, 'library');

    for (const [theme, ms] of [['glossa', 100], ['tacet', 900]]) {
      await page.route(new RegExp(`themes/${theme}/theme\\.css`), async route => { await new Promise(r => setTimeout(r, ms)); await route.continue(); });
    }
    await page.evaluate(() => {
      window.bare = [];
      const root = document.documentElement;
      new MutationObserver(() => {
        if (!document.querySelector(`link[data-lazy="themes/${root.dataset.theme}/theme.css"]`).sheet) window.bare.push(root.dataset.theme);
      }).observe(root, { attributeFilter: ['data-theme'] });
      [...document.querySelectorAll('#main button')].find(b => b.textContent.trim() === 'Add books').focus();
      window.AX.userSetTheme('glossa');
      window.AX.userSetTheme('tacet');
    });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
    await settle(page);
    assert.deepEqual(await page.evaluate(() => window.bare), []);
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Add books', 'the keyboard stays where it was');
    await ctx.close();
  });

  await runner.check('once the app is quiet the rest comes, and the next screen asks for no code or sheet', async () => {
    const { ctx, page, asked } = await open('#library', { still: false });
    await page.waitForFunction(() => [...document.querySelectorAll('link[data-lazy]')].every(l => l.sheet), null, { timeout: 30000 });
    await page.evaluate(() => new Promise(r => setTimeout(r, 500)));
    const before = asked.length;
    for (const address of ['studio', 'settings', `reader/${work}`]) {
      await page.evaluate(h => window.AX.go(h), '#' + address);
      await drawn(page, address.split('/')[0]);
    }
    assert.deepEqual(asked.slice(before).filter(p => /\.(js|css)$/.test(p) && !/^\/api\/|wash|hyphen/.test(p)), []); // the paint worker and word-breaking are read as they are used
    await ctx.close();
  });

  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await srv.stop(false);
  fs.rmSync(archive, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
