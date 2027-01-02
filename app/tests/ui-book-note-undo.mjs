// UI test: Undo on a book's own page (#library/<id>/details) still restores the previous note
// after refocusing #bs-note without typing (#1555 / #1568).
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
  waitInPage,
} from './ui-harness.mjs';

const runner = createRunner();
let srv;
let browser;

try {
  srv = await startRealServer();
  const imported = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Sounding Book', author: 'Clara Fenwick' }), 'sounding.epub');
  const workId = imported.work.id;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  await page.goto(`${srv.baseUrl}/#library/${workId}/details`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#bs-note', { timeout: 10000 });

  await runner.check('refocusing a saved book note without typing does not break Undo', async () => {
    await page.fill('#bs-note', 'First saved note');
    await page.locator('#bs-note').blur();
    await page.waitForSelector('.bs-note-said button', { timeout: 5000 });

    await page.fill('#bs-note', 'Second edited note');
    await page.locator('#bs-note').blur();
    await page.waitForSelector('.bs-note-said button', { timeout: 5000 });

    // Refocus #bs-note without editing, then press the still-visible Undo button.
    await page.locator('#bs-note').focus();
    await page.click('.bs-note-said button');

    await waitInPage(
      page,
      () => document.querySelector('#bs-note')?.value === 'First saved note' && /Undone/i.test(document.querySelector('.bs-note-said')?.textContent || ''),
      null,
      'note restored to First saved note after refocus + Undo'
    );

    // Reload and confirm the undone note persisted to the archive.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#bs-note', { timeout: 10000 });
    const persisted = await page.inputValue('#bs-note');
    if (persisted !== 'First saved note') {
      throw new Error(`expected persisted note "First saved note", got ${JSON.stringify(persisted)}`);
    }
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop?.().catch(() => {});
}

runner.finish();
