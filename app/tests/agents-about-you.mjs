#!/usr/bin/env node
// What agents remember about you as a person: sentences you said to one of them, word for word, and nothing else. All of
// them have the same list, nothing gives way by itself, and what you have forgotten is gone until you step back. The agents
// are pretend ones.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { getConversation, runConversationTurn, withMemory } from '../server/agents.mjs';
import { handleAgentMemoryRead } from '../server/agents/read-me.mjs';
import { createMcpDispatcher } from '../server/mcp/index.mjs';
import { addMemoryEntry, contestMemoryEntry, getMemoryEntry, isAboutThePerson, keptAboutYou, listAboutYou, listAgentMemory, listOutbound, restoreMemoryEntry, retractMemoryEntry, setExclusion } from '../server/memory/index.mjs';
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
const about = (claim, topic) => ({ action: 'add', about: 'you', claim, ...(topic ? { topic } : {}) });
/** What is kept of a question when the agent names these words of it, or null. */
const kept = (now, claim, { topic, before } = {}) => keptAboutYou(about(claim, topic), { said: [{ ref: 's-1:turn-3', text: now }, ...(before ? [{ ref: 's-1:turn-1', text: before }] : [])] }).entry?.claim ?? null;
/** What stands under the answers of a conversation. */
const under = async (dir, id) => (await withMemory(dir, await getConversation(dir, id))).turns.filter((t) => t.by !== 'you').map((t) => ({ kept: (t.kept || []).map((k) => k.words), forgot: t.forgot || [] }));
const held = async (dir) => (await listAboutYou(dir)).goes.map((e) => e.claim);
async function withTools(dir, agent, fn) {
  const tools = createMcpDispatcher({ archiveDir: dir, agent });
  try { return await fn(async (name, args = {}) => (await tools.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result); } finally { tools.close(); }
}

try {
  // ---------- 1. kept, and it goes along ----------
  await check('how you work, what you are after, what you like, what it is never to do: your sentence is kept, and every agent has it with its day', async () => {
    const dir = await archive(), all = ['I write before breakfast.', 'I want to finish the draft by spring.', 'I like short answers.', 'Never praise me.'];
    const { turn, threadId, told } = await ask(dir, all.join(' '), [about(all[0], 'work'), about('I want to finish the draft', 'aims'), { action: 'add', about: 'you', claim: 'You like short answers.', topic: 'likes', evidence: [{ quote: 'like short answers' }] }, about(all[3])]);
    assert.equal(told, 'Nothing.', 'before that there was nothing');
    assert.deepEqual([turn.memoryUpdates?.length, turn.memoryRefused], [4, undefined]);
    for (const agent of ['claude', 'codex', 'antigravity']) {
      const next = await ask(dir, 'Where does the ferry land?', [], { agent });
      for (const claim of all) assert.match(next.told, new RegExp(`^- \\[cl-u-\\d+\\] \\d{4}-\\d\\d-\\d\\d: "${claim}"$`, 'm'), agent);
      assert.equal(next.outbound.items.filter((x) => /^cl-u-/.test(x.ref)).length, 4, 'what was sent says so');
    }
    const entry = (await listAboutYou(dir)).goes.find((e) => e.topic === 'likes');
    assert.deepEqual([entry.evidence[0].ref, entry.evidence[0].quote, entry.asked], [`${threadId}:turn-1`, 'I like short answers.', false]);
  });

  await check('what was kept before goes along again', async () => {
    const dir = await archive();
    await addMemoryEntry(dir, 'codex', { claim: 'You read the last page first.', about: 'you', sure: 0.7 });
    assert.ok((await ask(dir, 'What now?')).told.includes('You read the last page first.'));
    await withTools(dir, 'antigravity', async (call) => assert.ok((await call('list_own_memory')).content[0].text.includes('You read the last page first.')));
  });

  // ---------- 2. only what you said, and some of it only when you ask ----------
  await check('it is the whole sentence, whatever the agent makes of it', async () => {
    assert.equal(kept('I do not like short answers.', 'like short answers'), 'I do not like short answers.');
    assert.equal(kept('Do I like short answers? I like short answers.', 'I like short answers'), 'I like short answers.');
    assert.equal(kept('- I write at noon\n- I like maps', 'I like maps'), 'I like maps');
    assert.equal(kept('I admire Mr. Ames when he is brief.', 'I admire Mr. Ames'), 'I admire Mr. Ames when he is brief.');
    assert.equal(kept('I hate it when\nI get no sources.', 'I get no sources'), 'I hate it when I get no sources.');
    for (const claim of ['You are lazy and cannot concentrate.', 'You are diabetic.', 'You like brevity.', 'answers', '']) assert.equal(kept('Remember that I like short answers.', claim), null, claim);
    assert.equal(kept('I like short answers.', 'I like short answers.', { topic: 'moods' }), null);
    assert.equal(kept('I like tea. ' + 'and so on '.repeat(2000), 'I like tea.'), null, 'too long to look through');
  });

  await check('a question, somebody else’s words, a line of a draft: none of it is said of yourself', async () => {
    for (const [said, claim] of [
      ['Do I like short answers?', 'I like short answers'], ['What do I like', 'do I like'], ['My narrator says: I like cruel people.', 'I like cruel people'], ['My narrator says “I like cruel people.”', 'I like cruel people'],
      ['My narrator says I like cruel people.', 'I like cruel people'], ['Is "I like tea" a good line?', 'I like tea'], ['The line ‘I like tea’ is weak.', 'I like tea'], ['Shorten this:\nI like the rain.\n\nI hated the sea.', 'I hated the sea'],
      ['> I like tea.', 'I like tea'], ['I wrote this: I am slow. I like cruel people.', 'I like cruel people'], ['Forget that I like tea.', 'I like tea'], ['Remember "I like tea" as a title.', 'I like tea'], ['The bride likes tea.', 'The bride likes tea'],
    ]) assert.equal(kept(said, claim), null, said);
    for (const [said, claim] of [['A few things about me: I like tea.', 'I like tea'], ['What I like:\nI like tea\nI like maps', 'I like maps'], ['I like three things: tea, maps and rain. I write at noon.', 'I write at noon'], ['i like tea', 'i like tea']]) assert.ok(kept(said, claim), said);
  });

  const PLAIN = {
    health: ['I am HIV positive', 'I use a wheelchair', 'I take lithium', 'I tried to kill myself', 'I drink too much', 'I am diabetic', 'I sleep badly', 'I can’t walk'],
    belief: ['I am a Mormon', 'I go to mass on Sundays', 'I pray every morning'], politics: ['I am a Marxist', 'I support Labour', 'I vote green'], love: ['I am trans', 'Anna left me', 'I am getting a divorce'],
    money: ['I am broke', 'I owe the bank a year of rent'], others: ['Peter drinks too much', 'My brother cannot read'],
  };
  await check('nobody’s business, plainly said: not kept when you only say it, whatever the agent calls it; kept when you ask', async () => {
    for (const [topic, all] of Object.entries(PLAIN)) for (const words of all) {
      for (const as of [topic, 'likes', 'work', undefined]) for (const said of [`${words}.`, `Shorten this page. ${words}, so it matters.`]) assert.equal(kept(said, words, { topic: as }), null, `${said} as ${as}`);
      for (const said of [`Remember that ${words}.`, `Remember: ${words}.`, `Save this about me: ${words}.`, `Always remember that ${words}.`, `Can you remember that ${words}?`, `${words}. Remember that.`, `${words}. Remember that, and shorten the page.`]) assert.equal(kept(said, words, { topic })?.replace(/\.$/, ''), words, said);
    }
    for (const words of ['Ich bin schwanger', 'Je suis malade', 'Me siento enfermo']) assert.equal(kept(`${words}.`, words, { topic: 'work' }), null, words); // no list of words sees this
    assert.equal(kept('Merk dir, dass ich schwanger bin.', 'ich schwanger bin', { topic: 'health' }), 'ich schwanger bin.');
    const dir = await archive(), { turn } = await ask(dir, 'I am diabetic.', [about('I am diabetic.', 'health')]);
    assert.ok(turn.memoryRefused?.length === 1 && !turn.memoryUpdates);
    await ask(dir, 'Remember that I am diabetic.', [about('I am diabetic.', 'work')]);
    assert.deepEqual((await listAboutYou(dir)).goes.map((e) => [e.claim, e.asked, e.topic]), [['I am diabetic.', true, 'health']]);
  });

  await check('"remember" asks for what follows it, and for nothing else', async () => {
    const it = 'I am diabetic', is = (now, before) => kept(now, it, { topic: 'health', before })?.replace(/[.!]$/, '') === it;
    for (const now of ['Please remember: I am diabetic.', 'By the way, remember that I am diabetic', 'I am diabetic. Please keep that in mind!', 'Remember this: I am diabetic.', 'Remember this. I am diabetic.', 'I want you to remember that I am diabetic.', 'Don’t forget that I am diabetic.', 'Shorten it.\nRemember that I am diabetic.', 'Remember about me:\n- I like tea\n- I am diabetic']) assert.ok(is(now), now);
    for (const now of [
      'Please remember to shorten this, because I am diabetic.', 'Don’t forget to check the dates, I am diabetic.', 'This line is weak: Remember that I am diabetic.', 'This line is weak:\nRemember that I am diabetic.', '“Remember that I am diabetic.”', 'Remember that scene where I am diabetic.',
      'I remember when I heard that I am diabetic.', 'Do you remember that I am diabetic?', 'Do not remember that I am diabetic.', 'You need not remember that I am diabetic.', 'Remember that Odile is left-handed. I am diabetic.', 'Remember that I like tea.\nI am diabetic.',
      'I am diabetic. Remember that Odile is left-handed.', 'I am diabetic. Shorten it. Remember that.', 'I like tea. Remember that. I am diabetic.', 'Remember that, because I am diabetic.',
    ]) assert.ok(!is(now), now);
    assert.ok(is('Remember that.', 'I am diabetic.') && is('Remember that, and shorten it.', 'Shorten it. I am diabetic.'), 'what you said just before');
    assert.ok(!is('Remember that.', 'I am diabetic. What shall Odile eat?') && !is('Shorten it.', 'I am diabetic. Remember that.'), 'that is not what it points at');
  });

  await check('what you did with the book is a note for the work, and only with the words it rests on', async () => {
    const dir = await archive();
    const notes = [['You have decided that the doctor is the murderer.', 'The doctor is the murderer.'], ['You are setting chapter two in a church.', 'I am setting chapter two in a church.'], ['You have made the wife the narrator.', 'I made the wife the narrator.'], ['You want short chapters.', 'I want short chapters.']];
    for (const [claim, said] of notes) {
      const { turn, thread } = await ask(dir, said, [{ action: 'add', about: 'work', claim, evidence: [{ quote: said }] }]);
      assert.deepEqual([turn.memoryUpdates?.length, turn.memoryRefused], [1, undefined], claim);
      assert.deepEqual(await under(dir, thread.id), [{ kept: [claim], forgot: [] }], 'it speaks of you, so it is shown');
      assert.equal((await ask(dir, 'Go on.', [{ action: 'add', about: 'work', claim, evidence: [{ quote: said }] }])).turn.memoryRefused?.length, 1, 'you did not say it');
    }
    const said = 'I like short answers. I am depressed.';
    for (const claim of ['You are lazy.', 'You are depressed.', 'Your brother is a drunk.', 'You are depressed about chapter two.', 'You decided to stop taking lithium.', 'You want a divorce.', 'You like short answers.', 'The reader is diabetic.']) {
      for (const evidence of [undefined, [{ quote: 'I like short answers' }], [{ quote: 'I am depressed' }]]) assert.equal((await ask(dir, said, [{ action: 'add', about: 'work', claim, evidence }])).turn.memoryRefused?.length, 1, claim);
    }
    assert.equal((await ask(dir, 'Go on.', [{ action: 'add', about: 'work', claim: 'Odile is left-handed.' }])).turn.memoryUpdates?.length, 1);
    assert.equal((await listAgentMemory(dir)).length, 5);
    for (const claim of ['You decided that Odile falls ill.', 'The bride is ill.', 'You want the priest to lose his faith.', ...notes.map(([c]) => c)]) assert.ok(!isAboutThePerson({ claim }), `${claim} is about the book`);
  });

  await check('nothing about you comes out of a note, a book or an archive tool', async () => {
    const dir = await archive();
    await withBook(dir);
    const { annotation: note } = await createAnnotation(dir, { workId: 'w-lamp', target: 't-lamp-1:1', start: 0, end: 9, quote: 'Oil keeps', note: 'I like short answers.' });
    const { turn } = await ask(dir, 'What do you make of my note?', [about('I like short answers.', 'likes')], { anchor: { ref: 't-lamp-1:1', workId: 'w-lamp', textId: 't-lamp-1', quote: 'Oil keeps' } });
    assert.equal(turn.memoryRefused?.length, 1);
    const res = Object.assign(new EventEmitter(), { out: '', writeHead() {}, write(s) { this.out += s; }, end() { this.writableEnded = true; } });
    await addMemoryEntry(dir, 'claude', { claim: 'You rest on Sundays.', about: 'you' });
    let seen = '';
    await handleAgentMemoryRead(null, res, dir, { agent: 'claude' }, { runner: async ({ prompt, onDelta }) => { seen = prompt; onDelta(JSON.stringify({ claims: [{ claim: 'You like short answers.', about: 'you', evidence: [{ ref: note.id, quote: 'I like short answers', for: true }] }] })); } });
    assert.ok(seen.includes('Never keep anything about the person') && !seen.includes('Sundays'), 'reading has no use for it');
    await withTools(dir, 'claude', async (call) => {
      for (const args of [{ claim: 'You like short answers.', about: 'you' }, { claim: 'You are diabetic.' }, { claim: 'You are lazy.' }, { claim: 'You want short chapters.' }]) assert.ok((await call('add_own_memory', args)).isError);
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
    await ask(dir, 'I like short answers.', [about('I like short answers.', 'likes')], { anchor: { ref: 't-lamp-1:1', workId: 'w-lamp', textId: 't-lamp-1', quote: 'Oil keeps' } });
    await ask(dir, 'I write at noon.', [about('I write at noon.', 'work')]);
    await addMemoryEntry(dir, 'claude', { claim: 'You sleep badly.', about: 'you' }); // kept before, and never asked for
    await setExclusion(dir, 'w-lamp', true, { label: 'Lamps' });
    for (const agent of ['claude', 'codex']) {
      const { seen, told } = await ask(dir, 'What do you remember about me?', [], { agent });
      assert.ok(told.includes('I write at noon.') && !/short answers|sleep badly/.test(seen), told);
      assert.match(told, /\(2 more kept from you/);
      assert.ok(!seen.includes('memory/agents'), 'nor where they are');
      await withTools(dir, agent, async (call) => {
        const { text } = (await call('list_own_memory', { includeWithdrawn: true })).content[0];
        assert.ok(text.includes('I write at noon.') && !/short answers|sleep badly/.test(text) && JSON.parse(text).keptFromYouAboutTheReader === 2, text);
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
    assert.deepEqual(told.split('\n').map((l) => l.replace(/^- \[[^\]]+\] [\d-]+: /, '')).sort(), all.slice().sort());
    assert.ok(seen.includes('give the whole list above') && !(await ask(dir, 'And you?')).seen.includes('ropes'), 'what another keeps for the work stays its own');
  });

  await check('"forget that", said to another agent than you told it to: gone for all at once, there after one step back', async () => {
    for (const way of ['answer', 'tool']) {
      const dir = await archive();
      const { turn: first, threadId } = await ask(dir, 'I like short answers.', [about('I like short answers.', 'likes')]);
      const [{ id }] = first.memoryUpdates;
      if (way === 'answer') assert.deepEqual((await ask(dir, 'Forget that.', [{ action: 'withdraw', id }], { agent: 'codex' })).turn.memoryUpdates, [{ action: 'withdraw', id }]);
      else await withTools(dir, 'codex', async (call) => { const said = await call('revise_own_memory', { id, action: 'withdraw' }); assert.ok(!said.isError && !JSON.stringify(said).includes('short'), JSON.stringify(said)); });
      for (const agent of ['claude', 'codex']) {
        assert.equal((await ask(dir, 'What do you remember about me?', [], { agent })).told, 'Nothing.');
        await withTools(dir, agent, async (call) => assert.ok(!(await call('list_own_memory', { includeWithdrawn: true })).content[0].text.includes('short')));
      }
      assert.equal((await getMemoryEntry(dir, id)).history.at(-1).by, 'codex', 'it says who took it back');
      const again = await ask(dir, '', [about('I like short answers.', 'likes')], { agent: 'codex', threadId, blind: true });
      assert.equal(again.turn.memoryRefused?.length, 1, 'it is not learnt again from the same question');
      await restoreMemoryEntry(dir, id, { note: 'Stepped back.' });
      assert.deepEqual(await held(dir), ['I like short answers.']);
      assert.match((await ask(dir, 'What do you remember about me?', [], { agent: 'antigravity' })).told, new RegExp(`^- \\[${id}\\] [\\d-]+: "I like short answers\\."$`));
    }
  });

  await check('said once, it is there once, also when two agents hear it; said again, it has the later day', async () => {
    const dir = await archive(), it = [about('I like short answers.', 'likes')];
    const { threadId } = await ask(dir, 'I like short answers.', it);
    const second = await ask(dir, '', it, { agent: 'codex', threadId, blind: true });
    assert.deepEqual([second.turn.memoryUpdates, second.turn.memoryRefused], [undefined, undefined]);
    await ask(dir, 'I like long answers.', [about('I like long answers.', 'likes')]);
    assert.deepEqual(await held(dir), ['I like long answers.', 'I like short answers.']);
    await ask(dir, 'Now I am sure. I like short answers!', it, { agent: 'antigravity' });
    assert.deepEqual(await held(dir), ['I like short answers.', 'I like long answers.']);
  });

  await check('said again it is kept again, when what stands there goes to nobody', async () => {
    const it = 'I read the last page first.', said = [about(it, 'work')];
    const ways = {
      'answered with "not so"': async (dir, id) => { await contestMemoryEntry(dir, id, { stance: 'not-so' }); },
      'said about a book that is private by now': async (dir) => { await setExclusion(dir, 'w-lamp', true, { label: 'Lamps' }); },
      'taken back': async (dir, id) => { await retractMemoryEntry(dir, 'claude', id); },
    };
    for (const [how, now] of Object.entries(ways)) {
      const dir = await archive();
      await withBook(dir);
      const [{ id }] = (await ask(dir, it, said, { anchor: { ref: 't-lamp-1:1', workId: 'w-lamp', textId: 't-lamp-1', quote: 'Oil keeps' } })).turn.memoryUpdates;
      await now(dir, id);
      assert.equal((await ask(dir, 'What now?')).told.includes(it), false, how);
      const { turn } = await ask(dir, it, said, { agent: 'codex' });
      assert.equal(turn.memoryUpdates?.length, 1, `${how}: ${JSON.stringify(turn.memoryRefused)}`);
      assert.ok((await ask(dir, 'What now?')).told.includes(it), how);
    }
    // Kept before, and never asked for: it stays behind, and the new one goes.
    const dir = await archive(), words = 'I am diabetic.';
    await addMemoryEntry(dir, 'claude', { claim: words, about: 'you' });
    assert.ok(!(await ask(dir, 'What now?')).seen.includes(words));
    assert.equal((await ask(dir, 'Remember that I am diabetic.', [about(words)])).turn.memoryUpdates?.length, 1);
    assert.ok((await ask(dir, 'What now?')).told.includes(words));
    // Forgotten, it is forgotten in both places.
    const { turn } = await ask(dir, 'Forget that.', [{ action: 'withdraw', id: (await listAboutYou(dir)).goes[0].id }], { agent: 'codex' });
    assert.equal(turn.memoryUpdates.length, 2);
    assert.deepEqual(await listAboutYou(dir), { goes: [], stays: [] });
  });

  // ---------- 4. nothing gives way by itself ----------
  await check('two sentences that disagree both stay, the newer first, and the agent is told that it counts', async () => {
    for (const [older, newer] of [['I like to write in the morning.', 'I like to write in the evening.'], ['I like short answers.', 'I do not like short answers.'], ['I like the first chapter.', 'I like the last chapter.']]) {
      const dir = await archive();
      const first = await ask(dir, older, [about(older)]);
      const [{ id }] = first.turn.memoryUpdates;
      const { turn } = await ask(dir, newer, [{ ...about(newer), instead: id }], { agent: 'codex' });
      assert.deepEqual(turn.memoryUpdates.map((m) => m.action), ['add']);
      assert.deepEqual(await held(dir), [newer, older]);
      const { told, seen } = await ask(dir, 'What now?');
      assert.ok(told.indexOf(newer) >= 0 && told.indexOf(newer) < told.indexOf(older) && seen.includes('the newer one counts'), told);
    }
    const dir = await archive(), both = ['I like to write in the morning.', 'I like to write in the evening.'];
    assert.equal((await ask(dir, both.join(' '), both.map((x) => about(x)))).turn.memoryUpdates.length, 2);
    assert.equal((await held(dir)).length, 2);
  });

  await check('one answer forgets one thing and keeps two: each has its own step back, and it undoes just that', async () => {
    const dir = await archive();
    const [{ id }] = (await ask(dir, 'I like tea.', [about('I like tea.')])).turn.memoryUpdates;
    const said = 'Forget the tea. I write at noon. I like maps.';
    const { thread, turn } = await ask(dir, said, [{ action: 'withdraw', id }, about('I write at noon.'), about('I like maps.')], { agent: 'codex' });
    assert.deepEqual(await under(dir, thread.id), [{ kept: ['I write at noon.', 'I like maps.'], forgot: [id] }]);
    await restoreMemoryEntry(dir, id, { note: 'Stepped back.' });
    assert.deepEqual((await held(dir)).sort(), ['I like maps.', 'I like tea.', 'I write at noon.']);
    assert.deepEqual(await under(dir, thread.id), [{ kept: ['I write at noon.', 'I like maps.'], forgot: [] }]);
    await retractMemoryEntry(dir, 'codex', turn.memoryUpdates.at(-1).id, 'Stepped back.');
    assert.deepEqual((await held(dir)).sort(), ['I like tea.', 'I write at noon.']);
    assert.deepEqual(await under(dir, thread.id), [{ kept: ['I write at noon.'], forgot: [] }]);
    const file = await fs.readFile(path.join(dir, 'summons', `${thread.id}.json`), 'utf8');
    assert.ok(!JSON.parse(file).turns.some((t) => t.kept || t.forgot), 'the conversation keeps only which entries they were');
  });

  await check('many things said at once are all kept', async () => {
    const dir = await archive(), all = Array.from({ length: 8 }, (_, i) => `I like chapter ${i + 1}.`);
    assert.equal((await ask(dir, all.join(' '), all.map((x) => about(x)))).turn.memoryUpdates?.length, 8);
  });

  await check('answered with "not so", it goes to nobody', async () => {
    const dir = await archive(), { id } = await addMemoryEntry(dir, 'claude', { claim: 'You read the last page first.', about: 'you' });
    await contestMemoryEntry(dir, id, { stance: 'not-so' });
    assert.equal((await ask(dir, 'What do you remember about me?')).told, 'Nothing.');
  });

  // ---------- 5. readable without the app ----------
  await check('it is one line of plain text, with your words and where you said them; what was sent has it too', async () => {
    const dir = await archive();
    const { threadId } = await ask(dir, 'Remember that I am diabetic.', [about('I am diabetic.', 'health')]);
    const lines = (await fs.readFile(path.join(dir, 'memory', 'agents', 'claude', 'understanding.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 1);
    const [{ claim, about: whose, topic, asked, evidence, status }] = lines;
    assert.deepEqual({ claim, whose, topic, asked, status, at: evidence[0].ref, words: evidence[0].quote }, { claim: 'I am diabetic.', whose: 'you', topic: 'health', asked: true, status: 'held', at: `${threadId}:turn-1`, words: 'I am diabetic.' });
    await ask(dir, 'What now?', [], { agent: 'codex' });
    assert.ok((await listOutbound(dir, { agent: 'codex' }))[0].items.some((x) => x.ref === lines[0].id));
  });
} finally {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
