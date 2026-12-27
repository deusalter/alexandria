#!/usr/bin/env node
// UI test: Discoveries in somebody's first hour, with one book, a draft and a few notes, and before any agent was asked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { nearYours } from '../server/connections/near.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const EVENING = 'In the evenings the lake lay so still that the far shore stood in it twice. She had never been less lonely than here, where nobody came.';
const LOON = 'I am no more lonely than the loon in the pond that laughs so loud. What company has that lonely lake, where nobody is, I pray?';
const TOLL = 'He paid the toll of the ferry with a silver button, and the ferryman bit it.';
const BUTTON = 'Grandfather kept a jar by the stairs with every silver button that was ever paid for a toll, sorted by the coats they came from.';
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const dir = srv.archiveDir, put = (f, x) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof x === 'string' ? x : JSON.stringify(x)); };
  for (const d of ['books', 'manuscripts', 'memory', 'notes', 'discoveries']) fs.rmSync(path.join(dir, d), { recursive: true, force: true });
  put('.alexandria/models/all-MiniLM-L6-v2.alxsen', 'none'); // by the words alone, as where the model is missing
  const block = (text, i) => ({ id: `t-pond-1:${i + 1}`, n: i + 1, kind: 'p', text });
  put('books/w-pond/meta.json', { id: 'w-pond', title: 'The Pond', author: 'A. Writer', year: 1854, textIds: ['t-pond-1'] });
  put('books/w-pond/text/001.json', { id: 't-pond-1', workId: 'w-pond', n: 1, title: 'Alone', blocks: ['The beans were hoed before the sun was over the trees.', LOON, 'My furniture cost me nothing of which I have not given an account.', 'Many a traveller came out of his way to see me and the inside of my house.'].map(block) });
  const call = async (method, to, body) => { const r = await fetch(srv.baseUrl + to, { method, headers: { 'X-Alexandria-Token': srv.token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${to}: ${r.status}`); return r.json(); };
  const draft = () => { put('manuscripts/ms-ferry/manuscript.json', { id: 'ms-ferry', title: 'The Ferry House', kind: 'novel', chapters: [{ n: 1, title: 'The house', file: '01.md' }] }); put('manuscripts/ms-ferry/01.md', `${EVENING}\n\n${TOLL}\n`); };
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), looks = []; page.setDefaultTimeout(8000); page.on('pageerror', (e) => errors.push(e.message));
  const agentHere = () => page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] })); await agentHere(); // on any computer
  await page.route('**/api/discoveries/look', (r) => { looks.push(r.request().postDataJSON()); return r.fulfill({ contentType: 'text/event-stream', body: 'event: none\ndata: {"reason":"Nothing worth your time."}\n\n' }); });
  const open = async (hash = 'discovery') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html#${hash}`); await page.waitForSelector('.finds .join, .finds .mind-empty [href]'); }, settings = () => call('GET', '/api/discoveries/settings');
  const line = page.locator('.fd-ask'), lifted = () => page.locator('.lf-words').allInnerTexts(), no = () => line.getByRole('button', { name: 'No', exact: true });

  await runner.check('one book and nothing written: it lies open, and there is one thing to do', async () => {
    await open(); assert.equal(await page.locator('.pick, .fd-ask').count(), 0); await page.waitForSelector('.lf-words'); assert.equal(await page.innerText('.mind-empty .mbt'), 'Add another book');
  });

  await runner.check('two books and nothing written: both lie open, nothing is chosen, and you are asked when you want a look', async () => {
    const [other, words] = ['w-sea', 'The captain kept his accounts in the ship\'s log, and his doubts in a letter that he never sent.'];
    put(`books/${other}/meta.json`, { id: other, title: 'The Sea', author: 'B. Writer', year: 1861, textIds: ['t-sea-1'] }); put(`books/${other}/text/001.json`, { id: 't-sea-1', workId: other, n: 1, title: 'Out', blocks: [{ id: 't-sea-1:1', n: 1, kind: 'p', text: words }] });
    await open(); assert.equal(await page.locator('.pick, .fd-ask').count(), 0); await page.waitForFunction((x) => [...document.querySelectorAll('.lf-words')].some((w) => w.innerText === x), words); assert.deepEqual((await page.locator('.lf-book').allInnerTexts()).sort(), ['The Pond', 'The Sea']);
    await page.getByRole('button', { name: 'Look between them' }).click(); await line.waitFor(); assert.ok(!looks.length, 'it was sent before a yes'); await page.keyboard.press('Escape'); await line.waitFor({ state: 'detached' }); assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Look between them');
    fs.rmSync(path.join(dir, 'books', other), { recursive: true, force: true });
  });

  await runner.check('your draft stands beside the book from the first minute, by the words both have, and no agent is asked', async () => {
    draft(); put('memory/notes/To do.md', '- mend the lake door\n- nobody is lonely: check\n- the loon, the pond, the shore\n'); await call('GET', '/api/notes/tree?sync=1'); await open();
    assert.deepEqual(await lifted(), [EVENING, LOON]); assert.equal((await page.innerText('.th-title')).replace(/\s/g, ' '), 'lake · lonely · nobody'); assert.equal(await page.locator('.th-say, .th-by').count(), 0, 'somebody is said to claim it');
    assert.ok(!(await nearYours(dir)).pairs.some((p) => [p.left, p.right].some((x) => /To do/.test(x.ref))), 'a list of errands is set beside a book');
    assert.ok((await nearYours(dir)).pairs.every((p) => p.left.ref.split(':')[0] !== p.right.ref.split(':')[0]), 'a book beside itself');
    assert.equal(looks.length, 0); assert.ok(!fs.existsSync(path.join(dir, 'privacy', 'outbound.jsonl')), 'something was sent');
  });

  await runner.check('the question is one line; No is kept, over a new start too, until you ask yourself', async () => {
    assert.match(await line.locator('p').innerText(), /^May Claude Code read up to \d+ passages/); const box = await line.locator('p').boundingBox(); assert.ok(box.height < 30, `it is ${box.height} high`); assert.ok(await page.evaluate(() => !document.activeElement.closest('.fd-ask')), 'it takes the keyboard by itself');
    await no().click(); await line.waitFor({ state: 'detached' }); assert.deepEqual(await lifted(), [EVENING, LOON], 'the page went with it');
    await page.evaluate(() => { location.hash = '#library'; }); await page.waitForFunction(() => document.documentElement.dataset.surface === 'library'); await page.waitForTimeout(700); // what the app remembers is on the disk
    await open(); await page.waitForTimeout(150); assert.equal(await line.count(), 0, 'it asks again'); await open('discovery/look'); await page.waitForTimeout(150); assert.equal(await line.count(), 0, 'it asks again in another place');
    await open(); await page.getByRole('button', { name: 'Ask Claude Code' }).click(); await line.waitFor(); await no().click(); await line.waitFor({ state: 'detached' }); assert.ok((await settings()).asks && !looks.length, 'the second No was not kept');
  });

  await runner.check('in a narrow window all that can be pressed is in sight, and no thread crosses the text', async () => {
    await page.setViewportSize({ width: 760, height: 760 }); await open(); await page.getByRole('button', { name: 'Ask Claude Code' }).click(); await line.waitFor(); await page.waitForTimeout(150);
    const out = await page.evaluate(() => [...document.querySelectorAll('.fd-foot :is(a, button), .fd-ask button')].filter((x) => x.checkVisibility() && x.getBoundingClientRect().bottom > innerHeight).map((x) => x.textContent)); assert.deepEqual(out, []);
    await page.waitForFunction(() => { const o = document.querySelector('.threads').getBoundingClientRect(), lines = [...document.querySelectorAll('.lf-words > span')].flatMap((w) => { const v = w.closest('.lf-view').getBoundingClientRect(); return [...w.getClientRects()].filter((l) => l.top < v.bottom && l.bottom > v.top); }); return [...document.querySelectorAll('.threads path')].filter((p) => { for (let i = 0, n = p.getTotalLength(); i < n; i += 3) { const q = p.getPointAtLength(i), x = q.x + o.left, y = q.y + o.top; if (lines.some((l) => x > l.left + 2 && x < l.right - 2 && y > l.top && y < l.bottom)) return true; } return false; }).length === 0; });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT }); await no().click(); await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('with one book, what you wrote lies on the left and the book on the right', async () => {
    await open('discovery/look'); const side = (n) => page.locator('.pick').nth(n).getByRole('radio').allInnerTexts();
    assert.deepEqual([await side(0), await side(1)], [['All you wrote', 'Your notes', 'The Ferry House'], ['Anything', 'The Pond', 'Your notes', 'The Ferry House']]);
  });

  await runner.check('asked about these two, an agent gets these two', async () => {
    await open(); await page.getByRole('button', { name: 'Ask Claude Code' }).click(); await line.getByRole('button', { name: 'Yes', exact: true }).click(); await page.waitForSelector('.th-working.ended');
    assert.deepEqual(looks.map((l) => l.between), [['ms-ferry/01', 't-pond-1:2']]); assert.ok(!(await settings()).asks); await open(); await page.waitForTimeout(150); assert.equal(await line.count(), 0, 'after a yes it asks again');
  });

  await runner.check('what you wrote in a margin or in your days is yours: it stands in your hand, not under the name of the book', async () => {
    const [mark, day] = ['A silver button paid the toll in my story, and here a man counts every nail of his furniture as if the ferryman were waiting for him.', 'Walked round the lake until dark, lonely and content, and nobody came.'];
    put('notes/w-pond.jsonl', JSON.stringify({ id: 'a-1', target: 't-pond-1:3', textId: 't-pond-1', workId: 'w-pond', start: 0, end: 12, quote: 'My furniture', note: mark, date: '2026-12-20' }) + '\n');
    put('memory/yours/2026-12-22-lake.md', `---\nid: h-2026-12-22\nkind: journal\ndate: 2026-12-22\ntitle: A day at the lake\n---\n\n${day}\n`);
    await open(); const seen = new Map();
    for (let i = 0; i < 8 && !(seen.has(mark) && seen.has(day)); i += 1) {
      for (const l of await page.locator('.leaf').evaluateAll((ls) => ls.map((x) => [x.querySelector('.lf-words').innerText, x.querySelector('.lf-book').innerText, x.classList.contains('own') && Boolean(x.querySelector('.lf-text.mk-you'))]))) seen.set(l[0], l.slice(1));
      const was = (await lifted()).join(); if (!await page.locator('.fd-step').count()) break;
      await page.keyboard.press('ArrowRight'); await page.waitForFunction((x) => [...document.querySelectorAll('.lf-words')].map((w) => w.innerText).join() !== x, was);
    }
    assert.deepEqual(seen.get(mark), ['Your note on The Pond', true]); assert.deepEqual(seen.get(day), ['A day at the lake', true]);
    for (const f of ['notes/w-pond.jsonl', 'memory/yours/2026-12-22-lake.md']) fs.rmSync(path.join(dir, f));
  });

  await runner.check('what you change while the page is open is changed there, and what you make private is marked so when you come back', async () => {
    await open(); const now = EVENING.replace('nobody came', 'nobody ever laughs');
    await page.evaluate(() => { window.stood = []; new MutationObserver(() => window.stood.push([...document.querySelectorAll('.leaf.own')].map((l) => l.querySelectorAll('.lf-p').length))).observe(document.querySelector('#main, main') || document.body, { childList: true, subtree: true }); });
    await call('PUT', '/api/manuscripts/ms-ferry/chapters/1', { text: `${now}\n\n${TOLL}\n` });
    await page.waitForFunction((x) => [...document.querySelectorAll('.lf-words')].some((w) => w.innerText === x), now); assert.ok(!(await page.innerText('.leaf.own')).includes('nobody came'), await page.innerText('.leaf.own'));
    assert.ok((await page.evaluate(() => window.stood)).every(([n]) => n !== 1), 'the old words stood alone for a moment');
    await page.evaluate(() => { location.hash = '#library'; }); await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    await call('POST', '/api/privacy/exclusions', { ref: 'ms-ferry' }); await page.evaluate(() => { location.hash = '#discovery'; }); await page.waitForSelector('.th-verdict'); assert.equal(await page.innerText('.th-verdict'), 'Private'); assert.equal(await line.count(), 0, 'it asks under what is private');
    await call('POST', '/api/privacy/exclusions', { ref: 'ms-ferry', excluded: false });
  });

  await runner.check('what you keep from agents is found for you, marked Private and not offered to them; what lies open is so at once, and open again at once', async () => {
    put('memory/notes/Ferry/Toll.md', BUTTON + '\n'); await call('GET', '/api/notes/tree?sync=1');
    await page.route('**/api/discoveries/settings', async (r) => { const x = await r.fetch(); await r.fulfill({ json: { ...await x.json(), asks: true } }); }); await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: id === 'claude' })) })); await open();
    const it = async () => (await nearYours(dir)).pairs.find((p) => [p.left.quote, p.right.quote].includes(BUTTON)), pair = await it(); assert.ok(pair, 'it is not found');
    for (let i = 0; i < 4 && !(await lifted()).includes(BUTTON); i += 1) { const was = await lifted(); await page.keyboard.press('ArrowRight'); await page.waitForFunction((x) => [...document.querySelectorAll('.lf-words')].map((w) => w.innerText).join() !== x, was.join()); }
    assert.ok((await lifted()).includes(BUTTON)); assert.equal(pair.closed, false); await page.getByRole('button', { name: 'Ask Claude Code' }).click(); await line.waitFor(); await call('PUT', '/api/notes/privacy', { folder: 'Ferry', allowAgents: false }); await page.waitForFunction(() => document.querySelector('.th-verdict')?.innerText === 'Private'); assert.equal((await it()).closed, true);
    assert.ok((await lifted()).includes(BUTTON)); assert.equal(await page.getByRole('button', { name: 'Ask Claude Code' }).count(), 0); assert.equal(await line.count(), 0, 'the question about it stands on');
    // Ask, on this page, with its words chosen: they do not go along.
    const sent = []; for (const to of ['summon', 'arrange', 'two']) await page.route('**/api/' + to, (r) => { sent.push(r.request().postData()); return r.fulfill({ contentType: 'text/event-stream', body: 'event: done\ndata: {}\n\n' }); });
    await page.evaluate((x) => { const w = [...document.querySelectorAll('.lf-words')].find((e) => e.innerText === x); getSelection().selectAllChildren(w); }, BUTTON); await page.keyboard.press('@'); await page.locator('.dlg textarea').first().fill('Why do these two belong together?'); await page.keyboard.press('Enter');
    for (let i = 0; i < 100 && !sent.length; i += 1) await page.waitForTimeout(50); assert.ok(sent.length, 'nothing was asked'); assert.ok(!/button|Toll|Grandfather|silver/.test(sent.join()), sent.join()); await page.keyboard.press('Escape');
    await call('PUT', '/api/notes/privacy', { folder: 'Ferry', allowAgents: true }); await page.getByRole('button', { name: 'Ask Claude Code' }).waitFor(); assert.ok((await lifted()).includes(BUTTON)); assert.equal(await page.locator('.th-verdict').count(), 0); for (const to of ['discoveries/settings', 'agents', 'summon', 'arrange', 'two']) await page.unroute('**/api/' + to); await agentHere();
    fs.rmSync(path.join(dir, 'memory/notes/Ferry'), { recursive: true }); fs.rmSync(path.join(dir, 'memory/notes/To do.md')); for (const f of ['manuscripts', 'books']) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  });

  await runner.check('a note you changed or made private elsewhere is so when you come back, however late the answer comes', async () => {
    const folder = path.join(dir, 'memory/notes/Lake'), old = 'My grandmother said a loon laughs over the pond whenever somebody lonely has married for money, and she set another plate.', now = 'My grandmother said a loon laughs over the pond whenever somebody lonely has married for money, and she locked the door.';
    put('books/w-pond/meta.json', { id: 'w-pond', title: 'The Pond', author: 'A. Writer', year: 1854, textIds: ['t-pond-1'] }); put('books/w-pond/text/001.json', { id: 't-pond-1', workId: 'w-pond', n: 1, title: 'Alone', blocks: [LOON].map(block) });
    put('memory/notes/Lake/Loon.md', `I wrote this by the window.\n\n${old}\n\nThen it was dark.\n`); await call('GET', '/api/notes/tree?sync=1'); await open(); for (let i = 0; i < 6 && !(await lifted()).includes(old); i += 1) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(150); } assert.ok((await lifted()).includes(old), JSON.stringify([await lifted(), (await nearYours(dir)).pairs.map((p) => [p.left.quote, p.right.quote])]));
    await page.route('**/api/discoveries/near*', async (r) => { await new Promise((f) => { setTimeout(f, 900); }); await r.continue(); });
    const away = () => page.evaluate(() => { location.hash = '#library'; }).then(() => page.waitForFunction(() => document.documentElement.dataset.surface === 'library')), back = () => page.evaluate(() => { location.hash = '#discovery'; });
    await away(); fs.writeFileSync(path.join(folder, 'Loon.md'), `I wrote this by the window.\n\n${now}\n\nThen it was dark.\n`); await call('GET', '/api/notes/tree?sync=1'); await back(); await page.waitForFunction((x) => [...document.querySelectorAll('.lf-words')].some((w) => w.innerText === x), now); assert.ok((await page.innerText('.join')).includes('Then it was dark'));
    await away(); await call('PUT', '/api/notes/privacy', { folder: 'Lake', allowAgents: false }); await back(); await page.waitForSelector('.th-verdict'); assert.equal(await page.innerText('.th-verdict'), 'Private'); await page.unroute('**/api/discoveries/near*'); fs.rmSync(folder, { recursive: true });
  });

  await runner.check('in the second week, with two books, a novel, notes, days and connections, your own things lie in both piles, and first', async () => {
    const book = (id, title, text) => { put(`books/w-${id}/meta.json`, { id: `w-${id}`, title, author: 'A. Writer', year: 1854, textIds: [`t-${id}-1`] }); put(`books/w-${id}/text/001.json`, { id: `t-${id}-1`, workId: `w-${id}`, n: 1, title: 'One', blocks: [{ id: `t-${id}-1:1`, n: 1, kind: 'p', text }] }); };
    book('pond', 'The Pond', LOON); book('sea', 'The Sea', TOLL); draft(); for (let i = 0; i < 43; i += 1) put(`memory/notes/${['', 'Craft/', 'People/'][i % 3]}Note ${i}.md`, `Thought ${i}: whoever waits at the ferry long enough begins to count the days by the ropes.\n`);
    put('memory/yours/2026-12-21-ferry.md', `---\nid: h-2026-12-21\nkind: journal\ndate: 2026-12-21\ntitle: Rain\n---\n\n${EVENING}\n`);
    put('discoveries/d-001.json', { id: 'd-001', agent: 'claude', title: 'Company', thesis: 'Both are asked to pay.', strength: 0.8, status: 'kept', date: '2026-12-22', nodes: [{ ref: 't-pond-1:1', start: 0, end: 20, quote: LOON.slice(0, 20) }, { ref: 't-sea-1:1', start: 0, end: 20, quote: TOLL.slice(0, 20) }] });
    fs.rmSync(path.join(dir, 'memory/notes/Lake'), { recursive: true, force: true }); await call('GET', '/api/notes/tree?sync=1'); await open('discovery/look'); const side = (n) => page.locator('.pick').nth(n).getByRole('radio'), own = ['Your notes', 'Craft', 'People', 'Your days', 'The Ferry House'];
    assert.deepEqual([await side(0).allInnerTexts(), await side(1).allInnerTexts()], [['All you wrote', ...own, 'The Pond', 'The Sea'], ['Anything', 'The Pond', 'The Sea', ...own]]);
    await side(0).filter({ hasText: 'Your days' }).click(); await side(1).filter({ hasText: 'The Pond' }).click(); const n = looks.length; await page.getByRole('button', { name: 'Look between them' }).click(); await page.waitForSelector('.th-working.ended'); assert.deepEqual(looks.slice(n).map((l) => l.between), [['days', 'w-pond']]);
    const { buildCandidatesBetween } = await import('../server/connections/candidates.mjs'), { loadArchive } = await import('../server/archive.mjs'), [best] = await buildCandidatesBetween(await loadArchive(dir), 'days', 'w-pond', { archiveDir: dir }); assert.deepEqual([best.left.ref, best.right.ref].sort(), ['h-2026-12-21', 't-pond-1:1']);
  });

  await runner.check('when you have answered them all, what the app found by itself goes on, and what lay open is remembered', async () => {
    const side = (quote, n) => ({ ref: 'note:Craft/Note ' + n + '.md', workTitle: 'Note ' + n, folder: 'Craft', author: 'You', quote, start: 0, end: quote.length }), say = (i) => `Thought ${i}: whoever waits at the ferry long enough begins to count the days by the ropes.`;
    const pairs = [[1, 4], [7, 10], [13, 16]].map(([a, b]) => ({ key: `${a}|${b}`, left: side(say(a), a), right: side(say(b), b), words: [], worth: 0.7 })); const saw = []; let byThought = false; await page.route('**/api/discoveries/near/shown', (r) => { saw.push(r.request().postDataJSON().key); return r.fulfill({ json: { ok: true } }); });
    await page.route('**/api/discoveries/near*', (r) => r.fulfill({ json: { pairs, more: false, late: false, byThought } }));
    await open(); assert.equal(await page.innerText('.finds h1'), 'Nothing new', 'words alone are no news'); byThought = true; await open(); assert.deepEqual(await lifted(), [say(1), say(4)]); assert.equal(await page.innerText('.fd-kinds .on'), 'New 0'); assert.equal(await page.innerText('.fd-step span'), '1 of 3');
    await page.keyboard.press('ArrowRight'); await page.waitForFunction((x) => document.querySelector('.lf-words').innerText === x, say(7)); assert.deepEqual([...new Set(saw)], ['1|4', '7|10']);
  });

  await runner.check('two passages that share no word have a heading that is read out and not seen: the names of both', async () => {
    await open(); const h1 = page.locator('.finds h1'); assert.equal(await h1.count(), 1); assert.equal(await h1.textContent(), 'Note 1 and Note 4'); assert.ok((await h1.boundingBox()).width < 2, 'it is seen');
  });

  await runner.check('a question about two passages goes when you step to two others', async () => {
    await page.route('**/api/discoveries/settings', async (r) => { const x = await r.fetch(); await r.fulfill({ json: { ...await x.json(), asks: true } }); }); await open(); const n = looks.length;
    for (const step of [() => page.keyboard.press('ArrowRight'), () => page.getByRole('button', { name: 'Previous', exact: true }).click()]) {
      const was = await page.innerText('.fd-step span'); await page.getByRole('button', { name: 'Ask Claude Code' }).click(); await line.waitFor();
      await step(); await page.waitForFunction((x) => document.querySelector('.fd-step span').innerText !== x, was); assert.equal(await line.count(), 0, 'it stands under the next ones');
    }
    assert.equal(looks.length, n); await page.unroute('**/api/discoveries/settings');
  });

  await runner.check('a page of your draft stands without its signs, and the words that were found are lifted, not others like them', async () => {
    const said = 'the ferry waits', para = `Some hold that ${said} for nobody [@smith2001, 12]. Yet *all* winter [see @doe1999; @smith2001] ${said}, and nobody comes.`, start = para.lastIndexOf(said);
    put('manuscripts/ms-ferry/01.md', `# The house\n\nBefore the lake.[^1]\n\n## The lake house\n\n${para}\n\n[@smith2001]\n\nWrite to me [at noon @ the pier].\n\n[^1]: A coin of [@doe1999] silver.\n`);
    const find = (id, node) => put(`discoveries/${id}.json`, { id, agent: 'claude', title: 'Waiting', thesis: 'Both wait.', strength: 0.8, status: 'kept', date: '2026-12-22', nodes: [node, { ref: 't-pond-1:1', start: 0, end: 20, quote: LOON.slice(0, 20) }] });
    find('d-011', { ref: 'ms-ferry/01:4', start, end: start + said.length, quote: said }); find('d-012', { ref: 'ms-ferry/01', start: 0, end: 0, quote: para.slice(para.indexOf('Yet')) }); find('d-013', { ref: 'ms-ferry/01', start: 0, end: 0, quote: 'A coin of [@doe1999] silver.' });
    const leaf = async (id) => { await open('discovery/' + id); await page.waitForSelector('.leaf.own .is-head'); return page.locator('.leaf.own'); };
    const own = await leaf('d-011'), first = 'Some hold that the ferry waits for nobody. Yet |all| winter|the ferry waits,|and nobody comes.';
    assert.deepEqual((await own.locator('.lf-p').evaluateAll((all) => all.map((p) => [...p.childNodes].map((x) => x.textContent).join(p.querySelector('.lf-words') ? '|' : '')))), ['Before the lake.1', 'The lake house', first, 'Write to me [at noon @ the pier].', 'A coin of silver.']);
    assert.equal(await own.locator('.is-head').innerText(), 'The lake house'); assert.equal(await own.locator('.lf-words').innerText(), said + ','); assert.equal(await own.locator('.lf-words').evaluate((w) => w.previousSibling.textContent), ' winter', 'the first ones are lifted');
    assert.equal(await (await leaf('d-012')).locator('.lf-words').innerText(), 'Yet all winter the ferry waits, and nobody comes.'); assert.equal(await (await leaf('d-013')).locator('.lf-words').innerText(), 'A coin of silver.');
    for (const id of ['d-011', 'd-012', 'd-013']) fs.rmSync(path.join(dir, 'discoveries', id + '.json'));
  });

  await runner.check('where so few are kept that all of them stand whole, / opens Search', async () => {
    await open('discovery/kept').catch(() => {}); await page.waitForSelector('.ix.few .ix-row'); await page.keyboard.press('/'); await page.waitForFunction(() => document.getElementById('finder').contains(document.activeElement)); await page.keyboard.press('Escape');
  });

  await runner.check('while a graph moves on the screen the reading waits, and nothing else does', async () => {
    await page.emulateMedia({ reducedMotion: 'no-preference' }); const told = []; page.on('request', (r) => { if (r.url().endsWith('/activity')) told.push(r.postData()); }); await Promise.all([page.waitForRequest((r) => r.url().endsWith('/activity') && r.postData() === '{"looking":true}', { timeout: 60_000 }), page.evaluate(() => { location.hash = '#graph'; })]);
    assert.equal((await call('POST', '/api/discoveries/activity', { looking: true })).lastActivityAt, null);
  });

  await runner.check('no console errors', async () => assert.deepEqual(errors, []));
} finally { await browser?.close(); await srv?.stop(); }
runner.finish();
