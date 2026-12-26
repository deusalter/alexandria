#!/usr/bin/env node
// "Forget that", said to an agent in a conversation: its memory changes, the next question goes without the entry, and
// what was not forgotten is never taken for it. The agent is a pretend one.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createAnnotation } from '../server/writes.mjs';
import { getConversation, previewConversationOutbound, runConversationTurn } from '../server/agents.mjs';
import { handleAgentMemoryRead } from '../server/agents/read-me.mjs';
import { buildConversationPrompt } from '../server/agents/prompt.mjs';
import { createMcpDispatcher } from '../server/mcp/index.mjs';
import { addMemoryEntry, contestMemoryEntry, getMemoryEntry, listAgentMemory, listOutbound, retractMemoryEntry } from '../server/memory/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim().slice(0, 400)}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-forget-'));
let made = 0;
const LAMP = 'Odile keeps the lamp oil under the chapel stairs.';
// Eight it is surer of: with nothing to go by, these are the ones that go along.
const OTHERS = [
  'Bram is the elder of the two brothers.', 'The ferry stops running at the first frost.', 'Nobody in the valley owns a clock.',
  'The miller owes the ferryman a winter of flour.', 'Letters are written as speech, without a greeting.', 'The flood came nine years before the first page.',
  'Bram never learns who sold the mill.', 'Each part closes on a sound, not on a picture.',
];

/** An archive in which Claude keeps nine things. */
async function archiveWithNine() {
  const dir = path.join(root, String((made += 1)));
  await ensureArchiveLayout(dir);
  const lamp = await addMemoryEntry(dir, 'claude', { claim: LAMP, about: 'work', sure: 0.3 });
  const others = [];
  for (const claim of OTHERS) others.push(await addMemoryEntry(dir, 'claude', { claim, about: 'work', sure: 0.9 }));
  return { dir, lamp, others };
}

/** Asks the pretend agent, which answers with `reply`, or with what `reply` makes of the prompt. */
async function ask(dir, prompt, reply, more = {}) {
  let seen = '';
  const result = await runConversationTurn(dir, {
    agent: 'claude', prompt, place: 'studio', ...more,
    runner: async (call) => { seen = call.prompt; call.onDelta(typeof reply === 'function' ? await reply(call.prompt) : reply); },
  });
  return { ...result, seen, threadId: result.thread.id };
}
const withMemory = (words, memory) => `${words}\n\n\`\`\`alexandria-actions\n${JSON.stringify({ do: [], memory, crux: null })}\n\`\`\``;
const kept = (prompt) => (prompt.match(/--- Your Own Prior Memory[\s\S]*?(?=\n\n)/) || [''])[0];
const lineOf = async (dir, id) => (await fs.readFile(path.join(dir, 'memory', 'agents', 'claude', 'hypotheses.jsonl'), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.id === id);

try {
  await check('"Forget that." has the entry that was just spoken of with it, and the next question goes without it', async () => {
    const { dir, lamp } = await archiveWithNine();
    // The answer has words of the others as well: that alone does not make them what is meant.
    const first = await ask(dir, 'Where would Odile hide the lamp oil?', 'Under the chapel stairs, where she keeps it. Nobody would look there. Bram never learns of it, nor do the two brothers speak of the mill; the miller has his flour and his winter, and the ferryman stops running when the first frost has come over the valley. The flood was nine years before, on the first page; letters written in speech, with no greeting, each part of them a sound, not a picture, a clock that closes nobody out.');
    const { threadId } = first;
    const preview = await previewConversationOutbound(dir, { agent: 'claude', prompt: 'Forget that.', threadId, place: 'studio' });
    assert.ok(preview.willSend.some((x) => x.ref === lamp.id), 'What is said to be sent has it too');

    const second = await ask(dir, 'Forget that.', (prompt) => {
      const [, id] = kept(prompt).match(/\[([^\]]+)\] [^\n]*Odile keeps the lamp oil/) || [];
      return id ? withMemory('I have forgotten where the lamp oil is.', [{ action: 'withdraw', id, note: 'The reader said so.' }]) : 'I find nothing like that in my memory.';
    }, { threadId });
    assert.ok(kept(second.seen).includes(`[${lamp.id}]`), `Its id is not in the prompt: ${kept(second.seen)}`);
    assert.deepEqual(second.turn.memoryUpdates, [{ action: 'withdraw', id: lamp.id }]);
    assert.equal(second.turn.memoryRefused, undefined);

    const line = await lineOf(dir, lamp.id);
    assert.equal(line.status, 'withdrawn');
    assert.equal(line.claim, LAMP, 'It stays in its file');
    assert.equal(line.withdrawnReason, 'The reader said so.');

    const third = await ask(dir, 'And where does Odile keep the lamp oil now?', 'I do not know.', { threadId });
    assert.ok(!kept(third.seen).includes(lamp.id) && !kept(third.seen).includes('lamp oil'));
    assert.ok(!third.outbound.items.some((x) => x.ref === lamp.id));
    const fresh = await ask(dir, 'Where does Odile keep the lamp oil under the chapel stairs?', 'I do not know.');
    assert.ok(!fresh.seen.includes(LAMP) && !fresh.seen.includes(lamp.id), 'Nor in another conversation');
    const thread = await getConversation(dir, threadId);
    assert.deepEqual(thread.turns.filter((t) => t.by === 'you').map((t) => t.text), ['Where would Odile hide the lamp oil?', 'Forget that.', 'And where does Odile keep the lamp oil now?'], 'Your words are as you wrote them');
  });

  await check('what was noted a moment ago can be put right, also when the answer did not repeat it', async () => {
    const { dir } = await archiveWithNine();
    const first = await ask(dir, 'The bell has been cracked since the flood.', withMemory('Noted.', [{ action: 'add', claim: 'The chapel bell hangs silent.', sure: 0.1, note: 'The reader said so.' }]));
    const [{ id }] = first.turn.memoryUpdates;
    assert.equal((await getMemoryEntry(dir, id)).about, 'work', 'Where it does not say what a note is about, it is the work');
    const second = await ask(dir, 'That is not so. It rings, but flat.', withMemory('I have forgotten that it is silent, and keep that it rings flat.', [{ action: 'withdraw', id }, { action: 'add', claim: 'The chapel bell rings flat.', note: 'The reader said so.' }]), { threadId: first.threadId });
    assert.ok(kept(second.seen).includes(`[${id}]`), kept(second.seen));
    const third = await ask(dir, 'How does the chapel bell sound?', 'Flat.');
    assert.ok(kept(third.seen).includes('The chapel bell rings flat.') && !third.seen.includes('hangs silent'));
  });

  await check('an entry you once confirmed is withdrawn as well, and one that is withdrawn is not written over', async () => {
    const { dir, lamp } = await archiveWithNine();
    await contestMemoryEntry(dir, lamp.id, { stance: 'right', text: 'Yes.' });
    const { turn } = await ask(dir, 'Forget the lamp oil.', withMemory('Forgotten.', [{ action: 'withdraw', id: lamp.id }]));
    assert.deepEqual(turn.memoryUpdates, [{ action: 'withdraw', id: lamp.id }]);
    const { dir: other, lamp: gone } = await archiveWithNine();
    await retractMemoryEntry(other, 'claude', gone.id, 'The reader said so.');
    const again = await ask(other, 'Odile keeps it in the loft.', withMemory('Noted.', [{ action: 'revise', id: gone.id, claim: 'Odile keeps the lamp oil in the loft.' }]));
    assert.equal(again.turn.memoryUpdates, undefined);
    assert.equal((await getMemoryEntry(other, gone.id)).claim, LAMP);
  });

  await check('when nothing was forgotten the answer is marked so, and the agent hears of it with the next question', async () => {
    const { dir, lamp } = await archiveWithNine();
    const codex = await addMemoryEntry(dir, 'codex', { claim: 'The mill is haunted.' });
    for (const memory of [[{ action: 'withdraw', id: 'cl-h-99' }], [{ action: 'withdraw', id: codex.id }], [{ action: 'withdraw' }]]) {
      const before = JSON.stringify([await listAgentMemory(dir)]);
      const { turn, threadId } = await ask(dir, 'Forget that.', withMemory('It is forgotten.', memory));
      assert.equal(turn.memoryUpdates, undefined);
      assert.equal(turn.memoryRefused?.length, 1, JSON.stringify(memory));
      assert.equal(turn.text, 'It is forgotten.', 'The app puts no words into its mouth');
      assert.equal(JSON.stringify([await listAgentMemory(dir)]), before);
      assert.equal((await getConversation(dir, threadId)).turns.at(-1).memoryRefused?.length, 1, 'and it is so in the file');
      const next = await ask(dir, 'Is it?', 'No: nothing was changed.', { threadId });
      assert.match(next.seen, /\[your memory was NOT changed as you said here\]: It is forgotten\./);
    }
    const broken = await ask(dir, 'Forget the lamp oil.', `It is forgotten.\n\n\`\`\`alexandria-actions\n{ "do": [], "memory": [{ "action": "withdraw", "id": "${lamp.id}" ]\n\`\`\``);
    assert.equal(broken.turn.memoryRefused?.length, 1, 'What cannot be read changes nothing');
  });

  await check('without an id its very words will do, and all of what you name goes, not the first five', async () => {
    const { dir, lamp, others } = await archiveWithNine();
    const one = await ask(dir, 'Forget the lamp oil.', withMemory('Forgotten.', [{ action: 'withdraw', claim: 'Odile keeps the lamp oil under the chapel stairs' }]));
    assert.deepEqual(one.turn.memoryUpdates, [{ action: 'withdraw', id: lamp.id }]);
    const all = await ask(dir, 'Forget all the rest.', withMemory('Forgotten.', others.map(({ id }) => ({ action: 'withdraw', id }))));
    assert.equal(all.turn.memoryUpdates.length, 8);
    assert.equal((await listAgentMemory(dir, { agent: 'claude', includeWithdrawn: false })).length, 0);
  });

  await check('forgotten with the tool of the archive, it is in the answer too, and once', async () => {
    const { dir, lamp } = await archiveWithNine();
    const tools = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const call = async (name, args) => (await tools.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result;
    try {
      const { turn } = await ask(dir, 'Forget the lamp oil.', async () => {
        const done = await call('revise_own_memory', { id: lamp.id, action: 'withdraw', reason: 'The reader said so.' });
        assert.ok(!done.isError, done.content[0].text);
        return withMemory('Forgotten.', [{ action: 'withdraw', id: lamp.id }]);
      });
      assert.deepEqual(turn.memoryUpdates, [{ action: 'withdraw', id: lamp.id }]);
      assert.equal(turn.memoryRefused, undefined);
      assert.equal((await getMemoryEntry(dir, lamp.id)).history.filter((h) => h.action === 'withdrawn').length, 1);
      assert.ok(!(await call('list_own_memory', {})).content[0].text.includes('lamp oil'));
      assert.equal(JSON.parse((await call('add_own_memory', { claim: 'The loft is dry.' })).content[0].text).added.about, 'work');
    } finally {
      tools.close();
    }
  });

  await check('what is kept about you goes to no agent and stays in its file, and nothing new is kept', async () => {
    const { dir, lamp } = await archiveWithNine();
    const old = await addMemoryEntry(dir, 'claude', { claim: 'You write the lamp oil scenes late at night.', about: 'you', sure: 0.95 }), before = await getMemoryEntry(dir, old.id);
    const tools = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
    const call = async (name, args) => (await tools.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result;
    try {
      const { seen, turn, outbound } = await ask(dir, 'When do I write the lamp oil scenes, late at night?', withMemory('I do not know.', [{ action: 'add', claim: 'You sleep badly.', about: 'you' }, { action: 'revise', id: lamp.id, claim: 'You sleep badly.', about: 'you' }, { action: 'revise', id: old.id, claim: 'You sleep badly.' }, { action: 'revise', id: old.id, about: 'work' }]));
      assert.ok(kept(seen).includes(lamp.id) && !seen.includes(old.claim) && !outbound.items.some((x) => x.ref === old.id));
      assert.equal(turn.memoryUpdates, undefined);
      assert.equal(turn.memoryRefused?.length, 4);
      assert.ok((await call('revise_own_memory', { id: lamp.id, claim: 'You sleep badly.', about: 'you' })).isError);
      assert.ok((await call('add_own_memory', { claim: 'You sleep badly.', about: 'you' })).isError);
      for (const change of [{ claim: 'You sleep badly.' }, { about: 'work' }, { note: 'Seen again.' }]) {
        const said = await call('revise_own_memory', { id: old.id, ...change });
        assert.ok(said.isError && !JSON.stringify(said).includes('lamp oil'), 'an entry about you is changed by no agent, and not told to it');
      }
      const work = await addMemoryEntry(dir, 'claude', { kind: 'understanding', claim: 'The pilot trusts no charts.' });
      for (const about of ['', null]) await call('revise_own_memory', { id: work.id, about, note: 'Seen again.' });
      assert.equal((await getMemoryEntry(dir, work.id)).about, 'work', 'what is about the work stays so when nothing is said');
      const { text } = (await call('list_own_memory', {})).content[0];
      assert.ok(text.includes(LAMP) && !text.includes(old.claim));
      assert.ok(!(await listAgentMemory(dir)).some((e) => e.claim === 'You sleep badly.'));
      assert.deepEqual(await getMemoryEntry(dir, old.id), before);
      const gone = await call('revise_own_memory', { id: old.id, action: 'withdraw' });
      assert.ok(!gone.isError && !JSON.stringify(gone).includes('lamp oil'), 'it can be taken back, and is not told then either');
      assert.equal((await getMemoryEntry(dir, old.id)).status, 'withdrawn');
      const told = (await listOutbound(dir)).flatMap((x) => x.items).filter((x) => x.ref === old.id);
      assert.ok(told.length && !/undefined|lamp oil/.test(JSON.stringify(told)), `what was sent says it so: ${JSON.stringify(told)}`);
    } finally {
      tools.close();
    }
  });

  await check('an agent is told what to keep, what never, and what to do when you say "forget that"', async () => {
    const said = (useMcp) => buildConversationPrompt({ agent: 'claude', prompt: 'Forget that.', useMcp });
    for (const words of ['"forget that"', '"that is not so"', 'withdraw it by its id', 'never say it is forgotten when it is not', 'the people of the book being written', 'Never keep anything about the reader']) assert.ok(said(true).includes(words), words);
    assert.ok(!said(true).includes('"add"|"revise"'), 'An entry you confirmed cannot be revised');
    assert.ok(said(true).includes('look with list_own_memory'));
    assert.ok(!said(false).includes('list_own_memory'), 'It has no tools then');
  });

  await check('reading what you wrote, it does not learn again what you had it forget', async () => {
    const { dir, lamp } = await archiveWithNine();
    await fs.mkdir(path.join(dir, 'books', 'w-lamp', 'text'), { recursive: true });
    await fs.writeFile(path.join(dir, 'books', 'w-lamp', 'meta.json'), JSON.stringify({ id: 'w-lamp', title: 'Lamps', author: 'A. Wick', anchorTexts: ['t-lamp-1'] }));
    await fs.writeFile(path.join(dir, 'books', 'w-lamp', 'text', '001.json'), JSON.stringify({ id: 't-lamp-1', title: 'One', blocks: [{ id: 't-lamp-1:1', n: 1, text: 'Oil keeps in the dark.' }] }));
    const { annotation: note } = await createAnnotation(dir, { workId: 'w-lamp', target: 't-lamp-1:1', start: 0, end: 9, quote: 'Oil keeps', note: 'Odile: the oil under the chapel stairs.' });
    await retractMemoryEntry(dir, 'claude', lamp.id, 'The reader said so.');
    const evidence = [{ ref: note.id, quote: 'the oil under the chapel stairs', for: true }];
    const res = Object.assign(new EventEmitter(), { out: '', writeHead() {}, write(s) { this.out += s; }, end() { this.writableEnded = true; } });
    let seen = '';
    await handleAgentMemoryRead(null, res, dir, { agent: 'claude' }, {
      runner: async ({ prompt, onDelta }) => { seen = prompt; onDelta(JSON.stringify({ claims: [{ claim: LAMP, evidence }, { claim: 'Odile knows the chapel.', evidence }] })); },
    });
    assert.ok(seen.includes('Never keep anything about the person') && !seen.includes(LAMP));
    const now = (await listAgentMemory(dir, { agent: 'claude', includeWithdrawn: false })).map((e) => e.claim);
    assert.ok(now.includes('Odile knows the chapel.'), res.out);
    assert.ok(!now.includes(LAMP));
  });
} finally {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
