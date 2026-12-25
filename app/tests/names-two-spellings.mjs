#!/usr/bin/env node
// One comparison for the names of notes, however an accent is written: é as one sign, or as an e with a sign after it. The
// files here are spelled the one way and the rules the other. Made-up notes only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { getExclusions, matchExclusion } from '../server/memory/privacy.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { evaluateAgentAccess, movedRules, readPrivacyDoc } from '../server/notes/privacy.mjs';
import { openedName, sameName } from '../server/notes/same-name.mjs';
import { joinRules } from '../server/sync/rules.mjs';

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
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-spellings-'));
const one = (s) => s.normalize('NFC'), two = (s) => s.normalize('NFD');
const rule = (ref) => ({ ref, kind: 'item', label: '', added: '2026-05-01' });
/** Each note has a word of its own, by which it is known wherever it comes. */
const NOTES = { 'Café.md': 'quartz', 'Señal.md': 'agate', 'Été/Plan.md': 'garnet', 'Été/Über/Öl.md': 'topaz', 'Harbour.md': 'onyx' };
const WORDS = Object.values(NOTES);

/** An archive whose files are spelled by `file`, with these rules, and its server. */
async function made(name, file, { items = [], allow = [] }, run) {
  const dir = path.join(tmp, name), at = (rel) => path.join(dir, 'memory', 'notes', file(rel));
  const put = async (to, words) => { await fs.mkdir(path.dirname(to), { recursive: true }); await fs.writeFile(to, words); };
  for (const [rel, word] of Object.entries(NOTES)) await put(at(rel), `# ${path.basename(rel, '.md')}\n\nThe quince of ${word} stood by the wall for a very long time.\n`);
  await put(path.join(dir, 'privacy', 'exclusions.json'), JSON.stringify({ version: 1, items: items.map(rule), allow: allow.map(rule) }));
  const srv = await startServer({ archiveDir: dir, port: 0 });
  const ask = async (method, url, body) => {
    const res = await fetch(`http://${srv.host}:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }), text = await res.text();
    assert.ok(res.ok, `${method} ${url}: ${text.slice(0, 200)}`);
    return JSON.parse(text);
  };
  /** The words that come by searching, by listing, by reading each note under either spelling, and by the two ways to ask a rule. */
  const come = async () => {
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' }), files = (await fs.readdir(path.join(dir, 'memory', 'notes'), { recursive: true })).map((x) => x.replaceAll('\\', '/')).filter((x) => x.endsWith('.md'));
    const tool = async (name, args) => JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })), of = (text) => WORDS.filter((w) => text.includes(w)).sort().join(' ');
    const wordOf = async (rel) => /quince of (\w+)/.exec(await fs.readFile(path.join(dir, 'memory', 'notes', rel), 'utf8'))[1];
    let read = '', list = '', asked = '', sent = '';
    for (const rel of files) for (const s of [one, two]) read += await tool('read_passage', { ref: `note:${s(rel)}` });
    const listed = await tool('list_notes', {}), doc = await readPrivacyDoc(dir), rules = await getExclusions(dir);
    for (const rel of files) {
      const word = await wordOf(rel);
      if (listed.includes(rel)) list += word;
      if (evaluateAgentAccess(doc, rel).allowed) asked += word;
      if (!matchExclusion(rules, `note:${rel}`)) sent += word;
    }
    const out = { search: of(await tool('search_archive', { query: 'quince wall' })), read: of(read), list: of(list), asked: of(asked), sent: of(sent) };
    await mcp.close?.();
    return out;
  };
  const only = async (words, when) => { for (const [way, came] of Object.entries(await come())) assert.equal(came, [...words].sort().join(' '), `${when}: ${way}`); };
  const refs = async () => { const { items, allow } = await readPrivacyDoc(dir); return { items: items.map((x) => x.ref), allow: allow.map((x) => x.ref) }; };
  try {
    await run({ dir, ask, only, refs, file });
  } finally {
    await srv.close();
    closeNoteIndex(dir);
    closeArchiveIndex(dir);
  }
}
const SHUT = ['note:Café.md', 'note:Señal.md', 'note-folder:Été'];

try {
  await check('two spellings of one name are one name; another accent is another name', () => {
    for (const s of ['Café', 'ÉTÉ/Über', 'Ångström', 'が', '한글', 'край']) assert.equal(sameName(one(s)), sameName(two(s)), s);
    assert.notEqual(sameName('Cafe'), sameName('Café'));
    assert.equal(openedName(two('Café')) === openedName(one('Café')), process.platform === 'darwin');
  });

  for (const [name, file, written] of [['files in two signs, rules in one', two, one], ['files in one sign, rules in two', one, two]]) {
    await check(`${name}: they are about the same notes`, () =>
      made(file === two ? 'two' : 'one', file, { items: SHUT.map(written) }, async ({ ask, only, refs }) => {
        await only(['onyx'], 'As it was');
        // Changed under the name the file has: the rule of the other spelling goes, and none is left behind.
        await ask('PUT', '/api/notes/privacy', { folder: file('Été'), allowAgents: true });
        await only(['onyx', 'garnet', 'topaz'], 'The folder');
        await ask('DELETE', `/api/privacy/exclusions?ref=${encodeURIComponent(file('note:Café.md'))}`);
        await only(['onyx', 'garnet', 'topaz', 'quartz'], 'One note');
        await ask('POST', '/api/privacy/exclusions', { ref: file('note:Señal.md'), allow: true });
        await only(WORDS, 'Another');
        assert.deepEqual(await refs(), { items: [], allow: [] });
        await ask('PUT', '/api/notes/privacy', { folder: file('Été'), allowAgents: false });
        await ask('PUT', '/api/notes/privacy', { folder: written('Été'), allowAgents: false });
        assert.equal((await refs()).items.length, 1, 'one rule for one folder');
        await only(['onyx', 'agate', 'quartz'], 'The folder again');
      }));

    await check(`${name}: they follow another name`, () =>
      made(file === two ? 'two-moved' : 'one-moved', file, { items: [...SHUT, 'note:Été/Über/Öl.md'].map(written) }, async ({ ask, only, refs }) => {
        await ask('POST', '/api/notes/move', { from: file('Café.md'), to: 'Tavern.md' });
        await ask('POST', '/api/notes/move', { from: file('Été'), to: 'Summer' });
        await only(['onyx'], 'Moved');
        assert.deepEqual((await refs()).items.filter((x) => /Tavern|Summer/.test(x)).map(one).sort(), [one('note:Summer/Über/Öl.md'), 'note-folder:Summer', 'note:Tavern.md'].sort((a, b) => (a < b ? -1 : 1)));
      }));
  }

  await check('the rest of a path is kept whole when its beginning is spelled another way', () => {
    const { items } = movedRules({ items: [rule(two('note-folder:Été/Über')), rule(two('note:Été/Plan.md')), rule('note:Étéé/Plan.md')], allow: [] }, one('Été'), 'Summer', true);
    assert.deepEqual(items.map((x) => x.ref), [`note-folder:Summer/${two('Über')}`, 'note:Summer/Plan.md', 'note:Étéé/Plan.md']);
  });

  await check('a permission is about the file it names', () => {
    const doc = { items: [rule('all:linked-notes')], allow: [rule(one('note:Café.md'))] };
    assert.equal(evaluateAgentAccess(doc, one('Café.md')).allowed, true);
    assert.equal(evaluateAgentAccess(doc, two('Café.md')).allowed, process.platform === 'darwin');
    assert.equal(matchExclusion(doc, two('note:Café.md')) === null, process.platform === 'darwin');
  });

  await check('the rules of two computers are about the same notes', () => {
    for (const [a, b] of [[one, two], [two, one]]) {
      const joined = joinRules({ items: [rule(a('note:Café.md')), rule(a('note-folder:Été'))], allow: [] }, { items: [rule(b('note:Café.md'))], allow: [rule(b('note-folder:Été'))] });
      assert.deepEqual([joined.items.map((x) => sameName(x.ref)), joined.allow], [[sameName('note-folder:Été'), sameName('note:Café.md')], []]);
    }
  });
} finally {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
