#!/usr/bin/env node
// Navigation errands mends (left bar, Proof dark 1920x1080 + Mordant & Legenda at 1280x800):
// 1. Folded Reader facing pages wakes #rail-corner (#rail-fold, #back, #forward) on top-left hover/tap while keeping pure paper when away.
// 2. One word for one thing: Reader foot "Find", Reader rail "About", Studio foot "Beside" (not "Notes"), Sources foot "Bibliography".
// 3. Studio dashboard -> People / Days / Versions returns cleanly to the dashboard on x or Escape unless you jumped into the chapter.
// 4. Side panels in Reader and Studio hide #rail-corner so clicking the start of Find never triggers Back.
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

  await runner.check('Folded Reader facing pages (Proof dark 1920): top-left corner wakes #rail-corner, 1-click Back works, pure paper when away', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&nav=left&theme=proof&light=night#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library .shelf');

    // Open Walden in Reader (two presses on the shelf: first chooses & opens details flap, second reads) and switch to facing pages
    await moveAndClick(page, page.locator(`#book-w-${WALDEN}`));
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-open');
    await moveAndClick(page, page.locator('.lib-flap .lib-flap-open'));
    await page.waitForSelector('.book .blk');
    if (!(await page.locator('.book.turned').count())) await page.keyboard.press('p');
    await page.waitForSelector('.book.turned.spread');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away') && document.documentElement.dataset.railFolded === 'true');
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.getElementById('rail-corner')).opacity) === 0);

    // Pure paper when away: #rail-corner has opacity 0 and pointer-events none
    const awayState = await page.evaluate(() => {
      const rc = document.getElementById('rail-corner');
      const rcs = getComputedStyle(rc);
      return {
        rcHidden: rc.hidden,
        rcOpacity: parseFloat(rcs.opacity),
        rcPe: rcs.pointerEvents,
      };
    });
    assert.equal(awayState.rcHidden, false, '#rail-corner is mounted for folded Reader');
    assert.equal(awayState.rcOpacity, 0, '#rail-corner invisible while book-away');
    assert.equal(awayState.rcPe, 'none', '#rail-corner non-interactive while book-away');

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

    // Move away, turn page to hide, then hover top-left corner -> wakes softly
    await page.mouse.move(960, 540);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.body.classList.contains('book-away'));
    await page.mouse.move(60, 32, { steps: 8 });
    await page.waitForFunction(() => !document.body.classList.contains('book-away'));

    const awakeState = await page.evaluate(() => {
      const ro = document.getElementById('rail-fold');
      const rb = document.getElementById('back');
      const rf = document.getElementById('forward');
      const rbr = rb.getBoundingClientRect(), ror = ro.getBoundingClientRect();
      return {
        hasSvg: Boolean(ro.querySelector('svg') && rb.querySelector('svg') && rf.querySelector('svg')),
        backDisabled: rb.disabled,
        backLabel: rb.getAttribute('aria-label'),
        clearOfUnfold: rbr.left >= ror.right - 1,
      };
    });
    assert.equal(awakeState.hasSvg, true, '#rail-fold, #back, and #forward carry glyphs');
    assert.equal(awakeState.backDisabled, false, '#back is enabled');
    assert.match(awakeState.backLabel, /^Back to Library/, `expected Back to Library label, got ${awakeState.backLabel}`);
    assert.equal(awakeState.clearOfUnfold, true, '#back stands clear of #rail-fold');

    // Right-click on #back opens the history menu
    await page.locator('#back').click({ button: 'right' });
    await page.waitForSelector('[role="menu"] [role="menuitem"]');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="menu"]', { state: 'detached' });

    // One click on #back returns straight to Library
    await moveAndClick(page, page.locator('#back'));
    await page.waitForSelector('.page.library .shelf');
    assert.equal(await page.evaluate(() => location.hash), '#library');

    // Forward returns to Reader; moving pointer out onto the page lets the peeking bar withdraw cleanly
    await moveAndClick(page, page.locator('#forward'));
    await page.waitForSelector('.book.turned.spread');
    await page.mouse.move(960, 540, { steps: 4 });
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek && document.getElementById('head').getBoundingClientRect().right <= 2);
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
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true'
      && document.getElementById('head').getBoundingClientRect().left >= -1);
    const railLinks = await page.evaluate(() => [...document.querySelectorAll('#rail-here .rh-link')].map(a => a.textContent.trim()));
    assert.ok(railLinks.includes('About'), `Reader rail must say About: ${railLinks.join(', ')}`);
    assert.equal(railLinks.includes('Details'), false, `Reader rail must not say Details: ${railLinks.join(', ')}`);

    // Studio writing: foot has no duplicate Notes button and folded corner Back returns in 1 click
    await moveAndClick(page, page.locator('#places .rail-resume[data-resume="studio"]'));
    await page.waitForSelector('.writing-page .cm-content');
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    await page.mouse.move(960, 540, { steps: 4 });
    await page.waitForFunction(() => !document.documentElement.dataset.railPeek && document.getElementById('head').getBoundingClientRect().right <= 2);
    const studioFoot = await page.evaluate(() => [...document.querySelectorAll('.desk-host > .read-foot button')].filter(b => !b.hidden).map(b => b.textContent.trim()));
    assert.ok(studioFoot.includes('Beside'), `Studio foot must say Beside: ${studioFoot.join(', ')}`);
    assert.equal(studioFoot.includes('Notes'), false, `Studio foot must not say Notes: ${studioFoot.join(', ')}`);
    await moveAndClick(page, page.locator('.desk-host > .read-foot button', { hasText: 'Beside' }));
    await page.waitForSelector('.desk-beside:not([hidden])');
    await moveAndClick(page, page.locator('.desk-beside .beside-shut'));
    await page.waitForSelector('.desk-beside[hidden]', { state: 'attached' });

    // Folded Studio corner Back works in 1 click
    await page.mouse.move(60, 32, { steps: 6 });
    assert.equal(await page.evaluate(() => document.getElementById('rail-corner').hidden), false, 'folded Studio shows #rail-corner');
    await moveAndClick(page, page.locator('#back'));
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

    // 1. People via left rail -> open a person -> 1st Escape deselects person (stays in People), 2nd Escape returns to dashboard; x returns straight to dashboard
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'People' }));
    await page.waitForSelector('.people-page:not([hidden]) .pl-line .pl-name');
    await page.locator('.people-page .pl-line .pl-name').first().click();
    await page.waitForSelector('.people-page .pl-more:not([hidden])');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.people-page:not([hidden])');
    assert.ok(await page.locator('.people-page:not([hidden])').isVisible(), '1st Escape on open person stays in People');
    await page.keyboard.press('Escape');
    await waitStudioHome();
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'People' }));
    await page.waitForSelector('.people-page:not([hidden])');
    await page.locator('.people-page .close-btn, .people-page button[aria-label="Close"]').first().click();
    await waitStudioHome();

    // 2. Days via left rail -> open a day's leaf -> 1st Escape returns to Days (NOT dashboard), 2nd Escape returns to dashboard
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'Days' }));
    await page.waitForSelector('.desk-days:not([hidden])[aria-busy="false"] [role="option"]');
    assert.equal(await page.evaluate(() => Boolean(document.documentElement.dataset.railPeek)), false, 'opening Days from Studio dashboard must not leave the bar peeking over it');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    await page.locator('.desk-panel[aria-label="Versions"]').focus();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.desk-days:not([hidden])');
    assert.ok(await page.locator('.desk-days:not([hidden])').isVisible(), 'Escape on day leaf returns to Days, not dashboard');
    await page.keyboard.press('Escape');
    await waitStudioHome();

    // 2b. Dashboard writing-days graph (.tb-days-link) carries from=home: day leaf x -> Days -> Days x -> dashboard
    const daysGraph = page.locator('.page.studio-table .tb-days-link');
    await daysGraph.waitFor({ state: 'visible' });
    await daysGraph.click();
    await page.waitForSelector('.desk-days:not([hidden])[aria-busy="false"] [role="option"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    await page.locator('.desk-panel[aria-label="Versions"] button[aria-label="Close"]').click();
    await page.waitForSelector('.desk-days:not([hidden])');
    await page.locator('.desk-days button[aria-label="Close"]').click();
    await waitStudioHome();

    // 3. Versions via left rail -> focus version diff (.desk-then) -> 1st Escape returns to Versions list, 2nd Escape returns to dashboard; x returns to dashboard
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'Versions' }));
    await page.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    const thenPane = page.locator('.desk-then:not([hidden])');
    if (await thenPane.count()) {
      await thenPane.focus();
      await page.keyboard.press('Escape');
      await page.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
      assert.ok(await page.locator('.desk-panel[aria-label="Versions"]:not([hidden])').isVisible(), '1st Escape inside .desk-then stays in Versions');
    }
    await page.keyboard.press('Escape');
    await waitStudioHome();
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'Versions' }));
    await page.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    await page.locator('.desk-panel[aria-label="Versions"] button[aria-label="Close"]').click();
    await waitStudioHome();

    // 3a. Versions opened from dashboard -> pressing Find or chapter-step at the foot dismisses Versions and goes there, NOT back to dashboard
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'Versions' }));
    await page.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    await moveAndClick(page, page.locator('.desk-host > .read-foot button', { hasText: 'Find' }));
    await page.waitForSelector('.desk-panel[aria-label="Find"]:not([hidden]) .pp-find');
    assert.equal(await page.evaluate(() => location.hash.endsWith('/home')), false, 'pressing Find while dashboard Versions is open must open Find, not return to dashboard');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.desk-panel[aria-label="Find"]', { state: 'hidden' });

    await page.evaluate((id) => AX.go(`#studio/${id}/home`), MS);
    await waitStudioHome();
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'Versions' }));
    await page.waitForSelector('.desk-panel[aria-label="Versions"]:not([hidden])');
    const stepBtn = page.locator('.desk-host > .read-foot button.ch-next:not([disabled]), .desk-host > .read-foot button.ch-prev:not([disabled])').first();
    if (await stepBtn.count()) {
      const beforeHash = await page.evaluate(() => location.hash);
      await moveAndClick(page, stepBtn);
      await page.waitForSelector('.desk-panel[aria-label="Versions"]', { state: 'hidden' });
      await page.waitForTimeout(180);
      const afterStep = await page.evaluate(() => ({ hash: location.hash, hasEditor: Boolean(document.querySelector('.writing-page .cm-content')), hasHome: Boolean(document.querySelector('.page.studio-table')) }));
      assert.equal(afterStep.hasEditor, true, `pressing chapter arrow while dashboard Versions is open must stay in editor: ${JSON.stringify(afterStep)}`);
      assert.equal(afterStep.hasHome, false, `pressing chapter arrow while dashboard Versions is open must not return to dashboard: ${JSON.stringify(afterStep)}`);
      assert.notEqual(afterStep.hash, beforeHash, 'chapter arrow must move to adjacent chapter');
    }
    await page.evaluate((id) => AX.go(`#studio/${id}/home`), MS);
    await waitStudioHome();

    // 3b. Sources side panel opened from dashboard (?panel=sources&from=home) -> type in Find -> 1st Escape clears Find (stays in Sources), 2nd Escape returns to dashboard
    await page.evaluate((id) => AX.go(`#studio/${id}/01?panel=sources&from=home`), MS);
    await page.waitForSelector('.src-panel:not([hidden]) .pp-find');
    await page.locator('.src-panel .pp-find').fill('Walden');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.src-panel .pp-find')?.value === '');
    assert.ok(await page.locator('.src-panel:not([hidden])').isVisible(), '1st Escape with text in Sources Find clears Find and stays in Sources');
    await page.keyboard.press('Escape');
    await waitStudioHome();

    // 4. People from dashboard -> "Go there" (click and Enter) leads to the place in the text, NOT back to the dashboard
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'People' }));
    await page.waitForSelector('.people-page:not([hidden]) .pl-line .pl-name');
    if (!(await page.locator('.people-page .pl-more:not([hidden]) .pl-passage').count())) {
      await page.locator('.people-page .pl-line .pl-name').first().click();
    }
    await page.waitForSelector('.people-page .pl-more:not([hidden]) .pl-passage');
    const chosenWords = await page.locator('.people-page .pl-more:not([hidden]) .pl-passage .pl-words').first().innerText();
    await page.locator('.people-page .pl-more:not([hidden]) .pl-passage').first().click();
    await page.waitForSelector('.people-page', { state: 'hidden' }).catch((e) => { throw new Error('step 4 (click Go there): ' + e.message); });
    await page.waitForTimeout(180);
    const afterGoThere = await page.evaluate(() => {
      const v = window.AX?.state?.page?.view;
      const sel = v?.state?.selection?.main;
      return {
        hash: location.hash,
        hasEditor: Boolean(document.querySelector('.writing-page .cm-content')),
        hasHome: Boolean(document.querySelector('.page.studio-table')),
        selected: v && sel ? v.state.sliceDoc(sel.from, sel.to) : '',
      };
    });
    assert.equal(afterGoThere.hasEditor, true, `"Go there" from dashboard People must land in the editor: ${JSON.stringify(afterGoThere)}`);
    assert.equal(afterGoThere.hasHome, false, `"Go there" must not bounce back to dashboard: ${JSON.stringify(afterGoThere)}`);
    assert.equal(afterGoThere.hash.endsWith('/home'), false, `"Go there" hash must not be /home: ${JSON.stringify(afterGoThere)}`);
    assert.ok(afterGoThere.selected.length > 0 && chosenWords.toLowerCase().includes(afterGoThere.selected.toLowerCase()), `"Go there" must select the passage in the text: ${JSON.stringify({ afterGoThere, chosenWords })}`);

    // Same via Enter key from People opened from dashboard
    await page.evaluate((id) => AX.go(`#studio/${id}/home`), MS);
    await waitStudioHome();
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'People' }));
    await page.waitForSelector('.people-page:not([hidden]) .pl-line .pl-name');
    if (!(await page.locator('.people-page .pl-more:not([hidden]) .pl-passage').count())) {
      await page.locator('.people-page .pl-line .pl-name').first().click();
    }
    await page.waitForSelector('.people-page .pl-more:not([hidden]) .pl-passage');
    await page.locator('.people-page .pl-list').focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.people-page', { state: 'hidden' }).catch((e) => { throw new Error('step 4b (Enter Go there): ' + e.message); });
    await page.waitForTimeout(180);
    assert.ok(await page.evaluate(() => Boolean(document.querySelector('.writing-page .cm-content')) && !location.hash.endsWith('/home')), 'Enter ("Go there") from dashboard People must stay in the text');

    // 5. People from dashboard, then clicking into the editor stays in the chapter on close
    await page.evaluate((id) => AX.go(`#studio/${id}/home`), MS);
    await waitStudioHome();
    await moveAndClick(page, page.locator('#rail-here .rh-tools-grid button', { hasText: 'People' }));
    await page.waitForSelector('.people-page:not([hidden])');
    await page.evaluate(() => document.querySelector('.writing-page .cm-content')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    if (await page.locator('.people-page .pl-more:not([hidden])').count()) {
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('.people-page', { state: 'hidden' }).catch((e) => { throw new Error('step 5 (editor click then Escape): ' + e.message); });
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
        const ro = document.getElementById('rail-fold').getBoundingClientRect();
        const rc = document.getElementById('rail-corner').getBoundingClientRect();
        const blk = document.querySelector('.book .blk').getBoundingClientRect();
        return {
          inView: ro.left >= 0 && ro.top >= 0 && rc.left >= 0 && rc.top >= 0,
          clearOfText: rc.bottom <= blk.top + 4 || rc.right <= blk.left + 4,
        };
      });
      assert.equal(geo.inView, true, `${theme} ${light} ${w}x${h}: corner controls in view`);
      assert.equal(geo.clearOfText, true, `${theme} ${light} ${w}x${h}: corner controls clear of book text`);
    }
    // Top-bar mode hides #rail-corner completely
    await page.evaluate(() => { AX.go('#settings/look'); });
    await page.waitForSelector('.choice[aria-label="Navigation"]');
    await page.locator('.choice[aria-label="Navigation"] button:has-text("Top")').click();
    await page.waitForFunction(() => !document.documentElement.dataset.nav);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('rail-corner')).display), 'none', 'top bar hides #rail-corner');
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

      // #rail-corner must be hidden; clicking near the start of Find focuses the input and does not go Back
      const readerPanelState = await page.evaluate(() => {
        const input = document.querySelector('.reading-host > .page-panel:not([hidden]) .pp-find');
        const r = input.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + 8, r.top + r.height / 2);
        return {
          rcDisplay: getComputedStyle(document.getElementById('rail-corner')).display,
          hitIsInput: hit === input,
          hitDesc: hit ? `${hit.tagName}#${hit.id}.${hit.className}` : 'null',
          rect: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
          clickX: r.left + 8,
          clickY: r.top + r.height / 2,
        };
      });
      assert.equal(readerPanelState.rcDisplay, 'none', `${theme} ${w}x${h} Reader Find: #rail-corner must be hidden`);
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
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.getElementById('rail-corner')).display), 'none', `${theme} ${w}x${h}: #rail-corner returns after Reader Find closes`);

      // Reader Contents also hides #rail-corner and leaves its Find box clickable
      await moveAndClick(page, page.locator('.reading-host:not(.desk-host) > .read-foot button', { hasText: 'Contents' }));
      await page.waitForSelector('.reading-host > .page-panel:not([hidden]) .pp-find');
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.reading-host > .page-panel:not([hidden])')).transform === 'none');
      assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('rail-corner')).display), 'none', `${theme} ${w}x${h} Reader Contents: #rail-corner must be hidden`);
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
          rcDisplay: getComputedStyle(document.getElementById('rail-corner')).display,
          hitIsInput: hit === input,
          hitDesc: hit ? `${hit.tagName}#${hit.id}.${hit.className}` : 'null',
          clickX: r.left + 8,
          clickY: r.top + r.height / 2,
        };
      });
      assert.equal(studioFindState.rcDisplay, 'none', `${theme} ${w}x${h} Studio Find: #rail-corner must be hidden`);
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
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.getElementById('rail-corner')).display), 'none', `${theme} ${w}x${h}: #rail-corner returns after Studio Find closes`);

      // Studio Contents, Versions, and Sources also hide #rail-corner while open
      for (const [key, label] of [['Alt+c', 'Contents'], ['Alt+v', 'Versions'], ['Alt+s', 'Sources']]) {
        await page.keyboard.press(key);
        await page.waitForSelector(`.desk-panel[aria-label="${label}"]:not([hidden])`);
        assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('rail-corner')).display), 'none', `${theme} ${w}x${h} Studio ${label}: #rail-corner must be hidden`);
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
