#!/usr/bin/env node
// What another program does to your files is heard, each time, also after a file was replaced or a folder moved.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteFile } from '../server/fs-atomic.mjs';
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

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-watch-'));
const dir = path.join(root, 'archive');
const at = (rel) => path.join(dir, ...rel.split('/'));
const put = async (rel, text) => {
  await fs.mkdir(path.dirname(at(rel)), { recursive: true });
  await fs.writeFile(at(rel), text);
};
const entry = (text) => `---\nid: h-walk\ndate: 2025-04-02\ntitle: Walk\n---\n\n${text}\n`;
await put('memory/notes/Garden.md', 'Beds.\n');
await put('memory/yours/Walk.md', entry('Out.'));
await put('manuscripts/ms-bar/manuscript.json', JSON.stringify({ id: 'ms-bar', title: 'The Bar', chapters: [{ id: 'ms-bar/01', n: 1, title: 'Flood', file: '01-flood.md' }] }));
await put('manuscripts/ms-bar/01-flood.md', 'It came.\n');

let srv = null;
const ended = new AbortController();
try {
  srv = await startServer({ archiveDir: dir, port: 0 });
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token, Origin: base };
  let heard = '';
  const stream = await fetch(`${base}/api/events`, { headers, signal: ended.signal });
  (async () => { for await (const part of stream.body) heard += Buffer.from(part).toString('utf8'); })().catch(() => {});
  const until = async (what, ok) => {
    const end = Date.now() + 5000;
    while (!(await ok())) {
      if (Date.now() > end) throw new Error(`Nothing was heard of ${what}`);
      await new Promise((r) => setTimeout(r, 30));
    }
  };
  await until('the start', () => heard.includes('ready'));
  /** Does something to the files, and waits until the open window is told of `name`. */
  const tells = async (what, name, act) => {
    // What was done before may still be on its way.
    for (let last = null; last !== heard; await new Promise((r) => setTimeout(r, 350))) last = heard;
    heard = '';
    await act();
    await until(what, () => heard.includes(name));
  };
  const listed = async () => (await (await fetch(`${base}/api/notes/list?recursive=1`, { headers })).json()).notes.map((n) => n.path);

  for (const [what, rel, name, text] of [
    ['a note', 'memory/notes/Garden.md', 'Garden', (t) => `${t}\n`],
    ['an entry', 'memory/yours/Walk.md', 'h-walk', entry],
    ['a chapter', 'manuscripts/ms-bar/01-flood.md', 'ms-bar', (t) => `${t}\n`],
  ]) {
    await check(`${what} is heard of each time, also after it was replaced`, async () => {
      await tells(`${what} that was replaced`, name, () => atomicWriteFile(at(rel), text('A careful save.')));
      await tells(`${what} written in place after that`, name, () => fs.writeFile(at(rel), text('Another program wrote this.')));
      await tells(`${what} replaced once more`, name, () => atomicWriteFile(at(rel), text('And saved again, at length.')));
    });
  }

  await check('a folder that comes with notes in it, is moved, goes, and comes again', async () => {
    await put('../aside/Land/Hills/Moor.md', 'Peat.\n');
    await tells('a folder moved in', 'Moor', () => fs.rename(path.join(root, 'aside', 'Land'), at('memory/notes/Land')));
    await until('it in the list', async () => (await listed()).includes('Land/Hills/Moor.md'));
    await tells('a note in it', 'Moor', () => fs.writeFile(at('memory/notes/Land/Hills/Moor.md'), 'Peat and heather.\n'));
    await tells('the folder under another name', 'Country', () => fs.rename(at('memory/notes/Land'), at('memory/notes/Country')));
    await tells('a note in that', 'Moor', () => fs.appendFile(at('memory/notes/Country/Hills/Moor.md'), 'And larks.\n'));
    await tells('the folder that went', 'Moor', () => fs.rm(at('memory/notes/Country'), { recursive: true }));
    await until('it gone from the list', async () => !(await listed()).some((p) => p.includes('Moor')));
    await tells('one of the same name', 'Fen', () => put('memory/notes/Country/Fen.md', 'Reeds.\n'));
    await tells('a note in that one', 'Fen', () => fs.writeFile(at('memory/notes/Country/Fen.md'), 'Reeds and water.\n'));
  });
} finally {
  ended.abort();
  if (srv) await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
