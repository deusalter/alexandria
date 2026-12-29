#!/usr/bin/env node
// Unit tests for agent sign-in status parsing and GET /api/agents refresh.
import assert from 'node:assert/strict';
import { parseSignInStatus } from '../server/agents/cli.mjs';
import { createRunner, startRealServer } from './ui-harness.mjs';

const runner = createRunner();

await runner.check('parseSignInStatus handles Claude Code JSON auth status cleanly', () => {
  assert.equal(parseSignInStatus('claude', { code: 0, stdout: '{"loggedIn":true,"authMethod":"oauth"}', stderr: '' }), true);
  assert.equal(parseSignInStatus('claude', { code: 0, stdout: '{"loggedIn":false,"authMethod":"none"}', stderr: '' }), false);
  assert.equal(parseSignInStatus('claude', { code: 1, stdout: '{"loggedIn":false}', stderr: '' }), false);
  assert.equal(parseSignInStatus('claude', { code: 0, stdout: 'not json', stderr: '' }), null);
  assert.equal(parseSignInStatus('claude', { code: 1, stdout: '', stderr: 'not logged in' }), false);
  assert.equal(parseSignInStatus('claude', { code: 1, stdout: '', stderr: 'unknown command' }), null);
});

await runner.check('parseSignInStatus handles Codex login status cleanly', () => {
  assert.equal(parseSignInStatus('codex', { code: 0, stdout: 'Logged in using ChatGPT\n', stderr: '' }), true);
  assert.equal(parseSignInStatus('codex', { code: 1, stdout: '', stderr: 'Not logged in\n' }), false);
  assert.equal(parseSignInStatus('codex', { code: 0, stdout: 'Not logged in', stderr: '' }), false);
  assert.equal(parseSignInStatus('codex', { code: 1, stdout: '', stderr: 'unexpected crash' }), null);
});

await runner.check('parseSignInStatus handles Antigravity login status cleanly', () => {
  assert.equal(parseSignInStatus('antigravity', { code: 0, stdout: 'Signed in\n', stderr: '' }), true);
  assert.equal(parseSignInStatus('antigravity', { code: 1, stdout: '', stderr: 'Not signed in' }), false);
  assert.equal(parseSignInStatus('antigravity', { code: 0, stdout: 'not logged in', stderr: '' }), false);
  assert.equal(parseSignInStatus('antigravity', { code: 1, stdout: '', stderr: 'network error' }), null);
  assert.equal(parseSignInStatus('unknown', { code: 0, stdout: 'ok', stderr: '' }), null);
});

await runner.check('GET /api/agents includes signedIn boolean or null and accepts refresh', async () => {
  const srv = await startRealServer();
  try {
    const res = await fetch(`${srv.baseUrl}/api/agents?refresh=1`, { headers: srv.headers });
    assert.equal(res.status, 200);
    const list = await res.json();
    assert.deepEqual(list.map((a) => a.id), ['claude', 'codex', 'antigravity']);
    for (const a of list) {
      assert.ok(a.signedIn === true || a.signedIn === false || a.signedIn === null, `bad signedIn for ${a.id}: ${a.signedIn}`);
      if (!a.installed) assert.equal(a.signedIn, false);
    }
    const res2 = await fetch(`${srv.baseUrl}/api/agents`, { headers: { ...srv.headers, 'X-Alexandria-Refresh': '1' } });
    assert.equal(res2.status, 200);
  } finally {
    await srv.stop();
  }
});

process.exit(runner.finish() ? 1 : 0);
