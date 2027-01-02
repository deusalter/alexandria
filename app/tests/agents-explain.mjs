#!/usr/bin/env node
// Tests for unified context gathering (app/server/agents/knows.mjs) and Explain in the Reader:
// - Marker words for every included part (a, b relevant cross-agent, b question-only list, c, d, e, f)
// - Marker words for everything that must stay out (horizon, re-reading, privacy, comments, leave-out)
// - Quick mode (ONLY a, current thread, and 2 nearest of b)
// - Ask & Explain both calling knows.mjs, streaming separation, "More" & follow-up turns
// - Speed benchmark: < 150 ms on a 300,000-word book with 400 earlier questions
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout, withArchiveIndex } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { gatherContext, saveBookStory } from '../server/agents/knows.mjs';
import { createActionStreamSplitter } from '../server/agents/stream-splitter.mjs';
import { startServer } from '../server/index.mjs';
import { addMemoryEntry, setExclusion } from '../server/memory/index.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 2000)}`);
  }
};

function makeTempArchive(prefix = 'alexandria-knows-') {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function writeFile(dir, rel, data) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
}

function parseSse(raw) {
  const events = [];
  for (const chunk of String(raw || '').split(/\r?\n\r?\n/)) {
    if (!chunk.trim()) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) {
      let data = dataLines.join('\n');
      try { data = JSON.parse(data); } catch {}
      events.push({ event, data });
    }
  }
  return events;
}

// ---------- 1. Stream splitter unit test ----------
await check('stream splitter streams prose immediately and hides alexandria-story', () => {
  const deltas = [];
  const splitter = createActionStreamSplitter((d) => deltas.push(d));
  splitter.push('Alden is watching ');
  assert.equal(deltas.join(''), 'Alden is watching ', 'first tokens stream immediately without buffering');
  splitter.push('the harbour through the rain.\n\n``');
  assert.equal(deltas.join(''), 'Alden is watching the harbour through the rain.\n\n', 'backtick prefix held cleanly');
  splitter.push('`alexandria-story\nAlden arrived at the northern quay in autumn. Mira met him at the customs house.');
  splitter.push('\n```');
  const res = splitter.finish();
  assert.equal(res.prose, 'Alden is watching the harbour through the rain.');
  assert.equal(deltas.join('').trim(), 'Alden is watching the harbour through the rain.');
  assert.ok(!deltas.join('').includes('alexandria-story'));
  assert.ok(!deltas.join('').includes('customs house'));
  assert.equal(res.story, 'Alden arrived at the northern quay in autumn. Mira met him at the customs house.');
});

// ---------- 2. Full server tests: parts a–f, horizon, privacy, leave-out, quick, Ask, Explain ----------
const dir = makeTempArchive('alexandria-knows-main-');
await ensureArchiveLayout(dir);

const CH1_BLOCKS = [
  'Alden carried the brass astrolabe down the icy quay while the bells of Oakhaven struck seven (MARKER_E_EARLIER_PLACE).',
  'Mira waited under the cedar awning, folding the stamped salt-ledger into her oilskin coat.',
  'She told him that Corvus had already sold the northern berth to a merchant from Keldris.',
  'Alden swore he would never surrender the berth while the river remained frozen.',
  'They drank bitter chicory at the watchhouse and listened to the ice groaning against the pilings.',
];
// Give ch2 realistic chapter length before the anchor so ch1 stays strictly in Part E (earlier places) rather than Part A's prev-chapter tail.
const CH2_PAD = 'Along the outer breakwater the winter tide rose against the timber cribs while foghorns answered one another down the estuary, and the customs clerks checked manifests beneath hooded tallow lamps as sledges unloaded salt barrels onto the slush-covered cobbles. '.repeat(8);
const CH2_BLOCKS = [
  `Three winters later the customs bell rang before dawn and the harbour fog lay thick as wool (MARKER_A_CH2_START). ${CH2_PAD}`,
  `Lanterns swayed from the yardarms while the watchmen stamped their boots on the frosted planks. ${CH2_PAD}`,
  `Alden stood on the upper gangway with Mira beside him, watching a dark sloop slip past the lantern. ${CH2_PAD}`,
  'Corvus stepped onto the planks with two armed clerks and demanded the ledger (MARKER_A_BEFORE).',
  'He reached into his coat and laid the brass astrolabe on the barrel between them (MARKER_A_PASSAGE).', // block 5 (idx 4)
  'She did not blink, though her fingers tightened around the oilskin seam.', // block 6 (idx 5) — pageEnd
  'Behind them, SPOILER_NEXT_BLOCK_XQ91 tumbled from the rigging into the black water.', // block 7 (idx 6) — AFTER horizon!
  'Corvus laughed and spoke the secret word SPOILER_CH2_LATE_XQ92 before vanishing into the mist.',
  'At noon the harbour master sealed the gate and declared SPOILER_CH2_END_XQ93.',
];
const CH3_BLOCKS = [
  'In the spring Mira discovered that SPOILER_CH3_BODY_XQ94 had forged the whole charter.',
  'Alden sailed east and never saw Oakhaven again.',
];

writeFile(dir, 'books/w-harbour/meta.json', {
  id: 'w-harbour',
  title: 'The Frozen Quay',
  author: 'E. K. Finch',
  year: 1924,
  textIds: ['t-harbour-1', 't-harbour-2', 't-harbour-3'],
  anchorTexts: ['t-harbour-1', 't-harbour-2', 't-harbour-3'],
  note: 'Whole-book note with SPOILER_BOOK_NOTE_XQ95.',
});
writeFile(dir, 'books/w-harbour/text/001.json', {
  id: 't-harbour-1', workId: 'w-harbour', n: 1, title: 'The Salt Ledger', form: 'prose', footnotes: [],
  blocks: CH1_BLOCKS.map((text, i) => ({ id: `t-harbour-1:${i + 1}`, n: i + 1, kind: 'p', text })),
});
writeFile(dir, 'books/w-harbour/text/002.json', {
  id: 't-harbour-2', workId: 'w-harbour', n: 2, title: 'The Upper Gangway', form: 'prose',
  footnotes: [
    { id: 'fn-early', block: 't-harbour-2:5', label: '1', paragraphs: ['An astrolabe was often pledged as surety in river courts (MARKER_A_FN).'] },
    { id: 'fn-late', block: 't-harbour-2:7', label: '2', paragraphs: ['Footnote after horizon with SPOILER_LATER_FOOTNOTE_XQ96.'] },
  ],
  blocks: CH2_BLOCKS.map((text, i) => ({ id: `t-harbour-2:${i + 1}`, n: i + 1, kind: 'p', text })),
});
writeFile(dir, 'books/w-harbour/text/003.json', {
  id: 't-harbour-3', workId: 'w-harbour', n: 3, title: 'SPOILER_CH3_TITLE_XQ97 The Forged Charter', form: 'prose', footnotes: [],
  blocks: CH3_BLOCKS.map((text, i) => ({ id: `t-harbour-3:${i + 1}`, n: i + 1, kind: 'p', text })),
});

// Margin notes: near open note, earlier open note (with %%comment%% and <!--comment-->), private note, and after-horizon notes.
const notesLines = [
  JSON.stringify({
    id: 'a-open-near', date: '2026-12-20', kind: 'note', workId: 'w-harbour', textId: 't-harbour-2',
    target: 't-harbour-2:4', block: 't-harbour-2:4', quote: 'two armed clerks',
    note: 'MARKER_D_NEAR_NOTE Corvus brought armed clerks to intimidate them. <!--html-comment-hidden-->',
  }),
  JSON.stringify({
    id: 'a-open-1', date: '2026-12-18', kind: 'note', workId: 'w-harbour', textId: 't-harbour-1',
    target: 't-harbour-1:2', block: 't-harbour-1:2', quote: 'stamped salt-ledger',
    note: 'MARKER_D_FAR_NOTE Remember Mira hid the salt-ledger in her coat. %%private-comment-hidden%%',
  }),
  JSON.stringify({
    id: 'a-private-1', date: '2026-12-18', kind: 'note', workId: 'w-harbour', textId: 't-harbour-1',
    target: 't-harbour-1:3', block: 't-harbour-1:3', quote: 'northern berth',
    note: 'SECRET_PRIVATE_NOTE_ZX88 never send this.',
  }),
  JSON.stringify({
    id: 'a-after-1', date: '2026-12-20', kind: 'note', workId: 'w-harbour', textId: 't-harbour-2',
    target: 't-harbour-2:7', block: 't-harbour-2:7', quote: 'SPOILER_NEXT_BLOCK_XQ91',
    note: 'Note after horizon with SPOILER_LATER_NOTE_XQ98.',
  }),
  JSON.stringify({
    id: 'a-after-ch3', date: '2026-12-20', kind: 'note', workId: 'w-harbour', textId: 't-harbour-3',
    target: 't-harbour-3:1', block: 't-harbour-3:1', quote: 'forged the whole charter',
    note: 'Ch3 note with SPOILER_CH3_NOTE_XQ99.',
  }),
];
writeFile(dir, 'notes/w-harbour.jsonl', notesLines.join('\n') + '\n');

// Earlier questions in this book:
// - s-101: weeks earlier, answered by Codex, touches Corvus & the northern berth (Part b relevant + cross-agent + answer trimmed!)
// - s-103: nearby in ch2:2 (Part b relevant — 2nd nearest for quick mode)
// - s-104: unrelated older question (2026-11-10) -> Part b question-only list
// - s-105: unrelated newer question (2026-12-05) -> Part b question-only list (must sort ahead of s-104!)
// - s-102: anchored in ch3 (AFTER horizon -> MUST stay out!)
// - s-106: anchored in ch2:7 (same chapter AFTER horizon -> MUST stay out!)
// - s-107: anchored in ch1:1, but answer cites t-harbour-3:1 (AFTER horizon -> MUST stay out!)
writeFile(dir, 'summons/s-100.json', {
  id: 's-100', date: '2026-11-20', createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z',
  surface: 'reader', place: 'reader', agent: 'claude', participants: ['claude'],
  anchor: { ref: 't-harbour-1:2', workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:2', quote: 'stamped salt-ledger' },
  prompt: 'MARKER_B_CH1_EARLY_Q Why is Mira hiding the salt-ledger?',
  response: ['She keeps it in her oilskin coat so the customs clerks cannot seize it.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'MARKER_B_CH1_EARLY_Q Why is Mira hiding the salt-ledger?', sources: [{ ref: 't-harbour-1:2', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }], status: 'done', at: '2026-11-20T10:00:00Z' },
    { id: 'turn-2', by: 'claude', text: 'She keeps it in her oilskin coat so the customs clerks cannot seize it.', sources: [{ ref: 't-harbour-1:2', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }, { ref: 'w-harbour', kind: 'work', workId: 'w-harbour' }], status: 'done', at: '2026-11-20T10:00:05Z' },
  ],
});
writeFile(dir, 'summons/s-101.json', {
  id: 's-101', kind: 'explain', date: '2026-11-28', createdAt: '2026-11-28T10:00:00Z', updatedAt: '2026-11-28T10:00:00Z',
  surface: 'reader', place: 'reader', agent: 'codex', participants: ['codex'],
  anchor: { ref: 't-harbour-1:3', workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:3', quote: 'Corvus had already sold the northern berth' },
  explain: { workId: 'w-harbour', wholePage: false, horizon: { textId: 't-harbour-1', chapterIdx: 0, blockId: 't-harbour-1:5', blockIdx: 4 } },
  prompt: 'MARKER_B_REL_Q Why did Corvus sell the northern berth to Keldris?',
  response: [
    'MARKER_B_REL_A Mira warns Alden that Corvus sold the northern berth to a merchant from Keldris before the river froze. This first sentence establishes the rivalry cleanly and runs long enough so the third sentence stays inside the 700-char whole-answer cap for the single best matching thread. '.repeat(3) + 'MARKER_B_REL_SENT3_TRIMMED should be trimmed out once past 700 characters so the answer ends with […].',
  ],
  turns: [
    { id: 'turn-1', by: 'you', text: 'MARKER_B_REL_Q Why did Corvus sell the northern berth to Keldris?', sources: [{ ref: 't-harbour-1:3', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }], status: 'done', at: '2026-11-28T10:00:00Z' },
    { id: 'turn-2', by: 'codex', text: 'MARKER_B_REL_A Mira warns Alden that Corvus sold the northern berth to a merchant from Keldris before the river froze. This first sentence establishes the rivalry cleanly and runs long enough so the third sentence stays inside the 700-char whole-answer cap for the single best matching thread. '.repeat(3) + 'MARKER_B_REL_SENT3_TRIMMED should be trimmed out once past 700 characters so the answer ends with […].', sources: [{ ref: 't-harbour-1:3', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }, { ref: 'w-harbour', kind: 'work', workId: 'w-harbour' }], status: 'done', at: '2026-11-28T10:00:05Z' },
  ],
});
writeFile(dir, 'summons/s-103.json', {
  id: 's-103', date: '2026-12-19', createdAt: '2026-12-19T09:00:00Z', updatedAt: '2026-12-19T09:00:00Z',
  surface: 'reader', place: 'reader', agent: 'antigravity', participants: ['antigravity'],
  anchor: { ref: 't-harbour-2:2', workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:2', quote: 'Lanterns swayed from the yardarms' },
  prompt: 'MARKER_B_NEAR_Q What time of day is the watch?',
  response: ['MARKER_B_NEAR_A It is just before dawn in heavy fog.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'MARKER_B_NEAR_Q What time of day is the watch?', sources: [{ ref: 't-harbour-2:2', kind: 'block', workId: 'w-harbour', textId: 't-harbour-2' }], status: 'done', at: '2026-12-19T09:00:00Z' },
    { id: 'turn-2', by: 'antigravity', text: 'MARKER_B_NEAR_A It is just before dawn in heavy fog.', sources: [{ ref: 't-harbour-2:2', kind: 'block', workId: 'w-harbour', textId: 't-harbour-2' }, { ref: 'w-harbour', kind: 'work', workId: 'w-harbour' }], status: 'done', at: '2026-12-19T09:00:05Z' },
  ],
});
writeFile(dir, 'summons/s-104.json', {
  id: 's-104', date: '2026-11-10', createdAt: '2026-11-10T08:00:00Z', updatedAt: '2026-11-10T08:00:00Z',
  surface: 'reader', place: 'reader', agent: 'claude', participants: ['claude'],
  anchor: { ref: 't-harbour-1:5', workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:5', quote: 'bitter chicory' },
  prompt: 'MARKER_B_LIST_OLD_Q What kind of beverage is chicory?',
  response: ['MARKER_B_LIST_OLD_ANS Roasted chicory root brewed like coffee.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'MARKER_B_LIST_OLD_Q What kind of beverage is chicory?', sources: [{ ref: 't-harbour-1:5', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }], status: 'done', at: '2026-11-10T08:00:00Z' },
    { id: 'turn-2', by: 'claude', text: 'MARKER_B_LIST_OLD_ANS Roasted chicory root brewed like coffee.', sources: [{ ref: 't-harbour-1:5', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }, { ref: 'w-harbour', kind: 'work', workId: 'w-harbour' }], status: 'done', at: '2026-11-10T08:00:05Z' },
  ],
});
writeFile(dir, 'summons/s-105.json', {
  id: 's-105', date: '2026-12-05', createdAt: '2026-12-05T08:00:00Z', updatedAt: '2026-12-05T08:00:00Z',
  surface: 'reader', place: 'reader', agent: 'codex', participants: ['codex'],
  anchor: { ref: 't-harbour-1:5', workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:5', quote: 'groaning against the pilings' },
  prompt: 'MARKER_B_LIST_NEW_Q What are wooden pilings made of?',
  response: ['MARKER_B_LIST_NEW_ANS Heavy timber posts driven into the riverbed.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'MARKER_B_LIST_NEW_Q What are wooden pilings made of?', sources: [{ ref: 't-harbour-1:5', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }], status: 'done', at: '2026-12-05T08:00:00Z' },
    { id: 'turn-2', by: 'codex', text: 'MARKER_B_LIST_NEW_ANS Heavy timber posts driven into the riverbed.', sources: [{ ref: 't-harbour-1:5', kind: 'block', workId: 'w-harbour', textId: 't-harbour-1' }, { ref: 'w-harbour', kind: 'work', workId: 'w-harbour' }], status: 'done', at: '2026-12-05T08:00:05Z' },
  ],
});
// Wait — s-104 & s-105 have chapDist = 1 (proximityScore = 2.5), so add enough nearer/matching threads or put s-104/s-105 further away?
// Let's also verify in a 6+ chapter setup (or with 7 earlier threads) that older unrelated questions land in `otherQuestions`!
// Here we add 5 more nearby threads (s-108..s-112) in ch2 so s-104 and s-105 overflow into `otherQuestions` (question-only list, newest first)!
for (let k = 0; k < 5; k++) {
  const sid = `s-${108 + k}`;
  writeFile(dir, `summons/${sid}.json`, {
    id: sid, date: `2026-12-${12 + k}`, createdAt: `2026-12-${12 + k}T09:00:00Z`, updatedAt: `2026-12-${12 + k}T09:00:00Z`,
    surface: 'reader', place: 'reader', agent: 'claude', participants: ['claude'],
    anchor: { ref: `t-harbour-2:${(k % 4) + 1}`, workId: 'w-harbour', textId: 't-harbour-2', block: `t-harbour-2:${(k % 4) + 1}`, quote: CH2_BLOCKS[k % 4].split(' ').slice(0, 5).join(' ') },
    prompt: `Nearby question ${k + 1} about Alden and Corvus on the gangway`,
    response: [`Nearby answer ${k + 1} about the confrontation.`],
    turns: [
      { id: 'turn-1', by: 'you', text: `Nearby question ${k + 1} about Alden and Corvus on the gangway`, sources: [{ ref: `t-harbour-2:${(k % 4) + 1}`, kind: 'block', workId: 'w-harbour', textId: 't-harbour-2' }], status: 'done', at: `2026-12-${12 + k}T09:00:00Z` },
      { id: 'turn-2', by: 'claude', text: `Nearby answer ${k + 1} about the confrontation.`, sources: [{ ref: `t-harbour-2:${(k % 4) + 1}`, kind: 'block', workId: 'w-harbour', textId: 't-harbour-2' }, { ref: 'w-harbour', kind: 'work', workId: 'w-harbour' }], status: 'done', at: `2026-12-${12 + k}T09:00:05Z` },
    ],
  });
}

// After-horizon earlier questions (MUST stay out!):
writeFile(dir, 'summons/s-102.json', {
  id: 's-102', date: '2026-12-20', createdAt: '2026-12-20T11:00:00Z', updatedAt: '2026-12-20T11:00:00Z',
  surface: 'reader', place: 'reader', agent: 'claude', participants: ['claude'],
  anchor: { ref: 't-harbour-3:1', workId: 'w-harbour', textId: 't-harbour-3', block: 't-harbour-3:1', quote: 'forged the whole charter' },
  prompt: 'SPOILER_LATER_THREAD_Q_XQ100 What happened in spring?',
  response: ['SPOILER_LATER_THREAD_XQ100 explains the forged charter.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'SPOILER_LATER_THREAD_Q_XQ100 What happened in spring?', status: 'done', at: '2026-12-20T11:00:00Z' },
    { id: 'turn-2', by: 'claude', text: 'SPOILER_LATER_THREAD_XQ100 explains the forged charter.', status: 'done', at: '2026-12-20T11:00:05Z' },
  ],
});
writeFile(dir, 'summons/s-106.json', {
  id: 's-106', date: '2026-12-20', createdAt: '2026-12-20T11:30:00Z', updatedAt: '2026-12-20T11:30:00Z',
  surface: 'reader', place: 'reader', agent: 'claude', participants: ['claude'],
  anchor: { ref: 't-harbour-2:7', workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:7', quote: 'black water' },
  prompt: 'SPOILER_SAMECHAP_LATE_THREAD_XQ103 Who fell from the rigging?',
  response: ['SPOILER_SAMECHAP_LATE_THREAD_ANS_XQ103 fell into the black water.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'SPOILER_SAMECHAP_LATE_THREAD_XQ103 Who fell from the rigging?', status: 'done', at: '2026-12-20T11:30:00Z' },
    { id: 'turn-2', by: 'claude', text: 'SPOILER_SAMECHAP_LATE_THREAD_ANS_XQ103 fell into the black water.', status: 'done', at: '2026-12-20T11:30:05Z' },
  ],
});
writeFile(dir, 'summons/s-107.json', {
  id: 's-107', date: '2026-12-20', createdAt: '2026-12-20T11:45:00Z', updatedAt: '2026-12-20T11:45:00Z',
  surface: 'reader', place: 'reader', agent: 'claude', participants: ['claude'],
  anchor: { ref: 't-harbour-1:1', workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:1', quote: 'brass astrolabe' },
  prompt: 'SPOILER_CITED_LATER_THREAD_XQ104 Does this link to later?',
  response: ['Yes, compare this with t-harbour-3:1 where the charter is forged.'],
  turns: [
    { id: 'turn-1', by: 'you', text: 'SPOILER_CITED_LATER_THREAD_XQ104 Does this link to later?', status: 'done', at: '2026-12-20T11:45:00Z' },
    { id: 'turn-2', by: 'claude', text: 'Yes, compare this with t-harbour-3:1 where the charter is forged.', status: 'done', at: '2026-12-20T11:45:05Z' },
  ],
});

// Agent's own memory: one citing chapter 1 (allowed for full mode, MUST stay out for Quick), one citing chapter 3 (AFTER horizon — must NOT be sent!), plus an about:you preference (MUST stay out for Quick).
await addMemoryEntry(dir, 'claude', {
  kind: 'understanding', about: 'work',
  claim: 'QUICKMEMORY_CORVUS_M99: Corvus sold the northern berth to a merchant from Keldris.',
  sure: 0.9,
  evidence: [{ ref: 't-harbour-1:3', workId: 'w-harbour', textId: 't-harbour-1', quote: 'Corvus had already sold the northern berth to a merchant from Keldris.' }],
}, { stands: true });
await addMemoryEntry(dir, 'claude', {
  kind: 'understanding', about: 'you',
  claim: 'QUICKMEMORY_ABOUT_YOU_M98: Keep answers brief.',
  sure: 1,
  at: '2026-12-20T09:00:00Z',
  asked: true,
  evidence: [{ ref: 's-100:turn-1', quote: 'Keep answers brief.' }],
}, { stands: true });
await addMemoryEntry(dir, 'claude', {
  kind: 'understanding', about: 'work',
  claim: 'SPOILER_LATER_AGENT_MEMORY_XQ101: The charter was forged in spring.',
  sure: 0.9,
  evidence: [{ ref: 't-harbour-3:1', workId: 'w-harbour', textId: 't-harbour-3', quote: 'forged the whole charter' }],
}, { stands: true });

// Pre-seed story-so-far entries: one at ch1 (<= horizon) and one at ch3 (AFTER horizon — must NOT be sent!).
await saveBookStory(dir, 'w-harbour', {
  horizon: { textId: 't-harbour-1', chapterIdx: 0, blockId: 't-harbour-1:5', blockIdx: 4 },
  summary: 'MARKER_C_STORY_OK At Oakhaven, Mira hid the stamped salt-ledger after Corvus sold the northern berth to Keldris.',
  agent: 'claude',
  threadId: 's-101',
});
await saveBookStory(dir, 'w-harbour', {
  horizon: { textId: 't-harbour-3', chapterIdx: 2, blockId: 't-harbour-3:1', blockIdx: 0 },
  summary: 'SPOILER_LATER_STORY_XQ102 In chapter three Mira proved the charter was forged.',
  agent: 'claude',
  threadId: 's-102',
});

// Mark a-private-1 as excluded via existing privacy API (ensure story timestamp is later or re-save story after exclusion).
await setExclusion(dir, 'a-private-1', true, { kind: 'note', label: 'Private note' });
await new Promise((r) => setTimeout(r, 15));
await saveBookStory(dir, 'w-harbour', {
  horizon: { textId: 't-harbour-1', chapterIdx: 0, blockId: 't-harbour-1:5', blockIdx: 4 },
  summary: 'MARKER_C_STORY_OK At Oakhaven, Mira hid the stamped salt-ledger after Corvus sold the northern berth to Keldris.',
  agent: 'claude',
  threadId: 's-101',
});

// Set reading place in state.json to chapter 2, block 3 (earlier than pageEnd block 6).
writeFile(dir, 'state.json', {
  'place.w-harbour': { textId: 't-harbour-2', block: 't-harbour-2:3', at: 0 },
});

const seenCalls = [];
setConversationRunner(async ({ agent, prompt, useMcp, onDelta }) => {
  seenCalls.push({ agent, prompt, useMcp });
  if (prompt.includes('YOUR TASK (go deeper)')) {
    const body = 'The pronoun "He" tracks back to Alden or Corvus from the sentence before, and the "brass astrolabe" echoes Chapter 1 ("carried the brass astrolabe down the icy quay").';
    onDelta?.(body);
    return body;
  }
  if (prompt.includes('YOUR TASK (follow-up question)')) {
    const body = 'We have only read up to the upper gangway; nothing further is shown yet.';
    onDelta?.(body);
    return body;
  }
  const readerPromptSection = prompt.slice(prompt.lastIndexOf('<reader-prompt>'));
  if (readerPromptSection.includes('ASK_HORIZON_TRIGGER_ZX77')) {
    const body = 'ASK_HORIZON_FACT_ZX77 The brass astrolabe was laid on the barrel between them.';
    onDelta?.(body);
    return body;
  }
  const visible = 'Three winters after Oakhaven, Corvus confronts Alden and Mira on the gangway over the ledger, and one of the two men sets the brass astrolabe on the barrel as a stake.';
  const story = 'In winter at Oakhaven, Mira hid the stamped salt-ledger after Corvus sold the northern berth to Keldris. Three winters later, Corvus boards the upper gangway with armed clerks to demand the ledger while the brass astrolabe is placed between them.';
  onDelta?.(visible.slice(0, 40));
  onDelta?.(visible.slice(40) + '\n\n```alexandria-story\n');
  onDelta?.(story + '\n```');
  return `${visible}\n\n\`\`\`alexandria-story\n${story}\n\`\`\``;
});

const srv = await startServer({ archiveDir: dir, port: 0 });
const apiCall = async (method, url, body) => {
  const res = await fetch(`http://${srv.host}:${srv.port}${url}`, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, text, json };
};

const ALL_SPOILERS = [
  'SPOILER_NEXT_BLOCK_XQ91',
  'SPOILER_CH2_LATE_XQ92',
  'SPOILER_CH2_END_XQ93',
  'SPOILER_CH3_BODY_XQ94',
  'SPOILER_BOOK_NOTE_XQ95',
  'SPOILER_LATER_FOOTNOTE_XQ96',
  'SPOILER_CH3_TITLE_XQ97',
  'SPOILER_LATER_NOTE_XQ98',
  'SPOILER_CH3_NOTE_XQ99',
  'SPOILER_LATER_THREAD_Q_XQ100',
  'SPOILER_LATER_THREAD_XQ100',
  'SPOILER_LATER_AGENT_MEMORY_XQ101',
  'SPOILER_LATER_STORY_XQ102',
  'SPOILER_SAMECHAP_LATE_THREAD_XQ103',
  'SPOILER_SAMECHAP_LATE_THREAD_ANS_XQ103',
  'SPOILER_CITED_LATER_THREAD_XQ104',
  'SECRET_PRIVATE_NOTE_ZX88',
  'private-comment-hidden',
  'html-comment-hidden',
];

try {
  let explainThreadId = null;

  await check('Parts a–f markers included and every forbidden marker excluded in Explain', async () => {
    const body = {
      agent: 'claude',
      place: 'reader',
      useMcp: true,        // forced OFF
      allowRearrange: true, // forced OFF
      anchor: {
        workId: 'w-harbour',
        textId: 't-harbour-2',
        block: 't-harbour-2:5',
        quote: 'He reached into his coat and laid the brass astrolabe on the barrel between them (MARKER_A_PASSAGE).',
      },
      explain: {
        depth: 'brief',
        pageStart: { textId: 't-harbour-2', block: 't-harbour-2:1' },
        pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:6' },
      },
    };

    // 1. Check /api/privacy/preview.
    const prev = await apiCall('POST', '/api/privacy/preview', body);
    assert.equal(prev.status, 200);
    assert.equal(prev.json.allowed, true);
    const prevStr = JSON.stringify(prev.json);
    for (const marker of ALL_SPOILERS) {
      assert.ok(!prevStr.includes(marker), `Marker "${marker}" leaked into /api/privacy/preview!`);
    }

    // 2. Call POST /api/conversations with NO prompt text.
    const beforeCalls = seenCalls.length;
    const resp = await apiCall('POST', '/api/conversations', body);
    assert.equal(resp.status, 200);
    assert.equal(seenCalls.length, beforeCalls + 1, 'exactly one agent call made');

    const call = seenCalls[beforeCalls];
    assert.equal(call.useMcp, false, 'MCP tools MUST be off for Explain');

    // Verify ZERO forbidden markers leaked.
    for (const marker of ALL_SPOILERS) {
      assert.ok(!call.prompt.includes(marker), `Forbidden marker "${marker}" leaked into Explain prompt!`);
    }

    // Part a: chosen words, surrounding lines, in-horizon footnote.
    assert.ok(call.prompt.includes('MARKER_A_PASSAGE'), 'part a: chosen passage present');
    assert.ok(call.prompt.includes('MARKER_A_BEFORE'), 'part a: preceding lines present');
    assert.ok(call.prompt.includes('MARKER_A_FN'), 'part a: in-horizon footnote present');

    // Part b: relevant earlier question (weeks earlier, cross-agent Codex -> Claude), cut answer ends with […].
    assert.ok(call.prompt.includes('MARKER_B_REL_Q'), 'part b relevant: whole question present');
    assert.ok(call.prompt.includes('MARKER_B_REL_A'), 'part b relevant: answer present');
    assert.ok(call.prompt.includes('answered by Codex'), 'part b relevant: says which other agent answered');
    assert.ok(call.prompt.includes('[…]'), 'part b relevant: shortened answer explicitly marked with […]');
    assert.ok(!call.prompt.includes('MARKER_B_REL_SENT3_TRIMMED'), 'part b relevant: answer past 700-char cap trimmed with […]');

    // Part b: question-only list for older unrelated questions, newest first, WITHOUT their answers.
    const idxNew = call.prompt.indexOf('MARKER_B_LIST_NEW_Q');
    const idxOld = call.prompt.indexOf('MARKER_B_LIST_OLD_Q');
    assert.ok(idxNew > 0 && idxOld > 0, 'part b list: older unrelated questions listed by question');
    assert.ok(idxNew < idxOld, 'part b list: newest first');
    assert.ok(!call.prompt.includes('MARKER_B_LIST_NEW_ANS'), 'part b list: omits answer body for question-only list');
    assert.ok(!call.prompt.includes('MARKER_B_LIST_OLD_ANS'), 'part b list: omits answer body for question-only list');

    // Part c: saved story-so-far up to horizon.
    assert.ok(call.prompt.includes('MARKER_C_STORY_OK'), 'part c: story so far up to horizon present');

    // Part d: open marks & notes, near ones first.
    const idxNearNote = call.prompt.indexOf('MARKER_D_NEAR_NOTE');
    const idxFarNote = call.prompt.indexOf('MARKER_D_FAR_NOTE');
    assert.ok(idxNearNote > 0 && idxFarNote > 0, 'part d: open book notes present');
    assert.ok(idxNearNote < idxFarNote, 'part d: near notes ordered before far notes');

    // Part e: earlier place in ch1 matching brass astrolabe / Alden.
    assert.ok(call.prompt.includes('MARKER_E_EARLIER_PLACE'), 'part e: earlier matching passage present');

    // Part f: in-horizon agent memory.
    assert.ok(call.prompt.includes('Corvus sold the northern berth to a merchant from Keldris.'), 'part f: in-horizon agent memory present');

    // SSE streaming separated prose from hidden story-so-far and returned `knows` receipt.
    const events = parseSse(resp.text);
    const streamedText = events.filter((e) => e.event === 'delta').map((e) => e.data.text).join('');
    assert.ok(streamedText.includes('Corvus confronts Alden'), 'visible prose streamed');
    assert.ok(!streamedText.includes('alexandria-story'), 'story fence never streamed');

    const doneEv = events.find((e) => e.event === 'done');
    assert.ok(doneEv, 'done SSE event emitted');
    assert.equal(doneEv.data.storyUpdated, true);
    assert.ok(doneEv.data.knows && typeof doneEv.data.knows.summary === 'string', 'knows receipt emitted');
    assert.ok(doneEv.data.knows.summary.includes('this chapter'), 'knows summary names this chapter');
    assert.ok(doneEv.data.knows.summary.includes('earlier question'), 'knows summary counts earlier questions');
    assert.ok(doneEv.data.knows.summary.includes('2 notes'), 'knows summary counts notes');
    assert.ok(doneEv.data.knows.sizes.a > 0 && doneEv.data.knows.sizes.b > 0 && doneEv.data.knows.sizes.c > 0 && doneEv.data.knows.sizes.d > 0 && doneEv.data.knows.sizes.e > 0, 'all parts a–e measured');
    explainThreadId = doneEv.data.thread.id;

    // Outbound ledger contains ZERO forbidden markers.
    const outRes = await apiCall('GET', '/api/privacy/outbound');
    assert.equal(outRes.status, 200);
    const outStr = JSON.stringify(outRes.json);
    for (const marker of ALL_SPOILERS) {
      assert.ok(!outStr.includes(marker), `Marker "${marker}" leaked into outbound ledger!`);
    }

    // Story-so-far renewed at ch2:6 horizon.
    const storyRes = await apiCall('GET', '/api/works/w-harbour/story');
    assert.equal(storyRes.status, 200);
    const ch2Entry = storyRes.json.entries.find((e) => e.horizon.textId === 't-harbour-2' && e.horizon.blockIdx === 5);
    assert.ok(ch2Entry, 'story.json saved entry at ch2 horizon');
  });

  await check('Ordinary Reader Ask uses knows.mjs, recalls earlier cross-agent questions, and enforces horizon', async () => {
    const before = seenCalls.length;
    const resp = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'Like Codex said earlier about Corvus and the northern berth — who was that again?',
      anchor: {
        workId: 'w-harbour',
        textId: 't-harbour-2',
        block: 't-harbour-2:5',
        quote: 'brass astrolabe',
      },
      horizonHint: {
        pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:6' },
      },
    });
    assert.equal(resp.status, 200);
    const call = seenCalls[before];
    assert.ok(call.prompt.includes('MARKER_B_REL_Q'), 'Ask includes relevant earlier question');
    assert.ok(call.prompt.includes('MARKER_B_REL_A'), 'Ask includes shortened answer from Codex');
    assert.ok(call.prompt.includes('answered by Codex'), 'Ask names the other agent');
    assert.ok(call.prompt.includes('MARKER_D_NEAR_NOTE'), 'Ask includes open book note');
    assert.ok(call.prompt.includes('MARKER_E_EARLIER_PLACE'), 'Ask includes earlier passage');
    for (const marker of ALL_SPOILERS) {
      assert.ok(!call.prompt.includes(marker), `Marker "${marker}" leaked into Reader Ask prompt!`);
    }
    const doneEv = parseSse(resp.text).find((e) => e.event === 'done');
    assert.ok(doneEv?.data?.knows?.summary, 'Reader Ask returns knows receipt');
  });

  await check('Quick mode gets ONLY part a, current thread, and 2 nearest of part b (no c, d, e, question list, or agent memory)', async () => {
    const quickBody = {
      agent: 'claude',
      place: 'reader',
      quick: true,
      useMcp: true,
      allowRearrange: true,
      prompt: 'Who is Corvus at the northern berth in Keldris, and who is holding the astrolabe here?',
      anchor: {
        workId: 'w-harbour',
        textId: 't-harbour-2',
        block: 't-harbour-2:5',
        quote: 'brass astrolabe',
      },
      horizonHint: {
        pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:6' },
      },
    };
    const prev = await apiCall('POST', '/api/privacy/preview', quickBody);
    assert.equal(prev.status, 200);
    const prevStr = JSON.stringify(prev.json);
    assert.ok(!prevStr.includes('QUICKMEMORY_CORVUS_M99'), 'Quick preview omits agent work memory');
    assert.ok(!prevStr.includes('QUICKMEMORY_ABOUT_YOU_M98'), 'Quick preview omits reader memory');

    const before = seenCalls.length;
    const resp = await apiCall('POST', '/api/conversations', quickBody);
    assert.equal(resp.status, 200);
    const call = seenCalls[before];
    assert.equal(call.useMcp, false, 'Quick mode keeps MCP off');
    assert.ok(call.prompt.includes('MARKER_A_PASSAGE'), 'Quick mode includes part a passage');
    assert.ok(call.prompt.includes('MARKER_A_BEFORE'), 'Quick mode includes immediate lines before');
    assert.ok(!call.prompt.includes('QUICKMEMORY_CORVUS_M99'), 'Quick mode omits agent work memory');
    assert.ok(!call.prompt.includes('QUICKMEMORY_ABOUT_YOU_M98'), 'Quick mode omits reader memory');
    assert.ok(!call.prompt.includes('Story so far (up to here):'), 'Quick mode omits part c story');
    assert.ok(!call.prompt.includes('MARKER_C_STORY_OK'), 'Quick mode omits part c marker');
    assert.ok(!call.prompt.includes('MARKER_D_NEAR_NOTE'), 'Quick mode omits part d notes');
    assert.ok(!call.prompt.includes('MARKER_E_EARLIER_PLACE'), 'Quick mode omits part e earlier places');
    assert.ok(!call.prompt.includes('Other earlier questions asked in this book'), 'Quick mode omits question-only list');
    assert.ok(!call.prompt.includes('MARKER_B_LIST_OLD_Q'), 'Quick mode omits far unrelated questions');
    for (const marker of ALL_SPOILERS) {
      assert.ok(!call.prompt.includes(marker), `Marker "${marker}" leaked into Quick prompt!`);
    }
    const doneEv = parseSse(resp.text).find((e) => e.event === 'done');
    const knows = doneEv?.data?.knows;
    assert.ok(knows, 'Quick mode returns knows receipt');
    assert.equal(knows.mode, 'quick');
    assert.equal(knows.sizes.c, 0);
    assert.equal(knows.sizes.d, 0);
    assert.equal(knows.sizes.e, 0);
    const bItems = knows.items.filter((it) => it.part === 'b');
    assert.ok(bItems.length >= 1 && bItems.length <= 2, `Quick mode includes at most 2 nearest of b (got ${bItems.length})`);
  });

  await check('Earlier ordinary Ask answer with wider recorded horizon stays out on an earlier horizon (Ask and Quick)', async () => {
    // Keep saved place at ch2:3, ask an ordinary question anchored at ch2:2 with pageEnd at ch2:6
    // whose plain-prose answer contains a fact from ch2:5 without any t-ref citation.
    writeFile(dir, 'state.json', {
      'place.w-harbour': { textId: 't-harbour-2', block: 't-harbour-2:3', at: 0 },
    });
    const wideRes = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'ASK_HORIZON_TRIGGER_ZX77 What happens on the gangway?',
      anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:2' },
      horizonHint: { pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:6' } },
    });
    assert.equal(wideRes.status, 200);

    // Now ask fresh Ask AND fresh Quick at ch2:3 with pageEnd ch2:3 -> the ch2:6-horizon answer MUST stay out!
    const askNarrowBody = {
      agent: 'claude',
      place: 'reader',
      prompt: 'What is happening on the gangway so far?',
      anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:3' },
      horizonHint: { pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:3' } },
    };
    const prevAsk = await apiCall('POST', '/api/privacy/preview', askNarrowBody);
    assert.equal(prevAsk.status, 200);
    assert.ok(!JSON.stringify(prevAsk.json).includes('ASK_HORIZON_FACT_ZX77'), 'wider-horizon Ask stays out of Ask preview');

    const beforeAsk = seenCalls.length;
    const resAsk = await apiCall('POST', '/api/conversations', askNarrowBody);
    assert.equal(resAsk.status, 200);
    assert.ok(!seenCalls[beforeAsk].prompt.includes('ASK_HORIZON_FACT_ZX77'), 'wider-horizon Ask stays out of Ask prompt');

    const quickNarrowBody = { ...askNarrowBody, quick: true };
    const prevQuick = await apiCall('POST', '/api/privacy/preview', quickNarrowBody);
    assert.equal(prevQuick.status, 200);
    assert.ok(!JSON.stringify(prevQuick.json).includes('ASK_HORIZON_FACT_ZX77'), 'wider-horizon Ask stays out of Quick preview');

    const beforeQuick = seenCalls.length;
    const resQuick = await apiCall('POST', '/api/conversations', quickNarrowBody);
    assert.equal(resQuick.status, 200);
    assert.ok(!seenCalls[beforeQuick].prompt.includes('ASK_HORIZON_FACT_ZX77'), 'wider-horizon Ask stays out of Quick prompt');

    // Same-thread replies (ordinary AND quick: true) on the wideRes thread at narrower horizon ch2:3
    // KEEP the turns of the conversation being continued (the reader already read them on screen),
    // while other conversations and the book's text remain bounded at the narrower horizon ch2:3.
    const wideThreadId = parseSse(wideRes.text).find((e) => e.event === 'done')?.data?.thread?.id;
    assert.ok(wideThreadId, 'captured wide-horizon threadId');

    const beforeReply = seenCalls.length;
    const resReply = await apiCall('POST', `/api/conversations/${wideThreadId}/turns`, {
      agent: 'claude',
      place: 'reader',
      prompt: 'Follow up at narrower horizon',
      anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:2' },
      horizonHint: { pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:3' } },
    });
    assert.equal(resReply.status, 200);
    assert.ok(seenCalls[beforeReply].prompt.includes('ASK_HORIZON_FACT_ZX77'), 'continued conversation keeps its own prior answer at narrower horizon');
    assert.ok(!seenCalls[beforeReply].prompt.includes('SECRET_SPOILER_BEACON_999'), 'book text still respects narrower horizon on same-thread reply');

    const beforeQuickReply = seenCalls.length;
    const resQuickReply = await apiCall('POST', `/api/conversations/${wideThreadId}/turns`, {
      agent: 'claude',
      place: 'reader',
      quick: true,
      prompt: 'Quick follow up at narrower horizon',
      anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:2' },
      horizonHint: { pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:3' } },
    });
    assert.equal(resQuickReply.status, 200);
    assert.ok(seenCalls[beforeQuickReply].prompt.includes('ASK_HORIZON_FACT_ZX77'), 'continued conversation keeps its own prior answer in quick follow-up');
    assert.ok(!seenCalls[beforeQuickReply].prompt.includes('SECRET_SPOILER_BEACON_999'), 'book text still respects narrower horizon on same-thread quick reply');

    // Also verify `mode: 'quick'` spelling (without `quick: true`) omits memory, notes, and sets useMcp=false!
    const modeQuickBody = {
      agent: 'claude',
      place: 'reader',
      mode: 'quick',
      useMcp: true,
      allowRearrange: true,
      prompt: 'Who is Corvus at the northern berth in Keldris?',
      anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:2' },
      horizonHint: { pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:3' } },
    };
    const prevModeQuick = await apiCall('POST', '/api/privacy/preview', modeQuickBody);
    assert.equal(prevModeQuick.status, 200);
    const prevModeStr = JSON.stringify(prevModeQuick.json);
    assert.ok(!prevModeStr.includes('QUICKMEMORY_CORVUS_M99'), 'mode: quick preview omits agent work memory');
    assert.ok(!prevModeStr.includes('QUICKMEMORY_ABOUT_YOU_M98'), 'mode: quick preview omits reader memory');
    assert.ok(!prevModeStr.includes('MARKER_D_FAR_NOTE'), 'mode: quick preview omits book notes');

    const beforeModeQuick = seenCalls.length;
    const resModeQuick = await apiCall('POST', '/api/conversations', modeQuickBody);
    assert.equal(resModeQuick.status, 200);
    const modeCall = seenCalls[beforeModeQuick];
    assert.equal(modeCall.useMcp, false, 'mode: quick forces useMcp off');
    assert.ok(!modeCall.prompt.includes('QUICKMEMORY_CORVUS_M99'), 'mode: quick prompt omits agent work memory');
    assert.ok(!modeCall.prompt.includes('QUICKMEMORY_ABOUT_YOU_M98'), 'mode: quick prompt omits reader memory');
    assert.ok(!modeCall.prompt.includes('MARKER_D_FAR_NOTE'), 'mode: quick prompt omits book notes');
  });

  await check('Per-book "leave out" removes specific items and categories and can be undone', async () => {
    // Leave out thread s-101, note a-open-near, and category kind:story.
    let res = await apiCall('POST', '/api/works/w-harbour/knows/leave-out', { ref: 's-101', kind: 'question', label: 'Corvus berth' });
    assert.equal(res.status, 200);
    res = await apiCall('POST', '/api/works/w-harbour/knows/leave-out', { ref: 'a-open-near', kind: 'note', label: 'Clerks note' });
    assert.equal(res.status, 200);
    res = await apiCall('POST', '/api/works/w-harbour/knows/leave-out', { ref: 'kind:story', kind: 'story', label: 'The story so far' });
    assert.equal(res.status, 200);

    const kGet = await apiCall('GET', '/api/works/w-harbour/knows');
    assert.equal(kGet.status, 200);
    assert.equal(kGet.json.leftOut.length, 3);

    const before = seenCalls.length;
    const askRes = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'Remind me about Corvus and the clerks.',
      anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:5' },
      horizonHint: { pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:6' } },
    });
    assert.equal(askRes.status, 200);
    const call = seenCalls[before];
    assert.ok(!call.prompt.includes('MARKER_B_REL_Q'), 'left-out thread s-101 stays out');
    assert.ok(!call.prompt.includes('MARKER_D_NEAR_NOTE'), 'left-out note a-open-near stays out');
    assert.ok(call.prompt.includes('MARKER_D_FAR_NOTE'), 'other open notes remain');
    assert.ok(!call.prompt.includes('Story so far (up to here):'), 'left-out story category stays out');

    // Undo leave-out for all three so later checks have normal state.
    for (const ref of ['s-101', 'a-open-near', 'kind:story']) {
      const undo = await apiCall('POST', '/api/works/w-harbour/knows/leave-out', { ref, leaveOut: false });
      assert.equal(undo.status, 200);
    }
    const kAfter = await apiCall('GET', '/api/works/w-harbour/knows');
    assert.equal(kAfter.json.leftOut.length, 0);

    // Leaving out the anchor chapter itself keeps its passage and quote out of Ask and refuses Explain with Put back.
    await apiCall('POST', '/api/works/w-harbour/knows/leave-out', { ref: 't-harbour-2', kind: 'chapter', label: 'The Upper Gangway', leaveOut: true });
    try {
      const beforeExpOut = seenCalls.length;
      const expOut = await apiCall('POST', '/api/conversations', {
        agent: 'claude',
        place: 'reader',
        explain: { depth: 'brief' },
        anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:5', quote: 'laid the brass astrolabe on the barrel' },
        horizonHint: { pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:6' } },
      });
      assert.equal(expOut.status, 409, `Explain on left-out chapter refuses with 409, got ${expOut.status}: ${JSON.stringify(expOut.json)}`);
      assert.equal(expOut.json?.code, 'left_out');
      assert.equal(expOut.json?.leftOut?.ref, 't-harbour-2');
      assert.equal(seenCalls.length, beforeExpOut, 'Explain does not call agent when anchor chapter is left out');

      const beforeAskOut = seenCalls.length;
      const askOut = await apiCall('POST', '/api/conversations', {
        agent: 'claude',
        place: 'reader',
        prompt: 'What do my notes say?',
        anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:5', quote: 'laid the brass astrolabe on the barrel' },
        horizonHint: { pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:6' } },
      });
      assert.equal(askOut.status, 200);
      assert.ok(!seenCalls[beforeAskOut].prompt.includes('MARKER_A_PASSAGE'), 'Left-out chapter passage stays out of Ask');
      assert.ok(!seenCalls[beforeAskOut].prompt.includes('laid the brass astrolabe on the barrel'), 'Left-out chapter quote stays out of Ask');
    } finally {
      await apiCall('POST', '/api/works/w-harbour/knows/leave-out', { ref: 't-harbour-2', leaveOut: false });
    }
  });

  await check('Re-reading: earlier questions/answers behind current furthest read stay out', async () => {
    // Reader restarted book and is only at ch1:3 — all ch2 & ch3 questions must stay out!
    writeFile(dir, 'state.json', {
      'place.w-harbour': { textId: 't-harbour-1', block: 't-harbour-1:3', at: 0 },
    });
    const before = seenCalls.length;
    const resp = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'Who is Corvus here?',
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:3' },
      horizonHint: { pageEnd: { textId: 't-harbour-1', block: 't-harbour-1:3' } },
    });
    assert.equal(resp.status, 200);
    const call = seenCalls[before];
    assert.ok(call.prompt.includes('MARKER_B_CH1_EARLY_Q'), 'ch1:2 question is within ch1:3 horizon');
    assert.ok(!call.prompt.includes('MARKER_B_REL_Q'), 'explain thread whose horizon was ch1:5 stays out at ch1:3');
    assert.ok(!call.prompt.includes('MARKER_B_NEAR_Q'), 'ch2:2 question behind ch1:3 horizon stays out when re-reading');
    assert.ok(!call.prompt.includes('MARKER_B_LIST_OLD_Q'), 'ch1:5 question behind ch1:3 horizon stays out');
    assert.ok(!call.prompt.includes('MARKER_D_NEAR_NOTE'), 'ch2:4 note behind ch1:3 horizon stays out');
    assert.ok(!call.prompt.includes('The Upper Gangway'), 'ch2 title behind ch1:3 horizon stays out');
    // Restore ch2:3 reading position for remaining tests.
    writeFile(dir, 'state.json', {
      'place.w-harbour': { textId: 't-harbour-2', block: 't-harbour-2:3', at: 0 },
    });
  });

  await check('Explain "More" and follow-up reuse thread, keep MCP off, and feed saved story-so-far', async () => {
    assert.ok(explainThreadId, 'have explain thread from first step');

    const beforeMore = seenCalls.length;
    const moreRes = await apiCall('POST', `/api/conversations/${explainThreadId}/turns`, {
      agent: 'claude',
      explain: {
        depth: 'more',
        pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:6' },
      },
    });
    assert.equal(moreRes.status, 200);
    const moreCall = seenCalls[beforeMore];
    assert.equal(moreCall.useMcp, false, 'MCP stays off on More');
    assert.ok(moreCall.prompt.includes('YOUR TASK (go deeper)'));
    assert.ok(moreCall.prompt.includes('Story so far (up to here):'), 'saved ch2 story-so-far is fed back');
    assert.ok(moreCall.prompt.includes('Three winters later, Corvus boards'), 'ch2 story content present');
    for (const marker of ALL_SPOILERS) {
      assert.ok(!moreCall.prompt.includes(marker), `Marker "${marker}" leaked into More prompt!`);
    }

    const beforeFollow = seenCalls.length;
    const followRes = await apiCall('POST', `/api/conversations/${explainThreadId}/turns`, {
      agent: 'claude',
      prompt: 'Does Corvus betray them later?',
    });
    assert.equal(followRes.status, 200);
    const followCall = seenCalls[beforeFollow];
    assert.equal(followCall.useMcp, false, 'MCP stays off on follow-up');
    assert.ok(followCall.prompt.includes('YOUR TASK (follow-up question)'));
    assert.ok(followCall.prompt.includes('Does Corvus betray them later?'));
    for (const marker of ALL_SPOILERS) {
      assert.ok(!followCall.prompt.includes(marker), `Marker "${marker}" leaked into follow-up prompt!`);
    }
  });

  await check('Privacy: closed chapter, all:notes, and closed book are strictly blocked', async () => {
    await setExclusion(dir, 't-harbour-1', true, { kind: 'text', label: 'Chapter 1' });
    const beforeCh1Shut = seenCalls.length;
    const resCh2 = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:5' },
      explain: { pageEnd: { textId: 't-harbour-2', block: 't-harbour-2:6' } },
    });
    assert.equal(resCh2.status, 200);
    const ch2Prompt = seenCalls[beforeCh1Shut].prompt;
    assert.ok(!ch2Prompt.includes('MARKER_E_EARLIER_PLACE'), 'closed chapter 1 text held back');
    assert.ok(!ch2Prompt.includes('The Salt Ledger'), 'closed chapter 1 title held back');
    assert.ok(!ch2Prompt.includes('Three winters later, Corvus boards'), 'cached story covering closed chapter 1 held back');
    assert.ok(!ch2Prompt.includes('MARKER_D_FAR_NOTE'), 'margin note on closed chapter 1 held back');
    assert.ok(!ch2Prompt.includes('MARKER_B_REL_Q'), 'earlier question anchored on closed chapter 1 held back');

    const beforeBlocked = seenCalls.length;
    const resCh1 = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      anchor: { workId: 'w-harbour', textId: 't-harbour-1', block: 't-harbour-1:1' },
      explain: true,
    });
    assert.equal(resCh1.status, 403);
    assert.equal(seenCalls.length, beforeBlocked, 'no agent invoked on excluded chapter');

    await setExclusion(dir, 'w-harbour', true, { kind: 'work', label: 'The Frozen Quay' });
    const resBook = await apiCall('POST', '/api/conversations', {
      agent: 'claude',
      anchor: { workId: 'w-harbour', textId: 't-harbour-2', block: 't-harbour-2:5' },
      explain: true,
    });
    assert.equal(resBook.status, 403);
    assert.equal(seenCalls.length, beforeBlocked, 'no agent invoked on excluded book');
  });

  // ---------- 3. Speed benchmark: < 150 ms on a 300,000-word book with 400 earlier questions ----------
  await check('Speed: gathering context on a 300,000-word book with 400 earlier questions completes in under 150 ms', async () => {
    const bigDir = makeTempArchive('alexandria-knows-300k-');
    try {
      await ensureArchiveLayout(bigDir);
      const numChapters = 60;
      const blocksPerChapter = 50; // 60 * 50 * ~100 words = 300,000 words
      const filler = 'Across the long winter valley the stone road wound past terraced orchards and quiet bridges where travellers paused to rest their horses and trade news of the coast, while lantern smoke drifted slowly above the slate roofs toward the darkening ridge. '.repeat(2);
      const textIds = [];
      for (let c = 1; c <= numChapters; c++) {
        const tid = `t-epic-${c}`;
        textIds.push(tid);
        const blocks = [];
        for (let b = 1; b <= blocksPerChapter; b++) {
          let extra = '';
          if (c === 7 && b === 12) extra = 'Cassian forged the obsidian compass for Vespera beside the salt kiln. ';
          if (c === 22 && b === 30) extra = 'Vespera hid the obsidian compass inside the bell-tower when Cassian departed. ';
          if (c === 45 && b === 25) extra = 'Cassian looked at her across the table and asked where she had kept the obsidian compass since the bell-tower fire. ';
          if (c === 45 && b === 27) extra = 'BIG_SPOILER_AFTER_HORIZON_9999 was revealed at dawn. ';
          if (c === 50 && b === 1) extra = 'BIG_SPOILER_CH50_9999 ended the war. ';
          blocks.push({
            id: `${tid}:${b}`,
            n: b,
            kind: 'p',
            text: `${extra}Chapter ${c} paragraph ${b}: ${filler}`,
          });
        }
        writeFile(bigDir, `books/w-epic/text/${String(c).padStart(3, '0')}.json`, {
          id: tid,
          workId: 'w-epic',
          n: c,
          title: c > 45 ? `BIG_SPOILER_TITLE_${c}` : `Book Part ${c}`,
          form: 'prose',
          footnotes: [],
          blocks,
        });
      }
      writeFile(bigDir, 'books/w-epic/meta.json', {
        id: 'w-epic',
        title: 'The Long Chronicle',
        author: 'A. Writer',
        year: 1910,
        textIds,
        anchorTexts: textIds,
      });

      // Add 20 margin notes and a saved story-so-far at chapter 44.
      const noteRows = [];
      for (let i = 1; i <= 20; i++) {
        const ch = i * 2;
        noteRows.push(JSON.stringify({
          id: `a-big-${i}`, date: '2026-12-20', kind: 'note', workId: 'w-epic',
          textId: `t-epic-${ch}`, target: `t-epic-${ch}:5`, block: `t-epic-${ch}:5`,
          quote: 'stone road', note: `Note ${i} about Cassian and the obsidian compass.`,
        }));
      }
      writeFile(bigDir, 'notes/w-epic.jsonl', noteRows.join('\n') + '\n');

      // Add 400 earlier questions in summons/ (360 before horizon, 40 AFTER horizon!).
      const agents = ['claude', 'codex', 'antigravity'];
      for (let q = 1; q <= 400; q++) {
        const afterHorizon = q > 360;
        const ch = afterHorizon ? (46 + (q % 14)) : ((q % 44) + 1);
        const blk = (q % 40) + 1;
        const day = String((q % 28) + 1).padStart(2, '0');
        const month = String(((Math.floor(q / 28) % 11) + 1)).padStart(2, '0');
        const ag = agents[q % 3];
        const isTarget = q === 120;
        const qText = afterHorizon
          ? `BIG_SPOILER_LATER_Q_${q} What happens after chapter 45?`
          : (isTarget
              ? 'TARGET_EARLIER_Q_120 Why did Vespera hide the obsidian compass in the bell-tower?'
              : `Question ${q} about chapter ${ch} travellers and the valley road.`);
        const aText = afterHorizon
          ? `BIG_SPOILER_LATER_A_${q} The war ended in chapter 50.`
          : (isTarget
              ? 'TARGET_EARLIER_A_120 Vespera hid the obsidian compass to keep it from the ridge wardens.'
              : `Answer ${q} explaining the winter valley trade route.`);
        writeFile(bigDir, `summons/s-${String(q).padStart(4, '0')}.json`, {
          id: `s-${String(q).padStart(4, '0')}`,
          date: `2026-${month}-${day}`,
          createdAt: `2026-${month}-${day}T12:00:00Z`,
          updatedAt: `2026-${month}-${day}T12:00:00Z`,
          surface: 'reader',
          place: 'reader',
          agent: ag,
          participants: [ag],
          anchor: { ref: `t-epic-${ch}:${blk}`, workId: 'w-epic', textId: `t-epic-${ch}`, block: `t-epic-${ch}:${blk}`, quote: 'stone road' },
          prompt: qText,
          response: [aText],
          turns: [
            { id: 'turn-1', by: 'you', text: qText, status: 'done', at: `2026-${month}-${day}T12:00:00Z` },
            { id: 'turn-2', by: ag, text: aText, status: 'done', at: `2026-${month}-${day}T12:00:05Z` },
          ],
        });
      }

      writeFile(bigDir, 'state.json', {
        'place.w-epic': { textId: 't-epic-45', block: 't-epic-45:25', at: 0 },
      });
      await saveBookStory(bigDir, 'w-epic', {
        horizon: { textId: 't-epic-44', chapterIdx: 43, blockId: 't-epic-44:50', blockIdx: 49 },
        summary: 'Cassian forged the obsidian compass for Vespera before leaving for the coast.',
        agent: 'claude',
        threadId: 's-0001',
      });

      // Warm SQLite index once (normal steady-state of the running app).
      await withArchiveIndex(bigDir, async (idx) => { await idx.sync(); });

      const times = [];
      let lastCtx = null;
      for (let run = 0; run < 3; run++) {
        const t0 = performance.now();
        lastCtx = await gatherContext(bigDir, {
          mode: 'explain',
          anchor: {
            workId: 'w-epic',
            textId: 't-epic-45',
            block: 't-epic-45:25',
            quote: 'Cassian looked at her across the table and asked where she had kept the obsidian compass',
          },
          explain: {
            depth: 'brief',
            pageEnd: { textId: 't-epic-45', block: 't-epic-45:26' },
          },
        });
        times.push(performance.now() - t0);
      }
      times.sort((a, b) => a - b);
      const medianMs = Math.round(times[1] * 10) / 10;
      console.log(`  300k-word + 400q gather times: ${times.map((x) => x.toFixed(1)).join('ms, ')}ms (median ${medianMs}ms)`);
      assert.ok(medianMs < 150, `Expected < 150 ms on 300k-word book + 400 questions, got ${medianMs} ms`);
      assert.ok(lastCtx.earlierThreads.some((t) => t.text.includes('TARGET_EARLIER_Q_120')), 'found matching earlier question among 400');
      assert.ok(lastCtx.otherQuestions.length > 0, 'question-only list populated from remaining 360 in-horizon questions');
      assert.ok(lastCtx.earlierHits.some((h) => h.text.includes('obsidian compass')), 'found earlier obsidian compass echoes');
      const serialized = JSON.stringify({
        chaptersUpToHorizon: lastCtx.chaptersUpToHorizon,
        contextItems: lastCtx.contextItems,
      });
      assert.ok(!serialized.includes('BIG_SPOILER_AFTER_HORIZON_9999'), 'no block after horizon');
      assert.ok(!serialized.includes('BIG_SPOILER_CH50_9999'), 'no chapter after horizon');
      assert.ok(!serialized.includes('BIG_SPOILER_TITLE_'), 'no chapter title after horizon');
      assert.ok(!serialized.includes('BIG_SPOILER_LATER_Q_'), 'no later question among 400');
      assert.ok(!serialized.includes('BIG_SPOILER_LATER_A_'), 'no later answer among 400');

      // Quick mode on the same 300k-word + 400-question book (median of 3 runs, matching explain above).
      const qTimes = [];
      let qCtx = null;
      for (let run = 0; run < 3; run++) {
        const tq0 = performance.now();
        qCtx = await gatherContext(bigDir, {
          mode: 'quick',
          prompt: 'What is the obsidian compass?',
          anchor: { workId: 'w-epic', textId: 't-epic-45', block: 't-epic-45:25', quote: 'obsidian compass' },
          horizonHint: { pageEnd: { textId: 't-epic-45', block: 't-epic-45:26' } },
        });
        qTimes.push(performance.now() - tq0);
      }
      qTimes.sort((a, b) => a - b);
      const qMs = Math.round(qTimes[1] * 10) / 10;
      console.log(`  300k-word + 400q quick gather times: ${qTimes.map((x) => x.toFixed(1)).join('ms, ')}ms (median ${qMs}ms)`);
      assert.ok(qMs < 150, `Quick gather expected < 150 ms, got ${qMs} ms`);
      assert.equal(qCtx.sizes.c, 0);
      assert.equal(qCtx.sizes.d, 0);
      assert.equal(qCtx.sizes.e, 0);
      assert.equal(qCtx.otherQuestions.length, 0);
      assert.ok(qCtx.earlierThreads.length <= 2);
    } finally {
      await closeArchiveIndex(bigDir);
      try { fs.rmSync(bigDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
    }
  });
} finally {
  resetConversationRunner();
  await srv.close();
  await closeArchiveIndex(dir);
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}

if (failed > 0) process.exit(1);
console.log('ALL KNOWS & EXPLAIN TESTS PASSED');
