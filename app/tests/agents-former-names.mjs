#!/usr/bin/env node
// A private note that was deleted, or has another name now, is still linked by its old one from open pages. An agent
// reads, lists and finds those pages without that name. Made-up notes only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { streamAgentReply } from '../server/agents/cli.mjs';
import { filterPriorTurnsForPrivacy } from '../server/agents/threads.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { recordOutbound, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { moveNoteOrFolder, trashPath } from '../server/notes/store.mjs';

let failed = 0;
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-former-names-')));
const LINKS = 'Kept [[Quincewood]], [[Shut/Deep/Quincewood|about Quincewood]] and [there](../Shut/Deep/Quincewood.md).\n\n[Quince sums]: ../Shut/Quince sums.xlsx "Quince sums"\ncover:: Shut/Quince sums.xlsx';
const HIDDEN = 'Kept [[…]], [[…]] and [there](…).\n\n[…]: …\ncover:: …';
let count = 0;

/** An archive with a closed folder, an open page that links into it, and an agent that has read it once. */
const checks = [];
const check = (name, fn) => checks.push(() => run(name, fn));
async function run(name, fn) {
  const dir = path.join(root, String((count += 1))), at = (rel) => path.join(dir, 'memory', 'notes', ...rel.split('/'));
  const mcps = [], agent = () => { mcps.push(createMcpDispatcher({ archiveDir: dir, agent: 'claude' })); return mcps.at(-1); };
  const put = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
  try {
    await ensureArchiveLayout(dir);
    put('Open/Links.md', LINKS); put('Shut/Deep/Quincewood.md', 'The orchard behind the house. '.repeat(6)); put('Shut/Quince sums.xlsx', 'Made-up sums. '.repeat(9)); put('Shut/Other.md', 'Something else that stays. '.repeat(5));
    await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]);
    let mcp = agent();
    const call = async (tool, args) => (await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } })).result.content[0].text;
    const read = async (rel = 'Open/Links.md') => (await call('read_passage', { ref: `note:${rel}` })).replace(/^<[^>]*>\n|(?:\n\nLinks: note:[^\n]*)?\n<\/archive-material>$/g, '').trim();
    const quiet = async (when, byItself = false) => {
      assert.equal(await read(), HIDDEN, when);
      assert.doesNotMatch(await call('list_notes', { folder: 'Open' }), /quince/i, `${when}: the list`);
      const about = async (rel) => (await call('read_passage', { ref: `note:${rel}` })).replaceAll(rel, '…');
      // One that is private by itself is said to be private when it is asked for by its whole path.
      for (const rel of byItself ? [] : TWO) assert.equal(await about(rel), await about('Shut/Nowhere.md'), `${when}: asked for by its name`);
      assert.equal((await call('search_archive', { query: 'quincewood' })).replaceAll('quincewood', '…'), (await call('search_archive', { query: 'zqnowhere' })).replaceAll('zqnowhere', '…'), `${when}: a search finds it`);
    };
    await quiet('before');
    /** What is open is named again as soon as the list of notes has followed, a moment later. */
    const named = async (is) => {
      let now = '';
      for (let i = 0; i < 40 && !is.test(now); i++) { now = await read(); await new Promise((next) => setTimeout(next, 100)); }
      assert.match(now, is); return now;
    };
    await fn({ dir, at, put, call, read, named, quiet, again: () => { mcp = agent(); } });
    console.log(`PASS ${name}`);
  } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 900)}`); } finally { for (const one of mcps) await one.close(); }
}
const TWO = ['Shut/Deep/Quincewood.md', 'Shut/Quince sums.xlsx'];

try {
  check('deleted by another program', async ({ at, quiet, again }) => {
    for (const rel of TWO) fs.rmSync(at(rel));
    await quiet('at once'); again(); await quiet('another agent');
  });
  check('thrown away in the app', async ({ dir, quiet }) => {
    for (const rel of TWO) await trashPath(dir, rel);
    await quiet('then');
  });
  check('private by itself, and thrown away', async ({ dir, quiet }) => {
    for (const rel of TWO) await setExclusion(dir, `note:${rel}`, true);
    await setExclusion(dir, 'note-folder:Shut', false); await quiet('each by itself', true);
    for (const rel of TWO) await trashPath(dir, rel);
    await quiet('then', true);
  });
  check('its folder has another name, twice', async ({ at, quiet, again }) => {
    fs.renameSync(at('Shut'), at('Later')); await quiet('once'); again();
    fs.renameSync(at('Later'), at('Open/Inside')); await quiet('twice');
  });
  check('the files have other names', async ({ at, quiet }) => {
    fs.renameSync(at(TWO[0]), at('Shut/Plain.md')); fs.renameSync(at(TWO[1]), at('Open/Plain.xlsx')); await quiet('by another program');
    fs.renameSync(at('Shut/Plain.md'), at('Shut/Plainer.md')); await quiet('once more');
  });
  check('moved in the app, where a link was not changed with it', async ({ dir, quiet }) => {
    await moveNoteOrFolder(dir, TWO[0], 'Shut/Plain.md', { updateLinks: false }); await quiet('the note');
    await moveNoteOrFolder(dir, 'Shut', 'Later', { updateLinks: false }); await quiet('its folder');
  });
  check('the app asks an agent before it has seen the new name', async ({ dir, at }) => {
    const sent = async () => { let got = ''; await streamAgentReply({ agent: 'claude', archiveDir: dir, prompt: `Earlier in this conversation:\n${LINKS}`, runner: async ({ prompt }) => { got = prompt; return 'Yes.'; } }); return got.split('\n').slice(1).join('\n'); };
    assert.equal(await sent(), HIDDEN, 'before');
    fs.renameSync(at('Shut'), at('Later')); assert.equal(await sent(), HIDDEN, 'its folder');
    fs.rmSync(at('Later/Deep/Quincewood.md')); assert.equal(await sent(), HIDDEN, 'deleted');
  });
  check('an earlier turn that drew on it, and what an agent remembers of it', async ({ dir, at, call, read, again }) => {
    await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: true }]);
    await call('add_own_memory', { claim: 'Someone keeps a zebrawood orchard.', evidence: [{ ref: `note:${TWO[0]}`, quote: 'The orchard behind the house.' }], sure: 0.6 });
    assert.match(await call('list_own_memory', {}), /zebrawood/, 'while it is open');
    const { id } = await recordOutbound(dir, { agent: 'claude', items: [{ kind: 'linked-note', ref: `note:${TWO[0]}`, title: 'Quincewood', text: 'The orchard behind the house.' }] });
    const turns = [{ id: 'turn-1', by: 'claude', text: 'There seem to be fruit trees.', at: new Date().toISOString(), outboundId: id }];
    const kept = async () => (await filterPriorTurnsForPrivacy(dir, { id: 'c-1' }, turns)).allowed.length;
    assert.equal(await kept(), 1, 'a turn while it is open');
    await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]);
    const silent = async (when) => { const got = await call('list_own_memory', {}); assert.doesNotMatch(got, /zebrawood|quince/i, `${when}: what it remembers`); assert.equal(await kept(), 0, `${when}: an earlier turn`); };
    await silent('closed');
    fs.renameSync(at('Shut'), at('Later')); await silent('its folder'); again();
    fs.renameSync(at('Later/Deep/Quincewood.md'), at('Later/Plain.md')); await silent('the note');
    fs.rmSync(at('Later/Plain.md')); await silent('deleted');
  });
  check('what you open again is named again, by its old name too', async ({ dir, at, read, named }) => {
    fs.renameSync(at('Shut'), at('Later')); await read();
    await setFoldersAgentAccess(dir, [{ folder: 'Later', allowAgents: true }]); assert.equal(await named(/^Kept \[\[Quincewood\]\].*sums\.xlsx$/s), LINKS);
  });
  check('and so is one you open by itself', async ({ dir, at, read, named }) => {
    fs.renameSync(at(TWO[0]), at('Shut/Plain.md')); await read();
    await setAllowance(dir, 'note:Shut/Plain.md', true); await named(/^Kept \[\[Quincewood\]\]/);
  });
  check('an open page may have the name a private one had', async ({ at, put, read, named }) => {
    fs.rmSync(at(TWO[0])); await read(); put('Open/Quincewood.md', 'Open, and written later.');
    await named(/^Kept \[\[Quincewood\]\], \[\[…\]\]/);
  });
  await Promise.all([1, 2, 3, 4].map(async () => { while (checks.length) await checks.shift()(); }));
} finally {
  closeAllNoteIndexes();
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} // the system may hold a file a moment longer
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
