// Which folder is one of characters, which picture is whose, what they are, and who stands first. The people are invented.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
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
    console.log(`FAIL: ${name} — ${err?.stack || err}`);
  }
}
const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-cast-')), notes = path.join(dir, 'memory', 'notes');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const FILES = {
  'Novel/Characters/Ada.md': `---\nrole: ferrywoman\nsaid:\n${'  - a line\n'.repeat(45)}---\n![[Ada face.png|200]]\n\nShe rows.\n`,
  'Novel/Characters/Bram.md': '---\nRole: "[[Smith]]"\nportrait: \'![Bram](faces/Bram%20by%20day.png "by day")\'\n---\nHe waits.\n\n![[Ada face.png]]\n',
  'Novel/Characters/Corrie.md': '---\nimage: https://example.org/face.png\n---\nKeeps the inn.\n',
  'Novel/Characters/Minor/Dog.md': '---\ncover: Novel/Characters/faces/Dog%20face.png\n---\nNobody’s. See [[Ada]], and [[Ada]] again.\n',
  'Novel/Characters/Elm.md': `A tree.\n${'\nMore about it.\n'.repeat(30)}\n![[Ada face.png]]\n`,
  'Novel/One.md': '[[Ada]] and [[Bram]] and [[Bram]].\n',
  'Novel/Two.md': '[[Ada]].\n',
  'Someone/A.md': '---\ntags: [character]\n---\nA.\n', 'Someone/B.md': '---\ntype: Character\n---\nB.\n', 'Someone/C.md': 'C.\n', 'Someone/D.md': '#novel/character D.\n',
  'Plants/Oak.md': '![[Ada face.png]]\n', 'Plants/Ash.md': 'Ash.\n', 'Plants/People/Gardener.md': 'Only one.\n',
};
for (const [file, text] of Object.entries(FILES)) { await fsp.mkdir(path.dirname(path.join(notes, file)), { recursive: true }); await fsp.writeFile(path.join(notes, file), text); }
await fsp.mkdir(path.join(notes, 'Novel/Characters/faces'));
for (const f of ['Ada face', 'Bram by day', 'Dog face']) await fsp.writeFile(path.join(notes, `Novel/Characters/faces/${f}.png`), PNG);

const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
const get = async (query) => { const res = await fetch(`http://127.0.0.1:${srv.port}/api/notes/cast?${new URLSearchParams(query)}`, { headers: { 'X-Alexandria-Token': srv.token || '' } }); return { status: res.status, ...(await res.json()) }; };
try {
  const { cast, notes: who } = await get({ folder: 'Novel/Characters' }), by = Object.fromEntries((who || []).map((n) => [n.title, n]));
  await check('a folder called Characters is one, with those in its folders; who most notes lead to stands first', () => {
    assert.equal(cast, true);
    assert.deepEqual(who.map((n) => [n.title, n.from]), [['Ada', 3], ['Bram', 1], ['Corrie', 0], ['Dog', 0], ['Elm', 0]]);
  });
  await check('the picture is the one a property names, or the first near the top; none is taken from the web or from far below', () => {
    const face = (f) => `Novel/Characters/faces/${f}.png`;
    assert.deepEqual(who.map((n) => n.picture), [face('Ada face'), face('Bram by day'), null, face('Dog face'), null]);
  });
  await check('what they are, as you wrote it', () => assert.deepEqual([by.Ada.is, by.Bram.is, by.Corrie.is], ['ferrywoman', '[[Smith]]', '']));
  await check('by what its notes say of themselves too, and no other folder', async () => {
    assert.equal((await get({ folder: 'Someone' })).cast, true);
    for (const folder of ['Novel', 'Plants', 'Plants/People', 'Not there']) assert.deepEqual(await get({ folder }), { status: 200, cast: false, notes: [] }, folder);
    assert.deepEqual((await get({ folder: 'Plants', all: 1 })).notes.map((n) => n.title), ['Ash', 'Gardener', 'Oak']);
    for (const folder of ['', '../..', 'Novel/../../yours']) assert.equal((await get({ folder })).status, 400, folder);
  });
  await check('no file is changed by it', async () => { for (const [file, text] of Object.entries(FILES)) assert.equal(await fsp.readFile(path.join(notes, file), 'utf8'), text); });
} finally {
  await srv.close?.();
  await srv.stop?.();
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
