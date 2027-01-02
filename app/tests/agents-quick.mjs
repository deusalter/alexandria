#!/usr/bin/env node
// Unit and API tests for PR 3 (agents/quick):
// - Plain-rules model router across 30 example questions (never calls a model first)
// - Work on files, whole-book reading, and chapter checks never go to the small model by themselves
// - Escalation memory ("Ask a stronger one") steps up that question kind next time
// - Measured prompt character savings (before vs after) on quick questions
// - Low-effort CLI flags for all three CLIs
// - Ephemeral quick questions (privacy-enforced, outbound-logged, not saved until Keep) + keepQuickAnswer
// - Today's plain-words usage counts from our own outbound ledger only
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { answeredRoute, classifyQuestionKind, pickModelForTier, routeQuestion } from '../server/agents/route-model.mjs';
import { countTodayUsage, formatTodayUsage } from '../server/agents/usage-today.mjs';
import { buildConversationPrompt, buildQuickPrompt } from '../server/agents/prompt.mjs';
import { buildAgentInvocation, resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { getConversation, keepQuickAnswer, listConversations, runConversationTurn } from '../server/agents/threads.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { saveBookStory } from '../server/agents/knows.mjs';
import { createRunner } from './ui-harness.mjs';

const runner = createRunner();

export const THIRTY_QUESTIONS = [
  // Quick reading questions (definitions, glosses, references, short clarifications)
  { q: 'What does "halcyon" mean here?', place: 'reader', quote: 'the halcyon days before the storm', trigger: 'normal', expect: 'quick' },
  { q: 'Who is speaking in this line?', place: 'reader', quote: '“Turn back before the tide rises.”', trigger: 'normal', expect: 'quick' },
  { q: 'Say this sentence more simply.', place: 'reader', quote: 'Not without a certain reticence did he acquiesce to the stipulation.', trigger: 'normal', expect: 'quick' },
  { q: 'Translate "sotto voce".', place: 'reader', quote: 'He murmured sotto voce to the clerk.', trigger: 'normal', expect: 'quick' },
  { q: 'What year was the Battle of Lepanto?', place: 'reader', quote: 'since the galleys met at Lepanto', trigger: 'normal', expect: 'quick' },
  { q: 'Who is Cato?', place: 'reader', quote: 'Cato throws himself upon his sword.', trigger: 'normal', expect: 'quick' },
  { q: 'Where is Utica?', place: 'reader', quote: 'The garrison at Utica held out.', trigger: 'normal', expect: 'quick' },
  { q: 'Define "synecdoche".', place: 'reader', quote: 'a classical synecdoche', trigger: 'normal', expect: 'quick' },
  { q: 'What is a brigantine?', place: 'reader', quote: 'a two-masted brigantine at anchor', trigger: 'normal', expect: 'quick' },
  { q: 'In plain English, what does this clause say?', place: 'reader', quote: 'Herein lies the crux of the covenant.', trigger: 'normal', expect: 'quick' },
  { q: 'Why does he hesitate?', place: 'reader', quote: 'He paused with his hand on the latch.', trigger: 'normal', expect: 'quick' },
  { q: 'How old is the narrator here?', place: 'reader', quote: 'I had scarce seen twenty winters.', trigger: 'normal', expect: 'quick' },
  { q: 'Summarize this passage briefly.', place: 'reader', quote: 'The council met at dawn and adjourned without a decree.', trigger: 'normal', expect: 'quick' },
  { q: 'What does this Latin motto mean?', place: 'reader', quote: 'Festina lente.', trigger: 'quick', expect: 'quick' },
  { q: 'Is this ironic?', place: 'reader', quote: 'A most fortunate shipwreck.', trigger: 'quick', expect: 'quick' },
  { q: 'Who wrote the line quoted here?', place: 'reader', quote: '“Ripeness is all.”', trigger: 'quick', expect: 'quick' },
  { q: 'Remind me who Captain Vance is.', place: 'reader', quote: 'Vance signed the manifest.', trigger: 'quick', expect: 'quick' },
  { q: 'What does "obsequious" mean?', place: 'note', quote: 'obsequious attendant', trigger: 'normal', expect: 'quick' },
  { q: 'What does "obsequious" mean?', place: 'human-memory', quote: 'obsequious attendant', trigger: 'normal', expect: 'quick' }, // as the page of Notes calls itself

  // Usual questions (writing, medium nuance, or Quick key on a long/complex question)
  { q: 'Does this dialogue sound natural for a tired harbor master in winter, or is it too formal for the rest of the scene?', place: 'studio', quote: 'We shall not weigh anchor before daybreak.', trigger: 'normal', expect: 'normal' },
  { q: 'How might the pacing of this paragraph land for a reader who has not met her sister yet?', place: 'studio', quote: 'She folded the letter twice and tucked it inside the ledger.', trigger: 'normal', expect: 'normal' },
  { q: 'Could this opening line carry more tension without giving away the ending of the chapter?', place: 'studio', quote: 'The bell rang once across the fog.', trigger: 'normal', expect: 'normal' },
  { q: 'What historical assumptions about maritime law sit behind this paragraph, and would nineteenth-century readers recognise them?', place: 'reader', quote: 'Salvage belonged to the crown.', trigger: 'normal', expect: 'normal' },
  { q: 'Compare how this scene mirrors the prologue.', place: 'reader', quote: 'He set the lamp on the sill.', trigger: 'quick', expect: 'normal' },
  { q: 'Tighten the rhythm of this paragraph.', place: 'work', isWork: true, quote: 'The rain fell slowly all afternoon.', trigger: 'normal', expect: 'normal' },

  // Strong questions (deep analysis, comparison, whole-book reading, chapter checks, long prompts, explicit escalation)
  { q: 'Compare the author’s argument about freedom here with Stoic fatalism and trace the contradiction.', place: 'reader', quote: 'Freedom is obedience to reason.', trigger: 'normal', expect: 'strong' },
  { q: 'Analyze the recurring motif of light and darkness across the book.', place: 'reader', quote: 'The lantern went out.', trigger: 'normal', expect: 'strong' },
  { q: 'How does this relate to the political critique developed in earlier chapters?', place: 'reader', quote: 'Laws bind only the weak.', trigger: 'normal', expect: 'strong' },
  { q: 'Where does this book contradict itself on the question of exile?', place: 'errand', wholeBook: true, quote: '', trigger: 'normal', expect: 'strong' },
  { q: 'Check this chapter against my notes for continuity errors.', place: 'check', isCheck: true, quote: '', trigger: 'normal', expect: 'strong' },
  { q: 'Who is speaking in this line?', place: 'reader', quote: '“Turn back before the tide rises.”', trigger: 'stronger', expect: 'strong' },
];

await runner.check('Plain-rules router routes all 31 example questions accurately with zero model calls', () => {
  assert.equal(THIRTY_QUESTIONS.length, 31);
  for (const row of THIRTY_QUESTIONS) {
    const r = routeQuestion({
      trigger: row.trigger,
      prompt: row.q,
      quote: row.quote,
      place: row.place,
      wholeBook: Boolean(row.wholeBook),
      isWork: Boolean(row.isWork),
      isCheck: Boolean(row.isCheck),
      agent: 'claude',
    });
    assert.equal(r.tier, row.expect, `Question "${row.q}" routed to ${r.tier} (${r.reason}), expected ${row.expect}`);
    if (r.tier === 'quick') {
      assert.equal(r.model, 'haiku');
      assert.equal(r.effort, 'low');
      assert.equal(r.quickContext, true);
      assert.equal(r.strongerLabel, 'Opus');
    } else if (r.tier === 'normal') {
      assert.equal(r.model, 'sonnet');
      assert.equal(r.effort, null);
      assert.equal(r.quickContext, false);
    } else {
      assert.equal(r.model, 'opus');
      assert.equal(r.strongerModel, null);
      assert.equal(r.quickContext, false);
    }
  }
});

await runner.check('Work, whole-book reading, and chapter checks never route to quick, and escalation memory steps up', () => {
  const work = routeQuestion({ trigger: 'quick', prompt: 'What does this mean?', place: 'work', isWork: true, agent: 'claude' });
  assert.notEqual(work.tier, 'quick');
  const whole = routeQuestion({ trigger: 'quick', prompt: 'Who speaks?', place: 'reader', wholeBook: true, agent: 'claude' });
  assert.equal(whole.tier, 'strong');
  const chk = routeQuestion({ trigger: 'quick', prompt: 'Check names', place: 'studio', isCheck: true, agent: 'claude' });
  assert.equal(chk.tier, 'strong');

  // Escalation memory: after pressing "Ask Opus" on a 'define' question, next 'define' steps up to 'normal'
  const normal = routeQuestion({ prompt: 'What does "halcyon" mean?', place: 'reader', agent: 'claude', escalatedKinds: [] });
  assert.equal(normal.tier, 'quick');
  assert.equal(normal.kind, 'define');
  const stepped = routeQuestion({ prompt: 'What does "halcyon" mean?', place: 'reader', agent: 'claude', escalatedKinds: ['define'] });
  assert.equal(stepped.tier, 'normal');

  // Dynamic model selection for Codex / Antigravity without hardcoded versions
  const codexPick = pickModelForTier('codex', 'quick', [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
  ]);
  assert.equal(codexPick.model, 'gpt-6.2-sol');
  assert.equal(codexPick.strongerLabel, 'GPT-6.3 Astra');
  assert.equal(pickModelForTier('codex', 'quick', []).model, null);
});

await runner.check('Quick prompt delivers substantial measured letter savings over full conversation prompt', () => {
  const sampleBlocks = [
    { ref: 't-1:1', title: 'The Salt Road — Chapter One', text: 'The lighthouse keeper listened for the bell in the fog before lighting the upper lamp. '.repeat(6) },
    { ref: 't-1:2', title: 'The Salt Road — Chapter One', text: 'Far down the shingle a lantern answered twice and went dark behind the breakwater. '.repeat(8) },
    { ref: 't-1:3', title: 'The Salt Road — Chapter One', text: 'By midnight the harbour ledger lay open to the entries from November. '.repeat(8) },
  ];
  const fakeCatalog = 'Books in archive:\n' + Array.from({ length: 12 }, (_, i) => `- w-${i}: Sample Book ${i} by Author ${i}`).join('\n');
  const fakeMemory = [
    { id: 'cl-u-1', about: 'you', claim: 'You are reading maritime novels this winter.', at: '2026-01-01' },
    { id: 'cl-w-1', about: 'work', claim: 'The bell recurs as a warning motif.', at: '2026-01-01' },
  ];
  const full = buildConversationPrompt({
    agent: 'claude',
    prompt: 'What does "shingle" mean here?',
    place: 'reader',
    anchor: { ref: 't-1:1', quote: 'Far down the shingle' },
    contextBlocks: sampleBlocks,
    relevantMemory: fakeMemory,
    archiveContext: fakeCatalog,
    allowRearrange: true,
    useMcp: true,
  });
  const quick = buildQuickPrompt({
    agent: 'claude',
    prompt: 'What does "shingle" mean here?',
    anchor: { ref: 't-1:1', quote: 'Far down the shingle' },
    contextBlocks: sampleBlocks.slice(0, 1),
    priorTurns: [],
  });
  assert.ok(quick.length < full.length * 0.35, `Expected >65% prompt reduction, got quick=${quick.length} vs full=${full.length}`);
});

await runner.check('buildAgentInvocation passes low effort for quick questions across all three CLIs', () => {
  const bin = { executable: 'bin', prefixArgs: [], flags: { web: true, effort: true, stdin: true } };
  const cl = buildAgentInvocation('claude', bin, '/tmp/w', 'Hi', { model: 'haiku', effort: 'low', quick: true, useMcp: false });
  assert.ok(cl.args.includes('--effort') && cl.args[cl.args.indexOf('--effort') + 1] === 'low');

  const cx = buildAgentInvocation('codex', bin, '/tmp/w', 'Hi', { effort: 'low', quick: true, chosen: ['--effort', 'high'], useMcp: false });
  assert.equal(cx.args.filter((a) => a === '--effort').length, 1);
  assert.equal(cx.args[cx.args.indexOf('--effort') + 1], 'low');

  const ag = buildAgentInvocation('antigravity', bin, '/tmp/w', 'Hi', { effort: 'low', quick: true, useMcp: false });
  assert.ok(ag.args.includes('--effort') && ag.args[ag.args.indexOf('--effort') + 1] === 'low');
});

await runner.check('Ephemeral quick turn does not write to summons/ until keepQuickAnswer is called', async () => {
  const tmpArch = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-quick-turn-'));
  try {
    const calls = [];
    setConversationRunner(async ({ agent, model, effort, quick, prompt, onDelta, onModel }) => {
      calls.push({ agent, model, effort, quick, promptLen: prompt.length });
      onModel('claude-haiku-5-5-20260401');
      onDelta('A pebbly beach.');
    });

    const res = await runConversationTurn(tmpArch, {
      agent: 'claude',
      model: 'auto',
      quick: true,
      trigger: 'quick',
      ephemeral: true,
      prompt: 'What does shingle mean?',
      anchor: { ref: 't-1:1', quote: 'Far down the shingle' },
      place: 'reader',
    });
    assert.equal(calls[0].model, 'haiku');
    assert.equal(calls[0].effort, 'low');
    assert.equal(calls[0].quick, true);
    assert.equal(res.turn.model, 'claude-haiku-5-5-20260401');
    assert.equal(res.route.strongerLabel, 'Opus');
    assert.equal((await listConversations(tmpArch)).length, 0, 'ephemeral quick answer must not save before Keep');

    const kept = await keepQuickAnswer(tmpArch, {
      agent: 'claude',
      model: res.turn.model,
      prompt: 'What does shingle mean?',
      response: res.turn.text,
      anchor: { ref: 't-1:1', quote: 'Far down the shingle' },
      place: 'reader',
    });
    const saved = await getConversation(tmpArch, kept.id);
    assert.equal(saved.turns[1].model, 'claude-haiku-5-5-20260401');
    assert.equal(saved.turns[1].text, 'A pebbly beach.');
  } finally {
    resetConversationRunner();
    await fs.rm(tmpArch, { recursive: true, force: true });
  }
});

await runner.check('Quick question uses knows.mjs (includes nearest earlier book questions, stays spoiler-bounded, omits story/notes)', async () => {
  const tmpArch = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-quick-knows-'));
  try {
    await ensureArchiveLayout(tmpArch);
    const writeJson = async (rel, data) => {
      const full = path.join(tmpArch, rel);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, JSON.stringify(data, null, 2));
    };
    await writeJson('books/w-quay/meta.json', {
      id: 'w-quay',
      title: 'The Frozen Quay',
      author: 'E. K. Finch',
      year: 1924,
      textIds: ['t-quay-1'],
      anchorTexts: ['t-quay-1'],
    });
    await writeJson('books/w-quay/text/001.json', {
      id: 't-quay-1',
      workId: 'w-quay',
      n: 1,
      title: 'The Salt Ledger',
      form: 'prose',
      footnotes: [],
      blocks: [
        { id: 't-quay-1:1', n: 1, kind: 'p', text: 'Alden carried the brass astrolabe down the icy quay.' },
        { id: 't-quay-1:2', n: 2, kind: 'p', text: 'Corvus had already sold the northern berth to a merchant from Keldris.' },
        { id: 't-quay-1:3', n: 3, kind: 'p', text: 'Alden folded the manifest and refused to shake his hand.' },
        { id: 't-quay-1:4', n: 4, kind: 'p', text: 'Later that spring SPOILER_AFTER_HORIZON_77 burned the whole pier.' },
      ],
    });
    await saveBookStory(tmpArch, 'w-quay', {
      horizon: { chapterIdx: 0, blockIdx: 2 },
      summary: 'STORY_SO_FAR_MARKER_88 Alden arrived at the quay.',
      agent: 'claude',
      threadId: 's-00',
    });
    // Record an earlier kept question in the same book
    await keepQuickAnswer(tmpArch, {
      agent: 'claude',
      prompt: 'Who is Corvus?',
      response: 'Corvus is the harbour factor who sold the northern berth.',
      anchor: { ref: 't-quay-1:2', workId: 'w-quay', quote: 'Corvus had already sold the northern berth' },
      place: 'reader',
    });

    const prompts = [];
    setConversationRunner(async ({ prompt, onDelta, onModel }) => {
      prompts.push(prompt);
      onModel('claude-haiku-5-5-20260401');
      onDelta('Because Corvus sold the northern berth.');
    });

    const res = await runConversationTurn(tmpArch, {
      agent: 'claude',
      model: 'auto',
      quick: true,
      trigger: 'quick',
      ephemeral: true,
      prompt: 'Why does Alden refuse to shake his hand?',
      anchor: { ref: 't-quay-1:3', workId: 'w-quay', quote: 'refused to shake his hand' },
      place: 'reader',
    });

    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes('refused to shake his hand'), 'quick prompt includes chosen passage');
    assert.ok(prompts[0].includes('Who is Corvus?'), 'quick prompt includes nearest earlier question from knows.mjs');
    assert.ok(prompts[0].includes('harbour factor'), 'quick prompt includes nearest earlier answer from knows.mjs');
    assert.ok(!prompts[0].includes('SPOILER_AFTER_HORIZON_77'), 'quick prompt stays strictly within reading horizon');
    assert.ok(!prompts[0].includes('STORY_SO_FAR_MARKER_88'), 'quick prompt omits story-so-far summary');
    assert.equal(res.knows?.mode, 'quick');
  } finally {
    resetConversationRunner();
    await fs.rm(tmpArch, { recursive: true, force: true });
  }
});

await runner.check('Today usage counts format in plain words from our own outbound records only', () => {
  assert.equal(formatTodayUsage(0, 0), '');
  assert.equal(formatTodayUsage(1, 0), '1 question');
  assert.equal(formatTodayUsage(1, 1), '1 large question');
  assert.equal(formatTodayUsage(12, 3), '12 questions, 3 of them large');

  const today = '2026-12-28';
  const records = [
    { agent: 'claude', purpose: 'quick', at: '2026-12-28T10:00:00', totalChars: 800 },
    { agent: 'claude', purpose: 'conversation', at: '2026-12-28T10:05:00', totalChars: 15000 },
    { agent: 'claude', purpose: 'errand', at: '2026-12-28T10:10:00', totalChars: 5000 },
    { agent: 'claude', purpose: 'quick', at: '2026-12-28T10:15:00', unsent: 'stopped' }, // excluded
    { agent: 'claude', place: 'mcp', tool: 'read_passage', at: '2026-12-28T10:16:00' }, // excluded
    { agent: 'claude', purpose: 'conversation', at: '2026-12-27T10:00:00', totalChars: 1000 }, // yesterday
    { agent: 'codex', purpose: 'asked', at: '2026-12-28T11:00:00', totalChars: 4000 },
  ];
  const counts = countTodayUsage(records, today);
  assert.equal(counts.claude.label, '3 questions, 2 of them large');
  assert.equal(counts.codex.label, '1 large question');
  assert.equal(counts.antigravity.label, '');
});

await runner.check('Action requests bypass Quick, including Shift+A', () => {
  for (const prompt of ['Remember that I like maps.', 'Forget that.', 'Correct that memory.', 'Change the page.', 'Rearrange the graph.', 'Edit my files.']) {
    for (const trigger of ['normal', 'quick']) assert.equal(routeQuestion({ prompt, trigger }).quickContext, false, prompt);
  }
  const route = routeQuestion({ prompt: 'Who?' });
  assert.equal(answeredRoute(route, 'claude', 'opus', null).strongerModel, null);
  assert.equal(answeredRoute(route, 'claude', 'haiku', 'claude-opus').strongerModel, null);
  assert.equal(routeQuestion({ agent: 'codex', availableModels: ['only'], prompt: 'Who?' }).strongerModel, null);
});

await runner.check('Quick answers disclose ignored actions in the leaf and in a conversation', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-quick-actions-'));
  try {
    setConversationRunner(async ({ onDelta }) => {
      onDelta('Done.\n\n```alexandria-actions\n{"memory":[{"action":"withdraw","id":"cl-h-99"}]}\n```');
    });
    for (const ephemeral of [true, false]) {
      const result = await runConversationTurn(dir, { agent: 'claude', model: 'auto', prompt: 'Who?', ephemeral, place: 'reader' });
      assert.match(result.turn.text, /Nothing was changed/);
      assert.doesNotMatch(result.turn.text, /cl-h-99/);
    }
  } finally {
    resetConversationRunner();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

await runner.check('Local questions take the small model in Studio and Notes, wider questions keep context', () => {
  for (const place of ['studio', 'note']) {
    for (const prompt of ['Translate this.', 'Who is Cato?', 'Say it more simply.', 'Is this ironic?', 'Remind me who Vance is.', 'What does halcyon mean?']) {
      assert.equal(routeQuestion({ place, prompt, quote: 'The halcyon days.' }).model, 'haiku', prompt);
    }
    for (const prompt of ['What about the pacing?', 'What is the structure?', 'Who appears in several chapters?']) {
      assert.equal(routeQuestion({ place, prompt, quote: 'The halcyon days.' }).tier, 'normal', prompt);
    }
  }
});

await runner.check('Two models keep standard inexpensive and leave a stronger choice', () => {
  const opts = { agent: 'codex', availableModels: ['pro', 'mini'], place: 'studio', prompt: 'How is the pacing?' };
  assert.equal(routeQuestion(opts).model, 'mini');
  assert.equal(pickModelForTier('antigravity', 'normal', ['light', 'strong']).model, 'light');
  assert.equal(routeQuestion(opts).strongerModel, 'pro');
  assert.equal(routeQuestion({ ...opts, quote: 'x'.repeat(1201) }).model, 'pro');
  assert.equal(routeQuestion({ ...opts, prompt: 'Compare these scenes.', trigger: 'quick' }).model, 'pro');
  assert.equal(routeQuestion({ ...opts, prompt: 'Who is Cato?', quote: 'Cato', escalatedKinds: ['define'] }).model, 'mini');

  // Direct Work calls on 2-model agents do not drop to the light model
  assert.equal(routeQuestion({ agent: 'codex', availableModels: ['pro', 'mini'], place: 'work', isWork: true, prompt: 'Tighten this paragraph.' }).model, 'pro');
  assert.equal(routeQuestion({ agent: 'antigravity', availableModels: ['strong', 'light'], place: 'work', prompt: 'Tighten this paragraph.' }).model, 'strong');

  // Wider-context terms combined with deep terms (motif, contradicts) or long prompts still route to strong
  assert.equal(routeQuestion({ place: 'reader', prompt: 'Trace the sea motif across earlier chapters.' }).tier, 'strong');
  assert.equal(routeQuestion({ place: 'studio', prompt: 'Does the pacing here contradict chapter 3?' }).tier, 'strong');
  assert.equal(routeQuestion({ place: 'studio', prompt: 'How does the pacing across several chapters work? ' + 'a'.repeat(200) }).tier, 'strong');
});

process.exit(runner.finish() ? 1 : 0);
