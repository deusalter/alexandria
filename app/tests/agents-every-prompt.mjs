#!/usr/bin/env node
// Every prompt in the app, each asked for once of a stand-in, over a made-up archive with a comment (<!-- … --> and %%…%%) in every
// place where a person writes. What the stand-in gets, and what is written down as sent, is the text and never a comment: each
// comment holds a word of its own (zqqz…). Whoever adds a prompt adds it here: the last check counts them in the code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setTwoFreeMemory } from '../server/agents/two.mjs';
import { resetAgentRunner, setAgentRunner } from '../server/arrange.mjs';
import { answerContestedDiscovery, judgeCandidate } from '../server/connections/judge.mjs';
import { findStart, lookFromStart, readIdeas } from '../server/connections/look.mjs';
import { updateDiscoverySettings } from '../server/connections/store.mjs';
import { resolveArchiveRefText } from '../server/connections/units.mjs';
import { findWhileWriting } from '../server/connections/while-writing.mjs';
import { startServer } from '../server/index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { stillQuoted } from '../server/memory/as-given.mjs';
import { ensureNoteIndexReady } from '../server/notes/index-db.mjs';
import { composeMorning } from '../server/morning.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { createProject, createResearchNote } from '../server/scholar/notes.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 1800)}`); } };
const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-every-prompt-')));
const put = (rel, data) => { const at = path.join(dir, rel); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof data === 'string' ? data : JSON.stringify(data)); };
/** Words with a comment of each kind in them. */
const both = (s) => `<!-- zqqz${s}html --> %%zqqz${s}line%%`;

// ---- the archive: ropes, tides and lamps, so that one thing is near another ----
const ROPE = 'Every ferryman on the lower river keeps his savings in rope and timber, for a man who owns his crossing never waits upon another for his bread.';
const TOLL = 'The toll keeper grew rich by standing still, and the travellers who hurried past him had nothing at the end but worn shoes and a long account of roads.';
const MARGIN = 'Owning the rope matters more than any wage, because then nobody can tell the ferryman when he has to stop his crossing.';
const DAY = 'I think that owning the tools of my own trade, my rope and my timber, matters more to me than any wage that another could pay.';
const NOTE = 'A ferryman who owns his rope owns his crossing, and whoever owns the crossing waits upon nobody for his bread in winter.';
const CHAPTER = 'Mara kept her savings in rope and timber, because whoever owns the crossing never has to wait upon another for bread.';
await ensureArchiveLayout(dir);
const book = (id, title, blocks, more = {}) => {
  put(`books/w-${id}/meta.json`, { id: `w-${id}`, title, author: 'Nobody Known', year: 1702, textIds: [`t-${id}-1`], anchorTexts: [`t-${id}-1`], ...more });
  put(`books/w-${id}/text/001.json`, { id: `t-${id}-1`, workId: `w-${id}`, n: 1, title: 'One', form: 'prose', footnotes: [], blocks: blocks.map((text, i) => ({ id: `t-${id}-1:${i + 1}`, n: i + 1, kind: 'p', text })) });
};
book('ferry', 'The Ferry', [ROPE, 'The river ran high that spring and the rope held.'], { note: `Read on the river. ${both('booknote')}` });
book('toll', 'The Toll', [TOLL, 'A keeper of tolls has no need of rope.']);
put('notes/w-ferry.jsonl', `${JSON.stringify({ id: 'a-1', date: '2026-12-20', kind: 'note', workId: 'w-ferry', textId: 't-ferry-1', target: 't-ferry-1:1', block: 't-ferry-1:1', quote: ROPE, start: 0, end: ROPE.length, note: `${MARGIN} ${both('margin')}` })}\n`);
put('memory/yours/2026-12-20-pier.md', `---\ndate: 2026-12-20\nkind: journal\ntitle: "The pier ${both('daytitle')}"\n---\n${DAY} ${both('day')}\n\n%% zqqzdayone\n\nzqqzdaytwo %%\n\nIn the evening it was still.\n`);
put('memory/notes/Rope.md', `---\ntitle: "Of rope ${both('ropetitle')}"\n---\n${NOTE}\n\nIt hangs by the door. ${both('note')} See [[Tides]].\n\n%%\nzqqzseveral [[Hidden]]\n%%\n`);
put('memory/notes/Tides.md', `---\ntitle: "The tides ${both('notetitle')}"\n---\nThe tide turns the rope twice a day.\n`);
put('memory/notes/Hidden.md', 'Nothing much.\n');
put('memory/notes/Board.canvas', `{"nodes":[{"id":"a","type":"text","text":"A card about the rope. \\u0025\\u0025zqqzcanvasline\\u0025\\u0025 \\u003c!-- zqqzcanvashtml --\\u003e"}],"edges":[]}`);
put('memory/notes/The Salt Year/People/Mara.md', `---\nborn: the river\n---\nMara keeps the rope. ${both('person')}\n`);
const MS = 'ms-salt', chapter = (n, title, text) => { put(`manuscripts/${MS}/0${n}-c.md`, text); return { id: `${MS}/0${n}`, n, title, file: `0${n}-c.md`, lastEdited: '2026-12-20', summary: `Mara stays. ${both(`summary${n}`)}` }; };
put(`manuscripts/${MS}/manuscript.json`, { id: MS, title: `The Salt Year ${both('title')}`, kind: 'novel', started: '2026-12-01', premise: `About a crossing. ${both('premise')}`, synopsis: `She stays. ${both('synopsis')}`, chapters: [
  chapter(1, `Two ropes ${both('one')}`, `${CHAPTER} ${both('text1')}\n\n%% zqqzchapterone\n\nzqqzchaptertwo %%\n\nMara was twenty, and the river was high.\n`),
  chapter(2, `The crossing ${both('two')}`, `Mara was thirty when she came back to the river. ${both('text2')}\n\nNobody asked Mara for the rope.\n`),
] });
put(`manuscripts/${MS}/belongs.json`, { folders: ['The Salt Year'] });
put('state.json', { 'last.studio': `${MS}/01`, 'last.reader': 't-ferry-1', 'place.w-ferry': { textId: 't-ferry-1', block: 't-ferry-1:2', at: 0 } });
put('discoveries/d-0001.json', { id: 'd-0001', agent: 'claude', date: '2026-12-20', status: 'new', title: 'Whoever owns the rope', thesis: 'Both say that owning the rope is worth more than a wage.', nodes: [{ ref: 't-ferry-1:1', quote: ROPE }, { ref: 'h-2026-12-20', quote: DAY }] });
put('discoveries/d-0002.json', { id: 'd-0002', agent: 'claude', date: '2026-12-20', status: 'new', title: 'zqqzfoundtitle', thesis: 'zqqzfoundthesis', nodes: [{ ref: 't-ferry-1:1', quote: ROPE }, { ref: 'h-2026-12-20', quote: `${DAY} ${both('found')}` }] });

// ---- the stand-in ----
const seen = [];
const ANSWERS = [ // the first whose words stand in the prompt
  ['what to search', '{"idea":true,"same":["A man who owns his crossing never waits upon another for his bread.","Whoever owns the rope waits upon nobody."],"against":["The toll keeper grew rich by standing still."],"recalled":[]}'],
  ['{"claims":[{"text"', JSON.stringify({ claims: [{ text: 'The ferryman keeps rope.', evidence: [{ ref: 't-ferry-1:1', quote: 'keeps his savings in rope and timber' }] }] })],
  ['You are reading something for the first time', JSON.stringify({ going_on: 'Somebody keeps rope.', who: 'Mara.', moments: [{ p: 1, quote: 'rope and timber', state: 'held', says: 'I saw it.' }], expect: 'The river.', stays: 'The rope.', about: 'Owning.' })],
  ['Somebody has read these pages', JSON.stringify({ remarks: [{ id: 1, rule: 'Say less.', verdict: 'stands', why: 'It is so.' }], bet: null, possibility: { verdict: 'stands', why: 'It is theirs.' }, kin: null, standing: null, missed: null })],
  ['Here are some pages, and a letter', '{"places":[]}'],
  ['You have read somebody', 'You let Mara keep her savings in rope and timber, and that is the whole of her before anybody has said a word about her. I would stay there longer than you do, because the river comes before we have seen her hands on it, and the hands are what the chapter is about. What does the rope weigh when it is wet?'],
  ['You wrote to somebody', '{"brought":"question","new":null,"words":"","stand":"none","says":"It weighs twice as much.","meant":null,"remark":null}'],
  ['reading unpublished pages', JSON.stringify({ seen: [{ quote: 'rope and timber', what: 'Two things.' }], bet: 'It gives up haste.', laws: [{ law: 'Things come first.', quote: 'rope and timber' }], standing: 'Won.', remarks: [{ p: 1, quote: 'rope and timber', kind: 'works', says: 'Both can be held.', rests_on: 'page' }], chief: 'The hands.', possibility: null, kin: null, question: 'What does it weigh?' })],
  ['"findings"', JSON.stringify({ findings: [{ text: 'He keeps rope.', ref: 't-ferry-1:1', quote: 'keeps his savings in rope and timber' }] })],
];
const stand = async ({ prompt, onDelta }) => { seen.push(prompt); const said = ANSWERS.find(([words]) => prompt.includes(words))?.[1] || '{"none":true}'; onDelta?.(said); return said; };
setConversationRunner(stand); setAgentRunner(stand); setTwoFreeMemory(() => 64 * 1024 ** 3);

const srv = await startServer({ archiveDir: dir, port: 0 });
const call = async (method, url, body) => {
  const res = await fetch(`http://${srv.host}:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) }), text = await res.text();
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${text.slice(0, 300)}`); return /^\s*[[{]/.test(text) ? JSON.parse(text) : text;
};
const until = async (what, is) => { const end = Date.now() + 30_000; for (;;) { const x = await what(); if (is(x)) return x; assert.ok(Date.now() < end, `it never ended: ${JSON.stringify(x).slice(0, 300)}`); await new Promise((r) => { setTimeout(r, 25); }); } };
const ledger = () => { try { return fs.readFileSync(path.join(dir, 'privacy', 'outbound.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const held = (text) => [...new Set(text.match(/zqqz[a-z0-9]+/g) || [])];
/** What fn asks for: at least `least` prompts, in one of which each of these words stands, with no comment in them or in the record. */
const asks = (name, words, fn, least = 1) => check(name, async () => {
  const from = seen.length, was = ledger().length; await fn(); const got = seen.slice(from), all = got.join('\n');
  assert.ok(got.length >= least, `${got.length} prompts`); for (const w of words) assert.ok(all.includes(w), `“${w}” is not in it: ${all.slice(0, 3000)}`);
  assert.deepEqual(held(all), [], all.split('\n').filter((l) => l.includes('zqqz')).join('\n').slice(0, 900)); assert.deepEqual(held(JSON.stringify(ledger().slice(was))), [], 'what is written down as sent');
});

try {
  const talk = (anchor, prompt = 'What does this say?') => call('POST', '/api/conversations', { agent: 'claude', prompt, ...(anchor && { anchor }) });
  await asks('a conversation about a passage, and about nothing in particular', ['keeps his savings', 'What does this say?'], async () => { await talk({ textId: 't-ferry-1', block: '1' }); await talk(null); }, 2);
  await asks('a quick question at a passage', ['keeps his savings'], async () => {
    await call('POST', '/api/conversations', { agent: 'claude', quick: true, ephemeral: true, prompt: 'Who?', anchor: { textId: 't-ferry-1', block: 't-ferry-1:1', quote: ROPE } });
  });
  await asks('an explanation of a passage with open margin notes', ['keeps his savings', 'Owning the rope'], async () => {
    await call('POST', '/api/conversations', { agent: 'claude', anchor: { workId: 'w-ferry', textId: 't-ferry-1', block: 't-ferry-1:1', quote: ROPE }, explain: { depth: 'brief', pageEnd: { textId: 't-ferry-1', block: 't-ferry-1:2' } } });
  });
  await asks('a conversation about a chapter, a day, a margin note, a note and a canvas', ['Mara kept her savings', 'Owning the rope', 'owns his rope', 'A card about', 'The tide turns'], async () => {
    for (const anchor of [{ ref: `${MS}/01`, quote: `${CHAPTER} ${both('text1')}` }, { ref: 'h-2026-12-20' }, { ref: 'a-1', quote: `${MARGIN} ${both('margin').slice(0, -3)}` }, { ref: 'note:Rope.md' }, { ref: 'note:Board.canvas' }, { ref: 'note:Tides.md' }]) await talk(anchor);
  }, 6);
  await asks('where two answers part', ['What does this say?'], async () => {
    put('summons/s-900.json', { id: 's-900', date: '2026-12-20', agent: 'claude', participants: ['claude', 'codex'], anchor: { ref: `${MS}/01`, quote: 'Mara kept her savings' }, prompt: 'What does this say?', turns: [{ id: 'turn-1', by: 'you', text: 'What does this say?', status: 'done' }, { id: 'turn-2', by: 'claude', text: 'That she stays.', status: 'done' }, { id: 'turn-3', by: 'codex', text: 'That she leaves.', status: 'done' }] });
    await call('POST', '/api/conversations/s-900/crux', {});
  });
  await asks('two agents on one question', ['Who keeps rope?', 'keeps his savings'], async () => {
    const was = seen.length, { conversation } = await call('POST', '/api/two', { agents: ['claude', 'codex'], prompt: 'Who keeps rope?', works: ['w-ferry'], anchor: { ref: `${MS}/01`, quote: `${CHAPTER} ${both('text1')}` } });
    await until(() => call('GET', `/api/conversations/${conversation.id}`), (x) => seen.length >= was + 4 && (x.conversation || x).turns.every((t) => t.status !== 'streaming'));
  }, 4);
  await asks('an errand through a book and your draft', ['Who keeps rope?', 'keeps his savings', 'Mara kept her savings', 'The Salt Year', 'Two ropes'], async () => {
    const { errand } = await call('POST', '/api/errands', { agent: 'claude', question: 'Who keeps rope?', works: ['w-ferry', MS], anchor: { ref: `${MS}/01`, quote: `${CHAPTER} ${both('text1')}` } });
    await until(() => call('GET', `/api/errands/${errand.id}`), (x) => !['waiting', 'running', 'reading'].includes((x.errand || x).status || (x.errand || x).state));
  }, 2);
  await asks('what an agent reads to remember it', ['Mara'], () => call('POST', '/api/agent-memory/read', { agent: 'claude' }));
  await asks('an arrangement of the page, and of the morning page', ['Mara kept her savings', 'Two ropes', 'owning the tools', 'Owning the rope'], async () => {
    for (const place of ['studio', 'reader', 'morning']) await call('POST', '/api/arrange', { agent: 'claude', request: 'Make it quieter.', place, state: { openText: { id: `${MS}/01`, title: `Two ropes ${both('one')}`, workTitle: `The Salt Year ${both('title')}` }, selection: `Mara kept her savings ${both('text1')}`, supportedVerbs: ['morning.compose', 'library.pull'] } });
  }, 3);
  await asks('a composition of the graph', [], () => call('POST', '/api/compositions/ask', { agent: 'claude', graph: 'planet', picture: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]).toString('base64') }));

  await updateDiscoverySettings(dir, { mode: 'ask', ceiling: 100, whileWriting: { allowed: true, ceiling: 100 } });
  const archive = await loadArchive(dir), MINE = ['a-1', 'h-2026-12-20', 'note:Rope.md', `${MS}/01`];
  await asks('a look for something near a passage, from each place where you write', ['Owning the rope', 'owning the tools', 'owns his rope', 'Mara kept her savings', '[1]'], async () => {
    for (const ref of MINE) { const start = await findStart(dir, ref); assert.ok(start, `nothing to begin with in ${ref}`); await lookFromStart(dir, archive, start, {}); }
    const starts = (await Promise.all(MINE.map((ref) => findStart(dir, ref)))); await readIdeas(dir, starts);
  }, 6);
  await asks('the judging of a pair', ['Owning the rope', 'owning the tools', 'owns his rope', 'Mara kept her savings'], async () => {
    for (const ref of MINE) await judgeCandidate(dir, archive, { left: { ref, start: 0, end: 60 }, right: { ref: 't-toll-1:1', start: 0, end: 60 }, signal: 'bears-on' });
  }, 4);
  await asks('the answer to somebody who contests a discovery', ['Owning the rope', 'owning the tools', 'owns his rope', 'Mara kept her savings', 'I doubt it.'], async () => {
    for (const ref of MINE) { const said = resolveArchiveRefText(archive, ref, dir).text, quote = said.trim().slice(0, 60);
      const { reason } = await answerContestedDiscovery(dir, archive, { id: 'd-0002', agent: 'claude', title: 'Rope', thesis: 'Both speak of rope.', status: 'contested', response: { text: 'I doubt it.' }, nodes: [{ ref, quote, start: said.indexOf(quote), end: said.indexOf(quote) + 60 }, { ref: 't-toll-1:1', quote: TOLL.slice(0, 60), start: 0, end: 60 }] }); assert.ok(!/no longer|not found/i.test(reason || ''), reason); }
  }, 4);
  await asks('while you write', ['She would rather have ropes', '[1]'], async () => {
    const r = await findWhileWriting(dir, { manuscriptId: MS, chapterId: `${MS}/02`, paragraph: `She would rather have ropes that are hers than be paid by the month, since with her own boat there is no one to ask for leave. ${both('typing')}`, sync: true }); assert.ok(!r.agentSkippedReason || r.agentSkippedReason === 'malformed', r.agentSkippedReason);
  }, 2);
  await asks('suggestions for a draft', ['The Salt Year', 'Two ropes', 'Mara kept her savings', 'Mara was thirty'], () => call('POST', `/api/manuscripts/${MS}/suggestions/ask`, { agent: 'claude', ask: 'Make it shorter.' }));
  await asks('what disagrees in a draft', ['The Salt Year', 'Mara was twenty', 'Mara was thirty'], () => call('POST', `/api/manuscripts/${MS}/disagreements/ask`, { agent: 'claude', name: 'Mara' }));
  await asks('work asked of an agent, on a chapter, a page and the whole novel, and what goes on from it', ['The Salt Year', 'Two ropes', 'Mara kept her savings', 'Mara keeps the rope', 'Mara stays.'], async () => {
    let after; for (const about of [{ n: 1 }, { path: 'The Salt Year/People/Mara.md' }, {}, { n: 2 }]) {
      const { asked } = await call('POST', `/api/manuscripts/${MS}/asked`, { agent: 'claude', ask: 'Read it once.', about, ...(after && { after }) }); after = asked.id;
      await until(() => call('GET', `/api/manuscripts/${MS}/asked/${after}`), (x) => x.asked.state !== 'running');
    }
  }, 4);
  await asks('your pages read: by a stranger, an editor and a doubter, the letter, and the talk about it', ['The Salt Year', 'Two ropes', 'Mara kept her savings', 'Mara stays.', 'It is about owning.', 'Is it slow?', 'What does wet rope weigh?'], async () => {
    await call('POST', `/api/manuscripts/${MS}/poetics`, { says: `It is about owning. ${both('meant')}` });
    const at = `/api/manuscripts/${MS}/letters`, over = async (id) => (await until(() => call('GET', `${at}/${id}`), (x) => x.letter.state !== 'running')).letter;
    const { letter } = await call('POST', at, { agent: 'claude', about: { chapters: [1] }, ask: `Is it slow?` }), got = await over(letter.id); assert.equal(got.state, 'done', JSON.stringify(got).slice(0, 600));
    await call('POST', `${at}/${letter.id}/say`, { text: `What does wet rope weigh?` }); await until(() => call('GET', `${at}/${letter.id}`), (x) => x.letter.talk.every((t) => t.state !== 'running'));
  }, 6);
  await asks('the morning page', ['Mara kept her savings', 'owning the tools', 'Owning the rope'], () => composeMorning(dir, { day: '2026-12-24' }));
  await asks('a cell of a reading table', ['Who keeps rope?', 'It is the ferryman.', 'keeps his savings'], async () => {
    const project = await createProject(dir, { title: `Ropes ${both('project')}` }), q = await createResearchNote(dir, project.id, { kind: 'question', title: `Who keeps rope? ${both('question')}` });
    await createResearchNote(dir, project.id, { kind: 'claim', title: `It is the ferryman. ${both('claim')}`, parentId: q.id });
    await call('POST', `/api/scholar/projects/${project.id}/table/propose?stream=0`, { agent: 'claude', confirm: true, cells: [{ rowKey: 'w-ferry', questionId: q.id }] });
  });

  // ---- words that were quoted, and put in a comment afterwards ----
  const LATER = { note: 'The keeper of the zqqzlaternote locks the gate at nine.', canvas: 'A card on which zqqzlatercanvas stands for the winter.', day: 'I walked to zqqzlaterday and back before it was light.', margin: 'He means zqqzlatermargin here and not the river itself.', chapter: 'Mara buried zqqzlaterchapter under the third step.' };
  const AT = { note: 'note:Later.md', canvas: 'note:Later.canvas', day: 'h-2026-12-21', margin: 'a-2', chapter: `${MS}/02` }, chapterFile = `manuscripts/${MS}/02-c.md`, chapterWas = fs.readFileSync(path.join(dir, chapterFile), 'utf8'), marks = fs.readFileSync(path.join(dir, 'notes/w-ferry.jsonl'), 'utf8');
  const lay = async (as) => {
    put('memory/notes/Later.md', `---\ntitle: Later\n---\nIt is late.\n\n${as(LATER.note)}\n`); put('memory/notes/Later.canvas', { nodes: [{ id: 'a', type: 'text', text: as(LATER.canvas) }], edges: [] }); put(chapterFile, `${chapterWas}\n${as(LATER.chapter)}\n`);
    put('memory/yours/2026-12-21-walk.md', `---\ndate: 2026-12-21\nkind: journal\ntitle: A walk\n---\n${as(LATER.day)}\n\nThen it rained.\n`);
    put('notes/w-ferry.jsonl', `${marks}${JSON.stringify({ id: 'a-2', date: '2026-12-21', kind: 'note', workId: 'w-ferry', textId: 't-ferry-1', target: 't-ferry-1:2', block: 't-ferry-1:2', quote: 'the rope held', note: as(LATER.margin) })}\n`); await ensureNoteIndexReady(dir, { force: true });
  };
  const discovery = (what) => ({ id: `d-91${Object.keys(AT).indexOf(what)}`, agent: 'claude', date: '2026-12-21', status: 'new', title: `Of zqqzlater${what}`, thesis: `Both speak of zqqzlater${what}.`, nodes: [{ ref: AT[what], quote: LATER[what] }, { ref: 't-toll-1:1', quote: TOLL }] });
  const thread = (what) => ({ id: `s-91${Object.keys(AT).indexOf(what)}`, date: '2026-12-21', agent: 'claude', participants: ['claude'], anchor: { ref: AT[what], quote: LATER[what] }, prompt: 'What is it?', turns: [{ id: 'turn-1', by: 'you', text: 'What is it?', status: 'done' }, { id: 'turn-2', by: 'claude', text: 'A sentence.', status: 'done' }] });
  const kept = [{ claim: 'He writes.', evidence: Object.keys(AT).map((what) => ({ ref: AT[what], quote: LATER[what], note: LATER[what] })) }], onDisk = () => { for (const f of fs.readdirSync(path.join(dir, 'discoveries'))) if (/^d-/.test(f)) fs.rmSync(path.join(dir, 'discoveries', f)); };
  /** Every way in which a quotation from there goes out again; gives the words of LATER that did, and those in the record. */
  const again = async (what) => {
    fs.rmSync(path.join(dir, 'discoveries', 'usage.jsonl'), { force: true }); onDisk(); put(`discoveries/${discovery(what).id}.json`, discovery(what)); put(`summons/${thread(what).id}.json`, thread(what)); const from = seen.length, was = ledger().length, now = await loadArchive(dir);
    await composeMorning(dir, { day: '2026-12-25' }); await call('POST', '/api/arrange', { agent: 'claude', request: 'Make it quieter.', place: 'morning', state: { supportedVerbs: ['morning.compose'] } }); const morning = held(seen.slice(from).join('\n'));
    await answerContestedDiscovery(dir, now, { ...discovery(what), status: 'contested', response: { text: 'I doubt it.' } }); await judgeCandidate(dir, now, { left: { ref: AT[what], start: 0, end: 200 }, right: { ref: 't-toll-1:1', start: 0, end: 60 }, signal: 'bears-on' }).catch(() => {});
    await call('POST', '/api/conversations', { agent: 'claude', prompt: 'And then?', threadId: thread(what).id }); return { morning, all: held(seen.slice(from).join('\n') + JSON.stringify(ledger().slice(was))) };
  };
  await check('a quotation that was kept goes out while it stands open, and no more once it is in a comment', async () => {
    await lay((s) => s); await updateDiscoverySettings(dir, { ceiling: 100 });
    const quiet = []; for (const what of Object.keys(AT)) if (!(await again(what)).all.includes(`zqqzlater${what}`)) quiet.push(what); assert.deepEqual(quiet, [], 'open, and missing from all the prompts');
    assert.deepEqual((await stillQuoted(dir, kept))[0].evidence.map((e) => e.quote), Object.values(LATER));
    for (const [name, as] of [['%%', (s) => `%%${s}%%`], ['a part of it', (s) => s.replace(/zqqz\w+/, (w) => `<!-- ${w} -->`)]]) {
      await lay(as); for (const what of Object.keys(AT)) assert.deepEqual((await again(what)).all, [], `${what}, ${name}`);
      assert.deepEqual((await stillQuoted(dir, kept))[0].evidence, Object.values(AT).map((ref) => ({ ref })), name);
    }
  });
  await check('nor when it can not be looked up any more', async () => {
    await lay((s) => s); for (const f of ['memory/notes/Later.md', 'memory/notes/Later.canvas', 'memory/yours/2026-12-21-walk.md']) fs.rmSync(path.join(dir, f)); put('notes/w-ferry.jsonl', marks); put(chapterFile, chapterWas);
    for (const what of Object.keys(AT)) assert.deepEqual((await again(what)).morning, [], what); assert.ok((await stillQuoted(dir, kept))[0].evidence.every((e) => e.ref && !e.quote && !e.note));
  });
  await check('what an agent wrote down for itself comes back to it without such a quotation', async () => {
    await lay((s) => s); const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' }), use = async (name, args) => (await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result.content.map((c) => c.text).join('\n');
    const said = await use('add_own_memory', { kind: 'interpretation', claim: 'The keeper locks the gate at nine.', about: 'work', evidence: [{ ref: AT.note, quote: LATER.note }] }); assert.ok((await use('list_own_memory', {})).includes('zqqzlaternote'), said);
    await lay((s) => `%%${s}%%`); const was = ledger().length, list = await use('list_own_memory', {}); assert.deepEqual(held(list + JSON.stringify(ledger().slice(was))), []); await mcp.close?.();
    const evidence = [{ ref: AT.note, quote: LATER.note, note: `He says: ${LATER.note}` }], told = (claim) => stillQuoted(dir, [{ id: 'm-1', claim, evidence }]);
    assert.deepEqual(await told('It is early work.'), [{ id: 'm-1', claim: 'It is early work.', evidence: [{ ref: AT.note }] }]); assert.deepEqual(await told('Of zqqzlaternote.'), []);
    await lay((s) => s); assert.deepEqual(await told('Of zqqzlaternote.'), [{ id: 'm-1', claim: 'Of zqqzlaternote.', evidence }]);
    const mine = [{ id: 'm-2', claim: 'I write at noon.', evidence: [{ ref: 's-910:turn-1', quote: 'I write at noon.' }] }]; assert.deepEqual(await stillQuoted(dir, mine), mine);
  });

  await check('every prompt in the app is asked for here', () => {
    const at = path.resolve(import.meta.dirname, '../server'), purposes = new Set(), calls = {};
    for (const f of fs.readdirSync(at, { recursive: true }).filter((x) => x.endsWith('.mjs'))) {
      const code = fs.readFileSync(path.join(at, f), 'utf8'), n = [...code.matchAll(/(?<!function )\b(?:streamAgentReply|runIsolatedAgentPrompt|invokeAgentWithAudit)\(/g)].length; if (!n) continue;
      calls[f.replaceAll('\\', '/')] = n; for (const [, p] of code.matchAll(/\bpurpose: '([^']+)'/g)) purposes.add(p);
    }
    // Asked for above, once at least. A new one is added both here and there.
    assert.deepEqual(calls, {
      'agents/errands.mjs': 1, 'agents/read-me.mjs': 1, 'agents/threads.mjs': 3, 'agents/two.mjs': 1, 'arrange.mjs': 1, 'compositions.mjs': 1, 'connections/judge.mjs': 5, 'connections/look.mjs': 1,
      'connections/while-writing.mjs': 1, 'manuscripts/suggestions.mjs': 1, 'morning.mjs': 1, 'people/disagree.mjs': 1, 'readers/letters.mjs': 1, 'scholar/table.mjs': 1, 'team/asked.mjs': 1,
    });
    const sent = new Set(ledger().map((l) => l.purpose)); assert.deepEqual([...purposes].filter((p) => !sent.has(p) && !['judge', 'contest-answer'].includes(p)), [], 'never sent here'); // these two: how the day's calls are counted
  });
} finally {
  resetConversationRunner(); resetAgentRunner(); setTwoFreeMemory(null); await srv.close(); await closeArchiveIndex(dir); closeAllNoteIndexes();
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the index is let go of a moment later */ }
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
