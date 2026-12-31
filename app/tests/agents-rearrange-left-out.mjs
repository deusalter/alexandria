#!/usr/bin/env node
// Rearranging prompts, whole-book/manuscript leave-outs, paired question/answer drops,
// and "Work on this" notices all follow what you left out for a book or manuscript.
// Stand-in agents only; no real CLI is ever invoked.

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { previewConversationOutbound, runConversationTurn } from '../server/agents/threads.mjs';
import { resetAgentRunner, setAgentRunner } from '../server/arrange.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { askFor, closeAsked, getAsked } from '../server/team/asked.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';

let failed = 0;
const servers = new Set();

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err).replace(/\s+/g, ' ').trim().slice(0, 700)}`);
  } finally {
    resetConversationRunner();
    resetAgentRunner();
    await Promise.all([...servers].map((srv) => srv.close().catch(() => {})));
    servers.clear();
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-rearrange-left-out-'));

async function setupArchive(name) {
  const dir = path.join(root, name);
  await ensureArchiveLayout(dir);

  const workId = 'w-beacon';
  const chapters = [
    { id: 't-beacon-1', title: 'Chapter One', text: 'The keeper trimmed the wick before the fog bank reached the stone pier.' },
    { id: 't-beacon-2', title: 'Chapter Two', text: 'In the lower gallery the copper gauge carried a deep notch beside the bolt.' },
    { id: 't-beacon-3', title: 'Chapter Three', text: 'At dawn the supply boat moored beside the timber slipway.' },
  ];
  for (let i = 0; i < chapters.length; i++) {
    const c = chapters[i];
    await atomicWriteJson(path.join(dir, 'books', workId, 'text', `${String(i + 1).padStart(3, '0')}.json`), {
      id: c.id,
      workId,
      n: i + 1,
      title: c.title,
      form: 'prose',
      footnotes: [],
      blocks: [{ id: `${c.id}:0`, n: 0, kind: 'p', text: c.text }],
    });
  }
  await atomicWriteJson(path.join(dir, 'books', workId, 'meta.json'), {
    id: workId,
    title: 'The Beacon Log',
    author: 'N. Ferry',
    textIds: chapters.map((c) => c.id),
    anchorTexts: chapters.map((c) => c.id),
  });
  // Add a margin note on chapter 2.
  await fs.mkdir(path.join(dir, 'notes'), { recursive: true });
  await fs.writeFile(
    path.join(dir, 'notes', `${workId}.jsonl`),
    JSON.stringify({
      id: 'a-beacon-ch2',
      workId,
      textId: 't-beacon-2',
      target: 't-beacon-2:0',
      quote: 'copper gauge carried a deep notch',
      note: 'MARGIN_NOTE_CH2_NOTCH Remember to check the repair entry.',
      date: '2026-12-28',
    }) + '\n',
    'utf8'
  );

  const msId = 'ms-causeway';
  const msDir = path.join(dir, 'manuscripts', msId);
  const noteDir = path.join(dir, 'memory', 'notes', 'Causeway', 'People');
  await fs.mkdir(msDir, { recursive: true });
  await fs.mkdir(noteDir, { recursive: true });
  await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
    id: msId,
    title: 'Causeway Draft',
    kind: 'novel',
    chapters: [
      { id: `${msId}/01`, n: 1, title: 'The Pier', file: '01-pier.md' },
      { id: `${msId}/02`, n: 2, title: 'The Weir', file: '02-weir.md' },
      { id: `${msId}/03`, n: 3, title: 'The Crossing', file: '03-crossing.md' },
    ],
  });
  await fs.writeFile(path.join(msDir, '01-pier.md'), 'Maren moored the skiff beside the granite steps at dusk.\n', 'utf8');
  await fs.writeFile(path.join(msDir, '02-weir.md'), 'Tomas tucked the brass seal behind the sluice gate timbers.\n', 'utf8');
  await fs.writeFile(path.join(msDir, '03-crossing.md'), 'At sunrise the ferryman waited near the east marker post.\n', 'utf8');
  await fs.writeFile(path.join(noteDir, 'Tomas.md'), 'NOTE_TOMAS_SECRET Tomas keeps the spare brass key under the mill step.\n', 'utf8');
  await fs.writeFile(path.join(noteDir, 'Maren.md'), 'NOTE_MAREN_OPEN Maren charted the north channel shoals each autumn.\n', 'utf8');
  await atomicWriteJson(path.join(msDir, 'belongs.json'), { folders: ['Causeway'] });

  return { dir, workId, ch1: 't-beacon-1', ch2: 't-beacon-2', ch3: 't-beacon-3', msId };
}

async function postJson(base, token, url, body) {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'X-Alexandria-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

// 1. Rearrangement prompts (POST /api/arrange + Studio conversation rearrange) drop left-out chapters, notes, and margin notes.
await check('Rearranging prompts in Reader, Studio, and Studio conversations omit left-out chapters, margin notes, and linked notes', async () => {
  const { dir, workId, ch1, ch2, msId } = await setupArchive('arrange-prompts');
  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;

  await setBookLeftOut(dir, workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: true });
  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: true });
  await setBookLeftOut(dir, msId, { ref: 'note:Causeway/People/Tomas.md', kind: 'note', label: 'Tomas', leaveOut: true });

  const arrangePrompts = [];
  setAgentRunner(async ({ prompt }) => {
    arrangePrompts.push(String(prompt || ''));
    return JSON.stringify({ say: 'Arranged.', do: [{ verb: 'theme.switch', params: { theme: 'mordant', light: 'night' } }] });
  });

  // 1a. Reader /api/arrange with passages.gather: ch2 and its margin note must NOT appear in prompt.
  const rReader = await postJson(base, srv.token, '/api/arrange', {
    agent: 'claude',
    place: 'reader',
    request: 'Gather every passage mentioning the copper gauge.',
    state: {
      openText: { id: ch1, title: 'Chapter One', workTitle: 'The Beacon Log' },
      supportedVerbs: ['theme.switch', 'passages.gather', 'thread.follow'],
    },
  });
  assert.equal(rReader.status, 200);
  const pReader = arrangePrompts.at(-1);
  assert.ok(pReader.includes('t-beacon-1:0'), 'open chapter 1 stays in arrange prompt');
  assert.ok(!pReader.includes('t-beacon-2'), 'left-out chapter 2 id omitted from arrange prompt');
  assert.ok(!pReader.includes('copper gauge carried a deep notch'), 'left-out chapter 2 words omitted from arrange prompt');
  assert.ok(!pReader.includes('MARGIN_NOTE_CH2_NOTCH'), 'margin note on left-out chapter 2 omitted from arrange prompt');

  // 1b. Studio /api/arrange with passages.gather: left-out chapter 2 and Tomas note must NOT appear in prompt.
  const rStudio = await postJson(base, srv.token, '/api/arrange', {
    agent: 'claude',
    place: 'studio',
    request: 'Put my notes about Tomas and Maren beside this chapter.',
    state: {
      openText: { id: `${msId}/01`, title: 'The Pier', workTitle: 'Causeway Draft' },
      supportedVerbs: ['theme.switch', 'passages.gather', 'desk.set'],
    },
  });
  assert.equal(rStudio.status, 200);
  const pStudio = arrangePrompts.at(-1);
  assert.ok(pStudio.includes('NOTE_MAREN_OPEN'), 'open note Maren stays in Studio arrange prompt');
  assert.ok(!pStudio.includes(`${msId}/02`), 'left-out manuscript chapter 2 omitted from Studio arrange prompt');
  assert.ok(!pStudio.includes('NOTE_TOMAS_SECRET'), 'left-out note Tomas omitted from Studio arrange prompt');

  // 1c. Rearrangement asked inside a Studio conversation.
  const convPrompts = [];
  setConversationRunner(async ({ prompt }) => {
    convPrompts.push(String(prompt || ''));
    return 'I can set Maren beside your chapter.';
  });
  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    allowRearrange: true,
    state: {
      openText: { id: `${msId}/01`, title: 'The Pier', workTitle: 'Causeway Draft' },
      supportedVerbs: ['passages.gather', 'desk.set'],
    },
    prompt: 'Put my character notes beside this scene.',
    anchor: { workId: msId, ref: `${msId}/01` },
  });
  const pConv = convPrompts.at(-1);
  assert.ok(pConv.includes('NOTE_MAREN_OPEN'), 'open note stays in Studio conversation arrange context');
  assert.ok(!pConv.includes('NOTE_TOMAS_SECRET'), 'left-out note Tomas omitted from Studio conversation arrange context');
  assert.ok(!pConv.includes(`${msId}/02`), 'left-out chapter 2 omitted from Studio conversation arrange context');

  // 1d. Put back restores them in /api/arrange.
  await setBookLeftOut(dir, workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: false });
  await setBookLeftOut(dir, msId, { ref: 'note:Causeway/People/Tomas.md', kind: 'note', label: 'Tomas', leaveOut: false });
  await postJson(base, srv.token, '/api/arrange', {
    agent: 'claude',
    place: 'reader',
    request: 'Gather passages.',
    state: { openText: { id: ch1 }, supportedVerbs: ['theme.switch', 'passages.gather'] },
  });
  assert.ok(arrangePrompts.at(-1).includes('t-beacon-2'), 'chapter 2 returns in arrange prompt after put back');
  await postJson(base, srv.token, '/api/arrange', {
    agent: 'claude',
    place: 'studio',
    request: 'Gather notes.',
    state: { openText: { id: `${msId}/01` }, supportedVerbs: ['theme.switch', 'passages.gather'] },
  });
  assert.ok(arrangePrompts.at(-1).includes('NOTE_TOMAS_SECRET'), 'Tomas note returns in arrange prompt after put back');
});

// 2. Whole book or whole manuscript left out (and all chapters left out) refuses cleanly with Put back and sends nothing.
await check('Whole book, whole manuscript, and all-chapters leave-out refuse asking with left_out and send nothing', async () => {
  const { dir, workId, ch1, ch2, ch3, msId } = await setupArchive('whole-left-out');
  let calls = 0;
  setConversationRunner(async () => {
    calls += 1;
    return 'Should not run.';
  });

  // 2a. Whole book left out in Reader.
  await setBookLeftOut(dir, workId, { ref: workId, kind: 'book', label: 'The Beacon Log', leaveOut: true });
  await assert.rejects(
    () => runConversationTurn(dir, {
      agent: 'claude',
      model: 'sonnet',
      place: 'reader',
      prompt: 'What happens on the pier?',
      anchor: { workId, textId: ch1, ref: `${ch1}:0` },
    }),
    (err) => err?.statusCode === 409 && err?.code === 'left_out' && err?.leftOut?.ref === workId && err.message.includes('The Beacon Log is left out for this book.')
  );
  assert.equal(calls, 0, 'no agent called when whole book is left out');
  await setBookLeftOut(dir, workId, { ref: workId, kind: 'book', label: 'The Beacon Log', leaveOut: false });

  // 2b. Every chapter of the book left out in Reader.
  for (const c of [ch1, ch2, ch3]) {
    await setBookLeftOut(dir, workId, { ref: c, kind: 'chapter', label: c, leaveOut: true });
  }
  await assert.rejects(
    () => runConversationTurn(dir, {
      agent: 'claude',
      model: 'sonnet',
      place: 'reader',
      prompt: 'What happens on the pier?',
      anchor: { workId, textId: ch1, ref: `${ch1}:0` },
    }),
    (err) => err?.statusCode === 409 && err?.code === 'left_out'
  );
  assert.equal(calls, 0, 'no agent called when all chapters of a book are left out');
  for (const c of [ch1, ch2, ch3]) {
    await setBookLeftOut(dir, workId, { ref: c, kind: 'chapter', label: c, leaveOut: false });
  }

  // 2c. Whole manuscript left out in Studio (asking about a chapter OR the whole manuscript).
  await setBookLeftOut(dir, msId, { ref: msId, kind: 'manuscript', label: 'Causeway Draft', leaveOut: true });
  await assert.rejects(
    () => runConversationTurn(dir, {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'How is chapter 1 paced?',
      anchor: { workId: msId, ref: `${msId}/01` },
    }),
    (err) => err?.statusCode === 409 && err?.code === 'left_out' && err?.leftOut?.ref === msId && err.message.includes('Causeway Draft is left out for this book.')
  );
  assert.equal(calls, 0, 'no agent called when whole manuscript is left out');
  await setBookLeftOut(dir, msId, { ref: msId, kind: 'manuscript', label: 'Causeway Draft', leaveOut: false });

  // 2d. Putting the whole manuscript back lets asking succeed.
  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    prompt: 'How is chapter 1 paced?',
    anchor: { workId: msId, ref: `${msId}/01` },
  });
  assert.equal(calls, 1, 'agent runs once whole manuscript is brought back in');

  // 2e. Every chapter of the manuscript left out -> whole-manuscript question refused with left_out.
  calls = 0;
  for (const ch of [`${msId}/01`, `${msId}/02`, `${msId}/03`]) {
    await setBookLeftOut(dir, msId, { ref: ch, kind: 'chapter', label: ch, leaveOut: true });
  }
  await assert.rejects(
    () => runConversationTurn(dir, {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'How does the arc hold together?',
      anchor: { workId: msId, ref: msId },
    }),
    (err) => err?.statusCode === 409 && err?.code === 'left_out'
  );
  assert.equal(calls, 0, 'no agent called when all chapters of a manuscript are left out');
});

// 3. In Studio, dropping an earlier answer because a named chapter/note was left out also drops its question.
await check('Studio drops an earlier question together with its dropped answer (never an orphaned question)', async () => {
  const { dir, msId } = await setupArchive('paired-drop');
  const prompts = [];
  let n = 0;
  setConversationRunner(async ({ prompt }) => {
    n += 1;
    prompts.push(String(prompt || ''));
    if (n === 1) return 'PAIR_ANS_1 Chapter 2 matches the pier beat.';
    return `PAIR_ANS_${n}`;
  });

  // Turn 1 is anchored on chapter 1 (open) but asks about chapter 2, so Turn 2's outbound record reads chapter 2.
  const t1 = await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    prompt: 'PAIR_Q_1 Does chapter 1 fit with chapter 2?',
    anchor: { workId: msId, ref: `${msId}/01` },
  });
  const threadId = t1.thread.id;

  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: true });

  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    threadId,
    prompt: 'PAIR_Q_2 How does the opening line read?',
    anchor: { workId: msId, ref: `${msId}/01` },
  });

  const afterLeftOut = prompts.at(-1);
  assert.ok(!afterLeftOut.includes('PAIR_ANS_1'), 'answer that drew on left-out chapter 2 is dropped');
  assert.ok(!afterLeftOut.includes('PAIR_Q_1'), 'question whose answer was dropped is also dropped (no orphan)');

  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: false });

  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    threadId,
    prompt: 'PAIR_Q_3 Tie it together now.',
    anchor: { workId: msId, ref: `${msId}/01` },
  });

  const afterPutBack = prompts.at(-1);
  assert.ok(afterPutBack.includes('PAIR_Q_1'), 'earlier question returns after put back');
  assert.ok(afterPutBack.includes('PAIR_ANS_1'), 'earlier answer returns after put back');
});

// 4. "Work on this" reports left-out material as left out (not private), and allows it once put back.
await check('Work on this reports a left-out answer as left out rather than private', async () => {
  const { dir, msId } = await setupArchive('work-on-this-left-out');
  setConversationRunner(async () => JSON.stringify({ say: 'Worked.', changes: [], proposals: [], notes: [], saw: [] }));

  const t1 = await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    prompt: 'Check the weir beat.',
    anchor: { workId: msId, ref: `${msId}/02` },
  });
  const turnId = t1.turn.id;
  const source = { threadId: t1.thread.id, replyToTurnId: turnId };

  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: true });

  const prev = await previewConversationOutbound(dir, {
    threadId: t1.thread.id,
    replyToTurnId: turnId,
    agent: 'claude',
    includeQuestion: true,
  });
  assert.equal(prev.allowed, false);
  assert.equal(prev.leftOut?.ref, `${msId}/02`, 'preview exposes leftOut info');
  assert.ok(prev.blockedReason.includes('is left out for this book.'), `expected left-out reason, got: ${prev.blockedReason}`);

  await assert.rejects(
    () => askFor(dir, msId, { agent: 'claude', about: { n: 1 }, source, ask: 'Apply the weir fix.' }),
    (err) => err?.statusCode === 409 && err?.code === 'left_out' && err?.leftOut?.ref === `${msId}/02` && !/private/i.test(err.message)
  );

  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: false });
  const started = await askFor(dir, msId, { agent: 'claude', about: { n: 1 }, source, ask: 'Apply the weir fix.' });
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const w = await getAsked(dir, msId, started.id);
    if (w?.state === 'done') break;
    await new Promise((r) => setTimeout(r, 25));
  }
  await closeAsked(dir);
});

// 5. Whole manuscript or whole book left out omits all its chapters, margin notes, and linked notes
//    from every arrangement regardless of what is open, while a direct question in Notes about one of
//    its notes is still answered.
await check('Wholly left-out manuscript or book omits all its chapters, margin notes, and linked notes from arrangements while Notes Ask on the note still answers', async () => {
  const { dir, workId, ch1, msId } = await setupArchive('whole-arrange-everywhere');
  const genDir = path.join(dir, 'memory', 'notes', 'General');
  await fs.mkdir(genDir, { recursive: true });
  await fs.writeFile(path.join(genDir, 'HarbourLog.md'), 'NOTE_GENERAL_OPEN General harbour weather log for winter.\n', 'utf8');

  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;

  await setBookLeftOut(dir, msId, { ref: msId, kind: 'manuscript', label: 'Causeway Draft', leaveOut: true });
  await setBookLeftOut(dir, workId, { ref: workId, kind: 'book', label: 'The Beacon Log', leaveOut: true });

  const arrangePrompts = [];
  setAgentRunner(async ({ prompt }) => {
    arrangePrompts.push(String(prompt || ''));
    return JSON.stringify({ say: 'Arranged.', do: [{ verb: 'theme.switch', params: { theme: 'mordant', light: 'night' } }] });
  });

  const places = [
    { place: 'studio', state: { openText: { id: `${msId}/01`, title: 'The Pier' }, supportedVerbs: ['theme.switch', 'passages.gather', 'desk.set'] } },
    { place: 'notes', state: { openNote: 'Causeway/People/Maren.md', supportedVerbs: ['theme.switch', 'passages.gather'] } },
    { place: 'library', state: { lastOpen: { manuscript: { id: msId, title: 'Causeway Draft' }, book: { id: workId, title: 'The Beacon Log' } }, supportedVerbs: ['theme.switch', 'passages.gather', 'library.group'] } },
    { place: 'graph', state: { lastOpen: { manuscript: { id: msId, title: 'Causeway Draft' }, book: { id: workId, title: 'The Beacon Log' } }, supportedVerbs: ['theme.switch', 'passages.gather'] } },
    { place: 'reader', state: { openText: { id: ch1, title: 'Chapter One' }, supportedVerbs: ['theme.switch', 'passages.gather', 'thread.follow'] } },
  ];

  for (const cfg of places) {
    const r = await postJson(base, srv.token, '/api/arrange', {
      agent: 'claude',
      place: cfg.place,
      request: 'Gather what I have.',
      state: cfg.state,
    });
    assert.equal(r.status, 200, `arrange in ${cfg.place} should succeed`);
    const p = arrangePrompts.at(-1);
    assert.ok(!p.includes('NOTE_MAREN_OPEN'), `${cfg.place}: linked note Maren of wholly left-out manuscript omitted`);
    assert.ok(!p.includes('NOTE_TOMAS_SECRET'), `${cfg.place}: linked note Tomas of wholly left-out manuscript omitted`);
    assert.ok(!p.includes(`${msId}/01`), `${cfg.place}: chapter of wholly left-out manuscript omitted`);
    assert.ok(!p.includes('Causeway Draft'), `${cfg.place}: wholly left-out manuscript omitted`);
    assert.ok(!p.includes('t-beacon-1'), `${cfg.place}: chapter of wholly left-out book omitted`);
    assert.ok(!p.includes('MARGIN_NOTE_CH2_NOTCH'), `${cfg.place}: margin note of wholly left-out book omitted`);
    assert.ok(!p.includes('The Beacon Log'), `${cfg.place}: wholly left-out book omitted`);
    if (cfg.place !== 'graph') {
      assert.ok(p.includes('NOTE_GENERAL_OPEN'), `${cfg.place}: unrelated open note stays listed`);
    }
  }

  // A question asked in Notes about one of the wholly left-out manuscript's own notes is still answered
  // (the person points directly at that note), without pulling in chapters of the left-out manuscript.
  const notePrompts = [];
  setConversationRunner(async ({ prompt }) => {
    notePrompts.push(String(prompt || ''));
    return 'Maren charts the north channel each autumn.';
  });
  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'notes',
    prompt: 'What does this note say about Maren compared with chapter 1?',
    anchor: { ref: 'note:Causeway/People/Maren.md' },
  });
  assert.equal(notePrompts.length, 1, 'Notes Ask on the note itself still runs');
  assert.ok(notePrompts[0].includes('NOTE_MAREN_OPEN'), 'Notes Ask includes the note the person pointed at');
  assert.ok(!notePrompts[0].includes('granite steps at dusk'), 'Notes Ask does not pull chapters of a wholly left-out manuscript');
});

// 6. Individual left-out items (book chapter, book margin note, manuscript note) stay out of every
//    arrangement, including from Library, Graph, or another work's place.
await check('Left-out chapter, margin note, or manuscript note stays out of arrangements from Library, Graph, and other works', async () => {
  const { dir, workId, ch1, ch2, msId } = await setupArchive('cross-place-arrange');
  const otherWorkId = 'w-almanac';
  await atomicWriteJson(path.join(dir, 'books', otherWorkId, 'text', '001.json'), {
    id: 't-almanac-1',
    workId: otherWorkId,
    n: 1,
    title: 'January',
    form: 'prose',
    footnotes: [],
    blocks: [{ id: 't-almanac-1:0', n: 0, kind: 'p', text: 'ALMANAC_OPEN_TEXT The tide tables begin with the first neap of January.' }],
  });
  await atomicWriteJson(path.join(dir, 'books', otherWorkId, 'meta.json'), {
    id: otherWorkId,
    title: 'Coastal Almanac',
    author: 'R. Gale',
    textIds: ['t-almanac-1'],
    anchorTexts: ['t-almanac-1'],
  });
  await fs.appendFile(
    path.join(dir, 'notes', `${workId}.jsonl`),
    JSON.stringify({
      id: 'a-beacon-ch1',
      workId,
      textId: ch1,
      target: `${ch1}:0`,
      quote: 'trimmed the wick',
      note: 'MARGIN_NOTE_CH1_OUT This margin note was left out directly.',
      date: '2026-12-29',
    }) + '\n',
    'utf8'
  );

  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;

  await setBookLeftOut(dir, workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: true });
  await setBookLeftOut(dir, workId, { ref: 'a-beacon-ch1', kind: 'note', label: 'Margin note', leaveOut: true });
  await setBookLeftOut(dir, msId, { ref: 'note:Causeway/People/Tomas.md', kind: 'note', label: 'Tomas', leaveOut: true });

  const prompts = [];
  setAgentRunner(async ({ prompt }) => {
    prompts.push(String(prompt || ''));
    return JSON.stringify({ say: 'Arranged.', do: [{ verb: 'theme.switch', params: { theme: 'mordant', light: 'night' } }] });
  });

  const checks = [
    { name: 'library', place: 'library', state: { supportedVerbs: ['theme.switch', 'passages.gather', 'library.group'] } },
    { name: 'graph', place: 'graph', state: { lastOpen: { book: { id: otherWorkId, title: 'Coastal Almanac' } }, supportedVerbs: ['theme.switch', 'passages.gather'] } },
    { name: 'other-book-reader', place: 'reader', state: { openText: { id: 't-almanac-1', title: 'January' }, supportedVerbs: ['theme.switch', 'passages.gather'] } },
    { name: 'studio-of-ms', place: 'studio', state: { openText: { id: `${msId}/01`, title: 'The Pier' }, supportedVerbs: ['theme.switch', 'passages.gather', 'desk.set'] } },
    { name: 'notes', place: 'notes', state: { openNote: 'Causeway/People/Maren.md', supportedVerbs: ['theme.switch', 'passages.gather'] } },
  ];

  for (const c of checks) {
    const r = await postJson(base, srv.token, '/api/arrange', {
      agent: 'claude',
      place: c.place,
      request: 'Gather related passages and notes.',
      state: c.state,
    });
    assert.equal(r.status, 200, `${c.name}: arrange succeeded`);
    const p = prompts.at(-1);
    assert.ok(!p.includes('t-beacon-2'), `${c.name}: left-out chapter 2 omitted`);
    assert.ok(!p.includes('MARGIN_NOTE_CH2_NOTCH'), `${c.name}: margin note on left-out chapter 2 omitted`);
    assert.ok(!p.includes('MARGIN_NOTE_CH1_OUT'), `${c.name}: left-out margin note on chapter 1 omitted`);
    assert.ok(!p.includes('NOTE_TOMAS_SECRET'), `${c.name}: left-out manuscript note Tomas omitted`);
    if (c.place !== 'graph') {
      assert.ok(p.includes('NOTE_MAREN_OPEN'), `${c.name}: open note Maren stays listed`);
    }
  }
});

// 7. With a left-out chapter itself open in the Reader, rearranging still lists the book's other
//    non-left-out chapters.
await check('Arranging with a left-out chapter open still lists the other chapters of that book', async () => {
  const { dir, workId, ch1, ch2, ch3 } = await setupArchive('open-left-out-siblings');
  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;

  await setBookLeftOut(dir, workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: true });

  const prompts = [];
  setAgentRunner(async ({ prompt }) => {
    prompts.push(String(prompt || ''));
    return JSON.stringify({ say: 'Arranged.', do: [{ verb: 'theme.switch', params: { theme: 'mordant', light: 'night' } }] });
  });

  const r = await postJson(base, srv.token, '/api/arrange', {
    agent: 'claude',
    place: 'reader',
    request: 'Trace the turning points across this book.',
    state: {
      openText: { id: ch2, title: 'Chapter Two', workTitle: 'The Beacon Log' },
      supportedVerbs: ['theme.switch', 'thread.follow', 'passages.gather'],
    },
  });
  assert.equal(r.status, 200);
  const p = prompts.at(-1);
  assert.ok(!p.includes('t-beacon-2:0'), 'open left-out chapter 2 blocks omitted');
  assert.ok(!p.includes('copper gauge carried a deep notch'), 'open left-out chapter 2 words omitted');
  assert.ok(p.includes(`Chapters of open book (${workId}):`), 'sibling chapter list still included');
  assert.ok(p.includes(ch1) && p.includes(ch3), 'other non-left-out chapters 1 and 3 are listed');
});

// 8. With a whole book left out, Ask Two names the book (not "Book · Chapter One") and sends nothing.
await check('Ask Two names the book itself when the whole book is left out', async () => {
  const { dir, workId, ch1 } = await setupArchive('two-whole-book-label');
  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;

  await setBookLeftOut(dir, workId, { ref: workId, kind: 'book', label: '', leaveOut: true });

  let calls = 0;
  setConversationRunner(async () => {
    calls += 1;
    return 'Should not run.';
  });

  const r = await postJson(base, srv.token, '/api/two', {
    agents: ['claude', 'codex'],
    place: 'reader',
    prompt: 'What is happening on the pier?',
    anchor: { workId, textId: ch1, block: `${ch1}:0` },
  });
  assert.equal(r.status, 409, `expected 409 left_out, got ${r.status} ${r.text}`);
  assert.equal(r.json?.code, 'left_out');
  assert.equal(r.json?.leftOut?.ref, workId);
  assert.equal(r.json?.leftOut?.label, 'The Beacon Log', `expected book name without chapter suffix, got: ${JSON.stringify(r.json)}`);
  assert.ok(String(r.json?.error || '').startsWith('The Beacon Log is left out'), `unexpected error: ${r.text}`);
  assert.equal(calls, 0, 'Ask Two must not call any agent when whole book is left out');
});

// 9. Graph state.notes drops notes left out of a manuscript or book and notes of a wholly left-out manuscript.
await check('Graph state notes omit left-out notes and notes belonging to a wholly left-out manuscript', async () => {
  const { dir, workId, msId } = await setupArchive('graph-state-notes');
  const genDir = path.join(dir, 'memory', 'notes', 'General');
  await fs.mkdir(genDir, { recursive: true });
  await fs.writeFile(path.join(genDir, 'HarbourLog.md'), 'General harbour log.\n', 'utf8');
  await fs.writeFile(path.join(genDir, 'BeaconNote.md'), 'Note left out from the book.\n', 'utf8');

  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;

  await setBookLeftOut(dir, msId, { ref: 'note:Causeway/People/Tomas.md', kind: 'note', label: 'Tomas', leaveOut: true });
  await setBookLeftOut(dir, workId, { ref: 'note:General/BeaconNote.md', kind: 'note', label: 'BeaconNote', leaveOut: true });

  const prompts = [];
  setAgentRunner(async ({ prompt }) => {
    prompts.push(String(prompt || ''));
    return JSON.stringify({ say: 'Arranged.', do: [{ verb: 'theme.switch', params: { theme: 'mordant', light: 'night' } }] });
  });

  const graphState = {
    supportedVerbs: ['theme.switch', 'passages.gather'],
    notes: [
      { id: 'note:Causeway/People/Tomas.md', title: 'Tomas', land: 'Causeway' },
      { id: 'note:Causeway/People/Maren.md', title: 'Maren', land: 'Causeway' },
      { id: 'note:General/BeaconNote.md', title: 'BeaconNote', land: 'General' },
      { id: 'note:General/HarbourLog.md', title: 'HarbourLog', land: 'General' },
    ],
  };

  const r1 = await postJson(base, srv.token, '/api/arrange', {
    agent: 'claude',
    place: 'graph',
    graph: 'atlas',
    request: 'Please rearrange the graph.',
    state: graphState,
  });
  assert.equal(r1.status, 200);
  const p1 = prompts.at(-1);
  assert.ok(!p1.includes('Tomas.md') && !p1.includes('"title":"Tomas"'), 'note left out of manuscript dropped from graph state.notes');
  assert.ok(!p1.includes('BeaconNote.md') && !p1.includes('"title":"BeaconNote"'), 'note left out of book dropped from graph state.notes');
  assert.ok(p1.includes('Maren.md'), 'open manuscript note stays in graph state.notes');
  assert.ok(p1.includes('HarbourLog.md'), 'open general note stays in graph state.notes');

  // Leaving out every chapter of the manuscript drops all of its folder's notes from state.notes too.
  for (const ch of [`${msId}/01`, `${msId}/02`, `${msId}/03`]) {
    await setBookLeftOut(dir, msId, { ref: ch, kind: 'chapter', label: ch, leaveOut: true });
  }
  const r2 = await postJson(base, srv.token, '/api/arrange', {
    agent: 'claude',
    place: 'graph',
    graph: 'atlas',
    request: 'Rearrange the graph.',
    state: graphState,
  });
  assert.equal(r2.status, 200);
  const p2 = prompts.at(-1);
  assert.ok(!p2.includes('Maren.md') && !p2.includes('"title":"Maren"'), 'all notes of manuscript with every chapter left out dropped from state.notes');
  assert.ok(p2.includes('HarbourLog.md'), 'unrelated open note remains in state.notes');
});

// 10. state.lastOpen omits a manuscript when every chapter is left out, and drops a single left-out chapterId.
await check('State lastOpen omits a manuscript when all chapters are left out and strips a single left-out chapterId', async () => {
  const { dir, msId } = await setupArchive('last-open-left-out');
  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;

  const prompts = [];
  setAgentRunner(async ({ prompt }) => {
    prompts.push(String(prompt || ''));
    return JSON.stringify({ say: 'Arranged.', do: [{ verb: 'theme.switch', params: { theme: 'mordant', light: 'night' } }] });
  });

  // Single left-out chapterId is stripped while the manuscript itself stays.
  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: true });
  await postJson(base, srv.token, '/api/arrange', {
    agent: 'claude',
    place: 'library',
    request: 'Arrange my library.',
    state: {
      supportedVerbs: ['theme.switch', 'library.group'],
      lastOpen: { manuscript: { id: msId, chapterId: `${msId}/02`, title: 'Causeway Draft' } },
    },
  });
  const pSingle = prompts.at(-1);
  assert.ok(!pSingle.includes(`${msId}/02`), 'single left-out chapterId stripped from state.lastOpen');
  assert.ok(pSingle.includes('Causeway Draft'), 'manuscript stays in lastOpen when other chapters remain open');

  // Leaving out every chapter counts as the whole manuscript and drops lastOpen.manuscript altogether.
  await setBookLeftOut(dir, msId, { ref: `${msId}/01`, kind: 'chapter', label: 'The Pier', leaveOut: true });
  await setBookLeftOut(dir, msId, { ref: `${msId}/03`, kind: 'chapter', label: 'The Crossing', leaveOut: true });
  await postJson(base, srv.token, '/api/arrange', {
    agent: 'claude',
    place: 'library',
    request: 'Arrange my library.',
    state: {
      supportedVerbs: ['theme.switch', 'library.group'],
      lastOpen: { manuscript: { id: msId, chapterId: `${msId}/01`, title: 'Causeway Draft' } },
    },
  });
  const pAll = prompts.at(-1);
  assert.ok(!pAll.includes('Causeway Draft'), 'manuscript title dropped from lastOpen when every chapter is left out');
  assert.ok(!pAll.includes(`${msId}/01`), 'chapterId dropped from lastOpen when every chapter is left out');
});

// 11. Reading horizon in a left-out chapter omits that chapter's title from Current place and Chapters read so far.
await check('Book reading horizon in a left-out chapter never sends that chapter title from the Library', async () => {
  const { dir, workId, ch2 } = await setupArchive('horizon-left-out-title');
  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;

  // Record Reader stopping point inside chapter 2, then leave chapter 2 out.
  const putRes = await fetch(`${base}/api/state`, {
    method: 'PUT',
    headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: `place.${workId}`, value: { textId: ch2, block: `${ch2}:0`, book: 0.5 }, seq: 5 }),
  });
  assert.ok(putRes.ok, 'saved reader stopping point');
  await setBookLeftOut(dir, workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: true });

  const prompts = [];
  setConversationRunner(async ({ prompt }) => {
    prompts.push(String(prompt || ''));
    return 'Arranged.';
  });

  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'library',
    allowRearrange: true,
    state: {
      supportedVerbs: ['theme.switch', 'library.group', 'passages.gather'],
      lastOpen: { book: { id: workId, textId: ch2, title: 'The Beacon Log' } },
    },
    prompt: 'Please gather my passages and rearrange the page.',
    anchor: { ref: workId },
  });
  const p = prompts.at(-1);
  assert.ok(p.includes('Chapter One'), 'open Chapter One remains in prompt');
  assert.ok(!p.includes('Chapter Two'), 'left-out Chapter Two title omitted from Current place and Chapters read so far');
  assert.ok(!p.includes(ch2), 'left-out Chapter Two id omitted from prompt');
});

try { await closeArchiveIndex(root); } catch {}
try { closeAllNoteIndexes(); } catch {}
await fs.rm(root, { recursive: true, force: true }).catch(() => {});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
