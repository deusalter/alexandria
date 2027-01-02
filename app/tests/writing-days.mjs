// What was written on each day: counted by hand and by whole pieces, over midnight, in another time zone, on two
// computers, and from the versions when the record is missing. Counting never stops or slows a save.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { startServer } from '../server/index.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { forgetSitting, getDraft, listVersions, noted, patchManuscript, restoreVersion, saveDraft, setLastSaveTimeForTest, writingDays } from '../server/manuscripts/index.mjs';
import { tally } from '../ui/studio/tally.js';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';

let failed = 0; const { equal, deepEqual, ok } = assert;
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name} — ${String(e?.message || e).replace(/\s+/g, ' ')}`); } };
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-days-')), ID = 'ms-the-salt-road', MIN = 60_000;
const words = (n, of = 'w') => Array.from({ length: n }, (_, i) => of + i).join(' ');
const local = (day, time) => new Date(`${day}T${time}:00`).getTime();
let made = 0;
// One manuscript in an archive of its own. write() saves whole chapters as the Studio does.
async function book(chapters = {}) {
  const dir = path.join(root, 'a' + made++), ms = path.join(dir, 'manuscripts', ID); await fs.mkdir(ms, { recursive: true });
  const list = Object.entries(chapters); for (const [n, text] of list) await fs.writeFile(path.join(ms, `0${n}-part-${n}.md`), text);
  await fs.writeFile(path.join(ms, 'manuscript.json'), JSON.stringify({ id: ID, title: 'The Salt Road', kind: 'novel', parts: [], chapters: list.map(([n]) => ({ id: `${ID}/0${n}`, n: Number(n), title: 'Part ' + n, file: `0${n}-part-${n}.md` })) }));
  const b = { dir, ms, file: (y = 2026) => path.join(ms, 'days', y + '.jsonl'), lines: async (y) => (await fs.readFile(b.file(y), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)),
    async write(texts, now, more = {}) {
      const d = await getDraft(dir, ID), gone = Object.keys(texts).filter((n) => texts[n] === null).map(Number), ns = [...new Set([...d.manuscript.chapters.map((c) => c.n), ...Object.keys(texts).map(Number)])].filter((n) => !gone.includes(n));
      const r = await saveDraft(dir, ID, { base: Object.fromEntries(Object.entries(d.texts).map(([k, v]) => [k, v.rev])), order: ns.map((n) => ({ n, title: 'Part ' + n })), texts: Object.fromEntries(Object.entries(texts).filter(([, t]) => typeof t === 'string').map(([n, t]) => ['0' + n, t])), ...more }, { now }); await noted(dir, ID); return r;
    },
    restart() { forgetSitting(dir, ID); setLastSaveTimeForTest(dir, ID, null); },
    days: async (now, o = {}) => writingDays(dir, ID, await getDraft(dir, ID), { now, ...o }) };
  return b;
}
const D = '2026-11-16', at = (t) => local(D, t);

// ---- the clock: these change the time zone of the whole process, one after the other ----
await check('a sitting over midnight: each day has its own words, and none twice', async () => {
  const b = await book({ 1: '' }); await b.write({ 1: words(100) }, at('23:50')); await b.write({ 1: words(130) }, local('2026-11-17', '00:05')); await b.write({ 1: words(140) }, local('2026-11-17', '00:20'));
  const { days, words: all } = await b.days(local('2026-11-17', '09:00')); deepEqual(days.map((d) => [d.day, d.written, d.out, d.untold]), [[D, 100, 0, undefined], ['2026-11-17', 40, 0, undefined]]); equal(all, 140);
});
await check('a journey through time zones: a day keeps its name, counts once, and keeps the words it began with', async () => {
  const was = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Tokyo'; const t = Date.UTC(2026, 10, 16, 16, 0), b = await book({ 1: 'Nothing yet.' });            // one in the night of the 17th in Tokyo
    await b.write({ 1: 'Nothing yet.\n\nThe ferry left without a bell ' + words(20) }, t); deepEqual((await b.lines()).map((l) => l.day), ['2026-11-17']);
    b.restart(); process.env.TZ = 'America/Los_Angeles'; await b.write({ 1: 'Nothing yet.\n\nThe ferry left without a bell ' + words(25) }, t + 60 * MIN);      // still the 16th there
    const { days } = await b.days(t + 90 * MIN); deepEqual(days.map((d) => [d.day, d.written, d.untold]), [[D, 5, undefined], ['2026-11-17', 26, undefined]]);
    ok(days[1].began.words.startsWith('The ferry left without a bell'), JSON.stringify(days[1]));
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
});

await Promise.all([
  check('words are counted once however often they are saved; a word mended is one word', async () => {
    const b = await book({ 1: 'It was late.' }); await b.write({ 1: 'It was late. The wind' }, at('09:00')); await b.write({ 1: 'It was late. The window was opne' }, at('09:01')); await b.write({ 1: 'It was late. The window was open and nobody spoke.' }, at('09:02'));
    const { days, before, today } = await b.days(at('10:00')); deepEqual(days, [{ day: D, written: 7, out: 0, ended: new Date(at('09:02')).toISOString(), began: { n: 1, words: 'The window was open and nobody spoke' } }]); equal(before, 3); equal(today, D);
  }),
  check('a sitting that begins with a chapter moved or named counts its words once, that day and over midnight', async () => {
    const b = await book({ 1: words(30, 'old'), 2: 'Two.' }), order = async (t, name) => { const d = await getDraft(b.dir, ID); await saveDraft(b.dir, ID, { base: Object.fromEntries(Object.entries(d.texts).map(([k, v]) => [k, v.rev])), order: d.manuscript.chapters.map((c) => ({ n: c.n, title: name + c.n })), texts: {} }, { now: t }); await noted(b.dir, ID); };
    await order(at('09:00'), 'Part '); await order(at('09:01'), 'Named '); await b.write({ 1: words(30, 'old') + '\n\nThe gulls came early ' + words(12) }, at('09:20')); let [d] = (await b.days(at('10:00'))).days; deepEqual([d.written, d.untold, d.began?.n], [16, undefined, 1]); equal((await b.days(at('10:00'))).days.length, 1);
    b.restart(); await order(at('23:50'), 'Again '); const now = (await getDraft(b.dir, ID)).texts['02'].text; await b.write({ 2: now + '\n\n' + words(9, 'night') }, local('2026-11-17', '00:10')); deepEqual((await b.days(local('2026-11-17', '09:00'))).days.map((x) => [x.day, x.written, x.untold]), [[D, 16, undefined], ['2026-11-17', 9, undefined]]);
  }),
  check('the first words of a day are not told as yours when words came in whole', async () => {
    const b = await book({ 1: 'Start.' }); await b.write({ 1: 'Start.\n\n> Call me Ishmael. ' + words(20) }, at('09:00'), { came: [{ how: 'quoted', words: 23 }] }); const [d] = (await b.days(at('10:00'))).days; equal(d.came.quoted, 23); ok(!d.began?.words, JSON.stringify(d.began));
    await b.write({ 1: 'Start.\n\n> Call me Ishmael. ' + words(20) + '\n\nMine now.' }, at('09:10'), {}); deepEqual((await b.days(at('10:00'))).days[0].began, { n: 1, words: null });
  }),
  check('words taken out are told beside words added, and an evening does not hide a morning', async () => {
    const b = await book({ 1: words(300, 'old') }); await b.write({ 1: words(300, 'old') + '\n\n' + words(80) }, at('09:00')); await b.write({ 1: words(300, 'old') }, at('20:00'));
    const [d] = (await b.days(at('21:00'))).days; deepEqual([d.written, d.out], [80, 80]);
  }),
  check('a scene carried to another chapter, a paragraph parted in two and a phrase moved are not writing', async () => {
    const scene = words(90, 'scene'), rest = words(40, 'rest'), b = await book({ 1: rest + '\n\n' + scene, 2: 'Here.' }); await b.write({ 1: rest, 2: 'Here.\n\n' + scene }, at('09:00')); await b.write({ 2: 'Here.\n\n' + scene.replace('scene45 ', 'scene45.\n\n') }, at('09:01'));
    equal(tally(['Here.'], ['Here.\n\n![The yard at noon](pictures/the-old-yard-2.png)']).added, 4, 'what is written under a picture, and not where it lies');
    deepEqual((await b.days(at('10:00'))).days, []); deepEqual(tally(['one two three four five six seven eight nine ten'], ['six seven eight nine ten one two three four five']).added, 0);
  }),
  check('cut in one save and put back in another, even more than a page: nothing was written', async () => {
    const scene = words(600, 'scene'), b = await book({ 1: 'Start.\n\n' + scene, 2: 'Here.' }); await b.write({ 1: 'Start.' }, at('09:00')); await b.write({ 2: 'Here.\n\n' + scene }, at('09:01'), { came: [{ how: 'pasted', words: 600 }] });
    deepEqual((await b.days(at('10:00'))).days, []);
  }),
  check('a passage cut in one sitting and pasted in the next of the same day counts as nothing', async () => {
    const is = async (b, want, name) => deepEqual((await b.days(at('23:00'))).days.map((d) => [d.written, d.out, d.came]), want, name);
    const short = words(100, 'short'), long = words(400, 'long');
    let b = await book({ 1: 'Start.\n\n' + short, 2: 'Here.' }); await b.write({ 1: 'Start.' }, at('09:00')); await b.write({ 2: 'Here.\n\n' + short }, at('10:00'), { came: [{ how: 'pasted', words: 100 }] }); await is(b, [], 'short passage across sittings');
    b = await book({ 1: 'Start.\n\n' + long, 2: 'Here.' }); await b.write({ 1: 'Start.' }, at('09:00')); b.restart(); await b.write({ 2: 'Here.\n\n' + long }, at('10:00'), { came: [{ how: 'pasted', words: 400 }] }); await is(b, [], 'long passage across sittings after closing');
    b = await book({ 1: 'Start.\n\n' + short, 2: 'Here.' }); await b.write({ 1: 'Start.' }, at('09:00')); b.restart(); await b.write({ 2: 'Here.\n\n' + short }, at('10:00'), { came: [{ how: 'pasted', words: 100 }] }); await is(b, [], 'short passage across sittings after closing');
    b = await book({ 1: 'Start.', 2: 'Here.' }); await b.write({ 1: 'Start.\n\n' + short }, at('09:00')); await b.write({ 1: 'Start.' }, at('10:00')); await b.write({ 2: 'Here.\n\n' + short }, at('11:00'), { came: [{ how: 'pasted', words: 100 }] }); await is(b, [[100, 0, undefined]], 'typed in one sitting, cut in the next, pasted in the third');
  }),
  check('replacing a name everywhere with one command is not writing or cutting', async () => {
    const is = async (b, want, name) => deepEqual((await b.days(at('23:00'))).days.map((d) => [d.written, d.out, d.came]), want, name);
    const paras = Array.from({ length: 200 }, (_, i) => `Then Arthur walked ${words(12, 'p' + i + 'w')}`).join('\n\n');
    const renamed = paras.replaceAll('Arthur', 'Thomas'), takenOut = paras.replaceAll('Arthur ', '');
    let b = await book({ 1: paras }); await b.write({ 1: renamed }, at('09:00'), { came: [{ how: 'replaced', words: 200, out: 200 }] }); await is(b, [], 'replace all alone');
    await b.write({ 1: paras }, at('09:01'), { came: [{ how: 'restored', words: 200 }] }); await is(b, [], 'undone replace all');
    b = await book({ 1: paras }); await b.write({ 1: paras + '\n\n' + words(20, 'mine') }, at('09:00'));
    await b.write({ 1: renamed + '\n\n' + words(20, 'mine') }, at('09:01'), { came: [{ how: 'replaced', words: 200, out: 200 }] }); await is(b, [[20, 0, undefined]], 'keeps what you typed before');
    await b.write({ 1: renamed + '\n\n' + words(25, 'mine') }, at('09:02')); await is(b, [[25, 0, undefined]], 'and counts what you type after');
    b = await book({ 1: paras }); await b.write({ 1: takenOut }, at('09:00'), { came: [{ how: 'replaced', words: 0, out: 200 }] }); await is(b, [], 'take out all');
    b = await book({ 1: paras }); await b.write({ 1: renamed + '\n\n' + words(5, 'also') }, at('09:00'), { came: [{ how: 'replaced', words: 200, out: 200 }] }); await is(b, [[5, 0, undefined]], 'words typed in the same save still count');
    const king = paras.replaceAll('Arthur', 'King Arthur'), undo = (words, out) => ({ came: [{ how: 'restored', words, ...(!words && { out }) }] }), typed = '\n\n' + words(3, 'mine');
    b = await book({ 1: paras }); await b.write({ 1: paras + typed }, at('09:00')); await b.write({ 1: king + typed }, at('09:01'), { came: [{ how: 'replaced', words: 200, out: 0 }] }); await is(b, [[3, 0, undefined]], 'a word put before a name everywhere');
    await b.write({ 1: king + typed + ' king' }, at('09:02')); await b.write({ 1: king + typed }, at('09:03'), undo(0, 1)); await is(b, [[3, 0, undefined]], 'the same word typed once, and undone');
    for (let i = 0; i < 2; i++) { await b.write({ 1: paras + typed }, at('09:04'), undo(0, 200)); await is(b, [[3, 0, undefined]], 'undone, it only takes words away'); await b.write({ 1: king + typed }, at('09:05'), undo(200)); await is(b, [[3, 0, undefined]], 'done again'); }
    b = await book({ 1: paras }); await b.write({ 1: paras + typed }, at('09:00')); await b.write({ 1: takenOut + typed }, at('09:01'), { came: [{ how: 'replaced', words: 0, out: 200 }] });
    for (let i = 0; i < 2; i++) { await b.write({ 1: paras + typed }, at('09:02'), undo(200)); await is(b, [[3, 0, undefined]], 'what was taken out everywhere is back'); await b.write({ 1: takenOut + typed }, at('09:03'), undo(0, 200)); await is(b, [[3, 0, undefined]], 'and taken out again'); }
  }),
  check('words cut and pasted back together with fewer than a page of new ones: the new ones are pasted, not typed', async () => {
    const is = async (b, want, name) => deepEqual((await b.days(at('23:00'))).days.map((d) => [d.written, d.out, d.came]), want, name);
    const cut = words(300, 'cut'), extra = words(100, 'ext');
    let b = await book({ 1: 'Start.\n\n' + cut, 2: 'Here.' }); await b.write({ 1: 'Start.' }, at('09:00')); await b.write({ 2: 'Here.\n\n' + cut + '\n\n' + extra }, at('09:01'), { came: [{ how: 'pasted', words: 400 }] }); await is(b, [[0, 0, { pasted: 100 }]], 'cut old passage pasted back with new words');
    b = await book({ 1: 'Start.', 2: 'Here.' }); await b.write({ 1: 'Start.\n\n' + cut }, at('09:00')); await b.write({ 1: 'Start.' }, at('09:01')); await b.write({ 2: 'Here.\n\n' + cut + '\n\n' + extra }, at('09:02'), { came: [{ how: 'pasted', words: 400 }] }); await is(b, [[300, 0, { pasted: 100 }]], 'cut today’s words pasted back with new words');
    b = await book({ 1: 'Start.\n\n' + cut, 2: 'Here.' }); await b.write({ 1: 'Start.' }, at('09:00')); await b.write({ 2: 'Here.\n\n' + cut + '\n\n' + extra + '\n\n' + words(5, 'typed') }, at('09:01'), { came: [{ how: 'pasted', words: 400 }] }); await is(b, [[5, 0, { pasted: 100 }]], 'with words typed in the same save');
    const cut200 = words(200, 'two'); b = await book({ 1: 'Start.\n\n' + cut200, 2: 'Here.' }); await b.write({ 1: 'Start.' }, at('09:00')); await b.write({ 2: 'Here.\n\n' + cut200 + '\n\n' + extra }, at('09:01'), { came: [{ how: 'pasted', words: 300 }] }); await is(b, [[0, 0, { pasted: 100 }]], 'less than a page cut, more than a page pasted whole');
  }),
  check('words typed today, cut, and pasted after the app was closed stay yours and count as nothing new', async () => {
    const is = async (b, want, name) => deepEqual((await b.days(at('23:00'))).days.map((d) => [d.written, d.out, d.came]), want, name);
    const mine = words(300, 'mine');
    let b = await book({ 1: 'Start.', 2: 'Here.' }); await b.write({ 1: 'Start.\n\n' + mine }, at('09:00')); await b.write({ 1: 'Start.' }, at('09:01')); b.restart();
    await b.write({ 2: 'Here.\n\n' + mine }, at('09:05'), { came: [{ how: 'pasted', words: 300 }] }); await is(b, [[300, 0, undefined]], 'same sitting before closing');
    await b.write({ 1: 'Start.\n\n' + mine }, at('09:06'), { came: [{ how: 'pasted', words: 300 }] }); await is(b, [[300, 0, { pasted: 300 }]], 'a second copy is still pasted');
    b = await book({ 1: 'Start.', 2: 'Here.' }); await b.write({ 1: 'Start.\n\n' + mine }, at('09:00')); await b.write({ 1: 'Start.' }, at('10:00')); b.restart();
    await b.write({ 2: 'Here.\n\n' + mine }, at('11:00'), { came: [{ how: 'pasted', words: 300 }] }); await is(b, [[300, 0, undefined]], 'cut in a second sitting before closing');
    b = await book(); await b.write({ 1: mine }, at('09:00')); await b.write({ 1: '' }, at('09:01')); b.restart();
    await b.write({ 1: mine }, at('09:05'), { came: [{ how: 'pasted', words: 300 }] }); await is(b, [[300, 0, undefined]], 'on a new manuscript that began empty');
  }),
  check('what you typed today stays yours when it goes in one save and comes back in another: carried, undone, or brought back', async () => {
    const mine = words(300, 'mine'), came = (how, n, more) => ({ came: [{ how, words: n, ...more }] }), is = async (b, want, name) => deepEqual((await b.days(at('23:00'))).days.map((d) => [d.written, d.out, d.came]), want, name), open = async (first = 'Start.') => { const b = await book({ 1: first, 2: 'Here.' }); await b.write({ 1: first + '\n\n' + mine }, at('09:00')); return b; };
    let b = await open(); await b.write({ 1: 'Start.' }, at('09:01')); await is(b, []); await b.write({ 2: 'Here.\n\n' + mine }, at('09:02'), came('pasted', 300)); await is(b, [[300, 0, undefined]], 'carried to another chapter');
    await b.write({ 1: 'Start.\n\n' + mine }, at('09:03'), came('pasted', 300)); await is(b, [[300, 0, { pasted: 300 }]], 'a second copy of it is no writing'); await b.write({ 1: 'Start.' }, at('09:04')); await b.write({ 1: 'Start.\n\n' + mine }, at('09:05'), came('restored', 300)); await is(b, [[300, 0, { pasted: 300 }]], 'gone and back');
    b = await open(); for (const n of [200, 90, 0]) await b.write({ 1: 'Start.' + (n ? '\n\n' + words(n, 'mine') : '') }, at('09:0' + (n ? 1 : 2))); const other = words(400, 'theirs'); await b.write({ 2: 'Here.\n\n' + other }, at('09:03'), came('pasted', 400)); await b.write({ 1: 'Start.\n\n' + mine }, at('09:04'), came('restored', 300)); await is(b, [[300, 0, { pasted: 400 }]], 'taken away bit by bit, something pasted, and undone');
    const talk = Array.from({ length: 160 }, (_, i) => `No, ${i}.`).join('\n\n'); b = await book({ 1: 'Start.' }); await b.write({ 1: 'Start.\n\n' + talk }, at('09:00')); await b.write({ 1: 'Start.' }, at('09:01')); await b.write({ 1: 'Start.\n\n' + talk }, at('09:02'), came('restored', 320)); await is(b, [[320, 0, undefined]], 'lines of two words');
    const long = Array.from({ length: 60 }, (_, i) => words(500, 'l' + i + 'x')).join('\n\n'); b = await book({ 1: long, 2: 'Here.' }); await b.write({ 1: '' }, at('09:00')); await is(b, [[0, 30000, undefined]]); await b.write({ 1: long + ' Mine.' }, at('09:01'), came('restored', 30000)); await is(b, [[1, 0, undefined]], 'a whole book taken away by mistake');
    b = await book({ 1: words(150, 'old') }); await b.write({ 1: words(150, 'old') + ' x y z' }, at('09:00')); await b.write({ 1: words(150, 'old') + '\n\n' + words(20, 'new') }, at('09:01')); await is(b, [[20, 0, undefined]], 'typed right after a version came back');
    b = await book({ 1: words(20, 'old') }); await b.write({ 1: words(20, 'old') + '\n\n' + words(90, 'then') + '\n\n' + words(20, 'new') }, at('09:01'), came('restored', 90, { kept: true })); await is(b, [[20, 0, { restored: 90 }]], 'and what the version brought is not yours');
  }),
  check('a paste undone has not come, and a paste into the middle of a line leaves the line as it was', async () => {
    const theirs = words(400, 'theirs'), came = (how, n) => ({ came: [{ how, words: n }] }), is = async (b, want, name) => deepEqual((await b.days(at('23:00'))).days.map((d) => [d.written, d.out, d.came]), want, name);
    let b = await book({ 1: 'Start.' }); await b.write({ 1: 'Start. Mine.\n\n' + theirs }, at('09:00'), came('pasted', 400)); await is(b, [[1, 0, { pasted: 400 }]]); await b.write({ 1: 'Start. Mine.' }, at('09:01')); await is(b, [[1, 0, undefined]], 'undone'); await b.write({ 1: 'Start. Mine.\n\n' + theirs }, at('09:02'), came('restored', 400)); await is(b, [[1, 0, { pasted: 400 }]], 'and done again');
    await b.write({ 1: 'Start. Mine.\n\n' + words(300, 'theirs') }, at('09:03')); await is(b, [[1, 0, { pasted: 300 }]], 'cut down');
    b = await book({ 1: 'one two three four five six seven eight' }); await b.write({ 1: 'one two three four ' + theirs + ' five six seven eight' }, at('09:00'), came('pasted', 400)); await is(b, [[0, 0, { pasted: 400 }]], 'within a line'); await b.write({ 1: 'one two three four five six seven eight' }, at('09:01')); await is(b, []);
    const long = words(60, 'long'); deepEqual([tally(['Nobody spoke.', long], ['Nobody spoke. ' + long]), tally(['Nobody spoke. ' + long], ['Nobody spoke.', long])].map((t) => [t.added, t.out]), [[0, 0], [0, 0]], 'joined and parted');
  }),
  check('more than a page pasted, a quotation and an agent’s words are not words you wrote; a small paste is', async () => {
    const b = await book({ 1: 'Start.' }); let text = 'Start. ' + words(10); await b.write({ 1: text }, at('09:00')); text += '\n\n' + words(400, 'p') + ' ' + words(5, 'mine'); await b.write({ 1: text }, at('09:01'), { came: [{ how: 'pasted', words: 400 }] });
    text += '\n\n' + words(30, 'small'); await b.write({ 1: text }, at('09:02'), { came: [{ how: 'pasted', words: 30 }] }); text += '\n\n' + words(12, 'q'); await b.write({ 1: text }, at('09:03'), { came: [{ how: 'quoted', words: 12 }] }); text += ' ' + words(3, 's'); await b.write({ 1: text }, at('09:04'), { came: [{ how: 'suggested', words: 3 }] });
    const [d] = (await b.days(at('10:00'))).days; deepEqual([d.written, d.out, d.came], [45, 0, { pasted: 400, quoted: 12, suggested: 3 }]);
  }),
  check('a version brought back, and a chapter brought back from the trash, are not writing either', async () => {
    const b = await book({ 1: words(200, 'a'), 2: words(50, 'b') }); await b.write({ 1: words(20, 'new') }, at('09:00')); const [v] = await listVersions(b.dir, ID); await restoreVersion(b.dir, ID, v.id, {}, { now: at('09:10') }); await noted(b.dir, ID);
    deepEqual((await b.days(at('10:00'))).days, [], 'as it stood when you sat down'); await b.write({ 1: words(20, 'new') }, at('11:00')); b.restart(); await restoreVersion(b.dir, ID, v.id, {}, { now: at('11:10') }); await noted(b.dir, ID); let [d] = (await b.days(at('11:30'))).days; deepEqual([d.written, d.out, d.came], [20, 220, { restored: 200 }]);
    await b.write({ 2: null }, at('12:00')); b.restart(); await b.write({ 2: undefined }, at('14:00')); [d] = (await b.days(at('15:00'))).days; deepEqual([d.written, d.out, d.came], [20, 270, { restored: 250 }]); equal((await b.days(at('15:00'))).words, 250);
  }),
  check('the app closed and opened again goes on with the same line, and with the words that stood there first', async () => {
    const b = await book({ 1: words(40, 'old') }); await b.write({ 1: words(40, 'old') + ' ' + words(10) }, at('09:00')); b.restart(); await b.write({ 1: words(40, 'old') + ' ' + words(15) }, at('09:05')); const lines = await b.lines(); equal(lines.length, 1); deepEqual([lines[0].written, lines[0].before], [15, 40]);
    await b.write({ 1: words(40, 'old') + ' ' + words(18) }, local('2027-01-02', '08:00')); equal((await b.lines(2027)).length, 1); equal((await b.lines(2027))[0].before, undefined); deepEqual((await b.days(local('2027-01-02', '09:00'), { from: '2027-01-01' })).days.map((x) => [x.day, x.written]), [['2027-01-02', 3]]);
  }),
  check('a chapter changed by another program: its words are told apart', async () => {
    const b = await book({ 1: words(40, 'old'), 2: 'Two.' }); await b.write({ 1: words(41, 'old'), 2: 'Two now.' }, at('09:00')); await fs.writeFile(path.join(b.ms, '02-part-2.md'), 'Two now. ' + words(70, 'x')); await b.write({ 1: words(43, 'old') }, at('09:05'));
    const [d] = (await b.days(at('10:00'))).days; deepEqual([d.written, d.elsewhere], [4, 70]); await b.write({ 2: 'Two now. ' + words(72, 'x') }, at('09:06')); deepEqual((({ written, elsewhere }) => [written, elsewhere])((await b.days(at('10:00'))).days[0]), [6, 70]);
  }),
  check('two computers: the lines of both are kept and added up, and an older copy of a line does not count again', async () => {
    const b = await book({ 1: 'Start.' }); await b.write({ 1: 'Start. ' + words(10) }, at('09:00')); const [mine] = await b.lines(), old = { ...mine }; await b.write({ 1: 'Start. ' + words(30) }, at('09:05'));
    const theirs = { ...mine, id: `${D}-00c0ffee`, written: 500, out: 7, before: undefined, came: { pasted: 300 }, from: new Date(at('07:00')).toISOString(), at: new Date(at('08:00')).toISOString() };
    await fs.writeFile(path.join(b.ms, 'days', '2026.sync-conflict-20261116-120000-ABCDEFG.jsonl'), [old, theirs].map((l) => JSON.stringify(l)).join('\n') + '\n'); await reconcileSyncArchive(b.dir, { autoMerge: true });
    deepEqual((await fs.readdir(path.join(b.ms, 'days'))), ['2026.jsonl']); let [d] = (await b.days(at('10:00'))).days; deepEqual([d.written, d.out, d.came], [530, 7, { pasted: 300 }]);
    await b.write({ 1: 'Start. ' + words(31) }, at('09:06')); ok((await b.lines()).some((l) => l.id === theirs.id && l.written === 500), 'their line is untouched'); [d] = (await b.days(at('10:00'))).days; equal(d.written, 531);
  }),
  check('the record deleted: writing goes on, and the days come from the versions', async () => {
    const b = await book({ 1: words(30, 'old') }); await b.write({ 1: words(30, 'old') + '\n\nA gull stood on the scale ' + words(10) }, local('2026-11-14', '09:00')); b.restart(); await b.write({ 1: words(30, 'old') + '\n\nA gull stood on the scale ' + words(20) }, at('09:00')); await fs.rm(path.join(b.ms, 'days'), { recursive: true }); b.restart();
    const { days, before } = await b.days(at('10:00')); deepEqual(days.map((d) => [d.day, d.written, d.untold]), [['2026-11-14', 0, { added: 16, out: 0 }], [D, 0, { added: 10, out: 0 }]]); equal(before, 30); ok(days[0].began.words.startsWith('A gull stood on the scale'));
    await b.write({ 1: words(30, 'old') + '\n\nA gull stood on the scale ' + words(21) }, at('11:00')); const after = (await b.days(at('12:00'))).days; deepEqual(after.map((d) => [d.day, d.written, d.untold?.added]), [['2026-11-14', 0, 16], [D, 1, 10]]);
  }),
  check('a record that cannot be read or written: the save succeeds, and what others put in the file stays', async () => {
    const b = await book({ 1: 'Start.' }); await fs.mkdir(b.file(), { recursive: true }); const r = await b.write({ 1: 'Start. ' + words(10) }, at('09:00')); ok(r.revs['01']); deepEqual((await b.days(at('10:00'))).days.map((d) => [d.written, d.untold]), [[0, { added: 10, out: 0 }]]);
    await fs.rmdir(b.file()); await fs.writeFile(b.file(), 'half a li\n'); await b.write({ 1: 'Start. ' + words(12) }, at('09:05')); const raw = (await fs.readFile(b.file(), 'utf8')).split('\n'); equal(raw[0], 'half a li'); equal(JSON.parse(raw[1]).written, 12, 'nothing of the sitting is lost');
    const s = await b.write({ 1: 'Start. ' + words(13) }, at('09:06'), { came: [{ how: 'dreamt', words: -1 }, null, 7] }); ok(s.revs['01'], 'nonsense about pasting stops nothing');
  }),
  check('the first sitting of a new manuscript, which has no version, still knows its first words', async () => {
    const b = await book(); await b.write({ 1: 'Snow came over the pass ' + words(40) }, at('09:00')); b.restart(); await b.write({ 1: 'Snow came over the pass ' + words(50) }, local('2026-11-18', '09:00'));
    const { days, before } = await b.days(local('2026-11-18', '10:00')); equal(before, 0); deepEqual(days.map((d) => [d.day, d.written]), [[D, 45], ['2026-11-18', 10]]); ok(days[0].began.words.startsWith('Snow came over the pass')); ok(days[0].began.words.endsWith('…'), 'a longer line ends softly with an ellipsis'); equal(days[0].began.n, 1, 'still knows its chapter number'); ok(!/Snow|pass/.test(await fs.readFile(b.file(), 'utf8')), 'the file holds no words');
  }),
  check('dressed opening words keep their markers, do not count HTML tags as words, and end softly when cut', async () => {
    const line = '*Ines* checked the **brass rule** against the <u>winter tide</u> while Hale set down the ==lantern== near the sea-wall, counting thirty-two paces back toward the weighbridge.';
    const res = tally([''], [line]);
    equal(res.added, 25, 'inline HTML tags are not counted as words');
    ok(res.began.startsWith('*Ines* checked the **brass rule** against the <u>winter tide</u>'), 'keeps leading/closing inline signs: ' + res.began);
    ok(res.began.endsWith('…'), 'cut line ends with ellipsis: ' + res.began);
    const short = tally([''], ['*The* <u>gulls</u> came ==back==.']);
    equal(short.added, 4);
    equal(short.began, '*The* <u>gulls</u> came ==back==', 'short dressed line keeps signs without ellipsis');
  }),
  check('a target: a length, a day for it, a share for each day; none until you set it; a day gone by asks nothing', async () => {
    const b = await book({ 1: words(1000, 'old') }); equal((await b.days(at('08:00'))).target, null); await patchManuscript(b.dir, ID, { targetWords: 2000, targetDate: '2026-11-25' }); await b.write({ 1: words(1050, 'old') }, at('09:00'));
    deepEqual((await b.days(at('10:00'))).target, { words: 2000, by: '2026-11-25', day: null, left: 950, days: 10, aDay: 100 }); equal((await getDraft(b.dir, ID)).manuscript.targetDate, '2026-11-25', 'a save keeps it');
    const late = (await b.days(local('2026-12-01', '09:00'))).target; deepEqual([late.days, late.aDay], [null, null]); await patchManuscript(b.dir, ID, { dayTarget: 300, targetWords: null, targetDate: null }); equal((await b.days(at('10:00'))).target.aDay, 300);
    for (const bad of ['tomorrow', '2026-02-30', 5]) await assert.rejects(patchManuscript(b.dir, ID, { targetDate: bad }), (e) => e.statusCode === 400);
  }),
  check('a hundred thousand words: a save does not wait for the counting, and the days are not in the daily history', async () => {
    const text = Array.from({ length: 1000 }, (_, i) => words(100, 'p' + i + 'x')).join('\n\n'), b = await book({ 1: text }); await b.write({ 1: text + ' more' }, at('09:00')); const d = await getDraft(b.dir, ID), t0 = performance.now();
    const t = tally([text], [text.replaceAll('x5 ', 'y5 ')]), took = performance.now() - t0; deepEqual([t.added, t.out], [1000, 1000]); ok(took < 2000, `counting a thousand changed paragraphs took ${Math.round(took)} ms`); console.log(`  a thousand changed paragraphs: ${Math.round(took)} ms`);
    // After so large a change, the next save looks only at what it changed itself.
    const big = text.replaceAll('x5 ', 'y5 '); await b.write({ 1: big + ' more' }, at('09:00')); await b.write({ 1: text + ' more' }, at('09:01')); deepEqual((({ written, out }) => [written, out])((await b.days(at('10:00'))).days[0]), [2001, 2000]); d.texts['01'].rev = (await getDraft(b.dir, ID)).texts['01'].rev;
    let settled = false; await saveDraft(b.dir, ID, { base: { '01': d.texts['01'].rev }, order: [{ n: 1, title: 'Part 1' }], texts: { '01': text + ' more and more' } }, { now: at('09:01') }); const wait = noted(b.dir, ID).then(() => { settled = true; }); await Promise.resolve(); ok(!settled, 'the save was answered first'); await wait;
    const snap = await captureArchiveSnapshot(b.dir, { name: 'x' }); const kept = JSON.parse(await fs.readFile(path.join(b.dir, 'history', 'days', snap.id + '.json'), 'utf8')).files.map((f) => f.path); ok(kept.some((p) => p.endsWith('01-part-1.md'))); ok(!kept.some((p) => p.includes('/days/')), kept.join());
  }),
]);
await check('GET /api/manuscripts/:id/days answers, and refuses a day that is none', async () => {
  const b = await book({ 1: 'Start.' }); await b.write({ 1: 'Start. ' + words(10) }, at('09:00')); const srv = await startServer({ archiveDir: b.dir, port: 0, host: '127.0.0.1' });
  try { const get = async (q) => { const r = await fetch(`http://127.0.0.1:${srv.port}/api/manuscripts/${ID}/days${q}`, { headers: { 'X-Alexandria-Token': srv.token } }); return [r.status, await r.json()]; }; const [status, body] = await get(''); equal(status, 200); equal(body.days[0].written, 10); equal((await get('?from=yesterday'))[0], 400); deepEqual((await get('?to=2026-01-01'))[1].days, []); } finally { await srv.close(); }
});
await noted(); await fs.rm(root, { recursive: true, force: true }); console.log(`failed: ${failed}`); process.exit(failed ? 1 : 0);
