#!/usr/bin/env node
// Returning to an open book from Notes or Settings restores the exact page without jumping,
// responds cleanly to theme/archive changes while away, and preserves reading position across Pages toggles.
import assert from 'node:assert/strict';
import {
  authenticateContext, startRealServer, launchBrowser,
  createRunner, createSampleEpub, importEpubApi, waitInPage,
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
  await page.mouse.move(960, 1076);
  await page.waitForFunction(() => !document.body.classList.contains('book-away')).catch(() => {});
  const needRail = await page.evaluate(() => document.documentElement.dataset.nav === 'left'
    && document.documentElement.dataset.railFolded === 'true'
    && document.documentElement.dataset.railPeek !== 'true');
  if (needRail) {
    await page.evaluate(() => document.getElementById('rail-edge')?.click());
    await page.waitForFunction(() => document.documentElement.dataset.railPeek === 'true' || document.documentElement.dataset.railFolded !== 'true').catch(() => {});
  } else if (await page.evaluate(() => document.documentElement.dataset.nav !== 'left')) {
    await page.mouse.move(200, 4);
  }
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
  await page.waitForFunction(() => {
    const f = window.AX?.state?.page?.flow;
    return f && !f.leafBusy && f.sheetIndex === 3;
  });
  await page.waitForTimeout(100);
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

  await runner.check('Half-written note flushes on suspend, book rename refreshes on return, and leaving pauses reading clock', async () => {
    const clockEvents = [];
    await page.route('**/api/reading/clock', async (route) => {
      try { clockEvents.push(JSON.parse(route.request().postData() || '{}')); } catch {}
      await route.continue();
    });

    await page.evaluate(() => document.querySelector('.book.reading-now .column')?.focus());
    await page.keyboard.press('n');
    await page.waitForSelector('.note .nt');
    const draft = 'Suspended before debounce';
    await page.keyboard.type(draft);

    // Leave immediately before the 700ms note debounce via hash navigation
    await page.evaluate(() => { location.hash = '#human-memory'; });
    await page.waitForSelector('.nts, .page.days');
    await page.waitForTimeout(300);

    const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
    assert.ok((corpus.annotations || []).some((a) => (a.note || '').includes(draft)), 'half-written note flushed to server on suspend');

    // Rename bookB while Reader is suspended
    const renamed = 'Second Monograph (Revised)';
    await page.evaluate(async ({ id, title }) => {
      const { api, refresh } = await import('/ui/js/archive.js');
      await api('PATCH', `/api/works/${encodeURIComponent(id)}`, { title });
      await refresh();
    }, { id: bookB.id, title: renamed });

    // Return via Back: must mount fresh with the renamed title and keep the saved note
    const beforeBackN = clockEvents.length;
    await page.goBack();
    await page.waitForSelector('.book.reading-now .blk');
    const afterReturn = await page.evaluate(() => ({
      h1: document.querySelector('.reading-host h1')?.textContent?.trim() || '',
      notes: [...document.querySelectorAll('.note .nt')].map((el) => el.innerText.trim()),
    }));
    assert.equal(afterReturn.h1, renamed, `expected renamed title, got ${JSON.stringify(afterReturn)}`);
    assert.ok(afterReturn.notes.some((t) => t.includes(draft)), `expected note preserved, got ${JSON.stringify(afterReturn)}`);

    // Verify leaving to Notes sends blur and does not pulse while away, and closing preserves last place
    for (let i = 0; i < 30 && !clockEvents.slice(beforeBackN).some((e) => e.event !== 'blur'); i++) {
      await page.waitForTimeout(100);
    }
    const beforeLeaveN = clockEvents.length;
    await page.evaluate(() => { location.hash = '#human-memory'; });
    await page.waitForSelector('.nts, .page.days');
    await page.waitForTimeout(300);
    assert.ok(clockEvents.slice(beforeLeaveN).some((e) => e.event === 'blur'), 'leaving Reader blurs reading clock');
    const afterLeaveN = clockEvents.length;
    await page.waitForTimeout(900);
    assert.equal(clockEvents.slice(afterLeaveN).filter((e) => e.event !== 'blur').length, 0, 'no active reading pulses while away');

    await page.evaluate(() => window.dispatchEvent(new Event('alexandria:closing')));
    const keptPlace = await page.evaluate((wid) => window.AX.store.get('place.' + wid, null), bookB.id);
    assert.equal(keptPlace?.textId, textsB[0], `last place preserved on close: ${JSON.stringify(keptPlace)}`);
  });

  await runner.check('Returning from Morning or after store.settled() reuses the suspended chapter DOM', async () => {
    await page.evaluate((id) => { location.hash = '#reader/' + id; }, textsA[1]);
    await page.waitForSelector('.book.reading-now.turned .blk');
    await page.waitForTimeout(200);
    await page.evaluate(() => { document.querySelector('.book.reading-now').__suspendedTag = 'kept-ch'; });

    await page.evaluate(() => { location.hash = '#morning'; });
    await page.waitForSelector('.page');
    await page.evaluate(() => window.AX.store.settled());
    await page.waitForTimeout(200);

    await page.evaluate((id) => { location.hash = '#reader/' + id; }, textsA[1]);
    await page.waitForSelector('.book.reading-now.turned .blk');
    const reused = await page.evaluate(() => document.querySelector('.book.reading-now')?.__suspendedTag === 'kept-ch');
    assert.ok(reused, 'expected suspended chapter DOM to be reused after Morning / store.settled()');
  });

  await runner.check('Resuming a suspended Reader reconciles unsaved notes sent while away and new entries left in storage', async () => {
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, textsA[0]);
    await page.waitForFunction((id) => document.querySelector('.book.reading-now')?.dataset.text === id, textsA[0]);
    await page.evaluate(() => { window.__reopenHost = document.querySelector('.reading-host'); });

    // Start a note while offline so it stays in alexandria.unsaved-notes as a draft
    await page.route('**/api/annotations*', (r) => r.abort());
    await page.evaluate(() => document.querySelector('.book.reading-now .column')?.focus());
    await page.keyboard.press('n');
    await page.waitForSelector('.note .nt');
    await page.keyboard.type('Sent while away');
    await page.waitForSelector('.saying .read-status >> text=could not be saved');

    // Leave to Library (suspends Reader), restore network, let Library send the note
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.page.library');
    await page.unroute('**/api/annotations*');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')));

    // Return to the same suspended Reader: the draft sent while away must reconcile cleanly with no data-unsaved
    await page.evaluate((id) => { location.hash = `#reader/${id}`; }, textsA[0]);
    await page.waitForSelector('.book.reading-now .note .nt');
    const reconciled = await page.evaluate(() => ({
      sameHost: document.querySelector('.reading-host') === window.__reopenHost,
      unsaved: document.querySelectorAll('.note .nt[data-unsaved]').length,
      texts: [...document.querySelectorAll('.note .nt')].map((el) => el.innerText.trim()),
    }));
    assert.equal(reconciled.sameHost, true, 'resumed the suspended Reader');
    assert.equal(reconciled.unsaved, 0, `no stale unsaved markers: ${JSON.stringify(reconciled)}`);
    assert.ok(reconciled.texts.includes('Sent while away'), `note kept visible: ${JSON.stringify(reconciled)}`);

    // Editing the reconciled note must PATCH the existing annotation rather than creating a duplicate
    await page.click('.book.reading-now .note .nt');
    await page.keyboard.press('End');
    await page.keyboard.type(' and edited');
    await page.keyboard.press('Escape');
    await waitInPage(page, async (id) => {
      const c = await (await fetch('/api/corpus.json')).json();
      return (c.annotations || []).some((a) => a.textId === id && a.note === 'Sent while away and edited');
    }, textsA[0], 'reconciled note edit saved');
    const corpusAfter = await (await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers })).json();
    const notesOnA = (corpusAfter.annotations || []).filter((a) => a.textId === textsA[0] && a.note);
    assert.equal(notesOnA.length, 1, `expected single reconciled note, got ${JSON.stringify(notesOnA)}`);
  });

  assert.equal(pageErrors.length, 0, `unexpected page errors: ${pageErrors.join('; ')}`);
} finally {
  await browser.close();
  await srv.stop();
}

runner.finish();
