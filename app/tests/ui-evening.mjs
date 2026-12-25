#!/usr/bin/env node
// Late on a day on which you have written, the page has what you wrote: as it stands in the draft, the note or the day, and up to the caret.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, patient, waitForCondition } from './ui-harness.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { createVersionSnapshot } from '../server/manuscripts/versions.mjs';
import { brokenWords } from './narrow.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-evening-')), at = (f) => path.join(dir, f), put = (f, x) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), x); };
put('memory/notes/Lamp.md', '# Lamp\n\nA lamp that is never seen to go out is a lamp nobody has to think about.\n');
const runner = createRunner(), browser = await launchBrowser(), errors = [], srv = await startRealServer({ archiveDir: dir, keepArchive: true });
const start = async (day, hash = '', { theme = 'mordant', size = [1280, 800] } = {}) => {
  const c = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce', timezoneId: 'Europe/London' }); await authenticateContext(c, srv); await c.clock.install({ time: new Date(day) });
  const p = await c.newPage(); p.setDefaultTimeout(patient(12000)); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${hash}`, { waitUntil: 'load' }); await p.waitForSelector('.page'); return p;
};
const stands = (p) => p.waitForSelector('.morning.is-set'), close = (p) => p.context().close(), where = (p) => p.evaluate(() => location.hash), flat = (s) => s.replace(/\s+/g, ' ').trim();
const state = () => JSON.parse(fs.readFileSync(at('state.json'), 'utf8')), kept = (test, msg) => waitForCondition(() => { try { return test(state()); } catch { return false; } }, msg);
const ask = async (method, url, body) => { const r = await fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${r.status} ${r.ok ? '' : await r.text()}`); return r.json(); };
/** The page as it is read: its paragraphs, what of them is soft, and whether the caret stands in it. */
const read = (p) => p.evaluate(() => { const all = [...document.querySelectorAll('.mn-lead .mn-par')], t = (x) => x.textContent.replace(/\s+/g, ' ').trim(); return { pars: all.map(t), old: all.flatMap((x) => [...x.querySelectorAll('.mn-before')].map(t)), caret: !!document.querySelector('.mn-lead .mn-caret') }; });

const OLD = ['The keeper kept two books.', 'The tides would not stay in their column.', 'Nobody had asked him to count the boats, and he counted them.'];
const NEW = ['He wrote the weather down first, because the weather was the one thing the Board believed.', 'Then he turned the page and wrote what the sea had *said* to him in the night, which was not much, and which he had by heart before the lamp was cold.', 'She found the second book behind the oil cans'];
const many = (n, from = 0) => Array.from({ length: n }, (_, i) => `On the ${from + i + 1}. night of that winter the wind went round to the north and he wrote it down in the first book, and in the second he wrote why.`);
let ms, page;
/** The chapter as it is now, at a time: a sitting that begins then keeps what stood before. */
const write = async (body, { sitting = null } = {}) => {
  if (sitting) await createVersionSnapshot(dir, ms, { meta: JSON.parse(fs.readFileSync(at(`manuscripts/${ms}/manuscript.json`), 'utf8')), auto: true, now: Date.parse(sitting) });
  const d = await ask('GET', `/api/manuscripts/${ms}/draft`), was = d.texts['01']; await ask('PUT', `/api/manuscripts/${ms}/draft`, { base: was ? { '01': was.rev } : {}, order: [{ n: 1, title: 'Low Water' }], texts: { '01': '# 1. Low Water\n\n' + body + '\n' } });
};
/** You were in the Studio last, and stopped at so many letters of the chapter. */
const stopped = async (p, body) => { await p.evaluate(async ([id, n]) => { const { store } = await import('/ui/js/store.js'); store.set('last.note', null); store.set('last.studio', id + '/01'); store.set('lastPlace', `#studio/${id}/01`); store.set('place.' + id, { n: 1, kind: 'chapter', at: n }); }, [ms, body.length + 5 + 'Low Water'.length]); await kept((x) => x['place.' + ms]?.at === body.length + 14, 'the caret was not kept'); };
try {
  await runner.check('late on a day you wrote on, it opens once more, with what you wrote that day up to the caret; what stood there before is soft', async () => {
    ms = (await ask('POST', '/api/manuscripts', { title: 'The Keeper', kind: 'novel' })).manuscript.id; const before = OLD.slice(0, 2).join(' ') + '\n\n' + OLD[2], after = `${OLD[0]} ${OLD[1]}\n\n> Somebody else said this, and it is not mine.\n\n${OLD[2]} ${NEW[0]} ${NEW[1]}\n\n${NEW[2]}`;
    await write(before); let p = await start('2027-03-02T08:00:00Z', '#library'); await stopped(p, before); await close(p); p = await start('2027-03-02T09:00:00Z', '#morning'); await stands(p); await kept((x) => x.morning?.page?.day === '2027-03-02', 'the day was not kept'); await close(p);
    await write(after, { sitting: '2027-03-02T10:00:00Z' }); p = await start('2027-03-02T18:00:00Z', '#library'); await stopped(p, after); await close(p);
    p = await start('2027-03-02T19:00:00Z'); assert.notEqual(await where(p), '#morning', 'before the evening'); await p.keyboard.press('Escape'); await close(p);
    p = await start('2027-03-02T23:00:00Z'); await stands(p); assert.deepEqual(await read(p), { pars: [flat(`${OLD[2]} ${NEW[0]} ${NEW[1]}`).replaceAll('*', ''), NEW[2]], old: [OLD[2]], caret: true });
    assert.equal(await p.locator('.mn-lead .mn-today em').textContent(), 'said'); assert.equal(flat(await p.locator('.mn-lead .mn-of').textContent()), 'The KeeperLow Water'); await kept((x) => x.evening?.day === '2027-03-02', 'the evening was not kept');
    await p.keyboard.press('Enter'); await p.waitForFunction((id) => location.hash.startsWith('#studio/' + id), ms); await p.waitForSelector('.cm-content'); await kept((x) => x.lastPlace.startsWith('#studio'), 'not there'); await close(p);
    p = await start('2027-03-02T23:30:00Z'); assert.notEqual(await where(p), '#morning', 'twice in one evening'); await close(p); p = await start('2027-03-03T01:30:00Z', '#morning'); await stands(p); assert.equal((await read(p)).pars.length, 2, 'after midnight it is still that day'); await close(p);
  });
  await runner.check('the next morning your sentence stands there, broken off, and nothing of the evening', async () => {
    const p = await start('2027-03-03T08:00:00Z'); await stands(p); assert.equal(await p.locator('.mn-par').count(), 0); assert.equal(flat(await p.locator('[data-id="morning:writing"] .mn-words').textContent()), NEW[2]); assert.equal(await p.locator('.mn-caret').count(), 1); await close(p);
  });
  await runner.check('a small correction is no day of writing, and a window that stands open stays where it is', async () => {
    const was = `${OLD.join(' ')}\n\n${many(12).join(' ')}`, now = was.replace('Nobody had asked him', 'No one had ever asked him'); await write(was);
    let p = await start('2027-03-04T08:00:00Z', '#library'); await write(now, { sitting: '2027-03-04T10:00:00Z' }); await stopped(p, now); await close(p);
    p = await start('2027-03-04T21:00:00Z'); assert.notEqual(await where(p), '#morning', 'for a few words'); await close(p); p = await start('2027-03-04T21:10:00Z', '#morning'); await stands(p); assert.equal(await p.locator('.mn-par').count(), 0); await close(p);
    const much = `${now} ${many(4, 12).join(' ')}`; await write(much); p = await start('2027-03-04T18:00:00Z', '#library'); await stopped(p, much); await p.evaluate((id) => { location.hash = `#studio/${id}/01`; }, ms); await p.waitForSelector('.cm-content'); await p.locator('.cm-content').blur();
    await p.clock.setFixedTime(new Date('2027-03-04T22:00:00Z')); await p.evaluate(() => dispatchEvent(new Event('focus'))); await p.waitForTimeout(500); assert.ok((await where(p)).startsWith('#studio'), 'it was taken away from you'); await close(p);
  });
  await runner.check('the evening begins when your days usually end', async () => {
    put(`manuscripts/${ms}/days/2027.jsonl`, [1, 2, 3, 4, 5].map((d) => JSON.stringify({ id: `2027-02-0${d}-aa`, day: `2027-02-0${d}`, written: 300, out: 0, from: `2027-02-0${d}T20:00:00Z`, at: `2027-02-0${d}T23:${20 + d}:00Z` })).join('\n') + '\n');
    for (const [time, n] of [['21:00', 0], ['23:20', 0], ['23:24', 1]]) { const p = await start(`2027-03-04T${time}:00Z`, '#morning'); await stands(p); assert.equal(await p.locator('.mn-today').count(), n, time); await close(p); }
    // A day on which an agent's suggestion was taken in, or a page was pasted: nobody can say which words are yours.
    fs.appendFileSync(at(`manuscripts/${ms}/days/2027.jsonl`), JSON.stringify({ id: '2027-03-04-aa', day: '2027-03-04', written: 90, out: 0, came: { suggested: 30 }, from: '2027-03-04T10:00:00Z', at: '2027-03-04T18:00:00Z' }) + '\n');
    { const p = await start('2027-03-04T23:50:00Z', '#morning'); await stands(p); assert.equal(await p.locator('.mn-today').count(), 0, 'an agent’s words are shown as written by you'); await close(p); }
    fs.rmSync(at(`manuscripts/${ms}/days/2027.jsonl`));
  });
  await runner.check('of a long day there stands as much as there is room for, from a whole sentence on, and nothing is scrolled', async () => {
    const day = many(60), all = `${OLD.join(' ')}\n\n` + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => day.slice(i * 6, i * 6 + 6).join(' ')).join('\n\n'); await write(OLD.join(' ')); await write(all, { sitting: '2027-03-05T09:00:00Z' });
    { const p = await start('2027-03-05T18:00:00Z', '#library'); await stopped(p, all); await close(p); }
    for (const [theme, size] of [['mordant', [1280, 800]], ['habitus', [1280, 800]], ['glossa', [1280, 800]], ['tacet', [1920, 1080]], ['selvedge', [1280, 720]], ['mordant', [700, 900]]]) {
      const p = await start('2027-03-05T21:30:00Z', '#morning', { theme, size }); await stands(p); await p.evaluate(() => document.fonts.ready); const { pars, old } = await read(p), name = theme + size[0], words = pars.join(' ').split(' ').length;
      assert.ok(words > 120 && words <= 280, `${name}: ${words} words`); assert.ok(pars[0].startsWith('On the ') && pars.at(-1).endsWith(day.at(-1)), name + ': ' + pars[0].slice(0, 40)); assert.deepEqual(old, [], name); assert.deepEqual(await brokenWords(p, '.mn-sheet'), [], name);
      const m = await p.evaluate(() => { const s = document.querySelector('.mn-sheet'), l = document.querySelector('.mn-lead'), t = document.querySelector('.mn-today'); return { scrolls: s.scrollHeight - s.clientHeight, over: Math.max(0, l.scrollHeight - l.clientHeight - 1), wide: s.scrollWidth - s.clientWidth, columns: getComputedStyle(t).columnCount, font: parseFloat(getComputedStyle(t).fontSize) }; });
      if (size[0] > 1000) assert.deepEqual([m.scrolls, m.over, m.columns], [0, 0, '2'], name); assert.equal(m.wide, 0, name); assert.ok(m.font >= 17, `${name}: ${m.font}`); await close(p);
    }
  });
  await runner.check('it is only the text you were in last: the page of today in your Daybook, or a note as far as it was written today', async () => {
    const said = 'The boat came in at noon with nobody at the oar, and we all stood on the quay and said nothing. Who had let her go out like that? Ann went down first, because somebody had to, and tied her up as if it were any other day of the week.', more = ' He had never seen it go out himself, and it was years before he told her so, on the stairs, with the oil in his hand and the wind in the north. She said that she had known, and that everybody on the island had known it too.';
    put('memory/yours/2027-03-06-boat.md', `---\nid: h-2027-03-06\ndate: 2027-03-06\ntitle: The boat\n---\n${said}\n`); await captureArchiveSnapshot(dir, { auto: true, day: '2027-03-06', now: Date.parse('2027-03-06T07:00:00Z') });
    let p = await start('2027-03-06T18:00:00Z', '#library'); const last = async (x) => { await p.evaluate(async (x) => (await import('/ui/js/store.js')).store.set('last.note', x), x); await kept((s) => JSON.stringify(s['last.note']) === JSON.stringify(x), 'not kept'); await close(p); };
    await last({ day: 'h-2027-03-06', date: '2027-03-06', at: said.length }); p = await start('2027-03-06T19:30:00Z', '#morning'); await stands(p); assert.equal(await p.locator('.mn-today').count(), 0, 'before eight'); await close(p);
    p = await start('2027-03-06T21:00:00Z', '#morning'); await stands(p); assert.deepEqual(await read(p), { pars: [said], old: [], caret: false }); assert.equal(await p.locator('.mn-question').count(), 0, 'your question stands there twice'); await close(p);
    const note = fs.readFileSync(at('memory/notes/Lamp.md'), 'utf8').trimEnd() + more; put('memory/notes/Lamp.md', note + '\n'); p = await start('2027-03-06T18:00:00Z', '#library'); await last({ path: 'Lamp.md', at: note.length });
    p = await start('2027-03-06T21:30:00Z', '#morning'); await stands(p); const got = await read(p); assert.equal(got.pars.join(' '), 'A lamp that is never seen to go out is a lamp nobody has to think about.' + more); assert.deepEqual(got.old, ['A lamp that is never seen to go out is a lamp nobody has to think about.']); assert.equal(flat(await p.locator('.mn-lead .mn-of').textContent()), 'Lamp'); await close(p);
  });
  await runner.check('a scene stands there whole, though its short lines were in the draft before; and names put right are not a day of writing', async () => {
    const old = ['“What do you mean?”', 'He nodded.', 'Ann went down to the pier, and Tom went with her, because Tom had the key.', '“No.”', 'Tom had never liked the pier, and Tom said so to anybody who asked him.', 'Nobody spoke.', 'In the morning Tom carried the oil up, and nobody thanked Tom for it.', 'The lamp was lit at four, as Tom had been told, and it burned until the boat came in.'];
    const scene = ['Ann put the lamp down between them and waited until he had finished with the rope.', '“You knew that she would take the boat,” she said.', '“Yes,” he said. “I know what you want to ask me.”', '“What do you mean?”', '“You want to ask why I let her go.”', 'He nodded.', '“No.”', 'She turned the wick down, and for a while there was only the sea to be heard.', '“I want to ask why you did not go with her.”', 'Nobody spoke.', 'Then he took the lamp and went up the stairs, and she counted his steps to the top.'];
    await write(old.join('\n\n')); const all = [...old, ...scene].join('\n\n'); await write(all, { sitting: '2027-03-08T10:00:00Z' }); let p = await start('2027-03-08T18:00:00Z', '#library'); await stopped(p, all); await close(p);
    p = await start('2027-03-08T21:00:00Z', '#morning'); await stands(p); assert.deepEqual(await read(p), { pars: scene, old: [], caret: false }); assert.equal(await p.locator('.mn-par.is-apart').count(), 0, 'something seems to stand between them');
    // You have read since: Enter is in what the page has of you all the same.
    await p.evaluate(async () => (await import('/ui/js/store.js')).store.set('lastPlace', '#graph')); await p.keyboard.press('Enter'); await p.waitForFunction((id) => location.hash.startsWith('#studio/' + id), ms); await close(p);
    const named = old.join('\n\n').replaceAll('Tom', 'Will'); await write(old.join('\n\n')); await write(named, { sitting: '2027-03-09T10:00:00Z' }); p = await start('2027-03-09T18:00:00Z', '#library'); await stopped(p, named); await close(p);
    p = await start('2027-03-09T21:00:00Z', '#morning'); await stands(p); assert.equal(await p.locator('.mn-today').count(), 0, 'old sentences are shown as written today'); await close(p);
  });
  await runner.check('a note begun today is all of today, one that was copied after you began is not lost, and a page put in at once is not shown as written', async () => {
    const said = 'She _never_ told him that she had read the second book, and he never asked her why the lamp had been out for an hour on the night of the storm. It was the one thing they both knew, and each of them was waiting for the other to be the first to say it.', was = 'The boat has a new sail.', last = async (p, path, before, text) => { await p.evaluate(async ([path, before, text]) => { (await import('/ui/js/mind/folders.js')).wroteIn({ path }, before, text); await (await import('/ui/js/store.js')).store.settled(); }, [path, before, text]); await kept((s) => s['last.note']?.path === path && s['last.note'].at === text.length, 'not kept'); await close(p); };
    put('memory/notes/Sail.md', was + '\n'); await captureArchiveSnapshot(dir, { auto: true, day: '2027-03-09', now: Date.parse('2027-03-09T07:00:00Z') });
    put('memory/notes/Begun.md', said); await last(await start('2027-03-10T10:00:00Z', '#library'), 'Begun.md', '', said); let p = await start('2027-03-10T21:00:00Z', '#morning'); await stands(p); const got = await read(p); assert.deepEqual(got.pars, [said.replaceAll('_', '')]); assert.deepEqual(got.old, []); assert.equal(await p.locator('.mn-today em').textContent(), 'never'); await close(p);
    put('memory/notes/Sail.md', `${was} ${said}`); await captureArchiveSnapshot(dir, { auto: true, day: '2027-03-10', now: Date.parse('2027-03-10T11:00:00Z') }); await last(await start('2027-03-10T12:00:00Z', '#library'), 'Sail.md', was, `${was} ${said}`);
    p = await start('2027-03-10T21:10:00Z', '#morning'); await stands(p); assert.deepEqual((await read(p)).old, [was]); await close(p);
    const page = Array.from({ length: 30 }, (_, i) => `Somebody else wrote the sentence with the number ${i + 1} in it a long time ago.`).join(' '); put('memory/notes/Sail.md', `${was} ${page}`); await last(await start('2027-03-10T13:00:00Z', '#library'), 'Sail.md', was, `${was} ${page}`);
    p = await start('2027-03-10T21:20:00Z', '#morning'); await stands(p); assert.equal(await p.locator('.mn-today').count(), 0, 'words that came in at once are shown as written by you: ' + JSON.stringify(state()['notes.today'])); await close(p);
  });
  await runner.check('what you wrote in a note yesterday, after its copy, is not of today; what you wrote today is, before its copy too', async () => {
    const first = 'The harbour is shallow at low water.', before = 'The pilot told me that his father had brought the first of the big boats in by the smell of the weed alone, on a night when the lamp was out and nobody on the quay would say why. He did not say whether he believed it, and I did not ask him, because he had stopped rowing and was looking at the lamp.';
    const now = 'This morning the boat lay on its side in the mud with a rope across the bow that none of us had tied. The pilot walked round it twice, and then he went home without a word and shut the door. In the afternoon somebody had taken the rope away, and nobody on the quay had seen it.';
    const copy = (day, time) => captureArchiveSnapshot(dir, { auto: true, day, now: Date.parse(`${day}T${time}:00Z`) });
    const save = async (day, time, path, was, text) => { put('memory/notes/' + path, text); const p = await start(`${day}T${time}:00Z`, '#library'); await p.evaluate(async ([path, was, text]) => { (await import('/ui/js/mind/folders.js')).wroteIn({ path }, was, text); await (await import('/ui/js/store.js')).store.settled(); }, [path, was, text]); await kept((s) => s['last.note']?.path === path && s['last.note'].at === text.length, 'not kept'); await close(p); };
    const evening = async (day, time) => { const p = await start(`${day}T${time}:00Z`, '#morning'); await stands(p); const got = await read(p); await close(p); return got.pars; };
    const yesterday = `${first}\n\n${before}`;
    put('memory/notes/Harbour.md', first); put('memory/notes/Quay.md', first); await copy('2027-03-12', '09:00'); for (const path of ['Harbour.md', 'Quay.md']) await save('2027-03-12', '15:00', path, first, yesterday);
    // One is written in before the copy of today is made, the other after it.
    await save('2027-03-13', '08:59', 'Quay.md', yesterday, `${yesterday}\n\n${now}`); await copy('2027-03-13', '09:00'); assert.deepEqual(await evening('2027-03-13', '21:00'), [now], 'written before the copy of today');
    await save('2027-03-13', '10:00', 'Harbour.md', yesterday, `${yesterday} So be it.`); assert.deepEqual(await evening('2027-03-13', '21:10'), [], 'three words are no evening');
    await save('2027-03-13', '11:00', 'Harbour.md', `${yesterday} So be it.`, `${yesterday} So be it.\n\n${now}`); assert.deepEqual((await evening('2027-03-13', '21:20')).at(-1), now); assert.ok(!(await evening('2027-03-13', '21:20')).join(' ').includes('The pilot told me'), 'what you wrote yesterday is shown as of today');
    // A new note that has a template in it: the template is not yours of today, and there is no copy.
    const form = 'What did the weather do today? Write down whatever the weather did.'; await save('2027-03-13', '12:00', 'Weather.md', form, `${form}\n\n${now}`); assert.deepEqual(await evening('2027-03-13', '21:30'), [now]);
    // No sentence stood there, only a heading: what you wrote before the copy of today is of today too.
    put('memory/notes/Weir.md', '# Weir\n'); await copy('2027-03-14', '09:00'); await save('2027-03-15', '08:59', 'Weir.md', '# Weir\n', `# Weir\n\n${now}`); await copy('2027-03-15', '09:00'); await save('2027-03-15', '10:00', 'Weir.md', `# Weir\n\n${now}`, `# Weir\n\n${now}\n\n${before}`);
    assert.deepEqual(await evening('2027-03-15', '21:00'), [now, before], 'a note with only a heading');
    assert.ok(!JSON.stringify(state()['notes.today']).includes('pilot'), 'words of a note are kept among the settings');
  });
  await runner.check('of one sentence without an end there stands as much as there is room for', async () => {
    const said = Array.from({ length: 80 }, (_, i) => `and in the ${i + 2}. hour of it the wind`).join(' '); put('memory/yours/2027-03-11-wind.md', `---\nid: h-2027-03-11\ndate: 2027-03-11\ntitle: The wind\n---\n${said}\n`);
    let p = await start('2027-03-11T18:00:00Z', '#library'); await p.evaluate(async (x) => (await import('/ui/js/store.js')).store.set('last.note', x), { day: 'h-2027-03-11', date: '2027-03-11', at: said.length }); await kept((s) => s['last.note']?.day === 'h-2027-03-11', 'not kept'); await close(p);
    for (const theme of ['mordant', 'glossa']) { p = await start('2027-03-11T21:00:00Z', '#morning', { theme }); await stands(p); await p.evaluate(() => document.fonts.ready); const { pars, caret } = await read(p), scrolls = await p.evaluate(() => { const s = document.querySelector('.mn-sheet'); return s.scrollHeight - s.clientHeight; }); assert.ok(said.endsWith(pars.join(' ')) && pars.join(' ').split(' ').length > 60, `${theme}: ${pars.join(' ').slice(0, 80)}`); assert.deepEqual([scrolls, caret], [0, true], theme); await close(p); }
  });
  await runner.check('nothing broke on the page', () => assert.deepEqual([...new Set(errors)], []));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
