#!/usr/bin/env node
// Retiring the Discoveries page leaves earlier answers in the archive.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { roomOf, stopReading } from '../server/connections/thoughts-kept.mjs';
import { setConnectionsTestHooks, resetConnectionsTestHooks } from '../server/routes/connections.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-old-answers-'));
const file = path.join(dir, 'discoveries', 'd-1.json');
const earlier = {
  id: 'd-1', date: '2026-12-01', agent: 'claude', status: 'contested', title: 'The tide',
  nodes: [{ ref: 'note:Sea.md' }, { ref: 'note:Wind.md' }],
  response: { text: 'That is a different crossing.' },
  answers: [{ agent: 'claude', text: 'You are right.' }],
};
const saved = JSON.stringify(earlier, null, 4) + '\n';
let server, calls = 0;
try {
  await fs.mkdir(path.dirname(file));
  await fs.writeFile(file, saved);
  setConnectionsTestHooks({ runner: async () => { calls++; return ''; } });
  server = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  const request = (method, route, data) => fetch('http://127.0.0.1:' + server.port + '/api/' + route, {
    method, headers: { 'X-Alexandria-Token': server.token, 'Content-Type': 'application/json' },
    body: method === 'POST' || method === 'PUT' ? JSON.stringify(data || {}) : undefined,
  });
  assert.equal(roomOf(dir).timer, null, 'startup scheduled a background search');
  for (const route of [
    'GET discoveries', 'GET discoveries/candidates', 'GET discoveries/graph-links',
    'POST discoveries/activity', 'GET discoveries/near', 'POST discoveries/near/shown',
    'POST discoveries/look', 'GET discoveries/d-1', 'POST discoveries/d-1/verdict',
    'POST discoveries/d-1/answer', 'DELETE discoveries/d-1',
  ]) {
    const response = await request(...route.split(' '));
    assert.equal(response.status, 404, route);
    await response.text();
  }
  const put = await request('PUT', 'discoveries/settings', { whileWriting: { allowed: false } });
  assert.equal(put.status, 200);
  const settings = await (await request('GET', 'discoveries/settings')).json();
  assert.equal(settings.whileWriting.allowed, false);
  const { discoveries } = await (await request('GET', 'corpus.json')).json();
  assert.deepEqual(discoveries[0].answers, earlier.answers);
  assert.equal(calls, 0);
  assert.equal(await fs.readFile(file, 'utf8'), saved);
} finally {
  await server?.close();
  stopReading(dir);
  resetConnectionsTestHooks();
  await fs.rm(dir, { recursive: true, force: true });
}
console.log('PASS: retired routes leave earlier answers and writing consent intact');
console.log('failed: 0');
