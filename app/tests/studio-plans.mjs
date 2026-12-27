#!/usr/bin/env node
// Chapter plans as plain readable Markdown files beside the draft:
// parse/format round-trips, atomic writes, trash on clear, conflict check, and moving scenes across chapters.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { formatPlan, parsePlan } from '../server/manuscripts/plans.mjs';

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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-plans-'));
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
  await check('parsePlan and formatPlan round-trip plain Markdown and preserve hand-written sections', async () => {
    const raw = [
      '---',
      'status: planned',
      'pov: Ines',
      '---',
      '',
      'Ines opens the locked press behind the third sluice.',
      '',
      '## Scenes',
      '- The press behind the sluice',
      '- Forty shillings against thirty',
      '',
      '## Lines',
      '> It was in her own hand, ruled straight as any other line.',
      '',
      '## Open',
      '- Does Hale already know the two books disagree?',
      '',
      '## Research',
      'Salt pans measured by the barrel in 1889.',
      '',
    ].join('\n');

    const p = parsePlan(raw);
    assert.equal(p.status, 'planned');
    assert.equal(p.plan, 'Ines opens the locked press behind the third sluice.');
    assert.deepEqual(p.scenes, ['The press behind the sluice', 'Forty shillings against thirty']);
    assert.deepEqual(p.lines, ['It was in her own hand, ruled straight as any other line.']);
    assert.deepEqual(p.questions, ['Does Hale already know the two books disagree?']);
    assert.deepEqual(p.extraFront, ['pov: Ines']);
    assert.equal(p.extraSections.length, 1);

    const out = formatPlan(p);
    assert.equal(out, raw);

    // Freeform file written by hand with no front matter or headings
    const free = parsePlan('Just a rough idea about the low-water crossing.\n');
    assert.equal(free.status, '');
    assert.equal(free.plan, 'Just a rough idea about the low-water crossing.');
    assert.deepEqual(free.scenes, []);
  });

  // Create a manuscript with 3 chapters (one drafted, two planned with no text)
  const created = await api('POST', '/api/manuscripts', { title: 'The Salt Assize', kind: 'novel' });
  assert.equal(created.status, 201);
  const msId = created.json.manuscript.id;
  const draft0 = await api('GET', `/api/manuscripts/${msId}/draft`);
  const baseRevs = Object.fromEntries(
    Object.entries(draft0.json.texts || {}).map(([k, v]) => [k, v.rev])
  );
  const putDraft = await api('PUT', `/api/manuscripts/${msId}/draft`, {
    base: baseRevs,
    order: [
      { part: 1, title: 'Low Water' },
      { n: 1, title: 'The Assessor’s Barge' },
      { n: 2, title: 'White Ground' },
      { n: 3, title: 'The Tally' },
    ],
    texts: {
      '01': 'The barge came in on the Monday.\n',
      '02': '',
      '03': '',
    },
  });
  assert.equal(putDraft.status, 200);

  let rev3 = null;
  await check('PUT and GET plans write a readable Markdown file beside the draft without touching prose', async () => {
    const empty = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.json.plans, {});

    const saved = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      status: 'planned',
      plan: 'Ines compares the 1889 ledger with the duplicate.',
      scenes: ['The press behind the sluice', 'Forty shillings against thirty', 'Corviston’s brass scales'],
      lines: ['It was in her own hand.'],
      questions: ['Does Hale already know?'],
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.n, 3);
    assert.equal(saved.json.plan.status, 'planned');
    assert.equal(saved.json.plan.scenes.length, 3);
    assert.ok(saved.json.plan.words > 15);
    rev3 = saved.json.plan.rev;

    // Plain file exists under manuscripts/<msId>/plans/ and is readable Markdown
    const planFile = path.join(archiveDir, 'manuscripts', msId, 'plans', saved.json.plan.file);
    assert.ok(fs.existsSync(planFile), 'plan file should exist on disk');
    const disk = fs.readFileSync(planFile, 'utf8');
    assert.ok(disk.includes('status: planned'));
    assert.ok(disk.includes('## Scenes'));
    assert.ok(disk.includes('- Forty shillings against thirty'));
    assert.ok(disk.includes('> It was in her own hand.'));
    assert.ok(disk.includes('## Open'));

    // Draft prose and chapter list are completely untouched
    const draftNow = await api('GET', `/api/manuscripts/${msId}/draft`);
    assert.equal(draftNow.json.texts['01'].text, 'The barge came in on the Monday.\n');
    assert.equal(draftNow.json.texts['03'].text, '');
    assert.equal(draftNow.json.manuscript.chapters.length, 3);

    const listed = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.equal(listed.status, 200);
    assert.equal(listed.json.plans['03'].plan, 'Ines compares the 1889 ledger with the duplicate.');
  });

  await check('stale expectedRev returns 409 without overwriting hand edits on disk', async () => {
    const planPath = path.join(archiveDir, 'manuscripts', msId, 'plans', '03-the-tally.md');
    fs.appendFileSync(planPath, '\n## Notes\nWritten outside the app.\n', 'utf8');

    const conflict = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      expectedRev: rev3,
      plan: 'Should be rejected.',
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json.conflict, true);

    // Saving with current rev preserves the extra hand-written section
    const okSave = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      expectedRev: conflict.json.currentRev,
      plan: 'Updated plan text.',
    });
    assert.equal(okSave.status, 200);
    const disk = fs.readFileSync(planPath, 'utf8');
    assert.ok(disk.includes('Updated plan text.'));
    assert.ok(disk.includes('## Notes\nWritten outside the app.'));
  });

  await check('move-scene reorders within a chapter and moves a scene across chapters atomically', async () => {
    // Reorder within chapter 3
    const same = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
      fromN: 3, index: 0, toN: 3, toIndex: 2,
    });
    assert.equal(same.status, 200);
    assert.deepEqual(same.json.plans['03'].scenes, [
      'Forty shillings against thirty',
      'Corviston’s brass scales',
      'The press behind the sluice',
    ]);

    // Move scene from chapter 3 to chapter 2 (which has no plan file yet)
    const across = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
      fromN: 3, index: 1, toN: 2, toIndex: 0,
    });
    assert.equal(across.status, 200);
    assert.deepEqual(across.json.plans['03'].scenes, [
      'Forty shillings against thirty',
      'The press behind the sluice',
    ]);
    assert.deepEqual(across.json.plans['02'].scenes, ['Corviston’s brass scales']);

    const ch2Plan = path.join(archiveDir, 'manuscripts', msId, 'plans', across.json.plans['02'].file);
    assert.ok(fs.existsSync(ch2Plan));
    assert.ok(fs.readFileSync(ch2Plan, 'utf8').includes('- Corviston’s brass scales'));
  });

  await check('emptying a plan moves its file to .trash instead of deleting it', async () => {
    const cleared = await api('PUT', `/api/manuscripts/${msId}/plans/2`, {
      status: '',
      plan: '',
      scenes: [],
      lines: [],
      questions: [],
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.plan.file, null);

    const listed = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.equal(listed.json.plans['02'], undefined);

    const trashDir = path.join(archiveDir, '.trash');
    const trashed = fs.readdirSync(trashDir).filter((f) => f.includes('02-white-ground.md'));
    assert.ok(trashed.length >= 1, 'cleared plan file should be moved to .trash');
  });

  await check('rejects invalid status, bad scene index, and unknown manuscript', async () => {
    const badStatus = await api('PUT', `/api/manuscripts/${msId}/plans/3`, { status: 'finished' });
    assert.equal(badStatus.status, 400);

    const badIndex = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
      fromN: 3, index: 99, toN: 2,
    });
    assert.equal(badIndex.status, 400);

    const missing = await api('GET', '/api/manuscripts/ms-does-not-exist/plans');
    assert.equal(missing.status, 404);
  });
} finally {
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
