#!/usr/bin/env node
// Returning to an open book from Notes or Settings restores the exact page without jumping,
// responds cleanly to theme/archive changes while away, and preserves reading position across Pages toggles.
import assert from 'node:assert/strict';
import {
  authenticateContext, startRealServer, launchBrowser,
  createRunner, createSampleEpub, importEpubApi,
} from './ui-harness.mjs';

const runner = createRunner();
const srv = await startRealServer();
const browser = await launchBrowser();
const pageErrors = [];

const para = (n) => `Paragraph ${n}: The long winter survey along the northern estuary measured every tide mark from the outer granite headland to the inner mudflats, recording depth, wind, and drift in steady columns so no later vessel would misread the channel.`;
const longBody = Array.from({ length: 90 }, (_, i) => para(i + 1));
const { work: bookA, texts: textsA } = await importEpubApi(
  srv.baseUrl,
  createSampleEpub({
    title: 'Estuary Soundings',
    author: 'Elena Vance',
    chapters: [
      { title: 'Opening', body: Array.from({ length: 12 }, (_, i) => para(i + 1)) },
      { title: 'Economy of the Tide', body: longBody },
      { title: 'Aftermath', body: Array.from({ length: 12 }, (_, i) => para(i + 1)) },
    ],
  }),
  'estuary.epub',
);
const { work: bookB, texts: textsB } = await importEpubApi(
  srv.baseUrl,
  createSampleEpub({
    title: 'Second Monograph',
    author: 'Clara Fenwick',
    chapters: [{ title: 'First Page', body: Array.from({ length: 16 }, (_, i) => para(i + 1)) }],
  }),
  'second.epub',
);

const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await authenticateContext(page.context(), srv);
page.setDefaultTimeout(12000);
page.on('pageerror', (e) => pageErrors.push(e.message));

const wakeBar = async () => {
  await page.mouse.move(200, 4);
  await page.waitForFunction(() => !document.body.classList.contains('book-away')).catch(() => {});
};

const visibleSpot = () => page.evaluate(() => {
  const col = document.querySelector('.book.reading-now .column');
  const scroller = document.querySelector('.page-run');
  if (!col || !scroller) return null;
  const cr = col.getBoundingClientRect();
  let firstBlk = '';
  for (const b of col.querySelectorAll('.blk')) {
    const r = b.getBoundingClientRect();
    if (r.right > cr.left + 2 && r.left < cr.right - 2 && r.bottom > cr.top + 2) {
      firstBlk = b.dataset.block;
      break;
    }
  }
  return {
    textId: document.querySelector('.book.reading-now')?.dataset.text || '',
    scrollLeft: Math.round(col.scrollLeft),
    scrollTop: Math.round(scroller.scrollTop),
    firstBlk,
    theme: document.documentElement.dataset.theme,
  };
});

try {
  await fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ key: 'type', value: { size: 20, leading: 1.56, chars: 66, turned: true } }),
  });

  await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#reader/${textsA[1]}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.book.reading-now.turned .blk');
  await page.waitForFunction(() => document.fonts.status === 'loaded');

  // Turn forward three spreads so we are mid-chapter
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(250);
  const beforeLeave = await visibleSpot();
  assert.ok(beforeLeave.scrollLeft > 0, `expected mid-chapter spread, got ${JSON.stringify(beforeLeave)}`);

  await runner.check('Back from Notes restores the exact spread without jumping afterwards', async () => {
    await wakeBar();
    await page.click('#places a[href="#human-memory"]');
    await page.waitForSelector('.nts, .page.days');
    await page.waitForFunction(() => !document.documentElement.classList.contains('book-pages'));

    await page.click('#back');
    await page.waitForSelector('.book.reading-now.turned .blk');
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const first = await visibleSpot();
    assert.deepEqual(first, beforeLeave, `restored spread differs: ${JSON.stringify({ first, beforeLeave })}`);

    await page.waitForTimeout(450);
    const later = await visibleSpot();
    assert.deepEqual(later, first, `page jumped after restore: ${JSON.stringify({ first, later })}`);
  });

  await runner.check('Reader link from Settings restores the exact spread, and theme changes apply cleanly', async () => {
    await wakeBar();
    await page.click('#to-settings');
    await page.waitForSelector('.set-part');

    await page.click('#places a[href="#reader"]');
    await page.waitForSelector('.book.reading-now.turned .blk');
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const returned = await visibleSpot();
    assert.deepEqual(returned, beforeLeave, `returned spread differs: ${JSON.stringify({ returned, beforeLeave })}`);

    // Now switch theme in Settings while Reader is suspended, then return to Reader
    await wakeBar();
    await page.click('#to-settings');
    await page.waitForSelector('.set-part');
    await page.evaluate(async () => {
      const { setTheme } = await import('/ui/js/themes.js');
      setTheme('mordant');
    });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant');
    await page.click('#places a[href="#reader"]');
    await page.waitForSelector('.book.reading-now.turned .blk');
    await page.waitForTimeout(250);
    const themed = await visibleSpot();
    assert.equal(themed.theme, 'mordant');
    assert.equal(themed.textId, textsA[1]);
    assert.ok(themed.scrollLeft > 0, 'mid-chapter place preserved across theme change');
  });

  await runner.check('Turning Pages off and on keeps reading position without jumping, and opening another book replaces the suspended one', async () => {
    await wakeBar();
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.reading-now.scrolled .blk');
    const scrolledAt = await visibleSpot();
    assert.ok(scrolledAt.scrollTop > 0, 'scrolled mode stays mid-chapter');
    await page.waitForTimeout(350);
    const scrolledLater = await visibleSpot();
    assert.equal(scrolledLater.firstBlk, scrolledAt.firstBlk, 'scrolled position did not jump after neighbours attached');

    await wakeBar();
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.reading-now.turned .blk');
    const turnedAgain = await visibleSpot();
    assert.ok(turnedAgain.scrollLeft > 0, 'turned mode stays mid-chapter');

    // Switch to a different book via Library route
    await wakeBar();
    await page.click('#places a[href="#library"]');
    await page.waitForSelector('.page.library');
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, textsB[0]);
    await page.waitForFunction((id) => document.querySelector('.book.reading-now')?.dataset.text === id, textsB[0]);
    const other = await visibleSpot();
    assert.equal(other.textId, textsB[0], `expected ${bookB.title}, got ${JSON.stringify(other)}`);
  });

  assert.equal(pageErrors.length, 0, `unexpected page errors: ${pageErrors.join('; ')}`);
} finally {
  await browser.close();
  await srv.stop();
}

runner.finish();
