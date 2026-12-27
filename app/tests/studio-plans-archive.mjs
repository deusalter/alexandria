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
import { recoverPendingPlanRenames } from '../server/manuscripts/chapter-ties.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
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
    const plans = (await api('GET', `/api/search?kind=plan&q=${encodeURIComponent(secretPlanWord)}`)).json.hits;
    assert.deepEqual(plans.map((h) => [h.block, h.open]), [['plan', hit.open]], 'asked for alone');
    assert.deepEqual((await api('GET', '/api/search?kind=plan&q=barge')).json.hits.filter((h) => h.block !== 'plan'), [], 'no words of a chapter among them');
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

    // Restore chapter 3 (as Undo in Contents does) -> its plan comes back too
    const d3 = await api('GET', `/api/manuscripts/${msId}/draft`);
    const revs3 = Object.fromEntries(Object.entries(d3.json.texts).map(([k, v]) => [k, v.rev]));
    const restored = await api('PUT', `/api/manuscripts/${msId}/draft`, {
      base: revs3,
      orderRev: d3.json.orderRev,
      order: [
        { part: 1, title: 'Low Water' },
        { n: 1, title: 'The Barge' },
        { n: 2, title: 'White Ground' },
        { n: 3, title: 'The Tally' },
      ],
      texts: { '03': '' },
    });
    assert.equal(restored.status, 200);
    const plansAfterRestore = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.ok(plansAfterRestore.json.plans['03']?.plan?.includes(secretPlanWord), 'restoring a removed chapter restores its plan');
  });

  await check('chapter renumbering on vault import moves plans with their chapters and keeps closed plans closed', async () => {
    const vaultDir = path.join(root, 'vault-renum');
    fs.mkdirSync(path.join(vaultDir, 'Story', 'Closed'), { recursive: true });
    fs.writeFileSync(path.join(vaultDir, 'Story', '02 Open.md'), 'Public opening prose.\n', 'utf8');
    fs.writeFileSync(path.join(vaultDir, 'Story', 'Closed', '03 Kept.md'), 'Closed chapter prose.\n', 'utf8');

    const foldersCfg = [
      { path: '', action: 'notes' },
      { path: 'Story', action: 'manuscript', allowAgents: true },
      { path: 'Story/Closed', allowAgents: false },
    ];
    const r1 = await importObsidianVault(archiveDir, { vaultPath: vaultDir, folders: foldersCfg });
    assert.deepEqual(r1.errors, []);

    const storyId = 'ms-story';
    const tokenWord = 'ambercompassplan';
    const saved = await api('PUT', `/api/manuscripts/${storyId}/plans/2`, {
      status: 'planned',
      plan: `Notes for kept chapter containing ${tokenWord}.`,
    });
    assert.equal(saved.status, 200);

    // Import a new first chapter so old chapter 02 shifts to 03
    fs.writeFileSync(path.join(vaultDir, 'Story', '01 Prologue.md'), 'Brand new opening.\n', 'utf8');
    const r2 = await importObsidianVault(archiveDir, { vaultPath: vaultDir, folders: foldersCfg });
    assert.deepEqual(r2.errors, []);

    // Plan moved with its chapter from 02 to 03
    const plansAfter = await api('GET', `/api/manuscripts/${storyId}/plans`);
    assert.equal(plansAfter.json.plans['02'], undefined, 'old number 02 no longer holds the shifted plan');
    assert.ok(plansAfter.json.plans['03']?.plan?.includes(tokenWord), 'plan followed its chapter to 03');

    // Wait for search index sync and verify user search still finds it while MCP stays closed
    await api('GET', `/api/search?q=${encodeURIComponent(tokenWord)}`);
    const mcp = createMcpDispatcher({ archiveDir, agent: 'claude', external: false });
    try {
      const resp = await mcp.handleMessage({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'search_archive', arguments: { query: tokenWord, kind: 'manuscript', limit: 10 } },
      });
      const out = (resp?.result?.content || []).map((c) => c.text || '').join('\n');
      assert.ok(!out.includes(tokenWord), 'shifted closed chapter plan stays closed in MCP');

      // Also verify an untied/mismatched-numbering plan stays visible to user search and closed to MCP
      const untiedWord = 'untiedlanternword';
      fs.writeFileSync(
        path.join(archiveDir, 'manuscripts', storyId, 'plans', '01-prologue.md'),
        `---\nstatus: planned\nnumbering: stale-old\n---\n\nPlan with ${untiedWord}.\n`,
        'utf8'
      );
      const userSearch = await api('GET', `/api/search?q=${encodeURIComponent(untiedWord)}`);
      assert.ok(
        (userSearch.json.hits || []).some((h) => h.kind === 'manuscript' && h.block === 'plan'),
        'untied plan remains visible to the person in Search'
      );
      const resp2 = await mcp.handleMessage({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'search_archive', arguments: { query: untiedWord, kind: 'manuscript', limit: 10 } },
      });
      const out2 = (resp2?.result?.content || []).map((c) => c.text || '').join('\n');
      assert.ok(!out2.includes(untiedWord), 'untied plan fails closed to MCP');

      // An ordinary stage edit on an untied plan must NOT silently tie it or open it to MCP
      const stageEdit = await api('PUT', `/api/manuscripts/${storyId}/plans/1`, { status: 'revised' });
      assert.equal(stageEdit.status, 200);
      await api('GET', `/api/search?q=${encodeURIComponent(untiedWord)}`);
      const resp3 = await mcp.handleMessage({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'search_archive', arguments: { query: untiedWord, kind: 'manuscript', limit: 10 } },
      });
      const out3 = (resp3?.result?.content || []).map((c) => c.text || '').join('\n');
      assert.ok(!out3.includes(untiedWord), 'editing stage on an untied plan keeps it closed to MCP');

      // A stale-numbering plan is NOT remapped during a subsequent renumbering
      fs.writeFileSync(path.join(vaultDir, 'Story', '00 Preface.md'), 'Another new front chapter.\n', 'utf8');
      const r3 = await importObsidianVault(archiveDir, { vaultPath: vaultDir, folders: foldersCfg });
      assert.deepEqual(r3.errors, []);
      const plansAfterR3 = await api('GET', `/api/manuscripts/${storyId}/plans`);
      assert.ok(plansAfterR3.json.plans['01']?.plan?.includes(untiedWord), 'stale plan stays unremapped at 01');
      assert.ok(plansAfterR3.json.plans['04']?.plan?.includes(tokenWord), 'matching plan shifted again from 03 to 04');
    } finally {
      mcp.close();
    }
  });

  await check('an unrelated non-manuscript folder under manuscripts/ does not abort indexing', async () => {
    const scratchDir = path.join(archiveDir, 'manuscripts', 'Scratch');
    fs.mkdirSync(scratchDir, { recursive: true });
    try {
      const searchRes = await api('GET', `/api/search?q=${encodeURIComponent('barge')}`);
      assert.equal(searchRes.status, 200, 'search and indexing succeed despite unrelated folder in manuscripts/');
    } finally {
      fs.rmSync(scratchDir, { recursive: true, force: true });
    }
  });

  await check('interrupted chained plan renumbering recovers every shifted plan without deletion', async () => {
    const testPlansDir = path.join(root, 'recovery-plans');
    const journalPayload = {
      from: 'first',
      to: 'n2',
      moves: [
        { oldName: '01-intro.md', tmpName: '.renum-1.md.tmp', targetName: '02-intro.md', nextText: '---\nnumbering: n2\n---\n\nPlan one.\n' },
        { oldName: '02-intro.md', tmpName: '.renum-2.md.tmp', targetName: '03-intro.md', nextText: '---\nnumbering: n2\n---\n\nPlan two.\n' },
      ],
    };
    const states = [
      // Interrupted before Phase A
      { '01-intro.md': 'Plan one.\n', '02-intro.md': 'Plan two.\n' },
      // Interrupted mid-Phase A
      { '.renum-1.md.tmp': 'Plan one.\n', '02-intro.md': 'Plan two.\n' },
      // Interrupted between Phase A and Phase B
      { '.renum-1.md.tmp': 'Plan one.\n', '.renum-2.md.tmp': 'Plan two.\n' },
      // Interrupted mid-Phase B
      { '02-intro.md': '---\nnumbering: n2\n---\n\nPlan one.\n', '.renum-2.md.tmp': 'Plan two.\n' },
    ];
    for (let i = 0; i < states.length; i++) {
      const dir = path.join(testPlansDir, `case-${i}`);
      fs.mkdirSync(dir, { recursive: true });
      for (const [k, v] of Object.entries(states[i])) fs.writeFileSync(path.join(dir, k), v, 'utf8');
      fs.writeFileSync(path.join(dir, '.renum-plan.json'), JSON.stringify(journalPayload), 'utf8');
      await recoverPendingPlanRenames(dir);
      const files = fs.readdirSync(dir).sort();
      assert.deepEqual(files, ['02-intro.md', '03-intro.md'], `case ${i}: both shifted plans survive and old/tmp removed`);
      assert.ok(fs.readFileSync(path.join(dir, '02-intro.md'), 'utf8').includes('Plan one.'), `case ${i}: 02-intro content intact`);
      assert.ok(fs.readFileSync(path.join(dir, '03-intro.md'), 'utf8').includes('Plan two.'), `case ${i}: 03-intro content intact`);
    }

    // Completed journal (done: true) left behind by a failed unlink must never replay even if a chapter is later cleared
    const completedDir = path.join(testPlansDir, 'case-completed');
    fs.mkdirSync(completedDir, { recursive: true });
    fs.writeFileSync(path.join(completedDir, '02-intro.md'), '---\nnumbering: n2\n---\n\nNewer saved words.\n', 'utf8');
    // 03-intro.md was intentionally cleared/removed after renumbering completed
    fs.writeFileSync(path.join(completedDir, '.renum-plan.json'), JSON.stringify({ done: true }), 'utf8');
    await recoverPendingPlanRenames(completedDir);
    assert.ok(fs.readFileSync(path.join(completedDir, '02-intro.md'), 'utf8').includes('Newer saved words.'), 'completed journal never overwrites newer saved words');
    assert.ok(!fs.existsSync(path.join(completedDir, '03-intro.md')), 'completed journal never resurrects a later-cleared chapter plan');
    assert.ok(!fs.existsSync(path.join(completedDir, '.renum-plan.json')), 'completed journal cleaned up');
  });

  await check('linked plans directory outside archive boundaries is ignored by indexer, API, and deletion', async () => {
    const outsideDir = path.join(root, 'outside-plans');
    fs.mkdirSync(outsideDir, { recursive: true });
    const outsideFile = path.join(outsideDir, '01-external.md');
    const outsideToken = 'outsideboundarysentinel';
    fs.writeFileSync(outsideFile, `---\nstatus: planned\n---\n\n${outsideToken}\n`, 'utf8');

    const created2 = await api('POST', '/api/manuscripts', { title: 'Boundary Check', kind: 'novel' });
    assert.equal(created2.status, 201);
    const ms2 = created2.json.manuscript.id;
    const linkedPlans = path.join(archiveDir, 'manuscripts', ms2, 'plans');
    fs.symlinkSync(outsideDir, linkedPlans, process.platform === 'win32' ? 'junction' : 'dir');

    const listed = await api('GET', `/api/manuscripts/${ms2}/plans`);
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.json.plans, {}, 'linked plans directory is ignored by listPlans');

    const writeAttempt = await api('PUT', `/api/manuscripts/${ms2}/plans/1`, { status: 'planned', plan: 'Nope' });
    assert.equal(writeAttempt.status, 400, 'savePlan refuses linked plans directory');

    const searchRes = await api('GET', `/api/search?q=${encodeURIComponent(outsideToken)}`);
    assert.equal((searchRes.json.hits || []).length, 0, 'linked plans directory is never indexed');

    // Deleting chapter 1 must never move files from the linked external directory into .trash
    const d0 = await api('GET', `/api/manuscripts/${ms2}/draft`);
    const revs0 = Object.fromEntries(Object.entries(d0.json.texts).map(([k, v]) => [k, v.rev]));
    const dNext = await api('PUT', `/api/manuscripts/${ms2}/draft`, {
      base: revs0,
      orderRev: d0.json.orderRev,
      order: [{ n: 2, title: 'Second' }],
      texts: { '02': '' },
    });
    assert.equal(dNext.status, 200);
    assert.ok(fs.existsSync(outsideFile), 'external file behind linked plans directory stays untouched');
  });
} finally {
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
