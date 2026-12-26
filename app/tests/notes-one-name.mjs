#!/usr/bin/env node
// A note is called the same wherever it stands: in Notes, in the search, in the Graph and beside what it is connected with.
// Its name is that of its file, whatever its first heading says; an index made before this rule is put right by itself.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseLinkedNoteContent } from '../server/connections/linked-notes.mjs';
import { startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/index-db.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${e.message.replace(/\s+/g, ' ').slice(0, 500)}`);
  }
};
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-one-name-'));
const NOTES = {
  'Garden/Kitchen garden.md': ['Kitchen garden', '# What to do\n\nMarrow and beans by the wall. [[Untitled 3]]\n'],
  'Garden/Untitled 3.md': ['The long bed', '# The long bed\n\nMarrow again, and leeks.\n'],
  'Garden/Untitled.md': ['Untitled', '## Only a part\n\nMarrow once more.\n'],
  'Garden/Beds.md': ['The beds', '---\ntitle: The beds\n---\n# Four of them\n\nNo marrow here.\n'],
  'Garden/202611201530.md': ['A walk', 'A walk\n===\n\nMarrow at the fair.\n'],
  'Garden/The year.md': ['1984', '---\ntitle: 1984\n---\nMarrow all summer.\n'],
  'Garden/It holds.md': ['true', '---\ntitle: true\n---\nMarrow in a frame.\n'],
  'Garden/Untitled 4.md': ['Under the line', 'Under the line\n======\n\nMarrow.\n\n# After it\n'],
  'Garden/Untitled 5.md': ['Said aloud', '```\nIn a box\n===\n```\n\n%%\n# Kept to myself\n%%\n\nMarrow\n=\n\n# Said aloud\n'],
};
const want = Object.fromEntries(Object.entries(NOTES).map(([p, [name]]) => [p, name]));
const same = (got, where) => assert.deepEqual(Object.fromEntries(Object.entries(got).sort()), Object.fromEntries(Object.entries(want).sort()), where);
let app = null;
const open = async () => (app = await startServer({ archiveDir: root, port: 0 }));
const get = async url => (await fetch(`http://127.0.0.1:${app.port}${url}`, { headers: { 'X-Alexandria-Token': app.token } })).json();
const searched = async () => Object.fromEntries((await get('/api/search?q=marrow&limit=50')).hits.filter(x => x.subkind === 'note-doc').map(x => [x.relPath, x.title]));

try {
  for (const [p, [, text]] of Object.entries(NOTES)) {
    await fs.mkdir(path.dirname(path.join(root, 'memory/notes', p)), { recursive: true });
    await fs.writeFile(path.join(root, 'memory/notes', p), text);
  }
  await open();
  await getActiveArchiveIndex(root).sync({ force: true });
  await check('in Notes', async () => same(Object.fromEntries((await get('/api/notes/list?limit=50')).notes.map(n => [n.path, n.title])), 'the list'));
  await check('in the search', async () => same(await searched(), 'the hits'));
  await check('in the Graph', async () => {
    const g = await get('/api/graph'),
      names = Object.fromEntries(g.nodes.map(n => (Array.isArray(n) ? n : [n.id || n.ref, n.title || n.label])).filter(([id]) => /^note:/.test(id)).map(([id, title]) => [id.slice(5), title]));
    same(names, JSON.stringify(g.nodes[0]));
  });
  await check('beside what it is connected with', () => same(Object.fromEntries(Object.entries(NOTES).map(([p, [, text]]) => [p, parseLinkedNoteContent(text, p).title])), 'a passage'));
  await check('an index made before calls them so after the next start', async () => {
    const { db } = getActiveArchiveIndex(root);
    db.exec("UPDATE linked_notes SET title = 'What to do'; UPDATE search_docs SET title = 'What to do' WHERE ref_key LIKE 'note-doc:%'; DELETE FROM meta WHERE key = 'notes_called_by'");
    assert.equal((await searched())['Garden/Beds.md'], 'What to do');
    await app.close();
    await open();
    await getActiveArchiveIndex(root).sync({ force: true });
    same(await searched(), 'the hits');
  });
} finally {
  await app?.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
