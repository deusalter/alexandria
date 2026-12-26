#!/usr/bin/env node
// An earlier day of one page comes back in turn with whatever else writes that page, so that what you save at that moment
// stays. And a mark that is private now does not come back open under the name it had. Made-up archives only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, listHistoryDays, restorePageVersion } from '../server/history/engine.mjs';
import { contentRevision } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { withManuscriptLock } from '../server/manuscripts/paths.mjs';
import { isExcluded, keepPrivateBack, setExclusion } from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes, enqueueArchiveOp } from '../server/notes/index-db.mjs';
import { archiveQueueKey, createManuscript, enqueueWrite, saveManuscriptChapter } from '../server/writes.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
};
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-in-turn-'));
const archive = async (name) => {
  const dir = path.join(tmp, name);
  await ensureArchiveLayout(dir);
  return dir;
};

try {
  const pages = {
    'a chapter': async (dir) => {
      const { manuscript } = await createManuscript(dir, { title: 'Salt' });
      await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'The Quay', text: 'Before.\n' });
      const [file] = (await fs.readdir(path.join(dir, 'manuscripts', manuscript.id))).filter((n) => /^0*1.*\.md$/.test(n));
      return { rel: `manuscripts/${manuscript.id}/${file}`, turn: (fn) => withManuscriptLock(dir, manuscript.id, fn) };
    },
    'a day': async (dir) => ({ rel: 'memory/yours/2026-05-01.md', turn: (fn) => enqueueWrite(archiveQueueKey(dir, 'memory::yours'), fn) }),
    'a linked note': async (dir) => ({ rel: 'memory/notes/Harbour.md', turn: (fn) => enqueueArchiveOp(dir, fn) }),
  };
  for (const [what, make] of Object.entries(pages)) {
    await check(`${what} that is saved while an earlier day of it comes back keeps what was saved`, async () => {
      const dir = await archive(what.replace(/\s/g, '-'));
      const { rel, turn } = await make(dir);
      const at = path.join(dir, ...rel.split('/'));
      await fs.mkdir(path.dirname(at), { recursive: true });
      await fs.writeFile(at, 'Before.\n');
      const day = await captureArchiveSnapshot(dir, { name: 'then' });
      await fs.writeFile(at, 'Now.\n');
      const kept = async () => (await listHistoryDays(dir)).days?.length ?? (await listHistoryDays(dir)).length;
      const were = await kept();
      // Somebody's turn to write, who saves once the page as it stands has been kept.
      const saving = turn(async () => {
        const until = Date.now() + 10_000;
        while ((await kept()) === were && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
        await fs.writeFile(at, 'Saved just now.\n');
      });
      const back = restorePageVersion(dir, { relPath: rel, versionId: `snap:${day.id}` });
      const [, came] = await Promise.allSettled([saving, back]);
      assert.equal(await fs.readFile(at, 'utf8'), 'Saved just now.\n');
      assert.equal(came.reason?.statusCode, 409, 'it says that it has changed');
      await restorePageVersion(dir, { relPath: rel, versionId: `snap:${day.id}` });
      assert.equal(await fs.readFile(at, 'utf8'), 'Before.\n', 'and comes back when nobody writes');
    });
  }

  await check('a day you save in the app while an earlier one comes back is not written over, nor is one that needs an entry of its own', async () => {
    const dir = await archive('day-in-the-app'), rel = 'memory/yours/2026-05-02-harbour.md', at = path.join(dir, ...rel.split('/'));
    const text = (body) => `---\ndate: 2026-05-02\ntitle: Harbour\n---\n\n${body}`;
    await fs.mkdir(path.dirname(at), { recursive: true });
    await fs.writeFile(at, text('Before.\n'));
    const day = await captureArchiveSnapshot(dir, { name: 'then' });
    await fs.writeFile(at, text('Now.\n'));
    const srv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const url = `http://${srv.host}:${srv.port}`, headers = { 'content-type': 'application/json', origin: url, ...(srv.token ? { authorization: `Bearer ${srv.token}` } : {}) };
      const { memories = [] } = await (await fetch(`${url}/api/archive`, { headers })).json(), id = memories.find((m) => m.title === 'Harbour')?.id || 'h-2026-05-02';
      const save = (body, was, more = {}) => fetch(`${url}/api/memory/${id}`, { method: 'PUT', headers, body: JSON.stringify({ body, was, ...more }) });
      let go, saved = false;
      const held = enqueueWrite(archiveQueueKey(dir, 'memory::yours'), () => new Promise((r) => { go = r; }));
      const saving = save('Saved just now.\n', 'Now.\n').then((r) => { saved = true; return r; });
      const back = restorePageVersion(dir, { relPath: rel, versionId: `snap:${day.id}` }).then(() => 200, (e) => e.statusCode);
      await new Promise((r) => setTimeout(r, 300)); // long enough for one that does not wait
      assert.equal(saved, false, 'it waits for its turn');
      go();
      await held;
      assert.equal((await saving).status, 200);
      assert.equal(await back, 409);
      assert.match(await fs.readFile(at, 'utf8'), /Saved just now\./);
      assert.equal((await save('In another window.\n', 'Long ago.\n', { beside: '2026-05-02' })).status, 200);
      const all = await Promise.all((await fs.readdir(path.dirname(at))).map((n) => fs.readFile(path.join(path.dirname(at), n), 'utf8')));
      assert.deepEqual([all.length, all.filter((t) => t.includes('In another window.')).length, all.filter((t) => t.includes('Saved just now.')).length], [2, 1, 1]);
    } finally {
      await srv.close();
    }
  });

  await check('saving the words of a chapter alone gives it no title and no other file', async () => {
    const dir = await archive('untitled'), { manuscript } = await createManuscript(dir, { title: 'Salt' }), at = path.join(dir, 'manuscripts', manuscript.id), list = path.join(at, 'manuscript.json');
    const meta = JSON.parse(await fs.readFile(list, 'utf8'));
    meta.chapters = [{ id: `${manuscript.id}/01`, n: 1, title: '', file: '01-chapter.md' }, { id: `${manuscript.id}/02`, n: 2, title: 'The Quay', file: '02-first-name.md' }];
    await fs.writeFile(list, JSON.stringify(meta)); await fs.writeFile(path.join(at, '01-chapter.md'), 'Before.\n'); await fs.writeFile(path.join(at, '02-first-name.md'), 'Before.\n');
    for (const n of [1, 2]) await saveManuscriptChapter(dir, manuscript.id, n, { text: 'After.\n', expectedRevision: contentRevision('Before.\n') });
    const now = JSON.parse(await fs.readFile(list, 'utf8')).chapters;
    assert.deepEqual(now.map((c) => [c.title, c.file]), [['', '01-chapter.md'], ['The Quay', '02-first-name.md']]);
    for (const c of now) assert.equal(await fs.readFile(path.join(at, c.file), 'utf8'), 'After.\n');
    await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'Low water', text: 'After.\n' });
    assert.equal(JSON.parse(await fs.readFile(list, 'utf8')).chapters[0].file, '01-low-water.md');
  });

  const line = (m) => JSON.stringify({ quote: 'The light', note: 'Mine', ...m }) + '\n';
  await check('of two versions of a mark that were both kept, one private: what comes back is private', async () => {
    const dir = await archive('split');
    await setExclusion(dir, 'a-66-1a2b3c', true);
    const now = line({ id: 'a-66', uids: ['u-1', 'v-1'], note: 'For all' }) + line({ id: 'a-66-1a2b3c', uids: ['u-1', 'v-2'], note: 'Nobody knows' });
    await keepPrivateBack(dir, now, line({ id: 'a-66', uids: ['u-1'], note: 'Nobody knows' }));
    assert.equal(await isExcluded(dir, 'a-66'), true);
  });
  await check('the private one of the two was thrown away: what comes back is private all the same', async () => {
    const dir = await archive('split-gone');
    await setExclusion(dir, 'a-66-1a2b3c', true);
    await keepPrivateBack(dir, line({ id: 'a-66', uids: ['u-1', 'v-1'], note: 'For all' }), line({ id: 'a-66', uids: ['u-1'], note: 'Nobody knows' }));
    assert.equal(await isExcluded(dir, 'a-66'), true);
  });
  await check('a mark that is open, and has nothing private beside it, stays open', async () => {
    const dir = await archive('open');
    await setExclusion(dir, 'a-66-1a2b3c', true);
    const other = line({ id: 'a-66-1a2b3c', uids: ['u-9'], note: 'Another' });
    await keepPrivateBack(dir, line({ id: 'a-66', uids: ['u-1'], note: 'Later' }) + other, line({ id: 'a-66', uids: ['u-1'], note: 'Earlier' }));
    assert.equal(await isExcluded(dir, 'a-66'), false);
  });
  await check('the first mark of a file that begins with a byte order mark is looked at too', async () => {
    const dir = await archive('bom');
    await setExclusion(dir, 'a-77-abcdef', true);
    await keepPrivateBack(dir, line({ id: 'a-77-abcdef' }), `\uFEFF${line({ id: 'a-77' })}`);
    assert.equal(await isExcluded(dir, 'a-77'), true);
  });
  await check('the marks of a book named by its number come back as those named by their file', async () => {
    const dir = await archive('by-ref');
    const at = path.join(dir, 'notes', 'w-pilots.jsonl');
    await fs.mkdir(path.dirname(at), { recursive: true });
    await fs.writeFile(at, line({ id: 'a-88' }));
    const day = await captureArchiveSnapshot(dir, { name: 'then' });
    await fs.writeFile(at, line({ id: 'a-88-fedcba' }));
    await setExclusion(dir, 'a-88-fedcba', true);
    const srv = await startServer({ archiveDir: dir, port: 0 });
    try {
      const url = `http://${srv.host}:${srv.port}`;
      const res = await fetch(`${url}/api/history/page/restore`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, ...(srv.token ? { authorization: `Bearer ${srv.token}` } : {}) }, body: JSON.stringify({ ref: 'w-pilots', versionId: `snap:${day.id}` }) });
      assert.equal(res.status, 200, await res.text());
      assert.equal(await isExcluded(dir, 'a-88'), true);
    } finally {
      await srv.close();
    }
  });
} finally {
  closeAllNoteIndexes();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
