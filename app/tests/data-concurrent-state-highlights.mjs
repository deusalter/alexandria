#!/usr/bin/env node
// Two servers sharing one archive save state keys and highlights at the same instant:
// every key in state.json and every highlight in notes/<workId>.jsonl is kept.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err)}`);
  }
}

function startChildServer(archiveDir, appDataDir) {
  return new Promise((resolve, reject) => {
    const script = `
      import { startServer } from ${JSON.stringify(new URL('../server/index.mjs', import.meta.url).href)};
      const srv = await startServer({ archiveDir: ${JSON.stringify(archiveDir)}, port: 0 });
      process.stdout.write('READY ' + JSON.stringify({ port: srv.port, host: srv.host, token: srv.token }) + '\\n');
      process.stdin.resume();
      process.stdin.on('data', async (chunk) => {
        if (String(chunk).includes('STOP')) {
          await srv.close().catch(() => {});
          process.exit(0);
        }
      });
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      cwd: APP_DIR,
      env: { ...process.env, ALEXANDRIA_APP_DATA: appDataDir },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buf = '';
    let errBuf = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Server start timed out: ${errBuf}`));
    }, 20_000);
    child.stderr.on('data', (d) => { errBuf += String(d); });
    child.stdout.on('data', (d) => {
      buf += String(d);
      const m = buf.match(/READY (\{.*\})\n/);
      if (m) {
        clearTimeout(timer);
        const info = JSON.parse(m[1]);
        resolve({
          ...info,
          async api(method, url, body) {
            const res = await fetch(`http://${info.host}:${info.port}${url}`, {
              method,
              headers: {
                'Content-Type': 'application/json',
                'X-Alexandria-Token': info.token,
                Origin: `http://${info.host}:${info.port}`,
              },
              ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            });
            const json = await res.json().catch(() => ({}));
            return { ...json, status: res.status, ok: res.ok };
          },
          async close() {
            await new Promise((done) => {
              const t = setTimeout(() => { child.kill(); done(); }, 8000);
              child.once('exit', () => { clearTimeout(t); done(); });
              try { child.stdin.write('STOP\n'); } catch { child.kill(); }
            });
          },
        });
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}): ${errBuf}`));
    });
  });
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-concurrent-writes-'));
const archiveDir = path.join(root, 'archive');
const appDataA = path.join(root, 'appdata-a');
const appDataB = path.join(root, 'appdata-b');
await ensureArchiveLayout(archiveDir);
await fs.mkdir(appDataA, { recursive: true });
await fs.mkdir(appDataB, { recursive: true });

// Seed one book so highlight/annotation writes target a real work and text.
const WORK_ID = 'w-harbor';
const TEXT_ID = 't-harbor-1';
await atomicWriteJson(path.join(archiveDir, 'books', WORK_ID, 'meta.json'), {
  id: WORK_ID,
  title: 'The Harbor',
  author: 'A. Mariner',
  textIds: [TEXT_ID],
  anchorTexts: [TEXT_ID],
});
await atomicWriteJson(path.join(archiveDir, 'books', WORK_ID, 'text', '001.json'), {
  id: TEXT_ID,
  workId: WORK_ID,
  n: 1,
  title: 'Chapter One',
  form: 'prose',
  blocks: Array.from({ length: 40 }, (_, i) => ({
    id: `${TEXT_ID}:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: `Passage ${i + 1} along the stone quay under the winter lantern.`,
  })),
  footnotes: [],
});

let srvA = null;
let srvB = null;
try {
  [srvA, srvB] = await Promise.all([
    startChildServer(archiveDir, appDataA),
    startChildServer(archiveDir, appDataB),
  ]);

  await check('twelve concurrent PUT /api/state writes across two servers keep every key in state.json', async () => {
    const allExpected = new Map();
    for (let round = 0; round < 5; round += 1) {
      const reqs = [];
      for (let i = 0; i < 12; i += 1) {
        const srv = i % 2 === 0 ? srvA : srvB;
        const key = `k_r${round}_${i}`;
        const value = { round, i, by: i % 2 === 0 ? 'A' : 'B' };
        allExpected.set(key, value);
        reqs.push(srv.api('PUT', '/api/state', { key, value }));
      }
      const results = await Promise.all(reqs);
      for (const r of results) {
        assert.equal(r.status, 200, `expected 200, got ${r.status}: ${JSON.stringify(r)}`);
      }
    }
    const disk = JSON.parse(await fs.readFile(path.join(archiveDir, 'state.json'), 'utf8'));
    for (const [k, v] of allExpected) {
      assert.deepEqual(disk[k], v, `state.json missing or mismatched key ${k}`);
    }
    const [gotA, gotB] = await Promise.all([
      srvA.api('GET', '/api/state'),
      srvB.api('GET', '/api/state'),
    ]);
    for (const [k, v] of allExpected) {
      assert.deepEqual(gotA.state[k], v, `server A missing key ${k}`);
      assert.deepEqual(gotB.state[k], v, `server B missing key ${k}`);
    }
  });

  await check('concurrent batch entries PUT /api/state writes across two servers keep every key', async () => {
    const expected = new Map();
    const reqs = [];
    for (let i = 0; i < 12; i += 1) {
      const srv = i % 2 === 0 ? srvA : srvB;
      const k1 = `batch_${i}_a`;
      const k2 = `batch_${i}_b`;
      expected.set(k1, `val-${i}-a`);
      expected.set(k2, `val-${i}-b`);
      reqs.push(srv.api('PUT', '/api/state', {
        entries: [
          { key: k1, value: `val-${i}-a` },
          { key: k2, value: `val-${i}-b` },
        ],
      }));
    }
    const results = await Promise.all(reqs);
    for (const r of results) assert.equal(r.status, 200, `batch PUT failed: ${r.status}`);
    const disk = JSON.parse(await fs.readFile(path.join(archiveDir, 'state.json'), 'utf8'));
    for (const [k, v] of expected) {
      assert.equal(disk[k], v, `missing batch key ${k}`);
    }
  });

  await check('concurrent highlights saved at once in one book across two servers keep every highlight with unique ids', async () => {
    const totalPerRound = 12;
    const rounds = 3;
    const expectedNotes = new Set();
    const returnedIds = new Set();

    for (let round = 0; round < rounds; round += 1) {
      const reqs = [];
      for (let i = 0; i < totalPerRound; i += 1) {
        const srv = i % 2 === 0 ? srvA : srvB;
        const idx = round * totalPerRound + i + 1;
        const noteText = `Concurrent highlight R${round}-${i} from ${i % 2 === 0 ? 'A' : 'B'}`;
        expectedNotes.add(noteText);
        reqs.push(srv.api('POST', '/api/annotations', {
          workId: WORK_ID,
          textId: TEXT_ID,
          block: `${TEXT_ID}:${idx}`,
          kind: 'highlight',
          quote: `Passage ${idx} along the stone quay`,
          start: 0,
          end: 20,
          note: noteText,
        }));
      }
      const results = await Promise.all(reqs);
      for (const r of results) {
        assert.equal(r.status, 201, `expected 201, got ${r.status}: ${JSON.stringify(r)}`);
        assert.ok(r.annotation?.id, 'annotation id returned');
        assert.ok(!returnedIds.has(r.annotation.id), `duplicate annotation id: ${r.annotation.id}`);
        returnedIds.add(r.annotation.id);
      }
    }

    const raw = await fs.readFile(path.join(archiveDir, 'notes', `${WORK_ID}.jsonl`), 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines.length, totalPerRound * rounds, `expected ${totalPerRound * rounds} lines, got ${lines.length}`);
    const idsOnDisk = new Set(lines.map((a) => a.id));
    assert.equal(idsOnDisk.size, totalPerRound * rounds, 'every highlight on disk has a unique id');
    const notesOnDisk = new Set(lines.map((a) => a.note));
    for (const want of expectedNotes) {
      assert.ok(notesOnDisk.has(want), `missing highlight on disk: ${want}`);
    }
  });

  await check('saving highlights while a sync conflict copy of notes/*.jsonl is merging never hangs and keeps every row', async () => {
    const notesPath = path.join(archiveDir, 'notes', `${WORK_ID}.jsonl`);
    const withTimeout = (promise, ms, label) =>
      Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
      ]);

    const expectedExtraIds = new Set();
    const expectedNotes = new Set();

    for (let round = 0; round < 6; round += 1) {
      const currentRaw = await fs.readFile(notesPath, 'utf8');
      const extraId = `a-sync-copy-${round}`;
      const extraNote = `From sync conflict copy round ${round}`;
      expectedExtraIds.add(extraId);
      expectedNotes.add(extraNote);
      const extraRow = JSON.stringify({
        id: extraId,
        workId: WORK_ID,
        textId: TEXT_ID,
        block: `${TEXT_ID}:${round + 1}`,
        kind: 'highlight',
        quote: `Passage ${round + 1} along the stone quay`,
        start: 0,
        end: 16,
        note: extraNote,
        date: '2026-12-31',
      });
      const copyPath = path.join(archiveDir, 'notes', `${WORK_ID}.sync-conflict-20261231-12000${round}-ABCDEFG.jsonl`);
      await fs.writeFile(copyPath, `${currentRaw.trimEnd()}\n${extraRow}\n`, 'utf8');

      // Simultaneously trigger sync scan and fire concurrent highlight saves on the SAME server.
      const batch = [srvA.api('POST', '/api/sync/scan', {})];
      for (let i = 0; i < 6; i += 1) {
        const noteText = `During merge R${round}-${i}`;
        expectedNotes.add(noteText);
        batch.push(
          srvA.api('POST', '/api/annotations', {
            workId: WORK_ID,
            textId: TEXT_ID,
            block: `${TEXT_ID}:${round * 6 + i + 1}`,
            kind: 'highlight',
            quote: `Passage ${round * 6 + i + 1} along the stone quay`,
            start: 0,
            end: 20,
            note: noteText,
          })
        );
      }
      const results = await withTimeout(Promise.all(batch), 10_000, `round ${round} merge+highlight`);
      assert.equal(results[0].status, 200, `scan failed in round ${round}: ${results[0].status}`);
      for (let i = 1; i < results.length; i += 1) {
        assert.equal(results[i].status, 201, `highlight ${i} failed in round ${round}: ${results[i].status}`);
      }
    }

    // Follow-up highlight after all merges must also succeed immediately (no leaked lock).
    const afterText = 'Highlight after concurrent sync merges';
    expectedNotes.add(afterText);
    const afterRes = await withTimeout(
      srvA.api('POST', '/api/annotations', {
        workId: WORK_ID,
        textId: TEXT_ID,
        block: `${TEXT_ID}:1`,
        kind: 'highlight',
        quote: 'Passage 1 along the stone quay',
        start: 0,
        end: 15,
        note: afterText,
      }),
      5_000,
      'post-merge highlight'
    );
    assert.equal(afterRes.status, 201, 'post-merge highlight succeeds');

    // Ensure final sync scan completes and all rows from both conflict copies and highlights are on disk.
    await withTimeout(srvA.api('POST', '/api/sync/scan', {}), 5_000, 'final sync scan');
    const finalLines = (await fs.readFile(notesPath, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const finalIds = new Set(finalLines.map((a) => a.id));
    const finalNotes = new Set(finalLines.map((a) => a.note));
    for (const id of expectedExtraIds) assert.ok(finalIds.has(id), `missing merged copy highlight ${id}`);
    for (const n of expectedNotes) assert.ok(finalNotes.has(n), `missing highlight note "${n}"`);
  });

  await check('saving state while a sync conflict copy of state.json is merging never hangs and keeps every key', async () => {
    const withTimeout = (promise, ms, label) =>
      Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
      ]);
    const expected = new Map();
    for (let round = 0; round < 4; round += 1) {
      const copyKey = `sync_copy_state_${round}`;
      expected.set(copyKey, `copy-val-${round}`);
      const copyPath = path.join(archiveDir, `state.sync-conflict-20261231-13000${round}-ABCDEFG.json`);
      await fs.writeFile(copyPath, JSON.stringify({ [copyKey]: `copy-val-${round}` }, null, 2), 'utf8');

      const batch = [srvA.api('POST', '/api/sync/scan', {})];
      for (let i = 0; i < 4; i += 1) {
        const k = `during_state_merge_${round}_${i}`;
        const v = `live-${round}-${i}`;
        expected.set(k, v);
        batch.push(srvA.api('PUT', '/api/state', { key: k, value: v }));
      }
      const results = await withTimeout(Promise.all(batch), 10_000, `state round ${round}`);
      for (const r of results) assert.equal(r.status, 200, `state merge request failed: ${r.status}`);
    }
    await withTimeout(srvA.api('POST', '/api/sync/scan', {}), 5_000, 'final state sync scan');
    const disk = JSON.parse(await fs.readFile(path.join(archiveDir, 'state.json'), 'utf8'));
    for (const [k, v] of expected) {
      assert.equal(disk[k], v, `missing state key ${k}`);
    }
  });
} finally {
  if (srvA) await srvA.close();
  if (srvB) await srvB.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
