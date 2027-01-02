#!/usr/bin/env node
// One file that cannot be read does not keep the library closed:
// - startServer starts cleanly when a note, day, meta.json, book text, or conversation fails to read
//   (UNKNOWN, EBUSY, EPERM, EIO), lists it as waiting in plain words, and reads it once available.
// - Never treated as deleted, empty, open, or changed; never overwritten.
// - Unreadable privacy/exclusions.json fails closed so nothing goes to any agent.
// - Writes and renames wait out multi-second transient locks (~1.2s succeeds, up to ~5s budget),
//   and slow mutations show "Waiting…" on screen after 1 second.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson, ensureDir, resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
import { deleteWorkCover, updateWorkMeta } from '../server/import/works.mjs';
import { startServer } from '../server/index.mjs';
import { closeAllArchiveIndexes } from '../server/index-db.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { exclusionsForAgents, previewOutbound, setExclusion } from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { isNoteAllowedForAgents, setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { createNote, moveNoteOrFolder, saveNote } from '../server/notes/store.mjs';
import { probeArchiveUnreadableNow } from '../server/sync/unreadable.mjs';
import { authenticateContext, createRunner, launchBrowser } from './ui-harness.mjs';

const runner = createRunner();
const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'alex-unreadable-'));
const TEST_TOKEN = 'test-token-unreadable-0123456789abcdef';
let seq = 0;

function makeFsErr(code, filePath) {
  const err = new Error(`${code}: ${code === 'UNKNOWN' ? 'unknown error' : 'read error'}, read '${filePath}'`);
  err.code = code;
  err.path = filePath;
  return err;
}

async function seedLibrary(dir) {
  await ensureArchiveLayout(dir);
  await ensureDir(path.join(dir, 'memory', 'notes'));
  await ensureDir(path.join(dir, 'memory', 'yours'));
  await ensureDir(path.join(dir, 'books', 'w-tide', 'text'));
  await ensureDir(path.join(dir, 'manuscripts', 'ms-harbour'));
  await ensureDir(path.join(dir, 'summons'));

  await createNote(dir, { path: 'Open/Good.md', content: '# Good\n\nOpen harbour note.\n' });
  await createNote(dir, { path: 'Open/Cloud.md', content: '# Cloud\n\nCloud-only lantern words.\n' });
  await createNote(dir, { path: 'Vault/Secret.md', content: '# Secret\n\nQuiet vault words.\n' });
  await setFoldersAgentAccess(dir, [{ folder: 'Vault', allowAgents: false }]);

  await fsp.writeFile(
    path.join(dir, 'memory', 'yours', '2026-06-15-harbour.md'),
    '---\nid: h-2026-06-15-1\ndate: 2026-06-15\ntitle: Harbour Walk\n---\n\nWalked along the breakwater.\n'
  );
  await atomicWriteJson(path.join(dir, 'manuscripts', 'ms-harbour', 'manuscript.json'), {
    id: 'ms-harbour',
    title: 'Harbour Draft',
    kind: 'novel',
    chapters: [{ n: 1, title: 'Opening', file: '01-opening.md' }],
  });
  await fsp.writeFile(path.join(dir, 'manuscripts', 'ms-harbour', '01-opening.md'), 'Fog lifted off the slipway.\n');
  await atomicWriteJson(path.join(dir, 'books', 'w-tide', 'meta.json'), {
    id: 'w-tide',
    title: 'Tide Almanac',
    short: 'Tide Almanac',
    author: 'H. Reed',
    language: 'en',
    kind: 'book',
    status: 'reading',
    format: 'epub',
    textIds: ['t-tide-1'],
  });
  await atomicWriteJson(path.join(dir, 'books', 'w-tide', 'text', '01-quay.json'), {
    id: 't-tide-1',
    workId: 'w-tide',
    title: 'Quay',
    blocks: [{ id: 't-tide-1:1', text: 'The quay lay quiet beneath the winter mist.' }],
  });
  await atomicWriteJson(path.join(dir, 'summons', 's-1.json'), {
    id: 's-1',
    date: '2026-06-15',
    agent: 'claude',
    prompt: 'What is the tide?',
    response: ['High water at dusk.'],
  });
}

function patchReadFileFor(targetAbsSet, code) {
  const origReadFile = fsp.readFile;
  const origOpen = fsp.open;
  const norm = (p) => path.resolve(String(p)).toLowerCase();
  const blocked = new Set([...targetAbsSet].map(norm));
  fsp.readFile = async function patchedReadFile(p, ...args) {
    if (blocked.has(norm(p))) throw makeFsErr(code, String(p));
    return origReadFile.call(this, p, ...args);
  };
  fsp.open = async function patchedOpen(p, flags, ...args) {
    if (blocked.has(norm(p)) && (flags === undefined || flags === 'r' || flags === fs.constants.O_RDONLY)) {
      throw makeFsErr(code, String(p));
    }
    return origOpen.call(this, p, flags, ...args);
  };
  return {
    release() {
      blocked.clear();
    },
    restore() {
      fsp.readFile = origReadFile;
      fsp.open = origOpen;
    },
  };
}

try {
  // 1. Test every file kind (note, day, meta.json, book text, conversation) with UNKNOWN, EBUSY, EPERM, EIO.
  const cases = [
    ['note', ['memory', 'notes', 'Open', 'Cloud.md'], 'UNKNOWN', /OneDrive has not brought this file down yet/i],
    ['day', ['memory', 'yours', '2026-06-15-harbour.md'], 'EBUSY', /in use by another program/i],
    ['book meta.json', ['books', 'w-tide', 'meta.json'], 'EPERM', /in use by another program/i],
    ['book text', ['books', 'w-tide', 'text', '01-quay.json'], 'EIO', /could not be read right now/i],
    ['conversation', ['summons', 's-1.json'], 'UNKNOWN', /OneDrive has not brought this file down yet/i],
  ];

  for (const [label, parts, code, expectedRe] of cases) {
    await runner.check(`unreadable ${label} (${code}) does not stop startup, lists as waiting, and recovers automatically`, async () => {
      const dir = path.join(root, `case-${++seq}`);
      await seedLibrary(dir);
      const targetAbs = path.join(dir, ...parts);
      const relPosix = parts.join('/');
      const beforeBytes = await fsp.readFile(targetAbs, 'utf8');

      const fault = patchReadFileFor([targetAbs], code);
      let server = null;
      try {
        server = await startServer({ archiveDir: dir, port: 0, token: TEST_TOKEN });
        const baseUrl = `http://${server.host}:${server.port}`;
        const headers = { Authorization: `Bearer ${TEST_TOKEN}` };

        // Server started cleanly and serves the rest of the library.
        const healthRes = await fetch(`${baseUrl}/api/health`, { headers });
        assert.equal(healthRes.status, 200);

        // /api/sync/status lists the unreadable file by name in plain English, never raw error.
        const syncRes = await fetch(`${baseUrl}/api/sync/status`, { headers });
        assert.equal(syncRes.status, 200);
        const sync = await syncRes.json();
        const found = (sync.waiting || []).find((w) => w.relPath === relPosix);
        assert.ok(found, `${relPosix} should appear in waiting: ${JSON.stringify(sync.waiting)}`);
        assert.match(found.reason, expectedRe, `plain reason expected, got: ${found.reason}`);
        assert.doesNotMatch(found.reason, /UNKNOWN: unknown error|ENOENT|EPERM:|EBUSY:|EIO:/i, 'no raw system error');

        // /api/archive/check also lists the waiting file in plain English for Settings -> Archive.
        const checkRes = await fetch(`${baseUrl}/api/archive/check`, { headers });
        assert.equal(checkRes.status, 200);
        const checkData = await checkRes.json();
        const checkItem = (checkData.items || []).find((it) => it.id === `wait:${relPosix}`);
        assert.ok(checkItem, `check items should include wait:${relPosix}`);
        assert.match(checkItem.problem || '', expectedRe);

        if (label === 'note') {
          // Reading the unreadable note via API returns a plain error, never raw UNKNOWN.
          const noteRes = await fetch(`${baseUrl}/api/notes/file?path=${encodeURIComponent('Open/Cloud.md')}`, { headers });
          assert.ok(noteRes.status >= 400 && noteRes.status < 600);
          const noteJson = await noteRes.json();
          assert.match(noteJson.error || '', expectedRe, `API error should be plain: ${noteJson.error}`);
          assert.doesNotMatch(noteJson.error || '', /UNKNOWN: unknown error/i);

          // Saving over an unreadable note fails cleanly and leaves disk bytes intact.
          await assert.rejects(() => saveNote(dir, 'Open/Cloud.md', 'Overwritten!\n'));
        }

        // Release fault -> probe recovers it automatically and clears waiting.
        fault.release();
        await probeArchiveUnreadableNow(dir);

        const syncAfter = await (await fetch(`${baseUrl}/api/sync/status`, { headers })).json();
        assert.equal((syncAfter.waiting || []).some((w) => w.relPath === relPosix), false, `${relPosix} cleared once readable`);

        // Original bytes on disk were never overwritten or emptied.
        assert.equal(await fsp.readFile(targetAbs, 'utf8'), beforeBytes);

        if (label === 'note') {
          const noteOk = await fetch(`${baseUrl}/api/notes/file?path=${encodeURIComponent('Open/Cloud.md')}`, { headers });
          assert.equal(noteOk.status, 200);
          const body = await noteOk.json();
          assert.match(body.note?.content || '', /Cloud-only lantern words/);
        }
      } finally {
        fault.restore();
        if (server) await server.close();
        closeAllNoteIndexes();
        closeAllArchiveIndexes();
      }
    });
  }

  // 1b. Every recovery case (note, book, manuscript, day) indexes again even when GET /api/sync/status
  //     was called while the file was held (and clears via inspectFileIntegrity) and with "Look again".
  const statusCases = [
    [
      'note',
      ['memory', 'notes', 'Open', 'Cloud.md'],
      async (baseUrl, headers) => {
        const list = await (await fetch(`${baseUrl}/api/notes/list`, { headers })).json();
        assert.ok((list.notes || []).some((n) => n.path === 'Open/Cloud.md'), 'recovered note appears in /api/notes/list');
        const search = await (await fetch(`${baseUrl}/api/search?q=lantern`, { headers })).json();
        assert.ok(JSON.stringify(search).includes('Cloud'), 'recovered note appears in /api/search');
      },
    ],
    [
      'book meta.json',
      ['books', 'w-tide', 'meta.json'],
      async (baseUrl, headers) => {
        const corpus = await (await fetch(`${baseUrl}/api/corpus.json`, { headers })).json();
        assert.ok((corpus.works || []).some((w) => w.id === 'w-tide'), 'recovered book appears in /api/corpus.json');
      },
    ],
    [
      'manuscript.json',
      ['manuscripts', 'ms-harbour', 'manuscript.json'],
      async (baseUrl, headers) => {
        const corpus = await (await fetch(`${baseUrl}/api/corpus.json`, { headers })).json();
        assert.ok((corpus.manuscripts || []).some((m) => m.id === 'ms-harbour'), 'recovered manuscript appears in /api/corpus.json');
      },
    ],
    [
      'day',
      ['memory', 'yours', '2026-06-15-harbour.md'],
      async (baseUrl, headers) => {
        const corpus = await (await fetch(`${baseUrl}/api/corpus.json`, { headers })).json();
        assert.ok(JSON.stringify(corpus.memories || []).includes('Harbour Walk'), 'recovered day appears in /api/corpus.json');
        const search = await (await fetch(`${baseUrl}/api/search?q=breakwater`, { headers })).json();
        assert.ok(JSON.stringify(search).includes('Harbour Walk'), 'recovered day appears in /api/search');
      },
    ],
  ];

  for (const [label, parts, verifyIndexed] of statusCases) {
    await runner.check(`recovered ${label} is indexed after GET /api/sync/status while held and after Look again`, async () => {
      for (const trigger of ['sync-status', 'look-again']) {
        const dir = path.join(root, `sync-rec-${++seq}`);
        await seedLibrary(dir);
        closeAllNoteIndexes();
        closeAllArchiveIndexes();
        await fsp.rm(path.join(dir, '.alexandria'), { recursive: true, force: true });
        const targetAbs = path.join(dir, ...parts);
        const relPosix = parts.join('/');

        const fault = patchReadFileFor([targetAbs], 'EPERM');
        let server = null;
        try {
          server = await startServer({ archiveDir: dir, port: 0, token: TEST_TOKEN });
          const baseUrl = `http://${server.host}:${server.port}`;
          const headers = { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json' };

          // Ask /api/sync/status while the file is still held (as the UI does on open).
          const heldSync = await (await fetch(`${baseUrl}/api/sync/status`, { headers })).json();
          assert.ok((heldSync.waiting || []).some((w) => w.relPath === relPosix), `${relPosix} waiting while held`);

          // Release the file.
          fault.release();

          if (trigger === 'sync-status') {
            // Re-asking /api/sync/status causes inspectFileIntegrity -> clearUnreadableFile BEFORE the probe timer.
            const afterSync = await (await fetch(`${baseUrl}/api/sync/status`, { headers })).json();
            assert.equal((afterSync.waiting || []).some((w) => w.relPath === relPosix), false, `${relPosix} cleared on sync/status`);
          } else {
            // "Look again" (POST /api/archive/check { full: true }) recovers and indexes it.
            const checkRes = await fetch(`${baseUrl}/api/archive/check`, {
              method: 'POST',
              headers,
              body: JSON.stringify({ full: true }),
            });
            assert.equal(checkRes.status, 200);
            const checkBody = await checkRes.json();
            assert.equal((checkBody.items || []).some((it) => it.id === `wait:${relPosix}`), false, `${relPosix} cleared on Look again`);
          }

          await verifyIndexed(baseUrl, headers);
        } finally {
          fault.restore();
          if (server) await server.close();
          closeAllNoteIndexes();
          closeAllArchiveIndexes();
        }
      }
    });
  }

  // 2. Unreadable privacy/exclusions.json: server starts, EVERYTHING fails closed for agents, rules never overwritten.
  await runner.check('unreadable privacy/exclusions.json fails closed for agents and is never overwritten', async () => {
    const dir = path.join(root, `rules-${++seq}`);
    await seedLibrary(dir);
    const rulesAbs = path.join(dir, 'privacy', 'exclusions.json');
    const origRules = await fsp.readFile(rulesAbs, 'utf8');

    const fault = patchReadFileFor([rulesAbs], 'UNKNOWN');
    let server = null;
    try {
      server = await startServer({ archiveDir: dir, port: 0, token: TEST_TOKEN });
      const baseUrl = `http://${server.host}:${server.port}`;
      const headers = { Authorization: `Bearer ${TEST_TOKEN}` };

      const ex = await exclusionsForAgents(dir);
      assert.ok(ex.items.some((x) => x.ref === 'all:archive'), 'fails closed with all:archive');
      assert.equal(ex.allow.length, 0);

      assert.equal(await isNoteAllowedForAgents(dir, 'Open/Good.md'), false, 'open note held back while rules unreadable');
      assert.equal(await isNoteAllowedForAgents(dir, 'Vault/Secret.md'), false, 'closed note stays closed');

      const prev = await previewOutbound(dir, {
        agent: 'claude',
        place: 'note',
        anchor: { ref: 'note:Open/Good.md', quote: 'Open harbour note.' },
      });
      assert.equal(prev.allowed, false);
      assert.doesNotMatch(prev.blockedReason || '', /UNKNOWN: unknown error/i);

      const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
      const readRes = await mcp.handleMessage({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'read_passage', arguments: { ref: 'note:Open/Good.md' } },
      });
      assert.doesNotMatch(JSON.stringify(readRes), /Open harbour note|Quiet vault words/);

      // Attempting to change rules fails cleanly and never overwrites privacy/exclusions.json.
      await assert.rejects(() => setExclusion(dir, 'note:Open/Good.md', true), /OneDrive has not brought/i);

      const sync = await (await fetch(`${baseUrl}/api/sync/status`, { headers })).json();
      assert.ok((sync.waiting || []).some((w) => w.relPath === 'privacy/exclusions.json'), 'rules listed in waiting');

      fault.release();
      await probeArchiveUnreadableNow(dir);
      assert.equal(await fsp.readFile(rulesAbs, 'utf8'), origRules, 'rules file untouched');
      assert.equal(await isNoteAllowedForAgents(dir, 'Open/Good.md'), true, 'open note readable again once rules arrive');
      assert.equal(await isNoteAllowedForAgents(dir, 'Vault/Secret.md'), false, 'closed note still closed');
    } finally {
      fault.restore();
      if (server) await server.close();
      closeAllNoteIndexes();
      closeAllArchiveIndexes();
    }
  });

  // 3. Writes and renames wait out a transient lock (> 1 s) and succeed; UI shows "Waiting…" after 1 s.
  await runner.check('details of a work whose meta.json is only held say in use, not damaged', async () => {
    const dir = path.join(root, 'held-details');
    await ensureArchiveLayout(dir);
    const metaPath = path.join(dir, 'books', 'held-book', 'meta.json');
    await ensureDir(path.dirname(metaPath));
    await atomicWriteJson(metaPath, { id: 'held-book', title: 'Held' });
    const read = fsp.readFile;
    fsp.readFile = async (file, ...rest) => {
      if (path.resolve(String(file)) === path.resolve(metaPath)) throw Object.assign(new Error('held'), { code: 'EBUSY' });
      return read(file, ...rest);
    };
    try {
      await assert.rejects(updateWorkMeta(dir, 'held-book', { title: 'New' }), /in use by another program/);
      await assert.rejects(deleteWorkCover(dir, 'held-book'), /in use by another program/);
    } finally {
      fsp.readFile = read;
    }
  });

  await runner.check('writes and renames wait out a 1.2s lock and UI shows Waiting after 1s', async () => {
    const dir = path.join(root, `lock-${++seq}`);
    await seedLibrary(dir);
    const target = path.join(dir, 'memory', 'notes', 'Open', 'Locked.md');
    await fsp.writeFile(target, 'Before lock.\n');

    // Hold rename off for 1.1 seconds (old retry budget was ~0.42s and failed here!).
    const unlockAt = Date.now() + 1100;
    let blockedCount = 0;
    setAtomicFsHooks({
      rename: async (src, dst) => {
        if (Date.now() < unlockAt) {
          blockedCount += 1;
          const err = new Error(`EBUSY: resource busy or locked, rename '${dst}'`);
          err.code = 'EBUSY';
          err.path = dst;
          throw err;
        }
        return fsp.rename(src, dst);
      },
    });
    try {
      await atomicWriteFile(target, 'After lock released.\n');
      assert.ok(blockedCount >= 3, `expected multiple retries during 1.1s lock, got ${blockedCount}`);
      assert.equal(await fsp.readFile(target, 'utf8'), 'After lock released.\n');
    } finally {
      resetAtomicFsHooks();
    }

    // When a write gives up after lock timeout, the error names your file, NEVER the .tmp file beside it.
    const heldNote = path.join(dir, 'memory', 'notes', 'Open', 'Untitled.md');
    await fsp.writeFile(heldNote, 'Original.\n');
    setAtomicFsHooks({
      rename: async (src, dst) => {
        const err = new Error(`EPERM: operation not permitted, rename '${src}' -> '${dst}'`);
        err.code = 'EPERM';
        err.path = src; // Node puts the .tmp path in err.path on failed rename
        err.dest = dst;
        throw err;
      },
    });
    try {
      let caught = null;
      try {
        await atomicWriteFile(heldNote, 'Updated.\n', 'utf8', { maxWaitMs: 60 });
      } catch (e) {
        caught = e;
      }
      assert.ok(caught, 'locked write should fail after budget');
      assert.match(caught.message, /^Untitled\.md\b/, `error must name Untitled.md, got: ${caught.message}`);
      assert.doesNotMatch(caught.message, /\.tmp\b/i, `error must never name .tmp file: ${caught.message}`);
    } finally {
      resetAtomicFsHooks();
    }

    // Rename (moveNoteOrFolder) also waits out a ~1.1s lock on fs.renameSync.
    const origRenameSync = fs.renameSync;
    let unlockRenameAt = 0;
    let renameBlocks = 0;
    fs.renameSync = function patchedRenameSync(src, dst) {
      if (!unlockRenameAt) unlockRenameAt = Date.now() + 1100;
      if (Date.now() < unlockRenameAt) {
        renameBlocks += 1;
        const err = new Error(`EBUSY: resource busy or locked, rename '${dst}'`);
        err.code = 'EBUSY';
        err.path = dst;
        throw err;
      }
      return origRenameSync.call(this, src, dst);
    };
    try {
      await moveNoteOrFolder(dir, 'Open/Locked.md', 'Open/Renamed.md');
      assert.ok(renameBlocks >= 3, `expected retries on folder/note rename, got ${renameBlocks}`);
      assert.equal(await fsp.readFile(path.join(dir, 'memory', 'notes', 'Open', 'Renamed.md'), 'utf8'), 'After lock released.\n');
    } finally {
      fs.renameSync = origRenameSync;
    }

    // UI shows "Waiting…" on screen when a write takes > 1 second, and clears it once done;
    // and an unreadable file shows in the quiet tab and on Settings -> Archive in plain English.
    const cloudAbs = path.join(dir, 'memory', 'notes', 'Open', 'Cloud.md');
    const cloudFault = patchReadFileFor([cloudAbs], 'UNKNOWN');
    const server = await startServer({ archiveDir: dir, port: 0, token: TEST_TOKEN });
    const baseUrl = `http://${server.host}:${server.port}`;
    const browser = await launchBrowser();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, { token: server.token, baseUrl });
      const page = await ctx.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(`${baseUrl}/ui/index.html?theme=mordant&nohint#library`, { timeout: 30000 });
      await page.waitForSelector('#two', { timeout: 10000 });
      const tabText = await page.textContent('#two');
      assert.match(tabText || '', /Waiting:\s*Cloud\.md/i, `expected Waiting tab, got: ${tabText}`);

      await page.click('#two');
      await page.waitForSelector('.set-wrong:not([hidden])', { timeout: 10000 });
      const wrongText = await page.textContent('.set-wrong');
      assert.match(wrongText || '', /Cloud\.md/i);
      assert.match(wrongText || '', /OneDrive has not brought this file down yet/i);
      assert.doesNotMatch(wrongText || '', /UNKNOWN: unknown error/i);

      cloudFault.release();
      await probeArchiveUnreadableNow(dir);
      await page.waitForFunction(() => {
        const el = document.querySelector('.set-wrong');
        return !el || el.hidden || !/Cloud\.md/i.test(el.textContent || '');
      }, { timeout: 10000 });

      let releaseRoute;
      const holdRoute = new Promise((r) => { releaseRoute = r; });
      await page.route('**/api/state', async (route) => {
        if (route.request().method() === 'PUT') {
          await holdRoute;
        }
        await route.continue();
      });

      const savePromise = page.evaluate(async () => {
        const { api } = await import('/ui/js/archive.js');
        return api('PUT', '/api/state', { key: 'lastWaitTest', value: true });
      });

      await page.waitForSelector('#busy-wait', { timeout: 5000 });
      const waitText = await page.textContent('#busy-wait');
      assert.match(waitText || '', /waiting/i, `expected Waiting indicator, got: ${waitText}`);
      releaseRoute();
      await savePromise;
      await page.waitForFunction(() => !document.getElementById('busy-wait'), { timeout: 5000 });
      await ctx.close();
    } finally {
      cloudFault.restore();
      await browser.close();
      await server.close();
      closeAllNoteIndexes();
      closeAllArchiveIndexes();
    }
  });
} finally {
  resetAtomicFsHooks();
  closeAllNoteIndexes();
  closeAllArchiveIndexes();
  await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
