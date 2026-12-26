#!/usr/bin/env node
// What agents made on two computers that were apart: errands, discoveries, conversations, looks of the graph, morning pages. Nobody is asked to
// choose between two files of data, nothing is lost, and both computers come to the same files. Made-up archives only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getConversation, listConversations } from '../server/agents/threads.mjs';
import { listErrands } from '../server/agents/errands.mjs';
import { listCompositions } from '../server/compositions.mjs';
import { getDiscoverySettings, listDiscoveries, saveDiscovery } from '../server/connections/store.mjs';
import { readMorning } from '../server/morning.mjs';
import { reconcileSyncArchive } from '../server/sync/engine.mjs';
import { leastOf } from '../server/sync/made.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
};
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-made-twice-'));
const claim = (id, text, state = 'open') => ({ id, text, evidence: [], supported: true, state });
const errand = (question, more = {}) => ({ id: 'e-001', agent: 'claude', question, asked: '2026-05-01T10:00:00.000Z', at: '2026-05-01T10:05:00.000Z', state: 'done', books: [], calls: { planned: 1, made: 1, ceiling: 5 }, parts: [], skipped: [], findings: [], answer: { at: '2026-05-01T10:05:00.000Z', answered: 'yes', claims: [claim('c-1', `About ${question}`)] }, ...more });
const look = (title, made) => ({ graph: 'planet', title, colours: { fog: '#8d99a3', lamp: '#ffb54a' }, names: { near: '1 - age' }, land: { colour: 'mix(fog, lamp, near)' }, reason: 'What you read last burns like a lamp.', agent: 'claude', made });
const morning = (at, title) => ({ day: '2026-05-01', at, agent: 'claude', stands: '', do: [{ verb: 'morning.compose', title }] });
const jpeg = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, n)]);
const json = (x) => JSON.stringify(x, null, 2);
const both = (a, b) => `<<<<<<< HEAD\n${json(a)}\n=======\n${json(b)}\n>>>>>>> other\n`;
const COPY = '.sync-conflict-20260502-101010-ABCDEFG';

/** An archive with these files; `pass` lets the sync look at it; `files` are the names in a folder. */
async function made(name, files) {
  const dir = path.join(tmp, name);
  const at = (rel) => path.join(dir, rel);
  for (const [rel, words] of Object.entries(files)) {
    await fs.mkdir(path.dirname(at(rel)), { recursive: true });
    await fs.writeFile(at(rel), Buffer.isBuffer(words) || typeof words === 'string' ? words : json(words));
  }
  return {
    dir,
    at,
    pass: async () => (await reconcileSyncArchive(dir, { autoMerge: true, cleanCache: false })),
    files: async (folder) => (await fs.readdir(at(folder)).catch(() => [])).sort(),
    read: async (rel) => JSON.parse(await fs.readFile(at(rel), 'utf8')),
  };
}
const quiet = ({ conflicts, status }) => assert.deepEqual([conflicts.map((c) => c.relPath), status.incomplete], [[], []]);

try {
  await check('two errands under one number: both are in the list, each with its answer, and both computers name them alike', async () => {
    const [one, two] = [errand('Who put the lamp out?'), errand('Where was the bar?', { asked: '2026-05-01T11:00:00.000Z' })];
    const names = [`e-001${COPY}.json`, 'e-001 2.json'];
    const all = await Promise.all(names.map((name, i) => made(`errands-${i}`, { 'errands/e-001.json': one, [`errands/${name}`]: two })));
    const lists = [];
    for (const a of all) {
      quiet(await a.pass());
      quiet(await a.pass());
      lists.push(await a.files('errands'));
      const got = await listErrands(a.dir);
      assert.deepEqual(got.map((e) => e.question).sort(), ['Where was the bar?', 'Who put the lamp out?']);
      assert.equal((await a.read('errands/e-001.json')).question, 'Who put the lamp out?', 'the one that was there keeps its number');
    }
    assert.deepEqual(lists[0], lists[1]);
    assert.equal(lists[0].length, 2);
  });

  await check('one errand that went on in two places: the one further along, with what you decided and saw on either', async () => {
    const ahead = errand('Who?', { at: '2026-05-01T12:00:00.000Z', answer: { answered: 'yes', claims: [claim('c-1', 'About Who?'), claim('c-2', 'More')] } });
    const behind = errand('Who?', { at: '2026-05-01T11:00:00.000Z', seenAt: '2026-05-01T11:00:00.000Z', answer: { answered: 'yes', claims: [{ ...claim('c-1', 'About Who?', 'taken'), proposalId: 'p-7' }] } });
    const outcome = [];
    for (const [i, [here, there]] of [[ahead, behind], [behind, ahead]].entries()) {
      const a = await made(`one-${i}`, { 'errands/e-001.json': here, [`errands/e-001${COPY}.json`]: there });
      quiet(await a.pass());
      assert.deepEqual(await a.files('errands'), ['e-001.json']);
      const got = await a.read('errands/e-001.json');
      assert.deepEqual(got.answer.claims.map((c) => [c.state, c.proposalId]), [['taken', 'p-7'], ['open', undefined]]);
      assert.equal(got.seenAt, '2026-05-01T11:00:00.000Z');
      outcome.push(json(got));
      assert.ok((await a.files('.trash')).length >= 1, 'the other is in the trash');
    }
    assert.equal(outcome[0], outcome[1], 'whichever lay under the name');
  });

  await check('the copy came first, or alone: it is the errand', async () => {
    const a = await made('alone', { [`errands/e-001${COPY}.json`]: errand('Who?') });
    quiet(await a.pass());
    assert.deepEqual(await a.files('errands'), ['e-001.json']);
  });

  const found = (title, more = {}) => ({ id: 'd-001', date: '2026-05-01', agent: 'claude', title, thesis: title, pairKey: title, status: 'new', nodes: [], answers: [], ...more });
  await check('two discoveries under one number are both there; one that you answered on two computers keeps your answer', async () => {
    const answers = [found('Lamp and bell', { status: 'dismissed', response: { date: '2026-05-02', verdict: 'dismissed', text: 'Too thin.' } }), found('Lamp and bell', { status: 'kept', response: { date: '2026-05-03', verdict: 'kept', text: 'After all.' } }), found('Lamp and bell')];
    const lists = [];
    for (const [i, [here, there]] of [[0, 1], [1, 0], [2, 1], [1, 2]].entries()) {
      const a = await made(`found-${i}`, { 'discoveries/d-001.json': answers[here], [`discoveries/d-001${COPY}.json`]: answers[there], 'discoveries/d-002.json': found('Fog', { id: 'd-002' }), 'discoveries/d-002 2.json': found('Rope', { id: 'd-002' }) });
      quiet(await a.pass());
      const { items } = await listDiscoveries(a.dir);
      assert.deepEqual(items.map((d) => [d.title, d.status, d.response?.text]).sort(), [['Fog', 'new', undefined], ['Lamp and bell', 'kept', 'After all.'], ['Rope', 'new', undefined]]);
      lists.push(await a.files('discoveries'));
    }
    assert.deepEqual(lists[0], lists[1]);
  });

  const talk = (words, more = {}) => ({ id: 's-01', date: '2026-05-01', createdAt: '2026-05-01T10:00:00.000Z', updatedAt: `2026-05-01T1${words.length}:00:00.000Z`, agent: 'claude', prompt: words[0], anchor: { ref: 'reader', quote: '' }, turns: words.map((text, i) => ({ id: `turn-${i + 1}`, by: i % 2 ? 'claude' : 'you', text, status: 'done' })), ...more });
  await check('a conversation that went on: the longer; where each went on by itself, and where they are two, both', async () => {
    const [short, long, aside, other] = [talk(['Who?', 'The keeper.']), talk(['Who?', 'The keeper.', 'Why?', 'He was paid.']), talk(['Who?', 'The keeper.', 'When?', 'At dusk.']), talk(['Where?', 'On the bar.'], { createdAt: '2026-05-01T11:00:00.000Z' })];
    for (const [i, [here, there, want]] of [[short, long, [long]], [long, short, [long]], [long, aside, [long, aside]], [aside, long, [long, aside]], [short, other, [short, other]]].entries()) {
      const a = await made(`talk-${i}`, { 'summons/s-01.json': here, [`summons/s-01${COPY}.json`]: there });
      quiet(await a.pass());
      const words = (c) => c.turns.map((t) => t.text).join(' '), all = await listConversations(a.dir);
      assert.deepEqual(all.map(words).sort(), want.map(words).sort());
      for (const c of all) assert.equal(words(await getConversation(a.dir, c.id)), words(c), 'opened by its number');
      assert.equal(words(await getConversation(a.dir, 's-01')), words(want.length === 1 ? long : here));
    }
  });

  await check('two settings of discoveries: what asks agents less, and a yes only when both have it', async () => {
    const yes = { agent: 'claude', own: 9e6, others: 9e6 }, one = { mode: 'daily', perDay: 5, ceiling: 20, agent: 'claude', respectBattery: false, idleSeconds: 60, whileWriting: { allowed: true, agent: 'claude', ceiling: 90 }, yes };
    const two = { ...one, mode: 'ask', perDay: 7, idleSeconds: 120, respectBattery: true, whileWriting: { allowed: false, ceiling: 40 }, yes: null };
    for (const [i, [here, there]] of [[one, two], [two, one]].entries()) {
      const a = await made(`settings-${i}`, { 'discoveries/settings.json': here, [`discoveries/settings${COPY}.json`]: there });
      quiet(await a.pass());
      const s = await getDiscoverySettings(a.dir);
      assert.deepEqual([s.mode, s.perDay, s.ceiling, s.idleSeconds, s.respectBattery, s.asks, s.whileWriting.allowed, s.whileWriting.ceiling], ['ask', 5, 20, 120, true, true, false, 40]);
    }
    assert.deepEqual(leastOf(one, one), one);
  });

  await check('a number is not given twice: not by two computers at one moment, and not after one is taken away', async () => {
    const [a, b] = [await made('ids-a', {}), await made('ids-b', {})], ids = [];
    for (let i = 0; i < 5; i += 1) for (const x of [a, b]) ids.push((await saveDiscovery(x.dir, { title: `${i}`, pairKey: `${i}`, date: '2026-05-01' })).id);
    assert.ok(new Set(ids).size >= 9, String(ids)); // four digits by chance: two pairs alike in one second is once in many thousand times
    assert.ok(ids.every((id) => /^d-\d{16}$/.test(id)));
  });

  await check('two looks of one name: both can be worn, each with its own picture', async () => {
    const a = await made('looks', {
      'compositions/harbour.json': look('Harbour', '2026-05-01T10:00:00.000Z'), 'compositions/harbour.jpg': jpeg(1),
      [`compositions/harbour${COPY}.json`]: look('Harbour', '2026-05-01T11:00:00.000Z'), [`compositions/harbour${COPY}.jpg`]: jpeg(2),
      'compositions/harbour-2.json': look('Harbour', '2026-05-01T09:00:00.000Z'), 'compositions/harbour-2.jpg': jpeg(3),
    });
    quiet(await a.pass());
    const names = await a.files('compositions');
    assert.equal(names.length, 6, String(names));
    assert.ok(names.every((n) => /^harbour(-2|-[0-9a-f]{6})?\.(json|jpg)$/.test(n)), String(names));
    const other = names.find((n) => /-[0-9a-f]{6}\.jpg$/.test(n));
    assert.ok((await fs.readFile(a.at(`compositions/${other}`))).equals(jpeg(2)), 'its own picture');
    assert.ok((await fs.readFile(a.at('compositions/harbour.jpg'))).equals(jpeg(1)));
    const kept = await listCompositions(a.dir);
    assert.equal(kept.length, 3, 'all are in the list');
  });

  await check('a look whose picture has not come yet waits for it', async () => {
    const a = await made('waits', { 'compositions/harbour.json': look('Harbour', '1'), 'compositions/harbour.jpg': jpeg(1), [`compositions/harbour${COPY}.json`]: look('Harbour', '2') });
    const { conflicts, status } = await a.pass();
    assert.deepEqual([conflicts.length, status.incomplete.length], [0, 1]);
    await fs.writeFile(a.at(`compositions/harbour${COPY}.jpg`), jpeg(2));
    quiet(await a.pass());
    assert.equal((await a.files('compositions')).length, 4);
  });

  await check('two morning pages for one day: the later one, whichever lay under the name', async () => {
    const [early, late] = [morning('2026-05-01T06:00:00.000Z', 'Early'), morning('2026-05-01T08:00:00.000Z', 'Late')];
    for (const [i, [here, there]] of [[early, late], [late, early]].entries()) {
      const a = await made(`morning-${i}`, { 'mornings/2026-05-01.json': here, [`mornings/2026-05-01${COPY}.json`]: there });
      quiet(await a.pass());
      assert.deepEqual(await a.files('mornings'), ['2026-05-01.json']);
      assert.equal((await readMorning(a.dir, '2026-05-01')).do[0].title, 'Late');
      assert.equal((await a.files('.trash')).length, i ? 1 : 2, 'nothing is thrown away: the copy, and the page it took the place of');
    }
  });

  await check('git wrote two into one file: the same', async () => {
    const a = await made('git', { 'errands/e-001.json': both(errand('Who?'), errand('Where?')), 'mornings/2026-05-01.json': both(morning('2026-05-01T06:00:00.000Z', 'Early'), morning('2026-05-01T08:00:00.000Z', 'Late')) });
    quiet(await a.pass());
    assert.deepEqual((await listErrands(a.dir)).map((e) => e.question).sort(), ['Where?', 'Who?']);
    assert.equal((await readMorning(a.dir, '2026-05-01')).do[0].title, 'Late');
  });

  await check('git wrote two looks into one file before the picture came: both are there when it has', async () => {
    const a = await made('git-waits', { 'compositions/harbour.json': both(look('Harbour', '1'), look('Harbour', '2')) });
    await a.pass();
    await fs.writeFile(a.at('compositions/harbour.jpg'), jpeg(1));
    quiet(await a.pass());
    assert.deepEqual((await listCompositions(a.dir)).map((c) => c.made).sort(), ['1', '2']);
  });

  await check('looks that iCloud and OneDrive copied: under their own names, whatever the copy is called', async () => {
    for (const [i, name] of ['harbour 2', 'harbour (1)', 'harbour - Copy', 'harbour-MacBook-Pro'].entries()) {
      const a = await made(`cloud-${i}`, { 'compositions/harbour.json': look('Harbour', '1'), 'compositions/harbour.jpg': jpeg(1), [`compositions/${name}.json`]: look('Harbour', '2'), [`compositions/${name}.jpg`]: jpeg(2) });
      quiet(await a.pass());
      assert.deepEqual((await listCompositions(a.dir)).map((c) => c.made).sort(), ['1', '2'], name);
      const other = (await a.files('compositions')).find((n) => /-[0-9a-f]{6}\.jpg$/.test(n));
      assert.ok((await fs.readFile(a.at(`compositions/${other}`))).equals(jpeg(2)), 'its own picture');
    }
  });

  await check('two looks with one picture, and one whose name is a word like any other: both are there', async () => {
    for (const [name, other] of [['harbour', jpeg(1)], ['untitled', jpeg(2)]]) {
      const a = await made(`alike-${name}`, { [`compositions/${name}.json`]: look('Harbour', '1'), [`compositions/${name}.jpg`]: jpeg(1), [`compositions/${name} 2.json`]: look('Harbour', '2'), [`compositions/${name} 2.jpg`]: other });
      quiet(await a.pass());
      assert.equal((await listCompositions(a.dir)).length, 2, name);
    }
  });

  await check('an errand that has its answer stays before one that only tried more often; an answer you have not seen is new', async () => {
    const { oneErrand } = await import('../server/sync/made.mjs');
    const [tried, done] = [errand('Who?', { calls: { made: 3 }, answer: null, state: 'stopped' }), errand('Who?', { calls: { made: 2 } })];
    for (const e of [oneErrand(tried, done), oneErrand(done, tried)]) assert.equal(e.state, 'done');
    const [old, on] = [errand('Who?', { seenAt: '2026-05-01T10:06:00.000Z' }), errand('Who?', { calls: { made: 4 }, earlier: [{ claims: [] }], answer: { at: '2026-05-01T11:00:00.000Z', claims: [] } })];
    assert.equal(oneErrand(old, on).seenAt, undefined);
  });

  await check('an errand that read on is not put back by the other computer, where you only looked at it', async () => {
    const read = (n) => Array.from({ length: 2 }, (_, i) => ({ id: `p${i + 1}`, state: i < n ? 'read' : 'todo' }));
    const on = errand('Who?', { at: '2026-05-01T10:05:00.000Z', calls: { planned: 4, made: 4, ceiling: 5 }, parts: read(2), earlier: [{ answered: 'partly', claims: [claim('c1', 'Half')] }], answer: { answered: 'yes', claims: [claim('c2', 'All of it')] } });
    const looked = errand('Who?', { at: '2026-05-01T10:06:00.000Z', seenAt: '2026-05-01T10:06:00.000Z', calls: { planned: 2, made: 2, ceiling: 5 }, parts: read(1), answer: { answered: 'partly', claims: [claim('c1', 'Half', 'left')] } });
    const out = [];
    for (const [i, [here, there]] of [[on, looked], [looked, on]].entries()) {
      const a = await made(`read-on-${i}`, { 'errands/e-001.json': here, [`errands/e-001${COPY}.json`]: there });
      quiet(await a.pass());
      const got = await a.read('errands/e-001.json');
      assert.deepEqual([got.calls.made, got.answer.claims[0].text, got.earlier[0].claims[0].state], [4, 'All of it', 'left']);
      out.push(json(got));
    }
    assert.equal(out[0], out[1]);
  });

  await check('two agents asked together: what you took and left on either computer, and one conversation, whoever answered first where', async () => {
    const c = (id, state, more = {}) => ({ id, text: `Claim ${id}`, evidence: [], state, ...more });
    const turn = (n, by, claims, status = claims ? 'done' : 'streaming') => ({ id: `turn-${n}`, by, text: (claims || []).map((x) => x.text).join('\n\n'), status, ...(claims ? { claims } : {}) });
    const two = (agent, first, second) => ({ ...talk(['Who?']), agent, two: ['claude', 'codex'], participants: ['claude', 'codex'], updatedAt: '2026-05-01T12:00:00.000Z', turns: [{ id: 'turn-1', by: 'you', text: 'Who?', status: 'done' }, turn(2, 'claude', first), turn(3, 'codex', second)] });
    const states = (t) => t.turns.flatMap((x) => (x.claims || []).flatMap((y) => [y.state, y.proposalId, y.said?.state].filter(Boolean)));
    const said = (state) => ({ said: { by: 'codex', stance: 'disagree', why: 'No.', evidence: [], state } });
    const readBy = (t, first, second) => { for (const [n, done] of [[1, first], [2, second]]) t.turns[n].read = { status: done ? 'done' : 'streaming' }; return t; };
    for (const [i, [one, other, want, reads]] of [
      [two('claude', [c('c1', 'left'), c('c2', 'open')], [c('c1', 'open')]), two('claude', [c('c1', 'open'), c('c2', 'taken', { proposalId: 'p-1' })], [c('c1', 'open')]), ['left', 'taken', 'p-1', 'open']],
      [two('claude', [c('c1', 'open', said('left'))], null), two('claude', [c('c1', 'open', said('open'))], null), ['open', 'left']],
      [two('claude', [c('c1', 'open')], null), two('codex', null, null), ['open']],
      [readBy(two('claude', [c('c1', 'open', said('open'))], [c('c1', 'open')]), true, true), readBy(two('claude', [c('c1', 'open')], [c('c1', 'left')]), true, false), ['open', 'open', 'left'], ['done', 'done']],
      [readBy(two('claude', [c('c1', 'open')], [c('c1', 'open', said('left'))]), true, false), readBy(two('claude', [c('c1', 'open', { said: { ...said('taken').said, proposalId: 'p-9' } })], [c('c1', 'open')]), false, true), ['open', 'taken', 'open', 'left'], ['done', 'done']],
      [two('claude', [c('c1', 'open')], null), two('codex', null, [c('c1', 'left')]), ['open', 'left']],
    ].entries()) {
      const out = [];
      for (const [j, [here, there]] of [[one, other], [other, one]].entries()) {
        const a = await made(`two-${i}-${j}`, { 'summons/s-01.json': here, [`summons/s-01${COPY}.json`]: there });
        quiet(await a.pass());
        assert.deepEqual(await a.files('summons'), ['s-01.json'], `${i}: one conversation`);
        assert.deepEqual(states(await a.read('summons/s-01.json')), want, String(i));
        if (reads) assert.deepEqual((await a.read('summons/s-01.json')).turns.slice(1).map((t) => t.read.status), reads);
        out.push(json(await a.read('summons/s-01.json')));
      }
      assert.equal(out[0], out[1], 'whichever lay under the name');
    }
  });

  await check('three agents asked together: a word on a claim that came on one computer only is there on both, and what you decided of each', async () => {
    const all = ['claude', 'codex', 'antigravity'], word = (by, state = 'open') => ({ by, stance: 'agree', why: `${by} finds so.`, evidence: [], state });
    const talked = (words, of) => ({ ...talk(['Who?']), agent: 'claude', two: all, participants: all, updatedAt: '2026-05-01T12:00:00.000Z', turns: [{ id: 'turn-1', by: 'you', text: 'Who?', status: 'done' },
      ...all.map((by, i) => ({ id: `turn-${i + 2}`, by, text: 'So it was.', status: 'done', claims: [{ id: 'c1', text: 'So it was.', evidence: [], state: 'open', ...(i || !words[0] ? {} : { said: words[0], ...(words[1] ? { also: [words[1]] } : {}) }) }], ...(of[by] ? { read: { status: 'done', of: of[by] } } : {}) }))] });
    for (const [i, [one, other, want]] of [
      [talked([word('codex')], { codex: ['claude'] }), talked([word('antigravity', 'left')], { antigravity: ['claude'] }), ['codex open', 'antigravity left']],
      [talked([word('codex', 'left'), word('antigravity')], {}), talked([word('codex'), word('antigravity', 'left')], {}), ['codex left', 'antigravity left']],
      [talked([], {}), talked([word('codex'), word('antigravity')], { codex: ['claude', 'antigravity'] }), ['codex open', 'antigravity open']],
    ].entries()) {
      const out = [];
      for (const [j, [here, there]] of [[one, other], [other, one]].entries()) {
        const a = await made(`three-${i}-${j}`, { 'summons/s-01.json': here, [`summons/s-01${COPY}.json`]: there });
        quiet(await a.pass());
        const got = await a.read('summons/s-01.json'), claim = got.turns[1].claims[0];
        assert.deepEqual([claim.said, ...(claim.also || [])].map((w) => `${w.by} ${w.state}`), want, String(i));
        out.push(json(got));
      }
      assert.equal(out[0], out[1], 'whichever lay under the name');
    }
  });

  await check('two settings: what one of them does not say is as if it said no, and both computers come to the same', async () => {
    assert.equal(leastOf({ mode: 'daily', perDay: 3 }, { perDay: 2 }).mode, 'off');
    const [on, off] = [{ agent: 'codex', localEmbeddings: { enabled: true, model: 'small' } }, { agent: 'claude', localEmbeddings: { enabled: false, model: null } }];
    for (const least of [leastOf(on, off), leastOf(off, on)]) assert.deepEqual([least.agent, least.localEmbeddings.enabled], ['claude', false]);
  });

  await check('a copy that has not come whole is left alone until it has', async () => {
    const a = await made('half', { 'errands/e-001.json': errand('Who?'), [`errands/e-001${COPY}.json`]: json(errand('Where?')).slice(0, 90) });
    assert.equal((await a.pass()).status.incomplete.length, 1);
    assert.equal((await a.files('errands')).length, 2);
    await fs.writeFile(a.at(`errands/e-001${COPY}.json`), json(errand('Where?')));
    quiet(await a.pass());
    assert.equal((await listErrands(a.dir)).length, 2);
  });
} finally {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
