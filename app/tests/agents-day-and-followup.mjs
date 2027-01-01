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
import { filterPriorTurnsForPrivacy } from '../server/agents/threads.mjs';
import { todayIso } from '../server/fs-atomic.mjs';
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
  await fs.mkdir(path.join(dir, 'books', 'w-pond', 'text'), { recursive: true });
  await fs.mkdir(path.join(dir, 'notes'), { recursive: true });
  await fs.mkdir(path.join(dir, 'memory', 'yours'), { recursive: true });
  await fs.mkdir(path.join(dir, 'memory', 'notes', 'Daily'), { recursive: true });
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

  // Three-chapter book so asking on chapter 3 receives a chapter-1 mark without chapter-1 text blocks.
  const pondPad2 = 'During autumn the orchard apples ripened beside the limestone wall while wagons rolled down the lane. '.repeat(22);
  const pondPad3 = 'Along the southern marsh the spring tide rose steadily while boats waited by the timber pier in quiet light. '.repeat(22);
  await fs.writeFile(
    path.join(dir, 'books', 'w-pond', 'meta.json'),
    JSON.stringify({
      id: 'w-pond',
      title: 'Pond Ledger',
      author: 'A. Moss',
      kind: 'book',
      year: 1924,
      textIds: ['t-pond-1', 't-pond-2', 't-pond-3'],
    }, null, 2)
  );
  await fs.writeFile(
    path.join(dir, 'books', 'w-pond', 'text', '01-ch1.json'),
    JSON.stringify({
      id: 't-pond-1',
      workId: 'w-pond',
      n: 1,
      title: 'Chapter 1: Winter Shore',
      blocks: [
        { id: 't-pond-1:1', n: 1, text: 'The pine woods around the northern glacier stood silent in winter frost.' },
        { id: 't-pond-1:2', n: 2, text: 'A single amber beacon burned by the granite cliff all evening.' },
      ],
    }, null, 2)
  );
  await fs.writeFile(
    path.join(dir, 'books', 'w-pond', 'text', '02-ch2.json'),
    JSON.stringify({
      id: 't-pond-2',
      workId: 'w-pond',
      n: 2,
      title: 'Chapter 2: Orchard Wall',
      blocks: [
        { id: 't-pond-2:1', n: 1, text: pondPad2 },
        { id: 't-pond-2:2', n: 2, text: pondPad2 },
      ],
    }, null, 2)
  );
  await fs.writeFile(
    path.join(dir, 'books', 'w-pond', 'text', '03-ch3.json'),
    JSON.stringify({
      id: 't-pond-3',
      workId: 'w-pond',
      n: 3,
      title: 'Chapter 3: Timber Pier',
      blocks: [
        { id: 't-pond-3:1', n: 1, text: `By spring the ice cracked along the shallow cove. ${pondPad3}` },
        { id: 't-pond-3:2', n: 2, text: `Wind moved through the reeds beside the old boathouse. ${pondPad3}` },
        { id: 't-pond-3:3', n: 3, text: `Merchants stacked crates of hemp rope near the slipway. ${pondPad3}` },
        { id: 't-pond-3:4', n: 4, text: 'Boats returned to the wooden pier before noon.' },
      ],
    }, null, 2)
  );
  await fs.writeFile(
    path.join(dir, 'notes', 'w-pond.jsonl'),
    JSON.stringify({
      id: 'a-pond-ch1',
      workId: 'w-pond',
      textId: 't-pond-1',
      target: 't-pond-1:2',
      block: 't-pond-1:2',
      kind: 'note',
      date: todayIso(),
      quote: 'A single amber beacon burned',
      note: 'POND_CH1_MARK_TOKEN boats wooden pier note.',
    }) + '\n'
  );
  // Daily note + open book mark on 2026-12-07 (whose sole daybook entry h-2026-12-07 is closed).
  await fs.writeFile(
    path.join(dir, 'memory', 'notes', 'Daily', '2026-12-07.md'),
    '# 2026-12-07\n\nDAY07_OPEN_DAILY_NOTE_TOKEN open daily note beside a closed day entry.\n'
  );
  await fs.writeFile(
    path.join(dir, 'memory', 'notes', 'ChainNote.md'),
    '# ChainNote\n\nCHAIN_NOTE_SOURCE_TOKEN notes on the river clock and winter sluice.\n'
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
      JSON.stringify({
        id: 'a-day07-open',
        workId: 'w-harbour',
        textId: 't-harbour-1',
        target: 't-harbour-1:1',
        kind: 'note',
        date: '2026-12-07',
        quote: 'brass gauge by the sluice',
        note: 'DAY07_OPEN_BOOK_MARK_TOKEN open mark on a wholly closed day.',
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
        { id: 'turn-1', by: 'you', text: 'Why does she check the gauge first?', sources: [{ ref: 't-harbour-1:1', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }], at: '2026-12-05T15:00:00Z', status: 'done' },
        { id: 'turn-2', by: 'claude', text: 'DAY05_EARLIER_ANSWER_MARKER_22 The gauge tells her whether the outer lock leaked overnight.', sources: [{ ref: 't-harbour-1:1', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }, { ref: 'w-harbour', kind: 'work', workId: 'w-harbour' }], at: '2026-12-05T15:00:05Z', status: 'done' },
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
    // Sole closed entry on 2026-12-07 still refuses with 403 even with an open daily note and open mark,
    // both alone and when paired with an open day in a two-day ask.
    const soleClosed = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What happened on the 7th?',
      anchor: { ref: 'h-2026-12-07' },
    });
    assert.equal(soleClosed.status, 403, 'wholly closed day with daily note and mark refuses with 403');

    const twoDayClosedFirst = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'graph',
      prompt: 'Compare these two days.',
      anchor: { refs: ['h-2026-12-07', 'h-2026-12-06'] },
    });
    assert.equal(twoDayClosedFirst.status, 403, 'two-day ask refuses with 403 when first day is wholly closed');

    const twoDayClosedSecond = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'graph',
      prompt: 'Compare these two days.',
      anchor: { refs: ['h-2026-12-06', 'h-2026-12-07'] },
    });
    assert.equal(twoDayClosedSecond.status, 403, 'two-day ask refuses with 403 when second day is wholly closed');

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
    await setExclusion(tmpDir, 't-harbour-1:6', false);
  }

  // --- 3. Unified earlier-turn checks across day asks, chapter leave-outs, marks, chains, concurrency, restart, and index rebuild ---
  {
    const today = todayIso();
    const createEntry = async (title, body) => {
      const r = await apiCall('POST', '/api/memory', { date: today, title, kind: 'journal', body });
      assert.equal(r.status, 201, r.text);
      return r.json.entry.id;
    };

    const entryA = await createEntry('Morning desk', 'TODAY_ENTRY_A_TOKEN Walked past the canal locks before breakfast.');
    const entryB = await createEntry('Evening desk', 'TODAY_ENTRY_B_TOKEN Argued over cutting the second lantern scene.');
    const dailyCreate = await apiCall('POST', '/api/notes/file', {
      folder: 'Daily',
      title: today,
      content: `# ${today}\n\nTODAY_DAILY_NOTE_TOKEN Notes from the daily file on the lantern draft.\n`,
    });
    assert.ok(dailyCreate.status === 200 || dailyCreate.status === 201, dailyCreate.text);

    // 3a. Day earlier answer drawing on two entries + daily note: closing entry B or daily note drops it on new day asks.
    nextReply = () => 'DAY_SUMMARY_BOTH_TOKEN Summary covering morning walk and evening lantern draft.';
    const dayFirst = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'Summarise both notes from today.',
      anchor: { ref: entryA },
    });
    assert.equal(dayFirst.status, 200, dayFirst.text);
    assert.ok(seenCalls.at(-1).prompt.includes('TODAY_ENTRY_B_TOKEN'), 'initial day ask saw entry B');
    assert.ok(seenCalls.at(-1).prompt.includes('TODAY_DAILY_NOTE_TOKEN'), 'initial day ask saw today daily note');

    // Positive control: before closing anything, a second day ask DOES see DAY_SUMMARY_BOTH_TOKEN.
    nextReply = () => 'Positive control reply.';
    const dayPosControl = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'Quick check on today.',
      anchor: { ref: entryA },
    });
    assert.equal(dayPosControl.status, 200, dayPosControl.text);
    assert.ok(seenCalls.at(-1).prompt.includes('DAY_SUMMARY_BOTH_TOKEN'), 'positive control: open earlier day answer is sent');

    // Close entry B before next question: neither asking from A nor from B includes the earlier summary.
    await setExclusion(tmpDir, entryB, true, { label: 'Evening desk' });
    nextReply = () => 'Fresh reply without entry B.';
    const askFromA = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What stands out today?',
      anchor: { ref: entryA },
    });
    assert.equal(askFromA.status, 200, askFromA.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('DAY_SUMMARY_BOTH_TOKEN'), 'day earlier answer stays out after sibling entry closes (from A)');
    const askFromB = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What else happened today?',
      anchor: { ref: entryB },
    });
    assert.equal(askFromB.status, 200, askFromB.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('DAY_SUMMARY_BOTH_TOKEN'), 'day earlier answer stays out after sibling entry closes (from B)');

    // Reopen entry B, close daily note instead: earlier summary still stays out.
    await setExclusion(tmpDir, entryB, false);
    await setExclusion(tmpDir, `note:Daily/${today}.md`, true, { label: today });
    const askAfterDailyClose = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What stands out today?',
      anchor: { ref: entryA },
    });
    assert.equal(askAfterDailyClose.status, 200, askAfterDailyClose.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('DAY_SUMMARY_BOTH_TOKEN'), 'day earlier answer stays out after daily note closes');
    await setExclusion(tmpDir, `note:Daily/${today}.md`, false);

    // 3b. Closing entry B WHILE a day question is running drops its completed answer on the next day ask.
    let releaseDayRun = null;
    let dayRunStarted = null;
    const dayStartedPromise = new Promise((resolve) => { dayRunStarted = resolve; });
    const prevRunner = nextReply;
    setConversationRunner(async (opts) => {
      seenCalls.push(opts);
      dayRunStarted?.();
      dayRunStarted = null;
      await new Promise((resolve) => { releaseDayRun = resolve; });
      const reply = 'DAY_INFLIGHT_CLOSED_TOKEN Answer written while entry B was closing.';
      opts.onDelta?.(reply);
      return reply;
    });
    const inflightDayReq = apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'Compare morning and evening notes.',
      anchor: { ref: entryA },
    });
    await dayStartedPromise;
    await setExclusion(tmpDir, entryB, true, { label: 'Evening desk' });
    releaseDayRun();
    const inflightDayRes = await inflightDayReq;
    assert.equal(inflightDayRes.status, 200, inflightDayRes.text);
    setConversationRunner(async (opts) => {
      seenCalls.push(opts);
      const reply = nextReply(opts);
      opts.onDelta?.(reply);
      return reply;
    });
    nextReply = prevRunner;

    const afterInflightDay = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What do I have left on today?',
      anchor: { ref: entryA },
    });
    assert.equal(afterInflightDay.status, 200, afterInflightDay.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('DAY_INFLIGHT_CLOSED_TOKEN'), 'in-flight day answer stays out once sibling entry closed');

    // 3c. Chapter conversation on today's date stays out of day asks once its chapter is left out (both orders).
    nextReply = () => 'HARBOUR_CH1_DAY_ANS_TOKEN Notes about Mara checking the sluice gauge.';
    const chAsk = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'Why is the sluice gauge brass?',
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:1', ref: 't-harbour-1:1', quote: 'brass gauge' },
    });
    assert.equal(chAsk.status, 200, chAsk.text);

    // Positive control: before leaving out chapter 1, the day ask DOES include HARBOUR_CH1_DAY_ANS_TOKEN.
    nextReply = () => 'Day reply before chapter left out.';
    const dayBeforeChLeaveOut = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What did I ask today?',
      anchor: { ref: entryA },
    });
    assert.equal(dayBeforeChLeaveOut.status, 200, dayBeforeChLeaveOut.text);
    assert.ok(seenCalls.at(-1).prompt.includes('HARBOUR_CH1_DAY_ANS_TOKEN'), 'positive control: open chapter conversation appears on day');

    await setBookLeftOut(tmpDir, 'w-harbour', { ref: 't-harbour-1', kind: 'chapter', label: 'Chapter 1: Low Tide' }, true);
    nextReply = () => 'Day reply after chapter left out.';
    const dayAfterChLeaveOut = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What did I ask today?',
      anchor: { ref: entryA },
    });
    assert.equal(dayAfterChLeaveOut.status, 200, dayAfterChLeaveOut.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('HARBOUR_CH1_DAY_ANS_TOKEN'), 'left-out chapter conversation stays out of day ask');

    // While-running order for chapter leave-out:
    await setBookLeftOut(tmpDir, 'w-harbour', { ref: 't-harbour-1', kind: 'chapter', label: 'Chapter 1: Low Tide', leaveOut: false });
    let releaseChRun = null;
    let chRunStarted = null;
    const chStartedPromise = new Promise((resolve) => { chRunStarted = resolve; });
    setConversationRunner(async (opts) => {
      seenCalls.push(opts);
      chRunStarted?.();
      chRunStarted = null;
      await new Promise((resolve) => { releaseChRun = resolve; });
      const reply = 'HARBOUR_CH1_INFLIGHT_TOKEN In-flight chapter one answer.';
      opts.onDelta?.(reply);
      return reply;
    });
    const inflightChReq = apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'Explain the low tide passage.',
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:2', ref: 't-harbour-1:2', quote: 'left the pilings bare' },
    });
    await chStartedPromise;
    await setBookLeftOut(tmpDir, 'w-harbour', { ref: 't-harbour-1', kind: 'chapter', label: 'Chapter 1: Low Tide' }, true);
    releaseChRun();
    assert.equal((await inflightChReq).status, 200);
    setConversationRunner(async (opts) => {
      seenCalls.push(opts);
      const reply = nextReply(opts);
      opts.onDelta?.(reply);
      return reply;
    });

    const dayAfterInflightCh = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What did I ask today?',
      anchor: { ref: entryA },
    });
    assert.equal(dayAfterInflightCh.status, 200, dayAfterInflightCh.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('HARBOUR_CH1_INFLIGHT_TOKEN'), 'in-flight chapter conversation stays out of day ask once chapter left out');

    // 3d. Mark whose chapter is left out drops the earlier answer in BOTH "Say more" and day asks (both orders + legacy outbound record).
    nextReply = () => 'POND_MARK_ANS_TOKEN The amber beacon mark ties to the wooden pier.';
    const pondAsk = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'What is happening at the wooden pier?',
      anchor: { workId: 'w-pond', textId: 't-pond-3', block: 't-pond-3:4', ref: 't-pond-3:4', quote: 'Boats returned to the wooden pier before noon.' },
    });
    assert.equal(pondAsk.status, 200, pondAsk.text);
    const pondThreadId = parseSse(pondAsk.text).find((e) => e.event === 'done')?.data?.thread?.id;
    assert.ok(pondThreadId, 'pond conversation created');
    assert.ok(seenCalls.at(-1).prompt.includes('POND_CH1_MARK_TOKEN'), 'pond turn 1 drew on chapter 1 mark');
    assert.ok(!seenCalls.at(-1).prompt.includes('northern glacier'), 'pond turn 1 did not send chapter 1 text blocks');

    // Positive control: before leaving out chapter 1, day ask DOES include POND_MARK_ANS_TOKEN.
    nextReply = () => 'Day reply before pond chapter left out.';
    const dayBeforeMarkLeaveOut = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What did I ask about Pond Ledger today?',
      anchor: { ref: entryA },
    });
    assert.equal(dayBeforeMarkLeaveOut.status, 200, dayBeforeMarkLeaveOut.text);
    assert.ok(seenCalls.at(-1).prompt.includes('POND_MARK_ANS_TOKEN'), 'positive control: open mark answer appears on day before leave-out');

    // Leave out chapter 1 (where the mark lives) before "Say more" and day ask.
    await setBookLeftOut(tmpDir, 'w-pond', { ref: 't-pond-1', kind: 'chapter', label: 'Chapter 1: Winter Shore' }, true);
    nextReply = () => 'Follow-up after chapter 1 left out.';
    const pondSayMore = await apiCall('POST', `/api/conversations/${pondThreadId}/turns`, {
      agent: 'claude',
      place: 'reader',
      prompt: 'Say more about the pier.',
      anchor: { workId: 'w-pond', textId: 't-pond-3', block: 't-pond-3:4', ref: 't-pond-3:4', quote: 'Boats returned to the wooden pier before noon.' },
    });
    assert.equal(pondSayMore.status, 200, pondSayMore.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('POND_CH1_MARK_TOKEN'), 'chapter 1 mark stays out of follow-up');
    assert.ok(!seenCalls.at(-1).prompt.includes('POND_MARK_ANS_TOKEN'), 'earlier answer that used chapter 1 mark stays out of Say more');

    const dayAfterMarkLeaveOut = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'What did I ask today?',
      anchor: { ref: entryA },
    });
    assert.equal(dayAfterMarkLeaveOut.status, 200, dayAfterMarkLeaveOut.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('POND_MARK_ANS_TOKEN'), 'earlier answer that used chapter 1 mark stays out of day ask');

    // While-running order for mark's chapter leave-out:
    await setBookLeftOut(tmpDir, 'w-pond', { ref: 't-pond-1', kind: 'chapter', label: 'Chapter 1: Winter Shore', leaveOut: false });
    let releasePondRun = null;
    let pondRunStarted = null;
    const pondStartedPromise = new Promise((resolve) => { pondRunStarted = resolve; });
    setConversationRunner(async (opts) => {
      seenCalls.push(opts);
      pondRunStarted?.();
      pondRunStarted = null;
      await new Promise((resolve) => { releasePondRun = resolve; });
      const reply = 'POND_MARK_INFLIGHT_TOKEN In-flight answer using chapter 1 mark.';
      opts.onDelta?.(reply);
      return reply;
    });
    const inflightPondReq = apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'Tell me about the wooden pier.',
      anchor: { workId: 'w-pond', textId: 't-pond-3', block: 't-pond-3:4', ref: 't-pond-3:4', quote: 'Boats returned to the wooden pier before noon.' },
    });
    await pondStartedPromise;
    await setBookLeftOut(tmpDir, 'w-pond', { ref: 't-pond-1', kind: 'chapter', label: 'Chapter 1: Winter Shore' }, true);
    releasePondRun();
    const inflightPondRes = await inflightPondReq;
    assert.equal(inflightPondRes.status, 200, inflightPondRes.text);
    const inflightPondId = parseSse(inflightPondRes.text).find((e) => e.event === 'done')?.data?.thread?.id;
    setConversationRunner(async (opts) => {
      seenCalls.push(opts);
      const reply = nextReply(opts);
      opts.onDelta?.(reply);
      return reply;
    });

    const inflightPondSayMore = await apiCall('POST', `/api/conversations/${inflightPondId}/turns`, {
      agent: 'claude',
      place: 'reader',
      prompt: 'Say more.',
      anchor: { workId: 'w-pond', textId: 't-pond-3', block: 't-pond-3:4', ref: 't-pond-3:4', quote: 'Boats returned to the wooden pier before noon.' },
    });
    assert.equal(inflightPondSayMore.status, 200, inflightPondSayMore.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('POND_MARK_INFLIGHT_TOKEN'), 'in-flight mark answer stays out of Say more once chapter left out');

    // Legacy outbound record lacking textId/target on a-pond-ch1 still drops the answer via live mark metadata.
    const outboundFile = path.join(tmpDir, 'privacy', 'outbound.jsonl');
    const rawOutbound = await fs.readFile(outboundFile, 'utf8');
    const strippedOutbound = rawOutbound
      .split('\n')
      .map((line) => {
        if (!line.trim()) return line;
        const rec = JSON.parse(line);
        if (rec.threadId === pondThreadId && Array.isArray(rec.items)) {
          rec.items = rec.items.map((it) => {
            if (it?.ref !== 'a-pond-ch1') return it;
            const copy = { ...it };
            delete copy.textId;
            delete copy.target;
            return copy;
          });
        }
        return JSON.stringify(rec);
      })
      .join('\n');
    await fs.writeFile(outboundFile, strippedOutbound, 'utf8');
    const legacyPondSayMore = await apiCall('POST', `/api/conversations/${pondThreadId}/turns`, {
      agent: 'claude',
      place: 'reader',
      prompt: 'One more detail about the pier.',
      anchor: { workId: 'w-pond', textId: 't-pond-3', block: 't-pond-3:4', ref: 't-pond-3:4', quote: 'Boats returned to the wooden pier before noon.' },
    });
    assert.equal(legacyPondSayMore.status, 200, legacyPondSayMore.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('POND_MARK_ANS_TOKEN'), 'older outbound record without mark textId still drops earlier answer');

    // 3e. Transitive chain: note -> conversation A -> day conversation B -> close note -> conversation C & Say more on B drop B.
    nextReply = () => 'CHAIN_STEP1_NOTE_ANS_TOKEN River clock note explains the winter sluice.';
    const chainA = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'notes',
      prompt: 'What is in ChainNote?',
      anchor: { ref: 'note:ChainNote.md' },
    });
    assert.equal(chainA.status, 200, chainA.text);
    assert.ok(seenCalls.at(-1).prompt.includes('CHAIN_NOTE_SOURCE_TOKEN'), 'chain step 1 read ChainNote');

    nextReply = () => 'CHAIN_STEP2_DAY_ANS_TOKEN Combining today with the river clock discussion.';
    const chainB = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'Bring together today and my earlier answers.',
      anchor: { ref: entryA },
    });
    assert.equal(chainB.status, 200, chainB.text);
    const chainBId = parseSse(chainB.text).find((e) => e.event === 'done')?.data?.thread?.id;
    assert.ok(seenCalls.at(-1).prompt.includes('CHAIN_STEP1_NOTE_ANS_TOKEN'), 'chain step 2 drew on chain step 1');

    // Now close ChainNote.md: both chain step 1 AND chain step 2 must stay out of step 3 and Say more on step 2.
    await setExclusion(tmpDir, 'note:ChainNote.md', true, { label: 'ChainNote' });
    nextReply = () => 'Step 3 reply after note closed.';
    const chainC = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'Summarise today again.',
      anchor: { ref: entryA },
    });
    assert.equal(chainC.status, 200, chainC.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('CHAIN_STEP1_NOTE_ANS_TOKEN'), 'transitive step 1 stays out after source note closes');
    assert.ok(!seenCalls.at(-1).prompt.includes('CHAIN_STEP2_DAY_ANS_TOKEN'), 'transitive step 2 stays out after step 1 source note closes');

    const chainBSayMore = await apiCall('POST', `/api/conversations/${chainBId}/turns`, {
      agent: 'claude',
      place: 'human-memory',
      prompt: 'Say more about today.',
      anchor: { ref: entryA },
    });
    assert.equal(chainBSayMore.status, 200, chainBSayMore.text);
    assert.ok(!seenCalls.at(-1).prompt.includes('CHAIN_STEP2_DAY_ANS_TOKEN'), 'Say more on step 2 drops its turn once step 1 source note closes');

    // 3f. Fail closed when a conversation file or outbound record cannot be read.
    await fs.writeFile(path.join(tmpDir, 'summons', 's-9999.json'), '{not valid json', 'utf8');
    const corruptCheck = await filterPriorTurnsForPrivacy(tmpDir, 's-9999');
    assert.equal(corruptCheck.unreadable, true, 'corrupt conversation fails closed');
    assert.equal(corruptCheck.allowed.length, 0, 'corrupt conversation allows no turns');
    await fs.rm(path.join(tmpDir, 'summons', 's-9999.json'), { force: true });

    const missingOutbound = await filterPriorTurnsForPrivacy(tmpDir, { id: 's-8888', turns: [] }, [
      { id: 'turn-1', by: 'you', text: 'Question?', status: 'done' },
      { id: 'turn-2', by: 'claude', text: 'Answer.', status: 'done', outboundId: 'out-999999' },
    ]);
    assert.equal(missingOutbound.allowed.length, 0, 'missing outbound record fails closed for answer and paired question');

    // 3g. Verify all rules still hold after a server restart AND after deleting/rebuilding the index.
    const verifyAllAfter = async (phaseLabel) => {
      const closedDayAgain = await apiCall('POST', '/api/conversations', {
        agent: 'claude',
        place: 'human-memory',
        prompt: 'What happened on the 7th?',
        anchor: { ref: 'h-2026-12-07' },
      });
      assert.equal(closedDayAgain.status, 403, `${phaseLabel}: wholly closed day still refuses 403`);

      const closedTwoDayAgain = await apiCall('POST', '/api/conversations', {
        agent: 'claude',
        place: 'graph',
        prompt: 'Compare these two days.',
        anchor: { refs: ['h-2026-12-07', 'h-2026-12-06'] },
      });
      assert.equal(closedTwoDayAgain.status, 403, `${phaseLabel}: two-day ask with wholly closed day still refuses 403`);

      const dayAgain = await apiCall('POST', '/api/conversations', {
        agent: 'claude',
        place: 'human-memory',
        prompt: 'Review today.',
        anchor: { ref: entryA },
      });
      assert.equal(dayAgain.status, 200, dayAgain.text);
      const pDay = seenCalls.at(-1).prompt;
      assert.ok(!pDay.includes('DAY_SUMMARY_BOTH_TOKEN'), `${phaseLabel}: day answer drawing on closed entry stays out`);
      assert.ok(!pDay.includes('DAY_INFLIGHT_CLOSED_TOKEN'), `${phaseLabel}: in-flight day answer stays out`);
      assert.ok(!pDay.includes('HARBOUR_CH1_DAY_ANS_TOKEN'), `${phaseLabel}: left-out chapter conversation stays out of day`);
      assert.ok(!pDay.includes('POND_MARK_ANS_TOKEN'), `${phaseLabel}: mark chapter leave-out answer stays out of day`);
      assert.ok(!pDay.includes('CHAIN_STEP1_NOTE_ANS_TOKEN'), `${phaseLabel}: chain step 1 stays out of day`);
      assert.ok(!pDay.includes('CHAIN_STEP2_DAY_ANS_TOKEN'), `${phaseLabel}: chain step 2 stays out of day`);

      const pondAgain = await apiCall('POST', `/api/conversations/${pondThreadId}/turns`, {
        agent: 'claude',
        place: 'reader',
        prompt: 'Say more again.',
        anchor: { workId: 'w-pond', textId: 't-pond-3', block: 't-pond-3:4', ref: 't-pond-3:4', quote: 'Boats returned to the wooden pier before noon.' },
      });
      assert.equal(pondAgain.status, 200, pondAgain.text);
      assert.ok(!seenCalls.at(-1).prompt.includes('POND_MARK_ANS_TOKEN'), `${phaseLabel}: mark chapter leave-out stays out of Say more`);
    };

    // Restart server cleanly on the same archive.
    await srv.close();
    srv = await startServer({ archiveDir: tmpDir, port: 0 });
    await verifyAllAfter('after restart');

    // Delete SQLite indexes and restart so the entire index is rebuilt from plain files.
    await srv.close();
    const indexDir = path.join(tmpDir, '.alexandria');
    for (const f of await fs.readdir(indexDir).catch(() => [])) {
      if (f.startsWith('index.db') || f.startsWith('notes.db')) {
        await fs.rm(path.join(indexDir, f), { force: true });
      }
    }
    srv = await startServer({ archiveDir: tmpDir, port: 0 });
    await verifyAllAfter('after index rebuild');
  }

  console.log('All day-and-followup server checks passed');
} finally {
  resetConversationRunner();
  if (srv) await srv.close().catch(() => {});
  await fs.rm(tmpDir, { recursive: true, force: true });
}
