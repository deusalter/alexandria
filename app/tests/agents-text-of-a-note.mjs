#!/usr/bin/env node
// What an agent is given of a note, a chapter or a day is its text: comments, <!-- … --> and %%…%%, stay in the file. A made-up
// archive; every comment in it holds a word of its own (zq…), and none of them may come back from a tool.
import { AsyncLocalStorage } from 'node:async_hooks';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { draftAsBook } from '../server/agents/draft-near.mjs';
import { parseDraftParagraph } from '../server/connections/while-writing.mjs';
import { patchManuscript } from '../server/manuscripts/draft.mjs';
import { guarded, piecesOf } from '../server/manuscripts/suggestions.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { listAllowedLinkedNotes, readAllowedLinkedNote } from '../server/memory/linked-notes.mjs';
import { closeAllNoteIndexes, ensureNoteIndexReady } from '../server/notes/index-db.mjs';
import { changeIn } from '../server/team/hand.mjs';
import { asGiven, pointedAt, pointedAtNow, withoutNotes } from '../server/memory/as-given.mjs';
import { buildArchivePromptContext } from '../server/vocab/archive-index.mjs';
import { createAnnotation, createManuscript, createMemoryEntry, saveManuscriptChapter } from '../server/writes.mjs';
import { apart, blank, closed, given, HELD, NOTES, placeOfWords, placesOf, struck } from '../ui/desk/withheld.js';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}: ${String(err?.message || err).slice(0, 1500)}`); } };

// ---- the text itself ----
await check('comments go, in both ways of writing them, on one line, over several, and to the end where one is not closed', () => {
  for (const [text, want] of [
    ['One <!-- a --> two', 'One  two'], ['One %%a%% two', 'One  two'], ['One\n%%\na\n\nb\n%%\ntwo', 'One\n\ntwo'], ['One %% a', 'One '], ['One <!-- a', 'One '],
    ['One %%<!-- a%% two', 'One  two'], ['One <!-- %% --> two %%a%%', 'One  two '], ['One %%%a%%% two', 'One  two'], ['100% sure, 5 % of it', '100% sure, 5 % of it'],
    ['One %<!-- x -->% a', 'One '], ['One <!%% x %%-- a --> two', 'One  two'], ['One %%a%%\r\ntwo', 'One \r\ntwo'], ['', ''], [undefined, ''],
  ]) assert.equal(given(text), want, JSON.stringify(text));
});

await check('%% between backticks on one line, and in a closed fence at the left edge, is text', () => {
  for (const text of ['Write `%%x%%` so.', 'Write ``a ` %%x%%`` so.', '```\n%% x\n```\nafter', '```mermaid\r\n%% x\r\n```\r\nafter', '~~~\n%% x\n~~~~\nafter', '````\n```\n%% x\n````\nafter'])
    assert.equal(given(text), text);
  assert.equal(given('Write `%%x%%` so %%a%%.'), 'Write `%%x%%` so .');
  assert.equal(given('```\n%% x\n```\n%%a%% after'), '```\n%% x\n```\n after');
});

await check('where it is not plain that it is code, it counts as a comment', () => {
  for (const text of [
    'one ` two %%zq%% three', '`a\nb` %%zq%% `c\nd`', '\\`%%zq%%\\`', '%%a`%% b` %%zq%% `c`', '```\n%%zq', '> ```\n> x\n> ```\n```\na\n```\n%%zq%%\n```\n',
    '- ```\n  x\n  ```\n\n```\n%%zq%%\n```', '%%\n```\n%%\n%%zq%%\n```\n', '```\n<!-- a\n```\n--> %%zq%%\n```\nx\n```', 'a\u2028```\n%%zq%%\n```', '    ```\n%%zq%%\n    ```', '`<!-- zq -->`', '```\n<!-- zq -->\n```', '`a <!-- ` --> %%zq%% `b`',
  ]) assert.ok(!given(text).includes('zq'), `${JSON.stringify(text)} → ${JSON.stringify(given(text))}`);
});

/** As it was with one expression, before there was %%. */
const NOTE = '<!--[\\s\\S]*?(?:-->|(?![\\s\\S]))', LINE = `(?:${NOTE}|[^\\n])*`;
const was = new RegExp(`${NOTE}|^\\[\\^[^\\]\\s]+\\]:${LINE}(?:\\n(?:[ \\t]*\\n)*[ \\t]+(?=\\S)${LINE})*`, 'gm');
await check('without %% everything is struck as before, footnotes too, and every other sign keeps its place', () => {
  const bits = ['<!--', '-->', '`', '```', '\n', '\n\n', '[^1]:', '[^1]', ' ', '  ', 'a', 'b c', '%', '~~~', '> ', '- ', '\\'];
  let seed = 7; const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 20_000; i += 1) {
    const text = Array.from({ length: 2 + next(14) }, () => bits[next(bits.length)]).join(''); if (text.includes('%%')) continue;
    assert.equal(struck(text), text.replace(was, (m) => '\0'.repeat(m.length)), JSON.stringify(text));
    assert.equal(struck(text, NOTES), text.replace(new RegExp(NOTE, 'g'), (m) => '\0'.repeat(m.length)), JSON.stringify(text));
  }
  for (let i = 0; i < 20_000; i += 1) {
    const text = Array.from({ length: 2 + next(14) }, () => [...bits, '%%', '%%'][next(bits.length + 2)]).join('');
    const out = struck(text), clear = blank(text); assert.equal(out.length, text.length); assert.equal(clear.length, text.length); assert.equal(given(given(text)), given(text), JSON.stringify(text));
    for (const [a, b] of placesOf(text, HELD)) assert.match(out.slice(a, b), /^\0+$/);
    assert.equal(clear.split('\n').length, text.split('\n').length);
  }
});

await check('a long text takes no time', () => {
  const at = Date.now(), long = 'A paragraph with `%%code%%` in it, %%a%% and <!-- b --> and `so on`.\n\n'.repeat(6000);
  assert.ok(!given(long).includes('%%a%%')); given('`'.repeat(2000) + ' %% '.repeat(20_000)); given('```\n'.repeat(20_001) + '%%'); given('` %%a%%\n'.repeat(20_000));
  assert.ok(Date.now() - at < 5000, `${Date.now() - at} ms`);
});

await check('the page and the server read a chapter alike: paragraphs keep their places, and words are found where they stand', () => {
  assert.deepEqual(apart(['One', '%% two', 'three %% four', 'five']), ['One', '', 'four', 'five']);
  const text = 'The lamp %%dim%% burns all night.', at = placeOfWords(text, 'The lamp burns'); assert.equal(text.slice(at.start, at.end), 'The lamp %%dim%% burns');
  assert.equal(parseDraftParagraph('The lamp %%zq%% burns, `%%x%%` too.').clean?.includes('zq') || false, false);
});

await check('a change to a chapter does not reach into a comment', () => {
  const text = 'The lamp %%dim%% burns.\n\n%%\nlater\n%%\n\nAll night.', held = guarded(text);
  for (const [a, b] of placesOf(text)) assert.ok(held.some(([x, y]) => x <= a && y >= b), text.slice(a, b));
  assert.deepEqual(placesOf(text).map(([a, b]) => text.slice(a, b)), ['%%dim%%', '%%\nlater\n%%']);
  assert.deepEqual(piecesOf('%% only this %%'), []);
});

await check('a change to a note does not reach into a comment, and brings none', () => {
  const text = '---\nborn: here\n---\nThe lamp %%dim light%% burns.\n\n%%\nlater on\n%%\n\nAll night.\n', is = (words, instead) => changeIn(text, { words, instead }, { note: true }).problem;
  assert.deepEqual([is('dim light', 'light'), is('later on', 'now'), is('All night.', 'All night. %%why%%'), is('All night.', 'All night. <!-- why -->'), is('born: here', 'born: there')], ['held', 'held', 'held', 'held', 'held']);
  assert.equal(is('All night.', 'All day.'), undefined); assert.equal(changeIn('All night.', { words: 'All night.', instead: 'All night. %%why%%' }).problem, 'held');
});

await check('words you point at are given as the rest: in a book as they are printed', () => {
  assert.equal(pointedAt({ ref: 'ms-a/01', quote: 'The %%a%% lamp' }).quote, 'The  lamp'); assert.equal(pointedAt({ ref: 't-a:1', quote: 'The %%a%% lamp' }).quote, 'The %%a%% lamp'); assert.equal(pointedAt({ refs: ['w-a'], quote: '%%a%%' }).quote, '%%a%%'); assert.equal(pointedAt(null), null);
  assert.deepEqual(asGiven({ memories: [{ title: 'A %%b%%', text: ['One %%', 'two', '%% three'] }] }).memories[0].text, ['One  three']);
});

// ---- the tools ----
const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-text-of-a-note-')));
const put = (rel, data) => { const at = path.join(dir, rel); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof data === 'string' ? data : JSON.stringify(data)); };
const WORDS = [], word = (s) => { WORDS.push(`zq${s}`); return `zq${s}`; };
const both = (s) => `<!-- ${word(`${s}html`)} --> %%${word(`${s}line`)}%%`;
await ensureArchiveLayout(dir);
put('books/w-open/meta.json', { id: 'w-open', title: 'The Open Book', author: 'Ann Reader', year: 1900, note: `Read twice. ${both('work')}`, anchorTexts: ['t-open-1'], textIds: ['t-open-1'] });
put('books/w-open/text/001.json', { id: 't-open-1', workId: 'w-open', n: 1, title: 'First', blocks: [{ id: 't-open-1:1', n: 1, kind: 'p', text: 'The lantern stood %% in the window <!-- as printed -->.' }], footnotes: [] });
const { annotation } = await createAnnotation(dir, { workId: 'w-open', textId: 't-open-1', block: '1', quote: 'lantern stood', note: `A lantern in the margin. ${both('margin')}`, kind: 'note' });
const N = 'memory/notes/';
put(`${N}Lamp.md`, `---\ntags: [light]\n---\nA lantern of mine. ${both('note')} See [[Shore]] and \`%%this%%\`.\n\n%%\n${word('several')} #${word('tag')} [[Hill]]\n\nand ${word('more')}\n%%\n\nIt burns. <!-- ${word('open')} [[Hill]]\n`);
put(`${N}First.md`, `%%${word('first')} lantern%%\nThe second line.\n`);
put(`${N}Named.md`, `---\ntitle: "A name %%${word('name')}%%"\n---\nWords of it.\n`);
put(`${N}Shore.md`, 'The shore.\n'); put(`${N}Hill.md`, 'The hill.\n');
put(`${N}Defined.md`, `See [the page][p].\n\n%%\n[p]: Hill.md\n%%\n`);
put(`${N}Plain.txt`, `A lantern in a file. ${both('txt')}\n`);
put(`${N}Board.canvas`, { nodes: [{ id: 'a', type: 'text', text: `A lantern card. ${both('card')} %%${word('cardend')}` }, { id: 'b', type: 'text', text: 'The next card.' }, { id: 'c', type: 'group', label: `A group ${both('group')}` }], edges: [{ id: 'e', fromNode: 'a', toNode: 'b', label: `goes on ${both('edge')}` }] });
put(`${N}Written.canvas`, `{"nodes":[{"id":"a","type":"text","text":"A lantern written so. \\u0025\\u0025${word('escapedline')}\\u0025\\u0025 \\u003c!-- ${word('escapedhtml')} --\\u003e"}],"edges":[]}`);
put(`${N}Sums.csv`, 'lantern,%%,3\n');
put(`${N}Sketch.md`, `---\nexcalidraw-plugin: parsed\n---\nMine before it.\n%%\n${word('drawing')} [[Hill]]\n%%\nAnd after.\n\n%%\n# Excalidraw Data\n\n## Text Elements\nA lantern drawn ^abcdef12\n\n%%\n## Drawing\n\`\`\`json\n{"type":"excalidraw","elements":[]}\n\`\`\`\n%%\n`);
const { manuscript } = await createManuscript(dir, { title: 'Draft', kind: 'essay', premise: `About light. ${both('premise')}` }); // its id is made of its first title
await patchManuscript(dir, manuscript.id, { title: `Draft ${both('title')}` });
await saveManuscriptChapter(dir, manuscript.id, 1, { title: `Begin ${both('chaptertitle')}`, text: `The lantern of the chapter. ${both('chapter')}\n\n%% ${word('two')}\n\n${word('paragraphs')} %%\n\nThe end.` });
await createMemoryEntry(dir, { title: 'Open day', body: `A lantern day. ${both('day')}\n\n%% ${word('dayone')}\n\n${word('daytwo')} %%\n\nEvening.`, date: '2026-03-01' });
const files = () => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && /[\\/](?:notes|manuscripts|memory)(?:[\\/]|$)/.test(f.parentPath) && !/index|\.sqlite|cache/.test(f.parentPath + f.name)).map((f) => [path.join(f.parentPath, f.name), fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')]));
const before = files();

const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
const ask = async (name, args) => {
  const { content } = (await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result, text = content.map((c) => c.text).join('\n');
  const asked = JSON.stringify(args), out = WORDS.filter((w) => text.includes(w) && !asked.includes(w)); assert.deepEqual(out, [], `${name} ${asked}: ${text}`);
  return text;
};
const NOTHING = { search_archive: 'No matching non-excluded passages found.' };
try {
  await check('reading gives the text of each', async () => {
    const lamp = await ask('read_passage', { ref: 'note:Lamp.md' });
    for (const s of ['A lantern of mine.', '`%%this%%`', 'It burns.', 'Links: note:Shore.md']) assert.ok(lamp.includes(s), `${s}: ${lamp}`);
    assert.ok(!lamp.includes('Hill') && !lamp.includes('<!--'), lamp);
    for (const [ref, want] of [['note:First.md', 'The second line.'], ['note:Named.md', 'title="A name'], ['note:Defined.md', 'See [the page][p].'], ['note:Plain.txt', 'A lantern in a file.'], ['note:Sums.csv', 'lantern,%%,3'], ['note:Board.canvas', 'The next card.'], ['note:Board.canvas', 'goes on'], ['note:Written.canvas', 'A lantern written so.'],
      ['note:Sketch.md', 'And after.'], ['note:Sketch.md', 'A lantern drawn'], [manuscript.id, 'About light.'], [`${manuscript.id}/01`, 'The end.'], ['h-2026-03-01', 'Evening.'], [annotation.id, 'A lantern in the margin.'], ['w-open', 'Read twice.'], ['t-open-1:1', 'stood %% in the window <!-- as printed -->']])
      { const text = await ask('read_passage', { ref }); assert.ok(text.includes(want), `${ref}, "${want}": ${text}`); }
    await ask('read_passage', { refs: ['note:Lamp.md', 'note:First.md', 'h-2026-03-01', `${manuscript.id}/01`] });
  });
  await check('a note is not said to lead somewhere, or to be led to, by a comment', async () => {
    assert.ok(!(await ask('read_passage', { ref: 'note:Hill.md' })).includes('Linked from'));
    assert.ok((await ask('read_passage', { ref: 'note:Shore.md' })).includes('Linked from: note:Lamp.md'));
    assert.ok(!(await ask('read_passage', { ref: 'note:Defined.md' })).includes('Links:'));
    assert.ok(!(await ask('read_passage', { ref: 'note:Sketch.md' })).includes('Hill'));
  });
  await check('lists show the text, and count its words only', async () => {
    const list = await ask('list_notes', { limit: 100 }); for (const s of ['The second line.', 'A lantern in the margin.', 'Tags: light', 'A name']) assert.ok(list.includes(s), `${s}: ${list}`);
    const { notes } = await listAllowedLinkedNotes(dir, { items: [] }, null, {}); assert.ok(!WORDS.some((w) => JSON.stringify(notes).includes(w)));
    assert.equal(notes.find((n) => n.path === 'First.md').words, 3);
    const { note } = await readAllowedLinkedNote(dir, 'Lamp.md', { items: [] }, null); assert.deepEqual(note.tags, ['light']); assert.deepEqual(note.outgoingLinks.map((l) => l.target), ['Shore.md']);
  });
  await check('a word that stands only in a comment answers as one that is nowhere', async () => {
    const at = async (query, w) => (await ask('search_archive', { query, limit: 25 })).replaceAll(w, '…');
    assert.ok((await at('zqnowhere', 'zqnowhere')).includes(NOTHING.search_archive));
    const beside = await at('lantern zqnowhere', 'zqnowhere');
    for (const w of WORDS) {
      assert.equal(await at(w, w), await at('zqnowhere', 'zqnowhere'), w);
      assert.equal(await at(`lantern ${w}`, w), beside, `beside a word that is there: ${w}`);
    }
    // What is only found beside a comment is found for its own words, not for those in it.
    for (const s of ['of mine', 'chapter', 'day', 'margin', 'card', 'in a file', 'drawn']) assert.ok(beside.includes(s), `${s}: ${beside}`);
    assert.ok(!beside.includes('note:First.md'), 'the lantern there stands in the comment');
  });
  await check('what is written down as sent holds what was sent', () => { const sent = fs.readFileSync(path.join(dir, 'privacy', 'outbound.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.stringify(JSON.parse(l).items)).join('\n'); assert.deepEqual(WORDS.filter((w) => sent.includes(w)), []); });
  await check('what goes along with a question gives the same', async () => {
    const text = await buildArchivePromptContext(dir, { place: 'reader' }); assert.ok(text.includes('A lantern in the margin.') && text.includes('A lantern day.'), text); assert.deepEqual(WORDS.filter((w) => text.includes(w)), [], text);
    const book = await draftAsBook(dir, manuscript.id); assert.deepEqual(book.texts[0].blocks.map((b) => [b.id.split(':').at(-1), b.text]), [['1', 'The lantern of the chapter.'], ['4', 'The end.']]);
  });
  await check('a comment that is still in a prompt or an answer goes, and what a book prints or you type stays', async () => {
    const note = both('note'), typed = `What of ${note}?`; assert.equal(await withoutNotes(dir, `One ${note} two`), 'One   two'); assert.equal(await withoutNotes(dir, JSON.stringify({ a: `One %%\nzqtwo` })), JSON.stringify({ a: 'One %%\nzqtwo' }));
    const book = 'The lantern stood %% in the window <!-- as printed -->.'; assert.equal(await withoutNotes(dir, book), book); assert.equal(await withoutNotes(dir, `${note} ${typed}`, { typed }), `  ${typed}`);
  });
  await check('words chosen across a link are known again, also when they stand in a comment since', async () => {
    const lines = ['The lamp by [the old pier](https://example.org/a_(b)) burns late.', 'The lamp by [[Shore|the old pier]] burns late.', 'The lamp by [the old pier][p] burns[^1] late.', 'The *lamp* by ![the old pier](pier.png "The pier") burns late.'], quote = 'The lamp by the old pier burns late.', anchor = { ref: 'note:Pier.md', quote };
    for (const line of lines) for (const [file, want] of [[line, quote], [`%%${line}%%`, ''], [`<!-- ${line} -->`, ''], ['Other words.', quote]]) { put(`${N}Pier.md`, `Before it.\n\n${file}\n`); assert.equal((await pointedAtNow(dir, anchor)).quote, want, file); }
    const at = Date.now(); put(`${N}Pier.md`, `${'[a]('.repeat(20_000)}\n${'[['.repeat(20_000)}\n${'[a(b)](('.repeat(10_000)}`); await pointedAtNow(dir, anchor); assert.ok(Date.now() - at < 3000, `${Date.now() - at} ms`); fs.rmSync(path.join(dir, N, 'Pier.md'));
  });
  await check('what is new is named by its title as it is given; what is there keeps its name', async () => {
    const { manuscript: m } = await createManuscript(dir, { title: 'New <!-- zqid --> draft %%zqid%%', kind: 'essay' }); assert.equal(m.id, 'ms-new-draft'); assert.ok(m.title.includes('zqid'), 'your title is kept as you wrote it');
    assert.equal((await createManuscript(dir, { title: '%%zqid%%', kind: 'essay' })).manuscript.id, 'ms-manuscript');
    const day = await createMemoryEntry(dir, { title: 'Second %%zqid%% day', body: 'It rained.', date: '2026-03-01' }); assert.ok(!JSON.stringify({ ...(day.memory || day.entry || day), title: '' }).includes('zqid'), JSON.stringify(day));
  });
  await check('a note that many others lead to is read at once', async () => {
    for (let i = 0; i < 1200; i += 1) put(`${N}Many/N${i}.md`, `Of day ${i}. <!-- a -->\n\n${i % 2 ? 'See [[Hub]].' : '%% [[Hub]] %%'}\n`); put(`${N}Hub.md`, 'The hub.\n');
    await ensureNoteIndexReady(dir, { force: true }); const look = new AsyncLocalStorage(); // the index, which goes on beside it, reads for itself
    const { readFile } = fs.promises, read = []; fs.promises.readFile = (...a) => { if (look.getStore()) read.push(path.relative(dir, String(a[0]))); return readFile.apply(fs.promises, a); };
    try { const { note } = await look.run(true, () => readAllowedLinkedNote(dir, 'Hub.md', { items: [] }, null)); assert.equal(note.backlinks.length, 600); assert.ok(read.length, 'nothing was counted'); } finally { fs.promises.readFile = readFile; } assert.ok(read.length < 50, `${read.length} files read: ${read.slice(0, 5).join(', ')}; ${new Set(read).size} different`);
    fs.rmSync(path.join(dir, N, 'Many'), { recursive: true, force: true }); fs.rmSync(path.join(dir, N, 'Hub.md'));
  });
  await check('the files are as they were', () => { const now = files(); for (const [f, text] of Object.entries(before)) assert.equal(now[f], text, f); assert.ok(Object.values(before).some((t) => t.includes('zqseveral'))); });
} finally {
  await mcp.close?.(); closeAllNoteIndexes();
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the index is let go of a moment later */ }
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
