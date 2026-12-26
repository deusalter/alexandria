#!/usr/bin/env node
// Whatever an agent's program writes, the app goes on: an answer of another shape, and an error while it is read, end that one
// question. A stand-in is started as a program of its own, for only then is its output read as that of a real one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-strange-')), bin = { executable: process.execPath, prefixArgs: [path.join(home, 'claude.mjs')] };
const says = (words) => fs.writeFileSync(bin.prefixArgs[0], `process.stdin.resume(); process.stdin.on('end', () => { for (const line of ${JSON.stringify([{ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: words } } }, { type: 'result', is_error: false, result: words }].map((x) => JSON.stringify(x)))}) console.log(line); });\n`);
const { streamAgentReply } = await import('../server/agents/cli.mjs');
const { ensureArchiveLayout } = await import('../server/archive.mjs');
const { askForDisagreements } = await import('../server/people/disagree.mjs');
const { askForSuggestions } = await import('../server/manuscripts/suggestions.mjs');

let failed = 0;
async function check(name, fn) { try { await fn(); console.log(`PASS: ${name}`); } catch (err) { failed += 1; console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`); } }
process.on('uncaughtException', (err) => { console.log(`FAIL: the app would have ended — ${err.message}\nfailed: ${failed + 1}`); process.exit(1); });

const dir = path.join(home, 'archive'), at = path.join(dir, 'manuscripts', 'ms-salt');
await ensureArchiveLayout(dir); fs.mkdirSync(at, { recursive: true });
fs.writeFileSync(path.join(at, '01.md'), 'Mara came down to the quay. She shook the salt from her grey hair.\n\n“Mara,” said Tom, “you are late.”\n\nThe inn was full. Tom looked for Mara. Her hair was black.\n');
fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: 'ms-salt', title: 'Salt', kind: 'novel', chapters: [{ id: 'ms-salt/01', n: 1, title: 'One', file: '01.md' }] }));

await check('an error while an answer is read ends that answer, and is told', async () => {
  says('Because it moves.');
  await assert.rejects(streamAgentReply({ agent: 'claude', prompt: 'Why?', useMcp: false, bin, onDelta() { throw new Error('not of this shape'); } }), /not of this shape/);
});

await check('lists of words, numbers and nothing are no reason to stop', async () => {
  const ways = { tell() {}, open() {}, runner: null };
  for (const list of [['none'], [null], [7], [[]], [{}]]) for (const [key, ask] of [['disagreements', () => askForDisagreements(dir, 'ms-salt', { agent: 'claude', name: 'Mara' }, ways)], ['suggestions', () => askForSuggestions(dir, 'ms-salt', { agent: 'claude', ask: 'tighten' }, ways)]]) {
    const words = JSON.stringify({ [key]: list }); says(words);
    const runner = async (o) => streamAgentReply({ agent: 'claude', prompt: 'x', useMcp: false, bin, signal: o.signal, onDelta: o.onDelta });
    ways.runner = runner;
    assert.equal((await ask()).added, 0, words);
  }
});

fs.rmSync(home, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
