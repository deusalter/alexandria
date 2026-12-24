#!/usr/bin/env node
// In an archive with more pages and days than one search reads, an agent outside learns nothing from which of them come
// back, or in which order: a name that was hidden from it is the same to it as a word that is nowhere.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { setExternalMcpConfig } from '../server/mcp/index.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { createManuscript, createMemoryEntry, saveManuscriptChapter } from '../server/writes.mjs';
import { getMcpServerEntrypoint, prepareIsolatedMcpInvocation } from '../server/mcp/setup.mjs';
import { clientOf } from './fixtures/agent-programs.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).slice(0, 1800)}`); } };
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alex-many-'))), dir = path.join(root, 'archive');
const page = (rel, text) => { const at = path.join(dir, 'memory', 'notes', rel); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };

await ensureArchiveLayout(dir);
const LOUD = 'lantern '.repeat(6), far = 'And the tide went out over the grey flats, slowly, as it does. '.repeat(20);
for (let i = 0; i < 100; i++) page(`Many/page-${String(i).padStart(3, '0')}.md`, LOUD);
page('Aaa/first.md', `${far} lantern beside [[Diary/Xylophone|that]]. ${far}`);
page('Aaa/second.md', `${far} lantern beside obsidian://open?vault=Mine&file=Diary%2FXylophone. ${far}`);
page('Aaa/third.md', `${far} lantern beside [[Diary/Xylophone#The quarrel in Trieste|that]]. ${far}`);
page('Aaa/seen.md', `${far} lantern and a bassoon. ${far}`);
page('Diary/Xylophone.md', '# The quarrel in Trieste\nlantern\n');
// More private pages than the index was once asked for: they may not crowd out the open ones.
for (let i = 0; i < 320; i++) page(`Shut/page-${i}.md`, `${LOUD} marimba marimba marimba`);
page('Shut/Index.md', 'lantern'); page('Index.md', 'The index you may see.'); page('Shut/Fjord.md', 'x');
page('Board.canvas', JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'Index.md' }, { id: 'b', type: 'text', text: 'the board' }, { id: 'c', type: 'file', file: 'Fjord.md' }], edges: [{ id: 'e', fromNode: 'a', toNode: 'b', label: 'an edge' }] }));
for (let i = 0; i < 50; i++) await createMemoryEntry(dir, { title: 'A day', body: LOUD, date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10) });
await createMemoryEntry(dir, { title: 'A long day', body: `${far} lantern, [[Diary/Xylophone|that]]. ${far}`, date: '2026-03-20' });
await createMemoryEntry(dir, { title: 'Another', body: `${far} lantern, [[Diary/Xylophone#The quarrel in Trieste|that]]. ${far}`, date: '2026-03-21' });
// A private page that many days are about, and one longer day that says the same name in plain words.
page('People/Anna.md', 'x');
for (let i = 0; i < 260; i++) page(`Days/day-${i}.md`, '[[People/Anna|she]] called.');
page('Days/that day.md', `${far} Anna in plain words. ${far}`);
for (let i = 0; i < 50; i++) await createMemoryEntry(dir, { title: 'A call', body: '[[People/Anna|she]] called.', date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10) });
await createMemoryEntry(dir, { title: 'A call', body: `${far} Anna in plain words. ${far}`, date: '2025-03-01' });
// A book of thirty chapters, with one paragraph you closed in the only long one.
const book = path.join(dir, 'books', 'w-big'), textIds = Array.from({ length: 30 }, (_, i) => `t-big-${i + 1}`);
fs.mkdirSync(path.join(book, 'text'), { recursive: true });
fs.writeFileSync(path.join(book, 'meta.json'), JSON.stringify({ id: 'w-big', title: 'Big', author: 'Ann Reader', year: 1900, anchorTexts: textIds, textIds, passages: [] }));
textIds.forEach((id, i) => fs.writeFileSync(path.join(book, 'text', `${String(i + 1).padStart(3, '0')}.json`), JSON.stringify({ id, workId: 'w-big', n: i + 1, title: `Chapter ${i + 1}`, footnotes: i ? [] : [{ id: `${id}:fn1`, mark: '1', block: `${id}:2`, paragraphs: ['A spinnaker beneath it.'] }],
  blocks: (i ? [LOUD] : [`${far} One lantern and a clavichord. ${far}`, 'A harpsichord in the paragraph you closed.']).map((text, n) => ({ id: `${id}:${n + 1}`, n: n + 1, kind: 'p', text })) })));
// Openings are cut short in the list, wherever the cut falls.
for (let i = 80; i < 140; i++) page(`Cut/cut-${i}.md`, `${'a '.repeat(80).slice(0, i)} obsidian://open?vault=Mine&heading=Index&file=Shut%2FFjordland and on`);
page('Shut/Fjordland.md', 'x');
const { manuscript } = await createManuscript(dir, { title: 'Draft', kind: 'essay' });
await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'One', text: 'I went after [[Shut/Fjord|a page]] left the table.' });
await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]); for (const ref of ['note:Diary/Xylophone.md', 'note:People/Anna.md', 't-big-1:2']) await setExclusion(dir, ref, true);
await setExternalMcpConfig(dir, { enabled: true, agents: { claude: { connected: true, scope: 'all', projects: [], places: [''] } } });

const client = clientOf([process.execPath, getMcpServerEntrypoint(), '--archive', dir, '--agent', 'claude', '--external'], { cwd: root, env: { ...process.env, ALEXANDRIA_MCP_LAUNCHER_DIR: path.join(root, 'bin') } });
/** The same agent as the app starts it: it alone may propose a note. */
const own = await prepareIsolatedMcpInvocation('claude', dir), inside = clientOf([process.execPath, ...own.serverArgs], { cwd: root});
const search = async (query, more = {}) => (await client.call('search_archive', { query, ...more })).text.replaceAll(query, '…');
try {
  await client.start(); await inside.start(); await own.cleanup();
  await check('a hidden name lifts no page and no day over the others, at any length of the answer', async () => {
    for (const more of [{}, { limit: 25 }, { limit: 1 }, { kind: 'memory' }, { kind: 'linked-note', limit: 25 }]) {
      const none = await search('lantern zqnowhere', more); ok(/ref="/.test(none), 'nothing is found at all');
      for (const w of ['xylophone', 'xylo', 'xyl', 'xy', 'Diary', 'dia', 'di', 'quarrel', 'Trieste', 'marimba', 'fjord']) { const got = await search(`lantern ${w}`, more); ok(got === none, `"${w}" ${JSON.stringify(more)} changes the answer:\n${got.slice(0, 700)}\n---\n${none.slice(0, 700)}`); }
    }
    for (const w of ['xylophone', 'quarrel', 'marimba', 'fjord']) ok(await search(w) === await search('zqnowhere'), `"${w}" finds something`);
  });
  await check('a word that can be seen still brings its page to the top, and what is private takes no place', async () => {
    ok(/Aaa\/seen\.md/.test((await search('lantern bassoon')).split('ref="')[1]), 'the page with both words is not first');
    ok(/Aaa\/seen\.md/.test(await search('lantern bassoon xylophone')), 'beside a hidden name it is gone'); ok((await search('lantern marimba', { kind: 'linked-note', limit: 25 })).split('ref="').length === 26, 'private pages take places');
  });
  await check('a paragraph you closed does not lift its chapter over the others', async () => {
    const none = await search('lantern zqnowhere', { kind: 'book' }); ok(none.split('ref="').length > 5 && !/t-big-1:/.test(none), 'the long chapter comes without it');
    for (const w of ['harpsichord', 'harpsi', 'spinnaker']) ok(await search(`lantern ${w}`, { kind: 'book' }) === none, `"${w}" changes the answer`);
    ok(/t-big-1:1/.test((await search('lantern clavichord', { kind: 'book' })).split('ref="')[1]), 'an open word does not bring it first');
    ok(/t-big-1:1/.test(await search('clavichord harpsichord', { kind: 'book' })), 'beside a closed word it is gone');
  });
  await check('an opening cut short in the middle of an address says nothing of a private name', async () => {
    const { text } = await client.call('list_notes', { folder: 'Cut', limit: 100 }); ok(text.split('Cut/cut-').length > 60, text.slice(0, 500));
    const at = /.{0,60}Fjo.{0,20}/.exec(text); ok(!at, at?.[0]);
  });
  await check('a name you also say in plain words is found there, however many pages link to the private one', async () => {
    const { text } = await client.call('search_archive', { query: 'anna' }); ok(/that day\.md/.test(text) && !/day-\d/.test(text), text.slice(0, 900));
    const one = (await client.call('search_archive', { query: 'anna', kind: 'memory', limit: 2 })).text; ok(/h-2025-03-01/.test(one), one.slice(0, 900));
  });
  await check('a quotation cannot be used to try a hidden name in a draft', async () => {
    const propose = (quote) => inside.call('propose_note', { target: `${manuscript.id}/01`, note: 'x', quote }), right = await propose('after [[Shut/Fjord'), wrong = await propose('after [[Shut/Other');
    ok(right.refused && right.text === wrong.text, `a right guess says "${right.text}", a wrong one "${wrong.text}"`); ok((await propose('left the table')).text === wrong.text, 'an open quotation is told from a hidden one: only a book has a margin for notes');
  });
  await check('a card to an open page stays on its canvas, also when a private page has the same name', async () => {
    const { text } = await client.call('read_passage', { ref: 'note:Board.canvas' }); ok(/"Index\.md"/.test(text) && /an edge/.test(text), `the card is gone: ${text}`); ok(!/Fjord/.test(text), `the private one is named: ${text}`);
  });
} finally { await client.close().catch(() => {}); await inside.close().catch(() => {}); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
