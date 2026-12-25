// A note you write in is saved by itself: no other note is looked at for it, whatever its name, and its links stay right.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { getActiveArchiveIndex } from '../server/archive.mjs';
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
const until = async (what, fn) => { let last; for (let i = 0; i < 200; i++) { if (last = await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error(`it did not come: ${what} (${last})`); };

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-saved-alone-'));
const notes = path.join(root, 'memory', 'notes');
await fs.mkdir(path.join(notes, 'Year'), { recursive: true });
for (let i = 1; i <= 200; i++) await fs.writeFile(path.join(notes, 'Year', `Day ${i}.md`), `# Day ${i}\n\nThe ferry left at ${i}. [[Day ${(i % 200) + 1}]]\n`);
await fs.writeFile(path.join(notes, 'Week 2.md'), '# Week 2\n\nRain.\n');
await fs.writeFile(path.join(notes, 'Harbour.md'), '# Harbour\n\nSee [[Week 2]] and [[Lantern]].\n');

const srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
const headers = { 'X-Alexandria-Token': srv.token, 'X-Alexandria-Client': 'window-1', 'Content-Type': 'application/json' };
const api = async (method, url, body) => { const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers, body: body && JSON.stringify(body) }); assert.ok(res.ok, `${method} ${url}: ${res.status}`); return res.json(); };
const open = async (rel) => (await api('GET', `/api/notes/file?path=${encodeURIComponent(rel)}`)).note;
const save = async (rel, change) => { const note = await open(rel); return (await api('PUT', '/api/notes/file', { path: rel, content: change(note.content), expectedRev: note.rev })).note; };
const index = () => getActiveArchiveIndex(root);
const row = (rel) => index().db.prepare('SELECT title, size FROM linked_notes WHERE rel_path = ?').get(rel);
const links = (rel) => index().db.prepare('SELECT target_raw, target_id, status FROM note_links WHERE src_id = ? ORDER BY id').all(`note:${rel}`).map((l) => [l.target_raw, l.target_id, l.status]);
const settled = async (rel) => { const { size } = await fs.stat(path.join(notes, rel)); await until(`${rel} in the index`, () => row(rel)?.size === size); await new Promise((r) => setTimeout(r, 700)); await index().flushWatchChanges(); };

/** The other notes whose files were looked at while `fn` ran. */
async function lookedAt(mine, fn) {
  const seen = new Set();
  const was = {};
  for (const name of ['stat', 'lstat', 'open', 'readFile']) { was[name] = fs[name]; fs[name] = function look(file, ...more) { const rel = path.relative(notes, String(file)); if (/\.md$/.test(rel) && !rel.startsWith('..') && path.basename(rel) !== path.basename(mine)) seen.add(rel); return was[name].call(this, file, ...more); }; }
  try { await fn(); } finally { Object.assign(fs, was); }
  return [...seen];
}

try {
  await api('GET', '/api/notes/list?limit=5');
  await api('GET', '/api/search?q=ferry');
  await until('the notes in the index', () => index()?.db.prepare('SELECT count(*) AS n FROM linked_notes').get().n === 202);
  // The look at everything after a start comes to its end first.
  await new Promise((r) => setTimeout(r, 1500));

  await check('saving a note looks at no other note', async () => {
    const seen = await lookedAt('Harbour.md', async () => { await save('Harbour.md', (s) => `${s}\nThe tide was in.\n`); await settled('Harbour.md'); });
    assert.deepEqual(seen, []);
  });

  await check('a name like "Week 2" does not have the whole archive searched for second versions', async () => {
    const seen = await lookedAt('Week 2.md', async () => { for (let i = 0; i < 3; i++) await save('Week 2.md', (s) => `${s}\nAnd rain.\n`); await settled('Week 2.md'); });
    assert.deepEqual(seen, []);
  });

  await check('nor are the others in its folder looked at, also when you save again and again', async () => {
    const seen = await lookedAt('Day 40.md', async () => { for (let i = 0; i < 6; i++) { await save('Year/Day 40.md', (s) => `${s}\nWind.\n`); await new Promise((r) => setTimeout(r, i * 60)); } await settled('Year/Day 40.md'); });
    assert.deepEqual(seen, []);
  });

  await check('links stay as they were while you write, a new one finds its note, and a new title is found by others', async () => {
    assert.deepEqual(links('Harbour.md'), [['Week 2', 'note:Week 2.md', 'resolved'], ['Lantern', null, 'unresolved']]);
    await save('Harbour.md', (s) => `${s}\nAnd [[Day 7]].\n`); await settled('Harbour.md');
    assert.deepEqual(links('Harbour.md').at(-1), ['Day 7', 'note:Year/Day 7.md', 'resolved']);
    await save('Year/Day 9.md', (s) => s.replace('# Day 9', '# Lantern')); await settled('Year/Day 9.md');
    assert.deepEqual(links('Harbour.md')[1], ['Lantern', 'note:Year/Day 9.md', 'resolved']);
    await save('Year/Day 9.md', (s) => s.replace('# Lantern', '# Day 9')); await settled('Year/Day 9.md');
    assert.deepEqual(links('Harbour.md')[1], ['Lantern', null, 'unresolved']);
  });

  await check('what another program writes beside it in the same moment is found as well', async () => {
    const note = await open('Harbour.md');
    await Promise.all([api('PUT', '/api/notes/file', { path: 'Harbour.md', content: `${note.content}\nNight.\n`, expectedRev: note.rev }), fs.writeFile(path.join(notes, 'Year', 'Day 3.md'), '# Day 3\n\nWritten by another program, at some length.\n'), fs.writeFile(path.join(notes, 'Quay.md'), '# Quay\n\nNew.\n')]);
    await until('the note of the other program', () => row('Year/Day 3.md')?.size === Buffer.byteLength('# Day 3\n\nWritten by another program, at some length.\n'));
    await until('the new note', () => row('Quay.md')?.title === 'Quay');
  });

  await check('a copy a sync program made of a chapter is still found at once', async () => {
    const { manuscript } = await api('POST', '/api/manuscripts', { title: 'The Pilot' });
    const dir = path.join(root, 'manuscripts', manuscript.id);
    await fs.writeFile(path.join(dir, '01-the-quay.md'), 'The pilot slept.\n');
    await fs.writeFile(path.join(dir, '01-the-quay 2.md'), 'The pilot was awake.\n');
    await until('the second version', async () => (await api('GET', '/api/sync/conflicts')).conflicts.length === 1);
  });
} finally {
  await srv.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`\nfailed: ${failed}`);
process.exit(failed ? 1 : 0);
