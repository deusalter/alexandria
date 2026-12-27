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
} finally {
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
