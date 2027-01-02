#!/usr/bin/env node
// Selvedge, looked at as it is drawn: blackletter only where it is large, one warp at a time, books in dyed silk or dashed outline, and your question in your own face.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, createSampleEpub, dressAll, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-selvedge-')), errors = [];
let srv = null, browser = null, context = null;
const open = async (hash, wait, first = () => {}) => { const p = await context.newPage(); await first(p); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=selvedge&light=day&nohint${hash}`, { timeout: 45000 }); await p.waitForSelector(wait); return p; };
/** Every name in blackletter that is smaller than it can be read at: under 26 px. */
const small = (p) => p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => { const s = getComputedStyle(e); return /Jacquard/.test(s.fontFamily) && parseFloat(s.fontSize) < 26 && e.getClientRects().length && [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()); }).map((e) => `${e.className || e.tagName}: ${e.textContent.trim()}`));
const seen = (p, at) => p.evaluate((at) => [...document.querySelectorAll(at)].filter((e) => getComputedStyle(e).visibility === 'visible').length, at);

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);

  await runner.check('a page with nothing on it has one warp, and the band at the left is not a second one', async () => {
    const p = await open('#days', '.nothing'); equal(await seen(p, '.sv-orn-warp'), 0, 'bands beside the warp'); equal(await p.evaluate(() => Math.round(document.querySelector('.nothing').getBoundingClientRect().left - document.getElementById('main').getBoundingClientRect().left)), 0, 'where the warp begins'); await p.close();
  });
  await runner.check('a book nobody knows stands as a dashed book outline, with readable titles and no small blackletter', async () => {
    const p = await open('#library/classics', '.st-book.unknown', (page) => page.route('**/api/starters', async (r) => { if (r.request().method() !== 'GET') return r.continue(); const was = await r.fetch(), got = await was.json(); for (const b of [...got.books, got.guide]) delete b?.pages; await r.fulfill({ response: was, json: got }); })), all = await p.evaluate(() => [...document.querySelectorAll('.st-book.unknown')].map((b) => ({ dashed: getComputedStyle(b).borderTopStyle === 'dashed', high: b.getBoundingClientRect().height, text: b.textContent.trim().length > 0 })));
    ok(all.length >= 10, `${all.length} outlines`); ok(all.every((x) => x.dashed && x.high > 80 && x.text), JSON.stringify(all)); equal(await small(p), [], 'small blackletter'); await p.close();
  });
  await runner.check('book titles, passages, and names in small letters are not in blackletter', async () => {
    const p = await open('#morning', '.page'); await dressAll(p); equal(await p.evaluate(() => {
      const box = document.body.appendChild(document.createElement('div')); box.className = 'mind';
      box.innerHTML = '<div class="gd-names"><button data-kind="work">On the Origin</button></div><h2 class="fi-group">Books</h2><h1 class="mn-day">Friday</h1><div class="pp-row part"><span class="pp-t">Thaw</span></div><h2 class="pp-book">October</h2><h2 class="lib-title">Moby-Dick</h2><div class="lib-passage"><strong>You are in the Reader now,</strong></div><div class="lib-ties"><span>Walden</span></div><h2 class="tb-open-title">What Was Left</h2><span class="src-when"><small>BC</small></span><div class="book"><h3 class="blk-h">Usher</h3></div>';
      const out = [...box.querySelectorAll('button, h1, h2, h3, .pp-t, small, strong, .lib-ties span')].filter((e) => /Jacquard/.test(getComputedStyle(e).fontFamily)).map((e) => e.className || e.textContent); box.remove(); return out;
    }), [], 'in blackletter'); await p.close();
  });
  await runner.check('what you asked stands under the answer in your face, not in capitals', async () => {
    const p = await open('#morning', '.page'); await dressAll(p); const [face, yours, capitals] = await p.evaluate(() => { const g = document.body.appendChild(document.createElement('div')); g.className = 'gloss mk-agent'; g.innerHTML = '<div class="gf label">Slowly, or on purpose?</div>'; const s = getComputedStyle(g.firstChild); const bare = (f) => f.replaceAll('"', ''); return [bare(s.fontFamily), bare(getComputedStyle(document.documentElement).getPropertyValue('--f-you').trim()), s.textTransform]; });
    equal([face, capitals], [yours, 'none'], 'the question'); await p.close();
  });
  await runner.check('Book page uses woven selvedge cloth, dashed running-stitch seams, and readable title', async () => {
    const { id } = (await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Loom of Dawn', author: 'Clara Fenwick' }), 'loom.epub')).work;
    const p = await open(`#library/${id}/details`, '.page.book-sheet .bs-title');
    const m = await p.evaluate(() => {
      const title = getComputedStyle(document.querySelector('.page.book-sheet .bs-title'));
      const act = document.querySelector('.page.book-sheet .bs-actions .primary');
      const actCss = act ? getComputedStyle(act) : null;
      return { blackletter: /Jacquard/.test(title.fontFamily), outline: actCss?.outlineStyle };
    });
    equal([m.blackletter, m.outline], [false, 'dashed'], 'readable title & stitched cloth ticket');
    await p.close();
  });
  equal([...new Set(errors)], [], 'errors on the pages');
} catch (err) { console.log('FAIL ' + (err?.stack || err)); process.exitCode = 1; } finally { await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (runner.finish()) process.exitCode = 1; }
