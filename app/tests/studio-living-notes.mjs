#!/usr/bin/env node
// Living-core vs old-paper folder rule (shared across Studio Home, Projects, project rules, and agents' reading order),
// plus explicit chosen-folder override and notes-only project discovery.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { compareNoteOrder, folderTier, isLivingCore, isOldPaper, namingThem, novelOf, reachOf } from '../server/team/novel.mjs';

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (err) { failed++; console.log(`FAIL ${name} — ${err.message}`); }
}

await check('classifies living core, working folders, old paper, and respects explicit chosenRoots override', async () => {
  const roots = ['Salt'];
  assert.equal(folderTier('Salt/Characters/Ines.md', roots), 0);
  assert.equal(folderTier('Salt/World/Quay.md', roots), 0);
  assert.equal(folderTier('Salt/Plot/Act1.md', roots), 0);
  assert.equal(folderTier('Salt/Themes/Tide.md', roots), 0);
  assert.equal(folderTier('Salt/History/Charter.md', roots), 0);
  assert.equal(folderTier('Salt/Peoples/Marshmen.md', roots), 0);
  assert.equal(isLivingCore('Salt/Cast/Hale.md', roots), true);
  assert.equal(folderTier('Salt/Research/Tides.md', roots), 1);
  assert.equal(folderTier('Salt/Tools/Checklist.md', roots), 1);
  assert.equal(folderTier('Salt/Overview.md', roots), 1);
  assert.equal(isOldPaper('Salt/Archive/old-ines.md', roots), true);
  assert.equal(isOldPaper('Salt/Archive/superseded-2025/draft.md', roots), true);
  assert.equal(isOldPaper('Salt/Superseded2/Rules.md', roots), true);
  assert.equal(isOldPaper('Salt/Characters/2026-11/Ada.md', roots), false, 'dated subfolder inside Characters is living, not old paper');
  assert.equal(isOldPaper('Salt/old/notes.md', roots), true);
  assert.equal(isOldPaper('Salt/Reports/2025-11-04-audit.md', roots), true);
  assert.equal(isOldPaper('Salt/Reports/2026-01-12/summary.md', roots), true);
  assert.equal(isOldPaper('Salt/Reports/Style.md', roots), false, 'undated report folder is working, not old paper');

  // Explicit folder choice overrides the old-paper rule
  assert.equal(isOldPaper('Salt/Archive/Ines.md', ['Salt/Archive']), false);
  assert.equal(folderTier('Salt/Archive/Characters/Ines.md', ['Salt/Archive']), 0);
  assert.ok(compareNoteOrder('Salt/Characters/Ines.md', 'Salt/Archive/Ines.md', roots) < 0);
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-living-'));
const archiveDir = path.join(root, 'archive');
await ensureArchiveLayout(archiveDir);
const srv = await startServer({ archiveDir, port: 0 });
const base = `http://${srv.host}:${srv.port}`;
const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
const api = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

try {
  await check('agents reading order (namingThem), project rules, and projects API put living core before old paper and detect notes-only projects', async () => {
    const notes = [
      ['The Salt Assize/Characters', 'Ines', '# Ines\n\nDeputy assessor at the quay.'],
      ['The Salt Assize/Archive', 'Ines', '# Ines\n\nEarlier archived Ines note with same title.'],
      ['The Salt Assize/World', 'Corviston', '# Corviston\n\nWhere Ines keeps her ledger.'],
      ['The Salt Assize/Archive/superseded-2025', 'Old Ines', '# Old Ines\n\nInes Ines Ines Ines Ines old superseded copy.'],
      ['The Salt Assize/Reports', '2025-11-04-style-rules', '# Rules\n\nOld dated report with Style and Rules.'],
      ['The Salt Assize/Plot', 'Voice', '# Voice\n\nLiving plot voice notes.'],
      ['Glass Islands/Characters', 'Sera', '# Sera\n\nKeeps the beacon on the outer skerry.'],
      ['Glass Islands/Archive', 'Old Sera', '# Old Sera\n\nSuperseded sketch.'],
      ['Reading', 'Montaigne', '# Montaigne\n\nPlain reading note, not a book project.'],
    ];
    for (const [folder, title, content] of notes) {
      assert.equal((await api('POST', '/api/notes/file', { folder, title, content })).status, 201);
    }

    const ms = (await api('POST', '/api/manuscripts', { title: 'Volume I', kind: 'novel' })).json.manuscript;
    const d0 = (await api('GET', `/api/manuscripts/${ms.id}/draft`)).json;
    const baseRevs = Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev]));
    await api('PUT', `/api/manuscripts/${ms.id}/draft`, {
      base: baseRevs, orderRev: d0.orderRev,
      order: [{ n: 1, title: 'Low Water' }],
      texts: { '01': 'Ines walked to Corviston at dawn.' },
    });
    await api('PUT', `/api/manuscripts/${ms.id}/belongs`, { folders: ['The Salt Assize'], showFirst: false });

    // Agents' reading order: reachOf prefers living Characters/Ines.md over Archive/Ines.md, and namingThem puts World before Archive
    const novel = await novelOf(archiveDir, ms.id);
    const reach = await reachOf(archiveDir, novel, { name: 'Ines' });
    assert.equal(reach.page, 'The Salt Assize/Characters/Ines.md', 'implicit page lookup ranks living character above archive copy');
    const explicitReach = await reachOf(archiveDir, novel, { path: 'The Salt Assize/Archive/Ines.md' });
    assert.equal(explicitReach.page, 'The Salt Assize/Archive/Ines.md', 'explicit path lookup still respects chosen archive note');
    const order = await namingThem(archiveDir, reach, 10);
    assert.ok(order.length >= 2, `expected multiple notes naming Ines, got ${JSON.stringify(order)}`);
    assert.equal(order[0], 'The Salt Assize/World/Corviston.md', 'living World note comes before superseded Archive note');
    assert.ok(isOldPaper(order[order.length - 1], ['The Salt Assize']), 'old paper sorts last');

    // Project rules: dated report in Reports/ is never auto-suggested and sorts after living notes
    const rulesRes = await api('GET', `/api/project-rules?work=${encodeURIComponent(ms.id)}`);
    assert.equal(rulesRes.status, 200);
    const cands = rulesRes.json.candidates || [];
    const oldRule = cands.find((c) => c.path.includes('2025-11-04-style-rules'));
    assert.ok(oldRule, 'old report still reachable if user wants it');
    assert.equal(oldRule.suggested, false, 'dated old-paper report is never auto-suggested as a rule');
    const livingIdx = cands.findIndex((c) => c.path.includes('/Plot/Voice.md'));
    const oldIdx = cands.findIndex((c) => c.path.includes('2025-11-04-style-rules'));
    assert.ok(livingIdx >= 0 && livingIdx < oldIdx, 'living folder candidate sorts before old-paper report');

    // Projects API: reports livingNoteCount/oldPaperCount, discovers notes-only Glass Islands, ignores plain Reading/
    const projRes = await api('GET', '/api/studio/projects');
    assert.equal(projRes.status, 200);
    const salt = projRes.json.projects.find((p) => p.folder === 'The Salt Assize');
    assert.equal(salt.livingNoteCount, 3);
    assert.equal(salt.oldPaperCount, 3);
    const glass = projRes.json.projects.find((p) => p.folder === 'Glass Islands');
    assert.ok(glass && glass.notesOnly === true && glass.id === null, 'unclaimed living-core folder appears as notes-only project');
    assert.equal(glass.livingNoteCount, 1);
    assert.equal(glass.oldPaperCount, 1);
    assert.ok(!projRes.json.projects.some((p) => p.folder === 'Reading'), 'plain non-project folder is not promoted to a project');
  });
} finally {
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
