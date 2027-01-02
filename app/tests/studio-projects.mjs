#!/usr/bin/env node
// Studio Projects API: belongs.json grouping (single binding), project work ordering,
// last-page excerpt extraction, stages (active/resting/finished), and extended work kinds.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mock } from 'node:test';
import { openNoteIndex } from '../server/notes/index-db.mjs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { pickRecentWorkChange } from '../server/manuscripts/projects.mjs';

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

  await check('groups across any shared folder order, ignores unrelated dirs, honors saved places, explicit active stage, and long last paragraphs', async () => {
    fs.mkdirSync(path.join(archiveDir, 'manuscripts', 'Extras'), { recursive: true });
    for (const [folder, title] of [['Series', 'Map'], ['Research', 'Tide']]) {
      assert.equal((await api('POST', '/api/notes/file', { folder, title, content: `# ${title}\n\nNote.` })).status, 201);
    }
    const longEnd = 'A'.repeat(900) + '. The true final sentence waits here.';
    const aId = await seedWork({ title: 'Book One', kind: 'novel', chapters: [{ title: 'First', text: 'First chapter ending.' }, { title: 'Second', text: longEnd }] });
    const bId = await seedWork({ title: 'Book Two', kind: 'novel', chapters: [{ title: 'Alpha', text: 'Second book prose.' }] });
    await api('PUT', `/api/manuscripts/${aId}/belongs`, { folders: ['Series', 'Research'], showFirst: false });
    await api('PUT', `/api/manuscripts/${bId}/belongs`, { folders: ['Research', 'Series'], showFirst: false });

    // Force an old lastEdited (>45 days) on both manuscript and chapters with explicit stage: 'active' -> must stay active
    const metaPath = path.join(archiveDir, 'manuscripts', aId, 'manuscript.json');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.lastEdited = '2025-01-01';
    meta.started = '2025-01-01';
    for (const ch of meta.chapters || []) ch.lastEdited = '2025-01-01';
    meta.stage = 'active';
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

    // Query with saved place pointing at ch 1 of aId -> overrides tie on ch 2
    const r1 = await api('GET', `/api/studio/projects?places=${encodeURIComponent(`${aId}:1`)}`);
    assert.equal(r1.status, 200, 'unrelated manuscripts/Extras directory does not fail request');
    const grouped = r1.json.projects.filter((p) => p.works.some((w) => w.id === aId || w.id === bId));
    assert.equal(grouped.length, 1, 'opposite folder orders group into one project');
    assert.equal(grouped[0].noteCount, 2, 'shared notes across both folders counted once');
    const aWork = grouped[0].works.find((w) => w.id === aId);
    assert.equal(aWork.stage, 'active', 'explicit stage: active overrides 45-day resting fallback on individual work');
    assert.equal(aWork.stoppedN, 1);
    assert.ok(aWork.lastPage.join(' ').includes('First chapter ending.'));

    // Without saved place, ch 2 >800-char paragraph keeps its true final sentence
    const r2 = await api('GET', '/api/studio/projects');
    const aWork2 = r2.json.projects.flatMap((p) => p.works).find((w) => w.id === aId);
    assert.ok(aWork2.lastPage.join(' ').includes('true final sentence waits here.'));
  });

  await check('opening the project list and past questions needs no full note cards', async () => {
    const id = await seedWork({ title: 'Islands', chapters: [{ title: 'Spring', text: 'Low tide.' }] });
    const note = await api('POST', '/api/notes/file', { folder: 'Islands/World', title: 'Lagoon', content: 'Azure.' });
    assert.equal(note.status, 201);
    const db = await openNoteIndex(archiveDir), full = [], prepare = db.prepare;
    const watched = mock.method(db, 'prepare', function (sql) {
      if (/tags_json, aliases_json\s+FROM files f/i.test(sql)) full.push(sql);
      return prepare.call(this, sql);
    });
    try {
      const projects = (await api('GET', '/api/studio/projects')).json.projects;
      const project = projects.find(p => p.id === id);
      assert.equal(project.folder, 'Islands');
      assert.equal(project.noteCount, 1);
      assert.equal((await api('GET', '/api/manuscripts/' + id + '/asked')).status, 200);
      assert.equal(full.length, 0, 'fetched full note cards for project details');
    } finally { watched.mock.restore(); }
  });

  await check('orders projects by full moment across Los Angeles evening and Tokyo morning clocks', async () => {
    const appRoot = fileURLToPath(new URL('..', import.meta.url));
    const runInZone = (tz, script) => {
      const out = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], {
        cwd: appRoot,
        env: { ...process.env, TZ: tz },
        encoding: 'utf8',
      });
      return JSON.parse(out.trim());
    };

    const scenario = async (tz, { bookIso, noteIso, bookDay, noteExpectedDay, firstTitle }) => {
      const subRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-tz-'));
      try {
        const subDir = path.join(subRoot, 'archive');
        await ensureArchiveLayout(subDir);
        const msId = 'ms-tz-book';
        const msDir = path.join(subDir, 'manuscripts', msId);
        fs.mkdirSync(msDir, { recursive: true });
        const chPath = path.join(msDir, '01-opening.md');
        const metaPath = path.join(msDir, 'manuscript.json');
        fs.writeFileSync(chPath, 'Fresh words written a minute ago.');
        fs.writeFileSync(metaPath, JSON.stringify({
          id: msId, title: 'Evening Novel', kind: 'novel', started: bookDay, lastEdited: bookDay,
          chapters: [{ id: `${msId}/01`, n: 1, title: 'Opening', file: '01-opening.md', words: 6, lastEdited: bookDay }],
        }, null, 2));
        const bookAt = new Date(bookIso);
        fs.utimesSync(chPath, bookAt, bookAt);
        fs.utimesSync(metaPath, bookAt, bookAt);

        const notePath = path.join(subDir, 'memory/notes/Glass Islands/Characters/Sera.md');
        fs.mkdirSync(path.dirname(notePath), { recursive: true });
        fs.writeFileSync(notePath, '# Sera\n\nKeeps the harbor charts.');
        const noteAt = new Date(noteIso);
        fs.utimesSync(notePath, noteAt, noteAt);

        const code = `
          import { syncNoteIndex } from './server/notes/index-db.mjs';
          import { listStudioProjects } from './server/manuscripts/projects.mjs';
          const dir = ${JSON.stringify(subDir)};
          await syncNoteIndex(dir);
          const res = await listStudioProjects(dir, { now: ${Date.parse(bookIso) > Date.parse(noteIso) ? Date.parse(bookIso) + 60_000 : Date.parse(noteIso) + 60_000} });
          console.log(JSON.stringify(res.projects.map((p) => ({ title: p.title, notesOnly: p.notesOnly, lastEdited: p.lastEdited, lastEditedAt: p.lastEditedAt }))));
        `;
        const list = runInZone(tz, code);
        assert.equal(list[0].title, firstTitle, `${tz}: expected ${firstTitle} first, got ${JSON.stringify(list)}`);
        const notesProj = list.find((p) => p.notesOnly);
        assert.equal(notesProj.lastEdited, noteExpectedDay, `${tz}: notes-only project uses local day ${noteExpectedDay}, got ${notesProj.lastEdited}`);
      } finally {
        fs.rmSync(subRoot, { recursive: true, force: true });
      }
    };

    // Evening in Los Angeles (UTC-8): 2026-12-26 20:00 PST = 2026-12-27T04:00:00Z (UTC is already tomorrow!)
    // Book written 1 minute ago (03:59Z, local day 2026-12-26) beats notes-only folder edited 10 min ago (03:50Z)
    await scenario('America/Los_Angeles', {
      bookIso: '2026-12-27T03:59:00.000Z',
      noteIso: '2026-12-27T03:50:00.000Z',
      bookDay: '2026-12-26',
      noteExpectedDay: '2026-12-26',
      firstTitle: 'Evening Novel',
    });
    // And when the notes-only folder is edited 30s AFTER the book, the notes-only folder wins
    await scenario('America/Los_Angeles', {
      bookIso: '2026-12-27T03:59:00.000Z',
      noteIso: '2026-12-27T03:59:30.000Z',
      bookDay: '2026-12-26',
      noteExpectedDay: '2026-12-26',
      firstTitle: 'Glass Islands',
    });

    // Morning in Tokyo (UTC+9): 2026-12-27 08:30 JST = 2026-12-26T23:30:00Z (UTC is still yesterday!)
    // Notes-only folder edited 1 minute ago (23:29Z) beats book written 10 min ago (23:20Z, local day 2026-12-27)
    await scenario('Asia/Tokyo', {
      bookIso: '2026-12-26T23:20:00.000Z',
      noteIso: '2026-12-26T23:29:00.000Z',
      bookDay: '2026-12-27',
      noteExpectedDay: '2026-12-27',
      firstTitle: 'Glass Islands',
    });
    // And when the book is written 30s AFTER the note, the book wins
    await scenario('Asia/Tokyo', {
      bookIso: '2026-12-26T23:29:30.000Z',
      noteIso: '2026-12-26T23:29:00.000Z',
      bookDay: '2026-12-27',
      noteExpectedDay: '2026-12-27',
      firstTitle: 'Evening Novel',
    });
  });

  await check('saving a plan days after older prose lifts the manuscript, and cold-cast never takes verbs for people', async () => {
    const olderId = await seedWork({
      title: 'Older Prose New Plan',
      chapters: [
        { title: 'One', text: 'First chapter prose with Mara by the dock.' },
        { title: 'Two', text: '' },
      ],
      plans: { 2: { status: 'planned', plan: 'Revise the harbor scene. Clarify the ending with Mara.' } },
    });
    const newerId = await seedWork({
      title: 'Recent Prose Only',
      chapters: [
        { title: 'One', text: 'Elena walked toward the lighthouse at dawn.' },
        { title: 'Two', text: 'Later Elena found Tomas waiting on the pier.' },
      ],
    });
    // Backdate olderId's prose & manuscript.json by 5 days, while keeping its plan file fresh (now).
    const fiveDaysAgo = new Date(Date.now() - 5 * 86_400_000);
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
    const oldMetaPath = path.join(archiveDir, 'manuscripts', olderId, 'manuscript.json');
    const oldMeta = JSON.parse(fs.readFileSync(oldMetaPath, 'utf8'));
    oldMeta.lastEdited = fiveDaysAgo.toISOString().slice(0, 10);
    oldMeta.started = fiveDaysAgo.toISOString().slice(0, 10);
    for (const ch of oldMeta.chapters) ch.lastEdited = fiveDaysAgo.toISOString().slice(0, 10);
    fs.writeFileSync(oldMetaPath, JSON.stringify(oldMeta, null, 2));
    fs.utimesSync(oldMetaPath, fiveDaysAgo, fiveDaysAgo);
    fs.utimesSync(path.join(archiveDir, 'manuscripts', olderId, oldMeta.chapters[0].file), fiveDaysAgo, fiveDaysAgo);
    // Backdate newerId by 2 days (so olderId's fresh plan must beat newerId's 2-day-old prose).
    const newMetaPath = path.join(archiveDir, 'manuscripts', newerId, 'manuscript.json');
    const newMeta = JSON.parse(fs.readFileSync(newMetaPath, 'utf8'));
    newMeta.lastEdited = twoDaysAgo.toISOString().slice(0, 10);
    for (const ch of newMeta.chapters) ch.lastEdited = twoDaysAgo.toISOString().slice(0, 10);
    fs.writeFileSync(newMetaPath, JSON.stringify(newMeta, null, 2));
    fs.utimesSync(newMetaPath, twoDaysAgo, twoDaysAgo);

    // Save the plan again now so its mtime is unmistakably newest.
    await api('PUT', `/api/manuscripts/${olderId}/plans/2`, { status: 'planned', plan: 'Revise the harbor scene. Clarify the ending with Mara.' });

    const { status, json } = await api('GET', '/api/studio/projects');
    assert.equal(status, 200);
    const idxOld = json.projects.findIndex((p) => p.works.some((w) => w.id === olderId));
    const idxNew = json.projects.findIndex((p) => p.works.some((w) => w.id === newerId));
    assert.ok(idxOld >= 0 && idxNew >= 0 && idxOld < idxNew, `fresh plan should outrank 2-day-old prose: idxOld=${idxOld} idxNew=${idxNew}`);

    const oldWork = json.projects[idxOld].works.find((w) => w.id === olderId);
    const names = oldWork.strands.map((s) => s.name);
    assert.ok(!names.includes('Revise') && !names.includes('Clarify'), `sentence-initial verbs must not appear as people: ${JSON.stringify(names)}`);
    assert.ok(names.includes('Mara'), `real character name Mara should appear: ${JSON.stringify(names)}`);

    const newWork = json.projects[idxNew].works.find((w) => w.id === newerId);
    assert.ok(newWork.strands.some((s) => s.name === 'Elena' || s.name === 'Tomas'), `prose-only work should show character strands: ${JSON.stringify(newWork.strands)}`);
  });

  await check('exposes recentChange, nextOpen, and honors ?last= ordering for active projects', async () => {
    const firstId = await seedWork({
      title: 'North Quay',
      chapters: [
        { title: 'Lanterns', text: 'Clara watched the fog roll in. <!-- ask Does Clara already know about the bell? -->' },
        { title: 'The Bell', text: '' },
      ],
      plans: { 2: { status: 'planned', plan: 'She finds the rusted clapper on the steps.' } },
    });
    const secondId = await seedWork({
      title: 'Salt Ledger',
      chapters: [
        { title: 'Opening', text: 'Tomas opened the ledger at dawn.' },
        { title: 'Accounts', text: '' },
      ],
      plans: { 2: { status: 'planned', plan: 'The missing sum is traced to the south wharf.', questions: ['Who signed the October page?'] } },
    });

    const { status, json } = await api('GET', `/api/studio/projects?last=${encodeURIComponent(firstId)}`);
    assert.equal(status, 200);
    assert.equal(json.projects[0].id, firstId, '?last= puts the last-visited active project first');
    assert.equal(json.projects[0].isLast, true);
    assert.equal(json.projects[0].leadWork.nextOpen?.kind, 'mark', 'detects open <!-- ask --> mark');
    assert.ok(json.projects[0].leadWork.nextOpen?.text.includes('know about the bell'), `nextOpen mark text: ${JSON.stringify(json.projects[0].leadWork.nextOpen)}`);
    assert.ok(json.projects[0].recentChange, 'exposes recentChange');

    const second = json.projects.find((p) => p.id === secondId);
    assert.equal(second.leadWork.nextOpen?.kind, 'question', 'falls back to open plan question when no ask mark');
    assert.ok(second.leadWork.nextOpen?.text.includes('October page'), `nextOpen question text: ${JSON.stringify(second.leadWork.nextOpen)}`);

    // Asked records: finished record surfaces `say` (never puts `ask` under the agent's name),
    // stopped unanswered record sets answered: false, and running record preserves `kind: running` + `ask`.
    const askedDir = path.join(archiveDir, 'manuscripts', firstId, 'asked');
    fs.mkdirSync(askedDir, { recursive: true });
    const futureIso = new Date(Date.now() + 60_000).toISOString();
    fs.writeFileSync(path.join(askedDir, 'a-0001.json'), JSON.stringify({
      id: 'a-0001', agent: 'claude', asked: futureIso, ended: futureIso, state: 'done',
      ask: 'Does Hale know about the October page?',
      say: 'Hale cannot know yet: the page goes missing after his shift ends.',
      about: { n: 2 }, changes: [], pages: [], gone: [],
    }));
    const withDone = await api('GET', '/api/studio/projects');
    const doneProj = withDone.json.projects.find((p) => p.id === firstId);
    assert.equal(doneProj.recentChange?.kind, 'asked');
    assert.equal(doneProj.recentChange?.answered, true);
    assert.equal(doneProj.recentChange?.who, 'Claude');
    assert.ok(doneProj.recentChange?.text.includes('Hale cannot know yet'), `expected say text, got ${JSON.stringify(doneProj.recentChange)}`);
    assert.ok(!doneProj.recentChange?.text.includes('Does Hale know'), `must not attribute ask to agent: ${JSON.stringify(doneProj.recentChange)}`);

    // Stopped unanswered record on disk (no `say`, no `changes`): never attributed to the agent.
    const stoppedIso = new Date(Date.now() + 120_000).toISOString();
    fs.writeFileSync(path.join(askedDir, 'a-0002.json'), JSON.stringify({
      id: 'a-0002', agent: 'claude', asked: stoppedIso, state: 'stopped',
      ask: 'Check whether the tide clock matches chapter one.',
      about: { n: 1 }, changes: [], pages: [], gone: [],
    }));
    const withStopped = await api('GET', '/api/studio/projects');
    const stoppedProj = withStopped.json.projects.find((p) => p.id === firstId);
    assert.equal(stoppedProj.recentChange?.kind, 'asked');
    assert.equal(stoppedProj.recentChange?.answered, false, 'unanswered stopped record must stay marked as your question');
    assert.ok(stoppedProj.recentChange?.text.includes('tide clock'), `stopped ask text: ${JSON.stringify(stoppedProj.recentChange)}`);

    // Running asked record: preserves kind: running with the question as topic, never attributed as an answer.
    const runningChange = pickRecentWorkChange({
      msId: firstId,
      stoppedN: 1,
      asked: [{ id: 'a-0003', agent: 'claude', asked: stoppedIso, state: 'running', ask: 'Check the tide clock.', about: { n: 1 } }],
      suggestions: [],
      latestCh: null,
      latestPlan: null,
      nowMs: Date.now(),
    });
    assert.equal(runningChange?.kind, 'running');
    assert.equal(runningChange?.who, 'Claude');
    assert.equal(runningChange?.many, false);
    assert.equal(runningChange?.text, 'Check the tide clock.');

    // Two-agent running asked record marks many: true so UI renders "Claude & Codex are working on".
    const runningTwo = pickRecentWorkChange({
      msId: firstId,
      stoppedN: 1,
      asked: [{ id: 'a-0004', agents: ['claude', 'codex'], asked: stoppedIso, state: 'running', ask: 'Audit chapter two.', about: { n: 2 } }],
      suggestions: [],
      latestCh: null,
      latestPlan: null,
      nowMs: Date.now(),
    });
    assert.equal(runningTwo?.kind, 'running');
    assert.equal(runningTwo?.who, 'Claude & Codex');
    assert.equal(runningTwo?.many, true);

    // Two-agent finished asked record with answers in parts[].say (no top-level say) shows their answers, not your question.
    const doneTwo = pickRecentWorkChange({
      msId: firstId,
      stoppedN: 1,
      asked: [{
        id: 'a-0005',
        agents: ['claude', 'codex'],
        asked: stoppedIso,
        ended: stoppedIso,
        state: 'done',
        ask: 'Should we tighten the harbour scene?',
        parts: [
          { by: 'claude', say: 'Trimmed the fog opening.' },
          { by: 'codex', say: 'Checked the bell timing.' },
        ],
        changes: [],
        about: { n: 2 },
      }],
      suggestions: [],
      latestCh: null,
      latestPlan: null,
      nowMs: Date.now(),
    });
    assert.equal(doneTwo?.kind, 'asked');
    assert.equal(doneTwo?.answered, true);
    assert.equal(doneTwo?.who, 'Claude & Codex');
    assert.ok(doneTwo?.text.includes('Trimmed the fog opening.'), `expected parts[].say, got: ${JSON.stringify(doneTwo)}`);
    assert.ok(!doneTwo?.text.includes('Should we tighten'), `must not show your question as answer: ${JSON.stringify(doneTwo)}`);
  });
} finally {
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
