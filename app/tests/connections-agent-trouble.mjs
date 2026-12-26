#!/usr/bin/env node
// An agent at its limit or signed out says nothing of your passages: once it is back they can be compared, the same day too.
// And an answer nobody can read is called that, without what was wrong with its form.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { lookForOne } from '../server/connections/finding.mjs';
import { createDiscoveryScheduler } from '../server/connections/scheduler.mjs';
import { runIsolatedAgentPrompt } from '../server/connections/judge.mjs';
import { getDiscoverySettings, updateDiscoverySettings } from '../server/connections/store.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-agent-trouble-'));
let failed = 0;
async function check(name, fn) {
  try { await fn(await open()); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); } finally { resetConversationRunner(); }
}
async function open() {
  const dir = await fs.mkdtemp(path.join(root, 'a-')), notes = path.join(dir, 'memory', 'notes');
  await ensureArchiveLayout(dir); await fs.mkdir(notes, { recursive: true });
  await fs.writeFile(path.join(notes, 'Rivers.md'), 'The river is a road into darkness and silence, and nobody who goes up it comes back the same man.\n');
  await fs.writeFile(path.join(notes, 'Lamps.md'), 'A lamp put out by the keeper leaves the coast in darkness and silence, and the men on the river wait.\n');
  await updateDiscoverySettings(dir, { mode: 'ask', agent: 'claude', ceiling: 40, yes: { agent: 'claude', own: 20_000, others: 50_000 } });
  return dir;
}
const PAIR = { between: ['note:Rivers.md', 'note:Lamps.md'] }, ONE = { between: ['note:Rivers.md'] }, ANY = {};
const says = (what) => { let calls = 0; setConversationRunner(async () => { calls += 1; if (what instanceof Error) throw what; return what; }); return () => calls; };

for (const [name, trouble, told] of [['at its limit', 'You’ve hit your limit · resets 8pm', /reached the limit of your plan\. It is back at 8pm/], ['signed out', 'Please log in', /signed out/], ['offline', 'fetch failed', /Could not reach/]]) {
  await check(`an agent that is ${name} is asked about the same passages again as soon as you like`, async (dir) => {
    for (const where of [PAIR, ONE, ANY]) {
      says(new Error(trouble));
      await assert.rejects(lookForOne(dir, where), told);
      await assert.rejects(lookForOne(dir, where), told, 'the second time');
      const calls = says('What fun.');
      await lookForOne(dir, { ...where, maxAttempts: 1 });
      assert.equal(calls(), 1, `it is back: ${JSON.stringify(where)}`);
    }
  });
}

await check('looking by itself, it leaves the day’s calls to you while the agent is at its limit', async (dir) => {
  await updateDiscoverySettings(dir, { mode: 'daily', ceiling: 10, respectBattery: false, idleSeconds: 30 });
  let now = Date.now();
  const calls = says(new Error('You’ve hit your limit · resets 8pm')), sched = createDiscoveryScheduler({ archiveDir: dir, nowFn: () => now });
  for (let i = 0; i < 16; i++) { now += 15 * 60_000; await sched.tick(); } // four hours of being away
  assert.ok(calls() >= 1 && calls() <= 2, `asked ${calls()} times`);
  assert.ok((await getDiscoverySettings(dir)).remainingToday >= 8, 'what is left is yours');
  const back = says('What fun.');
  await lookForOne(dir, { ...PAIR, maxAttempts: 1 });
  assert.equal(back(), 1);
});

await check('an answer that cannot be read is called that, and nothing of its form is told', async (dir) => {
  for (const answer of ['What fun.', '{"connect":"maybe"}', '{"connect":true,"title":"x"}']) for (const where of [PAIR, ONE]) {
    says(answer);
    const { status, reason, attempts } = await lookForOne(dir, where);
    assert.equal(status, 'none');
    if (attempts) assert.equal(reason, 'The agent’s answer could not be read.', answer);
  }
});

await check('an agent that is not here is called by its name', async (dir) => {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  try {
    process.env.PATH = process.env.HOME = process.env.USERPROFILE = path.join(root, 'nothing');
    const err = await runIsolatedAgentPrompt({ agent: 'claude', prompt: 'Why?', archiveDir: dir }).catch((e) => e);
    assert.match(err.message, /^Claude Code is not installed on this computer\./);
    assert.equal(err.errorCode, 'not_installed');
    await assert.rejects(lookForOne(dir, PAIR), /^Error: Claude Code is not installed on this computer\./);
  } finally { for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

await fs.rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
