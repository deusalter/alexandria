#!/usr/bin/env node
// Earlier turns, errands, team follow-ups, and arrange tools follow per-book leave-out lists
// (both when an item is left out later and when it is brought back in).
// Stand-in agents only; no real CLI is ever invoked.

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { runConversationTurn } from '../server/agents/threads.mjs';
import { setTwoFreeMemory } from '../server/agents/two.mjs';
import { sendErrand, getErrand, setErrandPartChars } from '../server/agents/errands.mjs';
import { resetAgentRunner, setAgentRunner } from '../server/arrange.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { askFor, getAsked, closeAsked } from '../server/team/asked.mjs';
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
    setErrandPartChars(null);
    await Promise.all([...servers].map((srv) => srv.close().catch(() => {})));
    servers.clear();
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-earlier-left-out-'));
setTwoFreeMemory(() => 64 * 1024 ** 3);

async function writeThreeChapterBook(dir, slug = 'beacon', title = 'The Beacon Log') {
  const workId = `w-${slug}`;
  const chapters = [
    {
      title: 'Chapter One',
      blocks: [
        'The keeper trimmed the wick before the fog bank reached the breakwater stone.',
      ],
    },
    {
      title: 'Chapter Two',
      blocks: [
        'In the lower gallery the brass gauge carried a clear hairline notch along the south rim.',
      ],
    },
    {
      title: 'Chapter Three',
      blocks: [
        'At daybreak the tender anchored beside the timber slipway with fresh crates of oil.',
      ],
    },
  ];
  const textIds = [];
  for (let i = 0; i < chapters.length; i++) {
    const textId = `t-${slug}-${i + 1}`;
    textIds.push(textId);
    await atomicWriteJson(path.join(dir, 'books', workId, 'text', `${String(i + 1).padStart(3, '0')}.json`), {
      id: textId,
      workId,
      n: i + 1,
      title: chapters[i].title,
      form: 'prose',
      footnotes: [],
      blocks: chapters[i].blocks.map((text, n) => ({ id: `${textId}:${n}`, n, kind: 'p', text })),
    });
  }
  await atomicWriteJson(path.join(dir, 'books', workId, 'meta.json'), {
    id: workId,
    title,
    author: 'N. Ferry',
    textIds,
    anchorTexts: textIds,
  });
  return { workId, textIds };
}

async function writeThreeChapterManuscript(dir, id = 'ms-causeway') {
  const msDir = path.join(dir, 'manuscripts', id);
  const noteDir = path.join(dir, 'memory', 'notes', 'Causeway', 'People');
  await fs.mkdir(msDir, { recursive: true });
  await fs.mkdir(noteDir, { recursive: true });
  await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
    id,
    title: 'Causeway Draft',
    kind: 'novel',
    chapters: [
      { id: `${id}/01`, n: 1, title: 'The Pier', file: '01-pier.md' },
      { id: `${id}/02`, n: 2, title: 'The Weir', file: '02-weir.md' },
      { id: `${id}/03`, n: 3, title: 'The Crossing', file: '03-crossing.md' },
    ],
  });
  await fs.writeFile(path.join(msDir, '01-pier.md'), 'Maren tied the skiff beside the granite steps before dusk.\n', 'utf8');
  await fs.writeFile(path.join(msDir, '02-weir.md'), 'Tomas hid the copper seal under the timber sluice gate.\n', 'utf8');
  await fs.writeFile(path.join(msDir, '03-crossing.md'), 'At sunrise the ferryman waited near the east marker post.\n', 'utf8');
  await fs.writeFile(path.join(noteDir, 'Tomas.md'), 'Tomas carries the spare brass key from the mill.\n', 'utf8');
  await fs.writeFile(path.join(noteDir, 'Maren.md'), 'Maren charted the channel shoals every autumn.\n', 'utf8');
  await atomicWriteJson(path.join(msDir, 'belongs.json'), { folders: ['Causeway'] });
  return id;
}

async function openArchive(name) {
  const dir = path.join(root, name);
  await ensureArchiveLayout(dir);
  const book = await writeThreeChapterBook(dir);
  const msId = await writeThreeChapterManuscript(dir);
  return { dir, book, msId };
}

async function waitFor(fn, { timeoutMs = 8000, label = 'condition' } = {}) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function apiJson(url, method = 'GET', body = null, token = '') {
  const headers = {};
  if (token) headers['X-Alexandria-Token'] = token;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

// 1. Ordinary Reader conversation: ask on ch1, ask on ch2, leave ch2 out, ask on ch3 -> ch2 Q&A omitted; put back -> restored.
await check('Reader conversation drops turns from a chapter left out later and restores them when put back', async () => {
  const { dir, book } = await openArchive('reader-conv');
  const [ch1, ch2, ch3] = book.textIds;
  const prompts = [];
  let turnN = 0;
  setConversationRunner(async ({ prompt }) => {
    turnN += 1;
    prompts.push(String(prompt || ''));
    if (turnN === 1) return 'ANSWER_CH1_KEEPER_WICK';
    if (turnN === 2) return 'ANSWER_CH2_BRASS_GAUGE';
    return `ANSWER_FOLLOW_${turnN}`;
  });

  const t1 = await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'reader',
    prompt: 'FIRST_Q_MARIGOLD What is the keeper doing?',
    anchor: { workId: book.workId, textId: ch1, ref: `${ch1}:0` },
  });
  const threadId = t1.thread.id;

  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'reader',
    threadId,
    prompt: 'SECOND_Q_ZEBRA Why is the gauge notched?',
    anchor: { workId: book.workId, textId: ch2, ref: `${ch2}:0` },
  });

  await setBookLeftOut(dir, book.workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: true });

  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'reader',
    threadId,
    prompt: 'THIRD_Q_SLIPWAY What arrives at daybreak?',
    anchor: { workId: book.workId, textId: ch3, ref: `${ch3}:0` },
  });

  const afterLeftOut = prompts.at(-1);
  assert.ok(afterLeftOut.includes('FIRST_Q_MARIGOLD'), 'chapter 1 question stays in later turn');
  assert.ok(afterLeftOut.includes('ANSWER_CH1_KEEPER_WICK'), 'chapter 1 answer stays in later turn');
  assert.ok(!afterLeftOut.includes('SECOND_Q_ZEBRA'), 'chapter 2 question must not be sent after ch2 is left out');
  assert.ok(!afterLeftOut.includes('ANSWER_CH2_BRASS_GAUGE'), 'chapter 2 answer must not be sent after ch2 is left out');

  // Bring chapter 2 back in: its turn may go along again.
  await setBookLeftOut(dir, book.workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: false });

  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'reader',
    threadId,
    prompt: 'FOURTH_Q_RESTORED Summarize what we noticed earlier.',
    anchor: { workId: book.workId, textId: ch3, ref: `${ch3}:0` },
  });

  const afterPutBack = prompts.at(-1);
  assert.ok(afterPutBack.includes('SECOND_Q_ZEBRA'), 'chapter 2 question returns when ch2 is put back');
  assert.ok(afterPutBack.includes('ANSWER_CH2_BRASS_GAUGE'), 'chapter 2 answer returns when ch2 is put back');
});

// 2. Studio Ask: same ask -> leave out -> ask -> put back cycle on a manuscript.
await check('Studio Ask drops turns from a manuscript chapter left out later and restores them when put back', async () => {
  const { dir, msId } = await openArchive('studio-ask');
  const prompts = [];
  let turnN = 0;
  setConversationRunner(async ({ prompt }) => {
    turnN += 1;
    prompts.push(String(prompt || ''));
    if (turnN === 1) return 'STUDIO_ANS_CH1_SKIFF';
    if (turnN === 2) return 'STUDIO_ANS_CH2_COPPER_SEAL';
    return `STUDIO_ANS_${turnN}`;
  });

  const t1 = await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    prompt: 'STUDIO_Q1_PIER How does the pier opening read?',
    anchor: { workId: msId, ref: `${msId}/01` },
  });
  const threadId = t1.thread.id;

  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    threadId,
    prompt: 'STUDIO_Q2_WEIR Why does Tomas hide the seal?',
    anchor: { workId: msId, ref: `${msId}/02` },
  });

  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: true });

  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    threadId,
    prompt: 'STUDIO_Q3_CROSSING Does the sunrise beat work?',
    anchor: { workId: msId, ref: `${msId}/03` },
  });

  const afterLeftOut = prompts.at(-1);
  assert.ok(afterLeftOut.includes('STUDIO_Q1_PIER'), 'open chapter 1 question stays in Studio Ask');
  assert.ok(afterLeftOut.includes('STUDIO_ANS_CH1_SKIFF'), 'open chapter 1 answer stays in Studio Ask');
  assert.ok(!afterLeftOut.includes('STUDIO_Q2_WEIR'), 'left-out chapter 2 question omitted in Studio Ask');
  assert.ok(!afterLeftOut.includes('STUDIO_ANS_CH2_COPPER_SEAL'), 'left-out chapter 2 answer omitted in Studio Ask');

  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: false });

  await runConversationTurn(dir, {
    agent: 'claude',
    model: 'sonnet',
    place: 'studio',
    threadId,
    prompt: 'STUDIO_Q4_BACK Tie the earlier thoughts together.',
    anchor: { workId: msId, ref: `${msId}/03` },
  });

  const afterPutBack = prompts.at(-1);
  assert.ok(afterPutBack.includes('STUDIO_Q2_WEIR'), 'chapter 2 question returns in Studio Ask after put back');
  assert.ok(afterPutBack.includes('STUDIO_ANS_CH2_COPPER_SEAL'), 'chapter 2 answer returns in Studio Ask after put back');
});

// 3. Ask Two: round on ch1, round on ch2, leave ch2 out -> round 2 question and answers omitted; put back -> restored.
await check('Ask Two drops both question and answers of a round whose chapter is left out and restores them when put back', async () => {
  const { dir, book } = await openArchive('ask-two');
  const [ch1, ch2, ch3] = book.textIds;
  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;
  const isRead = (p) => p.includes('"say":"agree"');

  const prompts = [];
  setConversationRunner(async ({ prompt }) => {
    const p = String(prompt || '');
    prompts.push({ read: isRead(p), prompt: p });
    if (isRead(p)) {
      return JSON.stringify({ claims: [{ id: 'c1', say: 'agree', why: 'Consistent with the passage.', evidence: [] }] });
    }
    if (p.includes('TWO_Q2_GAUGE')) {
      return JSON.stringify({
        claims: [{
          text: 'TWO_ANS2_GAUGE The brass gauge has a hairline notch along the south rim.',
          evidence: [{ ref: `${ch2}:0`, quote: 'brass gauge carried a clear hairline notch' }],
        }],
      });
    }
    if (p.includes('TWO_Q1_WICK')) {
      return JSON.stringify({
        claims: [{
          text: 'TWO_ANS1_WICK The keeper trimmed the wick before the fog bank arrived.',
          evidence: [{ ref: `${ch1}:0`, quote: 'keeper trimmed the wick before the fog' }],
        }],
      });
    }
    return JSON.stringify({
      claims: [{
        text: 'TWO_ANS3_TENDER The tender anchored with oil crates at daybreak.',
        evidence: [{ ref: `${ch3}:0`, quote: 'tender anchored beside the timber slipway' }],
      }],
    });
  });

  const waitDone = async (id) => waitFor(async () => {
    const r = await apiJson(`${base}/api/two/${encodeURIComponent(id)}`, 'GET', null, srv.token);
    if (r.json?.conversation && !r.json.conversation.running) return r.json.conversation;
    return null;
  }, { label: `Ask Two ${id} idle` });

  const r1 = await apiJson(`${base}/api/two`, 'POST', {
    agents: ['claude', 'codex'],
    prompt: 'TWO_Q1_WICK What did the keeper do first?',
    anchor: { workId: book.workId, textId: ch1, ref: `${ch1}:0` },
    place: 'reader',
  }, srv.token);
  assert.equal(r1.status, 202);
  const id = r1.json.conversation.id;
  await waitDone(id);

  const r2 = await apiJson(`${base}/api/two/${encodeURIComponent(id)}/go-on`, 'POST', {
    prompt: 'TWO_Q2_GAUGE What marks the lower gallery gauge?',
    anchor: { workId: book.workId, textId: ch2, ref: `${ch2}:0` },
  }, srv.token);
  assert.equal(r2.status, 202);
  await waitDone(id);

  await setBookLeftOut(dir, book.workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: true });
  prompts.length = 0;

  const r3 = await apiJson(`${base}/api/two/${encodeURIComponent(id)}/go-on`, 'POST', {
    prompt: 'TWO_Q3_SLIPWAY What reaches the slipway?',
    anchor: { workId: book.workId, textId: ch3, ref: `${ch3}:0` },
  }, srv.token);
  assert.equal(r3.status, 202);
  await waitDone(id);

  const ans3 = prompts.filter((x) => !x.read).map((x) => x.prompt);
  assert.ok(ans3.length >= 2, 'round 3 ran stand-in answer calls');
  for (const p of ans3) {
    assert.ok(!p.includes('TWO_Q2_GAUGE'), 'left-out round 2 question must not be sent in Ask Two');
    assert.ok(!p.includes('TWO_ANS2_GAUGE'), 'left-out round 2 answer must not be sent in Ask Two');
  }
  assert.ok(ans3.some((p) => p.includes('TWO_Q1_WICK')), 'open round 1 stays in Ask Two');

  await setBookLeftOut(dir, book.workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: false });
  prompts.length = 0;

  const r4 = await apiJson(`${base}/api/two/${encodeURIComponent(id)}/go-on`, 'POST', {
    prompt: 'TWO_Q4_BACK Look across everything we asked.',
    anchor: { workId: book.workId, textId: ch3, ref: `${ch3}:0` },
  }, srv.token);
  assert.equal(r4.status, 202);
  await waitDone(id);

  const ans4 = prompts.filter((x) => !x.read).map((x) => x.prompt);
  assert.ok(ans4.some((p) => p.includes('TWO_Q2_GAUGE') && p.includes('TWO_ANS2_GAUGE')), 'round 2 returns in Ask Two after put back');
});

// 4. Errands: chapter left out mid-errand is neither sent in reading nor included via standing findings; put back restores it.
await check('Errands drop findings from a chapter left out later and restore them when put back', async () => {
  const { dir, book } = await openArchive('errands-left-out');
  const [ch1, ch2, ch3] = book.textIds;
  setErrandPartChars(140);

  let answerPromptWhenLeftOut = '';
  let leftOutDone = false;
  setConversationRunner(async ({ prompt }) => {
    const p = String(prompt || '');
    if (p.includes('Below are your findings')) {
      answerPromptWhenLeftOut = p;
      return JSON.stringify({ answered: 'yes', claims: [{ text: 'The keeper tended the lamp.', findings: ['f1'] }] });
    }
    if (p.includes(ch1)) {
      return JSON.stringify({
        findings: [{
          text: 'ERRAND_FINDING_CH1 The keeper trimmed the wick.',
          evidence: [{ ref: `${ch1}:0`, quote: 'keeper trimmed the wick before the fog' }],
        }],
      });
    }
    if (p.includes(ch2)) {
      // Leave ch2 out immediately after reading it, before the final answer call runs.
      if (!leftOutDone) {
        leftOutDone = true;
        await setBookLeftOut(dir, book.workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: true });
      }
      return JSON.stringify({
        findings: [{
          text: 'ERRAND_FINDING_CH2 The brass gauge has a hairline notch.',
          evidence: [{ ref: `${ch2}:0`, quote: 'brass gauge carried a clear hairline notch' }],
        }],
      });
    }
    return JSON.stringify({
      findings: [{
        text: 'ERRAND_FINDING_CH3 The tender anchored with oil crates.',
        evidence: [{ ref: `${ch3}:0`, quote: 'tender anchored beside the timber slipway' }],
      }],
    });
  });

  const started = await sendErrand(dir, {
    agent: 'claude',
    works: [book.workId],
    question: 'Track the lamp maintenance across the book.',
  });
  await waitFor(async () => {
    const e = await getErrand(dir, started.id);
    return e?.state === 'done' ? e : null;
  }, { label: 'errand completion' });

  assert.ok(answerPromptWhenLeftOut.includes('ERRAND_FINDING_CH1'), 'open chapter 1 finding sent to answer call');
  assert.ok(!answerPromptWhenLeftOut.includes('ERRAND_FINDING_CH2'), 'left-out chapter 2 finding must not be sent to answer call');
  assert.ok(!answerPromptWhenLeftOut.includes('hairline notch'), 'left-out chapter 2 quote must not be sent to answer call');

  // A new errand started while ch2 is left out skips ch2 during planning.
  const seenReadingPrompts = [];
  setConversationRunner(async ({ prompt }) => {
    const p = String(prompt || '');
    if (p.includes('Below are your findings')) {
      return JSON.stringify({ answered: 'yes', claims: [{ text: 'Only open chapters read.', findings: ['f1'] }] });
    }
    seenReadingPrompts.push(p);
    return JSON.stringify({ findings: [] });
  });
  const second = await sendErrand(dir, {
    agent: 'claude',
    works: [book.workId],
    question: 'Check every open chapter.',
  });
  await waitFor(async () => {
    const e = await getErrand(dir, second.id);
    return e?.state === 'done' ? e : null;
  }, { label: 'second errand completion' });
  assert.ok(seenReadingPrompts.every((p) => !p.includes('hairline notch')), 'new errand skips left-out chapter 2');

  // Put ch2 back in: a new errand reads ch2 again.
  await setBookLeftOut(dir, book.workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: false });
  seenReadingPrompts.length = 0;
  const third = await sendErrand(dir, {
    agent: 'claude',
    works: [book.workId],
    question: 'Check every open chapter again.',
  });
  await waitFor(async () => {
    const e = await getErrand(dir, third.id);
    return e?.state === 'done' ? e : null;
  }, { label: 'third errand completion' });
  assert.ok(seenReadingPrompts.some((p) => p.includes('hairline notch')), 'new errand reads chapter 2 again after put back');
});

// 5. Team follow-ups: earlier work that read a chapter or note is omitted once left out, and returns when put back.
await check('Team follow-ups omit earlier work whose chapter or note is left out and restore it when put back', async () => {
  const { dir, msId } = await openArchive('team-followups');
  const prompts = [];
  setConversationRunner(async ({ prompt }) => {
    const p = String(prompt || '');
    prompts.push(p);
    if (p.includes('TEAM_ASK_CH2_WEIR')) {
      return JSON.stringify({ say: 'TEAM_SAY_CH2_COPPER_SEAL Noted the sluice gate.', changes: [], proposals: [], notes: [], saw: [] });
    }
    return JSON.stringify({ say: 'TEAM_SAY_FOLLOW Checked the crossing.', changes: [], proposals: [], notes: [], saw: [] });
  });

  const first = await askFor(dir, msId, {
    agent: 'claude',
    about: { n: 2 },
    ask: 'TEAM_ASK_CH2_WEIR Check the sluice detail in chapter 2.',
  });
  await waitFor(async () => {
    const w = await getAsked(dir, msId, first.id);
    return w?.state === 'done' ? w : null;
  }, { label: 'first team work' });

  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: true });
  prompts.length = 0;

  const followLeftOut = await askFor(dir, msId, {
    agent: 'claude',
    about: { n: 3 },
    after: first.id,
    ask: 'Check how chapter 3 follows.',
  });
  await waitFor(async () => {
    const w = await getAsked(dir, msId, followLeftOut.id);
    return w?.state === 'done' ? w : null;
  }, { label: 'follow-up team work while left out' });

  assert.ok(prompts.length >= 1, 'follow-up ran');
  assert.ok(!prompts[0].includes('TEAM_ASK_CH2_WEIR'), 'earlier request on left-out chapter 2 omitted from <before>');
  assert.ok(!prompts[0].includes('TEAM_SAY_CH2_COPPER_SEAL'), 'earlier answer on left-out chapter 2 omitted from <before>');

  // Bring chapter 2 back in: earlier work goes along again.
  await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Weir', leaveOut: false });
  prompts.length = 0;

  const followPutBack = await askFor(dir, msId, {
    agent: 'claude',
    about: { n: 3 },
    after: first.id,
    ask: 'Check how chapter 3 follows now.',
  });
  await waitFor(async () => {
    const w = await getAsked(dir, msId, followPutBack.id);
    return w?.state === 'done' ? w : null;
  }, { label: 'follow-up team work after put back' });

  assert.ok(prompts[0].includes('TEAM_ASK_CH2_WEIR'), 'earlier request returns after put back');
  assert.ok(prompts[0].includes('TEAM_SAY_CH2_COPPER_SEAL'), 'earlier answer returns after put back');
  await closeAsked(dir);
});

// 6. arrange.mjs passes leftOutWorkId for open book, open manuscript, and manuscript note, and MCP honors it.
await check('arrange.mjs passes the open book or manuscript to its tools and MCP enforces leave-outs', async () => {
  const { dir, book, msId } = await openArchive('arrange-mcp');
  const [ch1, ch2] = book.textIds;
  const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  servers.add(srv);
  const base = `http://127.0.0.1:${srv.port}`;

  const receivedIds = [];
  setAgentRunner(async ({ leftOutWorkId }) => {
    receivedIds.push(leftOutWorkId);
    return JSON.stringify({ say: 'Done.', do: [{ verb: 'theme.switch', params: { theme: 'mordant', light: 'night' } }] });
  });

  // Reader with openText.id = chapter text id -> resolves to w-beacon.
  const rBook = await apiJson(`${base}/api/arrange`, 'POST', {
    agent: 'claude',
    place: 'reader',
    request: 'Make it night.',
    state: { openText: { id: ch1, title: 'Chapter One', workTitle: 'The Beacon Log' } },
  }, srv.token);
  assert.equal(rBook.status, 200);
  assert.equal(receivedIds.at(-1), book.workId, 'arrange resolves reader openText.id to book workId');

  // Studio with openText.id = manuscript chapter -> resolves to ms-causeway.
  const rMs = await apiJson(`${base}/api/arrange`, 'POST', {
    agent: 'claude',
    place: 'studio',
    request: 'Make it night.',
    state: { openText: { id: `${msId}/01`, title: 'The Pier', workTitle: 'Causeway Draft' } },
  }, srv.token);
  assert.equal(rMs.status, 200);
  assert.equal(receivedIds.at(-1), msId, 'arrange resolves studio openText.id to manuscript id');

  // Notes with openNote owned by ms-causeway -> resolves to ms-causeway.
  const rNote = await apiJson(`${base}/api/arrange`, 'POST', {
    agent: 'claude',
    place: 'notes',
    request: 'Make it night.',
    state: { openNote: 'Causeway/People/Maren.md' },
  }, srv.token);
  assert.equal(rNote.status, 200);
  assert.equal(receivedIds.at(-1), msId, 'arrange resolves owned note to manuscript id');

  // Verify MCP dispatcher scoped by that leftOutWorkId honors ch2 leave-out and put-back.
  await setBookLeftOut(dir, book.workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: true });
  const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude', external: false, leftOutWorkId: receivedIds[0] });
  try {
    const readLeftOut = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'read_passage', arguments: { ref: `${ch2}:0` } },
    });
    assert.ok(!JSON.stringify(readLeftOut).includes('hairline notch'), 'arrange MCP tool omits left-out chapter');

    await setBookLeftOut(dir, book.workId, { ref: ch2, kind: 'chapter', label: 'Chapter Two', leaveOut: false });
    const readPutBack = await mcp.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'read_passage', arguments: { ref: `${ch2}:0` } },
    });
    assert.ok(JSON.stringify(readPutBack).includes('hairline notch'), 'arrange MCP tool reads chapter again after put back');
  } finally {
    mcp.close();
  }
});

try { await closeArchiveIndex(root); } catch {}
try { closeAllNoteIndexes(); } catch {}
await fs.rm(root, { recursive: true, force: true }).catch(() => {});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
