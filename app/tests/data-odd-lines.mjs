#!/usr/bin/env node
// A list in one of your files may hold something that is no entry: a `null`, a bare word, a number. Written by hand, by an
// agent or by another program, it is passed over, and everything around it is there.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { startServer } from '../server/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-odd-lines-'));
const put = async (rel, body) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, typeof body === 'string' ? body : JSON.stringify(body));
};
const odd = (...good) => [null, 'a word', 7, {}, ...good];
const lines = (...rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;
const [A, B] = ['t-w-sea-1:1', 't-w-sea-1:2'];

await put('books/w-sea/meta.json', { id: 'w-sea', title: 'The Sea', author: 'Someone', year: 1850, acquired: '2025-03-04', motifs: odd('m-tide'), passages: odd({ id: 'p-sea-1', textId: 't-w-sea-1', title: 'A passage' }) });
await put('books/w-sea/text/001.json', {
  id: 't-w-sea-1', title: 'Chapter 1', footnotes: odd({ id: 'fn-1', n: 1, text: 'A footnote.' }),
  blocks: odd({ id: A, n: 1, kind: 'p', text: 'The harbour lay still.' }, { id: B, n: 2, kind: 'p', text: 'The tide came in.' }),
});
await put('notes/w-sea.jsonl', lines(null, 'a word', 7, { id: 'a-001', kind: 'note', target: A, quote: 'harbour', note: 'A mark of mine.', date: '2025-03-10', links: odd(B), motifs: odd('m-tide') }));
await put('memory/yours/2025-04-02-walk.md', '---\nid: h-walk\ntitle: Walk\ndate: 2025-04-02\nlinks: [null, 7, "t-w-sea-1:1"]\nmotifs: [null, m-tide]\n---\n\nA walk.\n');
await put('manuscripts/ms-one/manuscript.json', {
  id: 'ms-one', title: 'One', started: '2025-01-05', parts: odd({ n: 1, title: 'Part' }), motifs: odd('m-tide'), synopsis: odd('A synopsis.'),
  characters: odd({ id: 'c-ann', name: 'Ann', chapters: odd(1) }),
  chapters: odd({ id: 'ms-one/01', n: 1, file: '01-a.md', title: 'A', motifs: odd('m-tide') }),
});
await put('manuscripts/ms-one/01-a.md', 'Words of mine.\n');
await put('memory/agents/claude/understanding.jsonl', lines(null, 7, { id: 'cl-u-01', kind: 'understanding', title: 'Understood', text: 'x', created: '2025-04-20', revisions: odd() }));
await put('memory/agents/claude/hypotheses.jsonl', lines(null, 7, { id: 'cl-h-01', kind: 'hypothesis', claim: 'A claim.', created: '2025-04-20', evidence: odd({ ref: A, weight: 1 }), history: odd({ date: '2025-04-20', confidence: 0.5 }) }));
await put('memory/agents/claude/research.jsonl', lines(null, 7, { id: 'cl-r-01', kind: 'research', question: 'A question?', date: '2025-04-20', sources: odd({ ref: B }), findings: odd('Found.'), replies: odd({ text: 'I see.', date: '2025-04-21' }), revisions: odd() }));
await put('summons/s-1.json', {
  id: 's-1', date: '2025-04-11', agent: 'claude', anchor: { ref: A, quote: 'harbour' }, prompt: 'Why is it still?', response: odd('Because.'), followups: odd({ text: 'And then?' }),
  residue: { gloss: 'Stillness', crossrefs: odd({ from: A, to: 'w-sea', label: 'Still' }), memory: odd('cl-u-01') },
});
await put('summons/s-2.json', {
  id: 's-2', date: '2025-04-12', agent: 'claude', anchor: { ref: A }, participants: odd('claude'),
  turns: odd({ id: 'turn-1', by: 'you', text: 'Asked in turns?', at: '2025-04-12T10:00:00.000Z', status: 'done' }),
});
await put('discoveries/d-001.json', { id: 'd-001', date: '2025-04-12', agent: 'claude', title: 'A tie', status: 'new', nodes: [{ ref: A }, { ref: B }], motifs: odd('m-tide'), answers: odd({ text: 'Yes.' }) });

let srv = null;
try {
  srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
  const get = async (url) => {
    const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { headers: { 'X-Alexandria-Token': srv.token } });
    const text = await res.text();
    return { status: res.status, text };
  };
  for (const [url, ...holds] of [
    ['/api/corpus.json', 'A mark of mine.', 'Why is it still?', 'A claim.'],
    ['/api/corpus.js'],
    ['/api/graph', 's-1', 'cl-h-01', 'cl-r-01', 'd-001'],
    ['/api/graph/timeline', '2025-04-11'],
    [`/api/links?ref=${A}`, 's-1'],
    ['/api/links?ref=s-1'],
    ['/api/links?ref=cl-h-01'],
    ['/api/works/w-sea'],
    ['/api/texts/t-w-sea-1', 'The tide came in.'],
    ['/api/search?q=harbour'],
    ['/api/agent-memory', 'A claim.'],
    ['/api/agent-memory/cl-h-01'],
    ['/api/conversations', 's-1'],
    ['/api/conversations/s-1', 'Because.'],
    ['/api/conversations/s-2', 'Asked in turns?'],
    ['/api/discoveries', 'd-001'],
    ['/api/discoveries/d-001'],
    ['/api/discoveries/candidates'],
    ['/api/manuscripts'],
    ['/api/manuscripts/ms-one/draft', 'Words of mine.'],
    ['/api/manuscripts/ms-one/people'],
    ['/api/archive/check'],
    ['/api/history/days'],
    ['/api/privacy/exclusions'],
  ]) {
    await check(url, async () => {
      const { status, text } = await get(url);
      assert.ok(status < 500, `${status} ${text.slice(0, 200)}`);
      if (holds.length) assert.equal(status, 200, text.slice(0, 200));
      for (const word of holds) assert.ok(text.includes(word), `${word} is missing`);
    });
  }

  await check('what an agent keeps opens by itself: nothing in its lists stops the page, and the file stays as it was', async () => {
    for (const id of ['cl-u-01', 'cl-h-01', 'cl-r-01']) {
      const entry = JSON.parse((await get(`/api/agent-memory/${id}`)).text).item;
      assert.equal(entry.id, id);
      for (const list of ['evidence', 'history', 'revisions', 'replies', 'sources']) assert.ok((entry[list] || []).every((x) => x != null && (typeof x === 'object' || /^re/.test(list))), `${id}: ${list}`);
      if (id === 'cl-r-01') assert.deepEqual([entry.sources, entry.replies.at(-1).text, entry.findings], [[{ title: 'a word' }, { title: '7' }, {}, { ref: B }], 'I see.', ['a word', 7, {}, 'Found.']]);
    }
    assert.ok((await fs.readFile(path.join(dir, 'memory', 'agents', 'claude', 'research.jsonl'), 'utf8')).includes(`"sources":[null,"a word",7,{},{"ref":"${B}"}]`));
  });

  await check('an agent’s entry that is forgotten and brought back has all that was written in it', async () => {
    const file = path.join(dir, 'memory', 'agents', 'claude', 'research.jsonl');
    const line = async () => (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x?.id === 'cl-r-02');
    const post = async (method, url, body) => (await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).status;
    const was = {
      id: 'cl-r-02', kind: 'research', question: 'Is the coast drawn?', date: '2025-04-20', sources: odd({ title: 'A survey' }), findings: odd({ title: 'Coast', text: 'It is drawn twice.' }),
      replies: odd({ text: 'I see.' }), evidence: odd({ ref: A, weight: 1, page: 3 }), of: 'mine',
    };
    await fs.appendFile(file, lines(was));
    assert.equal(await post('DELETE', '/api/agent-memory/cl-r-02'), 200);
    assert.equal(await line(), undefined);
    assert.equal(await post('POST', '/api/agent-memory/restore', { id: 'cl-r-02' }), 200);
    const now = await line();
    for (const [key, value] of Object.entries(was)) assert.deepEqual(now[key], value, key);
  });

  await check('a list of an agent’s entry that is a single text is one', async () => {
    await fs.appendFile(path.join(dir, 'memory', 'agents', 'claude', 'research.jsonl'), lines({ id: 'cl-r-03', kind: 'research', question: 'And here?', date: '2025-04-21', sources: 'One source', findings: 'One finding' }));
    const { item } = JSON.parse((await get('/api/agent-memory/cl-r-03')).text);
    assert.deepEqual([item.sources, item.findings], [[{ title: 'One source' }], ['One finding']]);
  });

  await check('the page opens, and knows what points at what', async () => {
    const box = { window: {}, console, fetch };
    vm.runInNewContext((await get('/api/corpus.js')).text, box, { filename: 'corpus.js' });
    const A = box.window.ALEXANDRIA;
    const ids = ['w-sea', 'p-sea-1', 't-w-sea-1', A.memories[0].id, 'a-001', 'ms-one', 'ms-one/01', 'c-ann', 'cl-u-01', 'cl-h-01', 'cl-r-01', 's-1', 's-2', 'd-001'];
    for (const id of ids) {
      assert.ok(A.get(id), `${id} is missing`);
      for (const ask of ['label', 'textOf', 'refsFrom', 'backlinks', 'provenanceOf', 'dateOf']) A[ask](id);
    }
    A.byMotif('m-tide');
    A.timeline();
    assert.ok(A.backlinks('t-w-sea-1:1').some((x) => x.from === 's-1'));
  });
} finally {
  await srv?.close?.();
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}
if (failed) console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
