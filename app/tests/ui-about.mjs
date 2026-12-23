// Settings → About: what the app is built with. A suite of its own, so that it runs where there is a
// test browser; the Windows job that runs the desktop suites has none.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner();

await runner.check('about: Settings → About lists what the app is built with, a line each, opening by keyboard in the page', async () => {
  const { writeLicences, parts, LICENCES_FILE, LICENCES_DATA } = await import('../scripts/licences.mjs');
  const made = [LICENCES_FILE, LICENCES_DATA].filter((f) => !fs.existsSync(f));
  writeLicences();
  const server = await startRealServer({});
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(context, server);
    const page = await context.newPage();
    await page.goto(server.authUrl);
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library', null, { timeout: patient(20000) });
    await page.evaluate(() => { window.location.hash = '#settings/about'; });
    const rows = page.locator('.set-built summary');
    await rows.first().waitFor({ timeout: patient(20000) });
    assert.equal(await rows.count(), parts().length);
    assert.match(await rows.first().innerText(), /^Electron \d+\.\d+\.\d+, MIT$/);
    assert.match(await rows.nth(1).innerText(), /, OFL-1\.1$/, 'typefaces stand before the small parts');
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
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.set-built details[open]'), null, { timeout: patient(10000) });
  } finally {
    await browser.close();
    await server.stop();
    for (const f of made) fs.rmSync(f, { force: true });
  }
});

const failed = runner.finish();
process.exit(failed ? 1 : 0);
