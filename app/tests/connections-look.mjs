#!/usr/bin/env node
// Looking for a discovery from one passage (server/connections/look.mjs), with a stand-in for the agent:
// where it begins, what goes out, what it costs, and what is never offered. Then "Look now" and the
// unasked look (finding.mjs), which begin that way too.

import { A_LOOK, CALLS } from '../server/connections/reads.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout, loadArchive, withArchiveIndex } from '../server/archive.mjs';
import { findShortlist, readSearchAnswer } from '../server/connections/bearing.mjs';
import { abortActiveLooks } from '../server/connections/index.mjs';
import { lookForOne } from '../server/connections/finding.mjs';
import { LEAST_FIT, chooseStart, chooseStarts, findStart, lookFromStart, readIdeas } from '../server/connections/look.mjs';
import { buildLearningProfile } from '../server/connections/learning.mjs';
import { getDiscoverySettings, listDiscoveries, saveDiscovery, updateDiscoverySettings } from '../server/connections/store.mjs';
import { canonicalPairKey } from '../server/connections/text-utils.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { loadStaticVectorModel } from '../server/vectors.mjs';
import { listOutbound, setExclusion } from '../server/memory/privacy.mjs';
import { setFolderAgentAccess } from '../server/notes/privacy.mjs';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); }
}

const FERRY = 'Every ferryman on the lower river keeps his savings in rope and timber, for a man who owns his crossing never waits upon another for his bread.';
const TOLL = 'The toll keeper grew rich by standing still, and the travellers who hurried past him had nothing at the end but worn shoes and a long account of roads.';
const WHEAT = 'A field left fallow for one summer gives more wheat in the next than two harvests taken from tired ground.';
const NOTE = 'I have come to think that owning the tools of my own trade matters more to me than any wage, because nobody can then tell me when to stop.';
const SECRET = 'What I never told my brother is that the workshop was sold to pay a debt I had promised him was settled years ago.';
const PLAIN_SECRET = 'he is never to know about the workshop';

const book = (dir, id, title, blocks) => Promise.all([
  atomicWriteJson(path.join(dir, 'books', `w-${id}`, 'meta.json'), { id: `w-${id}`, title, short: title, author: 'Nobody Known', year: 1702, acquired: '2026-12-21', textIds: [`t-${id}-1`] }),
  atomicWriteJson(path.join(dir, 'books', `w-${id}`, 'text', '001.json'), {
    id: `t-${id}-1`, workId: `w-${id}`, n: 1, title: 'One', short: 'One', label: 'One', form: 'prose', footnotes: [],
    blocks: blocks.map((text, i) => ({ id: `t-${id}-1:${i + 1}`, n: i + 1, kind: 'p', text })),
  }),
]);
const note = (dir, name, text) => atomicWriteFile(path.join(dir, 'memory', 'notes', name), `${text}\n`, 'utf8');
/** A draft in Studio: its chapters as { title, text, edited? }. */
const draft = async (dir, id, title, chapters) => {
  await atomicWriteJson(path.join(dir, 'manuscripts', id, 'manuscript.json'), { id, title, kind: 'essay', started: '2026-12-01', chapters: chapters.map((c, i) => ({ id: `${id}/0${i + 1}`, n: i + 1, title: c.title, file: `0${i + 1}-c.md`, lastEdited: c.edited || '2026-12-20' })) });
  for (const [i, c] of chapters.entries()) await atomicWriteFile(path.join(dir, 'manuscripts', id, `0${i + 1}-c.md`), `${c.text}\n`, 'utf8');
};
const mark = (dir, work, n, quote, date) => atomicWriteFile(path.join(dir, 'notes', `w-${work}.jsonl`), `${JSON.stringify({ id: `a-${work}`, date, kind: 'mark', workId: `w-${work}`, textId: `t-${work}-1`, target: `t-${work}-1:${n}`, quote, note: '' })}\n`, 'utf8');

const IDEA = JSON.stringify({ idea: true, same: ['A man who owns his crossing never waits upon another for his bread.'], against: ['The toll keeper grew rich by standing still.'], recalled: [{ text: 'PLANTED WORDS nobody ever wrote about ferrymen and rope.', from: 'Memory' }] });
const isIdea = (prompt) => prompt.includes('what to search the rest of the library for');
const severalIn = (prompt) => (prompt.includes('<PASSAGES_') ? prompt.match(/\n\[\d+\] /g).length : 0);
/** An agent that chooses the passage holding `words`. */
function agentThat({ idea = IDEA, words = 'Every ferryman', left = 'owning the tools of my own trade matters more to me than any wage', right = 'a man who owns his crossing never waits upon another for his bread', ...more } = {}) {
  const prompts = [];
  return {
    prompts,
    runner: async ({ prompt }) => {
      prompts.push(prompt);
      if (severalIn(prompt)) return JSON.stringify({ passages: Array.from({ length: severalIn(prompt) }, (_, i) => ({ n: i + 1, ...JSON.parse(idea) })) });
      if (isIdea(prompt)) return idea;
      const at = words && prompt.includes(words) ? prompt.slice(0, prompt.indexOf(words)).match(/\n\[(\d+)\] /g) : null;
      if (!at) return JSON.stringify({ choice: null });
      return JSON.stringify({
        choice: Number(at.at(-1).match(/\d+/)[0]), relation: 'agrees', fit: 90, title: 'Owning your own crossing', kind: 'echo',
        thesis: 'A person who owns the means of the work is free in a way no wage can buy.',
        explanation: 'The note prefers tools to wages, since nobody can then say when to stop. The ferryman keeps his savings in rope for the same freedom.',
        wrongIf: 'It would be false if the ferryman valued his rope only for its price.',
        leftQuote: left, leftRole: 'the preference', rightQuote: right, rightRole: 'the older case', ...more,
      });
    },
  };
}

const dirs = [];
async function anArchive(fill) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-look-'));
  dirs.push(dir);
  await ensureArchiveLayout(dir);
  await updateDiscoverySettings(dir, { mode: 'ask', ceiling: 10, yes: { agent: 'claude', ...A_LOOK } });
  await fill(dir);
  const archive = await loadArchive(dir);
  return { dir, archive, look: async (start, agent, extra = {}) => lookFromStart(dir, archive, start, { runner: agent.runner, ...extra }), used: async () => (await getDiscoverySettings(dir)).usedToday };
}
const books = (dir) => Promise.all([book(dir, 'river', 'The Lower River', [FERRY, WHEAT]), book(dir, 'roads', 'Of Roads', [TOLL])]);
const pick = (dir, ref) => findStart(dir, ref);

try {
  await check('an archive of untouched books gives nothing to begin with, so nothing is asked', async () => {
    const { dir, used } = await anArchive(books);
    assert.equal(await chooseStart(dir), null);
    assert.equal(await used(), 0);
  });

  await check('your own words and your marks take turns, each begins once, then the other kind goes on alone', async () => {
    const { dir, look } = await anArchive(async (d) => {
      await books(d); await note(d, 'tools.md', NOTE); await note(d, 'short.md', 'Buy rope.');
      await mark(d, 'river', 2, WHEAT, '2026-12-20'); await mark(d, 'roads', 1, TOLL, '2026-12-19');
    });
    const none = agentThat({ words: null }), began = [];
    for (let start; (start = await chooseStart(dir)); ) { began.push([start.from, start.ref]); assert.ok(began.length < 6, 'it never ends'); await look(start, none); }
    assert.deepEqual(began, [['written', 'note:tools.md'], ['marked', 't-river-1:2'], ['marked', 't-roads-1:1']]);
    await note(dir, 'tools.md', `${NOTE} Not even my father could.`);
    assert.equal((await chooseStart(dir))?.ref, 'note:tools.md', 'Changed, it is a new thought');
  });

  await check('what is private is neither a beginning nor sent', async () => {
    const { dir, look } = await anArchive(async (d) => {
      await books(d); await note(d, 'tools.md', NOTE); await note(d, 'Kept/debt.md', SECRET); await note(d, 'Kept/ferry.md', `Every ferryman I met owns his crossing and waits upon nobody for his bread, but ${PLAIN_SECRET}.`);
      await mark(d, 'roads', 1, TOLL, '2026-12-19');
    });
    await setFolderAgentAccess(dir, 'Kept', false); await setExclusion(dir, 'w-roads', true, { label: 'Of Roads' });
    const kept = await pick(dir, 'note:Kept/debt.md'), a = agentThat();
    assert.equal((await look(kept, a)).blocked, true);
    assert.equal(a.prompts.length, 0);
    const start = await chooseStart(dir);
    assert.equal(start.ref, 'note:tools.md');
    await look(start, a);
    assert.equal(a.prompts.length, 2);
    for (const words of [PLAIN_SECRET, 'toll keeper grew rich by standing still, and']) assert.ok(!a.prompts.some((p) => p.includes(words)), words);
    assert.equal(await chooseStart(dir), null, 'The private note and the private mark never begin a look');
  });

  await check('made private while the agent reads, it goes no further and is not shown', async () => {
    const { dir, look } = await anArchive(async (d) => { await books(d); await note(d, 'Now/tools.md', NOTE); });
    const start = await pick(dir, 'note:Now/tools.md');
    const you = (on) => setFolderAgentAccess(dir, 'Now', !on), theRiver = (on) => setExclusion(dir, 'w-river', on, { label: 'The Lower River' });
    // The first look asks for the idea and stops there; the idea is kept, so the others go straight to the choice.
    for (const [hide, question] of [[you, true], [you, false], [theRiver, false]]) {
      const a = agentThat();
      const res = await look(start, { runner: async (c) => { const said = await a.runner(c); await hide(true); return said; } });
      assert.deepEqual([res.status, res.blocked, a.prompts.length, isIdea(a.prompts[0])], ['none', true, 1, question]);
      await hide(false);
    }
    assert.equal((await look(start, agentThat())).status, 'found', 'Open again, it is found');
  });

  await check('a find keeps the exact words of both, is not saved, and everything sent is written down', async () => {
    const { dir, look, used } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); });
    const a = agentThat(), res = await look(await pick(dir, 'note:tools.md'), a);
    assert.equal(res.status, 'found', res.reason);
    assert.deepEqual([res.calls, res.relation, res.fit, await used()], [2, 'agrees', 90, 2]);
    assert.deepEqual(res.discovery.nodes.map((n) => n.ref), ['note:tools.md', 't-river-1:1']);
    assert.ok(NOTE.includes(res.discovery.nodes[0].quote) && FERRY.includes(res.discovery.nodes[1].quote));
    assert.ok(!a.prompts[1].includes('PLANTED WORDS'), 'What the agent remembered is searched for, never sent back or shown');
    assert.ok(!(await fs.readdir(path.join(dir, 'discoveries')).catch(() => [])).some((f) => f.endsWith('.md')));
    const out = await listOutbound(dir, { limit: 10 });
    assert.equal(out.length, 2);
  });

  await check('a second look from the same passage costs one call; a passage with no idea costs one, once', async () => {
    const { dir, look, used } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await note(d, 'list.md', 'Rope, timber, nails and paint from the shop by the bridge before noon, then the bank, then home by the bus.'); });
    const a = agentThat(), start = await pick(dir, 'note:tools.md');
    await look(start, a); assert.equal((await look(start, a)).calls, 1);
    const dull = agentThat({ idea: '{"idea": false}' }), list = await pick(dir, 'note:list.md');
    assert.equal((await look(list, dull)).calls, 1); assert.equal((await look(list, dull)).calls, 0);
    assert.equal(await used(), 4);
  });

  await check('what argues back is held to the same as what agrees, and is told apart', async () => {
    assert.equal(LEAST_FIT.agrees, LEAST_FIT.contradicts);
    const { dir, look } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); });
    const start = await pick(dir, 'note:tools.md'), against = { words: 'The toll keeper', right: 'The toll keeper grew rich by standing still', relation: 'contradicts' };
    for (const relation of ['agrees', 'contradicts']) {
      const words = relation === 'agrees' ? {} : against;
      assert.equal((await look(start, agentThat({ ...words, fit: LEAST_FIT[relation] }))).status, 'found', relation);
      assert.equal((await look(start, agentThat({ ...words, fit: LEAST_FIT[relation] - 1 }))).status, 'none', relation);
    }
    assert.equal((await look(start, agentThat({ ...against, kind: 'echo' }))).discovery.kind, 'tension');
    assert.notEqual((await look(start, agentThat({ kind: 'tension' }))).discovery.kind, 'tension');
  });

  await check('words that are not there, a passage not given and an answer that is no answer show nothing', async () => {
    const { dir, look } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await updateDiscoverySettings(d, { ceiling: 50 }); });
    const start = await pick(dir, 'note:tools.md');
    for (const bad of [{ right: 'a man who owns his bridge never waits upon anybody at all' }, { left: 'owning the tools of my trade is the only freedom' }, { choice: 99 }, { choice: '1' }, { fit: 'high' }, { relation: 'near' }]) {
      const res = await look(start, agentThat(bad));
      assert.deepEqual([res.status, res.discovery], ['none', undefined], JSON.stringify(bad));
    }
    assert.equal((await look(start, { runner: async () => 'Sorry, I would rather not.' })).status, 'none');
  });

  await check('what you dismissed, contested or already have is not even read again', async () => {
    const { dir, look } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); });
    const start = await pick(dir, 'note:tools.md');
    const pair = canonicalPairKey('note:tools.md', 't-river-1:1'), byWords = canonicalPairKey('note:tools.md@1a', 't-river-1:1@2b');
    for (const profile of [{ excludedRefPairs: new Set([pair]) }, { dismissedPairKeys: new Set([byWords]) }, { contestedPairKeys: new Set([byWords]) }]) {
      const a = agentThat();
      assert.equal((await look(start, a, { profile })).status, 'none');
      assert.ok(!a.prompts.at(-1).includes('Every ferryman'), Object.keys(profile)[0]);
    }
  });

  await check('a discovery you have is not looked for again, whatever became of it', async () => {
    const { dir, archive, look } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); });
    const start = await pick(dir, 'note:tools.md');
    await saveDiscovery(dir, (await look(start, agentThat())).discovery);
    const a = agentThat(), res = await look(start, a, { profile: await buildLearningProfile(dir, { archive }) });
    assert.equal(res.status, 'none'); assert.ok(!a.prompts.at(-1).includes('Every ferryman'));
  });

  await check('a look cut short begins again later; one that twice gets no use of an answer makes room for the next', async () => {
    const { dir, look, used } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await updateDiscoverySettings(d, { ceiling: 1 }); });
    assert.equal((await look(await chooseStart(dir), agentThat())).ceilingReached, true);
    assert.equal((await chooseStart(dir))?.ref, 'note:tools.md', 'The day was used up between the two questions');
    await updateDiscoverySettings(dir, { ceiling: 30 });
    assert.equal((await look(await chooseStart(dir), agentThat({ words: null }))).status, 'none');
    assert.equal(await chooseStart(dir), null, 'Looked from to the end');
    await note(dir, 'older.md', SECRET);
    const began = [], sorry = { runner: async () => 'I cannot help with that.' };
    for (let start; (start = await chooseStart(dir)) && began.length < 9;) { began.push(start.ref); await look(start, sorry); }
    assert.deepEqual(began, ['note:older.md', 'note:older.md']);
    await note(dir, 'third.md', NOTE + ' It is a small pride.');
    const slow = { runner: async ({ prompt }) => { if (isIdea(prompt)) return IDEA; throw new Error('timed out'); } }, before = await used();
    for (let start, n = 0; (start = await chooseStart(dir)) && n < 9; n++) await assert.rejects(look(start, slow));
    assert.equal(await used() - before, 2, 'Where the agent failed, not again today');
    const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    assert.equal((await chooseStart(dir, { date: day(1) }))?.ref, 'note:third.md', 'but tomorrow');
    await look(await chooseStart(dir, { date: day(1) }), agentThat({ words: null }), { date: day(1) });
    assert.equal(await chooseStart(dir, { date: day(20) }), null);
    assert.equal((await chooseStart(dir, { date: day(40) }))?.ref, 'note:tools.md', 'After a month the one longest ago comes again');
  });

  await check('hundreds of newer highlights do not hide what you wrote; what a note only quotes is not yours', async () => {
    const { dir, look } = await anArchive(async (d) => {
      await books(d); await note(d, 'tools.md', NOTE); await note(d, 'copied.md', `> ${FERRY}`);
      await fs.utimes(path.join(d, 'memory', 'notes', 'tools.md'), new Date('2020-01-01'), new Date('2020-01-01'));
      await atomicWriteFile(path.join(d, 'notes', 'w-river.jsonl'), Array.from({ length: 260 }, (_, i) => JSON.stringify({ id: `a-${i}`, date: '2026-12-20', kind: 'mark', workId: 'w-river', textId: 't-river-1', target: 't-river-1:2', quote: WHEAT, note: '' })).join('\n') + '\n', 'utf8');
    });
    const none = agentThat({ words: null }), began = [];
    for (let start; (start = await chooseStart(dir)) && began.length < 9;) { began.push(start.ref); await look(start, none); }
    assert.deepEqual(began, ['note:tools.md', 't-river-1:2']);
    const a = agentThat(); await look(await pick(dir, 'note:copied.md'), a);
    assert.ok(!a.prompts[1]?.includes('] Every ferryman'), 'A copy never meets what it was copied from');
  });

  await check('a passage never meets its own book', async () => {
    const { dir, look } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); });
    const a = agentThat({ words: null });
    await look(await pick(dir, 't-river-1:1'), a);
    assert.ok(a.prompts[1].includes(NOTE) && !a.prompts[1].includes(WHEAT));
  });

  await check('the day\'s ceiling holds, and a call that never left is not counted', async () => {
    const { dir, look, used } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await updateDiscoverySettings(d, { ceiling: 1 }); });
    const start = await pick(dir, 'note:tools.md'), a = agentThat();
    await assert.rejects(look(start, { runner: async () => { throw Object.assign(new Error('not installed'), { dispatched: false }); } }));
    assert.equal(await used(), 0);
    const res = await look(start, a);
    assert.deepEqual([res.status, res.ceilingReached, res.calls, a.prompts.length], ['none', true, 1, 1]);
    await updateDiscoverySettings(dir, { ceiling: 2 });
    assert.equal((await look(start, a)).status, 'found', 'The idea was kept, so the next day needs one call');
    const gone = new AbortController(); gone.abort();
    await updateDiscoverySettings(dir, { ceiling: 9 });
    await assert.rejects(look(start, a, { signal: gone.signal })); assert.equal(await used(), 2);
  });
  // ---------- "Look now", a book or a folder you chose, and the look nobody asked for ----------
  const isPair = (prompt) => !isIdea(prompt) && !prompt.includes('<LIBRARY_');
  const one = (dir, agent, more = {}) => lookForOne(dir, { runner: agent.runner, ...more });

  await check('Look now begins with your own words, shows the page it reads, and keeps what it finds', async () => {
    const { dir, used } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); });
    const seen = [], a = agentThat(), res = await one(dir, a, { onLooking: (x) => seen.push([x.left.ref, x.left.quote, x.right, x.attempt]) });
    assert.deepEqual([res.status, res.attempts, res.discovery.id], ['found', 2, 'd-001'], res.reason);
    assert.deepEqual(seen, [['note:tools.md', NOTE, null, 1], ['note:tools.md', NOTE, null, 2]]);
    assert.equal((await listDiscoveries(dir)).total, 1);
    assert.ok(!a.prompts.some(isPair));
    const next = await one(dir, a, { unasked: true });
    assert.deepEqual([next.status, next.attempts, await used()], ['none', 0, 2], 'Nothing is left to begin with');
  });

  await check('untouched books: unasked nothing is spent, asked by hand the pairs are judged as before', async () => {
    const { dir, used } = await anArchive(books), a = agentThat();
    const res = await one(dir, a, { unasked: true });
    assert.deepEqual([res.status, res.attempts, a.prompts.length, await used()], ['none', 0, 0, 0]);
    await one(dir, a); assert.ok(a.prompts.every(isPair));
    await note(dir, 'tools.md', NOTE);
    const b = agentThat(); await one(dir, b, { between: ['w-river', 'w-roads'] }); assert.ok(b.prompts.every(isPair), 'Between two books you chose');
  });

  await check('a book or a folder you chose is where it begins, and a passage you point at', async () => {
    const { dir } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await note(d, 'Letters/debt.md', SECRET); await mark(d, 'roads', 1, TOLL, '2026-12-19'); });
    const first = async (more) => { let ref; await one(dir, agentThat({ words: null }), { maxAttempts: 1, onLooking: (x) => { ref = x.left.ref; }, ...more }); return ref; };
    assert.equal(await first({ about: 'w-roads' }), 't-roads-1:1');
    assert.equal(await first({ between: ['note-folder:Letters'] }), 'note:Letters/debt.md');
    assert.equal(await first({ about: 't-river-1:1' }), 't-river-1:1');
  });

  await check('the number of calls is kept to, and what was begun goes on the next time', async () => {
    const { dir, used } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await note(d, 'debt.md', SECRET); });
    const a = agentThat({ words: null }), res = await one(dir, a, { maxAttempts: 2, unasked: true });
    assert.deepEqual([res.status, res.attempts, await used(), a.prompts.map(isIdea)], ['none', 2, 2, [true, false]]);
    const b = agentThat({ words: null }); await one(dir, b, { maxAttempts: 2, unasked: true });
    assert.deepEqual(b.prompts.map(isIdea), [false], 'Both ideas were read with the first call');
  });

  await check('several are read with one call: the dull go, the rest cost one call each, private ones are not among them', async () => {
    const { dir, used } = await anArchive(async (d) => {
      await books(d); for (let i = 0; i < 9; i++) await note(d, `list-${i}.md`, `Rope, timber, nails and paint number ${i} from the shop by the bridge before noon, then the bank, then home.`);
      await note(d, 'tools.md', NOTE); await note(d, 'Kept/debt.md', SECRET); await mark(d, 'roads', 1, TOLL, '2026-12-19');
      await updateDiscoverySettings(d, { ceiling: 50 });
    });
    await setFolderAgentAccess(dir, 'Kept', false);
    const prompts = [], a = agentThat({ words: null }), runner = async (c) => {
      prompts.push(c.prompt); const n = severalIn(c.prompt); if (!n) return a.runner(c);
      return JSON.stringify({ passages: Array.from({ length: n }, (_, i) => (c.prompt.split(`\n[${i + 1}] `)[1].startsWith('Rope') ? { n: i + 1, idea: false } : { n: i + 1, ...JSON.parse(IDEA) })) });
    };
    const res = await one(dir, { runner }, { maxAttempts: 9, unasked: true });
    assert.deepEqual([res.status, prompts.map(severalIn).filter(Boolean), await used()], ['none', [8, 3], 4], 'Eleven passages with four calls, two of them for the two ideas');
    assert.ok(!prompts.some((p) => p.includes('my brother')));
    const seen = (await listOutbound(dir, { limit: 9 })); assert.equal(seen.length, 4);
  });

  await check('an answer that skips some, or none at all, is asked once more and then left', async () => {
    const { dir } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await note(d, 'debt.md', SECRET); await updateDiscoverySettings(d, { ceiling: 50 }); });
    let n = 0; const res = await one(dir, { runner: async () => { n++; return 'I cannot help with that.'; } }, { maxAttempts: 9, unasked: true });
    assert.deepEqual([res.status, n], ['none', 2]);
  });

  await check('Off, your first key or a private book stop it between the two calls; Off beforehand asks nothing', async () => {
    const { dir } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); });
    const once = (then) => { const a = agentThat(); return { ...a, runner: async (c) => { const said = await a.runner(c); await then(); return said; } }; };
    let typing = false; const typed = once(() => { typing = true; });
    assert.equal((await one(dir, typed, { shouldContinue: () => !typing })).paused, true); assert.equal(typed.prompts.length, 1);
    const off = once(async () => { await updateDiscoverySettings(dir, { mode: 'off' }); abortActiveLooks(dir); });
    assert.equal((await one(dir, off)).modeOff, true); assert.equal(off.prompts.length, 1);
    assert.equal((await one(dir, off)).modeOff, true); assert.equal(off.prompts.length, 1);
    await updateDiscoverySettings(dir, { mode: 'ask' }); await setExclusion(dir, 'w-river', true, { label: 'The Lower River' });
    const a = agentThat(), blocked = await one(dir, a, { about: 'w-river' }); assert.deepEqual([blocked.blocked, a.prompts.length], [true, 0]);
  });

  await check('nothing is sent without your yes, and it is to one agent and one number of passages', async () => {
    const { dir, used } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); });
    const settings = path.join(dir, 'discoveries', 'settings.json'), keep = async (yes) => fs.writeFile(settings, JSON.stringify({ mode: 'daily', ceiling: 10, ...(yes ? { yes } : {}) }));
    const a = agentThat(), quiet = async (more) => {
      for (const way of [{}, { unasked: true }, { about: 'w-river' }, { between: ['w-river', 'w-roads'] }]) { const res = await one(dir, a, { ...way, ...more }); assert.deepEqual([res.status, res.asks, res.attempts], ['none', true, 0], JSON.stringify(way)); }
      assert.deepEqual([a.prompts.length, await used(), (await listOutbound(dir, { limit: 9 })).length], [0, 0, 0]);
    };
    for (const yes of [null, { agent: 'claude', passages: 8 }, { agent: 'claude', ...A_LOOK, own: A_LOOK.own - 1 }, { agent: 'claude', ...A_LOOK, others: A_LOOK.others - 1 }, { agent: 'codex', ...A_LOOK }, { agent: 'claude' }, true]) { await keep(yes); assert.equal((await getDiscoverySettings(dir)).asks, true); await quiet(); }
    // An older yes, a changed agent or a smaller number is refused with a sentence, and keeps nothing.
    for (const [yes, statusCode] of [[{ agent: 'claude', ...A_LOOK, own: 2 }, 409], [{ agent: 'claude', ...A_LOOK, others: 2 }, 409], [{ agent: 'codex', ...A_LOOK }, 409], [{ agent: 'claude' }, 400], [true, 400], [null, 400]]) await assert.rejects(updateDiscoverySettings(dir, { yes }), { statusCode });
    assert.equal((await getDiscoverySettings(dir)).asks, true);
    const { asks, reads, mode } = await updateDiscoverySettings(dir, { yes: { agent: 'claude', ...A_LOOK } });
    assert.deepEqual([asks, reads, mode], [false, A_LOOK, 'daily']);
    await quiet({ agent: 'codex' }); // yours was to Claude Code, whoever asks for another
    await updateDiscoverySettings(dir, { mode: 'off' }); await updateDiscoverySettings(dir, { mode: 'ask', ceiling: 9 });
    assert.equal((await one(dir, a)).status, 'found', 'It is still yes after Off and on again');
  });

  await check('one look never reads more than the question says', async () => {
    const { dir } = await anArchive(async (d) => {
      await books(d); for (let i = 0; i < A_LOOK.own + 9; i++) await note(d, `list-${i}.md`, `Rope, timber, nails and paint number ${i} from the shop by the bridge before noon, then the bank, then home.`);
    });
    for (const more of [{ unasked: true, maxAttempts: CALLS.unasked }, {}]) {
      const seen = new Set(); let calls = 0;
      await one(dir, { runner: async (c) => { calls++; const n = severalIn(c.prompt); for (const m of c.prompt.matchAll(/paint number (\d+)/g)) seen.add(m[1]); return JSON.stringify({ passages: Array.from({ length: n }, (_, i) => ({ n: i + 1, idea: false })) }); } }, more);
      assert.ok(calls <= CALLS[more.unasked ? 'unasked' : 'asked'] && seen.size > 0 && seen.size <= A_LOOK.own, `${calls} calls, ${seen.size} things`);
      if (more.unasked) assert.equal(seen.size, A_LOOK.own, 'As much as it says, when none holds an idea');
    }
  });

  await check('a long draft brings no more of itself than a mark does: one paragraph is one thing, and long ones are cut', async () => {
    const { dir } = await anArchive(async (d) => {
      await books(d); await draft(d, 'ms-long', 'Long', [{ title: 'One', text: Array.from({ length: A_LOOK.own + 9 }, (_, i) => `Rope, timber, nails and paint number ${i} from the shop by the bridge before noon.${' Then the bank, then home again by the river.'.repeat(60)}`).join('\n\n') }]);
    });
    const seen = new Set();
    await one(dir, { runner: async (c) => { const n = severalIn(c.prompt), things = c.prompt.split('<PASSAGES_')[1].split('</PASSAGES_')[0].split(/\n\[\d+\] /).slice(1); assert.equal(things.length, n); for (const x of things) { assert.ok(x.length < 1_700, `${x.length} characters`); assert.equal(x.match(/paint number/g).length, 1); seen.add(x.match(/paint number (\d+)/)[1]); } return JSON.stringify({ passages: Array.from({ length: n }, (_, i) => ({ n: i + 1, idea: false })) }); } }, { unasked: true, maxAttempts: CALLS.unasked });
    assert.equal(seen.size, A_LOOK.own);
  });

  await check('a yes that ends between the two calls stops the second', async () => {
    const { dir } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); });
    const settings = path.join(dir, 'discoveries', 'settings.json'), a = agentThat();
    const res = await one(dir, { runner: async (c) => { const said = await a.runner(c); await fs.writeFile(settings, JSON.stringify({ mode: 'ask', agent: 'claude' })); return said; } });
    assert.deepEqual([res.status, a.prompts.length], ['none', 1]);
  });

  // ---------- Drafts ----------
  const TRADE = 'I would rather own the tools of my trade and be poor with them than be paid well by somebody who can lock the door at night.';

  await check('somebody whose only words are a draft: the look nobody asked for begins there, and keeps its exact words', async () => {
    const { dir } = await anArchive(async (d) => { await books(d); await draft(d, 'ms-trade', 'On Trade', [{ title: 'Tools', text: `# Tools\n\nTo do.\n\n${TRADE}` }]); });
    const seen = [], a = agentThat({ left: 'I would rather own the tools of my trade' });
    const res = await one(dir, a, { unasked: true, maxAttempts: 3, onLooking: (x) => seen.push([x.left.ref, x.left.quote]) });
    assert.equal(res.status, 'found', res.reason);
    assert.deepEqual(seen, [['ms-trade/01', TRADE], ['ms-trade/01', TRADE]]);
    assert.deepEqual(res.discovery.nodes.map((n) => n.ref), ['ms-trade/01', 't-river-1:1']);
    assert.ok(TRADE.includes(res.discovery.nodes[0].quote)); assert.ok(!a.prompts.some(isPair));
    const other = agentThat({ words: null }); await one(dir, other, { about: 'ms-trade' });
    assert.equal(other.prompts.length === 0 || other.prompts.every(isPair), true, 'Looked from once');
  });

  await check('a draft is found from a note, never from another chapter of itself, and not while you write', async () => {
    const { dir, look } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await draft(d, 'ms-trade', 'On Trade', [{ title: 'Tools', text: `${TRADE} A man who owns his crossing would see why.` }, { title: 'Doors', text: `${SECRET}\n\nWhoever owns his crossing never waits upon another for his bread, and I have seen it.` }]); });
    const a = agentThat({ words: 'I would rather own', right: 'I would rather own the tools of my trade' }), res = await look(await pick(dir, 'note:tools.md'), a);
    assert.deepEqual([res.status, res.discovery?.nodes[1].ref], ['found', 'ms-trade/01'], res.reason);
    const b = agentThat({ words: null }); await look(await pick(dir, 'ms-trade/01'), b);
    assert.ok(b.prompts[1].includes(NOTE) && !b.prompts[1].includes('Whoever owns his crossing'));
    const list = (more) => withArchiveIndex(dir, (idx) => findShortlist(dir, idx, readSearchAnswer(IDEA), () => true, async () => {}, more));
    assert.ok((await list({ drafts: true })).some((x) => x.p.kind === 'draft'));
    assert.ok(!(await list()).some((x) => x.p.kind === 'draft'), 'While you write, drafts stay out');
  });

  await check('a private draft, or a private chapter of one, is neither a beginning nor sent', async () => {
    const { dir } = await anArchive(async (d) => {
      await books(d); await note(d, 'tools.md', NOTE); await updateDiscoverySettings(d, { ceiling: 50 });
      await draft(d, 'ms-kept', 'Kept', [{ title: 'One', text: `${TRADE} ${PLAIN_SECRET}` }]);
      await draft(d, 'ms-half', 'Half', [{ title: 'Open', text: 'A door that somebody else can lock is no door of mine, whatever I pay for the room behind it.' }, { title: 'Shut', text: SECRET }]);
    });
    await setExclusion(dir, 'ms-kept', true, { label: 'Kept' }); await setExclusion(dir, 'ms-half/02', true, { label: 'Shut' });
    const a = agentThat({ words: null }); await one(dir, a, { unasked: true, maxAttempts: 9 });
    assert.ok(a.prompts.some((p) => p.includes('A door that somebody else can lock')));
    for (const words of [PLAIN_SECRET, 'I would rather own', 'my brother']) assert.ok(!a.prompts.some((p) => p.includes(words)), words);
    const shut = agentThat(); assert.equal((await one(dir, shut, { about: 'ms-half/02' })).blocked, true); assert.equal((await one(dir, shut, { about: 'ms-kept' })).blocked, true); assert.equal(shut.prompts.length, 0);
    await setExclusion(dir, 'all:manuscripts', true); await note(dir, 'more.md', `${NOTE} Not even my father could.`);
    const b = agentThat({ words: null }); await one(dir, b, { unasked: true, maxAttempts: 9 });
    assert.ok(b.prompts.length && !b.prompts.some((p) => p.includes('A door that')));
  });

  await check('of a draft only your own prose goes out: no notes to yourself, no quotations, no marks of Studio', async () => {
    const hidden = ['remember the workshop', 'over two paragraphs', 'copied out of a book', 'and carried on', 'the words of a private book', 'w-secret', 'code = 1', 'Heading', 'picture.png', 'said a footnote'];
    const { dir } = await anArchive(async (d) => { await books(d); await draft(d, 'ms-trade', 'On Trade', [{ title: 'Tools', text: [
      '# Heading of it all with more than enough words in it to be a passage of its own if anybody took it for one',
      `<!-- remember the workshop -->\n${TRADE}`, '%% a thought that runs over\n\nover two paragraphs, which nobody but me should ever read, not today and not later %%',
      '> copied out of a book by somebody who had read it and wanted to keep the words close\nand carried on without the mark on the next line, as one may',
      'My father used to say that a borrowed hammer strikes for its owner, and I have never found him wrong: “the words of a private book” [@secret, 12]<!-- ax-quote id="q" work="w-secret" -->.',
      '```\nlet code = 1; // a rather long line of code that has more than twelve words in it, all told\n```', '![a picture of the river with quite a few words beneath it for the reader](pictures/picture.png)', '[^1]: said a footnote that goes on for more than twelve words so that it might be taken for one',
    ].join('\n\n') }]); });
    const a = agentThat({ words: null }); await one(dir, a, { unasked: true, maxAttempts: 9 });
    assert.ok(a.prompts.some((p) => p.includes(TRADE)) && a.prompts.some((p) => p.includes('a borrowed hammer strikes for its owner')));
    for (const words of hidden) assert.ok(!a.prompts.some((p) => p.includes(words)), words);
  });

  await check('notes and drafts take turns, and a paragraph changed after its idea was read is a new one', async () => {
    const line = (i) => `The ${i} thing my father taught me about owning a trade is that nobody lends you patience, whatever they say.`;
    const { dir } = await anArchive(async (d) => {
      await books(d); await updateDiscoverySettings(d, { ceiling: 50 });
      await draft(d, 'ms-long', 'Long', [{ title: 'One', text: Array.from({ length: 20 }, (_, i) => line(`draft ${i}`)).join('\n\n') }]);
      for (let i = 0; i < 6; i++) await note(d, `n${i}.md`, line(`note ${i}`));
    });
    assert.deepEqual((await chooseStarts(dir, { count: 8 })).map((p) => p.ref.slice(0, 2)), ['no', 'ms', 'no', 'ms', 'no', 'ms', 'no', 'ms']);
    const [first] = await chooseStarts(dir, { count: 1 }); await readIdeas(dir, [first], { runner: agentThat().runner });
    assert.deepEqual((await chooseStarts(dir, { count: 8 })).map((p) => [p.ref, p.read]), [[first.ref, true]], 'Its idea is kept: it comes alone');
    await note(dir, first.ref.slice(5), `${first.text} Nobody.`);
    const next = await chooseStarts(dir, { count: 8 }); assert.equal(next.length, 8); assert.ok(next.some((p) => p.text.endsWith('Nobody.')));
  });

  await check('a note that goes on to quote is yours up to there', async () => {
    const { dir } = await anArchive(async (d) => { await books(d); await note(d, 'opens.md', `As the old writer has it:\n> ${SECRET}`); await note(d, 'mine.md', `${NOTE}\n> ${WHEAT}`); });
    const a = agentThat({ words: null }); await one(dir, a, { unasked: true, maxAttempts: 9 });
    assert.ok(a.prompts[0].includes(NOTE) && !a.prompts[0].includes(WHEAT) && !a.prompts[0].includes('my brother'));
  });

  await check('an answer that cannot be read is said to be that, and what was given up comes again after a month', async () => {
    const { dir } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await note(d, 'debt.md', SECRET); await updateDiscoverySettings(d, { ceiling: 50 }); });
    const res = await one(dir, { runner: async () => 'I cannot help with that.' }, { maxAttempts: 9, unasked: true });
    assert.match(res.reason, /could not be read/);
    const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    assert.equal(await chooseStart(dir, { date: day(20) }), null); assert.ok(await chooseStart(dir, { date: day(40) }));
  });

  await check('an archive without drafts sends what it sent before drafts were read, to the letter', async () => {
    const { dir } = await anArchive(async (d) => {
      await books(d); await updateDiscoverySettings(d, { ceiling: 50 });
      const said = [NOTE, SECRET, `${TRADE} So my father said, and his before him.`, 'A road is only as long as the shoes you have for it, and I have worn out three pairs on other people\'s errands.', 'Whoever owns his crossing never waits upon another for his bread, and I have seen it at the lower river myself.'];
      for (const [i, text] of said.entries()) { await note(d, `n${i}.md`, text); const at = new Date(Date.UTC(2026, 10, 1 + i)); await fs.utimes(path.join(d, 'memory', 'notes', `n${i}.md`), at, at); }
      await mark(d, 'river', 2, WHEAT, '2026-12-20'); await mark(d, 'roads', 1, TOLL, '2026-12-19');
    });
    const a = agentThat({ words: null });
    for (let i = 0; i < 4; i++) await one(dir, a, { unasked: true, maxAttempts: 3 });
    const sent = a.prompts.map((p) => p.replace(/(A|LIBRARY|PASSAGES?)_[0-9a-f]{12}/g, '$1'));
    // Taken from the code as it was measured (docs/quality-eval/discoveries.md), with the word vectors and without them.
    // A change here is a change of what was measured.
    assert.deepEqual([sent.length, crypto.createHash('sha256').update(JSON.stringify(sent)).digest('hex').slice(0, 16)], [8, (await loadStaticVectorModel({ archiveDir: dir })) ? 'cf584c019f9ea647' : 'bcdf43e68b447866']);
  });

  await check('two looks at once do not begin with the same passage', async () => {
    const { dir } = await anArchive(async (d) => { await books(d); await note(d, 'tools.md', NOTE); await note(d, 'debt.md', SECRET); });
    const began = [], a = agentThat({ words: null }), slow = { runner: async (c) => { await new Promise((r) => setTimeout(r, 60)); return a.runner(c); } };
    await Promise.all([1, 2].map(() => one(dir, slow, { maxAttempts: 9, onLooking: (x) => began.push(x.left.ref) })));
    assert.equal(a.prompts.filter((p) => !isIdea(p) && !isPair(p)).length, 2, 'Each is looked from once');
  });
} finally {
  for (const dir of dirs) { closeArchiveIndex(dir); await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
}
console.log(failed ? `\nfailed: ${failed}` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
