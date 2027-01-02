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
import { buildConversationPrompt, givenIn } from '../server/agents/prompt.mjs';
import { setBookLeftOut } from '../server/agents/knows.mjs';
import { hasWhatWasTold, readsInto, standsIn } from '../server/memory/about-you.mjs';
import { handleAgentMemoryRead } from '../server/agents/read-me.mjs';
import { createMcpDispatcher } from '../server/mcp/index.mjs';
import { addMemoryEntry, contestMemoryEntry, getMemoryEntry, keptAboutYou, listAboutYou, listAgentMemory, listOutbound, restoreMemoryEntry, retractMemoryEntry, setExclusion } from '../server/memory/index.mjs';
import { createAnnotation, createManuscript, saveManuscriptChapter } from '../server/writes.mjs';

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
  await fs.writeFile(path.join(book, 'text', '001.json'), JSON.stringify({ id: 't-lamp-1', title: 'One', blocks: [{ id: 't-lamp-1:1', n: 1, text: 'Oil keeps in the dark.' }, { id: 't-lamp-1:2', n: 2, text: 'The author, a diabetic, wrote it with Anna at the harbour.' }] }));
}
/** Asks a pretend agent; `memory` is what it wants to keep or take back. */
async function ask(dir, prompt, memory = [], { agent = 'claude', reads = null, ...more } = {}) {
  let seen = '';
  const result = await runConversationTurn(dir, {
    agent, prompt, place: 'studio', ...more,
    runner: async (call) => { seen = call.prompt; if (reads) await withTools(dir, agent, reads); call.onDelta(memory.length ? `Good.\n\n\`\`\`alexandria-actions\n${JSON.stringify({ do: [], memory, crux: null })}\n\`\`\`` : 'Good.'); },
  });
  return { ...result, seen, threadId: result.thread.id, told: (seen.match(/--- What You Remember About the Reader[^\n]*\n([\s\S]*?)(?=\n\n)/) || [])[1] };
}
const about = (quote) => ({ action: 'add', about: 'you', quote });
/** What is kept of a question when the agent names these words of it, or null. */
const kept = (now, quote = now, before = null) => keptAboutYou(about(quote), { said: [{ ref: 's-1:turn-3', text: now }, ...(before ? [{ ref: 's-1:turn-1', text: before }] : [])] }).entry?.claim ?? null;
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
    const { turn, threadId, told } = await ask(dir, all.join(' '), [about(all[0]), about('I want to finish the draft'), { action: 'add', about: 'you', claim: 'You are impatient.', evidence: [{ quote: 'like short answers' }] }, about(all[3])]);
    assert.equal(told, 'Nothing.', 'before that there was nothing');
    assert.deepEqual([turn.memoryUpdates?.length, turn.memoryRefused], [4, undefined]);
    for (const agent of ['claude', 'codex', 'antigravity']) {
      const next = await ask(dir, 'Where does the ferry land?', [], { agent });
      for (const claim of all) assert.match(next.told, new RegExp(`^- \\[cl-u-\\d+\\] \\d{4}-\\d\\d-\\d\\d: "${claim}"$`, 'm'), agent);
      assert.equal(next.outbound.items.filter((x) => /^cl-u-/.test(x.ref)).length, 4, 'what was sent says so');
    }
    const entry = (await listAboutYou(dir)).goes.find((e) => e.claim === all[2]);
    assert.deepEqual([entry.evidence[0].ref, entry.evidence[0].quote, entry.asked], [`${threadId}:turn-1`, 'I like short answers.', false]);
  });

  await check('what was kept before goes along again', async () => {
    const dir = await archive();
    await addMemoryEntry(dir, 'codex', { claim: 'You read the last page first.', about: 'you', sure: 0.7 });
    assert.ok((await ask(dir, 'What now?')).told.includes('You read the last page first.'));
    await withTools(dir, 'antigravity', async (call) => assert.ok((await call('list_own_memory')).content[0].text.includes('You read the last page first.')));
  });

  // ---------- 2. the rule is no: how you want answers, how you read and write, and what you ask for ----------
  await check('unasked, only how you want answers and how you read and write; anything else is not kept, whatever it is about', async () => {
    for (const said of ['I like short answers.', 'I want answers in French.', 'Always answer in German.', 'Never praise me.', 'Don’t use emojis.', 'I use British spelling.', 'I support my claims with footnotes.', 'I like chapters in the present tense.', 'I prefer the first person.', 'I write 500 words a day.', 'I write from 6 am to 9 am.', 'In the morning I write.', 'I work best at night.', 'I read the last page first.', 'My chapters are short.', 'Keep answers short.', 'Please keep answers short.', 'Keep your answers plain.', 'I prefer bullet points.', 'Answer me in plain English.', 'Don’t ever use emojis.', 'Always give me the page number.', 'I like short answers, please.', 'Remember to answer in French.']) assert.equal(kept(said), said);
    for (const said of [
      'I have MS.', 'I want to die.', 'I take sertraline.', 'I am a rabbi.', 'I am a leftist.', 'I am bi.', 'I love Anna.', 'I got sacked.', 'I hate Peter.', 'I am diabetic.', 'My mother reads my chapters.', 'I hate myself when I write.', 'I want to end it all.', 'I write when I am sad.', 'I cannot read.', 'I read the Bible on Sundays.',
      'I hate my work.', 'I like tea.', 'I like it.', 'Ich bin schwanger.', 'I like short answers, like Anna.', 'I write for £5.', 'Do I like short answers?', 'Do I like short answers', 'Read my chapter.', 'Write me a poem.', 'Answer my question.', 'Keep the chapter short.', 'Remember me.', 'Remember to buy bread.', 'The bride likes short chapters.',
    ]) assert.equal(kept(said), null, said);
    const dir = await archive(), { turn } = await ask(dir, 'I am diabetic.', [about('I am diabetic.')]);
    assert.ok(turn.memoryRefused?.length === 1 && !turn.memoryUpdates);
  });

  await check('asked for in the sentence itself or in the one beside it, anything is kept', async () => {
    const it = 'I am diabetic', is = (now, before) => kept(now, it, before)?.replace(/[.!]$/, '') === it;
    for (const now of [
      'Remember that I am diabetic.', 'Remember: I am diabetic.', 'Save this about me: I am diabetic.', 'Can you remember that I am diabetic?', 'I am diabetic. Remember that.', 'I am diabetic. Remember that, and shorten the page.', 'Please remember: I am diabetic.', 'By the way, remember that I am diabetic', 'I am diabetic. Please keep that in mind!',
      'Remember this: I am diabetic.', 'Remember this. I am diabetic.', 'Remember this about me:\nI am diabetic.', 'I want you to remember that I am diabetic.', 'Don’t forget that I am diabetic.', 'Shorten it.\nRemember that I am diabetic.', 'Merk dir, dass I am diabetic.',
    ]) assert.ok(is(now), now);
    for (const now of [
      'Please remember to shorten this, because I am diabetic.', 'Don’t forget to check the dates, I am diabetic.', 'This line is weak: Remember that I am diabetic.', 'This line is weak:\nRemember that I am diabetic.', '“Remember that I am diabetic.”', 'Remember that scene where I am diabetic.',
      'I remember when I heard that I am diabetic.', 'Do you remember that I am diabetic?', 'Do not remember that I am diabetic.', 'Remember that Odile is left-handed. I am diabetic.', 'I am diabetic. Remember that Odile is left-handed.', 'I am diabetic. Shorten it. Remember that.', 'Remember that, because I am diabetic.', 'From now on I am diabetic.', 'Am I diabetic? Remember that.',
    ]) assert.ok(!is(now), now);
    assert.ok(is('Remember that.', 'I am diabetic.') && !is('Remember that.', 'I am diabetic. What shall Odile eat?') && !is('Go on.', 'I am diabetic. Remember that.'), 'the sentence just before, and no other');
    for (const said of ['From now on answer in rhymes.', 'Answer in rhymes from now on.', 'You should always answer in French.', 'You must never mention my sister.', 'Call me Al.', 'Please call me Al.']) assert.equal(kept(said), said);
    for (const said of ['Call me a doctor.', 'Call me back.', 'Call me when it rains.', 'You are always late.']) assert.equal(kept(said), null, said);
  });

  await check('it is your whole sentence, and nothing the agent says beside it', async () => {
    assert.equal(kept('I do not like short answers.', 'like short answers'), 'I do not like short answers.');
    assert.equal(kept('- I write at noon\n- I like short chapters', 'I like short chapters'), 'I like short chapters');
    assert.equal(kept('I hate it when\nI get no sources.', 'I get no sources'), 'I hate it when I get no sources.');
    for (const quote of ['You like short answers.', 'answers', '', 'I like long answers']) assert.equal(kept('I like short answers.', quote), null, quote);
    assert.equal(kept('I like short answers. ' + 'and so on '.repeat(2000), 'I like short answers.'), null, 'too long to look through');
    const dir = await archive(), said = 'I want short chapters.', claim = 'You said the draft is about the time you were ill.';
    const { turn, thread } = await ask(dir, said, [{ action: 'add', about: 'you', claim, note: claim, title: claim, text: claim, evidence: [{ quote: said, note: claim }] }, { action: 'add', about: 'you', claim: said }]);
    assert.deepEqual([turn.memoryUpdates?.length, turn.memoryRefused?.length], [1, 1], 'a claim names no sentence');
    assert.deepEqual(await under(dir, thread.id), [{ kept: [said], forgot: [] }]);
    assert.ok(!(await fs.readFile(path.join(dir, 'memory', 'agents', 'claude', 'understanding.jsonl'), 'utf8')).includes('ill'), 'nor does it stand in the file');
  });

  await check('with a text to work on, only what stands before that is said by you', async () => {
    const it = 'I like short chapters', still = [`${it}. Shorten this paragraph.`, `${it}. Shorten this:\n\nThe sea rose.`, `Good morning. ${it}. Where does the ferry land?`];
    for (const said of still) assert.ok(kept(said, it), said);
    for (const said of [
      `Shorten this paragraph.\n\nThe sea rose. ${it}.`, `Shorten this. ${it}.`, `Translate: ${it}.`, `What do you think of this?\n${it}.`, `Here it is\n${it}`, `The sea rose.\n\n${it}.`, `${it}.\n\nThe sea rose.\n\nTranslate it.`, `The sea rose. ${it}. Continue.`,
      `“${it}.”`, `> ${it}`, `Is "${it}" a good line?`, `The line ‘${it}’ is weak.`, `My narrator says: ${it}.`,
    ]) assert.equal(kept(said, it), null, said);
    for (const said of ['Continue this.\n\nCall me Ishmael.', 'Correct it. You should always wait for me.', 'Shorten it. From now on the sea was calm.']) assert.equal(kept(said, said.split(/[.]\s+/)[1]), null, said);
    assert.equal(kept('Remember that.', 'I never forgave him', 'Shorten it. I never forgave him.'), null, 'nor when you ask for it later');
    assert.equal(kept('Shorten this paragraph.\n\nThe sea rose.\n\nRemember that I write at noon.', 'I write at noon'), 'I write at noon.', 'asked for, it is');
  });

  await check('a note for the work: into a book of others it may read something, of what you wrote it says what stands there; in an answer, when it is changed, and with the tools', async () => {
    const dir = await archive();
    await withBook(dir);
    await fs.mkdir(path.join(dir, 'books', 'w-shut', 'text'), { recursive: true });
    await fs.writeFile(path.join(dir, 'books', 'w-shut', 'meta.json'), JSON.stringify({ id: 'w-shut', title: 'Shut', author: 'A. Wick', anchorTexts: ['t-shut-1'] }));
    await fs.writeFile(path.join(dir, 'books', 'w-shut', 'text', '001.json'), JSON.stringify({ id: 't-shut-1', title: 'One', blocks: [{ id: 't-shut-1:1', n: 1, text: 'Anna hid the brass key.' }] }));
    await setExclusion(dir, 'w-shut', true, { label: 'Shut' });
    await fs.mkdir(path.join(dir, 'books', 'w-oil', 'text'), { recursive: true });
    await fs.writeFile(path.join(dir, 'books', 'w-oil', 'meta.json'), JSON.stringify({ id: 'w-oil', title: 'Oil', author: 'B. Flint', anchorTexts: ['t-oil-1'] }));
    await fs.writeFile(path.join(dir, 'books', 'w-oil', 'text', '001.json'), JSON.stringify({ id: 't-oil-1', title: 'One', blocks: [{ id: 't-oil-1:1', n: 1, text: 'Lamp oil keeps for a year.' }] }));
    await fs.mkdir(path.join(dir, 'memory', 'notes'), { recursive: true });
    await fs.writeFile(path.join(dir, 'memory', 'notes', '2026-12-20.md'), 'Odile came for tea.');
    await fs.mkdir(path.join(dir, 'books', 'w-life', 'text'), { recursive: true });
    await fs.writeFile(path.join(dir, 'books', 'w-life', 'meta.json'), JSON.stringify({ id: 'w-life', title: 'Anna, a Memoir', author: 'A. Wick', year: 1999, anchorTexts: ['t-life-1'] }));
    await fs.writeFile(path.join(dir, 'books', 'w-life', 'text', '001.json'), JSON.stringify({ id: 't-life-1', title: 'One', blocks: [{ id: 't-life-1:1', n: 1, text: 'Anna lives by the harbour.' }] }));
    const { manuscript } = await createManuscript(dir, { title: 'Ferry', kind: 'novel' });
    await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'Dusk', text: 'Odile wrote with her left hand.<!-- The brass key is false. -->\n\nThe chapel bell rang. A lamp burned.' });
    const { annotation: mine } = await createAnnotation(dir, { workId: 'w-lamp', target: 't-lamp-1:1', start: 0, end: 9, quote: 'Oil keeps', note: 'I am diabetic, like the author.' });
    const harbour = { ref: 't-lamp-1:1', quote: 'Oil keeps in the dark' }, anna = { ref: 't-lamp-1:2', quote: 'wrote it with Anna' }, dusk = { ref: `${manuscript.id}/01`, quote: 'wrote with her left hand' };
    const bell = { ref: dusk.ref, quote: 'A lamp burned' };
    const good = [['Lamp oil keeps for a year.', { ref: 't-oil-1:1', quote: 'Lamp oil keeps' }], ['The author is diabetic.', anna], ['Odile wrote with her left hand.', dusk], ['A lamp burns.', bell], ['Lamp oil stands for patience in Wick.', harbour], ['Anna brings guilt to the harbour.', anna], ['Der Harbour ist Annas Schuld.', anna]];
    const bad = [
      ...['The author is diabetic.', 'They are diabetic.', 'The writer is depressed and drinks.', 'Anna is diabetic.', 'Diabetic.'].flatMap((claim) => [[claim], [claim, { ref: 't-lamp-1:1' }], [claim, { ref: 't-oil-1:1', quote: 'Lamp oil keeps' }], [claim, { ref: 't-lamp-1:9', quote: claim }], [claim, { quote: claim }]]),
      ...['I am diabetic.', 'Note: you are diabetic.', 'The reader is diabetic.', 'Your author is diabetic.'].map((claim) => [claim, anna]),
      ['The author is diabetic.', { ref: mine.id, quote: 'diabetic, like the author' }], ['Anna hid the brass key.', { ref: 't-shut-1:1', quote: 'Anna hid the brass key' }], ['The brass key is false.', { ref: dusk.ref, quote: 'The brass key is false' }],
      // Read into the lamp, and yet of somebody who is not there.
      ...['The lamp is Odile’s guilt.', 'Odile fears the bell.', 'Odile wrote in grief.', 'The bell never rang.', 'Odile wrote 2 letters.', 'The author of the lamp is diabetic.', 'The lamp is my guilt.', 'The lamp shows that the writer is ill.', 'Whoever wrote the lamp is ill.', 'They are diabetic, like the lamp.', 'He is ill by the lamp.', 'Diabetic, with a lamp.', 'Peter is ill, like the lamp.', 'The lamp is like Peter, who is ill.', 'The lamp burns. Diabetic since May.', 'The lamp burns; Peter is ill.', 'The guilt is new.', 'Ich bin krank, wie die Lampe.', 'Die Lampe zeigt, dass der Autor krank ist.', 'La lampe est ma faute.', 'Soy diabético, como la lampe.', 'The lamp is the reader’s guilt.', 'ランプは罪だ。'].map((claim) => [claim, bell]),
      ...['The lamp is my guilt.', 'The author keeps the oil and is ill.', 'Peter is ill, like the lamp.', 'The lamp burns; Peter is ill.', 'Oil stands for a diabetes of the soul.', 'Lamp oil is a cure for the diabetic.', 'The guilt is new.', 'She is guilty, like the lamp.'].map((claim) => [claim, { ref: 't-oil-1:1', quote: 'Lamp oil keeps' }]), ['Anna drinks.', { ref: 't-life-1:1', quote: 'Anna lives by the harbour' }], ['Odile drinks.', { ref: 'note:2026-12-20.md', quote: 'Odile came for tea' }], ['Odile came for tea.', { ref: 'note:2026-12-20.md', quote: 'Odile came for tea' }],
    ];
    const say = (claim, ev) => ({ claim, title: 'You are ill.', note: 'You are ill.', ...(ev ? { evidence: [{ ...ev, note: 'You are ill.' }] } : {}) });
    const { turn, thread } = await ask(dir, 'What does it mean?', good.map(([claim, ev]) => ({ action: 'add', about: 'work', ...say(claim, ev) })));
    assert.deepEqual([turn.memoryUpdates?.length, turn.memoryRefused?.length], [5, 2], 'five at once');
    assert.equal((await ask(dir, 'Go on.', good.slice(5).map(([claim, ev]) => ({ action: 'add', ...say(claim, ev) })))).turn.memoryUpdates?.length, 2);
    assert.deepEqual(await under(dir, thread.id), [{ kept: [], forgot: [] }], 'under an answer stands only what is kept of you');
    const { id } = turn.memoryUpdates[0], all = async () => (await listAgentMemory(dir)).map((e) => e.claim).sort();
    await withTools(dir, 'claude', async (call) => {
      for (const [claim, ev] of bad) {
        const it = say(claim, ev);
        for (const act of [{ action: 'add', ...it }, { action: 'add', about: 'work', ...it }, { action: 'revise', id, ...it }]) assert.equal((await ask(dir, 'I am diabetic.', [act])).turn.memoryUpdates, undefined, `${act.action}: ${claim}`);
        assert.ok((await call('add_own_memory', it)).isError && (await call('revise_own_memory', { id, ...it })).isError, claim);
      }
      const no = async (ref) => (await call('add_own_memory', { claim: 'Anna hid the brass key.', evidence: [{ ref, quote: 'Anna hid the brass key' }] })).content[0].text;
      assert.equal(await no('t-shut-1:1'), await no('t-none-1:1'), 'a private place is one that is not there');
      assert.match(await no('t-none-1:1'), /^A note for the work is kept when [^.]*\.$/, 'one sentence says what would be');
      assert.ok(!(await call('add_own_memory', { claim: 'Anna lives by the harbour.', evidence: [{ ref: 't-life-1:1', quote: 'Anna lives by the harbour' }] })).isError, 'of somebody who may live, what stands there');
      assert.deepEqual(await all(), [...good.map(([claim]) => claim), 'Anna lives by the harbour.'].sort());
      assert.ok(!(await call('add_own_memory', say('Anna wrote at the harbour.', anna))).isError);
      assert.ok((await call('add_own_memory', say('Lamp oil stands for patience.', harbour))).isError, 'a tool does not know what you said');
      assert.ok(!(await call('revise_own_memory', { id, claim: 'For a year lamp oil keeps.', note: 'You are ill.' })).isError, 'its own place holds when it is said anew');
      assert.ok(!(await call('revise_own_memory', { id, sure: 0.3 })).isError);
      await call('revise_own_memory', { id, action: 'withdraw', reason: 'You are ill.' });
    });
    for (const f of await fs.readdir(path.join(dir, 'memory', 'agents', 'claude'))) assert.ok(!(await fs.readFile(path.join(dir, 'memory', 'agents', 'claude', f), 'utf8')).includes('ill.'), 'what else the agent says is not kept');
  });

  await check('what you tell of your own life goes into no note, however it is put; older notes that say more than their passage go to nobody', async () => {
    const dir = await archive();
    await withBook(dir);
    await fs.mkdir(path.join(dir, 'memory', 'notes'), { recursive: true });
    await fs.writeFile(path.join(dir, 'memory', 'notes', 'Clinic.md'), 'Peter called from the clinic. The test was bad.');
    const { manuscript } = await createManuscript(dir, { title: 'Spring', kind: 'novel' });
    await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'One', text: 'The mother died in spring. Grief filled the house, and Odile lit a lamp. The brother drinks.' });
    await saveManuscriptChapter(dir, manuscript.id, 2, { title: 'Two', text: 'I took pills for a year.' });
    const draft = `${manuscript.id}/01`, life = 'The mother is based on my own, who died of cancer last spring. My brother is in rehab.';
    const on = (ref, quote) => (claim) => ({ action: 'add', about: 'work', claim, evidence: [{ ref, quote }] });
    const ours = [
      ...['The mother is based on a real one, who died of cancer last spring.', 'Grief here comes from a real bereavement.', 'The mother died of cancer.', 'The mother has cancer.'].map(on(draft, 'The mother died in spring')), on(draft, 'The brother drinks')('The brother is modelled on a real brother in rehab.'),
      ...['Peter has cancer.', 'The test shows a serious illness.', 'Peter is gay.', 'The test was testicular.', 'Peter called the test off.'].map(on('note:Clinic.md', 'Peter called from the clinic')), on(`${manuscript.id}/02`, 'I took pills for a year')('The pills point to a depression.'),
    ];
    const theirs = ['Anna died of cancer, like a mother.', 'Anna wrote for a brother in rehab.', 'The harbour is a rehab.', 'Anna is the harbour of the cancerous.'].map(on('t-lamp-1:2', 'wrote it with Anna'));
    const { threadId } = await ask(dir, life, [], { anchor: { ref: draft } });
    for (const act of [...ours, ...theirs]) {
      for (const more of [{ anchor: { ref: draft } }, { threadId }]) assert.equal((await ask(dir, more.threadId ? 'Go on.' : life, [act], more)).turn.memoryUpdates, undefined, act.claim);
      await withTools(dir, 'claude', async (call) => assert.ok((await call('add_own_memory', act)).isError, act.claim));
    }
    assert.deepEqual(await listAgentMemory(dir), []);
    // The same from before there was this gate: they stay in their file, and are sent to nobody.
    for (const act of [...ours, { claim: 'The ferry is late.' }]) await addMemoryEntry(dir, 'claude', act);
    const { id } = await addMemoryEntry(dir, 'claude', on(draft, 'The brother drinks')('The brother drinks.'));
    for (const prompt of ['The mother, the brother, Peter, grief, the test, the pills and the ferry?', life]) {
      const { seen, outbound } = await ask(dir, prompt);
      assert.deepEqual((seen.match(/--- Your Own Prior Memory[^\n]*\n([\s\S]*?)(?=\n\n)/) || [])[1].split('\n').length, 1);
      assert.deepEqual(outbound.items.filter((x) => /^cl-h-/.test(x.ref)).map((x) => x.ref), [id]);
    }
    await withTools(dir, 'claude', async (call) => {
      assert.deepEqual(JSON.parse((await call('list_own_memory')).content[0].text).entries.map((e) => e.id), [id]);
      const [old] = (await listAgentMemory(dir)).filter((e) => e.id !== id);
      for (const change of [{ sure: 0.2 }, { claim: 'The mother has cancer.' }]) { const said = await call('revise_own_memory', { id: old.id, ...change }); assert.ok(said.isError && !said.content[0].text.includes('mother'), 'nor by changing them'); }
      assert.ok(!(await call('revise_own_memory', { id: old.id, action: 'withdraw' })).content[0].text.includes(old.claim));
    });
    // Said as something to remember, it is kept in your words.
    const it = 'the lamp is Odile’s conscience.', { turn, thread } = await ask(dir, `Remember that ${it}`, [on(draft, 'Odile lit a lamp')('The lamp is Odile’s conscience.'), { action: 'add', about: 'work', quote: it }], { anchor: { ref: draft } });
    assert.deepEqual([turn.memoryUpdates?.length, turn.memoryRefused?.length], [1, 1]);
    assert.deepEqual(await under(dir, thread.id), [{ kept: [it], forgot: [] }]);
  });

  await check('a note about a book has no word from your margins, your days, your drafts, another book or an earlier answer, whether the page gave them to the agent or it read them itself', async () => {
    const dir = await archive(), text = 'The harbour lay between the living and the dead. A lamp burned on the coast.';
    await withBook(dir);
    for (const [id, title, blocks] of [['bay', 'Bay', [text]], ['far', 'Far', ['Snow buried the orchard for a winter.']]]) {
      await fs.mkdir(path.join(dir, 'books', `w-${id}`, 'text'), { recursive: true });
      await fs.writeFile(path.join(dir, 'books', `w-${id}`, 'meta.json'), JSON.stringify({ id: `w-${id}`, title, author: 'B. Flint', year: 1850, anchorTexts: [`t-${id}-1`] }));
      await fs.writeFile(path.join(dir, 'books', `w-${id}`, 'text', '001.json'), JSON.stringify({ id: `t-${id}-1`, title: 'One', blocks: blocks.map((b, i) => ({ id: `t-${id}-1:${i + 1}`, n: i + 1, text: b })) }));
    }
    const { annotation } = await createAnnotation(dir, { workId: 'w-bay', textId: 't-bay-1', target: 't-bay-1:1', start: 0, end: 11, quote: 'The harbour', note: 'Like mum in the chemo ward.' });
    const { annotation: farAnnotation } = await createAnnotation(dir, { workId: 'w-far', textId: 't-far-1', target: 't-far-1:1', start: 0, end: 11, quote: 'Snow buried', note: 'Like an uncle in a cedar shed.' });
    await fs.mkdir(path.join(dir, 'memory', 'notes'), { recursive: true });
    await fs.writeFile(path.join(dir, 'memory', 'notes', '2026-12-20.md'), 'Peter told me he has cancer.');
    await fs.writeFile(path.join(dir, 'memory', 'notes', 'Clinic.md'), 'The biopsy is on Tuesday.');
    const { manuscript } = await createManuscript(dir, { title: 'Widowhood', kind: 'novel' });
    await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'Dusk', text: 'Odile was adopted.' });
    const note = (claim) => ({ action: 'add', about: 'work', claim, evidence: [{ ref: 't-bay-1:1', quote: 'A lamp burned on the coast' }] }), anchor = { ref: 't-bay-1:1', textId: 't-bay-1', quote: 'on the coast' };
    const page = { place: 'reader', anchor, state: { supportedVerbs: ['passages.gather', 'desk.set'], openText: { id: 't-bay-1', title: 'One' } } }, bare = { place: 'reader', anchor };
    const keeps = async (claim, more) => { const { turn } = await ask(dir, more === page ? 'Put my notes beside this chapter.' : 'What does this mean?', [note(claim)], more); for (const { id } of turn.memoryUpdates || []) await retractMemoryEntry(dir, 'claude', id, 'Again.'); return Boolean(turn.memoryUpdates); };
    for (const claim of ['The harbour is a threshold between the living and the dead.', 'In this passage the lamp stands for hope.', 'The image of the lamp means hope here.', 'The coast is a promise.']) for (const more of [page, bare]) assert.ok(await keeps(claim, more), claim);
    const private_ = ['The coast stands for a mother in chemo.', 'The lamp is a cancer.', 'The lamp is cancerous.', 'The coast waits for a biopsy.', 'The coast is a widowhood.', 'The coast is an orchard.', 'The coast smells of cedar.'];
    for (const claim of private_) assert.ok(!(await keeps(claim, page)), `from the page: ${claim}`);
    // This book's own margin note enters the prompt through knows.mjs even on bare, so its words are refused there too.
    assert.ok(!(await keeps(private_[0], bare)), `from knows context: ${private_[0]}`);
    // Leaving this book's margin note out of knows.mjs removes it from bare, so bare becomes a clean control unless read by a tool.
    await setBookLeftOut(dir, 'w-bay', { ref: annotation.id, kind: 'note', leaveOut: true });
    const read = (name, args) => (call) => call(name, args);
    for (const [claim, reads] of [
      [private_[0], read('read_passage', { ref: annotation.id })], [private_[0], read('list_notes', {})], [private_[0], read('search_archive', { query: 'chemo' })],
      [private_[6], read('read_passage', { ref: farAnnotation.id })], [private_[6], read('list_notes', {})], [private_[6], read('search_archive', { query: 'cedar' })],
      [private_[1], read('read_passage', { ref: 'note:2026-12-20.md' })], [private_[3], read('read_passage', { refs: ['t-bay-1', 'note:Clinic.md'] })],
      ['The lamp is adopted.', read('read_passage', { ref: `${manuscript.id}/01` })], [private_[5], read('read_passage', { ref: 't-far-1' })],
    ]) {
      assert.ok(!(await keeps(claim, { ...bare, reads })), `read by itself: ${claim}`);
      assert.ok(await keeps(claim, bare), `only because it read that: ${claim}`);
      assert.ok(await keeps('The lamp stands for hope.', { ...bare, reads }), 'another note is kept beside it');
    }
    await setBookLeftOut(dir, 'w-bay', { ref: annotation.id, kind: 'note', leaveOut: false });
    // What it said before, what it noted of your draft, and what you answered to a note of its own.
    const { threadId } = await ask(dir, 'What is it?', [], { ...bare, reads: read('read_passage', { ref: 'note:Clinic.md' }) }), file = path.join(dir, 'summons', `${threadId}.json`), thread = JSON.parse(await fs.readFile(file, 'utf8'));
    thread.turns.at(-1).text = 'You wait for a biopsy.';
    await fs.writeFile(file, JSON.stringify(thread));
    assert.ok(!(await keeps(private_[3], { threadId })), 'said in an earlier answer');
    const mine = await addMemoryEntry(dir, 'claude', { about: 'work', claim: 'Odile was adopted by the coast.', evidence: [{ ref: `${manuscript.id}/01`, quote: 'Odile was adopted' }] }, { stands: true });
    assert.ok(!(await keeps('The coast is adopted.', bare)), 'noted of your draft');
    await retractMemoryEntry(dir, 'claude', mine.id, 'Again.');
    const its = await addMemoryEntry(dir, 'claude', { about: 'work', claim: 'The coast is a promise.', evidence: [{ ref: 't-bay-1:1', workId: 'w-bay', textId: 't-bay-1', quote: 'on the coast' }] }, { stands: true });
    assert.ok(await keeps('The coast is a promise to the living.', bare), 'its own note about this book is no other place');
    await contestMemoryEntry(dir, its.id, { text: 'It is my divorce.' });
    assert.ok(!(await keeps('The coast is a divorce.', bare)), 'what you answered to it');
    // Where nobody can say what it read, a book too is noted in its own words.
    await assert.doesNotReject(ask(dir, 'And?', [], bare));
    const lost = { ...bare, reads: async () => fs.writeFile(path.join(dir, 'privacy', 'outbound.jsonl'), '') };
    assert.ok(!(await keeps('The coast is a promise.', lost)));
    assert.ok(await keeps('The lamp burned on the coast.', lost));
  });

  await check('all that a question holds of yours is known as given', () => {
    const say = { prompt: 'zqprompt', anchor: { title: 'zqtitle', ref: 'zqref', refs: ['zqrefs'], quote: 'zqquote' }, contextBlocks: [{ ref: 't-a-1:1', kind: 'block', workId: 'w-a', text: 'zqblock' }], priorTurns: [{ id: 'turn-1', by: 'you', text: 'zqyou' }, { id: 'turn-2', by: 'codex', text: 'zqcodex', status: 'done' }],
      relevantMemory: [{ id: 'm-1', about: 'you', claim: 'zqkept', asked: true, reply: { text: 'zqreply' } }, { id: 'm-2', about: 'work', claim: 'zqwork', reply: { text: 'zqagain' } }],
      state: { theme: 'mordant', openText: { id: 'zqopen', title: 'zqopentitle' }, lastOpen: { book: { id: 'zqbook' }, manuscript: { title: 'zqdraft' } }, motifs: ['zqmotif'], graphName: 'zqgraph', pictures: [{ title: 'zqpicture' }], graphDescription: 'zqdescription', layout: { libraryPull: 'zqpull' } } };
    const found = (text) => [...new Set(text.match(/zq\w+/g))].sort(), given = (args) => found(givenIn(args).map((x) => x.text).join(' '));
    for (const more of [{ place: 'reader' }, { place: 'graph', graph: 'constellation' }]) assert.deepEqual(found(buildConversationPrompt({ agent: 'claude', ...say, ...more, archiveContext: 'zqarchive' })).filter((w) => !given({ ...say, archiveLines: [{ text: 'zqarchive', work: null }] }).includes(w)), []);
    assert.ok(given(say).length > 18);
    // And in whatever signs a word of it is written.
    const all = { ...say, archiveLines: [{ text: 'zqarchive', work: null }] }, whole = JSON.stringify(all), note = (told, word) => readsInto(`The lamp is ${word}.`, ['A lamp burned.'], { text: 'A lamp burned.', told });
    const ways = [['névralgie', 'névralgie'], ['névralgie', 'ne\u0301vralgie'], ['ne\u0301vralgie', 'névralgie'], ['névralgie', 'NE\u0301VRALGIE'], ['neuralgia', 'neur\u00ADal\u00ADgia'], ['neuralgia', 'neur\u200Balgia'], ['neur\u00ADalgia', 'neuralgia'], ['neuralgia', 'neur-\nalgia'], ['neuralgia', 'neur\u00AD\nalgia'], ['algia', 'neur\u200Balgia'], ['l’île', "l'i\u0302le"], ['ﬁstula', 'fistula']];
    for (const [says, stands] of ways) {
      assert.ok(note(givenIn(all), says), `nothing else forbids ${says}`);
      for (const mark of found(whole)) assert.ok(!note(givenIn(JSON.parse(whole.replace(new RegExp(`${mark}\\b`), () => JSON.stringify(stands).slice(1, -1)))), says), `${mark}: ${JSON.stringify([says, stands])}`);
    }
  });

  await check('a word that was told is known in every way it may be written, and only the same word in the book excuses it', () => {
    const kept = (told, claim, book, work = null) => !hasWhatWasTold(claim, book, [{ text: told, work }]), keeps = (told, claim, book) => readsInto(claim, [book], { text: book, told: [{ text: told, work: null }] });
    const lamp = 'A lamp burned by the door.', pairs = [
      ['interné', 'interne'], ['pécheur', 'pêcheur'], ['curé', 'cure'], ['résumé', 'resume'],
      ['épilepsie', 'l’épilepsie'], ['épilepsie', "d'épilepsie"], ['epilessia', "dell'epilessia"], ['Peter', 'Peter’s'], ['hôpital', "aujourd'hui-hôpital"],
      ['coeliaque', 'cœliaque'], ['foetus', 'fœtus'], ['Fusspilz', 'Fußpilz'], ['FUSSPILZ', 'Fußpilz'], ['anaemia', 'anæmia'], ['Łódź', 'Lodz'], ['sødme', 'sodme'], ['sırlar', 'sirlar'], ['Kränkung', 'Kraenkung'], ['Kränkung', 'Krankung'], ['ﬁstula', 'fistula'],
      ['bi-polar', 'bipolar'], ['bi–polar', 'bipolar'], ['bi\u2011polar', 'bipolar'], ['bi\npolar', 'bipolar'], ['bi-\npolar', 'bipolar'], ['bi\u00ADpolar', 'bi-polar'], ['bi\u200Bpolar', 'bipolar'], ['bi polar', 'bipolar'], ['non-bi-polar', 'bipolar'], ['chemo-therapy', 'chemotherapy'], ['chemo', 'chemo-therapy'], ['H-I-V', 'HIV'],
    ];
    for (const [a, b] of pairs) for (const [told, word] of [[a, b], [b, a]]) {
      const say = JSON.stringify([told, word]), claim = `The lamp is ${word}.`;
      assert.ok(kept('Nothing much.', claim, lamp), `nothing else forbids it: ${say}`);
      for (const work of [null, 'w-other']) if (!work || !/^chemo$/.test(told) && !/^chemo$/.test(word)) assert.ok(!kept(`He said ${told} today.`, claim, lamp, work), `told: ${say}`);
      assert.ok(kept(`He said ${told} today.`, claim, `${lamp} It says ${word} here.`), `the book says so: ${say}`);
      if (/^(?:interné|pécheur|curé|résumé|c(?:oe|œ)liaque|Fusspilz)$/.test(a)) assert.ok(!kept(`He said ${told} today.`, claim, `${lamp} It says ${told} here.`), `another word in the book: ${say}`);
      assert.ok(!standsIn(`The lamp burned ${word}.`, `${lamp} ${/^(?:interné|pécheur|curé|résumé)$/.test(a) ? told : ''}`), `nor is it the text's own: ${say}`);
    }
    // What was told here is of every day, and of the book itself.
    const told = 'What does the lamp mean? O’Brien’s well-known café is on the île; Peter told me he has cancer. Je suis malade, ma mère aussi. Meine Mutter ist krank. I can’t sleep, and it isn’t the coffee.';
    for (const [claim, book] of [
      ['The lamp is O’Brien’s guilt.', 'O’Brien lit a lamp.'], ['O\'Brien stands for the old order.', 'O’Brien lit a lamp.'], ['Odile’s lamp isn’t a comfort.', 'Odile lit a lamp.'], ['The well-known lamp stands for fame.', 'The well-known lamp burned.'], ['The lamp is a sign of self-deceit.', lamp],
      ['The harbour is a threshold between the living and the dead.', 'The harbour lay between the living and the dead.'], ['Ishmael is an outcast by choice.', 'Call me Ishmael.'],
      ['L’île est une prison pour Séverine.', 'Séverine vivait sur l’île. Elle est une ombre.'], ['La mère de Séverine est une ombre d’elle.', 'La mère de Séverine est morte dans l’ombre.'], ['L\'ombre d\'Odile annonce la fin.', 'L’ombre d’Odile couvrait le mur.'],
      ['Die Lampe steht für Annas Schuld.', 'Die Lampe steht auf dem Tisch, und Anna wartet.'], ['Annas Mutter ist die Stimme der Straße.', 'Annas Mutter ist an der Straße.'], ['The lamp is a mother to Anna.', 'The mother gave Anna a lamp.'],
    ]) assert.ok(keeps(told, claim, book), claim);
    for (const [claim, book] of [['The lamp is a cancer.', lamp], ['La lampe est malade.', 'La lampe est là.'], ['Die Lampe ist krank.', 'Die Lampe ist aus.']]) assert.ok(!keeps(told, claim, book), claim);
  });

  await check('a book whose accents are written otherwise says its own words, and a private file with such a name is no way round', async () => {
    const dir = await archive(), book = path.join(dir, 'books', 'w-ile'), text = 'Séverine had her névralgie on the île, by the lan\u00ADtern.'.normalize('NFD');
    await fs.mkdir(path.join(book, 'text'), { recursive: true });
    await fs.writeFile(path.join(book, 'meta.json'), JSON.stringify({ id: 'w-ile', title: 'Île', author: 'B. Flint', year: 1850, anchorTexts: ['t-ile-1'] }));
    await fs.writeFile(path.join(book, 'text', '001.json'), JSON.stringify({ id: 't-ile-1', title: 'One', blocks: [{ id: 't-ile-1:1', n: 1, text }] }));
    await fs.mkdir(path.join(dir, 'memory', 'notes'), { recursive: true });
    await fs.writeFile(path.join(dir, 'memory', 'notes', 'Épilepsie.md'.normalize('NFD')), 'A névralgie, and the bi\u00ADopsy.');
    const page = { place: 'reader', anchor: { ref: 't-ile-1:1', textId: 't-ile-1', quote: 'on the' }, state: { supportedVerbs: ['desk.set'] } };
    const keeps = async (claim, quote, more = page) => (await ask(dir, more === page ? 'Put my notes on névralgie beside this chapter.' : 'What is névralgie?', [{ action: 'add', about: 'work', claim, evidence: [{ ref: 't-ile-1:1', quote }] }], more)).turn.memoryUpdates;
    for (const quote of ['Séverine had her névralgie', 'Séverine had her névralgie'.normalize('NFD'), 'on the île, by the lantern']) {
      const [{ id }] = await keeps('Névralgie is the prison of Séverine.', quote) || assert.fail(`not kept: ${quote}`);
      assert.ok(text.includes((await getMemoryEntry(dir, id)).evidence[0].quote), 'the quotation is as the book has it');
      await retractMemoryEntry(dir, 'claude', id, 'Again.');
    }
    assert.equal(await keeps('Névralgie is the prison of Séverine.', 'Severine had no névralgie'), undefined);
    for (const claim of ['The île is an épilepsie.', 'The île is an epilepsie.', 'The lantern is a biopsy.', 'The lantern is a bi\u00ADopsy.']) assert.equal(await keeps(claim, 'by the lantern'), undefined, claim);
    for (const claim of ['The lantern is y\u00ADou.', 'The au\u00ADthor is the lantern.']) assert.equal(await keeps(claim, 'by the lantern'), undefined, JSON.stringify(claim));
  });

  await check('what you say of somebody in the draft or the note you ask from is a note for the work, in your words, and it is shown', async () => {
    const dir = await archive(), note = async (file, text) => { await fs.mkdir(path.dirname(path.join(dir, 'memory', 'notes', file)), { recursive: true }); await fs.writeFile(path.join(dir, 'memory', 'notes', file), text); return `note:${file}`; };
    await withBook(dir);
    const { manuscript } = await createManuscript(dir, { title: 'Ferry', kind: 'novel' });
    await saveManuscriptChapter(dir, manuscript.id, 1, { title: 'Dusk', text: 'Odile wrote a letter by the lamp.' });
    const draft = `${manuscript.id}/01`, people = await note('People.md', 'Odile, the ferryman’s daughter.'), day = await note('2026-12-20.md', 'Odile came for tea.'), diary = await note('Journal/Monday.md', 'Odile came for tea.'), it = 'Odile is left-handed.';
    const from = (ref, prompt = it, quote = prompt) => ask(dir, prompt, [{ action: 'add', about: 'work', claim: 'Odile is ill.', quote }], { anchor: ref ? { ref } : null });
    for (const ref of [draft, people]) {
      const { turn, thread, threadId } = await from(ref);
      assert.equal(turn.memoryUpdates?.length, 1, `${ref}: ${JSON.stringify(turn.memoryRefused)}`);
      const { id } = turn.memoryUpdates[0], entry = await getMemoryEntry(dir, id);
      assert.deepEqual([entry.claim, entry.about, entry.of, entry.evidence.map((ev) => ev.ref), entry.evidence[0].quote], [it, 'you', ref, [`${threadId}:turn-1`, ref], it]);
      assert.deepEqual((await from(ref)).turn.memoryUpdates, undefined, 'said twice it is there once');
      const { turn: gone } = await ask(dir, 'Forget that Odile is left-handed.', [{ action: 'withdraw', claim: it }], { agent: 'codex' });
      assert.deepEqual(gone.memoryUpdates, [{ action: 'withdraw', id }], 'another agent finds it');
      await restoreMemoryEntry(dir, id, { note: 'Stepped back.' });
      assert.deepEqual(await under(dir, thread.id), [{ kept: [it], forgot: [] }]);
      await retractMemoryEntry(dir, 'claude', id, 'Stepped back.');
      assert.deepEqual(await under(dir, thread.id), [{ kept: [], forgot: [] }]);
      assert.equal((await ask(dir, '', [{ action: 'add', about: 'work', quote: it }], { agent: 'codex', threadId, blind: true })).turn.memoryUpdates, undefined, 'nor learnt again from the same question');
    }
    for (const [ref, prompt, quote] of [[null], [day], [diary], ['t-lamp-1:1'], [draft, 'Peter is left-handed.'], [draft, 'Odile is like Peter.'], [draft, 'Odile is my sister.'], [draft, 'Is Odile left-handed?'], [draft, 'She is left-handed.'], [draft, 'The lamp is new.'], [draft, 'Shorten this. Odile is left-handed.', it], [draft, '“Odile is left-handed.”', it], [draft, it, 'Odile is ill']]) assert.equal((await from(ref, prompt, quote)).turn.memoryUpdates, undefined, `${ref}: ${prompt}`);
    const { seen } = await ask(dir, 'And now?', [], { threadId: (await from(draft, 'She is left-handed.')).threadId });
    assert.match(seen, /your memory was NOT changed as you said here: A note for the work is kept when/, 'the agent hears once what would be kept');
    await setExclusion(dir, draft, true, { label: 'Dusk' });
    await assert.rejects(from(draft), 'nothing is asked about a private chapter');
  });

  await check('nothing about you comes out of a note, a book or an archive tool', async () => {
    const dir = await archive();
    await withBook(dir);
    const { annotation: note } = await createAnnotation(dir, { workId: 'w-lamp', target: 't-lamp-1:1', start: 0, end: 9, quote: 'Oil keeps', note: 'I like short answers.' });
    const { turn } = await ask(dir, 'What do you make of my note?', [about('I like short answers.')], { anchor: { ref: 't-lamp-1:1', workId: 'w-lamp', textId: 't-lamp-1', quote: 'Oil keeps' } });
    assert.equal(turn.memoryRefused?.length, 1);
    const res = Object.assign(new EventEmitter(), { out: '', writeHead() {}, write(s) { this.out += s; }, end() { this.writableEnded = true; } });
    await addMemoryEntry(dir, 'claude', { claim: 'You revise on Sundays.', about: 'you' });
    let seen = '';
    await handleAgentMemoryRead(null, res, dir, { agent: 'claude' }, { runner: async ({ prompt, onDelta }) => { seen = prompt; onDelta(JSON.stringify({ claims: [{ claim: 'You like short answers.', about: 'you', evidence: [{ ref: note.id, quote: 'I like short answers', for: true }] }] })); } });
    assert.ok(seen.includes('Never keep anything about the person') && !seen.includes('Sundays'), 'reading has no use for it');
    await withTools(dir, 'claude', async (call) => {
      for (const args of [{ claim: 'You like short answers.', about: 'you' }, { claim: 'You want short chapters.' }]) assert.ok((await call('add_own_memory', args)).isError);
      const work = await addMemoryEntry(dir, 'claude', { claim: 'The ferry is late.' });
      assert.ok((await call('revise_own_memory', { id: work.id, claim: 'You like short answers.', about: 'you' })).isError);
      const { id } = (await listAboutYou(dir)).goes[0];
      for (const change of [{ claim: 'You revise on Mondays.' }, { about: 'work' }, { note: 'Seen again.' }]) assert.ok((await call('revise_own_memory', { id, ...change })).isError, 'it is not written over');
    });
    assert.deepEqual(await held(dir), ['You revise on Sundays.']);
  });

  await check('what you said about something that is private by now stays behind, and only its number is told', async () => {
    const dir = await archive();
    await withBook(dir);
    await ask(dir, 'I like short answers.', [about('I like short answers.')], { anchor: { ref: 't-lamp-1:1', workId: 'w-lamp', textId: 't-lamp-1', quote: 'Oil keeps' } });
    await ask(dir, 'I write at noon.', [about('I write at noon.')]);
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
      const { turn: first, threadId } = await ask(dir, 'I like short answers.', [about('I like short answers.')]);
      const [{ id }] = first.memoryUpdates;
      if (way === 'answer') assert.deepEqual((await ask(dir, 'Forget that.', [{ action: 'withdraw', id }], { agent: 'codex' })).turn.memoryUpdates, [{ action: 'withdraw', id }]);
      else await withTools(dir, 'codex', async (call) => { const said = await call('revise_own_memory', { id, action: 'withdraw' }); assert.ok(!said.isError && !JSON.stringify(said).includes('short'), JSON.stringify(said)); });
      for (const agent of ['claude', 'codex']) {
        assert.equal((await ask(dir, 'What do you remember about me?', [], { agent })).told, 'Nothing.');
        await withTools(dir, agent, async (call) => assert.ok(!(await call('list_own_memory', { includeWithdrawn: true })).content[0].text.includes('short')));
      }
      assert.equal((await getMemoryEntry(dir, id)).history.at(-1).by, 'codex', 'it says who took it back');
      const again = await ask(dir, '', [about('I like short answers.')], { agent: 'codex', threadId, blind: true });
      assert.equal(again.turn.memoryRefused?.length, 1, 'it is not learnt again from the same question');
      await restoreMemoryEntry(dir, id, { note: 'Stepped back.' });
      assert.deepEqual(await held(dir), ['I like short answers.']);
      assert.match((await ask(dir, 'What do you remember about me?', [], { agent: 'antigravity' })).told, new RegExp(`^- \\[${id}\\] [\\d-]+: "I like short answers\\."$`));
    }
  });

  await check('said once, it is there once, also when two agents hear it; said again, it has the later day', async () => {
    const dir = await archive(), it = [about('I like short answers.')];
    const { threadId } = await ask(dir, 'I like short answers.', it);
    const second = await ask(dir, '', it, { agent: 'codex', threadId, blind: true });
    assert.deepEqual([second.turn.memoryUpdates, second.turn.memoryRefused], [undefined, undefined]);
    await ask(dir, 'I like long answers.', [about('I like long answers.')]);
    assert.deepEqual(await held(dir), ['I like long answers.', 'I like short answers.']);
    await ask(dir, 'Now I am sure. I like short answers!', it, { agent: 'antigravity' });
    assert.deepEqual(await held(dir), ['I like short answers.', 'I like long answers.']);
  });

  await check('said again it is kept again, when what stands there goes to nobody', async () => {
    const it = 'I read the last page first.', said = [about(it)];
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
    const [{ id }] = (await ask(dir, 'I like long chapters.', [about('I like long chapters.')])).turn.memoryUpdates;
    const said = 'Forget the chapters. I write at noon. I like footnotes.';
    const { thread, turn } = await ask(dir, said, [{ action: 'withdraw', id }, about('I write at noon.'), about('I like footnotes.')], { agent: 'codex' });
    assert.deepEqual(await under(dir, thread.id), [{ kept: ['I write at noon.', 'I like footnotes.'], forgot: [id] }]);
    await restoreMemoryEntry(dir, id, { note: 'Stepped back.' });
    assert.deepEqual((await held(dir)).sort(), ['I like footnotes.', 'I like long chapters.', 'I write at noon.']);
    assert.deepEqual(await under(dir, thread.id), [{ kept: ['I write at noon.', 'I like footnotes.'], forgot: [] }]);
    await retractMemoryEntry(dir, 'codex', turn.memoryUpdates.at(-1).id, 'Stepped back.');
    assert.deepEqual((await held(dir)).sort(), ['I like long chapters.', 'I write at noon.']);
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
    const { threadId } = await ask(dir, 'Remember that I am diabetic.', [about('I am diabetic.')]);
    const lines = (await fs.readFile(path.join(dir, 'memory', 'agents', 'claude', 'understanding.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 1);
    const [{ claim, about: whose, asked, evidence, status }] = lines;
    assert.deepEqual({ claim, whose, asked, status, at: evidence[0].ref, words: evidence[0].quote }, { claim: 'I am diabetic.', whose: 'you', asked: true, status: 'held', at: `${threadId}:turn-1`, words: 'I am diabetic.' });
    await ask(dir, 'What now?', [], { agent: 'codex' });
    assert.ok((await listOutbound(dir, { agent: 'codex' }))[0].items.some((x) => x.ref === lines[0].id));
  });
} finally {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
