#!/usr/bin/env node
// First-day clarity mends for 0.2.12:
// - Empty archive Library bar hides "Order" while there is nothing to order, and shows it once a book arrives.
// - With one book, Library shows a plain "Read" beside its title (and hides it once there are two).
// - Morning is marked in the bar on the first page and clicking it from anywhere brings you back.
// - Notes always has a clear "New note" button in the Notes column (including when margin notes exist and Notes opens on Daybook, Marks, or an open note).
import assert from 'node:assert/strict';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const errors = [];

try {
  srv = await startRealServer({ name: 'first-day-0212', env: { ...process.env, ALEXANDRIA_AGENTS: 'none' } });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  await runner.check('empty archive hides Order in the Library bar', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint&nopharos=1#library`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.library', { timeout: 15000 });
    await page.waitForSelector('#rail-here .rh-label', { timeout: 10000 });

    const emptyRail = await page.evaluate(() => ({
      labels: [...document.querySelectorAll('#rail-here .rh-label')].map((el) => el.textContent.trim()),
      sorts: document.querySelectorAll('#rail-here [data-lib-sort]').length,
      morningHidden: document.querySelector('#places .rail-morning')?.checkVisibility() === false,
      morningHere: document.querySelector('#places .rail-morning')?.classList.contains('here') || false,
    }));
    assert.equal(emptyRail.sorts, 0, `empty archive bar must have no Order buttons: ${JSON.stringify(emptyRail)}`);
    assert.ok(!emptyRail.labels.includes('Order'), `empty archive bar must hide Order heading: ${JSON.stringify(emptyRail)}`);
    assert.equal(emptyRail.morningHidden, true, 'empty archive bar must hide Morning while there is nothing for it to show');
    assert.equal(emptyRail.morningHere, false, 'Morning is not marked current while on Library');
  });

  let firstBook = null;
  await runner.check('with one book Library shows Read and About in its details flap, shows Order in bar, and Morning marks where you are and brings you back', async () => {
    firstBook = await importEpubApi(
      srv.baseUrl,
      createSampleEpub({
        title: 'The Saltings Ledger',
        author: 'Clara Fenwick',
        year: '1894',
        chapters: [
          { title: 'Chapter I. Low Water', body: ['The tide ebbed past the granite steps before the survey boat left its mooring across the harbour bar.'] },
        ],
      }),
      'saltings.epub',
    );
    await page.evaluate(() => window.AX.live.refreshCorpus());
    await page.waitForSelector('.page.library .shelf [role=option]', { timeout: 15000 });
    // A book that has just come shows its details by itself; a press would be the second, and open it.
    await page.waitForSelector('.page.library .lib-flap:not([hidden]) .lib-flap-open', { timeout: 15000 });

    const oneBook = await page.evaluate(() => {
      const read = document.querySelector('.lib-flap .lib-flap-open');
      const about = document.querySelector('.lib-flap .lib-about');
      const r = read?.getBoundingClientRect();
      return {
        text: read?.textContent?.trim(),
        visible: Boolean(r && r.width > 0 && r.height > 0),
        beforeAbout: Boolean(read && about && (read.compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING)),
        sorts: document.querySelectorAll('#rail-here [data-lib-sort]').length,
        labels: [...document.querySelectorAll('#rail-here .rh-label')].map((el) => el.textContent.trim()),
      };
    });
    assert.equal(oneBook.text, 'Read');
    assert.equal(oneBook.visible, true, 'Read button is visible in the details flap');
    assert.equal(oneBook.beforeAbout, true, 'Read sits before About in the details flap');
    assert.ok(oneBook.sorts > 0 && oneBook.labels.includes('Order'), `Order returns once a book exists: ${JSON.stringify(oneBook)}`);

    // Clicking Read opens the book in the Reader (where the left bar auto-folds)
    await page.locator('.lib-flap .lib-flap-open').click();
    await page.waitForSelector('.page.reader .blk', { timeout: 15000 });

    // Return to Library via key 1 so the left bar docks open again, then visit Morning from the bar
    await page.keyboard.press('1');
    await page.waitForSelector('.page.library', { timeout: 10000 });
    await page.locator('#places .rail-morning').click();
    await page.waitForSelector('#main .page.morning.is-set', { timeout: 15000 });

    const onMorning = await page.evaluate(() => {
      const m = document.querySelector('#places .rail-morning');
      const r = m?.getBoundingClientRect();
      const wm = document.querySelector('#head .wordmark');
      return {
        hash: location.hash,
        text: m?.textContent?.trim(),
        here: m?.classList.contains('here') || false,
        current: m?.getAttribute('aria-current'),
        visible: Boolean(r && r.width > 0 && r.height >= 28),
        wmCurrent: wm?.getAttribute('aria-current'),
        activePlaces: [...document.querySelectorAll('#places .place.here')].length,
        activeY: document.getElementById('head')?.style.getPropertyValue('--rail-active-y').trim(),
      };
    });
    assert.equal(onMorning.hash, '#morning');
    assert.equal(onMorning.text, 'Morning');
    assert.equal(onMorning.here, true, 'Morning link carries .here on #morning');
    assert.equal(onMorning.current, 'page', 'Morning link carries aria-current="page" on #morning');
    assert.equal(onMorning.visible, true, 'Morning link is visible in left bar');
    assert.equal(onMorning.wmCurrent, 'page', 'wordmark still carries aria-current="page" on #morning');
    assert.equal(onMorning.activePlaces, 0, 'no #places .place highlighted on #morning');
    assert.ok(onMorning.activeY.endsWith('px'), `rail face tracks Morning row: ${JSON.stringify(onMorning)}`);

    // In Tacet, the engraved system bracket frames Morning through Graph (not leaving Morning outside it)
    await page.evaluate(() => window.AX.userSetTheme('tacet', { quiet: true }));
    await page.waitForSelector('#rail-face svg.tc-bar-svg path', { timeout: 6000 });
    const tacetBracket = await page.evaluate(() => {
      const headR = document.getElementById('head').getBoundingClientRect();
      const mR = document.querySelector('#places .rail-morning').getBoundingClientRect();
      const gR = document.querySelector('#places .place[href="#graph"]').getBoundingClientRect();
      const br = document.querySelector('#rail-face svg.tc-bar-svg > path').getBoundingClientRect();
      return {
        morningMid: Math.round((mR.top + mR.bottom) / 2 - headR.top),
        graphMid: Math.round((gR.top + gR.bottom) / 2 - headR.top),
        bracketTop: Math.round(br.top - headR.top),
        bracketBottom: Math.round(br.bottom - headR.top),
      };
    });
    assert.ok(
      tacetBracket.bracketTop <= tacetBracket.morningMid && tacetBracket.bracketBottom >= tacetBracket.graphMid,
      `Tacet system bracket must frame Morning through Graph: ${JSON.stringify(tacetBracket)}`,
    );
    await page.evaluate(() => window.AX.userSetTheme('mordant', { quiet: true }));

    // Add a second book: both stand on the shelf and pressing the new book shows Read and About in its flap
    await importEpubApi(
      srv.baseUrl,
      createSampleEpub({
        title: 'Winter Almanac',
        author: 'Thomas Hale',
        year: '1902',
        chapters: [{ title: 'January', body: ['Frost held along the marsh wall until noon.'] }],
      }),
      'almanac.epub',
    );
    await page.evaluate(() => window.AX.live.refreshCorpus());
    await page.locator('#places a[href="#library"]').click();
    await page.waitForSelector('.page.library .shelf [role=option]', { timeout: 15000 });
    await page.locator('.page.library .shelf [role=option]', { hasText: 'Winter Almanac' }).click();
    await page.waitForSelector('.page.library .lib-flap .lib-about', { timeout: 15000 });
    assert.equal((await page.locator('.lib-flap .lib-flap-open').innerText()).trim(), 'Read');
  });

  await runner.check('Notes always shows a clear New note button when margin notes exist on Daybook, Marks, and open notes', async () => {
    // Add a margin note so clicking Notes lands on Daybook instead of empty Newest Notes
    const textId = firstBook.texts[0];
    const annRes = await fetch(`${srv.baseUrl}/api/annotations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...srv.headers },
      body: JSON.stringify({
        workId: firstBook.work.id,
        textId,
        quote: 'granite steps',
        note: 'First tide mark by the steps.',
        kind: 'note',
      }),
    });
    assert.ok(annRes.ok, 'margin note created');
    await page.evaluate(() => window.AX.live.refreshCorpus());

    await page.locator('#places a[href="#human-memory"]').click();
    await page.waitForSelector('.page.nts .db', { timeout: 15000 });

    const checkNewNote = async (where) => {
      const btn = page.locator('.nc-top .nc-new');
      await btn.waitFor({ state: 'visible', timeout: 8000 });
      const measure = () => btn.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          text: el.textContent.trim(),
          w: Math.round(r.width),
          h: Math.round(r.height),
          scrollW: el.scrollWidth,
          clientW: el.clientWidth,
        };
      });
      let info = null; // the column may be drawn again as the page comes to rest
      await waitForCondition(async () => { info = await measure(); return info.w > 0; }, `${where}: the button has a size`, 8000);
      assert.equal(info.text, 'New note', `${where}: button text must be "New note"`);
      assert.ok(info.w > 40 && info.h >= 24, `${where}: button visible (${JSON.stringify(info)})`);
      assert.ok(info.scrollW <= info.clientW + 1, `${where}: button text clipped (${JSON.stringify(info)})`);
    };

    await checkNewNote('Daybook');

    // Marks page
    await page.locator('.nc-day', { hasText: 'Marks' }).click();
    await page.waitForFunction(() => location.hash.includes('/marks'));
    await checkNewNote('Marks');

    // Click New note from Marks -> creates a new note and focuses its title
    await page.locator('.nc-top .nc-new').click();
    await page.waitForSelector('.ns-title:focus', { timeout: 10000 });
    await checkNewNote('Open note');

    // Type a title and verify saved note still has New note visible
    await page.keyboard.type('Harbour Tide');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Low water at six.');
    await waitForCondition(async () => (await page.evaluate(() => decodeURIComponent(location.hash))).includes('Harbour Tide.md'), 'note saved', 8000);
    await checkNewNote('Saved note');
  });

  assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}

runner.finish();
