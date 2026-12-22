#!/usr/bin/env node
// GET /api/graph/timeline: the day each node and tie of the graph came into the archive,
// taken only from dates that are really written down, never from the ones the app fills in.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { realDay } from '../server/graph-days.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err && err.message ? err.message : err).replace(/\s+/g, ' ').trim()}`);
  }
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-timeline-'));
const put = async (rel, body) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, typeof body === 'string' ? body : JSON.stringify(body));
};
const lines = (...rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;
const book = async (id, extra) => {
  await put(`books/${id}/meta.json`, { id, title: id, author: 'Someone', year: 1850, ...extra });
  for (const n of [1, 2]) {
    await put(`books/${id}/text/00${n}.json`, {
      id: `t-${id}-${n}`,
      title: `Chapter ${n}`,
      blocks: [{ id: `t-${id}-${n}:1`, kind: 'p', text: `The first words of chapter ${n}.` }],
      footnotes: [],
    });
  }
};
const copy = (id, day, files) =>
  put(`history/days/${id}.json`, { id, day, at: `${day}T20:00:00.000Z`, auto: true, files: files.map((p) => ({ path: p })) });

await book('w-dated', { acquired: '2025-03-04' });
await book('w-later', { acquired: '2025-05-01' });
await book('w-undated', {});
await book('w-copied', {});
await put('notes/w-dated.jsonl', lines(
  { id: 'a-dated', kind: 'note', target: 't-w-dated-1:1', note: 'Dated.', date: '2025-03-10' },
  { id: 'a-undated', kind: 'note', target: 't-w-dated-1:1', note: 'No date.' },
  { id: 'a-early', kind: 'note', target: 't-w-dated-2:1', note: 'Older than the book here.', date: '2024-01-01' }
));
await put('memory/yours/2025-04-02-walk.md', '---\ntitle: Walk\n---\n\nA walk.\n');
await put('memory/yours/loose.md', '---\nid: h-loose\ntitle: Loose\n---\n\nNo date anywhere.\n');
await put('memory/notes/Made.md', '---\ncreated: 2025-02-01\n---\n\nTo [[Plain]] and [[Seen]].\n');
await put('memory/notes/Plain.md', 'Nothing says when.\n');
await put('memory/notes/Seen.md', 'To [[2025-02-20]].\n');
await put('memory/notes/Old.md', 'There before the copies began.\n');
await put('memory/notes/2025-02-20.md', 'A day of its own.\n');
await put('memory/notes/Ahead.md', '---\ndate: 2999-01-01\n---\n\nStill to come.\n');
await put('manuscripts/ms-one/manuscript.json', {
  id: 'ms-one', title: 'One', started: '2025-01-05',
  chapters: [
    { id: 'm-one-1', n: 1, file: '01-a.md', title: 'A', lastEdited: '2025-06-09' },
    { id: 'm-one-2', n: 2, file: '02-b.md', title: 'B', lastEdited: '2025-03-01' },
  ],
});
await put('manuscripts/ms-one/01-a.md', 'Words.\n');
await put('manuscripts/ms-one/02-b.md', 'More words.\n');
await put('memory/agents/claude/understanding.jsonl', lines(
  { id: 'cl-u-01', kind: 'understanding', title: 'Dated', text: 'x', created: '2025-04-20', date: '2025-04-20', updated: '2025-04-20' },
  { id: 'cl-u-02', kind: 'understanding', title: 'Undated', text: 'x', updated: '2025-04-21' }
));
await put('summons/s-dated.json', { id: 's-dated', date: '2025-04-11', agent: 'claude', anchor: { ref: 't-w-undated-1:1' }, prompt: 'Why?' });
await put('summons/s-undated.json', { id: 's-undated', agent: 'claude', anchor: { ref: 't-w-dated-1:1' }, prompt: 'Why not?' });
await copy('2025-02-10-aa', '2025-02-10', ['memory/notes/Old.md', 'manuscripts/ms-one/02-b.md']);
await copy('2025-02-14-aa', '2025-02-14', ['memory/notes/Old.md', 'memory/notes/Seen.md', 'manuscripts/ms-one/01-a.md', 'books/w-copied/meta.json']);
await copy('2025-02-15-aa', '2025-02-15', ['memory/notes/Old.md', 'memory/notes/Seen.md']);

let srv = null;
try {
  srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  const get = async (url) => fetch(`http://127.0.0.1:${srv.port}${url}`, { headers: { 'X-Alexandria-Token': srv.token } });
  const g = await (await get('/api/graph/timeline')).json();
  const node = (id) => {
    const n = g.nodes.find((x) => x.id === id);
    assert.ok(n, `Expected ${id} in the graph`);
    return n;
  };
  const tie = (a, b, kind) => {
    const e = g.edges.find((x) => {
      const ends = [g.nodes[x.source].id, g.nodes[x.target].id];
      return x.kind === kind && ends.includes(a) && ends.includes(b);
    });
    assert.ok(e, `Expected a ${kind} tie between ${a} and ${b}`);
    return e;
  };

  await check('a thing has the day written in its own record', () => {
    assert.equal(node('w-dated').day, '2025-03-04');
    assert.equal(node('t-w-dated-2').day, '2025-03-04', 'A chapter came with its book');
    assert.equal(node('t-w-dated-1:1').day, '2025-03-04', 'So did a passage');
    assert.equal(node('a-dated').day, '2025-03-10');
    assert.equal(node('h-2025-04-02').day, '2025-04-02');
    assert.equal(node('note:Made.md').day, '2025-02-01');
    assert.equal(node('note:2025-02-20.md').day, '2025-02-20');
    assert.equal(node('ms-one').day, '2025-01-05');
    assert.equal(node('cl-u-01').day, '2025-04-20');
    assert.equal(node('s-dated').day, '2025-04-11');
  });

  await check('a thing without a written date has none, never the day the app fills in', () => {
    for (const id of ['w-undated', 't-w-undated-1', 'a-undated', 'h-loose', 'note:Plain.md', 'note:Ahead.md', 'cl-u-02', 's-undated']) {
      assert.equal(node(id).day, null, `${id} has no known day`);
    }
  });

  await check('without a date of its own, a thing has the day of the first daily copy that holds it', () => {
    assert.equal(node('note:Seen.md').day, '2025-02-14');
    assert.equal(node('w-copied').day, '2025-02-14');
    assert.equal(node('m-one-1').day, '2025-02-14', 'Not the day it was last written');
    assert.equal(node('note:Old.md').day, null, 'What the oldest copy holds was there before it');
    assert.equal(node('m-one-2').day, null, 'The day it was last written is not the day it came');
  });

  await check('a tie has the day of the record that made it, or the later day of its two ends', () => {
    assert.equal(tie('a-dated', 't-w-dated-1:1', 'annotates').day, '2025-03-10');
    assert.equal(tie('a-undated', 't-w-dated-1:1', 'annotates').day, null);
    assert.equal(tie('a-early', 't-w-dated-2:1', 'annotates').day, '2025-03-04', 'Never before one of its ends');
    assert.equal(tie('s-dated', 't-w-undated-1:1', 'inferred').day, '2025-04-11');
    assert.equal(tie('note:Made.md', 'note:Seen.md', 'links').day, '2025-02-14');
    assert.equal(tie('note:Seen.md', 'note:2025-02-20.md', 'links').day, '2025-02-20');
    assert.equal(tie('note:Made.md', 'note:Plain.md', 'links').day, null);
  });

  await check('the timeline sums up what the nodes and ties say, and the graph itself is the same', async () => {
    const plain = await (await get('/api/graph')).json();
    const without = ({ day, ...rest }) => rest;
    assert.deepEqual(g.nodes.map(without), plain.nodes);
    assert.deepEqual(g.edges.map(without), plain.edges);
    const t = g.timeline;
    const seen = [...new Set([...g.nodes, ...g.edges].map((x) => x.day).filter(Boolean))].sort();
    assert.deepEqual(t.days, seen);
    assert.equal(t.firstDay, '2024-01-01');
    assert.equal(t.lastDay, seen.at(-1));
    assert.equal(t.datedNodes + t.unknownNodes, g.nodes.length);
    assert.equal(t.unknownNodes, g.nodes.filter((n) => n.day === null).length);
    assert.equal(t.datedEdges + t.unknownEdges, g.edges.length);
    assert.equal(t.unknownEdges, g.edges.filter((e) => e.day === null).length);
  });

  await check('one group can be asked for, and a group that is not there is 404', async () => {
    const group = g.clusters[node('w-dated').cluster].id;
    const one = await (await get(`/api/graph/timeline?group=${encodeURIComponent(group)}`)).json();
    assert.equal(one.nodes.find((n) => n.id === 'w-dated').day, '2025-03-04');
    assert.equal((await get('/api/graph/timeline?group=c-nowhere')).status, 404);
  });

  await check('a new date on a page and a new daily copy are seen the next time', async () => {
    await put('memory/yours/loose.md', '---\nid: h-loose\ntitle: Loose\ndate: 2025-05-05\n---\n\nNow it has one.\n');
    await copy('2025-02-16-aa', '2025-02-16', ['memory/notes/Plain.md']);
    const until = Date.now() + 8000;
    let next;
    do {
      next = await (await get('/api/graph/timeline')).json();
      if (next.nodes.find((n) => n.id === 'h-loose')?.day) break;
      await new Promise((r) => setTimeout(r, 50));
    } while (Date.now() < until);
    assert.equal(next.nodes.find((n) => n.id === 'h-loose').day, '2025-05-05');
    assert.equal(next.nodes.find((n) => n.id === 'note:Plain.md').day, '2025-02-16');
  });

  await check('answering an agent and writing in a chapter change no day', async () => {
    const send = (method, url, body) => fetch(`http://127.0.0.1:${srv.port}${url}`, {
      method,
      headers: { 'X-Alexandria-Token': srv.token, Origin: `http://127.0.0.1:${srv.port}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const reply = await send('POST', '/api/agent-memory/cl-u-01/reply', { stance: 'not-so', text: 'No.' });
    assert.ok(reply.ok, `reply: ${reply.status}`);
    const saved = await send('PUT', '/api/manuscripts/ms-one/chapters/2', { text: 'More words, and more.\n' });
    assert.ok(saved.ok, `save: ${saved.status}`);
    const next = await (await get('/api/graph/timeline')).json();
    assert.equal(next.nodes.find((n) => n.id === 'cl-u-01').day, '2025-04-20');
    const chapter = next.nodes.find((n) => n.type === 'scene' && n.label === node('m-one-2').label);
    assert.ok(chapter, `Expected the chapter by its name, got: ${next.nodes.filter((n) => n.type === 'scene').map((n) => `${n.id} ${n.label}`)}`);
    assert.equal(chapter.day, null);
  });

  await check('an entry from Obsidian without a date does not pass off its file time as one', async () => {
    const vault = path.join(dir, '..', `${path.basename(dir)}-vault`);
    try {
      await fs.mkdir(path.join(vault, 'Daily'), { recursive: true });
      await fs.writeFile(path.join(vault, 'Daily', 'a stroll.md'), 'I went for a stroll.\n');
      await fs.utimes(path.join(vault, 'Daily', 'a stroll.md'), new Date('2023-05-05T12:00:00Z'), new Date('2023-05-05T12:00:00Z'));
      await fs.writeFile(path.join(vault, 'Daily', 'dated.md'), '---\ndate: 2023-06-06\n---\n\nThis one says when.\n');
      const res = await fetch(`http://127.0.0.1:${srv.port}/api/notes/import/obsidian/run`, {
        method: 'POST',
        headers: { 'X-Alexandria-Token': srv.token, Origin: `http://127.0.0.1:${srv.port}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ vaultPath: vault, folders: [{ path: 'Daily', action: 'daybook' }] }),
      });
      assert.ok(res.ok, `import: ${res.status}`);
      const until = Date.now() + 10000;
      let found = [];
      while (Date.now() < until && found.length < 2) {
        const next = await (await get('/api/graph/timeline')).json();
        found = next.nodes.filter((n) => n.type === 'memory' && /^(a stroll|dated)$/i.test(n.label));
        if (found.length < 2) await new Promise((r) => setTimeout(r, 100));
      }
      assert.deepEqual(Object.fromEntries(found.map((n) => [n.label.toLowerCase(), n.day])), { 'a stroll': null, dated: '2023-06-06' });
    } finally {
      await fs.rm(vault, { recursive: true, force: true });
    }
  });

  await check('only real days count', () => {
    assert.equal(realDay('2025-02-28T23:10:00Z'), '2025-02-28');
    assert.equal(realDay('[[2025-02-28]]'), '2025-02-28');
    for (const v of ['2025-02-30', '2025', 'soon', '', null, 20250228, '2999-01-01']) assert.equal(realDay(v), null);
  });
} finally {
  if (srv) await srv.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
