// End-to-end proof across restarts:
// Question on page 12 (Claude) -> app closed -> different agent (Codex) asked on page 80
// in Reader, in Studio Ask (with linked [[Tamsin]] note + private folder exclusion), in Quick,
// and in Notes — both WITH hints and WITHOUT hints ("Why is she so scared of the bailiff here?").
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { closeArchiveIndex, ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { closeNoteIndex, ensureNoteIndexReady } from '../server/notes/index-db.mjs';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-knows-restarts-'));
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}:`, err?.stack || err);
  }
}

function writeFile(dir, rel, content) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
}

async function startTestServer(archiveDir) {
  const srv = await startServer({ archiveDir, port: 0 });
  const base = `http://${srv.host}:${srv.port}`;
  const close = () => srv.close();
  const postJson = async (urlPath, body) => {
    const res = await fetch(`${base}${urlPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, text };
  };
  return { srv, base, close, postJson };
}

try {
  await ensureArchiveLayout(tmpRoot);
  // Build made-up archive:
  // 1) Book w-salt-wharf ("The Salt Wharf") — ch1 (page 12), ch3 (unrelated winter tolls), ch5 (page 80), ch7 (behind horizon)
  // 2) Studio manuscript ms-salt-wharf — ch1 (with [[Tamsin]]), ch3 (tolls), ch5 (page 80) + chapter 5 plan + [[Tamsin]] note + Private/Secret.md (closed folder)
  writeFile(tmpRoot, 'books/w-salt-wharf/meta.json', {
    id: 'w-salt-wharf',
    title: 'The Salt Wharf',
    author: 'E. Fenwick',
    chapters: [
      { id: 't-sw-1', n: 1, title: 'Chapter 1: The Tin Compass', file: '001.json' },
      { id: 't-sw-3', n: 3, title: 'Chapter 3: The Winter Tolls', file: '003.json' },
      { id: 't-sw-5', n: 5, title: 'Chapter 5: The Bailiff at the Gate', file: '005.json' },
      { id: 't-sw-7', n: 7, title: 'Chapter 7: The Spring Forgery', file: '007.json' },
    ],
  });
  writeFile(tmpRoot, 'books/w-salt-wharf/text/001.json', {
    id: 't-sw-1', workId: 'w-salt-wharf', n: 1, title: 'Chapter 1: The Tin Compass',
    blocks: [
      { id: 't-sw-1:1', n: 1, text: 'At low tide Bram pressed the dented tin compass into his sister Tamsin\'s palm beside the salt-shed.' },
      { id: 't-sw-1:2', n: 2, text: 'The needle had been scratched with three notches by their father before the harbour bailiff seized the smack.' },
    ],
  });
  writeFile(tmpRoot, 'books/w-salt-wharf/text/003.json', {
    id: 't-sw-3', workId: 'w-salt-wharf', n: 3, title: 'Chapter 3: The Winter Tolls',
    blocks: [
      { id: 't-sw-3:1', n: 1, text: 'The clerk weighed three barrels of coarse brine and recorded the January harbour toll in chalk.' },
      { id: 't-sw-3:2', n: 2, text: 'Heavy sleet drummed on the customs roof while the coal barges waited for the ice to thin.' },
    ],
  });
  writeFile(tmpRoot, 'books/w-salt-wharf/text/005.json', {
    id: 't-sw-5', workId: 'w-salt-wharf', n: 5, title: 'Chapter 5: The Bailiff at the Gate',
    blocks: [
      { id: 't-sw-5:1', n: 1, text: 'Dusk settled over the quay as iron boots crossed the planks toward the weigh-house.' },
      { id: 't-sw-5:2', n: 2, text: 'His sister drew the compass deeper into her sleeve and backed against the timber wall the moment the bailiff raised his lantern.' },
    ],
  });
  writeFile(tmpRoot, 'books/w-salt-wharf/text/007.json', {
    id: 't-sw-7', workId: 'w-salt-wharf', n: 7, title: 'Chapter 7: The Spring Forgery',
    blocks: [
      { id: 't-sw-7:1', n: 1, text: 'SPOILER_CH7_TEXT In April the magistrate proved the bailiff had forged the harbour warrant.' },
    ],
  });

  // Studio manuscript ms-salt-wharf
  writeFile(tmpRoot, 'manuscripts/ms-salt-wharf/manuscript.json', {
    id: 'ms-salt-wharf',
    title: 'The Salt Wharf',
    chapters: [
      { n: 1, title: 'Chapter 1: The Tin Compass', file: '01-compass.md' },
      { n: 3, title: 'Chapter 3: The Winter Tolls', file: '03-tolls.md' },
      { n: 5, title: 'Chapter 5: The Bailiff at the Gate', file: '05-bailiff.md' },
    ],
  });
  writeFile(tmpRoot, 'manuscripts/ms-salt-wharf/belongs.json', {
    folders: ['The Salt Wharf'],
    showFirst: false,
  });
  writeFile(tmpRoot, 'manuscripts/ms-salt-wharf/01-compass.md',
    '# Chapter 1: The Tin Compass\n\nAt low tide Bram pressed the dented tin compass into [[Tamsin]]\'s palm beside the salt-shed. The harbour bailiff had taken their father\'s smack.\n');
  writeFile(tmpRoot, 'manuscripts/ms-salt-wharf/03-tolls.md',
    '# Chapter 3: The Winter Tolls\n\nThe clerk weighed three barrels of coarse brine and recorded the January harbour toll in chalk.\n');
  writeFile(tmpRoot, 'manuscripts/ms-salt-wharf/05-bailiff.md',
    '# Chapter 5: The Bailiff at the Gate\n\nHis sister drew the compass deeper into her sleeve and backed against the timber wall the moment the bailiff raised his lantern.\n');
  writeFile(tmpRoot, 'manuscripts/ms-salt-wharf/plans/05-bailiff.md',
    'PLAN_CH5_MARKER Show Tamsin hiding the compass from the bailiff without naming the debt aloud.\n');

  // Linked notes: one allowed novel note (Tamsin) and one closed-folder private note (Private/Secret.md)
  writeFile(tmpRoot, 'memory/notes/The Salt Wharf/Tamsin.md',
    '---\ntitle: Tamsin\n---\nTamsin is Bram\'s younger sister. She keeps the notched tin compass hidden because the bailiff claimed it as part of their father\'s unpaid harbour bond.\n');
  writeFile(tmpRoot, 'memory/notes/Private/Secret.md',
    '---\ntitle: Secret\n---\nPRIVATE_FOLDER_BODY Tamsin and the compass secret that must never leave this private folder.\n');

  await ensureNoteIndexReady(tmpRoot, { force: true });
  await setExclusion(tmpRoot, 'note-folder:Private', true, { kind: 'note-folder', label: 'Private' });

  // Capture all prompts seen by the stand-in agent runner
  const captured = [];
  setConversationRunner(async ({ agent, prompt, useMcp, onDelta }) => {
    captured.push({ agent, prompt, useMcp });
    // Inspect the current question (end of prompt) so earlier recalled questions don't shadow it.
    const tail = prompt.slice(-300);
    let reply = 'Stand-in reply.';
    if (tail.includes('PAGE12_READER_Q')) {
      // ~390 chars (under 700-char best-match cap, over 240-char short cap!)
      reply = 'PAGE12_CLAUDE_ANS Bram gave Tamsin his notched tin compass because their father marked the harbour bearings inside its lid before the bailiff seized the smack. Keeping the compass hidden is the only proof that the debt was already settled. Tamsin guards it closely whenever any harbour official approaches the wharf, because the bailiff would confiscate it on sight and erase the family claim.';
    } else if (tail.includes('CH3_TOLLS_Q')) {
      reply = 'CH3_TOLLS_ANS Coarse brine is taxed by the barrel at the January harbour scale. The clerk tallies each barge in chalk before the winter thaw. CH3_TOLLS_TAIL_OVER_240 This third sentence extends well past two hundred forty characters so if it is shortened as a secondary thread it gets explicitly marked with a cut indicator at the end.';
    } else if (tail.includes('CH7_LATER_Q')) {
      reply = 'SPOILER_CH7_ANSWER In chapter 7 the magistrate exposes the bailiff\'s forged warrant.';
    } else if (tail.includes('STUDIO_CH1_Q')) {
      reply = 'STUDIO_CH1_CLAUDE_ANS Bram\'s tin compass carries the scratched bearings of the salt-shoal. If the bailiff sees Tamsin holding the compass he will seize it as forfeitable collateral.';
    } else if (tail.includes('TAMSIN_NOTE_Q')) {
      reply = 'TAMSIN_NOTE_CLAUDE_ANS Tamsin fears the bailiff because he holds the disputed bond on their father\'s boat and would take Bram\'s compass immediately. This note answer runs long enough to verify how secondary answers are shortened when another thread ranks higher or vice versa, adding extra detail past the two hundred and forty character threshold so the cut marker appears cleanly whenever shortened.';
    } else if (tail.includes('PRIVATE_NOTE_Q')) {
      reply = 'PRIVATE_NOTE_CLAUDE_ANS SPOILER_PRIVATE_NOTE_SECRET should never appear anywhere in Studio or Reader.';
    } else if (tail.includes('HIDDENZEBRA_Q')) {
      reply = 'The compass points toward HIDDENZEBRA across the harbour.';
    } else if (tail.includes('LANTERN_Q')) {
      reply = 'A lantern lights the pier. The second line says that Orrin Vale carries the brass key.';
    } else if (tail.includes('PLAIN_Q')) {
      reply = 'A plain harbour evening with one light.';
    } else if (tail.includes('BERRY_Q')) {
      reply = 'A sweet wild berry along the dike.';
    } else if (tail.includes('WEATHER_Q')) {
      reply = 'Cold drizzle from the north.';
    } else if (tail.includes('THIRTY_Q1')) {
      reply = 'THIRTY_A1 The weather does a great deal of the work here.';
    } else if (tail.includes('THIRTY_Q2')) {
      reply = 'THIRTY_A2 The pacing feels steady and never too slow in the middle.';
    } else if (tail.includes('THIRTY_Q3')) {
      reply = 'THIRTY_A3 Check how the dialogue carries an echo of the opening scene.';
    } else if (tail.includes('THIRTY_Q4')) {
      reply = 'THIRTY_A4 You could tighten this paragraph, trim one line, and read it aloud.';
    } else if (tail.includes('THIRTY_Q5')) {
      reply = 'THIRTY_A5 Maybe ask why the dog waits beside the inn in this timeline.';
    } else if (tail.includes('THIRTY_Q6')) {
      reply = 'THIRTY_A6 The smell of rain and harbour salt helps expand the mood without a repeat.';
    } else if (tail.includes('THIRTY_SECRET_Q')) {
      reply = 'THIRTY_SECRET_A Someone knows about it: the steward, and the stain is verdigris.';
    }
    onDelta?.(reply);
    return reply;
  });

  // =========================================================================
  // SERVER 1: Ask earlier questions on Page 12 / Ch1 / [[Tamsin]] with Claude,
  //           plus an unrelated Ch3 question and a Ch7 behind-horizon question,
  //           then CLOSE the server and SQLite handle completely!
  // =========================================================================
  const srv1 = await startTestServer(tmpRoot);
  try {
    // Book Ch1 (page 12) — Claude
    const r1 = await srv1.postJson('/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'PAGE12_READER_Q Why did Bram give Tamsin the tin compass?',
      anchor: { workId: 'w-salt-wharf', textId: 't-sw-1', block: 't-sw-1:1', quote: 'Bram pressed the dented tin compass into his sister Tamsin\'s palm' },
      horizonHint: { pageEnd: { textId: 't-sw-1', block: 't-sw-1:2' } },
    });
    assert.equal(r1.status, 200);

    // Book Ch3 (closer to Ch5, but unrelated winter tolls!) — Claude
    const r3 = await srv1.postJson('/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'CH3_TOLLS_Q How were the January harbour tolls weighed?',
      anchor: { workId: 'w-salt-wharf', textId: 't-sw-3', block: 't-sw-3:1', quote: 'three barrels of coarse brine' },
      horizonHint: { pageEnd: { textId: 't-sw-3', block: 't-sw-3:2' } },
    });
    assert.equal(r3.status, 200);

    // Book Ch7 (AFTER page 80 horizon — e.g. from a previous read-through!) — Claude
    const r7 = await srv1.postJson('/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'CH7_LATER_Q Did the bailiff forge the warrant?',
      anchor: { workId: 'w-salt-wharf', textId: 't-sw-7', block: 't-sw-7:1', quote: 'forged the harbour warrant' },
      horizonHint: { pageEnd: { textId: 't-sw-7', block: 't-sw-7:1' } },
    });
    assert.equal(r7.status, 200);

    // Studio Ch1 — Claude
    const ms1 = await srv1.postJson('/api/conversations', {
      agent: 'claude',
      place: 'studio',
      prompt: 'STUDIO_CH1_Q Why does Bram\'s tin compass matter in chapter 1?',
      anchor: { ref: 'ms-salt-wharf/01:1', quote: 'Bram pressed the dented tin compass' },
    });
    assert.equal(ms1.status, 200);

    // Studio Ch3 (unrelated winter tolls) — Claude
    const ms3 = await srv1.postJson('/api/conversations', {
      agent: 'claude',
      place: 'studio',
      prompt: 'CH3_TOLLS_Q How are winter brine barrels tallied?',
      anchor: { ref: 'ms-salt-wharf/03:1', quote: 'three barrels of coarse brine' },
    });
    assert.equal(ms3.status, 200);

    // Note [[Tamsin]] — Claude
    const n1 = await srv1.postJson('/api/conversations', {
      agent: 'claude',
      place: 'notes',
      prompt: 'TAMSIN_NOTE_Q Why is Tamsin afraid of the harbour bailiff?',
      anchor: { ref: 'note:The Salt Wharf/Tamsin.md', quote: 'keeps the notched tin compass hidden' },
    });
    assert.equal(n1.status, 200);

    // Seed an earlier summon anchored on the closed-folder Private/Secret.md note directly on disk
    // (simulating a question asked before the folder was closed — MUST stay out now!)
    writeFile(tmpRoot, 'summons/s-9901.json', {
      id: 's-9901',
      date: '2026-12-27',
      createdAt: '2026-12-27T08:00:00Z',
      updatedAt: '2026-12-27T08:00:00Z',
      surface: 'notes',
      place: 'notes',
      agent: 'claude',
      participants: ['claude'],
      anchor: { ref: 'note:Private/Secret.md', quote: 'Tamsin and the compass secret' },
      prompt: 'PRIVATE_NOTE_Q What is the bailiff compass secret?',
      response: ['PRIVATE_NOTE_CLAUDE_ANS SPOILER_PRIVATE_NOTE_SECRET'],
      turns: [
        { id: 'turn-1', by: 'you', text: 'PRIVATE_NOTE_Q What is the bailiff compass secret?', status: 'done', at: '2026-12-27T08:00:00Z' },
        { id: 'turn-2', by: 'claude', text: 'PRIVATE_NOTE_CLAUDE_ANS SPOILER_PRIVATE_NOTE_SECRET', status: 'done', at: '2026-12-27T08:00:05Z' },
      ],
    });
  } finally {
    await srv1.close();
    await closeArchiveIndex(tmpRoot);
    await closeNoteIndex(tmpRoot);
  }

  // Set reading place to Chapter 5 (page 80), BEFORE Chapter 7
  writeFile(tmpRoot, 'state.json', {
    'place.w-salt-wharf': { textId: 't-sw-5', block: 't-sw-5:2', at: 0 },
  });

  // =========================================================================
  // SERVER 2 (fresh restart!): Ask Codex on page 80 across Reader, Quick,
  //                            Studio Ask, and Notes!
  // =========================================================================
  const srv2 = await startTestServer(tmpRoot);
  try {
    await check('Reader Ask without hint ("Why is she so scared of the bailiff here?") recalls page-12 Claude answer whole (<=700 chars) and blocks Ch7', async () => {
      const idx = captured.length;
      const res = await srv2.postJson('/api/conversations', {
        agent: 'codex',
        place: 'reader',
        prompt: 'Why is she so scared of the bailiff here?',
        anchor: {
          workId: 'w-salt-wharf',
          textId: 't-sw-5',
          block: 't-sw-5:2',
          quote: 'His sister drew the compass deeper into her sleeve and backed against the timber wall the moment the bailiff raised his lantern.',
        },
        horizonHint: { pageEnd: { textId: 't-sw-5', block: 't-sw-5:2' } },
      });
      assert.equal(res.status, 200);
      const call = captured[idx];
      assert.equal(call.agent, 'codex');
      // Page 12 question from Claude reached Codex across restart without any "like you said earlier" hint!
      assert.ok(call.prompt.includes('PAGE12_READER_Q'), 'page-12 question reached Codex');
      assert.ok(call.prompt.includes('answered by Claude Code'), 'names the earlier agent (Claude Code)');
      // Best matching thread (~390 chars <= 700) arrives WHOLE (including its final sentence)!
      assert.ok(call.prompt.includes('erase the family claim.'), 'best matching thread answer arrives whole up to 700 chars');
      // Secondary Ch3 thread (>240 chars) is shortened and explicitly marked with " […]"
      assert.ok(call.prompt.includes('CH3_TOLLS_ANS') && call.prompt.includes('[…]'), 'shortened secondary answer ends with […]');
      assert.ok(!call.prompt.includes('CH3_TOLLS_TAIL_OVER_240'), 'secondary thread tail trimmed');
      // Chapter 7 behind horizon strictly stays out
      assert.ok(!call.prompt.includes('CH7_LATER_Q'), 'ch7 question stays out');
      assert.ok(!call.prompt.includes('SPOILER_CH7_ANSWER'), 'ch7 answer stays out');
      assert.ok(!call.prompt.includes('SPOILER_CH7_TEXT'), 'ch7 text stays out');
    });

    await check('Quick question picks page-12 compass by topic FIRST and drops closer zero-match winter tolls', async () => {
      const idx = captured.length;
      const res = await srv2.postJson('/api/conversations', {
        agent: 'codex',
        place: 'reader',
        quick: true,
        prompt: 'Whose tin compass is this again?',
        anchor: {
          workId: 'w-salt-wharf',
          textId: 't-sw-5',
          block: 't-sw-5:2',
          quote: 'His sister drew the compass deeper into her sleeve',
        },
        horizonHint: { pageEnd: { textId: 't-sw-5', block: 't-sw-5:2' } },
      });
      assert.equal(res.status, 200);
      const call = captured[idx];
      assert.equal(call.useMcp, false, 'Quick keeps MCP off');
      assert.ok(call.prompt.includes('PAGE12_READER_Q'), 'Quick picks the topical page-12 compass thread');
      assert.ok(call.prompt.includes('PAGE12_CLAUDE_ANS'), 'Quick includes page-12 answer');
      assert.ok(!call.prompt.includes('CH3_TOLLS_Q'), 'Quick drops closer zero-match winter tolls thread');
      assert.ok(!call.prompt.includes('CH7_LATER_Q'), 'Quick blocks ch7 behind horizon');
      assert.ok(!call.prompt.includes('Other earlier questions'), 'Quick omits question-only list');
    });

    await check('Studio Ask without hint recalls Ch1 draft question AND [[Tamsin]] note question (marked Note: Tamsin), while keeping Private/Secret.md strictly out', async () => {
      const idx = captured.length;
      const res = await srv2.postJson('/api/conversations', {
        agent: 'codex',
        place: 'studio',
        prompt: 'Why is she so scared of the bailiff here?',
        anchor: {
          ref: 'ms-salt-wharf/05:1',
          quote: 'His sister drew the compass deeper into her sleeve and backed against the timber wall the moment the bailiff raised his lantern.',
        },
      });
      assert.equal(res.status, 200);
      const call = captured[idx];
      assert.ok(call.prompt.includes('STUDIO_CH1_Q'), 'Studio Ch5 recalls Ch1 draft question');
      assert.ok(call.prompt.includes('STUDIO_CH1_CLAUDE_ANS'), 'Studio Ch5 recalls Ch1 Claude answer');
      assert.ok(call.prompt.includes('TAMSIN_NOTE_Q'), 'Studio Ch5 recalls [[Tamsin]] note question');
      assert.ok(call.prompt.includes('[Note: Tamsin'), '[[Tamsin]] question is marked as asked in Note: Tamsin');
      assert.ok(call.prompt.includes('TAMSIN_NOTE_CLAUDE_ANS'), 'Studio Ch5 includes [[Tamsin]] note answer');
      assert.ok(call.prompt.includes('PLAN_CH5_MARKER'), 'Studio Ch5 includes chapter 5 plan');
      // Private folder note and its earlier question MUST stay out!
      assert.ok(!call.prompt.includes('PRIVATE_NOTE_Q'), 'private folder question strictly excluded');
      assert.ok(!call.prompt.includes('SPOILER_PRIVATE_NOTE_SECRET'), 'private folder answer strictly excluded');
      assert.ok(!call.prompt.includes('PRIVATE_FOLDER_BODY'), 'private folder note body strictly excluded');
    });

    await check('Studio Quick question picks topical Ch1 & [[Tamsin]] threads over closer unrelated Ch3 tolls, never leaking private notes', async () => {
      const idx = captured.length;
      const res = await srv2.postJson('/api/conversations', {
        agent: 'codex',
        place: 'studio',
        mode: 'quick',
        prompt: 'Why is she scared of the bailiff with that compass?',
        anchor: {
          ref: 'ms-salt-wharf/05:1',
          quote: 'His sister drew the compass deeper into her sleeve',
        },
      });
      assert.equal(res.status, 200);
      const call = captured[idx];
      assert.equal(call.useMcp, false, 'Studio Quick keeps MCP off');
      assert.ok(call.prompt.includes('STUDIO_CH1_Q') || call.prompt.includes('TAMSIN_NOTE_Q'), 'Studio Quick finds topical earlier threads');
      assert.ok(!call.prompt.includes('CH3_TOLLS_Q'), 'Studio Quick drops zero-match winter tolls');
      assert.ok(!call.prompt.includes('PLAN_CH5_MARKER'), 'Studio Quick omits chapter plan');
      assert.ok(!call.prompt.includes('PRIVATE_NOTE_Q'), 'Studio Quick never leaks private note question');
    });

    await check('Notes Ask recalls earlier Claude question on [[Tamsin]] after restart with Codex', async () => {
      const idx = captured.length;
      const res = await srv2.postJson('/api/conversations', {
        agent: 'codex',
        place: 'notes',
        prompt: 'What else connects her to the bailiff?',
        anchor: { ref: 'note:The Salt Wharf/Tamsin.md', quote: 'unpaid harbour bond' },
      });
      assert.equal(res.status, 200);
      const call = captured[idx];
      assert.ok(call.prompt.includes('TAMSIN_NOTE_Q'), 'Notes Ask recalls earlier question on same note');
      assert.ok(call.prompt.includes('answered by Claude Code'), 'Notes Ask names earlier agent');
      assert.ok(!call.prompt.includes('PRIVATE_NOTE_Q'), 'Notes Ask never leaks private folder question');
    });

    await check('Notes Quick omits an earlier thread when its anchored sentence is hidden, edited while hidden, or deleted', async () => {
      writeFile(tmpRoot, 'memory/notes/CompassNote.md',
        '---\ntitle: CompassNote\n---\nVisible compass.\n\nThe compass points toward HIDDENZEBRA across the harbour.\n');
      await ensureNoteIndexReady(tmpRoot, { force: true });

      const first = await srv2.postJson('/api/conversations', {
        agent: 'claude',
        place: 'notes',
        prompt: 'HIDDENZEBRA_Q Where was the compass?',
        anchor: { ref: 'note:CompassNote.md', quote: 'The compass points toward HIDDENZEBRA across the harbour.' },
      });
      assert.equal(first.status, 200);

      for (const [label, body] of [
        ['wrapped in %%', 'Visible compass.\n\n%%The compass points toward HIDDENZEBRA across the harbour.%%\n'],
        ['edited while wrapped in %%', 'Visible compass.\n\n%%The compass points toward HIDDENZEBRA.%%\n'],
        ['deleted entirely', 'Visible compass.\n'],
      ]) {
        writeFile(tmpRoot, 'memory/notes/CompassNote.md', `---\ntitle: CompassNote\n---\n${body}`);
        await ensureNoteIndexReady(tmpRoot, { force: true });

        const idx = captured.length;
        const second = await srv2.postJson('/api/conversations', {
          agent: 'codex',
          place: 'notes',
          quick: true,
          prompt: 'Explain the compass',
          anchor: { ref: 'note:CompassNote.md', quote: 'Visible compass.' },
        });
        assert.equal(second.status, 200);
        const call = captured[idx];
        assert.ok(!call.prompt.includes('HIDDENZEBRA'), `${label}: earlier answer must not leak hidden/deleted words`);
        assert.ok(!call.prompt.includes('HIDDENZEBRA_Q'), `${label}: affected thread is omitted`);
      }
    });

    await check('An earlier answer goes along only as long as the note still gives an agent what it tells', async () => {
      const LINE = 'Orrin Vale carries the brass key at dusk.', note = async (second) => { writeFile(tmpRoot, 'memory/notes/Lantern.md', `---\ntitle: Lantern\n---\nVisible lantern light.\n\n${second}\n`); await ensureNoteIndexReady(tmpRoot, { force: true }); };
      const ask = async (agent, prompt, more = {}) => { const idx = captured.length; assert.equal((await srv2.postJson('/api/conversations', { agent, place: 'notes', prompt, anchor: { ref: 'note:Lantern.md', quote: 'Visible lantern light.' }, ...more })).status, 200); return captured[idx].prompt; };
      await note(LINE); await ask('claude', 'LANTERN_Q What about the lantern?'); await ask('claude', 'PLAIN_Q What about the light?');
      assert.ok((await ask('codex', 'Again, the lantern light?')).includes('LANTERN_Q'), 'it goes along while the line is open');
      for (const [label, second] of [['in a comment', `%%${LINE}%%`], ['in a comment, with other words', '<!-- Orrin Vale, and the key: a harbour matter -->']]) for (const quick of [false, true]) {
        await note(second); const prompt = await ask('codex', 'And the lantern light?', { quick });
        for (const word of ['Orrin', 'Vale', 'brass', 'LANTERN_Q']) assert.ok(!prompt.includes(word), `${label}${quick ? ', quick' : ''}: ${word}`);
        if (label === 'in a comment' && !quick) assert.ok(prompt.includes('PLAIN_Q'), 'an answer that only shares a plain word with it still goes along');   // later there are newer ones before it
      }
    });

    await check('What a note to yourself says in few or other words, or without spaces between them, does not go along either', async () => {
      const { tellsWithheld } = await import('../server/memory/as-given.mjs'), of = async (held, said, open = 'Visible lantern light over the harbour.') => { writeFile(tmpRoot, 'memory/notes/Lantern.md', `---\ntitle: Lantern\n---\n${open}\n\n${held}\n`); await ensureNoteIndexReady(tmpRoot, { force: true }); return tellsWithheld(tmpRoot, 'note:Lantern.md', said); };
      for (const [held, said] of [
        ['<!-- it is leaking -->', 'One of the boats may be leaking.'], ['%%lost oars%%', 'It was about the oars that were lost.'], ['%%ask Bo about it%%', 'You should ask Bo.'], ['%%money for the crossing is gone%%', 'The money for a crossing has gone.'],
        ['%%船长在黎明前离开了港口%%', '第二行说：船长在黎明前离开了港口。'], ['%%灯塔的钥匙%%', '这里提到灯塔的钥匙。'],
        ['<!-- the debt is 48213 crowns -->', 'You owe 48213 crowns.'],
        ['<!-- the debt is 48213 crowns -->', 'You owe 48,213 crowns.'],
        ['<!-- the debt is 48,213 crowns -->', 'You owe 48213 crowns.'],
        ['%%the steward knows%%', 'Someone knows about it: the steward.'],
        ['%%verdigris%%', 'The clasp was green with verdigris.'],
      ]) assert.equal(await of(held, ['Which?', said]), true, `${held} | ${said}`);
      for (const [held, said, open] of [
        ['%%the captain should leave before dawn, and quietly%%', 'A quiet dawn over the water.'], ['%%船长在黎明前离开了港口%%', '港口的灯光很美。'], ['<!-- slow here: cut the second lantern -->', 'A second light helps the reader.'], ['no note to yourself', 'The lantern is lit.'],
        ['%%the light over the harbour%%', 'There is light over the harbour.'], ['%%灯光很美%%', '灯光很美。', '港口的灯光很美。'],
        ['%%weather%%', 'The weather does a great deal of the work here.'],
        ['%%more weather%%', 'The weather does a great deal of the work here.'],
        ['%%Too slow?%%', 'The middle feels slow.'],
        ['%%check this%%', 'Check how the scene opens.'],
        ['%%pacing%%', 'The pacing holds together well.'],
        ['%%Maybe cut%%', 'Maybe the tone shifts here.'],
      ]) assert.equal(await of(held, ['Which?', said], open), false, `${held} | ${said}`);
    });

    await check('Thirty short notes to yourself in a chapter let six ordinary short answers go along while keeping real withheld details back', async () => {
      writeFile(tmpRoot, 'manuscripts/ms-thirty/manuscript.json', {
        id: 'ms-thirty',
        title: 'The Wharf Ledger',
        chapters: [
          { n: 1, title: 'Chapter 1: Low Water', file: '01-low-water.md' },
          { n: 2, title: 'Chapter 2: High Water', file: '02-high-water.md' },
        ],
      });
      // Chapter 1 uses "saltmarsh" 6 times so a lone %%saltmarsh%% note in Chapter 2 is not rare in the manuscript.
      writeFile(tmpRoot, 'manuscripts/ms-thirty/01-low-water.md',
        '# Chapter 1: Low Water\n\nAcross the saltmarsh the reeds bent low. The saltmarsh smelled of kelp. Every path through the saltmarsh flooded at dusk, and the saltmarsh birds rose over the saltmarsh ditch toward the saltmarsh sluice.\n');
      const thirtyNotes = [
        '%%pacing%%', '%%more weather%%', '%%Too slow?%%', '%%check this%%', '%%weather%%',
        '%%tighten%%', '%%trim%%', '%%aloud%%', '%%Maybe cut%%', '%%Echo of ch 1%%',
        '%%Ask later%%', '%%repeat%%', '%%expand%%', '%%timeline%%', '%%smell%%',
        '%%inn%%', '%%dog%%', '%%the inn%%', '%%a dog?%%', '%%tone%%',
        '%%voice%%', '%%dialogue%%', '%%Check date%%', '%%Slow here%%', '%%fix transition%%',
        '%%too wordy%%', '%%mood%%', '%%rhythm%%', '%%foreshadow%%', '%%saltmarsh%%',
        '%%verdigris%%', '%%the steward knows%%',
      ].join('\n');
      writeFile(tmpRoot, 'manuscripts/ms-thirty/02-high-water.md',
        `# Chapter 2: High Water\n\nRain ticked on the slate sill while Maren counted the ledgers by the quay.\n\n${thirtyNotes}\n`);

      const askCh2 = async (prompt) => {
        const idx = captured.length;
        const res = await srv2.postJson('/api/conversations', {
          agent: 'claude',
          place: 'studio',
          prompt,
          anchor: { ref: 'ms-thirty/02:1', quote: 'Rain ticked on the slate sill while Maren counted the ledgers by the quay.' },
        });
        assert.equal(res.status, 200);
        return captured[idx].prompt;
      };

      // Ask six ordinary short questions plus one that touches a real withheld detail (the steward / verdigris).
      await askCh2('THIRTY_Q1 How does the rain feel in this ledger scene?');
      await askCh2('THIRTY_Q2 How is the rhythm of the ledger scene?');
      await askCh2('THIRTY_Q3 Does the ledger scene echo the opening?');
      await askCh2('THIRTY_Q4 Should the ledger paragraph be shorter?');
      await askCh2('THIRTY_Q5 Does the ledger scene fit the sequence?');
      await askCh2('THIRTY_Q6 How is the atmosphere by the quay in the ledger scene?');
      await askCh2('THIRTY_SECRET_Q What detail in the ledger scene is hidden?');

      const followUp = await askCh2('Looking back at the ledger scene by the quay, what should I work on next?');
      for (const marker of ['THIRTY_A1', 'THIRTY_A2', 'THIRTY_A3', 'THIRTY_A4', 'THIRTY_A5', 'THIRTY_A6']) {
        assert.ok(followUp.includes(marker), `ordinary earlier answer ${marker} must still go along despite thirty short notes`);
      }
      assert.ok(!followUp.includes('THIRTY_SECRET_A'), 'earlier answer revealing withheld detail stays kept back');
      assert.ok(!followUp.includes('verdigris'), 'rare single-word withheld note stays kept back');

      // Also confirm %%saltmarsh%% (which appears 6 times in Chapter 1) does not drop an answer mentioning saltmarsh.
      const { tellsWithheld } = await import('../server/memory/as-given.mjs');
      assert.equal(await tellsWithheld(tmpRoot, 'ms-thirty/02', 'The saltmarsh gives the chapter its mood.'), false, 'common manuscript word in a lone note still goes along');
      assert.equal(await tellsWithheld(tmpRoot, 'ms-thirty/02', 'The key had a ring of verdigris.'), true, 'rare single word in a lone note stays kept back');
    });

    await check('Quick matches -ies plurals ("berries" matches "berry") and drops unrelated weather thread', async () => {
      writeFile(tmpRoot, 'memory/notes/Berries.md',
        '---\ntitle: Berries\n---\nWild berry and cold weather.\n\nFresh berries on the dike.\n');
      await ensureNoteIndexReady(tmpRoot, { force: true });

      assert.equal((await srv2.postJson('/api/conversations', {
        agent: 'claude', place: 'notes', prompt: 'BERRY_Q berry?',
        anchor: { ref: 'note:Berries.md', quote: 'Wild berry' },
      })).status, 200);
      assert.equal((await srv2.postJson('/api/conversations', {
        agent: 'claude', place: 'notes', prompt: 'WEATHER_Q weather?',
        anchor: { ref: 'note:Berries.md', quote: 'cold weather' },
      })).status, 200);

      const idx = captured.length;
      assert.equal((await srv2.postJson('/api/conversations', {
        agent: 'codex', place: 'notes', quick: true, prompt: 'Why?',
        anchor: { ref: 'note:Berries.md', quote: 'berries' },
      })).status, 200);
      const call = captured[idx];
      assert.ok(call.prompt.includes('BERRY_Q'), 'berries matches earlier berry thread');
      assert.ok(!call.prompt.includes('WEATHER_Q'), 'unrelated weather thread is dropped');
    });
  } finally {
    await srv2.close();
    await closeArchiveIndex(tmpRoot);
    await closeNoteIndex(tmpRoot);
  }
} finally {
  resetConversationRunner();
  try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}

if (failed > 0) {
  console.error(`\n${failed} failure(s)`);
  process.exit(1);
}
console.log('ALL ACROSS-RESTARTS KNOWS TESTS PASSED');
