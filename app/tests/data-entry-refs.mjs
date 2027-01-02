#!/usr/bin/env node
// An entry whose file has no `id` is known by its day, and another entry of that day may have that id later. What an
// agent wrote down of a private entry before, under the id it had then, must not be sent as if it were of the other.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { addMemoryEntry, selectRelevantMemory, setAllowance, setExclusion } from '../server/memory/index.mjs';
import { getExclusions, isMemoryEntryExcluded, loadArchiveExclusionMap } from '../server/memory/index.mjs';
import { handleAgentMemoryRead } from '../server/agents/read-me.mjs';
import { computeCrux, previewConversationOutbound, runConversationTurn } from '../server/agents/threads.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { idsOfEntries } from '../server/sync/pages.mjs';
import { createMemoryEntry } from '../server/writes.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-entry-refs-'));
const DAY = 'h-2026-12-01';
const FERRY = 'The ferry was late and I told nobody why.';
const BREAD = 'Baked the rye loaf with too much salt again.';

let failed = 0;
let n = 0;
async function check(name, fn) {
  const dir = path.join(root, String(n += 1));
  try {
    await fs.mkdir(path.join(dir, 'memory', 'yours'), { recursive: true });
    await fn(dir);
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  } finally {
    closeNoteIndex(dir);
  }
}
const at = (dir, name) => path.join(dir, 'memory', 'yours', `${name}.md`);
const put = (dir, name, words, id) => fs.writeFile(at(dir, name), `---\n${id ? `id: ${id}\n` : ''}date: 2026-12-01\ntitle: ${name.slice(11)}\n---\n\n${words}\n`);
const idOf = async (dir, name) => [...(await idsOfEntries(path.join(dir, 'memory', 'yours'))).given].find(([, e]) => e.file === `${name}.md`)?.[0];
const remember = (dir, claim, ref, quote) => addMemoryEntry(dir, 'claude', { kind: 'understanding', claim, evidence: [{ ref, quote, for: true }] }, { stands: true });
const told = async (dir) => (await selectRelevantMemory(dir, 'claude', { prompt: 'ferry bread loaf late', limit: 20 })).map((m) => m.claim).sort();

const say = (dir, words, more) => runConversationTurn(dir, { agent: 'claude', place: 'daybook', skipCrux: true, runner: async ({ onDelta }) => onDelta(words), ...more });

/** The ferry entry alone, and what Claude remembers of it. Then the bread entry comes, and has its id. */
async function twoOfOneDay(dir, { breadId = '' } = {}) {
  await put(dir, '2026-12-01-ferry', FERRY);
  assert.equal(await idOf(dir, '2026-12-01-ferry'), DAY);
  await remember(dir, 'You hide why the ferry was late', DAY, FERRY);
  await put(dir, '2026-12-01-bread', BREAD, breadId);
  assert.equal(await idOf(dir, '2026-12-01-bread'), DAY);
  return idOf(dir, '2026-12-01-ferry');
}

await check('what is remembered of a private entry stays here when another entry has its id by now', async (dir) => {
  const ferry = await twoOfOneDay(dir);
  assert.notEqual(ferry, DAY);
  await remember(dir, 'You salt your bread too much', DAY, BREAD);
  await setExclusion(dir, ferry);
  assert.deepEqual(await told(dir), ['You salt your bread too much']);
});

await check('and when the other one was given that id in its file', async (dir) => {
  const ferry = await twoOfOneDay(dir, { breadId: DAY });
  await setExclusion(dir, ferry);
  assert.deepEqual(await told(dir), []);
});

await check('and when the private one is away, or was removed', async (dir) => {
  await setExclusion(dir, await twoOfOneDay(dir));
  await fs.rename(at(dir, '2026-12-01-ferry'), path.join(dir, 'ferry.md'));
  assert.deepEqual(await told(dir), []);
});

await check('and when all your days are private and only the other is open', async (dir) => {
  await twoOfOneDay(dir);
  await setExclusion(dir, 'all:memory');
  await setAllowance(dir, DAY);
  await remember(dir, 'You salt your bread too much', DAY, BREAD);
  assert.deepEqual(await told(dir), ['You salt your bread too much']);
});

await check('and when all your days are private, and the private one is away while the other is open', async (dir) => {
  await twoOfOneDay(dir);
  const { thread } = await say(dir, 'It sounds as if you were ashamed.', { prompt: 'What do you make of this?', anchor: { ref: DAY, quote: FERRY } });
  await setExclusion(dir, 'all:memory');
  await setAllowance(dir, DAY);
  await remember(dir, 'You salt your bread too much', DAY, BREAD);
  await fs.rename(at(dir, '2026-12-01-ferry'), path.join(dir, 'ferry.md'));
  assert.deepEqual(await told(dir), ['You salt your bread too much']);
  const seen = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' });
  assert.equal(seen.allowed, false, JSON.stringify(seen.willSend));
});

await check('and when it was removed, and what you wrote that day since has its id', async (dir) => {
  await put(dir, '2026-12-01-ferry', FERRY);
  await remember(dir, 'You hide why the ferry was late', DAY, FERRY);
  await setExclusion(dir, 'all:memory');
  await fs.rename(at(dir, '2026-12-01-ferry'), path.join(dir, 'ferry.md'));
  const made = await createMemoryEntry(dir, { title: 'Bread', date: '2026-12-01', body: BREAD });
  assert.equal(made.entry.id, DAY);
  await setAllowance(dir, DAY);
  await remember(dir, 'You salt your bread too much', DAY, BREAD);
  assert.deepEqual(await told(dir), ['You salt your bread too much']);
});

await check('and when the private one was given another id in its file, or its words are the title of the open one', async (dir) => {
  await twoOfOneDay(dir);
  await fs.rename(at(dir, '2026-12-01-ferry'), at(dir, 'ferry'));
  await fs.writeFile(at(dir, 'ferry'), `---\nid: h-ferry\ndate: 2026-12-01\n---\n\n${FERRY}\n`);
  await fs.writeFile(at(dir, '2026-12-01-bread'), `---\ndate: 2026-12-01\ntitle: ${FERRY}\n---\n\n${BREAD}\n`);
  await setExclusion(dir, 'h-ferry');
  assert.deepEqual(await told(dir), []);
});

await check('what is said of the open one is sent also when it is the subject', async (dir) => {
  await put(dir, '2026-12-01-bread', BREAD);
  await put(dir, '2026-12-01-ferry', FERRY);
  await addMemoryEntry(dir, 'claude', { kind: 'interpretation', claim: 'You salt your bread too much', target: DAY, evidence: [{ ref: DAY, quote: BREAD, for: true }] }, { stands: true });
  await setExclusion(dir, await idOf(dir, '2026-12-01-ferry'));
  assert.deepEqual(await told(dir), ['You salt your bread too much']);
});

await check('entries that have an id of their own are never taken for one another', async (dir) => {
  await put(dir, '2026-12-01-bread', BREAD, DAY);
  await put(dir, '2026-12-01-ferry', FERRY, `${DAY}-ferry`);
  await remember(dir, 'You salt your bread too much', DAY, '');
  await setExclusion(dir, `${DAY}-ferry`);
  assert.deepEqual(await told(dir), ['You salt your bread too much']);
});

await check('a conversation about the whole of an open entry goes on, with what was said', async (dir) => {
  await put(dir, '2026-12-01-bread', BREAD, DAY);
  await setExclusion(dir, 'all:memory');
  await setAllowance(dir, DAY);
  const { thread } = await say(dir, 'Weigh the salt.', { prompt: 'What do I do wrong?', anchor: { ref: DAY } });
  const seen = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' });
  assert.deepEqual([seen.allowed, seen.excluded], [true, []]);
});

await check('a conversation about a private entry is not sent on when another has its id by now', async (dir) => {
  await put(dir, '2026-12-01-ferry', FERRY);
  const { thread } = await say(dir, 'It sounds as if you were ashamed.', { prompt: 'What do you make of this?', anchor: { ref: DAY, quote: FERRY } });
  await put(dir, '2026-12-01-bread', BREAD);
  await setExclusion(dir, await idOf(dir, '2026-12-01-ferry'));
  const seen = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' });
  assert.equal(seen.allowed, false, JSON.stringify(seen.willSend));
  assert.ok(!JSON.stringify(seen.willSend).includes('ferry'), JSON.stringify(seen.willSend));
  // The page sends the place of the conversation along.
  const again = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', anchor: { ref: DAY, quote: FERRY }, place: 'daybook' });
  assert.equal(again.allowed, false, JSON.stringify(again.willSend));
});

await check('a conversation about the open entry of that day goes on', async (dir) => {
  await put(dir, '2026-12-01-bread', BREAD);
  await put(dir, '2026-12-01-ferry', FERRY);
  const { thread } = await say(dir, 'Weigh the salt.', { prompt: 'What do I do wrong?', anchor: { ref: DAY, quote: 'the rye loaf with too much salt' } });
  await setExclusion(dir, await idOf(dir, '2026-12-01-ferry'));
  const seen = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' });
  assert.equal(seen.allowed, true, seen.blockedReason);
  assert.deepEqual(seen.excluded, []);
});

await check('words that both entries of a day have do not tell which was meant', async (dir) => {
  const SAME = 'I went to bed far too late again and slept badly.';
  await put(dir, '2026-12-01-ferry', `${SAME} ${FERRY}`);
  const { thread } = await say(dir, 'Something at the harbour, perhaps.', { prompt: 'What did the ferryman mean?', anchor: { ref: DAY, quote: SAME } });
  await put(dir, '2026-12-01-bread', `${SAME} ${BREAD}`);
  await setExclusion(dir, await idOf(dir, '2026-12-01-ferry'));
  const sent = [];
  await say(dir, 'Yes.', { threadId: thread.id, prompt: 'Go on.', runner: async ({ prompt, onDelta }) => { sent.push(prompt); onDelta('Yes.'); } }).catch(() => {});
  assert.ok(!sent.join().includes('ferryman'), 'the question');
  assert.ok(!sent.join().includes('at the harbour, perhaps'), 'nor its answer');
});

await check('an earlier answer that has words of a private entry without an id in it is not sent again', async (dir) => {
  await put(dir, '2026-12-01-ferry', FERRY);
  const { thread, turn } = await say(dir, `You wrote: "${FERRY}"`, { prompt: 'What was that evening like?', anchor: null });
  await setExclusion(dir, DAY);
  const seen = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' });
  assert.ok(seen.excluded.some((x) => x.ref === `${thread.id}:${turn.id}`), JSON.stringify(seen.excluded));
});

/** Claude searches your days while it answers. */
async function searches(dir, query) {
  const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
  try {
    const res = await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_archive', arguments: { query, kind: 'memory' } } });
    assert.match(JSON.stringify(res), new RegExp(DAY), 'it is found');
  } finally {
    mcp.close();
  }
}
const LONG = `${'The kitchen was warm and the radio played an old song about ships. '.repeat(8)}${BREAD} ${'By noon the rain had stopped and the street smelled of wet stone. '.repeat(12)}`;

for (const [how, close] of Object.entries({
  'all your days are private': async (dir) => { await setExclusion(dir, 'all:memory'); await setAllowance(dir, DAY); },
  'another of that day is': async (dir) => { await put(dir, '2026-12-01-ferry', FERRY); await setExclusion(dir, await idOf(dir, '2026-12-01-ferry')); },
})) {
  await check(`an open entry that an agent found by a search is still talked about, when ${how}`, async (dir) => {
    await put(dir, '2026-12-01-bread', LONG, how.startsWith('all') ? DAY : '');
    await close(dir);
    const { thread, turn } = await say(dir, null, {
      prompt: 'What do I do wrong?',
      anchor: how.startsWith('all') ? { ref: DAY } : { ref: DAY, quote: BREAD },
      runner: async ({ onDelta }) => { await searches(dir, 'rye loaf salt'); onDelta(`You wrote: "${BREAD}"`); },
    });
    const more = { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' };
    const seen = await previewConversationOutbound(dir, more);
    assert.deepEqual([seen.allowed, seen.excluded], [true, []]);
    assert.equal((await previewConversationOutbound(dir, { ...more, replyToTurnId: turn.id })).allowed, true);
    await say(dir, 'Use less.', { threadId: thread.id, prompt: '', agent: 'codex', blind: true });
    await computeCrux(dir, thread.id, { agent: 'claude', runner: async ({ onDelta }) => onDelta('{"crux":"How much salt."}') });
    // Another conversation that repeats the same words.
    const second = await say(dir, `You wrote: "${BREAD}"`, { prompt: 'And here?', anchor: { ref: DAY, quote: BREAD } });
    assert.deepEqual((await previewConversationOutbound(dir, { ...more, threadId: second.thread.id })).excluded, []);
    // You write on in it, above and below.
    await put(dir, '2026-12-01-bread', `It is Tuesday.\n\n${LONG.replace('an old song', 'a song')}\n\nMore tomorrow.`, how.startsWith('all') ? DAY : '');
    assert.deepEqual((await previewConversationOutbound(dir, more)).excluded, []);
  });
}

await check('an open entry that was read with the rest of your days is still talked about', async (dir) => {
  await put(dir, '2026-12-01-bread', LONG, DAY);
  await setExclusion(dir, 'all:memory');
  await setAllowance(dir, DAY);
  assert.match(LONG.slice(1199, 1201), /^\w\w$/, 'cut inside a word');
  const res = Object.assign(new EventEmitter(), { writeHead() {}, flushHeaders() {}, write() {}, end() { this.writableEnded = true; } });
  await handleAgentMemoryRead(null, res, dir, { agent: 'claude' }, { runner: async ({ onDelta }) => onDelta('{"claims":[]}') });
  const { thread } = await say(dir, `You wrote: "${BREAD}"`, { prompt: 'What do I do wrong?', anchor: { ref: DAY, quote: BREAD } });
  const seen = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' });
  assert.deepEqual([seen.allowed, seen.excluded], [true, []]);
});

for (const [title, file, query] of [['Sourdough', '2026-12-01-bread', 'sourdough'], ['', '2026-12-01-rye-loaf', 'loaf'], ['', '2026-12-01', '2026 12 01']]) {
  for (const beside of [false, true]) {
    if (beside && file.length === 10) continue; // beside another it never has the id of the day, and then the rule holds for both
    const which = title ? 'by its title' : `by the name of its file (${file})`;
    await check(`an open entry that was found ${which} is still talked about, when ${beside ? 'another of that day is private' : 'all your days are private'}`, async (dir) => {
      await fs.writeFile(at(dir, file), `---\n${beside ? '' : `id: ${DAY}\n`}date: 2026-12-01\n${title && `title: ${title}\n`}---\n\nToo much salt again.\n`);
      if (beside) await put(dir, '2026-12-01-zeal', FERRY);
      await setExclusion(dir, beside ? await idOf(dir, '2026-12-01-zeal') : 'all:memory');
      if (!beside) await setAllowance(dir, DAY);
      const { thread } = await say(dir, '', {
        prompt: 'What do I do wrong?',
        anchor: { ref: await idOf(dir, file), quote: 'Too much salt again.' },
        runner: async ({ onDelta }) => { await searches(dir, query); onDelta('You salt it too much.'); },
      });
      const seen = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' });
      assert.deepEqual([seen.allowed, seen.excluded], [true, []]);
    });
  }
}

await check('what was sent of a private entry that is gone is known by its words, however short they are or were cut', async (dir) => {
  await put(dir, '2026-12-01-ferry', 'Ferry secret.');
  await remember(dir, 'You keep a secret about the ferry', DAY, 'Ferry secret.');
  const { thread } = await say(dir, 'It sounds as if you were ashamed.', { prompt: 'What do you make of this?', anchor: { ref: DAY, quote: 'Ferry secret.' } });
  await setExclusion(dir, 'all:memory');
  await fs.rename(at(dir, '2026-12-01-ferry'), path.join(dir, 'ferry.md'));
  await put(dir, '2026-12-01-bread', LONG, DAY);
  await setAllowance(dir, DAY);
  assert.deepEqual(await told(dir), []);
  const seen = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' });
  assert.equal(seen.allowed, false);
  assert.ok(seen.excluded.some((x) => x.ref === `${thread.id}:turn-2`), JSON.stringify(seen.excluded));
});

await check('nor is a private entry that was found by its title taken for another that has that word', async (dir) => {
  await put(dir, '2026-12-01-harbour', FERRY);
  const { thread } = await say(dir, '', {
    prompt: 'What did I write about?',
    runner: async ({ onDelta }) => { await searches(dir, 'harbour'); onDelta('About something you hide.'); },
  });
  await setExclusion(dir, 'all:memory');
  await fs.rename(at(dir, '2026-12-01-harbour'), path.join(dir, 'harbour.md'));
  await put(dir, '2026-12-01-bread', `I ate it at the harbour. ${BREAD}`, DAY);
  await setAllowance(dir, DAY);
  const seen = await previewConversationOutbound(dir, { agent: 'claude', threadId: thread.id, prompt: 'Go on.', place: 'daybook' });
  assert.ok(seen.excluded.some((x) => x.ref === `${thread.id}:turn-2`), JSON.stringify(seen.excluded));
});

for (const [how, before, after] of [['with a mark at its start', '\uFEFF', `\n\n${BREAD}\n`], ['that has nothing else', '', '']]) {
  await check(`the head of an entry is no part of its words, also in a file ${how}`, async (dir) => {
    await twoOfOneDay(dir);
    await fs.writeFile(at(dir, '2026-12-01-bread'), `${before}---\ndate: 2026-12-01\ntitle: ${FERRY}\n---${after}`);
    await setExclusion(dir, await idOf(dir, '2026-12-01-ferry'));
    assert.deepEqual(await told(dir), []);
  });
}

await check('of several quotations from the subject the longest tells', async (dir) => {
  await put(dir, '2026-12-01-bread', BREAD);
  await put(dir, '2026-12-01-ferry', FERRY);
  await setExclusion(dir, await idOf(dir, '2026-12-01-ferry'));
  const [rules, map] = [await getExclusions(dir), await loadArchiveExclusionMap(dir)];
  const about = (quotes) => isMemoryEntryExcluded(rules, { id: 'm-1', target: DAY, evidence: [], sources: quotes.map((quote) => ({ ref: DAY, quote })) }, map);
  assert.ok(about(['The ferry was late']), 'of the private one');
  assert.equal(about([BREAD]), null);
  // Both are asked for: each quotation has to be of the open one.
  assert.ok(isMemoryEntryExcluded(rules, { id: 'm-1', target: DAY, evidence: [{ ref: DAY, quote: BREAD }, { ref: DAY, quote: FERRY }] }, map));
});

await fs.rm(root, { recursive: true, force: true });
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
