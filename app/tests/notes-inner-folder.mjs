#!/usr/bin/env node
// Opened by itself and then with the folder around it, a folder or note keeps no permission that Settings does not show;
// and what is moved into a private folder is private, whatever it was before. Asked as an agent asks: by searching,
// listing and reading, and by what it is told of the graph and of the archive. Made-up notes only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { resetAgentRunner, setAgentRunner } from '../server/arrange.mjs';
import { privateGroups } from '../server/graph-private.mjs';
import { startServer } from '../server/index.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { getExclusions } from '../server/memory/index.mjs';
import { listAllowedLinkedNotes } from '../server/memory/linked-notes.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { learnNoteRules } from '../server/notes/moved-outside.mjs';
import { evaluateAgentAccess, readPrivacyDoc, withoutHidden } from '../server/notes/privacy.mjs';
import { buildArchivePromptContext } from '../server/vocab/archive-index.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
};

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-inner-'));
let told = '';
setAgentRunner(async (asked) => {
  told += asked.prompt;
  return '{"say":"As it is.","do":[]}';
});

// Every folder and note has a name of its own, and each note says the names of the folders it began in: so whatever
// comes to an agent, by whichever way, is known by these words.
const NOTES = ['Garnet/Opal', 'Garnet/Beryl/Topaz', 'Garnet/Beryl/Onyx', 'Harbour/Pearl', 'Fenwick/Tallow'];
const WORDS = [...new Set(NOTES.flatMap((n) => n.split('/')))];

async function made(name, rules, run) {
  const dir = path.join(tmp, name);
  const at = (rel) => path.join(dir, 'memory', 'notes', rel);
  const write = async (file, words) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, words);
  };
  for (const n of NOTES) await write(at(`${n}.md`), `# ${n.split('/').pop()}\n\nThe quince of ${n.split('/').pop()} stood by the wall for a very long time.\n`);
  await write(path.join(dir, 'books/w-pilots/meta.json'), JSON.stringify({ id: 'w-pilots', title: 'The Pilots of Skerry', author: 'A. Pell', year: 1900 }));
  const rule = (ref) => ({ ref, kind: ref.split(':')[0], label: '', added: '2026-01-01' });
  await write(path.join(dir, 'privacy/exclusions.json'), JSON.stringify({ version: 1, items: rules.items.map(rule), allow: (rules.allow || []).map(rule) }));

  const srv = await startServer({ archiveDir: dir, port: 0 });
  const ask = async (method, url, body) => {
    const res = await fetch(`http://${srv.host}:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const text = await res.text();
    assert.ok(res.ok, `${method} ${url}: ${text.slice(0, 200)}`);
    return text;
  };
  const set = (allowAgents, ...folders) => ask('PUT', '/api/notes/privacy', { folders: folders.map((folder) => ({ folder, allowAgents })) });
  const move = (from, to) => ask('POST', '/api/notes/move', { from, to });
  const rulesNow = async () => (await readPrivacyDoc(dir)).allow.map((x) => x.ref).join(' ');

  /** What reaches an agent, by each way there is: `{ way: words }`. */
  const ways = async () => {
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const tool = async (name, args) => JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
    const files = (await fs.readdir(at(''), { recursive: true })).filter((x) => x.endsWith('.md')).map((x) => x.replaceAll('\\', '/'));
    let read = '';
    for (const rel of files) read += (/The quince of (\w+)/.exec(await tool('read_passage', { ref: `note:${rel}` })) || [])[1] + ' ';
    const motifs = JSON.parse(await ask('GET', '/api/graph')).clusters.map((c) => c.name);
    told = '';
    await ask('POST', '/api/arrange', { agent: 'claude', request: 'Make it calm', place: 'graph', graph: 'planet', state: { theme: 'mordant', motifs, graphDescription: motifs.join('\n') } });
    assert.ok(told.length > 1000, 'the agent was asked');
    const out = { search: await tool('search_archive', { query: 'quince wall' }), list: await tool('list_notes', {}), read, graph: told, archive: JSON.stringify(await buildArchivePromptContext(dir, { place: 'reader' })) };
    await mcp.close?.();
    return Object.fromEntries(Object.entries(out).map(([way, words]) => [way, WORDS.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(words)).join(' ')]));
  };
  /** Of these words nothing reaches an agent, by any way; and every note named in `open` can be found, listed and read. */
  const kept = async (words, open, when) => {
    const now = await ways();
    for (const [way, came] of Object.entries(now)) for (const w of words) assert.ok(!came.split(' ').includes(w), `${when}: ${way} gives ${w} (${came})`);
    for (const way of ['search', 'list', 'read']) for (const w of open) assert.ok(now[way].split(' ').includes(w), `${when}: ${way} does not give ${w} (${now[way]})`);
    return now;
  };
  try {
    await run({ dir, at, ask, set, move, rulesNow, kept });
  } finally {
    await srv.close();
    closeNoteIndex(dir);
    closeArchiveIndex(dir);
  }
}
const SHUT = { items: ['note-folder:Garnet', 'note-folder:Garnet/Beryl', 'note-folder:Harbour'] };
const ALL = ['Topaz', 'Onyx', 'Opal', 'Pearl', 'Tallow'];

try {
  await check('nothing private: every note comes by every way that gives notes, and the graph names the folders', () =>
    made('open', { items: [] }, async ({ kept }) => {
      const now = await kept([], ALL, 'All open');
      assert.match(now.graph, /Garnet.*Fenwick/);
    }));

  await check('the inner folder opened first, then the one around it: closed again, all in it is private', () =>
    made('close', SHUT, async ({ set, rulesNow, kept }) => {
      await kept(['Garnet', 'Beryl', 'Topaz', 'Onyx', 'Opal', 'Harbour', 'Pearl'], ['Tallow'], 'As it was');
      await set(true, 'Garnet/Beryl');
      await kept(['Opal', 'Pearl'], ['Topaz', 'Onyx', 'Tallow'], 'The inner one opened');
      await set(true, 'Garnet');
      await kept(['Pearl'], ['Topaz', 'Onyx', 'Opal'], 'Both open');
      const left = await rulesNow();
      await set(false, 'Garnet');
      await kept(['Garnet', 'Beryl', 'Topaz', 'Onyx', 'Opal', 'Harbour', 'Pearl'], ['Tallow'], 'Closed again');
      assert.equal(left, '');
    }));

  await check('the same, then moved into a private folder: private; and so is one note opened by itself first', () =>
    made('move', { items: ['all:linked-notes'] }, async ({ ask, set, move, rulesNow, kept }) => {
      await ask('POST', '/api/privacy/exclusions', { ref: 'note:Garnet/Opal.md', allow: true });
      await set(true, 'Garnet/Beryl');
      await kept(['Pearl', 'Tallow'], ['Topaz', 'Onyx', 'Opal'], 'Each by itself');
      await set(true, 'Garnet');
      const left = await rulesNow();
      await move('Garnet/Beryl', 'Harbour/Beryl');
      await move('Garnet/Opal.md', 'Harbour/Opal.md');
      await kept(['Beryl', 'Topaz', 'Onyx', 'Opal', 'Harbour', 'Pearl', 'Tallow'], [], 'Moved');
      assert.equal(left, 'note-folder:Garnet');
    }));

  await check('opened in a private folder: another name keeps it open, another private folder does not', () =>
    made('shown', { ...SHUT, allow: ['note-folder:Garnet/Beryl', 'note:Garnet/Opal.md'], items: ['note-folder:Garnet', 'note-folder:Harbour'] }, async ({ move, rulesNow, kept }) => {
      await kept(['Pearl'], ['Topaz', 'Onyx', 'Opal'], 'Opened');
      await move('Garnet/Beryl', 'Garnet/Beryls');
      await move('Garnet', 'Agate');
      await kept(['Pearl'], ['Topaz', 'Onyx', 'Opal'], 'Another name');
      await move('Agate/Beryls', 'Harbour/Beryls');
      await move('Agate/Opal.md', 'Harbour/Opal.md');
      await kept(['Topaz', 'Onyx', 'Opal', 'Pearl', 'Harbour'], ['Tallow'], 'Another private folder');
      assert.equal(await rulesNow(), '');
    }));

  await check('moved into an open folder and from there into a private one: private', () =>
    made('through', { items: ['note-folder:Garnet', 'note-folder:Harbour'], allow: ['note-folder:Garnet/Beryl'] }, async ({ move, kept }) => {
      await move('Garnet/Beryl', 'Fenwick/Beryl');
      await kept(['Opal', 'Pearl'], ['Topaz', 'Onyx', 'Tallow'], 'In the open one');
      await move('Fenwick/Beryl', 'Harbour/Beryl');
      await kept(['Topaz', 'Onyx', 'Opal', 'Pearl', 'Harbour'], ['Tallow'], 'In the private one');
    }));

  await check('rules from before: what Settings did not show is gone when the app starts, and nobody reads more or less', () =>
    made('before', { items: ['note-folder:Harbour'], allow: ['note-folder:Garnet', 'note-folder:Garnet/Beryl', 'note:Garnet/Opal.md'] }, async ({ dir, ask, kept, rulesNow }) => {
      await learnNoteRules(dir);
      assert.equal(await rulesNow(), '');
      await kept(['Pearl', 'Harbour'], ['Topaz', 'Onyx', 'Opal', 'Tallow'], 'Started');
      await ask('POST', '/api/privacy/exclusions', { ref: 'all:linked-notes' });
      await kept(WORDS, [], 'All private');
    }));

  await check('another program moves a private folder into a private one: what was open in it is private; another name keeps it open', () =>
    made('outside', { items: ['note-folder:Garnet', 'note-folder:Harbour'], allow: ['note-folder:Garnet/Beryl'] }, async ({ dir, at, kept }) => {
      await learnNoteRules(dir);
      await fs.rename(at('Garnet'), at('Agate'));
      await kept(['Opal', 'Pearl'], ['Topaz', 'Onyx', 'Tallow'], 'Another name');
      await fs.rename(at('Agate'), at('Harbour/Agate'));
      await kept(['Beryl', 'Topaz', 'Onyx', 'Opal', 'Pearl', 'Harbour'], ['Tallow'], 'Moved');
    }));

  await check('the index still has the name from before, and the rule went along already: neither the list nor the graph says it', () =>
    made('late', { items: ['note-folder:Garnet'] }, async ({ dir, at, ask }) => {
      await learnNoteRules(dir);
      const graph = JSON.parse(await ask('GET', '/api/graph'));
      const groups = async () => [...(await privateGroups(dir, graph))].map((i) => graph.clusters[i].name);
      const list = async () => (await listAllowedLinkedNotes(dir, await getExclusions(dir), null)).notes.map((n) => n.path);
      assert.deepEqual([await list(), await groups()], [['Fenwick/Tallow.md', 'Harbour/Pearl.md'], ['Garnet']]);
      await fs.rename(at('Garnet'), at('Agate'));
      await learnNoteRules(dir);
      assert.deepEqual([await list(), await groups()], [['Fenwick/Tallow.md', 'Harbour/Pearl.md'], ['Garnet']], 'Another name');
    }));

  await check('any rules at all: without the hidden ones every note and folder is as private as with them, and none is left', () => {
    let seed = 7;
    const any = (list) => list[(seed = (seed * 48271) % 2147483647) % list.length];
    const folders = ['.', 'A', 'A/B', 'A/B/C', 'D', 'D/E'];
    const names = ['Top.md', ...folders.slice(1).flatMap((f) => [`${f}/One.md`, `${f}/One (Ann's conflicted copy 2026-01-01).md`])];
    const refs = [...folders.map((f) => `note-folder:${f}`), ...names.map((n) => `note:${n}`)];
    let hidden = 0;
    for (let round = 0; round < 4000; round++) {
      const some = (from, most) => [...new Set(Array.from({ length: any([...Array(most + 1).keys()]) }, () => any(from)))].map((ref) => ({ ref }));
      const rules = { items: some([...refs, 'all:linked-notes', 'all:notes', 'all:memory'], 4), allow: some(refs, 6) };
      const less = withoutHidden(rules);
      hidden += rules.allow.length - less.allow.length;
      const say = (r) => JSON.stringify([...names.map((n) => evaluateAgentAccess(r, n).allowed), ...folders.map((f) => evaluateAgentAccess(r, f, { isFolder: true }).allowed)]);
      assert.equal(say(less), say(rules), `with ${JSON.stringify(rules)}`);
      assert.equal(withoutHidden(less), less);
      const shut = new Set(rules.items.map((x) => x.ref));
      for (const x of less.allow.filter((y) => !shut.has(y.ref))) {
        const without = { items: rules.items, allow: less.allow.filter((y) => y !== x) };
        const isFolder = x.ref.startsWith('note-folder:');
        assert.equal(evaluateAgentAccess(without, x.ref.slice(x.ref.indexOf(':') + 1), { isFolder }).allowed, false, `${x.ref} is hidden in ${JSON.stringify(less)}`);
      }
    }
    assert.ok(hidden > 1000, `only ${hidden} were hidden`);
  });
} finally {
  resetAgentRunner();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
