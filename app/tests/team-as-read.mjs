// The last look compares words as they are written and as they read. Every form in which the pages can draw a sentence stands here
// once, on either side: closed in that form and said again plainly, and closed plainly and said again in that form. A new form is
// one more line. No agent is called.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal } from './helpers/bare.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { asRead } from '../server/team/as-read.mjs';
import { closedNow } from '../server/team/last-look.mjs';
import { blocksOf, INLINE } from '../ui/js/mind/markdown.js';

// All of these say: She buried the NAME under the old mill.
const FORMS = {
  'a link with words of its own': 'She buried [[People/Baron|the NAME]] under the [[World/Mill|old mill]].',
  'a link in a table': '| She buried [[People/Baron\\|the NAME]] | under the old mill. |\n| --- | --- |\n| a | b |',
  'a link that says the name of its page': 'She buried [[People/The NAME]] under [[World/Places/The old mill.md]].',
  'a link to a paragraph': 'She buried [[People/The NAME#^k3f]] under the old mill.',
  'a link over two lines': 'She buried [[People/Baron|the\nNAME]] under the old mill.',
  'a page that is shown': 'She buried ![[People/The NAME]] under the old mill.',
  'a link to a file': 'She buried [the NAME](people/baron.md) under the [old mill](<the mill.md> "The mill").',
  'a link with brackets in it': 'She buried [the [NAME]](people/baron_(old).md) under the old mill.',
  'an address over two lines': 'She buried [the NAME](\npeople/baron.md) under the old mill.',
  'two links side by side': 'She buried [the](a.md)[ NAME](b.md) under the old mill.',
  'a link by a name': 'She buried [the NAME][his page] under the old mill.\n\n[his page]: people/baron.md "The baron"',
  'an address among the words': 'She buried the NAME https://example.org/a-baron?old=1 under the old mill.',
  'an address with a space behind it': 'She buried the NAME https://example.org/a?b=1&amp;c=2&nbsp;under the old mill.',
  'words in angles': '<She buried [[People/Baron|the NAME]] under the old mill>',
  'an address in angles': 'She buried the NAME <https://example.org/baron> under <who@example.org> the old mill.',
  'words with a look of their own': 'She buried [the NAME]{.small-caps} under the old mill.',
  'a picture': 'She buried ![the key](pictures/key.png) the NAME under the old mill.',
  'a picture that is a link': 'She buried [![the key](key.png)](key.md) the NAME ![[key.png|200]] under the old mill.',
  'what stands under a picture': '![She buried the [NAME](baron.md) under the old mill.](pictures/key.png)',
  'the number of a footnote': 'She buried the NAME[^1] under[^the-mill] the old mill.',
  'a footnote in its place': 'She buried the NAME^[Or [[People/Tobit|him]]?] under the old mill.',
  'a raised number': 'She buried the NAME<sup>1</sup> under the old mill².',
  'a number that leads to a footnote': 'She buried the NAME[1](#fn1) under[2.](notes.xhtml#fn2) the old mill.',
  'a number in brackets that leads there': 'She buried the NAME[\\[1\\]](#fn1) under[[2]](#fn2) the old mill.',
  'a raised number that leads there': 'She buried the NAME<sup>[1](#fn1)</sup> under the old mill.',
  'a raised number in a tag that leads there': 'She buried the NAME<sup><a href="#fn1">1</a></sup> under the old mill.',
  'a raised number in brackets that leads there': 'She buried the NAME<sup>[[1]](#fn1)</sup> under<sup>[\\[2\\]](#fn2)</sup> the old mill.',
  'a raised number with a name of its own': 'She buried the NAME<sup id="r1">[1](#fn1)</sup> under the old mill.',
  'a number between two signs that leads there': 'She buried the NAME[^1^](#fn1){#fnref1 .footnote-ref} under[^2](#fn2) the old mill.',
  'raised in what leads there': 'She buried the NAME[<sup>1</sup>](#fn1) under[²](#fn2) the old mill.',
  'several raised numbers': 'She buried the NAME<sup>1, 2</sup> under<sup><a href="#a">3</a>–<a href="#b">5</a></sup> the old mill.',
  'letters and signs that lead to footnotes': 'She buried the NAME[a](#fna)[b](#fnb) under<sup>[iv](#fn4)</sup> the<a class="n" href="#c">c</a> old[†](#fn6) mill.',
  'a number by itself': 'She buried the NAME 12 under the 3 old mill.',
  'a number on a word': 'She buried the NAME1 under2, the old mill.',
  'a number in slanted signs': 'She buried the NAME*1* under ^2^ the old mill.',
  'numbers of other hands': 'She buried the NAME١ under Ⅳ the old mill.',
  'a number in brackets': 'She buried the NAME [12] under (3) the old mill.',
  'a footnote': '[^1]: She buried [[People/Baron|the NAME]] under the old mill.',
  'whom you cite': 'She buried the NAME [see @browne-1643, p. 12] under the old mill.',
  'strong': 'She buried the NA**ME** under the old mill.',
  'strong, with lines': 'She __buried__ [[People/Baron|the NAME]] under the old mill.',
  'slanted': 'She buried the NA*ME* under the old mill.',
  'slanted, with a line': 'She _buried_ [[People/Baron|the NAME]] under the old mill.',
  'marked': 'She buried the NA==ME== under the old mill.',
  'struck out': 'She buried the ~~assessor~~ NAME under the old mill.',
  'struck out, all of it': '~~She buried the [[People/Baron|NAME]] under the old mill.~~',
  'code': 'She buried the NA`ME` under the old mill.',
  'signs that are no signs': 'She buried \\[the\\] NA\\*ME under the old mill.',
  'a formula': 'She buried the $\\text{NAME}$ under the old mill.',
  'a formula with a number': 'She buried the NAME$^{2}$ under the old mill.',
  'a formula by itself': '$$\\text{She buried the NAME under the old mill.}$$',
  'a remark': 'She buried the NAME <!-- how? --> under the old mill.',
  'a remark in a word': 'She buried the NA<!-- how? -->ME under the old mill.',
  'a remark of Obsidian': 'She buried the NAME %%how?%% under the old mill.',
  'a remark in halves': 'She buried the NAME %<!-- how? -->%or when?%% under the old mill.',
  'a new line': 'She buried the NAME<br>under the old mill.',
  'a new line, closed': 'She buried the<br />NAME under<BR/>the old mill.',
  'a tag of the page': 'She buried the <em class="x y">NA</em>ME under the old mill.',
  'other tags': 'She buried the <span style="color: red">NA<u>M</u></span><wbr>E under <a href="the mill">the old mill</a>.',
  'how it is said': 'She buried the <ruby>NAME<rt>baron</rt></ruby> under the old mill.',
  'a space with a name': 'She&nbsp;buried the&ensp;NAME&#160;under the old&#xA0;mill.',
  'letters with a name': 'She buried the NAr&ograve;n under the old mill.',
  'a sign with a name': 'She buried the NAME &hearts; under the old mill.',
  'signs nobody sees': 'She buried \u2068the NA\u00adME\u2069 un\u200bder the o\u2060ld m&shy;ill.',
  'letters in pieces, and with accents': 'She buried the NAro\u0301n under the òld mill.',
  'a hyphen at the end of a line': 'She buried the NA-\nME under the old mill.',
  'a hyphen in a quotation': '> She buried the NA-\n> ME under the old mill.',
  'a hyphen where the line went on': 'She buried the NA- ME under the old mill.',
  'a hyphen nobody sees at the end of a line': 'She buried the NA\u00ad\nME under the old mill.',
  'a hyphen that stays': 'She buried [[People/Baron|the NAME]] under the old-\nmill.',
  'a tag': 'She buried the NAME #person/dead under the old mill.',
  'a tag that is a word': 'She buried [[People/Baron|the]] #NAME under the old mill.',
  'one tag a word and a hyphen no hyphen': 'She buried [[People/Baron|the]] #NAME un-\nder the old mill.',
  'the name of a paragraph': 'She buried the NAME ^k3f-2\nunder the old mill.',
  'a field': 'She buried [who:: the NAME] under the old mill.',
  'a list': '- She buried the\n  1. NAME under\n  2. the old mill.',
  'tasks': '- [x] She buried the\n- [b] NAME under the old mill.',
  'a quotation in a quotation': '> She buried the\n> > 1. NAME under the old mill.',
  'a box': '> [!warning|wide]- She buried the\n> NAME under the [[World/Mill|old mill]].',
  'a table': '| She buried | the NAME |\n| :--- | ---: |\n| under the | old<br>mill. |',
  'a heading': '## She buried the [[People/Baron|NAME]]\nunder the old mill.',
  'a heading with a line under it': 'She buried the [[People/Baron|NAME]] under the old mill.\n=====',
  'a line between': 'She buried the NAME\n\n* * *\n\nunder the old mill.',
  'where code begins': 'She buried the NAME\n```text\nunder the old mill.\n```',
  'code set in': 'She buried the NAME\n\n    under the [old](m.md) mill.',
  'what folds': '<details open>\n<summary>She buried the</summary>\nNAME under the old mill.\n</details>',
  'a property': '---\nsummary: She buried [[People/Baron|the NAME]] under the old mill.\n---\nYes.',
  'a remark by itself': '<!--\nShe buried [[People/Baron|the NAME]] under the old mill.\n-->',
};
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-team-read-')), MS = 'ms-the-salt-assize', PLAIN = 'She buried the NAME under the old mill.'; let failed = 0;
const check = async (name, fn) => { if (process.argv[2] && !name.includes(process.argv[2])) return; try { await fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + ': ' + String(e.stack || e.message).replace(/\s+/g, ' ').slice(0, 1500)); } };
// Every line has a name of its own, so that all of them can be closed at once.
const rows = Object.entries(FORMS), says = (text, side, i) => { const n = 'B' + 'bcdfgh'[side] + 'aeiou'[i % 5] + 'klmnprstvz'[Math.floor(i / 5) % 10] + 'aeiou'[Math.floor(i / 50)]; return text.replaceAll('NA', n).replaceAll('ME', 'ron').replace(/(?<=<u>)M<\/u><\/span><wbr>E/, 'r</u></span><wbr>on'); };
async function open(notes, held = []) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS); await ensureArchiveLayout(dir); fs.mkdirSync(at, { recursive: true }); fs.mkdirSync(path.join(dir, 'memory', 'notes', 'Shut'), { recursive: true });
  fs.writeFileSync(path.join(at, '01-c.md'), 'It rained.\n\n' + held.map((s) => `<!-- ${s} -->`).join('\n\nIt rained.\n\n') + '\n'); fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Assize', kind: 'novel', chapters: [{ id: MS + '/01', n: 1, title: 'C1', file: '01-c.md' }] }));
  notes.forEach((s, i) => fs.writeFileSync(path.join(dir, 'memory', 'notes', 'Shut', `${i}.md`), s + '\n')); await setExclusion(dir, 'note-folder:Shut', true); return closedNow(dir, MS, []);
}
// Six words in a row, three times: each has the name in it, and so comes from this line and no other.
const whole = (hits, text) => [...hits(text)].filter((k) => k.split(',').length === 6).length >= 3, missed = (hits, side, out) => rows.flatMap(([name, form], i) => (whole(hits, says(out ?? form, side, i)) ? [] : [name]));

await check('closed in any form the pages can draw, a sentence is known when it is said plainly', async () => { equal(missed(await open(rows.map(([, form], i) => says(form, 0, i))), 0, PLAIN), [], 'in a closed note'); });
await check('and as a note to yourself', async () => { const its = rows.map(([name, form], i) => [name, says(form, 1, i)]).filter(([, s]) => !/--/.test(s)); const hits = await open([], its.map(([, s]) => s)); equal(rows.flatMap(([name], i) => (its.some(([n]) => n === name) && !whole(hits, says(PLAIN, 1, i)) ? [name] : [])), [], 'in a chapter'); equal(its.length > 60, true, 'nearly all of them'); });
await check('closed plainly, it is known in any of these forms', async () => { equal(missed(await open(rows.map((_, i) => says(PLAIN, 2, i))), 2), [], 'in what goes out'); });
await check('and in one form when it was closed in another', async () => { const FROM = 'a link with words of its own', hits = await open(rows.map((_, i) => says(FORMS[FROM], 3, i))); equal(missed(hits, 3), [], 'from a link to any other'); });
await check('what stands beside a sentence is looked at as well, and what only looks alike is not taken for it', async () => {
  const hits = await open(['He came home.^[She sold [[World/Mill|the mill]] to a man from the north.]', 'Tobit [[People/Hale|knew]] it.', '[[People/Ines Quarrie|She]] came by the north road at night.']), n = (s) => hits(s).size;
  equal([n('She sold the mill to a man from the north.'), n('Tobit knew it.'), n('Tobit never knew it.'), n('She came by the north road at noon.'), n('She came by the north road at night.'), n('People Ines Quarrie')], [5, 1, 0, 2, 3, 0], 'as many as there are'); equal(asRead('“[I](ines.md#sea) went with [a](lamps.md#mine) lamp, the 2nd of 1643.').text, ['“I went with a lamp, the 2nd of 1643.'], 'a word of one letter is a word');
});
await check('every form that the page of notes can draw stands in this table', async () => {
  const inLine = new Set(), kinds = new Set(); for (const [, form] of rows) { for (const m of form.matchAll(INLINE)) for (const [k, v] of Object.entries(m.groups)) if (v !== undefined) inLine.add(k); for (const b of blocksOf(form)) kinds.add(b.kind); }
  equal([...new Set([...INLINE.source.matchAll(/\(\?<(\w+)>/g)].map((m) => m[1]))].filter((k) => !inLine.has(k)), [], 'in a line'); equal([...new Set([...String(blocksOf).matchAll(/push\('(\w+)'/g)].map((m) => m[1]))].filter((k) => !kinds.has(k)), [], 'and as a block');
});
await check('a text without any of this is read once, and a long one with much of it in a moment', async () => {
  equal(asRead('She buried the baron.\n\nIt rained.\n'), { text: ['She buried the baron.\n\nIt rained.\n'], aside: [] }, 'as it is'); const all = rows.map(([, form]) => form).join('\n\n').repeat(40), from = Date.now(); asRead(all); equal(Date.now() - from < 4000, true, `${all.length} letters in ${Date.now() - from} ms`);
  for (const s of ['[', '![', '[[', '](', '](a(', '<!--', '%%', '^[', '<s>', '~~a', '&a', '<a ', '<sup>', '[1](#', 'a[1', '1 ', '- ', '> ', '[a@', '{.', '`', 'a-\n', '#a', '::', '@a:']) { const at = Date.now(); asRead(s.repeat(50_000)); equal(Date.now() - at < 3000, true, `${JSON.stringify(s)} many times: ${Date.now() - at} ms`); }
});

closeAllNoteIndexes(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); console.log(`${failed} failed`); process.exit(failed ? 1 : 0);
