// Who in a draft has a note, and in which chapters somebody with a note comes: by the whole name or an alias, and never by guess.
// The draft, the people and the notes are invented.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { ensureNoteIndexReady } from '../server/notes/index-db.mjs';
import { startServer } from '../server/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${err?.stack || err}`);
  }
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-people-notes-')), ID = 'ms-salt';
const put = (file, data) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data)); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const TEXT = [
  'Captain Reyes came down to the quay before it was light. Nobody was awake. “You are late,” said Ines Duarte. Ines looked at him. Reyes had brought the lantern.\n\nMrs. Hale kept the inn. She never liked Reyes, and Reyes never asked why. Oswin watched.',
  'Ines Duarte went to the inn. Mrs. Hale gave her bread. “Will he sail?” asked Ines. Will said nothing, for Will was a boy; and when Mrs. Hale called, it was Will who came. Oswin laughed, and Oswin left.',
  'They sailed on a Tuesday. Reyes slept. Captain Reyes, said Mrs. Hale, wake up. Then Will spoke to Oswin, and Oswin spoke to Will.',
  // as another program on Windows writes it, and with the apostrophe of a printed book
  'Nobody had seen the wall.\r\n\r\nIt was old.\r\n\r\nBridget O’Brien mended the wall. Nobody thanked Bridget O’Brien. The captain slept, and the captain snored.\r\n',
];
put(`manuscripts/${ID}/manuscript.json`, { id: ID, title: 'Salt', kind: 'novel', chapters: TEXT.map((_, i) => ({ n: i + 1, title: ['The Quay', 'The Inn', 'Tuesday', 'The Wall'][i], file: `0${i + 1}-c.md` })) });
TEXT.forEach((t, i) => put(`manuscripts/${ID}/0${i + 1}-c.md`, t));
const NOTES = {
  'People/Ines Duarte.md': '![[ines.png]]\n\nShe has the lantern.\n',
  'People/The widow.md': '---\naliases: [Mrs Hale]\n---\nKeeps the inn.\n',
  'People/Will.md': 'A boy.\n', // also a word
  "People/Bridget O'Brien.md": 'She builds walls.\n',
  'People/The captain.md': 'Whoever it is.\n',
  'People/Oswin.md': 'The one in the south.\n', 'Old/Oswin.md': 'The one who died.\n', // two of one name
  'People/Reyes and the sea.md': 'Not him alone.\n',
  'Ideas/Lantern.md': 'A lantern.\n',
};
for (const [f, t] of Object.entries(NOTES)) put('memory/notes/' + f, t);
put('memory/notes/People/ines.png', PNG);

const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' }), headers = { 'X-Alexandria-Token': srv.token || '', 'Content-Type': 'application/json' };
const call = async (method, url, body) => { const res = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers, body: body && JSON.stringify(body) }); return { status: res.status, ...(await res.json()) }; };
const people = async () => { await call('GET', `/api/manuscripts/${ID}/people?now=1`); return (await call('GET', `/api/manuscripts/${ID}/people/notes`)).notes; };
const chapters = async (note) => (await call('GET', '/api/notes/chapters?path=' + encodeURIComponent(note))).drafts;
const say = async (change) => { const now = await call('GET', `/api/manuscripts/${ID}/people?now=1`); change(now.said); assert.equal((await call('PUT', `/api/manuscripts/${ID}/people`, { rev: now.rev, said: now.said })).status, 200); };
try {
  await check('before there are people to match, opening a draft needs no list of note names', async () => {
    const { db } = await ensureNoteIndexReady(dir), prepare = db.prepare;
    let scans = 0;
    const watch = mock.method(db, 'prepare', function (sql) {
      if (/SELECT .*aliases_json.*FROM files WHERE kind IN/i.test(sql)) scans++;
      return prepare.call(this, sql);
    });
    try {
      const reply = await call('GET', `/api/manuscripts/${ID}/people/notes`);
      assert.equal(reply.status, 200);
      assert.deepEqual(reply.notes, {});
      assert.equal(scans, 0, 'looked up every name with nobody to match');
    } finally { watch.mock.restore(); }
  });
  await check('a note says in which chapters they come, before People was ever opened', async () => {
    const [d, ...more] = await chapters('People/Ines Duarte.md');
    assert.equal(more.length, 0);
    assert.deepEqual([d.id, d.title, d.chapters.map((c) => c.at.length > 0)], [ID, 'Salt', [true, true, false, false]]);
    assert.ok(TEXT[0].includes(d.chapters[0].words) && d.chapters[0].words.startsWith('Ines'), d.chapters[0].words);
    assert.deepEqual((await chapters('People/The widow.md'))[0].chapters.map((c) => c.n + ' ' + c.title), ['1 The Quay', '2 The Inn', '3 Tuesday', '4 The Wall']);
    const wall = (await chapters("People/Bridget O'Brien.md"))[0].chapters[3];
    assert.deepEqual([wall.at.length, wall.words], [2, 'Bridget O’Brien mended the wall. Nobody thanked Bridget O’Brien. The captain sle']);
  });
  await check('the note is known by its name and by an alias, with its picture', async () => {
    const got = await people(), by = Object.fromEntries(Object.entries(got).map(([k, n]) => [n.path, n.picture]));
    assert.deepEqual(by, { 'People/Ines Duarte.md': 'People/ines.png', "People/Bridget O'Brien.md": null, 'People/The widow.md': null });
  });
  await check('two notes of one name, a name that is a word, part of a name and a note about a thing are left untied', async () => {
    for (const f of ['People/Will.md', 'People/Oswin.md', 'Old/Oswin.md', 'People/Reyes and the sea.md', 'Ideas/Lantern.md']) assert.deepEqual(await chapters(f), [], f);
  });
  await check('until you link them yourself', async () => {
    await say((said) => said.people.push({ name: 'Oswin', also: ['[[Old/Oswin]]'] }, { name: 'Will', also: ['[[Will]]'] }, { name: 'Reyes', also: ['the captain'] }));
    const got = await people();
    assert.ok(!Object.values(got).some((n) => n.path === 'People/The captain.md'), 'the captain is a word');
    assert.deepEqual([got.Oswin?.path, got.Will?.path], ['Old/Oswin.md', 'People/Will.md']);
    assert.equal((await chapters('Old/Oswin.md'))[0].chapters[1].at.length, 2);
    assert.deepEqual(await chapters('People/Oswin.md'), []);
  });
  await check('two in the draft who go by the alias of one note: neither has it', async () => {
    put('memory/notes/Two.md', '---\naliases: [Reyes, Ines]\n---\n');
    await call('POST', '/api/notes/file', { path: 'Hm.md', content: 'x' }); // so that it is read again
    const got = await people();
    assert.ok(!Object.values(got).some((n) => n.path === 'Two.md'), JSON.stringify(got));
  });
  await check('asked for what is not there it says so, and no note and no chapter is changed', async () => {
    assert.deepEqual([(await call('GET', '/api/notes/chapters')).status, (await call('GET', '/api/notes/chapters?path=../../x.md')).status, (await call('GET', '/api/manuscripts/ms-none/people/notes')).status], [400, 400, 404]);
    assert.deepEqual(await chapters('Gone.md'), []);
    for (const [f, t] of Object.entries(NOTES)) assert.equal(fs.readFileSync(path.join(dir, 'memory/notes', f), 'utf8'), t);
    TEXT.forEach((t, i) => assert.equal(fs.readFileSync(path.join(dir, `manuscripts/${ID}/0${i + 1}-c.md`), 'utf8'), t));
  });
} finally {
  await srv.close?.();
  await srv.stop?.();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
