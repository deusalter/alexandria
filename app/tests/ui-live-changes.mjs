#!/usr/bin/env node
// What another window, an agent or your own editor writes appears by itself, and never takes anything from under your hands.
import fs from 'node:fs';
import path from 'node:path';
import { saveDiscovery } from '../server/connections/store.mjs';
import { authenticateContext, createSampleEpub, importEpubApi, launchBrowser, createRunner, selectSubstringInBlock, startRealServer, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [];
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const book = title => createSampleEpub({ title, chapters: [{ title: 'Benchmarks', body: Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}: the lead found twelve fathoms of cold water over clean shingle.`) }] });
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const { texts: [one] } = await importEpubApi(srv.baseUrl, book('The Northern Soundings'), 'soundings.epub');
  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(page.context(), srv);
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
  let read = 0;
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/corpus.js') read++; });
  const send = async (method, url, body) => (await fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  const listening = () => page.waitForFunction(() => performance.getEntriesByType('resource').length && window.__heard, null, { timeout: 10000 });
  await page.addInitScript(() => {
    const Plain = window.EventSource;
    window.EventSource = class extends Plain { constructor(...a) { super(...a); this.addEventListener('ready', () => { window.__heard = (window.__heard || 0) + 1; }); this.addEventListener('change', e => { window.__told = (window.__told || 0) + 1; (window.__news ||= []).push(...JSON.parse(e.data).changes.map(c => [c.kind, c.action, c.id].join(' '))); }); } };
  });
  const start = async hash => { await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint' + hash); await listening(); read = 0; };
  const onPage = text => page.waitForFunction(t => document.getElementById('main').innerText.toLowerCase().includes(t.toLowerCase()), text, { timeout: 10000 });
  /** Does something in another window, waits until this one was told, and longer than it waits before it tries again. */
  const elsewhere = async doing => {
    const before = await page.evaluate(() => window.__told || 0), done = await doing();
    await page.waitForFunction(n => (window.__told || 0) > n, before, { timeout: 10000 });
    await page.waitForTimeout(1500);
    return done;
  };
  const known = id => page.waitForFunction(i => !!window.ALEXANDRIA.get(i), id, { timeout: 10000 });
  const marks = n => page.waitForFunction(k => new Set([...document.querySelectorAll('mark.hl[data-a]')].map(m => m.dataset.a)).size === k, n, { timeout: 10000 });
  const mark = (n, quote = 'twelve fathoms') => send('POST', '/api/annotations', { textId: one, block: n, start: `Paragraph ${n}: the lead found `.length, end: `Paragraph ${n}: the lead found ${quote}`.length, quote, kind: 'mark' });

  await check('a book added elsewhere stands on the shelf', async () => {
    await start('#library');
    await importEpubApi(srv.baseUrl, book('Fog Over Skerries'), 'fog.epub');
    await onPage('Fog Over Skerries');
  });

  await check('what was added while the page was being opened, before it listened, is there too', async () => {
    let go; const held = new Promise(r => { go = r; }); await page.route('**/api/session/ticket?target=events', async r => { await held; await r.continue(); });
    await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#library'); await onPage('Fog Over Skerries');
    await importEpubApi(srv.baseUrl, book('Between Tides'), 'between.epub'); go(); await onPage('Between Tides'); await page.unroute('**/api/session/ticket?target=events');
  });

  await check('a menu you have open stays open, and the shelf is drawn again after it', async () => {
    const order = page.getByRole('button', { name: /^Order/ });
    await order.click();
    await elsewhere(() => importEpubApi(srv.baseUrl, book('Low Water'), 'low.epub'));
    equal(await order.getAttribute('aria-expanded'), 'true', 'The menu');
    await page.keyboard.press('Escape');
    await onPage('Low Water');
  });

  await check('the book you are pressing when another one comes is the one you get', async () => {
    const book1 = page.locator('.shelf [role=option][aria-selected=false]').first(), id = await book1.getAttribute('id'), b = await book1.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
    await elsewhere(() => importEpubApi(srv.baseUrl, book('Spring Tide'), 'spring.epub'));
    await page.mouse.up();
    await page.waitForFunction(id => document.getElementById(id)?.getAttribute('aria-selected') === 'true', id);
    await onPage('Spring Tide');
  });

  await check('a book that came while you pressed one is there when the press ends in something else, a drag or a menu', async () => {
    const b = await page.locator('.shelf [role=option][aria-selected=false]').first().boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
    await elsewhere(() => importEpubApi(srv.baseUrl, book('Neap Tide'), 'neap.epub'));
    equal(await page.getByText('Neap Tide').count(), 0, 'The book on the shelf while you press');
    await page.evaluate(() => document.querySelector('.shelf').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
    await onPage('Neap Tide');
    await page.mouse.up();
  });

  await check('the classic you chose stays chosen, with the keyboard on the shelf, when another is added elsewhere', async () => {
    await start('#library/classics');
    await page.waitForSelector('.shelf .offered');
    await page.locator('.shelf').focus(); await page.keyboard.press('End');
    const title = await page.locator('.lib-title').innerText(), outlines = await page.locator('.shelf .offered').count();
    const { books } = await (await fetch(srv.baseUrl + '/api/starters', { headers: srv.headers })).json();
    await send('POST', '/api/starters/' + books[1].name);
    await page.waitForFunction(n => document.querySelectorAll('.shelf .offered').length === n - 1, outlines);
    equal(await page.locator('.lib-title').innerText(), title, 'The one chosen');
    equal(await page.evaluate(() => document.activeElement === document.querySelector('.shelf')), true, 'The keyboard is on the shelf');
  });

  await check('an entry written with another editor appears among your days', async () => {
    await start('#human-memory');
    const dir = path.join(srv.archiveDir, 'memory', 'yours');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '2026-03-04-the-harbour.md'), '---\ntitle: The harbour at low water\ndate: 2026-03-04\n---\n\nThe chain lay bare to the third ring.\n');
    await onPage('The harbour at low water');
  });

  await check('a quick note shows at once while the box for today is empty, and the cursor stays in it', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'yours'), before = new Set(fs.readdirSync(dir)), made = () => fs.readdirSync(dir).filter(f => !before.has(f));
    await start('#human-memory');
    const d = new Date(), date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const title = `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'long' })} ${d.getFullYear()}`, quick = body => send('POST', '/api/memory', { date, title, body });
    const today = page.locator('.today .db-write');
    await today.click(); await quick('Slipped in from the slip.'); await onPage('Slipped in from the slip.');
    equal(await page.evaluate(() => document.activeElement.matches('.today .db-write') && !document.activeElement.value), true, 'The cursor, in the empty box for today');
    // Words typed just before the days are drawn again stay in today's place.
    await page.keyboard.type('Mine, just typed');
    await quick('Slipped in while you wrote.');
    await page.evaluate(() => document.activeElement.blur());
    await onPage('Slipped in while you wrote.');
    await waitForCondition(() => page.evaluate(() => { const t = document.querySelector('.today'); return (t.querySelector('textarea')?.value || t.innerText).includes('Mine, just typed'); }), 'Your words are in today’s place');
    await waitForCondition(() => made().some(f => fs.readFileSync(path.join(dir, f), 'utf8').includes('Mine, just typed')), 'Your words are saved');
    await start('#library'); // today is left as it was found
    for (const f of made()) fs.rmSync(path.join(dir, f));
  });

  await check('a box you emptied keeps your undo, and a slow first save is shown once', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'yours'), before = new Set(fs.readdirSync(dir)), made = () => fs.readdirSync(dir).filter(f => !before.has(f));
    const d = new Date(), date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const title = `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'long' })} ${d.getFullYear()}`, quick = body => send('POST', '/api/memory', { date, title, body });
    await start('#human-memory');
    const today = page.locator('.today .db-write');
    await today.click(); await page.keyboard.type('Second thoughts'); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
    await elsewhere(() => quick('Slipped in over an emptied box.'));
    await page.keyboard.press('Control+z');
    equal(await today.inputValue(), 'Second thoughts', 'Your words, undone back');
    let answer; const held = new Promise(done => { answer = done; });
    await page.route('**/api/memory', async r => { if (r.request().method() === 'POST') { const got = await r.fetch(); await held; await r.fulfill({ response: got }); } else await r.fallback(); });
    await page.evaluate(() => document.activeElement.blur());
    await onPage('Slipped in over an emptied box.');
    const times = () => page.evaluate(() => { const db = document.querySelector('.db'); return [db.innerText, ...[...db.querySelectorAll('textarea')].map(t => t.value)].join('\n').split('Second thoughts').length - 1; });
    equal(await times(), 1, 'Times your words are shown while they are on their way');
    const answered = page.waitForResponse(r => r.url().endsWith('/api/memory') && r.request().method() === 'POST');
    answer(); await answered; await page.unroute('**/api/memory');
    await waitForCondition(() => made().some(f => fs.readFileSync(path.join(dir, f), 'utf8').includes('Second thoughts')), 'Your words are saved');
    await start('#library');
    for (const f of made()) fs.rmSync(path.join(dir, f));
  });

  await check('a box emptied while its first save is on the way stays empty', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'yours'), before = new Set(fs.readdirSync(dir)), made = () => fs.readdirSync(dir).filter(f => !before.has(f));
    const d = new Date(), date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const title = `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'long' })} ${d.getFullYear()}`;
    await start('#human-memory');
    let answer; const held = new Promise(done => { answer = done; });
    await page.route('**/api/memory', async r => { if (r.request().method() === 'POST') { const got = await r.fetch(); await held; await r.fulfill({ response: got }); } else await r.fallback(); });
    const asked = page.waitForRequest(r => r.url().endsWith('/api/memory') && r.method() === 'POST');
    await page.locator('.today .db-write').click(); await page.keyboard.type('Never mind this'); await asked;
    await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
    await elsewhere(() => send('POST', '/api/memory', { date, title, body: 'Slipped in during a slow save.' }));
    await page.evaluate(() => document.activeElement.blur());
    await onPage('Slipped in during a slow save.');
    const shown = () => page.evaluate(() => { const db = document.querySelector('.db'); return [db.innerText, ...[...db.querySelectorAll('textarea')].map(t => t.value)].join('\n').includes('Never mind this'); });
    equal(await shown(), false, 'The words you took out, while their save is on the way');
    const answered = page.waitForResponse(r => r.url().endsWith('/api/memory') && r.request().method() === 'POST');
    answer(); await answered; await page.unroute('**/api/memory');
    await waitForCondition(() => made().every(f => !fs.readFileSync(path.join(dir, f), 'utf8').includes('Never mind this')), 'The file is emptied');
    await page.waitForTimeout(1000);
    equal(await shown(), false, 'The words you took out, once the save has landed');
    await start('#library');
    for (const f of made()) fs.rmSync(path.join(dir, f));
  });

  await check('what you write today is left alone, and what came meanwhile is there after it, with your words', async () => {
    await start('#human-memory');
    const today = page.locator('.today .db-write');
    await today.click(); await page.keyboard.type('Half a thou');
    await page.evaluate(() => { window.__box = document.activeElement; });
    await elsewhere(async () => fs.writeFileSync(path.join(srv.archiveDir, 'memory', 'yours', '2026-03-05-the-buoy.md'), '---\ntitle: The buoy came back\ndate: 2026-03-05\n---\n\nGreen side up.\n'));
    equal(await page.evaluate(() => window.__box.isConnected && document.activeElement === window.__box), true, 'The field you write in');
    await page.keyboard.type('ght'); await page.evaluate(() => document.activeElement.blur());
    await onPage('The buoy came back');
    await waitForCondition(() => page.evaluate(() => { const t = document.querySelector('.today'); return (t.querySelector('textarea')?.value || t.innerText).includes('Half a thought'); }), 'Your words are there');
  });

  await check('what you write today stays on the page when the archive was read just before it was saved, and follows another editor after that', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'yours'), says = words => waitForCondition(() => page.evaluate(w => { const t = document.querySelector('.today'); return (t.querySelector('textarea')?.value || t.innerText).includes(w); }, words), `Today says "${words}"`);
    const mine = () => fs.readdirSync(dir).map(f => path.join(dir, f)).find(f => fs.readFileSync(f, 'utf8').includes('Half a thought'));
    await waitForCondition(mine, 'What you wrote before is saved');
    for (let was = -1, now; (now = await page.evaluate(() => window.__told || 0)) !== was; was = now) await page.waitForTimeout(700); // and told of: a file that comes in the same moment is taken for this window's (#31)
    let go; const held = new Promise(r => { go = r; }); let read = false;
    await page.route('**/api/corpus.js*', async r => { const got = await r.fetch({ headers: { ...r.request().headers(), ...srv.headers } }); if (!read) { read = true; await held; } await r.fulfill({ response: got }); });
    try {
      fs.writeFileSync(path.join(dir, '2026-03-07-the-ferry.md'), '---\ntitle: The ferry was late\ndate: 2026-03-07\n---\n\nFog.\n');
      await waitForCondition(() => read, 'The archive is read before the save', 10000);
      await page.locator('.today .sheet').click(); await page.locator('.today .md-edit').waitFor(); await page.keyboard.press('End');
      const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/api/memory/'));
      await page.keyboard.type(' and the rest of it'); await page.evaluate(() => document.activeElement.blur());
      await saved; go();
      await onPage('The ferry was late'); await says('Half a thought and the rest of it');
    } finally { go(); await page.unroute('**/api/corpus.js*'); }
    fs.writeFileSync(mine(), fs.readFileSync(mine(), 'utf8').replace('Half a thought', 'A whole thought'));
    await says('A whole thought and the rest of it');
  });

  await check('a note you have open is not drawn again, and your days have what came when you go back to them', async () => {
    await start('#human-memory/new/');
    const title = page.locator('.nt-leaf textarea').first();
    await title.click(); await page.keyboard.type('Tide tables');
    await page.evaluate(() => { window.__title = document.activeElement; });
    await elsewhere(async () => fs.writeFileSync(path.join(srv.archiveDir, 'memory', 'yours', '2026-03-06-the-lamp.md'), '---\ntitle: The lamp was mended\ndate: 2026-03-06\n---\n\nIt burns.\n'));
    equal(await page.evaluate(() => window.__title.isConnected && document.activeElement === window.__title && window.__title.value), 'Tide tables', 'The note');
    await page.evaluate(() => { location.hash = '#human-memory'; });
    await onPage('The lamp was mended');
  });

  await check('a mark made elsewhere appears in the open chapter, where you are in it', async () => {
    await start('#reader/' + one);
    await page.waitForSelector('.page.reader [data-block]');
    await page.evaluate(() => { document.querySelector('.page-run').scrollTop = 300; });
    await mark(2);
    await marks(1);
    await waitForCondition(() => page.evaluate(() => Math.abs(document.querySelector('.page-run').scrollTop - 300) <= 30), 'The page moved');
  });

  await check('what an agent says about the chapter you read comes into the margin, changes there and goes, and what you opened stays open', async () => {
    const mind = path.join(srv.archiveDir, 'memory', 'agents', 'claude'), talks = path.join(srv.archiveDir, 'summons'), long = 'The lead counts what the eye cannot. '.repeat(9).trim();
    const reading = (n, text, at = n) => ({ id: 'cl-i-' + n, agent: 'claude', kind: 'interpretation', date: '2026-01-02', target: `${one}:${at}`, title: 'Reading ' + n, text });
    const says = async (...all) => { fs.mkdirSync(mind, { recursive: true }); fs.writeFileSync(path.join(mind, 'interpretations.jsonl'), all.map(x => JSON.stringify(x) + '\n').join('')); };
    const glosses = page.locator('.page.reader .margin.left .gloss, .page.reader .gloss.under'), has = (text, n = 1) => waitForCondition(async () => await glosses.filter({ hasText: text }).count() === n, `“${text}” should stand there ${n} times`, 10000);
    await start('#reader/' + one);
    await page.waitForSelector('.page.reader [data-block]');
    await page.evaluate(() => { document.querySelector('.page-run').scrollTop = 300; document.querySelector('.page.reader [data-block]').kept = true; });
    await says(reading(2, long));
    await has('Reading 2');
    const first = glosses.filter({ hasText: 'Reading 2' });
    await first.getByRole('button', { name: 'Read the rest' }).click({ scroll: 'none' });   // Playwright scrolls the page itself when it has to try a click again
    await first.evaluate(e => { e.yours = true; });
    await says(reading(2, long), reading(4, 'Fathoms are arms held out.'));
    await has('arms held out');
    equal(await first.evaluate(e => [e.yours === true, e.querySelector('.gloss-toggle').getAttribute('aria-expanded'), document.activeElement === e.querySelector('.gloss-toggle')]), [true, 'true', true], 'What you opened stays open, with the keyboard on it');
    // A word changed far down, past what stands there before you open it.
    await says(reading(2, long), reading(5, 'A second one about the same paragraph.', 2));
    await has('A second one');
    await says(reading(2, long.replace(/cannot\.$/, 'could never count.')), reading(5, 'A second one about the same paragraph.', 2));
    await has('could never count.');
    equal(await first.evaluate(e => [e.querySelector('.gloss-toggle').getAttribute('aria-expanded'), document.activeElement === e.querySelector('.gloss-toggle'), e.getBoundingClientRect().top < [...document.querySelectorAll('.page.reader .gloss')].find(x => x.textContent.includes('A second one')).getBoundingClientRect().top]), ['true', true, true], 'It changed where it stood: open, with the keyboard on it, above the second one');
    fs.mkdirSync(talks, { recursive: true });
    const talk = answer => fs.writeFileSync(path.join(talks, 's-9100.json'), JSON.stringify({ id: 's-9100', agent: 'claude', date: '2026-01-02T03:04:05.000Z', prompt: 'How deep is it?', response: [answer], anchor: { textId: one, block: `${one}:3`, quote: 'twelve fathoms' } }));
    talk('Twelve fathoms, at low water.');
    await has('at low water');
    talk('Fourteen, when the tide is in.');
    await has('when the tide is in'); await has('at low water', 0);
    await says(reading(2, long), reading(4, 'Fathoms are ropes let down.'));
    await has('ropes let down'); await has('arms held out', 0);
    await says(reading(2, long));
    await has('Reading 4', 0); await has('Reading 2');
    equal(await page.evaluate(() => [document.querySelector('.page.reader [data-block]').kept === true, Math.abs(document.querySelector('.page-run').scrollTop - 300) <= 30]), [true, true], 'The page was not set again and did not move');
    // A claim you took stands there once, however often something comes after it.
    const taken = path.join(srv.archiveDir, 'proposals'), claim = { id: 'pn-9100', status: 'accepted', by: 'claude', agent: 'claude', target: `${one}:3`, note: 'The keeper counts in fathoms.', reason: 'e-9100: a claim', date: '2026-01-02' };
    fs.mkdirSync(taken, { recursive: true });
    fs.writeFileSync(path.join(taken, 'notes.jsonl'), JSON.stringify(claim) + '\n');
    await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('errands'));
    await has('counts in fathoms');
    for (const n of [6, 7]) {
      await says(reading(2, long), reading(n, 'One more, number ' + n + '.'));
      await has('One more, number ' + n);
      await has('counts in fathoms');
    }
    fs.rmSync(path.join(taken, 'notes.jsonl'));
    await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('errands'));
    await has('counts in fathoms', 0);
    await says(); fs.rmSync(path.join(talks, 's-9100.json'));
    await has('Reading 2', 0); await has('when the tide is in', 0);
  });

  await check('a conversation that went on in another window while its card was open here goes on here too once you close it, and one taken away goes', async () => {
    const talks = path.join(srv.archiveDir, 'summons'), file = path.join(talks, 's-9200.json'), third = `.page.reader [data-block="${one}:3"]`;
    const talk = (...followups) => ({ id: 's-9200', agent: 'claude', date: '2026-01-02T03:04:05.000Z', surface: 'reader', prompt: 'How deep is it?', response: ['Twelve fathoms, at low water.'], followups,
      turns: [{ who: 'you', text: 'How deep is it?' }, { who: 'claude', text: 'Twelve fathoms, at low water.' }, ...followups].map(({ who, text }, i) => ({ id: 'turn-' + (i + 1), by: who, text, status: 'done' })), anchor: { textId: one, block: `${one}:3`, quote: 'clean shingle' } });
    const keep = (...followups) => { fs.mkdirSync(talks, { recursive: true }); fs.writeFileSync(file, JSON.stringify(talk(...followups))); };
    const glosses = page.locator('.page.reader .margin.left .gloss'), has = (text, n = 1) => waitForCondition(async () => await glosses.filter({ hasText: text }).count() === n, `“${text}” should stand there ${n} times`, 10000);
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await page.route('**/api/summon', r => { keep(); return r.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }, body: `event: done\ndata: ${JSON.stringify({ summon: talk() })}\n\n` }); });
    // Here the check writes what the server writes when an agent answers. A file that is gone before the server has looked was never
    // there for it, and nobody is told: so the next thing is done to it only when this window was told of the last.
    const told = what => page.waitForFunction(w => window.__news?.includes('summons ' + w + ' s-9200'), what);
    const ask = async () => {
      await start('#reader/' + one);
      await page.waitForSelector(third);
      await selectSubstringInBlock(page, third, 'clean shingle');
      await page.keyboard.press('@');
      await page.locator('.margin.left .dl-line').fill('How deep is it?');
      await page.locator('.margin.left .dl-line').press('Enter');
      await page.waitForFunction(() => document.querySelector('.margin.left .dlg .ans-body')?.innerText.includes('at low water'));
      await told('added');
    };
    const words = await (async () => { await start('#reader/' + one); return page.locator(third).innerText(); })();
    try {
      await ask();
      await elsewhere(async () => { keep({ who: 'you', text: 'And at high water?' }, { who: 'claude', text: 'Fourteen, when the tide is in.' }); await told('updated'); });
      await page.keyboard.press('Escape');
      await has('when the tide is in'); await has('at low water', 0);
      fs.rmSync(file);
      await has('when the tide is in', 0);
      await ask();
      await elsewhere(async () => { fs.rmSync(file); await told('removed'); });
      await page.keyboard.press('Escape');
      await has('at low water', 0);
      equal(await page.evaluate(s => [document.querySelectorAll('.page.reader .asked').length, document.querySelector(s).innerText], third), [0, words], 'The words it was about are not marked any more, and whole');
    } finally { await page.unroute('**/api/agents'); await page.unroute('**/api/summon'); fs.rmSync(file, { force: true }); }
  });

  await check('a note made, changed and removed elsewhere is followed beside its words, and the page is not set again', async () => {
    await page.evaluate(() => { window.__line = document.querySelector('.page.reader [data-block$=":1"]'); });
    const { annotation } = await send('POST', '/api/annotations', { textId: one, block: 3, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'From the other window' });
    const note = page.locator(`.note[data-a="${annotation.id}"] .nt`);
    await note.waitFor(); equal(await note.innerText(), 'From the other window', 'The note');
    await send('PATCH', '/api/annotations/' + annotation.id, { note: 'Said better', kind: 'note' });
    await page.waitForFunction(id => document.querySelector(`.note[data-a="${id}"] .nt`)?.innerText === 'Said better', annotation.id);
    await page.route('**/api/annotations/' + annotation.id, r => r.abort()); // what you type cannot be saved
    await note.click(); await page.keyboard.press('End'); await page.keyboard.type(', by you');
    await page.keyboard.press('Escape'); await page.waitForSelector('.nt[data-unsaved]');
    await elsewhere(() => send('DELETE', '/api/annotations/' + annotation.id));
    const yours = page.locator('.nt', { hasText: 'Said better, by you' });
    equal(await yours.count(), 1, 'Your words');
    await page.unroute('**/api/annotations/' + annotation.id);
    await yours.click(); await page.keyboard.press('End'); await page.keyboard.type(' alone'); await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.ALEXANDRIA.annotations.some(a => a.note === 'Said better, by you alone'));
    equal(await page.locator('.nt[data-unsaved]').count(), 0, 'Notes not saved');
    const gone = (await send('POST', '/api/annotations', { textId: one, block: 5, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Soon away' })).annotation;
    await page.waitForSelector(`.note[data-a="${gone.id}"]`);
    await send('DELETE', '/api/annotations/' + gone.id);
    await page.waitForSelector(`.note[data-a="${gone.id}"]`, { state: 'detached' });
    equal(await page.evaluate(() => window.__line.isConnected), true, 'The first line is the same one');
  });

  await check('a note emptied elsewhere can be written again there, and does not come back when its mark is removed', async () => {
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 7, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Emptied later' });
    const there = page.locator(`.note[data-a="${id}"]`), marked = page.locator(`.page.reader mark[data-a~="${id}"]`), change = (note, kind) => send('PATCH', '/api/annotations/' + id, { note, kind });
    await there.waitFor();
    await change('', 'mark'); await there.waitFor({ state: 'detached' });
    await change('Written again', 'note'); await there.getByText('Written again').waitFor();
    await change('', 'mark'); await there.waitFor({ state: 'detached' });
    await marked.first().click(); await page.waitForSelector('.selbar:not([hidden])');
    await send('DELETE', '/api/annotations/' + id);
    await marked.first().waitFor({ state: 'detached' });
    equal(await page.locator('.page.reader mark[data-a*="draft-"]').count(), 0, 'Marks that came back');
    equal(await page.evaluate(() => JSON.stringify(localStorage).includes('Emptied later') || JSON.stringify(localStorage).includes('Written again')), false, 'Kept to be written again');
    equal(await page.locator('.selbar:not([hidden])').count(), 0, 'What stood over the mark');
  });

  await check('a note you are writing keeps your words and your caret when it is changed elsewhere, and both are shown', async () => {
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 8, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Low water' });
    const at = `.note[data-a="${id}"]`, words = page.locator(at + ' .nt'), theirs = page.locator(at + ' .nc-body'), elsewhereSays = note => send('PATCH', '/api/annotations/' + id, { note, kind: 'note' });
    const kept = async () => (await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json()).annotations.filter(a => a.target === one + ':8').map(a => a.note).sort().join(' | ');
    const keeps = async (text, what) => { try { await waitForCondition(async () => (await kept()) === text, ''); } catch { throw new Error(`${what}: "${await kept()}" instead of "${text}"`); } };
    const hand = () => page.evaluate(at => { const el = document.querySelector(at + ' .nt'), s = getSelection(), r = document.createRange(); r.selectNodeContents(el); r.setEnd(s.focusNode, s.focusOffset); return [document.activeElement === el, r.toString(), el.innerText]; }, at);
    await words.waitFor();
    await elsewhereSays('Low water, at six'); await words.getByText('Low water, at six').waitFor();
    await words.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' or so');
    await keeps('Low water, at six or so', 'After a change from elsewhere your own is saved');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft'); // the caret stands inside your words
    const was = await hand(); equal(was, [true, 'Low water, at six', 'Low water, at six or so'], 'Where you are');
    await elsewhere(() => elsewhereSays('High water'));
    equal(await hand(), was, 'Your words and your caret, when it was changed elsewhere');
    await page.keyboard.type(' today'); await theirs.waitFor();
    equal(await hand(), [true, 'Low water, at six today', 'Low water, at six today or so'], 'Your words and your caret, beside the other ones');
    equal([await theirs.innerText(), await kept()], ['High water', 'High water'], 'The other words');
    await page.keyboard.press('Escape');
    await elsewhereSays('Slack water'); await theirs.getByText('Slack water').waitFor();
    equal(await words.innerText(), 'Low water, at six today or so', 'Your words, when it was changed there again');
    await page.locator(at + ' .nc-acts button', { hasText: 'Use newer' }).click();
    equal(await words.innerText(), 'Slack water', 'The newest, when you choose it');
    await words.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' now'); await page.keyboard.press('Escape');
    await keeps('Slack water now', 'Written on after choosing');
    // Changed there while you write, and then removed there: your words are a new note of yours.
    await words.click(); await page.keyboard.press('Control+End');
    await elsewhere(() => elsewhereSays('Ebb')); await page.keyboard.type(', mine'); await theirs.waitFor(); await page.keyboard.press('Escape');
    await send('DELETE', '/api/annotations/' + id);
    await keeps('Slack water now, mine', 'Your words, when the note was removed there'); // saved by itself, and maybe under the old id
    await page.waitForFunction(() => !document.querySelector('.note[data-a^="draft-"], .note-conflict'));
    const mine = page.locator('.note', { hasText: 'Slack water now, mine' });
    equal([await mine.count(), await mine.locator('.note-conflict').count()], [1, 0], 'Your note, with nothing left to choose');
    await mine.locator('.nt').click(); await page.keyboard.press('Control+End'); await page.keyboard.type('!'); await page.keyboard.press('Escape');
    await keeps('Slack water now, mine!', 'Your note');
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); // nothing is still to be saved
    await send('DELETE', '/api/annotations/' + await mine.getAttribute('data-a')); await mine.waitFor({ state: 'detached' });
  });

  await check('what you write while Keep both is saving goes into your copy, and the other two words wait for it', async () => {
    await start('#reader/' + one); await page.waitForSelector('.page.reader [data-block]');
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 9, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Ours' });
    const at = `.note[data-a="${id}"]`, words = page.locator(at + ' .nt'), choose = name => page.locator(at + ' .nc-acts button', { hasText: name });
    const onDisk = async () => (await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json()).annotations.filter(a => a.target === one + ':9').map(a => a.note).sort();
    await words.waitFor(); await words.click(); await page.keyboard.press('Control+End');
    await elsewhere(() => send('PATCH', '/api/annotations/' + id, { note: 'Theirs', kind: 'note' }));
    await page.keyboard.type(', mine'); await choose('Keep both').waitFor();
    let answer; const held = new Promise(done => { answer = done; });
    await page.route('**/api/annotations', async r => { if (r.request().method() === 'POST') await held; await r.continue(); });
    await choose('Keep both').click();
    await words.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' and late');
    await choose('Keep mine').click(); await choose('Use newer').click();
    await words.click(); await page.keyboard.press('Control+End');
    answer(); await page.locator(at + ' .note-conflict').waitFor({ state: 'detached' });
    await page.unroute('**/api/annotations');
    await page.keyboard.type(', still'); await page.keyboard.press('Escape');
    try { await waitForCondition(async () => JSON.stringify(await onDisk()) === JSON.stringify(['Ours, mine and late, still', 'Theirs']), ''); }
    catch { throw new Error('On disk: ' + JSON.stringify(await onDisk())); }
    equal(await words.innerText(), 'Theirs', 'The other words, where they stood');
    for (const x of await page.locator('.note[data-a]').evaluateAll(all => all.map(n => n.dataset.a))) await send('DELETE', '/api/annotations/' + x);
    await page.waitForSelector('.note[data-a]', { state: 'detached' });
  });

  await check('a note you remove does not come back while it is on its way out, and Undo brings it once, whatever comes from elsewhere', async () => {
    await start('#reader/' + one); await page.waitForSelector('.page.reader [data-block]');
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 5, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Out and in again' });
    const mine = page.locator('.note', { hasText: 'Out and in again' }), made = []; await mine.waitFor();
    const during = async (url, act, n) => { // what comes while the server's answer is still on its way here
      let answer; const held = new Promise(done => { answer = done; }), there = new Promise(done => { page.route(url, async r => { const got = act.before ? null : await r.fetch(); done(); await held; await (got ? r.fulfill({ response: got }) : r.continue()); }); });
      await act(); await there;
      const { annotation } = await send('POST', '/api/annotations', { textId: one, block: 6, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Meanwhile ' + n }); made.push(annotation.id);
      await page.locator('.note', { hasText: 'Meanwhile ' + n }).waitFor(); const seen = await mine.count();
      answer(); await page.locator('.read-status', { hasText: act.said }).waitFor({ state: act.said ? 'visible' : 'attached' }); await page.unroute(url); return seen;
    };
    const out = () => mine.getByRole('button', { name: 'Remove' }).press('Enter'); out.before = true; out.said = 'Note removed.';
    equal([await during('**/api/annotations/' + id + '*', out, 'one'), await mine.count()], [0, 0], 'Removed');
    const undo = () => page.locator('.read-status button', { hasText: 'Undo' }).press('Enter'); undo.said = '';
    await during('**/api/annotations/*/restore', undo, 'two'); await mine.first().waitFor(); await page.waitForTimeout(300);
    equal([await mine.count(), await page.evaluate(() => window.ALEXANDRIA.annotations.filter(a => a.note === 'Out and in again').length)], [1, 1], 'Brought back');
    for (const x of [id, ...made]) await send('DELETE', '/api/annotations/' + x);
    for (const x of [id, ...made]) await page.waitForSelector(`.note[data-a="${x}"]`, { state: 'detached' });
  });

  await check('a note removed elsewhere while your words for it are on their way: they are kept, and saved as a new note', async () => {
    await start('#reader/' + one); await page.waitForSelector('.page.reader [data-block]');
    const onDisk = async () => { const { annotations } = await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json(); return annotations.filter(a => /^Late/.test(a.note || '')).map(a => a.note); };
    for (const first of [true, false]) { // the archive had your words before it was removed, or never got them
      const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 7, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Late' });
      const words = page.locator('.note .nt', { hasText: 'Late' }), url = '**/api/annotations/' + id + '*'; await words.waitFor();
      let answer; const held = new Promise(done => { answer = done; }), gone = new Promise(done => page.route(url, async r => { const got = first ? await r.fetch() : null; done(); await held; await (got ? r.fulfill({ response: got }) : r.continue()); }));
      await words.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(', and mine'); await page.keyboard.press('Escape'); await gone;
      await send('DELETE', '/api/annotations/' + id);
      await page.waitForSelector(`.note[data-a="${id}"]`, { state: 'detached' });
      equal(await words.innerText(), 'Late, and mine', 'Your words meanwhile');
      answer(); await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')) && !document.querySelector('.note[data-a^="draft-"]'));
      await page.unroute(url);
      equal([await onDisk(), await words.allInnerTexts(), await page.evaluate(() => window.ALEXANDRIA.annotations.filter(a => /^Late/.test(a.note || '')).length)], [['Late, and mine'], ['Late, and mine'], 1], 'On disk, on the page and in the window');
      const now = await page.locator('.note', { hasText: 'Late' }).getAttribute('data-a');
      await send('DELETE', '/api/annotations/' + now); await words.waitFor({ state: 'detached' });
    }
  });

  await check('a note removed elsewhere while you write in it is saved as a new one when you leave it', async () => {
    const { annotation: { id } } = await send('POST', '/api/annotations', { textId: one, block: 7, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: 'Last' });
    const words = page.locator('.note .nt', { hasText: 'Last' }); await words.waitFor(); await words.click(); await page.keyboard.press('Control+End');
    await page.route('**/api/annotations/' + id + '*', r => r.abort()); await page.keyboard.type(' of all'); await page.locator('.note .nt[data-unsaved]').waitFor();
    await send('DELETE', '/api/annotations/' + id); await page.unroute('**/api/annotations/' + id + '*'); await page.keyboard.press('Escape');
    await page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')) && !document.querySelector('.note[data-a^="draft-"], .nt[data-unsaved]')); // the new one may be given the old id
    equal(await words.allInnerTexts(), ['Last of all'], 'Your words');
    const now = await page.locator('.note', { hasText: 'Last of all' }).getAttribute('data-a'), { annotations } = await (await fetch(srv.baseUrl + '/api/corpus.json', { headers: srv.headers })).json();
    equal(annotations.filter(a => a.note === 'Last of all').map(a => a.id), [now], 'On disk');
    await send('DELETE', '/api/annotations/' + now); await words.waitFor({ state: 'detached' });
  });

  await check('an address that names a passage stays, and so does the passage, whatever comes from elsewhere meanwhile', async () => {
    const { texts: [two] } = await importEpubApi(srv.baseUrl, book('Harbour Lights'), 'harbour.epub');
    for (const [width, block, turned] of [[1280, 9], [820, 10], [1280, 9, true], [820, 10, true]]) { // in a narrow window notes stand among the paragraphs
      await page.setViewportSize({ width, height: 800 });
      await start('#reader/' + two);
      await page.waitForSelector('.page.reader [data-block]');
      await page.evaluate(async turned => { const { store } = await import('./js/store.js'); store.set('type', { ...store.get('type', {}), turned }); }, !!turned);
      const asked = `#reader/${one}?at=${one}:${block}`, hash = () => page.evaluate(() => location.hash), made = [];
      const top = () => page.evaluate(id => { const r = document.querySelector(`[data-block="${id}"]`).getClientRects()[0]; return [Math.round(r.left), Math.round(r.top)]; }, one + ':' + block);
      const note = async (n, text) => { const { annotation } = await send('POST', '/api/annotations', { textId: one, block: n, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: text }); made.push(annotation.id); };
      let answer; const held = new Promise(done => { answer = done; });
      await page.route('**/api/texts/' + one + '*', async r => { await held; await r.continue().catch(() => {}); });
      await page.evaluate(to => { location.hash = to; }, asked);
      await note(2, 'While it is coming'); await page.waitForTimeout(600);
      equal(await hash(), asked, 'The address on its way, ' + width);
      answer();
      await page.waitForFunction(id => window.AX.state.page?.id === id && document.querySelector(`[data-block="${id}:9"]`), one);
      await page.locator('.note', { hasText: 'While it is coming' }).waitFor({ state: 'attached' }); // hidden, when its line is on another sheet
      await page.waitForTimeout(500); const was = await top();
      await note(1, 'Once it is there '.repeat(turned ? 90 : 12)); await page.locator('.note', { hasText: 'Once it is there' }).waitFor({ state: 'attached' }); await page.waitForTimeout(500);
      equal(await hash(), asked, 'The address when it is there, ' + width);
      const now = await top(); // on a turned page a note may push the words on, and the sheet follows them
      if (turned ? now[0] !== was[0] : Math.abs(now[1] - was[1]) > 3) throw new Error(`The passage moved from ${was} to ${now}, ${width}${turned ? ', turned' : ''}`);
      await page.unroute('**/api/texts/' + one + '*');
      for (const id of made) await send('DELETE', '/api/annotations/' + id);
      for (const id of made) await page.waitForSelector(`.note[data-a="${id}"]`, { state: 'detached' });
    }
    await page.evaluate(async () => { const { store } = await import('./js/store.js'); store.set('type', { ...store.get('type', {}), turned: false }); });
    await page.setViewportSize({ width: 1280, height: 800 });
    await start('#reader/' + one); await page.waitForSelector('.page.reader [data-block]');
  });

  await check('words you have selected stay selected until you let them go', async () => {
    await selectSubstringInBlock(page, `.page.reader [data-block^="${one}:"]`, 'clean shingle');
    await elsewhere(() => mark(4));
    equal(await page.evaluate(() => String(getSelection())), 'clean shingle', 'Selection');
    await page.evaluate(() => getSelection().removeAllRanges());
    await marks(2);
  });

  await check('what you write in the Studio is there when you come back to it, whatever came from elsewhere meanwhile', async () => {
    const { manuscript } = await send('POST', '/api/manuscripts', { title: 'Salt', kind: 'novel' }), put = (n, text) => send('PUT', `/api/manuscripts/${manuscript.id}/chapters/${n}`, { title: 'Chapter ' + n, text });
    await put('01', 'The tide was out.'); await put('02', 'The second day.');
    const first = manuscript.id + '/01', dir = path.join(srv.archiveDir, 'manuscripts', manuscript.id), draft = `**/api/manuscripts/${manuscript.id}/draft`;
    const kept = () => fs.readdirSync(dir, { recursive: true }).filter(f => /01\.md$/.test(f)).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join();
    const onDisk = async text => { try { await waitForCondition(() => kept().includes(text), ''); } catch { throw new Error(`The archive never had "${text}", but: ${kept()}`); } };
    const shows = async (...said) => { try { await page.waitForFunction(all => { const v = window.AX.state.route.surface === 'studio' && window.AX.state.page?.view; return v && all.every(x => v.state.doc.toString().includes(x)); }, said); } catch { throw new Error('The page never had: ' + said.join(' | ')); } };
    const add = async (after, text) => { await page.evaluate(x => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(x) + x.length }, scrollIntoView: true }); v.focus(); }, after); await page.keyboard.type(text); };
    const library = async () => { await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library'); }, back = () => page.evaluate(to => { location.hash = '#studio/' + to; }, first);
    const other = n => elsewhere(() => send('POST', '/api/memory', { title: 'Meanwhile ' + n, body: 'Words.' }));
    await start('#studio/' + first);
    await shows('The tide was out.', 'The second day.');
    await add('The tide was out.', ' Nobody came.');
    await other(1);
    await shows('The tide was out. Nobody came.');
    await onDisk('Nobody came');
    // An answer that comes from elsewhere stands beside its words, and the caret where it was.
    const caret = () => page.evaluate(() => { const v = window.AX.state.page.view, at = v.state.selection.main.head; return [v.hasFocus, v.state.sliceDoc(at - 12, at)]; });
    await page.keyboard.press('ArrowLeft'); equal(await caret(), [true, ' Nobody came'], 'The caret');
    fs.mkdirSync(path.join(srv.archiveDir, 'summons'), { recursive: true });
    fs.writeFileSync(path.join(srv.archiveDir, 'summons', 's-9001.json'), JSON.stringify({ id: 's-9001', agent: 'claude', date: '2026-01-02T03:04:05.000Z', prompt: 'Is it slow?', response: ['It is slow, and it should be.'], anchor: { textId: first, quote: 'The tide was out.' } }));
    await page.locator('.writing-page .margin.left .gloss', { hasText: 'It is slow' }).waitFor();
    equal(await caret(), [true, ' Nobody came'], 'The caret, when an answer came');
    await library();
    await elsewhere(() => put('02', 'The second day, told by another hand.'));
    await back();
    await shows('The tide was out. Nobody came.', 'The second day, told by another hand.');
    // Leaving before the server has your last words, while something else is read.
    let hold = true;
    await page.route(draft, async r => { while (hold && r.request().method() === 'PUT') await new Promise(done => setTimeout(done, 50)); await r.continue(); });
    await add('Nobody came.', ' Then a boat.');
    await library();
    await other(2);
    equal(kept().includes('Then a boat'), false, 'The server has your last words already');
    await back();
    await shows('The tide was out. Nobody came. Then a boat.');
    await other(3);
    await shows('The tide was out. Nobody came. Then a boat.');
    hold = false;
    await onDisk('Nobody came. Then a boat.');
    await library();
    await page.waitForFunction(id => JSON.stringify(window.ALEXANDRIA.get(id)?.text || '').includes('Then a boat'), first); // what the rest of the app has of it
    await page.unroute(draft);
  });

  await check('a manuscript you have open follows what another editor writes, and your caret stays at its words', async () => {
    const { manuscript } = await send('POST', '/api/manuscripts', { title: 'Shoal', kind: 'novel' }), put = (n, text) => send('PUT', `/api/manuscripts/${manuscript.id}/chapters/${n}`, { title: 'Chapter ' + n, text });
    await put('01', 'The buoy swung.\n\nNobody rowed out.'); await put('02', 'A second watch.');
    const doc = () => page.evaluate(() => window.AX.state.page?.view?.state.doc.toString() || ''), says = text => page.waitForFunction(t => window.AX.state.page?.view?.state.doc.toString().includes(t), text);
    const caret = () => page.evaluate(() => { const v = window.AX.state.page.view, at = v.state.selection.main.head; return [v.hasFocus, v.state.sliceDoc(at - 11, at)]; });
    await start('#studio/' + manuscript.id + '/01'); await says('Nobody rowed out.');
    await page.evaluate(() => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Nobody rowed') + 12 } }); v.focus(); });
    equal(await caret(), [true, 'obody rowed'], 'The caret');
    await put('01', 'The buoy swung twice in the dark.\n\nNobody rowed out.'); await says('twice in the dark');
    equal(await caret(), [true, 'obody rowed'], 'The caret after a line above it changed');
    await put('02', 'A second watch, and colder.'); await says('and colder');
    await page.keyboard.type(' far'); await page.waitForTimeout(100);
    equal((await doc()).includes('Nobody rowed far out.'), true, 'Your words');
    await waitForCondition(async () => (await (await fetch(`${srv.baseUrl}/api/manuscripts/${manuscript.id}/draft`, { headers: srv.headers })).json()).texts['01'].text.includes('swung twice in the dark.\n\nNobody rowed far out.'), 'Both are in the archive');
  });

  await check('a note you have open follows its file: the page, the block under your caret, and the folder beside it', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'notes', 'Tides'), file = path.join(dir, 'Moon.md'), write = text => fs.writeFileSync(file, text), text = () => fs.readFileSync(file, 'utf8');
    fs.mkdirSync(dir, { recursive: true }); write('First line.\n\nThe second one.\n\nThe last.\n');
    await start('#human-memory/n/Tides/Moon.md'); await onPage('The second one.');
    write('First line, longer now.\n\nThe second one.\n\nThe last.\n'); await onPage('longer now');
    // The caret in one block, changes above it and below it.
    await page.locator('.sheet .md-block', { hasText: 'The second one.' }).click();
    const box = page.locator('.sheet textarea.md-edit'); await box.waitFor(); await page.keyboard.press('Home');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await box.evaluate(b => { b.same = true; });
    write('A new opening.\n\nFirst line, longer now.\n\nThe second one.\n\nThe last, and one more.\n'); await onPage('A new opening.'); await onPage('one more');
    equal(await box.evaluate(b => [b.same, b === document.activeElement, b.selectionStart, b.value]), [true, true, 4, 'The second one.'], 'The block under your caret');
    await page.keyboard.type('very ');
    await waitForCondition(() => text() === 'A new opening.\n\nFirst line, longer now.\n\nThe very second one.\n\nThe last, and one more.\n', 'Both are in the file');
    // Written in the very block you are in. All of yours is saved: the new words appear there, with your caret where it was.
    write(text().replace('second one.', 'second one, said the other.')); await page.waitForFunction(() => document.querySelector('.sheet textarea.md-edit')?.value === 'The very second one, said the other.');
    equal(await box.evaluate(b => [b === document.activeElement, b.selectionStart]), [true, 9], 'Your caret in the block that changed');
    await page.keyboard.type('much '); await waitForCondition(() => text().includes('The very much second one, said the other.'), 'Your words and the other ones are in the file');
    // Something of yours is not saved yet: yours stays, and both are kept.
    await page.keyboard.type('later '); write(text().replace('said the other', 'said a third')); await page.waitForTimeout(100);
    equal(await box.inputValue(), 'The very much later second one, said the other.', 'Your block');
    await waitForCondition(() => fs.readdirSync(dir).some(f => f.startsWith('Moon (yours')), 'What you wrote is beside it');
    equal(text().includes('said a third'), true, 'The other text');
    // The folder you have open.
    await start('#human-memory/f/Tides'); await page.waitForSelector('.fp-row');
    fs.writeFileSync(path.join(dir, 'Neap.md'), 'Half of it.\n');
    await page.waitForSelector('.fp-row:has-text("Neap")'); await page.waitForSelector('.nc-list [data-id="Tides/Neap.md"]');
    fs.rmSync(path.join(dir, 'Neap.md'));
    await page.waitForFunction(() => !document.getElementById('main').innerText.includes('Neap'));
    // Changes that come while the folder is still being drawn after the ones before them.
    await page.route('**/api/notes/list?*sort=updated*', async r => { await new Promise(s => setTimeout(s, 1200)); await r.continue().catch(() => {}); });
    for (const name of ['Ebb', 'Flood', 'Slack']) { fs.writeFileSync(path.join(dir, name + '.md'), 'Of it.\n'); await page.waitForTimeout(700); }
    await page.waitForSelector('.fp-row:has-text("Slack")'); fs.rmSync(path.join(dir, 'Ebb.md'));
    await page.waitForFunction(() => !document.getElementById('main').innerText.includes('Ebb')); await page.unroute('**/api/notes/list?*sort=updated*');
    equal(await page.locator('.nt-leaf > *').count(), 1, 'One page of the folder');
  });

  await check('a manuscript made here keeps your caret at its words the first time another editor writes in it', async () => {
    await start('#studio'); const id = await page.evaluate(async () => { const { api } = await import('/ui/js/archive.js'); return (await api('POST', '/api/manuscripts', { title: 'Skerry', kind: 'novel' })).manuscript.id; });
    await start('#studio/' + id); await page.waitForSelector('.writing-page .cm-content'); await page.evaluate(() => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); });
    await page.keyboard.type('One stone.'); await page.keyboard.press('Enter'); await page.keyboard.type('Two stones.');
    const texts = async () => (await (await fetch(`${srv.baseUrl}/api/manuscripts/${id}/draft`, { headers: srv.headers })).json()).texts; await waitForCondition(async () => Object.values(await texts())[0]?.text.includes('Two stones.'), 'Saved');
    const dir = path.join(srv.archiveDir, 'manuscripts', id), file = fs.readdirSync(dir, { recursive: true }).map(f => path.join(dir, f)).find(f => f.endsWith('.md') && fs.readFileSync(f, 'utf8').includes('Two stones.'));
    await page.evaluate(() => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('Two') + 3 } }); });
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('One stone.', 'One stone, wet and black.')); await page.waitForFunction(() => window.AX.state.page.view.state.doc.toString().includes('wet and black'));
    await page.keyboard.type(' more'); await waitForCondition(async () => /wet and black\.\n\nTwo more stones\./.test(Object.values(await texts())[0].text), 'Your words where the caret was');
  });

  await check('what another editor writes right after your save is followed, though the server takes it for yours', async () => {
    await page.route('**/api/events*', r => r.abort()); try {
      const open = async hash => { await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint' + hash); };   // nothing is heard, so it is not waited for
      await open('#studio'); const id = await page.evaluate(async () => { const { api } = await import('/ui/js/archive.js'); return (await api('POST', '/api/manuscripts', { title: 'Holm', kind: 'novel' })).manuscript.id; });
      await open('#studio/' + id); await page.waitForSelector('.writing-page .cm-content'); await page.evaluate(() => { const v = window.AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); }); await page.keyboard.type('One stone.');
      const dir = path.join(srv.archiveDir, 'manuscripts', id), file = () => fs.readdirSync(dir, { recursive: true }).map(f => path.join(dir, f)).find(f => f.endsWith('.md') && fs.readFileSync(f, 'utf8').includes('One stone.')); await waitForCondition(file, 'Saved');
      const told = () => page.evaluate(async id => (await import('/ui/js/bus.js')).emit('elsewhere', { own: true, changes: [{ kind: 'manuscript', id }] }), id);
      fs.writeFileSync(file(), 'One stone. Theirs.'); await told(); await page.waitForFunction(() => window.AX.state.page.view.state.doc.toString().includes('One stone. Theirs.'));
      await page.keyboard.type(' Mine.'); await waitForCondition(() => /Mine/.test(fs.readFileSync(file(), 'utf8')), 'Yours'); equal(fs.readFileSync(file(), 'utf8').includes('Theirs.'), true, 'Theirs too');
    } finally { await page.unroute('**/api/events*'); }
  });

  await check('a note you write in takes in what another editor wrote, wherever your block goes, and never writes over it', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'notes', 'Tides'), box = page.locator('.sheet textarea.md-edit'); fs.mkdirSync(dir, { recursive: true });
    const text = f => fs.readFileSync(path.join(dir, f), 'utf8'), write = (f, t) => fs.writeFileSync(path.join(dir, f), t), has = (f, t, what) => waitForCondition(() => text(f) === t, what);
    const begin = async (f, t, last) => { write(f, t); await start('#human-memory/n/Tides/' + f); await onPage(last); };
    // Written at the end and taken out again, after a change above it.
    await begin('End.md', 'First line.\n\nSecond line.\n', 'Second line.'); await page.click('.sheet-end'); await page.keyboard.type('xyz'); await has('End.md', 'First line.\n\nSecond line.\n\nxyz', 'Yours');
    write('End.md', 'Their line.\n\nSecond line.\n\nxyz'); await onPage('Their line.'); for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
    await has('End.md', 'Their line.\n\nSecond line.\n', 'Theirs, without yours'); equal(await box.evaluate(b => b === document.activeElement), true, 'The keyboard');
    // Nothing written there yet.
    write('End.md', 'Their line.\n\nSecond line.\n\nThird.\n'); await onPage('Third.'); await page.keyboard.type('end'); await has('End.md', 'Their line.\n\nSecond line.\n\nThird.\n\nend', 'Yours at the new end');
    // Your block has moved.
    await begin('Move.md', 'Alpha.\n\nBeta.\n\nMine.\n', 'Mine.'); await page.locator('.sheet .md-block', { hasText: 'Mine.' }).click(); await page.keyboard.press('End');
    write('Move.md', 'Mine.\n\nAlpha.\n\nBeta.\n'); await page.waitForFunction(() => document.querySelector('.sheet').firstElementChild.matches('.md-edit')); await page.keyboard.type(' Still.'); await has('Move.md', 'Mine. Still.\n\nAlpha.\n\nBeta.\n', 'Your caret went with it');
    // Two paragraphs under your hands.
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.type('And two.'); await has('Move.md', 'Mine. Still.\n\nAnd two.\n\nAlpha.\n\nBeta.\n', 'Two');
    write('Move.md', 'Mine. Still.\n\nAnd two.\n\nAlpha.\n\nGamma.\n'); await onPage('Gamma.'); await page.keyboard.type(' Yes.'); await has('Move.md', 'Mine. Still.\n\nAnd two. Yes.\n\nAlpha.\n\nGamma.\n', 'Followed');
    // The same words twice: a change in yours is not taken for the other.
    await begin('Twice.md', 'Same.\n\nMiddle.\n\nSame.\n\nLast.\n', 'Last.'); await page.locator('.sheet .md-block', { hasText: 'Same.' }).nth(1).click();
    write('Twice.md', 'Same.\n\nMiddle.\n\nOther.\n\nLast.\n'); await page.waitForTimeout(1500); equal(await box.evaluate(b => [b === document.activeElement, [...b.parentNode.children].indexOf(b)]), [true, 2], 'Yours stays where it is');
    write('Twice.md', 'Same.\n\nNew.\n\nMiddle.\n\nSame.\n\nLast.\n'); await onPage('New.'); equal(await box.evaluate(b => [b === document.activeElement, [...b.parentNode.children].indexOf(b)]), [true, 3], 'And follows');
    equal(fs.readdirSync(dir).filter(f => /^(End|Move|Twice) \(yours/.test(f)), [], 'No copies');
  });

  await check('an objection you are writing in Discoveries stays, and what became of the others is there after it', async () => {
    const node = n => ({ ref: `${one}:${n}`, quote: 'twelve fathoms' });
    const ids = []; for (const n of [1, 2]) ids.push((await saveDiscovery(srv.archiveDir, { agent: 'claude', kind: 'resonance', title: 'Thought ' + n, thesis: 'What joins them.', explanation: 'Because.', wrongIf: 'If not.', strength: n / 10, nodes: [node(n), node(n + 5)] })).id);
    await start('#discovery/' + ids[0]);
    await page.getByRole('button', { name: 'Contest', exact: true }).click();
    await page.locator('.th-slip textarea').fill('Neither was written near the sea');
    await elsewhere(() => send('POST', `/api/discoveries/${ids[1]}/verdict`, { verdict: 'kept' }));
    equal(await page.locator('.th-slip textarea').inputValue(), 'Neither was written near the sea', 'The objection');
    await page.locator('.th-slip').getByRole('button', { name: 'Cancel' }).click();
    await page.locator('.fd-kinds a', { hasText: 'Kept' }).waitFor();
  });

  await check('a question you are writing over Agents\u2019 memory stays, and what an agent wrote down is there after it', async () => {
    await page.route('**/api/agents', r => r.fulfill({ json: { agents: [{ id: 'claude', name: 'Claude', installed: true, supported: true }] } })); // so that there is one to ask, on any computer; nothing is sent
    await start('#agent-memory');
    await page.waitForSelector('#main .page');
    await page.keyboard.press('@');
    await page.locator('.dl-line').fill('What do you make of me');
    await elsewhere(() => send('POST', '/api/agent-memory', { agent: 'claude', kind: 'hypothesis', title: 'Low water', body: 'You read the tide tables first.', claim: 'You read the tide tables first.', confidence: 0.6 }));
    equal(await page.locator('.dl-line').inputValue(), 'What do you make of me', 'The question is still there');
    await page.keyboard.press('Escape');
    await onPage('tide tables');
  });

  await check('what this window writes is not read again', async () => {
    read = 0;
    await page.evaluate(async id => { const { api } = await import('/ui/js/archive.js'); await api('POST', '/api/annotations', { textId: id, block: 6, start: 0, end: 9, quote: 'Paragraph', kind: 'mark' }); }, one);
    const { entry } = await send('POST', '/api/memory', { title: 'A later one', body: 'Words.' });
    await known(entry.id);
    equal(read, 1, 'Readings: one, for the other window');
  });

  await check('a reading that fails is tried again by itself', async () => {
    await start('#human-memory');
    let failed = 0;
    await page.route('**/api/corpus.js*', r => (failed++ ? r.continue() : r.abort()));
    await send('POST', '/api/memory', { title: 'After a stumble', body: 'Words.' });
    await onPage('After a stumble');
    await page.unroute('**/api/corpus.js*');
    equal(failed > 1, true, 'It failed once, and was tried again');
  });

  await check('what was written while the server was away is there when it is back', async () => {
    await start('#human-memory');
    const heard = await page.evaluate(() => window.__heard);
    await srv.stop(false);
    fs.writeFileSync(path.join(srv.archiveDir, 'memory', 'yours', '2026-03-05-while-away.md'), '---\ntitle: While it was away\ndate: 2026-03-05\n---\n\nNobody was listening.\n');
    const dir = srv.archiveDir;
    srv = await startRealServer({ archiveDir: dir, port: srv.port });
    srv.ours = dir;
    await authenticateContext(page.context(), srv); // the new link was opened in another window
    await page.waitForFunction(n => window.__heard > n, heard, { timeout: 20000 });
    await onPage('While it was away');
  });

  await check('Settings follows what is closed to agents elsewhere, and what you look for there stays', async () => {
    await start('#settings/agents');
    const row = name => page.locator('.see-row').filter({ hasText: name }), find = page.locator('.see-find');
    await find.waitFor();
    equal(await row('The Northern Soundings').count(), 0, 'At first');
    const { id: work } = await page.evaluate(() => ({ id: window.ALEXANDRIA.works.find(w => w.title === 'The Northern Soundings').id }));
    await send('POST', '/api/privacy/exclusions', { ref: work });
    await row('The Northern Soundings').waitFor();
    equal(await row('The Northern Soundings').locator('[aria-checked=true]').textContent(), 'Private', 'Closed elsewhere');
    await find.fill('north'); await row('The Northern Soundings').waitFor();
    await elsewhere(() => send('DELETE', '/api/privacy/exclusions?ref=' + work));
    equal(await row('The Northern Soundings').locator('[aria-checked=true]').textContent(), 'Agents may read', 'Opened elsewhere');
    equal([await find.inputValue(), await page.evaluate(() => document.activeElement?.className)], ['north', 'see-find'], 'What you look for');
  });

  await check('no script failed', () => equal(errors.join(' | '), '', 'Errors'));
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (srv) { await srv.stop(); if (srv.ours) fs.rmSync(srv.ours, { recursive: true, force: true }); }
}
if (finish()) process.exitCode = 1;
