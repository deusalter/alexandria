#!/usr/bin/env node
// Earlier turns, tools, and background runs follow what each book allows now.
// Stand-in agents only; no real CLI is ever invoked.

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { runConversationTurn, getConversation, saveThreadRecord } from '../server/agents/threads.mjs';
import { setTwoFreeMemory } from '../server/agents/two.mjs';
import { sendErrand, getErrand } from '../server/agents/errands.mjs';
import { composeMorning, morningBrief } from '../server/morning.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { addMemoryEntry, recordOutbound, selectRelevantMemory, setExclusion } from '../server/memory/index.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { createProject, createResearchNote } from '../server/scholar/notes.mjs';
import { createSource } from '../server/scholar/sources.mjs';
import { resetTableProposalRunner, runTableProposals, setTableProposalRunner } from '../server/scholar/table.mjs';
import { putState } from '../server/writes.mjs';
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
    resetTableProposalRunner();
    await Promise.all([...servers].map((srv) => srv.close().catch(() => {})));
    servers.clear();
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-earlier-now-'));
setTwoFreeMemory(() => 64 * 1024 ** 3);

async function writeBook(dir, slug, title, chapters) {
  const workId = `w-${slug}`;
  const textIds = [];
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const textId = `t-${slug}-${i + 1}`;
    textIds.push(textId);
    await atomicWriteJson(path.join(dir, 'books', workId, 'text', `${String(i + 1).padStart(3, '0')}.json`), {
      id: textId,
      workId,
      n: i + 1,
      title: ch.title || `Chapter ${i + 1}`,
      form: 'prose',
      footnotes: [],
      blocks: ch.blocks.map((text, n) => ({ id: `${textId}:${n}`, n, kind: 'p', text })),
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

async function writeManuscript(dir, id = 'ms-harbour') {
  const msDir = path.join(dir, 'manuscripts', id);
  const noteDir = path.join(dir, 'memory', 'notes', 'Harbour', 'People');
  await fs.mkdir(msDir, { recursive: true });
  await fs.mkdir(noteDir, { recursive: true });
  await atomicWriteJson(path.join(msDir, 'manuscript.json'), {
    id,
    title: 'Harbour Notes',
    kind: 'novel',
    chapters: [
      { id: `${id}/01`, n: 1, title: 'The Wharf', file: '01-wharf.md' },
      { id: `${id}/02`, n: 2, title: 'The Lock', file: '02-lock.md' },
    ],
  });
  await fs.writeFile(path.join(msDir, '01-wharf.md'), 'Clara checked the iron winch at dusk.\n', 'utf8');
  await fs.writeFile(path.join(msDir, '02-lock.md'), 'Bramwell hid the brass ledger inside the sluice house.\n', 'utf8');
  await fs.writeFile(path.join(noteDir, 'Bramwell.md'), 'Bramwell keeps the second key under the slate step.\n', 'utf8');
  await fs.writeFile(path.join(noteDir, 'Clara.md'), 'Clara worked the northern pier for ten winters.\n', 'utf8');
  await atomicWriteJson(path.join(msDir, 'belongs.json'), { folders: ['Harbour'] });
  return id;
}

async function openArchive(name) {
  const dir = path.join(root, name);
  await ensureArchiveLayout(dir);
  await writeBook(dir, 'lantern', 'The Lantern Log', [
    {
      title: 'First Watch',
      blocks: [
        'The keeper trimmed the wick before the fog bank reached the breakwater.',
        'At midnight the oil gauge still read half a measure above the brass ring.',
      ],
    },
    {
      title: 'Second Watch',
      blocks: [
        'In the lower gallery the lens frame carried a hairline crack along the south bolt.',
      ],
    },
  ]);
  await writeBook(dir, 'cistern', 'The Cistern Ledger', [
    {
      title: 'Drainage',
      blocks: [
        'The mason sealed the limestone vault with tar and crushed brick before November.',
        'Seven bronze valves stood silent beneath the courtyard flagstones.',
      ],
    },
  ]);
  return dir;
}

try {
  await check('earlier human and agent turns anchored on a book that is later excluded are both omitted in follow-ups (new and already-saved threads)', async () => {
    const dir = await openArchive('conv-two-books');
    const seen = [];
    setConversationRunner(async ({ prompt }) => {
      seen.push(prompt);
      return 'Noted in the log.';
    });

    // Turn 1-2 on open Lantern Log (block 0)
    const r1 = await runConversationTurn(dir, {
      agent: 'claude',
      prompt: 'Does the keeper trim the wick before the fog?',
      anchor: { ref: 't-lantern-1:0', workId: 'w-lantern', textId: 't-lantern-1', quote: 'trimmed the wick' },
      place: 'reader',
      useMcp: false,
    });
    const threadId = r1.thread.id;

    // Turn 3-4 on Cistern Ledger (question uses no verbatim quote or ref ID from Cistern)
    await runConversationTurn(dir, {
      threadId,
      agent: 'claude',
      prompt: 'Could the mason have rushed the autumn repairs?',
      anchor: { ref: 't-cistern-1:0', workId: 'w-cistern', textId: 't-cistern-1', quote: 'sealed the limestone vault' },
      place: 'reader',
      useMcp: false,
    });

    // Now mark Cistern Ledger excluded.
    await setExclusion(dir, 'w-cistern', true, { label: 'The Cistern Ledger' });

    // Turn 5-6 back on open Lantern Log (block 1): turn-3 (human) AND turn-4 (agent) must both be omitted, while turn-1 stays.
    seen.length = 0;
    await runConversationTurn(dir, {
      threadId,
      agent: 'claude',
      prompt: 'What does the oil gauge read at midnight?',
      anchor: { ref: 't-lantern-1:1', workId: 'w-lantern', textId: 't-lantern-1', quote: 'half a measure above the brass ring' },
      place: 'reader',
      useMcp: false,
    });
    assert.equal(seen.length, 1);
    assert.ok(seen[0].includes('Does the keeper trim the wick before the fog?'), 'earlier open turn should stay');
    assert.ok(!seen[0].includes('rushed the autumn repairs'), 'earlier human turn anchored on excluded book must be omitted');

    // Simulate an already-saved thread predating turn.anchor (strip anchor from turns on disk).
    const saved = await getConversation(dir, threadId);
    for (const t of saved.turns) delete t.anchor;
    await saveThreadRecord(dir, saved);

    seen.length = 0;
    await runConversationTurn(dir, {
      threadId,
      agent: 'claude',
      prompt: 'And does the oil last until dawn?',
      anchor: { ref: 't-lantern-1:1', workId: 'w-lantern', textId: 't-lantern-1', quote: 'half a measure above the brass ring' },
      place: 'reader',
      useMcp: false,
    });
    assert.equal(seen.length, 1);
    assert.ok(seen[0].includes('Does the keeper trim the wick before the fog?'), 'open turn on legacy thread stays');
    assert.ok(!seen[0].includes('rushed the autumn repairs'), 'legacy human turn anchored on excluded book must also be omitted');
  });

  await check('Ask Two drops earlier round question and answers once a book read in that round is excluded, while retry on an open book still works', async () => {
    const dir = await openArchive('two-earlier');
    const srv = await startServer({ archiveDir: dir, port: 0 });
    servers.add(srv);
    const call = async (method, url, body) => {
      const res = await fetch(`http://${srv.host}:${srv.port}${url}`, {
        method,
        headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
        ...(method === 'GET' ? {} : { body: JSON.stringify(body || {}) }),
      });
      return { status: res.status, body: await res.json() };
    };
    const until = async (id) => {
      for (let i = 0; i < 400; i++) {
        const c = (await call('GET', `/api/two/${id}`)).body.conversation;
        if (!c.running) return c;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error('Ask Two did not finish');
    };

    const isRead = (p) => p.includes('"say":"agree"');
    const seen = [];
    setConversationRunner(async ({ agent, prompt }) => {
      seen.push({ agent, read: isRead(prompt), prompt });
      if (isRead(prompt)) {
        return JSON.stringify({ claims: [{ id: 'c1', say: 'cannot say', why: 'Not settled.' }] });
      }
      return JSON.stringify({
        claims: [{
          text: `${agent} notes the wick and the vault.`,
          evidence: [{ ref: 't-lantern-1:0', quote: 'trimmed the wick before the fog bank' }],
        }],
      });
    });

    // Round 1 touches both Lantern and Cistern (unanchored search).
    const r1 = await call('POST', '/api/two', {
      agents: ['claude', 'codex'],
      prompt: 'How do the keeper and the mason prepare before winter?',
    });
    assert.equal(r1.status, 202);
    const id = r1.body.conversation.id;
    await until(id);

    // Exclude Cistern, then go on with a follow-up about Lantern.
    await setExclusion(dir, 'w-cistern', true, { label: 'The Cistern Ledger' });
    seen.length = 0;
    const r2 = await call('POST', `/api/two/${id}/go-on`, { prompt: 'Does the keeper trim the wick?' });
    assert.equal(r2.status, 202);
    await until(id);
    const ans = seen.filter((s) => !s.read);
    assert.equal(ans.length, 2);
    for (const s of ans) {
      assert.ok(!s.prompt.includes('How do the keeper and the mason prepare'), 'earlier round question must be omitted when its round drew on excluded book');
      assert.ok(!s.prompt.includes('notes the wick and the vault'), 'earlier round answers must be omitted');
    }

    // Retry scenario: Round 1 anchored on open Lantern (with Cistern also found), codex fails, Cistern is excluded, retry still works.
    await setExclusion(dir, 'w-cistern', false);
    let failCodex = true;
    seen.length = 0;
    setConversationRunner(async ({ agent, prompt }) => {
      seen.push({ agent, read: isRead(prompt), prompt });
      if (failCodex && agent === 'codex') throw new Error('temporary failure');
      if (isRead(prompt)) return JSON.stringify({ claims: [{ id: 'c1', say: 'agree', why: 'Consistent.' }] });
      return JSON.stringify({ claims: [{ text: 'The wick was trimmed.', evidence: [{ ref: 't-lantern-1:0', quote: 'trimmed the wick before the fog bank' }] }] });
    });
    const r3 = await call('POST', '/api/two', {
      agents: ['claude', 'codex'],
      prompt: 'Did the keeper check the wick and the mason the vault?',
      anchor: { ref: 't-lantern-1:0', workId: 'w-lantern', textId: 't-lantern-1', quote: 'trimmed the wick' },
    });
    assert.equal(r3.status, 202);
    const retryId = r3.body.conversation.id;
    await until(retryId);

    await setExclusion(dir, 'w-cistern', true, { label: 'The Cistern Ledger' });
    failCodex = false;
    seen.length = 0;
    const retried = await call('POST', `/api/two/${retryId}/go-on`, {});
    assert.equal(retried.status, 202);
    const afterRetry = await until(retryId);
    assert.equal(afterRetry.turns[2].status, 'done', 'retry on open anchor should complete after excluding secondary book');
    assert.ok(seen.every((s) => !s.prompt.includes('limestone vault')), 'excluded book passage must not be sent on retry');
  });

  await check('Errands drops any finding that rests partly on a chapter excluded before synthesis', async () => {
    const dir = await openArchive('errand-partial');
    const seen = [];
    let readCount = 0;
    setConversationRunner(async ({ prompt }) => {
      seen.push(prompt);
      if (prompt.includes('"findings"')) {
        readCount += 1;
        // Return two findings: one citing both ch1 and ch2, one citing only ch1.
        await setExclusion(dir, 't-lantern-2', true, { label: 'Second Watch' });
        return JSON.stringify({
          findings: [
            {
              text: 'Mixed finding mentioning the hairline crack in the lens frame.',
              evidence: [
                { ref: 't-lantern-1:0', quote: 'trimmed the wick before the fog bank' },
                { ref: 't-lantern-2:0', quote: 'carried a hairline crack along the south bolt' },
              ],
            },
            {
              text: 'Clean finding about the oil gauge reading.',
              evidence: [
                { ref: 't-lantern-1:1', quote: 'half a measure above the brass ring' },
              ],
            },
          ],
        });
      }
      return JSON.stringify({
        answered: 'yes',
        claims: [{ text: 'The oil gauge stayed half a measure above the ring.', findings: ['f2'] }],
      });
    });

    const errand = await sendErrand(dir, {
      agent: 'claude',
      works: ['w-lantern'],
      question: 'What was the state of the lamp?',
    });
    for (let i = 0; i < 300; i++) {
      const cur = await getErrand(dir, errand.id);
      if (cur.state === 'done' || cur.state === 'stopped') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const synthPrompt = seen.find((p) => p.includes('"claims"'));
    assert.ok(synthPrompt, 'synthesis call should run');
    assert.ok(!synthPrompt.includes('hairline crack'), 'finding partly citing excluded chapter must be dropped completely');
    assert.ok(synthPrompt.includes('Clean finding about the oil gauge reading'), 'open-only finding stays');
    assert.ok(readCount >= 1);
  });

  await check('Morning omits an individually excluded block and drops prior morning questions about an excluded book', async () => {
    const dir = await openArchive('morning-block');
    await putState(dir, { key: 'last.reader', value: 't-lantern-1' });
    await putState(dir, { key: 'place.w-lantern', value: { textId: 't-lantern-1', block: 't-lantern-1:1', at: 0 } });
    await setExclusion(dir, 't-lantern-1:0', true, { label: 'First block' });

    const brief = await morningBrief(dir, { now: Date.UTC(2026, 11, 30, 12, 0, 0) });
    assert.ok(brief, 'morningBrief should return open block');
    assert.ok(brief.text.includes('half a measure above the brass ring'), 'open block stays');
    assert.ok(!brief.text.includes('trimmed the wick'), 'individually excluded block must not be sent');

    // Now compose a morning page on open Lantern, then exclude Lantern whole and check next day's brief.
    await setExclusion(dir, 't-lantern-1:0', false);
    const seen = [];
    await composeMorning(dir, {
      day: '2026-12-29',
      agent: 'claude',
      date: '2026-12-29',
      now: Date.UTC(2026, 11, 29, 12, 0, 0),
      runner: async ({ prompt }) => {
        seen.push(prompt);
        if (prompt.includes('"assumes"')) return JSON.stringify({ assumes: [], wrong: null });
        return JSON.stringify({
          lead: 'reading',
          side: 'left',
          order: ['question'],
          passage: null,
          question: { about: '1', text: 'Why did the keeper check the wick before fog?' },
        });
      },
    });
    await setExclusion(dir, 'w-lantern', true, { label: 'The Lantern Log' });
    const nextBrief = await morningBrief(dir, { now: Date.UTC(2026, 11, 30, 12, 0, 0) });
    assert.ok(!nextBrief || !nextBrief.text.includes('Why did the keeper check the wick'), 'earlier morning question on excluded book must not carry over');
  });

  await check('Team follow-up omits an earlier work run whose MCP tool read a book that is now excluded', async () => {
    const dir = await openArchive('team-mcp-book');
    const msId = await writeManuscript(dir);
    const srv = await startServer({ archiveDir: dir, port: 0 });
    servers.add(srv);
    const call = async (method, url, body) => {
      const res = await fetch(`http://${srv.host}:${srv.port}${url}`, {
        method,
        headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
        ...(method === 'GET' ? {} : { body: JSON.stringify(body || {}) }),
      });
      return { status: res.status, body: await res.json() };
    };
    const until = async (id) => {
      for (let i = 0; i < 400; i++) {
        const cur = (await call('GET', `/api/manuscripts/${msId}/asked/${id}`)).body.asked;
        if (cur.state !== 'running') return cur;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error('asked did not settle');
    };

    const seen = [];
    setConversationRunner(async ({ prompt }) => {
      seen.push(prompt);
      const sign = /@@[0-9a-f]+/.exec(prompt)?.[0] || '@@test';
      if (seen.length === 1) {
        // Record an MCP read of w-cistern during run 1 (as MCP read_passage writes to outbound.jsonl).
        await recordOutbound(dir, {
          agent: 'claude',
          purpose: 'mcp:read_passage',
          place: 'mcp',
          source: 'in-app-mcp',
          tool: 'read_passage',
          items: [{ ref: 't-cistern-1:0', workId: 'w-cistern', kind: 'block', title: 'The Cistern Ledger', text: 'The mason sealed the limestone vault.' }],
        });
        return `${sign} say\nFirst run noted the vault detail.\n${sign} end`;
      }
      return `${sign} say\nSecond run checked the wharf.\n${sign} end`;
    });

    const a1 = await call('POST', `/api/manuscripts/${msId}/asked`, {
      agent: 'claude',
      about: { n: 1 },
      ask: 'Check the wharf winch timing.',
      reads: { chapters: [1], notes: [] },
    });
    assert.equal(a1.status, 202, JSON.stringify(a1.body));
    const r1 = await until(a1.body.asked.id);
    assert.equal(r1.state, 'done');

    // Close w-cistern, then follow up on a1.
    await setExclusion(dir, 'w-cistern', true, { label: 'The Cistern Ledger' });
    const a2 = await call('POST', `/api/manuscripts/${msId}/asked`, {
      agent: 'claude',
      about: { n: 1 },
      after: r1.id,
      ask: 'Tighten the opening sentence.',
      reads: { chapters: [1], notes: [] },
    });
    assert.equal(a2.status, 202, JSON.stringify(a2.body));
    const r2 = await until(a2.body.asked.id);
    assert.equal(r2.state, 'done');
    assert.equal(seen.length, 2);
    assert.ok(!seen[1].includes('First run noted the vault detail'), 'earlier work that read now-excluded book must not go along');
    assert.ok(!seen[1].includes('Check the wharf winch timing'), 'earlier work request must not go along either');
  });

  await check('Agents own memory drops entries citing an excluded book and refuses saving from an excluded earlier turn', async () => {
    const dir = await openArchive('agent-memory');
    await addMemoryEntry(dir, 'claude', {
      kind: 'interpretation',
      about: 'work',
      claim: 'The limestone vault was sealed before November.',
      evidence: [{ ref: 't-cistern-1:0', workId: 'w-cistern', textId: 't-cistern-1', quote: 'sealed the limestone vault with tar' }],
    }, { stands: true });

    const before = await selectRelevantMemory(dir, 'claude', { prompt: 'limestone vault November' });
    assert.ok(before.some((e) => e.claim.includes('limestone vault')), 'memory visible while book is open');

    await setExclusion(dir, 'w-cistern', true, { label: 'The Cistern Ledger' });
    const after = await selectRelevantMemory(dir, 'claude', { prompt: 'limestone vault November' });
    assert.ok(!after.some((e) => e.claim.includes('limestone vault')), 'memory citing excluded book must be omitted');

    // Now test yourWords(): turn-3 on Cistern (open when asked) -> close Cistern -> turn-5 on Lantern says "Remember that."
    await setExclusion(dir, 'w-cistern', false);
    setConversationRunner(async () => 'Acknowledged.');
    const t1 = await runConversationTurn(dir, {
      agent: 'claude',
      prompt: 'Check the first watch.',
      anchor: { ref: 't-lantern-1:0', workId: 'w-lantern', textId: 't-lantern-1', quote: 'trimmed the wick' },
      place: 'reader',
      useMcp: false,
    });
    await runConversationTurn(dir, {
      threadId: t1.thread.id,
      agent: 'claude',
      prompt: 'Keep all answers about masonry brief and plain.',
      anchor: { ref: 't-cistern-1:0', workId: 'w-cistern', textId: 't-cistern-1', quote: 'sealed the limestone vault' },
      place: 'reader',
      useMcp: false,
    });
    await setExclusion(dir, 'w-cistern', true, { label: 'The Cistern Ledger' });
    setConversationRunner(async () => [
      'Noted.',
      '```json',
      JSON.stringify({ memory: [{ action: 'add', about: 'you', quote: 'Keep all answers about masonry brief and plain.' }] }),
      '```',
    ].join('\n'));
    const t3 = await runConversationTurn(dir, {
      threadId: t1.thread.id,
      agent: 'claude',
      prompt: 'Remember that.',
      anchor: { ref: 't-lantern-1:0', workId: 'w-lantern', textId: 't-lantern-1', quote: 'trimmed the wick' },
      place: 'reader',
      useMcp: false,
    });
    assert.equal(t3.memoryUpdates.length, 0, 'must not save memory from a turn anchored on a now-excluded book');
  });

  await check('Scholar table re-checks exclusions before each cell so a book excluded mid-run is never sent', async () => {
    const dir = await openArchive('scholar-midrun');
    const proj = await createProject(dir, { title: 'Harbour Study' });
    const q = await createResearchNote(dir, proj.id, { kind: 'question', title: 'How were structures prepared before winter?' });
    const s1 = await createSource(dir, { title: 'The Lantern Log', 'x-alexandria': { workId: 'w-lantern' } });
    const s2 = await createSource(dir, { title: 'The Cistern Ledger', 'x-alexandria': { workId: 'w-cistern' } });

    const seen = [];
    setTableProposalRunner(async ({ cell, prompt }) => {
      seen.push({ workId: cell.workId, prompt });
      if (cell.workId === 'w-lantern') {
        await setExclusion(dir, 'w-cistern', true, { label: 'The Cistern Ledger' });
      }
      return JSON.stringify({ found: false, reason: 'Checked.' });
    });

    const summary = await runTableProposals(dir, proj.id, {
      agent: 'claude',
      confirm: true,
      cells: [
        { rowKey: s1.id, questionId: q.id },
        { rowKey: s2.id, questionId: q.id },
      ],
    });
    assert.deepEqual(seen.map((s) => s.workId), ['w-lantern'], 'second book excluded mid-run must never be sent');
    assert.equal(summary.excluded, 1, 'second cell must be recorded as excluded');
  });

  await check('In-app archive tools respect per-book leave-outs while external archive tools follow only privacy', async () => {
    const dir = await openArchive('mcp-left-out');
    const msId = await writeManuscript(dir);
    await setBookLeftOut(dir, msId, { ref: `${msId}/02`, kind: 'chapter', label: 'The Lock', leaveOut: true });
    await setBookLeftOut(dir, msId, { ref: 'note:Harbour/People/Bramwell.md', kind: 'note', label: 'Bramwell', leaveOut: true });

    const inApp = createMcpDispatcher({ archiveDir: dir, agent: 'claude', external: false, leftOutWorkId: msId });
    const callTool = async (dispatcher, name, args) => {
      const resp = await dispatcher.handleMessage({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      return resp.result;
    };

    try {
      // In-app tools must block left-out chapter and left-out note while allowing open chapter and open note.
      const ch2 = await callTool(inApp, 'read_passage', { ref: `${msId}/02` });
      assert.equal(ch2.isError, true, 'in-app read_passage must block left-out chapter');
      const ch1 = await callTool(inApp, 'read_passage', { ref: `${msId}/01` });
      assert.ok(!ch1.isError && ch1.content[0].text.includes('iron winch'), 'in-app read_passage keeps open chapter');

      const overview = await callTool(inApp, 'read_passage', { ref: msId });
      assert.ok(!overview.isError && overview.content[0].text.includes(`${msId}/01`) && !overview.content[0].text.includes(`${msId}/02`), 'manuscript overview omits left-out chapter');

      const noteOut = await callTool(inApp, 'read_passage', { ref: 'note:Harbour/People/Bramwell.md' });
      assert.equal(noteOut.isError, true, 'in-app read_passage must block left-out note');
      const noteIn = await callTool(inApp, 'read_passage', { ref: 'note:Harbour/People/Clara.md' });
      assert.ok(!noteIn.isError && noteIn.content[0].text.includes('northern pier'), 'in-app read_passage keeps open note');

      const search = await callTool(inApp, 'search_archive', { query: 'Bramwell sluice brass ledger' });
      assert.ok(!search.content[0].text.includes('brass ledger') && !search.content[0].text.includes('second key'), 'in-app search_archive omits left-out chapter and note');

      const listed = await callTool(inApp, 'list_notes', { folder: 'Harbour/People' });
      assert.ok(listed.content[0].text.includes('Clara') && !listed.content[0].text.includes('Bramwell'), 'in-app list_notes omits left-out note');

      // Put back Bramwell note -> immediately readable again.
      await setBookLeftOut(dir, msId, { ref: 'note:Harbour/People/Bramwell.md', kind: 'note', label: 'Bramwell', leaveOut: false });
      const noteBack = await callTool(inApp, 'read_passage', { ref: 'note:Harbour/People/Bramwell.md' });
      assert.ok(!noteBack.isError && noteBack.content[0].text.includes('second key'), 'put-back note is readable again');

      // External MCP (no token, external: true) follows only privacy exclusions, NOT per-book leave-outs.
      await atomicWriteJson(path.join(dir, 'privacy', 'external.json'), {
        version: 1,
        enabled: true,
        scope: 'all',
        projects: [],
        agents: { claude: { connected: true, scope: 'all', projects: [] } },
      });
      const external = createMcpDispatcher({ archiveDir: dir, agent: 'claude', external: true, leftOutWorkId: msId });
      try {
        const extCh2 = await callTool(external, 'read_passage', { ref: `${msId}/02` });
        assert.ok(!extCh2.isError && extCh2.content[0].text.includes('brass ledger'), 'external MCP follows privacy only, not per-book leave-out');
        await setExclusion(dir, `${msId}/02`, true, { label: 'The Lock' });
        const extPrivate = await callTool(external, 'read_passage', { ref: `${msId}/02` });
        assert.equal(extPrivate.isError, true, 'external MCP still enforces privacy exclusions');
      } finally {
        external.close();
      }
    } finally {
      inApp.close();
    }
  });
} finally {
  resetConversationRunner();
  resetTableProposalRunner();
  setTwoFreeMemory(null);
  closeAllNoteIndexes();
  for (const name of await fs.readdir(root).catch(() => [])) {
    try { await closeArchiveIndex(path.join(root, name)); } catch {}
  }
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
