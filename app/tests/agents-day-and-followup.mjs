#!/usr/bin/env node
// Server checks for:
// 1. Asking about a day (or two days): full entries, marks, and earlier answers go along;
//    closed/left-out items stay out, and one closed entry does not block asking about the rest.
// 2. Continuing an open conversation ("Say more") at a narrower horizon or outside the Reader
//    keeps its own turns while other conversations and book text still observe the horizon;
//    when a turn stays out because of something closed meanwhile, turn.knows says so.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setBookLeftOut } from '../server/agents/knows.mjs';
import { startServer } from '../server/index.mjs';
import { listOutbound, setExclusion } from '../server/memory/index.mjs';

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-day-followup-'));
let srv = null;
const seenCalls = [];
let nextReply = () => 'Plain stand-in reply.';

function parseSse(text) {
  const events = [];
  for (const chunk of String(text || '').split(/\r?\n\r?\n/)) {
    if (!chunk.trim()) continue;
    let ev = 'message';
    const data = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('event:')) ev = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trim());
    }
    if (!data.length) continue;
    try { events.push({ event: ev, data: JSON.parse(data.join('\n')) }); }
    catch { events.push({ event: ev, data: data.join('\n') }); }
  }
  return events;
}

async function seedArchive(dir) {
  await ensureArchiveLayout(dir);
  await fs.mkdir(path.join(dir, 'books', 'w-harbour', 'text'), { recursive: true });
  await fs.mkdir(path.join(dir, 'books', 'w-closed', 'text'), { recursive: true });
  await fs.mkdir(path.join(dir, 'notes'), { recursive: true });
  await fs.mkdir(path.join(dir, 'memory', 'yours'), { recursive: true });
  await fs.mkdir(path.join(dir, 'summons'), { recursive: true });

  await fs.writeFile(
    path.join(dir, 'books', 'w-harbour', 'meta.json'),
    JSON.stringify({ id: 'w-harbour', title: 'The Harbour Glass', author: 'M. Hale', kind: 'book', year: 1928 }, null, 2)
  );
  await fs.writeFile(
    path.join(dir, 'books', 'w-harbour', 'text', '01-ch1.json'),
    JSON.stringify({
      id: 't-harbour-1',
      workId: 'w-harbour',
      title: 'Chapter 1: Low Tide',
      blocks: [
        { id: 't-harbour-1:1', n: 1, text: 'At dawn Mara checked the brass gauge by the sluice.' },
        { id: 't-harbour-1:2', n: 2, text: 'The water had dropped two feet overnight and left the pilings bare.' },
        { id: 't-harbour-1:3', n: 3, text: 'Tomas stood on the far jetty with a folded ledger under his arm.' },
        { id: 't-harbour-1:4', n: 4, text: 'LATER_BLOCK_TOKEN_44 He warned her not to open the north lock before noon.' },
        { id: 't-harbour-1:5', n: 5, text: 'LATER_BLOCK_TOKEN_55 Beneath the plank she found the copper seal broken.' },
        { id: 't-harbour-1:6', n: 6, text: 'LATER_BLOCK_TOKEN_66 Only the harbourmaster carried a key to that chest.' },
      ],
    }, null, 2)
  );

  await fs.writeFile(
    path.join(dir, 'books', 'w-closed', 'meta.json'),
    JSON.stringify({ id: 'w-closed', title: 'Sealed Ledger', author: 'N. Reed', kind: 'book', year: 1931 }, null, 2)
  );
  await fs.writeFile(
    path.join(dir, 'books', 'w-closed', 'text', '01-ch1.json'),
    JSON.stringify({
      id: 't-closed-1',
      workId: 'w-closed',
      title: 'Chapter 1',
      blocks: [{ id: 't-closed-1:1', n: 1, text: 'PRIVATE_BOOK_SECRET_TEXT_91.' }],
    }, null, 2)
  );

  // Daybook entries:
  // 2026-12-05 has two entries: a long multi-paragraph primary entry + an evening entry.
  await fs.writeFile(
    path.join(dir, 'memory', 'yours', '2026-12-05.md'),
    [
      '---',
      'id: h-2026-12-05',
      'date: 2026-12-05',
      'title: 5 December 2026',
      'kind: journal',
      'voice: human',
      '---',
      '',
      'Morning walk along the canal; the frost held past ten and the lock gates were stiff with ice.',
      '',
      'Second paragraph about the argument with myself over whether to cut chapter four completely or keep the harbour scene.',
      '',
      'DAY05_PARAGRAPH_THREE_MARKER_88 In the end I decided to keep the harbour scene and drop the prologue. %%HIDDEN_SELF_NOTE_77%%',
    ].join('\n')
  );
  await fs.writeFile(
    path.join(dir, 'memory', 'yours', '2026-12-05-evening.md'),
    [
      '---',
      'id: h-2026-12-05-evening',
      'date: 2026-12-05',
      'title: Late notes',
      'kind: journal',
      'voice: human',
      '---',
      '',
      'DAY05_SECOND_ENTRY_MARKER_99 Re-read the ending and saw the bell tower comes in too early.',
    ].join('\n')
  );
  await fs.writeFile(
    path.join(dir, 'memory', 'yours', '2026-12-06.md'),
    [
      '---',
      'id: h-2026-12-06',
      'date: 2026-12-06',
      'title: 6 December 2026',
      'kind: journal',
      'voice: human',
      '---',
      '',
      'DAY06_FULL_ENTRY_MARKER_66 Spent the afternoon checking tides and rewriting the opening paragraph.',
    ].join('\n')
  );
  await fs.writeFile(
    path.join(dir, 'memory', 'yours', '2026-12-07.md'),
    [
      '---',
      'id: h-2026-12-07',
      'date: 2026-12-07',
      'title: 7 December 2026',
      'kind: journal',
      'voice: human',
      '---',
      '',
      'DAY07_SOLE_PRIVATE_MARKER_70 Completely private day with no other items.',
    ].join('\n')
  );

  // Marks on 2026-12-05 (one open, one left-out later, one on a closed book) and one on 2026-12-06.
  await fs.writeFile(
    path.join(dir, 'notes', 'w-harbour.jsonl'),
    [
      JSON.stringify({
        id: 'a-day05-open',
        workId: 'w-harbour',
        textId: 't-harbour-1',
        target: 't-harbour-1:2',
        kind: 'note',
        date: '2026-12-05',
        quote: 'left the pilings bare',
        note: 'DAY05_OPEN_MARK_NOTE_11 Notice how low water exposes the structure.',
      }),
      JSON.stringify({
        id: 'a-day05-leftout',
        workId: 'w-harbour',
        textId: 't-harbour-1',
        target: 't-harbour-1:3',
        kind: 'note',
        date: '2026-12-05',
        quote: 'folded ledger',
        note: 'DAY05_LEFTOUT_MARK_NOTE_12 Should not travel when left out.',
      }),
      JSON.stringify({
        id: 'a-day06-open',
        workId: 'w-harbour',
        textId: 't-harbour-1',
        target: 't-harbour-1:1',
        kind: 'note',
        date: '2026-12-06',
        quote: 'brass gauge by the sluice',
        note: 'DAY06_OPEN_MARK_NOTE_13 First mention of the brass gauge.',
      }),
    ].join('\n') + '\n'
  );
  await fs.writeFile(
    path.join(dir, 'notes', 'w-closed.jsonl'),
    JSON.stringify({
      id: 'a-day05-closed-book',
      workId: 'w-closed',
      textId: 't-closed-1',
      target: 't-closed-1:1',
      kind: 'note',
      date: '2026-12-05',
      quote: 'PRIVATE_BOOK_SECRET_TEXT_91',
      note: 'DAY05_CLOSED_BOOK_MARK_14 Never send this.',
    }) + '\n'
  );

  // An earlier open answer on 2026-12-05 and one tied to the closed book.
  await fs.writeFile(
    path.join(dir, 'summons', 's-0001.json'),
    JSON.stringify({
      id: 's-0001',
      date: '2026-12-05',
      createdAt: '2026-12-05T15:00:00Z',
      updatedAt: '2026-12-05T15:00:05Z',
      surface: 'reader',
      place: 'reader',
      agent: 'claude',
      participants: ['claude'],
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', ref: 't-harbour-1:1', quote: 'brass gauge' },
      prompt: 'Why does she check the gauge first?',
      response: ['DAY05_EARLIER_ANSWER_MARKER_22 The gauge tells her whether the outer lock leaked overnight.'],
      turns: [
        { id: 'turn-1', by: 'you', text: 'Why does she check the gauge first?', at: '2026-12-05T15:00:00Z', status: 'done' },
        { id: 'turn-2', by: 'claude', text: 'DAY05_EARLIER_ANSWER_MARKER_22 The gauge tells her whether the outer lock leaked overnight.', at: '2026-12-05T15:00:05Z', status: 'done' },
      ],
    }, null, 2)
  );
  await fs.writeFile(
    path.join(dir, 'summons', 's-0002.json'),
    JSON.stringify({
      id: 's-0002',
      date: '2026-12-05',
      createdAt: '2026-12-05T16:00:00Z',
      updatedAt: '2026-12-05T16:00:05Z',
      surface: 'reader',
      place: 'reader',
      agent: 'claude',
      participants: ['claude'],
      anchor: { workId: 'w-closed', textId: 't-closed-1', ref: 't-closed-1:1', quote: 'PRIVATE_BOOK_SECRET_TEXT_91' },
      prompt: 'What is in the sealed ledger?',
      response: ['DAY05_CLOSED_ANSWER_MARKER_23 Never send this answer.'],
      turns: [
        { id: 'turn-1', by: 'you', text: 'What is in the sealed ledger?', at: '2026-12-05T16:00:00Z', status: 'done' },
        { id: 'turn-2', by: 'claude', text: 'DAY05_CLOSED_ANSWER_MARKER_23 Never send this answer.', at: '2026-12-05T16:00:05Z', status: 'done' },
      ],
    }, null, 2)
  );

  await setExclusion(dir, 'w-closed', true, { label: 'Sealed Ledger' });
  await setExclusion(dir, 'h-2026-12-07', true, { label: '7 December 2026' });
  await setBookLeftOut(dir, 'w-harbour', { ref: 'a-day05-leftout', kind: 'note', label: 'folded ledger' }, true);
}

async function apiCall(method, urlPath, body) {
  const res = await fetch(`http://${srv.host}:${srv.port}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Alexandria-Token': srv.token,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, text, json };
}

try {
  await seedArchive(tmpDir);
  setConversationRunner(async (opts) => {
    seenCalls.push(opts);
    const reply = nextReply(opts);
    opts.onDelta?.(reply);
    return reply;
  });
  srv = await startServer({ archiveDir: tmpDir, port: 0 });

  // --- 1a. Whole single day goes along (entries, marks, answers); closed/left-out & %%notes%% stay out ---
  {
    const idx = seenCalls.length;
    const res = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What was I arguing with myself about on this day?',
      anchor: { ref: 'h-2026-12-05' },
    });
    assert.equal(res.status, 200, res.text);
    const prompt = seenCalls[idx].prompt;
    assert.ok(prompt.includes('DAY05_PARAGRAPH_THREE_MARKER_88'), 'includes full multi-paragraph primary entry past 80 chars');
    assert.ok(prompt.includes('DAY05_SECOND_ENTRY_MARKER_99'), 'includes second entry on the same day');
    assert.ok(prompt.includes('DAY05_OPEN_MARK_NOTE_11'), 'includes open mark/note from that day');
    assert.ok(prompt.includes('DAY05_EARLIER_ANSWER_MARKER_22'), 'includes open earlier answer from that day');
    assert.ok(!prompt.includes('HIDDEN_SELF_NOTE_77'), 'strips %%note to self%% from day entry');
    assert.ok(!prompt.includes('DAY05_LEFTOUT_MARK_NOTE_12'), 'respects per-book leave-out on day marks');
    assert.ok(!prompt.includes('DAY05_CLOSED_BOOK_MARK_14'), 'respects closed book on day marks');
    assert.ok(!prompt.includes('DAY05_CLOSED_ANSWER_MARKER_23'), 'respects closed book on day answers');
    const doneEvt = parseSse(res.text).find((e) => e.event === 'done');
    assert.ok(doneEvt?.data?.knows?.summary?.includes('2026-12-05'), `day receipt present: ${doneEvt?.data?.knows?.summary}`);
  }

  // --- 1b. Two chosen days both go along ---
  {
    const idx = seenCalls.length;
    const res = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'graph',
      prompt: 'How do these two days compare?',
      anchor: { refs: ['h-2026-12-05', 'h-2026-12-06'] },
    });
    assert.equal(res.status, 200, res.text);
    const prompt = seenCalls[idx].prompt;
    assert.ok(prompt.includes('DAY05_PARAGRAPH_THREE_MARKER_88'), 'includes first chosen day full entry');
    assert.ok(prompt.includes('DAY06_FULL_ENTRY_MARKER_66'), 'includes second chosen day full entry');
    assert.ok(prompt.includes('DAY06_OPEN_MARK_NOTE_13'), 'includes second chosen day mark');
  }

  // --- 1c. A closed entry on a day does NOT stop asking about the rest of that day, while a wholly closed day still refuses (403) ---
  {
    // Sole closed entry on 2026-12-07 still refuses with 403.
    const soleClosed = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What happened on the 7th?',
      anchor: { ref: 'h-2026-12-07' },
    });
    assert.equal(soleClosed.status, 403, 'wholly closed day still refuses with 403');

    // Close primary entry h-2026-12-05 while h-2026-12-05-evening, open mark, and open answer remain open.
    await setExclusion(tmpDir, 'h-2026-12-05', true, { label: '5 December 2026' });
    const prev = await apiCall('POST', '/api/privacy/preview', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What else happened on this day?',
      anchor: { ref: 'h-2026-12-05' },
    });
    assert.equal(prev.status, 200);
    assert.equal(prev.json.allowed, true, 'preview allows asking about the open rest of the day');
    assert.ok(!JSON.stringify(prev.json.willSend).includes('DAY05_PARAGRAPH_THREE_MARKER_88'), 'closed entry absent from preview willSend');

    const idx = seenCalls.length;
    const res = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What else happened on this day?',
      anchor: { ref: 'h-2026-12-05' },
    });
    assert.equal(res.status, 200, res.text);
    const prompt = seenCalls[idx].prompt;
    assert.ok(!prompt.includes('DAY05_PARAGRAPH_THREE_MARKER_88'), 'closed entry stays out of prompt');
    assert.ok(!prompt.includes('h-2026-12-05\n') && !prompt.includes('[h-2026-12-05 '), 'closed entry id stays out of prompt');
    assert.ok(prompt.includes('DAY05_SECOND_ENTRY_MARKER_99'), 'open second entry still goes along');
    assert.ok(prompt.includes('DAY05_OPEN_MARK_NOTE_11'), 'open mark still goes along');
    assert.ok(prompt.includes('DAY05_EARLIER_ANSWER_MARKER_22'), 'open answer still goes along');

    // Follow-up on that same day conversation keeps working without tripping on the closed entry.
    const dayThreadId = parseSse(res.text).find((e) => e.event === 'done')?.data?.thread?.id;
    assert.ok(dayThreadId, 'day thread created');
    const idx2 = seenCalls.length;
    const follow = await apiCall('POST', `/api/conversations/${dayThreadId}/turns`, {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'Say more about the bell tower note.',
      anchor: { ref: 'h-2026-12-05' },
    });
    assert.equal(follow.status, 200, follow.text);
    assert.ok(!seenCalls[idx2].prompt.includes('DAY05_PARAGRAPH_THREE_MARKER_88'), 'closed entry still out on follow-up');
    assert.ok(seenCalls[idx2].prompt.includes('DAY05_SECOND_ENTRY_MARKER_99'), 'open entry still present on follow-up');

    // Broad all:memory exclusion still blocks asking about a day.
    await setExclusion(tmpDir, 'all:memory', true, { label: 'All daybook entries' });
    const broadBlocked = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What happened on the 5th?',
      anchor: { ref: 'h-2026-12-05' },
    });
    assert.equal(broadBlocked.status, 403, 'all:memory exclusion still refuses day anchor with 403');
    await setExclusion(tmpDir, 'all:memory', false);
    await setExclusion(tmpDir, 'h-2026-12-05', false);
  }

  // --- 2. "Say more" keeps current conversation turns at narrower horizon & outside Reader, and reports privacy-dropped turns ---
  {
    nextReply = () => 'WIDE_PAGE_ANSWER_ZX91 The north lock and copper seal both point to the harbourmaster.';
    const wideRes = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'What is going on across this whole page?',
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:2' },
      horizonHint: { pageEnd: { textId: 't-harbour-1', block: 't-harbour-1:6' }, wholePage: true },
    });
    assert.equal(wideRes.status, 200, wideRes.text);
    const threadId = parseSse(wideRes.text).find((e) => e.event === 'done')?.data?.thread?.id;
    assert.ok(threadId, 'captured book conversation id');

    // Continue the SAME conversation with a narrower horizon (window shrank / turned back a page).
    nextReply = () => 'Building directly on my earlier answer.';
    const idxNarrow = seenCalls.length;
    const narrowFollow = await apiCall('POST', `/api/conversations/${threadId}/turns`, {
      agent: 'claude',
      place: 'reader',
      prompt: 'Say more.',
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:2' },
      horizonHint: { pageEnd: { textId: 't-harbour-1', block: 't-harbour-1:3' }, wholePage: true },
    });
    assert.equal(narrowFollow.status, 200, narrowFollow.text);
    const narrowPrompt = seenCalls[idxNarrow].prompt;
    assert.ok(narrowPrompt.includes('What is going on across this whole page?'), 'same-conversation first question stays in prompt');
    assert.ok(narrowPrompt.includes('WIDE_PAGE_ANSWER_ZX91'), 'same-conversation first answer stays in prompt when horizon shrinks');
    assert.ok(!narrowPrompt.includes('LATER_BLOCK_TOKEN_55'), 'book text still stops at narrower horizon t-harbour-1:3');

    // Continue the SAME conversation from outside the Reader (no horizonHint, place: library).
    const idxOutside = seenCalls.length;
    const outsideFollow = await apiCall('POST', `/api/conversations/${threadId}/turns`, {
      agent: 'claude',
      place: 'library',
      prompt: 'Say more about the brass gauge.',
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:2' },
    });
    assert.equal(outsideFollow.status, 200, outsideFollow.text);
    assert.ok(seenCalls[idxOutside].prompt.includes('WIDE_PAGE_ANSWER_ZX91'), 'same-conversation turns stay when continuing from outside Reader');

    // A DIFFERENT conversation at the narrower horizon STILL excludes the wider-horizon conversation.
    const idxOther = seenCalls.length;
    const otherConv = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'What is happening with Tomas?',
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:2' },
      horizonHint: { pageEnd: { textId: 't-harbour-1', block: 't-harbour-1:3' } },
    });
    assert.equal(otherConv.status, 200, otherConv.text);
    assert.ok(!seenCalls[idxOther].prompt.includes('WIDE_PAGE_ANSWER_ZX91'), 'horizon rule still holds for OTHER conversations');
    assert.ok(!seenCalls[idxOther].prompt.includes('LATER_BLOCK_TOKEN_55'), 'horizon rule still holds for book text');

    // Now close block t-harbour-1:6 (which turn 1 drew on) and continue the same conversation:
    // turn 1+2 must stay out for privacy, AND the answer's knows line must say so!
    await setExclusion(tmpDir, 't-harbour-1:6', true, { label: 'Harbour lock detail' });
    const idxClosedFollow = seenCalls.length;
    const closedFollow = await apiCall('POST', `/api/conversations/${threadId}/turns`, {
      agent: 'claude',
      place: 'reader',
      prompt: 'What else can you say about Mara?',
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:2' },
      horizonHint: { pageEnd: { textId: 't-harbour-1', block: 't-harbour-1:3' } },
    });
    assert.equal(closedFollow.status, 200, closedFollow.text);
    const closedPrompt = seenCalls[idxClosedFollow].prompt;
    assert.ok(!closedPrompt.includes('WIDE_PAGE_ANSWER_ZX91'), 'turn drawing on now-closed passage is dropped');
    const doneData = parseSse(closedFollow.text).find((e) => e.event === 'done')?.data;
    const knowsSummary = doneData?.knows?.summary || doneData?.turn?.knows?.summary || '';
    assert.ok(/earlier answer(?:s)? stayed out \(private\)/i.test(knowsSummary), `answer knows line reports private dropped turn: ${knowsSummary}`);
    assert.ok(!knowsSummary.includes('Harbour lock detail'), 'knows line never leaks private item label');

    const ledger = await listOutbound(tmpDir, { agent: 'claude', limit: 20 });
    assert.ok(ledger.length > 0, 'outbound ledger recorded');
  }

  console.log('All day-and-followup server checks passed');
} finally {
  resetConversationRunner();
  if (srv) await srv.close().catch(() => {});
  await fs.rm(tmpDir, { recursive: true, force: true });
}
