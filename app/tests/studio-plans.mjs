#!/usr/bin/env node
// Chapter plans as plain readable Markdown files beside the draft:
// parse/format round-trips, atomic writes, rollback on fault, trash on clear,
// conflict checks, handwritten front-matter/section preservation, and scene moves.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';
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

  await check('plan text with Markdown headings (including ## Scenes, ## Constructor, and ---) round-trips cleanly', async () => {
    const cases = [
      {
        label: 'arbitrary ## heading in plan',
        plan: 'First\n\n## Motivation\nFind the letter.',
        scenes: ['Arrival'],
      },
      {
        label: '## Scenes heading inside plan prose',
        plan: 'First\n\n## Scenes\nWait for dawn.\n\n## Open\nKeep the door shut.',
        scenes: ['Arrival', 'Departure'],
      },
      {
        label: 'leading --- divider with no front matter',
        plan: '---\nNot front matter\n---',
        scenes: [],
      },
      {
        label: '## Constructor prototype key',
        plan: 'Opening note.\n\n## Constructor\nWorks safely.',
        scenes: ['Scene one'],
      },
      {
        label: '## Scenes with nonbreaking space',
        plan: 'First\n\n## Scenes\u00a0\nFind the letter.',
        scenes: ['Arrival'],
      },
    ];
    for (const c of cases) {
      const md = formatPlan({ plan: c.plan, scenes: c.scenes });
      const parsed = parsePlan(md);
      assert.equal(parsed.plan, c.plan, c.label + ' plan');
      assert.deepEqual(parsed.scenes, c.scenes, c.label + ' scenes');
    }

    // Handwritten ## Constructor after ## Scenes also never throws and stays preserved
    const protoRaw = '## Scenes\n- First\n\n## Constructor\nHandwritten note.\n';
    const protoParsed = parsePlan(protoRaw);
    assert.deepEqual(protoParsed.scenes, ['First']);
    assert.equal(formatPlan(protoParsed), protoRaw);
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
      plan: 'Ines compares the 1889 ledger with the duplicate.\n\n## Motivation\nFind the letter.',
      scenes: ['The press behind the sluice', 'Forty shillings against thirty', 'Corviston’s brass scales'],
      lines: ['It was in her own hand.'],
      questions: ['Does Hale already know?'],
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.n, 3);
    assert.equal(saved.json.plan.status, 'planned');
    assert.equal(saved.json.plan.scenes.length, 3);
    assert.equal(
      saved.json.plan.plan,
      'Ines compares the 1889 ledger with the duplicate.\n\n## Motivation\nFind the letter.'
    );
    assert.ok(saved.json.plan.words > 15);
    rev3 = saved.json.plan.rev;

    // Plain file exists under manuscripts/<msId>/plans/ and is readable Markdown
    const planFile = path.join(archiveDir, 'manuscripts', msId, 'plans', saved.json.plan.file);
    assert.ok(fs.existsSync(planFile), 'plan file should exist on disk');
    const disk = fs.readFileSync(planFile, 'utf8');
    assert.ok(disk.includes('status: planned'));
    assert.ok(disk.includes('## Motivation\nFind the letter.'));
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
    assert.equal(
      listed.json.plans['03'].plan,
      'Ines compares the 1889 ledger with the duplicate.\n\n## Motivation\nFind the letter.'
    );
  });

  await check('PUT and GET round-trip ## Scenes inside plan prose without shifting scenes', async () => {
    const saved = await api('PUT', `/api/manuscripts/${msId}/plans/1`, {
      plan: 'First\n\n## Scenes\nWait for dawn.',
      scenes: ['Arrival'],
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.plan.plan, 'First\n\n## Scenes\nWait for dawn.');
    assert.deepEqual(saved.json.plan.scenes, ['Arrival']);

    const listed = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.equal(listed.json.plans['01'].plan, 'First\n\n## Scenes\nWait for dawn.');
    assert.deepEqual(listed.json.plans['01'].scenes, ['Arrival']);

    // Clear ch 1 plan so subsequent tests start clean
    await api('PUT', `/api/manuscripts/${msId}/plans/1`, { plan: '', scenes: [] });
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

    // Saving with current rev and keepBefore copies the replaced version to .trash/ first
    const trashDir = path.join(archiveDir, '.trash');
    const trashBefore = fs.existsSync(trashDir) ? new Set(fs.readdirSync(trashDir)) : new Set();
    const rejectedKeep = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      expectedRev: rev3,
      keepBefore: true,
      plan: 'Stale overwrite rejected.',
    });
    assert.equal(rejectedKeep.status, 409);
    const trashAfterReject = fs.existsSync(trashDir) ? fs.readdirSync(trashDir).filter((f) => !trashBefore.has(f)) : [];
    assert.deepEqual(trashAfterReject, [], 'rejected keepBefore save leaves no stray trash copy');

    const okSave = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      expectedRev: conflict.json.currentRev,
      keepBefore: true,
      plan: 'Updated plan text.',
    });
    assert.equal(okSave.status, 200);
    rev3 = okSave.json.plan.rev;
    const disk = fs.readFileSync(planPath, 'utf8');
    assert.ok(disk.includes('Updated plan text.'));
    assert.ok(disk.includes('## Notes\nWritten outside the app.'));
    const addedTrash = fs.readdirSync(trashDir).filter((f) => !trashBefore.has(f));
    assert.equal(addedTrash.length, 1, 'keepBefore copies the replaced plan into .trash/');
    const keptBefore = fs.readFileSync(path.join(trashDir, addedTrash[0]), 'utf8');
    assert.ok(keptBefore.includes('Ines compares the 1889 ledger') && keptBefore.includes('Written outside the app.'), 'trash copy holds the full version from before');
  });

  await check('unrelated edits and moves preserve handwritten unrecognized status lines', async () => {
    const planPath = path.join(archiveDir, 'manuscripts', msId, 'plans', '03-the-tally.md');
    const customRaw = [
      '---',
      'status: waiting for a new ending',
      '---',
      '',
      'Updated plan text.',
      '',
      '## Scenes',
      '- Scene A',
      '- Scene B',
      '',
    ].join('\n');
    fs.writeFileSync(planPath, customRaw, 'utf8');

    const before = await api('GET', `/api/manuscripts/${msId}/plans`);
    const moved = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
      fromN: 3,
      index: 0,
      toN: 3,
      toIndex: 1,
      expectedFromRev: before.json.plans['03'].rev,
    });
    assert.equal(moved.status, 200);
    assert.deepEqual(moved.json.plans['03'].scenes, ['Scene B', 'Scene A']);
    assert.ok(
      fs.readFileSync(planPath, 'utf8').includes('status: waiting for a new ending'),
      'unrecognized front-matter status must be preserved across scene reorder'
    );

    // Unrelated PUT without status also preserves it
    const edited = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      expectedRev: moved.json.plans['03'].rev,
      plan: 'Still waiting.',
    });
    assert.equal(edited.status, 200);
    assert.ok(
      fs.readFileSync(planPath, 'utf8').includes('status: waiting for a new ending'),
      'unrecognized front-matter status must be preserved across unrelated PUT'
    );

    // Restore known status and 3 scenes for following tests
    const restored = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      status: 'planned',
      plan: 'Updated plan text.',
      scenes: ['The press behind the sluice', 'Forty shillings against thirty', 'Corviston’s brass scales'],
    });
    assert.equal(restored.status, 200);
    rev3 = restored.json.plan.rev;
  });

  await check('reordering scenes and status updates preserve nested handwritten YAML metadata', async () => {
    const planPath = path.join(archiveDir, 'manuscripts', msId, 'plans', '03-the-tally.md');
    const nestedRaw = [
      '---',
      'character:',
      '  status: planned',
      'note: |',
      '  first',
      '',
      '  last',
      'status: thought',
      '---',
      '',
      '## Scenes',
      '- A',
      '- B',
      '',
    ].join('\n');
    fs.writeFileSync(planPath, nestedRaw, 'utf8');

    const before = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.equal(before.json.plans['03'].status, 'thought');

    const reordered = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
      fromN: 3, index: 0, toN: 3, toIndex: 1, expectedFromRev: before.json.plans['03'].rev,
    });
    assert.equal(reordered.status, 200);
    assert.equal(reordered.json.plans['03'].status, 'thought');
    const afterReorder = fs.readFileSync(planPath, 'utf8');
    assert.ok(
      afterReorder.includes('character:\n  status: planned\nnote: |\n  first\n\n  last\nstatus: thought'),
      afterReorder
    );

    const updated = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      expectedRev: reordered.json.plans['03'].rev,
      status: 'revised',
    });
    assert.equal(updated.status, 200);
    const afterStatus = fs.readFileSync(planPath, 'utf8');
    assert.ok(
      afterStatus.includes('character:\n  status: planned\nnote: |\n  first\n\n  last\nstatus: revised'),
      afterStatus
    );

    // Restore original 3 scenes
    const reset = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      status: 'planned',
      plan: 'Updated plan text.',
      scenes: ['The press behind the sluice', 'Forty shillings against thirty', 'Corviston’s brass scales'],
    });
    assert.equal(reset.status, 200);
    rev3 = reset.json.plan.rev;
  });

  await check('move-scene checks expectedFromRev and expectedToRev and rejects stale indexes', async () => {
    const planPath = path.join(archiveDir, 'manuscripts', msId, 'plans', '03-the-tally.md');
    const before = await api('GET', `/api/manuscripts/${msId}/plans`);
    const staleRev = before.json.plans['03'].rev;

    // External editor inserts scene X at index 0
    const disk = fs.readFileSync(planPath, 'utf8');
    fs.writeFileSync(disk ? planPath : planPath, disk.replace('## Scenes\n', '## Scenes\n- Inserted outside\n'), 'utf8');

    const staleMove = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
      fromN: 3,
      index: 0,
      toN: 2,
      expectedFromRev: staleRev,
    });
    assert.equal(staleMove.status, 409);
    assert.equal(staleMove.json.conflict, true);
    assert.equal(staleMove.json.side, 'from');

    // Confirm nothing moved and Inserted outside stays at index 0
    const after = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.equal(after.json.plans['03'].scenes[0], 'Inserted outside');
    assert.equal(after.json.plans['02'], undefined);

    // Restore original 3 scenes
    const reset = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      scenes: ['The press behind the sluice', 'Forty shillings against thirty', 'Corviston’s brass scales'],
    });
    assert.equal(reset.status, 200);
    rev3 = reset.json.plan.rev;
  });

  await check('move-scene reorders within a chapter and moves a scene across chapters atomically', async () => {
    // Reorder within chapter 3
    const same = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
      fromN: 3, index: 0, toN: 3, toIndex: 2, expectedFromRev: rev3,
    });
    assert.equal(same.status, 200);
    assert.deepEqual(same.json.plans['03'].scenes, [
      'Forty shillings against thirty',
      'Corviston’s brass scales',
      'The press behind the sluice',
    ]);

    // Move scene from chapter 3 to chapter 2 (which has no plan file yet)
    const across = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
      fromN: 3, index: 1, toN: 2, toIndex: 0, expectedFromRev: same.json.plans['03'].rev,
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

  await check('failed second write during cross-chapter move rolls back cleanly without losing the scene', async () => {
    // Chapter 3 has [Forty shillings..., The press...]; Chapter 2 has [Corviston's...]
    const before = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.deepEqual(before.json.plans['03'].scenes, [
      'Forty shillings against thirty',
      'The press behind the sluice',
    ]);
    assert.deepEqual(before.json.plans['02'].scenes, ['Corviston’s brass scales']);

    // Fault #1: fail only the 2nd rename (the source write after destination succeeds) -> rolls back destination
    let renameCalls = 0;
    setAtomicFsHooks({
      rename: async (src, dst) => {
        renameCalls++;
        if (renameCalls === 2) {
          const e = new Error('Simulated disk full on second write');
          e.code = 'ENOSPC';
          throw e;
        }
        return fs.promises.rename(src, dst);
      },
    });
    try {
      const failedMove = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
        fromN: 3,
        index: 0,
        toN: 2,
        toIndex: 0,
        expectedFromRev: before.json.plans['03'].rev,
        expectedToRev: before.json.plans['02'].rev,
      });
      assert.equal(failedMove.status, 507);
    } finally {
      resetAtomicFsHooks();
    }

    const afterRollback = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.deepEqual(afterRollback.json.plans['03'].scenes, [
      'Forty shillings against thirty',
      'The press behind the sluice',
    ]);
    assert.deepEqual(afterRollback.json.plans['02'].scenes, ['Corviston’s brass scales']);

    // Fault #2: fail ALL renames after the 1st (so rollback also fails) -> scene is STILL never lost
    renameCalls = 0;
    setAtomicFsHooks({
      rename: async (src, dst) => {
        renameCalls++;
        if (renameCalls >= 2) {
          const e = new Error('Simulated persistent disk full');
          e.code = 'ENOSPC';
          throw e;
        }
        return fs.promises.rename(src, dst);
      },
    });
    try {
      const failedMove2 = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
        fromN: 3,
        index: 0,
        toN: 2,
        toIndex: 0,
      });
      assert.equal(failedMove2.status, 507);
    } finally {
      resetAtomicFsHooks();
    }

    const afterPersistent = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.ok(
      afterPersistent.json.plans['03'].scenes.includes('Forty shillings against thirty'),
      'source still holds scene'
    );
    assert.ok(
      afterPersistent.json.plans['02'].scenes.includes('Forty shillings against thirty'),
      'destination holds scene rather than dropping it'
    );

    // Restore chapter 2 to single scene for subsequent tests
    await api('PUT', `/api/manuscripts/${msId}/plans/2`, { scenes: ['Corviston’s brass scales'] });
  });

  await check('post-rename syncDir failure does not roll back the destination and lose the scene', async () => {
    const before = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.deepEqual(before.json.plans['03'].scenes, [
      'Forty shillings against thirty',
      'The press behind the sluice',
    ]);
    assert.deepEqual(before.json.plans['02'].scenes, ['Corviston’s brass scales']);

    let syncCalls = 0;
    setAtomicFsHooks({
      syncDir: async () => {
        syncCalls++;
        if (syncCalls === 2) {
          const e = new Error('Simulated ENOSPC in syncDir after source rename');
          e.code = 'ENOSPC';
          throw e;
        }
      },
    });
    try {
      const res = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
        fromN: 3,
        index: 0,
        toN: 2,
        toIndex: 0,
        expectedFromRev: before.json.plans['03'].rev,
        expectedToRev: before.json.plans['02'].rev,
      });
      assert.equal(res.status, 507);
    } finally {
      resetAtomicFsHooks();
    }

    // Source rename already succeeded, so destination MUST keep the moved scene rather than rolling back!
    const after = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.deepEqual(after.json.plans['03'].scenes, ['The press behind the sluice']);
    assert.deepEqual(after.json.plans['02'].scenes, [
      'Forty shillings against thirty',
      'Corviston’s brass scales',
    ]);

    // Restore both chapters to [Forty shillings..., The press...] and [Corviston's...]
    await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      scenes: ['Forty shillings against thirty', 'The press behind the sluice'],
    });
    await api('PUT', `/api/manuscripts/${msId}/plans/2`, {
      scenes: ['Corviston’s brass scales'],
    });
  });

  await check('external overwrite of destination mid-move returns 409 and preserves both source scene and external edit', async () => {
    const before = await api('GET', `/api/manuscripts/${msId}/plans`);
    const ch2Path = path.join(archiveDir, 'manuscripts', msId, 'plans', before.json.plans['02'].file);
    let writeAllCalls = 0;
    setAtomicFsHooks({
      writeAll: async (fh, buf) => {
        writeAllCalls++;
        let offset = 0;
        while (offset < buf.length) {
          const { bytesWritten } = await fh.write(buf, offset, buf.length - offset, null);
          offset += bytesWritten;
        }
        // During the second writeAll (source temp file), an external editor overwrites destination
        if (writeAllCalls === 2) {
          fs.writeFileSync(ch2Path, '## Scenes\n- Corviston’s brass scales\n- External scene D\n', 'utf8');
        }
      },
    });
    try {
      const raced = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
        fromN: 3,
        index: 0,
        toN: 2,
        toIndex: 1,
        expectedFromRev: before.json.plans['03'].rev,
        expectedToRev: before.json.plans['02'].rev,
      });
      assert.equal(raced.status, 409);
      assert.equal(raced.json.conflict, true);
      assert.equal(raced.json.side, 'to');
    } finally {
      resetAtomicFsHooks();
    }

    const after = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.deepEqual(after.json.plans['03'].scenes, [
      'Forty shillings against thirty',
      'The press behind the sluice',
    ]);
    assert.deepEqual(after.json.plans['02'].scenes, [
      'Corviston’s brass scales',
      'External scene D',
    ]);

    // Restore chapter 2
    await api('PUT', `/api/manuscripts/${msId}/plans/2`, {
      scenes: ['Corviston’s brass scales'],
    });
  });

  await check('external edit to source mid-move returns 409 with side "from", keeps external scene D, and rolls back destination', async () => {
    const before = await api('GET', `/api/manuscripts/${msId}/plans`);
    const ch3Path = path.join(archiveDir, 'manuscripts', msId, 'plans', before.json.plans['03'].file);
    let writeAllCalls = 0;
    setAtomicFsHooks({
      writeAll: async (fh, buf) => {
        writeAllCalls++;
        let offset = 0;
        while (offset < buf.length) {
          const { bytesWritten } = await fh.write(buf, offset, buf.length - offset, null);
          offset += bytesWritten;
        }
        // Right before source lastLook/renameSync, an external editor adds scene D to the source
        if (writeAllCalls === 2) {
          fs.appendFileSync(ch3Path, '- External scene D\n', 'utf8');
        }
      },
    });
    try {
      const raced = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
        fromN: 3,
        index: 0,
        toN: 2,
        toIndex: 1,
        expectedFromRev: before.json.plans['03'].rev,
        expectedToRev: before.json.plans['02'].rev,
      });
      assert.equal(raced.status, 409);
      assert.equal(raced.json.conflict, true);
      assert.equal(raced.json.side, 'from');
    } finally {
      resetAtomicFsHooks();
    }

    const after = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.deepEqual(after.json.plans['03'].scenes, [
      'Forty shillings against thirty',
      'The press behind the sluice',
      'External scene D',
    ]);
    assert.deepEqual(after.json.plans['02'].scenes, ['Corviston’s brass scales']);

    // Restore chapter 3 to its 2 scenes
    await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
      scenes: ['Forty shillings against thirty', 'The press behind the sluice'],
    });
  });

  await check('clearing a plan rechecks on trash retry so a concurrent edit during EBUSY retry is not trashed', async () => {
    const before = await api('GET', `/api/manuscripts/${msId}/plans`);
    const ch2Path = path.join(archiveDir, 'manuscripts', msId, 'plans', before.json.plans['02'].file);
    let renameCalls = 0;
    setAtomicFsHooks({
      rename: async (src, dst) => {
        renameCalls++;
        if (renameCalls === 1) {
          const e = new Error('Locked briefly');
          e.code = 'EBUSY';
          throw e;
        }
        return fs.promises.rename(src, dst);
      },
      sleep: async () => {
        fs.appendFileSync(ch2Path, '\n## Added\nSaved during retry.\n', 'utf8');
      },
    });
    try {
      const raced = await api('PUT', `/api/manuscripts/${msId}/plans/2`, {
        status: '',
        plan: '',
        scenes: [],
        lines: [],
        questions: [],
      });
      assert.equal(raced.status, 409);
      assert.equal(raced.json.conflict, true);
    } finally {
      resetAtomicFsHooks();
    }

    assert.ok(fs.existsSync(ch2Path), 'plan file edited during retry must not be trashed');
    assert.ok(fs.readFileSync(ch2Path, 'utf8').includes('Saved during retry.'));

    // Restore chapter 2 cleanly before the trash check below
    fs.writeFileSync(ch2Path, '## Scenes\n- Corviston’s brass scales\n', 'utf8');
  });

  await check('beforeRename detects an external disk edit racing during write without overwriting it', async () => {
    const planPath = path.join(archiveDir, 'manuscripts', msId, 'plans', '03-the-tally.md');
    let injected = false;
    setAtomicFsHooks({
      writeAll: async (fh, buf) => {
        let offset = 0;
        while (offset < buf.length) {
          const { bytesWritten } = await fh.write(buf, offset, buf.length - offset, null);
          offset += bytesWritten;
        }
        if (!injected) {
          injected = true;
          fs.appendFileSync(planPath, '\n## Concurrent\nAdded mid-save.\n', 'utf8');
        }
      },
    });
    try {
      const raced = await api('PUT', `/api/manuscripts/${msId}/plans/3`, {
        plan: 'Should hit mid-save conflict.',
      });
      assert.equal(raced.status, 409);
      assert.equal(raced.json.conflict, true);
    } finally {
      resetAtomicFsHooks();
    }
    assert.ok(fs.readFileSync(planPath, 'utf8').includes('## Concurrent\nAdded mid-save.'));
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

  await check('listPlans and movePlanScene pick the same file with numeric order and enforce the 200-scene cap', async () => {
    const dir = path.join(archiveDir, 'manuscripts', msId, 'plans');
    fs.writeFileSync(path.join(dir, '01-2.md'), '## Scenes\n- From 01-2\n', 'utf8');
    fs.writeFileSync(path.join(dir, '01-10.md'), '## Scenes\n- From 01-10\n', 'utf8');
    const listed = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.equal(listed.json.plans['01'].file, '01-2.md');
    assert.deepEqual(listed.json.plans['01'].scenes, ['From 01-2']);

    // Fill chapter 2 to 200 scenes and confirm moving a 201st into it is rejected without modifying chapter 1
    const full200 = Array.from({ length: 200 }, (_, i) => `Scene ${i + 1}`);
    const filled = await api('PUT', `/api/manuscripts/${msId}/plans/2`, { scenes: full200 });
    assert.equal(filled.status, 200);

    const overflow = await api('POST', `/api/manuscripts/${msId}/plans/move-scene`, {
      fromN: 1, index: 0, toN: 2,
    });
    assert.equal(overflow.status, 400);
    const after = await api('GET', `/api/manuscripts/${msId}/plans`);
    assert.deepEqual(after.json.plans['01'].scenes, ['From 01-2']);
    assert.equal(after.json.plans['02'].scenes.length, 200);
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
  resetAtomicFsHooks();
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
