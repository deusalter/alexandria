// Settings → About: what the app is built with. A suite of its own, so that it runs where there is a
// test browser; the Windows job that runs the desktop suites has none.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner();

await runner.check('about: Settings → About lists what the app is built with, run in, a typeface in itself, opening by keyboard in the page', async () => {
  const { writeLicences, parts, LICENCES_FILE, LICENCES_DATA } = await import('../scripts/licences.mjs');
  const made = [LICENCES_FILE, LICENCES_DATA].filter((f) => !fs.existsSync(f));
  writeLicences();
  const server = await startRealServer({});
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(context, server);
    const page = await context.newPage();
    await page.goto(`${server.authUrl}&nopharos`);
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library', null, { timeout: patient(20000) });
    await page.evaluate(() => { window.location.hash = '#settings/about'; });
    const rows = page.locator('.set-built summary');
    await rows.first().waitFor({ timeout: patient(20000) });
    assert.equal(await rows.count(), parts().length);
    assert.match(await rows.first().innerText(), /^Electron \d+\.\d+\.\d+, MIT$/);
    assert.match(await rows.nth(1).innerText(), /, OFL-1\.1$/, 'typefaces stand before the small parts');
    const faces = await page.locator('.set-built .face').evaluateAll((all) => all.map((x) => ({ name: x.firstChild.data, family: getComputedStyle(x).fontFamily, top: x.getBoundingClientRect().top, left: x.getBoundingClientRect().left })));
    assert.ok(faces.length > 30 && faces.every((x) => x.family.includes(x.name)), `a typeface is not set in itself: ${JSON.stringify(faces.find((x) => !x.family.includes(x.name)) || faces.length)}`);
    assert.ok(faces.slice(1).filter((x, i) => x.left > faces[i].left && Math.abs(x.top - faces[i].top) < 30).length > faces.length / 2, 'the names do not run in');
    await rows.first().focus();
    const room = await page.evaluate(() => document.querySelector('.set-built summary').getBoundingClientRect().left - document.querySelector('.page.settings > .scroller').getBoundingClientRect().left);
    assert.ok(room >= 6, `the focus frame needs room on the left, has ${room}px`);
    await page.keyboard.press('Enter');
    const notice = page.locator('.set-built details[open] .set-notice');
    await notice.waitFor({ timeout: patient(10000) });
    assert.match(await notice.innerText(), /Electron contributors/);
    // Lines of the licence that were wrapped in its file run on again here.
    assert.match((await notice.locator('p').allTextContents()).join('\n'), /Permission is hereby granted, free of charge, to any person obtaining a copy of/);
    const boxes = await page.evaluate(() => [...document.querySelectorAll('.set-built, .set-built *')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY)).length);
    assert.equal(boxes, 0, 'the page scrolls, not a box inside it');
    // One at a time, and Esc goes back to its name, however far down its licence you have read.
    const open = () => page.evaluate(() => [...document.querySelectorAll('.set-built details[open] > summary')].map((x) => x.firstChild.data));
    const inSight = (n) => rows.nth(n).evaluate((el) => { const a = el.getBoundingClientRect(), b = document.querySelector('.page.settings > .scroller').getBoundingClientRect(); return el === document.activeElement && a.top >= b.top - 1 && a.bottom <= b.bottom + 1; });
    await rows.nth(4).press('Enter'); await page.locator('.set-built details[open] .set-notice', { hasText: 'SIL OPEN FONT LICENSE' }).waitFor({ timeout: patient(10000) });
    assert.deepEqual(await open(), [faces[3].name], 'the first stays open too'); assert.ok(await inSight(4), 'the name you pressed has gone out of sight');
    await page.evaluate(() => { document.querySelector('.set-built details[open] .set-notice').lastChild.scrollIntoView({ block: 'end' }); }); assert.ok(!await inSight(4), 'its licence is too short for this check');
    await page.keyboard.press('Escape'); assert.deepEqual(await open(), [], 'Esc does not close it'); assert.ok(await inSight(4), 'Esc does not lead back to its name'); assert.equal(await page.evaluate(() => location.hash), '#settings/about');
    await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('.set-built details[open]'), null, { timeout: patient(10000) }); await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.set-built details[open]'), null, { timeout: patient(10000) });
    // Esc closes it wherever the keyboard is: after a press on the words, and on another name. What lies over it closes first, and with nothing open Esc leaves.
    const reading = () => page.waitForSelector('.set-built details[open] .set-notice p', { timeout: patient(10000) });
    await rows.nth(4).press('Enter'); await reading(); await notice.locator('p').first().click(); await page.keyboard.press('Escape'); assert.deepEqual(await open(), [], 'after a press on its words Esc does not close it'); assert.ok(await inSight(4)); assert.equal(await page.evaluate(() => location.hash), '#settings/about');
    await rows.nth(4).press('Enter'); await reading(); await page.keyboard.press('Tab'); assert.ok(!await inSight(4)); await page.evaluate(async () => (await import('/ui/js/hand.js')).hand.toggle(true)); await page.waitForSelector('#hand:not([hidden])');
    const fits = () => page.evaluate(async () => {
      const { themeOrder, wear } = await import('/ui/js/themes.js'), { theme, light } = document.documentElement.dataset, out = [], column = document.querySelector('.set-about');
      for (const id of themeOrder) { wear(id, 'day'); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); await document.fonts.ready; const right = column.getBoundingClientRect().right + 1;
        for (const el of document.querySelectorAll('.set-title, .set-built summary')) { const r = document.createRange(); r.selectNodeContents(el.matches('.set-title, [open] > *') ? el : el.firstChild); /* of a closed one its licence is only said */ const b = r.getBoundingClientRect(); if (b.right > right) out.push([id, el.textContent, (b.width / parseFloat(getComputedStyle(el).fontSize)).toFixed(2) + ' em', Math.round(b.right - right)].join(' ')); } }
      wear(theme, light); return out;
    });
    let cut = await fits(); assert.ok(!cut.length, 'beside the changes a word is cut off' + ': ' + cut.slice(0, 12).join('; '));
    await page.keyboard.press('Escape'); await page.waitForSelector('#hand', { state: 'hidden' }); assert.equal((await open()).length, 1, 'Esc closes both at once'); await page.keyboard.press('Escape'); assert.deepEqual(await open(), []);
    await rows.filter({ hasText: 'WordNet' }).first().press('Enter'); await reading(); await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; }); cut = await fits(); assert.ok(!cut.length, 'with letters twice as large a word is cut off' + ': ' + cut.slice(0, 12).join('; '));
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; }); await page.setViewportSize({ width: 600, height: 800 }); cut = await fits(); assert.ok(!cut.length, 'in a narrow window a word is cut off' + ': ' + cut.slice(0, 12).join('; ')); await page.setViewportSize({ width: 1280, height: 800 });
    await page.keyboard.press('Escape'); assert.deepEqual(await open(), []); assert.equal(await page.evaluate(() => location.hash), '#settings/about'); await page.keyboard.press('Escape'); await page.waitForFunction(() => !location.hash.startsWith('#settings'), null, { timeout: patient(10000) });
  } finally {
    await browser.close();
    await server.stop();
    for (const f of made) fs.rmSync(f, { force: true });
  }
});

await runner.check('about: the row about new versions keeps the keyboard, forgets nothing when you leave, and gives a long line room', async () => {
  const server = await startRealServer({}), browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(context, server);
    // The desktop window, played: each press is answered when the check says so.
    await context.addInitScript(() => {
      const heard = new Set(), it = { phase: 'idle', percent: null, message: '', version: null, size: null, canTake: false, isPortable: false, releaseUrl: null }, pressed = [];
      const press = (name) => () => new Promise((done) => { pressed.push(name); window.answer = (next) => { Object.assign(it, next); heard.forEach((f) => f({ ...it })); done({ ...it }); }; });
      window.pressed = pressed; window.tell = (next) => { Object.assign(it, next); heard.forEach((f) => f({ ...it })); };
      window.alexandriaDesktop = { getUpdateState: async () => ({ ...it }), onUpdateState: (f) => { heard.add(f); return () => heard.delete(f); }, checkForUpdates: press('check'), downloadUpdate: press('take'), stopUpdate: press('stop'), openDownloadedUpdate: press('open') };
    });
    const page = await context.newPage(); await page.goto(`${server.authUrl}&nopharos`);
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library', null, { timeout: patient(20000) });
    const go = (hash) => page.evaluate((to) => { window.location.hash = to; }, hash), button = page.locator('.set-about .set-what:has([role=status]) .word').first(), said = page.locator('.set-about [role=status]');
    const says = async (label, words) => { await page.waitForFunction((t) => document.querySelector('.set-about .set-what:has([role=status]) .word')?.textContent === t, label, { timeout: patient(10000) }); assert.equal(await said.textContent(), words, label); };
    const kept = async (when) => assert.equal(await button.evaluate((b) => b === document.activeElement), true, 'the keyboard is on the button ' + when);
    await go('#settings/about'); await says('Check for a new version', '');
    await button.focus(); await page.keyboard.press('Enter'); await page.evaluate(() => window.tell({ phase: 'checking' })); await says('Checking…', ''); await kept('while it asks'); await page.keyboard.press('Enter');
    await page.evaluate(() => window.answer({ phase: 'available', version: '0.9.0', size: 118e6, canTake: true })); await says('Update to 0.9.0', '118 MB'); await kept('when it is told');
    await page.keyboard.press('Enter'); await page.evaluate(() => window.tell({ phase: 'downloading', percent: 12 })); await says('Downloading 0.9.0…', '12%'); await kept('while it comes');
    await go('#library'); await page.waitForSelector('.set-about', { state: 'detached' }); await page.evaluate(() => window.tell({ percent: 40 })); await go('#settings/about'); await says('Downloading 0.9.0…', '40%');
    const stop = page.locator('.set-about button.word', { hasText: 'Stop' }), tick = async (percent) => { await page.evaluate((percent) => window.tell({ percent }), percent); await says('Downloading 0.9.0…', `${percent}%`); }, stops = () => page.evaluate(() => window.pressed.filter((x) => x === 'stop').length);
    await stop.focus(); await tick(50); assert.equal(await stop.evaluate((b) => b === document.activeElement), true, 'the keyboard stays on Stop while more arrives');
    await stop.hover(); await page.mouse.down(); await tick(60); await page.mouse.up(); assert.equal(await stops(), 1, 'pressed while more arrives, it is a press'); await page.evaluate(() => window.answer({}));
    await stop.focus(); await page.keyboard.press('Enter'); await kept('when it is stopped'); await page.evaluate(() => window.answer({ phase: 'available', percent: null })); await says('Update to 0.9.0', '118 MB'); assert.equal(await stop.count(), 0, 'nothing to stop');
    await button.click(); await page.evaluate(() => window.tell({ phase: 'downloading', percent: 3 })); await says('Downloading 0.9.0…', '3%');
    const wrong = 'The download stopped. Check your internet connection and try again. '.repeat(3).trim(); await page.evaluate((message) => window.answer({ phase: 'available', message }), wrong); await says('Update to 0.9.0', wrong);
    const room = await said.evaluate((s) => { const r = s.getBoundingClientRect(), l = s.closest('.set-line').getBoundingClientRect(); return [r.height > 30, Math.min(r.top - l.top, l.bottom - r.bottom) >= 7]; }); assert.deepEqual(room, [true, true], 'two lines, clear of the rules above and below');
    await button.click(); await page.evaluate(() => window.tell({ phase: 'downloading', percent: 90, message: '' })); await stop.focus(); await page.evaluate(() => window.answer({ phase: 'ready', message: '' })); await kept('when it is here, for one who was on Stop'); await says('Open installer', '0.9.0 downloaded'); assert.equal(await said.evaluate((s) => getComputedStyle(s.querySelector('.sr-only')).width === '1px'), true, 'the word is for the ear'); await button.click(); assert.deepEqual(await page.evaluate(() => window.pressed), ['check', 'take', 'stop', 'stop', 'take', 'take', 'open'], 'each press once, and none by itself');
    await page.evaluate(() => window.answer({ phase: 'idle', version: null, message: 'Up to date.' })); await says('Check for a new version', 'Up to date.'); await go('#library'); await page.waitForSelector('.set-about', { state: 'detached' }); await go('#settings/about'); await says('Check for a new version', '');
  } finally { await browser.close(); await server.stop(); }
});

const failed = runner.finish();
process.exit(failed ? 1 : 0);
