#!/usr/bin/env node
// A Markdown file written in Obsidian or another editor comes in as its writer sees it there: links by their words,
// what is crossed out and what is marked, no remarks and no signs. In code everything stays as typed.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { importMarkdownBuffer } from '../server/import/markdown.mjs';

let passed = 0;
let failed = 0;
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-md-signs-'));
let n = 0;

async function bringIn(md, options = {}) {
  const archive = path.join(root, String(++n));
  await fs.mkdir(archive, { recursive: true });
  await importMarkdownBuffer(archive, Buffer.from(md), 'book.md', options);
  const dir = path.join(archive, 'books', (await fs.readdir(path.join(archive, 'books'))).find((d) => !d.startsWith('.')));
  const texts = (await fs.readdir(path.join(dir, 'text'))).sort();
  const chapters = await Promise.all(texts.map(async (f) => JSON.parse(await fs.readFile(path.join(dir, 'text', f), 'utf8'))));
  return { meta: JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8')), chapters, blocks: chapters.flatMap((c) => c.blocks) };
}
const words = async (md, options) => (await bringIn(`# One\n\n${md}\n`, options)).blocks.map((b) => b.text);

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n`, err?.stack || err);
  }
}

await check('links by name are read by their words', async () => {
  assert.deepEqual(await words('See [[Harbour notes]], [[Harbour notes|the harbour]], [[Tides#Spring tides]], [[#Neap]] and [[Tides#^a1b2c3]].'),
    ['See Harbour notes, the harbour, Tides > Spring tides, Neap and Tides.']);
  assert.deepEqual(await words('An array a[[0]](x) and [[not closed.'), ['An array a[0] and [[not closed.']);
});

await check('what is crossed out stays crossed out, and what is marked is slanted', async () => {
  const [b] = (await bringIn('# One\n\nA ~~very old~~ boat with ==two masts==, これは==重要==です, and **~~both~~**.\n')).blocks;
  assert.equal(b.text, 'A very old boat with two masts, これは重要です, and both.');
  const said = (key) => (b[key] || []).map(([s, e]) => b.text.slice(s, e));
  assert.deepEqual(said('strike'), ['very old', 'both']);
  assert.deepEqual(said('em'), ['two masts', '重要']);
  assert.deepEqual(said('strong'), ['both']);
  assert.deepEqual(await words('if a == b or c==d and e==f, ~~ no ~~ and ~3 miles'), ['if a == b or c==d and e==f, ~~ no ~~ and ~3 miles']);
});

await check('what is crossed out in a footnote is kept so too', async () => {
  const { chapters } = await bringIn('# One\n\nWords.[^1]\n\n[^1]: Not ~~here~~ there.\n');
  assert.equal(chapters[0].footnotes[0].paragraphs[0], 'Not here there.');
  assert.deepEqual(chapters[0].footnotes[0].strike, [[[4, 8]]]);
});

await check('remarks and the names of blocks are not shown', async () => {
  assert.deepEqual(await words('Before %%not `this`%% after.<!-- nor this -->\n%%\n\nnor these\n\nlines\n%%\nSame paragraph. ^a1b2c3\n\n<!--\nnor\n\nthis\n-->\n\nNext.'),
    ['Before after. Same paragraph.', 'Next.']);
  assert.deepEqual(await words('From 10%% to 20%% of it, x ^2 and 5 ^theory'), ['From 10%% to 20%% of it, x ^2 and 5 ^theory']);
});

await check('links whose address stands elsewhere, and bare addresses', async () => {
  assert.deepEqual(await words('Read [the log][1], [Log][] or [log], not [other] nor [other][2], at <https://example.org/a_b_c>.\n\n[1]: https://example.org/log "The log"\n[log]: <https://example.org/x>\n\n[Aside]: goodbye'),
    ['Read the log, Log or log, not [other] nor [other][2], at https://example.org/a_b_c.', '[Aside]: goodbye']);
});

await check('a callout is a quotation without its sign', async () => {
  assert.deepEqual(await words('> [!note] Mind the tide\n> It comes twice.\n\n> [!quote]-\n> Folded.'), ['Mind the tide', 'It comes twice.', 'Folded.']);
});

await check('a picture named between double brackets is shown', async () => {
  const from = path.join(root, 'pictures');
  await fs.mkdir(from, { recursive: true });
  await fs.writeFile(path.join(from, 'the map.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');
  const { blocks } = await bringIn('# One\n\n![[the map.svg|300]]\n\n![[Tides]]\n', { _sourceDir: from });
  assert.equal(blocks[0].kind, 'image');
  assert.equal(blocks[0].width, 40);
  assert.equal(blocks[1].text, 'Tides');
});

await check('in code every sign stays', async () => {
  assert.deepEqual(await words('Write `[[x]] ==y== %%z%% ~~q~~ <!-- r -->` so.\n\n```\n[[x]] ==y==\n%%z%%\n<!-- r -->\n[a]: https://b.c\n```'),
    ['Write [[x]] ==y== %%z%% ~~q~~ <!-- r --> so.', '[[x]] ==y==\n%%z%%\n<!-- r -->\n[a]: https://b.c']);
});

await check('properties with a known key may include names in any language and with spaces', async () => {
  const { meta, blocks } = await bringIn('---\ntitle: "Caf\\u00e9 notes"\ndate created: 2024-05-01\ngelesen am: 2024-05-01\ngröße: 3\n上映年: 1954\nauthor: "[[Nora Lind]]"\n---\nThe text.\n');
  assert.equal(meta.title, 'Café notes');
  assert.equal(meta.author, 'Nora Lind');
  assert.deepEqual(blocks.map((b) => b.text), ['The text.']);
});

await check('a scene between two rules is not taken for properties', async () => {
  const { blocks } = await bringIn('---\nAlice: Where are we now?\nBob: Still a long way out.\n---\n\nThey rowed on.\n');
  const all = blocks.map((b) => b.text).join('\n');
  assert.match(all, /Where are we now\?/);
  assert.match(all, /a long way out\./);
  assert.match(all, /They rowed on\./);
});

await check('what is written between two rules stays in the book when it is not plainly metadata', async () => {
  for (const top of [
    'Nora Lind: the keeper of the bridge\nOld Tom: a boatman',
    'The Winter Boats: A Novel',
    'For my mother: always',
    'for my mother: always',
    'Date: the winter rain began at noon.',
    'Epigraph: nobody remembers the tide',
    'note: this epigraph stays in the book.',
    'Alice: Where are you\nBob: Home',
    'mom: where are you going?\ndad: down to the harbour.',
    'mom: where are you\ndad: home',
    'mom: Call me at 5\ndad: I will.',
    'he: did you lock the gate\nshe: before the rain started',
    'he: A well-known fact.\nshe: Indeed.',
    'he: ready?\nshe: yes',
    'Маша: Где ты была\nИван: Дома, с мамой',
    'маша: где ты была\nиван: дома, с мамой',
    'Zoë: Where are you\nAndré: Here',
    '太郎: 行こう。\n花子: まだ早い。',
    '민수: 오늘 어때\n지영: 좋아',
    'gelesen am: 2024\nbewertung: Ein sehr gutes Buch.',
    '- Flour: 200 g\n- Water: 1 dl',
    '1. Morning: fishing',
    'Old Tom: Nora?\nNora Lind: Yes, Tom.\nOld Tom: Good night —',
    'Tom: Yes.\nNora: No.',
  ]) {
    const all = (await bringIn(`---\n${top}\n---\n\n# Act One\n\nThe rain fell on the town.\n`)).chapters.flatMap((c) => [c.title, ...c.blocks.map((b) => b.text)]).join(' ').replace(/\s+/g, ' ');
    for (const word of top.match(/\p{L}{2,}/gu)) assert.ok(all.includes(word), `${word} of ${JSON.stringify(top)}: ${all}`);
  }
});

await check('lowercase ASCII single-word properties without a known name are not shown', async () => {
  for (const top of ['status: draft\nmood: calm', 'status: draft\nsummary: A tale of the sea.\nrating: 4', 'gelesen: 2024\nbewertung: Ein sehr gutes Buch.']) {
    assert.deepEqual((await bringIn(`---\n${top}\n---\nThe text.\n`)).blocks.map((b) => b.text), ['The text.'], top);
  }
});

await check('a sign after a backslash is a sign, and two far apart are no remark', async () => {
  assert.deepEqual(await words('Type \\==b==, \\%%c%% and \\<!-- d -->.'), ['Type ==b==, %%c%% and <!-- d -->.']);
  assert.deepEqual(await words('The rate %% rose.\n\nIt was cold.\n\nIt fell %% again. And 2 ^100000'), ['The rate %% rose.', 'It was cold.', 'It fell %% again. And 2 ^100000']);
});

await check('a source under the text and its number stay, and so does who speaks between brackets', async () => {
  assert.deepEqual(await words('Said before [1].\n\n[1]: https://example.org "Lind, The Boats"\n\n[Anna]: U.S.\n\n[Ben]: and/or'),
    ['Said before [1].', '[1]: https://example.org "Lind, The Boats"', '[Anna]: U.S.', '[Ben]: and/or']);
});

await check('a picture inside a sentence keeps its words', async () => {
  assert.deepEqual(await words('On ![[map.png|the map of the harbour]] and ![[a.png|300]] here.'), ['On the map of the harbour and here.']);
});

await check('a long file full of signs that never close is read quickly', async () => {
  for (const sign of ['<!-- ', '%% x', '~~a ', ' ==a', '[[a ', '`a ', '[a]: ', '![[a ']) {
    const at = Date.now();
    await words(`x ${sign}`.repeat(30_000));
    assert.ok(Date.now() - at < 5000, `${sign}: ${Date.now() - at} ms`);
  }
});

await fs.rm(root, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
