#!/usr/bin/env node
// What you marked comes back on the morning page: in its place in the book, with your note beside it, and you answer it, keep it or let it go.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, patient, waitForCondition } from './ui-harness.mjs';
import { brokenWords } from './narrow.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-marks-')), runner = createRunner(), browser = await launchBrowser(), errors = [], srv = await startRealServer({ archiveDir: dir, keepArchive: true });
const start = async (day, hash = '#morning', none = false) => { // none: no mark comes back that day
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', timezoneId: 'Europe/London' }); await authenticateContext(c, srv); await c.clock.install({ time: new Date(day) }); if (none) await c.route('**/api/scholar/returns?*', (r) => r.fulfill({ json: { items: [] } }));
  const p = await c.newPage(); p.setDefaultTimeout(patient(12000)); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint${hash}`, { waitUntil: 'load' }); await p.waitForSelector('.page'); return p;
};
const quote = 'to keep a chair that nobody sat in', BOOK = [
  { title: 'Chapter I. On Benchmarks', body: ['Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line.', 'The first of them came in a wet spring. It was the custom of that house to keep a chair that nobody sat in, and to set a cup before it. He asked once whose it was, and was given the salt.', 'When fog settled over the outer skerries, the chart held nothing but white paper and a date in pencil.'] },
  { title: 'Chapter II. White Paper', body: ['Nothing on a nautical chart speaks louder than an empty bay where soundings stop.', 'They went out again in the grey before the others were up, and measured the channel from the one side to the other, and wrote nothing down that they had not both seen. '.repeat(7).trim()] }];
const stands = (p) => p.waitForSelector('.morning.is-set'), text = (p, sel) => p.locator(sel).first().evaluate((el) => el.textContent.replace(/\s+/g, ' ').trim()), act = (p, name, i = 0) => p.locator('.mn-acts').nth(i).getByRole('button', { name });
const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')), kept = (test, msg) => waitForCondition(() => { try { return test(state()); } catch { return false; } }, msg);
const log = () => { try { return fs.readFileSync(path.join(dir, 'scholar/returns.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const onKeys = (p, sel) => p.evaluate((sel) => !!document.activeElement?.matches(sel), sel);

try {
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub({ chapters: BOOK }), 'soundings.epub'), tid = (n) => `t-${work.id.slice(2)}-${n}`;
  const blocks = async (n) => { const r = await (await fetch(`${srv.baseUrl}/api/texts/${tid(n)}`, { headers: srv.headers })).json(); return (r.text || r).blocks.filter((b) => b.kind !== 'h' && b.text); };
  const all = [...(await blocks(1)), ...(await blocks(2))], one = all.find((b) => b.text.includes(quote)), from = one.text.indexOf(quote), other = all.find((b) => b.text.startsWith('Nothing on a nautical'));
  const mark = (id, b, start, end, date, note = '') => JSON.stringify({ id, uids: ['u-' + id], workId: work.id, textId: b.id.split(':')[0], target: b.id, block: b.id, start, end, quote: b.text.slice(start, end), kind: note ? 'note' : 'mark', note, date, created: date }) + '\n';
  const note = 'The keeper would say *this*. He never kept a lamp.', file = path.join(dir, 'notes', work.id + '.jsonl'); fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, mark('a-900', one, from, from + quote.length, '2026-10-04', note) + mark('a-901', other, 0, other.text.length, '2026-10-05'));
  const had = fs.readFileSync(file, 'utf8');
  { const p = await start('2027-03-01T20:00:00Z', `#reader/${tid(1)}`); await p.waitForSelector('.reading-host .page'); await kept((s) => s['place.' + work.id], 'your place in the book was not kept'); await waitForCondition(() => p.evaluate(() => ALEXANDRIA.annotations.length === 2), 'the marks are not in the archive'); await p.context().close(); }

  await runner.check('a mark comes back in its place in the book, with your note under it, and says that it was seen', async () => {
    const p = await start('2027-03-02T08:00:00Z'); await stands(p); assert.equal(await p.locator('.mn-leaf').count(), 1, 'one mark beside what is new');
    await p.evaluate(async () => { const { store } = await import('/ui/js/store.js'), { redraw } = await import('/ui/js/router.js'), m = store.get('morning'); m.page.lead = 'marked'; m.page.order = ['reading']; store.set('morning', m); document.querySelector('.morning').classList.remove('is-set'); redraw(); });
    await p.waitForSelector('.morning.is-set .mn-leaf.mn-lead'); const said = await text(p, '.mn-lead mark.hl'), first = said === quote; assert.ok(first || said === other.text.trim(), said);
    if (first) { const whole = await text(p, '.mn-lead .mn-words'); assert.ok(one.text.replace(/\s+/g, ' ').includes(whole) && whole.length > said.length, 'not as it stands in the book: ' + whole); assert.equal(await text(p, '.mn-lead .mn-note'), note.replaceAll('*', '')); assert.equal(await text(p, '.mn-lead .mn-note em'), 'this');
      const far = await p.evaluate(() => document.querySelector('.mn-note').getBoundingClientRect().top - document.querySelector('.mn-marked').getBoundingClientRect().bottom); assert.ok(far >= 0 && far < 60, `your note stands ${far} under the mark`); }
    assert.ok(!/Marked in|Echoes|ago|due/.test(await text(p, '.mn-sheet')), 'it explains itself'); await waitForCondition(() => log().some((e) => e.type === 'shown' && e.surface === 'today'), 'it was not said that it was seen');
    await kept((s) => s.morning.page.marked?.[0]?.seen, 'it is not kept that it was seen'); await p.reload(); await stands(p); await p.waitForTimeout(0); assert.equal(await text(p, '.mn-leaf mark.hl'), said, 'another mark on the same day'); assert.equal(log().filter((e) => e.type === 'shown').length, 1, 'said twice');
    await p.locator('.mn-leaf .mn-it').click(); await p.waitForFunction(() => /^#reader\/.*a-90/.test(location.hash) && document.querySelector('.reader mark.hl')); await p.context().close();
  });

  await runner.check('an answer is written where the mark stands, survives leaving, and is kept in Your memory in your words', async () => {
    const words = 'One chair, and he *never* sits in it.', p = await start('2027-03-02T09:00:00Z'); await stands(p); await act(p, 'Answer').click(); assert.ok(await onKeys(p, '.mn-line')); await p.keyboard.press('Enter'); assert.ok(await onKeys(p, '.mn-line'), 'nothing was sent as an answer');
    await p.keyboard.type(words); await kept((s) => Object.values(s['morning.answers'] || {})[0]?.words === words, 'what you typed is not kept'); await p.keyboard.press('Escape'); assert.equal(await p.locator('.mn-line').count(), 0); assert.ok(await onKeys(p, '.mn-acts button'));
    await p.keyboard.press('Enter'); assert.equal(await p.inputValue('.mn-line'), words, 'Esc lost your words'); await p.keyboard.type('!'); await p.keyboard.press('Backspace'); await p.click('#places a[href="#library"]'); await p.waitForFunction(() => location.hash.startsWith('#library')); await p.click('.wordmark'); await stands(p); assert.equal(await p.inputValue('.mn-line'), words, 'leaving lost your words');
    await p.focus('.mn-line'); await p.keyboard.press('Enter'); await p.waitForSelector('a.mn-note'); assert.equal(await text(p, 'a.mn-note'), words.replaceAll('*', '')); assert.ok(await onKeys(p, '.mn-it'), 'the keyboard is left nowhere');
    const made = fs.readdirSync(path.join(dir, 'memory/yours')).map((f) => fs.readFileSync(path.join(dir, 'memory/yours', f), 'utf8')); assert.equal(made.length, 1); assert.ok(made[0].includes(words), 'not your words'); assert.equal(fs.readFileSync(file, 'utf8'), had, 'your mark was changed');
    await kept((s) => !Object.keys(s['morning.answers']).length && s.morning.page.marked[0].answer, 'the answer was not kept with the mark'); await p.reload(); await stands(p); assert.equal(await text(p, 'a.mn-note'), words.replaceAll('*', '')); assert.equal(await p.locator('.mn-acts button').count(), 0);
    await p.click('a.mn-note'); await p.waitForFunction(() => location.hash.startsWith('#human-memory/')); await p.context().close();
  });

  await runner.check('on a day with nothing new what you marked leads; let go it is gone, Undo brings it back, and Keep keeps it', async () => {
    { const p = await start('2027-03-03T08:00:00Z', '#morning', true); await stands(p); assert.equal(await p.locator('.mn-leaf').count(), 0); assert.equal(await p.getAttribute('.page.morning', 'data-lead'), 'reading', 'you were in the book yesterday'); await kept((s) => s.morning.page.day === '2027-03-03', 'the page was not kept'); await p.context().close(); }
    const p = await start('2027-03-04T08:00:00Z'); await stands(p); assert.equal(await p.getAttribute('.page.morning', 'data-lead'), 'marked'); const said = await text(p, '.mn-lead mark.hl'); assert.ok([quote, other.text.trim()].includes(said));
    await act(p, 'Let it go').click(); await p.waitForFunction(() => document.querySelector('.morning.is-set') && !document.querySelector('.mn-leaf')); assert.ok(await onKeys(p, '.mn-it'), 'the keyboard is left nowhere'); assert.ok(log().some((e) => e.type === 'let-go'));
    await p.locator('#toast').getByRole('button', { name: 'Undo' }).click(); await p.waitForSelector('.morning.is-set .mn-leaf.mn-lead'); assert.equal(await text(p, '.mn-lead mark.hl'), said); assert.ok(log().some((e) => e.type === 'restore'));
    await act(p, 'Keep').click(); await p.waitForFunction(() => /Kept/.test(document.querySelector('.mn-acts').textContent)); assert.ok(await onKeys(p, '.mn-it')); assert.ok(log().some((e) => e.type === 'keep')); await kept((s) => s.morning.page.marked[0].done === 'keep', 'not kept'); await p.reload(); await stands(p); assert.equal(await text(p, '.mn-acts'), 'Kept'); await p.context().close();
    assert.equal(fs.readFileSync(file, 'utf8'), had, 'your mark was changed');
  });

  await runner.check('a very long mark with a very long note is read without scrolling, whatever leads', async () => {
    const long = all.toSorted((a, b) => b.text.length - a.text.length)[0], notes = 'This is the sentence I would give to somebody who has never been near a ship. ' + 'It goes on because he cannot stop himself, and he cannot stop because he is afraid. '.repeat(9);
    fs.appendFileSync(file, mark('a-902', long, 0, long.text.length, '2026-10-06', notes)); const p = await start('2027-03-05T08:00:00Z', '#library'); await waitForCondition(() => p.evaluate(async () => { const a = await import('/ui/js/archive.js'); await a.refresh(); return a.A.annotations.length === 3; }), 'the long mark did not come');
    for (const theme of ['mordant', 'proof', 'glossa', 'tacet']) for (const [i, lead] of ['marked', 'reading'].entries()) {
      const r = await p.evaluate(async ([theme, lead, side, work]) => { const { store } = await import('/ui/js/store.js'), { setTheme } = await import('/ui/js/themes.js'), { go } = await import('/ui/js/router.js'); go('#library'); setTheme(theme, { quiet: true });
        store.set('morning', { page: { day: '2027-03-05', lead, side, order: ['marked', 'reading'].filter((x) => x !== lead), marked: [{ id: 'a-902', work, seen: true }] }, past: [] }); go('#morning'); for (let i = 0; i < 300 && !document.querySelector('.morning.is-set'); i++) await new Promise((r) => requestAnimationFrame(r)); await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const s = document.querySelector('.mn-sheet'), box = s.getBoundingClientRect(); return { lead: document.querySelector('.morning').dataset.lead, scrolls: s.scrollHeight - s.clientHeight, out: [...s.querySelectorAll('.mn-words, .mn-note, .mn-acts, .mn-of')].filter((el) => { const q = el.getBoundingClientRect(); return q.right > box.right + 1 || q.bottom > box.bottom + 1; }).map((el) => el.className), note: document.querySelector('.mn-note').textContent.trim() }; }, [theme, lead, i ? 'l' : 'r', work.id]);
      assert.ok(/[.,;]$/.test(r.note) && notes.startsWith(r.note), 'your note is cut in the middle: ' + r.note); delete r.note; assert.deepEqual(r, { lead, scrolls: 0, out: [] }, `${theme}, ${lead}`);
    }
    await p.context().close();
  });
  await runner.check('a long answer beside a mark that leads stays clear of what is under the rule, and is sent with the pointer', async () => {
    const words = ('The chair is his own, and he has known it since the first winter that he kept the light. '.repeat(4).trim() + '\n\n').repeat(2).trim(), p = await start('2027-03-06T08:00:00Z', '#library');
    for (const side of ['l', 'r']) {
      await p.evaluate(async ([side, work, place]) => { const { store } = await import('/ui/js/store.js'), { go } = await import('/ui/js/router.js'); go('#library'); await new Promise((r) => requestAnimationFrame(r)); store.set('place.' + work, place); // not at the mark, or the same words would stand there twice, and wait
        store.set('morning', { page: { day: '2027-03-06', lead: 'marked', side, order: ['reading'], marked: [{ id: 'a-900', work, seen: true }] }, past: [] }); go('#morning'); }, [side, work.id, { textId: tid(2), block: other.id, at: 0 }]);
      await p.waitForSelector(`.morning.is-set[data-side=${side}] .mn-leaf.mn-lead`); await act(p, 'Answer').click(); await p.fill('.mn-line', 'One line.'); assert.ok(await p.evaluate(() => document.querySelector('.mn-line').offsetHeight < 45), 'an empty line under yours'); await p.fill('.mn-line', words);
      await p.waitForFunction(() => ['.mn-acts button', '.mn-line', '.mn-rest', '.mn-note'].every((x) => document.querySelector(x)));   // the page is drawn again when the archive has been read, with your words in it
      const r = await p.evaluate(() => { const at = (s) => document.querySelector(s).getBoundingClientRect(), b = at('.mn-acts button'), line = at('.mn-line'); return { hit: document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.textContent, over: line.bottom > b.top + 1, down: b.bottom > at('.mn-rest').top, note: at('.mn-note').bottom > line.top + 1, scrolls: document.querySelector('.mn-sheet').scrollHeight - document.querySelector('.mn-sheet').clientHeight, lines: line.height > 60 }; });
      assert.deepEqual(r, { hit: 'Answer', over: false, down: false, note: false, scrolls: 0, lines: true }, side); if (side === 'l') { await act(p, 'Cancel').click(); await p.waitForSelector('.mn-line', { state: 'detached' }); }
    }
    // In a low window it scrolls in its line, and the words you marked stay where they are.
    await p.setViewportSize({ width: 1280, height: 640 }); await p.waitForFunction(() => { const s = document.querySelector('.mn-sheet'), l = document.querySelector('.mn-line'); return s.clientHeight < 600 && l.scrollHeight > l.clientHeight + 20 && s.scrollHeight - s.clientHeight < 160; }); await p.setViewportSize({ width: 1280, height: 800 });
    await act(p, 'Answer').click(); await p.waitForSelector('a.mn-note'); assert.ok(await p.evaluate(() => { const n = document.querySelector('a.mn-note'); return n.getBoundingClientRect().bottom <= document.querySelector('.mn-rest').getBoundingClientRect().top; }), 'your answer stands on the rule');
    assert.ok(fs.readdirSync(path.join(dir, 'memory/yours')).some((f) => fs.readFileSync(path.join(dir, 'memory/yours', f), 'utf8').includes(words)), 'not your words'); await p.context().close();
  });

  await runner.check('a passage that you marked and an agent found something about stands on the page once', async () => {
    const p = await start('2027-03-06T20:00:00Z', '#library'), kinds = await p.evaluate(async (work) => { const { store } = await import('/ui/js/store.js'), { A } = await import('/ui/js/archive.js'), { today } = await import('/ui/js/morning.js'), a = A.annotations.find((x) => x.id === 'a-900'), kept = store.get('morning', null);
      A.discoveries.push({ id: 'd-x', date: '2027-03-06', agent: 'claude', kind: 'resonance', status: 'new', answers: [], thesis: 'Both keep a place for somebody.', nodes: [{ ref: a.target, quote: a.quote }, { ref: 'h-x', quote: 'Another passage, which is about something else and stands nowhere.' }] });
      const stand = async (lead, ...order) => { store.set('morning', { page: { day: '2027-03-06', lead, side: 'l', order, found: 'd-x', marked: [{ id: 'a-900', work, seen: true }] }, past: [] }); return (await today(new Date())).things.map((t) => t.kind).filter((k) => k !== 'reading').join(); }, all = [await stand('marked', 'found', 'reading'), await stand('found', 'marked', 'reading')]; store.set('morning', kept); return all; }, work.id);
    assert.deepEqual(kinds, ['marked', 'found']); await p.context().close();
  });

  await runner.check('what would stand there twice waits and is not counted as shown, the soft words of another passage are left out, and a phrase is no passage', async () => {
    const notes = { 'Keeping.md': 'They counted the chairs. He wrote that nobody in the house had ever asked whose place it was.', 'Ja.md': '灯台守は二冊の帳簿をつけていたが、そのうちの一冊だけが役所のためのものだった。' }; fs.mkdirSync(path.join(dir, 'memory/notes'), { recursive: true }); for (const [f, x] of Object.entries(notes)) fs.writeFileSync(path.join(dir, 'memory/notes', f), x + '\n');
    const p = await start('2027-03-06T10:00:00Z', '#library'), got = await p.evaluate(async ({ work, notes, textId, block, at, coast }) => {
      const { store } = await import('/ui/js/store.js'), { A } = await import('/ui/js/archive.js'), { today } = await import('/ui/js/morning.js'), had = ['morning', 'last.note', 'place.' + work].map((k) => [k, store.get(k, null)]), found = [...A.discoveries], mark = A.annotations.find((x) => x.id === 'a-900'), out = {};
      const far = { ref: 'h-x', quote: 'Another passage, which is about something else and stands nowhere.' }, find = (id, ...nodes) => ({ id, date: '2027-03-06', agent: 'claude', kind: 'resonance', status: 'new', answers: [], thesis: 'Both keep a place.', nodes }), old = find('d-0', { ref: 'h-y', quote: 'A third thing that was said about the boats and the weather.' }, far);
      const page = async (page, ...finds) => { A.discoveries.splice(0, Infinity, ...finds); store.set('morning', { page: page && { day: '2027-03-06', side: 'l', ...page }, past: [] }); const things = (await today(new Date())).things; return (kind) => things.find((t) => t.kind === kind); }, marked = [{ id: 'a-900', work, seen: true }];
      store.set('last.note', null); store.set('place.' + work, { textId, block, at });
      out.alone = (await page({ lead: 'reading', order: ['found'] }))('reading').said().before; out.beside = (await page({ lead: 'reading', order: ['marked'], marked }))('reading').said().before;
      const led = await page({ lead: 'marked', order: ['reading'], marked }); out.after = led('marked').said().after; out.words = led('marked').said().words; out.next = led('reading').said().next.join(' ');
      const both = await page({ lead: 'marked', order: ['found'], found: 'd-1', marked }, find('d-1', { ref: mark.target, quote: mark.quote + ', and to set a cup' }, far)); out.gone = [!!both('marked'), !!both('found'), store.get('morning').page.found ?? null];
      for (const [f, quote] of [['Keeping.md', 'nobody in the house had ever asked whose place it was'], ['Ja.md', '二冊の帳簿をつけていたが、そのうちの一冊だけが役所のため']]) { store.set('last.note', { path: f, at: notes[f].length }); const on = await page(null, old, find('d-1', { ref: 'note:' + f, quote }, far)); out[f] = [!!on('writing'), on('found')?.id]; }
      const late = await page({ lead: 'found', order: ['writing'], found: 'd-1' }, find('d-1', { ref: 'note:Ja.md', quote: notes['Ja.md'] }, far)); out.late = [!!late('writing'), !!late('found')];
      store.set('last.note', null); out.phrase = (await page(null, old, find('d-1', { ref: 'h-z', quote: 'the highest tide' }, { ref: coast.id, quote: coast.text })))('found')?.id;
      A.discoveries.splice(0, Infinity, ...found); for (const [k, v] of had) store.set(k, v); return out;
    }, { work: work.id, notes, textId: tid(1), block: one.id, at: one.text.indexOf('He asked once'), coast: { id: all[0].id, text: all[0].text } });
    assert.ok(got.alone.includes(quote), 'the sentence before your place is not there at all: ' + got.alone); assert.deepEqual({ ...got, alone: '' }, { alone: '', beside: '', after: ', and to set a cup before it.', words: quote, next: got.next, gone: [true, false, null], 'Keeping.md': [true, 'd-0'], 'Ja.md': [true, 'd-0'], late: [true, false], phrase: 'd-1' }); assert.ok(got.next.startsWith('He asked once'), got.next); await p.context().close();
  });

  await runner.check('a mark an agent chose for its page stays as you left it: kept, or let go', async () => {
    const lay = (day) => { fs.mkdirSync(path.join(dir, 'mornings'), { recursive: true }); fs.writeFileSync(path.join(dir, 'mornings', day + '.json'), JSON.stringify({ day, agent: 'claude', do: [{ agent: 'claude-code', verb: 'morning.compose', target: { surface: 'morning' }, params: { day, lead: 'passage', order: ['reading'], passage: { ref: other.id, quote: other.text.trim() } }, why: '' }] })); };
    const times = (id) => log().filter((e) => e.type === 'shown' && e.annotationId === id).length, was = times('a-901'); lay('2027-03-07'); lay('2027-03-08');
    let p = await start('2027-03-07T08:00:00Z', '#morning', true); await p.waitForSelector('.morning.is-set .mn-leaf.mn-lead'); assert.equal(await text(p, '.mn-lead mark.hl'), other.text.trim()); await kept((s) => s.morning.page.marked?.[0]?.seen, 'it is not kept that it was seen');
    await act(p, 'Keep').click(); await p.waitForFunction(() => /Kept/.test(document.querySelector('.mn-acts').textContent)); await kept((s) => s.morning.page.marked[0].done === 'keep', 'not kept'); await p.reload(); await p.waitForSelector('.morning.is-set .mn-leaf.mn-lead'); assert.equal(await text(p, '.mn-acts'), 'Kept'); assert.equal(times('a-901'), was + 1, 'said twice'); await p.context().close();
    p = await start('2027-03-08T08:00:00Z', '#morning', true); await p.waitForSelector('.morning.is-set .mn-leaf.mn-lead'); await act(p, 'Let it go').click(); await p.waitForFunction(() => document.querySelector('.morning.is-set') && !document.querySelector('.mn-leaf')); await kept((s) => s.morning.page.marked[0].gone, 'not let go'); await p.reload(); await stands(p); assert.equal(await p.locator('.mn-leaf').count(), 0, 'it is back'); await p.context().close();
  });
  await runner.check('on a narrow page your note stands under the words you marked, and so does your answer while you write it', async () => {
    const p = await start('2027-03-09T08:00:00Z', '#library'), words = 'He counts what he has, and finds that it is enough for a winter. '.repeat(8).trim();
    for (const [width, theme, side] of [[600, 'mordant', 'r'], [600, 'proof', 'l'], [760, 'glossa', 'r'], [900, 'tacet', 'l']]) {
      await p.setViewportSize({ width, height: 800 }); await p.evaluate(async ([theme, side, work]) => { const { store } = await import('/ui/js/store.js'), { setTheme } = await import('/ui/js/themes.js'), { go } = await import('/ui/js/router.js'); go('#library'); setTheme(theme, { quiet: true }); await new Promise((r) => requestAnimationFrame(r)); store.set('morning.answers', {});
        store.set('morning', { page: { day: '2027-03-09', lead: 'marked', side, order: ['reading'], marked: [{ id: 'a-902', work, seen: true }] }, past: [] }); go('#morning'); }, [theme, side, work.id]);
      await p.waitForSelector(`.morning.is-set[data-side=${side}] .mn-leaf.mn-lead`); await p.evaluate(() => document.fonts.ready);
      const look = () => p.evaluate(() => { const at = (sel) => document.querySelector(sel).getBoundingClientRect(), s = document.querySelector('.mn-sheet'), wide = [...s.querySelectorAll('.mn-words, .mn-note, .mn-line, .mn-acts button, .mn-of')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth - 8 || r.left < 0; }).map((e) => e.className);
        return [s.scrollWidth > s.clientWidth && 'it is wider than the window', wide.length && wide.join() + ' leaves the page', at('.mn-lead > .mn-margin').top < at('.mn-lead > .mn-marked').bottom - 1 && 'your note is not under the words', at('.mn-rest').top < Math.max(at('.mn-lead > .mn-margin').bottom, at('.mn-lead > .mn-marked').bottom) - 1 && 'what is under the rule stands over it'].filter(Boolean); });
      assert.deepEqual([...await look(), ...await brokenWords(p, '.mn-sheet')], [], `${theme}, at ${width}`);
      await act(p, 'Answer').click(); await p.keyboard.type('Yes. '); await p.fill('.mn-line', words); assert.deepEqual(await look(), [], `${theme}, at ${width}, while you answer`); assert.ok(await onKeys(p, '.mn-line'), 'the keyboard left your answer');
    }
    await p.context().close();
  });

  await runner.check('nothing broke on the page', () => assert.deepEqual([...new Set(errors)], []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
