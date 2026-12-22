#!/usr/bin/env node
// The morning page: what stands on it is what you left, in your words and the book's; it opens once a day, and one key goes on.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, patient, waitForCondition } from './ui-harness.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-morning-')), put = (f, x) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof x === 'string' ? x : JSON.stringify(x)); };
const runner = createRunner(), browser = await launchBrowser(), errors = [], srv = await startRealServer({ archiveDir: dir, keepArchive: true });
const context = async (day, o = {}) => { const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', timezoneId: 'Europe/London', ...o }); await authenticateContext(c, srv); if (day) await c.clock.install({ time: new Date(day) }); return c; };
const start = async (day, hash = '', query = '') => { const p = await (await context(day)).newPage(); p.setDefaultTimeout(patient(12000)); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text())); await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint${query}${hash}`); await p.waitForSelector('#main .page'); return p; };
const where = (p) => p.evaluate(() => location.hash), stands = (p) => p.waitForSelector('.morning.is-set'), lead = (p) => p.getAttribute('.page.morning', 'data-lead');
const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')), kept = (test, msg) => waitForCondition(() => { try { return test(state()); } catch { return false; } }, msg);
const text = (p, sel) => p.locator(sel).first().evaluate((el) => el.textContent.replace(/\s+/g, ' ').trim());

try {
  await runner.check('with nothing in the archive the Library opens, and the page sends you there', async () => {
    const p = await start('2027-03-01T08:00:00Z'); assert.equal(await p.evaluate(() => document.documentElement.dataset.surface), 'library');
    await p.keyboard.press('0'); await p.waitForFunction(() => location.hash === '#library'); await p.context().close();
  });

  await runner.check('a sentence is found where the caret stands, and nothing in it is changed', async () => {
    const p = await start(null, '#library'), r = await p.evaluate(async () => {
      const m = await import('/ui/js/morning.js'), at = (s) => { const i = s.indexOf('|'); return m.brokenAt(s.replace('|', ''), i); };
      return {
        open: at('One. Two is here. They ran over|'), done: at('One. Two is here.|'), between: at('One. | Two is here.'), inside: at('One. Two is| here.'), empty: at('First words.\n\nThen more.\n\n|'), rule: at('A last line.\n\n***|'), name: at('He met Mr. Smith at the gate|'),
        head: at('# A heading of yours|'), middle: at('They ran| over into'), said: at('“Is it?” Yes. “It is.”|'), han: at('他合上了书。海是灰色的|'), arabic: at('أغلق الكتاب. كان البحر|'), none: at('|'), above: [at('\n|\nFirst words.'), at('|\n\nFirst words.'), at('\n***\n|\nFirst words.')], runs: m.runs('It was *his* log[^2], he said', 11), end: m.runs('And so', 6),
        day: [m.dayOf(new Date(2027, 2, 2, 3, 59)), m.dayOf(new Date(2027, 2, 2, 4, 0)), m.dayOf(new Date(2027, 0, 1, 1, 0))], asked: [m.askedIn('Slate. Why does it end with a book?\nI do not know.'), m.askedIn('Really?'), m.askedIn('No question here.')],
      };
    });
    assert.deepEqual(r.open, { before: 'Two is here.', words: 'They ran over', at: 13 }); assert.deepEqual(r.done, { before: 'One.', words: 'Two is here.', at: null }); assert.equal(r.between.words, 'One.'); assert.deepEqual(r.inside, { before: 'One.', words: 'Two is here.', at: null });
    assert.equal(r.empty.words, 'Then more.'); assert.equal(r.rule.words, 'A last line.'); assert.equal(r.name.words, 'He met Mr. Smith at the gate'); assert.equal(r.head.words, 'A heading of yours'); assert.equal(r.none, null); assert.deepEqual(r.above, [null, null, null], 'nothing stands above the caret');
    assert.equal(r.middle.at, 8); assert.equal(r.said.at, null); assert.deepEqual(r.han, { before: '他合上了书。', words: '海是灰色的', at: 5 }); assert.equal(r.arabic.words, 'كان البحر'); assert.ok(r.arabic.at);
    const cut = await p.evaluate(async () => { const { near } = await import('/ui/js/morning.js'), w = (n) => Array.from({ length: n }, (_, i) => 'word' + i).join(' '), a = `${w(40)}, and ${w(20)}`, b = w(200), c = '海是灰色的，'.repeat(60) + '他', d = '海是灰色的'.repeat(60); return [near(a, a.length, 34), near(b, b.length, 34), near(c, c.length, 34), near('short', 5, 34), near(d, d.length, 34), near(b, 700, 34)].map((x) => [x.words, x.at === x.words.length, x.whole]); });
    const spans = await p.evaluate(async () => { const { near, runs } = await import('/ui/js/morning.js'), w = (a, b) => Array.from({ length: b - a }, (_, i) => 'word' + (a + i)).join(' '), read = (x) => runs(x.words, x.at), i = `${w(0, 15)} *${w(15, 45)}* ${w(45, 50)}`, n = `${w(0, 16)}[^a note, of; many words that nobody reads here] ${w(16, 50)}`; return { em: read(near(i, i.length, 34)), note: read(near(n, n.length, 34)), inNote: read(near(n, n.indexOf('nobody'), 34)) }; });
    assert.deepEqual(spans.em.map((x) => (x.caret ? 'caret' : [x.em, x.text.trim().split(' ')[0]])), [[true, 'word16'], [false, 'word45'], 'caret'], 'begun inside italics, the rest turns italic'); assert.ok(!/note|nobody|[[\]]/.test([...spans.note, ...spans.inNote].map((x) => x.text || '').join('')), 'a piece of a note stands among the words');
    assert.deepEqual(cut[0].slice(0, 3), ['and ' + Array.from({ length: 20 }, (_, i) => 'word' + i).join(' '), true, false]); assert.match(cut[1][0], /^word1\d\d .*word199$/); assert.match(cut[2][0], /^(海是灰色的，)+他$/); assert.ok(cut[2][0].length < 100); assert.deepEqual(cut[3], ['short', true, true]);
    assert.ok(cut[4][0].length < 100 && cut[4][1] && cut[4][0].endsWith('海是灰色的'), 'a sentence without spaces or commas is not shortened'); assert.ok(cut[5][0].split(' ').length < 35 && cut[5][0].split(' ').length > 24, 'a long sentence with the caret in its middle is not shortened');
    assert.deepEqual(r.runs, [{ text: 'It was ', em: false }, { text: 'his', em: true }, { caret: true }, { text: ' log', em: false }, { text: ', he said', em: false }]); assert.deepEqual(r.end, [{ text: 'And so', em: false }, { caret: true }]);
    assert.deepEqual(r.day, ['2027-03-01', '2027-03-02', '2026-12-31']); assert.deepEqual(r.asked, ['Why does it end with a book?', '', '']);
    const on = await p.evaluate(async () => { const { readOn } = await import('/ui/js/morning.js'), long = 'word '.repeat(70).trim(), B = [{ id: 'b:1', kind: 'h', text: 'Heading' }, { id: 'b:2', kind: 'p', text: 'First one. Second one stands here. Third.' }, { id: 'b:3', kind: 'p', text: `${long}; and ${long}.` }];
      return [readOn(B, 'b:2', 12, { least: 4 }), readOn(B, 'b:2', 400, { least: 4 }), readOn(B, 'b:1', 0, { least: 2 }), readOn([], 'x', 0)]; });
    assert.deepEqual(on[0], { before: 'First one.', next: ['Second one stands here.'] }); assert.match(on[1].next[0], /^word .*word;$/); assert.equal(on[2].next[0], 'First one.'); assert.equal(on[3], null);
    await p.context().close();
  });

  await runner.check('no two days are the same: another thing leads, and the same one takes the other side', async () => {
    const p = await start(null, '#library'), pages = await p.evaluate(async () => { const { compose } = await import('/ui/js/morning.js'), out = [], two = [];
      for (const [list, have] of [[out, ['writing', 'reading', 'found', 'question']], [two, ['writing', 'reading']]]) for (let i = 1; i < 29; i++) list.push(compose({ day: `2027-02-${String(i).padStart(2, '0')}`, have, past: [...list], last: 'reading' }));
      return { out, two, one: compose({ day: '2027-02-02', have: ['reading'], past: [{ lead: 'reading', side: 'l' }] }) }; });
    for (const list of [pages.out, pages.two]) { list.forEach((x, i) => { if (i) assert.notEqual(x.lead, list[i - 1].lead, 'the same thing leads twice running'); const was = list.slice(0, i).findLast((q) => q.lead === x.lead); if (was) assert.notEqual(x.side, was.side, 'the same side'); assert.equal(new Set([x.lead, ...x.order]).size, 4); }); assert.equal(list[0].lead, 'reading', 'where you were last does not lead'); }
    assert.equal(new Set(pages.out.map((x) => x.lead)).size, 4, 'something never leads'); assert.deepEqual([pages.one.lead, pages.one.side], ['reading', 'r']); await p.context().close();
  });

  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub'); let ms;
  await runner.check('after you wrote and read, the next day opens on both, at the very words', async () => {
    const made = await fetch(`${srv.baseUrl}/api/manuscripts`, { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'The Keeper', kind: 'novel' }) }); ms = (await made.json()).manuscript; assert.ok(ms?.id, 'no manuscript');
    const p = await start('2027-03-01T20:00:00Z', `#studio/${ms.id}`); await p.waitForSelector('.cm-content'); await p.click('.cm-content .cm-line:last-child'); await p.keyboard.type('The keeper kept two books. The tides would not stay in their column. They ran over into');
    await kept((s) => s['place.' + ms.id]?.at > 80, 'the caret was not kept'); await p.waitForTimeout(0); await waitForCondition(() => JSON.stringify(fs.readdirSync(path.join(dir, 'manuscripts', ms.id)).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(dir, 'manuscripts', ms.id, f), 'utf8'))).includes('ran over into'), 'your words were not kept');
    await p.evaluate((id) => { location.hash = '#reader/' + id; }, work.id); await p.waitForSelector('.reading-host .page'); await kept((s) => s['place.' + work.id] && s.lastPlace.startsWith('#reader'), 'your place in the book was not kept'); await p.context().close();

    const q = await start('2027-03-02T07:30:00Z'); await stands(q); assert.equal(await where(q), '#morning'); assert.equal(await text(q, '.mn-day'), 'Tuesday 2 March');
    assert.equal(await text(q, '.mn-writing .mn-words'), 'They ran over into'); assert.equal(await text(q, '.mn-writing .mn-before'), 'The tides would not stay in their column.'); assert.match(await text(q, '.mn-writing .mn-of'), /^The Keeper/);
    assert.ok(await q.locator('.mn-writing .mn-words').evaluate((el) => el.lastElementChild?.matches('.mn-caret') && !el.lastElementChild.nextSibling), 'the caret does not stand at the end');
    const said = await text(q, '.mn-reading .mn-words'), book = createSampleEpub ? 'Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line.' : ''; assert.ok(said.startsWith(book), said); assert.equal(await q.locator('.mn-question, .mn-found').count(), 0, 'something was made up');
    assert.notEqual(state().lastPlace, '#morning', 'the page counts as where you stopped');
    await q.keyboard.press('Enter'); await q.waitForFunction(() => location.hash.startsWith('#reader/')); await q.waitForSelector('.reading-host .page'); await q.keyboard.press('0'); await stands(q); await q.click('.mn-writing'); await q.waitForSelector('.cm-content'); assert.ok((await where(q)).startsWith(`#studio/${ms.id}`));
    await q.goBack(); await stands(q); assert.equal(await where(q), '#morning'); await kept((s) => s.lastPlace.startsWith('#studio') && s.morning?.page?.day === '2027-03-02', 'the day was not kept'); await q.context().close();
  });

  await runner.check('it opens once a day, before four it is still yesterday, and not at all if you would rather go on', async () => {
    let p = await start('2027-03-02T18:00:00Z'); assert.ok((await where(p)).startsWith('#studio'), 'twice in one day'); await p.context().close();
    p = await start('2027-03-03T03:10:00Z'); assert.ok((await where(p)).startsWith('#studio'), 'at ten past three in the night'); await p.context().close();
    p = await start('2027-03-02T21:00:00Z', '#settings/look'); await p.getByRole('radio', { name: 'Where you stopped' }).click(); await kept((s) => s.opens === 'left', 'the choice was not kept'); await p.context().close();
    p = await start('2027-03-03T09:00:00Z'); assert.ok((await where(p)).startsWith('#studio'), 'it opened though you chose otherwise'); await p.click('.wordmark'); await stands(p); await kept((s) => s.morning?.past?.length === 1 && s.morning.page.lead !== s.morning.past[0].lead, 'yesterday leads again'); assert.equal(await lead(p), state().morning.page.lead); await p.context().close();
    p = await start('2027-03-03T10:00:00Z', '#settings/look'); await p.getByRole('radio', { name: 'The morning page' }).click(); await kept((s) => s.opens === 'morning', 'the choice was not kept'); await p.context().close();
  });

  await runner.check('a find and a question of your own stand on it for one day, each opening where it is', async () => {
    const id = `t-${work.id.slice(2)}-1`, block = (n) => `${id}:${n}`, first = await (await fetch(`${srv.baseUrl}/api/texts/${id}`, { headers: srv.headers })).json(), blocks = (first.text || first).blocks.filter((b) => b.kind !== 'h');
    const node = (b, quote) => ({ ref: b.id || block(1), start: b.text.indexOf(quote), end: b.text.indexOf(quote) + quote.length, quote, role: '' });
    put('discoveries/d-001.json', { id: 'd-001', date: '2027-03-04', agent: 'claude', kind: 'resonance', title: 'Marks', thesis: 'Both trust a mark more than a memory.', explanation: '', strength: .8, status: 'new', motifs: [], answers: [], wrongIf: '', nodes: [node(blocks[0], 'a mark cut into stone'), node(blocks[1], 'measuring twice')] });
    const named = await (async () => { const p = await start('2027-03-04T09:00:00Z', '#library'), r = await p.evaluate(async (w) => { const { foundAs } = await import('/ui/js/morning.js'); return foundAs({ id: 'd-x', nodes: [{ ref: 'note:Sea/Tide Notes.md', quote: 'Low water exposes the pilings.' }, { ref: w, quote: 'a mark cut into stone' }] }).ends.map((e) => [e.name, e.part, e.yours]); }, work.id); await p.context().close(); return r; })();
    assert.deepEqual(named, [['Tide Notes', '', true], [work.short || work.title, '', false]], 'a linked note, or a book as a whole, is not named');
    put('memory/yours/2027-03-03-pier.md', '---\nid: h-2027-03-03\ndate: 2027-03-03\ntitle: Pier\n---\nWalked out.\n\nWhy does everyone who writes about the sea end with a book?\n');
    await waitForCondition(async () => { const p = await start('2027-03-04T09:00:00Z', '#library'); const n = await p.evaluate(() => [ALEXANDRIA.discoveries.length, ALEXANDRIA.memories.length].join()); await p.context().close(); return n === '1,1'; }, 'the archive did not take them', 20000, 300);
    let p = await start('2027-03-04T09:00:00Z', '#morning'); await stands(p); assert.deepEqual(await p.locator('.mn-found .mn-words').allTextContents(), ['a mark cut into stone', 'measuring twice']); assert.equal(await text(p, '.mn-found .mn-thought'), 'Both trust a mark more than a memory.Claude Code'); assert.equal(await p.locator('.mn-found path').count(), 1, 'no thread');
    assert.equal(await text(p, '.mn-question .mn-words'), 'Why does everyone who writes about the sea end with a book?'); assert.equal(await p.locator('.mn-it').count(), 4);
    for (const [key, sel] of [['ArrowRight', 0], ['ArrowRight', 1], ['ArrowLeft', 0], ['ArrowLeft', 3]]) { await p.keyboard.press(key); assert.ok(await p.locator('.mn-it').nth(sel).evaluate((el) => el === document.activeElement), `${key} does not go to ${sel}`); }
    await p.click('.mn-question'); await p.waitForFunction(() => location.hash === '#human-memory/h-2027-03-03'); await p.goBack(); await stands(p); await p.click('.mn-found'); await p.waitForFunction(() => location.hash === '#discovery/d-001'); await kept((s) => s.morning.page.found === 'd-001', 'not kept'); await p.context().close();
    p = await start('2027-03-05T09:00:00Z', '#morning'); await stands(p); assert.equal(await p.locator('.mn-found, .mn-question').count(), 0, 'shown on a second day'); await p.context().close();
  });

  await runner.check('on a day with nothing new it is not yesterday’s page again: words you marked lead, or it does not open', async () => {
    let p = await start('2027-03-06T09:00:00Z'); assert.ok(!(await where(p)).startsWith('#morning'), 'the same page with another date'); await p.context().close();
    put('mornings/2027-03-07.json', { day: '2027-03-07', agent: 'claude', do: [{ agent: 'claude-code', verb: 'morning.compose', target: { surface: 'morning' }, params: { day: '2027-03-07', lead: 'question', order: ['reading'], question: { text: 'What else did they leave on the chart?', about: `t-${work.id.slice(2)}-2` } }, why: '' }] });
    p = await start('2027-03-07T09:00:00Z'); await p.waitForSelector('.morning.is-set .mn-lead.mn-question[data-agent=claude]'); await p.context().close(); // unless an agent found another to make of it
    const id = `t-${work.id.slice(2)}-2`, quote = 'A conscientious hydrographer leaves doubt visible rather than inventing a shoal.', made = await fetch(`${srv.baseUrl}/api/annotations`, { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ workId: work.id, textId: id, target: `${id}:2`, start: 0, end: quote.length, quote, note: '' }) }); assert.ok(made.ok, await made.text());
    p = await start('2027-03-08T09:00:00Z'); await stands(p); assert.equal(await lead(p), 'reading'); assert.equal(await text(p, '.mn-lead .mn-words'), quote); assert.match(await text(p, '.mn-lead .mn-of'), /White Paper/); assert.equal(await p.locator('.mn-rest .mn-it').count(), 2, 'where you stopped is not there');
    await p.click('.mn-lead'); await p.waitForFunction((quote) => location.hash.startsWith('#reader/') && [...document.querySelectorAll('.reader .blk')].some((el) => { const b = el.getBoundingClientRect(); return el.textContent.replace(/\u00ad/g, '').includes(quote) && b.top >= 0 && b.bottom <= innerHeight; }), quote); await kept((s) => s.morning.page.shelf, 'not kept'); await p.context().close();
  });

  await runner.check('nobody waits for a page that was asked for: it takes the place of yours when it comes, or waits where you left', async () => {
    const p = await start('2027-03-12T09:00:00Z', '#morning'); await stands(p); let let_go; const asked = [], words = () => text(p, '.mn-sheet'), answer = (q) => `event: done\ndata: ${JSON.stringify({ say: '', do: [{ verb: 'morning.compose', target: { surface: 'morning' }, params: { lead: 'question', order: ['writing'], question: { text: q, about: `${ms.id}/01` } }, why: '' }] })}\n\n`;
    await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] })); await p.route('**/api/arrange', async (r) => { asked.push(r.request().postDataJSON()); const body = await new Promise((go) => { let_go = go; }); await (body ? r.fulfill({ contentType: 'text/event-stream', body }) : r.fulfill({ status: 500, json: { error: 'No.' } })); });
    const ask = async (n) => { let_go = null; await p.click('#ask'); await p.waitForSelector('.dlg textarea, .live-ask textarea, textarea'); await p.keyboard.type('Compose another page'); await p.keyboard.press('Enter'); for (let i = 0; i < 100 && asked.length < n; i++) await p.waitForTimeout(50); assert.equal(asked.length, n); assert.equal(await p.locator('.live-arrange-card').count(), 0, 'a card to watch'); };
    const was = await words(); await ask(1); assert.equal(asked[0].place, 'morning'); assert.equal(await words(), was); let_go(answer("Is it the keeper's own?"));
    await p.waitForFunction(() => /Is it the keeper’s own\?/.test(document.querySelector('.morning.is-set .mn-lead')?.textContent)); assert.match(await text(p, '#stamp'), /Claude.*Step back$/); await kept((s) => JSON.stringify(s['hand.state']).includes("the keeper's own"), 'what is stored was changed');
    await ask(2); await p.keyboard.press('1'); await p.waitForFunction(() => location.hash === '#library'); let_go(answer('And whose is the other?')); await kept((s) => /whose is the other/.test(JSON.stringify(s['hand.state'])), 'not laid'); assert.equal(await where(p), '#library'); assert.ok(await p.locator('#stamp').isHidden());
    await p.keyboard.press('Alt+0'); await p.waitForFunction(() => /whose is the other/.test(document.querySelector('.morning.is-set .mn-lead')?.textContent)); const before = await words(); await ask(3); let_go(null); await p.waitForFunction(() => /made no page/.test(document.body.textContent)); assert.equal(await words(), before); await p.context().close();
  });

  await runner.check('the page an agent made is laid once and signed, its question in its own voice, and one Step back leaves yours', async () => {
    const id = `t-${work.id.slice(2)}-2`, quote = 'A conscientious hydrographer leaves doubt visible rather than inventing a shoal.', bar = (p) => text(p, '#stamp'), made = (day, params) => put(`mornings/${day}.json`, { day, agent: 'claude', do: [{ agent: 'claude-code', verb: 'morning.compose', target: { surface: 'morning' }, params: { day, ...params }, why: 'Your draft waits for it.' }] });
    made('2027-03-09', { lead: 'question', side: 'right', order: ['passage', 'writing'], passage: { ref: `${id}:2`, quote }, question: { text: 'Who asked them to stay in the column?', about: `${ms.id}/01` } });
    let p = await start('2027-03-09T09:00:00Z'); await p.waitForSelector('.morning.is-set .mn-question[data-agent=claude]'); assert.equal(await lead(p), 'question');
    assert.equal(await text(p, '.mn-lead .mn-words.voice'), 'Who asked them to stay in the column?'); assert.equal(await p.locator('.mn-question .mk-you').count(), 0, 'its question in your hand'); assert.match(await text(p, '.mn-lead .mn-of'), /^Claude.*The Keeper/);
    assert.equal(await text(p, '.mn-rest .mn-words'), quote); assert.equal(await p.locator('.mn-it').count(), 3); assert.match(await bar(p), /Claude.*Step back$/);
    await p.keyboard.press('1'); await p.waitForFunction(() => location.hash === '#library' && document.getElementById('stamp').hidden); await p.keyboard.press('Alt+0'); await p.waitForSelector('.morning.is-set .mn-lead.mn-question');
    await p.click('#stamp .st-back'); await p.waitForFunction(() => document.querySelector('.morning.is-set') && !document.querySelector('.mn-question[data-agent]') && document.getElementById('stamp').hidden); assert.ok(!/Who asked them/.test(await text(p, '.mn-sheet')));
    await kept((s) => s['hand.state']?.log.some((e) => e.status === 'stepped-back') && !s.morning.page.theirs, 'the step back was not kept'); await p.reload(); await p.evaluate(() => { location.hash = '#morning'; }); await stands(p); assert.equal(await p.locator('.mn-question[data-agent]').count(), 0, 'laid again after a Step back'); await p.context().close();
    made('2027-03-10', { lead: 'writing', order: ['question'], question: { text: 'And what is on the second page?', about: `${ms.id}/01` } }); p = await start('2027-03-10T09:00:00Z', '#morning'); await p.waitForSelector('.morning.is-set .mn-question[data-agent=claude]'); await kept((s) => s.morning.page.theirs?.lead === 'writing', 'what led was not kept');
    // Asked for on the page itself, no day is named: it is today's, and Step back returns to the one before it.
    await p.evaluate((about) => window.alexandria.direct([{ agent: 'claude-code', verb: 'morning.compose', target: { surface: 'morning' }, params: { lead: 'question', order: ['writing'], question: { text: 'Shall it be the lake?', about } }, why: '' }]), `${ms.id}/01`);
    await p.waitForFunction(() => /the lake/.test(document.querySelector('.morning.is-set .mn-lead.mn-question')?.textContent)); await p.click('#stamp .st-back'); await p.waitForFunction(() => /second page/.test(document.querySelector('.morning.is-set .mn-rest .mn-question')?.textContent)); await p.context().close();
    made('2027-03-11', { lead: 'passage', order: ['question'], passage: { ref: 't-gone-1:4', quote: 'Not there.' }, question: { text: 'Is it?', about: 't-gone-1' } }); p = await start('2027-03-11T09:00:00Z', '#morning'); await stands(p); assert.equal(await p.locator('.mn-question[data-agent]').count(), 0, 'yesterday’s page, or one that opens nothing'); assert.ok(await p.evaluate(() => document.getElementById('stamp').hidden)); await p.context().close();
  });

  await runner.check('whatever leads, everything can be read without scrolling, and no word is cut', async () => {
    const long = `They ran over into ${'the margin and the next day and the day after that, and '.repeat(9)}then stopped.`, save = async (content) => { const res = await fetch(`${srv.baseUrl}/api/manuscripts/${ms.id}/chapters/1`, { method: 'PUT', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ text: content }) }); assert.ok(res.ok, await res.text()); };
    const p = await start('2027-03-04T10:00:00Z', '#library');
    const look = async (theme, leads) => { for (const [i, k] of leads.entries()) {
      const r = await p.evaluate(async ([theme, k, side]) => { const { store } = await import('/ui/js/store.js'), { setTheme } = await import('/ui/js/themes.js'), { go } = await import('/ui/js/router.js'), K = ['writing', 'reading', 'found', 'question']; go('#library'); (setTheme || AX.userSetTheme)(theme, { quiet: true });
        store.set('morning', { page: { day: '2027-03-04', lead: k, side, order: K.filter((x) => x !== k), found: 'd-001', question: 'h-2027-03-03' }, past: [] }); go('#morning'); for (let i = 0; i < 200 && !document.querySelector('.morning.is-set'); i++) await new Promise((r) => requestAnimationFrame(r)); await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const s = document.querySelector('.mn-sheet'), box = s.getBoundingClientRect(), all = [...s.querySelectorAll('.mn-words, .mn-of, .mn-before, .mn-thought, .mn-day')].map((el) => { const g = document.createRange(); g.selectNodeContents(el); return [el.className, g.getBoundingClientRect()]; });
        return { lead: document.querySelector('.morning').dataset.lead, scrolls: s.scrollHeight - s.clientHeight, wide: s.scrollWidth - s.clientWidth, out: all.filter(([, q]) => q.left < box.left || q.right > box.right || q.top < box.top || q.bottom > box.bottom).map(([c]) => c), over: all.filter(([c, q], i) => all.some(([d, z], j) => j > i && !/before/.test(c + d) && Math.min(q.right, z.right) - Math.max(q.left, z.left) > 2 && Math.min(q.bottom, z.bottom) - Math.max(q.top, z.top) > 8 && !/thought/.test(c + d))).map(([c]) => c) }; }, [theme, k, i % 2 ? 'l' : 'r']);
      assert.deepEqual(r, { lead: k, scrolls: 0, wide: 0, out: [], over: [] }, `${theme}, ${k}`); } };
    for (const theme of ['mordant', 'habitus', 'glossa', 'zwischenraum']) await look(theme, ['writing', 'reading', 'found', 'question']);
    await save(long); await p.evaluate(async ([id, at]) => { const { store } = await import('/ui/js/store.js'); store.set('place.' + id, { n: 1, kind: 'chapter', at }); }, [ms.id, long.length + 40]); await waitForCondition(() => p.evaluate(async () => { const a = await import('/ui/js/archive.js'); await a.refresh(); return a.A.manuscripts[0].chapters[0].rawText.includes('the day after'); }), 'the long sentence did not come', 20000, 300);
    await look('mordant', ['writing', 'reading']); const shown = await text(p, '.mn-writing .mn-words'); assert.ok(long.endsWith(shown) && /^\S+ .{60,}/.test(shown), shown);
    const slow = 'the lighthouse keeper remembered every single column again '.repeat(26).trim(); await save(slow); await p.evaluate(async ([id, at]) => { const { store } = await import('/ui/js/store.js'); store.set('place.' + id, { n: 1, kind: 'chapter', at }); }, [ms.id, 860]); await waitForCondition(() => p.evaluate(async () => { const a = await import('/ui/js/archive.js'); await a.refresh(); return a.A.manuscripts[0].chapters[0].rawText.includes('lighthouse'); }), 'the slow sentence did not come', 20000, 300);
    await look('fairsheet', ['reading']); const mid = await text(p, '.mn-writing .mn-words'); assert.ok(slow.includes(mid) && mid.split(' ').length > 11, mid); await p.context().close();
  });
  await runner.check('nothing broke on the page', () => assert.deepEqual([...new Set(errors)], []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
