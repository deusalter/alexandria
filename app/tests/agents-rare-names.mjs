#!/usr/bin/env node
// Rarer ways to write down where a private file is. An agent reads, lists and finds the open page without the name of
// that file, and all the rest of it as you wrote it, whatever stands around the name. Made-up notes only.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { streamAgentReply } from '../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { closedNames, hideClosedNames, withoutNames } from '../server/memory/closed-names.mjs';
import { addMemoryEntry, contestMemoryEntry } from '../server/memory/index.mjs';
import { setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import * as store from '../server/memory/store.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 1500)}`); } };

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-rare-names-'));
await ensureArchiveLayout(dir);
const page = async (rel, text) => { const at = path.join(dir, 'memory', 'notes', ...rel.split('/')); await fsp.mkdir(path.dirname(at), { recursive: true }); await fsp.writeFile(at, text); };
for (const file of ['Shut/Zinnia sums (old).xlsx', 'Shut/Teasel, 2025.xlsx', 'Open/Teasel, Alice.xlsx', 'Open/Zinnia list.xlsx', 'Open/Zinnia.txt', 'Shut/Bramble.sql.gz', 'Shut/Thistle.csv.bak', 'Shut/Thistle.v2.docx', 'Shut/Prof.Lee.zip', 'Open/Periwinkle.txt',
  'Shut/Quillwort [old].xlsx', "Shut/Deep/Quillwort's list, (new) & co.7z", 'Shut/Deep/Quillwort Ébène.md', 'Open/Quillwort 2025.rc1', 'Open/Harbour, late [1].xlsx', 'Open/Harbour & co (new).7z', 'Shut/list.xlsx', 'Open/Harbour list.xlsx', 'Shut/Config.json', 'Shut/_draft.md', 'Open/shut_draft.md', 'Shut/Nettle.md']) await page(file, 'x');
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
  // Not written yet, and the end of its name is that of an open page: "Plans and Harbour.md" may be one page.
  ending: ['Shut/secret harbour.md', 'Shut/Next year harbour.md', 'Shut/Plans and Harbour.md'].flatMap((at) => [
    [`---\ncover: ${at}\nall: ["${at}", Open/Harbour.md, '${at}']\nurl: ['https://example.org','Shut/Unwritten']\n---\nKept.`, `---\ncover: …\nall: ["…", Open/Harbour.md, '…']\nurl: ['https://example.org','…']\n---\nKept.`],
    [`See "${at}" and ${at}.\ncover:: ${at}\ncover:: "${at}"\n- ${at}`, 'See "…" and ….\ncover:: …\ncover:: "…"\n- …'],
    [`\`\`\`dataview\nLIST FROM "Shut" OR "Shut/Seen"\nWHERE file.path = "${at}"\n\`\`\``, '```dataview\nLIST FROM "…" OR "Shut/Seen"\nWHERE file.path = "…"\n```'],
  ]),
};
/** Where a list of pages shows how each begins, it breaks off within the name. */
const begun = 'a '.repeat(60), cut = ['cover:: Zinnia list.xlsx', '(cover:: Zinnia list.xlsx)', '> cover: Zinnia list.xlsx', '- up: "Zinnia list.xlsx"', 'cover:: "Zinnia list.xlsx"'];
/** What is open, or only looks like it, stays as it is. */
const open = {
  Open: ['Kept [the harbour](../Shut/Seen/Harbour.md) and [ours](Harbour.md).', `Kept.\n\n[a]: Harbour.md 'the harbour (old)'`, '[ME]: Zinnia list and more (old)', 'She wrote [ME]: Zinnia "and" left.', 'Kept [[Prof]] and [about v2](Harbour.md).', 'up:: Open/Harbour.md\nsaid:: he kept Zinnia there\nstd::vector [mood:: calm, and (still)] (site:: https://example.org/Shut/x.png)', '["Zinnia", he said], and "[ME]: Zinnia" too.', 'said:: "he kept Zinnia", and more, or less\n[mood:: "calm, and still"]\nup:: "Open/Harbour.md", Harbour.md', `Home/Shut/Play, and ${begun}: a - b`,
    'On 2024/01/02 and/or later, v1.25 of it.\nZinnia. Sums (old), and Zinnia... See https://example.org/Shut/Zinnia.txt?a=Zinnia.txt or Harbour list.xlsx.', '[ME]: https://example.org/Zinnia.txt "Zinnia"\nZinnia.txtual and notZinnia.txt are other words.',
    // In a private folder one that you let be read, by its name and for a page in it that is not written yet.
    '---\nfolder: Shut/Seen\nfile: Shut/Seen/New.md\nall: [Shut/Seen/New page.md, Open/Harbour.md]\nsays: Shut/open doors in Open/Harbour.md\n---\nfiles: [Shut/Seen/New.md]\n```dataview\nLIST FROM "Shut/Seen"\nWHERE file.path = "Shut/Seen/New.md"\n```\n```base\nfilters: file.inFolder("Shut/Seen")\n```\n```query\npath:"Shut/Seen/New.md"\npath:Shut/Seen tag:#new\n```',
    // An address in the web as HTML has it.
    '<a href="https://example.org/a?v=1&amp;file=config.json">Config</a> and [Config](https://example.org/a?v=1&#38;file=config.json)\nSee https://example.org/a?a=1&amp;ref=Shut/page.html or https://example.org/Mercury_(planet)/config.json, and shut_draft.md.'],
  'Shut/Seen': [`---\ncover: '../Sorrel.md'\nall: ['../Sorrel.md', '../../Open/Harbour.md']\nsays: 'It''s ../ up'\n---\nBody text.`, `Kept.\ncover:: '../Sorrel.md'\n> up: '../Sorrel.md'\nall:: "../Sorrel.md", "../Sorrel leaf.md"`,'Kept [[Sorrel]] and [[Sorrel leaf|the leaf]].', 'Kept [Foxglove](Foxglove.xlsx), [out](../../Open/Foxglove.xlsx) and [far](../../../Foxglove.xlsx).', '---\nup: ../../Open/Foxglove.png\n---\nKept .. and ../ too.'],
};
const pages = { space: [], endings: [], unwritten: [], fields: [], ending: [] };
for (const [way, all] of Object.entries(ways)) for (const [i, [text, sent]] of all.entries()) { const rel = `${way === 'unwritten' ? 'Shut/Seen' : 'Open'}/${way}-${i}.md`; await page(rel, text); pages[way].push([rel, sent]); }
const stays = [];
for (const [folder, all] of Object.entries(open)) for (const [i, text] of all.entries()) { const rel = `${folder}/stays-${i}.md`; await page(rel, text); stays.push([rel, text]); }
for (const [i, text] of cut.entries()) await page(`Open/cut-${i}.md`, `${begun}\n${text}\n\nMore text.`);
/** Every way to write down a file that a review has found, and more that are like them. */
const encoded = (at) => encodeURI(at).replace(/[()&'[\]]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
const notations = [
  (at) => `Kept [here](${at}) so.`, (at) => `Kept ![here](<${at}>) so.`, (at) => `Kept [here](${encoded(at)} "one") so.`, (at) => `Kept [[${at}]] so.`, (at) => `Kept ![[${at}|here]] so.`, (at) => `[[${at}#Rows]]`,
  (at) => `Kept [here].\n\n[here]: ${at}`, (at) => `[here]: ${at} 'one'`, (at) => `[here]: <${at}> (one)`, (at) => `[here]: ${at} and more`, (at) => `<img src=${at} alt=one>`, (at) => `He said "[ME]: ${at}" loudly.`, (at) => `note: "Compare [here]: ${at}"`,
  (at) => `<a href="${at}">here</a>`, (at) => `<img alt=here src='${at.replaceAll("'", '&#39;')}'>`, (at) => `<!-- ${at} -->`, (at) => `%%${at}%%`, (at) => `obsidian://open?vault=Mine&file=${encodeURIComponent(at)}`, (at) => `file:///C:/Mine/${encoded(at)}`,
  (at) => `cover: ${at}`, (at) => `cover: "${at}"`, (at) => `- cover: '${at.replaceAll("'", "''")}'`, (at) => `cover:: ${at}`, (at) => `cover:: "${at}", "Open/Harbour.md"`, (at) => `all:: Open/Harbour.md, ${at}, Harbour.md`, (at) => `**cover**:: ${at}`, (at) => `Kept [cover:: ${at}] and (cover:: ${at}) so.`, (at) => `up: \`${at}\`, \`${at}\``,
  (at) => `- ${at}`, (at) => `* ${at}\n* more`, (at) => `1. ${at}`, (at) => `- [ ] ${at}`, (at) => `- more\n  - ${at}`, (at) => `[!note] ${at}`, (at) => `| ${at} | more |\n|---|---|\n| more | ${at} |`, (at) => `# ${at}`, (at) => `#### About ${at}?`,
  (at) => `\`\`\`dataview\nLIST FROM "${at}"\n\`\`\``, (at) => `\`\`\`base\nfilters: file.path == "${at}"\n\`\`\``, (at) => `\`\`\`query\npath:"${at}"\n\`\`\``, (at) => `\`\`\`mermaid\ngraph LR\n  A["${at}"]:::internal-link --> B[End]\n  click A "${at}"\n\`\`\``, (at) => `\`\`\`js\nopen("${at}")\n\`\`\``,
  (at) => `I keep it in ${at}, mostly.`, (at) => `It is in ${at}. Then more.`, (at) => `See ${at}; or (${at})!`, (at) => `See “${at}” and ‘${at}’ and *${at}* and _${at}_ and ==${at}==`,   (at) => `url,file,more\nhttps://example.org/a,${at},x`, (at) => `open('https://example.org','${at}')`, (at) => `(https://example.org)(${at}) and https://example.org/a;${at}`, (at) => JSON.stringify({ file: `https://example.org\n${at}` }),
  (at) => `files=${at}|${at}`, (at) => `C:\\Mine\\${at.replaceAll('/', '\\')}`, (at) => JSON.stringify({ file: `x\n${at}` }),
];
const heads = [(at) => `cover: "${at.replaceAll('"', '\\"')}"`, (at) => `cover: ${at}\nup: Open/Harbour.md`, (at) => `all:\n  - ${at}\n  - Open/Harbour.md`, (at) => `all: ["Open/Harbour.md", "${at}"]`, (at) => `says: |\n  It is in ${at}.`].map((way) => (at) => `---\n${way(at)}\n---\nKept.`);
const around = [(text) => `${text}\nMore.`, (text) => `Files to check:\n${text}`, (text) => `${begun.repeat(9)}\n\n${text}\n\nMore.`, (text) => `> ${text.replaceAll('\n', '\n> ')}`, (text) => `- ${text.replaceAll('\n', '\n  ')}\n- more`];
/** The private files, by all of their path or by the end of it, and the same as others write them. */
const written = ['Shut/Quillwort [old].xlsx', "Shut/Deep/Quillwort's list, (new) & co.7z", "Quillwort's list, (new) & co.7z", 'Shut/Deep/Quillwort Ébène.md', 'Shut/Deep/Quillwort Ébène', 'Quillwort 2025.rc1', 'Open/Quillwort 2025.rc1'];
const private_ = [...written, ...written.slice(0, 5).map((at) => at.toUpperCase()), 'Deep/Quillwort Ébène.md'.normalize('NFD'), 'Shut/Deep/Quillwort Ebene.md', 'Quillwort’s list, (new) &amp; co.7z', 'Shut//Deep/./Quillwort%20%C3%89b%C3%A8ne.md', '../Shut/Quillwort [old].xlsx', './Quillwort 2025.rc1'];
/** Words that begin like a path in a private folder, and files called almost like a private one. */
const words = ['Shut/life balance in Open/Harbour.md', 'We talked about Shut/open doors and read README.md today.', 'Check "Shut/open doors, see Open/Harbour.md" later.', 'See Shut/Seen/New page.md for it.', 'cover:: Shut/Seen/NewPage.md', '- Shut/Seen/NewPage.md',
  'Marigold: see "list.xls" and "zinnia.tx" for it.', 'He said "Home/Shut/Te" and left.', 'Look at list.xls... and Home/Shut/Te... now.'];
/** Two lines, and what stands before a tab. */
const lines = ['The door was Shut\nHarbour.md', 'It is Shut\tHarbour.md', 'He said "Shut\nHarbour.md" so', 'Now Shut\nnewpage.md', 'A closed door, Shut\nettle.md', 'Shut\thistle.csv.bak'];
await page('Open/lines.canvas', JSON.stringify({ nodes: lines.map((text, i) => ({ id: `l${i}`, type: 'text', text })), edges: [] }));
/** The same where the canvas is the first thing in a list, is broken, or has a private file in it too. */
const door = JSON.stringify({ nodes: [{ id: 'd', type: 'text', text: 'Marjoram door, Shut\nettle.md' }, { id: 'e', type: 'text', text: 'Kept in Shut/Nettle.md and Shut\\nettle.md\nShut/Nettle.md' }], edges: [] });
await page('Door/door.canvas', door); await page('Door/broken.canvas', door.slice(0, -13)); await page('Door/board.md', door);
await page('Aside/words.md', words.join('\n')); await page('Aside/Home-Shut-Te.md', '---\ntitle: Home/Shut/Te\n---\nWords.');
const labels = [['Shut/Open doors in Open/Harbour.md', 'Shut/Open doors in Open/Harbour.md'], ['Shut/Open and Harbour.md', '…'],['My thoughts on [[../Shut/Bramble.sql.gz|the old backup]]', 'My thoughts on [[…|the old backup]]'], ['Notes on [Harbour](../../Open/Harbour.md) and [Bramble](../../Shut/Bramble.sql.gz)', 'Notes on [Harbour](../../Open/Harbour.md) and […](…)'], ['Home/Shut/Play', 'Home/Shut/Play'], ['Shut/Zinnia sums (old)', '…'], ['../Foxglove.xlsx', '…'], ['v1.25', 'v1.25']];
await page('Shut/Seen/labels.canvas', JSON.stringify({ nodes: labels.map(([label], i) => ({ id: `g${i}`, type: 'group', label, ...(i === 2 ? { background: '../Foxglove.png' } : {}) })), edges: [] }));
await page('Shut/Seen/board.canvas', JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'Kept [about Foxglove](../Foxglove.xlsx)' }, { id: 'b', type: 'link', url: '../Foxglove.xlsx' }, { id: 'c', type: 'group', label: 'Shut/Zinnia sums (old).xlsx' }, { id: 'd', type: 'group', label: 'Sorrel and Zinnia' }], edges: [] }));
await page('Open/broken.canvas', `{"nodes":[{"id":"a","type":"text","text":${JSON.stringify('Kept, see [Periwinkle].\n\n[Periwinkle]: Periwinkle.txt')}}],"edges":[`);

await setExclusion(dir, 'note-folder:Shut', true); for (const ref of ['note-folder:Shut/Seen', 'note:Shut/Sorrel.md', 'note:Shut/Sorrel leaf.md']) await setAllowance(dir, ref, true);
for (const [i, way] of [...notations, ...heads].entries()) {
  await page(`Open/way-${i}.md`, way(written[i % written.length]));
  await page(`Open/late-${i}.md`, `${begun}\n${way(written[i % written.length])}\n\nMore.`);
}
for (const file of ['Zinnia list.xlsx', 'Zinnia.txt', 'Periwinkle.txt', 'Teasel, Alice.xlsx', 'Quillwort 2025.rc1']) await setExclusion(dir, `note:Open/${file}`, true);

const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
const call = async (name, args) => (await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result.content[0].text;
/** A page as an agent reads it. */
const read = async (rel) => (await call('read_passage', { ref: `note:${rel}` })).replace(/^<[^>]*>\n|(?:\n\nLinks: note:[^\n]*)?\n<\/archive-material>$/g, '').trim();
const wrongIn = async (some) => { const wrong = []; for (const [rel, sent] of some) { const got = await read(rel); if (got !== sent.trim()) wrong.push(`${JSON.stringify(got)} for ${JSON.stringify(sent)}`); } return wrong; };
const sameAsNowhere = async (word) => assert.equal(await call('search_archive', { query: word }), await call('search_archive', { query: 'zqnowhere' }), `"${word}" finds something`);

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
    for (const [about, claim] of [['work', 'The list is told twice.'], ['person', 'You keep a list.']]) await contestMemoryEntry(dir, (await addMemoryEntry(dir, 'claude', { kind: 'understanding', claim, about }, { stands: true })).id, { text: reply });
    const own = JSON.parse(await call('list_own_memory', {})), told = JSON.stringify(own);
    assert.ok(!/periwinkle/i.test(told) && told.includes(JSON.stringify(sent).slice(1, -1)) && told.includes('told twice'), told);
    assert.ok(!told.includes('You keep a list.'), 'what you said is not so comes along: ' + told);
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
    assert.deepEqual([nodes.map((node) => node.label), nodes[2].background], [labels.map(([, sent]) => sent), undefined]);
    for (const word of ['teasel', 'alice', '2025']) await sameAsNowhere(word);
  });
  await check('how a page begins, in a list of them, where that breaks off within the name', async () => {
    const some = (await call('list_notes', { folder: 'Open', limit: 100 })).split('<archive-material ').filter((one) => one.includes('note:Open/cut-'));
    assert.equal(some.length, cut.length);
    assert.deepEqual(some.filter((line) => /zinnia/i.test(line) || !line.includes('…')), []);
  });
  await check('every way to write down a private file, in five surroundings', async () => {
    const names = await closedNames(dir), wrong = [], told = /quillwort|ébène|ebene|%c3%89b/i;
    const texts = (at) => [...notations.flatMap((way) => around.map((put) => put(way(at)))), ...heads.map((way) => way(at))];
    for (const at of private_) for (const text of texts(at)) {
      const sent = withoutNames(names, text, { whole: true, folder: 'Open' }), gate = withoutNames(names, `{"text":${JSON.stringify(text)}}`);
      if ([sent, gate].some((one) => told.test(one.normalize('NFC')) || (/Harbour\.md/.test(text) && !/Harbour\.md/.test(one)))) wrong.push(`${JSON.stringify([sent.slice(-160), gate.slice(-160)])} for ${at}`);
    }
    assert.deepEqual([wrong.length, wrong.slice(0, 5)], [0, []]);
    // What is open stays, in every one of them.
    for (const at of ['Open/Harbour.md', 'Harbour, late [1].xlsx', 'Open/Harbour & co (new).7z', 'Harbour list.xlsx', '../Shut/Seen/Harbour.md', 'Shut/Sorrel.md']) for (const text of texts(at)) {
      const sent = withoutNames(names, text, { whole: true, folder: 'Open' });
      if (sent !== text) wrong.push(`${JSON.stringify(sent.slice(-160))} for ${JSON.stringify(text.slice(-160))}`);
    }
    assert.deepEqual([wrong.length, wrong.slice(0, 5)], [0, []]);
  });
  await check('the same as an agent reads them, lists them and looks for them', async () => {
    const wrong = [];
    // A comment is not given at all, so nothing stands for the name in it.
    for (const [i, way] of [...notations, ...heads].entries()) { const got = await read(`Open/way-${i}.md`), comment = /^(?:<!--|%%)/.test(way('')); if (/quillwort|ébène/i.test(got) || (comment ? got !== '' : !got.includes('…'))) wrong.push(got); }
    assert.deepEqual(wrong, []);
    for (const folder of ['Open', 'Shut/Seen']) { const list = await call('list_notes', { folder, limit: 100 }); assert.ok(!/quillwort|ébène/i.test(list), list.split('\n').find((line) => /quillwort|ébène/i.test(line))); }
    for (const word of ['quillwort', 'ébène', 'rc1']) await sameAsNowhere(word);
  });
  await check('a private name with its letters written in any way', async () => {
    // By chance, but the same every time: other letters for it, codes for them, more spaces, signs that show nothing.
    const names = await closedNames(dir); let seed = 11; const some = (n) => (seed = (seed * 48271) % 2147483647) % n, one = (all) => all[some(all.length)];
    const code = (c) => [...Buffer.from(c)].map((b) => `%${b.toString(16).padStart(2, '0')}`).join('');
    const ways = [(c) => c.toUpperCase(), code, (c) => `&#${c.codePointAt(0)};`, (c) => `&#x${c.codePointAt(0).toString(16)};`, (c) => ({ ' ': one(['  ', '\u00a0', '&nbsp;', '+', '%20']), '/': one(['\\', '//', '/./', '%2F']), "'": one(['’', '&apos;']) })[c] || c.normalize('NFD'), (c) => `${c}\u200b`, (c) => (/[^\p{L}\p{N}\s/\\]/u.test(c) ? `\\${c}` : c), (c) => code(c).replaceAll('%', '%25')];
    const spelt = (at, often) => [...at].map((c) => (some(10) < often ? one(ways)(c) : c)).join('');
    const put = [(v) => v, (v) => `I keep it in ${v}, mostly.`, (v) => `**${v}**`, (v) => `"${v}"`, (v) => `cover:: ${v}`, (v) => `[x](<${v}>)`, (v) => `[[${v}|x]]`, (v) => `[x]: ${v}`, (v) => `obsidian://open?vault=Mine&file=${v}`, (v) => `<a href="${v}">x</a>`, (v) => JSON.stringify([`a\n${v}`]), (v) => `C:\\Mine\\${v}`];
    const plain = (t) => { for (let k = 0; k < 4; k += 1) t = t.replace(/(?:%[0-9a-f]{2})+/gi, (run) => Buffer.from(run.replaceAll('%', ''), 'hex').toString()).replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec))); return t.normalize('NFKD').replace(/[\p{M}\p{Cf}\\]/gu, ''); };
    const wrong = [];
    for (let i = 0; i < 6000; i += 1) {
      const text = one(put)(spelt(one(written), one([1, 3, 8]))), sent = withoutNames(names, text, { whole: some(2) === 0, folder: one([null, 'Open']) });
      if (/quillwort|ebene/i.test(plain(sent))) wrong.push(`${JSON.stringify(sent)} for ${JSON.stringify(text)}`);
      const open_ = one(put)(spelt(one(['Open/Harbour.md', 'Harbour, late [1].xlsx', 'Open/Harbour & co (new).7z']), one([1, 3]))), kept = withoutNames(names, open_, { whole: some(2) === 0, folder: 'Open' });
      if (kept !== open_) wrong.push(`${JSON.stringify(kept)} for ${JSON.stringify(open_)}`);
    }
    assert.deepEqual([wrong.length, wrong.slice(0, 5)], [0, []]);
  });
  await check('a page that is not written yet and a folder, within a private one, in a sentence', async () => {
    for (const [text, sent] of [['Is Shut/Deep/Page 9.md, no more', 'Is …, no more'], ['Is Shut/New page here.md there', 'Is … there'], ['It is all in Shut/Deep now', 'It is all in … now'], ['In Shut/Deep/ and in Shut/Seen/ too', 'In … and in Shut/Seen/ too'], ['See Shut/off, or shut/open', 'See Shut/off, or shut/open'], ['A Deep/end, Deep/new.png', 'A Deep/end, Deep/new.png']]) assert.equal(await hideClosedNames(dir, text), sent);
  });
  await check('an answer does not repeat what was asked for: … in it would tell that a private file is called so', async () => {
    for (const at of ['Nowhere/Quillwort 2025.rc1', 'Nowhere/Teasel, Alice.xlsx']) {
      for (const [tool, args] of [['read_passage', (ref) => ({ ref })], ['propose_note', (target) => ({ target, text: 'x' })], ['list_notes', (ref) => ({ folder: ref.slice(5) })], ['revise_own_memory', (id) => ({ id: id.slice(5), claim: 'x' })]]) assert.equal(await call(tool, args(`note:${at}`)), await call(tool, args('note:Nowhere/Zqnowhere.rc1')), tool);
      assert.equal(await call(at, {}), await call('Zqnowhere.rc1', {}));
    }
  });
  await check('what a cut leaves of the name of a private file', async () => {
    for (const [text, sent] of [['It is in Shut/Deep/Quillw…', 'It is in ……'], [`${begun}${begun}It is in Open/Teasel, Ali`, `${begun}${begun}It is in …`], ['It is in Open/Teasel, Ali', 'It is in Open/Teasel, Ali'], ['He wrote: Quillwort 2025.r...', 'He wrote: ……'], ['It is in Open/Harb…', 'It is in Open/Harb…'], ['Now and/or lat…', 'Now and/or lat…']]) {
      assert.equal((await hideClosedNames(dir, text)).replace(/\.{3}$/, '…'), sent);
    }
  });
  await check('words that only look like a path or a file of yours, and two lines of a card, by every door', async () => {
    assert.equal(await read('Aside/words.md'), words.join('\n'));
    assert.deepEqual(JSON.parse(await read('Open/lines.canvas')).nodes.map((node) => node.text), lines);
    for (const rel of ['Door/door.canvas', 'Door/broken.canvas', 'Door/board.md']) assert.deepEqual([...(await read(rel)).matchAll(/"text": ?("(?:[^"\\]|\\.)*")/g)].map(([, text]) => JSON.parse(text)), ['Marjoram door, Shut\nettle.md', 'Kept in … and …\n…'], rel);
    for (const [tool, args] of [['list_notes', { folder: 'Door' }], ['search_archive', { query: 'marjoram' }]]) {
      const some = (await call(tool, args)).split('<archive-material ').filter((one) => one.includes('.canvas"'));
      assert.ok(some.length === (tool === 'list_notes' ? 2 : 1) && some.every((one) => one.includes('Marjoram door, Shut\\nettle.md') && !/shut[/\\]{1,2}nettle\.md/i.test(one.replace('Marjoram door, Shut\\nettle.md', ''))), `${tool}: ${some.join('')}`);
    }
    const list = await call('list_notes', { folder: 'Aside' }), found = await call('search_archive', { query: 'marigold' });
    assert.ok(list.includes('title="Aside · Home/Shut/Te"'), list.split('\n').find((line) => line.includes('Home-Shut-Te')));
    assert.ok(list.replace(/\s+/g, ' ').includes(words.join(' ').slice(0, 130)), list.split('<archive-material ').find((one) => one.includes('Aside/words')));
    assert.ok(found.includes('Marigold: see "list.xls" and "zinnia.tx" for it. He said "Home/Shut/Te" and left. Look at list.xls... and Home/Shut/Te... now.'), found);
    for (const claim of [...lines, 'Edit list.xls', ...words]) await addMemoryEntry(dir, 'codex', { kind: 'understanding', claim, about: 'work' }, { stands: true });
    const own = JSON.stringify(JSON.parse((await createMcpDispatcher({ archiveDir: dir, agent: 'codex' }).handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_own_memory', arguments: { limit: 100 } } })).result.content[0].text));
    for (const claim of [...lines, 'Edit list.xls', ...words]) assert.ok(own.includes(JSON.stringify(claim)), claim);
    let prompt = ''; const asked = `Context: ${words.join('\n')}\n{"claim":${JSON.stringify(lines[0])}}`;
    await streamAgentReply({ agent: 'claude', prompt: asked, archiveDir: dir, runner: async (one) => { prompt = one.prompt; return 'Read.'; } });
    assert.ok(prompt.includes(asked), prompt);
  });
  await check('a page that is not written yet, with a name that ends like that of an open one', async () => {
    assert.deepEqual(await wrongIn(pages.ending), []);
    const list = await call('list_notes', { folder: 'Open', limit: 100 });
    assert.ok(!/secret|next year|plans and|unwritten/i.test(list), list.split('\n').find((line) => /secret|next year|plans and|unwritten/i.test(line)));
    for (const word of ['secret', 'next year', 'plans']) await sameAsNowhere(word);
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
