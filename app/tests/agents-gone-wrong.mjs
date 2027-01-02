#!/usr/bin/env node
// An agent's program that is slow, old or ended from outside, and a computer that slept while it answered: what you are told is
// so, and an answer that came is not thrown away. The programs are stand-ins in a home folder of their own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askedOf, does, installAskedPrograms } from './fixtures/agents-gone-wrong.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-gone-wrong-'));
const system = process.platform === 'win32' ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')] : ['/usr/bin', '/bin'];
process.env.PATH = [installAskedPrograms(home), ...system].join(path.delimiter);
process.env.HOME = process.env.USERPROFILE = home;
const { listAgents, probeAllAgents, readsStdin, streamAgentReply, whileAwake } = await import('../server/agents/cli.mjs');

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); }
}
const ask = (agent, more = {}) => streamAgentReply({ agent, prompt: 'Why the sea?', useMcp: false, ...more });
const refused = (agent, more) => ask(agent, more).then((said) => assert.fail(`it answered: ${said}`), (err) => err);
/** As when the lid is shut: nothing in this process goes on, and the clock does. */
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const until = async (there) => { for (let i = 0; !there(); i++) { if (i > 1000) throw new Error('it never came'); await new Promise((r) => setTimeout(r, 10)); } };
const askedFile = path.join(home, 'claude.asked.jsonl');

await check('a program that takes long to start is there, and can be asked', async () => {
  does(home, 'claude', { version: 60_000, says: 'Because it moves.' });
  await probeAllAgents(true);
  assert.deepEqual((await listAgents()).map((a) => a.installed), [true, true, true]);
  assert.equal(await ask('claude'), 'Because it moves.');
});

await check('an answer that comes after the computer slept is not thrown away', async () => {
  does(home, 'claude', { before: 3500, says: 'Because it moves.' });
  fs.rmSync(askedFile, { force: true });
  const answer = ask('claude', { quietMs: 2500 });
  await until(() => fs.existsSync(askedFile));
  sleep(3000); // longer than it is waited for; the program goes on for a moment after it
  assert.equal(await answer, 'Because it moves.');
});

await check('nothing for too long is still too long, and what comes lets the time begin anew', async () => {
  does(home, 'claude', { before: 30_000 });
  const late = await refused('claude', { quietMs: 600 });
  assert.equal(late.errorCode, 'timeout');
  assert.equal((await refused('claude', { timeoutMs: 600 })).errorCode, 'timeout');
  let over = false;
  const clock = whileAwake(600, () => { over = true; });
  for (let i = 0; i < 9; i++) { await new Promise((r) => setTimeout(r, 100)); clock.again(); }
  assert.equal(over, false);
  await until(() => over);
});

await check('a question as long as a chapter reaches each of the three whole', async () => {
  // Windows takes a command line of 32,767 letters, Linux one word of 131,072.
  const prompt = `${'The ferryman’s daughter said: “Nò, 𝔄 — not yet.”\n'.repeat(4500)}Why the sea?`;
  assert.ok(prompt.length > 200_000);
  for (const agent of ['claude', 'codex', 'antigravity']) {
    does(home, agent, { says: 'Because it moves.' });
    assert.equal(await ask(agent, { prompt }), 'Because it moves.', agent);
    assert.ok(askedOf(home, agent).at(-1).asked.endsWith(prompt), `${agent} was not asked the whole`);
  }
});

await check('an Antigravity from before it could read its standard input is asked as before, and a long question says why it can not be', async () => {
  assert.deepEqual(['1.6.4', '1.1.15', '1.2.0', '2.0.1', 'agy 1.1.15 (x)', null, 'who knows'].map(readsStdin), [true, true, true, true, true, true, true]);
  assert.deepEqual(['1.1.14', '1.0.99', '0.9.30'].map(readsStdin), [false, false, false]);
  does(home, 'antigravity', { calls: '1.1.14', says: 'Because it moves.' });
  await probeAllAgents(true);
  try {
    assert.equal(await ask('antigravity'), 'Because it moves.');
    assert.match(askedOf(home, 'antigravity').at(-1).asked, /^-p=[^]*Why the sea\?$/);
    const err = await refused('antigravity', { prompt: 'Why the sea? '.repeat(20_000) });
    assert.equal(err.errorCode, 'too_long');
    assert.equal(err.message, 'This is more than Antigravity on this computer can take in at once. Update Antigravity, or ask another agent.');
  } finally {
    does(home, 'antigravity', {});
    await probeAllAgents(true);
  }
});

await check('a version that does not know what it is asked says so, for each of the three', async () => {
  for (const [agent, stderr] of [['claude', "error: unknown option '--restricted'"], ['codex', "error: unexpected argument '--no-subagents' found"], ['antigravity', 'flags provided but not defined: -effort']]) {
    does(home, agent, { stderr, code: 1, silentEnd: true });
    const err = await refused(agent);
    assert.equal(err.errorCode, 'outdated', agent);
    assert.match(err.message, /^The version of .+ on this computer does not work with Alexandria\. Update .+ and try again\.$/);
  }
});

await check('harmless stderr lines after a partial answer still say broke off, for each of the three', async () => {
  const harmlessCases = [
    '(node:4242) [DEP0040] DeprecationWarning: The `punycode` module is deprecated.',
    '(node:4242) ExperimentalWarning: SQLite is an experimental feature and might change at any time',
    'Reading prompt from stdin...',
    'Loaded cached credentials.',
  ];
  for (const agent of ['claude', 'codex', 'antigravity']) {
    for (const stderr of harmlessCases) {
      does(home, agent, { says: 'Half an answer.', silentEnd: true, code: 1, stderr });
      const err = await refused(agent);
      assert.equal(err.errorCode, 'broke_off', `${agent} with "${stderr}" got ${err.errorCode}: ${err.message}`);
      assert.match(err.message, /broke off before it had finished\. Try again\.$/, `${agent} with "${stderr}" got "${err.message}"`);
    }
    does(home, agent, { says: 'Half an answer.', silentEnd: true, code: 1, stderr: 'HTTP 429 rate limit exceeded' });
    const quotaErr = await refused(agent);
    assert.equal(quotaErr.errorCode, 'quota', `${agent} with real limit stderr still reports quota`);
  }
});

if (process.platform !== 'win32') await check('a program that is ended before its first word broke off, and gave no empty reply', async () => {
  does(home, 'claude', { dies: true });
  const err = await refused('claude');
  assert.equal(err.errorCode, 'broke_off');
  does(home, 'claude', { says: 'Because it moves, as it always has.', dies: true });
  assert.equal((await refused('claude')).partialText, 'Because it moves, ');
});

fs.rmSync(home, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
