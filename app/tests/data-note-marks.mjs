#!/usr/bin/env node
// A mark or a note that you keep from agents stays kept when it gets another id: two versions of it kept after a
// sync, two notes of two computers that had one id, and a removed one that comes back when its id is taken.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { getExclusions, isExcluded, listAlike, setAllowance, setExclusion } from '../server/memory/index.mjs';
import { listSyncConflicts, reconcileSyncArchive, resolveSyncConflict } from '../server/sync/engine.mjs';
import { previewConversationOutbound } from '../server/agents/threads.mjs';
import { deleteAnnotation, restoreAnnotation } from '../server/writes.mjs';

let failed = 0;
const made = [];
const FILE = 'notes/w-quay.jsonl';
const OTHER = 'notes/w-quay.sync-conflict-20261222-101010-ABCDEFG.jsonl';
const row = (id, note, quote = 'stone quay', start = 4) => ({
  id, date: '2025-01-02', kind: 'note', workId: 'w-quay', textId: 't-quay-1', target: 't-quay-1:1', targetType: 'block', quote, start, end: start + quote.length, note, motifs: [], links: [],
});

async function check(name, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-note-marks-'));
  made.push(dir);
  const put = async (rel, text) => {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  };
  try {
    await put('books/w-quay/meta.json', JSON.stringify({ id: 'w-quay', title: 'The Quay', author: 'Ann Marsh', texts: ['t-quay-1'] }));
    await put('books/w-quay/text/001.json', JSON.stringify({ id: 't-quay-1', workId: 'w-quay', n: 1, title: 'One', blocks: [{ type: 'p', text: 'The stone quay held the river. The gulls went over it twice.' }] }));
    await fn({
      dir,
      put,
      rows: (rel, ...rows) => put(rel, rows.map((r) => `${JSON.stringify(r)}\n`).join('')),
      notes: async () => (await fs.readFile(path.join(dir, FILE), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    });
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}
/** The notes whose words an agent finds. */
const told = async (dir, words) => {
  const srv = await startServer({ archiveDir: dir, port: 0 });
  const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
  try {
    const { result } = await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_archive', arguments: { query: 'zarf' } } });
    return words.filter((w) => JSON.stringify(result).includes(w));
  } finally {
    mcp.close?.();
    await srv.close();
  }
};

try {
  await check('two versions of a private note that are both kept are both private', async ({ dir, rows, notes }) => {
    await rows(FILE, row('a-001', 'zarf here'), row('a-002', 'zarf open', 'gulls', 35));
    await rows(OTHER, row('a-001', 'zarf there'));
    await setExclusion(dir, 'a-001');
    await reconcileSyncArchive(dir);
    const [conflict] = await listSyncConflicts(dir);
    await resolveSyncConflict(dir, conflict.id, { choice: 'keep-both' });
    const kept = await notes();
    assert.deepEqual(kept.map((n) => n.note).sort(), ['zarf here', 'zarf open', 'zarf there']);
    for (const n of kept) assert.equal(await isExcluded(dir, n.id), n.note !== 'zarf open', n.note);
    assert.deepEqual(await told(dir, ['zarf here', 'zarf there', 'zarf open']), ['zarf open']);

    const second = kept.find((n) => n.note === 'zarf there').id;
    assert.deepEqual(await listAlike(dir, await getExclusions(dir)), { [second]: 'a-001' });
    await setAllowance(dir, second);
    assert.equal(await isExcluded(dir, second), false);
    assert.equal(await isExcluded(dir, 'a-001'), true);
  });

  await check('two notes of two computers with one id: the private one stays private under its new id', async ({ dir, rows, notes }) => {
    await rows(FILE, row('a-001', 'zarf here'));
    await rows(OTHER, row('a-001', 'zarf there', 'gulls', 35));
    await setExclusion(dir, 'a-001');
    await reconcileSyncArchive(dir);
    const theirs = (await notes()).find((n) => n.note === 'zarf there');
    assert.notEqual(theirs.id, 'a-001');
    assert.equal(await isExcluded(dir, theirs.id), true);
    assert.deepEqual(await told(dir, ['zarf there']), []);
  });

  await check('a removed private note that comes back when another one has its id is private', async ({ dir, rows, put, notes }) => {
    await rows(FILE, row('a-001', 'another', 'gulls', 35));
    await put('.trash/one.jsonl', `${JSON.stringify(row('a-001', 'zarf back'))}\n`);
    await setExclusion(dir, 'a-001');
    const { annotation } = await restoreAnnotation(dir, 'a-001', { trash: 'one.jsonl', workId: 'w-quay' });
    assert.notEqual(annotation.id, 'a-001');
    assert.equal((await notes()).length, 2);
    assert.equal(await isExcluded(dir, annotation.id), true);
    assert.deepEqual(await told(dir, ['zarf back']), []);
  });

  await check('opening the one that has the old id leaves the other as it was, and so does taking its rule away', async ({ dir }) => {
    let sub = 0;
    for (const open of [setAllowance, (at, ref) => setExclusion(at, ref, false)]) {
      const atDir = path.join(dir, `case-${++sub}`);
      const subPut = async (rel, text) => {
        await fs.mkdir(path.dirname(path.join(atDir, rel)), { recursive: true });
        await fs.writeFile(path.join(atDir, rel), text);
      };
      const subRows = (rel, ...rs) => subPut(rel, rs.map((r) => `${JSON.stringify(r)}\n`).join(''));
      const subNotes = async () => (await fs.readFile(path.join(atDir, FILE), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
      await subPut('books/w-quay/meta.json', JSON.stringify({ id: 'w-quay', title: 'The Quay', author: 'Ann Marsh', texts: ['t-quay-1'] }));
      await subPut('books/w-quay/text/001.json', JSON.stringify({ id: 't-quay-1', workId: 'w-quay', n: 1, title: 'One', blocks: [{ type: 'p', text: 'The stone quay held the river. The gulls went over it twice.' }] }));
      await subRows(FILE, row('a-001', 'zarf public'));
      await subRows(OTHER, row('a-001', 'zarf secret', 'gulls', 35));
      await setExclusion(atDir, 'a-001');
      await reconcileSyncArchive(atDir);
      const secret = (await subNotes()).find((n) => n.note === 'zarf secret').id;
      await open(atDir, 'a-001');
      assert.equal(await isExcluded(atDir, 'a-001'), false);
      assert.equal(await isExcluded(atDir, secret), true);
      assert.deepEqual(await told(atDir, ['zarf public', 'zarf secret']), ['zarf public']);
      await setExclusion(atDir, 'a-001');
      await setExclusion(atDir, secret, false);
      assert.equal(await isExcluded(atDir, secret), false, 'It is opened by itself');
      assert.equal(await isExcluded(atDir, 'a-001'), true);
    }
  });

  await check('a removed private note is still private when it comes back after the one with the old id was opened', async ({ dir, rows, put, notes }) => {
    for (const open of [setAllowance, (at, ref) => setExclusion(at, ref, false)]) {
      await rows(FILE, row('a-001', 'zarf public'), row('a-001-0a1b2c', 'zarf secret', 'gulls', 35));
      await put('.trash/two.jsonl', `${JSON.stringify(row('a-001', 'zarf older', 'river', 25))}\n`);
      await put('.trash/before.jsonl', `${JSON.stringify({ ...row('a-001', 'zarf public'), motifs: ['sea'] })}\n`);
      await setExclusion(dir, 'a-001');
      const { trash } = await deleteAnnotation(dir, 'a-001-0a1b2c');
      await open(dir, 'a-001');
      assert.equal((await getExclusions(dir)).items.length, 2, 'What the open note was before is not another one');
      await restoreAnnotation(dir, 'a-001-0a1b2c', { trash, workId: 'w-quay' });
      const { annotation } = await restoreAnnotation(dir, 'a-001', { trash: 'two.jsonl', workId: 'w-quay' });
      assert.equal((await notes()).length, 3);
      for (const id of ['a-001-0a1b2c', annotation.id]) assert.equal(await isExcluded(dir, id), true, id);
      assert.equal(await isExcluded(dir, 'a-001'), false);
      assert.deepEqual(await told(dir, ['zarf public', 'zarf secret', 'zarf older']), ['zarf public']);
      await fs.writeFile(path.join(dir, 'privacy', 'exclusions.json'), '{"version":1,"items":[],"allow":[]}');
    }
  });

  await check('a removed private note is private when it comes back after the one that was opened is gone as well', async ({ dir, rows, put, notes }) => {
    await rows(FILE, row('a-001', 'zarf public'), row('a-002', 'zarf other', 'gulls', 35));
    // On the same words, on the same day, and it says something else.
    await put('.trash/two.jsonl', `${JSON.stringify(row('a-001', 'zarf secret'))}\n`);
    await setExclusion(dir, 'a-001');
    await setAllowance(dir, 'a-001');
    const { trash } = await deleteAnnotation(dir, 'a-001');
    const { annotation } = await restoreAnnotation(dir, 'a-001', { trash: 'two.jsonl', workId: 'w-quay' });
    assert.equal(await isExcluded(dir, annotation.id), true);
    const back = await restoreAnnotation(dir, 'a-001', { trash, workId: 'w-quay' });
    assert.equal(back.annotation.id, 'a-001');
    assert.equal(await isExcluded(dir, 'a-001'), false);
    assert.equal((await notes()).length, 3);
    assert.deepEqual(await told(dir, ['zarf public', 'zarf secret', 'zarf other']), ['zarf public', 'zarf other']);
  });

  await check('a turn that quotes a private note is not sent again after the note got another id', async ({ dir, rows, put, notes }) => {
    const words = 'my secret is buried under the third lamp post';
    await put('summons/s-01.json', JSON.stringify({
      id: 's-01', agent: 'claude', kind: 'conversation', title: 'Asked', startedAt: '2025-01-02T10:00:00Z', turns: [{ role: 'you', text: `What does this mean: "${words}"`, at: '2025-01-02T10:00:00Z' }],
    }));
    await rows(FILE, row('a-001', 'another'));
    await rows(OTHER, row('a-001', words, 'gulls', 35));
    await setExclusion(dir, 'a-001');
    await reconcileSyncArchive(dir);
    assert.equal((await notes()).length, 2);
    const seen = await previewConversationOutbound(dir, { agent: 'claude', prompt: 'go on', threadId: 's-01' });
    assert.deepEqual(seen.excluded.map((x) => x.matchedExclusion), ['a-001']);
    assert.ok(!JSON.stringify(seen.willSend).includes(words));
  });

  await check('an ordinary note is not taken for a version of another', async ({ dir }) => {
    await setExclusion(dir, 'a-001');
    for (const id of ['a-0012', 'a-001-7f3a9c1e', 'a-hl-7f3a9c1e7f3a9c1e', 'a-002-abc123']) assert.equal(await isExcluded(dir, id), false, id);
  });
} finally {
  for (const dir of made) await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
