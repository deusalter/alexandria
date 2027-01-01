#!/usr/bin/env node
// UI test: in a small window, or a larger one whose letters are half as large again or twice as large, every page still
// has all of itself: nothing is cut, nothing lies under something else, and nothing is only there for who scrolls sideways.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { outOfReach } from './helpers/in-reach.mjs';
import { voices } from './helpers/voices.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, seedStarterArchive, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), app = path.join(REPO_ROOT, 'app'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-small-')), errors = [];
// What the page is given of a window at a size of the letters: 700 wide; 1280 at 200%; 700 at 150%; 1000 and 700 at 200%.
const SIZES = [[700, 640], [640, 400], [466, 426], [500, 360], [350, 320]];
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience', DRAFT = 'studio/ms-the-pond-in-winter/02';
const PLACES = {
  'the Library, a book and the classics': ['library', `library/w-${WALDEN}/details`, 'library/classics', 'library/calibre'],
  'Notes': ['human-memory', 'human-memory/f/Reading', 'human-memory/n/Reading%2FClassical%20Dialogues.md', 'human-memory/marks', 'human-memory/templates', 'human-memory/movein'],
  'Questions, sources and Export': ['questions', 'sources', 'export/ms-the-pond-in-winter', 'bring-in'],
  'Settings': ['settings/look', 'settings/agents', 'settings/archive', 'settings/keys', 'settings/about'],
  'the Reader and the Studio': [`reader/t-${WALDEN}-3`, DRAFT],
};
let srv = null, browser = null;
const still = (p) => p.evaluate(() => new Promise((done) => { let at = performance.now(); const from = at, w = new MutationObserver(() => { at = performance.now(); }); w.observe(document.body, { subtree: true, childList: true, attributes: true }); (function look() { const now = performance.now(); if ((document.fonts.status === 'loaded' && now - at > 200) || now - from > 5000) { w.disconnect(); done(); } else setTimeout(look, 25); })(); }));
async function open([width, height], theme = 'mordant') {
  const c = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); await c.addInitScript(voices()); await authenticateContext(c, srv);   // with a voice there is one word more in the foot
  const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}&light=day#library`, { timeout: 45000 }); await p.waitForSelector('.page.library'); return p;
}
const go = async (p, to) => { await p.evaluate(async (to) => { (await import('/ui/js/router.js')).go('#' + to); }, to); await p.waitForFunction((to) => document.documentElement.dataset.surface === to && document.getElementById('main').childElementCount, to.split('/')[0]); await still(p); };

try {
  seedStarterArchive(dir);
  await filled.files(dir, app);
  const launching = launchBrowser();
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  assert.deepEqual(await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers }), []);
  browser = await launching;
  const pages = await Promise.all(SIZES.map((s) => open(s)));

  for (const [name, places] of Object.entries(PLACES)) await runner.check(`${name}: all of it is there in five small windows`, async () => {
    const wrong = await Promise.all(pages.map(async (p, i) => { const found = []; for (const to of places) { await go(p, to); for (const w of await outOfReach(p)) found.push(`${SIZES[i].join('×')} ${to}: ${w}`); } return found; }));
    assert.deepEqual(wrong.flat(), []);
  });

  await runner.check('the chapters of a draft, a book beside it and the type can be used in a low window', async () => {
    const wrong = await Promise.all(pages.slice(1).map(async (p, i) => {
      const found = []; await go(p, DRAFT);
      for (const [word, shown] of [['Contents', '.desk-panel:not([hidden]) .pp-end'], ['Beside', '.beside-book'], ['Type', '.type-line:not([hidden]) .dial']]) {
        await p.locator('.read-foot').getByRole('button', { name: word, exact: true }).click(); await p.waitForSelector(shown); await still(p);
        const foot = await p.evaluate(() => {
          const l = document.querySelector('.desk-panel:not([hidden]) .pp-list');
          if (!l) return true;
          const b = l.getBoundingClientRect(), d = l.closest('.desk-panel'), dr = d.getBoundingClientRect(), f = document.querySelector('.read-foot').getBoundingClientRect();
          const clips = /auto|scroll|hidden|clip/.test(getComputedStyle(d).overflowY);
          return (clips ? Math.min(b.bottom, dr.bottom) : b.bottom) <= f.top + 1;
        });
        if (!foot) found.push(`${SIZES[i + 1].join('×')} ${word}: Contents list lies on the foot`);
        for (const w of await outOfReach(p)) if (!/^“(Plan”|Next chapter:|Previous chapter:)/.test(w) || !w.includes(' lies under ')) found.push(`${SIZES[i + 1].join('×')} ${word}: ${w}`); // Plan and chapter links stand in the page itself, and what is opened lies over the page
        await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForFunction((s) => !document.querySelector(s)?.checkVisibility(), shown);
      }
      return found;
    }));
    assert.deepEqual(wrong.flat(), []);
  });

  await runner.check('in a very narrow window Notes opens at its top, and what you look for stands above the page', async () => {
    const p = pages[2]; await go(p, 'human-memory/n/Reading%2FClassical%20Dialogues.md');
    const where = () => p.evaluate(() => { const top = (s) => document.querySelector(s).getBoundingClientRect().top; return { at: document.querySelector('.nts').scrollTop, leaf: top('.nt-leaf'), list: top('.nc-list') }; });
    let w = await where(); assert.equal(w.at, 0); assert.ok(w.leaf < w.list, JSON.stringify(w));
    await p.fill('.nc-find', 'fog'); await p.waitForSelector('.nc-hit, .nc-list .nc-note'); w = await where(); assert.ok(w.list < w.leaf, JSON.stringify(w));
    await p.locator('.nc-list a', { hasText: 'Fog Signals' }).first().click(); await p.waitForFunction(() => /Fog/.test(document.querySelector('.nt-leaf .ns-title')?.value || document.querySelector('.nt-leaf .ns-title')?.textContent || '')); await still(p);
    w = await where(); assert.ok(w.at === 0 && w.leaf < 200 && w.leaf < w.list, `what you open stands under what was found: ${JSON.stringify(w)}`); await p.fill('.nc-find', '');
  });

  await runner.check('you see the name of a new chapter as you type it, in a low window too', async () => {
    const wrong = [];
    const look = async (p, size) => {
      await go(p, DRAFT); await p.locator('.read-foot').getByRole('button', { name: 'Contents', exact: true }).click(); await p.getByRole('button', { name: 'New chapter', exact: true }).click(); await p.keyboard.type('Ice'); await still(p);
      const sees = await p.evaluate(() => {
        const e = document.activeElement, r = e.getBoundingClientRect(), box = (q) => document.querySelector('.pp-toc ' + q).getBoundingClientRect(), card = box('.pp-card'), over = (o) => Math.min(card.bottom, o.bottom) - Math.max(card.top, o.top) > 3;
        return [e.value === 'Ice' && document.elementFromPoint(r.left + 20, r.bottom - 3) === e || 'the name is hidden', !over(box('.pp-end')) || 'the card lies on New chapter', !over(box('.pp-foot')) || 'the card lies on the foot'].filter((x) => x !== true);
      });
      if (sees.length) wrong.push(size.join('×') + ': ' + sees.join(', '));
      await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
    };
    for (const [i, p] of pages.entries()) await look(p, SIZES[i]);
    // Between the two ways of the drawer: the foot takes its second row only after the card is there.
    await pages[0].setViewportSize({ width: 700, height: 460 }); await look(pages[0], [700, 460]); await pages[0].setViewportSize({ width: SIZES[0][0], height: SIZES[0][1] });
    assert.deepEqual(wrong, []);
  });

  await runner.check('the details flap has the name of a book you have begun, and all of its buttons', async () => {
    const wrong = [];
    for (const [i, p] of pages.entries()) {
      await go(p, 'reader/t-leaves-of-grass-3'); await p.keyboard.press('PageDown'); await still(p); await go(p, 'library'); const leaves = p.locator('#book-w-leaves-of-grass'); if (await leaves.getAttribute('aria-selected') !== 'true') await leaves.click(); await p.waitForSelector('.lib-flap:not([hidden]) .lib-title'); await still(p); // its chapter has a long name
      const title = await p.evaluate(() => { const f = document.querySelector('.lib-flap'), fb = f.getBoundingClientRect(), r = document.querySelector('.lib-title').getBoundingClientRect(), a = document.querySelector('.lib-about').getBoundingClientRect(); return document.querySelector('.lib-title').textContent.includes('Leaves of Grass') && r.width > 40 && r.right <= fb.right + 2 && a.right <= innerWidth + 1 && f.scrollWidth <= f.clientWidth + 2; });
      if (!title) wrong.push(SIZES[i].join('×'));
    }
    assert.deepEqual(wrong, []);
  });

  await runner.check('it holds in the other themes, whose letters are wider', async () => {
    const wrong = [];
    for (const theme of ['proof', 'glossa', 'fairsheet']) { const p = await open([466, 426], theme); for (const to of ['library', `library/w-${WALDEN}/details`, 'human-memory', 'sources', 'settings/agents', DRAFT]) { await go(p, to); for (const w of await outOfReach(p)) wrong.push(`${theme} ${to}: ${w}`); } await p.context().close(); }
    assert.deepEqual(wrong, []);
  });
  await runner.check('every word of the foot is whole in the smallest window and with letters twice as large, with a page kept and an edit waiting', async () => {
    const wrong = [];
    await Promise.all(['proof', 'fairsheet', 'habitus'].map(async (theme, i) => {
      const READ = `reader/t-${WALDEN}-${3 + i}`;   // a chapter for each: what one window keeps, the others show at once
      const p = await open([350, 320], theme);
      const foot = async (what) => { await still(p); wrong.push(...await p.evaluate((what) => { const f = document.querySelector('.read-foot'), host = f.parentElement.getBoundingClientRect(); return [...f.querySelectorAll('button')].filter((b) => b.checkVisibility() && b.getBoundingClientRect().width).filter((b) => { const r = b.getBoundingClientRect(); return r.right > Math.min(innerWidth, host.right) + 1 || r.left < host.left - 1; }).map((b) => what + ': ' + b.textContent); }, what)); };
      await go(p, READ); await foot(`${theme} Reader`); await p.locator('.read-foot').getByRole('button', { name: 'Bookmark', exact: true }).click(); await foot(`${theme} Reader, a page kept`);
      await go(p, DRAFT); await foot(`${theme} Studio`);
      await p.setViewportSize({ width: 700, height: 640 }); await p.evaluate(() => { document.documentElement.style.fontSize = '200%'; dispatchEvent(new Event('resize')); }); await foot(`${theme} Studio at 200%`); await go(p, READ); await foot(`${theme} Reader at 200%`);
      await p.context().close();
    }));
    assert.deepEqual(wrong, []);
  });

  await runner.check('while a voice reads, the foot keeps its buttons and never cuts the page number', async () => {
    const wrong = [];
    for (const [i, theme] of ['mordant', 'proof', 'fairsheet'].entries()) {
      const p = await open([350, 320], theme), foot = p.locator('.read-foot'), button = (name) => foot.getByRole('button', { name, exact: true });
      const checkFoot = (what) => p.evaluate((what) => {
        const n = document.querySelector('.read-n'), place = document.querySelector('.read-place').getBoundingClientRect(), r = n.getBoundingClientRect(), bad = [];
        if (r.width && (r.left < place.left - 1 || r.right > place.right + 1)) bad.push(`${what}: ${n.textContent} is cut`);
        for (const b of document.querySelectorAll('.read-foot button')) { const x = b.getBoundingClientRect(); if (x.width && (x.left < 0 || x.right > innerWidth + 1)) bad.push(`${what}: ${b.textContent} is cut`); }
        return bad;
      }, what);
      const whole = async (what) => {
        await still(p);
        wrong.push(...await checkFoot(what));
      };
      await go(p, `reader/t-${WALDEN}-${6 + i}`); await whole(`${theme}, with a voice`); await button('Bookmark').click(); await whole(`${theme}, a page kept`);
      await p.evaluate(() => { window.__hold = true; });   // the voice stays at the page you kept
      await p.keyboard.press('l'); await button('Pause').waitFor(); wrong.push(...await checkFoot(`${theme}, listening at once`)); await whole(`${theme}, listening`);
      for (const name of ['Pause', 'Slower', 'Faster', 'Type']) if (!await button(name).isVisible()) wrong.push(`${theme}, listening: ${name} is not there`);
      await button('Pause').click(); await button('Bookmarked').waitFor(); await p.setViewportSize({ width: 700, height: 640 });
      await p.evaluate(() => { document.documentElement.style.fontSize = '200%'; dispatchEvent(new Event('resize')); }); await whole(`${theme}, letters twice as large`);
      await p.context().close();
    }
    assert.deepEqual(wrong, []);
  });

  await runner.check('the chapters and the notes in the drawer keep their height in the smallest window and with letters twice as large', async () => {
    const wrong = [];
    await Promise.all(['mordant', 'proof', 'fairsheet'].map(async (theme) => {
      const p = await open([350, 320], theme);
      const high = async (what, list) => { await still(p); const h = await p.evaluate((list) => { const l = document.querySelector(list), d = l.closest('.desk-panel'); d.scrollTop = d.scrollHeight; const r = l.getBoundingClientRect(), foot = d.querySelector('.pp-foot').getBoundingClientRect(), top = d.getBoundingClientRect().top; return Math.min(r.bottom, foot.top) - Math.max(r.top, top); }, list); if (h < 60) wrong.push(`${theme} ${what}: ${Math.round(h)}px of it`); };
      for (const size of ['', '200%']) {
        if (size) { await p.setViewportSize({ width: 700, height: 640 }); await p.evaluate((size) => { document.documentElement.style.fontSize = size; }, size); }
        await go(p, DRAFT); await p.locator('.read-foot').getByRole('button', { name: 'Contents', exact: true }).click(); await p.waitForSelector('.desk-panel .pp-end');
        await high('Chapters ' + size, '.desk-panel.pp-toc > .pp-list'); await p.locator('.desk-panel').getByRole('tab', { name: 'Notes', exact: true }).click(); await high('Notes ' + size, '.desk-panel .pp-notes-body');
        await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
      }
      await p.context().close();
    }));
    assert.deepEqual(wrong, []);
  });

  await runner.check('the notes beside a draft can be used in the drawer of a low window', async () => {
    const wrong = [];
    for (const i of [1, 4]) { const p = pages[i]; await go(p, DRAFT); await p.locator('.read-foot').getByRole('button', { name: 'Contents', exact: true }).click(); await p.locator('.desk-panel').getByRole('tab', { name: 'Notes', exact: true }).click(); await still(p); const high = await p.evaluate(() => document.querySelector('.pp-notes-pane').getBoundingClientRect().height); if (high < 100) wrong.push(`${SIZES[i].join('×')}: ${high}px`); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); }
    assert.deepEqual(wrong, []);
  });
  await runner.check('no page threw an error', () => assert.deepEqual(errors, []));
} finally {
  await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
