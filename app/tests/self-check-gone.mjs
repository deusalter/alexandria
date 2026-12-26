// What is no longer in the archive is found, named and brought back; what you moved, renamed or removed yourself is not.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { closeArchiveIndex } from '../server/archive.mjs';
import { deleteConversation } from '../server/agents/threads.mjs';
import { getCheck, resolveCheck, runCheck } from '../server/check/index.mjs';
import { readState, scanArchive } from '../server/check/scan.mjs';
import { createArchiveBackup, restoreArchiveBackup } from '../server/export/backup.mjs';
import { atomicWriteFile, copyToTrash, lastWritten, moveToTrash, todayIso } from '../server/fs-atomic.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDay } from '../server/history/restore.mjs';
import { trashWork } from '../server/import/works.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { evaluateAgentAccess, readPrivacyDoc, setEntityAgentAccess } from '../server/notes/privacy.mjs';
import { moveNoteOrFolder, saveNote, trashPath } from '../server/notes/store.mjs';
import { deleteAnnotation, saveManuscriptChapter, updateAnnotation } from '../server/writes.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ')}`);
  }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-self-check-gone-'));
const there = (file) => fs.access(file).then(() => true, () => false);
const HOUR = 60 * 60 * 1000;
const YESTERDAY = Date.now() - 24 * HOUR;
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300, 7)]);

const FILES = {
  'state.json': '{"theme":"mordant"}',
  'books/w-sea/meta.json': '{"id":"w-sea","title":"The Sea; or, Water","short":"The Sea"}',
  'books/w-sea/text/001.json': '{"id":"t-sea-1","blocks":[]}',
  'notes/w-sea.jsonl': '{"id":"a-001","workId":"w-sea","note":"salt"}\n',
  'manuscripts/ms-door/manuscript.json': '{"id":"ms-door","title":"The Door","chapters":[{"n":1,"file":"01-one.md","title":"One"},{"n":2,"file":"02-two.md","title":"Two"}]}',
  'manuscripts/ms-door/01-one.md': 'The door stood open.\n\nNobody had touched it.\n',
  'manuscripts/ms-door/02-two.md': 'The sea came in.\n',
  'manuscripts/ms-door/pictures/sea.png': PNG,
  'memory/yours/2026-03-04-rain.md': '---\nid: h-rain\n---\nIt rained.\n',
  'memory/notes/deep/idea.md': '# Idea\n\nA first line of it.\n\nA second line of it.\n',
  'memory/notes/deep/empty.md': '',
  'summons/s-1.json': '{"id":"s-1","prompt":"What is water?"}',
};

/** An archive with a day in its history, read once since. */
async function archive(name, more = {}) {
  const dir = path.join(root, name);
  for (const [rel, body] of Object.entries({ ...FILES, ...more })) await put(dir, rel, body);
  await keepDay(dir, YESTERDAY);
  await look(dir);
  return dir;
}
async function put(dir, rel, body) {
  const file = path.join(dir, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body);
}
const keepDay = (dir, now = Date.now()) => captureArchiveSnapshot(dir, { auto: true, now, day: todayIso(new Date(now)) }); // as the app does, once a day
const lose = (dir, rel) => fs.rm(path.join(dir, rel), { recursive: true });
const look = (dir, options) => scanArchive(dir, { retryMs: 0, synced: false, ...options });
const read = (dir, rel) => fs.readFile(path.join(dir, rel), 'utf8').catch(() => null);
const listed = (items) => items.map((i) => `${i.code} ${i.file}`);
const close = async (dir) => { closeNoteIndex(dir); await closeArchiveIndex(dir); };

await check('whatever is gone is named as you know it, and comes back as it was', async () => {
  const dir = await archive('all');
  const lost = ['manuscripts/ms-door/02-two.md', 'manuscripts/ms-door/manuscript.json', 'manuscripts/ms-door/pictures/sea.png', 'memory/notes/deep/idea.md', 'memory/yours/2026-03-04-rain.md', 'notes/w-sea.jsonl', 'state.json', 'summons/s-1.json', 'books/w-sea/meta.json', 'memory/notes/deep/empty.md'];
  for (const rel of lost) await lose(dir, rel);
  const { items } = await runCheck(dir, { retryMs: 0, synced: false });
  assert.deepEqual(items.map((i) => i.file).sort(), lost.filter((rel) => !rel.endsWith('empty.md')).sort());
  assert.ok(items.every((i) => i.code === 'gone' && i.problem === 'It is gone.' && i.fix.kind === 'restore' && i.leave && !i.href));
  const called = Object.fromEntries(items.map((i) => [i.file, i.name]));
  assert.equal(called['books/w-sea/meta.json'], 'The details of The Sea');
  assert.equal(called['summons/s-1.json'], '“What is water?”');
  assert.equal(called['notes/w-sea.jsonl'], 'Marks in The Sea');
  assert.equal(called['manuscripts/ms-door/manuscript.json'], 'The chapters of The Door');
  const { items: shown } = await getCheck(dir);
  const [kept] = await fs.readdir(path.join(dir, 'history', 'days'));
  const at = new Date(JSON.parse(await read(dir, `history/days/${kept}`)).at);
  const clock = [at.getHours(), at.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
  assert.equal(shown.find((i) => i.file === 'state.json').fix.label, `Bring back, yesterday ${clock}`);
  const done = await resolveCheck(dir, { ids: items.map((i) => i.id) });
  assert.deepEqual(done.items, []);
  assert.equal(done.done, '9 files are back.');
  for (const rel of lost.slice(0, 9)) assert.deepEqual(await fs.readFile(path.join(dir, rel)), Buffer.from(FILES[rel]), rel);
  assert.deepEqual((await look(dir)).items, []);
  const undone = await resolveCheck(dir, { undo: done.undo });
  assert.equal(undone.items.length, 9);
  assert.ok(!(await there(path.join(dir, 'state.json'))));
  assert.equal((await fs.readdir(path.join(dir, '.trash'))).length, 9, 'taken back into the trash, not deleted');
  assert.equal((await look(dir)).items.length, 9, 'Undo made the next reading forget them');
  assert.equal((await look(dir, { full: true })).items.length, 9);
  await close(dir);
});

await check('a book whose folder is gone is one line, and is not made into an empty book', async () => {
  const dir = await archive('book');
  await lose(dir, 'books/w-sea');
  const { items } = await look(dir);
  assert.deepEqual(listed(items), ['gone books/w-sea']);
  assert.equal(items[0].name, 'The Sea');
  assert.equal(items[0].fix.kind, 'open');
});

await check('what you moved, renamed or removed in the app is not gone', async () => {
  const dir = await archive('yours', { 'memory/notes/deep/other.md': 'Other words.\n', 'memory/notes/old/a.md': 'Alpha.\n', 'memory/notes/old/b.md': 'Beta.\n' });
  await moveNoteOrFolder(dir, 'deep/idea.md', 'elsewhere/thought.md');
  await atomicWriteFile(path.join(dir, 'memory/notes/elsewhere/thought.md'), '# Thought\n\nA first line of it.\n\nAnother end.\n');
  await trashPath(dir, 'deep/other.md');
  await trashPath(dir, 'old');
  await trashWork(dir, 'w-sea');
  await deleteAnnotation(dir, 'a-001');
  await deleteConversation(dir, 's-1');
  await atomicWriteFile(path.join(dir, 'manuscripts/ms-door/02-two.md'), 'The sea came in, and more was written before it went.\n');
  await moveToTrash(dir, path.join(dir, 'manuscripts/ms-door/02-two.md'));
  await fs.rename(path.join(dir, 'manuscripts/ms-door/01-one.md'), path.join(dir, 'manuscripts/ms-door/01-the-first.md'));
  await atomicWriteFile(path.join(dir, 'manuscripts/ms-door/01-the-first.md'), 'All new.');
  assert.deepEqual(listed((await look(dir)).items), []);
  await close(dir);
});

const DAILY = '---\ntags: daily\nmood: calm\n---\n## Today\n\n- Grateful for:\n';
await check('a new page from the same template, or with one line of it, does not hide that a page is gone', async () => {
  const dir = await archive('template', {
    'memory/notes/daily/2026-12-20.md': DAILY + 'Nothing much.\n- Plan:\n- Read:\n- Seen:\n',
    'memory/notes/daily/2026-12-21.md': DAILY + 'The long letter I wrote to the sea.\n- Plan:\n- Read:\n- Seen:\n',
    'memory/notes/long.md': 'See [[Home]]\n\nOne.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n',
  });
  await lose(dir, 'memory/notes/daily/2026-12-21.md');
  await lose(dir, 'memory/notes/long.md');
  await put(dir, 'memory/notes/daily/2026-12-22.md', DAILY + '- Plan:\n- Read:\n- Seen:\n');
  await put(dir, 'memory/notes/short.md', 'See [[Home]]\n');
  assert.deepEqual(listed((await look(dir)).items).sort(), ['gone memory/notes/daily/2026-12-21.md', 'gone memory/notes/long.md']);
  await put(dir, 'memory/notes/daily/another.md', DAILY + 'The long letter I wrote to the sea.\nAnd a line more.\n- Plan:\n- Read:\n');
  await lose(dir, 'memory/notes/long.md').catch(() => {});
  assert.deepEqual(listed((await look(dir)).items), ['gone memory/notes/long.md'], 'the renamed one is still called gone');
});

await check('a chapter named by its day is gone, though another of that year came since, and is called by its name', async () => {
  const dir = await archive('years', { 'manuscripts/ms-door/2025-03-02-first.md': 'What I saw on the second of March.\n' });
  await lose(dir, 'manuscripts/ms-door/2025-03-02-first.md');
  await put(dir, 'manuscripts/ms-door/2025-03-05-second.md', 'Something else, three days on.\n');
  await look(dir);
  const { items } = await getCheck(dir);
  assert.deepEqual(items.filter((i) => i.file?.includes('2025-')).map((i) => i.file), ['manuscripts/ms-door/2025-03-02-first.md']);
  assert.doesNotMatch(JSON.stringify(items), /Chapter 2025/);
});

await check('nor is one whose name begins with a word or with noughts taken for a chapter by its number', async () => {
  const files = { 'manuscripts/ms-door/1st-march.md': 'What I saw on the first of March.\n', 'manuscripts/ms-door/00-intro.md': 'Before you begin.\n', 'manuscripts/ms-door/02-another.md': 'It has a number that is taken.\n' };
  const dir = await archive('fronts', files);
  for (const rel of Object.keys(files)) await lose(dir, rel);
  await put(dir, 'manuscripts/ms-door/1-start.md', 'Something else.\n');
  await put(dir, 'manuscripts/ms-door/00-outro.md', 'Something else again.\n');
  const { items } = await look(dir);
  const called = Object.fromEntries(items.map((i) => [path.posix.basename(i.file), i.name]));
  assert.deepEqual(Object.keys(called).sort(), ['00-intro.md', '02-another.md', '1st-march.md']);
  assert.doesNotMatch(JSON.stringify(Object.values(called)), /One|Two|Chapter/);
});

await check('something else in the trash, or something from before, does not hide that a file is gone', async () => {
  const dir = await archive('trash', {
    'scholar/projects/rp-one/project.json': '{"id":"rp-one"}', 'scholar/projects/rp-two/project.json': '{"id":"rp-two"}',
    'scholar/projects/rp-three/project.json': '{"id":"rp-three"}', 'memory/notes/templates.md': 'On templates.\n', 'memory/notes/idea.md': 'Another idea.\n',
    'scholar/quotations/q-1.json': '{"id":"q-1"}', 'templates/letter.md': 'Dear reader,\n', 'discoveries/d-7.json': '{"id":"d-7"}',
  });
  const stamp = (at = Date.now() + 1000) => new Date(at).toISOString().replace(/[:.]/g, '-');
  await put(dir, `trash/scholar/projects/${stamp()}-0a1b2c-rp-two/project.json`, '{"id":"rp-two"}');
  await put(dir, `trash/templates/${Date.now() + 1000}-0a1b2c3d-letter.md`, 'x');
  await put(dir, `trash/arrangements/${stamp()}-idea-of-order.json`, '{}');
  await put(dir, `trash/scholar/quotations/${stamp()}-0a1b2c-q-11.json`, '{}');
  await put(dir, `trash/summons/${stamp(YESTERDAY - HOUR)}-s-1.json`, '{}');
  await put(dir, 'trash/discoveries/d-7-2.json', '{}');
  await put(dir, `trash/books/w-sea-too-${Date.now() + 1000}-0a1b/meta.json`, '{}');
  await put(dir, 'trash/notes/manifest.jsonl', JSON.stringify({ id: 'tr-1', originalPath: 'deep/idea.md', trashedAt: new Date(YESTERDAY - HOUR).toISOString() }) + '\n');
  await copyToTrash(dir, path.join(dir, 'manuscripts/ms-door/02-two.md')); // before it is written over, and read once more since
  await new Promise((r) => setTimeout(r, 20)); // the trash knows its moment to the thousandth of a second
  await look(dir);
  const lost = ['scholar/projects/rp-one/project.json', 'memory/notes/templates.md', 'memory/notes/idea.md', 'scholar/quotations/q-1.json', 'summons/s-1.json', 'state.json', 'books/w-sea/meta.json', 'memory/notes/deep/idea.md', 'manuscripts/ms-door/02-two.md'];
  for (const rel of [...lost, 'scholar/projects/rp-two/project.json', 'templates/letter.md', 'discoveries/d-7.json']) await lose(dir, rel);
  assert.deepEqual((await look(dir)).items.map((i) => i.file).sort(), lost.sort());
  assert.equal((await look(dir)).items.length, lost.length, 'one is forgotten at the next reading');
  await put(dir, `trash/scholar/quotations/${stamp()}-0a1b2c-q-1.json`, '{}');
  assert.ok(!(await look(dir)).items.some((i) => i.file.startsWith('scholar/quotations/')), 'thrown away in the app');
});

await check('a copy made before a file was written over does not hide that the file went missing', async () => {
  const two = 'manuscripts/ms-door/02-two.md', idea = 'memory/notes/deep/idea.md', book = 'books/w-sea/meta.json', marks = 'notes/w-sea.jsonl', state = 'state.json';
  const all = [two, idea, book, marks, state].sort();
  const written = async (name) => {
    const dir = await archive(name);
    await saveManuscriptChapter(dir, 'ms-door', 2, { title: 'Two', text: 'The sea came in twice.\n' });
    await saveNote(dir, 'deep/idea.md', '# Idea\n\nAnother line of it.\n');
    await updateAnnotation(dir, 'a-001', { note: 'more salt' });
    for (const rel of [book, state]) { // as a sync does that joins two versions
      await copyToTrash(dir, path.join(dir, rel));
      await atomicWriteFile(path.join(dir, rel), FILES[rel].replace('}', ',"more":1}'));
    }
    const kept = await fs.readdir(path.join(dir, '.trash'));
    assert.deepEqual([kept.length, kept.filter((n) => !/^\d{8}T\d{9}Z-copy[0-9a-f]{8}-/.test(n))], [5, []]);
    return dir;
  };
  // Nothing is known here of what the app wrote, as when it was stopped at once.
  const dir = await written('copies');
  for (const rel of all) await lose(dir, rel);
  assert.deepEqual((await look(dir)).items.map((i) => i.file).sort(), all);
  // Thrown away after that, they are not gone.
  const thrown = await written('thrown');
  await moveToTrash(thrown, path.join(thrown, two));
  await trashPath(thrown, 'deep/idea.md');
  await trashWork(thrown, 'w-sea');
  await deleteAnnotation(thrown, 'a-001');
  await moveToTrash(thrown, path.join(thrown, state));
  assert.deepEqual(listed((await look(thrown)).items), []);
  assert.deepEqual(listed((await runCheck(thrown, { retryMs: 0, synced: false })).items), []);
  await Promise.all([close(dir), close(thrown)]);
});

await check('what was put back, and then went missing, is gone though it lies in the trash', async () => {
  const two = 'manuscripts/ms-door/02-two.md', idea = 'memory/notes/deep/idea.md', book = 'books/w-sea/meta.json', marks = 'notes/w-sea.jsonl';
  const lost = [two, idea, marks, 'state.json', 'summons/s-1.json'].sort();
  const gone = async (dir, files) => {
    for (const rel of files) await lose(dir, rel);
    assert.deepEqual((await runCheck(dir, { retryMs: 0, synced: false })).items.map((i) => i.file).sort(), files);
    await close(dir);
  };
  const [backed, turned, one] = await Promise.all(['put-back', 'put-to-a-day', 'put-one-back'].map((name) => archive(name)));
  await restoreArchiveBackup(backed, (await createArchiveBackup(backed)).buffer);
  await gone(backed, [book, ...lost].sort());
  const [day] = await fs.readdir(path.join(turned, 'history/days'));
  for (const rel of lost) await fs.appendFile(path.join(turned, rel), rel.endsWith('.json') ? ' ' : rel === marks ? '{"id":"a-002"}\n' : 'More of it.\n');
  await put(turned, 'memory/notes/newer.md', 'Newer than that day.\n');
  await restoreArchiveToDay(turned, day.replace(/\.json$/, ''), { keepNewerFiles: false });
  await gone(turned, lost);
  await atomicWriteFile(path.join(one, two), 'All new.\n');
  await moveToTrash(one, path.join(one, two));
  await restorePageVersion(one, { relPath: two, versionId: `snap:${(await fs.readdir(path.join(one, 'history/days')))[0].replace(/\.json$/, '')}` });
  await gone(one, [two]);
});

await check('what was put back is known the next time, though the app was stopped at once', async () => {
  const two = 'manuscripts/ms-door/02-two.md', idea = 'memory/notes/deep/idea.md', found = 'discoveries/d-1.json', rules = 'privacy/exclusions.json';
  const more = { [found]: '{"id":"d-1"}', [rules]: '{"notes":[]}' };
  const [turned, one, backed] = await Promise.all(['at-once-day', 'at-once-page', 'at-once-backup'].map((name) => archive(name, more)));
  const gone = async (dir, files) => {
    lastWritten().clear();
    for (const rel of files) await lose(dir, rel);
    assert.deepEqual((await runCheck(dir, { retryMs: 0, synced: false })).items.map((i) => i.file).sort(), files.sort());
    await close(dir);
  };
  const dayOf = async (dir) => (await fs.readdir(path.join(dir, 'history/days')))[0].replace(/\.json$/, '');
  for (const rel of [two, idea, found, rules]) await fs.appendFile(path.join(turned, rel), rel.endsWith('.json') ? ' ' : 'More of it.\n');
  await restoreArchiveToDay(turned, await dayOf(turned));
  await gone(turned, [two, idea, found, rules]);
  await moveToTrash(one, path.join(one, two));
  await restorePageVersion(one, { relPath: two, versionId: `snap:${await dayOf(one)}` });
  await gone(one, [two]);
  await restoreArchiveBackup(backed, (await createArchiveBackup(backed)).buffer);
  await gone(backed, [two, idea, found, rules]);
});

await check('a file is the same one when its name has other capitals in the record', async () => {
  const dir = await archive('capitals', { 'templates/daily.md': 'Dear day,\n' });
  const at = Date.now() + 2000; // written once more after it was thrown away, both after the last reading
  await put(dir, `trash/templates/${at - 1000}-0a1b2c3d-daily.md`, 'Dear day,\n');
  await lose(dir, 'templates/daily.md');
  assert.deepEqual(listed((await look(dir, { own: { 'templates/Daily.md': [10, at, at] } })).items), ['gone templates/daily.md']);
});

await check('what a restore put away long ago does not hide a later loss', async () => {
  const lost = ['state.json', 'memory/notes/deep/idea.md', 'manuscripts/ms-door/02-two.md'];
  const after = async (dir) => {
    await new Promise((done) => setTimeout(done, 1100)); // those folders are named by the second
    await keepDay(dir, Date.now() + 1000);
    await look(dir, { full: true });
    for (const rel of lost) await lose(dir, rel);
    assert.deepEqual((await look(dir)).items.map((i) => i.file).sort(), [...lost].sort());
    await close(dir);
  };
  const [backed, turned] = await Promise.all([archive('backed'), archive('turned')]);
  await Promise.all([(async () => {
    await restoreArchiveBackup(backed, (await createArchiveBackup(backed)).buffer);
    await after(backed);
  })(), (async () => {
    const [day] = await fs.readdir(path.join(turned, 'history/days'));
    for (const rel of lost) await fs.appendFile(path.join(turned, rel), rel.endsWith('.json') ? ' ' : 'More of it.\n');
    await restoreArchiveToDay(turned, day.replace(/\.json$/, ''));
    await after(turned);
  })()]);
});

await check('a page made anew from a template does not hide the pages that were made from it', async () => {
  const lines = ['- Grateful for:', '- Plan for today:', '- What I read:', '- What I saw:'];
  const days = Object.fromEntries(['19', '20', '21'].map((d) => [`memory/notes/daily/2026-12-${d}.md`, `---\ntags: daily\n---\n${lines.join('\n')}\nWritten on the ${d}th.\n`]));
  const dir = await archive('templates', { ...days, 'templates/daily.md': `---\ntags: daily\n---\n${lines.join('\n')}\n` });
  await lose(dir, 'memory/notes/daily');
  await put(dir, 'memory/notes/daily/2026-12-22.md', `---\ntags: daily\n---\n${lines.join('\n')}\n`);
  assert.equal((await look(dir)).items.length, 3, 'an untouched one');
  await put(dir, 'memory/notes/daily/2026-12-22.md', `${lines.join('\n')}\nWritten today.\n`);
  assert.equal((await look(dir)).items.length, 3, 'one with words of its own');
  const alone = await archive('diary', { 'memory/notes/daily/2026-12-21.md': days['memory/notes/daily/2026-12-21.md'] });
  await lose(alone, 'memory/notes/daily/2026-12-21.md');
  await put(alone, 'memory/notes/daily/2026-12-22.md', lines.join('\n'));
  assert.equal((await look(alone)).items.length, 1, 'the only page, and no template to compare with');
});

await check('a page renamed and added to is not gone, though a copy of the old one stands beside it', async () => {
  const words = 'Buy seeds.\n\nDig the bed.\n';
  const dir = await archive('copied', { 'memory/notes/plan.md': words, 'memory/notes/plan for May.md': words });
  await fs.rename(path.join(dir, 'memory/notes/plan.md'), path.join(dir, 'memory/notes/trip.md'));
  await fs.appendFile(path.join(dir, 'memory/notes/trip.md'), '\nWater it.\n');
  assert.deepEqual(listed((await look(dir)).items), []);
});

await check('on a synced folder, what was thrown away on another computer is not gone, though it is heard of late', async () => {
  const long = Array.from({ length: 300 }, (_, i) => `Line ${i} of it.`).join('\n'); // a short one has no blocks on Windows, as if it were in the cloud
  const dir = await archive('late', { 'memory/notes/deep/idea.md': long, 'memory/notes/deep/other.md': long + '\nAnd more.' });
  const file = path.join(dir, 'memory/notes/deep/idea.md');
  const thrown = Date.now() - 60 * 1000;
  await look(dir, { synced: true }); // still here, though it was thrown away there a minute ago
  await fs.mkdir(path.join(dir, `trash/notes/tr-${thrown}-0a1b2c3d`), { recursive: true });
  await fs.copyFile(file, path.join(dir, `trash/notes/tr-${thrown}-0a1b2c3d/idea.md`));
  await fs.rm(file);
  await put(dir, 'trash/notes/manifest.jsonl', JSON.stringify({ id: `tr-${thrown}-0a1b2c3d`, originalPath: 'deep/idea.md', trashedAt: new Date(thrown).toISOString() }) + '\n');
  await lose(dir, 'memory/notes/deep/other.md');
  assert.deepEqual((await look(dir, { synced: true, now: Date.now() + 1 })).items, []);
  assert.deepEqual(listed((await look(dir, { synced: true, now: Date.now() + 11 * 60 * 1000 })).items), ['gone memory/notes/deep/other.md']);
});

await check('what another program moved or renamed is not gone', async () => {
  const dir = await archive('outside');
  await fs.rename(path.join(dir, 'memory/notes/deep'), path.join(dir, 'memory/notes/Deeper'));
  await fs.rename(path.join(dir, 'memory/yours/2026-03-04-rain.md'), path.join(dir, 'memory/yours/2026-03-05-weather.md'));
  await put(dir, 'memory/yours/2026-03-05-weather.md', '---\nid: h-rain\n---\nEvery word is another.\n');
  assert.deepEqual(listed((await look(dir)).items), []);
});

await check('a page moved and then changed so that nothing is left of it is known by the days between', async () => {
  const dir = await archive('between');
  await fs.rename(path.join(dir, 'memory/notes/deep/idea.md'), path.join(dir, 'memory/notes/deep/moved.md'));
  await keepDay(dir, YESTERDAY + 24 * HOUR);
  await put(dir, 'memory/notes/deep/moved.md', 'Quite other words.');
  assert.deepEqual(listed((await look(dir)).items), []);
});

await check('a second page with the same words does not hide that one is gone, nor does an older copy in the trash', async () => {
  const dir = await archive('twins', { 'memory/notes/twin.md': FILES['memory/notes/deep/idea.md'] });
  await lose(dir, 'memory/notes/deep/idea.md');
  assert.deepEqual(listed((await look(dir)).items), ['gone memory/notes/deep/idea.md']);
  const old = path.join(root, 'older');
  await put(old, 'state.json', '{"theme":"proof"}');
  await copyToTrash(old, path.join(old, 'state.json'));
  await put(old, 'state.json', '{"theme":"mordant"}');
  await keepDay(old, Date.now() + HOUR);
  await lose(old, 'state.json');
  assert.deepEqual(listed((await look(old)).items), ['gone state.json']);
});

await check('a loss is noticed though a day without it has been kept since, and stays listed', async () => {
  const dir = await archive('later');
  await lose(dir, 'summons/s-1.json');
  await keepDay(dir);
  assert.deepEqual(listed((await look(dir)).items), ['gone summons/s-1.json']);
  const [item] = (await look(dir, { now: Date.now() + 9 * 24 * HOUR })).items;
  assert.equal(item?.file, 'summons/s-1.json');
  assert.equal(item.fix.kind, 'restore');
});

await check('a note that comes back has its earlier days still when you name it anew, also beside a second one with its words', async () => {
  const dir = await archive('named');
  await lose(dir, 'memory/notes/deep/idea.md');
  const { items } = await runCheck(dir, { retryMs: 0, synced: false });
  assert.deepEqual(listed(items), ['gone memory/notes/deep/idea.md']);
  await put(dir, 'memory/notes/second.md', FILES['memory/notes/deep/idea.md']);
  await keepDay(dir);
  await resolveCheck(dir, { ids: items.map((i) => i.id) });
  await put(dir, 'memory/notes/deep/idea.md', 'Written anew.\n');
  await moveNoteOrFolder(dir, 'deep/idea.md', 'deep/plan.md');
  assert.equal((await listPageHistory(dir, { relPath: 'memory/notes/deep/plan.md' })).versions.length, 1);
  await close(dir);
});

await check('what you leave as it is is not spoken of again, until it is lost once more', async () => {
  const dir = await archive('left');
  await lose(dir, 'memory/notes/deep/idea.md');
  const [item] = (await runCheck(dir, { retryMs: 0, synced: false })).items;
  const left = await resolveCheck(dir, { id: item.id, leave: true });
  assert.equal(left.done, 'Left as it is.');
  assert.deepEqual(left.items, []);
  assert.deepEqual((await look(dir)).items, []);
  assert.deepEqual((await look(dir, { full: true })).items, []);
  assert.equal((await resolveCheck(dir, { undo: left.undo })).items.length, 1);
  assert.equal((await look(dir)).items.length, 1, 'Undo did not last');
  await resolveCheck(dir, { id: item.id, leave: true });
  await put(dir, 'memory/notes/deep/idea.md', FILES['memory/notes/deep/idea.md']);
  assert.deepEqual((await look(dir)).items, []);
  await lose(dir, 'memory/notes/deep/idea.md');
  await keepDay(dir);
  assert.deepEqual(listed((await look(dir)).items), ['gone memory/notes/deep/idea.md']);
  assert.equal(await resolveCheck(dir, { id: 'chk-none', leave: true }).catch((e) => e.statusCode), 404);
});

await check('bringing back writes over nothing', async () => {
  const dir = await archive('over');
  await lose(dir, 'state.json');
  const [item] = (await runCheck(dir, { retryMs: 0, synced: false })).items;
  await put(dir, 'state.json', '{"theme":"proof"}');
  assert.equal((await resolveCheck(dir, { id: item.id }).catch((e) => e)).statusCode, 409);
  assert.deepEqual((await getCheck(dir)).items, [], 'shown though it is there again');
  assert.equal(await read(dir, 'state.json'), '{"theme":"proof"}');
  await close(dir);
});

await check('a page you had forgotten is not spoken of', async () => {
  const dir = await archive('forgotten');
  await lose(dir, 'memory/notes/deep/idea.md');
  assert.equal((await look(dir)).items.length, 1);
  await forgetHistoryPaths(dir, { relPath: 'memory/notes/deep/idea.md' });
  assert.deepEqual((await look(dir)).items, []);
  assert.ok(!('memory/notes/deep/idea.md' in (await readState(dir)).gone), 'its name is kept');
});

await check('a note that comes back to a folder that was private then stays private', async () => {
  const dir = await archive('private', { 'memory/notes/closed/secret.md': 'What nobody is to read.\n', 'memory/notes/closed/other.md': 'More of it, on another line.\n' });
  await setEntityAgentAccess(dir, [{ ref: 'note-folder:closed', kind: 'note-folder', label: 'closed', allowAgents: false }]);
  await keepDay(dir, YESTERDAY + HOUR);
  await moveNoteOrFolder(dir, 'closed', 'shut');
  await lose(dir, 'memory/notes/shut/secret.md');
  await keepDay(dir);
  const allowed = async (rel) => evaluateAgentAccess(await readPrivacyDoc(dir), rel).allowed;
  assert.equal(await allowed('closed/secret.md'), true, 'the rule should have moved with the folder');
  const [item, ...rest] = (await runCheck(dir, { retryMs: 0, synced: false })).items;
  assert.deepEqual(rest, []);
  assert.match(item.file, /secret\.md$/);
  const done = await resolveCheck(dir, { id: item.id });
  assert.equal(await read(dir, item.file), 'What nobody is to read.\n');
  assert.equal(await allowed(item.file.slice('memory/notes/'.length)), false, 'an agent could read it');
  await resolveCheck(dir, { undo: done.undo });
  assert.equal(await allowed('closed/secret.md'), true, 'the rule stays behind');
  await close(dir);
});

await check('on a synced folder nothing is called gone that may still be on its way', async () => {
  const dir = await archive('synced');
  await lose(dir, 'state.json');
  const now = Date.now();
  const first = await look(dir, { synced: true, now });
  assert.deepEqual(first.items, []);
  assert.ok(first.again > 0, 'it is not looked at again');
  assert.deepEqual(listed((await look(dir, { synced: true, now: now + 11 * 60 * 1000 })).items), ['gone state.json']);
  const other = await archive('synced-other');
  const days = path.join(other, 'history/days');
  const [name] = await fs.readdir(days);
  const day = JSON.parse(await fs.readFile(path.join(days, name), 'utf8'));
  day.files.push({ ...day.files.at(-1), path: 'memory/notes/from-there.md' });
  await fs.writeFile(path.join(days, '2099-01-01-other.json'), JSON.stringify({ ...day, id: '2099-01-01-other', at: '2099-01-01T00:00:00.000Z', machineTag: 'other' }));
  assert.deepEqual((await look(other, { synced: true, now: now + 1 })).items, []);
  assert.deepEqual((await look(other, { synced: true, now: now + 60 * 60 * 1000 })).items, [], 'another computer’s page');
});

await check('a folder that is a link to somewhere else is not taken for a loss', async () => {
  const dir = await archive('linked');
  const away = path.join(root, 'linked-away');
  await fs.rename(path.join(dir, 'memory/notes'), away);
  await fs.symlink(away, path.join(dir, 'memory/notes'), 'junction');
  assert.deepEqual((await look(dir)).items, []);
  await fs.rename(away, away + '-unplugged');
  assert.deepEqual((await look(dir)).items, [], 'the disk is only away');
});

await check('nothing is called gone while the archive is being put back to an earlier day', async () => {
  const dir = await archive('restoring');
  await lose(dir, 'state.json');
  await put(dir, '.trash/.history-restore-in-progress-0123456789ab.json', '{}');
  assert.deepEqual((await look(dir)).items, []);
  await lose(dir, '.trash/.history-restore-in-progress-0123456789ab.json');
  assert.deepEqual(listed((await look(dir)).items), ['gone state.json']);
});

await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
