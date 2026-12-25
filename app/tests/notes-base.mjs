#!/usr/bin/env node
// A base is read by rules and never run: its text, its filters, its formulas, and what it says when it does not know.
import assert from 'node:assert/strict';
import { columnOf, formula, leftOut, passes, shownBy, Unknown, valueOf, wordsOf, work, yamlOf } from '../ui/js/mind/base-read.js';
import { parseFrontMatter } from '../server/notes/markdown.mjs';

let failed = 0;
const check = (name, f) => { try { f(); console.log('PASS ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ' — ' + e.message); } };
const row = (path, props = {}, more = {}) => ({ path, props, tags: [], links: [], embeds: [], size: 10, mtime: new Date(2026, 2, 1, 9, 5).getTime(), ...more });
const rows = [row('Harbour.md', { height: 3.1, 'date seen': '2026-01-31', kind: { kind: 'file', row: 1 }, places: ['[[Old pier]]', 'quay'] }, { tags: ['harbour'] }), row('Boats/Marten.md', { height: 4 }, { tags: ['harbour/boats'], links: ['Harbour.md'] }), row('Boats/Wren.md', {}, { tags: ['harbours'] }), row('files/pier.png')];
const at = (r = rows[0], formulas = {}, self = null) => ({ row: r, rows, formulas, self }), of = (said, ...a) => work(formula(said), at(...a)), words = (said, ...a) => wordsOf(of(said, ...a));

check('the text of a base: lists, names in quotes, remarks, long lines and lists at the edge', () => {
  assert.deepEqual(yamlOf('filters:\r\n  or:\r\n  - "a == \\"b\\"" # a remark\r\n  - and: [x, "y, z"]\r\nformulas:\r\n  "two words": if(a,\r\n    b, c)\r\n  it: \'it\'\'s #1\'\r\nviews:\r\n- type: table\r\n  order:\r\n  - file.name\r\n  limit: 5\r\n- type: cards\r\n'), { filters: { or: ['a == "b"', { and: ['x', 'y, z'] }] }, formulas: { 'two words': 'if(a, b, c)', it: "it's #1" }, views: [{ type: 'table', order: ['file.name'], limit: 5 }, { type: 'cards' }] });
  assert.deepEqual(yamlOf(''), {}); assert.throws(() => yamlOf('- a\nb: 1\n  c'), Unknown); for (const s of [': : [', 'views: [a, b', 'filters:\n  and: {x']) assert.throws(() => yamlOf(s), Unknown, s);
});
check('sums, comparisons and what is missing', () => {
  for (const [said, want] of [['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['10 - 2 - 3', 5], ['-height + 3.1', 0], ['0.1 + 0.2', '0.3'], ['height > 3 && height <= 3.1', true], ['!missing || height.contains(1)', true], ['missing + 1', null], ['missing > 1', false], ['missing < 1', false], ['missing == null', true], ['1 / 0', null], ['"a" + 1', 'a1'], ['if(height > 3, "high")', 'high'], ['if(missing, 1)', null], ['height.round()', 3], ['(2.345).toFixed(1)', '2.3'], ['max(1, height, 2)', 3.1]]) assert.equal(typeof want === 'string' ? words(said) : of(said), want, said);
});
check('words, lists and links', () => {
  for (const [said, want] of [['"Two Words".lower().split(" ").reverse().join("-")', 'words-two'], ['places.contains(link("Old pier"))', 'true'], ['places.length', '2'], ['places[0]', 'Old pier'], ['[3, 1, 2].sort().map(value * 10)', '10, 20, 30'], ['[1, 2, 3].filter(value > 1)', '2, 3'], ['"harbour".contains("BOUR")', 'true'], ['link("Harbour", "the harbour")', 'the harbour'], ['kind', 'kind: file, row: 1'], ['kind.kind', 'file'], ['note["date seen"].year', '2026']]) assert.equal(words(said), want, said);
});
check('days', () => {
  for (const [said, want] of [['note["date seen"] + "1M"', '2026-02-28'], ['date("2024-02-29") + "1y"', '2025-02-28'], ['date("2026-03-01") - "1d"', '2026-02-28'], ['date("2026-03-01").format("dddd, D MMMM YYYY [at] HH:mm")', 'Sunday, 1 March 2026 at 00:00'], ['(date("2026-03-03") - date("2026-03-01")) / 86400000', '2'], ['date("2026-03-01") < today() || true', 'true'], ['note["date seen"] > "2026-01-01"', 'true'], ['missing + "1d"', ''], ['file.mtime.format("YYYY-MM-DD HH:mm")', '2026-03-01 09:05']]) assert.equal(words(said), want, said);
});
check('what can be asked of a file', () => {
  const yes = (said, r, self) => assert.equal(of(said, r, {}, self), true, said), no = (said, r) => assert.equal(of(said, r), false, said);
  yes('file.hasTag("harbour")', rows[1]); no('file.hasTag("harbour")', rows[2]); yes('file.inFolder("Boats")', rows[1]); no('file.inFolder("Boat")', rows[1]); yes('file.hasLink("Harbour")', rows[1]); yes('file.hasLink(this.file)', rows[1], rows[0]); yes('file.ext == "png" && file.name == "pier.png"', rows[3]); yes('file.hasProperty("date seen")'); no('file.hasProperty("toString")');
  assert.equal(wordsOf(columnOf('file.backlinks', at())), 'Marten'); assert.equal(wordsOf(columnOf('formula.two times', at(rows[1], { 'two times': 'height * 2' }))), '8');
});
check('filters in filters', () => {
  const f = { and: ['file.hasTag("harbour")', { not: ['height > 4'] }, { or: ['height > 3.5', 'file.name == "Harbour.md"'] }] }; assert.deepEqual(rows.filter((r) => passes(f, at(r))).map((r) => r.path), ['Harbour.md', 'Boats/Marten.md']); assert.throws(() => passes({ neither: [] }, at()), Unknown);
});
check('order, groups and how many', () => {
  const paths = (view) => shownBy({}, view, rows, null).rows.map((r) => r.path); assert.deepEqual(paths({ sort: [{ property: 'height', direction: 'DESC' }] }), ['Boats/Marten.md', 'Harbour.md', 'files/pier.png', 'Boats/Wren.md']); assert.deepEqual(paths({ sort: [{ property: 'height', direction: 'ASC' }], limit: 1 }), ['Harbour.md']);
  assert.deepEqual(shownBy({}, { groupBy: { property: 'file.folder', direction: 'DESC' } }, rows, null).groups.map((g) => [g.value, g.rows.length]), [['files', 1], ['Boats', 2], ['', 1]]);
});
check('nothing in it runs, and what is not known is said by name', () => {
  for (const said of ['constructor.constructor("return 1")()', 'file.constructor', '"x".constructor', '"x".__proto__', '[].constructor', 'toString()', 'eval("1")', 'fetch("https://example.org")', 'html("<b>")', 'window.location', 'a = 1', 'function() {}', '1; 2', '"open', 'height.__defineGetter__("a", 1)', 'x => 1']) assert.throws(() => { const v = of(said); if (v == null) throw new Unknown('nothing'); }, Unknown, said);
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) assert.equal(of(name), null, name); assert.throws(() => columnOf('formula.a', at(rows[0], { a: 'formula.b', b: 'formula.a' })), /asks for itself/); assert.throws(() => of('missing.length.a.b || file.magic'), /file\.magic/);
  assert.equal(valueOf('2026-13-45'), '2026-13-45');
});
check('what is not done is said, also where it would not be reached', () => {
  for (const [said, name] of [['missing.hasMagic()', 'hasMagic()'], ['true || nothing()', 'nothing()'], ['if(false, file.magic, 1)', 'file.magic'], ['this.file.magic == 1', 'file.magic'], ['places.filter(value.hasMagic())', 'hasMagic()'], ['[1, odd()]', 'odd()']]) assert.throws(() => of(said), (e) => e instanceof Unknown && e.message === name, said);
  for (const filters of [{ and: ['false', 'odd()'] }, ['height > 3'], 5, { and: [{ or: ['odd()'] }] }]) assert.throws(() => shownBy({ filters }, {}, rows, null), Unknown, JSON.stringify(filters));
  for (const [base, view, name] of [[{ filters: { or: ['file.ext == "md"', { xor: ['height > 1'] }] } }, {}, 'xor'], [{ filters: 'false' }, { filters: ['height > 1'] }, 'filters: height > 1'], [{ filters: { or: [true, 'formula.missing'] } }, {}, 'formula.missing'], [{ filters: { and: [false, 'formula.a'] }, formulas: { a: 'formula.b', b: 'odd()' } }, {}, 'odd()']]) assert.throws(() => shownBy(base, view, rows, null), (e) => e instanceof Unknown && e.message === name, name);
  assert.deepEqual(leftOut({ views: { type: 'table' } }, { type: 'table' }), ['views: type: table']);
  for (const said of ['file.mtime.toString', 'file.mtime.constructor', 'file.mtime["__proto__"]', 'file.tags["constructor"]', 'places["length"]']) assert.throws(() => of(said), Unknown, said);
  assert.equal(of('min(missing, 3, 2)'), 2); assert.equal(of('max(missing)'), null); assert.equal(words('places[-1]'), 'quay'); assert.equal(of('places[9]'), null);
  assert.deepEqual(leftOut({ filters: 'x', formulas: {}, properties: {}, summaries: { a: 'b' }, views: [] }, { type: 'table', name: 'x', order: 'file.name', sort: [{ direction: 'ASC' }, { property: 'a' }, 'b'], groupBy: { direction: 'ASC' }, limit: 'some', summaries: { height: 'Sum' }, columnSize: { a: 1 }, cardSize: 200, imageFit: 'contain', markers: 'none', odd: [] }), ['summaries', 'summaries', 'order: file.name', 'sort: direction: ASC', 'groupBy: direction: ASC', 'limit: some']);
  assert.deepEqual(leftOut({ views: [] }, { type: 'cards', image: 'note.cover', limit: 0, sort: [], groupBy: null, order: ['a'] }), []);
});
check('a property is read by its whole name', () => {
  assert.deepEqual(parseFrontMatter('---\ndate seen: 2026-01-31\n"in: quotes": yes, it is\nHöhe: 3\nplain: 1\nlist of things:\n  - a\n  - b\n---\n').data, { 'date seen': '2026-01-31', 'in: quotes': 'yes, it is', Höhe: 3, plain: 1, 'list of things': ['a', 'b'] });
});
console.log(failed ? `failed: ${failed}` : 'all passed'); process.exit(failed ? 1 : 0);
