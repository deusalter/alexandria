#!/usr/bin/env node
// With thousands of notes, one that is saved, made, renamed or thrown away is looked at alone: the others are not read
// again from the disk, whoever asks for something meanwhile does not have them looked through either, and every link
// between notes still leads where it would if all of them had been looked at.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ArchiveIndex } from '../server/index-db.mjs';
import { getActiveArchiveIndex } from '../server/archive.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.stack || err).replace(/\s+/g, ' ').slice(0, 600)}`);
  }
}

const archive = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-one-note-'));
const notes = path.join(archive, 'memory', 'notes');
const put = async (rel, text) => {
  const file = path.join(notes, ...rel.split('/'));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

// The same on every run: names that several notes have, other names, folders, and links of every kind to them.
let seed = 7;
const any = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const NAMES = ['Tide', 'Reef', 'Étude', 'Salt Road', 'North', 'Lamp.old', 'Harbour', 'Index'], FOLDERS = ['', 'Sea', 'Sea/Deep', 'Land'];
const nameOf = () => { const folder = FOLDERS[any(FOLDERS.length)]; return `${folder && folder + '/'}${NAMES[any(NAMES.length)]}${any(3) ? '' : ' ' + any(4)}.md`; };
const LINKS = [(n) => `[[${n.slice(0, -3)}]]`, (n) => `[[${n.split('/').pop().slice(0, -3)}]]`, (n) => `[[${n.split('/').pop().toUpperCase().slice(0, -3)}|so]]`, (n) => `![[${n}]]`, (n) => `[so](../${encodeURI(n)})`, (n) => `[so](./${encodeURI(n.split('/').pop())})`, () => '[[Old Name]]', () => '[[Ash/Elm]]', () => '[[#Here]]', (n) => `[[Sea/../${n.slice(0, -3)}]]`];
const textOf = () => `---\n${any(4) ? '' : 'aliases: [Old Name]\n'}${any(5) ? '' : 'aliases: ["Ash/Elm"]\n'}${any(5) ? '' : `title: ${NAMES[any(NAMES.length)]}\n`}made: ${any(1e6)}\n---\n${Array.from({ length: 1 + any(5) }, () => LINKS[any(LINKS.length)](nameOf())).join('\n')}\n`;

await check('after every change of one note, all links lead where looking at all of them says', async () => {
  const idx = new ArchiveIndex(archive);
  const links = () => idx.db.prepare('SELECT id, src_id, target_raw, target_id, status FROM note_links ORDER BY id').all().map((l) => JSON.stringify(l));
  try {
    for (let i = 0; i < 30; i++) await put(nameOf(), textOf());
    await idx.sync({ force: true });
    let there = (await fs.readdir(notes, { recursive: true })).filter((f) => f.endsWith('.md')).map((f) => f.split(path.sep).join('/'));
    let led = 0;
    for (let step = 0; step < 250; step++) {
      const does = any(4), one = there[any(there.length)], dirty = [];
      if (does === 0 && there.length > 12) { await fs.rm(path.join(notes, one)); dirty.push(one); }
      else if (does === 1) { const to = nameOf(); if (!there.includes(to)) { await fs.mkdir(path.dirname(path.join(notes, to)), { recursive: true }); await fs.rename(path.join(notes, one), path.join(notes, to)); dirty.push(one, to); } }
      else { const rel = does === 2 ? one : nameOf(); await put(rel, textOf()); dirty.push(rel); }
      if (!dirty.length) continue;
      await idx.sync({ dirtyPaths: new Set(dirty.map((rel) => `memory/notes/${rel}`)) });
      const found = links();
      idx._resolveAllNoteLinks();
      assert.deepEqual(found, links(), `step ${step}: ${does} ${dirty.join(' -> ')}`);
      led += found.filter((l) => l.includes('"resolved"')).length;
      there = (await fs.readdir(notes, { recursive: true })).filter((f) => f.endsWith('.md')).map((f) => f.split(path.sep).join('/'));
    }
    assert.ok(led > 1000, 'the notes hardly had links');
  } finally {
    idx.close();
  }
});

await put('Sea/There.md', '# There\n'); // a folder that is new is looked through, and this one is not
let srv = null;
try {
  srv = await startServer({ archiveDir: archive, port: 0 });
  const base = `http://127.0.0.1:${srv.port ?? srv.address?.().port ?? srv.server?.address().port}`, token = srv.token;
  const ask = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'X-Alexandria-Token': token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const got = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${res.status} ${JSON.stringify(got)}`);
    return got;
  };
  while ((await ask('GET', '/api/health')).indexing) await new Promise((r) => setTimeout(r, 20));
  const idx = getActiveArchiveIndex(archive);
  await idx.sync();
  const was = idx._syncLinkedNotes;
  let all = 0;
  idx._syncLinkedNotes = function (files, only = null) { if (only === null) all += 1; return was.call(this, files, only); };
  const title = (rel) => idx.db.prepare('SELECT title FROM linked_notes WHERE rel_path = ?').get(rel)?.title;

  await check('a note that is made, saved, renamed, thrown away and brought back is known at once, and the others are left alone', async () => {
    // Somebody asks for things all the while, as a window does.
    let on = true;
    const asking = (async () => { while (on) await ask('GET', '/api/search?q=tide'); })();
    try {
      await ask('POST', '/api/notes/file', { path: 'Fresh.md', content: '# Fresh\n' });
      await idx.sync();
      assert.equal(title('Fresh.md'), 'Fresh');
      const { note } = await ask('GET', '/api/notes/file?path=Fresh.md');
      await ask('PUT', '/api/notes/file', { path: 'Fresh.md', content: '# Fresher\n', expectedRev: note.rev });
      await idx.sync();
      assert.equal(idx.db.prepare("SELECT COUNT(*) AS n FROM search_fts WHERE search_fts MATCH 'fresher'").get().n, 1);
      await ask('POST', '/api/notes/move', { from: 'Fresh.md', to: 'Sea/Moved.md' });
      await idx.sync();
      assert.equal(title('Fresh.md'), undefined);
      assert.ok(title('Sea/Moved.md'));
      const { trashed } = await ask('POST', '/api/notes/trash', { path: 'Sea/Moved.md' });
      await idx.sync();
      assert.equal(title('Sea/Moved.md'), undefined);
      await ask('POST', '/api/notes/trash/restore', { id: trashed.id });
      await idx.sync();
      assert.ok(title('Sea/Moved.md'));
    } finally {
      on = false;
      await asking;
    }
    await new Promise((r) => setTimeout(r, 400)); // what the watcher heard of it comes later
    await idx.sync();
    assert.equal(all, 0, `all notes were looked through ${all} times`);
  });

  await check('what another program writes meanwhile is still found', async () => {
    await put('Beside.md', '# Beside\n');
    await ask('POST', '/api/notes/file', { path: 'Mine.md', content: 'x' });
    for (const end = Date.now() + 10000; !title('Beside.md'); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < end, 'it was not found');
  });
} finally {
  await srv?.close?.();
  await fs.rm(archive, { recursive: true, force: true }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
