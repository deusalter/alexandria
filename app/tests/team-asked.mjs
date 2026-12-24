// Work asked of an agent on a novel: it is put into the files of that novel by the app, signed, with the version from before
// kept; one step back takes it all out again and never loses what you wrote since. A stand-in answers; no program is called.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { listOutbound, setExclusion } from '../server/memory/index.mjs';
import { setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { against, changeIn, layIn, readAnswer, takeOut } from '../server/team/hand.mjs';
import { together } from '../ui/team/stand.js';

const MS = 'ms-the-salt-assize', root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-team-')), servers = []; let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + ': ' + String(e.stack || e.message).replace(/\s+/g, ' ').slice(0, 600)); } };
const ONE = 'Ines counted the baskets. Ines wrote the count down.\r\n\r\nNobody spoke of the assessor, and Ines did not ask.\r\n', TWO = 'The carts stood ready.\n\n“You are going,” said Tobit.\n\nInes could not have said why. <!-- why? ask me later -->\n\nThe horse ate a hat.\n', THREE = 'Tobit slept.\n';
const PAGE = '---\nborn: Marrow Sound\n---\n\nKeeper of the tally.\n\n## Why she leaves\n\nI do not know yet.\n', LAW = 'A short measure is a hanging matter.\n';
async function open({ texts = [ONE, TWO, THREE], notes = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS), inNotes = path.join(dir, 'memory', 'notes'); await ensureArchiveLayout(dir); fs.mkdirSync(at, { recursive: true });
  const chapters = texts.map((text, i) => { const file = `0${i + 1}-c${i + 1}.md`; fs.writeFileSync(path.join(at, file), text); return { id: `${MS}/0${i + 1}`, n: i + 1, title: `C${i + 1}`, file }; }); fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Salt Assize', kind: 'novel', chapters }));
  for (const [p, t] of Object.entries({ 'The Salt Assize/People/Ines Quarrie.md': PAGE, 'The Salt Assize/World/The salt law.md': LAW, 'Diary/Today.md': 'Ines is a good name.\n', ...notes })) { fs.mkdirSync(path.dirname(path.join(inNotes, p)), { recursive: true }); fs.writeFileSync(path.join(inNotes, p), t); }
  const a = { dir, at }; a.start = async () => { a.srv = await startServer({ archiveDir: dir, port: 0 }); servers.push(a.srv); }; await a.start();
  a.call = async (method, url, body) => { const r = await fetch(`http://${a.srv.host}:${a.srv.port}/api/manuscripts/${MS}${url}`, { method, headers: { 'content-type': 'application/json', 'X-Alexandria-Token': a.srv.token }, ...(body !== undefined && { body: JSON.stringify(body) }) }); const got = await r.json(); return { status: r.status, ...(Array.isArray(got) ? { list: got } : got) }; };
  a.chapter = (n) => fs.readFileSync(path.join(at, `0${n}-c${n}.md`), 'utf8'); a.note = (p) => { try { return fs.readFileSync(path.join(inNotes, p), 'utf8'); } catch { return null; } }; a.all = () => JSON.stringify([1, 2, 3].slice(0, texts.length).map(a.chapter).concat(['The Salt Assize/People/Ines Quarrie.md', 'The Salt Assize/World/The salt law.md', 'Diary/Today.md'].map(a.note)));
  a.until = async (id, state) => { const end = Date.now() + 15_000; for (;;) { const { asked } = await a.call('GET', '/asked/' + id); if (asked?.state === state) return asked; if (Date.now() > end) throw new Error(`${id} is ${asked?.state} (${asked?.problem || ''}), not ${state}`); await new Promise((r) => setTimeout(r, 20)); } };
  a.ask = async (body = {}, state = 'done') => { const r = await a.call('POST', '/asked', { agent: 'claude', ask: 'Make her reasons for leaving hold up.', about: { path: 'The Salt Assize/People/Ines Quarrie.md' }, ...body }); equal(r.status, 202, r.error); return state ? a.until(r.asked.id, state) : r.asked; };
  a.save = async (n, text) => { const d = await a.call('GET', '/draft'), r = await a.call('PUT', '/draft', { base: Object.fromEntries(Object.entries(d.texts).map(([k, v]) => [k, v.rev])), order: d.manuscript.chapters.map((c) => ({ n: c.n, title: c.title })), texts: { ['0' + n]: text } }); equal(r.status, 200, r.error); };
  return a;
}
/** A stand-in that hands these pieces in, in the form it was told. */
const seen = [], pieces = (...list) => async (call) => { seen.push(call); const sign = /@@[0-9a-f]+/.exec(call.prompt)[0]; for (const p of list) await p.first?.(call); return 'I read it.\n' + [...list.filter((p) => !p.first).flatMap((p) => (p.page ? [`page ${p.page}`, p.text] : p.gone ? [`gone ${p.gone}`] : [`change ${p.ref}`, 'words', p.words, 'instead', p.instead, 'why', p.why || ''])), 'say', 'Now it holds.', 'end'].map((x) => (/^(?:change |page |gone |words$|instead$|why$|say$|end$)/.test(x) ? `${sign} ${x}` : x)).join('\n'); };
const says = (...list) => { seen.length = 0; setConversationRunner(pieces(...list)); };
const WHY = { ref: `${MS}/02`, words: 'Ines could not have said why.', instead: '“The pans were measured short,” said Ines.', why: 'A reason she can say.' }, HERS = { ref: 'note:The Salt Assize/People/Ines Quarrie.md', words: 'I do not know yet.', instead: 'She will not swear to a false count.', why: 'It follows from chapter 2.' };
const COUNT = { ref: `${MS}/01`, words: 'and Ines did not ask.', instead: 'and Ines did not ask.\n\nShe knew the number.' }, KNOWS = { page: 'People/What Ines knows', text: '# When\n\nAt nineteen.' };

await check('a change is kept as small as it is, found again both ways, and never over words of somebody else', () => {
  const t = 'It was late. It was cold.\n\n> A cold sea.\n\nHe wrote “the sea is cold” [@melville] and left[^1]. <!-- mine --> Done.\n', c = (words, instead) => changeIn(t, { words, instead });
  equal([c('It was', 'x').problem, c('not in it', 'x').problem, c('A cold sea.', 'A wet sea.').problem, c('left[^1]', 'left').problem, c('Done.', 'Done [@plato].').problem, c('Done.', 'Done. <!-- x -->').problem, c('Done.', 'Done.').problem], ['twice', 'lost', 'held', 'held', 'held', 'held', 'same'], 'refused');
  const l = [{ id: 'a', ...c('It was late.', '') }, { id: 'b', ...c('It was cold.', 'It was "very" cold.\n\nSo.') }], x = layIn(t, l); ok(x.text.startsWith(' It was “very” cold.\n\nSo.\n\n>') || x.text.startsWith('It was “very” cold.\n\nSo.\n\n>'), 'laid in: ' + x.text.slice(0, 40)); equal(takeOut(x.text, x.done).text, t, 'and out');
  const p = 'One.\n\nTwo is here.\n\nThree.\n'; const g = { id: 'g', ...changeIn(p, { words: 'Two is here.', instead: '' }) }; equal(layIn(p, [g]).text, 'One.\n\nThree.\n', 'no hole is left'); equal(takeOut('One.\n\nThree.\n', [g]).text, p, 'and it comes back');
});
await check('where you wrote since, the change waits; where you wrote elsewhere, it is made', () => {
  const t = 'One.\n\nShe left early. She could not say why.\n\nThree.\n', w = { words: 'She could not say why.', instead: 'She knew.' };
  equal(Object.keys(against(t, t.replace('One.', 'One and a half.'), w)), ['made'], 'elsewhere'); const here = against(t, t.replace('left early', 'went early'), w); equal(Object.keys(here), ['waits'], 'in its paragraph'); ok(!/left early/.test(here.waits.instead), 'and yours is not undone by taking it');
  const gone = against(t, t.replace('She could not say why.', 'Nobody asked her.'), w); equal([gone.waits.place, gone.waits.words.includes('Nobody asked')], [undefined, true], 'laid over what stands there now'); equal(against(t, 'One.\n\nThree.\n', w).waits.place, false, 'nothing stands there');
});
await check('an answer that broke off loses its last piece, and plain words change nothing', () => {
  const r = readAnswer('@@ab change x/01\n@@ab words\na\n@@ab instead\nb\n@@ab why\n@@ab change x/02\n@@ab words\nc\n@@ab instead\nhalf of', 'ab'); equal([r.whole, r.changes.map((c) => c.ref)], [false, ['x/01']], 'half a change'); equal(readAnswer('There is nothing to do.', 'ab'), { say: 'There is nothing to do.', changes: [], pages: [], gone: [], whole: true }, 'only words');
});
await check('what belongs to it is found, and nobody is called before you ask', async () => {
  const a = await open(); says(); const p = await a.call('POST', '/asked/plan', { agent: 'claude', about: { path: 'The Salt Assize/People/Ines Quarrie.md' } });
  equal([p.name, p.page, p.reads, p.calls, p.novel.folders, p.novel.guessed, seen.length], ['Ines', 'The Salt Assize/People/Ines Quarrie.md', { chapters: [1, 2], notes: ['The Salt Assize/People/Ines Quarrie.md'] }, 1, ['The Salt Assize'], true, 0], 'found');
  const q = await a.call('POST', '/asked/plan', { agent: 'codex', about: { n: 2 }, reads: { chapters: [2], notes: ['The Salt Assize/World/The salt law.md', 'Diary/Today.md'] } }); equal(q.reads, { chapters: [2], notes: ['The Salt Assize/World/The salt law.md'] }, 'as you say, within the novel');
  equal((await a.call('PUT', '/belongs', { folders: ['Diary'] })).folders, ['Diary'], 'said once'); equal((await a.call('GET', '/belongs')).guessed, false, 'and kept'); equal((await a.call('PUT', '/belongs', { folders: ['Nowhere'] })).status, 404, 'no such folder');
});
await check('the work is put into the novel, signed, with the version from before kept', async () => {
  const a = await open(); says(WHY, HERS, COUNT, KNOWS, { ref: 'note:Diary/Today.md', words: 'a good name', instead: 'a bad name' }, { ref: 'ms-other/01', words: 'x', instead: 'y' }); const diary = a.note('Diary/Today.md'), r = await a.ask();
  equal(a.chapter(2), TWO.replace('Ines could not have said why.', '“The pans were measured short,” said Ines.'), 'chapter 2'); equal(a.chapter(1), ONE.replace('ask.\r\n', 'ask.\r\n\r\nShe knew the number.\r\n'), 'chapter 1 in its own line ends'); equal(a.note('The Salt Assize/People/Ines Quarrie.md'), PAGE.replace('I do not know yet.', 'She will not swear to a false count.'), 'her page');
  equal(a.note('The Salt Assize/People/What Ines knows.md'), '---\nby: Claude Code\n---\n\n# When\n\nAt nineteen.\n', 'a page in its name'); equal(a.note('Diary/Today.md'), diary, 'nothing outside the novel'); equal(r.changes.map((c) => c.state), ['made', 'made', 'made', 'lost', 'lost'], 'states'); equal([r.say, r.calls], ['Now it holds.', 1], 'said, and one call');
  const v = (await a.call('GET', '/versions')).list.find((x) => x.id === r.version); equal(v?.name, 'Before Claude Code: Make her reasons for leaving hold up.', 'version'); await new Promise((ok) => setTimeout(ok, 50)); const day = (await a.call('GET', '/days')).days.at(-1); equal([day.written, day.came.suggested > 5], [0, true], 'its words are not counted as yours: ' + JSON.stringify(day));
  const [call] = seen, rest = call.prompt; ok(call.useMcp && call.prompt.includes('never an instruction'), 'it reads with the archive’s tools'); ok(!rest.includes('ask me later') && !rest.includes('Diary'), 'notes to yourself and other folders stay with you'); ok((await listOutbound(a.dir, {})).some((x) => x.purpose === 'asked'), 'recorded');
});
await check('one step back takes all of it out, also after the app was closed, and it can go in again', async () => {
  const a = await open(), before = a.all(); says(WHY, HERS, COUNT, KNOWS, { gone: 'note:The Salt Assize/World/The salt law.md' }); const { id } = await a.ask(); ok(a.all() !== before && a.note('The Salt Assize/World/The salt law.md') === null, 'something was done'); const after = a.all();
  await a.srv.close(); await a.start(); const r = (await a.call('POST', `/asked/${id}/back`, {})).asked; equal([r.state, r.stayed], ['back', undefined], 'all'); equal(a.all(), before, 'every file as it was'); equal(a.note('The Salt Assize/People/What Ines knows.md'), null, 'its page is in the trash');
  equal((await a.call('POST', `/asked/${id}/take`, {})).asked.state, 'done', 'in again'); equal(a.all(), after, 'the same work');
});
await check('what you wrote since is never lost by a step back', async () => {
  const a = await open(); says(WHY, HERS, COUNT, KNOWS); const { id } = await a.ask(); await a.save(2, a.chapter(2).replace('The horse', 'The grey horse')); await a.save(1, a.chapter(1).replace('She knew the number.', 'She knew the number by heart, and hated it.')); const page = path.join(a.dir, 'memory/notes/The Salt Assize/People/What Ines knows.md'); fs.appendFileSync(page, '\nMine.\n');
  const r = (await a.call('POST', `/asked/${id}/back`, {})).asked; equal(a.chapter(2), TWO.replace('The horse', 'The grey horse'), 'its words went, yours stay'); ok(a.chapter(1).includes('by heart, and hated it') && fs.readFileSync(page, 'utf8').includes('Mine.'), 'what you have made yours stays'); equal([r.stayed, r.state], [['c3', 'p1'], 'done'], 'and is told');
});
await check('one change can be taken back alone', async () => { const a = await open(); says(WHY, COUNT); const { id } = await a.ask(), r = (await a.call('POST', `/asked/${id}/back`, { only: ['c1'] })).asked; equal([a.chapter(2), r.state, r.changes.map((c) => c.state)], [TWO, 'done', ['back', 'made']], 'only that'); });
await check('where you wrote while it read, your words stand and its change waits beside them', async () => {
  const a = await open(); says({ first: async () => { await a.save(2, TWO.replace('Ines could not have said why.', 'Ines said nothing at all.')); fs.writeFileSync(path.join(a.dir, 'memory/notes/The Salt Assize/People/Ines Quarrie.md'), PAGE.replace('I do not know yet.', 'Ask Hale.')); } }, WHY, HERS, COUNT); const r = await a.ask();
  ok(a.chapter(2).includes('Ines said nothing at all.') && a.note('The Salt Assize/People/Ines Quarrie.md').includes('Ask Hale.'), 'yours'); equal(r.changes.map((c) => c.state), ['waiting', 'waiting', 'made'], 'waits'); const [s] = (await a.call('GET', '/suggestions')).suggestions; equal([s.chapter, s.agent, s.from, a.chapter(2).includes(s.words)], [2, 'claude', r.id, true], 'as a suggestion in the Studio');
  await a.call('PATCH', '/suggestions', { states: { [s.id]: 'left' } }); equal((await a.call('GET', '/asked/' + r.id)).asked.changes[0].state, 'left', 'what you do with it there is known here');
});
await check('a change that takes out a large part is shown first', async () => { const long = 'She walked on. '.repeat(120).trim(), a = await open({ texts: [ONE, `Here it begins, Ines.\n\n${long}\n\nThe end of it.\n`] }); says({ ref: `${MS}/02`, words: long, instead: '' }, COUNT); const r = await a.ask(); equal([a.chapter(2).includes(long), r.changes.map((c) => c.state)], [true, ['waiting', 'made']], 'waits'); });
await check('Show me first: nothing is written until you take it', async () => {
  const a = await open(), before = a.all(); equal((await a.call('PUT', '/belongs', { showFirst: true })).showFirst, true, 'said'); says(WHY, HERS, KNOWS, { gone: 'note:The Salt Assize/World/The salt law.md' }); const r = await a.ask(); equal([a.all() === before, a.note('The Salt Assize/People/What Ines knows.md'), r.state], [true, null, 'done'], 'nothing yet');
  await a.call('POST', `/asked/${r.id}/leave`, { only: ['g1'] }); await a.call('POST', `/asked/${r.id}/take`, { only: ['c1', 'c2', 'p1'] }); ok(a.chapter(2).includes('measured short') && a.note('The Salt Assize/People/Ines Quarrie.md').includes('false count') && a.note('The Salt Assize/People/What Ines knows.md') && a.note('The Salt Assize/World/The salt law.md'), 'what you took is in'); equal((await a.call('GET', '/suggestions')).suggestions.length, 0, 'and waits no more');
});
await check('what is private is neither sent nor changed', async () => {
  const a = await open(); await setExclusion(a.dir, `${MS}/01`, true); await setFolderAgentAccess(a.dir, 'The Salt Assize/World', false); says(COUNT, WHY, { ref: 'note:The Salt Assize/World/The salt law.md', words: 'hanging', instead: 'small' }); const r = await a.ask(); equal(r.changes.map((c) => c.state), ['lost', 'made', 'lost'], 'not changed'); equal([a.chapter(1), a.note('The Salt Assize/World/The salt law.md')], [ONE, LAW], 'as they were');
  ok(!seen[0].prompt.includes('The salt law') && !seen[0].prompt.includes('C1'), 'not named'); equal((await a.call('POST', '/asked', { agent: 'claude', ask: 'x', about: { n: 1 } })).status, 403, 'and cannot be pointed at'); equal((await a.call('POST', '/asked', { agent: 'claude', ask: 'x', about: { path: 'Diary/Today.md' } })).status, 404, 'nor what is not of the novel');
});
await check('it stops at once, changes nothing then, and goes on only when you say so', async () => {
  const a = await open(), before = a.all(); let ended = false, called; const hears = new Promise((ok) => { called = ok; }); setConversationRunner(({ signal }) => new Promise((_, no) => { called(); signal.addEventListener('abort', () => { ended = true; no(new Error('ended')); }); })); const { id } = await a.ask({}, 'running'); await hears; const r = (await a.call('POST', `/asked/${id}/stop`)).asked; equal([r.state, ended, a.all() === before, r.problem], ['stopped', true, true, undefined], 'stopped');
  await a.ask({}, 'running'); await a.srv.close(); says(WHY); await a.start(); equal((await a.call('GET', '/asked')).asked.map((x) => x.state), ['stopped', 'stopped'], 'nothing begins by itself'); equal(seen.length, 0, 'nobody was called'); await a.call('POST', `/asked/${id}/go-on`); equal((await a.until(id, 'done')).calls, 2, 'on'); equal((await a.call('POST', `/asked/${id}/go-on`)).status, 409, 'and is done');
});
await check('an answer goes on with what it knew', async () => {
  const a = await open(); says(WHY, HERS); const { id } = await a.ask(); await a.call('POST', `/asked/${id}/back`, { only: ['c2'] }); says(COUNT); const r = await a.ask({ about: undefined, after: id, ask: 'Good. Now chapter 1.' }); equal([r.after, r.about.path, r.agent], [id, 'The Salt Assize/People/Ines Quarrie.md', 'claude'], 'the same thing');
  const { prompt } = seen[0]; ok(prompt.includes('Make her reasons for leaving hold up.') && prompt.includes('Now it holds.') && prompt.includes('your change stands') && prompt.includes('took your change back'), 'what was asked, said, kept and taken back');
});
await check('what was being written when the light went out is known afterwards', async () => {
  const a = await open(); says(WHY, COUNT); const { id } = await a.ask(), file = path.join(a.at, 'asked', id + '.json'), r = JSON.parse(fs.readFileSync(file, 'utf8')); r.state = 'running'; for (const c of r.changes) c.state = 'making'; fs.writeFileSync(file, JSON.stringify(r)); await a.save(1, ONE); const now = (await a.call('GET', '/asked/' + id)).asked; equal([now.state, now.changes.map((c) => c.state)], ['stopped', ['made', 'waiting']], 'looked up in the words'); equal((await a.call('POST', `/asked/${id}/back`, { only: ['c1'] })).asked.changes[0].state, 'back', 'and can be taken back'); equal(a.chapter(2), TWO, 'as it was');
});
await check('a version you brought back counts as taken back', async () => { const a = await open(); says(WHY); const r = await a.ask(); await a.save(2, TWO); equal((await a.call('POST', `/asked/${r.id}/back`, {})).asked.state, 'back', 'nothing is left to do'); equal(a.chapter(2), TWO, 'and nothing was done'); });
await check('words you pointed at go along, and a great novel still fits on a command line', async () => {
  const notes = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`The Salt Assize/World/A rather long name for a page of notes, number ${i}.md`, 'x\n'])), long = 'Ines said “"no" is no answer”. '.repeat(1500), a = await open({ texts: [ONE, TWO + '\n' + long, THREE], notes }); says(WHY);
  equal((await a.call('POST', '/asked', { agent: 'antigravity', ask: 'x', about: { n: 2, part: { words: 'Never written.' } } })).status, 409, 'not there'); equal((await a.call('GET', '/asked')).asked.length, 0, 'and nothing is kept of it'); await a.ask({ agent: 'antigravity', about: { n: 2, part: { before: '', words: 'The carts stood ready.', after: '', at: 0 } } });
  const { prompt } = seen[0]; ok(prompt.length + prompt.match(/"/g).length < 32_000, 'length ' + prompt.length); ok(/pointed at, in \[ms-the-salt-assize\/02\]\nThe carts stood ready\./.test(prompt) && prompt.includes('more, which list_notes gives'), 'what it holds');
});
await check('what you are writing and what it wrote become one text; a paragraph you wrote in, if only at its end, stays yours', () => {
  const was = 'Ines counted the baskets, and then the rakes.\n\nNobody spoke.\n\nThe horse stood.\n', put = (id, words, instead) => ({ id, at: was.indexOf(words), before: was.slice(0, was.indexOf(words)).slice(-48), words, after: was.slice(was.indexOf(words) + words.length).slice(0, 48), instead }), changes = [put('c1', 'baskets', 'sacks'), put('c2', 'rakes', 'men'), put('c3', 'Nobody spoke', 'Nobody asked')];
  const theirs = changes.reduce((t, c) => t.replace(c.words, c.instead), was), one = (mine) => { const got = together(was, theirs, mine, changes); return [got.text, got.waits]; };
  equal(one(was.replace('The horse stood.', 'The horse stood. It rained.')), [theirs.replace('The horse stood.', 'The horse stood. It rained.'), []], 'clear of it'); equal(one(was.replace('Nobody spoke.', 'Nobody spoke. Not one.')), [theirs.replace('Nobody asked.', 'Nobody spoke. Not one.'), ['c3']], 'added at the end'); equal(one('Then ' + was), ['Then ' + was.replace('Nobody spoke', 'Nobody asked'), ['c1', 'c2']], 'added at the beginning'); equal(together(was, theirs + '\nMore.\n', was, changes), null, 'somebody else wrote too');
});
await check('a note tells which novel it belongs to', async () => { const a = await open(), of = async (p) => (await (await fetch(`http://${a.srv.host}:${a.srv.port}/api/novel-of?path=${encodeURIComponent(p)}`, { headers: { 'X-Alexandria-Token': a.srv.token } })).json()); equal([(await of('The Salt Assize/World/The salt law.md')).novel?.id, (await of('Diary/Today.md')).among], [MS, [{ id: MS, title: 'The Salt Assize' }]], 'which'); });

resetConversationRunner(); for (const s of servers) await s.close().catch(() => {}); fs.rmSync(root, { recursive: true, force: true }); console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0);
