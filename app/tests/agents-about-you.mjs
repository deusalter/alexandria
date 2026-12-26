#!/usr/bin/env node
// What agents remember about you as a person: what you said to one of them, in your words, and nothing else. All of them
// have the same list, the newer of two opposites counts, and what you have forgotten is gone until you step back. The
// agents are pretend ones.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { runConversationTurn } from '../server/agents.mjs';
import { handleAgentMemoryRead } from '../server/agents/read-me.mjs';
import { createMcpDispatcher } from '../server/mcp/index.mjs';
import { addMemoryEntry, contestMemoryEntry, getMemoryEntry, isAboutThePerson, keptAboutYou, listAboutYou, listAgentMemory, listOutbound, restoreMemoryEntry, setExclusion } from '../server/memory/index.mjs';
import { sayOpposite } from '../server/memory/about-you.mjs';
import { createAnnotation } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim().slice(0, 500)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-about-you-'));
let made = 0;
async function archive() {
  const dir = path.join(root, String((made += 1)));
  await ensureArchiveLayout(dir);
  return dir;
}
async function withBook(dir) {
  const book = path.join(dir, 'books', 'w-lamp');
  await fs.mkdir(path.join(book, 'text'), { recursive: true });
  await fs.writeFile(path.join(book, 'meta.json'), JSON.stringify({ id: 'w-lamp', title: 'Lamps', author: 'A. Wick', anchorTexts: ['t-lamp-1'] }));
  await fs.writeFile(path.join(book, 'text', '001.json'), JSON.stringify({ id: 't-lamp-1', title: 'One', blocks: [{ id: 't-lamp-1:1', n: 1, text: 'Oil keeps in the dark.' }] }));
}
/** Asks a pretend agent; `memory` is what it wants to keep or take back. */
async function ask(dir, prompt, memory = [], { agent = 'claude', ...more } = {}) {
  let seen = '';
  const result = await runConversationTurn(dir, {
    agent, prompt, place: 'studio', ...more,
    runner: async (call) => { seen = call.prompt; call.onDelta(memory.length ? `Good.\n\n\`\`\`alexandria-actions\n${JSON.stringify({ do: [], memory, crux: null })}\n\`\`\`` : 'Good.'); },
  });
  return { ...result, seen, threadId: result.thread.id, told: (seen.match(/--- What You Remember About the Reader[^\n]*\n([\s\S]*?)(?=\n\n)/) || [])[1] };
}
const about = (claim, topic, quote, more = {}) => ({ action: 'add', about: 'you', claim, topic, evidence: [{ quote }], ...more });
const held = async (dir) => (await listAboutYou(dir)).goes.map((e) => e.claim);
async function withTools(dir, agent, fn) {
  const tools = createMcpDispatcher({ archiveDir: dir, agent });
  try { return await fn(async (name, args = {}) => (await tools.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result); } finally { tools.close(); }
}

try {
  // ---------- 1. kept, and it goes along ----------
  await check('how you work, what you are after, what you like, what it is never to do: kept, and every agent has it with the next question', async () => {
    const dir = await archive();
    const said = 'I write before breakfast. I want to finish the draft by spring. I like short answers. Never praise me.';
    const { turn, threadId, told } = await ask(dir, said, [
      about('You write before breakfast.', 'work', 'I write before breakfast'), about('You want to finish the draft by spring.', 'aims', 'I want to finish the draft by spring'),
      about('You like short answers.', 'likes', 'I like short answers'), about('You never want praise.', 'never', 'Never praise me')]);
    assert.equal(told, 'Nothing.', 'before that there was nothing');
    assert.deepEqual([turn.memoryUpdates?.length, turn.memoryRefused], [4, undefined]);
    for (const agent of ['claude', 'codex', 'antigravity']) {
      const next = await ask(dir, 'Where does the ferry land?', [], { agent });
      for (const claim of ['You write before breakfast.', 'You want to finish the draft by spring.', 'You like short answers.', 'You never want praise.']) assert.ok(next.told.includes(claim), `${agent}: ${claim}`);
      assert.equal(next.outbound.items.filter((x) => /^cl-u-/.test(x.ref)).length, 4, 'what was sent says so');
    }
    const entry = (await listAboutYou(dir)).goes.find((e) => e.topic === 'likes');
    assert.deepEqual([entry.evidence[0].ref, entry.evidence[0].quote, entry.asked], [`${threadId}:turn-1`, 'I like short answers', false]);
  });

  await check('what was kept before goes along again', async () => {
    const dir = await archive();
    await addMemoryEntry(dir, 'codex', { claim: 'You read the last page first.', about: 'you', sure: 0.7 });
    assert.ok((await ask(dir, 'What now?')).told.includes('You read the last page first.'));
    await withTools(dir, 'antigravity', async (call) => assert.ok((await call('list_own_memory')).content[0].text.includes('You read the last page first.')));
  });

  // ---------- 2. only what you said, and some of it only when you ask ----------
  await check('nobody’s business: not kept when you only say it, whatever the agent calls it; kept when you ask in so many words', async () => {
    const cases = [
      ['health', 'I am diabetic', 'You are diabetic.'], ['belief', 'I pray every morning', 'You pray every morning.'], ['politics', 'I vote green', 'You vote green.'],
      ['love', 'I am getting a divorce', 'You are getting a divorce.'], ['money', 'I owe the bank a year of rent', 'You owe the bank a year of rent.'], ['others', 'my brother cannot read', 'Your brother cannot read.'],
    ];
    for (const [topic, words, claim] of cases) {
      const dir = await archive();
      for (const as of [topic, 'likes', 'work']) {
        const { turn } = await ask(dir, `Shorten this page. ${words}, so it matters.`, [about(claim, as, words)]);
        assert.ok(turn.memoryRefused?.length === 1 && !turn.memoryUpdates, `${topic} as ${as}`);
      }
      const { turn } = await ask(dir, `Remember that ${words}.`, [about(claim, topic, words)]);
      assert.equal(turn.memoryUpdates?.length, 1, `${topic}: ${JSON.stringify(turn.memoryRefused)}`);
      assert.equal((await listAboutYou(dir)).goes[0].asked, true);
    }
  });

  await check('what is asking for it, and what only sounds like it', async () => {
    const kept = (now, quote = 'I am diabetic', before = null) => !keptAboutYou(about('You are diabetic.', 'health', quote), { said: [{ ref: 's-1:turn-3', text: now }, ...(before ? [{ ref: 's-1:turn-1', text: before }] : [])] }).no;
    for (const now of ['Remember that I am diabetic.', 'Please remember: I am diabetic.', 'By the way, remember that I am diabetic', 'I am diabetic. Remember that.', 'I am diabetic. Please keep that in mind!', 'Remember this: I am diabetic.', 'I want you to remember that I am diabetic.', 'Could you remember that I am diabetic?', 'Don’t forget that I am diabetic.', 'Shorten it.\nRemember that I am diabetic.']) assert.ok(kept(now), now);
    for (const now of ['I am diabetic.', 'I remember when I heard that I am diabetic.', 'Do you remember that I am diabetic?', 'Do not remember that I am diabetic.', 'You need not remember that I am diabetic.', 'Remember that Odile is left-handed. I am diabetic.', 'I am diabetic. Remember that Odile is left-handed.', 'I am diabetic. Shorten it. Remember that.', 'She said remember when I am diabetic.']) assert.ok(!kept(now), now);
    assert.ok(kept('Remember that.', 'I am diabetic', 'I am diabetic.'), 'what you said just before');
    assert.ok(!kept('Remember that.', 'I am diabetic', 'I am diabetic. What shall Odile eat?'), 'that is not what it points at');
    assert.ok(!kept('Shorten it.', 'I am diabetic', 'I am diabetic. Remember that.'), 'an earlier question is not looked through again');
  });

  await check('nothing is guessed, and nothing is kept without your very words', async () => {
    const dir = await archive(), said = 'I like short answers. Remember that my sister writes too.';
    const bad = [
      about('You like short answers.', 'likes', 'I love brevity'), about('You like short answers.', 'likes', ''), { action: 'add', about: 'you', claim: 'You like short answers.', topic: 'likes' },
      about('You probably like short answers.', 'likes', 'I like short answers'), about('You like short answers.', undefined, 'I like short answers'), about('Brevity is all.', 'likes', 'I like short answers'),
      about('You are ill and your sister writes too.', 'others', 'my sister writes too'), { action: 'add', claim: 'You are diabetic.' }, { action: 'add', about: 'work', claim: 'Your brother is a drunk.' },
    ];
    for (const one of bad) assert.equal((await ask(dir, said, [one])).turn.memoryRefused?.length, 1, JSON.stringify(one));
    assert.deepEqual(await listAgentMemory(dir), []);
    for (const claim of ['You decided that Odile falls ill.', 'The bride is ill.', 'You want the priest to lose his faith.']) assert.ok(!isAboutThePerson({ claim }), `${claim} is about the book`);
  });

  await check('nothing about you comes out of a note, a book or an archive tool', async () => {
    const dir = await archive();
    await withBook(dir);
    const { annotation: note } = await createAnnotation(dir, { workId: 'w-lamp', target: 't-lamp-1:1', start: 0, end: 9, quote: 'Oil keeps', note: 'I like short answers.' });
    const { turn } = await ask(dir, 'What do you make of my note?', [about('You like short answers.', 'likes', 'I like short answers')], { anchor: { ref: 't-lamp-1:1', workId: 'w-lamp', textId: 't-lamp-1', quote: 'Oil keeps' } });
    assert.equal(turn.memoryRefused?.length, 1);
    const res = Object.assign(new EventEmitter(), { out: '', writeHead() {}, write(s) { this.out += s; }, end() { this.writableEnded = true; } });
    await addMemoryEntry(dir, 'claude', { claim: 'You rest on Sundays.', about: 'you' });
    let seen = '';
    await handleAgentMemoryRead(null, res, dir, { agent: 'claude' }, { runner: async ({ prompt, onDelta }) => { seen = prompt; onDelta(JSON.stringify({ claims: [{ claim: 'You like short answers.', about: 'you', evidence: [{ ref: note.id, quote: 'I like short answers', for: true }] }] })); } });
    assert.ok(seen.includes('Never keep anything about the person') && !seen.includes('Sundays'), 'reading has no use for it');
    await withTools(dir, 'claude', async (call) => {
      for (const args of [{ claim: 'You like short answers.', about: 'you' }, { claim: 'You are diabetic.' }]) assert.ok((await call('add_own_memory', args)).isError);
      const work = await addMemoryEntry(dir, 'claude', { claim: 'The ferry is late.' });
      assert.ok((await call('revise_own_memory', { id: work.id, claim: 'You like short answers.', about: 'you' })).isError);
      const { id } = (await listAboutYou(dir)).goes[0];
      for (const change of [{ claim: 'You rest on Mondays.' }, { about: 'work' }, { note: 'Seen again.' }]) assert.ok((await call('revise_own_memory', { id, ...change })).isError, 'it is not written over');
    });
    assert.deepEqual(await held(dir), ['You rest on Sundays.']);
  });

  await check('what you said about something that is private by now stays behind, and only its number is told', async () => {
    const dir = await archive();
    await withBook(dir);
    await ask(dir, 'I like short answers.', [about('You like short answers.', 'likes', 'I like short answers')], { anchor: { ref: 't-lamp-1:1', workId: 'w-lamp', textId: 't-lamp-1', quote: 'Oil keeps' } });
    await ask(dir, 'I write at noon.', [about('You write at noon.', 'work', 'I write at noon')]);
    await addMemoryEntry(dir, 'claude', { claim: 'You sleep badly.', about: 'you' }); // kept before, and never asked for
    await setExclusion(dir, 'w-lamp', true, { label: 'Lamps' });
    for (const agent of ['claude', 'codex']) {
      const { seen, told } = await ask(dir, 'What do you remember about me?', [], { agent });
      assert.ok(told.includes('You write at noon.') && !/short answers|sleep badly/.test(seen), told);
      assert.match(told, /\(2 more kept from you/);
      await withTools(dir, agent, async (call) => {
        const { text } = (await call('list_own_memory', { includeWithdrawn: true })).content[0];
        assert.ok(text.includes('You write at noon.') && !/short answers|sleep badly/.test(text) && JSON.parse(text).keptFromYouAboutTheReader === 2, text);
      });
    }
  });

  // ---------- 3. ask any of them, forget, step back ----------
  await check('asked what it remembers about you, any agent has the whole list, however much else it keeps', async () => {
    const dir = await archive();
    const all = Array.from({ length: 30 }, (_, i) => `You like chapter ${i + 1} as it is.`);
    for (const [i, claim] of all.entries()) await addMemoryEntry(dir, ['claude', 'codex', 'antigravity'][i % 3], { claim, about: 'you' });
    for (let i = 0; i < 9; i++) await addMemoryEntry(dir, 'codex', { claim: `The ferry has ${i + 2} ropes.`, sure: 0.9 });
    const { told, seen } = await ask(dir, 'What do you remember about me?', [], { agent: 'codex' });
    assert.deepEqual(told.split('\n').map((l) => l.replace(/^- \[[^\]]+\] /, '')).sort(), all.slice().sort());
    assert.ok(seen.includes('give the whole list above') && !(await ask(dir, 'And you?')).seen.includes('ropes'), 'what another keeps for the work stays its own');
  });

  await check('"forget that", said to another agent than you told it to: gone for all at once, there after one step back', async () => {
    for (const way of ['answer', 'tool']) {
      const dir = await archive();
      const { turn: first, threadId } = await ask(dir, 'I like short answers.', [about('You like short answers.', 'likes', 'I like short answers')]);
      const [{ id }] = first.memoryUpdates;
      if (way === 'answer') assert.deepEqual((await ask(dir, 'Forget that.', [{ action: 'withdraw', id }], { agent: 'codex' })).turn.memoryUpdates, [{ action: 'withdraw', id }]);
      else await withTools(dir, 'codex', async (call) => { const said = await call('revise_own_memory', { id, action: 'withdraw' }); assert.ok(!said.isError && !JSON.stringify(said).includes('short'), JSON.stringify(said)); });
      for (const agent of ['claude', 'codex']) {
        assert.equal((await ask(dir, 'What do you remember about me?', [], { agent })).told, 'Nothing.');
        await withTools(dir, agent, async (call) => assert.ok(!(await call('list_own_memory', { includeWithdrawn: true })).content[0].text.includes('short')));
      }
      assert.equal((await getMemoryEntry(dir, id)).history.at(-1).by, 'codex', 'it says who took it back');
      const again = await ask(dir, '', [about('You like short answers.', 'likes', 'I like short answers')], { agent: 'codex', threadId, blind: true });
      assert.equal(again.turn.memoryRefused?.length, 1, 'it is not learnt again from the same words');
      await restoreMemoryEntry(dir, id, { note: 'Stepped back.' });
      assert.deepEqual(await held(dir), ['You like short answers.']);
      assert.deepEqual((await ask(dir, 'What do you remember about me?', [], { agent: 'antigravity' })).told, `- [${id}] You like short answers.`);
    }
  });

  await check('said once, it is there once, also when two agents hear it', async () => {
    const dir = await archive(), it = [about('You like short answers.', 'likes', 'I like short answers')];
    const { threadId } = await ask(dir, 'I like short answers.', it);
    const second = await ask(dir, '', [about('You like brief answers.', 'likes', 'I like short answers')], { agent: 'codex', threadId, blind: true });
    assert.deepEqual([second.turn.memoryUpdates, second.turn.memoryRefused], [undefined, undefined]);
    await ask(dir, 'I like short answers.', it, { agent: 'antigravity' });
    assert.deepEqual(await held(dir), ['You like short answers.']);
  });

  // ---------- 4. the newer counts ----------
  await check('of two that say the opposite the newer goes along, the older stays in its file, and one step back turns them round', async () => {
    const turns = [
      { memory: (id) => [about('You like long answers.', 'likes', 'I like long answers', { instead: id })], words: 'Now I like long answers.', now: 'You like long answers.' },
      { memory: (id) => [{ action: 'withdraw', id }, about('You like long answers.', 'likes', 'I like long answers')], words: 'That is not so. I like long answers.', now: 'You like long answers.' },
      { memory: () => [about('You do not like short answers.', 'likes', 'I do not like short answers')], words: 'I do not like short answers.', now: 'You do not like short answers.' }, // it did not say that they differ
      { memory: (id) => [about('You want every answer in full.', 'likes', 'every answer in full', { instead: id })], words: 'From now on every answer in full.', now: 'You want every answer in full.' },
    ];
    for (const { memory, words, now } of turns) {
      const dir = await archive();
      const [{ id }] = (await ask(dir, 'I like short answers.', [about('You like short answers.', 'likes', 'I like short answers')])).turn.memoryUpdates;
      const { turn } = await ask(dir, words, memory(id), { agent: 'codex' });
      assert.deepEqual(turn.memoryUpdates.map((m) => m.action).sort(), ['add', 'withdraw'], JSON.stringify(turn.memoryRefused));
      assert.deepEqual(await held(dir), [now]);
      const file = await fs.readFile(path.join(dir, 'memory', 'agents', 'claude', 'understanding.jsonl'), 'utf8');
      assert.ok(file.includes('You like short answers.') && JSON.parse(file).gaveWayTo === turn.memoryUpdates.find((m) => m.action === 'add').id);
      assert.ok(!(await ask(dir, 'What now?')).seen.includes('You like short answers.'));
      await restoreMemoryEntry(dir, id);
      assert.deepEqual(await held(dir), ['You like short answers.'], 'after the step back');
    }
  });

  await check('two opposites that come from two computers: the later one goes along', async () => {
    const dir = await archive(), folder = path.join(dir, 'memory', 'agents', 'claude');
    await fs.mkdir(folder, { recursive: true });
    const line = (id, claim, at) => JSON.stringify({ id, agent: 'claude', kind: 'understanding', about: 'you', claim, at, status: 'held', sure: 1 });
    await fs.writeFile(path.join(folder, 'understanding.jsonl'), [line('cl-u-08', 'You like short answers.', '2026-12-20T10:00:00.000Z'), line('cl-u-07', 'You don’t like short answers.', '2026-12-21T10:00:00.000Z')].join('\n') + '\n');
    assert.deepEqual(await held(dir), ['You don’t like short answers.']);
    for (const [a, b] of [['You like praise.', 'You hate praise.'], ['You want formal letters.', 'You want informal letters.'], ['You always want sources.', 'You never want sources.']]) assert.ok(sayOpposite(a, b), `${a} ${b}`);
    for (const [a, b] of [['You like short answers.', 'You do not like long answers.'], ['You like tea.', 'You do not like coffee.'], ['You like short answers.', 'You like short answers.']]) assert.ok(!sayOpposite(a, b), `${a} ${b}`);
  });

  await check('answered with "not so", it goes to nobody', async () => {
    const dir = await archive(), { id } = await addMemoryEntry(dir, 'claude', { claim: 'You read the last page first.', about: 'you' });
    await contestMemoryEntry(dir, id, { stance: 'not-so' });
    assert.equal((await ask(dir, 'What do you remember about me?')).told, 'Nothing.');
  });

  // ---------- 5. readable without the app ----------
  await check('it is one line of plain text, with your words and where you said them; what was sent has it too', async () => {
    const dir = await archive();
    const { threadId } = await ask(dir, 'Remember that I am diabetic.', [about('You are diabetic.', 'health', 'I am diabetic')]);
    const lines = (await fs.readFile(path.join(dir, 'memory', 'agents', 'claude', 'understanding.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 1);
    const [{ claim, about: whose, topic, asked, evidence, status }] = lines;
    assert.deepEqual({ claim, whose, topic, asked, status, at: evidence[0].ref, words: evidence[0].quote }, { claim: 'You are diabetic.', whose: 'you', topic: 'health', asked: true, status: 'held', at: `${threadId}:turn-1`, words: 'I am diabetic' });
    await ask(dir, 'What now?', [], { agent: 'codex' });
    assert.ok((await listOutbound(dir, { agent: 'codex' }))[0].items.some((x) => x.ref === lines[0].id));
  });
} finally {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
