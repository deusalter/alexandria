#!/usr/bin/env node
// Two-computer synced-folder proof suite (data 6):
// Runs two live servers on two copies of an archive with a deliberately bad sync script
// covering Syncthing, Dropbox, OneDrive, iCloud, git conflicts, half-written files,
// cloud placeholders, .alexandria/ cache sync, two apps open at once, Windows/macOS
// case and accent differences, append-only .jsonl record merges, and state.json _rev merges.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import {
  checkPortableFilename,
  detectGitConflictMarkers,
  parseConflictFilename,
} from '../server/sync/names.mjs';
import { mergeJsonlContent, mergeStateJson } from '../server/sync/merge.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.stack ? err.stack : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function copyTree(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const e of entries) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) {
      await copyTree(s, d);
    } else if (e.isFile()) {
      await fs.copyFile(s, d);
    }
  }
}

function makeAuthFetch(srv) {
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };
  return {
    base,
    fetch: (relUrl, init = {}) =>
      fetch(`${base}${relUrl}`, {
        ...init,
        headers: { ...headers, ...(init.headers || {}) },
      }),
  };
}

/**
 * Deliberately bad sync helper: copies diverging files from `fromDir` into `toDir`
 * using the conflict naming styles of Syncthing, Dropbox, OneDrive, iCloud, and git,
 * AND recklessly copies `.alexandria/` cache files and peer presence heartbeats across.
 */
async function badSyncOneWay(fromDir, toDir, { provider = 'syncthing', device = 'MAC01', syncRelPaths = [] } = {}) {
  for (const rel of syncRelPaths) {
    const src = path.join(fromDir, ...rel.split('/'));
    const dst = path.join(toDir, ...rel.split('/'));
    let srcBuf;
    try {
      srcBuf = await fs.readFile(src);
    } catch {
      continue;
    }
    await fs.mkdir(path.dirname(dst), { recursive: true });
    let dstBuf = null;
    try {
      dstBuf = await fs.readFile(dst);
    } catch {}

    if (!dstBuf) {
      await fs.writeFile(dst, srcBuf);
      continue;
    }
    if (dstBuf.equals(srcBuf)) continue;

    // Both sides changed the same file! Produce a sync-program-specific conflict.
    const dir = path.dirname(dst);
    const base = path.basename(dst);
    const ext = path.extname(base);
    const stem = ext ? base.slice(0, -ext.length) : base;

    if (provider === 'syncthing') {
      await fs.writeFile(path.join(dir, `${stem}.sync-conflict-20261222-143012-${device}${ext}`), srcBuf);
    } else if (provider === 'dropbox') {
      await fs.writeFile(path.join(dir, `${stem} (${device}'s conflicted copy 2026-12-22)${ext}`), srcBuf);
    } else if (provider === 'onedrive') {
      await fs.writeFile(path.join(dir, `${stem}-DESKTOP-${device}${ext}`), srcBuf);
    } else if (provider === 'icloud') {
      await fs.writeFile(path.join(dir, `${stem} 2${ext}`), srcBuf);
    } else if (provider === 'git') {
      const marked =
        `<<<<<<< HEAD\n${dstBuf.toString('utf8')}\n=======\n${srcBuf.toString('utf8')}\n>>>>>>> ${device}\n`;
      await fs.writeFile(dst, marked, 'utf8');
    }
  }
}

async function seedSmallArchive(dir) {
  await ensureArchiveLayout(dir);
  await atomicWriteJson(path.join(dir, 'books', 'w-moby', 'meta.json'), {
    id: 'w-moby',
    title: 'Moby-Dick',
    short: 'Moby-Dick',
    author: 'Herman Melville',
    year: 1851,
  });
  await atomicWriteJson(path.join(dir, 'books', 'w-moby', 'text', '001.json'), {
    id: 't-moby-1',
    n: 1,
    title: 'Loomings',
    blocks: [
      { id: 't-moby-1:1', n: 1, text: 'Call me Ishmael. Some years ago—never mind how long precisely.' },
      { id: 't-moby-1:2', n: 2, text: 'There now is your insular city of the Manhattoes.' },
    ],
    footnotes: [],
  });
  await atomicWriteJson(path.join(dir, 'manuscripts', 'ms-voyage', 'manuscript.json'), {
    id: 'ms-voyage',
    title: 'Voyage Notes',
    kind: 'essay',
    started: '2026-12-01',
    chapters: [{ n: 1, id: 'ms-voyage/01', title: 'Opening', file: '01-opening.md' }],
  });
  await atomicWriteFile(
    path.join(dir, 'manuscripts', 'ms-voyage', '01-opening.md'),
    'First draft sentence written before travelling.\n',
    'utf8'
  );
  await atomicWriteFile(
    path.join(dir, 'memory', 'notes', 'Research', 'Harbour.md'),
    '# Harbour\n\nOriginal harbour observations.\n',
    'utf8'
  );
  await atomicWriteFile(
    path.join(dir, 'memory', 'notes', 'Research', 'Untitled.md'),
    'First untitled note.\n',
    'utf8'
  );
  await atomicWriteFile(
    path.join(dir, 'memory', 'notes', 'Research', 'Untitled 2.md'),
    'Second untitled note created by the user.\n',
    'utf8'
  );
  await atomicWriteFile(
    path.join(dir, 'memory', 'yours', '2026-12-22-morning.md'),
    '---\nid: h-2026-12-22\ndate: 2026-12-22\ntitle: Morning\nkind: journal\n---\n\nStarted at dawn.\n',
    'utf8'
  );
  await atomicWriteFile(
    path.join(dir, 'notes', 'w-moby.jsonl'),
    JSON.stringify({
      id: 'a-001',
      date: '2026-12-20',
      kind: 'note',
      workId: 'w-moby',
      textId: 't-moby-1',
      target: 't-moby-1:1',
      targetType: 'block',
      quote: 'Call me Ishmael.',
      start: 0,
      end: 16,
      note: 'Opening invocation.',
      motifs: ['sea'],
      links: [],
    }) + '\n',
    'utf8'
  );
}

async function run() {
  const rootTmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-sync-test-'));
  const dirA = path.join(rootTmp, 'computer-a');
  const dirB = path.join(rootTmp, 'computer-b');
  let srvA = null;
  let srvB = null;

  try {
    // 1. Unit checks for conflict filename detection across all five sync programs + no false positives
    await check('conflict filename parser recognizes Syncthing, Dropbox, OneDrive, iCloud, git, and Alexandria without false positives', async () => {
      const sibs = [
        '01-opening.md',
        'w-moby.jsonl',
        'Untitled.md',
        'Untitled 2.md',
        'Meditations.md',
        'Meditations 2.md',
        'Shakespeare.md',
        'Shakespeare-Macbeth.md',
        'Essay.md',
        'Essay-winter.md',
        'Intro.md',
        'Intro-Machine-Learning.md',
        'Trip.md',
        'Trip (2).md',
        'Plan.md',
        'Plan - Copy.md',
        'Lecture.md',
        'Lecture 12.md',
        'state.json',
      ];

      // Unambiguous patterns match everywhere (including free notes folders)
      assert.equal(parseConflictFilename('01-opening.sync-conflict-20261222-143012-MAC01.md', sibs)?.provider, 'syncthing');
      assert.equal(parseConflictFilename("01-opening (Work Mac's conflicted copy 2026-12-22).md", sibs)?.provider, 'dropbox');
      assert.equal(parseConflictFilename('01-opening-DESKTOP-9K2AB1C.md', sibs)?.provider, 'onedrive');
      assert.equal(parseConflictFilename('01-opening.md.orig', sibs)?.provider, 'git');
      assert.equal(parseConflictFilename('01-opening.conflict-20261222-143012-win32.md', sibs)?.provider, 'alexandria');

      // Ambiguous numbered/copy names match ONLY in structured archive directories (`allowAmbiguous: true`)
      assert.equal(parseConflictFilename('01-opening - Copy.md', sibs, { allowAmbiguous: true })?.provider, 'onedrive');
      assert.equal(parseConflictFilename('01-opening-DESKTOP-HOME.md', sibs, { allowAmbiguous: true })?.provider, 'onedrive');
      assert.equal(parseConflictFilename('01-opening-MacBook-Pro.md', sibs, { allowAmbiguous: true })?.provider, 'onedrive');
      assert.equal(parseConflictFilename('01-opening (1).md', sibs, { allowAmbiguous: true })?.provider, 'onedrive');
      assert.equal(parseConflictFilename('01-opening 2.md', sibs, { allowAmbiguous: true })?.provider, 'icloud');

      // Ordinary user-named notes must NEVER be mistaken for conflicts (default allowAmbiguous: false)
      for (const ordinary of [
        '01-opening.md',
        'Untitled 2.md',
        '02-mid-ocean.md',
        'Meditations 2.md',
        'Shakespeare-Macbeth.md',
        'Essay-winter.md',
        'Intro-Machine-Learning.md',
        'Trip (2).md',
        'Plan - Copy.md',
        'Essay-iMac.md',
        'Essay-LAPTOP-GAMING.md',
        'Lecture 12.md',
      ]) {
        assert.equal(parseConflictFilename(ordinary, sibs), null, `Ordinary filename "${ordinary}" must not be treated as a conflict`);
      }

      const markers = detectGitConflictMarkers('top\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> mac\nbottom');
      assert.ok(markers);
      assert.equal(markers.oursText, 'top\nours\nbottom');
      assert.equal(markers.theirsText, 'top\ntheirs\nbottom');

      // Conflict markers quoted inside a fenced Markdown code block must NOT be flagged
      const fenced = 'Example:\n```text\n<<<<<<< HEAD\nfoo\n=======\nbar\n>>>>>>> other\n```\nDone.\n';
      assert.equal(detectGitConflictMarkers(fenced), null, 'Markers inside fenced code blocks must be ignored');
    });

    // 2. Unit checks for append-only .jsonl record merge and state.json _rev merge
    await check('JSONL record merge preserves colliding sequential ids and flags same-record edits; state.json never resurrects stepped-back arrangements', async () => {
      const a = [
        JSON.stringify({ id: 'a-001', target: 't-1:1', quote: 'alpha', note: 'from A', kind: 'note' }),
        JSON.stringify({ id: 'a-002', target: 't-1:2', quote: 'beta', note: 'note A2', kind: 'note' }),
      ].join('\n') + '\n';
      const b = [
        JSON.stringify({ id: 'a-001', target: 't-1:1', quote: 'alpha', note: 'from A', kind: 'note' }),
        // Same sequential id a-002, different target/quote -> must keep BOTH!
        JSON.stringify({ id: 'a-002', target: 't-1:3', quote: 'gamma', note: 'note B2', kind: 'note' }),
      ].join('\n') + '\n';

      const merged = mergeJsonlContent(a, b, { domain: 'annotations' });
      assert.equal(merged.recordConflicts.length, 0);
      assert.equal(merged.reidCount, 1);
      const outObjs = merged.mergedText.trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(outObjs.length, 3, 'All 3 distinct annotations must survive');
      assert.ok(outObjs.some((o) => o.quote === 'beta'));
      assert.ok(outObjs.some((o) => o.quote === 'gamma' && o.id.startsWith('a-002-')));

      // Same id, same anchor, DIFFERENT note text -> must flag conflict and never silently drop one!
      const bEdited = JSON.stringify({ id: 'a-001', target: 't-1:1', quote: 'alpha', note: 'edited on B', kind: 'note' }) + '\n';
      const conflicted = mergeJsonlContent(a, bEdited, { domain: 'annotations' });
      assert.equal(conflicted.recordConflicts.length, 1);

      // state.json with `_rev` tombstones: stepping back from `hand.state` on A must NOT be resurrected by older B
      const stateA = {
        theme: 'mordant',
        reading: { 'w-1': { textId: 't-1-3', updatedAt: 2000 } },
        _rev: {
          theme: { seq: 4, at: 2000 },
          reading: { seq: 4, at: 2000 },
          'hand.state': { seq: 5, at: 2500, deleted: true },
        },
      };
      const stateB = {
        theme: 'tacet',
        'hand.state': { base: { layout: 'split' }, log: [{ id: 'arr-1' }] },
        reading: { 'w-2': { textId: 't-2-1', updatedAt: 1500 } },
        _rev: {
          theme: { seq: 2, at: 1000 },
          reading: { seq: 3, at: 1500 },
          'hand.state': { seq: 3, at: 1200 },
        },
      };
      const sm = mergeStateJson(stateA, stateB, { primaryMtimeMs: 2500, conflictMtimeMs: 1500 });
      assert.equal(sm.merged.theme, 'mordant');
      assert.equal('hand.state' in sm.merged, false, 'Stepped-back arrangement must not be resurrected');
      assert.equal(sm.merged._rev['hand.state'].deleted, true);
      assert.equal(sm.merged._rev['hand.state'].seq, 5);
      assert.equal(sm.merged.reading['w-1'].textId, 't-1-3');
      assert.equal(sm.merged.reading['w-2'].textId, 't-2-1');

      // A list that remembers when each thing was put in or taken out: what was done on both computers stays, the later counts.
      const [p, q, r] = ['{"at":"p"}', '{"at":"q"}', '{"at":"r"}'], copy = (at, list, last) => ({ 'bookmarks.w-1': list.map((x) => JSON.parse(x)), _rev: { 'bookmarks.w-1': { seq: at, at, last } } });
      const old = '{"at":"old"}', here = copy(3000, [p, r], { [p]: 10, [r]: 40, broken: 5 }), there = copy(2000, [old, q], { [p]: 30, [q]: 20 });
      for (const both of [mergeStateJson(here, there), mergeStateJson(there, here)]) {
        assert.deepEqual(both.merged['bookmarks.w-1'].map((x) => x.at).sort(), ['old', 'q', 'r'], 'p was taken out there after it was put in here; one without a time stays');
        const { [p]: outP, [q]: inQ, [r]: inR } = both.merged._rev['bookmarks.w-1'].last; assert.deepEqual([outP, inQ, inR], [30, 20, 40]);
      }

      // Legacy state.json without `_rev`: arrangement absent in newer copy must still not be resurrected
      const leg = mergeStateJson(
        { theme: 'mordant' },
        { theme: 'tacet', activeArrangement: { id: 'arr-old' } },
        { primaryMtimeMs: 5000, conflictMtimeMs: 1000 }
      );
      assert.equal('activeArrangement' in leg.merged, false, 'Legacy stepped-back arrangement must not return');
    });

    // 3. Spin up TWO real Alexandria servers on two copies of the same archive and sync them badly!
    await seedSmallArchive(dirA);
    await copyTree(dirA, dirB);

    srvA = await startServer({ archiveDir: dirA, port: 0, host: '127.0.0.1' });
    srvB = await startServer({ archiveDir: dirB, port: 0, host: '127.0.0.1' });
    const apiA = makeAuthFetch(srvA);
    const apiB = makeAuthFetch(srvB);

    await check('two open servers protect .alexandria/ and detect each other when peers sync across', async () => {
      // .alexandria/.gitignore and .nobackup are created automatically
      const gitignore = await fs.readFile(path.join(dirA, '.alexandria', '.gitignore'), 'utf8');
      assert.ok(gitignore.includes('*'));

      // Copy B's peer heartbeat + deliberately corrupt a synced index conflict copy into A's .alexandria/
      // ALSO place real undo files with titles containing "mac", "winter", "machine" that must NEVER be deleted!
      await copyTree(path.join(dirB, '.alexandria', 'peers'), path.join(dirA, '.alexandria', 'peers'));
      await fs.writeFile(path.join(dirA, '.alexandria', 'index.sync-conflict-20261222-143012-MAC01.db'), 'corrupt-sqlite-bytes');
      await fs.mkdir(path.join(dirA, '.alexandria', 'undo'), { recursive: true });
      await fs.writeFile(
        path.join(dirA, '.alexandria', 'undo', "ms-voyage (Mac's conflicted copy 2026-12-22).json"),
        '{"broken":'
      );
      const safeUndoFiles = [
        'ms-my-book.json',
        'ms-my-book-mac-diary.json',
        'ms-essay.json',
        'ms-essay-winter.json',
        'ms-essay-machine-age.json',
      ];
      for (const uf of safeUndoFiles) {
        await fs.writeFile(path.join(dirA, '.alexandria', 'undo', uf), JSON.stringify({ revs: {}, state: {} }));
      }

      const scanRes = await (await apiA.fetch('/api/sync/scan', { method: 'POST' })).json();
      assert.equal(scanRes.status.multipleOpen, true, 'Server A must detect Server B open at the same time');
      assert.ok(scanRes.status.peers.length >= 1);
      assert.ok(scanRes.status.cacheCleaned >= 2, 'Disposable .alexandria/ conflict copies must be cleaned');
      for (const uf of safeUndoFiles) {
        await fs.access(path.join(dirA, '.alexandria', 'undo', uf));
      }

      // Server A must still be completely healthy and able to serve books
      const health = await (await apiA.fetch('/api/health')).json();
      assert.equal(health.ok, true);
      assert.equal(health.counts.works, 1);
    });

    await check('bad sync of concurrent edits keeps both versions across Syncthing, Dropbox, OneDrive, iCloud, and git', async () => {
      // Both computers edit the same manuscript chapter differently
      await atomicWriteFile(
        path.join(dirA, 'manuscripts', 'ms-voyage', '01-opening.md'),
        'Opening revised on Computer A (Windows).\n',
        'utf8'
      );
      await atomicWriteFile(
        path.join(dirB, 'manuscripts', 'ms-voyage', '01-opening.md'),
        'Opening revised on Computer B (Mac).\n',
        'utf8'
      );

      // Both computers edit the same memory entry differently (Dropbox)
      await atomicWriteFile(
        path.join(dirA, 'memory', 'yours', '2026-12-22-morning.md'),
        '---\nid: h-2026-12-22\ndate: 2026-12-22\ntitle: Morning\nkind: journal\n---\n\nCoffee on Windows.\n',
        'utf8'
      );
      await atomicWriteFile(
        path.join(dirB, 'memory', 'yours', '2026-12-22-morning.md'),
        '---\nid: h-2026-12-22\ndate: 2026-12-22\ntitle: Morning\nkind: journal\n---\n\nTea on Mac.\n',
        'utf8'
      );

      // Both computers edit the same linked note differently (OneDrive + git markers on another note)
      await atomicWriteFile(
        path.join(dirA, 'memory', 'notes', 'Research', 'Harbour.md'),
        '# Harbour\n\nTide table from Computer A.\n',
        'utf8'
      );
      await atomicWriteFile(
        path.join(dirB, 'memory', 'notes', 'Research', 'Harbour.md'),
        '# Harbour\n\nTide table from Computer B.\n',
        'utf8'
      );
      await atomicWriteFile(
        path.join(dirA, 'memory', 'notes', 'Research', 'GitNote.md'),
        'Shared intro\nLine from A\n',
        'utf8'
      );
      await atomicWriteFile(
        path.join(dirB, 'memory', 'notes', 'Research', 'GitNote.md'),
        'Shared intro\nLine from B\n',
        'utf8'
      );
      // iCloud conflict copy on a structured archive file (books/w-moby/meta.json)
      await atomicWriteJson(path.join(dirB, 'books', 'w-moby', 'meta.json'), {
        id: 'w-moby',
        title: 'Moby-Dick',
        short: 'Moby-Dick',
        author: 'Herman Melville',
        year: 1851,
        note: 'Mac edition note',
      });
      // Book chapter conflict copy must NOT appear as a duplicate chapter in /api/works/:id/texts
      await atomicWriteJson(path.join(dirA, 'books', 'w-moby', 'text', '001.sync-conflict-20261222-143012-MAC01.json'), {
        id: 't-moby-1',
        n: 1,
        title: 'Loomings (Mac copy)',
        blocks: [{ id: 't-moby-1:1', n: 1, text: 'Conflicted chapter copy.' }],
        footnotes: [],
      });

      // Ordinary user-named notes (including identical Standup templates & fenced code block with git markers)
      // must stay listed, searchable, untouched, and never flagged as conflicts!
      await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Research', 'Meditations.md'), 'Marcus Aurelius Book 1.\n', 'utf8');
      await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Research', 'Meditations 2.md'), 'Marcus Aurelius Book 2 uniqueword.\n', 'utf8');
      await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Research', 'Shakespeare.md'), 'Plays overview.\n', 'utf8');
      await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Research', 'Shakespeare-Macbeth.md'), 'Macbeth tragedy macbethunique.\n', 'utf8');
      await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Research', 'Standup.md'), '- Yesterday\n- Today\n', 'utf8');
      await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Research', 'Standup 2.md'), '- Yesterday\n- Today\n', 'utf8');
      await atomicWriteFile(
        path.join(dirA, 'memory', 'notes', 'Research', 'GitGuide.md'),
        '# How git markers look\n\n```text\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> main\n```\n',
        'utf8'
      );
      await atomicWriteFile(path.join(dirA, 'memory', 'notes', 'Research', 'Compass.md'), 'Compass bearing north.\n', 'utf8');

      // Run deliberately bad syncs from B -> A across all 5 sync program styles!
      await badSyncOneWay(dirB, dirA, { provider: 'syncthing', device: 'MAC01', syncRelPaths: ['manuscripts/ms-voyage/01-opening.md'] });
      await badSyncOneWay(dirB, dirA, { provider: 'dropbox', device: 'MacBook', syncRelPaths: ['memory/yours/2026-12-22-morning.md'] });
      await badSyncOneWay(dirB, dirA, { provider: 'onedrive', device: 'MAC99X1', syncRelPaths: ['memory/notes/Research/Harbour.md'] });
      await badSyncOneWay(dirB, dirA, { provider: 'icloud', syncRelPaths: ['books/w-moby/meta.json'] });
      await badSyncOneWay(dirB, dirA, { provider: 'git', device: 'mac', syncRelPaths: ['memory/notes/Research/GitNote.md'] });

      const listRes = await (await apiA.fetch('/api/sync/conflicts')).json();
      assert.equal(listRes.count, 6, `Expected 6 conflicts (5 + book chapter conflict; no ordinary notes), got ${listRes.count}: ${JSON.stringify(listRes.conflicts.map((c) => c.otherRelPath))}`);

      // Ordinary notes & identical Standup 2.md must stay on disk, in /api/notes/list, and in /api/search!
      await fs.access(path.join(dirA, 'memory', 'notes', 'Research', 'Standup 2.md'));
      const notesListAfter = await (await apiA.fetch('/api/notes/list?sync=1')).json();
      for (const expectedNote of ['Research/Meditations 2.md', 'Research/Shakespeare-Macbeth.md', 'Research/Standup 2.md', 'Research/GitGuide.md']) {
        assert.ok(
          notesListAfter.notes.some((n) => n.path === expectedNote),
          `Ordinary note "${expectedNote}" must remain visible in /api/notes/list`
        );
      }
      const searchMacbeth = await (await apiA.fetch('/api/search?q=macbethunique')).json();
      assert.ok(searchMacbeth.total >= 1, 'Shakespeare-Macbeth.md must stay searchable');
      const searchMed2 = await (await apiA.fetch('/api/search?q=uniqueword')).json();
      assert.ok(searchMed2.total >= 1, 'Meditations 2.md must stay searchable');

      // Book chapter conflict copy must NOT appear as a second chapter in /api/works/w-moby/texts!
      const bookTexts = await (await apiA.fetch('/api/works/w-moby/texts')).json();
      assert.equal(bookTexts.texts.length, 1, 'Book chapter conflict copy must not appear as a second chapter');

      const msConflict = listRes.conflicts.find((c) => c.provider === 'syncthing' && c.domain === 'manuscript');
      const bookChConflict = listRes.conflicts.find((c) => c.provider === 'syncthing' && c.domain === 'book-text');
      const dropboxConflict = listRes.conflicts.find((c) => c.provider === 'dropbox');
      const onedriveConflict = listRes.conflicts.find((c) => c.provider === 'onedrive');
      const icloudConflict = listRes.conflicts.find((c) => c.provider === 'icloud');
      const gitConflict = listRes.conflicts.find((c) => c.provider === 'git');
      assert.ok(msConflict && bookChConflict && dropboxConflict && onedriveConflict && icloudConflict && gitConflict);

      // Manuscript conflict copy must NOT show up as a bogus extra chapter before resolution
      const draftBefore = await (await apiA.fetch('/api/manuscripts/ms-voyage/draft')).json();
      assert.equal(draftBefore.manuscript.chapters.length, 1);

      // Waiting conflict copies must NOT appear in Notes list, Find, Graph, or Daybook
      assert.ok(
        !notesListAfter.notes.some((n) => /DESKTOP-MAC99X1/i.test(n.path)),
        `Conflict copies leaked into /api/notes/list: ${JSON.stringify(notesListAfter.notes.map((n) => n.path))}`
      );
      const searchFind = await (await apiA.fetch('/api/search?q=' + encodeURIComponent('Tide table from Computer B'))).json();
      assert.equal(searchFind.total, 0, 'Unresolved OneDrive conflict copy must not appear in Find');
      const graphData = await (await apiA.fetch('/api/graph')).json();
      assert.ok(
        !graphData.nodes.some((n) => /DESKTOP-MAC99X1|sync-conflict|conflicted copy/i.test(String(n.id || ''))),
        'Conflict copies must not appear as nodes in /api/graph'
      );
      const corpusData = await (await apiA.fetch('/api/corpus.json?mode=lean')).json();
      assert.equal(
        (corpusData.memories).filter((m) => /conflicted copy/i.test(String(m.source || ''))).length,
        0,
        'Dropbox conflict copy must not appear as a second Daybook entry'
      );

      // Exact openRoute values matching ui/js/router.js hrefFor
      assert.equal(msConflict.openRoute, '#studio/ms-voyage/01');
      assert.equal(dropboxConflict.openRoute, '#human-memory/h-2026-12-22');
      assert.equal(onedriveConflict.openRoute, '#human-memory/n/Research/Harbour.md');
      assert.equal(icloudConflict.openRoute, '#reader/w-moby');

      // Inspect side-by-side detail: `by` (no fabricated labels), `rev`, `mtime: null` on git markers
      const detailRes = await (await apiA.fetch(`/api/sync/conflicts/${msConflict.id}`)).json();
      assert.equal('label' in detailRes.conflict.current, false, 'Must not fabricate current.label');
      assert.equal('label' in detailRes.conflict.other, false, 'Must not fabricate other.label');
      assert.equal(detailRes.conflict.current.by, null);
      assert.equal(detailRes.conflict.other.by, 'MAC01');
      assert.ok(detailRes.conflict.rev && detailRes.conflict.rev.current && detailRes.conflict.rev.other);
      assert.ok(detailRes.conflict.current.text.includes('Computer A'));
      assert.ok(detailRes.conflict.other.text.includes('Computer B'));
      assert.ok(detailRes.conflict.diff.some((d) => d.type === 'removed'));
      assert.ok(detailRes.conflict.diff.some((d) => d.type === 'added'));

      // Git markers detail must set mtime: null on both sides (file mtime is neither version's)
      const gitDetailRes = await (await apiA.fetch(`/api/sync/conflicts/${gitConflict.id}`)).json();
      assert.equal(gitDetailRes.conflict.current.mtime, null);
      assert.equal(gitDetailRes.conflict.other.mtime, null);
      assert.equal(gitDetailRes.conflict.other.by, 'mac');

      // iCloud conflict has no real device name -> other.by must be null
      const icloudDetailRes = await (await apiA.fetch(`/api/sync/conflicts/${icloudConflict.id}`)).json();
      assert.equal(icloudDetailRes.conflict.other.by, null);

      // Optimistic `rev` check: stale rev returns 409 with fresh detail and writes nothing
      const staleRes = await apiA.fetch(`/api/sync/conflicts/${msConflict.id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          choice: 'keep-current',
          rev: { current: 'stale-rev-000', other: detailRes.conflict.rev.other },
        }),
      });
      assert.equal(staleRes.status, 409, 'Stale rev must be rejected with 409');
      const staleBody = await staleRes.json();
      assert.ok(staleBody.conflict && staleBody.conflict.rev.current === detailRes.conflict.rev.current);

      // Resolve manuscript conflict with `keep-both` passing the matching `rev`: both versions stay as real chapters!
      const keepBothRes = await (
        await apiA.fetch(`/api/sync/conflicts/${msConflict.id}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ choice: 'keep-both', rev: detailRes.conflict.rev }),
        })
      ).json();
      assert.equal(keepBothRes.ok, true);
      assert.ok(keepBothRes.createdPath && keepBothRes.createdPath.endsWith('.md'));

      const draftAfter = await (await apiA.fetch('/api/manuscripts/ms-voyage/draft')).json();
      assert.equal(draftAfter.manuscript.chapters.length, 2, 'keep-both must expose both versions as readable chapters');

      // Resolve Dropbox memory conflict with `keep-other` (primary must be backed up to .trash/)
      const keepOtherRes = await (
        await apiA.fetch(`/api/sync/conflicts/${dropboxConflict.id}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ choice: 'keep-other' }),
        })
      ).json();
      assert.equal(keepOtherRes.ok, true);
      assert.ok(keepOtherRes.trashedPaths.length >= 2, 'Both overwritten primary and retired conflict copy must be in .trash/');
      const memText = await fs.readFile(path.join(dirA, 'memory', 'yours', '2026-12-22-morning.md'), 'utf8');
      assert.ok(memText.includes('Tea on Mac.'));

      // Resolve git-markers conflict with `save-merged`
      const mergeRes = await (
        await apiA.fetch(`/api/sync/conflicts/${gitConflict.id}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ choice: 'save-merged', mergedText: 'Shared intro\nLine from A\nLine from B\n' }),
        })
      ).json();
      assert.equal(mergeRes.ok, true);
      const gitFinal = await fs.readFile(path.join(dirA, 'memory', 'notes', 'Research', 'GitNote.md'), 'utf8');
      assert.equal(gitFinal, 'Shared intro\nLine from A\nLine from B\n');

      // Resolve OneDrive, iCloud, and book-chapter conflicts with `keep-current`
      for (const c of [onedriveConflict, icloudConflict, bookChConflict]) {
        const r = await (
          await apiA.fetch(`/api/sync/conflicts/${c.id}/resolve`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ choice: 'keep-current' }),
          })
        ).json();
        assert.equal(r.ok, true);
      }

      const remaining = await (await apiA.fetch('/api/sync/conflicts')).json();
      assert.equal(remaining.count, 0);
    });

    await check('append-only notes/*.jsonl auto-merges distinct annotations and surfaces same-record edit conflicts', async () => {
      // Both Server A and Server B create a brand-new annotation independently on the same book!
      // Both count on to 2 on their own copy, each with a tail of its own.
      const rA = await apiA.fetch('/api/annotations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ textId: 't-moby-1', block: 1, quote: 'Ishmael', note: 'Added on A', kind: 'note' }),
      });
      assert.equal(rA.status, 201);
      const rB = await apiB.fetch('/api/annotations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ textId: 't-moby-1', block: 2, quote: 'Manhattoes', note: 'Added on B', kind: 'note' }),
      });
      assert.equal(rB.status, 201);

      // Bad-sync creates a Syncthing conflict copy of notes/w-moby.jsonl on A
      await badSyncOneWay(dirB, dirA, { provider: 'syncthing', device: 'MAC01', syncRelPaths: ['notes/w-moby.jsonl'] });

      const scan = await (await apiA.fetch('/api/sync/scan', { method: 'POST' })).json();
      assert.ok(scan.status.autoMerged >= 1, 'Non-conflicting JSONL annotations must auto-merge');
      assert.equal(scan.conflicts.length, 0);

      // Verify all 3 annotations (a-001, A's Ishmael note, B's Manhattoes note) are indexed & searchable!
      const sA = await (await apiA.fetch('/api/search?q=' + encodeURIComponent('Added on A'))).json();
      const sB = await (await apiA.fetch('/api/search?q=' + encodeURIComponent('Added on B'))).json();
      assert.ok(sA.total >= 1, 'Annotation from A must survive merge');
      assert.ok(sB.total >= 1, 'Annotation from B must survive merge');

      // Now BOTH computers edit the SAME annotation `a-001` with different note text -> must surface a conflict!
      await apiA.fetch('/api/annotations/a-001', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'Revised on Windows' }),
      });
      await apiB.fetch('/api/annotations/a-001', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'Revised on Mac' }),
      });
      await badSyncOneWay(dirB, dirA, { provider: 'dropbox', device: 'MacBook', syncRelPaths: ['notes/w-moby.jsonl'] });

      const confList = await (await apiA.fetch('/api/sync/conflicts')).json();
      assert.equal(confList.count, 1);
      assert.equal(confList.conflicts[0].kind, 'jsonl-record');

      // Resolve with `keep-both` -> BOTH edited versions survive!
      const resBoth = await (
        await apiA.fetch(`/api/sync/conflicts/${confList.conflicts[0].id}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ choice: 'keep-both' }),
        })
      ).json();
      assert.equal(resBoth.ok, true);
      const rawMerged = await fs.readFile(path.join(dirA, 'notes', 'w-moby.jsonl'), 'utf8');
      assert.ok(rawMerged.includes('Revised on Windows'));
      assert.ok(rawMerged.includes('Revised on Mac'));

      // Git conflict markers in notes/w-moby.jsonl:
      // - `keep-current` must preserve non-conflicting records from `theirs` (never drop a-902!)
      // - `keep-both` must keep BOTH records in the SAME file with distinct ids (no duplicate id, no w-moby-other.jsonl!)
      const recA = JSON.stringify({ id: 'a-901', workId: 'w-moby', textId: 't-moby-1', target: 't-moby-1:1', quote: 'Call me Ishmael.', start: 0, end: 16, note: 'MINEWORD', kind: 'note' });
      const recB = JSON.stringify({ id: 'a-901', workId: 'w-moby', textId: 't-moby-1', target: 't-moby-1:1', quote: 'Call me Ishmael.', start: 0, end: 16, note: 'THEIRSWORD', kind: 'note' });
      const recUnconflicted = JSON.stringify({ id: 'a-902', workId: 'w-moby', textId: 't-moby-1', target: 't-moby-1:2', quote: 'Manhattoes', start: 0, end: 10, note: 'ONLYTHEIRS', kind: 'note' });
      const gitMarkedJsonl = `<<<<<<< HEAD\n${recA}\n=======\n${recB}\n${recUnconflicted}\n>>>>>>> other\n`;

      // Test keep-current on git-marked JSONL
      await atomicWriteFile(path.join(dirA, 'notes', 'w-moby.jsonl'), gitMarkedJsonl, 'utf8');
      const gitList1 = await (await apiA.fetch('/api/sync/conflicts')).json();
      const gitJsonl1 = gitList1.conflicts.find((c) => c.relPath === 'notes/w-moby.jsonl');
      assert.ok(gitJsonl1, 'Git conflict in JSONL with edited a-901 must surface');
      const kcJsonlRes = await (
        await apiA.fetch(`/api/sync/conflicts/${gitJsonl1.id}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ choice: 'keep-current' }),
        })
      ).json();
      assert.equal(kcJsonlRes.ok, true);
      const afterKeepCur = await fs.readFile(path.join(dirA, 'notes', 'w-moby.jsonl'), 'utf8');
      assert.ok(afterKeepCur.includes('MINEWORD'), 'keep-current must keep ours for conflicting a-901');
      assert.ok(afterKeepCur.includes('ONLYTHEIRS'), 'keep-current must preserve non-conflicting a-902 from theirs');

      // Test keep-both on git-marked JSONL: distinct ids in same file, PATCH edits ONLY yours!
      await atomicWriteFile(path.join(dirA, 'notes', 'w-moby.jsonl'), gitMarkedJsonl, 'utf8');
      const gitList2 = await (await apiA.fetch('/api/sync/conflicts')).json();
      const gitJsonl2 = gitList2.conflicts.find((c) => c.relPath === 'notes/w-moby.jsonl');
      assert.ok(gitJsonl2);
      const kbJsonlRes = await (
        await apiA.fetch(`/api/sync/conflicts/${gitJsonl2.id}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ choice: 'keep-both' }),
        })
      ).json();
      assert.equal(kbJsonlRes.ok, true);
      assert.equal(kbJsonlRes.createdPath, undefined, 'JSONL keep-both must stay inside notes/w-moby.jsonl without creating w-moby-other.jsonl');
      const afterKeepBothLines = (await fs.readFile(path.join(dirA, 'notes', 'w-moby.jsonl'), 'utf8'))
        .trim().split('\n').map((l) => JSON.parse(l));
      const ids = afterKeepBothLines.map((r) => r.id);
      assert.equal(new Set(ids).size, ids.length, 'Every annotation must have a unique id after keep-both');
      assert.ok(afterKeepBothLines.some((r) => r.id === 'a-901' && r.note === 'MINEWORD'));
      assert.ok(afterKeepBothLines.some((r) => r.id.startsWith('a-901-') && r.note === 'THEIRSWORD'));
      assert.ok(afterKeepBothLines.some((r) => r.id === 'a-902' && r.note === 'ONLYTHEIRS'));

      const patchMine = await apiA.fetch('/api/annotations/a-901', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'EDITED MY OWN' }),
      });
      assert.equal(patchMine.status, 200);
      const afterPatch = await fs.readFile(path.join(dirA, 'notes', 'w-moby.jsonl'), 'utf8');
      assert.ok(afterPatch.includes('EDITED MY OWN'), 'PATCH must update your a-901');
      assert.ok(afterPatch.includes('THEIRSWORD'), 'PATCH must leave the other computer’s copy intact');
    });

    await check('half-written files and cloud placeholders never crash or wipe the index, and recover once complete', async () => {
      // Save initial valid state.json on A
      await apiA.fetch('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'theme', value: 'mordant' }),
      });

      // Drop iCloud placeholder and half-written JSON files into A
      await fs.writeFile(path.join(dirA, 'manuscripts', 'ms-voyage', '.02-future.md.icloud'), 'bplist00placeholder');
      await fs.writeFile(path.join(dirA, 'state.json'), '{"theme":"mord', 'utf8');
      await fs.writeFile(path.join(dirA, 'books', 'w-moby', 'meta.json'), '{"id":"w-moby","title":', 'utf8');

      const status = await (await apiA.fetch('/api/sync/status')).json();
      assert.ok(status.placeholders.some((p) => p.originalRelPath.endsWith('02-future.md') && p.provider === 'icloud'));
      assert.ok(status.incomplete.some((i) => i.relPath === 'state.json'));
      assert.ok(status.incomplete.some((i) => i.relPath === 'books/w-moby/meta.json'));

      // Book and state must NOT be wiped from the index while half-written!
      const health = await (await apiA.fetch('/api/health')).json();
      assert.equal(health.counts.works, 1, 'Half-written meta.json must not wipe the book from index');

      // Now finish writing the valid files (simulating sync completion)
      await atomicWriteJson(path.join(dirA, 'state.json'), { theme: 'mordant' });
      await atomicWriteJson(path.join(dirA, 'books', 'w-moby', 'meta.json'), {
        id: 'w-moby',
        title: 'Moby-Dick',
        short: 'Moby-Dick',
        author: 'Herman Melville',
        year: 1851,
      });
      await fs.unlink(path.join(dirA, 'manuscripts', 'ms-voyage', '.02-future.md.icloud'));

      const after = await (await apiA.fetch('/api/sync/status')).json();
      assert.equal(after.incomplete.length, 0);
      assert.equal(after.placeholders.length, 0);
    });

    await check('macOS NFD accented filenames resolve cleanly via NFC API requests, and keep-copy preserves unsaved drafts', async () => {
      // Write a file using macOS NFD decomposed accents (`cafe\u0301.md`)
      const nfdName = 'café.md'.normalize('NFD');
      const nfcPath = 'Research/café.md'.normalize('NFC');
      await fs.writeFile(
        path.join(dirA, 'memory', 'notes', 'Research', nfdName),
        '# Café\n\nNotes written on macOS with NFD filename.\n',
        'utf8'
      );

      // Browser / Windows requests it in NFC -> must succeed (200) and return the exact words!
      const noteRes = await apiA.fetch('/api/notes/file?path=' + encodeURIComponent(nfcPath));
      assert.equal(noteRes.status, 200, `Expected 200 reading NFD file via NFC path, got ${noteRes.status}`);
      const noteJson = await noteRes.json();
      assert.ok(noteJson.note.content.includes('NFD filename'));

      // Portability hazard checker catches Windows-illegal chars, trailing dot/space, and NFD accents
      assert.ok(checkPortableFilename('notes:1.md').length > 0);
      assert.ok(checkPortableFilename('trailing. ').length > 0);
      assert.ok(checkPortableFilename(nfdName).length > 0);
      assert.equal(checkPortableFilename('clean-note.md').length, 0);

      // POST /api/sync/keep-copy saves an unsaved draft beside a file without overwriting it
      const kc = await (
        await apiA.fetch('/api/sync/keep-copy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            relPath: 'memory/notes/Research/Harbour.md',
            text: '# Harbour\n\nUnsaved edits preserved beside remote change.\n',
            label: 'win-draft',
          }),
        })
      ).json();
      assert.ok(kc.conflict && kc.conflict.provider === 'alexandria');
      const origHarbour = await fs.readFile(path.join(dirA, 'memory', 'notes', 'Research', 'Harbour.md'), 'utf8');
      assert.ok(origHarbour.includes('Computer A'), 'Primary file must not be overwritten by keep-copy');

      // POST /api/sync/keep-copy rejects directories, hidden/cache paths, and missing files
      for (const bad of ['memory', './.alexandria/x.md', 'memory/notes/DoesNotExist.md']) {
        const badRes = await apiA.fetch('/api/sync/keep-copy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ relPath: bad, text: 'bad' }),
        });
        assert.ok(badRes.status === 400 || badRes.status === 404, `keep-copy must reject "${bad}", got ${badRes.status}`);
      }

      // Live SSE /api/events emits { kind: 'sync', action: 'conflict', id, relPath } when a conflict file arrives on disk
      const ac = new AbortController();
      const evRes = await apiA.fetch('/api/events', { signal: ac.signal });
      assert.equal(evRes.status, 200);
      const reader = evRes.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = '';
      let sawSyncConflict = null;
      let resolveReady;
      const readyPromise = new Promise((r) => { resolveReady = r; });
      const readLoop = (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            sseBuf += decoder.decode(value, { stream: true });
            const frames = sseBuf.split('\n\n');
            sseBuf = frames.pop() || '';
            for (const f of frames) {
              if (f.includes('event: ready')) resolveReady();
              const dataLine = f.split('\n').find((l) => l.startsWith('data: '));
              if (!dataLine) continue;
              const payload = JSON.parse(dataLine.slice(6));
              if (Array.isArray(payload.changes)) {
                const hit = payload.changes.find(
                  (c) =>
                    c.kind === 'sync' &&
                    c.action === 'conflict' &&
                    c.id &&
                    c.relPath === 'memory/notes/Research/Compass.md'
                );
                if (hit) {
                  sawSyncConflict = hit;
                  ac.abort();
                  return;
                }
              }
            }
          }
        } catch {}
      })();

      await Promise.race([readyPromise, new Promise((r) => setTimeout(r, 4000))]);
      await fs.writeFile(
        path.join(dirA, 'memory', 'notes', 'Research', 'Compass.sync-conflict-20261222-150000-MAC02.md'),
        'Compass bearing west from live sync.\n',
        'utf8'
      );
      await Promise.race([readLoop, new Promise((r) => setTimeout(r, 12000))]);
      ac.abort();
      assert.ok(sawSyncConflict, 'Watcher must emit live SSE { kind: sync, action: conflict, id, relPath }');
      assert.equal(sawSyncConflict.relPath, 'memory/notes/Research/Compass.md');
    });

    await check('edits, deletes, and agent-memory replies skip conflict copies and never touch .alexandria/undo/', async () => {
      const edDir = path.join(rootTmp, 'edit-during-conflict');
      await ensureArchiveLayout(edDir);
      await fs.mkdir(path.join(edDir, 'notes'), { recursive: true });
      await fs.mkdir(path.join(edDir, 'memory', 'agents', 'claude'), { recursive: true });
      await fs.mkdir(path.join(edDir, '.alexandria', 'undo'), { recursive: true });

      const mainNotes = path.join(edDir, 'notes', 'w-ed.jsonl');
      const copyNotes = path.join(edDir, 'notes', 'w-ed 2.jsonl');
      await fs.writeFile(
        mainNotes,
        `${JSON.stringify({ id: 'a-001', workId: 'w-ed', textId: 't-ed-1', quote: 'sea', note: 'HERE' })}\n`,
        'utf8'
      );
      await fs.writeFile(
        copyNotes,
        `${JSON.stringify({ id: 'a-001', workId: 'w-ed', textId: 't-ed-1', quote: 'sea', note: 'OTHER COMPUTER' })}\n`,
        'utf8'
      );

      const mainAgent = path.join(edDir, 'memory', 'agents', 'claude', 'understandings.jsonl');
      const copyAgent = path.join(edDir, 'memory', 'agents', 'claude', 'understandings 2.jsonl');
      await fs.writeFile(
        mainAgent,
        `${JSON.stringify({ id: 'u-001', kind: 'understanding', about: 'you', claim: 'HERE CLAIM', sure: 0.7 })}\n`,
        'utf8'
      );
      await fs.writeFile(
        copyAgent,
        `${JSON.stringify({ id: 'u-001', kind: 'understanding', about: 'you', claim: 'OTHER CLAIM', sure: 0.9 })}\n`,
        'utf8'
      );

      const undoFile = path.join(edDir, '.alexandria', 'undo', 'ms-sync-conflict-diary.json');
      await fs.writeFile(undoFile, '{"title":"Sync conflict diary"}\n', 'utf8');

      const edSrv = await startServer({ archiveDir: edDir, port: 0, host: '127.0.0.1' });
      const edApi = makeAuthFetch(edSrv);
      try {
        // Scan must keep undo file intact
        const scanRes = await edApi.fetch('/api/sync/scan', { method: 'POST' });
        assert.equal(scanRes.status, 200);
        assert.ok(await fs.stat(undoFile).then(() => true).catch(() => false), 'undo file must survive sync scan');

        // PATCH annotation must edit w-ed.jsonl, NOT w-ed 2.jsonl
        const patch = await edApi.fetch('/api/annotations/a-001', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note: 'MY NEW EDIT' }),
        });
        assert.equal(patch.status, 200);
        const mainAfterPatch = await fs.readFile(mainNotes, 'utf8');
        const copyAfterPatch = await fs.readFile(copyNotes, 'utf8');
        assert.ok(mainAfterPatch.includes('MY NEW EDIT'), 'PATCH must write to real w-ed.jsonl');
        assert.ok(copyAfterPatch.includes('OTHER COMPUTER') && !copyAfterPatch.includes('MY NEW EDIT'), 'conflict copy must stay untouched on PATCH');

        // DELETE annotation must remove from w-ed.jsonl (removing empty file), NOT w-ed 2.jsonl
        const del = await edApi.fetch('/api/annotations/a-001', { method: 'DELETE' });
        assert.equal(del.status, 200);
        const mainAfterDel = await fs
          .readFile(mainNotes, 'utf8')
          .catch((e) => (e && e.code === 'ENOENT' ? '' : Promise.reject(e)));
        const copyAfterDel = await fs.readFile(copyNotes, 'utf8');
        assert.equal(mainAfterDel.trim(), '', 'DELETE must remove record from real w-ed.jsonl');
        assert.ok(copyAfterDel.includes('OTHER COMPUTER'), 'conflict copy must stay untouched on DELETE');

        // GET /api/agent-memory must list u-001 once (from understandings.jsonl, not copy)
        const listAmRes = await edApi.fetch('/api/agent-memory');
        assert.equal(listAmRes.status, 200);
        const listAmJson = await listAmRes.json();
        const uEntries = (listAmJson.items || []).filter((e) => e.id === 'u-001');
        assert.equal(uEntries.length, 1, 'agent memory must not duplicate conflict copy');
        assert.equal(uEntries[0].claim, 'HERE CLAIM');

        // Reply must write into understandings.jsonl, NOT understandings 2.jsonl
        const reply = await edApi.fetch('/api/agent-memory/u-001/reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'My reply here', stance: 'right' }),
        });
        assert.equal(reply.status, 200);
        const mainAgentAfter = await fs.readFile(mainAgent, 'utf8');
        const copyAgentAfter = await fs.readFile(copyAgent, 'utf8');
        assert.ok(mainAgentAfter.includes('My reply here'), 'reply must write to real understandings.jsonl');
        assert.ok(!copyAgentAfter.includes('My reply here'), 'agent memory conflict copy must stay untouched on reply');
      } finally {
        await edSrv.close();
      }
    });

    await check('book chapter conflict copies under books/*/text/ are still surfaced during sliced reconciliation', async () => {
      const chDir = path.join(rootTmp, 'book-chapter-conflict');
      await ensureArchiveLayout(chDir);
      const textDir = path.join(chDir, 'books', 'w-test', 'text');
      await fs.mkdir(textDir, { recursive: true });
      await atomicWriteJson(path.join(chDir, 'books', 'w-test', 'meta.json'), {
        id: 'w-test',
        title: 'Test Book',
      });
      await atomicWriteJson(path.join(textDir, '001.json'), { id: 't-test-1', title: 'Chapter 1', blocks: ['One.'] });
      await atomicWriteJson(
        path.join(textDir, '001.sync-conflict-20261222-143012-MAC01.json'),
        { id: 't-test-1', title: 'Chapter 1', blocks: ['Two.'] }
      );
      const res = await reconcileSyncArchive(chDir, { autoMerge: false, cleanCache: false, force: true });
      assert.ok(
        res.conflicts.some(
          (c) =>
            c.relPath === 'books/w-test/text/001.json' &&
            c.otherRelPath === 'books/w-test/text/001.sync-conflict-20261222-143012-MAC01.json'
        ),
        'Chapter conflict copy under books/*/text/ must still be surfaced'
      );
    });

    await check('name collisions on case-sensitive filesystems surface cleanly when two files differ only in case or accents', async () => {
      const colDir = path.join(rootTmp, 'collision-check');
      await ensureArchiveLayout(colDir);
      const notesDir = path.join(colDir, 'memory', 'notes', 'Deck');
      await fs.mkdir(notesDir, { recursive: true });
      const pLower = path.join(notesDir, 'log.md');
      const pUpper = path.join(notesDir, 'Log.md');
      await fs.writeFile(pLower, 'Lowercase version\n', 'utf8');
      await fs.writeFile(pUpper, 'Uppercase version\n', 'utf8');
      const names = await fs.readdir(notesDir);
      if (names.length === 2) {
        // Case-sensitive filesystem (Linux CI): both exist -> must report `name-collision`!
        const res = await reconcileSyncArchive(colDir, { autoMerge: false, cleanCache: false });
        assert.ok(
          res.conflicts.some((c) => c.kind === 'name-collision' && c.collisionKind === 'case'),
          'Case-only collision must surface on case-sensitive filesystems'
        );
      } else {
        // Case-insensitive filesystem (Windows/macOS default): verify NFC/NFD check via reconcileSyncArchive runs cleanly
        const res = await reconcileSyncArchive(colDir, { autoMerge: false, cleanCache: false });
        assert.ok(Array.isArray(res.conflicts));
      }
    });
  } finally {
    if (srvA) await srvA.close().catch(() => {});
    if (srvB) await srvB.close().catch(() => {});
    await fs.rm(rootTmp, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
