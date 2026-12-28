#!/usr/bin/env node
// Search finds what you can do and what was asked, wherever it was asked: adding books, a question about no chapter,
// what an agent's memory claims under its title, a phrase in curly quotes. And its bar stands in the margin.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, pageErrors = [];
const srv = await startRealServer(), browser = await launchBrowser();
const post = async (at, body, method = 'POST') => { const r = await fetch(srv.baseUrl + at, { method, headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(at + ': ' + await r.text()); return r.json(); };
const put = (at, text) => { const file = path.join(srv.archiveDir, at); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const book = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Long Quay', author: 'Ada Wick', chapters: [{ title: 'One', body: Array.from({ length: 40 }, (_, i) => `Paragraph ${i} speaks of a lantern on the quay, and of the men who carried it there every evening of the winter. ${'They came along the wall in twos, saying little, and set it down where the steps begin. '.repeat(4)}`) }] }), 'quay.epub');
const work = book.work.id;
const { manuscript } = await post('/api/manuscripts', { title: 'Field Notes on Ice', kind: 'essay' });
await post(`/api/manuscripts/${manuscript.id}/chapters/1`, { title: 'First', text: 'The rope froze.' }, 'PUT');
await post('/api/notes/file', { path: 'Coast/Ebb.md', content: 'The ebb carries the boats out past the mole.\n' });
// "the farolim" stands far down in each of them; before it stand many a "the", and a farolim without one.
const long = 'They would not give me any room in the court house, nor in the mill, nor in the barn, nor in the shed. '.repeat(4), last = long + 'At night I walked out to the farolim and back.';
await post(`/api/manuscripts/${manuscript.id}/chapters/2`, { title: 'Second', text: 'In the harbour there was no farolim yet.' }, 'PUT');
await post(`/api/manuscripts/${manuscript.id}/chapters/3`, { title: 'Third', text: 'On the hill a farolim was planned.\n\n' + last }, 'PUT');
await post('/api/notes/file', { path: 'Coast/Lights.md', content: last + '\n' });
await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Lights', author: 'Ada Wick', chapters: [{ title: 'Before', body: ['On the hill a farolim was planned.', long] }, { title: 'After', body: ['On the hill a farolim was planned.', last] }] }), 'lights.epub');
// "bosk" stands whole in the later of the two, after a "bosket".
const grown = 'We came by the bosket.', bosk = grown + '\n\n' + long + 'We slept by the bosk.';
await post(`/api/manuscripts/${manuscript.id}/chapters/4`, { title: 'Fourth', text: grown }, 'PUT'); await post(`/api/manuscripts/${manuscript.id}/chapters/5`, { title: 'Fifth', text: bosk }, 'PUT');
await post('/api/notes/file', { path: 'Woods/Whole.md', content: bosk + '\n' }); await post('/api/notes/file', { path: 'Woods/Grown.md', content: grown + '\n\n' + grown + '\n' });
await post(`/api/manuscripts/${manuscript.id}/chapters/6`, { title: 'Growing Bosket', text: 'Nothing yet.' }, 'PUT'); await post(`/api/manuscripts/${manuscript.id}/chapters/7`, { title: 'The Whole Bosk', text: 'Nothing yet.' }, 'PUT');
await post('/api/notes/file', { path: 'Woods/Apart.md', content: 'The path ends. A bosk begins.\n' }); await post('/api/memory', { title: 'Sunday walk', body: grown });
await post(`/api/manuscripts/${manuscript.id}/chapters/8`, { title: 'Eighth', text: 'The skerryman rows.\n\nThe pintleman waits.' }, 'PUT'); await post('/api/notes/file', { path: 'Coast/Broken.md', content: 'One pintle broke.\n' }); await post('/api/notes/file', { path: 'Hills/Two.md', content: 'We saw the tarns from there.\n' });
await post('/api/notes/file', { path: 'Hills/Beside.md', content: 'We came by the old tarn.\n' }); await post('/api/notes/file', { path: 'Hills/Near.md', content: 'We came by the tarnet.\n' }); await post('/api/notes/file', { path: 'Hills/Wide.md', content: 'The path ends. ' + 'Nothing stands here. '.repeat(20) + 'A tarn begins.\n' });
await post('/api/notes/file', { path: 'Coast/Far.md', content: 'The mole is old. A skerry is near.\n\n' + 'Nothing here.\n\n'.repeat(40) + 'We row to the skerry at dusk.\n' });
await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Wood and Bush', author: 'Ada Wick', chapters: [{ title: 'Shrubs', body: [grown, grown] }, { title: 'Boskets', body: ['Nothing yet.'] }, { title: 'A Bosk of Trees', body: ['Nothing yet.'] }, { title: 'Trees', body: bosk.split('\n\n') }] }), 'wood.epub');
// A note at the foot of a page has a word the page has not; and a long note has its two words in two paragraphs.
await importEpubApi(srv.baseUrl, Buffer.from('# Birds of the Quay\n\n## Morning\n\nIn the morning, in the harbour, in the wind, they came.[^1]\n\nThe men went out.\n\n[^1]: The kittiwake is a gull.\n'), 'birds.md');
await post('/api/notes/file', { path: 'Coast/Watch.md', content: 'A sentry is a man.\n\n' + 'Nothing here.\n\n'.repeat(40) + 'A sentry waited.\n\nHis brazier glowed.\n' });
await post('/api/notes/file', { path: 'Hills/Lit.md', content: 'A little while went by, and a little more.\n\nNobody knew who had lit it.\n\nIt was a little lamp.\n' });
await post('/api/notes/file', { path: 'Hills/Dock.md', content: 'The watchman held a zinnia.\n' }); await post('/api/notes/file', { path: 'Hills/Pier.md', content: 'The watchman paced the pier.\n\n' + 'Nothing here.\n\n'.repeat(40) + 'A zinnia, a zinnia, a zinnia bloomed.\n' });
await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Night Work', author: 'Ada Wick', chapters: [{ title: 'Early', body: ['Nothing yet.'] }, { title: 'Late', body: ['The brass lamp was lit.', long, 'He who little knew it slept.', long, 'They lit it again at dawn.'] }] }), 'night.epub');
const asked = (id, prompt, anchor, place, response = ['Because the winter was long.']) => put(`summons/${id}.json`, JSON.stringify({ id, agent: 'claude', date: '2026-01-02', prompt, response, anchor, place, surface: place }));
asked('s-1', 'Which halyard was it?', { ref: 'library', quote: '' }, 'library');
asked('s-2', 'Who paid the bosun?', { ref: work, quote: '' }, 'library');
put('memory/agents/claude/understanding.jsonl', JSON.stringify({ id: 'cl-u-01', date: '2026-01-02', title: 'How you read the sea', claim: 'You return to the binnacle in every winter.', text: 'Four books say so.' }) + '\n');

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
page.on('pageerror', (e) => pageErrors.push(e.stack || e.message));
page.on('filechooser', () => {}); // from the start: a browser without a window closes one at once that nobody waits for yet
const rows = () => page.locator('#finder .fi-hit').evaluateAll((all) => all.map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
const type = async (text) => { if (!await page.locator('#finder').isVisible()) await page.keyboard.press('Control+k'); await page.locator('#finder input').fill(text); await page.waitForTimeout(100); await page.waitForSelector('.fi-list[aria-busy=false]'); return rows(); };
const at = () => page.evaluate(() => location.hash);

try {
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#settings`, { waitUntil: 'load' }); await page.waitForSelector('.page.settings');
  const text = await page.evaluate(() => ALEXANDRIA.manuscripts[0].chapters[0].id);
  asked('s-3', 'Is the hawser too much?', { textId: text, quote: '' }, 'studio');
  await page.waitForFunction(() => ALEXANDRIA.summons.length === 3);

  await runner.check('when the books cannot be asked it says so, and does not ask on and on', async () => {
    let times = 0; const down = (r) => { times++; return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is away."}' }); };
    await page.route('**/api/search?*', down); await page.route('**/api/notes/list?*', async (r) => { await new Promise((s) => setTimeout(s, 60)); await r.continue().catch(() => {}); });
    await page.keyboard.press('Control+k'); await page.locator('#finder input').fill('capstan'); await page.locator('.fi-none', { hasText: 'The disk is away.' }).waitFor({ timeout: 5000 }); await page.waitForTimeout(700);
    ok(times <= 2, `it asked ${times} times`); ok(await page.locator('.fi-none').innerText() === 'The disk is away.', 'it no longer says why');
    await page.unroute('**/api/search?*'); await page.unroute('**/api/notes/list?*'); await page.locator('#finder input').fill(''); await page.locator('#finder input').fill('capstan'); await page.waitForFunction(() => document.querySelector('.fi-none')?.innerText === 'Nothing found'); await page.locator('#finder input').fill(''); await page.keyboard.press('Escape');
  });
  await runner.check('a question is found whatever it was about: it opens beside that, or where you are', async () => {
    const opened = async (q, word) => { ok(new RegExp(word).test((await type(q))[0]), `${q}: ${(await rows()).join(' / ')}`); await page.keyboard.press('Enter'); await page.waitForSelector('#finder', { state: 'hidden' }); await page.waitForSelector('.dlg >> text=Because the winter was long.'); };
    await type('halyard'); ok(await page.locator('.fi-title').evaluate((e) => !e.dataset.agent && e.classList.contains('mk-you')), 'your question is said to be the agent’s');
    await opened('halyard', 'Which halyard was it'); ok(await at() === '#settings', 'it leads away: ' + await at());
    ok(await page.locator('.dl-title').isHidden(), 'it is said to be about: ' + await page.locator('.dl-title').innerText()); await page.keyboard.press('Escape');
    await opened('bosun', 'Who paid the bosun'); ok(await at() === '#library/' + work, 'not at its book: ' + await at()); ok(/Long Quay/.test(await page.locator('.dl-title').innerText()), 'its book is not named'); await page.keyboard.press('Escape');
    await opened('hawser', 'Is the hawser too much'); ok(await at() === '#studio/' + text, 'not at its chapter: ' + await at());
    await page.goto(page.url().replace(/#.*/, '#settings')); await page.waitForSelector('.page.settings');
  });
  await runner.check('of two questions with the same words the one you moved to stays the one, when the notes come after it', async () => {
    for (const id of ['s-4', 's-5']) asked(id, 'Where does the grapnel lie?', { ref: 'library', quote: '' }, 'library', Array(8).fill('Under the second thwart, where it was put in the autumn. '.repeat(12).trim()));
    await page.waitForFunction(() => ALEXANDRIA.summons.length === 5);
    let go; const held = new Promise((r) => { go = r; }); await page.route('**/api/notes/list?*', async (r) => { await held; await r.continue(); });
    if (!await page.locator('#finder').isVisible()) await page.keyboard.press('Control+k');
    await page.locator('#finder input').fill('grapnel'); await page.waitForFunction(() => document.querySelectorAll('.fi-hit').length === 2);
    await page.keyboard.press('ArrowDown'); const on = () => page.locator('.fi-hit[aria-selected=true]').getAttribute('data-i'); ok(await on() === '1', 'not on the second');
    go(); await page.waitForSelector('.fi-list[aria-busy=false]'); ok(await on() === '1', 'you are on the first again'); await page.unroute('**/api/notes/list?*');
    const down = (by) => page.evaluate((by) => { const see = document.querySelector('.fi-see'); if (by) see.scrollTop = by; return see.scrollTop; }, by);
    ok(await down(200) === 200, 'its answer cannot be scrolled'); await page.keyboard.press('ArrowUp'); ok(await on() === '0' && await down() === 0, 'the other one does not begin at its beginning: ' + await down());
  });
  await runner.check('what an agent remembers is not found: it is for the agent', async () => {
    const r = await type('binnacle'); ok(!r.some((x) => /You return|How you read the sea/.test(x)), r.join(' / '));
  });
  await runner.check('a book that is about what you type says so, once, and opens', async () => {
    const meta = path.join(srv.archiveDir, 'books', work, 'meta.json');
    fs.writeFileSync(meta, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), subjects: ['Harbours in art', 'Lighthouses -- Fiction', 'Sea stories'] }));
    let r = []; for (const end = Date.now() + 8000; Date.now() < end && !r.length;) { await type(''); r = (await type('lighthouses')).filter((x) => !/^All /.test(x)); }
    ok(r.length === 1 && r[0] === 'Lighthouses, Fiction Long Quay, Ada Wick', r.join(' / ') || 'nothing');
    ok(await page.locator('.fi-hit mark').first().innerText() === 'Lighthouses', 'your word is not marked');
    ok(/^Ada Wick\s+Long Quay\s+Open\s+Lighthouses, Fiction$/.test((await page.locator('.fi-see').innerText()).trim()), 'beside it: ' + await page.locator('.fi-see').innerText());
    await page.keyboard.press('Enter'); await page.waitForSelector('#finder', { state: 'hidden' }); ok(await at() === '#library/' + work, 'it leads to ' + await at());
    await page.goto(page.url().replace(/#.*/, '#settings')); await page.waitForSelector('.page.settings');
  });
  await runner.check('a phrase in curly quotes is a phrase in your notes too', async () => {
    ok((await type('“carries the boats”')).some((r) => /Ebb/.test(r)), 'it is not found'); const r = await type('“boats the carries”'); ok(await page.locator('.fi-none').count() === 1, 'any words are a phrase: ' + r.join(' / '));
  });
  await runner.check('the bar beside a long passage stands in the margin, and Open ends where Close does', async () => {
    await type('lantern'); await page.waitForFunction(() => { const e = document.querySelector('.fi-see'); return e.scrollHeight > e.clientHeight + 40; });
    const far = await page.evaluate(() => { const right = (e) => e.getBoundingClientRect().right, see = document.querySelector('.fi-see'), open = right(see.querySelector('.fi-go .primary')); return { bar: see.getBoundingClientRect().left + see.clientLeft + see.clientWidth - open, end: right(document.querySelector('.fi-field')) - open, out: right(see) - innerWidth }; });
    ok(far.bar >= 20 && Math.abs(far.end) <= 1 && Math.abs(far.out) <= 1, JSON.stringify(far));
    // Nor can it be moved sideways. These browsers draw no bar: an edge as wide takes the same room.
    const aside = await page.evaluate(() => { const see = document.querySelector('.fi-see'); see.style.borderRight = '15px solid transparent'; see.scrollLeft = 50; const by = see.scrollLeft; see.style.borderRight = ''; see.scrollLeft = 0; return by; });
    ok(aside === 0, 'it goes ' + aside + ' px sideways');
  });
  const found = () => page.locator('#finder .fi-hit').evaluateAll((all) => all.filter((r) => r.querySelector('.fi-line')).map((r) => ({ all: r.innerText.replace(/\s+/g, ' '), marks: [...r.querySelectorAll('.fi-line mark')].map((m) => m.textContent).join('|') })));
  await runner.check('the last word may still be growing, but where it stands whole comes first: in your chapters, in notes and in books', async () => {
    const only = async (name) => { const back = page.locator('.fi-back .word'); if (await back.count()) await back.click(); if (name !== 'Everything') await page.locator('button.fi-group', { hasText: name }).click(); return found(); };
    for (const [typed, whole, grows] of [['the bosk', 'the bosk', 'the bosket'], ['bosk', 'bosk', 'bosket']]) {
      await type(typed); const top = () => page.locator('#hits .fi-hit').evaluateAll(els => Object.fromEntries(els.reverse().map(el => [el.getAttribute('aria-description'), el.dataset.id])));
      const firstByGroup = await top(), all = await found(), names = (lines) => lines.map((l) => `${l.all} [${l.marks}]`).join(' / ');
      for (const [chip, first, then] of [['Yours', 'Fifth, ', 'Fourth, '], ['Notes', 'Whole, Woods', 'Grown, Woods'], ['In books', 'Bush, Trees', 'Bush, Shrubs']]) {
        const lines = await only(chip), at = (name) => lines.findIndex((l) => l.all.includes(name)), said = names(lines);
        ok(at(first) >= 0 && at(first) < at(then), `${typed}: ${first} is not before ${then}: ${said}`); ok(lines[at(first)].marks === whole && lines[at(then)].marks.split('|')[0] === grows, `${typed}: ${said}`);
        // What only has the longer word does not stand above a book that says it: it is in the list of its kind.
        const there = (name) => all.some((l) => l.all.includes(name));
        ok(firstByGroup[chip] === (await top())[chip] && (chip === 'In books' || !there(then)), `${typed}, everything, ${chip}: ${names(all)}`);
      }
      // Beside the list, too: the other places of its chapter are those that say it.
      await page.waitForSelector('.fi-see .fi-text mark'); const beside = await page.locator('.fi-see mark').allInnerTexts(); ok(beside.length === 1 && beside[0] === whole, `${typed}, beside the list: ${beside.join('|')}`);
      await only('Everything');
    }
    await type('boske'); await only('Yours'); ok((await rows()).some((r) => /Fourth, /.test(r)), 'typing on does not find it: ' + (await rows()).join(' / ')); await only('Everything'); ok(/^“?The skerryman/.test((await type('skerrym'))[0]), (await rows()).join(' / '));
    ok(!(await type('bosk ')).some((r) => /Grown, Woods/.test(r)), 'a space after it brings them back: ' + (await rows()).join(' / '));
    // Where it stands whole nowhere, none is kept back for another, whatever their lines show.
    const both = await type('watchman zinn'); ok(['Dock', 'Pier'].every((name) => both.some((r) => r.includes(name + ', Hills'))), both.join(' / '));
    // Typing on, what the page itself holds is there before the server has answered.
    await type('skerry'); let go; const held = new Promise((r) => { go = r; }); for (const at of ['search', 'notes/list']) await page.route(`**/api/${at}?*`, async (r) => { await held; await r.continue().catch(() => {}); });
    await page.locator('#finder input').fill('skerryma'); const there = await waitForCondition(async () => (await rows()).some((r) => /The skerryman rows/.test(r)), '').then(() => page.locator('.fi-list').getAttribute('aria-busy'), () => 'nothing'); go(); ok(there === 'true', 'it waits for the server: ' + there); await page.waitForSelector('.fi-list[aria-busy=false]'); for (const at of ['search', 'notes/list']) await page.unroute(`**/api/${at}?*`);
    ok((await type('tarn')).some((r) => /Two, Hills/.test(r)), 'the same word with an ending is kept back: ' + (await rows()).join(' / '));
    // The same for names, and for your days among your notes.
    const before = (all, ...names) => { const at = names.map((n) => all.findIndex((r) => r.includes(n))); ok(at.every((x, i) => x >= 0 && (!i || x > at[i - 1])), `not ${names.join(', ')}: ${all.join(' / ')}`); };
    await type('bosk'); await only('Yours'); before(await rows(), 'The Whole Bosk', 'Growing Bosket');
    await only('Chapters'); before(await rows(), 'A Bosk of Trees Wood and Bush', 'Boskets Wood and Bush'); await only('Everything');
    const notes = async (typed) => { await type(typed); const all = page.locator('.fi-group[data-kind=notes][aria-pressed=false]'); if (await all.count()) await all.click(); return rows(); }; // the row that leads to all of them; once pressed, the next word is looked for there
    before(await notes('the bosk'), 'Whole, Woods', 'Apart, Woods', 'Sunday walk', 'Grown, Woods'); before(await notes('the tarn'), 'Beside, Hills', 'Wide, Hills', 'Near, Hills'); await type('the bosk'); await only('Everything'); // Wide: so far apart that its line has only one of them
    await page.keyboard.press('Escape');
  });
  await runner.check('Enter pressed at once waits for the word itself, where the page has only a longer one', async () => {
    const from = await at(); let go; const held = new Promise((r) => { go = r; }); await type('nothing of it'); for (const what of ['search', 'notes/list']) await page.route(`**/api/${what}?*`, async (r) => { await held; await r.continue().catch(() => {}); });
    await page.locator('#finder input').fill('pintle'); let still; try { await waitForCondition(async () => /The pintleman waits/.test((await rows())[0]), 'your chapter is not there at once'); await page.keyboard.press('Enter'); await page.waitForTimeout(150); still = await page.locator('#finder').isVisible(); } finally { go(); }
    await waitForCondition(async () => /Broken/.test(decodeURIComponent(await at())), 'the note that says it is not opened'); ok(still, 'it did not wait'); for (const what of ['search', 'notes/list']) await page.unroute(`**/api/${what}?*`); await page.evaluate((hash) => { location.hash = hash; }, from);
  });
  await runner.check('a long note is shown from where the words stand together, as its line is', async () => {
    const list = await type('the skerry'); ok(list.length === 1 && /We row to the skerry at dusk/.test(list[0]), list.join(' / ')); /* the skerryman of the eighth chapter is among yours */ await page.waitForSelector('.fi-see .fi-note'); ok(/^We row to the skerry/.test((await page.locator('.fi-see .fi-note').innerText()).trim()), 'beside it: ' + (await page.locator('.fi-see .fi-note').innerText()).slice(0, 200)); await page.keyboard.press('Escape');
  });
  await runner.check('what stands beside the list is what its line says: a note at the foot of the page too, and two words in two paragraphs', async () => {
    const see = async () => { await page.waitForSelector('.fi-see mark', { timeout: 5000 }).catch(() => {}); return (await page.locator('.fi-see').innerText()).replace(/\s+/g, ' '); }, marks = async () => (await page.locator('.fi-see mark').allInnerTexts()).join('|');
    let list = await type('in the kittiwake'); ok(list.length === 1 && /The kittiwake is a gull/.test(list[0]), list.join(' / ')); let said = await see(); ok(/The kittiwake is a gull/.test(said) && await marks() === 'kittiwake', said + ' / ' + await marks());
    list = await type('sentry brazier'); ok(/^A sentry waited|^…?.*sentry waited/.test(list[0]), list.join(' / ')); said = await see(); ok(/^\S* ?Watch.* A sentry waited\. His brazier glowed\./.test(said) && await marks() === 'sentry|brazier', said.slice(0, 200) + ' / ' + await marks());
    // The other places of a chapter are those with the word itself, though a longer one stands beside the small word.
    await type('who lit'); await page.locator('button.fi-group', { hasText: 'In books' }).click().catch(() => {}); await page.locator('.fi-hit', { hasText: 'Night Work' }).hover(); await page.waitForFunction(() => document.querySelector('.fi-title')?.textContent === 'Late'); await page.waitForSelector('.fi-place', { state: 'attached' }); const places = (await page.locator('.fi-place').allTextContents()).join(' / '); ok(/lit it again/.test(places) && !/little/.test(places), places); await page.keyboard.press('Escape');
    list = await type('who lit'); ok(/who had lit it/.test(list[0]), list.join(' / ')); said = await see(); ok(await marks() === 'lit', 'marked beside it: ' + await marks()); await page.keyboard.press('Escape');
  });
  await runner.check('with "the" before it, a word is shown where the two stand together: in your own chapters, in notes and in books, and those come first', async () => {
    await type('the farolim'); const lines = await page.locator('#finder .fi-hit').evaluateAll((all) => all.filter((r) => r.querySelector('.fi-line')).map((r) => { const line = r.querySelector('.fi-line'), marks = [...line.querySelectorAll('mark')], box = line.getBoundingClientRect(); return { all: r.innerText.replace(/\s+/g, ' '), marks: marks.map((m) => m.textContent), seen: marks.length > 0 && marks[0].getBoundingClientRect().right <= box.right + 1 }; }));
    const of = (name) => lines.find((l) => l.all.includes(name)) || { marks: ['nothing in ' + name + ': ' + lines.map((l) => l.all).join(' / ')] };
    for (const name of ['Third', 'Lights, Coast', 'After']) ok(of(name).marks.join('|') === 'the farolim' && of(name).seen, `${name}: ${JSON.stringify(of(name))}`);
    for (const name of ['Second', 'Before']) ok(of(name).marks.join('|') === 'farolim' && of(name).seen, `${name}: ${JSON.stringify(of(name))}`);
    const order = (a, b) => lines.indexOf(of(a)) < lines.indexOf(of(b)); ok(order('Third', 'Second') && order('After', 'Before'), 'not in this order: ' + lines.map((l) => l.all).join(' / '));
    ok(lines[0].all.includes('Third') && (await page.locator('.fi-see mark').allInnerTexts()).join('|') === 'the farolim', 'beside the first of them: ' + await page.locator('.fi-see').innerText());
  });
  await runner.check('books are added from Search, wherever you are, and you stay there', async () => {
    ok(/^Add books/.test((await type('add bo'))[0]), (await rows()).join(' / '));
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
    await chooser.setFiles({ name: 'added.epub', mimeType: 'application/epub+zip', buffer: Buffer.from(createSampleEpub({ title: 'The Added Book', author: 'Nell Marsh' })) });
    await page.waitForSelector('#toast >> text=1 book added.', { timeout: 12000 }).catch(async () => { throw new Error('it is not said: ' + await page.locator('#toast').textContent()); }); ok(await at() === '#settings', 'it leads away: ' + await at());
    ok(/^The Added Book/.test((await type('added book'))[0]), (await rows()).join(' / ')); await page.keyboard.press('Escape');
  });
  await runner.check('a letter missed is put right and said, in your notes too, and your words as typed are one press away', async () => {
    const said = async () => (await page.locator('.fi-instead span').count() ? page.locator('.fi-instead span').textContent() : '');
    const drawn = () => page.waitForSelector('.fi-list[aria-busy=false]');
    let r = await type('lantrn'); ok(await said() === 'lantern' && r.some((x) => /lantern/.test(x)), 'not put right: ' + await said() + ' / ' + r.join(' / '));
    r = await type('boatz'); ok(await said() === 'boats' && r.some((x) => /Ebb/.test(x)), 'your note is not looked in: ' + await said() + ' / ' + r.join(' / '));
    await type('lantrn'); await page.locator('.fi-instead button').press('Enter'); await drawn();
    ok(!await said() && !(await rows()).some((x) => /lantern/.test(x)), 'not as typed: ' + (await rows()).join(' / '));
    ok(await page.evaluate(() => document.activeElement.matches('#finder input')), 'the keyboard is lost');
    await page.keyboard.press('Escape');
  });
  await runner.check('what you can do is not asked about as a word to be put right', async () => {
    const sent = [], note = (q) => { if (q.url().includes('/api/search')) sent.push(new URL(q.url()).searchParams); };
    page.on('request', note); await type('settin'); page.off('request', note);
    ok(sent.length && sent.every((p) => !p.has('typed')) && !await page.locator('.fi-instead').count(), sent.map(String).join(' / '));
    await page.keyboard.press('Escape');
  });
  await runner.check('a name you type can be a note of yours, also when books have those words', async () => {
    const make = page.locator('#finder').getByRole('button', { name: 'New note' }), opened = (name) => page.waitForFunction((name) => decodeURIComponent(location.hash) === '#human-memory/n/' + name + '.md' && document.querySelector('#finder').hidden, name).catch(async () => { throw new Error(name + ' is not opened: ' + await at()); });
    const writes = async (name, words) => { await page.waitForFunction(() => document.activeElement?.closest?.('.ns-body'), null, { timeout: 5000 }).catch(() => { throw new Error('no caret in ' + name); }); await page.keyboard.type(words); const file = path.join(srv.archiveDir, 'memory', 'notes', name + '.md'); for (let i = 0; i < 100 && !fs.readFileSync(file, 'utf8').includes(words); i++) await page.waitForTimeout(100); ok(fs.readFileSync(file, 'utf8').includes(words), 'not kept: ' + fs.readFileSync(file, 'utf8')); };
    ok((await type('winter lantern')).length > 0, 'the book does not say it'); await make.waitFor(); await page.locator('#finder input').press('Shift+Enter'); await opened('winter lantern'); ok(fs.existsSync(path.join(srv.archiveDir, 'memory', 'notes', 'winter lantern.md')), 'there is no file'); await writes('winter lantern', 'It hangs by the door.');
    await type('Winter Lantern'); ok(!await make.isVisible(), 'offered though there is one'); await page.keyboard.press('Shift+Enter'); await opened('winter lantern');   // the one there is
    await type('lantern quay'); await make.click(); await opened('lantern quay'); await type('"lantern on the quay"'); ok(!await make.isVisible(), 'a phrase in quotation marks is no name');
    await type('bosun lamp hook'); ok(!await make.isVisible() && await page.locator('.fi-none').count() === 1, 'offered twice when nothing was found'); await type(''); ok(!await make.isVisible(), 'offered without a name'); await type('bosun lamp hook'); await page.keyboard.press('Enter'); await opened('bosun lamp hook'); await writes('bosun lamp hook', 'Bent, but it holds.');
  });
  await runner.check('a question of yours, a claim under it and a source are found by their words, and each opens where it stands', async () => {
    const project = (await post('/api/scholar/projects', { title: 'Who kept the light?' })).project.id, line = async (body) => (await post(`/api/scholar/projects/${project}/notes`, body)).note.id;
    await line({ kind: 'question', title: 'Who came first?' }); const q = await line({ kind: 'question', title: 'Who filled the paraffin tank?' }), c = await line({ kind: 'claim', title: 'The boy did, on Sundays.', parentId: q });
    await line({ kind: 'evidence', title: 'Two gallons, says the ledger.', parentId: c }); await line({ kind: 'claim', title: 'It was the widow.', parentId: q, proposedBy: 'claude' });
    await post('/api/scholar/sources', { type: 'book', title: 'Harbour Dues', author: [{ family: 'Pellworm', given: 'Ada' }], issued: { 'date-parts': [[1901]] } }); await post('/api/scholar/sources/from-work/' + work, {});
    const shown = () => page.locator('.fi-see').innerText(), under = (name) => page.locator('.fi-group').allTextContents().then((all) => ok(all.includes(name), 'not under ' + name + ': ' + all));
    const comes = async (words, first) => { await type(words); await page.waitForFunction((f) => document.querySelector('#finder .fi-hit')?.innerText.replace(/\s+/g, ' ').includes(f), first).catch(async () => { throw new Error(`${words}: ${(await rows()).join(' / ') || 'nothing'}`); }); };
    await comes('paraffin', 'Who filled the paraffin tank? Who kept the light?'); await under('Questions'); ok(/The boy did, on Sundays\./.test(await shown()), 'its claims do not stand beside it: ' + await shown());
    ok(await page.locator('.fi-see .fi-text').evaluateAll((all) => all.map((p) => p.dataset.agent || (p.classList.contains('mk-you') ? 'you' : '')).join()) === 'you,claude', 'whose they are is not said');
    await comes('widow', 'It was the widow. Claude Code, Who filled the paraffin tank?');
    await comes('sundays', 'The boy did, on Sundays. Who filled the paraffin tank?'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('.ask-claim textarea')?.value === 'The boy did, on Sundays.'); ok(await at() === '#questions/' + project, 'the address: ' + await at());
    await comes('gallons', 'Two gallons, says the ledger. The boy did'); await page.keyboard.press('Escape');
    await comes('paraffin', 'Who filled'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('.ask-claim textarea')?.value === 'Who filled the paraffin tank?'); // from the same page
    await comes('pellworm', 'Harbour Dues Ada Pellworm, 1901'); await under('Sources'); await page.keyboard.press('Enter'); await page.waitForFunction(() => /^#sources\//.test(location.hash) && document.querySelector('#main')?.innerText.includes('Harbour Dues'));
    ok((await type('long quay')).length > 0, 'the book is not found'); ok(!(await page.locator('.fi-group').allTextContents()).includes('Sources'), 'a book in the Library stands under Sources too: ' + (await rows()).join(' / '));
    await type('bollard'); await line({ kind: 'question', title: 'Which bollard held?' }); await page.waitForFunction(() => /Which bollard held/.test(document.querySelector('.fi-list').innerText)); await page.keyboard.press('Escape');
  });
  await runner.check('in what is found of a question, your words, an agent’s and a book’s are told apart', async () => {
    const project = (await post('/api/scholar/projects', { title: 'Who mended the nets?' })).project.id, line = async (body) => (await post(`/api/scholar/projects/${project}/notes`, body)).note;
    const passage = 'The seine was tarred on the shingle.', links = [{ workId: work, quote: passage }], q = await line({ kind: 'question', title: 'Who tarred it?' });
    await line({ kind: 'evidence', title: passage, parentId: q.id, links }); await line({ kind: 'evidence', title: 'My uncle, by the look of it.', body: 'He had the oakum.', parentId: q.id, links: [{ workId: work, quote: 'Caulking is an old trade.' }] });
    const his = await line({ kind: 'claim', title: 'The cooper tarred it.', parentId: q.id, proposedBy: 'claude' }); await post(`/api/scholar/projects/${project}/notes/${his.id}`, { title: 'The wheelwright tarred it.' }, 'PATCH');
    const whose = (which) => page.locator(which).evaluateAll((all) => all.map((e) => e.innerText + ': ' + (e.dataset.agent || (e.classList.contains('mk-you') ? 'you' : 'nobody'))).join(' / '));
    const says = async (words, title, below) => { await type(words); const got = [await whose('.fi-see .fi-title'), await whose('.fi-see .fi-text')]; ok(got[0] === title && got[1] === below, words + ': ' + got.join(' | ')); };
    await page.keyboard.press('Control+k'); await page.waitForSelector('#finder .fi-hit'); await type('tarred it'); await page.waitForFunction(() => /wheelwright/.test(document.querySelector('.fi-list').innerText));
    await says('seine', passage + ': nobody', '');
    await says('who tarred', 'Who tarred it?: you', `${passage}: nobody / My uncle, by the look of it.: you / The wheelwright tarred it.: you`);
    await says('oakum', 'My uncle, by the look of it.: you', 'He had the oakum.: you / Caulking is an old trade.: nobody');
    await says('caulking', 'My uncle, by the look of it.: you', 'Caulking is an old trade.: nobody'); ok(!await page.locator('.fi-hit .fi-line').first().evaluate((e) => e.classList.contains('mk-you')), 'in the list it is yours');
    await page.keyboard.press('Escape');
  });
  await runner.check('Enter waits for your questions as well, and makes no note while they are on their way', async () => {
    let go; const held = new Promise((r) => { go = r; }), asked = [], came = (what) => page.waitForResponse((r) => r.url().includes(what + '?')).catch(async () => { throw new Error(`${what} was never answered. Asked: ${asked.join(' ')}; the page says ${await page.evaluate(() => document.querySelector('#finder')?.innerText.slice(0, 300))}`); });
    await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => window.ALEXANDRIA?.manuscripts?.length && document.querySelector('#main .page')); await page.route('**/api/scholar/for-search', async (route) => { await held; await route.continue(); });
    await page.keyboard.press('Control+k'); const both = Promise.all([came('/api/search'), came('/api/notes/list')]); page.on('request', (r) => asked.push(r.url().split('/api/')[1] || '')); page.on('requestfailed', (r) => asked.push('FAILED ' + r.url().split('/api/')[1])); await page.locator('#finder input').fill('paraffin'); await both; await page.waitForTimeout(150);
    ok(await page.locator('.fi-none').count() === 0, 'it says that there is nothing'); await page.keyboard.press('Enter'); go();
    await page.waitForFunction(() => document.querySelector('.ask-claim textarea')?.value === 'Who filled the paraffin tank?').catch(async () => { throw new Error('it leads to ' + await at()); });
    ok(!fs.existsSync(path.join(srv.archiveDir, 'memory', 'notes', 'paraffin.md')), 'a note was made'); await page.unroute('**/api/scholar/for-search');
  });
  await runner.check('a part of Settings, moving in from Obsidian, a way to add and an export are found by name, and listed only then', async () => {
    const list = await type(''); ok(list.length <= 3 && !list.includes('Sources') && !list.some((r) => /^(Backup|Trash|Kindle)/.test(r)), 'before you type: ' + list.join(' / '));
    for (const [name, row, to] of [['backup', /^Backup Settings$/, '#settings/backup'], ['obsidian', /^Move in from Obsidian Notes$/, '#human-memory/movein'], ['trash', /^Trash Notes$/, '#human-memory/trash'], ['export', /^Export Field Notes on Ice$/, '#export/' + manuscript.id], ['codex', /^Agents Settings$/, '#settings/agents']]) {
      const first = (await type(name))[0]; ok(row.test(first), `${name}: ${(await rows()).join(' / ')}`); await page.keyboard.press('Enter'); await page.waitForFunction((to) => location.hash === to, to).catch(async () => { throw new Error(`${name} leads to ${await at()}`); });
    }
    ok(/^Kindle highlights Add from$/.test((await type('kindle'))[0]), (await rows()).join(' / ')); await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  });
  await runner.check('what you look for next is looked for everywhere, whatever you narrowed the last search to', async () => {
    await post('/api/notes/file', { path: 'Coast/Quay.md', content: 'The quay at low tide.\n' }); const note = async () => (await rows()).some((r) => /^Quay Coast/.test(r)), chosen = () => page.locator('.fi-back .fi-group').evaluateAll(a => a[0]?.textContent || 'Everything');
    await type('lantern quay'); await type('quay'); await waitForCondition(note, 'the note does not come'); await page.locator('button.fi-group', { hasText: 'In books' }).click(); ok(!await note(), 'it is not narrowed'); await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k'); await page.waitForSelector('#finder .fi-hit'); ok(/^In books/.test(await chosen()), 'opened again it shows something else: ' + await chosen()); await type('lantern'); await type('quay'); ok(/^Everything/.test(await chosen()) && await note(), 'your note is kept from you: ' + await chosen()); await page.keyboard.press('Escape');
  });
  await runner.check('a passage you cut and a note you threw away are found on the last day that had them, also when you looked for the word before', async () => {
    const chapter = `/api/manuscripts/${manuscript.id}/chapters/1`, today = await page.evaluate(() => new Date().toLocaleDateString('en-GB', { day: 'numeric' })), keep = () => post('/api/history/snapshot', { auto: true }), whole = 'The rope froze.\n\nThe widow counted **ninety** steps in the dark.\n\nNobody asked.', long = (n) => Array.from({ length: 40 }, (_, i) => `Line ${i} of the ${n} tide.`).join('\n\n');
    await post(chapter, { title: 'First', text: ['Early.', long('spring'), long('neap'), whole].join('\n\n') }, 'PUT'); await post('/api/notes/file', { path: 'Coast/Mongoose.md', content: 'It slept in the sail locker.\n' }); await keep();
    const groups = () => page.locator('.fi-group').allTextContents();
    await page.evaluate(() => { location.hash = '#settings'; }); await page.waitForSelector('.page.settings'); // from a page where you are writing nothing
    await page.waitForFunction(() => /ninety/.test(JSON.stringify(ALEXANDRIA.manuscripts))); await type('ninety steps'); await page.waitForTimeout(400); ok(!(await groups()).includes('Earlier days'), 'it still stands: ' + await groups()); await page.keyboard.press('Escape');
    await post(chapter, { title: 'First', text: ['Late.', long('spring'), 'The rope froze.\n\nNobody asked.'].join('\n\n') }, 'PUT'); await post('/api/notes/file?path=' + encodeURIComponent('Coast/Mongoose.md'), { path: 'Coast/Mongoose.md' }, 'DELETE'); await page.waitForFunction(() => !/ninety/.test(JSON.stringify(ALEXANDRIA.manuscripts)));
    await page.waitForTimeout(1600); // what is on the disk is looked at again
    await page.keyboard.press('Control+k'); await page.waitForFunction(() => /ninety/.test(document.querySelector('.fi-hit .fi-line')?.textContent)).catch(async () => { throw new Error((await rows()).join(' / ') || 'nothing'); });
    ok((await groups()).join() === 'Earlier days', 'groups: ' + await groups()); const row = (await rows())[0]; ok(/First, Field Notes on Ice, /.test(row) && row.includes(today), row); ok(/^The widow counted/.test(await page.locator('.fi-see .fi-text').first().innerText()), await page.locator('.fi-see').innerText());
    await page.keyboard.press('Enter'); await page.waitForFunction(() => /^#days\/manuscripts\//.test(location.hash) && /ninety/.test(document.querySelector('.tw-text')?.innerText)).catch(async () => { throw new Error('it leads to ' + await at()); });
    await page.waitForFunction(() => { // forty passages before it went with it
      const box = document.querySelector('.tw.scroller').getBoundingClientRect(), walk = document.createTreeWalker(document.querySelector('.tw-text'), NodeFilter.SHOW_TEXT), r = document.createRange();
      while (walk.nextNode()) { const i = walk.currentNode.data.indexOf('ninety'); if (i < 0) continue; r.setStart(walk.currentNode, i); r.setEnd(walk.currentNode, i + 6); const its = r.getBoundingClientRect(); return its.top >= box.top && its.bottom <= box.bottom; }
    }).catch(() => { throw new Error('the page does not open at the passage'); });
    await type('sail locker'); await page.waitForFunction(() => /^Mongoose|sail locker/.test(document.querySelector('.fi-hit')?.innerText)); ok((await groups()).includes('Earlier days'), 'the note: ' + await groups()); await page.keyboard.press('Escape');
  });
  await runner.check('a day is found by its date, however you write it, and by its month and year', async () => {
    for (const [date, title, body] of [['2024-06-02', '2 June 2024', 'The gannets came back.'], ['2024-06-20', '20 June 2024', 'Fog until noon.'], ['2024-06-21', 'The long evening', 'We ate outside.']]) await post('/api/memory', { date, title, body });
    await page.waitForFunction(() => ALEXANDRIA.memories.filter((m) => m.date?.startsWith('2024-06')).length === 3);
    for (const words of ['2 June 2024', 'June 2, 2024', '2024-06-02', '2 June', '2 jun 2024', 'June 2nd, 2024', 'Sunday 2 June 2024', '02.06.2024', '2/6/2024']) { const got = await type(words); ok(/gannets/.test(got[0]) && !got.some((r) => /Fog|long evening/.test(r)), words + ': ' + got.join(' / ')); }
    const month = (await type('June 2024')).join(' / '); ok(/gannets/.test(month) && /Fog/.test(month) && /long evening/.test(month), 'the month: ' + month); ok(/long evening/.test((await type('21 June 2024'))[0]), 'one with a name: ' + await rows());
    const word = (await type('june')).join(' / '); ok(!/gannets|Fog/.test(word), 'a month alone is a word: ' + word);
  });
  await runner.check('words found in a chapter come before its plan; plans stand beside their chapter and never push chapters out of the first four', async () => {
    const { manuscript: novel } = await post('/api/manuscripts', { title: 'The Salt Quay', kind: 'novel' });
    const names = ['Breakwater', 'Soundings', 'Low Water', 'Bell Buoy', 'First Light'];
    for (let i = 0; i < names.length; i++) {
      const extra = i < 2 ? ' The amber compass points north.' : '';
      await post(`/api/manuscripts/${novel.id}/chapters/${i + 1}`, { title: names[i], text: `In ${names[i]} we carried the saltwind lantern down the stone steps.${extra}` }, 'PUT');
      await post(`/api/manuscripts/${novel.id}/plans/${i + 1}`, { plan: `Outline for ${names[i]}: mention the saltwind lantern at dusk.${extra}` }, 'PUT');
    }
    await post('/api/notes/file', { path: 'Coast/Saltwind.md', content: 'A note about the saltwind lantern and the amber compass.\n' });
    await page.evaluate(() => import('/ui/js/archive.js').then((m) => m.refresh()));
    await page.waitForFunction((id) => ALEXANDRIA.manuscripts.find((m) => m.id === id)?.chapters.length === 5, novel.id);
    // 1. Five chapters + five plans + a note: first four Yours rows are all chapters, zero plans.
    await type('"saltwind lantern"');
    const yoursRows = () => page.locator('#finder .fi-hit[aria-description="Yours"]').evaluateAll((all) => all.map((r) => ({ text: r.innerText.replace(/\s+/g, ' ').trim(), under: r.querySelector('.fi-under')?.textContent?.trim() || '' })));
    await waitForCondition(async () => (await yoursRows()).length === 4, 'four Yours rows for saltwind lantern');
    const firstFour = await yoursRows();
    ok(firstFour.every((r) => !/\bPlan$/.test(r.under)), 'plans pushed chapters out of the first four: ' + JSON.stringify(firstFour));
    // Narrow to Yours: every chapter comes before its plan, and each plan stands immediately beside its chapter.
    await page.locator('button.fi-group', { hasText: 'Yours' }).click();
    await waitForCondition(async () => (await yoursRows()).length === 10, 'all ten Yours rows (5 chapters + 5 plans)');
    const allTen = await yoursRows();
    for (let i = 0; i < 10; i += 2) {
      ok(!/\bPlan$/.test(allTen[i].under), `row ${i} should be chapter: ${JSON.stringify(allTen[i])}`);
      ok(/\bPlan$/.test(allTen[i + 1].under), `row ${i + 1} should be its plan: ${JSON.stringify(allTen[i + 1])}`);
      const chName = allTen[i].under.split(',')[0].trim();
      ok(allTen[i + 1].under.includes(chName), `plan should stand beside ${chName}: ${JSON.stringify(allTen[i + 1])}`);
    }
    // 2. Two chapters + two plans + a note: both chapters come before their plans, each plan beside its chapter.
    await type('"amber compass"');
    await waitForCondition(async () => (await yoursRows()).length === 4, 'four Yours rows (2 chapters + 2 plans) for amber compass');
    const twoAndTwo = await yoursRows();
    ok(!/\bPlan$/.test(twoAndTwo[0].under) && /\bPlan$/.test(twoAndTwo[1].under) && twoAndTwo[1].under.includes(twoAndTwo[0].under.split(',')[0].trim()), 'first chapter then its plan: ' + JSON.stringify(twoAndTwo));
    ok(!/\bPlan$/.test(twoAndTwo[2].under) && /\bPlan$/.test(twoAndTwo[3].under) && twoAndTwo[3].under.includes(twoAndTwo[2].under.split(',')[0].trim()), 'second chapter then its plan: ' + JSON.stringify(twoAndTwo));
    await page.keyboard.press('Escape');
  });
  await runner.check('no script failed', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
