#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createJsonFieldStreamer } from '../server/connections/judge.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function run() {
  await check('createJsonFieldStreamer extracts clean prose incrementally across escapes, orderings, and fences', async () => {
    const runChunks = (chunks) => {
      const out = [];
      const feed = createJsonFieldStreamer('text', (d) => out.push(d));
      for (const c of chunks) feed(c);
      return out.join('');
    };

    assert.equal(
      runChunks(['{"stance":"def', 'end","te', 'xt":"Browne\\u20', '19s urns and \\"farms\\"\\nstill hold."}']),
      'Browne’s urns and "farms"\nstill hold.'
    );
    assert.equal(
      runChunks(['```json\n{"text": "You are right, these differ.", "stance": "concede"}\n```']),
      'You are right, these differ.'
    );
    assert.equal(
      runChunks(['{"notes": ["a", "b"], "nested": {"text": "ignore me"}, "text": "Only top level."}']),
      'Only top level.'
    );
    assert.equal(
      runChunks(['Plain non-JSON chatter without braces']),
      ''
    );
  });

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
