#!/usr/bin/env node
// Sources, questions, their table, templates and the people of a draft: what something else writes to them shows by itself,
// and what you are writing there stays under your hands.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { inLanes } from './helpers/lanes.mjs';
import { ownTime, pass } from './helpers/time.mjs';

const only = process.argv[2]; // a word of the checks to run
const { check: each, finish } = createRunner(), browser = await launchBrowser(), errors = [];

const follows = async (check, after) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-follows-'));
  const put = (rel, words) => { const at = path.join(root, rel); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, words); };
  put('manuscripts/ms-a/01.md', 'Reyes came down to the quay. Ines called to Reyes. “Where is Will?” said Ines. Will was asleep, and Reyes let Will sleep. Ines laughed at Reyes, and Will woke. [@yates]');
  put('manuscripts/ms-a/manuscript.json', JSON.stringify({ id: 'ms-a', title: 'Salt', kind: 'novel', style: 'apa', parts: [], chapters: [{ id: 'ms-a/01', n: 1, title: 'The Quay', file: '01.md' }] }));
  const server = await startRealServer({ archiveDir: root, keepArchive: true });
  const send = async (method, url, body) => {
    const res = await fetch(server.baseUrl + url, { method, headers: { ...server.headers, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    ok(res.ok, `${method} ${url} answered ${res.status}`); return res.json();
  };
  after(async () => { await server.stop(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, server); await ownTime(c);
  await c.addInitScript(() => {
    const Plain = window.EventSource;
    window.EventSource = class extends Plain { constructor(...a) { super(...a); this.addEventListener('ready', () => { window.listens = true; }); this.addEventListener('change', () => { window.told = (window.told || 0) + 1; }); } };
  });
  const open = async (hash) => { const p = await c.newPage(); p.setDefaultTimeout(patient(15000) * 2); /* the lanes share one computer */ p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${server.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`, { timeout: 45000 }); await p.waitForFunction(() => window.listens); return p; };
  /** Something else writes, and this window has been told and has had the time to do something about it. */
  const elsewhere = async (p, doing) => { const n = await p.evaluate(() => window.told || 0), x = await doing(); await p.waitForFunction((k) => (window.told || 0) > k, n); await pass(p, 900); return x; };
  const seen = (p, sel, text, there = true) => p.waitForFunction(([s, t, is]) => [...document.querySelectorAll(s)].some((x) => (x.value || x.textContent).includes(t)) === is, [sel, text, there]).catch(async () => { throw new Error(`${sel} ${there ? 'never said' : 'still says'} “${text}”: ${JSON.stringify(await p.locator(sel).evaluateAll((all) => all.map((x) => x.value || x.textContent)))}`); });
  const inHand = (p) => p.evaluate(() => { const x = document.activeElement; return x.value || x.textContent; });

  const { source } = await send('POST', '/api/scholar/sources', { id: 'yates', type: 'book', title: 'The Art of Memory', author: [{ family: 'Yates', given: 'Frances' }], issued: { 'date-parts': [[1966]] } });
  const project = (await send('POST', '/api/scholar/projects', { title: 'Tides' })).project.id, notes = `/api/scholar/projects/${project}/notes`;
  const note = async (kind, title, parentId = null, more = {}) => (await send('POST', notes, { kind, title, parentId, ...more })).note.id;
  const q = await note('question', 'Who keeps the light?'), claim = await note('claim', 'The keeper does.', q);

  await check('Sources: one added, changed and removed by something else', async () => {
    const p = await open('sources'); await seen(p, '.src-what', 'The Art of Memory');
    await send('POST', '/api/scholar/sources', { id: 'carson', type: 'book', title: 'The Edge of the Sea' }); await seen(p, '.src-what', 'The Edge of the Sea');
    // An editor of your own writes the file.
    const at = path.join(root, 'scholar'), file = fs.readdirSync(at, { recursive: true }).map((f) => path.join(at, f)).find((f) => /\.json$/.test(f) && fs.readFileSync(f, 'utf8').includes('The Edge of the Sea'));
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('The Edge of the Sea', 'Under the Sea-Wind')); await seen(p, '.src-what', 'Under the Sea-Wind'); await seen(p, '.src-what', 'The Edge of the Sea', false);
    await send('DELETE', '/api/scholar/sources/carson'); await seen(p, '.src-what', 'Under the Sea-Wind', false); await p.close();
  });

  await check('Sources: the part you are writing in stays, the others say what is there now, and the list follows after you', async () => {
    const p = await open('sources/' + source.id), title = p.locator('.part-title'); await title.waitFor(); await title.click(); await p.keyboard.press('End'); await p.keyboard.type(', again');
    await elsewhere(p, async () => { await send('PATCH', '/api/scholar/sources/' + source.id, { publisher: 'Routledge', issued: { 'date-parts': [[1967]] } }); await send('POST', '/api/scholar/sources', { id: 'later', type: 'book', title: 'A Later One' }); });
    equal(await inHand(p), 'The Art of Memory, again', 'what you write'); await seen(p, '.src-when', '1967');
    await p.keyboard.type('.'); await p.keyboard.press('Enter'); await seen(p, '.src-what', 'A Later One'); await seen(p, '.src-what', 'The Art of Memory, again.');
    const now = (await send('GET', '/api/scholar/sources')).sources.find((s) => s.id === source.id); equal([now.title, now.publisher, now.issued['date-parts'][0][0]], ['The Art of Memory, again.', 'Routledge', 1967], 'both are kept'); await p.close();
  });

  await check('a draft prints a citation as its source is now, while the list of sources is shut', async () => {
    const p = await open('studio/ms-a/01'); await seen(p, '.ed-cite', '1967'); await send('PATCH', '/api/scholar/sources/' + source.id, { issued: { 'date-parts': [[1999]] } }); await seen(p, '.ed-cite', '1999'); await p.close();
  });

  await check('Questions: one more, other words, and one taken away', async () => {
    const p = await open('questions/' + project); await seen(p, '.ask-q', 'Who keeps the light?'); await p.locator('.ask-q').first().focus();
    const other = await note('question', 'Who built it?'); await seen(p, '.ask-q', 'Who built it?'); equal(await inHand(p), 'Who keeps the light?', 'the keyboard is where it was');
    await send('PATCH', `${notes}/${other}`, { title: 'Who paid for it?' }); await seen(p, '.ask-q', 'Who paid for it?'); await send('DELETE', `${notes}/${other}`); await seen(p, '.ask-q', 'Who paid for it?', false); await p.close();
  });

  await check('Questions: what you are writing stays where it is, with the caret in it, and goes on being yours', async () => {
    const p = await open('questions/' + project), field = p.locator('.new-supports'); await p.locator('.ask-c').first().click(); await field.click(); await p.keyboard.type('The log says'); await p.keyboard.press('ArrowLeft');
    await note('evidence', 'The lamp was cold.', claim, { links: [{ ref: claim, relation: 'contradicts' }] }); await seen(p, '.ask-contradicts textarea', 'The lamp was cold.');
    equal(await p.evaluate(() => [document.activeElement.value, document.activeElement.selectionStart]), ['The log says', 11], 'your line'); await p.keyboard.press('End'); await p.keyboard.type(' so.'); await p.keyboard.press('Enter'); await seen(p, '.ask-supports textarea', 'The log says so.'); await p.close();
  });

  await check('Questions: a claim taken away while you write in it is there again, with your words', async () => {
    const mine = await note('claim', 'Nobody does.', q), p = await open('questions/' + project); await p.locator('.ask-c', { hasText: 'Nobody does.' }).first().click(); await p.locator('.ask-claim textarea').click(); await p.keyboard.press('End'); await p.keyboard.type(' Not any more.');
    await elsewhere(p, () => send('DELETE', `${notes}/${mine}`)); equal(await inHand(p), 'Nobody does. Not any more.', 'under your hands'); await p.locator('.ask-claim textarea').blur();
    await waitForCondition(async () => (await send('GET', notes)).notes.some((n) => n.id === mine && n.title === 'Nobody does. Not any more.' && n.parentId === q), 'kept', 10000); await seen(p, '.ask-c', 'Nobody does. Not any more.'); equal(await p.locator('.ask-say').textContent(), '', 'nothing went wrong');
    // Only looked at, it goes when you are out of it.
    await p.locator('.ask-claim textarea').click(); await elsewhere(p, () => send('DELETE', `${notes}/${mine}`)); equal(await inHand(p), 'Nobody does. Not any more.', 'you are in it'); await p.locator('.ask-claim textarea').blur(); await seen(p, '.ask-c', 'Nobody does.', false); await p.close();
  });

  await check('the table: another question stands in it, and the words you look for stay', async () => {
    const p = await open('questions/' + project); await p.click('.ask-ways button'); await p.waitForSelector('.rt'); await note('question', 'Is it lit in summer?'); await seen(p, '.rt-q', 'Is it lit in summer?');
    await p.fill('.rt-add', 'Mem'); await p.focus('.rt-add'); await elsewhere(p, () => note('question', 'And in winter?')); equal(await inHand(p), 'Mem', 'what you look for');
    await p.keyboard.press('Escape'); await p.locator('.rt th[data-q]').first().focus(); await seen(p, '.rt-q', 'And in winter?');
    await p.locator('button', { hasText: /^List$/ }).click(); await p.waitForSelector('.ask-q'); await p.close(); // the page remembers which of the two you had
  });

  const projectOf = async (title) => (await send('POST', '/api/scholar/projects', { title })).project.id, notesOf = async (id) => (await send('GET', `/api/scholar/projects/${id}/notes`)).notes;
  await check('Questions: their project is taken away while you write a claim: it is there again with your words, and no other is touched', async () => {
    const [mine, other] = [await projectOf('Lamps'), await projectOf('Bells')], ids = {};
    for (const [id, name] of [[mine, 'lamp'], [other, 'bell']]) { const at = `/api/scholar/projects/${id}/notes`, top = (await send('POST', at, { kind: 'question', title: `Whose ${name}?` })).note.id; ids[id] = (await send('POST', at, { kind: 'claim', title: `Our ${name}.`, parentId: top })).note.id; }
    // In an archive from before, each project counted its notes from 1: two of them have a claim with one number.
    const at = path.join(root, 'scholar'), file = fs.readdirSync(at, { recursive: true }).map((f) => path.join(at, f)).find((f) => path.basename(f) === ids[other] + '.md'), was = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(path.join(path.dirname(file), ids[mine] + '.md'), was.replaceAll(ids[other], ids[mine])); fs.rmSync(file);
    equal((await notesOf(other)).find((n) => n.title === 'Our bell.').id, ids[mine], 'the claims have one number'); const p = await open('questions/' + mine), field = p.locator('.ask-claim textarea'); await p.locator('.ask-c', { hasText: 'Our lamp.' }).first().click(); await field.click(); await p.keyboard.press('End'); await p.keyboard.type(' Surely.');
    await elsewhere(p, () => send('DELETE', '/api/scholar/projects/' + mine)); equal(await inHand(p), 'Our lamp. Surely.', 'under your hands'); await p.keyboard.type(' Yes.'); await field.blur();
    await waitForCondition(async () => (await send('GET', '/api/scholar/projects')).projects.some((x) => x.id === mine), 'the project again', 10000);
    await waitForCondition(async () => (await notesOf(mine)).map((n) => n.title).sort().join() === 'Our lamp. Surely. Yes.,Whose lamp?', 'your words in it', 10000); equal((await notesOf(other)).map((n) => n.title).sort(), ['Our bell.', 'Whose bell?'], 'the other');
    // A new line of yours, too.
    await p.locator('.new-supports').click(); await p.keyboard.type('It was warm.'); await elsewhere(p, () => send('DELETE', '/api/scholar/projects/' + mine)); equal(await inHand(p), 'It was warm.', 'the new line'); await p.keyboard.press('Enter');
    await waitForCondition(async () => (await notesOf(mine).catch(() => [])).map((n) => n.title).sort().join() === 'It was warm.,Our lamp. Surely. Yes.,Whose lamp?', 'the new line in it', 10000); equal((await notesOf(other)).length, 2, 'the other');
    // Only looked at, the page goes on to another, and says nothing of what was here.
    await p.locator('.ask-q.on, .ask-c.on').first().focus(); await send('DELETE', '/api/scholar/projects/' + mine); await seen(p, '.ask-q', 'Whose lamp?', false); await p.close(); await send('DELETE', '/api/scholar/projects/' + other);
  });

  /** Answers to this wait until let go; asked() waits until one is waiting. */
  const holding = async (p, url) => { let go, came; const gate = new Promise((r) => { go = r; }), asking = new Promise((r) => { came = r; }); await p.route(url, async (r) => { if (r.request().method() === 'GET') { came(); await gate; } await r.continue().catch(() => {}); }); return { asked: () => asking, go }; };
  const inFile = async (id) => { const r = await fetch(`${server.baseUrl}/api/scholar/projects/${id}/notes`, { headers: server.headers }); return r.ok ? (await r.json()).notes.map((n) => n.title) : null; };
  const harbour = async () => { const id = (await send('POST', '/api/scholar/projects', { title: 'Harbour' })).project.id, put = async (kind, title, parentId = null) => (await send('POST', `/api/scholar/projects/${id}/notes`, { kind, title, parentId })).note.id, first = await put('question', 'Who dug it?'); await put('claim', 'The monks.', first); await put('question', 'How deep?'); return id; };

  await check('Questions: their project goes while a name is still asked for: what you write in that moment stays in it', async () => {
    const cited = await note('evidence', 'It is said there.', claim, { links: [{ sourceId: source.id, relation: 'supports', quote: 'a quay' }] }), before = await inFile(project);
    for (const leaves of [true, false]) {
      const id = await harbour(), p = await open('questions/' + id), words = p.locator('.ask-claim textarea'); await p.locator('.ask-side .ask-c').click(); await p.waitForFunction(() => document.querySelector('.ask-claim textarea')?.value === 'The monks.');
      const names = await holding(p, '**/api/sources'); await send('DELETE', '/api/scholar/projects/' + id); await names.asked(); await words.click(); await p.keyboard.press('End'); await p.keyboard.type(' By hand.');
      if (leaves) await p.locator('.ask-side .on').focus(); names.go(); await p.waitForTimeout(leaves ? 100 : 1200); if (!leaves) { equal(await inHand(p), 'The monks. By hand.', 'under your hands'); await words.blur(); }
      await waitForCondition(async () => (await inFile(id))?.includes('The monks. By hand.'), 'not kept where it was written'); equal(await inFile(project), before, 'the other project is as it was'); await p.close(); await send('DELETE', '/api/scholar/projects/' + id);
    }
    await send('DELETE', `${notes}/${cited}`);
  });

  await check('Questions: you wrote, and went on to another question while what went elsewhere was being read: your words are kept', async () => {
    const id = await harbour(), its = `/api/scholar/projects/${id}/notes`, p = await open('questions/' + id); await p.locator('.ask-side .ask-c').click(); await p.locator('.ask-claim textarea').click(); await p.keyboard.press('End'); await p.keyboard.type(' By hand.');
    const list = await holding(p, '**' + its), mine = (await send('GET', its)).notes.find((n) => n.kind === 'claim').id; await send('DELETE', `${its}/${mine}`); await list.asked(); await p.locator('.ask-side .ask-q', { hasText: 'How deep?' }).click(); list.go();
    await waitForCondition(async () => (await inFile(id)).includes('The monks. By hand.'), 'the claim is not there again'); await seen(p, '.ask-side .ask-c', 'The monks. By hand.'); await p.unrouteAll({ behavior: 'wait' });
    const others = await inFile(project); await p.locator('.ask-side .ask-c').click(); await p.locator('.new-supports').click(); await p.keyboard.type('A spade was found.'); const all = await holding(p, '**/api/scholar/projects');
    await send('DELETE', '/api/scholar/projects/' + id); await all.asked(); await p.locator('.ask-side .ask-q', { hasText: 'How deep?' }).click(); all.go();
    await waitForCondition(async () => (await inFile(id))?.includes('A spade was found.'), 'the project is not there again'); equal(await inFile(project), others, 'the other project is as it was'); await p.waitForTimeout(900); equal(await p.locator('textarea').evaluateAll((x) => x.filter((t) => t.classList.contains('ask-new') && t.value).length), 0, 'and nothing waits in another place');
    await p.close(); await send('DELETE', '/api/scholar/projects/' + id);
  });

  await check('Questions: the first one, half written, stays when another comes from elsewhere', async () => {
    const id = await projectOf('Empty'), p = await open('questions/' + id); await p.locator('.new-question').click(); await p.keyboard.type('Who rang'); await p.keyboard.press('ArrowLeft');
    await send('POST', `/api/scholar/projects/${id}/notes`, { kind: 'question', title: 'Who heard it?' }); await seen(p, '.ask-q', 'Who heard it?'); equal(await p.evaluate(() => [document.activeElement.value, document.activeElement.selectionStart]), ['Who rang', 7], 'your line');
    await p.keyboard.press('End'); await p.keyboard.type(' it?'); await p.keyboard.press('Enter'); await seen(p, '.ask-q', 'Who rang it?'); await p.close(); await send('DELETE', '/api/scholar/projects/' + id);
  });

  await check('Questions: a project that is moved in stands among the others; the table of one that went is shut', async () => {
    const id = await projectOf('Fog'), away = path.join(root, '..', path.basename(root) + '-away'), at = path.join(root, 'scholar/projects', id); await send('POST', `/api/scholar/projects/${id}/notes`, { kind: 'question', title: 'How thick?' });
    const p = await open('questions/' + project), step = (what, doing) => doing.catch((e) => { throw new Error(`${what}: ${e.message}`); }); await step('there at first', seen(p, '.ask-others a', 'Fog')); fs.cpSync(at, away, { recursive: true }); await send('DELETE', '/api/scholar/projects/' + id); await seen(p, '.ask-others a', 'Fog', false);
    const to = path.join(root, 'scholar/projects/moved-in'); fs.writeFileSync(path.join(away, 'project.json'), fs.readFileSync(path.join(away, 'project.json'), 'utf8').replace(id, 'moved-in')); const n = await p.evaluate(() => window.told); fs.renameSync(away, to); await step(`moved in, after ${n} news`, seen(p, '.ask-others a', 'Fog').catch(async (e) => { throw new Error(`${e.message}, ${await p.evaluate(() => window.told)} news, projects ${JSON.stringify((await send('GET', '/api/scholar/projects')).projects.map((x) => [x.id, x.noteCount]))}`); })); await p.close();
    const q = await open('questions/moved-in'); await q.click('.ask-ways button'); await q.waitForSelector('.rt'); await q.fill('.rt-add', 'Sextant'); await q.waitForTimeout(300); await q.fill('.rt-add', ''); await q.locator('.rt th[data-q]').first().focus();
    await elsewhere(q, () => send('POST', '/api/scholar/sources', { id: 'sextant', type: 'book', title: 'The Sextant' })); await q.fill('.rt-add', 'Sextant'); await seen(q, '.rt-finder [role=option], .rt-adding [role=option]', 'The Sextant'); await q.fill('.rt-add', ''); await q.locator('.rt th[data-q]').first().focus();
    await send('DELETE', '/api/scholar/projects/moved-in'); await q.waitForSelector('.rt', { state: 'detached' }); await seen(q, '.ask-q', 'Who keeps the light?'); await q.close(); await send('DELETE', '/api/scholar/sources/sextant');
  });

  await check('Sources: one taken away while you write in it is there again, with your words; only looked at, it goes', async () => {
    await send('POST', '/api/scholar/sources', { id: 'tides', type: 'book', title: 'On Tides', publisher: 'Quay' }); const p = await open('sources/tides'), title = p.locator('.part-title'); await title.waitFor(); await title.click(); await p.keyboard.press('End'); await p.keyboard.type(' and Bells');
    await elsewhere(p, () => send('DELETE', '/api/scholar/sources/tides')); equal(await inHand(p), 'On Tides and Bells', 'under your hands'); await title.blur();
    await waitForCondition(async () => (await send('GET', '/api/scholar/sources')).sources.some((s) => s.id === 'tides' && s.title === 'On Tides and Bells' && s.publisher === 'Quay'), 'kept', 10000); await p.waitForTimeout(1000); await seen(p, '.src-what', 'On Tides and Bells');
    await p.locator('.pp-find').focus(); await send('DELETE', '/api/scholar/sources/tides'); await seen(p, '.src-what', 'On Tides', false); await p.close();
  });

  await check('a style of citing that comes from elsewhere can be chosen in the Studio', async () => {
    const p = await open('studio/ms-a/01'); await p.waitForSelector('.works-head'); const xml = '<?xml version="1.0"?><style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0"><info><title>Harbour Style</title><id>harbour-style</id><updated>2026-01-01T00:00:00+00:00</updated></info><citation><layout><text variable="title"/></layout></citation><bibliography><layout><text variable="title"/></layout></bibliography></style>';
    put('scholar/styles/harbour-style.csl', xml); await p.waitForTimeout(900); await p.locator('.works-head button').click(); await seen(p, '[role=menu] button, [role=menuitemradio], .menu-list button', 'Harbour Style'); await p.close();
  });

  const { template } = await send('POST', '/api/templates', { name: 'Walk', kind: 'note', content: 'Where did you go?\n' });
  await check('Templates: one that comes, and one that has another name', async () => {
    const p = await open('human-memory/templates'); await seen(p, '.tp-row', 'Walk'); const made = (await send('POST', '/api/templates', { name: 'Tide', kind: 'note', content: 'High or low?\n' })).template; await seen(p, '.tp-row', 'Tide');
    await p.locator('.tp-row', { hasText: 'Walk' }).focus(); await send('PUT', '/api/templates/file', { id: made.id, expectedRev: made.rev, name: 'Ebb' }); await seen(p, '.tp-row', 'Ebb'); await seen(p, '.tp-row', 'Tide', false); equal((await inHand(p)).trim(), 'Walk', 'the keyboard'); await p.close();
  });

  await check('a template that is open follows its file, and what you write in it then is kept in it', async () => {
    const p = await open('human-memory/templates/' + template.id.split('/').map(encodeURIComponent).join('/')); await seen(p, '.ns-body', 'Where did you go?'); const now = (await send('GET', '/api/templates/file?id=' + encodeURIComponent(template.id))).template;
    await send('PUT', '/api/templates/file', { id: template.id, expectedRev: now.rev, page: 'Where did you go, and with whom?\n' }); await seen(p, '.ns-body', 'and with whom?');
    await p.locator('.ns-body').getByText('and with whom?').click(); await p.keyboard.press('End'); await p.keyboard.type(' Say.');
    await waitForCondition(async () => (await send('GET', '/api/templates/file?id=' + encodeURIComponent(template.id))).template.page.includes('and with whom? Say.'), 'kept', 10000); equal((await send('GET', '/api/templates')).templates.length, 2, 'no second one beside it'); await p.close();
  });

  await check('People: what is said of them elsewhere stands there, but not while you write a name', async () => {
    const p = await open('studio/ms-a/01'); await p.waitForSelector('.cm-content'); await p.locator('.cm-content').click(); await p.keyboard.press('Alt+o'); await seen(p, '.pl-name', 'Will'); const url = '/api/manuscripts/ms-a/people';
    const say = async (change) => { const { rev, said } = await send('GET', url); await send('PUT', url, { rev, said: change(said) }); };
    await say((x) => ({ ...x, not: [...(x.not || []), 'Will'] })); await seen(p, '.pl-name', 'Will', false); await p.click('.pl-line:has(.pl-name:text-is("Reyes")) .pl-name'); await p.locator('.pl-add').fill('The capt');
    await elsewhere(p, () => say((x) => ({ ...x, not: [] }))); equal([await inHand(p), await p.locator('.pl-name', { hasText: 'Will' }).count()], ['The capt', 0], 'while you write'); await p.locator('.pl-add').fill(''); await seen(p, '.pl-name', 'Will'); await p.close();
  });

  await check('the quotations of a source that is open: one that comes, and one that goes', async () => {
    const p = await open('sources/' + source.id), file = 'scholar/quotations/quo-1.json'; await p.waitForSelector('.src-entry'); put(file, JSON.stringify({ id: 'quo-1', sourceId: source.id, quote: 'Order is what keeps it.', page: '12' }));
    await seen(p, '.src-quote', 'Order is what keeps it.'); await p.locator('.src-quotes button').first().focus(); await elsewhere(p, () => put('scholar/quotations/quo-2.json', JSON.stringify({ id: 'quo-2', sourceId: source.id, quote: 'Places hold it.', page: '13' }))); await p.locator('.pp-find').focus(); await seen(p, '.src-quote', 'Places hold it.'); fs.rmSync(path.join(root, file)); await seen(p, '.src-quote', 'Order is what keeps it.', false); await p.close();
  });

  await check('the looks of the graph: one that comes stands among them, and one that goes is not worn any more', async () => {
    const p = await open('graph/pictures'); await p.waitForSelector('.pictures[data-ready]'); const kept = { graph: 'planet', title: 'Low Tide', colours: { fog: '#8d99a3', lamp: '#ffb54a' }, names: { near: '1 - age' }, land: { colour: 'mix(fog, lamp, near)' }, agent: 'claude', made: '2026-05-01T10:00:00.000Z' }; put('compositions/low-tide.json', JSON.stringify(kept)); await seen(p, '.sh-title', 'Low Tide'); put('compositions/low-tide.json', JSON.stringify({ ...kept, title: 'Ebb Tide', made: '2026-05-02T10:00:00.000Z' })); await seen(p, '.sh-title', 'Ebb Tide'); await seen(p, '.sh-title', 'Low Tide', false); put('compositions/low-tide.json', JSON.stringify(kept)); await seen(p, '.sh-title', 'Low Tide');
    await p.evaluate(async (c) => { const m = await import('/ui/js/mind/compositions.js'); m.wear(c); }, { id: 'low-tide', ...kept }); fs.rmSync(path.join(root, 'compositions/low-tide.json')); await seen(p, '.sh-title', 'Low Tide', false);
    equal(await p.evaluate(async () => (await import('/ui/js/mind/compositions.js')).worn()), null, 'worn'); ok(await p.locator('.sh[data-here]').count(), 'you are at another one'); await p.close();
  });

  await check('Errands: one that another program brings, and other words in it', async () => {
    const p = await open('errands'), id = 'e-001', kept = (question) => put(`errands/${id}.json`, JSON.stringify({ id, agent: 'claude', question, scope: { works: [] }, asked: '2026-05-01T10:00:00.000Z', endedAt: '2026-05-01T10:05:00.000Z', at: '2026-05-01T10:05:00.000Z', state: 'done', books: [], calls: { planned: 1, made: 1, ceiling: 2 }, parts: [], skipped: [], findings: [], answer: { answered: 'yes', claims: [] } }, null, 2));
    kept('Who lit the lamp?'); await seen(p, '.ea-q', 'Who lit the lamp?'); kept('Who put the lamp out?'); await seen(p, '.ea-q', 'Who put the lamp out?'); await p.close();
  });

  await check('the morning page: the one made for today is laid when it comes, and one step takes it back', async () => {
    const p = await open('morning'); await p.waitForSelector('.morning.is-set'); const day = await p.evaluate(async () => (await import('/ui/js/morning.js')).dayOf(new Date()));
    put(`mornings/${day}.json`, JSON.stringify({ day, agent: 'claude', do: [{ agent: 'claude-code', verb: 'morning.compose', target: { surface: 'morning' }, params: { day, lead: 'question', order: ['writing'], question: { text: 'Why does Ines laugh?', about: 'ms-a/01', words: 'Ines laughed at Reyes, and Will woke.' } }, why: '' }] }));
    await seen(p, '.morning.is-set .mn-lead', 'Why does Ines laugh?'); await p.locator('#stamp').getByText('Step back').click(); await seen(p, '.morning.is-set .mn-lead', 'Why does Ines laugh?', false); await p.close();
  });
};

const wanted = (which) => (name, fn) => ((!only || name.includes(only)) && which(name) ? each(name, fn) : null), alone = (name) => /^the looks of the graph/.test(name);
await inLanes(wanted((name) => !alone(name)), [/^Sources|citation|citing|quotations/, /^Questions|^the table/], follows);
await inLanes(wanted(alone), [], follows); // where the processor draws, a graph leaves nothing to those beside it
await each('no script failed', () => equal(errors, [], 'errors'));
await browser.close();
if (finish()) process.exitCode = 1;
