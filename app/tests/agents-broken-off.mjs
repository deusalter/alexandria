#!/usr/bin/env node
// The app ends, or you stop, while an agent answers. The next time it must not say that the answer is still being written,
// and what you stopped before it was sent is not sent.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { getConversation, resetConversationRunner, setConversationRunner, stopConversation } from '../server/agents.mjs';
import { resetAgentRunner, setAgentRunner } from '../server/arrange.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-broken-off-'));
let failed = 0;
async function check(name, fn) {
  const dir = path.join(root, String(Math.random()).slice(2));
  let srv = null;
  const open = async () => (srv = await startServer({ archiveDir: dir, port: 0 }));
  const ask = async (method, url, body) => {
    const base = `http://127.0.0.1:${srv.port}`;
    return fetch(base + url, { method, headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  };
  try {
    await fs.mkdir(path.join(dir, 'summons'), { recursive: true });
    await fn({ dir, open, ask, close: () => srv.close(), server: () => srv.server });
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  } finally {
    resetConversationRunner();
    resetAgentRunner();
    await srv?.close().catch(() => {});
  }
}
const at = '2026-12-01T10:00:00.000Z';
const file = (dir) => path.join(dir, 'summons', 's-1.json');
/** A conversation as it is on the disk when the power went while Claude answered. */
const left = (dir) => fs.mkdir(path.dirname(file(dir)), { recursive: true }).then(() => fs.writeFile(file(dir), JSON.stringify({
  id: 's-1', date: '2026-12-01', createdAt: at, updatedAt: at, surface: 'reader', place: 'reader', agent: 'claude', participants: ['claude'], anchor: { ref: 'reader', quote: '' }, prompt: 'Why the sea?', response: [],
  turns: [{ id: 'turn-1', by: 'you', text: 'Why the sea?', at, status: 'done' }, { id: 'turn-2', by: 'claude', text: '', at, status: 'streaming' }],
})));
const states = (thread) => thread.turns.map((t) => t.status);
const kept = async (ask) => states((await (await ask('GET', '/api/conversations/s-1')).json()).conversation);

await check('an answer that was being written when the app ended is broken off, and can be asked for again', async ({ dir, open, ask }) => {
  await left(dir);
  await open();
  assert.deepEqual(await kept(ask), ['done', 'stopped']);
  const all = (await (await ask('GET', '/api/conversations')).json()).conversations;
  assert.deepEqual(states(all[0]), ['done', 'stopped']);

  let go;
  let begun;
  const wait = new Promise((r) => { go = r; });
  const writes = new Promise((r) => { begun = r; });
  setConversationRunner(async ({ onDelta }) => {
    begun();
    onDelta('Because it ');
    await wait;
    onDelta('moves.');
  });
  const answer = await ask('POST', '/api/summon', { agent: 'claude', threadId: 's-1', prompt: '', retry: true, place: 'reader' });
  assert.equal(answer.status, 200);
  await writes;
  assert.deepEqual(await kept(ask), ['done', 'streaming'], 'while it is written');
  go();
  await answer.text();
  assert.deepEqual(await kept(ask), ['done', 'done']);
});

await check('when you go on asking, the one before stays broken off, also in the file', async ({ dir, open, ask }) => {
  await left(dir);
  await open();
  setConversationRunner(async ({ onDelta }) => onDelta('It moves.'));
  await (await ask('POST', '/api/summon', { agent: 'claude', threadId: 's-1', prompt: 'And the hills?', place: 'reader' })).text();
  assert.deepEqual(states(JSON.parse(await fs.readFile(file(dir), 'utf8'))), ['done', 'stopped', 'done', 'done']);
});

await check('the app is closed as soon as the question is kept: no answer is said to be coming', async ({ dir, open, ask, close }) => {
  await open();
  setConversationRunner(({ signal }) => new Promise((_, no) => {
    const end = () => no(Object.assign(new Error('Stopped.'), { errorCode: 'stopped', aborted: true }));
    if (signal?.aborted) end();
    else signal?.addEventListener('abort', end, { once: true });
  }));
  const answer = ask('POST', '/api/summon', { agent: 'claude', prompt: 'Why the sea?', place: 'reader' }).then((r) => r.text()).catch(() => '');
  let name;
  for (const end = Date.now() + 10000; !name && Date.now() < end; await new Promise((r) => setTimeout(r, 1))) {
    name = (await fs.readdir(path.join(dir, 'summons'))).find((f) => /^s-\d+\.json$/.test(f));
  }
  await close();
  await answer;
  await open();
  assert.deepEqual(states((await (await ask('GET', `/api/conversations/${name.slice(0, -5)}`)).json()).conversation), ['done', 'stopped']);
});

/** Whoever sends the next request goes away as soon as the whole of it is there. */
const leaveAtOnce = (server) => server.once('request', (req) => req.once('end', () => req.socket.destroy()));
const sentOut = async (ask) => (await (await ask('GET', '/api/privacy/outbound')).json()).records.length;
const until = async (true_, what) => {
  for (const end = Date.now() + 10000; Date.now() < end; await new Promise((r) => setTimeout(r, 5))) if (await true_()) return;
  assert.fail(`Never: ${what}`);
};
/** An agent that goes on until it is stopped. */
const patient = (asked) => ({ signal }) => new Promise((_, no) => {
  asked.push(signal?.aborted ? 'stopped' : 'asked');
  signal?.addEventListener('abort', () => no(new Error('Stopped.')), { once: true });
});

await check('an answer in one archive is not taken for the one of the same name in another', async ({ dir, open, ask }) => {
  await left(dir);
  await open();
  const other = path.join(root, 'other');
  await left(other);
  const second = await startServer({ archiveDir: other, port: 0 });
  try {
    let begun;
    const writes = new Promise((r) => { begun = r; });
    setConversationRunner(({ signal }) => new Promise((_, no) => {
      signal.addEventListener('abort', () => no(new Error('Stopped.')), { once: true });
      begun();
    }));
    const answer = ask('POST', '/api/summon', { agent: 'claude', threadId: 's-1', prompt: '', retry: true, place: 'reader' }).then((r) => r.text());
    await writes;
    assert.deepEqual(await kept(ask), ['done', 'streaming']);
    assert.deepEqual(states(await getConversation(other, 's-1')), ['done', 'stopped']);
    assert.equal(stopConversation(other, 's-1').stopped, false);
    assert.equal((await (await ask('POST', '/api/conversations/s-1/stop')).json()).stopped, true);
    await answer;
  } finally {
    await second.close();
  }
});

await check('a question you stop at once is kept, and no agent gets it', async ({ dir, open, ask, server }) => {
  await left(dir);
  await open();
  const asked = [];
  setConversationRunner(patient(asked));
  leaveAtOnce(server());
  await assert.rejects(ask('POST', '/api/summon', { agent: 'claude', threadId: 's-1', prompt: 'And the hills?', place: 'reader' }));
  const now = async () => (await (await ask('GET', '/api/conversations/s-1')).json()).conversation;
  await until(async () => (await now()).turns.length === 4 && !states(await now()).includes('streaming'), 'the question is kept and nothing is coming');
  assert.equal((await now()).turns[2].text, 'And the hills?');
  assert.deepEqual(states(await now()), ['done', 'stopped', 'done', 'stopped']);
  assert.deepEqual(asked, []);
  assert.equal(await sentOut(ask), 0, 'nothing is said to have been sent');

  setConversationRunner(async ({ onDelta }) => onDelta('They stay.'));
  const next = await ask('POST', '/api/summon', { agent: 'claude', threadId: 's-1', prompt: '', retry: true, place: 'reader' });
  assert.equal(next.status, 200);
  await next.text();
  assert.deepEqual(states(await now()), ['done', 'stopped', 'done', 'done']);
});

await check('stopped at once, an answer you ask for again keeps the words it had', async ({ dir, open, ask, server }) => {
  await left(dir);
  const had = JSON.parse(await fs.readFile(file(dir), 'utf8'));
  Object.assign(had.turns[1], { status: 'stopped', text: 'Because it' });
  await fs.writeFile(file(dir), JSON.stringify(had));
  await open();
  const asked = [];
  setConversationRunner(patient(asked));
  leaveAtOnce(server());
  await assert.rejects(ask('POST', '/api/summon', { agent: 'claude', threadId: 's-1', prompt: '', retry: true, place: 'reader' }));
  await until(async () => (await fs.readFile(file(dir), 'utf8')).includes('"errorCode"'), 'the end of it is kept');
  const [, answer] = (await (await ask('GET', '/api/conversations/s-1')).json()).conversation.turns;
  assert.deepEqual([answer.text, answer.status, asked.length], ['Because it', 'stopped', 0]);
});

await check('the app closes as you ask: it does not wait, and no agent gets the question', async ({ dir, open, ask, close, server }) => {
  await open();
  const asked = [];
  setConversationRunner(patient(asked));
  let closed = null;
  server().once('request', (req) => req.once('end', () => { closed = close(); }));
  const began = Date.now();
  await assert.rejects(ask('POST', '/api/summon', { agent: 'claude', prompt: 'Why the sea?', place: 'reader' }));
  await closed;
  assert.ok(Date.now() - began < 1500, 'closing does not wait for an answer');
  const [name] = await fs.readdir(path.join(dir, 'summons')).then((all) => all.filter((f) => /^s-\d+\.json$/.test(f)));
  assert.deepEqual(states(JSON.parse(await fs.readFile(path.join(dir, 'summons', name), 'utf8'))), ['done', 'stopped']);
  assert.deepEqual(asked, []);
});

await check('what you ask an agent to arrange and stop at once is not sent', async ({ open, ask, server }) => {
  await open();
  const asked = [];
  setAgentRunner(async () => { asked.push('asked'); return '{"say":"","do":[]}'; });
  leaveAtOnce(server());
  await assert.rejects(ask('POST', '/api/arrange', { agent: 'claude', request: 'Only the poems.', place: 'library', state: { supportedVerbs: ['passages.gather', 'theme.switch'] } }));
  await server()._waitForMutations();
  assert.deepEqual(asked, []);
  assert.equal(await sentOut(ask), 0, 'nothing is said to have been sent');
});

await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
