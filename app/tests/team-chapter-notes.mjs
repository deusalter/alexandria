import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { listOutbound, setExclusion } from '../server/memory/index.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { prepare } from './looks/chapter-notes.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chapter-notes-')), ms = 'ms-the-winter-post';
const note = 'The Winter Post/The crossing.md', sentence = 'Inside was the brass key to the ferry office.', words = 'The ferry office has no lock.';
const file = name => path.join(dir, 'memory/notes', name);
await ensureArchiveLayout(dir);
const chapterFile = prepare(dir);
const original = fs.readFileSync(chapterFile, 'utf8'), crossing = fs.readFileSync(file(note), 'utf8');
fs.appendFileSync(file('The Winter Post/Alma.md'), '\n\n[[The crossing]]\n');
for (let i = 0; i < 210; i++) fs.writeFileSync(file('The Winter Post/Account ' + i + '.md'), 'The old post office was on the river bank.');
fs.writeFileSync(file('The Winter Post/Secret.md'), 'A closed account of the crossing.');
await setExclusion(dir, 'note:The Winter Post/Secret.md', true);
const late = 'The postmaster retired before the crossing.', later = 'He had come, he said, about a letter.';
fs.writeFileSync(file('The Winter Post/Zed.md'), late);
const seen = [];
let hold;
setConversationRunner(async ({ prompt, signal }) => {
  if (hold && prompt.includes(late)) {
    hold();
    return new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  }
  seen.push(prompt);
  const fenced = row => '```json\n' + JSON.stringify(row, null, 2) + '\n```';
  if (prompt.includes('<pair-')) return fenced({ replacement: prompt.includes('Change the note to agree') ? 'The ferry office has a brass lock.' : 'Inside was the brass key to the post office.' });
  const n = Number(/\[Note (\d+)\] The crossing/.exec(prompt)?.[1]);
  const z = Number(/\[Note (\d+)\] Zed/.exec(prompt)?.[1]);
  return [{ note: z, sentence: later, words: late }, { note: n, sentence, words }, { note: n, sentence, words: 'The gate was open.' },
    { note: n, sentence: 'He took a golden key.', words }, { note: 500, sentence, words },
    { change: 'never applied' }, { end: true }].map(fenced).join('\n');
});
const server = await startServer({ archiveDir: dir, port: 0 });
const call = async (end, body) => {
  const r = await fetch('http://' + server.host + ':' + server.port + '/api/manuscripts/' + ms + '/asked' + end, {
    method: body ? 'POST' : 'GET', headers: { 'X-Alexandria-Token': server.token, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const reply = await r.json();
  assert.ok(r.ok, reply.error);
  return reply.asked;
};
const ask = async (body = { about: { n: 1 }, checkNotes: true }) => {
  let r = await call('', { agent: 'claude', ask: 'Does this chapter contradict my notes?', ...body });
  return done(r);
};
async function done(r) {
  const end = Date.now() + 30000;
  while (r.state === 'running' && Date.now() < end) {
    await new Promise(resolve => setTimeout(resolve, 40));
    r = await call('/' + r.id);
  }
  assert.equal(r.state, 'done', r.problem || JSON.stringify(r).slice(0, 300));
  return r;
};
try {
  const r = await ask();
  assert.deepEqual(r.reads.notes.slice(0, 2), ['The Winter Post/Alma.md', note]);
  assert.equal(r.reads.notes.length, 24);
  assert.equal(r.noteCount, 214);
  assert.equal(seen.length, 1);
  assert.ok(!seen[0].includes(late));
  assert.deepEqual(r.found.map(f => [f.first.words, f.second.title, f.second.words]), [[sentence, 'The crossing', words]]);
  assert.equal(fs.readFileSync(chapterFile, 'utf8'), original);
  assert.equal(fs.readFileSync(file(note), 'utf8'), crossing);
  const pair = r.found[0];
  for (const side of ['first', 'second']) {
    const s = pair[side], about = { ...(s.n ? { n: s.n } : { path: s.path }), part: s };
    const change = await ask({ ask: side === 'first' ? 'Change the chapter to agree with the note.' : 'Change the note to agree with the chapter.',
      about, correct: { id: pair.id, side }, mends: r.id });
    assert.deepEqual(change.changes.map(x => [x.state, x.ref]), [['made', s.ref]]);
    assert.equal(fs.readFileSync(chapterFile, 'utf8'), side === 'first' ? original.replace('to the ferry office', 'to the post office') : original);
    assert.equal(fs.readFileSync(file(note), 'utf8'), side === 'first' ? crossing : crossing.replace(words, 'The ferry office has a brass lock.'));
    await call('/' + change.id + '/back', {});
    assert.equal(fs.readFileSync(chapterFile, 'utf8'), original);
    assert.equal(fs.readFileSync(file(note), 'utf8'), crossing);
  }
  const rest = await done(await call('/' + r.id + '/go-on', {}));
  assert.equal(rest.id, r.id);
  assert.equal(rest.calls, 2, 'all remaining short notes fit together');
  assert.equal(new Set(rest.reads.notes).size, 214);
  assert.deepEqual(rest.found.map(f => f.second.words), [words, late]);
  assert.doesNotMatch(seen.at(-1), /\[Note \d+\] The crossing/);
  await call('/' + r.id + '/leave', { only: [pair.id] });
  fs.writeFileSync(chapterFile, original.replace('A little water ran out.', 'A little water ran out. He waited.'));
  const again = await ask();
  assert.deepEqual(again.found, []);
  const started = new Promise(resolve => { hold = resolve; });
  await call('/' + again.id + '/go-on', {});
  await started;
  const paused = await call('/' + again.id + '/stop', {});
  assert.equal(paused.state, 'stopped');
  assert.deepEqual(paused.reads, again.reads);
  hold = null;
  const resumed = await done(await call('/' + again.id + '/go-on', {}));
  assert.equal(resumed.reads.notes.length, 214);
  assert.deepEqual(resumed.found.map(f => f.second.words), [late]);

  const beforeClosing = await ask();
  await setExclusion(dir, 'note:The Winter Post/Zed.md', true);
  const calls = seen.length;
  await assert.rejects(call('/' + beforeClosing.id + '/go-on', {}), /not for agents/);
  assert.equal(seen.length, calls);
  assert.doesNotMatch(seen.join('\n'), /Secret|closed account/);
  const sent = await listOutbound(dir, { agent: 'claude', limit: 100 });
  assert.ok(sent.some(x => x.items.some(i => i.ref === 'note:' + note)));
  assert.doesNotMatch(JSON.stringify(sent), /Secret|closed account/);
} finally {
  await server.close(); resetConversationRunner();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('failed: 0');
