#!/usr/bin/env node
// Asked to arrange the graph, an agent is told the names of its groups and what stands in it: never of a group in which
// something is private. Made-up notes and books only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { resetAgentRunner, setAgentRunner } from '../server/arrange.mjs';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { startServer } from '../server/index.mjs';
import { setExclusion } from '../server/memory/index.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
};

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-graph-names-'));
const write = async (file, what) => {
  await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), typeof what === 'string' ? what : JSON.stringify(what));
};
await write('books/w-pilots/meta.json', { id: 'w-pilots', title: 'The Pilots of Skerry', author: 'A. Pell', year: 1900 });
await write('books/w-pilots/text/t-pilots-1.json', {
  id: 't-pilots-1',
  workId: 'w-pilots',
  title: 'One',
  blocks: [1, 2, 3].map((n) => ({ id: `t-pilots-1:${n}`, n, type: 'para', text: `Line ${n} of the pilots, long enough to be a paragraph of its own.` })),
});
await write('memory/notes/Garnet/Opal.md', '# Opal\n\nThe quince stood by the wall for a very long time.\n');
await write('memory/notes/Garnet/Jasper.md', '# Jasper\n\nNobody ever came for the quince, and it stood.\n');
await write('memory/notes/Fenwick/Tallow.md', '# Tallow\n\nThe tallow burns above the water all night.\n');

const srv = await startServer({ archiveDir: dir, port: 0 });
const base = `http://${srv.host}:${srv.port}`;
const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
const groups = async () => (await (await fetch(`${base}/api/graph`, { headers })).json()).clusters.map((c) => c.name);

/** What the page says when the graph is in front of you and a note is selected in it (ui/js/arrange.js). */
const page = async () => {
  const motifs = await groups();
  return {
    theme: 'mordant',
    motifs,
    graphDescription: `selected: “Opal”\nflocks:\n${motifs.map((name) => `  ${name} · 2`).join('\n')}`,
    handDescription: 'place: graph (note:Garnet/Opal.md)\ntheme: mordant',
  };
};
let told = '',
  reply = '{"say":"As it is.","do":[]}';
setAgentRunner(async (asked) => {
  told += asked.prompt;
  return reply;
});
setConversationRunner(async (asked) => {
  told += asked.prompt;
  asked.onDelta?.('As it is.');
  return 'As it is.';
});
const arrange = async (state, graph = 'planet') => {
  told = '';
  const res = await fetch(`${base}/api/arrange`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ agent: 'claude', request: 'Make it calm', place: 'graph', graph, state }),
  });
  assert.match(await res.text(), /event: done/);
  assert.ok(told.length > 1000, 'the agent was asked');
  return told;
};
const LEFT = /"excluded":\[[^\]]*Garnet/;
const ledger = async () => (await (await fetch(`${base}/api/privacy/outbound?limit=1`, { headers })).json());

try {
  const all = await groups();
  await check('with nothing private, an agent is told the groups and what the graph says of itself', async () => {
    assert.ok(all.some((n) => /garnet/i.test(n)) && all.some((n) => /fenwick/i.test(n)), `the groups are ${all.join(', ')}`);
    const words = await arrange(await page());
    for (const word of [/Garnet/, /Fenwick/, /Opal/, /flocks:/]) assert.match(words, word);
  });

  await check('a private folder: neither its name nor a note in it, and the open groups are still named', async () => {
    await setExclusion(dir, 'note-folder:Garnet');
    const words = await arrange(await page());
    assert.doesNotMatch(words, /garnet|opal|jasper/i);
    assert.match(words, /Fenwick/);
    const sent = JSON.stringify(await ledger());
    assert.doesNotMatch(sent.replace(/"excluded":\[[^\]]*\]/g, ''), /garnet|opal|jasper/i, 'what is written down as sent is what was sent');
    assert.match(sent, LEFT, 'what was kept back is written down too');
  });

  await check('an answer that names no group there is: asked again, the agent is told the open ones only', async () => {
    const before = reply;
    reply = '{"say":"Closer.","do":[{"verb":"frame","target":{"motif":"Nowhere At All"},"params":{},"reason":"x"}]}';
    const words = await arrange(await page(), 'celestial');
    reply = before;
    assert.match(words, /Nowhere At All/, 'asked a second time');
    assert.match(words, /Available: .*Fenwick/);
    assert.doesNotMatch(words, /garnet|opal|jasper/i);
  });

  await check('what the graph says of itself stays here as soon as anything is private, whatever it shows', async () => {
    const words = await arrange({ theme: 'mordant', graphDescription: 'selected: “Gone Quarry”' });
    assert.doesNotMatch(words, /quarry/i);
  });

  await check('a page that still shows an older graph: a name that is in none of the groups now is not passed on', async () => {
    const words = await arrange({ ...(await page()), motifs: ['Garnet', 'Gone Quarry', ...(await groups())] });
    assert.doesNotMatch(words, /garnet|quarry/i);
  });

  await check('all notes private: no folder is named, the book is', async () => {
    await setExclusion(dir, 'note-folder:Garnet', false);
    await setExclusion(dir, 'all:linked-notes');
    const words = await arrange(await page());
    assert.doesNotMatch(words, /garnet|opal|jasper|fenwick|tallow/i);
    assert.match(words, /Pilots of Skerry/);
  });

  await check('a question asked with the same words of the page gets them no further', async () => {
    told = '';
    const res = await fetch(`${base}/api/summon`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ agent: 'claude', prompt: 'What is this?', place: 'graph', graph: 'planet', state: await page() }),
    });
    await res.text();
    assert.ok(told.length > 500, `the agent was asked (${res.status})`);
    assert.doesNotMatch(told, /garnet|opal|jasper|fenwick/i);
    assert.match(JSON.stringify(await ledger()), LEFT);
  });
} finally {
  resetAgentRunner();
  setConversationRunner(null);
  await srv.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
if (failed) process.exitCode = 1;
