#!/usr/bin/env node
// Studio Projects API: belongs.json grouping (single binding), project work ordering,
// last-page excerpt extraction, stages (active/resting/finished), and extended work kinds.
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-projects-'));
const archiveDir = path.join(root, 'archive');
await ensureArchiveLayout(archiveDir);
const srv = await startServer({ archiveDir, port: 0 });
const base = `http://${srv.host}:${srv.port}`;
const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
const api = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

async function seedWork({ title, kind = 'novel', folder = null, stage = 'active', chapters = [], plans = {} }) {
  const { status, json } = await api('POST', '/api/manuscripts', { title, kind });
  assert.equal(status, 201, `create ${title}: ${JSON.stringify(json)}`);
  const id = json.manuscript.id;
  const d0 = (await api('GET', `/api/manuscripts/${id}/draft`)).json;
  const baseRevs = Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev]));
  await api('PUT', `/api/manuscripts/${id}/draft`, {
    base: baseRevs, orderRev: d0.orderRev,
    order: chapters.map((c, i) => ({ n: i + 1, title: c.title || '' })),
    texts: Object.fromEntries(chapters.map((c, i) => [String(i + 1).padStart(2, '0'), c.text || ''])),
  });
  for (const [n, p] of Object.entries(plans)) await api('PUT', `/api/manuscripts/${id}/plans/${n}`, p);
  if (folder) await api('PUT', `/api/manuscripts/${id}/belongs`, { folders: [folder], showFirst: false });
  if (stage !== 'active') assert.equal((await api('PATCH', `/api/manuscripts/${id}`, { stage })).status, 200);
  return id;
}

try {
  await check('groups works sharing belongs.json, preserves project work order, counts shared notes once, and separates stages', async () => {
    for (const [folder, title, content] of [
      ['The Salt Assize/Characters', 'Ines', '# Ines\n\nDeputy assessor.'],
      ['The Salt Assize/Characters', 'Hale', '# Hale\n\nSenior clerk.'],
      ['Essays', 'Reading', '# Reading\n\nMargin notes.'],
    ]) assert.equal((await api('POST', '/api/notes/file', { folder, title, content })).status, 201);

    const filmId = await seedWork({ title: 'The Salt Assize (Film)', kind: 'screenplay', folder: 'The Salt Assize', chapters: [{ title: 'Act I', text: 'EXT. QUAY. Ines watches the tide rise beside Hale.' }] });
    const vol2Id = await seedWork({ title: 'Volume II · Spring Tide', kind: 'novel', folder: 'The Salt Assize', chapters: [{ title: 'The Melt', text: '' }], plans: { 1: { status: 'planned', plan: 'Ines returns after the flood.' } } });
    const vol1Id = await seedWork({ title: 'Volume I · Low Water', kind: 'novel', folder: 'The Salt Assize', chapters: [{ title: 'White Ground', text: 'First paragraph.\n\nInes and Hale stood at the low-water stake.' }, { title: 'The Tally', text: '' }], plans: { 2: { status: 'planned', plan: 'Ines opens the locked press.' } } });
    const essayId = await seedWork({ title: 'Against Frictionless Reading', kind: 'essay', folder: 'Essays', chapters: [{ title: 'Memory as Geography', text: 'Opening thought.\n\nSo the notebooks that lasted were rooms you could walk back into.' }] });
    const paperId = await seedWork({ title: 'Fenland Law', kind: 'paper', stage: 'resting', chapters: [{ title: 'Intro', text: 'Commissioners held court twice yearly.' }] });
    const doneId = await seedWork({ title: 'Glassmaker Ledger', kind: 'book', stage: 'finished', chapters: [{ title: 'One', text: 'A finished manuscript.' }] });

    assert.equal((await api('PATCH', `/api/manuscripts/${paperId}`, { stage: 'unknown' })).status, 400);
    const { status, json } = await api('GET', '/api/studio/projects');
    assert.equal(status, 200);
    assert.equal(json.totalWorks, 6);
    assert.equal(json.projects.length, 4);
    assert.deepEqual(json.projects.map((p) => p.stage), ['active', 'active', 'resting', 'finished']);

    const salt = json.projects.find((p) => p.folder === 'The Salt Assize');
    assert.ok(salt);
    assert.equal(salt.noteCount, 2, 'shared notes counted once per project');
    assert.deepEqual(salt.works.map((w) => w.id), [vol1Id, vol2Id, filmId]);
    assert.equal(salt.works[0].gatherings[0].form, 'draft');
    assert.equal(salt.works[0].gatherings[1].form, 'plan');
    assert.ok(salt.works[0].strands.some((s) => s.name === 'Ines'));

    const essay = json.projects.find((p) => p.id === essayId);
    assert.ok(essay.leadWork.lastPage.join(' ').includes('rooms you could walk back into'));
    assert.equal(json.projects.find((p) => p.id === doneId).stage, 'finished');
  });
} finally {
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
