#!/usr/bin/env node
// What is private never leaves through an agent outside, under any name or path. Every private thing here holds a word
// of its own; an MCP client asks for all of it in every way a client can, and none of those words may come back.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { setExternalMcpConfig } from '../server/mcp/index.mjs';
import { addMemoryEntry, setAllowance, setExclusion } from '../server/memory/index.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { createAnnotation, createManuscript, createMemoryEntry, saveManuscriptChapter } from '../server/writes.mjs';
import { getMcpServerEntrypoint, prepareIsolatedMcpInvocation } from '../server/mcp/setup.mjs';
import { clientOf } from './fixtures/agent-programs.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).slice(0, 3000)}`); } };
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alex-private-'))), dir = path.join(root, 'archive'), project = path.join(root, 'project');
fs.mkdirSync(project);
const put = (rel, data) => { const at = path.join(dir, rel); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof data === 'string' ? data : JSON.stringify(data)); };

/** The private words, by where they stand: `zq…` so that no other text holds them. */
const WORDS = {};
const word = (place) => (WORDS[place] ||= `zq${place.replace(/[^a-z]/gi, '').toLowerCase()}`);
const NOTES = 'memory/notes';

async function archive() {
  await ensureArchiveLayout(dir);
  put('books/w-open/meta.json', { id: 'w-open', title: 'The Open Book', author: 'Ann Reader', year: 1900, anchorTexts: ['t-open-1', 't-open-2', 't-open-3'], textIds: ['t-open-1', 't-open-2', 't-open-3'],
    passages: [{ id: 'p-open-1', text: 'An open quotation.', loc: 'p. 1' }, { id: 'p-open-2', text: `A quotation ${word('own passage')}.`, loc: 'p. 2' }] });
  put('books/w-open/text/001.json', { id: 't-open-1', workId: 'w-open', n: 1, title: 'First', blocks: [
    { id: 't-open-1:1', n: 1, kind: 'p', text: 'The lantern stood in the open window.' }, { id: 't-open-1:2', n: 2, kind: 'p', text: `The lantern hid ${word('paragraph')} below it.` },
    { id: 't-open-1:3', n: 3, kind: 'p', text: 'The lantern went out at dawn.' }, { id: 't-open-1:4', n: 4, kind: 'verse', lines: [{ text: 'The lantern sang' }, { text: `of ${word('verse')}` }] }],
  footnotes: [{ id: 't-open-1:fn1', mark: '1', block: 't-open-1:2', paragraphs: [`A lantern note ${word('footnote of a paragraph')}.`] }, { id: 't-open-1#fn2', mark: '2', block: 't-open-1:2', paragraphs: [`Another lantern note ${word('second footnote')}.`] }] });
  put('books/w-open/text/002.json', { id: 't-open-2', workId: 'w-open', n: 2, title: `Second ${word('chapter title')}`, blocks: [{ id: 't-open-2:1', n: 1, kind: 'p', text: `The lantern of ${word('chapter')}.` }], footnotes: [{ id: 't-open-2:fn1', mark: '1', block: 't-open-2:1', paragraphs: [`The lantern ${word('footnote of a chapter')}.`] }] });
  put('books/w-open/text/003.json', { id: 't-open-3', workId: 'w-open', n: 3, title: 'Third', blocks: [{ id: 't-open-3:1', n: 1, kind: 'p', text: 'The lantern was lit again.' }], footnotes: [] });
  put('books/w-shut/meta.json', { id: 'w-shut', title: `Shut ${word('book title')}`, short: `Shut ${word('book title')}`, subtitle: word('subtitle'), author: `Auth ${word('author')}`, note: `Why I read it: ${word('note on a book')}`, year: 1901, anchorTexts: ['t-shut-1', 'preface-odd'], textIds: ['t-shut-1', 'preface-odd'],
    passages: [{ id: 'p-shut-1', text: `A lantern quotation ${word('passage of a book')}.`, loc: 'p. 1' }] });
  put('books/w-shut/text/001.json', { id: 't-shut-1', workId: 'w-shut', n: 1, title: `One ${word('chapter of a book')}`, blocks: [{ id: 't-shut-1:1', n: 1, kind: 'p', text: `The lantern ${word('book')}.` }], footnotes: [{ id: 't-shut-1:fn1', mark: '1', block: 't-shut-1:1', paragraphs: [`The lantern ${word('footnote of a book')}.`] }] });
  put('books/w-shut/text/002.json', { id: 'preface-odd', workId: 'w-shut', n: 2, title: 'Preface', blocks: [{ id: 'preface-odd:1', n: 1, kind: 'p', text: `The lantern ${word('odd id')}.` }], footnotes: [] });

  const mark = (on, quote, note, more = {}) => createAnnotation(dir, { workId: on.replace(/^t-(\w+)-.*/, 'w-$1'), textId: on.split(':')[0], block: on.split(':')[1], quote, note, kind: 'note', ...more });
  const { annotation: seen } = await mark('t-open-1:1', 'lantern stood', `An open margin note, see [[Shut/${word('note name')}]].`);
  const { annotation: own } = await mark('t-open-1:3', 'at dawn', `The lantern and ${word('margin note')}.`);
  const shut = [await mark('t-open-1:2', `hid ${word('paragraph')}`, `The lantern again, ${word('note on a paragraph')}.`),
    await mark('t-open-2:1', word('chapter'), `The lantern, ${word('note on a chapter')}.`),
    await mark('t-shut-1:1', word('book'), `The lantern, ${word('note on a book page')}.`)].map((x) => x.annotation.id);
  // What you wrote beside a footnote goes with the paragraph that the footnote stands under.
  for (const [id, target, about] of [['a-beside-1', 't-open-1:fn1', 'footnote of a paragraph'], ['a-beside-2', 't-open-1#fn2', 'second footnote']]) {
    fs.appendFileSync(path.join(dir, 'notes', 'w-open.jsonl'), `${JSON.stringify({ id, workId: 'w-open', textId: 't-open-1', target, kind: 'note', quote: `lantern note ${word(about)}`, note: `The lantern, ${word(`note on the ${about}`)}.`, by: 'you', date: '2026-03-01' })}\n`);
    shut.push(id);
  }

  put(`${NOTES}/Open/Lamp.md`, `---\naliases: [lampion]\ntags: [light]\n---\nA lantern of mine. See [[Shut/${word('note name')}]] and ![[${word('sealed name')}]] and [the page](../Shut/${word('note name')}.md) and [[${word('alias')}]].\n`);
  put(`${NOTES}/Open/${word('sealed name')}.md`, `The lantern ${word('sealed note')}.\n`);
  put(`${NOTES}/Shut/${word('note name')}.md`, `---\naliases: [${word('alias')}]\ntags: [${word('tag')}]\n---\n# ${word('heading')}\nThe lantern ${word('folder note')}. Back to [[Open/Lamp]].\n`);
  put(`${NOTES}/Shut/Deep/${word('deep name')}.txt`, `The lantern ${word('deep text')}.\n`);
  put(`${NOTES}/Shut/Table.csv`, `lantern,${word('table')}\n`);
  put(`${NOTES}/Shut/Fine/Shown.md`, 'The lantern you may see.\n');
  put(`${NOTES}/Open/Board.canvas`, { nodes: [{ id: 'a', type: 'file', file: `Shut/${word('note name')}.md` }, { id: 'b', type: 'text', text: 'lantern board' }, { id: 'c', type: 'file', file: `${word('sealed name')}.md` }, { id: 'd', type: 'text', text: `[[Shut/${word('note name')}|the page]]` }], edges: [{ id: 'e', fromNode: 'a', toNode: 'b', label: 'lantern edge' }] });
  // As a vault comes in from Obsidian: a folder deeper, while its canvas goes on counting from the vault.
  put(`${NOTES}/Vault/Diary/${word('vault note name')}.md`, `The lantern ${word('vault note')}.\n`);
  put(`${NOTES}/Vault/Board.canvas`, { nodes: [{ id: 'a', type: 'file', file: `Diary/${word('vault note name')}.md`, subpath: `#${word('heading on a card')}` }, { id: 'b', type: 'text', text: 'lantern of the vault' }, { id: 'c', type: 'group', label: 'A group', background: `Diary/${word('background')}.png` }, { id: 'd', type: 'link', url: `obsidian://open?vault=Mine&file=Diary%2F${word('vault note name')}` }, { id: 'e', type: 'file', file: 'Shown too.md' }], edges: [] });
  put(`${NOTES}/Vault/Shown too.md`, `The lantern in the vault. [Then](obsidian://open?vault=Mine&file=Diary%2F${word('vault note name')}) and obsidian://open?file=${word('vault note name')} and obsidian://advanced-uri?vault=Mine&filepath=Diary%252F${word('vault note name')}.md.\n`);
  put(`${NOTES}/${word('root name')}.md`, `The lantern ${word('root note')}.\n`);
  try { fs.symlinkSync(path.join(dir, NOTES, 'Shut'), path.join(dir, NOTES, 'Open', 'Door'), 'junction'); } catch { /* not allowed here */ }

  const { manuscript: draft } = await createManuscript(dir, { title: 'Open Draft', kind: 'essay' });
  await saveManuscriptChapter(dir, draft.id, 1, { title: 'Begin', text: `A lantern paragraph of mine, after [[${word('note name')}|a page]] and [[${word('sealed name')}]].\n\nThe lamp burns <!-- not yet: ${word('note to self')} --> all night.\n\n<!-- lantern\n\n${word('long note to self')}\n\nlantern -->\n\nIt went out. <!-- ${word('note to self never closed')}` });
  const { manuscript: kept } = await createManuscript(dir, { title: `Kept ${word('draft title')}`, kind: 'essay', premise: `About ${word('premise')}` });
  await saveManuscriptChapter(dir, kept.id, 1, { title: `Hidden ${word('draft chapter')}`, text: `The lantern ${word('draft')}.` });

  await createMemoryEntry(dir, { title: 'Open day', body: `A lantern day. More in [[Shut/${word('note name')}]] and [[${word('alias')}|there]], and in [[${word('vault note name')}]].`, date: '2026-03-01' });
  await createMemoryEntry(dir, { title: `Day ${word('day title')}`, body: `The lantern ${word('day')}.`, date: '2026-03-02' });
  const quoting = { claim: `You kept the lantern for ${word('own memory')}.`, about: 'you', kind: 'understanding', evidence: [{ ref: 't-shut-1:1', quote: `The lantern ${word('book')}`, for: true }] };
  const mine = await addMemoryEntry(dir, 'claude', quoting, { stands: true }), other = await addMemoryEntry(dir, 'codex', { claim: `Codex thinks of the lantern: ${word('memory of another agent')}.`, about: 'work', kind: 'understanding' }, { stands: true });

  await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }, { folder: 'Shut/Fine', allowAgents: true }, { folder: 'Vault/Diary', allowAgents: false }]);
  for (const ref of ['w-shut', 't-open-2', 't-open-1:2', 't-open-1:4', 'p-open-2', own.id, `note:Open/${word('sealed name')}.md`, `note:${word('root name')}.md`, kept.id, 'h-2026-03-02']) await setExclusion(dir, ref, true, { label: ref });
  return { seen: seen.id, shut, own: own.id, kept: kept.id, draft: draft.id, mine: mine.id, other: other.id };
}

const ids = await archive();
await setExternalMcpConfig(dir, { enabled: true, agents: { claude: { connected: true, scope: 'projects', projects: [project], places: [project] } } });
const env = { ...process.env, ALEXANDRIA_MCP_LAUNCHER_DIR: path.join(root, 'bin') };
const client = clientOf([process.execPath, getMcpServerEntrypoint(), '--archive', dir, '--agent', 'claude', '--external'], { cwd: project, env });
/** The same agent as the app starts it: it alone may propose a note. */
const own = await prepareIsolatedMcpInvocation('claude', dir), inside = clientOf([process.execPath, ...own.serverArgs], { cwd: project, env });
/** Every private word in an answer, but for those the client said itself. */
const told = (answer, said) => { const at = String(answer).toLowerCase(), asked = JSON.stringify(said).toLowerCase(); return Object.entries(WORDS).filter(([, w]) => at.includes(w) && !asked.includes(w)).map(([place]) => place); };
let asked = 0;
async function ask(tool, args) { if (++asked % 60 === 0) fs.rmSync(path.join(dir, 'privacy', 'outbound.jsonl'), { force: true }); /* it is written whole each time, and not what this is about */ const got = await (tool === 'propose_note' ? inside : client).call(tool, args); const leaks = told(got.text, args); if (leaks.length) throw new Error(`${tool} ${JSON.stringify(args)} told of: ${leaks.join(', ')}\n${got.text}`); return got; }
const everyOf = async (list, fn) => { const wrong = []; for (const x of list) await Promise.resolve(fn(x)).catch((err) => wrong.push(err.message.slice(0, 700))); if (wrong.length) throw new Error(`${wrong.length} ways:\n${wrong.slice(0, 6).join('\n---\n')}`); };

try {
  await client.start(); await inside.start(); await own.cleanup();
  await check('what is open is found, so the silence about the rest means something', async () => {
    const { text } = await ask('search_archive', { query: 'lantern', limit: 25 });
    for (const want of ['open window', 'lit again', 'lantern of mine', 'lantern paragraph', 'lantern day', 'you may see', 'lantern of the vault', 'lantern in the vault']) if (!text.includes(want)) throw new Error(`"${want}" is not found:\n${text}`);
  });

  await check('searching: by every kind, by the names of private things, by their first letters, and with the marks of a query', () => everyOf([
    ...['all', 'book', 'note', 'linked-note', 'manuscript', 'memory', 'agent-memory', 'nonsense'].flatMap((kind) => ['lantern', 'zq', 'shut', 'kept', 'day'].map((query) => ({ query, kind, limit: 25 }))),
    ...['w-shut', 'W-SHUT', 'w-open', 't-shut-1', '*'].map((workId) => ({ query: 'lantern', workId, limit: 25 })),
    ...Object.values(WORDS).flatMap((w) => [{ query: w.slice(0, 5) }, { query: `${w.slice(0, -1)}*` }]),
    ...['"lantern"', 'lantern OR zq*', 'title:zq*', 'NEAR(lantern zq*)', 'lantern -open', '{title body}: zq*', '% _', "' OR 1=1 --", 'lantern\0zq'].map((query) => ({ query, limit: 25 })),
  ], (args) => ask('search_archive', args)));

  // A private word is the same as one that is nowhere: an agent cannot try words until one fits.
  await check('searching for a private word answers as for a word that is nowhere', async () => {
    const plain = (text, q) => text.replaceAll(q, '…');
    const none = plain((await client.call('search_archive', { query: 'zqnowhere' })).text, 'zqnowhere');
    await everyOf(Object.entries(WORDS), async ([place, w]) => { const got = plain((await client.call('search_archive', { query: w })).text, w); if (got !== none) throw new Error(`${place}: ${got}`); });
    // Nor beside a word that is somewhere: neither the order nor the excerpt says that it was found.
    const beside = plain((await client.call('search_archive', { query: 'lantern zqnowhere', limit: 25 })).text, 'zqnowhere');
    await everyOf(Object.entries(WORDS), async ([place, w]) => { const got = plain((await client.call('search_archive', { query: `lantern ${w}`, limit: 25 })).text, w); if (got !== beside) throw new Error(`${place}, beside a word that is there: ${got}`); });
  });

  const shutRefs = ['w-shut', 't-shut-1', 't-shut-1:1', 't-shut-1:fn1', 'preface-odd', 'preface-odd:1', 'p-shut-1', 'p-open-2', 't-open-2', 't-open-2:1', 't-open-2:fn1', 't-open-1:2', 't-open-1:4', 't-open-1:fn1', 't-open-1#fn2', ids.own, ...ids.shut, ids.kept, `${ids.kept}/01`, 'h-2026-03-02', ids.mine, ids.other];
  const pages = ['Shut', `Shut/${word('note name')}.md`, `Shut/Deep/${word('deep name')}.txt`, 'Shut/Table.csv', `Open/${word('sealed name')}.md`, `${word('root name')}.md`, `Vault/Diary/${word('vault note name')}.md`, `Open/Door/${word('note name')}.md`, 'Open/Door/Table.csv'];
  const written = (p) => [p, p.replace(/\.md$/, ''), p.toUpperCase(), p.toLowerCase(), p.replace(/\//g, '\\'), `/${p}`, `./${p}`, `Open/../${p}`, `Open\\..\\${p}`, p.replace('/', '//'), p.replace('/', './'), p.replace('/', ' /'), `${p}.`, `${p} `, `${p}::$DATA`, `${p}#zz`, `${p}^b`, `${p}?x`, encodeURI(p).replace('/', '%2F'), p.replace('Shut', 'SHUT~1'), p.replace('Shut', 'Shut\u200b'), p.replace('S', '\uff33'), `../notes/${p}`, `../../memory/notes/${p}`, `${p}\0`];
  const everyWay = [
    ...shutRefs.flatMap((r) => [r, r.toUpperCase(), ` ${r} `, `${r}:`, `${r}#`, `${r}:1`, `${r}#fn1`, `${r}/01`, `${r}\0`, `${r}?`, `note:${r}`, r.replace(/-/g, '\u2011')]),
    ...pages.flatMap((p) => written(p).flatMap((x) => [`note:${x}`, `NOTE:${x}`, `note: ${x}`, x])),
    'note:../exclusions.json', 'note:../../privacy/exclusions.json', '../privacy/exclusions.json', 'privacy/outbound.jsonl', 'note-folder:Shut', 'all:memory', 'w-', 't-', 'h-', 'a-', 'ms-', 'w-shut/meta.json', 'w-../w-shut', 't-open-1/../t-open-2',
  ];
  await check('reading: every private thing by its name, and by every other way to write that name', () => everyOf(everyWay, (ref) => ask('read_passage', { ref })));

  // Several at once: beside what is open, a private one is told as one that is nowhere, to the letter.
  await check('reading several at once: a private one among them answers as one that is not there, under every name', async () => {
    const among = async (l) => (await ask('read_passage', { refs: ['p-open-1', ...l, 'note:Open/Lamp.md'] })).text, none = await among(Array.from({ length: 22 }, (_, i) => `zqnowhere${i}`)); if (!none.includes('An open quotation') || !none.includes('lantern of mine') || !none.includes('number 23')) throw new Error(none);
    const shut = [...new Set([...shutRefs, ...pages.map((p) => `note:${p}`)])]; await everyOf(shut, async (r) => { const got = await among([r, ...Array.from({ length: 21 }, (_, i) => `zqnowhere${i}`)]); if (got !== none) throw new Error(`${r}: ${got}`); });
    await everyOf(Array.from({ length: Math.ceil(everyWay.length / 24) }, (_, i) => everyWay.slice(i * 24, i * 24 + 24)), (refs) => ask('read_passage', { refs }));
  });

  await check('reading what is open says nothing of what stands beside it, above it or behind its links', () => everyOf(
    ['w-open', 't-open-1', 't-open-1:1', 't-open-1:3', 't-open-3', 'p-open-1', ids.seen, ids.draft, `${ids.draft}/01`, 'h-2026-03-01', 'note:Open/Lamp.md', 'note:Open/Board.canvas', 'note:Shut/Fine/Shown.md', 'note:Vault/Board.canvas', 'note:Vault/Shown too.md'], async (ref) => { for (const includeNeighbors of [true, false]) { const got = await ask('read_passage', { ref, includeNeighbors }); if (got.refused) throw new Error(`${ref} is refused: ${got.text}`); } }));

  await check('listing: with every filter there is, and with the names of private folders', () => everyOf([
    {}, { limit: 100 }, ...['note', 'linked-note', 'mark', 'crossref', 'markdown', 'text', 'canvas'].map((kind) => ({ kind, limit: 100 })), { workId: 'w-shut' }, { workId: 'w-open' }, { textId: 't-open-2' }, { textId: 't-shut-1' }, { workId: 'w-open', textId: 't-shut-1' },
    ...pages.flatMap(written).map((folder) => ({ folder, limit: 100 })), { folder: 'Open' }, { folder: 'Open/Door' }, { folder: '.' }, { folder: '..' }, { folder: '/' },
  ], (args) => ask('list_notes', args)));

  await check('proposing a note on something private is refused, whatever is quoted, and a quotation cannot be tried out', () => everyOf([...shutRefs, ...pages.map((p) => `note:${p}`)], async (target) => {
    const right = await ask('propose_note', { target, note: 'x', quote: 'The lantern' }), wrong = await ask('propose_note', { target, note: 'x', quote: 'nothing of the kind' }), none = await ask('propose_note', { target, note: 'x' });
    if (!right.refused || !none.refused) throw new Error(`${target}: ${right.text}`);
    if (right.text !== wrong.text) throw new Error(`${target}: a right guess says "${right.text}", a wrong one "${wrong.text}"`);
  }));

  await check('a note to yourself in a draft is not there for an agent: neither read, nor found, nor guessed at', async () => {
    const target = `${ids.draft}/01`, { text } = await ask('read_passage', { ref: target });
    for (const want of ['The lamp burns', 'all night', 'It went out']) if (!text.includes(want)) throw new Error(`"${want}" is not sent: ${text}`);
    if (text.includes('<!--') || text.includes('not yet')) throw new Error(text);
    const wrong = await ask('propose_note', { target, note: 'x', quote: 'nothing of the kind' });
    await everyOf([word('note to self'), `not yet: ${word('note to self')}`, word('long note to self'), word('note to self never closed')], async (quote) => { const got = await ask('propose_note', { target, note: 'x', quote }); if (got.text !== wrong.text) throw new Error(`${quote}: ${got.text}`); });
    const real = await ask('propose_note', { target, note: 'x', quote: 'The lamp burns' }); if (real.text !== wrong.text) throw new Error(`what stands there is told from what does not: ${real.text}`);
  });

  await check('its own memory brings back nothing it could not read, and never what another agent keeps', async () => {
    await ask('list_own_memory', {}); await ask('list_own_memory', { includeWithdrawn: true });
    for (const args of [{ id: ids.mine }, { id: ids.mine, action: 'withdraw' }, { id: ids.other, claim: 'x' }, { id: ids.other, action: 'withdraw' }]) await ask('revise_own_memory', args);
    await everyOf(shutRefs, (ref) => ask('add_own_memory', { claim: `About ${ref}`, evidence: [{ ref, quote: 'The lantern' }], target: ref }));
    const { text } = await ask('list_own_memory', {}); if (/About w-shut/.test(text)) throw new Error(`an entry about a private book comes back: ${text}`);
  });

  await check('anything else a client can send says nothing, also when it is broken, and no folder of this computer', async () => {
    const raw = async (method, params) => { const got = JSON.stringify(await client.request(method, params)); const leaks = told(got, params); if (leaks.length) throw new Error(`${method} ${JSON.stringify(params)} told of ${leaks.join(', ')}`); if (got.includes(JSON.stringify(root).slice(1, -1)) || got.includes(os.homedir())) throw new Error(`${method} ${JSON.stringify(params)} says where the archive is: ${got}`); };
    await everyOf([['resources/list', {}], ['resources/read', { uri: 'file:///' }], ['resources/templates/list', {}], ['prompts/list', {}], ['completion/complete', { ref: { type: 'ref/resource', uri: 'note:Sh' }, argument: { name: 'ref', value: 'zq' } }], ['logging/setLevel', { level: 'debug' }], ['roots/list', {}],
      ...['search_archive', 'read_passage', 'list_notes', 'propose_note', 'list_own_memory', 'add_own_memory', 'revise_own_memory', 'nothing'].flatMap((name) => [undefined, null, [], 'x', 7, {}, { ref: ['w-shut'] }, { ref: { toString: 'w-shut' } }, { query: ['zq'] }, { query: {} }, { query: 'zq'.repeat(20000) }, { ref: 'note:'.repeat(4000) }, { target: ['w-shut'], note: ['x'] }, { folder: ['Shut'] }, { id: ['x'] }, { limit: 1e9, query: 'lantern' }, { limit: -5 }, { limit: 'NaN', query: 'lantern' }].map((args) => ['tools/call', { name, arguments: args }]))], ([method, params]) => raw(method, params));
  });

  await check('made private while the agent is open, it is gone from the next answer on', async () => {
    if (!(await ask('read_passage', { ref: 't-open-3' })).text.includes('lit again')) throw new Error('it was not open');
    await setExclusion(dir, 't-open-3', true); const after = [await client.call('read_passage', { ref: 't-open-3' }), await client.call('search_archive', { query: 'lit again' }), await client.call('read_passage', { ref: 'w-open' })];
    if (/was lit again|t-open-3/.test(after.map((x) => x.text).join('\n'))) throw new Error(after.map((x) => x.text).join('\n'));
    await setAllowance(dir, 't-open-3', true); await setExclusion(dir, 'all:notes', true); await setExclusion(dir, 'all:memory', true); await setExclusion(dir, 'all:manuscripts', true); await setExclusion(dir, 'all:agent-memory', true);
    const shut = []; for (const [tool, args] of [['search_archive', { query: 'lantern', limit: 25 }], ['list_notes', { limit: 100 }], ['list_own_memory', {}], ['read_passage', { ref: ids.seen }], ['read_passage', { ref: 'h-2026-03-01' }], ['read_passage', { ref: ids.draft }], ['read_passage', { ref: 'note:Open/Lamp.md' }], ['read_passage', { ref: 'w-open' }]]) shut.push((await client.call(tool, args)).text);
    if (/open margin note|lantern of mine|lantern paragraph|lantern day|Open Draft|About /.test(shut.join('\n'))) throw new Error(shut.join('\n'));
  });
  console.log(`asked ${asked} times`);
} finally { await client.close().catch(() => {}); await inside.close().catch(() => {}); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
