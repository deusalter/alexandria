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
        'Research.md',
        'state.json',
      ];

      assert.equal(parseConflictFilename('01-opening.sync-conflict-20261222-143012-MAC01.md', sibs)?.provider, 'syncthing');
      assert.equal(parseConflictFilename("01-opening (Work Mac's conflicted copy 2026-12-22).md", sibs)?.provider, 'dropbox');
      assert.equal(parseConflictFilename('01-opening-DESKTOP-9K2A.md', sibs)?.provider, 'onedrive');
      assert.equal(parseConflictFilename('01-opening - Copy.md', sibs)?.provider, 'onedrive');
      assert.equal(parseConflictFilename('01-opening (1).md', sibs)?.provider, 'onedrive');
      assert.equal(parseConflictFilename('01-opening 2.md', sibs)?.provider, 'icloud');
      assert.equal(parseConflictFilename('01-opening.md.orig', sibs)?.provider, 'git');
      assert.equal(parseConflictFilename('01-opening.conflict-20261222-143012-win32.md', sibs)?.provider, 'alexandria');

      // Normal files and user-created "Untitled 2.md" must NOT be flagged as conflicts
      assert.equal(parseConflictFilename('01-opening.md', sibs), null);
      assert.equal(parseConflictFilename('Untitled 2.md', sibs), null);
      assert.equal(parseConflictFilename('02-mid-ocean.md', sibs), null);

      const markers = detectGitConflictMarkers('top\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> mac\nbottom');
      assert.ok(markers);
      assert.equal(markers.oursText, 'top\nours\nbottom');
      assert.equal(markers.theirsText, 'top\ntheirs\nbottom');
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
      await copyTree(path.join(dirB, '.alexandria', 'peers'), path.join(dirA, '.alexandria', 'peers'));
      await fs.writeFile(path.join(dirA, '.alexandria', 'index.sync-conflict-20261222-143012-MAC01.db'), 'corrupt-sqlite-bytes');
      await fs.mkdir(path.join(dirA, '.alexandria', 'undo'), { recursive: true });
      await fs.writeFile(
        path.join(dirA, '.alexandria', 'undo', "ms-voyage (Mac's conflicted copy 2026-12-22).json"),
        '{"broken":'
      );

      const scanRes = await (await apiA.fetch('/api/sync/scan', { method: 'POST' })).json();
      assert.equal(scanRes.status.multipleOpen, true, 'Server A must detect Server B open at the same time');
      assert.ok(scanRes.status.peers.length >= 1);
      assert.ok(scanRes.status.cacheCleaned >= 2, 'Disposable .alexandria/ conflict copies must be cleaned');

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
      // iCloud conflict copy
      await atomicWriteFile(
        path.join(dirA, 'memory', 'notes', 'Research', 'Compass.md'),
        'Compass bearing north.\n',
        'utf8'
      );
      await atomicWriteFile(
        path.join(dirB, 'memory', 'notes', 'Research', 'Compass.md'),
        'Compass bearing east.\n',
        'utf8'
      );

      // Run deliberately bad syncs from B -> A across all 5 sync program styles!
      await badSyncOneWay(dirB, dirA, { provider: 'syncthing', device: 'MAC01', syncRelPaths: ['manuscripts/ms-voyage/01-opening.md'] });
      await badSyncOneWay(dirB, dirA, { provider: 'dropbox', device: 'MacBook', syncRelPaths: ['memory/yours/2026-12-22-morning.md'] });
      await badSyncOneWay(dirB, dirA, { provider: 'onedrive', device: 'MAC99', syncRelPaths: ['memory/notes/Research/Harbour.md'] });
      await badSyncOneWay(dirB, dirA, { provider: 'icloud', syncRelPaths: ['memory/notes/Research/Compass.md'] });
      await badSyncOneWay(dirB, dirA, { provider: 'git', device: 'mac', syncRelPaths: ['memory/notes/Research/GitNote.md'] });

      const listRes = await (await apiA.fetch('/api/sync/conflicts')).json();
      assert.equal(listRes.count, 5, `Expected 5 conflicts (not Untitled 2.md), got ${listRes.count}: ${JSON.stringify(listRes.conflicts.map((c) => c.otherRelPath))}`);

      const byProvider = new Map(listRes.conflicts.map((c) => [c.provider, c]));
      assert.ok(byProvider.has('syncthing'));
      assert.ok(byProvider.has('dropbox'));
      assert.ok(byProvider.has('onedrive'));
      assert.ok(byProvider.has('icloud'));
      assert.ok(byProvider.has('git'));

      // Manuscript conflict copy must NOT show up as a bogus extra chapter before resolution
      const draftBefore = await (await apiA.fetch('/api/manuscripts/ms-voyage/draft')).json();
      assert.equal(draftBefore.manuscript.chapters.length, 1);

      // Waiting conflict copies must NOT appear in Notes list, Notes tree, Find, Graph, or Daybook
      const notesList = await (await apiA.fetch('/api/notes/list')).json();
      assert.ok(
        !notesList.notes.some((n) => /DESKTOP-MAC99|Compass 2/i.test(n.path)),
        `Conflict copies leaked into /api/notes/list: ${JSON.stringify(notesList.notes.map((n) => n.path))}`
      );
      const searchFind = await (await apiA.fetch('/api/search?q=' + encodeURIComponent('Tide table from Computer B'))).json();
      assert.equal(searchFind.total, 0, 'Unresolved OneDrive conflict copy must not appear in Find');
      const graphData = await (await apiA.fetch('/api/graph')).json();
      assert.ok(
        !graphData.nodes.some((n) => /DESKTOP-MAC99|Compass 2|sync-conflict|conflicted copy/i.test(String(n.id || ''))),
        'Conflict copies must not appear as nodes in /api/graph'
      );
      const corpusData = await (await apiA.fetch('/api/corpus.json?mode=lean')).json();
      assert.equal(
        (corpusData.humanMemory || []).filter((m) => /conflicted copy/i.test(String(m.source || ''))).length,
        0,
        'Dropbox conflict copy must not appear as a second Daybook entry'
      );

      // Exact openRoute values matching ui/js/router.js hrefFor
      assert.equal(byProvider.get('syncthing').openRoute, '#studio/ms-voyage/01');
      assert.equal(byProvider.get('dropbox').openRoute, '#human-memory/h-2026-12-22');
      assert.equal(byProvider.get('onedrive').openRoute, '#human-memory/n/Research/Harbour.md');
      assert.equal(byProvider.get('icloud').openRoute, '#human-memory/n/Research/Compass.md');

      // Inspect side-by-side detail: `by` (no fabricated labels), `rev`, `mtime: null` on git markers
      const msConflict = byProvider.get('syncthing');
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
      const gitDetailRes = await (await apiA.fetch(`/api/sync/conflicts/${byProvider.get('git').id}`)).json();
      assert.equal(gitDetailRes.conflict.current.mtime, null);
      assert.equal(gitDetailRes.conflict.other.mtime, null);
      assert.equal(gitDetailRes.conflict.other.by, 'mac');

      // iCloud conflict has no real device name -> other.by must be null
      const icloudDetailRes = await (await apiA.fetch(`/api/sync/conflicts/${byProvider.get('icloud').id}`)).json();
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
      const dropboxConflict = byProvider.get('dropbox');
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
      const gitConflict = byProvider.get('git');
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

      // Resolve OneDrive and iCloud conflicts with `keep-current`
      for (const c of [byProvider.get('onedrive'), byProvider.get('icloud')]) {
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
      // Both will allocate `a-002` on their own copy.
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

      // Live SSE /api/events emits { kind: 'sync', action: 'conflict', id, relPath } when a conflict file arrives on disk
      const ac = new AbortController();
      const evRes = await apiA.fetch('/api/events', { signal: ac.signal });
      assert.equal(evRes.status, 200);
      const reader = evRes.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = '';
      let sawSyncConflict = null;
      const readLoop = (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            sseBuf += decoder.decode(value, { stream: true });
            const frames = sseBuf.split('\n\n');
            sseBuf = frames.pop() || '';
            for (const f of frames) {
              const dataLine = f.split('\n').find((l) => l.startsWith('data: '));
              if (!dataLine) continue;
              const payload = JSON.parse(dataLine.slice(6));
              if (Array.isArray(payload.changes)) {
                const hit = payload.changes.find((c) => c.kind === 'sync' && c.action === 'conflict' && c.id && c.relPath);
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

      await new Promise((r) => setTimeout(r, 80));
      await fs.writeFile(
        path.join(dirA, 'memory', 'notes', 'Research', 'Compass.sync-conflict-20261222-150000-MAC02.md'),
        'Compass bearing west from live sync.\n',
        'utf8'
      );
      await Promise.race([readLoop, new Promise((r) => setTimeout(r, 4000))]);
      ac.abort();
      assert.ok(sawSyncConflict, 'Watcher must emit live SSE { kind: sync, action: conflict, id, relPath }');
      assert.equal(sawSyncConflict.relPath, 'memory/notes/Research/Compass.md');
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
