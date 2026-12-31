#!/usr/bin/env node
// Tests what an agent is told while reading a book: Explain, Ask, Ask again, and Quick Ask.
// Stand-in runner only (never calls a real CLI agent).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { extractSearchTerms, gatherContext, setBookLeftOut } from '../server/agents/knows.mjs';
import { asksForRearrange } from '../server/agents/route-model.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { startServer } from '../server/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 1400)}`);
  }
}

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-reader-prompts-')));
const put = (rel, data) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof data === 'string' ? data : JSON.stringify(data));
};

await ensureArchiveLayout(dir);

// Invented three-chapter novel:
// - Chapter 1 contains literal words "passage" and "speaking" (to test meta-word search filtering)
// - Chapter 2 has 20 preceding paragraphs + an anchor + two after-blocks (one in view, one long, one beyond horizon)
// - Chapter 3 is strictly beyond the reading horizon
const CH1_BLOCKS = [
  'The winter sea passage between the outer skerries remained frozen until April, leaving the lighthouse dark.',
  'Alden stood on the quay speaking softly to the pilot about the missing barometer and the salt stores.',
  'Mira carried the brass lantern up the stone stair while the watchman locked the iron gate.',
];
const PAD = 'Along the wet granite quay the gulls circled above the pilings while the harbour bell struck the quarter-hour and the tide crept up the mooring rings. '.repeat(3);
const CH2_BLOCKS = [
  ...Array.from({ length: 18 }, (_, i) => `Preceding paragraph ${i + 1} in the harbour ledger. ${PAD}`),
  'October 12th.', // block 19 (idx 18) — short anchor like a dated entry
  'It is over; I am turning the schooner south for Bristol, having lost both my cargo and my friend, though I will write the full account to you, my dear sister, before we reach the channel. ' + 'The wind shifts steadily from the northeast across the slate water. '.repeat(14), // block 20 (idx 19) — long > 900 chars, <= horizon
  'PRIVATE_OR_HORIZON_TEST_BLOCK_21 The mate folded the chart beside the compass box.', // block 21 (idx 20) — <= horizon when pageEnd is 21
  'SPOILER_AFTER_HORIZON_22 That night the stowaway stepped out of the hold with the forged papers.', // block 22 (idx 21) — strictly AFTER horizon
];
const CH3_BLOCKS = [
  'SPOILER_CH3_LATER_99 In Bristol they discovered the lighthouse keeper had sailed weeks earlier.',
];

put('books/w-skerry/meta.json', {
  id: 'w-skerry',
  title: 'The Winter Skerry',
  author: 'H. M. Mercer',
  year: 1911,
  textIds: ['t-skerry-1', 't-skerry-2', 't-skerry-3'],
  anchorTexts: ['t-skerry-1', 't-skerry-2', 't-skerry-3'],
});
put('books/w-skerry/text/001.json', {
  id: 't-skerry-1', workId: 'w-skerry', n: 1, title: 'The Outer Quay', form: 'prose', footnotes: [],
  blocks: CH1_BLOCKS.map((text, i) => ({ id: `t-skerry-1:${i + 1}`, n: i + 1, kind: 'p', text })),
});
put('books/w-skerry/text/002.json', {
  id: 't-skerry-2', workId: 'w-skerry', n: 2, title: 'The Logbook', form: 'prose', footnotes: [],
  blocks: CH2_BLOCKS.map((text, i) => ({ id: `t-skerry-2:${i + 1}`, n: i + 1, kind: 'p', text })),
});
put('books/w-skerry/text/003.json', {
  id: 't-skerry-3', workId: 'w-skerry', n: 3, title: 'SPOILER_CH3_TITLE Bristol', form: 'prose', footnotes: [],
  blocks: CH3_BLOCKS.map((text, i) => ({ id: `t-skerry-3:${i + 1}`, n: i + 1, kind: 'p', text })),
});

// Seed an earlier Explain thread with a "More" follow-up AND an earlier Ask thread with a follow-up question.
put('summons/s-explain-ch1.json', {
  id: 's-explain-ch1',
  date: '2026-12-23',
  kind: 'explain',
  agent: 'claude',
  surface: 'reader',
  place: 'reader',
  participants: ['claude'],
  anchor: { workId: 'w-skerry', ref: 't-skerry-1:3', textId: 't-skerry-1', block: 't-skerry-1:3', quote: 'Mira carried the brass lantern up the stone stair' },
  prompt: 'Explain this passage',
  response: ['Mira climbs the stone stair with a brass lantern as the watchman locks the gate.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'Explain this passage', depth: 'brief', status: 'done' },
    { id: 'turn-2', by: 'claude', text: 'Mira climbs the stone stair with a brass lantern as the watchman locks the gate.', depth: 'brief', status: 'done' },
    { id: 'turn-3', by: 'you', text: 'More', depth: 'more', status: 'done' },
    { id: 'turn-4', by: 'claude', text: 'The locking of the gate signals they are cut off for the night.', depth: 'more', status: 'done' },
  ],
  followups: [
    { who: 'you', text: 'More' },
    { who: 'claude', text: 'The locking of the gate signals they are cut off for the night.' },
  ],
  residue: { gloss: 'Mira climbs the stair.', crossrefs: [], memory: [] },
});
put('summons/s-ask-ch1.json', {
  id: 's-ask-ch1',
  date: '2026-12-24',
  agent: 'claude',
  surface: 'reader',
  place: 'reader',
  participants: ['claude'],
  anchor: { workId: 'w-skerry', ref: 't-skerry-1:2', textId: 't-skerry-1', block: 't-skerry-1:2', quote: 'missing barometer' },
  prompt: 'Why does Alden mention the barometer?',
  response: ['Alden warns the pilot that the barometer is missing before the storm.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'Why does Alden mention the barometer?', status: 'done' },
    { id: 'turn-2', by: 'claude', text: 'Alden warns the pilot that the barometer is missing before the storm.', status: 'done' },
    { id: 'turn-3', by: 'you', text: 'Wait, who is the pilot?', status: 'done' },
    { id: 'turn-4', by: 'claude', text: 'The harbour pilot has not been named yet.', status: 'done' },
  ],
  followups: [
    { who: 'you', text: 'Wait, who is the pilot?' },
    { who: 'claude', text: 'The harbour pilot has not been named yet.' },
  ],
  residue: { gloss: 'Missing barometer.', crossrefs: [], memory: [] },
});

put('state.json', {
  'place.w-skerry': { textId: 't-skerry-2', block: 't-skerry-2:20', at: 0 },
  'furthest.w-skerry': { textId: 't-skerry-2', block: 't-skerry-2:20', at: 0 },
});

const seen = [];
setConversationRunner(async (call) => {
  seen.push(call);
  const text = 'The captain is writing to his sister as he turns south for Bristol.';
  call.onDelta?.(text);
  return text;
});

const srv = await startServer({ archiveDir: dir, port: 0 });
const apiCall = async (method, url, body) => {
  const res = await fetch(`http://${srv.host}:${srv.port}${url}`, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  assert.ok(res.status < 300, `${method} ${url} -> ${res.status}: ${text.slice(0, 300)}`);
  return { res, text };
};
const parseSseDone = (sse) => {
  const events = sse.split(/\r?\n\r?\n/).filter(Boolean).map((chunk) => {
    const ev = chunk.match(/^event:\s*(.+)$/m)?.[1]?.trim();
    const data = chunk.match(/^data:\s*(.+)$/m)?.[1]?.trim();
    return { ev, data: data ? JSON.parse(data) : null };
  });
  return events.find((e) => e.ev === 'done')?.data || null;
};

try {
  await check('asksForRearrange distinguishes literary questions from interface rearrangement requests', () => {
    for (const literary of [
      'Who is speaking here?',
      'What is going on here?',
      'Why does Victor run out right after bringing the creature to life?',
      'Who is speaking, and how does this link to the night at Ingolstadt?',
      'Why did he change his mind and open the letter?',
      'What does she make of his silence?',
    ]) {
      assert.equal(asksForRearrange(literary), false, `should NOT treat literary question as rearrange: "${literary}"`);
    }
    for (const arrange of [
      'Make this easier on my eyes tonight.',
      'Put what I wrote about the sea beside this chapter.',
      'Fold this chapter to its argument.',
      'Sort my library by year.',
      'Switch to Mordant night.',
      'Show only my kept discoveries.',
      'Which of my notes contradict this page?',
      'Make it look like a winter sky.',
      'Undo that.',
    ]) {
      assert.equal(asksForRearrange(arrange), true, `SHOULD treat rearrange request as rearrange: "${arrange}"`);
    }
  });

  await check('extractSearchTerms filters meta-question words like "passage" and "speaking"', () => {
    const t1 = extractSearchTerms('October 12th.', '', 'Explain this passage', 'October 12th.');
    assert.ok(!t1.allLower.has('passage'), `meta word "passage" leaked into search terms: ${[...t1.allLower]}`);
    assert.ok(!t1.allLower.has('explain'), `meta word "explain" leaked into search terms: ${[...t1.allLower]}`);

    const t2 = extractSearchTerms('October 12th.', '', 'Who is speaking here?', 'October 12th.');
    assert.ok(!t2.allLower.has('speaking'), `meta word "speaking" leaked into search terms: ${[...t2.allLower]}`);
  });

  await check('Explain, Ask, Ask again, and Quick Ask all have trusted no-spoiler rule, Current place, and clipped afterBlocks <= horizon', async () => {
    const anchor = { workId: 'w-skerry', textId: 't-skerry-2', block: 't-skerry-2:19', quote: 'October 12th.' };
    const horizonHint = { pageEnd: { textId: 't-skerry-2', block: 't-skerry-2:20' } };

    // 1. Explain brief
    const iExp = seen.length;
    await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      anchor,
      explain: { depth: 'brief', pageEnd: horizonHint.pageEnd },
    });
    const expPrompt = seen[iExp].prompt;
    const expHeader = expPrompt.split('\n<archive-material')[0];
    assert.ok(expHeader.includes('Do NOT reveal, hint at, or foreshadow'), 'Explain has trusted no-spoiler rule');
    assert.ok(expPrompt.includes('Current place: The Logbook · ¶19 (read up to The Logbook · ¶20)'), 'Explain shows Current place & horizon');
    assert.ok(expPrompt.includes('Lines right after this passage (already read / in view):'), 'Explain includes afterBlocks');
    assert.ok(expPrompt.includes('turning the schooner south for Bristol'), 'Explain includes clipped long paragraph after passage');
    assert.ok(!expPrompt.includes('SPOILER_AFTER_HORIZON_22'), 'Explain never leaks block after horizon');
    assert.ok(!expPrompt.includes('SPOILER_CH3_LATER_99'), 'Explain never leaks later chapter');
    assert.ok(!expPrompt.includes('outer skerries'), 'Explain does NOT search the book for literal word "passage"');
    assert.ok(!expPrompt.includes('More The locking of the gate'), 'Earlier Explain thread does not mash human "More" into agent voice');
    assert.ok(!expPrompt.includes('Wait, who is the pilot? The harbour pilot'), 'Earlier Ask thread does not mash human question into agent voice');

    // 2. Ordinary Reader Ask (full Ask prompt: omits 16 KB shell JSON, has trusted no-spoiler + margin guidance)
    const iAsk = seen.length;
    const askRes = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'reader',
      allowRearrange: true,
      state: { supportedVerbs: ['passages.gather', 'desk.set', 'page.fold'] },
      prompt: 'Who is speaking here?',
      anchor,
      horizonHint,
    });
    const askPrompt = seen[iAsk].prompt;
    const askHeader = askPrompt.split('\n<archive-material')[0];
    assert.ok(askHeader.includes('Do NOT reveal, hint at, or foreshadow'), 'Reader Ask has trusted no-spoiler rule');
    assert.ok(askHeader.includes("Write for the book's margin"), 'Reader Ask has margin-sized answer guidance');
    assert.ok(askHeader.includes('no "In this passage"'), 'Reader Ask forbids throat-clearing');
    assert.ok(!askPrompt.includes('Shell vocabulary'), 'Ordinary Reader Ask omits 16 KB shell vocabulary');
    assert.ok(askPrompt.includes('Available rearrange verbs'), 'Ordinary Reader Ask keeps compact one-line rearrange verbs');
    assert.ok(askPrompt.includes('Current place: The Logbook · ¶19 (read up to The Logbook · ¶20)'), 'Reader Ask shows Current place');
    assert.ok(askPrompt.includes('Lines right after this passage (already read / in view):'), 'Reader Ask includes afterBlocks');
    assert.ok(askPrompt.includes('turning the schooner south for Bristol'), 'Reader Ask includes text right after passage');
    assert.ok(!askPrompt.includes('SPOILER_AFTER_HORIZON_22'), 'Reader Ask never leaks block after horizon');
    assert.ok(!askPrompt.includes('speaking softly to the pilot'), 'Reader Ask does NOT search the book for meta-word "speaking"');
    // Generic earlier Explain row in Other earlier questions shows quote instead of bare "Explain this passage"
    if (askPrompt.includes('Other earlier questions asked in this book')) {
      const otherSec = askPrompt.split('Other earlier questions asked in this book')[1].split('\n\n')[0];
      assert.ok(!otherSec.includes('] Explain this passage\n'), `Other earlier questions should show quote, not bare "Explain this passage": ${otherSec}`);
    }

    // 3. Ask again (follow-up turn)
    const threadId = parseSseDone(askRes.text)?.thread?.id;
    assert.ok(threadId, 'Ask created thread');
    const iAgain = seen.length;
    await apiCall('POST', `/api/conversations/${threadId}/turns`, {
      agent: 'claude',
      model: 'sonnet',
      place: 'reader',
      allowRearrange: true,
      state: { supportedVerbs: ['passages.gather', 'desk.set', 'page.fold'] },
      prompt: 'And how does this link to the missing barometer?',
      anchor,
      horizonHint,
    });
    const againPrompt = seen[iAgain].prompt;
    const againHeader = againPrompt.split('\n<archive-material')[0];
    assert.ok(againHeader.includes('Do NOT reveal, hint at, or foreshadow'), 'Ask again has trusted no-spoiler rule');
    assert.ok(againHeader.includes("Write for the book's margin"), 'Ask again has margin-sized guidance');
    assert.ok(!againPrompt.includes('Shell vocabulary'), 'Literary Ask again ("how does this link...") omits shell vocabulary');
    assert.ok(againPrompt.includes('--- Conversation So Far ---'), 'Ask again keeps prior conversation turns');

    // 4. Quick Ask (and auto-routed short Reader Ask)
    const iQuick = seen.length;
    await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      quick: true,
      ephemeral: true,
      prompt: 'Who is speaking?',
      anchor,
      horizonHint,
    });
    const quickPrompt = seen[iQuick].prompt;
    const quickHeader = quickPrompt.split('\n<archive-material')[0];
    assert.ok(quickHeader.includes('Do NOT reveal, hint at, or foreshadow'), 'Quick Ask has trusted no-spoiler rule');
    assert.ok(quickHeader.includes('for the margin'), 'Quick Ask has margin guidance');
    assert.ok(quickPrompt.includes('Current place: The Logbook · ¶19 (read up to The Logbook · ¶20)'), 'Quick Ask shows Current place');
    assert.ok(quickPrompt.includes('Lines right after this passage (already read / in view):'), 'Quick Ask includes afterBlocks');
    assert.ok(quickPrompt.includes('turning the schooner south for Bristol'), 'Quick Ask includes text after passage <= horizon');
    assert.ok(!quickPrompt.includes('SPOILER_AFTER_HORIZON_22'), 'Quick Ask never leaks block after horizon');

    // 5. Rearrangement Reader Ask STILL includes Shell vocabulary!
    const iArr = seen.length;
    await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'reader',
      allowRearrange: true,
      state: { supportedVerbs: ['passages.gather', 'desk.set', 'page.fold'] },
      prompt: 'Make this easier on my eyes tonight.',
      anchor,
      horizonHint,
    });
    const arrPrompt = seen[iArr].prompt;
    assert.ok(arrPrompt.includes('Shell vocabulary'), 'Rearrangement request in Reader STILL includes Shell vocabulary');
    assert.ok(arrPrompt.includes('Do NOT reveal, hint at, or foreshadow'), 'Rearrangement request on a book still enforces no-spoiler rule');
  });

  await check('afterBlocks obeys privacy exclusions and per-book leave-out, and Part A stays capped', async () => {
    const anchor = { workId: 'w-skerry', textId: 't-skerry-2', block: 't-skerry-2:19', quote: 'October 12th.' };
    const horizonHint = { pageEnd: { textId: 't-skerry-2', block: 't-skerry-2:21' } };

    // Part A stays bounded (does not swallow all 18 preceding paragraphs)
    const ctxNormal = await gatherContext(dir, { mode: 'ask', anchor, prompt: 'What is going on?', horizonHint });
    assert.ok(ctxNormal.sizes.a <= 5600, `Part A stayed bounded (got ${ctxNormal.sizes.a} chars)`);
    assert.ok(ctxNormal.afterBlocks.some((b) => b.ref === 't-skerry-2:20'), 'afterBlocks includes block 20 <= horizon');
    assert.ok(!ctxNormal.afterBlocks.some((b) => b.ref === 't-skerry-2:22'), 'afterBlocks never crosses horizon to block 22');

    // Exclude block 20 via privacy exclusion -> must NOT appear in afterBlocks, contextItems, or prompt
    await setExclusion(dir, 't-skerry-2:20', true);
    const iPriv = seen.length;
    await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'What is going on?',
      anchor,
      horizonHint,
    });
    assert.ok(!seen[iPriv].prompt.includes('turning the schooner south for Bristol'), 'Excluded block 20 stayed out of afterBlocks');
    assert.ok(seen[iPriv].prompt.includes('PRIVATE_OR_HORIZON_TEST_BLOCK_21'), 'Non-excluded block 21 <= horizon still included');
    await setExclusion(dir, 't-skerry-2:20', false);

    // Leave out block 20 via per-book leave-out -> must NOT appear in afterBlocks
    await setBookLeftOut(dir, 'w-skerry', { ref: 't-skerry-2:20', kind: 'block', leaveOut: true });
    const ctxLeft = await gatherContext(dir, { mode: 'ask', anchor, prompt: 'What is going on?', horizonHint });
    assert.ok(!ctxLeft.afterBlocks.some((b) => b.ref === 't-skerry-2:20'), 'Left-out block 20 stayed out of afterBlocks');
    await setBookLeftOut(dir, 'w-skerry', { ref: 't-skerry-2:20', kind: 'block', leaveOut: false });
  });
} finally {
  resetConversationRunner();
  await srv.close();
  await closeArchiveIndex(dir);
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
