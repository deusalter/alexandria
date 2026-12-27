#!/usr/bin/env node
// UI test: with the letters set larger in the browser itself (Chrome: Settings, Appearance, Font size), a page takes the
// layout of a smaller window, as it does when it is zoomed. So the styles ask for the window's width in em, not in pixels.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { outOfReach } from './helpers/in-reach.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), app = path.join(REPO_ROOT, 'app'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-letters-')), errors = [], browsers = [];
const PLACES = ['library/w-walden-and-on-the-duty-of-civil-disobedience/details', 'human-memory', 'human-memory/f/Reading', 'human-memory/templates', 'discovery', 'sources', 'questions', 'settings/look', 'settings/agents', 'settings/archive', 'studio/ms-the-pond-in-winter/02', 'library'];
let srv = null;

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' }); assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app); srv = await startRealServer({ archiveDir: dir, keepArchive: true }); assert.deepEqual(await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers }), []);
  const still = (p) => p.evaluate(() => new Promise((done) => { let at = performance.now(); const from = at, w = new MutationObserver(() => { at = performance.now(); }); w.observe(document.body, { subtree: true, childList: true, attributes: true }); (function look() { const now = performance.now(); if ((document.fonts.status === 'loaded' && now - at > 200) || now - from > 5000) { w.disconnect(); done(); } else setTimeout(look, 40); })(); }));

  await Promise.all([24, 32].map(async (px) => {
    const browser = await launchBrowser({ args: [`--blink-settings=defaultFontSize=${px}`] }); browsers.push(browser);
    const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
    const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#library`, { timeout: 45000 }); await p.waitForSelector('.page.library');
    await runner.check(`letters of ${px}: all of every page is there at 1280×800`, async () => {
      assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).fontSize), px + 'px'); const wrong = [];
      for (const to of PLACES) { await p.evaluate(async (to) => { (await import('/ui/js/router.js')).go('#' + to); }, to); await p.waitForFunction((s) => document.documentElement.dataset.surface === s && document.getElementById('main').childElementCount, to.split('/')[0]); await still(p); for (const w of await outOfReach(p)) wrong.push(`${to}: ${w}`); }
      assert.deepEqual(wrong, []);
    });
    await runner.check(`letters of ${px}: the page of a note has room, and the shelf ends above the book in hand`, async () => {
      const at = await p.evaluate(() => { const last = Math.max(...[...document.querySelectorAll('.shelf [id^=book-]')].map((b) => b.getBoundingClientRect().bottom)); return { last, strip: document.querySelector('.lib-hand').getBoundingClientRect().top }; });
      assert.ok(at.last <= at.strip + 1, JSON.stringify(at));
      await p.evaluate(async () => { (await import('/ui/js/router.js')).go('#human-memory'); }); await p.waitForSelector('.nt-leaf .db'); await still(p);
      assert.ok(await p.evaluate(() => document.querySelector('.nt-leaf').clientWidth) > 500);
    });
  }));
  await runner.check('no page threw an error', () => assert.deepEqual(errors, []));
} finally {
  await Promise.all(browsers.map((b) => b.close())); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
