// Archives for the checks of the names that private notes had. Made-up notes only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { filterPriorTurnsForPrivacy } from '../../server/agents/threads.mjs';
import { ensureArchiveLayout } from '../../server/archive.mjs';
import { createMcpDispatcher } from '../../server/mcp/server.mjs';
import { addMemoryEntry } from '../../server/memory/index.mjs';
import { recordOutbound } from '../../server/memory/privacy.mjs';
import { closeAllNoteIndexes } from '../../server/notes/index-db.mjs';
import { setFoldersAgentAccess } from '../../server/notes/privacy.mjs';

let failed = 0;
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-former-names-')));
export const LINKS = 'Kept [[Quincewood]], [[Shut/Deep/Quincewood|about Quincewood]] and [there](../Shut/Deep/Quincewood.md).\n\n[Quince sums]: ../Shut/Quince sums.xlsx "Quince sums"\ncover:: Shut/Quince sums.xlsx';
export const HIDDEN = 'Kept [[…]], [[…]] and [there](…).\n\n[…]: …\ncover:: …';
let count = 0;

const checks = [], last = [];
/** With an archive that has a closed folder, an open page that links into it, and an agent that has read it once. */
export const check = (name, fn) => checks.push(() => run(name, fn));
/** The same for one that changes the clock, which all of them share: these come last, one after another. */
export const checkAlone = (name, fn) => last.push(() => run(name, fn));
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
export const TWO = ['Shut/Deep/Quincewood.md', 'Shut/Quince sums.xlsx'];

/** What an agent was sent of a closed note while it was open, and remembers of it, is not told again. `turn(at)` is one that drew on it. */
export async function drewOn(dir, call, ref, words) {
  await addMemoryEntry(dir, 'claude', { claim: 'Someone keeps a zebrawood orchard.', evidence: [{ ref, quote: words }], sure: 0.6 }, { stands: true });
  assert.match(await call('list_own_memory', {}), /zebrawood/, 'while it is open');
  const turnOf = async () => {
    const { id } = await recordOutbound(dir, { agent: 'claude', items: [{ kind: 'linked-note', ref, title: 'Quincewood', text: words }] });
    return { id: `turn-${id}`, by: 'claude', text: 'There seem to be fruit trees.', at: new Date().toISOString(), outboundId: id };
  };
  const kept = async (turn) => (await filterPriorTurnsForPrivacy(dir, { id: 'c-1' }, [turn])).allowed.length;
  const turn = await turnOf();
  assert.equal(await kept(turn), 1, 'a turn while it is open');
  const silent = async (when) => {
    assert.doesNotMatch(await call('list_own_memory', {}), /zebrawood|quince/i, `${when}: what it remembers`);
    assert.equal(await kept(turn), 0, `${when}: an earlier turn`);
  };
  return { silent, turnOf, kept };
}

/** Runs what `check` was given, four at a time, and ends the test. */
export async function runChecks() {
  try {
    await Promise.all([1, 2, 3, 4].map(async () => { while (checks.length) await checks.shift()(); }));
    for (const one of last) await one();
  } finally {
    closeAllNoteIndexes();
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} // the system may hold a file a moment longer
  }
  console.log(`failed: ${failed}`);
  process.exit(failed ? 1 : 0);
}
