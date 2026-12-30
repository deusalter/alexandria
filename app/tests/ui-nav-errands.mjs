#!/usr/bin/env node
// Navigation errands mends (left bar, Proof dark 1920x1080 + Mordant & Legenda at 1280x800):
// 1. Folded Reader (facing pages & scrolled) and Studio writing keep Back/Forward (#rail-ways) and unfold (#rail-edge svg)
//    at the top-left corner while awake (pure paper while quiet/away; 1-click Back/Forward; top-left corner hover wake;
//    right-click history menu; no blind unseen click; hidden when unfolded or in top bar).
// 2. One word for one thing: Reader foot "Find", Reader rail "About", Studio foot "Beside" (not "Notes"), Sources foot "Bibliography".
// 3. Studio dashboard -> People / Days / Versions / Sources returns cleanly to the dashboard on x or Escape unless you jumped into the chapter.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as filled from '../scripts/look-full.mjs';
import { REPO_ROOT, authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const app = path.join(REPO_ROOT, 'app');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-nav-errands-'));
const WALDEN = 'walden-and-on-the-duty-of-civil-disobedience';
const MS = 'ms-the-pond-in-winter';
const errors = [];
let srv = null, browser = null;

async function moveAndClick(page, loc, steps = 6) {
  await loc.waitFor({ state: 'visible' });
  let b = null;
  for (let i = 0; i < 15 && !(b && b.width > 0 && b.height > 0); i++) {
    b = await loc.boundingBox().catch(() => null);
    if (!(b && b.width > 0 && b.height > 0)) await page.waitForTimeout(40);
  }
  assert.ok(b && b.width > 0 && b.height > 0, 'target must have a box');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps });
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

try {
  const seed = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: app, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr);
  await filled.files(dir, app);
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, hasTouch: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Folded Reader facing pages (Proof dark 1920): top-left corner wakes Back/Forward + unfold, 1-click Back works, pure paper when away', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=left&theme=proof&light=night#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf');

    // Unfolded Library keeps #rail-ways hidden
    assert.equal(await page.evaluate(() => document.getElementById('rail-ways').hidden), true, 'unfolded Library hides #rail-ways');

    // Open Walden in Reader and switch to facing pages
    await moveAndClick(page, page.locator(`#book-w-${WALDEN}`));
    await page.waitForSelector('.book .blk');
    await page.keyboard.press('p');
    await page.waitForSelector('.book.turned.spread');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away') && document.documentElement.dataset.railFolded === 'true');
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.getElementById('rail-ways')).opacity) === 0);

    // Pure paper when away: #rail-ways has opacity 0 and pointer-events none
    const awayState = await page.evaluate(() => {
      const rw = document.getElementById('rail-ways');
      const rcs = getComputedStyle(rw);
      return {
        rwHidden: rw.hidden,
        rwOpacity: parseFloat(rcs.opacity),
        rwPe: rcs.pointerEvents,
      };
    });
    assert.equal(awayState.rwHidden, false, '#rail-ways is mounted for folded Reader');
    assert.equal(awayState.rwOpacity, 0, '#rail-ways invisible while book-away');
    assert.equal(awayState.rwPe, 'none', '#rail-ways non-interactive while book-away');

    // Blind touch tap in top-left corner while away only wakes bars and does not navigate
    const beforeBlind = await page.evaluate(() => location.hash);
    await page.touchscreen.tap(58, 30);
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));
    assert.equal(await page.evaluate(() => location.hash), beforeBlind, 'unseen corner tap must not navigate');

    // Middle-page press hides and wakes corner controls alongside .read-foot without peeking #head
    await page.mouse.click(960, 540);
    await page.waitForFunction(() => document.body.classList.contains('book-away'));
    await page.mouse.click(960, 540);
    await page.waitForFunction(() => !document.body.classList.contains('book-away') && !document.documentElement.dataset.railPeek);

    // Move away, turn page to hide, then hover top-left corner -> wakes softly <=150ms
    await page.mouse.move(960, 540);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away'));
    await page.mouse.move(60, 32, { steps: 8 });
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));

    const awakeState = await page.evaluate(() => {
      const rw = document.getElementById('rail-ways');
      const ro = document.getElementById('rail-open');
      const rb = document.getElementById('rail-back');
      const rf = document.getElementById('rail-forward');
      const rbr = rb.getBoundingClientRect(), ror = ro.getBoundingClientRect();
      const dur = Math.max(...getComputedStyle(rw).transitionDuration.split(',').map((s) => parseFloat(s) * (s.includes('ms') ? 1 : 1000)));
      return {
        dur,
        hasSvg: Boolean(ro.querySelector('svg') && rb.querySelector('svg') && rf.querySelector('svg')),
        backDisabled: rb.disabled,
        backLabel: rb.getAttribute('aria-label'),
        clearOfUnfold: rbr.left >= ror.right - 1,
      };
    });
    assert.ok(awakeState.dur <= 150, `corner ways transition must be <=150ms (${awakeState.dur})`);
    assert.equal(awakeState.hasSvg, true, '#rail-open, #rail-back, and #rail-forward carry theme glyphs');
    assert.equal(awakeState.backDisabled, false, '#rail-back is enabled');
    assert.match(awakeState.backLabel, /^Back to Library/, `expected Back to Library label, got ${awakeState.backLabel}`);
    assert.equal(awakeState.clearOfUnfold, true, '#rail-back stands clear of #rail-open unfold glyph');

    // Right-click on #rail-back opens the history menu
    await page.locator('#rail-back').click({ button: 'right' });
    await page.waitForSelector('[role="menu"] [role="menuitem"]');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="menu"]', { state: 'detached' });

    // One click on #rail-back returns straight to Library without unfolding the rail
    await moveAndClick(page, page.locator('#rail-back'));
    await page.waitForSelector('.page.library .shelf');
    assert.equal(await page.evaluate(() => location.hash), '#library');

    // Forward returns to Reader; moving pointer out onto the page lets the peeking bar withdraw cleanly
    await moveAndClick(page, page.locator('#forward'));
    await page.waitForSelector('.book.turned.spread');
    await page.mouse.move(960, 540, { steps: 4 });
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek);
  });

  await runner.check('One word for one thing: Reader foot Find & rail About, Studio foot Beside (not Notes), Sources foot Bibliography', async () => {
    // Reader foot says Find (not Search) and opens in-book Find; Reader rail says About (not Details)
    await page.mouse.move(60, 32, { steps: 6 });
    await page.waitForFunction(() => !document.body.classList.contains('book-away')
      && parseFloat(getComputedStyle(document.querySelector('.reading-host:not(.desk-host) > .read-foot')).opacity) >= 0.9);
    const readerLabels = await page.evaluate(() => [...document.querySelectorAll('.reading-host:not(.desk-host) > .read-foot button')].filter(b => !b.hidden).map(b => b.textContent.trim()));
    assert.ok(readerLabels.includes('Find'), `Reader foot must say Find: ${readerLabels.join(', ')}`);
    assert.equal(readerLabels.includes('Search'), false, `Reader foot must not say Search: ${readerLabels.join(', ')}`);
    await moveAndClick(page, page.locator('.reading-host:not(.desk-host) > .read-foot button', { hasText: 'Find' }));
    await page.waitForSelector('.page-panel:not([hidden]) .pp-find');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.page-panel', { state: 'hidden' });

    // Open Reader rail and check About link
    await page.locator('#rail-edge').click({ force: true });
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true');
    const railLinks = await page.evaluate(() => [...document.querySelectorAll('#rail-here .rh-link')].map(a => a.textContent.trim()));
    assert.ok(railLinks.includes('About'), `Reader rail must say About: ${railLinks.join(', ')}`);
    assert.equal(railLinks.includes('Details'), false, `Reader rail must not say Details: ${railLinks.join(', ')}`);

    // Studio writing: foot has no duplicate Notes button and folded corner Back returns in 1 click
    await moveAndClick(page, page.locator('#places .rail-resume[data-resume="studio"]'));
    await page.waitForSelector('.writing-page .cm-content');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    const studioFoot = await page.evaluate(() => [...document.querySelectorAll('.desk-host > .read-foot button')].filter(b => !b.hidden).map(b => b.textContent.trim()));
    assert.ok(studioFoot.includes('Beside'), `Studio foot must say Beside: ${studioFoot.join(', ')}`);
    assert.equal(studioFoot.includes('Notes'), false, `Studio foot must not say Notes: ${studioFoot.join(', ')}`);
    await moveAndClick(page, page.locator('.desk-host > .read-foot button', { hasText: 'Beside' }));
    await page.waitForSelector('.desk-beside:not([hidden])');
    await moveAndClick(page, page.locator('.desk-beside .beside-shut'));
    await page.waitForSelector('.desk-beside[hidden]', { state: 'attached' });

    // Folded Studio corner Back works in 1 click
    await page.mouse.move(60, 32, { steps: 6 });
    assert.equal(await page.evaluate(() => document.getElementById('rail-ways').hidden), false, 'folded Studio shows #rail-ways');
    await moveAndClick(page, page.locator('#rail-back'));
    await page.waitForSelector('.book .blk');

    // Sources page: foot says Bibliography (not Export) alongside Studio's Export in left rail
    await page.evaluate(() => AX.go('#sources'));
    await page.waitForSelector('.page.sources .pp-find');
    const srcBtns = await page.evaluate(() => [...document.querySelectorAll('.src-side .pp-foot button')].map(b => b.textContent.trim()));
    assert.ok(srcBtns.includes('Bibliography'), `Sources foot must say Bibliography: ${srcBtns.join(', ')}`);
    assert.equal(srcBtns.includes('Export'), false, `Sources foot must not say Export: ${srcBtns.join(', ')}`);
  });

  await runner.check('Studio dashboard -> People / Days / Versions / Sources returns cleanly to dashboard on Escape or x', async () => {
    const waitStudioHome = async () => {
      await page.waitForSelector('.page.studio-table .tb-write-btn');
      await page.waitForFunction(() => location.hash.endsWith('/home') && !document.documentElement.dataset.railFolded);
      await page.waitForSelector('#rail-here .rh-tools-grid button', { state: 'visible' });
    };
    await page.evaluate((id) => AX.go(`#studio/${id}/home`), MS);
    await waitStudioHome();

    // 1. People via left rail -> Escape returns straight to dashboard with rail docked
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'People' }));
    await page.waitForSelector('.people-page:not([hidden])');
    await page.keyboard.press('Escape');
    await waitStudioHome();

    // 2. Days via left rail -> Escape returns straight to dashboard
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'Days' }));
    await page.waitForSelector('.desk-days:not([hidden])');
    await page.keyboard.press('Escape');
    await waitStudioHome();

    // 3. Versions via left rail -> Escape returns straight to dashboard
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'Versions' }));
    await page.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    await page.keyboard.press('Escape');
    await waitStudioHome();

    // 4. People from dashboard, then clicking into the editor stays in the chapter on close
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'People' }));
    await page.waitForSelector('.people-page:not([hidden])');
    await page.evaluate(() => document.querySelector('.writing-page .cm-content')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.people-page', { state: 'hidden' });
    await page.waitForTimeout(150);
    assert.ok(await page.evaluate(() => Boolean(document.querySelector('.writing-page .cm-content')) && !location.hash.endsWith('/home')), 'closing People after interacting with editor keeps you in chapter');
  });

  await runner.check('Corner controls stay clear of text across Mordant day, Proof night, and Legenda night at 1280x800 and 1920x1080', async () => {
    for (const [theme, light, w, h] of [
      ['mordant', 'day', 1280, 800],
      ['proof', 'night', 1920, 1080],
      ['legenda', 'night', 1280, 800],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate(({ t, l }) => { AX.userSetTheme(t, { quiet: true }); document.documentElement.dataset.light = l; }, { t: theme, l: light });
      await page.evaluate((id) => AX.go(`#reader/t-${id}-2`), WALDEN);
      await page.waitForSelector('.book.turned.spread .blk');
      await page.mouse.move(60, 32, { steps: 4 });
      await page.waitForFunction(() => !document.body.classList.contains('book-away'));
      const geo = await page.evaluate(() => {
        const ro = document.getElementById('rail-open').getBoundingClientRect();
        const rw = document.getElementById('rail-ways').getBoundingClientRect();
        const blk = document.querySelector('.book .blk').getBoundingClientRect();
        return {
          inView: ro.left >= 0 && ro.top >= 0 && rw.left >= 0 && rw.top >= 0,
          clearOfText: rw.bottom <= blk.top + 4 || rw.right <= blk.left + 4,
        };
      });
      assert.equal(geo.inView, true, `${theme} ${light} ${w}x${h}: corner controls in view`);
      assert.equal(geo.clearOfText, true, `${theme} ${light} ${w}x${h}: corner controls clear of book text`);
    }
    // Top-bar mode hides #rail-ways completely
    await page.evaluate(() => { AX.go('#settings/look'); });
    await page.waitForSelector('.choice[aria-label="Navigation"]');
    await page.locator('.choice[aria-label="Navigation"] button:has-text("Top")').click();
    await page.waitForFunction(() => !document.documentElement.dataset.nav);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('rail-ways')).display), 'none', 'top bar hides #rail-ways');
    // Switch back to Left bar for the side-panel overlap check
    await page.locator('.choice[aria-label="Navigation"] button:has-text("Left")').click();
    await page.waitForFunction(() => document.documentElement.dataset.nav === 'left');
  });

  await runner.check('Folded corner buttons hide while Reader or Studio side panels are open so Find box clicks never trigger Back', async () => {
    for (const [theme, light, w, h] of [
      ['mordant', 'day', 1280, 800],
      ['proof', 'night', 1920, 1080],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate(({ t, l }) => { AX.userSetTheme(t, { quiet: true }); document.documentElement.dataset.light = l; }, { t: theme, l: light });

      // Reader: visit chapter 1 then chapter 2 so Back is enabled
      await page.evaluate((id) => AX.go(`#reader/t-${id}-1`), WALDEN);
      await page.waitForSelector('.book .blk');
      await page.evaluate((id) => AX.go(`#reader/t-${id}-2`), WALDEN);
      await page.waitForSelector('.book .blk');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      const ch2Hash = await page.evaluate(() => location.hash);

      // Open Reader Find via foot button
      await page.mouse.move(Math.round(w / 2), h - 18, { steps: 4 });
      await page.waitForFunction(() => !document.body.classList.contains('book-away')
        && parseFloat(getComputedStyle(document.querySelector('.reading-host:not(.desk-host) > .read-foot')).opacity) >= 0.9);
      await moveAndClick(page, page.locator('.reading-host:not(.desk-host) > .read-foot button', { hasText: 'Find' }));
      await page.waitForSelector('.reading-host > .page-panel:not([hidden]) .pp-find');
      await page.waitForFunction(() => {
        const panel = document.querySelector('.reading-host > .page-panel:not([hidden])');
        return panel && getComputedStyle(panel).transform === 'none';
      });

      // #rail-ways and #rail-edge svg must be hidden; clicking near the start of Find focuses the input and does not go Back
      const readerPanelState = await page.evaluate(() => {
        const input = document.querySelector('.reading-host > .page-panel:not([hidden]) .pp-find');
        const r = input.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + 8, r.top + r.height / 2);
        return {
          rwDisplay: getComputedStyle(document.getElementById('rail-ways')).display,
          edgeSvgDisplay: getComputedStyle(document.querySelector('#rail-edge svg')).display,
          hitIsInput: hit === input,
          hitDesc: hit ? `${hit.tagName}#${hit.id}.${hit.className}` : 'null',
          rect: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
          clickX: r.left + 8,
          clickY: r.top + r.height / 2,
        };
      });
      assert.equal(readerPanelState.rwDisplay, 'none', `${theme} ${w}x${h} Reader Find: #rail-ways must be hidden`);
      assert.equal(readerPanelState.edgeSvgDisplay, 'none', `${theme} ${w}x${h} Reader Find: #rail-edge svg must be hidden`);
      assert.equal(readerPanelState.hitIsInput, true, `${theme} ${w}x${h} Reader Find: start of Find box must be clickable (hit ${readerPanelState.hitDesc} at ${JSON.stringify(readerPanelState.rect)})`);
      await page.locator('.reading-host > .page-panel:not([hidden]) .pp-find').fill('');
      await page.evaluate(() => document.activeElement?.blur());
      await page.mouse.move(readerPanelState.clickX, readerPanelState.clickY, { steps: 4 });
      await page.mouse.click(readerPanelState.clickX, readerPanelState.clickY);
      await page.keyboard.type('pond');
      assert.equal(await page.evaluate(() => location.hash), ch2Hash, `${theme} ${w}x${h} Reader Find click must not navigate Back`);
      assert.equal(await page.locator('.reading-host > .page-panel:not([hidden]) .pp-find').inputValue(), 'pond');
      await page.locator('.reading-host > .page-panel:not([hidden]) .pp-find').fill('');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.reading-host > .page-panel', { state: 'hidden' });
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.getElementById('rail-ways')).display), 'none', `${theme} ${w}x${h}: #rail-ways returns after Reader Find closes`);

      // Reader Contents also hides #rail-ways and leaves its Find box clickable
      await moveAndClick(page, page.locator('.reading-host:not(.desk-host) > .read-foot button', { hasText: 'Contents' }));
      await page.waitForSelector('.reading-host > .page-panel:not([hidden]) .pp-find');
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.reading-host > .page-panel:not([hidden])')).transform === 'none');
      assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('rail-ways')).display), 'none', `${theme} ${w}x${h} Reader Contents: #rail-ways must be hidden`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.reading-host > .page-panel', { state: 'hidden' });

      // Studio chapter: navigate from Reader so Back is enabled, then open Find, Contents, Versions, Sources
      await page.evaluate((id) => AX.go(`#studio/${id}/01`), MS);
      await page.waitForSelector('.writing-page .cm-content');
      await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      const studioHash = await page.evaluate(() => location.hash);

      await moveAndClick(page, page.locator('.desk-host > .read-foot button', { hasText: 'Find' }));
      await page.waitForSelector('.desk-panel[aria-label="Find"]:not([hidden]) .pp-find');
      await page.waitForFunction(() => {
        const panel = document.querySelector('.desk-panel[aria-label="Find"]:not([hidden])');
        return panel && getComputedStyle(panel).transform === 'none';
      });
      const studioFindState = await page.evaluate(() => {
        const input = document.querySelector('.desk-panel[aria-label="Find"]:not([hidden]) .pp-find');
        const r = input.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + 8, r.top + r.height / 2);
        return {
          rwDisplay: getComputedStyle(document.getElementById('rail-ways')).display,
          hitIsInput: hit === input,
          hitDesc: hit ? `${hit.tagName}#${hit.id}.${hit.className}` : 'null',
          clickX: r.left + 8,
          clickY: r.top + r.height / 2,
        };
      });
      assert.equal(studioFindState.rwDisplay, 'none', `${theme} ${w}x${h} Studio Find: #rail-ways must be hidden`);
      assert.equal(studioFindState.hitIsInput, true, `${theme} ${w}x${h} Studio Find: start of Find box must be clickable (hit ${studioFindState.hitDesc})`);
      await page.locator('.desk-panel[aria-label="Find"]:not([hidden]) .pp-find').first().fill('');
      await page.evaluate(() => document.activeElement?.blur());
      await page.mouse.move(studioFindState.clickX, studioFindState.clickY, { steps: 4 });
      await page.mouse.click(studioFindState.clickX, studioFindState.clickY);
      await page.keyboard.type('ice');
      assert.equal(await page.evaluate(() => location.hash), studioHash, `${theme} ${w}x${h} Studio Find click must not navigate Back`);
      assert.equal(await page.locator('.desk-panel[aria-label="Find"]:not([hidden]) .pp-find').first().inputValue(), 'ice');
      await page.locator('.desk-panel[aria-label="Find"]:not([hidden]) .pp-find').first().fill('');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.desk-panel[aria-label="Find"]', { state: 'hidden' });
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.getElementById('rail-ways')).display), 'none', `${theme} ${w}x${h}: #rail-ways returns after Studio Find closes`);

      // Studio Contents, Versions, and Sources also hide #rail-ways while open
      for (const [key, label] of [['Alt+c', 'Contents'], ['Alt+v', 'Versions'], ['Alt+s', 'Sources']]) {
        await page.keyboard.press(key);
        await page.waitForSelector(`.desk-panel[aria-label="${label}"]:not([hidden])`);
        assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('rail-ways')).display), 'none', `${theme} ${w}x${h} Studio ${label}: #rail-ways must be hidden`);
        await page.keyboard.press('Escape');
        await page.waitForSelector(`.desk-panel[aria-label="${label}"]`, { state: 'hidden' });
      }
    }
  });

  await runner.check('zero uncaught page errors', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
