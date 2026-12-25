#!/usr/bin/env node
// A book, a manuscript, an entry or a note on a passage may link to a page you keep from agents. An agent outside reads and
// finds all of it but the name of that page, also when no paragraph of a book is closed. What you wrote in brackets stays.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { setExternalMcpConfig } from '../server/mcp/index.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { createAnnotation, createManuscript, createMemoryEntry, saveManuscriptChapter } from '../server/writes.mjs';
import { getMcpServerEntrypoint, prepareIsolatedMcpInvocation } from '../server/mcp/setup.mjs';
import { clientOf } from './fixtures/agent-programs.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).slice(0, 1800)}`); } };
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alex-books-'))), dir = path.join(root, 'archive');
const page = (rel, text) => { const at = path.join(dir, 'memory', 'notes', rel); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };
/** A book of chapters: { title, blocks, footnotes }. */
const book = (id, meta, chapters) => {
  const at = path.join(dir, 'books', `w-${id}`), textIds = chapters.map((_, i) => `t-${id}-${i + 1}`);
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id: `w-${id}`, author: 'Ann Reader', year: 1900, anchorTexts: textIds, textIds, passages: [], ...meta }));
  chapters.forEach((c, i) => fs.writeFileSync(path.join(at, 'text', `${String(i + 1).padStart(3, '0')}.json`), JSON.stringify({ id: textIds[i], workId: `w-${id}`, n: i + 1, title: c.title || `Chapter ${i + 1}`,
    footnotes: (c.footnotes || []).map((text, n) => ({ id: `${textIds[i]}:fn${n + 1}`, mark: String(n + 1), block: `${textIds[i]}:1`, paragraphs: [text] })),
    blocks: c.blocks.map((text, n) => ({ id: `${textIds[i]}:${n + 1}`, n: n + 1, kind: 'p', text })) })));
};

await ensureArchiveLayout(dir);
const LOUD = 'lantern '.repeat(6), far = 'And the tide went out over the grey flats, slowly, as it does. '.repeat(20);
const DEFINED = '[Quincewood]: ../Shut/Quincewood.md "Quincewood"\nKept. See [Quincewood] today.';
page('Shut/Quincewood.md', 'x'); page('Shut/March.md', 'x'); page('Shut/Marimba list.txt', 'x'); page('Open/Solo Quince.md', 'x');
page('Open/Harbour.md', 'x'); page('Open/Brackets.md', 'Meeting notes [March 1851]\n\nRead [about March]\n\n[about March]: Harbour.md\n');
page('Open/Files.md', 'Kept. [about Marimba list](../Shut/Marimba%20list.txt), [[Shut/Marimba list.txt|about Marimba list]] and <a href="../Shut/Marimba list.txt">about Marimba list</a>.\n');
page('Shut/Marimba sums.xlsx', 'x'); page('Open/Sheet.md', 'Kept. [about Marimba sums](../Shut/Marimba%20sums.xlsx) and [[Shut/Marimba sums.xlsx|about Marimba sums]].\n');
for (const file of ['Marimbox.txt', 'Marimbord.canvas', 'Marimbell.md']) page(`Open/${file}`, '{}');
page('Open/Beside.md', 'Kept. See [Marimbox].\n\n[Marimbox]: Marimbox.txt\n'); page('Open/Wrapped.md', 'Kept. See [Marimbox] and [Marimbell] and [Marimbord].\n\n[Marimbox]:\n  Marimbox.txt\n[Marimbell]:\n  Marimbell\n[Marimbord]:\n  Marimbord.canvas\n');
page('Open/Board.canvas', JSON.stringify({ nodes: [{ id: '1', type: 'text', text: 'Note [in March]' }], edges: [] }));
// The links stand far behind the opening of the chapter, which is all of it that the index keeps.
book('big', { title: 'Big' }, Array.from({ length: 30 }, (_, i) => ({ blocks: i ? [LOUD] : [`${far} One lantern and a clavichord. ${far}`, 'Kept beside [[Shut/Quincewood]].'] })));
book('named', { title: 'Book [[Shut/Quincewood]]' }, [{ title: 'About [[Shut/Quincewood]]', blocks: ['A quiet morning.'] }, ...Array.from({ length: 12 }, () => ({ blocks: [LOUD] })), { title: 'Then [[Shut/Quincewood]]', blocks: [`${far} One lantern.`] }]);
book('open', { title: 'Open [Quincewood]', note: DEFINED }, [{ title: 'Notes on [Quincewood] today', blocks: ['An editorial date [March 1851]', DEFINED, 'Kept. Again [Quincewood].'], footnotes: ['Kept. As [Quincewood] says.', DEFINED] }]);
const { annotation } = await createAnnotation(dir, { textId: 't-open-1', block: 't-open-1:1', quote: 'An editorial date', note: DEFINED });
const quoted = (await createAnnotation(dir, { textId: 't-open-1', block: 't-open-1:3', quote: 'Kept. Again [Quincewood].', note: 'Compare [Quincewood] here.' })).annotation;
const TITLES = ['Kept [then](<../Open/Solo Quince.md> "Solo Quince")', 'Kept [Solo Quince](<../Open/Solo Quince.md>)', 'Kept <a href="../Shut/Quincewood.md">Quincewood</a>', 'Kept [Quincewood](../Shut/Quincewood.md "Quincewood")'];
const { manuscript } = await createManuscript(dir, { title: 'Draft', kind: 'essay' });
const about = path.join(dir, 'manuscripts', manuscript.id, fs.readdirSync(path.join(dir, 'manuscripts', manuscript.id)).find((f) => f.endsWith('.json')));
fs.writeFileSync(about, JSON.stringify({ ...JSON.parse(fs.readFileSync(about, 'utf8')), premise: DEFINED }));
await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'Notes on [Quincewood] today', text: 'Kept.\n\n[Quincewood]: ../Shut/Quincewood.md' });
const days = [];
for (const [i, title] of TITLES.entries()) {
  await createMemoryEntry(dir, { title, body: 'A day.', date: `2026-05-0${i + 1}` }); days.push(`h-2026-05-0${i + 1}`);
  await saveManuscriptChapter(dir, manuscript.id, i + 2, { title, text: 'A chapter.' });
}
await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]); for (const file of ['Solo Quince.md', 'Marimbox.txt', 'Marimbord.canvas', 'Marimbell.md']) await setExclusion(dir, `note:Open/${file}`, true);
await setExternalMcpConfig(dir, { enabled: true, agents: { claude: { connected: true, scope: 'all', projects: [], places: [''] } } });

const client = clientOf([process.execPath, getMcpServerEntrypoint(), '--archive', dir, '--agent', 'claude', '--external'], { cwd: root, env: { ...process.env, ALEXANDRIA_MCP_LAUNCHER_DIR: path.join(root, 'bin') } });
/** The same agent as the app starts it. */
const own = await prepareIsolatedMcpInvocation('claude', dir), inside = clientOf([process.execPath, ...own.serverArgs], { cwd: root });
const search = async (query, more = {}) => (await client.call('search_archive', { query, ...more })).text.replaceAll(query, '…');
const read = async (ref) => (await client.call('read_passage', { ref })).text;
try {
  await client.start(); await inside.start(); await own.cleanup();
  await check('a chapter is not found by the name of a private page it links to, though no paragraph is closed', async () => {
    const none = await search('lantern zqnowhere', { kind: 'book', limit: 25 }); ok(/t-big-\d+:/.test(none) && !/t-big-1:/.test(none), `the long chapter comes without it:\n${none.slice(0, 700)}`);
    for (const w of ['quincewood', 'quince', 'shut']) { const got = await search(`lantern ${w}`, { kind: 'book', limit: 25 }); ok(got === none, `"${w}" changes the answer:\n${got.slice(0, 700)}\n---\n${none.slice(0, 700)}`); }
    ok(/t-big-1:1/.test((await search('lantern clavichord', { kind: 'book' })).split('ref="')[1]), 'an open word does not bring it first');
  });
  await check('nor is a book or a chapter that has the name in its title', async () => {
    ok(await search('quincewood') === await search('zqnowhere'), `it finds: ${(await search('quincewood')).slice(0, 900)}`);
    const { text } = await client.call('search_archive', { query: 'quiet morning', kind: 'book' }); ok(/t-named-1:1/.test(text) && !/quince/i.test(text), text.slice(0, 900));
  });
  await check('nothing that is read names it: a title, a note on a passage, a paragraph, a premise, a list of chapters', async () => {
    const wrong = [];
    for (const ref of ['w-open', 't-open-1', 't-open-1:1', 't-open-1:2', 't-open-1:3', 't-open-1:fn1', 't-open-1:fn2', 'w-named', 't-named-1', annotation.id, quoted.id, manuscript.id, ...TITLES.map((_, i) => `${manuscript.id}/0${i + 2}`), `${manuscript.id}/01`, ...days, 'note:Open/Files.md', 'note:Open/Sheet.md', 'note:Open/Wrapped.md', 'note:Open/Beside.md']) {
      const text = await read(ref);
      if (/quince|marimb|\.md\b(?!")/i.test(text.replace(/ref="[^"]*"/, '')) || !(ref.includes('named') || /Kept/.test(text)) || !/^<archive-material ref="[^"]+" provenance="[^"]+" title="[^"]*" note="[^"]+">\n[\s\S]+\n<\/archive-material>$/.test(text)) wrong.push(`${ref}: ${text.slice(0, 500)}`);
    }
    for (const args of [{ workId: 'w-open' }, { folder: 'Open', limit: 100 }]) { const { text } = await client.call('list_notes', args); if (/quince|marimb/i.test(text) || !/Kept/.test(text)) wrong.push(`${JSON.stringify(args)}: ${text.slice(0, 700)}`); }
    for (const w of ['marimba', 'marimbox', 'marimbell', 'marimbord', 'solo quince']) { const got = await search(w), none = await search(w.replace(/\w+$/, 'zqnowhere')); if (got !== none) wrong.push(`"${w}" finds: ${got.slice(0, 500)}\n---\n${none.slice(0, 500)}`); }
    ok(!wrong.length, wrong.join('\n---\n'));
  });
  await check('nor does a quotation tell an agent in the app whether a guess at a hidden name is right', async () => {
    const propose = (target, quote) => inside.call('propose_note', { target, note: 'x', quote });
    for (const [target, words] of [['t-open-1:fn1', (w) => `As [${w}] says.`], ['t-open-1:3', (w) => `Again [${w}].`], ['t-open-1', (w) => `Again [${w}].`]]) {
      const right = await propose(target, words('Quincewood')), wrong = await propose(target, words('Quinceword'));
      ok(right.refused && right.text === wrong.text, `${target}: a right guess says "${right.text}", a wrong one "${wrong.text}"`);
    }
    ok(!(await propose('t-open-1:fn1', 'Kept. As')).refused, 'an open quotation is refused');
  });
  await check('words in brackets are read and found, also when a private page has their name', async () => {
    for (const [ref, words] of [['note:Open/Brackets.md', 'Meeting notes [March 1851]\n\nRead [about March]\n\n[about March]: Harbour.md'], ['note:Open/Board.canvas', 'Note [in March]'], ['t-open-1:1', 'An editorial date [March 1851]']]) { const text = await read(ref); ok(text.includes(words), `${ref}: ${text.slice(0, 500)}`); }
    const { text } = await client.call('search_archive', { query: 'march', limit: 25 }); for (const ref of ['note:Open/Brackets.md', 'note:Open/Board.canvas', 't-open-1:1']) ok(text.includes(`ref="${ref}"`), `${ref} is not found: ${text.slice(0, 900)}`);
  });
} finally { await client.close().catch(() => {}); await inside.close().catch(() => {}); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
