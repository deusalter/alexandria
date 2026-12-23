#!/usr/bin/env node
// The app ends while an agent answers. The next time it must not say that the answer is still being written.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents.mjs';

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
    await fn({ dir, open, ask, close: () => srv.close() });
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  } finally {
    resetConversationRunner();
    await srv?.close().catch(() => {});
  }
}
const at = '2026-12-01T10:00:00.000Z';
const file = (dir) => path.join(dir, 'summons', 's-1.json');
/** A conversation as it is on the disk when the power went while Claude answered. */
const left = (dir) => fs.writeFile(file(dir), JSON.stringify({
  id: 's-1', date: '2026-12-01', createdAt: at, updatedAt: at, surface: 'reader', place: 'reader', agent: 'claude', participants: ['claude'], anchor: { ref: 'reader', quote: '' }, prompt: 'Why the sea?', response: [],
  turns: [{ id: 'turn-1', by: 'you', text: 'Why the sea?', at, status: 'done' }, { id: 'turn-2', by: 'claude', text: '', at, status: 'streaming' }],
}));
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

await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
