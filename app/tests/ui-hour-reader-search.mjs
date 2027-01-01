#!/usr/bin/env node
// Mouse-only checks for Reader narrow signs, Search opening notes, Back-to label, Reader foot "Find", and Search preview soft line ending:
// B. In a narrow page (scrolled or turned), a margin note and an agent answer show their sign beside the words;
//    led to a note from Search, the note is open.
// E. "Back to where you were" is whole at 1920, shortens to "Back to p. <n>" when tight, and disappears once you
//    have left the book or read on for some pages.
// F. The Reader's foot says "Find" (not "Search").
// G. The preview in Search (.fi-see) keeps opaque paper and ends softly on a whole line with no sliced bottom glyphs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO_ROOT, MOCK_AGENTS, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const SHOT_DIR = process.env.SHOT_DIR || '';
const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-hour-reader-'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const CH2 = `t-${WALDEN}-2`;
const NOTE_TEXT = 'Lantern datum memo for winter chapter';
const errors = [];
let srv = null, browser = null;

const PROFILES = [
  { name: 'Mordant day 1280x800', theme: 'mordant', light: 'day', width: 1280, height: 800 },
  { name: 'Proof night 1920x1080', theme: 'proof', light: 'night', width: 1920, height: 1080 },
];

async function moveClick(page, locator) {
  await locator.waitFor({ state: 'visible', timeout: 10000 });
  let box = await locator.boundingBox();
  if (!box || box.width <= 0 || box.height <= 0) {
    await page.waitForTimeout(80);
    box = await locator.boundingBox();
  }
  assert.ok(box && box.width > 0 && box.height > 0, 'expected visible bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });

  // Seed one saved margin note and one saved agent answer on Economy's long 2nd paragraph.
  const chRes = await fetch(`${srv.baseUrl}/api/texts/${CH2}`, { headers: srv.headers });
  assert.equal(chRes.status, 200);
  const chData = await chRes.json();
  const para2 = chData.blocks.find((b) => b.kind === 'p' && b.text && b.text.length > 600);
  assert.ok(para2, 'expected a long paragraph in Walden Economy');
  const qStart = para2.text.indexOf('I should not obtrude');
  const qText = para2.text.slice(qStart, qStart + 68);
  const annRes = await fetch(`${srv.baseUrl}/api/annotations`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      textId: CH2,
      block: para2.id,
      start: qStart,
      end: qStart + qText.length,
      quote: qText,
      kind: 'note',
      note: NOTE_TEXT,
    }),
  });
  assert.equal(annRes.status, 201);

  fs.mkdirSync(path.join(dir, 'summons'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'summons', 's-walden-narrow.json'), JSON.stringify({
    id: 's-walden-narrow',
    agent: 'claude',
    date: '2026-12-28',
    prompt: 'What does Thoreau mean by impertinent here?',
    response: 'He uses impertinent in its older sense of beside the point rather than rude.',
    anchor: { workId: `w-${WALDEN}`, textId: CH2, block: para2.id, quote: 'impertinent' },
  }));

  // Reload server index by hitting health or restarting? Fetch archive index refresh via API if needed.
  const freshRes = await fetch(`${srv.baseUrl}/api/archive/refresh`, { method: 'POST', headers: srv.headers }).catch(() => null);
  if (!freshRes || !freshRes.ok) {
    await srv.stop();
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  }

  browser = await launchBrowser();

  for (const prof of PROFILES) {
    const ctx = await browser.newContext({ viewport: { width: prof.width, height: prof.height } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => errors.push(`[${prof.name}] ${e.message}`));
    await page.route('**/api/agents', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(MOCK_AGENTS),
    }));

    const url = (hash) => `${srv.baseUrl}/ui/index.html?nohint&nopharos=1&nav=left&theme=${prof.theme}&light=${prof.light}${hash}`;

    await runner.check(`[${prof.name}] F & G: Reader foot says "Find" (not "Search") and Search preview ends softly on a whole line`, async () => {
      await page.goto(url(`#reader/${CH2}`), { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');

      // F: Reader foot uses "Find", never "Search"
      const footBtns = await page.evaluate(() => [...document.querySelectorAll('.reading-host > .read-foot .acts button')].map((b) => b.textContent.trim()));
      assert.ok(footBtns.includes('Find'), `Reader foot must include "Find": ${JSON.stringify(footBtns)}`);
      assert.ok(!footBtns.includes('Search'), `Reader foot must not include "Search": ${JSON.stringify(footBtns)}`);
      await moveClick(page, page.locator('.reading-host > .read-foot button:text-is("Find")'));
      await page.waitForSelector('.page-panel:not([hidden]) .pp-find');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.page-panel', { state: 'hidden' });

      // G: Search sheet preview (.fi-see) keeps opaque paper and ends on a whole line softly
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder:not([hidden]) input');
      await page.locator('#finder input').fill(NOTE_TEXT);
      await page.waitForFunction((txt) => document.querySelector('#finder .fi-see')?.textContent?.includes(txt), NOTE_TEXT);
      await page.waitForTimeout(120);

      const preview = await page.evaluate(() => {
        const see = document.querySelector('#finder .fi-see');
        const veil = see?.querySelector('.fi-see-veil');
        const cs = see ? getComputedStyle(see) : null;
        const box = see?.getBoundingClientRect();
        const canScroll = see ? see.scrollHeight - see.scrollTop - see.clientHeight > 4 : false;
        const veilR = veil ? veil.getBoundingClientRect() : null;
        const solidPct = parseFloat(see?.style.getPropertyValue('--fi-veil-solid') || '100');
        const solidTop = veilR ? veilR.top + veilR.height * (solidPct / 100) : box?.bottom || 0;
        // Check that no text line in .fi-see is sliced by the bottom border above the solid part of the veil.
        const sliced = [];
        if (see && box && canScroll) {
          const range = document.createRange();
          const walker = document.createTreeWalker(see, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = walker.nextNode())) {
            if (!n.nodeValue?.trim() || n.parentElement?.closest('header, .fi-see-veil, .fi-whole')) continue;
            range.selectNodeContents(n);
            for (const r of range.getClientRects()) {
              if (r.height < 4 || r.width < 1) continue;
              if (r.top < solidTop - 1 && r.bottom > box.bottom - 1) {
                sliced.push({ top: Math.round(r.top), bottom: Math.round(r.bottom), solidTop: Math.round(solidTop), boxBottom: Math.round(box.bottom) });
              }
            }
          }
        }
        return {
          canScroll,
          hasMask: cs ? cs.maskImage !== 'none' : true,
          veilVisible: Boolean(veil && getComputedStyle(veil).display !== 'none' && veilR && veilR.height >= 20),
          sliced,
        };
      });
      assert.equal(preview.hasMask, false, `.fi-see must not use mask-image that makes its paper transparent: ${JSON.stringify(preview)}`);
      if (preview.canScroll) {
        assert.equal(preview.veilVisible, true, `scrollable .fi-see must show soft bottom veil: ${JSON.stringify(preview)}`);
        assert.deepEqual(preview.sliced, [], `no text line may be sliced at the bottom edge of .fi-see: ${JSON.stringify(preview)}`);
      }
      if (SHOT_DIR) {
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(SHOT_DIR, `${prof.theme}-${prof.width}-search.png`) });
      }
      await page.keyboard.press('Escape');
      await page.waitForSelector('#finder', { state: 'hidden' });
    });

    await runner.check(`[${prof.name}] B: Narrow page shows signs beside note & agent answer, and Search opens the note`, async () => {
      // Test narrow scrolled page at chapter start (960x800 guarantees scrolled .book.narrow)
      await page.setViewportSize({ width: 960, height: 800 });
      await page.goto(url(`#reader/${CH2}?from=start`), { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');
      if (await page.locator('.book.turned').count()) await page.keyboard.press('p');
      await page.waitForSelector('.book.scrolled.narrow .blk');
      await page.waitForFunction(() => Boolean(document.querySelector('.book.narrow :is(mark.hl, .mark-sign)[data-no]')));
      await page.evaluate(() => {
        document.querySelector('.book.narrow mark.hl')?.scrollIntoView({ block: 'center' });
      });
      await page.waitForTimeout(120);

      const narrowSigns = await page.evaluate(() => {
        const markSign = document.querySelector('.book.narrow :is(mark.hl, .mark-sign)[data-no]');
        const gloss = document.querySelector('.book.narrow .margin.left .gloss');
        const glossBtn = gloss?.querySelector('.gloss-toggle');
        const gr = glossBtn?.getBoundingClientRect();
        const col = document.querySelector('.book.narrow .column')?.getBoundingClientRect();
        return {
          markNo: markSign?.dataset.no || '',
          glossHidden: gloss?.hidden ?? null,
          glossRect: gr ? { l: Math.round(gr.left), r: Math.round(gr.right), w: Math.round(gr.width), h: Math.round(gr.height) } : null,
          glossVis: glossBtn ? getComputedStyle(glossBtn).visibility : null,
          glossVisible: Boolean(glossBtn && gr && gr.width >= 16 && gr.height >= 16 && getComputedStyle(glossBtn).visibility !== 'hidden'),
          glossClearsCol: Boolean(gr && gr.width > 0 && col && gr.right <= col.left + 2),
        };
      });
      assert.ok(narrowSigns.markNo.length > 0, `narrow scrolled note must show its sign beside the words: ${JSON.stringify(narrowSigns)}`);
      assert.equal(narrowSigns.glossVisible, true, `narrow scrolled agent answer must show its sign beside the words: ${JSON.stringify(narrowSigns)}`);
      assert.equal(narrowSigns.glossClearsCol, true, `agent answer sign must sit cleanly in the left gutter: ${JSON.stringify(narrowSigns)}`);
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, `${prof.theme}-${prof.width}-narrow-signs.png`) });

      // Clicking the highlighted sentence's first line on narrow scrolled page opens the note leaf right beside the words
      const markPt = await page.evaluate(() => {
        const m = document.querySelector('.book.narrow mark.hl');
        const r = m?.getClientRects?.()[0];
        return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
      });
      assert.ok(markPt, 'expected visible rect for mark.hl');
      await page.mouse.move(markPt.x, markPt.y, { steps: 6 });
      await page.mouse.click(markPt.x, markPt.y);
      await page.waitForSelector('.reference-leaf:not([hidden]) .nt');
      assert.ok((await page.locator('.reference-leaf .nt').innerText()).includes(NOTE_TEXT));
      await page.keyboard.press('Escape');
      await page.waitForSelector('.reference-leaf', { state: 'hidden' });

      // Navigate away to Library, then find the note in Search and click it by mouse -> note opens immediately in .reference-leaf!
      await page.goto(url('#library'), { waitUntil: 'load' });
      await page.waitForSelector('.page.library');
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#finder:not([hidden]) input');
      await page.locator('#finder input').fill(NOTE_TEXT);
      await page.waitForFunction((txt) => document.querySelector('#finder .fi-hit[aria-selected=true]')?.textContent?.includes(txt) && Boolean(document.querySelector('#finder .fi-see button.primary')), 'Lantern datum');
      await moveClick(page, page.locator('#finder .fi-hit[aria-selected=true]').first());
      await page.waitForSelector('.reference-leaf:not([hidden]) .nt');
      assert.ok((await page.locator('.reference-leaf .nt').innerText()).includes(NOTE_TEXT), 'arriving from Search on narrow page must open the note');
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, `${prof.theme}-${prof.width}-search-open-note.png`) });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.reference-leaf', { state: 'hidden' });

      // Restore profile viewport
      await page.setViewportSize({ width: prof.width, height: prof.height });
    });

    await runner.check(`[${prof.name}] E: "Back to where you were" is whole at 1920, shortens to "Back to p. <n>" when tight, and clears after reading on or leaving`, async () => {
      await page.setViewportSize({ width: prof.width, height: prof.height });
      await page.goto(url(`#reader/${CH2}`), { waitUntil: 'load' });
      await page.waitForSelector('.book .blk');

      // Jump far down in the same chapter via ?at= so "Back to where you were" appears
      const farBlock = await page.evaluate(() => {
        const blks = [...document.querySelectorAll('.book .blk[data-block]')];
        return blks[Math.min(blks.length - 1, 24)]?.dataset.block || null;
      });
      assert.ok(farBlock, 'expected a distant block in Economy');
      await page.evaluate((id) => { window.AX.go(`#reader/${id.split(':')[0]}?at=${id}`); }, farBlock);
      await page.waitForSelector('.reading-host > .read-foot .way-back');

      if (prof.width >= 1920) {
        if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, `${prof.theme}-${prof.width}-wayback-full.png`) });
        const wb1920 = await page.evaluate(() => {
          const wb = document.querySelector('.reading-host > .read-foot .way-back');
          return { text: wb?.textContent?.trim(), overflow: wb ? wb.scrollWidth > wb.clientWidth + 1 : true };
        });
        assert.equal(wb1920.text, 'Back to where you were', `1920 must show full label: ${JSON.stringify(wb1920)}`);
        assert.equal(wb1920.overflow, false, `1920 must never truncate "Back to where you were": ${JSON.stringify(wb1920)}`);
      }

      // Narrow the window until the foot has little room -> switches cleanly to "Back to p. <n>"
      let compactInfo = null;
      for (const w of [820, 740, 660, 580, 500, 460, 420]) {
        await page.setViewportSize({ width: w, height: 800 });
        await page.waitForTimeout(160);
        compactInfo = await page.evaluate(() => {
          const wb = document.querySelector('.reading-host > .read-foot .way-back');
          const foot = document.querySelector('.reading-host > .read-foot');
          return {
            w: window.innerWidth,
            text: wb?.textContent?.trim() || '',
            short: wb?.dataset?.short || '',
            cls: foot?.className || '',
            vis: wb ? getComputedStyle(wb).display !== 'none' : false,
          };
        });
        if (/^Back to p\.\s+\d+/.test(compactInfo.text)) break;
      }
      if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, `${prof.theme}-${prof.width}-wayback-short.png`) });
      assert.match(compactInfo?.text || '', /^Back to p\.\s+\d+/, `tight foot must use short page label: ${JSON.stringify(compactInfo)}`);

      // Restore width and jump to another chapter via Contents (left bar or panel), then leave the book to Graph and return -> .way-back must be GONE!
      await page.setViewportSize({ width: prof.width, height: prof.height });
      await page.waitForTimeout(160);
      const jumpViaContents = async (titleRe, label) => {
        await moveClick(page, page.locator('.reading-host > .read-foot button:text-is("Contents")'));
        await page.waitForFunction(() => {
          const p = document.querySelector('.page-panel:not([hidden])');
          if (p && p.querySelector('.pp-row.chapter')) {
            const r = p.getBoundingClientRect();
            return r.left >= -1 && r.width > 100;
          }
          const h = document.getElementById('head')?.getBoundingClientRect();
          return Boolean(h && h.left >= -1 && document.querySelector('#rail-here .rh-ch'));
        }, null, { timeout: 10000 }).catch(async (e) => {
          throw new Error(`${label}: Contents did not open: ${e.message}`);
        });
        const usePanel = (await page.locator('.page-panel:not([hidden]) .pp-row.chapter').count()) > 0;
        const row = (usePanel ? page.locator('.page-panel:not([hidden]) .pp-row.chapter') : page.locator('#rail-here .rh-ch')).filter({ hasText: titleRe }).first();
        await row.scrollIntoViewIfNeeded();
        await page.waitForTimeout(120);
        await moveClick(page, row);
      };
      await jumpViaContents(/Where I Lived/, 'jump to ch3');
      await page.waitForFunction((ch2) => window.AX?.state?.page?.id && window.AX.state.page.id !== ch2, CH2, { timeout: 10000 }).catch(async (e) => {
        throw new Error(`jump to ch3 did not change chapter (at ${await page.evaluate(() => window.AX?.state?.page?.id)}): ${e.message}`);
      });
      await page.waitForSelector('.reading-host > .read-foot .way-back');
      await page.evaluate(() => window.AX.go('#graph'));
      await page.waitForSelector('.page.graph');
      await page.evaluate(() => window.AX.go('#reader'));
      await page.waitForSelector('.book .blk');
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.reading-host > .read-foot .way-back').count(), 0, 'leaving the book after a jump must clear .way-back');

      // Jump via Contents again and read on for several pages -> .way-back must disappear!
      await jumpViaContents(/Economy/i, 'jump back to ch2');
      await page.waitForFunction((ch2) => window.AX?.state?.page?.id === ch2, CH2, { timeout: 10000 }).catch(async (e) => {
        throw new Error(`jump back to ch2 did not land on ${CH2} (at ${await page.evaluate(() => window.AX?.state?.page?.id)}): ${e.message}`);
      });
      await page.waitForSelector('.reading-host > .read-foot .way-back');
      await page.mouse.move(Math.round(prof.width / 2), Math.round(prof.height / 2), { steps: 4 });
      for (let i = 0; i < 16 && (await page.locator('.reading-host > .read-foot .way-back').count()) > 0; i++) {
        await page.mouse.wheel(0, 750);
        await page.waitForTimeout(120);
      }
      assert.equal(await page.locator('.reading-host > .read-foot .way-back').count(), 0, 'reading on for a few pages must clear .way-back');
    });

    await ctx.close();
  }

  await runner.check('zero uncaught page errors', () => {
    assert.deepEqual(errors, []);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop?.().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
}

if (runner.finish()) process.exit(1);
