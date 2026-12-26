// A file that can still be read and is not what it was: emptied, cut off, with marks missing, in another's place, or
// with no record in it. And what you did yourself, in the app or by putting back an earlier day, is not taken for damage.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex } from '../server/archive.mjs';
import { getCheck, resolveCheck, runCheck, startCheckScheduler, stopCheckScheduler } from '../server/check/index.mjs';
import { createArchiveBackup, restoreArchiveBackup } from '../server/export/backup.mjs';
import { atomicWriteFile, contentRevision, copyToTrash, lastWritten, todayIso } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { restoreArchiveToDay } from '../server/history/restore.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { saveNote } from '../server/notes/store.mjs';
import { createAnnotation, deleteAnnotation, updateAnnotation } from '../server/writes.mjs';

let failed = 0;
// Each has an archive of its own, so they go side by side.
const going = [];
const check = (name, fn) => going.push(doCheck(name, fn));
async function doCheck(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-self-check-spoiled-'));
const DAY = 24 * 60 * 60 * 1000;
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300, 7)]);
const mark = (n, note) => `{"id":"a-00${n}","workId":"w-sea","note":"${note}"}\n`;
const MARKS = mark(1, 'salt') + mark(2, 'foam') + mark(3, 'tide');
const FILES = {
  'state.json': '{"theme":"mordant"}',
  'books/w-sea/meta.json': '{"id":"w-sea","title":"The Sea"}',
  'notes/w-sea.jsonl': MARKS,
  'manuscripts/ms-door/manuscript.json': '{"id":"ms-door","title":"The Door","chapters":[{"n":1,"file":"01-one.md","title":"One"},{"n":2,"file":"02-two.md","title":"Two"}]}',
  'manuscripts/ms-door/01-one.md': 'The door stood open.\n\nNobody had touched it.\n',
  'manuscripts/ms-door/02-two.md': 'The sea came in, and went out again.\n',
  'manuscripts/ms-door/pictures/sea.png': PNG,
  'memory/yours/2026-03-04-rain.md': '---\nid: h-rain\n---\nIt rained all day.\n',
  'memory/notes/idea.md': '# Idea\n\nA first line of it.\n',
  'memory/notes/sea.png': PNG,
  'memory/notes/bare.md': '',
  'summons/s-1.json': '{"id":"s-1","prompt":"What is water?"}',
  'scholar/sources/x.json': '{"id":"x","title":"A Source"}',
  'scholar/files/x/paper.pdf': '%PDF-1.4 a paper',
};
const put = async (dir, rel, body) => { const f = path.join(dir, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, body); };
const read = (dir, rel) => fs.readFile(path.join(dir, rel), 'utf8');
const run = async (dir, options) => { await runCheck(dir, { retryMs: 0, synced: false, ...options }); return (await getCheck(dir)).items; };
const close = async (dir) => { closeNoteIndex(dir); await closeArchiveIndex(dir); };
const keepDay = (dir, now) => captureArchiveSnapshot(dir, { auto: true, now, day: todayIso(new Date(now)) });
async function archive(name) {
  const dir = path.join(root, name);
  for (const [rel, body] of Object.entries(FILES)) await put(dir, rel, body);
  await keepDay(dir, Date.now() - DAY);
  assert.deepEqual(await run(dir), []);
  return dir;
}

check('what holds nothing any more is named, and comes back', async () => {
  const dir = await archive('empty');
  const emptied = ['notes/w-sea.jsonl', 'manuscripts/ms-door/02-two.md', 'manuscripts/ms-door/pictures/sea.png', 'memory/yours/2026-03-04-rain.md', 'memory/notes/idea.md'];
  for (const rel of emptied) await put(dir, rel, '');
  await put(dir, 'memory/notes/sea.png', Buffer.alloc(9000));
  const items = await run(dir);
  assert.deepEqual(items.map((i) => `${i.code} ${i.file}`).sort(), ['empty manuscripts/ms-door/02-two.md', 'empty manuscripts/ms-door/pictures/sea.png', 'empty memory/notes/idea.md', 'empty memory/notes/sea.png', 'empty memory/yours/2026-03-04-rain.md', 'marks notes/w-sea.jsonl']);
  assert.ok(items.every((i) => i.fix.kind === 'restore' && i.leave === 'Leave it'));
  assert.equal(items.find((i) => i.code === 'marks').problem, '3 marks in it are gone.');
  await keepDay(dir, Date.now()); // a day that already holds the damage
  assert.equal((await run(dir)).length, 6, 'still listed');
  await resolveCheck(dir, { ids: items.map((i) => i.id) });
  for (const rel of [...emptied, 'memory/notes/sea.png']) assert.deepEqual(await fs.readFile(path.join(dir, rel)), Buffer.from(FILES[rel]), rel);
  assert.deepEqual(await run(dir), []);
  await close(dir);
});

check('damage from before the first reading of today is seen, though today’s copy was kept after it', async () => {
  const dir = await archive('kept-late');
  await put(dir, 'notes/w-sea.jsonl', mark(1, 'salt'));
  await put(dir, 'manuscripts/ms-door/01-one.md', 'The door stood op');
  await keepDay(dir, Date.now());
  assert.deepEqual((await run(dir)).map((i) => i.code).sort(), ['cut', 'marks']);
  await close(dir);
});

check('what a day kept since the last reading holds is what comes back', async () => {
  const dir = await archive('newer');
  const [one, two] = ['manuscripts/ms-door/01-one.md', 'manuscripts/ms-door/02-two.md'];
  await atomicWriteFile(path.join(dir, one), FILES[one] + '\nThen it closed.\n');
  await createAnnotation(dir, { workId: 'w-sea', textId: 't', start: 0, end: 1, quote: 'x', note: 'new' });
  const marks = await read(dir, 'notes/w-sea.jsonl');
  assert.ok(marks.startsWith(MARKS) && marks.length > MARKS.length);
  await keepDay(dir, Date.now());
  await put(dir, one, '');
  await put(dir, 'notes/w-sea.jsonl', MARKS);
  await put(dir, two, 'The sea came in, and w');
  const items = await run(dir);
  assert.deepEqual(items.map((i) => `${i.code} ${i.file}`).sort(), [`cut ${two}`, `empty ${one}`, 'marks notes/w-sea.jsonl']);
  await resolveCheck(dir, { ids: items.map((i) => i.id) });
  assert.deepEqual([await read(dir, one), await read(dir, two), await read(dir, 'notes/w-sea.jsonl')], [FILES[one] + '\nThen it closed.\n', FILES[two], marks]);
  await close(dir);
});

check('taken back, a file is as damaged as it was, and stays listed', async () => {
  const dir = await archive('undone');
  const two = 'manuscripts/ms-door/02-two.md';
  await put(dir, 'notes/w-sea.jsonl', mark(1, 'salt') + mark(3, 'tide'));
  await put(dir, two, 'The sea came in, and w');
  const items = await run(dir);
  assert.deepEqual(items.map((i) => i.code).sort(), ['cut', 'marks']);
  const done = await resolveCheck(dir, { ids: items.map((i) => i.id) });
  await resolveCheck(dir, { undo: done.undo });
  assert.deepEqual((await run(dir)).map((i) => i.code).sort(), ['cut', 'marks']);
  assert.deepEqual((await run(dir, { full: true })).map((i) => i.code).sort(), ['cut', 'marks']);
  await put(dir, 'notes/w-sea.jsonl', mark(1, 'salt') + mark(3, 'tide') + mark(4, 'new'));
  const again = await run(dir);
  assert.deepEqual(again.map((i) => i.code).sort(), ['cut', 'marks'], 'also with a new mark beside it');
  await resolveCheck(dir, { ids: again.map((i) => i.id) });
  assert.equal(await read(dir, 'notes/w-sea.jsonl'), mark(1, 'salt') + mark(3, 'tide') + mark(4, 'new') + mark(2, 'foam'));
  await put(dir, 'notes/w-sea.jsonl', mark(4, 'new'));
  await put(dir, two, '');
  assert.deepEqual((await run(dir)).map((i) => i.code).sort(), ['empty', 'marks'], 'and damage after the mending is seen');
  await close(dir);
});

check('a copy the app made in the trash does not hide what happened to the file afterwards', async () => {
  const dir = await archive('copied');
  const one = path.join(dir, 'manuscripts/ms-door/01-one.md');
  await copyToTrash(dir, one);
  await atomicWriteFile(one, FILES['manuscripts/ms-door/01-one.md'] + 'More.\n');
  await updateAnnotation(dir, 'a-002', { note: 'more foam' });
  assert.deepEqual(await run(dir), []);
  await put(dir, 'manuscripts/ms-door/01-one.md', '');
  await put(dir, 'notes/w-sea.jsonl', mark(1, 'salt') + mark(3, 'tide'));
  assert.deepEqual((await run(dir)).map((i) => i.code).sort(), ['empty', 'marks']);
  await copyToTrash(dir, one); // and one that is younger, as putting back a whole day makes it, does
  assert.deepEqual((await run(dir)).map((i) => i.code).sort(), ['empty', 'marks'], 'what was found stays');
  await fs.rm(path.join(dir, '.alexandria/check.json'));
  assert.deepEqual((await run(dir)).map((i) => i.code), ['marks']);
  await close(dir);
});

check('the last record of a list, removed in the app, is not missed', async () => {
  const dir = await archive('records');
  await put(dir, 'proposals/notes.jsonl', '{"id":"p-1","title":"A thought"}\n');
  await keepDay(dir, Date.now() - 60_000);
  assert.deepEqual(await run(dir), []);
  await atomicWriteFile(path.join(dir, 'proposals/notes.jsonl'), '');
  assert.deepEqual(await run(dir), []);
  await close(dir);
});

check('what you took out in version 0.2.0 is not missed after the update, and what vanished beside it is', async () => {
  const dir = await archive('older');
  const kept = { 'proposals/notes.jsonl': '{"id":"pn-001","agent":"claude","note":"A thought"}\n{"id":"pn-002","agent":"claude","note":"Another"}\n', 'memory/agents/codex/hypotheses.jsonl': '{"id":"cx-h-01","agent":"codex","claim":"It rains."}\n', 'memory/agents/claude/hypotheses.jsonl': '{"id":"cl-h-01","agent":"claude","claim":"It is dry."}\n' };
  for (const [rel, body] of Object.entries(kept)) await put(dir, rel, body);
  await keepDay(dir, Date.now() - 60_000);
  // As that version left them: the file written anew without the line, and the line by itself in the trash. No list says who wrote it.
  const now = new Date().toISOString(), stamp = now.replace(/[-:.]/g, ''), folder = now.replace(/[:.]/g, '-');
  await put(dir, `.trash/${stamp}-0a1b2c3d-notes__w-sea__a-002.jsonl`, mark(2, 'foam'));
  await put(dir, 'notes/w-sea.jsonl', mark(1, 'salt') + mark(3, 'tide'));
  await put(dir, `trash/proposals/${folder}-pn-001.json`, JSON.stringify({ deletedAt: now, proposal: { id: 'pn-001', agent: 'claude' } }));
  await put(dir, `trash/proposals/${folder}-pn-002.json`, JSON.stringify({ deletedAt: now, proposal: { id: 'pn-002', agent: 'claude' } }));
  await put(dir, `trash/agent-memory/${folder}-codex-cx-h-01.json`, JSON.stringify({ deletedAt: now, entry: { id: 'cx-h-01', agent: 'codex' } }));
  await put(dir, 'proposals/notes.jsonl', '');
  await put(dir, 'memory/agents/codex/hypotheses.jsonl', '');
  assert.deepEqual((await run(dir)).map((i) => i.file), []);
  await put(dir, 'notes/w-sea.jsonl', mark(3, 'tide'));
  await put(dir, 'memory/agents/claude/hypotheses.jsonl', '');
  assert.deepEqual((await run(dir)).map((i) => `${i.code} ${i.file} ${i.problem}`).sort(), ['empty memory/agents/claude/hypotheses.jsonl It is empty.', 'marks notes/w-sea.jsonl A mark in it is gone.']);
  await close(dir);
});

check('marks that vanished come back after the ones that are there, and one you removed does not', async () => {
  const dir = await archive('marks');
  await deleteAnnotation(dir, 'a-002');
  assert.deepEqual(await run(dir), [], 'you removed it');
  await put(dir, 'notes/w-sea.jsonl', mark(3, 'tide, and more') + mark(4, 'new'));
  const [item] = await run(dir);
  assert.equal(item.problem, 'A mark in it is gone.');
  assert.match(item.fix.label, /^Mend from yesterday /);
  const done = await resolveCheck(dir, { id: item.id });
  assert.equal(await read(dir, 'notes/w-sea.jsonl'), mark(3, 'tide, and more') + mark(4, 'new') + mark(1, 'salt'));
  await resolveCheck(dir, { undo: done.undo });
  assert.equal(await read(dir, 'notes/w-sea.jsonl'), mark(3, 'tide, and more') + mark(4, 'new'));
  await put(dir, 'notes/w-other.jsonl', mark(1, 'salt'));
  await put(dir, 'notes/w-sea.jsonl', mark(3, 'tide, and more') + mark(4, 'new') + mark(5, 'newer'));
  assert.deepEqual(await run(dir), [], 'it stands with another book now');
  await close(dir);
});

check('a chapter that was damaged, written on and damaged again comes back as it was written last', async () => {
  const dir = await archive('written-on');
  const two = 'manuscripts/ms-door/02-two.md';
  await put(dir, two, 'The sea came in, and w');
  assert.deepEqual((await run(dir)).map((i) => i.code), ['cut']);
  await atomicWriteFile(path.join(dir, two), 'The sea came in, and never went.\n');
  await keepDay(dir, Date.now());
  await put(dir, two, '');
  const [item, ...rest] = await run(dir);
  assert.deepEqual([rest.length, item.code], [0, 'empty']);
  await resolveCheck(dir, { id: item.id });
  assert.equal(await read(dir, two), 'The sea came in, and never went.\n');
  await close(dir);
});

check('of a chapter known to be cut off, a day that holds it so gives nothing back', async () => {
  const dir = await archive('cut-kept');
  const two = 'manuscripts/ms-door/02-two.md';
  await put(dir, two, 'The sea came in, and w');
  await run(dir);
  await keepDay(dir, Date.now());
  await put(dir, two, '');
  const [item] = await run(dir);
  await resolveCheck(dir, { id: item.id });
  assert.equal(await read(dir, two), FILES[two]);
  await close(dir);
});

check('marks that go one after the other are all named, and all come back, each from the newest day that has it', async () => {
  for (const how of ['emptied', 'kept', 'later']) {
    const dir = await archive('one-by-one-' + how);
    const rel = 'notes/w-sea.jsonl';
    await put(dir, rel, mark(1, 'salt') + mark(3, 'tide'));
    assert.equal((await run(dir))[0].problem, 'A mark in it is gone.');
    let back = MARKS;
    if (how === 'emptied') await put(dir, rel, '');
    if (how === 'kept') { await put(dir, rel, mark(3, 'tide')); await keepDay(dir, Date.now()); back = mark(3, 'tide') + mark(1, 'salt') + mark(2, 'foam'); }
    if (how === 'later') {
      await updateAnnotation(dir, 'a-001', { note: 'more salt' });
      await keepDay(dir, Date.now());
      const day = await read(dir, rel);
      await put(dir, rel, '');
      back = day + mark(2, 'foam');
    }
    const items = await run(dir);
    assert.deepEqual(items.map((i) => i.problem), [how === 'kept' ? '2 marks in it are gone.' : '3 marks in it are gone.'], how);
    const done = await resolveCheck(dir, { id: items[0].id });
    assert.match(done.done, /^It is mended\./, how);
    assert.deepEqual((await read(dir, rel)).split('\n').sort(), back.split('\n').sort(), how);
    assert.deepEqual(await run(dir), [], how);
    await close(dir);
  }
});

check('marks you left as they are are not spoken of again, and others that go later are', async () => {
  const dir = await archive('left-so');
  const rel = 'notes/w-sea.jsonl';
  await put(dir, rel, mark(1, 'salt') + mark(3, 'tide'));
  const left = await resolveCheck(dir, { id: (await run(dir))[0].id, leave: true });
  await createAnnotation(dir, { workId: 'w-sea', textId: 't', start: 0, end: 1, quote: 'x', note: 'new' });
  assert.deepEqual(await run(dir), [], 'a new mark beside them says nothing of them');
  const now = await read(dir, rel);
  await put(dir, rel, now.replace(mark(1, 'salt'), ''));
  const [item] = await run(dir);
  assert.equal(item.problem, 'A mark in it is gone.');
  await resolveCheck(dir, { id: item.id });
  assert.deepEqual((await read(dir, rel)).split('\n').sort(), now.split('\n').sort());
  assert.deepEqual(await run(dir), []);
  await resolveCheck(dir, { undo: left.undo });
  assert.equal((await run(dir))[0]?.problem, 'A mark in it is gone.', 'and Undo says it again');
  await close(dir);
});

check('a day that was kept without a mark, and read since, still says which others there were', async () => {
  const rel = 'notes/w-sea.jsonl', all = MARKS.trim().split('\n').sort();
  for (const leave of [false, true]) for (const now of ['', mark(3, 'tide')]) {
    const how = `${leave ? 'left so' : 'open'}, ${now ? 'one more goes' : 'emptied'}`;
    const dir = await archive('read-since-' + how.replace(/\W+/g, '-'));
    await put(dir, rel, mark(1, 'salt') + mark(3, 'tide'));
    const [first] = await run(dir);
    if (leave) await resolveCheck(dir, { id: first.id, leave });
    await keepDay(dir, Date.now());
    assert.equal((await run(dir)).length, leave ? 0 : 1, how);
    await put(dir, rel, now);
    const [item, ...rest] = await run(dir), gone = (leave ? 1 : 2) + (now ? 0 : 1);
    assert.deepEqual([rest.length, item?.problem], [0, gone > 1 ? `${gone} marks in it are gone.` : 'A mark in it is gone.'], how);
    assert.match((await resolveCheck(dir, { id: item.id })).done, /^It is mended\./, how);
    assert.deepEqual((await read(dir, rel)).trim().split('\n').sort(), leave ? all.filter((l) => !l.includes('a-002')) : all, how);
    assert.deepEqual(await run(dir), [], how);
    await close(dir);
  }
});

check('when the day a mark comes from has been let go meanwhile, only part of it is said to be mended', async () => {
  const dir = await archive('let-go'), rel = 'notes/w-sea.jsonl';
  const keepNow = (name) => captureArchiveSnapshot(dir, { name, checkpoint: true });
  await put(dir, rel, mark(1, 'salt') + mark(3, 'tide'));
  await keepNow('One is gone');
  await put(dir, rel, mark(3, 'tide'));
  const { id } = (await createAnnotation(dir, { workId: 'w-sea', textId: 't', start: 0, end: 1, quote: 'x', note: 'new' })).annotation;
  await keepNow('Two are gone');
  await put(dir, rel, mark(3, 'tide'));
  const [item] = await run(dir);
  assert.equal(item.problem, '3 marks in it are gone.');
  const { more } = JSON.parse(await read(dir, '.alexandria/check.json')).items.find((i) => i.file === rel);
  assert.deepEqual(more.map((m) => m.ids), [['a-001'], ['a-002']]);
  await fs.rm(path.join(dir, 'history/objects', more[0].obj));
  assert.match((await resolveCheck(dir, { id: item.id })).done, /^Part of it is mended/);
  const now = await read(dir, rel);
  assert.deepEqual([id, 'a-001', 'a-002', 'a-003'].map((x) => now.includes(x)), [true, false, true, true]);
  await close(dir);
});

check('what goes after an earlier day or a backup was put back is seen, in the very same second too', async () => {
  const rel = 'notes/w-sea.jsonl', chapter = 'manuscripts/ms-door/02-two.md', others = ['manuscripts/ms-door/pictures/sea.png', 'memory/notes/idea.md', 'memory/notes/sea.png', 'summons/s-1.json', 'scholar/files/x/paper.pdf'];
  for (const which of ['day', 'backup', 'day, and the app stops at once', 'backup, and the app stops at once']) {
    const dir = await archive('put-back-' + which.replace(/\W+/g, '-'));
    const [day] = await fs.readdir(path.join(dir, 'history/days'));
    const backup = which.startsWith('backup') && (await createArchiveBackup(dir)).buffer;
    await createAnnotation(dir, { workId: 'w-sea', textId: 't', start: 0, end: 1, quote: 'x', note: 'new' });
    await atomicWriteFile(path.join(dir, chapter), 'The sea stayed out.\n');
    await new Promise((r) => setTimeout(r, 1010 - (Date.now() % 1000)));
    if (backup) await restoreArchiveBackup(dir, backup); else await restoreArchiveToDay(dir, day.replace('.json', ''));
    assert.equal(await read(dir, rel), MARKS, which);
    if (which.endsWith('at once')) for (const file of lastWritten().keys()) if (file.startsWith(dir)) lastWritten().delete(file);
    assert.deepEqual(await run(dir), [], 'putting it back is no damage: ' + which);
    await put(dir, rel, mark(2, 'foam') + mark(3, 'tide'));
    await createAnnotation(dir, { workId: 'w-sea', textId: 't', start: 0, end: 1, quote: 'x', note: 'newer' });
    for (const file of [chapter, ...others]) await put(dir, file, '');
    assert.deepEqual((await run(dir)).map((i) => [i.file, i.problem]).sort(), [...[chapter, ...others].map((file) => [file, 'It is empty.']), [rel, 'A mark in it is gone.']].sort(), which);
    await close(dir);
  }
});

check('the copy a mending leaves in the trash hides no mark that goes afterwards, also after the app was closed', async () => {
  for (const closed of [false, true]) {
    const dir = await archive('after-mending-' + closed);
    const rel = 'notes/w-sea.jsonl';
    await put(dir, rel, mark(1, 'salt') + mark(3, 'tide'));
    await resolveCheck(dir, { id: (await run(dir))[0].id });
    if (closed) for (const file of lastWritten().keys()) if (file.startsWith(dir)) lastWritten().delete(file);
    await put(dir, rel, (await read(dir, rel)).replace(mark(1, 'salt'), ''));
    await createAnnotation(dir, { workId: 'w-sea', textId: 't', start: 0, end: 1, quote: 'x', note: 'new' });
    assert.deepEqual((await run(dir)).map((i) => i.problem), ['A mark in it is gone.']);
    await deleteAnnotation(dir, 'a-003');
    const [item] = await run(dir);
    assert.equal(item.problem, 'A mark in it is gone.', 'and one you remove is yours');
    await resolveCheck(dir, { id: item.id });
    assert.deepEqual((await read(dir, rel)).split('\n').map((l) => /a-00[1-3]/.exec(l)?.[0]).filter(Boolean).sort(), ['a-001', 'a-002']);
    await close(dir);
  }
});

check('a mark removed on another computer is not missed, though this one wrote it later', async () => {
  const dir = await archive('elsewhere');
  await updateAnnotation(dir, 'a-001', { note: 'more salt' });
  await put(dir, '.trash/' + new Date(Date.now() - 60_000).toISOString().replace(/[-:.]/g, '') + '-0a1b2c3d-notes__w-sea__a-002__removed.jsonl', mark(2, 'foam'));
  await put(dir, 'notes/w-sea.jsonl', (await read(dir, 'notes/w-sea.jsonl')).replace(mark(2, 'foam'), ''));
  assert.deepEqual(await run(dir), []);
  // Another that was changed here first, and is taken out there as it is now.
  const changed = (await read(dir, 'notes/w-sea.jsonl')).split('\n').find((l) => l.includes('a-001')) + '\n';
  await new Promise((r) => setTimeout(r, 5));
  await put(dir, '.trash/' + new Date().toISOString().replace(/[-:.]/g, '') + '-0a1b2c3e-notes__w-sea__a-001__removed.jsonl', changed);
  await put(dir, 'notes/w-sea.jsonl', mark(3, 'tide'));
  assert.deepEqual(await run(dir), []);
  // A third is only changed there: its wording from before the change lies in the trash, and says nothing of a removal.
  await put(dir, '.trash/' + new Date().toISOString().replace(/[-:.]/g, '') + '-copy0a1b2c3f-notes__w-sea__a-003.jsonl', mark(3, 'tide'));
  await put(dir, 'notes/w-sea.jsonl', '');
  assert.deepEqual((await run(dir)).map((i) => i.problem), ['A mark in it is gone.']);
  // Neither when the app wrote the file since, without it.
  await createAnnotation(dir, { workId: 'w-sea', textId: 't', start: 0, end: 1, quote: 'x', note: 'new' });
  assert.deepEqual((await run(dir)).map((i) => i.problem), ['A mark in it is gone.']);
  await close(dir);
});

check('a file of marks cut in the middle of a line gets that line and the ones after it back', async () => {
  const dir = await archive('torn');
  await put(dir, 'notes/w-sea.jsonl', MARKS.slice(0, mark(1, 'salt').length + 20));
  const items = await run(dir);
  assert.equal(items.length, 1);
  await resolveCheck(dir, { id: items[0].id });
  assert.equal(await read(dir, 'notes/w-sea.jsonl'), MARKS);
  await close(dir);
});

check('a page whose end is missing is told from one you shortened', async () => {
  const dir = await archive('cut');
  await atomicWriteFile(path.join(dir, 'manuscripts/ms-door/01-one.md'), 'The door stood open.\n');
  await put(dir, 'memory/notes/idea.md', '# Idea\n\nA first li'); // your own editor leaves it so
  assert.deepEqual(await run(dir), []);
  await put(dir, 'manuscripts/ms-door/02-two.md', 'The sea came in, and w');
  const [item, ...rest] = await run(dir);
  assert.deepEqual([rest.length, item.code, item.problem], [0, 'cut', 'The end of it is missing.']);
  const left = await resolveCheck(dir, { id: item.id, leave: true });
  assert.deepEqual(await run(dir, { full: true }), []);
  await resolveCheck(dir, { undo: left.undo });
  await resolveCheck(dir, { id: item.id });
  assert.equal(await read(dir, 'manuscripts/ms-door/02-two.md'), FILES['manuscripts/ms-door/02-two.md']);
  await close(dir);
});

check('chapters of a draft that changed places are named; a new order of yours is not', async () => {
  const dir = await archive('swapped');
  const [one, two] = ['manuscripts/ms-door/01-one.md', 'manuscripts/ms-door/02-two.md'];
  await put(dir, one, FILES[two]);
  await put(dir, two, FILES[one]);
  const items = await run(dir);
  assert.deepEqual(items.map((i) => i.code), ['swapped', 'swapped']);
  await resolveCheck(dir, { ids: items.map((i) => i.id) });
  assert.deepEqual([await read(dir, one), await read(dir, two)], [FILES[one], FILES[two]]);
  await put(dir, one, FILES[two]);
  await put(dir, two, FILES[one]);
  await put(dir, 'manuscripts/ms-door/manuscript.json', FILES['manuscripts/ms-door/manuscript.json'].replace('"One"', '"First"'));
  assert.deepEqual(await run(dir), []);
  await close(dir);
});

check('a page you emptied in the app is not taken for damage, also after the app was closed', async () => {
  const dir = await archive('mine');
  await atomicWriteFile(path.join(dir, 'manuscripts/ms-door/02-two.md'), '');
  assert.deepEqual(await run(dir), []);
  await atomicWriteFile(path.join(dir, 'memory/yours/2026-03-04-rain.md'), '\n');
  startCheckScheduler(dir);
  await stopCheckScheduler(dir);
  for (const file of lastWritten().keys()) if (file.startsWith(dir)) lastWritten().delete(file);
  assert.deepEqual(await run(dir, { full: true }), []);
  await close(dir);
});

check('a note you emptied is yours, whatever kind of file it is and however fast it was saved', async () => {
  const dir = await archive('notes');
  await put(dir, 'memory/notes/table.csv', 'a,b\n1,2\n');
  await keepDay(dir, Date.now() - 60_000);
  assert.deepEqual(await run(dir), []);
  const soon = new Date(Date.now() + 5000);
  await fs.utimes(path.join(dir, 'memory/notes/idea.md'), soon, soon);
  await saveNote(dir, 'idea.md', '', { expectedRev: contentRevision(FILES['memory/notes/idea.md']) });
  await saveNote(dir, 'table.csv', '', { expectedRev: contentRevision('a,b\n1,2\n') });
  assert.deepEqual(await run(dir), []);
  await close(dir);
});

check('a file that holds no record cannot be read, whatever else it holds', async () => {
  const dir = await archive('shape');
  const wrong = { 'state.json': '[]', 'books/w-sea/meta.json': 'null', 'manuscripts/ms-door/manuscript.json': '7', 'summons/s-1.json': '"s-1"', 'scholar/sources/x.json': '[{}]' };
  for (const [rel, body] of Object.entries(wrong)) await put(dir, rel, body);
  await put(dir, 'notes/w-sea.jsonl', mark(1, 'salt') + '7\n' + mark(2, 'foam') + mark(3, 'tide'));
  const items = await run(dir);
  assert.deepEqual(items.map((i) => i.file).sort(), [...Object.keys(wrong), 'notes/w-sea.jsonl'].sort());
  await resolveCheck(dir, { ids: items.filter((i) => i.code === 'unreadable').map((i) => i.id) });
  for (const rel of Object.keys(wrong)) assert.equal(await read(dir, rel), FILES[rel], rel);
  await close(dir);
});

const PAGE = 'manuscripts/ms-door/02-two.md';
const CP1252 = { '“': 0x93, '”': 0x94, '’': 0x92, '—': 0x97, '†': 0x86 };
/** As a program for Western Windows writes it. */
const western = (text) => Buffer.from([...text].map((c) => CP1252[c] || c.codePointAt(0)));
const utf16 = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);

check('a page saved in an older lettering comes back letter for letter', async () => {
  const dir = await archive('letters');
  await put(dir, PAGE, 'The café by the sea, “naïve” as ever — and closed.\n\nL’école†: “Ich weiß”.\n');
  await keepDay(dir, Date.now());
  assert.deepEqual(await run(dir), []);
  const words = 'École, and “weiß”† — the café was naïve. New words stand here.\n';
  const big = utf16(words).swap16();
  // Which lettering a page of UTF-16 is in, it says itself: there every word may be new.
  const all = '“Война и мир”: ça va, Łódź.\n';
  for (const [name, bytes, text] of [['Windows', western(words), words], ['UTF-16', utf16(words), words], ['the other UTF-16', big, words], ['all new', utf16(all), all], ['only Western letters', utf16('éàü'), 'éàü']]) {
    await put(dir, PAGE, bytes);
    const [item, ...rest] = await run(dir);
    assert.deepEqual([rest.length, item.problem, item.fix.kind, item.fix.label], [0, 'Some of its letters cannot be read.', 'letters', 'Mend them'], name);
    const done = await resolveCheck(dir, { id: item.id });
    assert.equal(await read(dir, PAGE), text, name);
    assert.ok((await run(dir)).every((i) => i.fix.kind !== 'letters'), name);
    await resolveCheck(dir, { undo: done.undo });
    assert.deepEqual(await fs.readFile(path.join(dir, PAGE)), bytes, 'taken back');
  }
  await close(dir);
});

check('where the letters would be guessed the page is named and left as it is', async () => {
  const dir = await archive('letters-guessed');
  const whole = 'The sea was calm at the café by the harbour — and the boats stayed moored.\n';
  await put(dir, PAGE, whole);
  await keepDay(dir, Date.now());
  const today = Buffer.from(whole);
  const with20 = (byte) => { const b = Buffer.from(today); b[b.indexOf(byte)] = 0x20; return b; };
  const bytes = {
    'the first byte of an é is gone': with20(0xc3),
    'the second byte of an é is gone': with20(0xa9),
    'cut off inside an é, and changed before': Buffer.from('Now the sea was calm at the caf\xc3', 'latin1'),
    'words in Western letters that no day has': western('The crème of the café.\n'),
    'Cyrillic letters in an English page': Buffer.concat([Buffer.from("In the novel ("), Buffer.from('c2eee9ede020e820ece8f0', 'hex'), Buffer.from('), the café opens.\n')]),
    'only Cyrillic letters': Buffer.from('cceef0e520e1fbebee20f2e8f5ee2e0a', 'hex'),
    'letters of an old Mac': Buffer.from('The caf\x8e by the sea, \xd2calm\xd3 as ever \xd1 and closed.\n', 'latin1'),
    'UTF-16 with nothing in the middle': Buffer.concat([utf16('The harbour '), Buffer.alloc(6), Buffer.from('was quiet.\n', 'utf16le')]),
    'UTF-16 with signs that no page has': utf16('A\u0001\u0002\u0007B'),
    'UTF-16 without its last byte': utf16(whole).subarray(0, 41),
    'UTF-32': Buffer.concat([Buffer.from([0xff, 0xfe, 0, 0]), ...[...'The harbour was quiet.\n'].map((c) => Buffer.from([c.charCodeAt(0), 0, 0, 0]))]),
  };
  for (const [name, buf] of Object.entries(bytes)) {
    await put(dir, PAGE, buf);
    const items = await run(dir);
    assert.deepEqual(items.map((i) => [i.code, i.fix.kind, i.leave]), [['unreadable', 'open', 'Leave it']], name);
    assert.deepEqual(await fs.readFile(path.join(dir, PAGE)), buf, name);
  }
  await close(dir);
});

check('a page cut off inside a letter has lost its end, and comes back whole', async () => {
  const dir = await archive('letters-cut');
  const whole = 'The sea was calm at the café by the harbour — and the boats stayed moored.\n';
  await put(dir, PAGE, whole);
  await keepDay(dir, Date.now());
  assert.deepEqual(await run(dir), []);
  for (const at of [0xc3, 0xe2]) {
    const cut = Buffer.from(whole).subarray(0, Buffer.from(whole).indexOf(at) + 1);
    await put(dir, PAGE, cut);
    const [item, ...rest] = await run(dir);
    assert.deepEqual([rest.length, item.code, item.problem, item.fix.kind], [0, 'cut', 'The end of it is missing.', 'restore']);
    await resolveCheck(dir, { id: item.id });
    assert.equal(await read(dir, PAGE), whole);
    assert.deepEqual(await run(dir), []);
  }
  await close(dir);
});

await Promise.all(going);
await fs.rm(root, { recursive: true, force: true }).catch(() => {});
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
