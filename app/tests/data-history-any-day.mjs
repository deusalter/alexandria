#!/usr/bin/env node
// History ("back to any day"): plain-file snapshots, incremental hashing, two-computer day files,
// reference-only book sources, unified page history, safe single-page restore, forgetting,
// GFS + byte-cap pruning, and backup includeHistory opt-out.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson, copyToTrash, ensureDir, moveToTrash } from '../server/fs-atomic.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';
import { createVersionSnapshot } from '../server/manuscripts/versions.mjs';
import {
  captureArchiveSnapshot,
  forgetHistoryPaths,
  listHistoryDays,
  pruneHistory,
  readAllSnapshotManifests,
} from '../server/history/engine.mjs';
import { inspectBackup } from '../server/export/backup.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function listAllFiles(dir, prefix = '') {
  const out = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return out;
    throw err;
  }
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...(await listAllFiles(abs, rel)));
    } else if (e.isFile()) {
      out.push({ rel, abs });
    }
  }
  return out;
}

async function apiJson(srv, method, urlPath, body = undefined) {
  const baseUrl = `http://${srv.host}:${srv.port}`;
  const headers = {
    Origin: baseUrl,
    'X-Alexandria-Token': srv.token,
  };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

async function seedFixtureArchive(archiveDir) {
  await ensureArchiveLayout(archiveDir);

  await ensureDir(path.join(archiveDir, 'manuscripts', 'ms-voyage'));
  await atomicWriteJson(path.join(archiveDir, 'manuscripts', 'ms-voyage', 'manuscript.json'), {
    id: 'ms-voyage',
    title: 'Voyage Notes',
    kind: 'essay',
    chapters: [{ n: 1, title: 'Harbour', file: '01-harbour.md' }],
  });
  await atomicWriteFile(
    path.join(archiveDir, 'manuscripts', 'ms-voyage', '01-harbour.md'),
    '# Harbour\n\nFirst draft of the harbour chapter.\n',
    'utf8'
  );

  await ensureDir(path.join(archiveDir, 'memory', 'notes', 'Research'));
  await atomicWriteFile(
    path.join(archiveDir, 'memory', 'notes', 'Research', 'Tides.md'),
    '# Tides\n\nSpring tides rise highest at new and full moon.\n',
    'utf8'
  );

  await ensureDir(path.join(archiveDir, 'memory', 'yours'));
  await atomicWriteFile(
    path.join(archiveDir, 'memory', 'yours', '2026-12-18-morning.md'),
    '---\nid: h-2026-12-18\ntitle: Morning walk\ndate: 2026-12-18\n---\n\nCold mist over the quay.\n',
    'utf8'
  );

  await ensureDir(path.join(archiveDir, 'notes'));
  await atomicWriteFile(
    path.join(archiveDir, 'notes', 'w-moby.jsonl'),
    `${JSON.stringify({ id: 'a-001', workId: 'w-moby', textId: 't-moby-1', body: 'Watch the loomings.' })}\n`,
    'utf8'
  );

  await ensureDir(path.join(archiveDir, 'books', 'w-moby'));
  await atomicWriteJson(path.join(archiveDir, 'books', 'w-moby', 'meta.json'), {
    id: 'w-moby',
    title: 'Moby-Dick',
    author: 'Herman Melville',
  });
  // Synthetic 256 KB source EPUB — must be hashed by reference and NEVER copied into history/objects/.
  const fakeEpub = Buffer.alloc(256 * 1024, 0x50);
  await atomicWriteFile(path.join(archiveDir, 'books', 'w-moby', 'source.epub'), fakeEpub);
}

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-history-test-'));

try {
  // 1. Multi-day plain-file snapshots, reference-only book sources, incremental hashing
  const archiveDir = path.join(tmpRoot, 'archive-main');
  await seedFixtureArchive(archiveDir);

  let day1Snap;
  let day2Snap;
  let checkpointSnap;

  await check('plain-file day snapshot hashes book source by reference without copying it', async () => {
    day1Snap = await captureArchiveSnapshot(archiveDir, {
      auto: true,
      day: '2026-12-18',
      now: Date.parse('2026-12-18T10:00:00Z'),
      machineTag: 'win32-a1b2c3',
    });
    assert.equal(day1Snap.id, '2026-12-18-win32-a1b2c3');
    assert.equal(day1Snap.auto, true);
    assert.equal(day1Snap.machineTag, 'win32-a1b2c3');

    const manifestPath = path.join(archiveDir, 'history', 'days', `${day1Snap.id}.json`);
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    assert.equal(manifest.format, 'alexandria-day-snapshot');

    const epubEntry = manifest.files.find((f) => f.path === 'books/w-moby/source.epub');
    assert.ok(epubEntry, 'source.epub recorded in manifest');
    assert.equal(epubEntry.referenceOnly, true);
    assert.equal(epubEntry.obj, null);
    assert.equal(epubEntry.size, 256 * 1024);
    assert.match(epubEntry.sha256, /^[0-9a-f]{64}$/);

    const objFiles = await listAllFiles(path.join(archiveDir, 'history', 'objects'));
    assert.ok(objFiles.length >= 5, 'text files stored in content-addressed history/objects/');
    assert.equal(
      objFiles.filter((f) => f.rel.endsWith('.epub')).length,
      0,
      'source.epub must never be copied into history/objects/'
    );
  });

  await check('second snapshot reuses unchanged files and only hashes what changed', async () => {
    const noteAbs = path.join(archiveDir, 'memory', 'notes', 'Research', 'Tides.md');
    const updatedText = '# Tides\n\nSpring tides rise highest at new and full moon.\nNeap tides follow at quarter moon.\n';
    await atomicWriteFile(noteAbs, updatedText, 'utf8');
    // Ensure mtime differs on fast filesystems
    const futureTime = new Date(Date.now() + 5000);
    await fs.utimes(noteAbs, futureTime, futureTime);

    day2Snap = await captureArchiveSnapshot(archiveDir, {
      auto: true,
      day: '2026-12-19',
      now: Date.parse('2026-12-19T10:00:00Z'),
      machineTag: 'win32-a1b2c3',
    });

    assert.ok(day2Snap.captureStats.filesReused >= 5, `expected >= 5 reused, got ${day2Snap.captureStats.filesReused}`);
    assert.equal(day2Snap.captureStats.filesHashed, 1, 'only the single edited note should be hashed');
    assert.equal(day2Snap.captureStats.bytesRead, Buffer.byteLength(updatedText, 'utf8'));
  });

  await check('what two days agree on is held once in memory, and what differs is not', async () => {
    // Another computer's copies of the same days, with its own times on the files: they are read between ours.
    const days = path.join(archiveDir, 'history', 'days'), theirs = [];
    for (const snap of [day1Snap, day2Snap]) {
      const day = JSON.parse(await fs.readFile(path.join(days, snap.id + '.json'), 'utf8'));
      for (const f of day.files) f.mtimeMs += 1;
      theirs.push(path.join(days, `${day.day}-x-other.json`));
      await fs.writeFile(theirs.at(-1), JSON.stringify({ ...day, id: `${day.day}-x-other`, machineTag: 'x-other' }));
    }
    try {
      const read = await readAllSnapshotManifests(archiveDir);
      const [later, earlier] = [day2Snap, day1Snap].map((s) => read.find((m) => m.id === s.id));
      const of = (m, p) => m.files.find((f) => f.path === p);
      const same = 'books/w-moby/source.epub', edited = 'memory/notes/Research/Tides.md';
      assert.ok(of(later, same) && of(later, same) === of(earlier, same), 'an unchanged page is one object in both days');
      assert.notEqual(of(later, edited).sha256, of(earlier, edited).sha256, 'an edited one keeps what each day had');
      assert.ok(Object.isFrozen(of(later, same)), 'and nobody can change what two days share');
    } finally {
      for (const file of theirs) await fs.rm(file);
    }
  });

  await check('two computers capture the same day without overwriting and share objects once', async () => {
    const winSnap = await captureArchiveSnapshot(archiveDir, {
      auto: true,
      day: '2026-12-20',
      now: Date.parse('2026-12-20T09:00:00Z'),
      machineTag: 'win32-a1b2c3',
    });
    const macSnap = await captureArchiveSnapshot(archiveDir, {
      auto: true,
      day: '2026-12-20',
      now: Date.parse('2026-12-20T09:05:00Z'),
      machineTag: 'darwin-d4e5f6',
    });

    assert.equal(winSnap.id, '2026-12-20-win32-a1b2c3');
    assert.equal(macSnap.id, '2026-12-20-darwin-d4e5f6');

    const listed = await listHistoryDays(archiveDir);
    const ids = new Set(listed.days.map((d) => d.id));
    assert.ok(ids.has(winSnap.id) && ids.has(macSnap.id), 'both computers day manifests survive');

    const objectsBefore = await listAllFiles(path.join(archiveDir, 'history', 'objects'));
    const statsBefore = await listHistoryDays(archiveDir);
    // Cap just above ONE copy of the shared objects (well below 2x): both machines' manifests must stay.
    const pruneRes = await pruneHistory(archiveDir, { maxBytes: statsBefore.stats.objectBytes + 64 });
    const objectsAfter = await listAllFiles(path.join(archiveDir, 'history', 'objects'));
    assert.equal(pruneRes.prunedSnapshots, 0, 'shared objects across two computers are counted once under maxBytes');
    assert.equal(objectsAfter.length, objectsBefore.length);
  });

  // Update manuscript chapter and create a named checkpoint, manuscript version, and trash copy
  const chAbs = path.join(archiveDir, 'manuscripts', 'ms-voyage', '01-harbour.md');
  await copyToTrash(archiveDir, chAbs);
  await createVersionSnapshot(archiveDir, 'ms-voyage', {
    meta: {
      id: 'ms-voyage',
      title: 'Voyage Notes',
      chapters: [{ n: 1, title: 'Harbour', file: '01-harbour.md' }],
    },
    name: 'After first edit',
    auto: false,
  });
  await atomicWriteFile(
    chAbs,
    '# Harbour\n\nSecond revised draft of the harbour chapter with lanterns along the wall.\n',
    'utf8'
  );
  checkpointSnap = await captureArchiveSnapshot(archiveDir, {
    name: 'Before winter edit',
    checkpoint: true,
    now: Date.parse('2026-12-21T12:00:00Z'),
    machineTag: 'win32-a1b2c3',
  });
  await atomicWriteFile(
    chAbs,
    '# Harbour\n\nThird current draft with iron bollards and salt spray.\n',
    'utf8'
  );

  const srv = await startServer({ archiveDir, port: 0 });
  try {
    await check('HTTP day list, day inspection, and verbatim day file match two-version diff shape', async () => {
      const daysRes = await apiJson(srv, 'GET', '/api/history/days');
      assert.equal(daysRes.status, 200);
      assert.ok(daysRes.json.days.length >= 5);
      assert.equal(daysRes.json.days[0].id, checkpointSnap.id);

      const dayRes = await apiJson(srv, 'GET', `/api/history/days/${encodeURIComponent(day1Snap.id)}`);
      assert.equal(dayRes.status, 200);
      assert.ok(dayRes.json.diffSummary.changed >= 2, 'harbour and tides changed since day 1');
      const harbourRow = dayRes.json.files.find((f) => f.path === 'manuscripts/ms-voyage/01-harbour.md');
      assert.equal(harbourRow.status, 'changed');
      assert.equal(harbourRow.openRoute, '#studio/ms-voyage/01');

      const filtered = await apiJson(
        srv,
        'GET',
        `/api/history/days/${encodeURIComponent(day1Snap.id)}?domain=note&q=tides`
      );
      assert.equal(filtered.status, 200);
      assert.equal(filtered.json.files.length, 1);
      assert.equal(filtered.json.files[0].path, 'memory/notes/Research/Tides.md');

      const fileRes = await apiJson(
        srv,
        'GET',
        `/api/history/days/${encodeURIComponent(day1Snap.id)}/file?path=${encodeURIComponent('manuscripts/ms-voyage/01-harbour.md')}`
      );
      assert.equal(fileRes.status, 200);
      assert.equal(fileRes.json.current.by, null);
      assert.equal(fileRes.json.other.by, null);
      assert.ok(fileRes.json.current.rev);
      assert.ok(fileRes.json.other.rev);
      assert.match(fileRes.json.current.text, /iron bollards/);
      assert.match(fileRes.json.other.text, /First draft/);
      assert.ok(Array.isArray(fileRes.json.diff) && fileRes.json.diff.some((d) => d.type === 'added'));

      const epubFileRes = await apiJson(
        srv,
        'GET',
        `/api/history/days/${encodeURIComponent(day1Snap.id)}/file?path=${encodeURIComponent('books/w-moby/source.epub')}`
      );
      assert.equal(epubFileRes.status, 415);
    });

    await check('unified page history combines snapshots, manuscript versions, and trash', async () => {
      const pageRes = await apiJson(srv, 'GET', '/api/history/page?ref=ms-voyage/01');
      assert.equal(pageRes.status, 200);
      assert.equal(pageRes.json.path, 'manuscripts/ms-voyage/01-harbour.md');
      assert.equal(pageRes.json.openRoute, '#studio/ms-voyage/01');

      const sources = new Set(pageRes.json.versions.map((v) => v.source));
      assert.ok(sources.has('snapshot'), 'includes daily snapshots');
      assert.ok(sources.has('manuscript-version'), 'includes manuscript versions');
      assert.ok(sources.has('trash'), 'includes trashed copies');

      for (const source of ['snapshot', 'manuscript-version', 'trash']) {
        const sample = pageRes.json.versions.find((v) => v.source === source);
        const det = await apiJson(
          srv,
          'GET',
          `/api/history/page/version?ref=ms-voyage/01&versionId=${encodeURIComponent(sample.id)}`
        );
        assert.equal(det.status, 200, `detail failed for ${source}`);
        assert.equal(det.json.current.by, null);
        assert.equal(det.json.other.by, null);
        assert.ok(det.json.current.rev);
        assert.ok(det.json.other.rev);
        assert.ok(Array.isArray(det.json.diff));
      }
    });

    await check('restore page checks rev (409), supports keep-both, and preserves current on replace', async () => {
      const pageRes = await apiJson(srv, 'GET', '/api/history/page?ref=ms-voyage/01');
      const currentRev = pageRes.json.currentRev;
      const day1VerId = `snap:${day1Snap.id}`;

      // 1. Stale rev -> 409
      const staleRes = await apiJson(srv, 'POST', '/api/history/page/restore', {
        ref: 'ms-voyage/01',
        versionId: day1VerId,
        mode: 'replace',
        expectedCurrentRev: 'stale-rev-does-not-match',
      });
      assert.equal(staleRes.status, 409);
      assert.equal(staleRes.json.currentRev, currentRev);

      // 2. keep-both writes sibling without modifying current chapter
      const keepBothRes = await apiJson(srv, 'POST', '/api/history/page/restore', {
        ref: 'ms-voyage/01',
        versionId: day1VerId,
        mode: 'keep-both',
        expectedCurrentRev: currentRev,
      });
      assert.equal(keepBothRes.status, 200);
      assert.equal(keepBothRes.json.mode, 'keep-both');
      assert.equal(keepBothRes.json.createdPath, 'manuscripts/ms-voyage/harbour-2026-12-18.md');
      const siblingText = await fs.readFile(path.join(archiveDir, keepBothRes.json.createdPath), 'utf8');
      assert.match(siblingText, /First draft of the harbour chapter/);
      const stillCurrent = await fs.readFile(chAbs, 'utf8');
      assert.match(stillCurrent, /iron bollards/);

      // 3. replace brings back Day 1 and preserves Third draft in trash + checkpoint
      const replaceRes = await apiJson(srv, 'POST', '/api/history/page/restore', {
        ref: 'ms-voyage/01',
        versionId: day1VerId,
        mode: 'replace',
        expectedCurrentRev: currentRev,
      });
      assert.equal(replaceRes.status, 200);
      assert.equal(replaceRes.json.mode, 'replace');
      assert.ok(replaceRes.json.checkpointId, 'created pre-restore checkpoint');
      assert.ok(replaceRes.json.trashedPath, 'saved current page into .trash/');

      const restoredText = await fs.readFile(chAbs, 'utf8');
      assert.match(restoredText, /First draft of the harbour chapter/);
      const preservedTrashText = await fs.readFile(path.join(archiveDir, replaceRes.json.trashedPath), 'utf8');
      assert.match(preservedTrashText, /iron bollards/);
    });

    await check('forgetting takes the copies in the trash; while a day cannot be read, only those a readable day knows', async () => {
      const rel = 'memory/notes/Trashy/Copy.md';
      const abs = path.join(archiveDir, ...rel.split('/'));
      const trash = path.join(archiveDir, '.trash');
      const copies = async () => (await fs.readdir(trash)).filter((f) => f.endsWith('__Trashy__Copy.md')).sort();
      const put = (stamp, text) => atomicWriteFile(path.join(trash, `${stamp}-0a0b0c0d-memory__notes__Trashy__Copy.md`), text, 'utf8');
      await ensureDir(path.dirname(abs));
      await atomicWriteFile(abs, 'Known words.\n', 'utf8');
      await apiJson(srv, 'POST', '/api/history/snapshot', { name: 'With the copy' });
      await put('20260101T080000000Z', 'Known words.\n');
      await put('20260102T080000000Z', 'Words of nobody knows which page.\n');
      const bad = path.join(archiveDir, 'history', 'days', '2026-01-03-damaged.json');
      await fs.writeFile(bad, '{ "id": ');
      const first = await apiJson(srv, 'POST', '/api/history/forget', { path: rel });
      assert.equal(first.json.removedCopies, 1);
      assert.deepEqual((await copies()).map((f) => f.slice(0, 8)), ['20260102']);
      await fs.unlink(bad);
      const second = await apiJson(srv, 'POST', '/api/history/forget', { path: rel });
      assert.equal(second.json.removedCopies, 1);
      assert.deepEqual(await copies(), []);
      assert.equal(await fs.readFile(abs, 'utf8'), 'Known words.\n');
    });

    await check('forgetting `Fold/a.md` leaves the copies of a page named `Fold__a.md`, also when nothing else knows that page', async () => {
      const [page, other] = ['memory/notes/Fold/a.md', 'memory/notes/Fold__a.md'].map((rel) => path.join(archiveDir, ...rel.split('/')));
      const trash = path.join(archiveDir, '.trash');
      const words = async () => Promise.all((await fs.readdir(trash)).filter((f) => /a\.md$/.test(f)).map((f) => fs.readFile(path.join(trash, f), 'utf8')));
      for (const [abs, text] of [[page, 'Mine to forget.\n'], [other, 'Of the other page.\n']]) {
        await ensureDir(path.dirname(abs));
        await atomicWriteFile(abs, text, 'utf8');
        await moveToTrash(archiveDir, abs);
      }
      await atomicWriteFile(page, 'Now.\n', 'utf8');
      assert.equal((await apiJson(srv, 'GET', '/api/history/page?path=memory/notes/Fold/a.md')).json.versions.length, 1);
      const res = await apiJson(srv, 'POST', '/api/history/forget', { path: 'memory/notes/Fold/a.md' });
      assert.equal(res.json.removedCopies, 1);
      const left = await words();
      assert.ok(left.includes('Of the other page.\n') && !left.includes('Mine to forget.\n'), JSON.stringify(left));
      await atomicWriteFile(other, 'Again.\n', 'utf8');
      assert.equal((await apiJson(srv, 'GET', '/api/history/page?path=memory/notes/Fold__a.md')).json.versions.length, 1, 'It is among the days of its own page');
      await fs.unlink(other);
    });

    await check('the days of a chapter opened by a name it no longer has are those of the chapter, under its name now', async () => {
      const { manuscript } = await createManuscript(archiveDir, { title: 'Renamed', kind: 'novel' });
      const list = async () => (await fs.readdir(path.join(archiveDir, 'manuscripts', manuscript.id))).filter((f) => f.endsWith('.md'));
      await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'Quay', text: 'By the water.' });
      const [first] = await list();
      await apiJson(srv, 'POST', '/api/history/snapshot', { name: 'Under the first name' });
      await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'Pier', text: 'By the water, later.' });
      const [between] = await list(); // no day knows this name
      await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'Harbour', text: 'By the water, last.' });
      const [now] = await list();
      assert.equal(new Set([first, between, now]).size, 3);
      for (const was of [first, between]) {
        const { json } = await apiJson(srv, 'GET', `/api/history/page?path=manuscripts/${manuscript.id}/${was}`);
        assert.deepEqual([json.path, json.title, json.currentExists], [`manuscripts/${manuscript.id}/${now}`, `${manuscript.id} · ${now.replace('.md', '')}`, true]);
        assert.ok(json.versions.some((v) => v.name === 'Under the first name'), 'The day under the first name is among them');
      }
      // Your own file has the name now: its copies are its own.
      const own = path.join(archiveDir, 'manuscripts', manuscript.id, between);
      const texts = async (name) => (await apiJson(srv, 'GET', `/api/history/page?path=manuscripts/${manuscript.id}/${name}`)).json.versions.length;
      const before = await texts(now);
      await atomicWriteFile(own, 'My own.\n', 'utf8');
      assert.equal(await texts(now), before - 1);
      await fs.unlink(own);
      const copy = `${now.replace('.md', '')} (Other's conflicted copy 2026-01-02).md`;
      const { json } = await apiJson(srv, 'GET', `/api/history/page?path=${encodeURIComponent(`manuscripts/${manuscript.id}/${copy}`)}`);
      assert.equal(json.path, `manuscripts/${manuscript.id}/${copy}`, 'A copy from a sync is no name of the chapter');
    });

    await check('and the other way round, only its own copies go, also while both pages are there', async () => {
      const [page, other] = ['memory/notes/Loft/b.md', 'memory/notes/Loft__b.md'].map((rel) => path.join(archiveDir, ...rel.split('/')));
      const trash = path.join(archiveDir, '.trash');
      const words = async () => (await Promise.all((await fs.readdir(trash)).filter((f) => /b\.md$/.test(f)).map((f) => fs.readFile(path.join(trash, f), 'utf8')))).sort();
      const throwAway = async (abs, text) => {
        await ensureDir(path.dirname(abs));
        await atomicWriteFile(abs, text, 'utf8');
        await moveToTrash(archiveDir, abs);
      };
      const forget = async () => (await apiJson(srv, 'POST', '/api/history/forget', { path: 'memory/notes/Loft__b.md' })).json.removedCopies;
      await throwAway(page, 'The only copy of the page in the folder.\n');
      await throwAway(other, 'Mine to forget.\n');
      await atomicWriteFile(other, 'Now.\n', 'utf8');
      assert.equal(await forget(), 1);
      assert.deepEqual(await words(), ['The only copy of the page in the folder.\n']);
      await throwAway(other, 'Mine again.\n');
      await atomicWriteFile(other, 'Now.\n', 'utf8');
      await atomicWriteFile(page, 'Both are here.\n', 'utf8');
      assert.equal(await forget(), 1);
      assert.deepEqual(await words(), ['The only copy of the page in the folder.\n']);
      await fs.unlink(other);
    });

    await check('a file of yours beside the chapters is not taken for the chapter with its number', async () => {
      const { manuscript } = await createManuscript(archiveDir, { title: 'Beside', kind: 'novel' });
      const at = `manuscripts/${manuscript.id}`;
      const file = (name) => path.join(archiveDir, 'manuscripts', manuscript.id, name);
      await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'Quay', text: 'By the water.' });
      await atomicWriteFile(file('01-research.md'), 'What I found out.\n', 'utf8');
      await atomicWriteFile(file('01-lists.md'), 'In no day, only thrown away.\n', 'utf8');
      await moveToTrash(archiveDir, file('01-lists.md'));
      await apiJson(srv, 'POST', '/api/history/snapshot', { name: 'With the research' });
      await saveManuscriptChapter(archiveDir, manuscript.id, 1, { title: 'Harbour', text: 'By the water, last.' });
      await fs.unlink(file('01-research.md'));
      const now = (await fs.readdir(path.dirname(file('x')))).find((f) => f.endsWith('.md'));
      const days = async (name) => (await apiJson(srv, 'GET', `/api/history/page?path=${at}/${name}`)).json;
      const before = (await days(now)).versions.length;
      assert.ok(before > 0);
      for (const name of ['01-research.md', '01-lists.md']) {
        const page = await days(name);
        assert.deepEqual([page.path, page.currentExists, page.versions.length], [`${at}/${name}`, false, 1]);
        await apiJson(srv, 'POST', '/api/history/forget', { path: `${at}/${name}` });
      }
      // Nor is a name that nothing knows.
      await apiJson(srv, 'POST', '/api/history/forget', { path: `${at}/01-never.md` });
      assert.equal((await days(now)).versions.length, before);
    });

    await check('forgetting a page removes it from every snapshot manifest and purges its objects', async () => {
      const secretRel = 'memory/notes/Secret/Private.md';
      const secretAbs = path.join(archiveDir, ...secretRel.split('/'));
      await ensureDir(path.dirname(secretAbs));

      const sentinelA = 'FORGET_SENTINEL_ALPHA_918273';
      const sentinelB = 'FORGET_SENTINEL_BETA_445566';
      await atomicWriteFile(secretAbs, `# Private\n\n${sentinelA}\n`, 'utf8');
      const s1 = await apiJson(srv, 'POST', '/api/history/snapshot', { name: 'With secret v1' });
      assert.equal(s1.status, 201);

      await atomicWriteFile(secretAbs, `# Private\n\n${sentinelB}\n`, 'utf8');
      const s2 = await apiJson(srv, 'POST', '/api/history/snapshot', { name: 'With secret v2' });
      assert.equal(s2.status, 201);

      // Forget the page from all history
      const forgetRes = await apiJson(srv, 'POST', '/api/history/forget', {
        ref: 'note:Secret/Private.md',
      });
      assert.equal(forgetRes.status, 200);
      assert.equal(forgetRes.json.ok, true);
      assert.ok(forgetRes.json.updatedSnapshots >= 2, 'updated both snapshots');
      assert.ok(forgetRes.json.removedEntries >= 2, 'removed both entries');
      assert.ok(forgetRes.json.removedObjects >= 2, 'deleted both content-addressed objects');
      assert.ok(forgetRes.json.freedBytes > 0, 'reported freed bytes');

      const pageAfter = await apiJson(srv, 'GET', '/api/history/page?ref=note:Secret/Private.md');
      assert.equal(pageAfter.status, 200);
      assert.equal(pageAfter.json.versions.filter((v) => v.source === 'snapshot').length, 0);

      // Scan EVERY file inside history/ to confirm neither sentinel survives on disk.
      const histFiles = await listAllFiles(path.join(archiveDir, 'history'));
      for (const hf of histFiles) {
        const raw = await fs.readFile(hf.abs, 'utf8');
        assert.ok(!raw.includes(sentinelA), `sentinelA leaked in ${hf.rel}`);
        assert.ok(!raw.includes(sentinelB), `sentinelB leaked in ${hf.rel}`);
      }
    });

    await check('forgetting erases the page even while one day cannot be read, and says so', async () => {
    const dir = path.join(tmpRoot, 'archive-forget-damaged');
    await seedFixtureArchive(dir);
    const secret = path.join(dir, 'memory', 'notes', 'Gone.md');
    const other = path.join(dir, 'memory', 'notes', 'OnlyThatDay.md');
    const day = (n) => ({ name: `Day ${n}`, checkpoint: true, now: Date.parse(`2026-12-0${n}T10:00:00Z`), machineTag: 'win32-fg0001' });

    await atomicWriteFile(other, 'HELD ONLY BY THE DAMAGED DAY\n', 'utf8');
    const first = await captureArchiveSnapshot(dir, day(1));
    await fs.unlink(other);
    await atomicWriteFile(secret, 'FORGET_SENTINEL_GAMMA_771\n', 'utf8');
    await captureArchiveSnapshot(dir, day(2));
    await fs.writeFile(path.join(dir, 'history', 'days', `${first.id}.json`), '{"broken', 'utf8');
    // Older than the grace period, so only the damaged day keeps the other page's object.
    const old = new Date(Date.now() - 2 * 3600 * 1000);
    for (const f of await listAllFiles(path.join(dir, 'history', 'objects'))) await fs.utimes(f.abs, old, old);

    const res = await forgetHistoryPaths(dir, { relPath: 'memory/notes/Gone.md' });
    assert.equal(res.unreadableDays, 1);
    assert.equal(res.removedObjects, 1);
    const left = [];
    for (const f of await listAllFiles(path.join(dir, 'history', 'objects'))) left.push(await fs.readFile(f.abs, 'utf8'));
    assert.ok(!left.some((t) => t.includes('FORGET_SENTINEL_GAMMA_771')), 'the forgotten text is gone');
    assert.ok(left.some((t) => t.includes('HELD ONLY BY THE DAMAGED DAY')), 'what only the damaged day names is kept');
  });

  await check('backup includes history by default and allows opting out with includeHistory: false', async () => {
      const backupDir = path.join(tmpRoot, 'backups');
      await ensureDir(backupDir);

      const settingsRes = await apiJson(srv, 'GET', '/api/backup/settings');
      assert.equal(settingsRes.status, 200);
      assert.equal(settingsRes.json.settings.includeHistory, true);

      // Configure backup folder so /api/backup/inspect can inspect saved zips
      const putRes = await apiJson(srv, 'PUT', '/api/backup/settings', {
        folder: backupDir,
        includeHistory: true,
      });
      assert.equal(putRes.status, 200);
      assert.equal(putRes.json.settings.includeHistory, true);

      // 1. Default backup (includeHistory: true)
      const withHistRes = await apiJson(srv, 'POST', '/api/backup', {
        save: true,
        destDir: backupDir,
        timestamped: true,
      });
      assert.equal(withHistRes.status, 200);
      assert.equal(withHistRes.json.manifest.includeHistory, true);
      assert.ok(
        withHistRes.json.manifest.files.some((f) => f.path.startsWith('history/days/')),
        'default backup includes history/days/'
      );
      const inspectWith = await apiJson(
        srv,
        'GET',
        `/api/backup/inspect?file=${encodeURIComponent(withHistRes.json.filename)}`
      );
      assert.equal(inspectWith.status, 200);
      assert.equal(inspectWith.json.includeHistory, true);

      // 2. Opt-out backup (includeHistory: false)
      const noHistRes = await apiJson(srv, 'POST', '/api/backup', {
        save: true,
        destDir: backupDir,
        timestamped: true,
        includeHistory: false,
      });
      assert.equal(noHistRes.status, 200);
      assert.equal(noHistRes.json.manifest.includeHistory, false);
      assert.equal(
        noHistRes.json.manifest.files.some((f) => f.path.startsWith('history/')),
        false,
        'opt-out backup excludes history/'
      );
      const inspectNo = await apiJson(
        srv,
        'GET',
        `/api/backup/inspect?file=${encodeURIComponent(noHistRes.json.filename)}`
      );
      assert.equal(inspectNo.status, 200);
      assert.equal(inspectNo.json.includeHistory, false);

      // Verify manifest on disk directly too
      const verified = await inspectBackup(noHistRes.json.path);
      assert.equal(verified.manifest.includeHistory, false);
    });
  } finally {
    await srv.close();
  }

  // 7. GFS retention & strict maxBytes cap
  await check('GFS retention thins 400 simulated days and hard maxBytes cap prunes objects', async () => {
    const gfsDir = path.join(tmpRoot, 'archive-gfs');
    await ensureArchiveLayout(gfsDir);
    await ensureDir(path.join(gfsDir, 'memory', 'notes'));

    const daysDir = path.join(gfsDir, 'history', 'days');
    const objDir = path.join(gfsDir, 'history', 'objects');
    await ensureDir(daysDir);
    await ensureDir(objDir);

    // Seed 400 daily auto manifests with distinct ~1 KB blobs (no full disk walks needed).
    const startMs = Date.parse('2025-01-01T12:00:00Z');
    const crypto = await import('node:crypto');
    for (let i = 0; i < 400; i++) {
      const dt = new Date(startMs + i * 86_400_000);
      const day = dt.toISOString().slice(0, 10);
      const payload = Buffer.from(`Day ${i} (${day}) — ${'x'.repeat(1000)}\n`, 'utf8');
      const sha = crypto.createHash('sha256').update(payload).digest('hex');
      const objRel = `${sha.slice(0, 2)}/${sha}.md`;
      const objAbs = path.join(objDir, sha.slice(0, 2), `${sha}.md`);
      await ensureDir(path.dirname(objAbs));
      await fs.writeFile(objAbs, payload);

      const id = `${day}-win32-gfs123`;
      await atomicWriteJson(path.join(daysDir, `${id}.json`), {
        format: 'alexandria-day-snapshot',
        version: 1,
        id,
        day,
        at: dt.toISOString(),
        name: null,
        auto: true,
        machineTag: 'win32-gfs123',
        counts: { manuscripts: 0, notes: 1, memories: 0, annotations: 0, books: 0, totalFiles: 1 },
        totalBytes: payload.length,
        files: [
          {
            path: 'memory/notes/Daily.md',
            domain: 'note',
            title: 'Daily',
            openRoute: '#human-memory/n/Daily.md',
            size: payload.length,
            mtimeMs: dt.getTime(),
            words: 4,
            sha256: sha,
            obj: objRel,
          },
        ],
      });
    }

    const gfsRes = await pruneHistory(gfsDir, {
      keepDaily: 30,
      keepWeekly: 12,
      keepMonthly: 24,
      maxBytes: 256 * 1024 * 1024,
    });
    // 30 daily + up to 12 weekly + up to 24 monthly <= 66 kept, > 330 pruned
    assert.ok(gfsRes.kept >= 40 && gfsRes.kept <= 66, `expected 40..66 kept under GFS, got ${gfsRes.kept}`);
    assert.ok(gfsRes.prunedSnapshots > 330, `expected > 330 pruned, got ${gfsRes.prunedSnapshots}`);
    assert.equal(gfsRes.removedObjects, gfsRes.prunedSnapshots, 'unreferenced objects garbage-collected');

    // Now enforce a tight 8 KB byte cap
    const capRes = await pruneHistory(gfsDir, {
      keepDaily: 30,
      keepWeekly: 12,
      keepMonthly: 24,
      maxBytes: 8 * 1024,
    });
    assert.ok(capRes.objectBytes <= 8 * 1024, `expected objectBytes <= 8192, got ${capRes.objectBytes}`);
    assert.ok(capRes.kept >= 1 && capRes.kept <= 8, `expected 1..8 snapshots under 8 KB cap, got ${capRes.kept}`);
  });

  await check('forget gets past a broken line in a day, and says when a copy stays on the disk', async () => {
    const dir = path.join(tmpRoot, 'archive-forget-stuck');
    await ensureArchiveLayout(dir);
    await atomicWriteFile(path.join(dir, 'memory', 'notes', 'Gone.md'), 'Words to forget.\n', 'utf8');
    const day = await captureArchiveSnapshot(dir, { auto: true, day: '2026-12-01', machineTag: 'win32-stk001' });
    const record = path.join(dir, 'history', 'days', `${day.id}.json`);
    const manifest = JSON.parse(await fs.readFile(record, 'utf8'));
    await atomicWriteJson(record, { ...manifest, files: [null, ...manifest.files] });

    const unlink = fs.unlink;
    fs.unlink = async (file) => {
      if (String(file).includes(`history${path.sep}objects`)) throw Object.assign(new Error('locked'), { code: 'EPERM' });
      return unlink(file);
    };
    try {
      const done = await forgetHistoryPaths(dir, { relPath: 'memory/notes/Gone.md' });
      assert.equal(done.removedEntries, 1);
      assert.equal(done.stuck, 1);
    } finally {
      fs.unlink = unlink;
    }
  });

  // 8. Regression checks for blind-review findings:
  //    (a) live archive > maxBytes keeps named checkpoints & delta history
  //    (b) filenames containing `..` (e.g. `Wait... what.md`) work everywhere while `../` traversal fails
  //    (c) keep-both on a daybook entry assigns a fresh unique frontmatter id
  //    (d) retitled manuscript chapter preserves full history and restores in place
  //    (e) truncated manifest does not 500, fresh synced objects are spared, wrong-page trash restore is 400
  await check('review regressions: large live cap, ellipsis filenames, daybook keep-both id, retitled chapter, damaged manifest', async () => {
    const regDir = path.join(tmpRoot, 'archive-regressions');
    await seedFixtureArchive(regDir);

    // (b) Ellipsis filename
    const ellipRel = 'memory/notes/Wait... what.md';
    const ellipAbs = path.join(regDir, ...ellipRel.split('/'));
    await atomicWriteFile(ellipAbs, '# Wait... what\n\nVersion one with ellipsis.\n', 'utf8');

    // Named checkpoint on Day 1
    const cp1 = await captureArchiveSnapshot(regDir, {
      name: 'Named checkpoint',
      checkpoint: true,
      now: Date.parse('2026-12-18T10:00:00Z'),
      machineTag: 'win32-reg001',
    });

    // (a) Add a 12 KB attachment exceeding tight 8 KB cap + edit diary
    await atomicWriteFile(path.join(regDir, 'memory', 'notes', 'big-attachment.bin'), Buffer.alloc(12 * 1024, 0x7a));
    await atomicWriteFile(ellipAbs, '# Wait... what\n\nVersion two with ellipsis.\n', 'utf8');
    await captureArchiveSnapshot(regDir, {
      auto: true,
      day: '2026-12-19',
      now: Date.parse('2026-12-19T10:00:00Z'),
      machineTag: 'win32-reg001',
      pruneOpts: { maxBytes: 8 * 1024 },
    });
    const daysAfterOverCap = await listHistoryDays(regDir);
    assert.ok(
      daysAfterOverCap.days.some((d) => d.id === cp1.id),
      'named checkpoint must survive when current snapshot alone exceeds maxBytes'
    );

    // (e1) Truncated manifest in history/days/ must not cause 500
    await fs.writeFile(path.join(regDir, 'history', 'days', '2026-12-17-broken.json'), '{"format":"alexandria', 'utf8');

    // (e2) Fresh unreferenced object (simulating sync from Computer B before manifest arrives) is spared by pruneHistory
    const freshObjAbs = path.join(regDir, 'history', 'objects', 'aa', `${'a'.repeat(64)}.md`);
    await ensureDir(path.dirname(freshObjAbs));
    await fs.writeFile(freshObjAbs, 'Synced from Computer B before manifest arrived\n', 'utf8');
    await pruneHistory(regDir);
    assert.ok(await fs.stat(freshObjAbs).then(() => true).catch(() => false), 'fresh synced object must be spared');

    const regSrv = await startServer({ archiveDir: regDir, port: 0 });
    try {
      // Truncated manifest does not break GET /api/history/days
      const daysRes = await apiJson(regSrv, 'GET', '/api/history/days');
      assert.equal(daysRes.status, 200);

      // (b) Ellipsis filename works on file, page, and forget; real `../` traversal still fails with 400
      const ellipFile = await apiJson(
        regSrv,
        'GET',
        `/api/history/days/${encodeURIComponent(cp1.id)}/file?path=${encodeURIComponent(ellipRel)}`
      );
      assert.equal(ellipFile.status, 200);
      assert.match(ellipFile.json.other.text, /Version one/);

      const ellipPage = await apiJson(regSrv, 'GET', `/api/history/page?path=${encodeURIComponent(ellipRel)}`);
      assert.equal(ellipPage.status, 200);
      assert.ok(ellipPage.json.versions.length >= 2);

      const travRes = await apiJson(
        regSrv,
        'GET',
        `/api/history/page?path=${encodeURIComponent('memory/notes/../state.json')}`
      );
      assert.equal(travRes.status, 400);

      const forgetEllip = await apiJson(regSrv, 'POST', '/api/history/forget', { path: ellipRel });
      assert.equal(forgetEllip.status, 200);
      assert.ok(forgetEllip.json.removedEntries >= 2);

      // (c) keep-both on a daybook entry assigns a fresh id so GET /api/memory/h-2026-12-18 still returns current text
      const memAbs = path.join(regDir, 'memory', 'yours', '2026-12-18-morning.md');
      await atomicWriteFile(
        memAbs,
        '---\nid: h-2026-12-18\ntitle: Morning walk\ndate: 2026-12-18\n---\n\nCurrent afternoon revision.\n',
        'utf8'
      );
      const kbMem = await apiJson(regSrv, 'POST', '/api/history/page/restore', {
        ref: 'h-2026-12-18',
        versionId: `snap:${cp1.id}`,
        mode: 'keep-both',
      });
      assert.equal(kbMem.status, 200);
      const kbText = await fs.readFile(path.join(regDir, kbMem.json.createdPath), 'utf8');
      assert.ok(!/^id:\s*h-2026-12-18\s*$/m.test(kbText), 'keep-both daybook copy must get a distinct frontmatter id');
      assert.match(kbText, /Cold mist over the quay/);
      const liveMem = await apiJson(regSrv, 'GET', '/api/memory/h-2026-12-18');
      assert.equal(liveMem.status, 200);
      assert.match(JSON.stringify(liveMem.json), /Current afternoon revision/);

      // (d) Retitle chapter 1 via API -> history timeline still finds Day 1 and restores into current chapter file
      const retitle = await apiJson(regSrv, 'PUT', '/api/manuscripts/ms-voyage/chapters/1', {
        title: 'The Lighthouse',
        text: '# The Lighthouse\n\nRenamed chapter text.\n',
      });
      assert.equal(retitle.status, 200);
      const chHist = await apiJson(regSrv, 'GET', '/api/history/page?ref=ms-voyage/1');
      assert.equal(chHist.status, 200);
      assert.ok(
        chHist.json.versions.some((v) => v.id === `snap:${cp1.id}`),
        'retitled chapter must keep earlier snapshots in its timeline'
      );
      const restoreRetitled = await apiJson(regSrv, 'POST', '/api/history/page/restore', {
        path: 'manuscripts/ms-voyage/01-harbour.md',
        versionId: `snap:${cp1.id}`,
        mode: 'replace',
      });
      assert.equal(restoreRetitled.status, 200);
      const msEntries = (await fs.readdir(path.join(regDir, 'manuscripts', 'ms-voyage'))).filter((n) =>
        /^0*1-.*\.md$/i.test(n)
      );
      assert.equal(msEntries.length, 1, 'restoring retitled chapter must not create a duplicate 01-*.md file');

      // (e3) Wrong-page trash restore must be rejected with 400
      const otherTrash = await copyToTrash(regDir, path.join(regDir, 'memory', 'notes', 'Research', 'Tides.md'));
      const wrongRestore = await apiJson(regSrv, 'POST', '/api/history/page/restore', {
        ref: 'ms-voyage/1',
        versionId: `trash:${path.basename(otherTrash)}`,
        mode: 'replace',
      });
      assert.equal(wrongRestore.status, 400);
    } finally {
      await regSrv.close();
    }
  });

  // 9. Round-2 review regressions:
  //    (A) undeclared 01-*.md sibling (e.g. 01-harbour-LAPTOP.md) never conflated with chapter 1
  //    (B) named checkpoint holding > maxBytes (later deleted) never wipes subsequent daily snapshots
  //    (C) unreadable/damaged manifest pauses object GC so its objects survive when restored
  await check('round-2 regressions: 01-sync copy isolated, oversized checkpoint keeps dailies, unreadable manifest spares objects', async () => {
    const r2Dir = path.join(tmpRoot, 'archive-round2');
    await seedFixtureArchive(r2Dir);

    // (B) Named checkpoint with 12 KB attachment exceeding tight 8 KB cap, then delete attachment
    const bigAtt = path.join(r2Dir, 'memory', 'notes', 'heavy.bin');
    await atomicWriteFile(bigAtt, Buffer.alloc(12 * 1024, 0x61));
    await atomicWriteFile(path.join(r2Dir, 'memory', 'notes', 'OnlyInCp.md'), 'UNIQUE CHECKPOINT PAGE\n', 'utf8');
    const heavyCp = await captureArchiveSnapshot(r2Dir, {
      name: 'Heavy checkpoint',
      checkpoint: true,
      now: Date.parse('2026-12-17T10:00:00Z'),
      machineTag: 'win32-r20001',
    });
    await fs.unlink(bigAtt);
    await fs.unlink(path.join(r2Dir, 'memory', 'notes', 'OnlyInCp.md'));

    // Take Day 2 and Day 3 auto snapshots under tight 8 KB cap -> both dailies must survive!
    await atomicWriteFile(path.join(r2Dir, 'memory', 'notes', 'Research', 'Tides.md'), 'DAY 2 TIDES\n', 'utf8');
    const d2 = await captureArchiveSnapshot(r2Dir, {
      auto: true,
      day: '2026-12-18',
      now: Date.parse('2026-12-18T10:00:00Z'),
      machineTag: 'win32-r20001',
      pruneOpts: { maxBytes: 8 * 1024 },
    });
    await atomicWriteFile(path.join(r2Dir, 'memory', 'notes', 'Research', 'Tides.md'), 'DAY 3 TIDES\n', 'utf8');
    const d3 = await captureArchiveSnapshot(r2Dir, {
      auto: true,
      day: '2026-12-19',
      now: Date.parse('2026-12-19T10:00:00Z'),
      machineTag: 'win32-r20001',
      pruneOpts: { maxBytes: 8 * 1024 },
    });
    const daysAfterHeavy = (await listHistoryDays(r2Dir)).days.map((d) => d.id);
    assert.ok(daysAfterHeavy.includes(heavyCp.id), 'heavy named checkpoint kept');
    assert.ok(daysAfterHeavy.includes(d2.id), 'earlier daily snapshot kept despite heavy named checkpoint');
    assert.ok(daysAfterHeavy.includes(d3.id), 'newest daily snapshot kept');

    // (C) Temporarily damage heavyCp's manifest, run pruneHistory, restore manifest -> OnlyInCp.md still readable!
    const cpManifestAbs = path.join(r2Dir, 'history', 'days', `${heavyCp.id}.json`);
    const cpRawBackup = await fs.readFile(cpManifestAbs, 'utf8');
    await fs.writeFile(cpManifestAbs, '{"broken', 'utf8');
    // Age objects > 2h so grace period alone wouldn't save them
    const oldTime = new Date(Date.now() - 2 * 3600 * 1000);
    for (const ofile of await listAllFiles(path.join(r2Dir, 'history', 'objects'))) {
      await fs.utimes(ofile.abs, oldTime, oldTime);
    }
    await pruneHistory(r2Dir);
    await fs.writeFile(cpManifestAbs, cpRawBackup, 'utf8');

    // (A) Sync conflict copy 01-harbour-LAPTOP.md beside real 01-harbour.md
    const realChAbs = path.join(r2Dir, 'manuscripts', 'ms-voyage', '01-harbour.md');
    const copyChRel = 'manuscripts/ms-voyage/01-harbour-LAPTOP.md';
    const copyChAbs = path.join(r2Dir, ...copyChRel.split('/'));
    await atomicWriteFile(realChAbs, 'REAL CHAPTER V1\n', 'utf8');
    await atomicWriteFile(copyChAbs, 'SYNC COPY V1\n', 'utf8');
    const snapWithCopy = await captureArchiveSnapshot(r2Dir, {
      name: 'With sync copy',
      checkpoint: true,
      now: Date.parse('2026-12-20T10:00:00Z'),
      machineTag: 'win32-r20001',
    });
    await atomicWriteFile(realChAbs, 'REAL CHAPTER V2\n', 'utf8');
    await atomicWriteFile(copyChAbs, 'SYNC COPY V2\n', 'utf8');

    const srv = await startServer({ archiveDir: r2Dir, port: 0 });
    try {
      // (C) Verify OnlyInCp.md survived pruneHistory while manifest was temporarily damaged
      const cpFile = await apiJson(
        srv,
        'GET',
        `/api/history/days/${encodeURIComponent(heavyCp.id)}/file?path=${encodeURIComponent('memory/notes/OnlyInCp.md')}`
      );
      assert.equal(cpFile.status, 200);
      assert.match(cpFile.json.other.text, /UNIQUE CHECKPOINT PAGE/);

      // (A1) Restoring the sync copy touches ONLY the sync copy, never real 01-harbour.md
      const restoreCopy = await apiJson(srv, 'POST', '/api/history/page/restore', {
        path: copyChRel,
        versionId: `snap:${snapWithCopy.id}`,
        mode: 'replace',
      });
      assert.equal(restoreCopy.status, 200);
      assert.equal(restoreCopy.json.path, copyChRel);
      assert.equal(await fs.readFile(copyChAbs, 'utf8'), 'SYNC COPY V1\n');
      assert.equal(await fs.readFile(realChAbs, 'utf8'), 'REAL CHAPTER V2\n');

      // (A2) Forgetting the sync copy removes ONLY the sync copy, preserving real 01-harbour.md history
      const forgetCopy = await apiJson(srv, 'POST', '/api/history/forget', { path: copyChRel });
      assert.equal(forgetCopy.status, 200);
      const realHist = await apiJson(srv, 'GET', '/api/history/page?ref=ms-voyage/1');
      assert.equal(realHist.status, 200);
      assert.ok(
        realHist.json.versions.some((v) => v.id === `snap:${snapWithCopy.id}`),
        'forgetting 01-harbour-LAPTOP.md must never erase real 01-harbour.md history'
      );
    } finally {
      await srv.close();
    }
  });
} finally {
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

if (failed > 0) {
  console.error(`\n${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll data-history-any-day checks passed.');
