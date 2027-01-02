// Your reading: real chapter names (including discovered headings from #1960, never raw "Pages 1-40") on both
// the laid table and evening captions, honest labels/aria-label for a book finished via its last line, and
// keyboard focus preserved when activating "Still reading".
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
const { check } = runner;
const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-yr-ch-fin-'));
let srv = null;
let browser = null;

const LONG_DESC = [
  'A long winter chronicle of soundings taken along the marsh estuary and the stone bridge, kept through fog and frost.',
  'Each evening the watch recorded the turn of the tide, the height of the lantern oil, and the names of passing vessels.',
  'Later notebooks gathered the crossings by month, comparing the cold springs of the outer reach with the sheltered inner basin.',
  'An appendix collects the tide tables and harbour bearings copied from the older parish ledger.',
].join('\n\n');

async function seedSyntheticBook(workId, title, blocks, extraMeta = {}) {
  const bookDir = path.join(archiveDir, 'books', workId);
  const textDir = path.join(bookDir, 'text');
  await fs.mkdir(textDir, { recursive: true });
  const textId = `t-${workId.slice(2)}-1`;
  const ch = {
    id: textId,
    workId,
    title: 'Pages 1-40',
    form: 'prose',
    words: blocks.reduce((s, b) => s + b.text.split(/\s+/).filter(Boolean).length, 0),
    chars: blocks.reduce((s, b) => s + b.text.length, 0),
    blocks: blocks.map((b, i) => ({ id: `${textId}:${i + 1}`, n: i + 1, ...b })),
    footnotes: [],
  };
  await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
    id: workId, title, short: title, author: 'Maren Hale',
    kind: 'novel', language: 'English', sourceFormat: 'pdf',
    textIds: [textId],
    toc: [{ label: 'Pages 1-40', textId, depth: 0, chars: ch.chars }],
    ...extraMeta,
  }, null, 2) + '\n');
  await fs.writeFile(path.join(textDir, '001.json'), JSON.stringify(ch, null, 2) + '\n');
  return textId;
}

const para = (n) => `The river crossed the low marsh near the stone bridge and the lanterns burned steadily through the dusk (${n}). `.repeat(4).trim();

const plainTextId = await seedSyntheticBook('w-plain-scan', 'Harbour Notes', [
  { kind: 'p', text: para(1) },
  { kind: 'p', text: para(2) },
  { kind: 'p', text: para(3) },
  { kind: 'p', text: para(4) },
]);

const headedBlocks = [];
for (const speaker of ['MARA', 'JONAS', 'MARA', 'CLARA', 'JONAS']) {
  headedBlocks.push({ kind: 'p', text: speaker });
  for (let k = 1; k <= 6; k++) headedBlocks.push({ kind: 'p', text: para(`${speaker}-${k}`) });
}
const headedTextId = await seedSyntheticBook('w-headed-scan', 'Voices on the River', headedBlocks, { description: LONG_DESC });

const openPage = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', reducedMotion: 'reduce' });
  await authenticateContext(ctx, { baseUrl: srv.baseUrl, token: srv.token });
  const p = await ctx.newPage();
  p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`);
  await p.waitForSelector('.lib-lead');
  return p;
};

try {
  srv = await startRealServer({ archiveDir });
  browser = await launchBrowser();

  await check('laid table omits raw "Pages 1-40" when no headings exist and shows discovered heading when headings exist', async () => {
    const p = await openPage();
    await p.evaluate(async (tid) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.w-plain-scan', { textId: tid, block: `${tid}:2`, at: 0, book: 0.42 });
      location.hash = '#your-reading';
    }, plainTextId);
    await p.waitForSelector('.cd-book-info.is-laid');
    const plainSub = await p.locator('.cd-laid-ch').textContent();
    assert.ok(!/Pages?\s*1\s*[-–]\s*40/i.test(plainSub || ''), 'laid table must not show raw Pages 1-40: ' + plainSub);
    assert.ok((plainSub || '').includes('42%'), 'laid table keeps percentage: ' + plainSub);

    // Move to the headed scan book at JONAS's first chapter (2nd heading is at block 8).
    await p.evaluate(async (tid) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.w-headed-scan', { textId: tid, block: `${tid}:9`, at: 0, book: 0.32 });
      location.hash = '#library';
    }, headedTextId);
    await p.waitForSelector('.page.library');
    await p.evaluate(() => { location.hash = '#your-reading'; });
    await p.waitForSelector('.cd-book-info.is-laid');
    await p.waitForFunction(() => (document.querySelector('.cd-laid-ch')?.textContent || '').includes('Jonas'));
    const headedSub = await p.locator('.cd-laid-ch').textContent();
    assert.ok(headedSub.includes('Jonas') && !/Pages?\s*1/i.test(headedSub), 'laid table shows discovered real heading Jonas: ' + headedSub);
    await p.context().close();
  });

  await check('finished book on laid table says Read again, offers Still reading, and keeps focus on keyboard activation', async () => {
    const p = await openPage();
    await p.evaluate(async (tid) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.w-headed-scan', { textId: tid, block: `${tid}:35`, at: 0, book: 0.99 });
      store.set('said.w-headed-scan', { status: 'read', at: 0.99, fromLastLine: true });
      location.hash = '#your-reading';
    }, headedTextId);
    await p.waitForSelector('.cd-book-info.is-laid');

    const hitAria = await p.locator('.cd-book-hit').getAttribute('aria-label');
    const hitHref = await p.locator('.cd-book-hit').getAttribute('href');
    const goText = (await p.locator('.cd-laid-go').textContent()).trim();
    const subText = (await p.locator('.cd-laid-ch').textContent()).trim();

    assert.equal(hitAria, 'Read Voices on the River again', '.cd-book-hit aria-label says Read again when finished');
    assert.ok(hitHref.includes('?from=start'), '.cd-book-hit href starts from beginning: ' + hitHref);
    assert.equal(goText, 'Read Voices on the River again', 'laid table primary link says Read again');
    assert.ok(subText.includes('Finished') && subText.includes('Still reading'), 'laid table shows Finished and Still reading: ' + subText);

    // Activate Still reading by keyboard (Enter): must switch back to reading AND keep focus off document.body!
    const btn = p.locator('.cd-laid-ch .still-reading');
    await btn.focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => (document.querySelector('.cd-laid-go')?.textContent || '').startsWith('Continue '));
    const afterFocus = await p.evaluate(() => ({
      tag: document.activeElement?.tagName,
      cls: document.activeElement?.className || '',
      go: document.querySelector('.cd-laid-go')?.textContent?.trim() || '',
      aria: document.querySelector('.cd-book-hit')?.getAttribute('aria-label') || '',
    }));
    assert.equal(afterFocus.go, 'Continue Voices on the River');
    assert.equal(afterFocus.aria, 'Continue Voices on the River');
    assert.ok(afterFocus.tag === 'A' && afterFocus.cls.includes('cd-laid-go'), 'focus stays on book link after Still reading: ' + JSON.stringify(afterFocus));
    await p.context().close();
  });

  await check('evening caption uses discovered heading for synthetic page-range book, and candle-table Still reading preserves keyboard focus', async () => {
    const folder = path.join(archiveDir, 'reading', 'sessions');
    await fs.mkdir(folder, { recursive: true });
    const chWords = headedBlocks.reduce((s, b) => s + b.text.split(/\s+/).filter(Boolean).length, 0);
    const toWord = Math.round(chWords * 0.7);
    const row = {
      id: 'hd-1', book: 'w-headed-scan', chapter: headedTextId,
      start: '2026-12-26T20:00:00Z', end: '2026-12-26T20:25:00Z',
      kind: 'read', from: Math.round(chWords * 0.55), to: toWord,
      seconds: 1500, words: Math.round(chWords * 0.15),
      paceWords: Math.round(chWords * 0.15), paceSeconds: 1500, pages: 8, printed: false,
    };
    await fs.writeFile(path.join(folder, '2026-12.jsonl'), JSON.stringify(row) + '\n');

    const p = await openPage();
    await p.clock.setFixedTime(new Date('2026-12-26T21:00:00Z'));
    await p.evaluate(async (tid) => {
      const { store } = await import('/ui/js/store.js');
      store.set('place.w-headed-scan', { textId: tid, block: `${tid}:35`, at: 0, book: 0.99 });
      store.set('said.w-headed-scan', { status: 'read', at: 0.99, fromLastLine: true });
      location.hash = '#your-reading';
    }, headedTextId);
    await p.waitForSelector('.cd-hit');
    await p.waitForFunction(() => /Clara/.test(document.querySelector('.cd-note-today')?.innerText || ''));
    const note = await p.innerText('.cd-note-today');
    assert.ok(note.includes('Clara') && !/Pages?\s*1/i.test(note), 'evening caption shows discovered heading Clara: ' + note);

    assert.equal(await p.locator('.cd-book-hit').getAttribute('aria-label'), 'Read Voices on the River again', 'candle-table hit aria-label says Read again');
    const stillBtn = p.locator('.cd-book-info .still-reading');
    await stillBtn.waitFor();
    await stillBtn.focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => (document.querySelector('.cd-book-info')?.textContent || '').includes('Reading'));
    const active = await p.evaluate(() => ({
      tag: document.activeElement?.tagName,
      cls: document.activeElement?.className || '',
      aria: document.querySelector('.cd-book-hit')?.getAttribute('aria-label') || '',
    }));
    assert.equal(active.aria, 'Continue Voices on the River');
    assert.ok(active.tag === 'A' && active.cls.includes('cd-book-title'), 'candle-table Still reading preserves focus on book title: ' + JSON.stringify(active));
    await p.context().close();
  });

  // Helper: hold matching network requests behind a gate until explicitly released.
  function makeGate(page, urlPattern) {
    let release = null;
    let heldCount = 0;
    let waiters = [];
    const gate = new Promise(r => { release = r; });
    const installed = page.route(urlPattern, async route => {
      heldCount += 1;
      for (const w of waiters) w();
      waiters = [];
      await gate;
      await route.continue();
    });
    return {
      ready: installed,
      waitForHeld: (ms = 8000) => heldCount > 0 ? Promise.resolve() : new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for held route: ${urlPattern}`)), ms);
        waiters.push(() => { clearTimeout(timer); resolve(); });
      }),
      release: () => release(),
    };
  }

  // Force w-headed-scan chapter metadata to load on demand so openBook() makes a real network request.
  const unloadHeadedBook = async (p) => p.evaluate(async () => {
    const { A } = await import('/ui/js/archive.js');
    A.meta = { ...(A.meta || {}), chaptersOnDemand: true };
    A.texts = A.texts.filter(t => t.workId !== 'w-headed-scan');
    const w = A.get('w-headed-scan');
    if (w) { w.chapterCount = 1; w.anchorTexts = []; }
    A.reindex();
  });

  await check('Your reading keeps focus and mouse press on Still reading when late book metadata arrives between focus and Enter or between mousedown and mouseup', async () => {
    const chWords = headedBlocks.reduce((s, b) => s + b.text.split(/\s+/).filter(Boolean).length, 0);
    // 1. Laid table: late /api/works/w-headed-scan/texts arrives BETWEEN focus and Enter
    {
      const p = await openPage();
      await unloadHeadedBook(p);
      await p.route('**/api/reading/sessions*', route => route.fulfill({ json: { rows: [], active: null } }));
      const textsGate = makeGate(p, '**/api/works/w-headed-scan/texts*');
      await textsGate.ready;

      await p.evaluate(async (tid) => {
        const { store } = await import('/ui/js/store.js');
        store.set('place.w-headed-scan', { textId: tid, block: `${tid}:35`, at: 0, book: 0.99 });
        store.set('said.w-headed-scan', { status: 'read', at: 0.99, fromLastLine: true });
        location.hash = '#your-reading';
      }, headedTextId);
      await p.waitForSelector('.cd-laid-ch .still-reading');
      await textsGate.waitForHeld();

      const btn = p.locator('.cd-laid-ch .still-reading');
      await btn.focus();
      await p.evaluate(() => { window.__heldStill = document.activeElement; });

      // Release late chapter metadata and let repaint settle BEFORE Enter.
      textsGate.release();
      await p.waitForFunction(async () => {
        const { A } = await import('/ui/js/archive.js');
        return A.isWorkTextsLoaded('w-headed-scan');
      });
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      const stillFocused = await p.evaluate(() => ({
        sameNode: document.activeElement === window.__heldStill,
        tag: document.activeElement?.tagName,
        cls: document.activeElement?.className || '',
      }));
      assert.equal(stillFocused.sameNode, true, 'focus must stay on exact Still reading button across late redraw: ' + JSON.stringify(stillFocused));

      await p.keyboard.press('Enter');
      await p.waitForFunction(() => (document.querySelector('.cd-laid-go')?.textContent || '').startsWith('Continue '));
      const after = await p.evaluate(() => ({
        tag: document.activeElement?.tagName,
        cls: document.activeElement?.className || '',
        go: document.querySelector('.cd-laid-go')?.textContent?.trim() || '',
      }));
      assert.equal(after.go, 'Continue Voices on the River');
      assert.ok(after.tag === 'A' && after.cls.includes('cd-laid-go'), 'Enter after late redraw moves focus to Continue link: ' + JSON.stringify(after));
      await p.context().close();
    }

    // 2. Laid table: late /api/works/w-headed-scan/texts arrives BETWEEN mousedown and mouseup
    {
      const p = await openPage();
      await unloadHeadedBook(p);
      await p.route('**/api/reading/sessions*', route => route.fulfill({ json: { rows: [], active: null } }));
      const textsGate = makeGate(p, '**/api/works/w-headed-scan/texts*');
      await textsGate.ready;

      await p.evaluate(async (tid) => {
        const { store } = await import('/ui/js/store.js');
        store.set('place.w-headed-scan', { textId: tid, block: `${tid}:35`, at: 0, book: 0.99 });
        store.set('said.w-headed-scan', { status: 'read', at: 0.99, fromLastLine: true });
        location.hash = '#your-reading';
      }, headedTextId);
      await p.waitForSelector('.cd-laid-ch .still-reading');
      await textsGate.waitForHeld();

      const box = await p.locator('.cd-laid-ch .still-reading').boundingBox();
      assert.ok(box && box.width > 0, 'Still reading button has box');
      await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await p.mouse.down();

      textsGate.release();
      await p.waitForFunction(async () => {
        const { A } = await import('/ui/js/archive.js');
        return A.isWorkTextsLoaded('w-headed-scan');
      });
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      await p.mouse.up();
      await p.waitForFunction(() => (document.querySelector('.cd-laid-go')?.textContent || '').startsWith('Continue '));
      assert.equal((await p.locator('.cd-laid-go').textContent()).trim(), 'Continue Voices on the River');
      await p.context().close();
    }

    // 3. Candle table: late /api/works/w-headed-scan/texts arrives between focus & Enter AND between mousedown & mouseup
    const sessionRow = {
      id: 'hd-late-1', book: 'w-headed-scan', chapter: headedTextId,
      start: '2026-12-26T20:00:00Z', end: '2026-12-26T20:25:00Z',
      kind: 'read', from: Math.round(chWords * 0.55), to: Math.round(chWords * 0.7),
      seconds: 1500, words: Math.round(chWords * 0.15),
      paceWords: Math.round(chWords * 0.15), paceSeconds: 1500, pages: 8, printed: false,
    };
    for (const how of ['enter', 'mouse']) {
      const p = await openPage();
      await unloadHeadedBook(p);
      await p.clock.setFixedTime(new Date('2026-12-26T21:00:00Z'));
      await p.route('**/api/reading/sessions*', route => route.fulfill({ json: { rows: [sessionRow], active: null } }));
      const textsGate = makeGate(p, '**/api/works/w-headed-scan/texts*');
      await textsGate.ready;

      await p.evaluate(async (tid) => {
        const { store } = await import('/ui/js/store.js');
        store.set('place.w-headed-scan', { textId: tid, block: `${tid}:35`, at: 0, book: 0.99 });
        store.set('said.w-headed-scan', { status: 'read', at: 0.99, fromLastLine: true });
        location.hash = '#your-reading';
      }, headedTextId);
      await p.waitForSelector('.cd-book-info .still-reading');
      await textsGate.waitForHeld();

      const btn = p.locator('.cd-book-info .still-reading');
      if (how === 'enter') {
        await btn.focus();
        await p.evaluate(() => { window.__heldCandleStill = document.activeElement; });
      } else {
        const box = await btn.boundingBox();
        await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await p.mouse.down();
      }

      textsGate.release();
      await p.waitForFunction(async () => {
        const { A } = await import('/ui/js/archive.js');
        return A.isWorkTextsLoaded('w-headed-scan');
      });
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

      if (how === 'enter') {
        assert.equal(await p.evaluate(() => document.activeElement === window.__heldCandleStill), true, 'candle-table focus stays on Still reading across late redraw');
        await p.keyboard.press('Enter');
      } else {
        await p.mouse.up();
      }
      await p.waitForFunction(() => (document.querySelector('.cd-book-info')?.textContent || '').includes('Reading'));
      assert.equal(await p.locator('.cd-book-hit').getAttribute('aria-label'), 'Continue Voices on the River');
      await p.context().close();
    }
  });

  await check('Library details flap and Book details page keep focus, mouse press, and expanded description when late sessions arrive', async () => {
    const paceSessions = [
      {
        id: 'p-1', book: 'w-headed-scan', chapter: headedTextId,
        start: '2026-12-26T20:00:00Z', end: '2026-12-26T20:30:00Z',
        kind: 'read', from: 0, to: 4500, seconds: 1800, words: 4500,
        paceWords: 4500, paceSeconds: 1800, pages: 16, printed: false,
      },
    ];

    // 1. Library details flap: focus -> release late /api/reading/sessions -> Enter AND mousedown -> release -> mouseup
    for (const how of ['enter', 'mouse']) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', reducedMotion: 'reduce' });
      await authenticateContext(ctx, { baseUrl: srv.baseUrl, token: srv.token });
      const p = await ctx.newPage();
      p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
      let releaseSessions = null;
      let held = false;
      const sessionsGate = new Promise(r => { releaseSessions = r; });
      await p.route('**/api/reading/sessions*', async route => {
        held = true;
        await sessionsGate;
        await route.fulfill({ json: { rows: paceSessions, active: null } });
      });

      await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`);
      await p.waitForSelector('.lib-lead');
      await p.evaluate(async (tid) => {
        const { store } = await import('/ui/js/store.js');
        store.set('place.w-headed-scan', { textId: tid, block: `${tid}:35`, at: 0, book: 0.99 });
        store.set('said.w-headed-scan', { status: 'read', at: 0.99, fromLastLine: true });
        location.hash = '#library/w-headed-scan';
      }, headedTextId);
      await p.waitForSelector('.lib-flap:not([hidden]) .still-reading');
      await p.waitForFunction(() => Boolean(document.querySelector('.lib-flap .bk-desc-more')));
      // Expand "More" on the description and verify it stays expanded across the late sessions update.
      await p.locator('.lib-flap .bk-desc-more').click();
      assert.equal(await p.locator('.lib-flap .bk-desc-more').getAttribute('aria-expanded'), 'true');
      await p.waitForFunction(() => true);
      for (let i = 0; i < 40 && !held; i++) await p.waitForTimeout(25);
      assert.equal(held, true, 'expected /api/reading/sessions to be held for flap');

      const btn = p.locator('.lib-flap .still-reading');
      if (how === 'enter') {
        await btn.focus();
        await p.evaluate(() => { window.__flapStill = document.activeElement; });
      } else {
        const box = await btn.boundingBox();
        await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await p.mouse.down();
      }

      releaseSessions();
      await p.waitForFunction(async () => {
        const { cachedReadingSessions } = await import('/ui/js/book-summary.js');
        return Boolean(cachedReadingSessions());
      });
      // Also fire a same-book redraw (archive:changed) right before Enter/mouseup to cover both patch paths.
      await p.evaluate(async () => {
        const { emit } = await import('/ui/js/bus.js');
        emit('archive:changed', { changes: [{ kind: 'work', action: 'change', id: 'w-headed-scan' }] });
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      });

      // Expanded description must NOT collapse when late reading sessions or archive updates arrive.
      assert.equal(await p.locator('.lib-flap .bk-desc-more').getAttribute('aria-expanded'), 'true', 'flap description stays expanded across late sessions');
      if (how === 'enter') {
        assert.equal(await p.evaluate(() => document.activeElement === window.__flapStill), true, 'flap focus stays on Still reading across late sessions');
        await p.keyboard.press('Enter');
      } else {
        await p.mouse.up();
      }
      await p.waitForFunction(() => !document.querySelector('.lib-flap .still-reading'));
      if (how === 'enter') {
        const activeCls = await p.evaluate(() => document.activeElement?.className || '');
        assert.ok(activeCls.includes('lib-flap-open'), 'flap focus moves to primary open button after Still reading: ' + activeCls);
      }
      await ctx.close();
    }

    // 1b. Library details flap (in-progress book): late /api/reading/sessions adds pace timePhrase into .lib-flap-facts in place
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', reducedMotion: 'reduce' });
      await authenticateContext(ctx, { baseUrl: srv.baseUrl, token: srv.token });
      const p = await ctx.newPage();
      p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
      let releaseSessions = null;
      let held = false;
      const sessionsGate = new Promise(r => { releaseSessions = r; });
      await p.route('**/api/reading/sessions*', async route => {
        held = true;
        await sessionsGate;
        await route.fulfill({ json: { rows: paceSessions, active: null } });
      });

      await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`);
      await p.waitForSelector('.lib-lead');
      await p.evaluate(async (tid) => {
        const { store } = await import('/ui/js/store.js');
        store.set('place.w-headed-scan', { textId: tid, block: `${tid}:12`, at: 0, book: 0.35 });
        location.hash = '#library/w-headed-scan';
      }, headedTextId);
      await p.waitForSelector('.lib-flap:not([hidden]) .lib-flap-open');
      await p.waitForSelector('.lib-flap .bk-desc-more');
      await p.locator('.lib-flap .bk-desc-more').click();
      for (let i = 0; i < 40 && !held; i++) await p.waitForTimeout(25);
      assert.equal(held, true, 'expected /api/reading/sessions to be held for in-progress flap');

      await p.locator('.lib-flap .lib-flap-open').focus();
      await p.evaluate(() => { window.__flapOpen = document.activeElement; });
      releaseSessions();
      await p.waitForFunction(() => /about /i.test(document.querySelector('.lib-flap-facts')?.textContent || ''));
      assert.equal(await p.locator('.lib-flap .bk-desc-more').getAttribute('aria-expanded'), 'true', 'expanded description stays open when pace time arrives');
      assert.equal(await p.evaluate(() => document.activeElement === window.__flapOpen), true, 'open button stays same focused node when pace time arrives');
      await ctx.close();
    }

    // 2. Book details page (#library/w-headed-scan/details): focus -> release late sessions -> Enter AND mousedown -> release -> mouseup
    for (const how of ['enter', 'mouse']) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', reducedMotion: 'reduce' });
      await authenticateContext(ctx, { baseUrl: srv.baseUrl, token: srv.token });
      const p = await ctx.newPage();
      p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
      let releaseSessions = null;
      let heldCount = 0;
      const sessionsGate = new Promise(r => { releaseSessions = r; });
      await p.route('**/api/reading/sessions*', async route => {
        heldCount += 1;
        await sessionsGate;
        await route.fulfill({ json: { rows: paceSessions, active: null } });
      });

      await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#library`);
      await p.waitForSelector('.lib-lead');
      await p.evaluate(async (tid) => {
        const { store } = await import('/ui/js/store.js');
        store.set('place.w-headed-scan', { textId: tid, block: `${tid}:35`, at: 0, book: 0.99 });
        store.set('said.w-headed-scan', { status: 'read', at: 0.99, fromLastLine: true });
        location.hash = '#library/w-headed-scan/details';
      }, headedTextId);
      await p.waitForSelector('.bs-facts .still-reading');
      await p.waitForSelector('.bs-desc .bk-desc-more');
      await p.locator('.bs-desc .bk-desc-more').click();
      assert.equal(await p.locator('.bs-desc .bk-desc-more').getAttribute('aria-expanded'), 'true');
      for (let i = 0; i < 40 && heldCount < 2; i++) await p.waitForTimeout(25);
      assert.ok(heldCount >= 1, 'expected /api/reading/sessions to be held for details page');

      const btn = p.locator('.bs-facts .still-reading');
      if (how === 'enter') {
        await btn.focus();
        await p.evaluate(() => { window.__detStill = document.activeElement; });
      } else {
        const box = await btn.boundingBox();
        await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await p.mouse.down();
      }

      releaseSessions();
      await p.waitForFunction(() => /1 sitting/.test(document.querySelector('.bs-meta-foot')?.textContent || ''));

      assert.equal(await p.locator('.bs-desc .bk-desc-more').getAttribute('aria-expanded'), 'true', 'details description stays expanded across late sessions');
      if (how === 'enter') {
        assert.equal(await p.evaluate(() => document.activeElement === window.__detStill), true, 'details focus stays on exact Still reading button across late sessions');
        await p.keyboard.press('Enter');
      } else {
        await p.mouse.up();
      }
      await p.waitForFunction(() => !document.querySelector('.bs-facts .still-reading'));
      if (how === 'enter') {
        const isPrimary = await p.evaluate(() => document.activeElement?.matches?.('.bs-actions .primary'));
        assert.equal(isPrimary, true, 'details focus moves to primary open button after Still reading');
      }
      await ctx.close();
    }
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  await fs.rm(archiveDir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
