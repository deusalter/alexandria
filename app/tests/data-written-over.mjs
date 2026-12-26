// What you delete or write over in a note or a day is among its earlier days, also when you had written it the same day:
// the copy of the day is from its first minutes, and these pages have no versions of their own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { keepWhatGoes, takenAway } from '../server/written-over.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-written-over-')), root = path.join(dir, 'memory', 'notes'), yours = path.join(dir, 'memory', 'yours');
fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(yours, { recursive: true });
const DAY = '---\nvoice: human\ndate: 2026-12-14\ntitle: Monday\n---\n\n';
fs.writeFileSync(path.join(yours, '2026-12-14-monday.md'), DAY + 'Rain.\n');
const srv = await startServer({ port: 0, archiveDir: dir });
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}\n${err.stack}`); }
}
/** Two texts that have nothing to do with each other, by language. */
const OTHERS = {
  thai: ['เช้าวันนั้นฝนตกตั้งแต่ก่อนฟ้าสาง น้องชายนอนอยู่ใต้ผ้าห่มผืนเก่า แม่ยังไม่ตื่น ไม่มีใครเห็นเรือของพ่อเลย', 'ร้านหนังสือตั้งอยู่ในซอยแคบหลังตลาด ไม่มีป้ายชื่อ มีเพียงประตูไม้สีเขียว แมวตัวหนึ่งนอนอยู่บนกองหนังสือ เด็กผู้หญิงเดินเข้ามาพร้อมกล่องใบใหญ่ เธอบอกว่าที่บ้านไม่มีที่เก็บของอีกต่อไป เขาเปิดดู แล้วจ่ายเงินให้เธอมากกว่าที่ควร'],
  japanese: ['港の朝はいつも魚の匂いから始まる。船はまだ一艘も戻っていなかった。老人が一人座っていて、ただ沖を見ていた。', '兄が手紙をよこしたのは、桜が散ったあとの日曜日だった。中には小さな鍵が入っていた。私は家じゅうの引き出しを試した。どれにも合わない。母は何も言わずに、ただ鍋を見ていた。その手が一度だけ止まった。'],
  english: ['It was the lamp of the house on the hill, and he had not seen it in the night for a year.', 'He had been on the road for a day and a night, and it was not the hill that he saw in the lamp of the year, but the house. The night was in it. She had not seen that he was at the door for the letter, nor that it had come.'],
};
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

  await check('a list that is numbered anew, sorted or ticked keeps no copies; one that is typed over does', async () => {
    const items = 'milk eggs bread salt tea soap candles rope matches string flour yeast honey vinegar'.split(' '), n = await writing('Shop');
    const list = (all) => all.map((x, i) => `${i + 1}. ${x}\n`).join(''), ticks = (all, to) => all.map((x, i) => `- [${i < to ? 'x' : ' '}] ${x}\n`).join('');
    await n.save(list(items)); for (const x of ['oil', 'wool', 'nails']) { items.unshift(x); await n.save(list(items)); }
    items.sort(); await n.save(list(items));
    await n.save(ticks(items, 0)); for (let i = 1; i <= items.length; i++) await n.save(ticks(items, i)); await n.save(ticks(items, 0));
    assert.deepEqual(await versions(n.file), []);
    const whole = n.text; await n.save(ticks('lamp chart compass sextant ledger glass bell anchor chain sail mast keel'.split(' '), 0));
    assert.deepEqual(await Promise.all((await versions(n.file)).map((v) => says(n.file, v))), [whole]);
  });

  await check('a day of your daybook is kept the same way, with its first lines', async () => {
    const file = 'memory/yours/2026-12-14-monday.md', c = await api('GET', '/api/corpus.json'), id = Object.values(c).filter(Array.isArray).flat().find((m) => m?.title === 'Monday').id;
    let was = (await api('GET', '/api/memory/' + enc(id))).body;
    const put = async (body) => { assert.equal((await api('PUT', '/api/memory/' + enc(id), { body, was })).status, 200); was = body; };
    for (let i = 1; i <= 3; i++) await put(was + '\n' + passage(i));
    const whole = was; await put('Rain.\n');
    const list = await versions(file); assert.equal(list.length, 1); assert.equal(await says(file, list[0]), DAY + whole);
  });

  await check('a few words are a whole page too, whatever its first lines say', async () => {
    const said = 'Met Sam at the dock; remember to pick up the book.\n', id = (await api('POST', '/api/memory', { date: '2026-12-15', title: 'Tuesday', body: said })).entry.id;
    const file = 'memory/yours/' + fs.readdirSync(yours).find((f) => /2026-12-15/.test(f)), was = (await api('GET', '/api/memory/' + enc(id))).body;
    assert.equal((await api('PUT', '/api/memory/' + enc(id), { body: '', was })).status, 200);
    assert.equal((await versions(file)).length, 1, 'a day'); assert.match(await says(file, (await versions(file))[0]), /Met Sam at the dock/);
    const n = await writing('Dock'), head = '---\ntags: [people, harbour, winter]\naliases: [The dock, The quay]\n---\n'; await n.save(head + said); await n.save(head);
    assert.deepEqual(await Promise.all((await versions(n.file)).map((v) => says(n.file, v))), [head + said], 'a note');
  });

  await check('a page taken away in two halves is kept with both, and what was new in the second too', async () => {
    const one = passage(1) + passage(2), two = passage(3) + passage(4), n = await writing('Halves'); await n.save(one + two); await n.save(two); await n.save('');
    assert.deepEqual(await Promise.all((await versions(n.file)).map((v) => says(n.file, v))), [one + two]);
    const m = await writing('Rewritten'), late = 'Nobody has asked for the oil since Candlemas.\n'; await m.save(one + two); await m.save(two + late); await m.save('x');
    assert.deepEqual((await Promise.all((await versions(m.file)).map((v) => says(m.file, v)))).sort(), [one + two, two + late].sort());
  });

  // What a page said is remembered while you write. It is this page's, and only as long as it may be kept.
  const secret = 'The key is under the third stone, and nobody is to know of it.\n', open = passage(1) + passage(2) + passage(3);
  /** A note that has just lost a few words, too few for a copy. */
  const halfway = async (title) => { const n = await writing(title); await n.save(open + secret); await n.save(open); return n; };
  const nowhere = async (file) => { for (const v of await versions(file)) assert.ok(!/third stone/.test(await says(file, v)), 'it stands in ' + v.id); assert.ok(!fs.readdirSync(path.join(dir, '.trash')).some((f) => /third stone/.test(fs.readFileSync(path.join(dir, '.trash', f), 'utf8'))), 'it is on the disk'); };

  await check('another page that gets the name of one that was moved or removed does not get its words', async () => {
    for (const [title, away] of [['Moved', () => api('POST', '/api/notes/move', { from: 'Moved.md', to: 'Vault/Moved.md', updateLinks: true })], ['Removed', () => api('POST', '/api/notes/trash', { path: 'Removed.md' })]]) {
      const n = await halfway(title); assert.equal((await away()).status, 200); const other = await writing(title);
      await other.save('Bread and lamp oil.\n'); await other.save('Bread, lamp oil and milk.\n'); assert.deepEqual(await versions(other.file), [], title);
      await other.save(open); await other.save('x'); await nowhere(n.file);
    }
  });

  await check('but a page you give another name in between keeps its own', async () => {
    await halfway('Before'); assert.equal((await api('POST', '/api/notes/move', { from: 'Before.md', to: 'After.md', updateLinks: true })).status, 200);
    const { note } = await api('GET', '/api/notes/file?path=After.md'); assert.equal((await api('PUT', '/api/notes/file', { path: 'After.md', content: passage(3), expectedRev: note.rev })).status, 200);
    const list = await versions('memory/notes/After.md'); assert.equal(list.length, 1); assert.match(await says('memory/notes/After.md', list[0]), /third stone/);
    fs.rmSync(path.join(dir, '.trash'), { recursive: true });
  });

  await check('what you had forgotten does not come back with the next copy', async () => {
    const n = await halfway('Forgotten'); assert.equal((await api('POST', '/api/history/forget', { path: n.file })).status, 200);
    await n.save('x'); assert.equal((await versions(n.file)).length, 1); await nowhere(n.file);
  });

  await check('what another program took away, or an earlier day brought back, is where you go on from', async () => {
    const n = await halfway('Elsewhere'); fs.writeFileSync(path.join(dir, n.file), passage(1)); await api('GET', '/api/notes/file?path=Elsewhere.md');
    const { note } = await api('GET', '/api/notes/file?path=Elsewhere.md'); assert.equal(note.content, passage(1));
    assert.equal((await api('PUT', '/api/notes/file', { path: 'Elsewhere.md', content: passage(1) + 'And one line.\n', expectedRev: note.rev })).status, 200);
    const [kept, ...rest] = await versions(n.file); assert.equal(await says(n.file, kept), n.text, 'what you had written is kept once'); assert.deepEqual(rest, []);
    const back = await writing('Back'), whole = passage(1) + passage(2) + passage(3); await back.save(whole); await back.save('x');
    const now = await api('GET', '/api/history/page?path=' + enc(back.file)); assert.equal((await api('POST', '/api/history/page/restore', { path: back.file, versionId: (await versions(back.file))[0].id, expectedCurrentRev: now.currentRev })).status, 200);
    const had = (await versions(back.file)).map((v) => v.id); let rev = (await api('GET', '/api/notes/file?path=Back.md')).note.rev;
    for (const content of [passage(2) + passage(3), passage(3), '']) { const r = await api('PUT', '/api/notes/file', { path: 'Back.md', content, expectedRev: rev }); assert.equal(r.status, 200); rev = r.note.rev; }
    const more = (await versions(back.file)).filter((v) => !had.includes(v.id)); assert.ok((await Promise.all(more.map((v) => says(back.file, v)))).includes(whole), 'all three passages');
  });

  await check('your words are kept when another program writes over them, or takes the page away, and nobody saves after it', async () => {
    const theirs = (n, text) => fs.writeFileSync(path.join(dir, n.file), text), copies = async (n) => { await api('GET', '/api/notes/list?sync=1'); return versions(n.file); };
    const n = await writing('Stale'), before = n.text; await n.save(before + '\nCall Anna at five.\n'); const whole = n.text;
    theirs(n, before + '\nTheirs.\n'); let list = await copies(n); assert.equal(list.length, 1); assert.equal(await says(n.file, list[0]), whole);
    theirs(n, 'Theirs again.\n'); assert.equal((await copies(n)).length, 1, 'what they take of their own is theirs');
    const made = (await api('POST', '/api/notes/file', { title: 'Begun', content: 'The first words of a new page.\n' })).note, m = { file: 'memory/notes/' + made.path };
    theirs(m, ''); list = await copies(m); assert.equal(list.length, 1); assert.equal(await says(m.file, list[0]), made.content);
    const g = await writing('Gone'); await g.save(g.text + passage(1)); fs.rmSync(path.join(dir, g.file)); await copies(n);
    // Also when they had first only added to it, and when you had brought it back from the trash.
    const h = await writing('Added'); await h.save(h.text + passage(1)); theirs(h, h.text + 'And theirs.\n'); await copies(h); assert.equal((await copies(h)).length, 0); fs.rmSync(path.join(dir, h.file)); await copies(n);
    const i = await writing('Brought'); await i.save(i.text + passage(1)); const { trashed } = await api('POST', '/api/notes/trash', { path: 'Brought.md' }); await api('POST', '/api/notes/trash/restore', { id: trashed.id }); fs.rmSync(path.join(dir, i.file)); await copies(n);
    for (const x of [h, i]) { const [kept, ...rest] = fs.readdirSync(path.join(dir, '.trash')).filter((f) => f.endsWith(path.basename(x.file))); assert.equal(rest.length, 0); assert.equal(fs.readFileSync(path.join(dir, '.trash', kept), 'utf8'), x.text); }
    // And when its name was given to another page before anybody had looked.
    const j = await writing('Reused'); await j.save(j.text + passage(2)); fs.rmSync(path.join(dir, j.file)); assert.equal((await api('POST', '/api/notes/file', { title: 'Reused', content: 'Another.\n' })).status, 201);
    list = await copies(j); assert.equal(list.length, 1); assert.equal(await says(j.file, list[0]), j.text);
    const o = await writing('Thrown'); await o.save(o.text + passage(3)); theirs(o, 'Theirs.\n'); assert.equal((await api('POST', '/api/notes/trash', { path: 'Thrown.md' })).status, 200);
    list = await versions(o.file); assert.ok((await Promise.all(list.map((v) => says(o.file, v)))).includes(o.text), 'nor when you threw theirs away at once');
    const trash = () => fs.readdirSync(path.join(dir, '.trash')).filter((f) => /Gone|Renamed|Corrected|Linked/.test(f)); assert.equal(trash().length, 1); assert.equal(fs.readFileSync(path.join(dir, '.trash', trash()[0]), 'utf8'), g.text);
  });

  await check('but a page that got another name there, a word put right, words added, and a link that followed a note make no copy', async () => {
    const count = async () => { await api('GET', '/api/notes/list?sync=1'); return fs.readdirSync(path.join(dir, '.trash')).length; }, was = await count(), full = (n) => path.join(dir, n.file);
    const r = await writing('Renamed'); await r.save(r.text + passage(1)); fs.renameSync(full(r), full(r).replace('Renamed', 'Named anew')); assert.equal(await count(), was);
    const now = (await api('GET', '/api/notes/file?path=Named%20anew.md')).note; fs.writeFileSync(full(r).replace('Renamed', 'Named anew'), 'x'); assert.equal(await count(), was + 1, 'it is still known under its new name');
    const c = await writing('Corrected'); await c.save(c.text + passage(1)); fs.writeFileSync(full(c), c.text.replace('gallery', 'balcony') + 'And theirs.\n'); assert.equal(await count(), was + 1);
    const l = await writing('Linked'); await writing('Lighthouse keeper'); await l.save('See [[Lighthouse keeper]].\n' + passage(2));
    assert.equal((await api('POST', '/api/notes/move', { from: 'Lighthouse keeper.md', to: 'Warden.md' })).status, 200); assert.match(fs.readFileSync(full(l), 'utf8'), /\[\[Warden\]\]/); assert.equal(await count(), was + 1);
    const { note } = await api('GET', '/api/notes/file?path=Linked.md'); assert.equal((await api('PUT', '/api/notes/file', { path: 'Linked.md', content: note.content + 'More.\n', expectedRev: note.rev })).status, 200); assert.equal(await count(), was + 1);
    assert.ok(now.content.includes('Passage 1'));
  });

  await check('a save that is refused leaves no copy, and nothing of it is remembered', async () => {
    const n = await writing('Bell'); await n.save(n.text + passage(1));
    assert.equal((await api('PUT', '/api/notes/file', { path: 'Bell.md', content: 'x', expectedRev: '0'.repeat(32) })).status, 409);
    assert.deepEqual(await versions(n.file), []);
    const file = path.join(dir, 'memory', 'notes', 'Refused.md'), was = passage(1) + passage(2) + passage(3); fs.writeFileSync(file, was);
    const no = () => { throw new Error('locked'); }, yes = (text) => () => fs.writeFileSync(file, text), of = async () => (await versions('memory/notes/Refused.md')).length;
    await assert.rejects(keepWhatGoes(dir, file, was, 'x', no), /locked/); await assert.rejects(keepWhatGoes(dir, file, was, was + was + passage(4), no), /locked/); assert.equal(await of(), 0);
    await keepWhatGoes(dir, file, was, was + 'More.\n', yes(was + 'More.\n')); assert.equal(await of(), 0);
  });

  await check('how much goes is counted in words, wherever they stand and whatever script they are in', () => {
    assert.equal(takenAway('The lamp was lit at four. Nobody came that night.', 'Nobody came that night. The lamp was lit at four.'), 0, 'two sentences changed places');
    assert.equal(takenAway('the lamp was lit', 'the lamp was lighted'), 3, 'one word was put right');
    assert.equal(takenAway('the lamp was lit', 'the lamp'), 6);
    assert.equal(takenAway('Søren wrote', 'Søre wrote'), 5);
    assert.ok(takenAway('灯台の番人は毎晩二冊の帳面をつけた。'.repeat(5), '灯') >= 200, 'Japanese');
    assert.ok(takenAway('한 등대지기가 밤마다 두 권의 장부를 적었다. '.repeat(10), '') >= 100, 'Korean');
    // Written over by three times as much. One by one, nearly every sign of it, and every word, is in the other text too.
    for (const [a, b] of Object.values(OTHERS)) assert.ok(takenAway(a, b.repeat(3)) > takenAway(a, '') * 0.8, `${takenAway(a, b.repeat(3))} of ${takenAway(a, '')}: ${a}`);
  });
} finally {
  await srv.close?.(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
