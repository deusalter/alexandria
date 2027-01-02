#!/usr/bin/env node
// The page starts without the words of any book, and brings a chapter's when it is opened.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createSampleEpub, importEpubApi, launchBrowser, createRunner, selectSubstringInBlock, startRealServer, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [];
const equal = (got, want, what) => { if (got !== want) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const chapter = (name, n) => ({ title: name, body: Array.from({ length: n }, (_, i) => `${name}, paragraph ${i + 1}: the lead found twelve fathoms of cold water over clean shingle, and the line was tallied at every half cable along the granite foreshore. A second line, let down an hour later, agreed with it.`) });
let srv = null, browser = null;
try {
  srv = await startRealServer();
  await fetch(srv.baseUrl + '/api/state', { method: 'PUT', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'type', value: { turned: false } }) });
  const book = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', chapters: [chapter('Benchmarks', 40), chapter('White Paper', 30), chapter('The Outer Skerries', 3), chapter('Fog', 3), chapter('Dusk', 3)] }), 'soundings.epub');
  const [one, two, , four] = book.texts;
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  let corpus = [], brought = [];
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname === '/api/corpus.js') corpus.push(u.search); if (u.pathname.startsWith('/api/texts')) brought.push(u.pathname + u.search); });
  const start = async hash => { await page.goto('about:blank'); corpus = []; brought = []; await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint' + hash); };
  const inPage = (fn, arg) => page.evaluate(fn, arg);
  const words = text => page.waitForSelector(`.page.reader [data-block^="${text}:"]`);
  const pressed = async key => { await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press(key); };
  // Where you are in the book, as the Reader itself says: the chapter, the paragraph, the letter.
  const place = () => inPage(() => { const f = window.AX.state.page?.flow, p = f && f.active && f.place(); return p ? p.textId + ' ' + p.block + ' ' + p.at : null; });
  const kept = () => waitForCondition(async () => { const s = await (await fetch(srv.baseUrl + '/api/state', { headers: srv.headers })).json(), p = (s.state || s)['place.' + book.work.id]; return p && [p.textId, p.block, p.at].join(' ') === await place(); }, 'The server never kept the place');
  const remembered = (key, value) => waitForCondition(async () => { const s = await (await fetch(srv.baseUrl + '/api/state', { headers: srv.headers })).json(); return (s.state || s)[key] === value; }, 'The server never kept ' + key);
  // Holds back a chapter's words until let go.
  const hold = async id => { let go; const wait = new Promise(r => { go = r; }); await page.route('**/api/texts/' + id, async r => { await wait; await r.continue(); }); return async () => { go(); await words(id); await page.unroute('**/api/texts/' + id); }; };

  // A short shelf shows the passage where you stopped, or the first one: that chapter may come, and no other.
  await check('the Library opens without the words of the books', async () => {
    await start('#library');
    await page.waitForSelector('.page.library');
    if (corpus.length !== 1 || !corpus[0].includes('mode=lean')) throw new Error('Asked for ' + corpus);
    equal(await inPage(here => window.ALEXANDRIA.texts.filter(t => t.blocks.length && t.id !== here).length, one), 0, 'Chapters brought that nobody sees');
  });

  await check('a chapter still on its way shows its book, its title and the other chapters', async () => {
    const letGo = await hold(one);
    await start('#library');
    await page.waitForSelector('.page.library');
    await inPage(async id => (await import('/ui/js/router.js')).go('#reader/' + id), one);
    await page.waitForSelector('.reader-wait >> text=Benchmarks');
    if (!(await page.locator('.reader-wait').innerText()).includes('The Northern Soundings')) throw new Error('The book is not named');
    equal(await page.locator('.page.reader [data-block]').count(), 0, 'Paragraphs before the words came');
    await letGo();
    equal(await page.locator(`.page.reader [data-block^="${one}:"]`).count() >= 40, true, 'All forty paragraphs');
    equal(await page.locator('.reader-wait').count(), 0, 'Nothing left of the waiting');
    await pressed('c'); await page.waitForSelector('.pp-row');
    equal(await page.locator('.pp-row.chapter').count(), 5, 'Chapters to choose from');
    await page.keyboard.press('Escape');
  });

  await check('the next chapter is already here when you turn to it', async () => {
    await waitForCondition(() => inPage(id => window.ALEXANDRIA.isTextLoaded(id), two), 'The next chapter was never brought');
    brought = [];
    await pressed(']');
    await page.waitForFunction(id => window.AX.state.page.flow.active.id === id, two);
    equal(brought.filter(u => u.includes(two)).length, 0, 'Requests for a chapter that was here');
  });

  await check('you are put back where you were in a chapter that has to be brought', async () => {
    await waitForCondition(async () => { if (/ t-.*:\d/.test(await place())) return true; await inPage(() => { document.querySelector('#main .page-run').scrollBy(0, 300); }); return false; }, 'Never scrolled');
    await kept(); const was = await place();
    const letGo = await hold(two);
    await start('#reader/' + two);
    await page.waitForSelector('.reader-wait', { state: 'attached' });
    await letGo();
    await waitForCondition(async () => await place() === was, 'Not put back to ' + was);
  });

  await check('a mark is saved and shown without reading the archive again', async () => {
    corpus = [];
    const first = `.page.reader [data-block^="${two}:"]`;
    await inPage(q => document.querySelector(q).scrollIntoView({ block: 'center' }), first);
    await selectSubstringInBlock(page, first, 'twelve fathoms');
    await page.locator('.selbar button', { hasText: 'Mark' }).click();
    await page.waitForSelector('mark.hl[data-a]');
    await waitForCondition(() => inPage(() => window.ALEXANDRIA.annotations.length === 1), 'Never saved');
    equal(corpus.length, 0, 'Readings of the archive');
    const same = await inPage(async () => {
      const theirs = await (await fetch('/api/corpus.json?mode=lean')).json(), A = window.ALEXANDRIA;
      const count = c => c.works.map(w => w.annotationCount).join();
      return [JSON.stringify(theirs.annotations) === JSON.stringify(A.annotations), count(theirs) === count(A), A.annotations.length, A.textOf(A.annotations[0].target).includes(A.annotations[0].quote)];
    });
    equal(same.join(), 'true,true,1,true', 'The same notes and counts as the server');
  });

  await check('reading the archive again leaves the open chapter and its marks as they are', async () => {
    const left = await inPage(async id => {
      const { refresh } = await import('/ui/js/archive.js'), { redraw } = await import('/ui/js/router.js');
      await refresh();
      const kept = window.ALEXANDRIA.isTextLoaded(id);
      redraw();
      return [kept, document.querySelectorAll('.page.reader [data-block]').length > 20, document.querySelectorAll('mark.hl[data-a]').length > 0];
    }, two);
    equal(left.join(), 'true,true,true', 'Words kept, page drawn, mark drawn');
  });

  await check('turning to another chapter while the archive is read again keeps the words of the one you turned to', async () => {
    const kept = await inPage(async ([from, to]) => {
      const { refresh } = await import('/ui/js/archive.js'), { go } = await import('/ui/js/router.js'), A = window.ALEXANDRIA;
      const real = window.fetch;
      let turned = false;
      window.fetch = async (...a) => { const res = await real(...a); if (String(a[0]).endsWith('/api/texts/' + from) && !turned) { turned = true; go('#reader/' + to); } return res; };
      try { await refresh(); } finally { window.fetch = real; }
      const words = A.isTextLoaded(to);
      go('#reader/' + from);
      return [turned, words];
    }, [two, one]);
    equal(kept.join(), 'true,true', 'Turned, and its words are here');
    await words(two);
  });

  await check('changing the light while a chapter is on its way still puts you back where you were', async () => {
    await inPage(() => { document.querySelector('#main .page-run').scrollBy(0, 700); });
    await waitForCondition(async () => / t-.*:\d/.test(await place()), 'Never scrolled');
    await kept(); const was = await place();
    const letGo = await hold(two);
    await start('#reader/' + two);
    await page.waitForSelector('.reader-wait', { state: 'attached' });
    await inPage(async () => (await import('/ui/js/themes.js')).toggleLight());
    await letGo();
    await waitForCondition(async () => await place() === was, 'Not put back to ' + was);
    await inPage(async () => (await import('/ui/js/themes.js')).toggleLight());
  });

  const graph = async () => {
    await start('#graph');
    await page.waitForSelector('.page.graph');
    await page.waitForFunction(() => [...document.querySelectorAll('iframe')].some(f => f.contentWindow && f.contentWindow.graph && document.querySelector('[data-state="ready"]')));
  };
  // From the graph's own window, as a graph does it.
  const select = async ref => {
    for (const f of page.frames()) {
      if (f === page.mainFrame() || !await f.evaluate(() => !!window.graph).catch(() => false)) continue;
      await f.evaluate(ref => window.parent.postMessage({ type: 'graph.select', node: { id: ref, kind: 'passage', title: 'A passage', by: 'book', year: null, ties: [] } }, '*'), ref);
      break;
    }
    await page.waitForSelector('.gc .mbt.main', { timeout: 5000 });
  };
  await check('a marked passage chosen in the Graph opens in the Reader before its chapter was ever read', async () => {
    await graph();
    const block = await inPage(() => window.ALEXANDRIA.annotations[0].target);
    equal(await inPage(ref => window.ALEXANDRIA.get(ref), block), null, 'The passage, before');
    await select(block);
    if (/null/.test(await page.locator('.gc').innerText())) throw new Error('It says null');
    await page.locator('.gc .mbt.main').click();
    await words(two);
    await page.waitForSelector(`[data-block="${block}"].flash, [data-block="${block}"] .flash`);
  });

  await check('a passage in a chapter of which nothing is known yet opens too', async () => {
    await graph();
    await inPage(() => { const A = window.ALEXANDRIA; A.meta.chaptersOnDemand = true; A.texts.length = 0; A.reindex(); }); // as an archive with very many chapters arrives
    await select(two + ':2');
    await page.locator('.gc .mbt.main').click();
    await words(two);
    equal(await inPage(() => location.hash), `#reader/${two}?at=${two}:2`, 'Address');
  });

  await check('the last answer opens beside its words in a chapter that has to be brought', async () => {
    const a = await inPage(() => window.ALEXANDRIA.annotations[0]), date = new Date().toISOString(), anchor = { textId: two, block: a.target, quote: a.quote };
    const turns = [{ id: 't1', by: 'you', text: 'Why twelve?', date, status: 'done' }, { id: 't2', by: 'claude', text: 'Because it was deep.', date, status: 'done' }];
    fs.mkdirSync(path.join(srv.archiveDir, 'summons'), { recursive: true });
    fs.writeFileSync(path.join(srv.archiveDir, 'summons', 's-12.json'), JSON.stringify({ id: 's-12', agent: 'claude', prompt: 'Why twelve?', date, anchor, response: ['Because it was deep.'], turns }));
    const letGo = await hold(two);
    await start('#library');
    await page.waitForSelector('.page.library');
    await inPage(async ({ id, block, quote }) => {
      (await import('/ui/js/store.js')).store.set('lastAnswer', { id: 's-12', agent: 'claude', prompt: 'Why twelve?', gloss: 'Because it was deep.', hash: '#reader/' + id, target: block, textId: id, quote });
      (await import('/ui/js/ask.js')).showLastAnswer();
    }, { id: two, block: a.target, quote: a.quote });
    await page.waitForSelector('.reader-wait', { state: 'attached' });
    await letGo();
    await page.locator('.dlg', { hasText: 'Because it was deep.' }).waitFor({ timeout: 5000 });
  });

  await check('when that chapter cannot be brought at first, the answer comes with its words', async () => {
    const url = '**/api/texts/' + two;
    await page.route(url, r => r.abort());
    await start('#library');
    await page.waitForSelector('.page.library');
    await inPage(async () => { (await import('/ui/js/ask.js')).showLastAnswer(); });
    const again = page.locator('.live-empty button', { hasText: 'Try again' });
    await again.waitFor();
    equal(await page.locator('.dlg').count(), 0, 'Answers standing over Try again');
    await page.unroute(url);
    await again.click();
    await page.locator('.dlg', { hasText: 'Because it was deep.' }).waitFor({ timeout: 5000 });
  });

  await check('a note taken away while the archive is read stays away', async () => {
    const left = await inPage(async () => {
      const { refresh } = await import('/ui/js/archive.js'), { removeNote, addNote } = await import('/ui/js/notes.js'), A = window.ALEXANDRIA, a = A.annotations[0];
      await Promise.all([refresh(), removeNote(a.id)]);
      const gone = A.annotations.length;
      await Promise.all([refresh(), addNote({ textId: a.textId, block: a.target, start: a.start, end: a.end, quote: a.quote, kind: 'mark', note: '' })]);
      return [gone, A.annotations.length, A.get(a.workId).annotationCount];
    });
    equal(left.join(), '0,1,1', 'Notes after removing, after adding, and counted');
  });

  await check('a chapter that could not be brought says so, and can be tried again', async () => {
    const url = '**/api/texts/' + four;
    await page.route(url, r => r.abort());
    await start('#reader/' + four);
    await page.locator('.live-empty button', { hasText: 'Try again' }).waitFor();
    await page.unroute(url);
    await page.locator('.live-empty button').click();
    await words(four);
    await remembered('last.reader', four);
  });

  await check('an address of a chapter that is not in the archive opens the one you had last', async () => {
    await start('#reader/t-nothing-of-the-kind-1');
    await words(four);
  });

  await check('Settings shows each theme with words from the book you were reading', async () => {
    await start('#settings/look');
    await page.waitForFunction(() => { const all = [...document.querySelectorAll('.look')]; return all.length > 5 && /twelve fathoms/.test(document.querySelector('.look-lectern .look-words')?.textContent || ''); }, null, { timeout: 5000 });
  });

  await check('Search finds a chapter by its name', async () => {
    await start('#library');
    await page.waitForSelector('.page.library');
    await page.keyboard.press('g');
    await page.locator('#finder input').fill('soundings skerries');
    await page.locator('.fi-hit', { hasText: 'Skerries' }).first().click();
    await words(book.texts[2]);
  });

  await check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(finish() ? 1 : 0);
