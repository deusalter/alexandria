#!/usr/bin/env node
// GET /api/graph/timeline: the day each node and tie of the graph came into the archive,
// taken only from dates that are really written down, never from the ones the app fills in.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { followChapters, realDay } from '../server/history/first-days.mjs';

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
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const copy = (id, day, files) =>
  put(`history/days/${id}.json`, { id, day, at: `${day}T20:00:00.000Z`, auto: true, files: files.map((p) => (typeof p === 'string' ? { path: p } : { path: p[0], sha256: sha(p[1]), size: p[1].length, words: p[1].trim() ? 1 : 0 })) });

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
await copy('2025-02-14-aa', '2025-02-14', ['memory/notes/Old.md', 'memory/notes/Seen.md', ['manuscripts/ms-one/01-a.md', 'Words.\n'], 'books/w-copied/meta.json']);
await copy('2025-02-15-aa', '2025-02-15', ['memory/notes/Old.md', 'memory/notes/Seen.md', ['manuscripts/ms-one/01-a.md', 'Words.\n']]);
// Forgotten on the 20th and written again later. The copy of the 18th came only after that, from another computer.
await put('memory/notes/Anew.md', 'Written again.\n');
await put('history/forgotten/2025-02-20.json', { at: '2025-02-20T12:00:00.000Z', pages: [sha('memory/notes/Anew.md')], files: [] });
await copy('2025-02-18-bb', '2025-02-18', ['memory/notes/Old.md', 'memory/notes/Seen.md', 'memory/notes/Anew.md']);
await copy('2025-02-22-aa', '2025-02-22', ['memory/notes/Old.md', 'memory/notes/Seen.md', 'memory/notes/Anew.md']);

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

  await check('a page that you had forgotten and wrote again has the day on which it came again', () => {
    assert.equal(node('note:Anew.md').day, '2025-02-22');
    assert.equal(node('note:Seen.md').day, '2025-02-14');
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
    await copy('2025-02-16-aa', '2025-02-16', ['memory/notes/Plain.md', ['manuscripts/ms-one/01-a.md', 'Words.\n']]);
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

  await check('a chapter keeps its day when it gets a new title', async () => {
    const res = await fetch(`http://127.0.0.1:${srv.port}/api/manuscripts/ms-one/chapters/1`, {
      method: 'PUT',
      headers: { 'X-Alexandria-Token': srv.token, Origin: `http://127.0.0.1:${srv.port}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Another Name', text: 'Words.\n' }),
    });
    assert.ok(res.ok, `rename: ${res.status}`);
    const names = await fs.readdir(path.join(dir, 'manuscripts', 'ms-one'));
    assert.ok(names.includes('01-another-name.md') && !names.includes('01-a.md'), `renamed: ${names}`);
    const day = async () => {
      const next = await (await get('/api/graph/timeline')).json();
      return next.nodes.find((n) => n.type === 'scene' && /Another Name/.test(n.label))?.day;
    };
    assert.equal(await day(), '2025-02-14', 'Before the next daily copy too');
    await copy('2025-02-17-aa', '2025-02-17', [['manuscripts/ms-one/01-another-name.md', 'Words.\n']]);
    assert.equal(await day(), '2025-02-14');
  });

  await check('an empty chapter written later keeps its day, and a new empty one gets its own', async () => {
    await put('manuscripts/ms-two/manuscript.json', { id: 'ms-two', title: 'Two', chapters: [
      { id: 'm-two-1', n: 1, file: '01-opening.md', title: 'Opening' }, { id: 'm-two-2', n: 2, file: '02-second.md', title: 'Second' },
      { id: 'm-two-3', n: 3, file: '03-third.md', title: 'Third' },
    ] });
    await put('manuscripts/ms-two/01-opening.md', 'Words.\n');
    await put('manuscripts/ms-two/02-second.md', 'Written now.\n');
    await put('manuscripts/ms-two/03-third.md', '');
    const chapter = (name, text) => [`manuscripts/ms-two/${name}.md`, text];
    await copy('2025-03-01-aa', '2025-03-01', [chapter('01-opening', 'Words.\n'), chapter('02-second', '')]);
    await copy('2025-06-01-aa', '2025-06-01', [chapter('01-opening', 'Words.\n'), chapter('02-second', 'Written now.\n'), chapter('03-third', '')]);
    const until = Date.now() + 8000;
    let days = {};
    do {
      const next = await (await get('/api/graph/timeline')).json();
      days = Object.fromEntries(next.nodes.filter((n) => /^m-two-/.test(n.id)).map((n) => [n.id, n.day]));
      if (Object.keys(days).length < 3) await new Promise((r) => setTimeout(r, 50));
    } while (Object.keys(days).length < 3 && Date.now() < until);
    assert.deepEqual(days, { 'm-two-1': '2025-03-01', 'm-two-2': '2025-03-01', 'm-two-3': '2025-06-01' });
  });

  await check('a chapter without a title keeps its day when it gets one, and a new one gets its own', async () => {
    const words = (id, chapters) => Promise.all([
      put(`manuscripts/${id}/manuscript.json`, {
        id, title: id, chapters: chapters.map(([file]) => ({ id: `${id}-${Number(file.slice(0, 2))}`, n: Number(file.slice(0, 2)), file: `${file}.md`, title: file })),
      }),
      ...chapters.map(([file, text]) => put(`manuscripts/${id}/${file}.md`, text)),
    ]);
    const inCopy = (id, chapters) => chapters.map(([file, text]) => [`manuscripts/${id}/${file}.md`, text]);
    // Named, and a sentence added, on the day an empty one was begun.
    const first = [['01-arrival', 'Words. And more.\n'], ['02-chapter', '']];
    // The old title is given to a new chapter.
    const second = [['01-before', 'It began. Long ago.\n'], ['02-one', 'One.\n'], ['03-prologue', 'Another.\n']];
    await words('ms-three', first);
    await words('ms-four', second);
    // From Obsidian: a chapter put in the middle there moves the last one to another number.
    const third = [['01-one', 'One.\n'], ['02-middle', 'Middle.\n'], ['03-last', 'Last.\n']];
    await words('ms-five', third);
    await put('imports/obsidian.json', { version: 1, vaults: { v: { vaultPath: '', files: {}, manuscriptsByFolder: { Novel: 'ms-five' } } } });
    await copy('2025-02-01-bb', '2025-02-01', []);
    await copy('2025-02-20-aa', '2025-02-20', [
      ...inCopy('ms-three', [['01-chapter', 'Words.\n']]),
      ...inCopy('ms-four', [['01-prologue', 'It began.\n'], ['02-one', 'One.\n']]),
      ...inCopy('ms-five', [['01-one', 'One.\n'], ['02-last', 'Last.\n']]),
    ]);
    await copy('2025-06-02-aa', '2025-06-02', [...inCopy('ms-three', first), ...inCopy('ms-four', second), ...inCopy('ms-five', third)]);
    const until = Date.now() + 8000;
    let days = {};
    do {
      const next = await (await get('/api/graph/timeline')).json();
      days = Object.fromEntries(next.nodes.filter((n) => /^ms-(three|four|five)-/.test(n.id)).map((n) => [n.id, n.day]));
      if (Object.keys(days).length < 8) await new Promise((r) => setTimeout(r, 50));
    } while (Object.keys(days).length < 8 && Date.now() < until);
    assert.deepEqual(days, {
      'ms-three-1': '2025-02-20', 'ms-three-2': '2025-06-02',
      'ms-four-1': '2025-02-20', 'ms-four-2': '2025-02-20', 'ms-four-3': '2025-06-02',
      'ms-five-1': '2025-02-20', 'ms-five-2': '2025-06-02', 'ms-five-3': '2025-02-20',
    });
  });

  await check('chapters from Obsidian are followed when their numbers move, and a new one never takes another one\'s day', () => {
    const m = (o) => new Map(Object.entries(o).map(([k, v]) => [`manuscripts/ms/${k}.md`, v]));
    const follow = (before, now) => {
      const origin = new Map([...m(before).keys()].map((k) => [k, 'old']));
      const got = followChapters(m(before), m(now), origin, 'new');
      return Object.fromEntries([...got].map(([k, v]) => [k.slice('manuscripts/ms/'.length, -3), v]));
    };
    const novel = { '01-arrival': 'a', '02-departure': 'd' };
    assert.deepEqual(follow(novel, { '01-arrival': 'a', '02-a-new-middle': 'm', '03-departure': 'd' }),
      { '01-arrival': 'old', '02-a-new-middle': 'new', '03-departure': 'old' });
    assert.deepEqual(follow(novel, { '01-arrival': 'a2', '02-a-new-middle': 'm', '03-departure': 'd2' }),
      { '01-arrival': 'old', '02-a-new-middle': null, '03-departure': null }, 'Moved with other words: not known');
    assert.deepEqual(follow({ '01-prologue': 'p', '02-one': 'o' }, { '01-before': 'p2', '02-one': 'o', '03-prologue': 'n' }),
      { '01-before': null, '02-one': 'old', '03-prologue': null }, 'A title used again is not the same chapter');
    assert.deepEqual(follow({ '01-chapter': 'a' }, { '01-arrival': 'a2', '02-chapter': null }), { '01-arrival': null, '02-chapter': null });
    assert.deepEqual(follow({ '01-notes': 'a' }, { '01-notes': 'n', '02-notes': 'a2' }), { '01-notes': null, '02-notes': null });
    assert.deepEqual(follow({ '01-notes': 'a', '02-notes': 'b' }, { '01-notes': 'a2', '02-notes': 'b2' }), { '01-notes': 'old', '02-notes': 'old' });
    assert.deepEqual(follow(novel, { '01-arrival': 'a', '02-leaving': 'd' }), { '01-arrival': 'old', '02-leaving': 'old' });
    assert.deepEqual(follow(novel, { '01-arrival': 'a', '02-leaving': 'x' }), { '01-arrival': 'old', '02-leaving': null },
      'A new title and new words at once, or another chapter: not known');
    assert.deepEqual(follow({ '01-untitled': 'a', '02-untitled': 'b' }, { '01-untitled': 'n', '02-untitled': 'a', '03-untitled': 'b' }),
      { '01-untitled': null, '02-untitled': null, '03-untitled': null }, 'Moved, or begun from the same words: not known');
    assert.deepEqual(follow({ '01-opening': 'o', '02-second': null }, { '01-opening': 'o', '02-second': 's', '03-third': null }),
      { '01-opening': 'old', '02-second': 'old', '03-third': 'new' }, 'Chapters without words are all alike');
    assert.deepEqual(follow({ '01-opening': 'o', '02-second': 'todo' }, { '01-opening': 'o', '02-second': 's', '03-third': 'todo' }),
      { '01-opening': 'old', '02-second': 'old', '03-third': 'new' }, 'So are those that begin with the same words');
    for (const same of [null, 'todo']) {
      assert.deepEqual(follow({ '01-opening': 'o', '02-second': same }, { '01-opening': 'o', '03-third': same }),
        { '01-opening': 'old', '03-third': null }, 'One is gone, and another one came: not known');
    }
  });

  await check('an entry from Obsidian without a date does not pass off its file time as one', async () => {
    const vault = path.join(dir, '..', `${path.basename(dir)}-vault`);
    try {
      await fs.mkdir(path.join(vault, 'Daily'), { recursive: true });
      await fs.writeFile(path.join(vault, 'Daily', 'a stroll.md'), 'I went for a stroll.\n');
      await fs.utimes(path.join(vault, 'Daily', 'a stroll.md'), new Date('2023-05-05T12:00:00Z'), new Date('2023-05-05T12:00:00Z'));
      await fs.writeFile(path.join(vault, 'Daily', 'dated.md'), '---\ndate: 2023-06-06\n---\n\nThis one says when.\n');
      const bringIn = async (action) => {
        const res = await fetch(`http://127.0.0.1:${srv.port}/api/notes/import/obsidian/run`, {
          method: 'POST',
          headers: { 'X-Alexandria-Token': srv.token, Origin: `http://127.0.0.1:${srv.port}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ vaultPath: vault, folders: [{ path: 'Daily', action }] }),
        });
        assert.ok(res.ok, `import: ${res.status}`);
      };
      await bringIn('daybook');
      const until = Date.now() + 10000;
      let found = [];
      while (Date.now() < until && found.length < 2) {
        const next = await (await get('/api/graph/timeline')).json();
        found = next.nodes.filter((n) => n.type === 'memory' && /^(a stroll|dated)$/i.test(n.label));
        if (found.length < 2) await new Promise((r) => setTimeout(r, 100));
      }
      assert.deepEqual(Object.fromEntries(found.map((n) => [n.label.toLowerCase(), n.day])), { 'a stroll': null, dated: '2023-06-06' });

      // Changed here and there, twice, and then brought in once more as linked notes.
      const yours = path.join(dir, 'memory', 'yours');
      const entry = (await fs.readdir(yours)).find((n) => /stroll/.test(n));
      await fs.appendFile(path.join(yours, entry), 'And I came home.\n');
      for (const [i, day] of ['2023-05-06', '2023-05-07'].entries()) {
        const file = path.join(vault, 'Daily', 'a stroll.md');
        await fs.writeFile(file, `I went for a stroll, ${i + 2} times.\n`);
        await fs.utimes(file, new Date(`${day}T12:00:00Z`), new Date(`${day}T12:00:00Z`));
        await bringIn('daybook');
      }
      const strolls = async () => (await fs.readdir(yours)).filter((n) => /stroll/.test(n)).length;
      assert.equal(await strolls(), 3, 'The entry and two copies kept beside it');
      await bringIn('notes');
      const later = Date.now() + 10000;
      do {
        const next = await (await get('/api/graph/timeline')).json();
        found = next.nodes.filter((n) => n.type === 'memory' && /^a stroll/i.test(n.label));
        if (found.length < 3) await new Promise((r) => setTimeout(r, 100));
      } while (Date.now() < later && found.length < 3);
      assert.deepEqual(found.map((n) => [n.id, n.day]).sort(), [['h-2023-05-05', null], ['h-2023-05-06', null], ['h-2023-05-07', null]]);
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
