#!/usr/bin/env node
// What a note asks in the words of Dataview is read by rules and never run: where the notes come from, what is worked out of
// them, their order and groups, and what is said when something is not known.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fieldsIn } from '../server/notes/fields.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { listRows } from '../server/notes/store.mjs';
import { Unknown, wordsOf } from '../ui/js/mind/base-read.js';
import { answered, readQuery } from '../ui/js/mind/query-read.js';
import { writeAsks } from './fixtures/asks.mjs';

let failed = 0;
const check = async (name, f) => { try { await f(); console.log('PASS ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ' — ' + e.message); } };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-asks-'));
writeAsks(root);
const { rows } = await listRows(root, { said: true, made: true });
const ask = (text, self = 'Harbour.md', all = rows) => answered(readQuery(text), all, self),
  said = v => (Array.isArray(v) ? v.map(said) : typeof v === 'string' || v === null || typeof v === 'boolean' ? v : wordsOf(v)),
  names = (text, ...more) => { const got = ask(text, ...more); return got.rows.map(r => said(r[0])); },
  /** What one thing comes to, asked of one note. */
  of = (what, at = 'Boats/Marten') => said(ask(`TABLE WITHOUT ID ${what} FROM "${at}"`).rows[0][0]);
const unknown = (text, name) => assert.throws(() => ask(text), e => e instanceof Unknown && (name instanceof RegExp ? name.test(e.message) : e.message === name), text);

await check('what the text says of itself is found on a line and among words, and not in code', () => {
  assert.deepEqual({ ...fieldsIn('---\na: "b:: c"\n---\nSeen:: 2026-03-14\n**Kind**:: [[Boat]], [[Ship]]\n- [ ] Tar it [due:: 2026-01-01] (who:: [[Mara]])\nIt is [height:: 3] and (keeper:: [[Mara]]) knows.\n```\nx:: 1\n```\nHe said `y:: 2` and std::vector\n- mood:: low\n> mood:: high\nempty::\nconstructor:: 2\n') }, { Seen: ['2026-03-14'], Kind: ['[[Boat]], [[Ship]]'], height: ['3'], keeper: ['[[Mara]]'], mood: ['low', 'high'], constructor: ['2'] });
  assert.equal(fieldsIn('Nothing: here.'), null);
});
await check('the rows say it only when they are asked', async () => {
  const bare = (await listRows(root)).rows.find(r => r.path === 'Boats/Marten.md'), full = rows.find(r => r.path === 'Boats/Marten.md');
  assert.deepEqual([bare.tasks, bare.fields], [undefined, undefined]);
  assert.deepEqual([full.tasks.map(t => t.status), full.fields.Mood], [[' ', 'x', ' '], ['patient']]);
  assert.equal(rows.find(r => r.path === 'Boats/Old hull.md').fields, undefined);
});
await check('where the notes come from: folders, tags, links, and these together', () => {
  assert.deepEqual(names('LIST FROM "Boats"'), ['Marten', 'Old hull', 'Petrel', 'Wren']);
  assert.deepEqual(names('LIST FROM "Boat"'), []);
  assert.deepEqual(names('LIST FROM "Boats/Wren"'), ['Wren']);
  assert.deepEqual(names('LIST FROM #harbour and -"Boats/Wren"'), ['Marten', 'Old hull', 'Petrel']);
  assert.deepEqual(names('LIST FROM #harb'), []);
  assert.deepEqual(names('LIST FROM [[Mara]]'), ['Marten']);
  for (const own of ['[[]]', '[[#]]', '[[#Boats]]']) assert.deepEqual([names(`LIST FROM ${own}`), names(`LIST WHERE contains(file.outlinks, ${own})`)], [['Marten'], ['Marten']], own);
  assert.deepEqual(names('LIST FROM outgoing([[Boats/Marten]])'), ['Harbour', 'Mara', 'North quay']);
  assert.deepEqual(names('LIST FROM ([[Mara]] or "Boats/Wren") and !#none'), ['Marten', 'Wren']);
  assert.equal(names('LIST').length, rows.length);
});
await check('a table: its columns, their names, its order and how many', () => {
  const got = ask('table without id file.link as "Boat", height * 2 as Twice, place, date-seen\nfrom #harbour\nwhere height > 3 and height < 14.25\n// no more than these\nsort height desc');
  assert.deepEqual([got.own, got.heads.map(x => x.name), got.rows.map(said)], [false, ['Boat', 'Twice', 'place', 'date-seen'], [['Petrel', 24, 'South quay', '2026-01-31'], ['Wren', 6.2, 'North quay', '2025-11-02']].map(r => r.map(v => (typeof v === 'number' ? String(v) : v)))]);
  assert.deepEqual(names('LIST FROM "Boats" SORT height'), ['Old hull', 'Wren', 'Petrel', 'Marten']);
  assert.deepEqual(names('LIST FROM "Boats" SORT kind = "ketch" DESC, file.name DESC LIMIT 2'), ['Marten', 'Wren']);
  assert.deepEqual(ask('TABLE height FROM "Boats" LIMIT 1').heads, [{ name: 'Name', as: true }, { name: 'height', as: undefined }]);
});
await check('what is the same stands in one group, however it is written', () => {
  const as = (path, props, fields) => ({ path, size: 1, mtime: 1, tags: [], links: [], embeds: [], props, fields }),
    got = ask('TABLE length(rows) GROUP BY at', null, [as('A.md', { at: '[[Quay]]' }), as('B.md', { at: '[[Places/Quay|there]]' }), as('Places/Quay.md', { at: '[[nowhere]]' }), as('C.md', { at: '[[Nowhere]]' }), as('D.md', {}), as('E.md', { at: '' }), as('F.md', {}, { At: ['5 m'] }), as('G.md', {}, { at: ['5 minutes'] }), as('H.md', { at: 5 }), as('I.md', { at: '5' })]);
  assert.deepEqual(got.rows.map(said).map(r => r.join()).sort(), [',2', '5 m,2', '5,1', '5,1', 'Quay,2', 'nowhere,2'].sort());
});
await check('groups, and lists taken apart', () => {
  const got = ask('TABLE rows.file.link, length(rows) AS n FROM "Boats" GROUP BY place');
  assert.deepEqual(got.rows.map(said), [[null, ['Old hull'], '1'], ['North quay', ['Marten', 'Wren'], '2'], ['South quay', ['Petrel'], '1']]);
  assert.deepEqual([got.heads[0].name, ask('TABLE 1 GROUP BY file.folder AS Where').heads[0].name], ['place', 'Where']);
  assert.deepEqual(ask('TABLE WITHOUT ID t, length(rows) FROM "Boats" FLATTEN file.tags AS t GROUP BY t').rows.map(said), [['#harbour', '4'], ['#harbour/boats', '4']]);
  assert.deepEqual(ask('LIST rows.kind FROM "Boats" WHERE kind GROUP BY file.folder AS f').rows.map(said), [['Boats', ['ketch', 'cutter', 'dinghy']]]);
});
await check('tasks: what is open, by day, under their notes', () => {
  const got = text => ask(text).groups.map(g => [said(g.of), g.tasks.map(t => t.text)]);
  assert.deepEqual(got('TASK FROM "Boats" WHERE !completed SORT due DESC'), [['Marten', ['Tar the hull 📅 2026-04-02', 'Ask [[Mara]] about the rope [due:: 2026-03-20]']], ['Petrel', ['Find the second oar', 'Paint the name']]]);
  assert.deepEqual(got('TASK WHERE due and due < date(2026-04-01)'), [['Marten', ['Ask [[Mara]] about the rope [due:: 2026-03-20]']]]);
  assert.deepEqual(got('TASK WHERE status = "/" or completed GROUP BY completed'), [[false, ['Paint the name']], [true, ['Mend the net']]]);
  assert.deepEqual(got('TASK WHERE kind = "cutter" AND contains(text, "oar")'), [['Petrel', ['Find the second oar']]]);
});
await check('the ways in which people ask', () => {
  const got = text => ask(text).rows.map(r => r.map(said));
  assert.deepEqual(names('LIST FROM "" WHERE file.mtime >= date(today) - dur(7 days) SORT file.mtime DESC LIMIT 10').length, rows.length);
  assert.deepEqual(got('TABLE WITHOUT ID file.name, round(100 * length(filter(file.tasks, (t) => t.completed)) / length(file.tasks)) + "%" FROM "Boats" WHERE file.tasks'), [['Marten', '33%'], ['Petrel', '0%']]);
  assert.deepEqual(got('TABLE WITHOUT ID t.text AS Task, file.link FROM "Boats" FLATTEN file.tasks AS t WHERE !t.completed AND contains(t.text, "the") SORT t.text'), [['Ask [[Mara]] about the rope [due:: 2026-03-20]', 'Marten'], ['Find the second oar', 'Petrel'], ['Paint the name', 'Petrel'], ['Tar the hull 📅 2026-04-02', 'Marten']]);
  assert.deepEqual(got('LIST WITHOUT ID "**" + file.name + "**, " + dateformat(file.ctime, "yyyy") FROM "Mara"'), [[null, `**Mara**, ${new Date().getFullYear()}`]]);
  assert.deepEqual(names('LIST FROM "Boats" WHERE file.name != this.file.name AND !contains(file.path, "Old") AND typeof(date-seen) = "date"'), ['Marten', 'Petrel', 'Wren']);
});
await check('a day asks as a page with the day for its name', () => {
  const day = { path: '2026-03-14.md', props: {}, tags: [], links: [], embeds: [], size: 0, mtime: 0 };
  assert.deepEqual(names('LIST WHERE date-seen = this.file.day', day), ['Marten']);
  assert.deepEqual(names('LIST FROM [[]]', day), []);
  assert.deepEqual(names('LIST FROM [[]]', { ...day, path: 'Mara.md' }), ['Marten']);
});
await check('what is worked out', () => {
  for (const [what, want] of [
    ['1 + 2 * 3 - 4 / 2', '5'], ['-height + 14', '-0.25'], ['"a" + 1', 'a1'], ['missing + 1', null], ['missing.of.what', null], ['choice(height > 3, "high", "low")', 'high'], ['default(missing, "none")', 'none'], ['round(3.14159, 2)', '3.14'], ['upper(kind)', 'KETCH'],
    ['contains(kind, "etc")', true], ['contains(file.tags, "#harbour")', true], ['econtains(["These", "words"], "word")', false], ['contains(["These", "words"], "word")', true], ['icontains(kind, "KET")', true], ['contains(file.outlinks, [[Mara]])', true], ['contains(file.outlinks, [[Wren]])', false],
    ['place = [[North quay]]', true], ['keeper = [[Mara]]', true], ['keeper.file.name', 'Mara'], ['this.file.name', 'Harbour'], ['file.name + "!"', 'Marten!'], ['file.link = [[Marten]]', true], ['length(file.inlinks)', '0'], ['file.etags', ['#harbour/boats']],
    ['date-seen.year', '2026'], ['date-seen.week', '11'], ['date(2026-01-01).week', '1'], ['date(2027-01-01).week', '53'], ['date-seen + dur(1 month)', '2026-04-14'], ['date-seen - dur(2 weeks, 1 day)', '2026-02-27'], ['dateformat(date-seen, "d LLLL yyyy")', '14 March 2026'], ['date-seen > date(2026-01-01)', true],
    ['date(2026-03-14) - date(2026-03-11)', '3 days'], ['date(2026-03-14) - date(2025-01-01)', '1 year, 2 months, 13 days'], ['(date(2026-03-14) - date(2026-03-11)).days', '3'], ['date(2026-03-11) - date(2026-03-14)', '-3 days'], ['date(tomorrow) - date(today) < dur(2 days)', true], ['date(2026-01-01T10:30) - date(2026-01-01)', '10 hours, 30 minutes'], ['date(2026-01-01) - date(2026-01-01)', '0 days'],
    ['map([1, 2, 3], (x) => x * 10)', ['10', '20', '30']], ['filter([1, 2, 3], (x) => x > 1)', ['2', '3']], ['any(file.tasks, (t) => t.completed)', true], ['length(filter(file.tasks, (t) => !t.completed))', '2'], ['sum([1, 2, 3])', '6'], ['average([1, 2])', '1.5'], ['max(1, 3, 2)', '3'], ['join(sort(["b", "a"]), "-")', 'a-b'], ['maxby(file.tasks, (t) => t.line).text', 'Ask [[Mara]] about the rope [due:: 2026-03-20]'],
    ['file.frontmatter["Date seen"]', '2026-03-14'], ['row["Date seen"].month', '3'], ['link("Mara", "her")', 'her'], ['typeof(place)', 'link'], ['unique([1, 1, 2])', ['1', '2']], ['!height', false], ['mood = "patient" & height >= 14', true],
  ]) assert.deepEqual(of(what), want, what);
  assert.equal(of('file.day', 'Mara'), null);
});
await check('nothing is less than anything, as in Dataview', () => {
  assert.deepEqual(names('LIST FROM "Boats" WHERE height < 4'), ['Old hull', 'Wren']);
  assert.deepEqual(names('LIST FROM "Boats" WHERE height = null'), ['Old hull']);
});
await check('nothing in it runs, and what is not known is said by name', () => {
  for (const [text, name] of [
    ['TABLE meta(file.link)', 'meta()'], ['LIST WHERE regexmatch("a+", kind)', 'regexmatch()'], ['LIST WHERE false and odd(1)', 'odd()'], ['TABLE file.magic', 'file.magic'], ['TASK WHERE section = "x"', 'section'], ['CALENDAR file.day', 'CALENDAR file.day'], ['LIST FROM csv("a.csv")', 'csv("a.csv")'],
    ['LIST WHERE a = ', '='], ['TABLE a b', 'b'], ['LIST a, b', 'b'], ['LIST WHERE dur(soon)', 'dur(soon)'], ['LIST SORT', 'SORT'], ['LIST WHERE x FROM "a"', 'FROM "a"'], ['LIST WHERE {a: 1}', '{a: 1}'], ['LIST LIMIT "many"', 'LIMIT'], ['', ''], ['LIST WHERE "open', '"open'], ['LIST WHERE (a', 'a'], ['TABLE filter([1], 2)', 'filter()'], ['TABLE dateformat(date(today), "ZZ")', 'dateformat(…, "ZZ")'],
    ['TABLE constructor("return 1")()', 'constructor()'], ['TABLE eval("1")', 'eval()'], ['TABLE file.constructor', 'file.constructor'], ['TABLE kind.constructor.constructor("return 1")', /./], ['LIST WHERE date(today).toString', 'toString'],
  ]) unknown(text, name);
  for (const name of ['constructor', 'toString', 'hasOwnProperty', 'kind.constructor', 'file.frontmatter.constructor', 'file.link.toString']) assert.equal(of(name), null, name);
});
await check('many notes are answered at once', () => {
  const many = Array.from({ length: 4000 }, (_, i) => ({ path: `Many/Note ${i}.md`, size: 1, mtime: i, tags: ['many'], props: { n: i }, links: [`Many/Note ${(i * 7) % 4000}.md`, 'Many/Note 1.md'], embeds: [] })), from = performance.now();
  const got = ask('TABLE length(file.inlinks) AS "Led to" FROM #many SORT length(file.inlinks) DESC, n LIMIT 3', null, many);
  assert.deepEqual(got.rows[0].map(said), ['Note 1', '3999']);
  const to = ask('TASK WHERE !completed GROUP BY file.link', null, many.map((r, i) => ({ ...r, tasks: [{ line: 1, status: i % 2 ? ' ' : 'x', done: !(i % 2), text: 'One' }] })));
  assert.deepEqual([to.groups.length, said(to.groups[1].of)], [2000, 'Note 3']);
  assert.ok(performance.now() - from < 3000, `${Math.round(performance.now() - from)} ms`);
});
closeNoteIndex(root);
fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log(failed ? `failed: ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);
