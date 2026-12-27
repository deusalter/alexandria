// A folder may be open to agents. Its notes have to be known first.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { learnNoteRules } from '../server/notes/moved-outside.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { closeNoteIndex, syncNoteIndex } from '../server/notes/index-db.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { exclusionsForAgents, filterOutboundItems, previewOutbound, setExclusion } from '../server/memory/privacy.mjs';
import { reachOf } from '../server/team/novel.mjs';
import { privateGroups } from '../server/graph-private.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notes-reading-'));
const root = path.join(dir, 'memory', 'notes');
const stat = fs.stat;
const readFile = fs.readFile;
const readdir = fs.readdir;
try {
  await fs.mkdir(path.join(root, 'Coast'), { recursive: true });
  await setFoldersAgentAccess(dir, [{ folder: '', allowAgents: false }, { folder: 'Coast', allowAgents: true }]);
  await fs.writeFile(path.join(root, 'Unshared.md'), 'Unshared logbook.');
  assert.equal(await learnNoteRules(dir), true);
  const file = path.join(root, 'Coast', 'Visit.md');
  await fs.writeFile(file, 'Sandpipers flew across the inlet at noon.');
  await syncNoteIndex(dir);
  const novel = { id: 'ms-coast', title: 'Coast', folders: ['Coast'] };
  const story = path.join(dir, 'manuscripts', novel.id);
  await fs.mkdir(story, { recursive: true });
  await fs.writeFile(path.join(story, '01-day.md'), 'By the sea.');
  await fs.writeFile(path.join(story, 'manuscript.json'), JSON.stringify({ ...novel, kind: 'novel', chapters: [{ n: 1, file: '01-day.md', title: 'Day' }] }));
  const agent = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
  const ask = async (name, args) => {
    const response = await agent.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    assert.ok(response.result);
    return JSON.stringify(response.result);
  };
  const read = () => ask('read_passage', { ref: 'note:Coast/Visit.md' });
  const list = () => ask('list_notes', { kind: 'linked-note' });
  const search = () => ask('search_archive', { query: 'inlet', kind: 'linked-note' });
  const item = { ref: 'note:Coast/Visit.md', kind: 'linked-note', text: 'Sandpipers' };
  async function outgoing(open) {
    const parts = await filterOutboundItems(dir, [item]);
    assert.equal(parts.allowed.length, Number(open));
    const preview = await previewOutbound(dir, { agent: 'claude', contextItems: [item] });
    assert.equal(preview.excluded.length, Number(!open));
    const reach = await reachOf(dir, novel, { n: 1 });
    assert.equal(reach.chapters[0].open, true);
    assert.equal(reach.notes.find(n => n.path === 'Coast/Visit.md').open, open);
    const hidden = await privateGroups(dir, { clusters: [{}, {}], nodes: [{ cluster: 1, ref: item.ref }] });
    assert.deepEqual([...hidden], open ? [] : [1]);
  }
  // Hold the first read until the team has asked. Only a completed answer
  // can leave, and the first answer in this case is a failed read.
  const began = Promise.withResolvers(), release = Promise.withResolvers();
  let waiting = 0;
  fs.stat = (at, opts) => {
    if (at === file && opts?.bigint) {
      waiting++;
      began.resolve();
      return release.promise.then(() => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
    }
    return stat(at, opts);
  };
  const firstList = reachOf(dir, novel, { n: 1 });
  await Promise.race([began.promise, firstList.then(() => assert.fail('answered before the first read'))]);
  let answered = false;
  firstList.then(() => { answered = true; });
  await new Promise(setImmediate);
  assert.equal(answered, false);
  release.resolve();
  assert.equal((await firstList).notes.find(n => n.path === 'Coast/Visit.md').open, false);
  for (const how of [read, list, search]) {
    const before = waiting;
    const result = await how();
    assert.ok(waiting > before);
    assert.ok(!/sandpipers|logbook/i.test(result), how.name);
  }
  await outgoing(false);
  fs.stat = stat;
  for (const how of [read, list, search]) {
    const result = await how();
    assert.ok(/sandpipers/i.test(result) && !/logbook/i.test(result), how.name);
  }
  await outgoing(true);
  // The directory itself may still be coming, even after one successful visit.
  fs.readdir = (at, opts) => at === path.dirname(file)
    ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }))
    : readdir(at, opts);
  assert.ok(!/sandpipers/i.test(await read()));
  assert.doesNotMatch(await list(), /busy|isError":true|sandpipers/i);
  await outgoing(false);
  fs.readdir = readdir;
  await outgoing(true);
  const first = path.join(root, 'Unshared.md');
  await fs.writeFile(first, 'We counted five small boats sailing into the bay.');
  const second = path.join(root, 'Coast', 'Boats.md');
  await fs.copyFile(first, second);
  fs.readFile = (at, ...args) => at === first
    ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }))
    : readFile(at, ...args);
  assert.equal(await learnNoteRules(dir), false);
  fs.readFile = readFile;
  assert.equal(await learnNoteRules(dir), true);
  assert.equal((await filterOutboundItems(dir, [{ ...item, ref: 'note:Coast/Boats.md' }])).allowed.length, 0);
  await outgoing(true);
  const pages = path.join(dir, 'memory', 'yours');
  await fs.mkdir(pages, { recursive: true });
  const page = path.join(pages, '2026-01-04.md');
  await fs.writeFile(page, 'Morning.');
  await setExclusion(dir, 'h-2026-01-04');
  const cache = path.join(dir, '.alexandria', 'entry-prints.json');
  await fs.writeFile(cache, '{"seen":[');
  const reading = async () => (await exclusionsForAgents(dir)).items.some(x => x.ref === 'all:memory');
  assert.equal(await reading(), false);
  const rebuilt = JSON.parse(await fs.readFile(cache, 'utf8'));
  assert.deepEqual(rebuilt.seen, ['2026-01-04.md']);
  assert.ok(rebuilt.files['2026-01-04.md'].hash);
  assert.equal(await fs.readFile(page, 'utf8'), 'Morning.');
  fs.readdir = (at, opts) => at === pages
    ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }))
    : readdir(at, opts);
  assert.equal(await reading(), true);
  fs.readdir = readdir;
  assert.equal(await reading(), false);
  await fs.writeFile(page, 'In the morning.');
  fs.readFile = (at, ...args) => at === page
    ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }))
    : readFile(at, ...args);
  assert.equal(await reading(), true);
  fs.readFile = readFile;
  await fs.writeFile(page, 'The next morning.');
  assert.equal(await reading(), false);
  console.log('PASS agents wait for a finished read of the archive');
} finally {
  fs.readFile = readFile;
  fs.stat = stat;
  fs.readdir = readdir;
  closeNoteIndex(dir);
  closeArchiveIndex(dir);
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log('failed: 0');
