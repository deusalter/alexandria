#!/usr/bin/env node
// Somebody has just brought their notes and has no book yet: the morning page opens all the same, and an older note of theirs has it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, patient, waitForCondition } from './ui-harness.mjs';
import { brokenWords } from './narrow.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-morning-notes-')), put = (f, x) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, x); };
const SAID = { 'Sea/The second book': 'He kept two books, and only one of them was for the Board. In the *other* he wrote what the sea had said.', Lamp: 'A lamp that is never seen to go out is a lamp nobody has to think about, and he wanted to be thought about.', 'Ann': 'She reads the weather in the bread. If the crust splits, there is wind before noon, and nobody lands.' };
// As they come from another app: properties, a heading, a task, a quotation, a link, a tag. Only the words themselves stand on the page.
for (const [name, words] of Object.entries(SAID)) put(`memory/notes/${name}.md`, `---\ntags: [novel]\n---\n# ${name}\n\n- [ ] ask about this one day, when there is time for it again.\n\n> Somebody else said this, and it is not mine to show as my own words here.\n\n${words.replace('two books', '[[Books|two books]]')} #sea\n\nAnd a second paragraph that nobody is shown, because the first is long enough.\n`);
const runner = createRunner(), browser = await launchBrowser(), errors = [], srv = await startRealServer({ archiveDir: dir, keepArchive: true });
const start = async (day, hash = '', { theme = 'mordant', size = [1280, 800] } = {}) => {
  const c = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce', timezoneId: 'Europe/London' }); await authenticateContext(c, srv); await c.clock.install({ time: new Date(day) });
  const p = await c.newPage(); p.setDefaultTimeout(patient(12000)); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${hash}`, { waitUntil: 'load' }); await p.waitForSelector('.page'); return p;
};
const stands = (p) => p.waitForSelector('.morning.is-set'), text = (p, sel) => p.locator(sel).first().evaluate((el) => el.textContent.replace(/\s+/g, ' ').trim()), surface = (p) => p.evaluate(() => document.documentElement.dataset.surface);
const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')), kept = (test, msg) => waitForCondition(() => { try { return test(state()); } catch { return false; } }, msg);
const plain = (s) => s.replaceAll('*', ''), nameOf = (words) => Object.keys(SAID).find((n) => plain(SAID[n]) === words);

try {
  await runner.check('the passage of a note is words of yours: no mark, no task, no heading, nothing you quoted', async () => {
    const p = await start('2027-03-01T08:00:00Z', '#library'), got = await p.evaluate(async () => { const { passageIn } = await import('/ui/js/morning.js'), long = 'He kept two books, and only one of them was for the Board to read.', short = 'He never told her which one it was.';
      return [`---\na: b\n---\n${long}`, `Status:: draft for the second part of the book, begun in the spring.\n\n${long}`, `${short}\n\n${long}`, `- ${short}\n- and more`, `| He kept | two books |\n\nSee https://example.org for the whole of the book he kept in the lamp room.\n\n${short}`, 'bread\n- milk\n- a lamp', `> ${long}`, `\`\`\`\n${long}\n\`\`\``, 'he thinks the second book is the only true one and will not say so to anybody', 'He kept two books in the lamp room\r\nand only one of them was for the Board,\r\nor so he told her when she asked.',
        'He kept two books in the lamp room, and only one of them was\nfor the Board, or so he told her when she asked.', `#sea #lamp\n${long} #novel`, 'He kept __two__ books in the lamp room, and only _one of them_ was for the snake_case Board.', '## Only a heading that is long enough to be a sentence of its own, and ends.', '', `${long} See [[The Board]] and [[Oil|the oil]].`, 'He did not see [[The Board]] again until the winter was over and the boat could land.', `---\n${long}`, `The title\n=========\n${long}`,
        `- [ ] Call the harbourmaster about the boat\n  and ask whether the lantern oil arrived before Friday evening, or not at all.\n\n${short}`, `[^1]: The first line of it\n    and a second line of it that is long enough to end with a full stop.\n\n${short}`, `A very long title of a page that somebody has written out in full.\n===\n\n${short}`, `---  \nsummary: ${long}\n...\n${short}`, '[How the lighthouses of the north work](https://example.org/a)\n[The history of the sea](https://example.org/b)\n[The tide tables of the pier.](https://example.org/c)', '[[The Second Book]] · [[Harbour Lights]] · [[Winter Tides]] · [[North Pier]] · [[Salt Marsh]] · [[Old Lantern]]'].map(passageIn); });
    const long = 'He kept two books, and only one of them was for the Board to read.', short = 'He never told her which one it was.';
    assert.deepEqual(got, [long, long, long, short, short, '', '', '', 'he thinks the second book is the only true one and will not say so to anybody', 'He kept two books in the lamp room\nand only one of them was for the Board,\nor so he told her when she asked.', 'He kept two books in the lamp room, and only one of them was for the Board, or so he told her when she asked.', long, 'He kept **two** books in the lamp room, and only *one of them* was for the snake_case Board.', '', '', long, 'He did not see The Board again until the winter was over and the boat could land.', long, long, short, short, short, short, '', '']);
    await p.context().close();
  });

  await runner.check('an older day of yours has its date for its name, and a title only where it says more than the date', async () => {
    const p = await start('2027-03-01T08:00:00Z', '#library'), got = await p.evaluate(async () => { const { earlier } = await import('/ui/js/morning.js'), content = 'He kept two books, and only one of them was for the Board to read.';
      return ['', '2026-05-02', 'Saturday 2 May 2026', 'The estuary'].map((title) => { const { name, part } = earlier([{ id: 'h-2026-05-02', date: '2026-05-02', title, content }], []); return [/\b2\b/.test(name) && /May/.test(name), part]; }); });
    assert.deepEqual(got, [[true, ''], [true, ''], [true, ''], [true, 'The estuary']]); await p.context().close();
  });

  let first;
  await runner.check('at the very first start the Library opens; the next morning an older note has the page, as it stands and with its name, and opens', async () => {
    let p = await start('2027-03-01T08:00:00Z'); assert.equal(await surface(p), 'library'); await kept((s) => s.opened === '2027-03-01', 'the day was not kept'); await p.context().close();
    p = await start('2027-03-02T08:00:00Z'); await stands(p); assert.equal(await p.locator('.mn-it').count(), 1); assert.equal(await p.getAttribute('.page.morning', 'data-lead'), 'writing');
    first = nameOf(await text(p, '.mn-lead .mn-words')); assert.ok(first, await text(p, '.mn-lead .mn-words')); assert.equal(await text(p, '.mn-lead .mn-of'), first.split('/').at(-1)); assert.equal(await p.locator('.mn-caret').count(), 0, 'it looks as if you stopped there'); assert.ok(await p.locator('.mn-ground :is(path, canvas, svg)').count(), 'it stands on no line');
    assert.ok(await p.locator('.mn-lead .mn-words').evaluate((el) => parseFloat(getComputedStyle(el).fontSize)) > 40, 'it is not large'); assert.equal(await p.evaluate(async () => (await import('/ui/js/morning.js')).standing.things.map((t) => JSON.stringify(t)).join()), '{"kind":"passage"}', 'an agent is told more than that a passage stands there');
    await kept((s) => s.morning?.page?.note === `note:${first}.md`, 'the day was not kept'); await p.keyboard.press('ArrowDown'); assert.ok(await p.evaluate(() => document.activeElement.matches('.mn-it'))); await p.keyboard.press('Enter');
    await p.waitForFunction((n) => decodeURIComponent(location.hash).endsWith(`/n/${n}.md`), first); await p.waitForSelector('.nt-leaf .ns'); await p.goBack(); await stands(p); assert.equal(nameOf(await text(p, '.mn-lead .mn-words')), first); await p.context().close();
  });

  await runner.check('it is the same all day, also under another name, and as you change it; the next day it is another', async () => {
    let p = await start('2027-03-02T12:00:00Z', '#morning'); await stands(p); assert.equal(nameOf(await text(p, '.mn-lead .mn-words')), first, 'another note on the same day');
    put(`memory/notes/${first}.md`, 'I have written this one anew since the morning, and it is longer than it was before.\n'); await waitForCondition(async () => { await p.reload(); await stands(p); return /written this one anew/.test(await text(p, '.mn-lead .mn-words')); }, 'it is not as it stands now', 20000, 300);
    const to = await p.evaluate(async (from) => { const f = await import('/ui/js/mind/folders.js'), to = from.replace(/[^/]+$/, 'Another name'); await (await import('/ui/js/archive.js')).api('POST', '/api/notes/move', { from: `${from}.md`, to: `${to}.md` }); f.lastWroteMoved(`${from}.md`, `${to}.md`); return to; }, first);
    await kept((s) => s.morning.page.note === `note:${to}.md`, 'the page does not know its new name'); await p.reload(); await stands(p); assert.equal(await text(p, '.mn-lead .mn-of'), 'Another name'); await p.context().close();
    p = await start('2027-03-03T08:00:00Z'); await stands(p); const second = nameOf(await text(p, '.mn-lead .mn-words')); assert.ok(second && second !== first, second); await kept((s) => s.morning.page.day === '2027-03-03', 'the day was not kept'); await p.context().close();
    p = await start('2027-03-04T08:00:00Z'); await stands(p); const third = nameOf(await text(p, '.mn-lead .mn-words')); assert.ok(third && third !== first && third !== second, third); await kept((s) => s.morning.page.day === '2027-03-04', 'the day was not kept'); await p.context().close();
  });

  await runner.check('once you write in it, it stands there once, as what you wrote last; and when it is gone another has its place', async () => {
    const before = state(), at = before.morning.page.note.slice(5), file = path.join(dir, 'memory/notes', at), was = fs.readFileSync(file, 'utf8'), set = async (p, kv) => { await p.evaluate(async (kv) => { const { store } = await import('/ui/js/store.js'); for (const [k, v] of Object.entries(kv)) store.set(k, v); }, kv); await kept((s) => Object.entries(kv).every(([k, v]) => JSON.stringify(s[k]) === JSON.stringify(v)), 'not kept'); };
    const more = was.trimEnd() + ' And then he went on with it, that same morning, and wrote\n'; fs.writeFileSync(file, more); let p = await start('2027-03-04T11:00:00Z', '#library'); await set(p, { 'last.note': { path: at, at: more.trimEnd().length } });
    await p.evaluate(() => { location.hash = '#morning'; }); await stands(p); assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.mn-it')].map((x) => x.dataset.id)), ['morning:writing']); await set(p, { 'last.note': null }); await p.context().close();
    put('memory/notes/Nets.md', 'The nets were hung along the wall to dry, and by the evening every one of them had been mended.\n'); await waitForCondition(async () => (await (await fetch(`${srv.baseUrl}/api/morning/note?day=2027-03-04`, { headers: srv.headers })).json()).notes.length > 0, 'the new note was not heard of', 20000, 300);
    fs.renameSync(file, path.join(dir, 'away.md')); p = await start('2027-03-04T12:00:00Z', '#morning'); await stands(p); assert.equal(await text(p, '.mn-lead .mn-of'), 'Nets'); await p.context().close(); fs.renameSync(path.join(dir, 'away.md'), file); fs.writeFileSync(file, was);
  });

  await runner.check('beside a book and what you wrote last it is one of three; it leads once they are no longer new, and all can be read', async () => {
    for (let i = 0; i < 12; i++) put(`memory/notes/Harbour/Note ${i}.md`, `The ${i + 2} boats that went out before the light came back again one after the other, ${'and nobody on the quay counted them aloud, '.repeat(i % 4)}and he wrote the number down.\n`);
    const { work } = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub'), leads = [];
    { const p = await start('2027-03-04T20:00:00Z', '#library'); await p.evaluate(async (id) => { const { store } = await import('/ui/js/store.js'); store.set('last.reader', `t-${id.slice(2)}-1`); store.set('last.note', { path: 'Harbour/Note 1.md', at: 60 }); }, work.id); await kept((s) => s['last.note'] && s['last.reader'], 'not kept'); await p.context().close(); }
    for (const [i, theme] of ['mordant', 'glossa', 'habitus', 'selvedge'].entries()) {
      const p = await start(`2027-03-0${i + 5}T08:00:00Z`, '#morning', { theme }); await stands(p); await p.evaluate(() => document.fonts.ready);
      const at = await p.evaluate(() => { const s = document.querySelector('.mn-sheet'); return { ids: [...document.querySelectorAll('.mn-it')].map((x) => x.dataset.id.slice(8)), scrolls: s.scrollHeight - s.clientHeight, lead: document.querySelector('.mn-lead').dataset.id.slice(8), foot: document.querySelector('[data-id="morning:note"] .mn-of b').textContent }; });
      if (i < 3) assert.deepEqual([...at.ids].sort(), ['note', 'reading', 'writing'], theme); // on the fourth morning what you left alone rests
      assert.equal(at.scrolls, 0, theme); assert.notEqual(at.foot, 'Note 1', 'the note you are in comes back'); assert.deepEqual(await brokenWords(p, '.mn-sheet'), [], theme); leads.push(at.lead);
      await kept((s) => s.morning.page.day === `2027-03-0${i + 5}`, 'the day was not kept'); await p.context().close();
    }
    assert.notEqual(leads[0], 'note', 'it leads though you wrote and read'); assert.equal(leads[1], 'note'); assert.equal(new Set(state().morning.past.map((x) => x.note).filter(Boolean)).size, state().morning.past.filter((x) => x.note).length, 'a note came twice');
  });

  await runner.check('where a mark comes back, no note does', async () => {
    const id = state()['last.reader'], text0 = (await (await fetch(`${srv.baseUrl}/api/texts/${id}`, { headers: srv.headers })).json()), b = (text0.text || text0).blocks.find((x) => x.kind !== 'h' && x.text), workId = 'w-' + id.slice(2).replace(/-\d+$/, '');
    put(`notes/${workId}.jsonl`, JSON.stringify({ id: 'a-1', uids: ['u-1'], workId, textId: id, target: b.id, block: b.id, start: 0, end: 40, quote: b.text.slice(0, 40), kind: 'mark', note: '', date: '2026-10-04', created: '2026-10-04' }) + '\n');
    const p = await start('2027-03-12T08:00:00Z', '#library'); await waitForCondition(() => p.evaluate(async () => { const a = await import('/ui/js/archive.js'); await a.refresh(); return a.A.annotations.length === 1; }), 'the mark did not come', 20000, 300);
    await p.evaluate(() => { location.hash = '#morning'; }); await stands(p); assert.equal(await p.locator('.mn-leaf').count(), 1); assert.equal(await p.locator('[data-id="morning:note"]').count(), 0); await p.context().close();
  });

  await runner.check('nothing broke on the page', () => assert.deepEqual([...new Set(errors)], []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
