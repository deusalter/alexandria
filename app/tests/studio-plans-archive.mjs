#!/usr/bin/env node
// Archive-wide verification for chapter plans under manuscripts/<id>/plans/:
// privacy exclusions (work, chapter, all:manuscripts), Search & open route,
// backup/restore, history/sync, moved & deleted chapters, export exclusion, and word counts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createArchiveBackup, restoreArchiveBackup } from '../server/export/backup.mjs';
import { exportManuscriptMarkdown } from '../server/export/markdown.mjs';
import { captureArchiveSnapshot, classifyHistoryPath, getHistoryDay } from '../server/history/engine.mjs';
import { startServer } from '../server/index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { listSyncConflicts } from '../server/sync/engine.mjs';

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name} — ${err.message}`);
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-plans-archive-'));
const archiveDir = path.join(root, 'archive');
await ensureArchiveLayout(archiveDir);
const srv = await startServer({ archiveDir, port: 0 });
const base = `http://${srv.host}:${srv.port}`;
const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };

async function api(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

try {
  // Create a manuscript with 3 chapters (chapter 1 has 5 prose words; chapter 2 & 3 have no prose)
  const created = await api('POST', '/api/manuscripts', { title: 'The Salt Assize', kind: 'novel' });
  assert.equal(created.status, 201);
  const msId = created.json.manuscript.id;
  const draft0 = await api('GET', `/api/manuscripts/${msId}/draft`);
  const baseRevs = Object.fromEntries(Object.entries(draft0.json.texts || {}).map(([k, v]) => [k, v.rev]));

  const putDraft = await api('PUT', `/api/manuscripts/${msId}/draft`, {
    base: baseRevs,
    order: [
      { part: 1, title: 'Low Water' },
      { n: 1, title: 'The Barge' },
      { n: 2, title: 'White Ground' },
      { n: 3, title: 'The Tally' },
    ],
    texts: {
      '01': 'The barge arrived at dawn.\n',
      '02': '',
      '03': '',
    },
  });
  assert.equal(putDraft.status, 200);
  assert.equal(putDraft.json.words, 5);

  const secretPlanWord = 'quicksilverlantern';
  const savedPlan = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
    status: 'planned',
    plan: `Ines carries the ${secretPlanWord} behind the third sluice.`,
    scenes: ['Unlocking the parish press', 'Comparing the tally sticks'],
    lines: ['Nobody signs a salt writ twice.'],
    questions: ['Did Hale lock the duplicate away?'],
  });
  assert.equal(savedPlan.status, 200);

  await check('word counts leave chapter plans completely out', async () => {
    const draftNow = await api('GET', `/api/manuscripts/${msId}/draft`);
    assert.equal(draftNow.json.manuscript.words, 5, 'draft total words stays prose-only');
    const ch3 = draftNow.json.manuscript.chapters.find((c) => c.n === 3);
    assert.equal(ch3.words, 0, 'planned-only chapter keeps 0 prose words');
    const corpus = await api('GET', '/api/corpus.json?mode=lean');
    const ms = corpus.json.manuscripts.find((m) => m.id === msId);
    assert.equal(ms.words, 5, 'indexed manuscript words stays prose-only');
  });

  await check('export of the book never prints chapter plans', async () => {
    const exported = await exportManuscriptMarkdown(archiveDir, msId, {});
    const md = Buffer.isBuffer(exported.buffer) ? exported.buffer.toString('utf8') : String(exported.text || exported.markdown || '');
    assert.ok(md.includes('The barge arrived at dawn.'), 'prose is exported');
    assert.ok(!md.includes(secretPlanWord), 'plan prose is never printed in export');
    assert.ok(!md.includes('Unlocking the parish press'), 'plan scenes are never printed in export');
  });

  await check('Search finds words in a chapter plan and opens Studio Home on that chapter', async () => {
    const res = await api('GET', `/api/search?q=${encodeURIComponent(secretPlanWord)}`);
    assert.equal(res.status, 200);
    const hit = (res.json.hits || []).find((h) => h.kind === 'manuscript' && h.block === 'plan');
    assert.ok(hit, `expected plan hit in search results: ${JSON.stringify(res.json.hits)}`);
    assert.equal(hit.open, `#studio/${msId}/home?ch=3`);
  });

  await check('privacy exclusions on chapter, work, or all:manuscripts keep plans out of MCP search_archive', async () => {
    const mcp = createMcpDispatcher({ archiveDir, agent: 'claude', external: false });
    let reqId = 1;
    const callSearch = async () => {
      const resp = await mcp.handleMessage({
        jsonrpc: '2.0',
        id: reqId++,
        method: 'tools/call',
        params: { name: 'search_archive', arguments: { query: secretPlanWord, kind: 'manuscript', limit: 10 } },
      });
      return (resp?.result?.content || []).map((c) => c.text || '').join('\n');
    };
    try {
      // Unexcluded: MCP finds the plan
      assert.ok((await callSearch()).includes(secretPlanWord), 'unexcluded plan is searchable');

      // 1. Chapter-level exclusion (msId/03) blocks the plan
      await setExclusion(archiveDir, `${msId}/03`, true, { kind: 'chapter', label: 'The Tally' });
      assert.ok(!(await callSearch()).includes(secretPlanWord), 'excluded chapter blocks its plan');
      await setExclusion(archiveDir, `${msId}/03`, false);

      // 2. Manuscript-level exclusion (msId) blocks the plan
      await setExclusion(archiveDir, msId, true, { kind: 'manuscript', label: 'The Salt Assize' });
      assert.ok(!(await callSearch()).includes(secretPlanWord), 'excluded work blocks its plans');
      await setExclusion(archiveDir, msId, false);

      // 3. Scope exclusion (all:manuscripts) blocks the plan
      await setExclusion(archiveDir, 'all:manuscripts', true, { kind: 'scope', label: 'All drafts' });
      assert.ok(!(await callSearch()).includes(secretPlanWord), 'all:manuscripts blocks plans');
      await setExclusion(archiveDir, 'all:manuscripts', false);

      // Removed again: searchable once more
      assert.ok((await callSearch()).includes(secretPlanWord), 're-opened plan is searchable again');
    } finally {
      mcp.close();
    }
  });

  await check('backup and restore preserve chapter plans verbatim', async () => {
    const backup = await createArchiveBackup(archiveDir, { includeHistory: false });
    const restoredDir = path.join(root, 'restored');
    await ensureArchiveLayout(restoredDir);
    await restoreArchiveBackup(restoredDir, backup.buffer);
    const restoredPlan = path.join(restoredDir, 'manuscripts', msId, 'plans', savedPlan.json.plan.file);
    assert.ok(fs.existsSync(restoredPlan), 'restored archive contains plan file');
    assert.ok(fs.readFileSync(restoredPlan, 'utf8').includes(secretPlanWord));
  });

  await check('history snapshots and sync conflict scanner track chapter plans cleanly', async () => {
    const snap = await captureArchiveSnapshot(archiveDir, { name: 'With plan' });
    const day = await getHistoryDay(archiveDir, snap.id);
    const planRel = `manuscripts/${msId}/plans/${savedPlan.json.plan.file}`;
    assert.ok(
      (day.files || []).some((f) => f.path === planRel),
      'history snapshot tracks plan file'
    );
    const classified = classifyHistoryPath(planRel);
    assert.equal(classified.domain, 'manuscript');
    assert.equal(classified.openRoute, `#studio/${msId}/home?ch=3`);

    // Sync conflict file inside plans/ is detected cleanly
    const conflictFile = path.join(
      archiveDir, 'manuscripts', msId, 'plans',
      savedPlan.json.plan.file.replace(/\.md$/, '.sync-conflict-20261226-180000-OTHER.md')
    );
    fs.writeFileSync(conflictFile, 'Alternate plan copy.\n', 'utf8');
    const conflicts = await listSyncConflicts(archiveDir);
    const planConflict = conflicts.find((c) => String(c.relPath || '').includes('plans/'));
    assert.ok(planConflict, 'sync scanner detects conflicts in plans/');
    assert.equal(planConflict.openRoute, `#studio/${msId}/home?ch=3`, 'plan sync conflict opens Studio Home on that chapter');
    fs.rmSync(conflictFile, { force: true });
  });

  await check('moving a chapter keeps its plan and deleting a chapter moves its plan to .trash', async () => {
    // Reorder chapter 3 ahead of chapter 2 -> plan stays attached to chapter 3
    const d1 = await api('GET', `/api/manuscripts/${msId}/draft`);
    const revs1 = Object.fromEntries(Object.entries(d1.json.texts).map(([k, v]) => [k, v.rev]));
    const moved = await api('PUT', `/api/manuscripts/${msId}/draft`, {
      base: revs1,
      orderRev: d1.json.orderRev,
      order: [
        { part: 1, title: 'Low Water' },
        { n: 1, title: 'The Barge' },
        { n: 3, title: 'The Tally' },
        { n: 2, title: 'White Ground' },
      ],
      texts: {},
    });
    assert.equal(moved.status, 200);
    const plansAfterMove = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.ok(plansAfterMove.json.plans['03'].plan.includes(secretPlanWord), 'moved chapter keeps its plan');

    // Delete chapter 3 -> its plan is moved to .trash/ (not permanently deleted, not orphaned)
    const d2 = await api('GET', `/api/manuscripts/${msId}/draft`);
    const revs2 = Object.fromEntries(Object.entries(d2.json.texts).map(([k, v]) => [k, v.rev]));
    const deleted = await api('PUT', `/api/manuscripts/${msId}/draft`, {
      base: revs2,
      orderRev: d2.json.orderRev,
      order: [
        { part: 1, title: 'Low Water' },
        { n: 1, title: 'The Barge' },
        { n: 2, title: 'White Ground' },
      ],
      texts: {},
    });
    assert.equal(deleted.status, 200);

    const plansAfterDelete = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.equal(plansAfterDelete.json.plans['03'], undefined, 'deleted chapter plan is no longer live');
    const trashed = fs.readdirSync(path.join(archiveDir, '.trash')).filter((f) => f.includes('03-the-tally.md'));
    assert.ok(trashed.length >= 2, 'both chapter prose and chapter plan were moved to .trash');
  });
} finally {
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
