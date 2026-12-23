#!/usr/bin/env node
// Notes are numbered, sources listed and quotations checked in the chapters that the Studio shows, each of them once,
// whatever else lies in the draft's folder.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-scholar-chapters-'));
const put = async (rel, body) => { const file = path.join(dir, rel); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, typeof body === 'string' ? body : JSON.stringify(body)); };
await put('books/w-tide/meta.json', { id: 'w-tide', title: 'The Tide', author: 'A. Writer', texts: ['t-tide-1'] });
await put('books/w-tide/text/001.json', { id: 't-tide-1', workId: 'w-tide', n: 1, title: 'One', blocks: [{ type: 'p', text: 'The tide had turned before anybody saw it.' }] });
const srv = await startServer({ archiveDir: dir, port: 0 });
const base = `http://127.0.0.1:${srv.port}`;
async function post(url, body) {
  const res = await fetch(base + url, { method: 'POST', headers: { 'X-Alexandria-Token': srv.token, Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(`${url}: ${res.status} ${data.error}`);
  return data;
}
/** A draft of two chapters with a source in each, and `beside` in its folder. */
async function draft(id, beside = {}) {
  await put(`manuscripts/${id}/manuscript.json`, { id, title: 'Coast', chapters: [{ id: `${id}/01`, n: 1, title: 'One', file: '01-one.md' }, { id: `${id}/02`, n: 2, title: 'Two', file: '02-two.md' }], nextN: 3 });
  for (const [name, text] of Object.entries({ '01-one.md': 'One [@plato].\n', '02-two.md': 'Two [@homer].\n', ...beside })) await put(`manuscripts/${id}/${name}`, text);
  const { ms, ...cited } = await post(`/api/manuscripts/${id}/citations`, {});
  return cited;
}

try {
  await post('/api/scholar/sources', { id: 'plato', type: 'book', title: 'Phaedrus', author: [{ family: 'Plato' }] });
  await post('/api/scholar/sources', { id: 'homer', type: 'book', title: 'The Odyssey', author: [{ family: 'Homer' }] });
  await post('/api/scholar/sources', { id: 'ovid', type: 'book', title: 'Metamorphoses', author: [{ family: 'Ovid' }] });
  const alone = await draft('ms-alone');

  await check("another computer's version of a chapter, a README and what a rename left change no note and no source", async () => {
    assert.match(JSON.stringify(alone), /Phaedrus/);
    const cited = await draft('ms-beside', {
      '2025-03-05-third (Desk\'s conflicted copy 2025-03-01).md': 'One, older [@ovid]. And more [@ovid].\n',
      '01-an-older-name.md': 'One, as it was [@ovid].\n',
      'README.md': 'About this folder [@ovid].\n',
    });
    assert.deepEqual(cited, alone);
  });

  await check('a file of your own is cited under the number that the Studio gives it', async () => {
    const cited = await draft('ms-own', { '2025-03-05-third.md': 'Three [@ovid].\n' });
    assert.deepEqual(Object.keys(cited.chapters).sort(), ['01', '02', '03']);
  });

  await check("a quotation in another computer's version of a chapter is not said to be changed in yours", async () => {
    const { markdown } = await post('/api/scholar/quotations/copy', { workId: 'w-tide', textId: 't-tide-1', blockId: 't-tide-1:1', start: 0, end: 19, save: false });
    await draft('ms-quoted', { '01-one.md': `One.\n\n${markdown}\n`, '2025-03-05-third (Desk\'s conflicted copy 2025-03-01).md': `One.\n\n${markdown.replace('turned', 'gone')}\n`, '2025-03-05-third.md': `Three.\n\n${markdown}\n` });
    const { results } = await post('/api/scholar/quotations/verify', { manuscriptId: 'ms-quoted', includeRecords: false });
    assert.deepEqual(results.map((r) => [r.location.chapterId, r.status]), [['ms-quoted/01', 'exact'], ['ms-quoted/03', 'exact']]);
  });
} finally {
  await srv.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
