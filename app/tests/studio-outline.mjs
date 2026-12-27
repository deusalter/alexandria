#!/usr/bin/env node
// Lay out the book from an outline note: detection, closed-note exclusion, certainty matching,
// live-read one truth, write-back to exact heading, drift handling, persistent Step back across
// restarts sparing written chapters, and < 200 ms performance on a 20,000-word / 60-chapter outline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (err) { failed++; console.log(`FAIL ${name} — ${err.message}`); }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-outline-'));
const archiveDir = path.join(root, 'archive');
await ensureArchiveLayout(archiveDir);
let srv = await startServer({ archiveDir, port: 0 });
const makeClient = (s) => {
  const base = `http://${s.host}:${s.port}`;
  const headers = { 'X-Alexandria-Token': s.token, 'Content-Type': 'application/json' };
  return async (method, url, body) => {
    const res = await fetch(base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
};
let api = makeClient(srv);

const OUTLINE_MD = [
  '# Part I · Low Water',
  '',
  '## 1. White Ground',
  'Ines measures the dry salt crust beside the slipway.',
  '',
  '### Beat A',
  'Dawn mist on the quay.',
  '### Beat B',
  'Hale watches from the parapet.',
  '',
  '## 2. The Low-Water Stake',
  'Corviston pared the timber mark half a hand lower.',
  '',
  '### Beat C',
  'Sera lands with the storm lamp.',
  '',
  '## 3. The Locked Press',
  'Ines finds two salt tallies inside the oak press.',
  '',
  '# Part II · The Salt Tax',
  '',
  '## 4. The Salt Tally',
  'Before the commissioners gather at noon, Ines lays both hazel sticks on the table.',
  '',
  '## 5. Rain on the Boards',
  'Squalls wash the chalk lines off the drying pans.',
  '',
  '## 6. What the Lamp Showed',
  'Iron staples hammered below the legal tide mark.',
  '',
].join('\n');

try {
  let msId = '';
  const outlinePath = 'The Salt Assize/Plot/Book Outline.md';
  const secretPath = 'The Salt Assize/Plot/Private/Private Outline.md';

  await check('detects outline notes, excludes closed notes, matches only certain chapters, and leaves drafted chapters untouched', async () => {
    assert.equal((await api('POST', '/api/notes/file', { folder: 'The Salt Assize/Plot', title: 'Book Outline', content: OUTLINE_MD })).status, 201);
    assert.equal((await api('POST', '/api/notes/file', { folder: 'The Salt Assize/Plot/Private', title: 'Private Outline', content: OUTLINE_MD })).status, 201);
    assert.equal((await api('POST', '/api/notes/file', { folder: 'The Salt Assize/Plot', title: 'Short Note', content: '# Just a note\n\nTwo lines of prose.' })).status, 201);
    // Close Private folder to agents
    assert.equal((await api('PUT', '/api/notes/privacy', { folder: 'The Salt Assize/Plot/Private', allowAgents: false })).status, 200);

    const ms = (await api('POST', '/api/manuscripts', { title: 'The Salt Assize', kind: 'novel' })).json.manuscript;
    msId = ms.id;
    const d0 = (await api('GET', `/api/manuscripts/${msId}/draft`)).json;
    await api('PUT', `/api/manuscripts/${msId}/draft`, {
      base: {}, orderRev: d0.orderRev,
      order: [{ n: 1, title: 'White Ground' }, { n: 2, title: 'Different Drafted Title' }],
      texts: { '01': 'Original drafted words in chapter one.', '02': 'Original drafted words in chapter two.' },
    });
    await api('PUT', `/api/manuscripts/${msId}/belongs`, { folders: ['The Salt Assize'], showFirst: false });

    const list = await api('GET', `/api/manuscripts/${msId}/outline/notes`);
    assert.equal(list.status, 200);
    assert.deepEqual(list.json.notes.map((n) => n.path), [outlinePath], 'only open outline-like note offered');

    // Closed note preview is rejected with 403
    const closedPrev = await api('GET', `/api/manuscripts/${msId}/outline/preview?path=${encodeURIComponent(secretPath)}`);
    assert.equal(closedPrev.status, 403);

    // Preview matches ch 1 (exact title) and treats heading 2 as NEW (uncertain vs Different Drafted Title)
    const prev = await api('GET', `/api/manuscripts/${msId}/outline/preview?path=${encodeURIComponent(outlinePath)}`);
    assert.equal(prev.status, 200);
    assert.equal(prev.json.level, 2);
    assert.equal(prev.json.parts.length, 2);
    assert.equal(prev.json.matchedCount, 1);
    assert.equal(prev.json.newCount, 5);
  });

  await check('applies layout without touching note or drafted chapters, reads live without copying, writes back to heading, tracks drift, and steps back across restart sparing written chapters', async () => {
    const noteAbs = path.join(archiveDir, 'memory', 'notes', ...outlinePath.split('/'));
    const beforeNote = fs.readFileSync(noteAbs, 'utf8');

    const applied = await api('POST', `/api/manuscripts/${msId}/outline/apply`, { notePath: outlinePath, level: 2 });
    assert.equal(applied.status, 200);
    assert.equal(applied.json.addedCount, 5);
    assert.equal(fs.readFileSync(noteAbs, 'utf8'), beforeNote, 'laying out never modifies the outline note');

    // Drafted chapters 1 & 2 untouched
    const draft1 = (await api('GET', `/api/manuscripts/${msId}/draft`)).json;
    assert.equal(draft1.manuscript.chapters.length, 7);
    assert.equal(draft1.texts['01'].text, 'Original drafted words in chapter one.');
    assert.equal(draft1.texts['02'].text, 'Original drafted words in chapter two.');
    assert.equal(draft1.manuscript.chapters.find((c) => c.n === 2).title, 'Different Drafted Title');

    // No outline prose copied into plans/ folder
    const plansDir = path.join(archiveDir, 'manuscripts', msId, 'plans');
    assert.equal(fs.existsSync(plansDir), false, 'laying out never copies outline text into plans/*.md');

    // Live read: editing outline note on disk updates GET /plans immediately
    const tallyCh = draft1.manuscript.chapters.find((c) => c.title === 'The Salt Tally');
    assert.ok(tallyCh);
    fs.writeFileSync(noteAbs, beforeNote.replace('both hazel sticks', 'three hazel sticks'), 'utf8');
    const plans1 = (await api('GET', `/api/manuscripts/${msId}/plans`)).json;
    const tallyKey = String(tallyCh.n).padStart(2, '0');
    assert.ok(plans1.plans[tallyKey].plan.includes('three hazel sticks'), 'plan reads live from outline note');
    assert.equal(plans1.plans[tallyKey].source.notePath, outlinePath);

    // Editing linked chapter plan via PUT /plans/:n writes back directly under that heading in the note
    const putRes = await api('PUT', `/api/manuscripts/${msId}/plans/${tallyCh.n}`, {
      plan: 'Ines presents the carved tally stick in open court.',
      expectedRev: plans1.plans[tallyKey].rev,
    });
    assert.equal(putRes.status, 200);
    const updatedDisk = fs.readFileSync(noteAbs, 'utf8');
    assert.ok(updatedDisk.includes('Ines presents the carved tally stick in open court.'), 'PUT writes back to outline note');
    assert.ok(updatedDisk.includes('Iron staples hammered below the legal tide mark.'), 'other outline headings stay untouched');
    assert.equal(fs.existsSync(plansDir), false, 'editing linked plan text still creates no copied plans/*.md file');

    // Drift: add a new heading to the outline note -> GET /plans flags drift.added === 1 -> applyDrift adds it
    fs.writeFileSync(noteAbs, updatedDisk + '\n## 7. High Water\nThe spring tide clears the flats.\n', 'utf8');
    const plansDrift = (await api('GET', `/api/manuscripts/${msId}/plans`)).json;
    assert.equal(plansDrift.outline.drift.added, 1);
    assert.equal(plansDrift.outline.drift.changed, true);
    const drifted = await api('POST', `/api/manuscripts/${msId}/outline/apply`, { applyDrift: true });
    assert.equal(drifted.status, 200);
    assert.equal(drifted.json.addedCount, 1);

    // Write prose into laid-out chapter (The Salt Tally), then RESTART server and run Step back
    const dBefore = (await api('GET', `/api/manuscripts/${msId}/draft`)).json;
    const baseRevs = Object.fromEntries(Object.entries(dBefore.texts).map(([k, v]) => [k, v.rev]));
    await api('PUT', `/api/manuscripts/${msId}/draft`, {
      base: baseRevs, orderRev: dBefore.orderRev,
      order: dBefore.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
      texts: { [tallyKey]: 'Prose written after laying out must survive Step back.' },
    });

    // Restart server to verify Step back persists across restarts
    await srv.close();
    srv = await startServer({ archiveDir, port: 0 });
    api = makeClient(srv);

    const undone = await api('POST', `/api/manuscripts/${msId}/outline/undo`);
    assert.equal(undone.status, 200);
    assert.equal(undone.json.keptWrittenCount, 1, 'written laid-out chapter is left alone');
    assert.equal(undone.json.removedCount, 5, 'still-empty laid-out chapters are removed');
    const dAfter = (await api('GET', `/api/manuscripts/${msId}/draft`)).json;
    assert.equal(dAfter.manuscript.chapters.length, 3, '2 original drafted chapters + 1 newly written chapter survive');
    assert.equal(dAfter.texts[tallyKey].text, 'Prose written after laying out must survive Step back.');
  });

  await check('opens and previews a 20,000-word, 60-chapter outline in under 200 ms', async () => {
    const para = 'Salt crust gathered along the outer timber weir while Ines checked the brass rule and Hale counted the lantern oil jars beside the low-water stake on the quiet flats. ';
    const lines = [];
    for (let p = 1; p <= 4; p++) {
      lines.push(`# Part ${p} · Tide ${p}`, '');
      for (let i = 1; i <= 15; i++) {
        const chNo = (p - 1) * 15 + i;
        lines.push(`## ${chNo}. Lantern Watch ${chNo}`, '', para.repeat(12).trim(), '');
      }
    }
    const bigMd = lines.join('\n');
    const wordCount = bigMd.split(/\s+/).length;
    assert.ok(wordCount >= 19500, `fixture has ~20,000 words (${wordCount})`);
    const bigPath = 'The Salt Assize/Plot/Full Twenty Thousand Outline.md';
    assert.equal((await api('POST', '/api/notes/file', { folder: 'The Salt Assize/Plot', title: 'Full Twenty Thousand Outline', content: bigMd })).status, 201);

    const t0 = performance.now();
    const prev = await api('GET', `/api/manuscripts/${msId}/outline/preview?path=${encodeURIComponent(bigPath)}`);
    const elapsed = performance.now() - t0;
    assert.equal(prev.status, 200);
    assert.equal(prev.json.chapters.length, 60);
    assert.equal(prev.json.parts.length, 4);
    assert.ok(elapsed < 200, `20,000-word / 60-chapter outline preview took ${elapsed.toFixed(1)} ms (limit 200 ms)`);
  });

  await check('preserves unlisted disk drafts, exact duplicate headings, linked drift, unwritten order, scene moves, later work, and closed-note revocation', async () => {
    // 1. Unlisted disk draft (01-dawn.md beside empty manuscript.json) is discovered and never overwritten
    const ms2 = (await api('POST', '/api/manuscripts', { title: 'Harbor Watch', kind: 'novel' })).json.manuscript.id;
    const ms2Dir = path.join(archiveDir, 'manuscripts', ms2);
    const ms2MetaPath = path.join(ms2Dir, 'manuscript.json');
    const ms2Meta = JSON.parse(fs.readFileSync(ms2MetaPath, 'utf8'));
    ms2Meta.chapters = [];
    fs.writeFileSync(ms2MetaPath, JSON.stringify(ms2Meta, null, 2));
    fs.writeFileSync(path.join(ms2Dir, '01-dawn.md'), 'Unlisted opening prose on disk.');
    await api('PUT', `/api/manuscripts/${ms2}/belongs`, { folders: ['Harbor Watch'], showFirst: false });

    const notePath = 'Harbor Watch/Plan.md';
    await api('POST', '/api/notes/file', {
      folder: 'Harbor Watch',
      title: 'Plan',
      content: '## 1. Dawn\nDawn plan.\n\n## 2. Noon\nNoon plan.\n\n## 3. Dusk\nDusk plan.\n',
    });
    const applied = await api('POST', `/api/manuscripts/${ms2}/outline/apply`, { notePath });
    assert.equal(applied.status, 200);
    assert.equal(fs.readFileSync(path.join(ms2Dir, '01-dawn.md'), 'utf8'), 'Unlisted opening prose on disk.');

    // Reordering scenes on a linked chapter works with composite expectedFromRev
    const pBefore = (await api('GET', `/api/manuscripts/${ms2}/plans`)).json.plans['02'];
    const pWithScenes = (await api('PUT', `/api/manuscripts/${ms2}/plans/2`, {
      status: 'planned',
      scenes: ['Scene A', 'Scene B'],
      expectedRev: pBefore.rev,
    })).json.plan;
    const movedScene = await api('POST', `/api/manuscripts/${ms2}/plans/move-scene`, {
      fromN: 2, toN: 2, index: 0, toIndex: 1, expectedFromRev: pWithScenes.rev,
    });
    assert.equal(movedScene.status, 200, 'move-scene accepts composite revision on linked plan');
    assert.deepEqual(movedScene.json.plans['02'].scenes, ['Scene B', 'Scene A']);
    assert.equal(movedScene.json.plans['02'].plan, 'Noon plan.');

    // Swap unwritten chapters Noon and Dusk in the note -> drift reports moved -> applyDrift updates reading order
    const noteAbs = path.join(archiveDir, 'memory/notes', notePath);
    fs.writeFileSync(noteAbs, '## 1. Dawn\nDawn plan.\n\n## 2. Dusk\nDusk plan.\n\n## 3. Noon\nNoon plan.\n', 'utf8');
    const driftSwap = (await api('GET', `/api/manuscripts/${ms2}/plans`)).json.outline.drift;
    assert.ok(driftSwap.moved >= 1 && driftSwap.changed, 'swap of unwritten chapters flags drift.moved');
    assert.equal((await api('POST', `/api/manuscripts/${ms2}/outline/apply`, { applyDrift: true })).status, 200);
    const dSwapped = (await api('GET', `/api/manuscripts/${ms2}/draft`)).json;
    assert.deepEqual(dSwapped.manuscript.chapters.map((c) => c.title), ['Dawn', 'Dusk', 'Noon']);
    assert.equal((await api('GET', `/api/manuscripts/${ms2}/plans`)).json.outline.drift.moved, 0, 'drift clears after reorder');

    // Removing a chapter with a local scene and adding a new heading does not leak the old scene onto the new chapter
    fs.writeFileSync(noteAbs, '## 1. Dawn\nDawn plan.\n\n## 2. Dusk\nDusk plan.\n', 'utf8');
    assert.equal((await api('POST', `/api/manuscripts/${ms2}/outline/apply`, { applyDrift: true })).status, 200, 'drift allows dropping below 3 headings');
    fs.writeFileSync(noteAbs, '## 1. Dawn\nDawn plan.\n\n## 2. Dusk\nDusk plan.\n\n## 3. Midnight\nMidnight plan.\n', 'utf8');
    assert.equal((await api('POST', `/api/manuscripts/${ms2}/outline/apply`, { applyDrift: true })).status, 200);
    const pAfterReadd = (await api('GET', `/api/manuscripts/${ms2}/plans`)).json.plans;
    const midnightCh = (await api('GET', `/api/manuscripts/${ms2}/draft`)).json.manuscript.chapters.find((c) => c.title === 'Midnight');
    assert.ok(midnightCh && midnightCh.n > 3, 'retired chapter number is never reused');
    assert.deepEqual(pAfterReadd[String(midnightCh.n).padStart(2, '0')].scenes, [], 'new chapter does not inherit old scenes');

    // Closing the outline folder after layout revokes live reads and note writes
    await api('PUT', '/api/notes/privacy', { folder: 'Harbor Watch', allowAgents: false });
    const closedPlans = (await api('GET', `/api/manuscripts/${ms2}/plans`)).json;
    assert.equal(closedPlans.outline.closed, true);
    assert.equal(closedPlans.plans['01']?.plan || '', '', 'closed folder stops live outline overlay');
    await api('PUT', '/api/notes/privacy', { folder: 'Harbor Watch', allowAgents: true });

    // Later-created part and chapter survive Step back intact
    const dCur = (await api('GET', `/api/manuscripts/${ms2}/draft`)).json;
    const baseRevs = Object.fromEntries(Object.entries(dCur.texts).map(([k, v]) => [k, v.rev]));
    const newChN = (dCur.manuscript.nextN || 10);
    await api('PUT', `/api/manuscripts/${ms2}/draft`, {
      base: baseRevs,
      orderRev: dCur.orderRev,
      order: [
        ...dCur.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })),
        { part: 9, title: 'Later Part' },
        { n: newChN, title: 'Later Chapter' },
      ],
      texts: { [String(newChN).padStart(2, '0')]: 'Written after layout.' },
    });
    const undoRes = await api('POST', `/api/manuscripts/${ms2}/outline/undo`);
    assert.equal(undoRes.status, 200);
    const dPostUndo = (await api('GET', `/api/manuscripts/${ms2}/draft`)).json;
    const laterCh = dPostUndo.manuscript.chapters.find((c) => c.title === 'Later Chapter');
    assert.ok(laterCh && laterCh.part === 9, 'later-added chapter keeps its part after Step back');
    assert.ok((dPostUndo.manuscript.parts || []).some((p) => p.n === 9), 'later-added part survives Step back');

    // Duplicate headings: removing second occurrence never lets chapter 3 overwrite chapter 1
    const dupPath = 'Harbor Watch/Dup.md';
    await api('POST', '/api/notes/file', {
      folder: 'Harbor Watch',
      title: 'Dup',
      content: '## Chapter 1\nFirst body.\n\n## Chapter 2\nSecond body.\n\n## Chapter 1\nThird body.\n\n## Chapter 3\nFourth body.\n',
    });
    const ms3 = (await api('POST', '/api/manuscripts', { title: 'Dup Book', kind: 'novel' })).json.manuscript.id;
    await api('PUT', `/api/manuscripts/${ms3}/belongs`, { folders: ['Harbor Watch'], showFirst: false });
    const dupApplied = await api('POST', `/api/manuscripts/${ms3}/outline/apply`, { notePath: dupPath });
    assert.equal(dupApplied.status, 200);
    const dupDraft = (await api('GET', `/api/manuscripts/${ms3}/draft`)).json;
    const dupOnes = dupDraft.manuscript.chapters.filter((c) => c.title === 'Chapter 1');
    const chFirst = dupOnes[0];
    const chDupSecond = dupOnes[1];
    assert.ok(chFirst && chDupSecond);
    const dupAbs = path.join(archiveDir, 'memory/notes', dupPath);
    fs.writeFileSync(dupAbs, '## Chapter 1\nFirst body.\n\n## Chapter 2\nSecond body.\n\n## Chapter 3\nFourth body.\n', 'utf8');
    const dupPlans = (await api('GET', `/api/manuscripts/${ms3}/plans`)).json;
    assert.equal(dupPlans.plans[String(chDupSecond.n).padStart(2, '0')]?.plan || '', '', 'missing second occurrence does not fall back to first');
    await api('PUT', `/api/manuscripts/${ms3}/plans/${chDupSecond.n}`, { plan: 'Edited missing duplicate.' });
    assert.ok(fs.readFileSync(dupAbs, 'utf8').includes('First body.'), 'saving removed duplicate never overwrites first occurrence');

    // 12-chapter layout has zero false moved drift, and numeric Chapter 1 preserves its link on drift
    const twelvePath = 'Harbor Watch/Twelve.md';
    const twelveMd = Array.from({ length: 12 }, (_, i) => `## Chapter ${i + 1}\nPlan ${i + 1}.`).join('\n\n') + '\n';
    await api('POST', '/api/notes/file', { folder: 'Harbor Watch', title: 'Twelve', content: twelveMd });
    const ms4 = (await api('POST', '/api/manuscripts', { title: 'Twelve Book', kind: 'novel' })).json.manuscript.id;
    await api('PUT', `/api/manuscripts/${ms4}/belongs`, { folders: ['Harbor Watch'], showFirst: false });
    const firstTwelve = await api('POST', `/api/manuscripts/${ms4}/outline/apply`, { notePath: twelvePath });
    assert.equal(firstTwelve.status, 200);
    assert.equal((await api('GET', `/api/manuscripts/${ms4}/plans`)).json.outline.drift.moved, 0, '12-chapter layout has zero false move drift');
    // Apply twice and step back once -> still removes all laid-out empty chapters
    assert.equal((await api('POST', `/api/manuscripts/${ms4}/outline/apply`, { notePath: twelvePath })).status, 200);
    const twelveUndo = await api('POST', `/api/manuscripts/${ms4}/outline/undo`);
    assert.equal(twelveUndo.status, 200);
    assert.equal(twelveUndo.json.removedCount, firstTwelve.json.addedCount, 'applying twice preserves undo record');
  });

  await check('guards shifted duplicates, unclosed code fences, linked H2 drift with H3 scenes, pre-existing chapter order, and later part moves', async () => {
    // 1. Deleting FIRST duplicate heading makes duplicate links ambiguous so ch 1 cannot overwrite surviving ch 3
    const msA = (await api('POST', '/api/manuscripts', { title: 'Shift Dup', kind: 'novel' })).json.manuscript.id;
    await api('PUT', `/api/manuscripts/${msA}/belongs`, { folders: ['Harbor Watch'], showFirst: false });
    const shiftPath = 'Harbor Watch/ShiftDup.md';
    await api('POST', '/api/notes/file', {
      folder: 'Harbor Watch', title: 'ShiftDup',
      content: '## Chapter 1\nFirst body.\n\n## Chapter 2\nSecond body.\n\n## Chapter 1\nSurviving third body.\n\n## Chapter 3\nFourth body.\n',
    });
    assert.equal((await api('POST', `/api/manuscripts/${msA}/outline/apply`, { notePath: shiftPath })).status, 200);
    const dA = (await api('GET', `/api/manuscripts/${msA}/draft`)).json;
    const ch1First = dA.manuscript.chapters.filter((c) => c.title === 'Chapter 1')[0];
    const shiftAbs = path.join(archiveDir, 'memory/notes', shiftPath);
    fs.writeFileSync(shiftAbs, '## Chapter 2\nSecond body.\n\n## Chapter 1\nSurviving third body.\n\n## Chapter 3\nFourth body.\n', 'utf8');
    const shiftPlans = (await api('GET', `/api/manuscripts/${msA}/plans`)).json;
    assert.equal(shiftPlans.plans[String(ch1First.n).padStart(2, '0')]?.plan || '', '', 'shifted duplicate link does not read surviving duplicate');
    await api('PUT', `/api/manuscripts/${msA}/plans/${ch1First.n}`, { plan: 'Attempted overwrite.' });
    assert.ok(fs.readFileSync(shiftAbs, 'utf8').includes('Surviving third body.'), 'shifted duplicate save never overwrites surviving duplicate');

    // 2. Unclosed code fence in plan save is refused (400) so later sections cannot be swallowed
    const msB = (await api('POST', '/api/manuscripts', { title: 'Fence Guard', kind: 'novel' })).json.manuscript.id;
    await api('PUT', `/api/manuscripts/${msB}/belongs`, { folders: ['Harbor Watch'], showFirst: false });
    const fencePath = 'Harbor Watch/Fence.md';
    await api('POST', '/api/notes/file', {
      folder: 'Harbor Watch', title: 'Fence',
      content: '## 1. Dawn\nDawn plan.\n### Scene 1\nS1.\n### Scene 2\nS2.\n### Scene 3\nS3.\n\n## 2. Noon\nNoon plan.\n\n## 3. Dusk\nDusk plan.\n',
    });
    assert.equal((await api('POST', `/api/manuscripts/${msB}/outline/apply`, { notePath: fencePath, level: 2 })).status, 200);
    const dB = (await api('GET', `/api/manuscripts/${msB}/draft`)).json;
    const dawnCh = dB.manuscript.chapters.find((c) => c.title === 'Dawn');
    const pDawn = (await api('GET', `/api/manuscripts/${msB}/plans`)).json.plans[String(dawnCh.n).padStart(2, '0')];
    const badFence = await api('PUT', `/api/manuscripts/${msB}/plans/${dawnCh.n}`, { plan: 'Opening\n~~~', expectedRev: pDawn.rev });
    assert.equal(badFence.status, 400, 'unclosed fence save is rejected before modifying the outline note');
    const fenceAbs = path.join(archiveDir, 'memory/notes', fencePath);
    assert.ok(fs.readFileSync(fenceAbs, 'utf8').includes('## 2. Noon') && fs.readFileSync(fenceAbs, 'utf8').includes('## 3. Dusk'));

    // 3. Removing Noon and Dusk under H2 while H3 scenes remain keeps drift at H2 (never switches to H3 scenes)
    fs.writeFileSync(fenceAbs, '## 1. Dawn\nDawn plan.\n### Scene 1\nS1.\n### Scene 2\nS2.\n### Scene 3\nS3.\n', 'utf8');
    assert.equal((await api('POST', `/api/manuscripts/${msB}/outline/apply`, { applyDrift: true })).status, 200);
    const dBAfter = (await api('GET', `/api/manuscripts/${msB}/draft`)).json;
    assert.ok(dBAfter.manuscript.chapters.some((c) => c.title === 'Dawn'), 'Dawn stays linked at H2');
    assert.ok(!dBAfter.manuscript.chapters.some((c) => c.title.startsWith('Scene')), 'H3 scenes never replace H2 chapters on drift');

    // 4. Pre-existing chapters and their order + local scenes survive drift removal and Step back
    const msC = (await api('POST', '/api/manuscripts', { title: 'Preexisting Order', kind: 'novel' })).json.manuscript.id;
    const dC0 = (await api('GET', `/api/manuscripts/${msC}/draft`)).json;
    await api('PUT', `/api/manuscripts/${msC}/draft`, {
      base: Object.fromEntries(Object.entries(dC0.texts).map(([k, v]) => [k, v.rev])),
      orderRev: dC0.orderRev,
      order: [{ n: 1, title: 'Noon' }, { n: 2, title: 'Dawn' }, { n: 3, title: 'Dusk' }],
      texts: { '01': '', '02': '', '03': '' },
    });
    await api('PUT', `/api/manuscripts/${msC}/plans/1`, { status: 'planned', scenes: ['Preexisting noon scene'] });
    await api('PUT', `/api/manuscripts/${msC}/belongs`, { folders: ['Harbor Watch'], showFirst: false });
    const ordPath = 'Harbor Watch/Ord.md';
    await api('POST', '/api/notes/file', {
      folder: 'Harbor Watch', title: 'Ord',
      content: '# Part I · Tide\n## 1. Dawn\nD.\n## 2. Noon\nN.\n# Part II · Ebb\n## 3. Dusk\nK.\n',
    });
    assert.equal((await api('POST', `/api/manuscripts/${msC}/outline/apply`, { notePath: ordPath })).status, 200);
    // Move Dawn to a later Part 9 manually
    const dC1 = (await api('GET', `/api/manuscripts/${msC}/draft`)).json;
    await api('PUT', `/api/manuscripts/${msC}/draft`, {
      base: Object.fromEntries(Object.entries(dC1.texts).map(([k, v]) => [k, v.rev])),
      orderRev: dC1.orderRev,
      order: [{ part: 9, title: 'My Part' }, { n: 2, title: 'Dawn' }, { part: 1, title: 'Part I · Tide' }, { n: 1, title: 'Noon' }, { part: 2, title: 'Part II · Ebb' }, { n: 3, title: 'Dusk' }],
      texts: {},
    });
    // Remove Noon from the outline note and apply drift -> pre-existing Noon + its scene MUST survive
    fs.writeFileSync(path.join(archiveDir, 'memory/notes', ordPath), '# Part I · Tide\n## 1. Dawn\nD.\n# Part II · Ebb\n## 3. Dusk\nK.\n', 'utf8');
    assert.equal((await api('POST', `/api/manuscripts/${msC}/outline/apply`, { applyDrift: true })).status, 200);
    assert.equal((await api('POST', `/api/manuscripts/${msC}/outline/undo`)).status, 200);
    const dCUndo = (await api('GET', `/api/manuscripts/${msC}/draft`)).json;
    assert.deepEqual(dCUndo.manuscript.chapters.map((c) => c.title), ['Noon', 'Dawn', 'Dusk'], 'Step back restores original chapter order');
    assert.equal(dCUndo.manuscript.chapters.find((c) => c.title === 'Dawn').part, 9, 'user manual part move survives Step back');
    const pNoonUndo = (await api('GET', `/api/manuscripts/${msC}/plans`)).json.plans['01'];
    assert.deepEqual(pNoonUndo.scenes, ['Preexisting noon scene'], 'pre-existing chapter local scenes survive drift and Step back');

    // 5. Reserved ambiguous duplicate headings cannot be claimed by removed chapters via fallback, and drift refuses ambiguous duplicate deletion
    const msD = (await api('POST', '/api/manuscripts', { title: 'Amb Fallback', kind: 'novel' })).json.manuscript.id;
    await api('PUT', `/api/manuscripts/${msD}/belongs`, { folders: ['Harbor Watch'], showFirst: false });
    const ambPath = 'Harbor Watch/AmbFallback.md';
    await api('POST', '/api/notes/file', {
      folder: 'Harbor Watch', title: 'AmbFallback',
      content: '## 1. Dawn\nFirst.\n\n## 2. Noon\nSecond.\n\n## 1. Dawn\nThird.\n\n## 4. Dawn\nFourth.\n',
    });
    assert.equal((await api('POST', `/api/manuscripts/${msD}/outline/apply`, { notePath: ambPath })).status, 200);
    const dD = (await api('GET', `/api/manuscripts/${msD}/draft`)).json;
    const chFirstDawn = dD.manuscript.chapters.filter((c) => c.title === 'Dawn')[0];
    const chFourthDawn = dD.manuscript.chapters.filter((c) => c.title === 'Dawn')[2];
    await api('PUT', `/api/manuscripts/${msD}/plans/${chFirstDawn.n}`, { status: 'planned', scenes: ['Kept scene'] });
    const ambAbs = path.join(archiveDir, 'memory/notes', ambPath);
    fs.writeFileSync(ambAbs, '## 1. Dawn\nFirst.\n\n## 2. Noon\nSecond.\n', 'utf8');
    const ambPlans = (await api('GET', `/api/manuscripts/${msD}/plans`)).json;
    assert.equal(ambPlans.plans[String(chFourthDawn.n).padStart(2, '0')]?.plan || '', '', 'removed chapter does not claim surviving ambiguous duplicate');
    const ambDrift = await api('POST', `/api/manuscripts/${msD}/outline/apply`, { applyDrift: true });
    assert.equal(ambDrift.status, 409, 'drift refuses ambiguous duplicate deletion so local scenes stay safe');
    assert.deepEqual((await api('GET', `/api/manuscripts/${msD}/plans`)).json.plans[String(chFirstDawn.n).padStart(2, '0')].scenes, ['Kept scene']);

    // 6. Step back never undoes a manual reorder of written chapters when layout did not move them
    const msE = (await api('POST', '/api/manuscripts', { title: 'Manual Order', kind: 'novel' })).json.manuscript.id;
    const dE0 = (await api('GET', `/api/manuscripts/${msE}/draft`)).json;
    await api('PUT', `/api/manuscripts/${msE}/draft`, {
      base: Object.fromEntries(Object.entries(dE0.texts).map(([k, v]) => [k, v.rev])),
      orderRev: dE0.orderRev,
      order: [{ n: 1, title: 'Dawn' }, { n: 2, title: 'Noon' }, { n: 3, title: 'Dusk' }],
      texts: { '01': 'Dawn words.', '02': 'Noon words.', '03': 'Dusk words.' },
    });
    await api('PUT', `/api/manuscripts/${msE}/belongs`, { folders: ['Harbor Watch'], showFirst: false });
    const manPath = 'Harbor Watch/ManOrd.md';
    await api('POST', '/api/notes/file', {
      folder: 'Harbor Watch', title: 'ManOrd',
      content: '## 1. Dawn\nD.\n\n## 2. Noon\nN.\n\n## 3. Dusk\nK.\n',
    });
    assert.equal((await api('POST', `/api/manuscripts/${msE}/outline/apply`, { notePath: manPath })).status, 200);
    const dE1 = (await api('GET', `/api/manuscripts/${msE}/draft`)).json;
    await api('PUT', `/api/manuscripts/${msE}/draft`, {
      base: Object.fromEntries(Object.entries(dE1.texts).map(([k, v]) => [k, v.rev])),
      orderRev: dE1.orderRev,
      order: [{ n: 2, title: 'Noon' }, { n: 3, title: 'Dusk' }, { part: 9, title: 'Later' }, { n: 1, title: 'Dawn' }],
      texts: {},
    });
    assert.equal((await api('POST', `/api/manuscripts/${msE}/outline/undo`)).status, 200);
    const dEUndo = (await api('GET', `/api/manuscripts/${msE}/draft`)).json;
    assert.deepEqual(dEUndo.manuscript.chapters.map((c) => c.title), ['Noon', 'Dusk', 'Dawn'], 'manual reorder of written chapters survives Step back');
  });
} finally {
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
