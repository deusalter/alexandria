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

try { await closeArchiveIndex(root); } catch {}
try { closeAllNoteIndexes(); } catch {}
await fs.rm(root, { recursive: true, force: true }).catch(() => {});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
