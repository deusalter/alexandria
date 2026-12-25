#!/usr/bin/env node
// Rarer ways to write down where a private file is. An agent reads, lists and finds the open page without the name of
// that file, and all the rest of it as you wrote it. Made-up notes only.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { streamAgentReply } from '../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { addMemoryEntry, contestMemoryEntry } from '../server/memory/index.mjs';
import { setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import * as store from '../server/memory/store.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 1500)}`); } };

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-rare-names-'));
await ensureArchiveLayout(dir);
const page = async (rel, text) => { const at = path.join(dir, 'memory', 'notes', ...rel.split('/')); await fsp.mkdir(path.dirname(at), { recursive: true }); await fsp.writeFile(at, text); };
for (const file of ['Shut/Zinnia sums (old).xlsx', 'Shut/Teasel, 2025.xlsx', 'Open/Teasel, Alice.xlsx', 'Open/Zinnia list.xlsx', 'Open/Zinnia.txt', 'Shut/Bramble.sql.gz', 'Shut/Thistle.csv.bak', 'Shut/Thistle.v2.docx', 'Shut/Prof.Lee.zip', 'Open/Periwinkle.txt']) await page(file, 'x');
await page('Shut/Seen/Harbour.md', 'You let this folder be read.'); await page('Open/Harbour.md', 'Open.'); for (const file of ['Shut/Sorrel.md', 'Shut/Sorrel leaf.md']) await page(file, 'You let this one be read.');

/** Pages by way: what stands in each, and what an agent gets of it. */
const TITLES = [`'Zinnia list'`, `(about Zinnia)`, `(it's Zinnia)`, `"Zinnia"`];
const ways = {
  space: TITLES.flatMap((title) => ['Zinnia list.xlsx', './Zinnia list.xlsx', '../Shut/Zinnia sums (old).xlsx'].flatMap((to) => [
    [`Kept, see [S2].\n\n[S2]: ${to} ${title}\n`, 'Kept, see [S2].\n\n[S2]: …\n'],
    [`> Kept, see [S2].\n>\n> [S2]: ${to} ${title}`, '> Kept, see [S2].\n>\n> [S2]: …'],
  ])),
  endings: [['Bramble', 'Shut/Bramble.sql.gz'], ['Thistle', 'Shut/Thistle.csv.bak'], ['Thistle', 'Shut/Thistle.v2.docx']].flatMap(([word, at]) => [
    [`Kept [about ${word}](../${at}) and ![${word}](../${at}).`, 'Kept […](…) and ![…](…).'],
    [`Kept [[${at}|about ${word}]] and <a href="../${at}">about ${word}</a>.`, 'Kept [[…]] and <a href="…">…</a>.'],
    [`Kept [about ${word}][a].\n\n[a]: ../${at}`, 'Kept […][a].\n\n[a]: …'],
  ]),
  unwritten: ['Foxglove.xlsx', 'Foxglove.sql.gz', 'Foxglove.md', 'Foxglove'].flatMap((file) => [
    [`Kept [about Foxglove](../${file}) and [[../${file}|about Foxglove]].`, 'Kept […](…) and [[…]].'],
    [`Kept <a href="../${file}">about Foxglove</a>.`, 'Kept <a href="…">…</a>.'],
    [`Kept [about Foxglove].\n\n[about Foxglove]: ../${file} 'Foxglove'`, 'Kept […].\n\n[…]: …'],
    [`---\ncover: ../${file}\n---\nKept.`, '---\ncover: …\n---\nKept.'],
    [`---\ncover: '../${file}'\nall: ['../${file}', '../../Open/Harbour.md']\n---\nKept.`, `---\ncover: '…'\nall: ['…', '../../Open/Harbour.md']\n---\nKept.`],
    [`Kept.\ncover:: '../${file}'\n> up: "../${file}"\nall:: "../${file}", ./../${file}`, `Kept.\ncover:: '…'\n> up: "…"\nall:: "…", …`],
  ]),
  fields: ['../Shut/Bramble.sql.gz', 'Shut/Zinnia sums (old).xlsx', 'Zinnia list.xlsx', 'Shut/Teasel, 2025.xlsx', 'Teasel, Alice.xlsx'].flatMap((at) => [
    [`Kept.\ncover:: "${at}"\n[cover:: "${at}"] and (cover:: "${at}")\nall:: "${at}", "Open/Harbour.md", "${at}"`, 'Kept.\ncover:: "…"\n[cover:: "…"] and (cover:: "…")\nall:: "…", "Open/Harbour.md", "…"'],
    [`Kept.\ncover:: '${at}'\n> up: "${at}"\n\n- up: ${at}\n- ${at}`, `Kept.\ncover:: '…'\n> up: "…"\n\n- up: …\n- …`],
    [`Kept.\ncover:: ${at}\n> **seen**:: ${at}\n> up: ${at}`, 'Kept.\ncover:: …\n> **seen**:: …\n> up: …'],
    [`- [ ] Kept [cover:: ${at}] and (seen::${at}) today\n1. all:: ${at}, Open/Harbour.md`, '- [ ] Kept [cover:: …] and (seen::…) today\n1. all:: …, Open/Harbour.md'],
  ]),
};
/** Where a list of pages shows how each begins, it breaks off within the name. */
const begun = 'a '.repeat(60), cut = ['cover:: Zinnia list.xlsx', '(cover:: Zinnia list.xlsx)', '> cover: Zinnia list.xlsx', '- up: "Zinnia list.xlsx"', 'cover:: "Zinnia list.xlsx"'];
/** What is open, or only looks like it, stays as it is. */
const open = {
  Open: ['Kept [the harbour](../Shut/Seen/Harbour.md) and [ours](Harbour.md).', `Kept.\n\n[a]: Harbour.md 'the harbour (old)'`, '[ME]: Zinnia list and more (old)', 'He said "[ME]: Zinnia.txt" loudly.', 'She wrote [ME]: Zinnia "and" left.', 'Kept [[Prof]] and [about v2](Harbour.md).', 'See <a href="Harbour.md">ours</a> cover: Zinnia.txt', 'up:: Open/Harbour.md\nsaid:: he kept Zinnia.txt there\nstd::vector [mood:: calm, and (still)] (site:: https://example.org/Shut/x.png)', '["Zinnia", he said], and "[ME]: Zinnia" too.', 'said:: "he kept Zinnia.txt", and more, or less\n[mood:: "calm, and still"]\nup:: "Open/Harbour.md", Harbour.md', `Home/Shut/Play, and ${begun}: a - b`],
  'Shut/Seen': [`---\ncover: '../Sorrel.md'\nall: ['../Sorrel.md', '../../Open/Harbour.md']\nsays: 'It''s ../ up'\n---\nBody text.`, `Kept.\ncover:: '../Sorrel.md'\n> up: '../Sorrel.md'\nall:: "../Sorrel.md", "../Sorrel leaf.md"`,'Kept [[Sorrel]] and [[Sorrel leaf|the leaf]].', 'Kept [Foxglove](Foxglove.xlsx), [out](../../Open/Foxglove.xlsx) and [far](../../../Foxglove.xlsx).', '---\nup: ../../Open/Foxglove.png\n---\nKept .. and ../ too.'],
};
const pages = { space: [], endings: [], unwritten: [], fields: [] };
for (const [way, all] of Object.entries(ways)) for (const [i, [text, sent]] of all.entries()) { const rel = `${way === 'unwritten' ? 'Shut/Seen' : 'Open'}/${way}-${i}.md`; await page(rel, text); pages[way].push([rel, sent]); }
const stays = [];
for (const [folder, all] of Object.entries(open)) for (const [i, text] of all.entries()) { const rel = `${folder}/stays-${i}.md`; await page(rel, text); stays.push([rel, text]); }
for (const [i, text] of cut.entries()) await page(`Open/cut-${i}.md`, `${begun}\n${text}\n\nMore text.`);
const labels = [['My thoughts on [[../Shut/Bramble.sql.gz|the old backup]]', 'My thoughts on [[…|the old backup]]'], ['Notes on [Harbour](../../Open/Harbour.md) and [Bramble](../../Shut/Bramble.sql.gz)', 'Notes on [Harbour](../../Open/Harbour.md) and […](…)'], ['Home/Shut/Play', 'Home/Shut/Play'], ['Shut/Zinnia sums (old)', '…'], ['../Foxglove.xlsx', '…'], ['v1.25', 'v1.25']];
await page('Shut/Seen/labels.canvas', JSON.stringify({ nodes: labels.map(([label], i) => ({ id: `g${i}`, type: 'group', label, ...(i ? {} : { background: '../Foxglove.png' }) })), edges: [] }));
await page('Shut/Seen/board.canvas', JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'Kept [about Foxglove](../Foxglove.xlsx)' }, { id: 'b', type: 'link', url: '../Foxglove.xlsx' }, { id: 'c', type: 'group', label: 'Shut/Zinnia sums (old).xlsx' }, { id: 'd', type: 'group', label: 'Sorrel and Zinnia' }], edges: [] }));
await page('Open/broken.canvas', `{"nodes":[{"id":"a","type":"text","text":${JSON.stringify('Kept, see [Periwinkle].\n\n[Periwinkle]: Periwinkle.txt')}}],"edges":[`);

await setExclusion(dir, 'note-folder:Shut', true); for (const ref of ['note-folder:Shut/Seen', 'note:Shut/Sorrel.md', 'note:Shut/Sorrel leaf.md']) await setAllowance(dir, ref, true);
for (const file of ['Zinnia list.xlsx', 'Zinnia.txt', 'Periwinkle.txt', 'Teasel, Alice.xlsx']) await setExclusion(dir, `note:Open/${file}`, true);

const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
const call = async (name, args) => (await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result.content[0].text;
/** A page as an agent reads it. */
const read = async (rel) => (await call('read_passage', { ref: `note:${rel}` })).replace(/^<[^>]*>\n|(?:\n\nLinks: note:[^\n]*)?\n<\/archive-material>$/g, '').trim();
const wrongIn = async (some) => { const wrong = []; for (const [rel, sent] of some) { const got = await read(rel); if (got !== sent.trim()) wrong.push(`${JSON.stringify(got)} for ${JSON.stringify(sent)}`); } return wrong; };
const sameAsNowhere = async (word) => assert.equal((await call('search_archive', { query: word })).replaceAll(word, '…'), (await call('search_archive', { query: 'zqnowhere' })).replaceAll('zqnowhere', '…'), `"${word}" finds something`);

try {
  await check('an address with a plain space in it, and a title in single quotation marks or in brackets', async () => {
    assert.deepEqual(await wrongIn(pages.space), []);
  });
  await check('a file with two endings', async () => {
    assert.deepEqual(await wrongIn(pages.endings), []);
    for (const word of ['bramble', 'thistle']) await sameAsNowhere(word);
  });
  await check('an address on the last line of your reply to what an agent remembers, and of a canvas that is broken', async () => {
    const reply = 'Kept, see [Periwinkle].\n\n[Periwinkle]: Periwinkle.txt', sent = 'Kept, see […].\n\n[…]: …';
    for (const [about, claim] of [['work', 'The list is told twice.'], ['person', 'You keep a list.']]) await contestMemoryEntry(dir, (await addMemoryEntry(dir, 'claude', { kind: 'understanding', claim, about })).id, { text: reply });
    const own = JSON.parse(await call('list_own_memory', {})), told = JSON.stringify(own);
    assert.ok(!/periwinkle/i.test(told) && told.includes(JSON.stringify(sent).slice(1, -1)) && told.includes('told twice'), told);
    if (store.goesToAgents) assert.ok(!told.includes('You keep a list.'), 'what is kept about the person comes along: ' + told);
    // In the app the same reply stands in the prompt, in quotation marks.
    let prompt = '';
    await streamAgentReply({ agent: 'claude', prompt: `- You keep a list. | Reader replied: "${reply}"\n\nWhat now?`, archiveDir: dir, runner: async (asked) => { prompt = asked.prompt; return 'Read.'; } });
    assert.ok(!/periwinkle/i.test(prompt) && prompt.includes(sent), prompt);
    assert.match(await read('Open/broken.canvas'), /Kept, see \[…\]\.\\n\\n\[…\]: …/);
    await sameAsNowhere('periwinkle');
  });
  await check('a file that is not written yet, from an open folder in a closed one', async () => {
    assert.deepEqual(await wrongIn(pages.unwritten), []);
    const { nodes } = JSON.parse(await read('Shut/Seen/board.canvas'));
    assert.deepEqual([nodes[0].text, nodes[1].url], ['Kept […](…)', '…']);
    assert.ok(!/foxglove/i.test((await call('list_notes', { folder: 'Shut/Seen' })).replace(/Kept \[Foxglove\]\(Foxglove\.xlsx\), \[out\]\(\.\.\/\.\.\/Open\/Foxglove\.xlsx\) and \[far\]\([./]*Foxglove\.xlsx\)|up: \.\.\/\.\.\/Open\/Foxglove\.png/g, '')), 'the list names it');
  });
  await check('a field of Dataview, a property in a quotation, and the label of a group on a canvas', async () => {
    assert.deepEqual(await wrongIn(pages.fields), []);
    assert.deepEqual(JSON.parse(await read('Shut/Seen/board.canvas')).nodes.slice(2).map((node) => node.label), ['…', 'Sorrel and Zinnia']);
    const { nodes } = JSON.parse(await read('Shut/Seen/labels.canvas'));
    assert.deepEqual([nodes.map((node) => node.label), nodes[0].background], [labels.map(([, sent]) => sent), undefined]);
    for (const word of ['teasel', 'alice', '2025']) await sameAsNowhere(word);
  });
  await check('how a page begins, in a list of them, where that breaks off within the name', async () => {
    const some = (await call('list_notes', { folder: 'Open' })).split('\n').filter((line) => line.includes(begun.trim()) && !line.includes('Home/'));
    assert.equal(some.length, cut.length);
    assert.deepEqual(some.filter((line) => /zinnia/i.test(line) || !line.includes('…')), []);
  });
  await check('all else stays as you wrote it', async () => {
    assert.deepEqual(await wrongIn(stays), []);
  });
} finally {
  closeAllNoteIndexes();
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
