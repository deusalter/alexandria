// What you delete or write over in a note or a day is among its earlier days, also when you had written it the same day:
// the copy of the day is from its first minutes, and these pages have no versions of their own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { takenAway } from '../server/written-over.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-written-over-')), root = path.join(dir, 'memory', 'notes'), yours = path.join(dir, 'memory', 'yours');
fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(yours, { recursive: true });
const DAY = '---\nvoice: human\ndate: 2026-12-14\ntitle: Monday\n---\n\n';
fs.writeFileSync(path.join(yours, '2026-12-14-monday.md'), DAY + 'Rain.\n');
const srv = await startServer({ port: 0, archiveDir: dir });
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}\n${err.stack}`); }
}
const enc = encodeURIComponent;
async function api(method, url, body) {
  const r = await fetch(`http://127.0.0.1:${srv.port}` + url, { method, headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const versions = async (file) => (await api('GET', '/api/history/page?path=' + enc(file))).versions.filter((v) => v.source === 'trash');
const says = async (file, v) => (await api('GET', `/api/history/page/version?path=${enc(file)}&versionId=${enc(v.id)}`)).other.text;
const passage = (i) => `Passage ${i}: what the keeper saw from the gallery that night, and what he wrote of it in the second ledger.\n`;
/** A note as you write it: saved after each piece, each time from what was saved last. */
async function writing(title) {
  let note = (await api('POST', '/api/notes/file', { title, content: 'The Alma struck at four.\n' })).note;
  return {
    file: 'memory/notes/' + note.path, get text() { return note.content; },
    async save(content) { const r = await api('PUT', '/api/notes/file', { path: note.path, content, expectedRev: note.rev }); assert.equal(r.status, 200); note = r.note; },
  };
}

try {
  await check('a note written and typed over on the same day can be brought back whole', async () => {
    const n = await writing('Wreck'); for (let i = 1; i <= 6; i++) await n.save(n.text + '\n' + passage(i));
    const whole = n.text; await n.save('x');
    const list = await versions(n.file); assert.equal(list.length, 1); assert.equal(await says(n.file, list[0]), whole);
    const now = await api('GET', '/api/history/page?path=' + enc(n.file));
    assert.equal((await api('POST', '/api/history/page/restore', { path: n.file, versionId: list[0].id, expectedCurrentRev: now.currentRev })).status, 200);
    assert.equal(fs.readFileSync(path.join(dir, n.file), 'utf8'), whole);
  });

  await check('so can one that is taken away a few letters at a time', async () => {
    const n = await writing('Ledger'); for (let i = 1; i <= 4; i++) await n.save(n.text + '\n' + passage(i));
    const whole = n.text; while (n.text.length > 12) await n.save(n.text.slice(0, -12));
    const list = await versions(n.file); assert.ok(list.length >= 1 && list.length <= 4, `${list.length} copies`);
    assert.equal(await says(n.file, list.at(-1)), whole, 'the first of them has all of it');
  });

  await check('writing, putting words right and moving a paragraph keep no copies', async () => {
    const n = await writing('Fog');
    for (let i = 1; i <= 5; i++) { await n.save(n.text + '\n' + passage(i)); await n.save(n.text.replace('Passage ' + i, 'Night ' + i)); await n.save(n.text.replace(/second ledger\.\n$/, 'other book.\n')); }
    const [first, ...rest] = n.text.split('\n\n'); await n.save([...rest, first].join('\n\n'));
    assert.deepEqual(await versions(n.file), []);
  });

  await check('a day of your daybook is kept the same way, with its first lines', async () => {
    const file = 'memory/yours/2026-12-14-monday.md', c = await api('GET', '/api/corpus.json'), id = Object.values(c).filter(Array.isArray).flat().find((m) => m?.title === 'Monday').id;
    let was = (await api('GET', '/api/memory/' + enc(id))).body;
    const put = async (body) => { assert.equal((await api('PUT', '/api/memory/' + enc(id), { body, was })).status, 200); was = body; };
    for (let i = 1; i <= 3; i++) await put(was + '\n' + passage(i));
    const whole = was; await put('Rain.\n');
    const list = await versions(file); assert.equal(list.length, 1); assert.equal(await says(file, list[0]), DAY + whole);
  });

  await check('a save that is refused leaves no copy', async () => {
    const n = await writing('Bell'); await n.save(n.text + passage(1));
    assert.equal((await api('PUT', '/api/notes/file', { path: 'Bell.md', content: 'x', expectedRev: '0'.repeat(32) })).status, 409);
    assert.deepEqual(await versions(n.file), []);
  });

  await check('how much goes is counted in words, wherever they stand and whatever script they are in', () => {
    assert.equal(takenAway('one two three', 'three two one'), 0);
    assert.equal(takenAway('the lamp was lit', 'the lamp was lighted'), 3, 'one word was put right');
    assert.equal(takenAway('the lamp was lit', 'the lamp'), 6);
    assert.equal(takenAway('Søren wrote', 'Søre wrote'), 5);
    assert.ok(takenAway('灯台の番人は毎晩二冊の帳面をつけた。'.repeat(5), '灯') >= 200, 'Japanese');
    assert.ok(takenAway('한 등대지기가 밤마다 두 권의 장부를 적었다. '.repeat(10), '') >= 100, 'Korean');
  });
} finally {
  await srv.close?.(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
