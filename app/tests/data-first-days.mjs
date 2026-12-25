#!/usr/bin/env node
// The day something came into the archive, when nothing in it says so: the graph still knows it after old daily copies have
// been thinned out, after the thing got another place or another name, and where it cannot be told it has no day.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { getGraphTimeline } from '../server/graph-days.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths } from '../server/history/engine.mjs';
import { closeAllArchiveIndexes, closeArchiveIndex } from '../server/index-db.mjs';
import { getDraft, saveDraft } from '../server/manuscripts/draft.mjs';
import { formatChapterId } from '../server/manuscripts/paths.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';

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

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-first-days-'));
const abs = (dir, rel) => path.join(dir, ...rel.split('/'));
const put = (dir, rel, data) => (typeof data === 'string' ? atomicWriteFile(abs(dir, rel), data) : atomicWriteJson(abs(dir, rel), data));
const move = async (dir, from, to) => {
  await fs.mkdir(path.dirname(abs(dir, to)), { recursive: true });
  await fs.rename(abs(dir, from), abs(dir, to));
};
const dayOf = (n) => new Date(Date.parse('2025-03-01T10:00:00Z') + (n - 1) * 86400000).toISOString().slice(0, 10);
const FEW = { keepDaily: 2, keepWeekly: 1, keepMonthly: 1 };
const copiesDir = (dir) => abs(dir, 'history/days');
const copies = async (dir) => (await fs.readdir(copiesDir(dir))).sort();

const copy = (dir, n, { tag = 'one', keep = FEW } = {}) =>
  captureArchiveSnapshot(dir, { day: dayOf(n), now: Date.parse(`${dayOf(n)}T10:00:00Z`), auto: true, machineTag: tag, pruneOpts: keep });
/** One copy a day; \`changes\`: { day: what happens before its copy }. */
async function live(dir, from, to, changes = {}, how = {}) {
  for (let n = from; n <= to; n++) {
    await changes[n]?.();
    await copy(dir, n, how);
  }
}
async function archive(name) {
  const dir = path.join(tmpRoot, name);
  await ensureArchiveLayout(dir);
  await put(dir, 'memory/notes/Old.md', 'There before the copies began.\n');
  return dir;
}
async function days(dir) {
  closeArchiveIndex(dir);
  const { nodes } = await getGraphTimeline(dir);
  return Object.fromEntries(nodes.map((n) => [n.id, n.day]));
}
const only = (all, ...ids) => Object.fromEntries(ids.map((id) => [id, all[id]]));
/** As a version of the app made them that wrote no first days yet. */
async function asBefore(dir) {
  for (const name of await copies(dir)) {
    const rec = JSON.parse(await fs.readFile(path.join(copiesDir(dir), name), 'utf8'));
    for (const f of rec.files) delete f.since;
    await atomicWriteJson(path.join(copiesDir(dir), name), rec);
  }
}

try {
  await check('a note keeps its day when the copies from around that day are thinned out', async () => {
    const dir = await archive('thinned');
    await live(dir, 1, 40, {
      3: () => put(dir, 'memory/notes/Third.md', 'On the third day.\n'),
      20: () => put(dir, 'memory/notes/Twentieth.md', 'On the twentieth.\n'),
      39: () => put(dir, 'memory/notes/Late.md', 'The day before the last.\n'),
    });
    const left = await copies(dir);
    assert.ok(left.length <= 4 && !left.some((name) => name.startsWith(dayOf(3)) || name.startsWith(dayOf(1))), `Thinned: ${left}`);
    assert.deepEqual(only(await days(dir), 'note:Old.md', 'note:Third.md', 'note:Twentieth.md', 'note:Late.md'), {
      'note:Old.md': null, 'note:Third.md': dayOf(3), 'note:Twentieth.md': dayOf(20), 'note:Late.md': dayOf(39),
    });
  });

  await check('copies made before the app noted first days give theirs to the next one', async () => {
    const dir = await archive('before');
    await live(dir, 1, 10, { 4: () => put(dir, 'memory/notes/Fourth.md', 'On the fourth day.\n') }, { keep: {} });
    await asBefore(dir);
    assert.equal((await days(dir))['note:Fourth.md'], dayOf(4), 'read from the old copies');
    await live(dir, 11, 30);
    assert.ok(!(await copies(dir)).some((name) => name < dayOf(5)), 'the old ones are gone');
    assert.deepEqual(only(await days(dir), 'note:Old.md', 'note:Fourth.md'), { 'note:Old.md': null, 'note:Fourth.md': dayOf(4) });
  });

  await check('a note keeps its day when it is moved, when it gets another name, and before the next copy is made', async () => {
    const dir = await archive('moved');
    await live(dir, 1, 8, {
      3: async () => {
        await put(dir, 'memory/notes/Plan.md', 'A plan.\n');
        await put(dir, 'memory/notes/Walk.md', 'A walk.\n');
        await put(dir, 'memory/notes/Last.md', 'The last one.\n');
      },
      5: () => move(dir, 'memory/notes/Plan.md', 'memory/notes/Done/Plan.md'),
      6: () => move(dir, 'memory/notes/Walk.md', 'memory/notes/A long walk.md'),
    });
    await move(dir, 'memory/notes/Last.md', 'memory/notes/At last.md');
    const ids = ['note:Done/Plan.md', 'note:A long walk.md', 'note:At last.md'];
    assert.deepEqual(only(await days(dir), ...ids), Object.fromEntries(ids.map((id) => [id, dayOf(3)])));
    await live(dir, 9, 30);
    assert.deepEqual(only(await days(dir), ...ids), Object.fromEntries(ids.map((id) => [id, dayOf(3)])), 'and weeks later');
  });

  await check('what cannot be told from a new note has no day, and a new one beside it has its own', async () => {
    const dir = await archive('unsure');
    await live(dir, 1, 6, {
      2: async () => {
        await put(dir, 'memory/notes/Plan.md', 'A plan.\n');
        for (const x of ['a', 'b']) await put(dir, `memory/notes/${x}.md`, 'The same.\n');
      },
      5: async () => {
        await move(dir, 'memory/notes/Plan.md', 'memory/notes/Done/Plan.md');
        await put(dir, 'memory/notes/Done/Plan.md', 'A plan, and more of it.\n');
        for (const x of ['a', 'b']) await move(dir, `memory/notes/${x}.md`, `memory/notes/Done/${x} again.md`);
        await put(dir, 'memory/notes/New.md', 'New.\n');
      },
    });
    assert.deepEqual(only(await days(dir), 'note:Done/Plan.md', 'note:Done/a again.md', 'note:Done/b again.md', 'note:New.md'), {
      'note:Done/Plan.md': null, 'note:Done/a again.md': null, 'note:Done/b again.md': null, 'note:New.md': dayOf(5),
    });
  });

  await check('a chapter from a file without a number keeps its day when the app gives it one', async () => {
    const dir = await archive('opening');
    const id = 'ms-coast';
    await put(dir, `manuscripts/${id}/manuscript.json`, { id, title: 'Coast', chapters: [] });
    await live(dir, 1, 30, {
      3: () => put(dir, `manuscripts/${id}/opening.md`, 'It began.\n'),
      6: async () => {
        const { manuscript, texts } = await getDraft(dir, id);
        const [c] = manuscript.chapters;
        const key = Object.keys(texts)[0];
        await saveDraft(dir, id, { base: { [key]: texts[key].rev }, order: [{ n: c.n, title: 'Opening' }], texts: { [key]: 'It began, and went on.\n' } });
        assert.ok(!(await fs.readdir(abs(dir, `manuscripts/${id}`))).includes('opening.md'), 'it has a number now');
      },
    });
    const chapter = Object.entries(await days(dir)).filter(([x]) => x.startsWith(formatChapterId(id, 1)));
    assert.deepEqual(chapter.map(([, day]) => day), [dayOf(3)]);
  });

  await check('chapters from Obsidian keep their days when a new one moves their numbers', async () => {
    const dir = await archive('renumbered');
    const id = 'ms-novel';
    const write = async (names) => {
      for (const old of (await fs.readdir(abs(dir, `manuscripts/${id}`)).catch(() => [])).filter((x) => x.endsWith('.md'))) await fs.unlink(abs(dir, `manuscripts/${id}/${old}`));
      const chapters = names.map((name, i) => ({ id: `${id}-${name}`, n: i + 1, file: `0${i + 1}-${name}.md`, title: name }));
      for (const c of chapters) await put(dir, `manuscripts/${id}/${c.file}`, `The words of ${c.title}.\n`);
      await put(dir, `manuscripts/${id}/manuscript.json`, { id, title: 'Novel', chapters });
    };
    await put(dir, 'imports/obsidian.json', { version: 1, vaults: { v: { vaultPath: '', files: {}, manuscriptsByFolder: { Novel: id } } } });
    await live(dir, 1, 40, { 3: () => write(['one', 'last']), 12: () => write(['one', 'middle', 'last']) });
    assert.deepEqual(only(await days(dir), `${id}-one`, `${id}-middle`, `${id}-last`), { [`${id}-one`]: dayOf(3), [`${id}-middle`]: dayOf(12), [`${id}-last`]: dayOf(3) });
  });

  await check('after a copy that cannot be read, what is new has no day, and what was known keeps its own', async () => {
    const dir = await archive('gap');
    await live(dir, 1, 5, { 2: () => put(dir, 'memory/notes/Second.md', 'On the second day.\n') });
    await fs.writeFile(path.join(copiesDir(dir), `${dayOf(5)}-one.json`), '{"id": "2025-03-0');
    await live(dir, 6, 8, { 6: () => put(dir, 'memory/notes/Perhaps.md', 'Perhaps on the fifth.\n'), 7: () => put(dir, 'memory/notes/Seventh.md', 'On the seventh.\n') });
    assert.deepEqual(only(await days(dir), 'note:Second.md', 'note:Perhaps.md', 'note:Seventh.md'), {
      'note:Second.md': dayOf(2), 'note:Perhaps.md': null, 'note:Seventh.md': dayOf(7),
    });
  });

  await check('two computers: the earliest day counts, also when the copies of the other one arrive late', async () => {
    const dir = await archive('two');
    await live(dir, 1, 6, { 3: () => put(dir, 'memory/notes/Third.md', 'On the third day.\n') }, { keep: {} });
    const aside = path.join(tmpRoot, 'aside');
    await fs.rename(copiesDir(dir), aside);
    await fs.rm(abs(dir, 'memory/notes/Third.md'));
    await copy(dir, 8, { tag: 'two', keep: {} });
    await put(dir, 'memory/notes/Third.md', 'On the third day.\n');
    await copy(dir, 9, { tag: 'two', keep: {} });
    assert.equal((await days(dir))['note:Third.md'], dayOf(9), 'as far as this computer knows');
    for (const name of await fs.readdir(aside)) await fs.rename(path.join(aside, name), path.join(copiesDir(dir), name));
    assert.equal((await days(dir))['note:Third.md'], dayOf(3));
    await live(dir, 10, 30, {}, { tag: 'two' });
    assert.deepEqual(only(await days(dir), 'note:Old.md', 'note:Third.md'), { 'note:Old.md': null, 'note:Third.md': dayOf(3) });
  });

  await check('a copy you made yourself earlier on a day comes before the copy of that day', async () => {
    const dir = await archive('same-day');
    const id = 'ms-novel';
    await put(dir, 'imports/obsidian.json', { version: 1, vaults: { v: { vaultPath: '', files: {}, manuscriptsByFolder: { Novel: id } } } });
    await live(dir, 1, 4, {
      3: async () => {
        await put(dir, 'memory/notes/Plan.md', 'A plan.\n');
        await put(dir, `manuscripts/${id}/01-one.md`, 'One.\n');
      },
    });
    await captureArchiveSnapshot(dir, { name: 'Before the walk', now: Date.parse(`${dayOf(5)}T08:00:00Z`), machineTag: 'one' });
    await put(dir, 'memory/notes/Plan.md', 'A plan, and more of it.\n');
    await put(dir, 'memory/notes/Fresh.md', 'Fresh at nine.\n');
    await put(dir, `manuscripts/${id}/02-two.md`, 'Two.\n');
    await copy(dir, 5);
    assert.ok((await copies(dir)).filter((name) => name.startsWith(dayOf(5))).length === 2, 'both are there');
    await move(dir, 'memory/notes/Plan.md', 'memory/notes/Big plan.md');
    await move(dir, 'memory/notes/Fresh.md', 'memory/notes/Nine.md');
    const want = { 'note:Big plan.md': dayOf(3), 'note:Nine.md': dayOf(5), [formatChapterId(id, 2)]: dayOf(5) };
    assert.deepEqual(only(await days(dir), ...Object.keys(want)), want);
    await copy(dir, 6);
    assert.deepEqual(only(await days(dir), ...Object.keys(want)), want, 'and after the next copy');
  });

  await check('and where the clock is not that of Greenwich: evening in the west, night in the east', async () => {
    const id = 'ms-novel';
    // [the copy you made yourself, the copy of the day], in the order in which they were made
    for (const [where, first, then, own] of [
      ['west', { now: '2025-03-06T01:00:00Z', name: 'Before the walk' }, { now: '2025-03-06T02:00:00Z', day: dayOf(5), auto: true }, dayOf(5)],
      ['east', { now: '2025-03-04T16:00:00Z', day: dayOf(5), auto: true }, { now: '2025-03-04T17:00:00Z', name: 'At two' }, dayOf(5)],
      ['east by day', { now: '2025-03-04T16:00:00Z', day: dayOf(5), auto: true }, { now: '2025-03-05T01:00:00Z', name: 'At ten' }, dayOf(5)],
    ]) {
      const dir = await archive(where);
      const take = ({ now, ...how }) => captureArchiveSnapshot(dir, { ...how, now: Date.parse(now), machineTag: 'one', prune: false });
      await put(dir, 'imports/obsidian.json', { version: 1, vaults: { v: { vaultPath: '', files: {}, manuscriptsByFolder: { Novel: id } } } });
      await live(dir, 1, 4, {
        3: async () => {
          await put(dir, 'memory/notes/Plan.md', 'A plan.\n');
          await put(dir, `manuscripts/${id}/01-one.md`, 'One.\n');
        },
      }, { keep: {} });
      await put(dir, 'memory/notes/Before.md', 'There before the first of the two.\n');
      await take(first);
      await put(dir, 'memory/notes/Plan.md', 'A plan, and more of it.\n');
      await put(dir, 'memory/notes/Fresh.md', 'Fresh.\n');
      await put(dir, `manuscripts/${id}/02-two.md`, 'Two.\n');
      await take(then);
      await move(dir, 'memory/notes/Plan.md', 'memory/notes/Big plan.md');
      await move(dir, 'memory/notes/Fresh.md', 'memory/notes/Late.md');
      const want = { 'note:Before.md': dayOf(5), 'note:Big plan.md': dayOf(3), 'note:Late.md': own, [formatChapterId(id, 2)]: own };
      assert.deepEqual(only(await days(dir), ...Object.keys(want)), want, where);
      await copy(dir, 6, { keep: {} });
      assert.deepEqual(only(await days(dir), ...Object.keys(want)), want, `${where}, and after the next copy`);
    }
  });

  await check('two computers: chapters from Obsidian have the earliest day too', async () => {
    const dir = await archive('two-novels');
    const id = 'ms-novel', rel = `manuscripts/${id}/01-one.md`;
    await put(dir, 'imports/obsidian.json', { version: 1, vaults: { v: { vaultPath: '', files: {}, manuscriptsByFolder: { Novel: id } } } });
    await live(dir, 1, 6, { 3: () => put(dir, rel, 'One.\n') }, { keep: {} });
    const aside = path.join(tmpRoot, 'aside-novels');
    await fs.rename(copiesDir(dir), aside);
    await fs.rm(abs(dir, rel));
    await copy(dir, 8, { tag: 'two', keep: {} });
    await put(dir, rel, 'One.\n');
    await copy(dir, 9, { tag: 'two', keep: {} });
    for (const name of await fs.readdir(aside)) await fs.rename(path.join(aside, name), path.join(copiesDir(dir), name));
    assert.equal((await days(dir))[formatChapterId(id, 1)], dayOf(3));
    await live(dir, 10, 30, {}, { tag: 'two' });
    assert.equal((await days(dir))[formatChapterId(id, 1)], dayOf(3), 'and weeks later');
  });

  await check('two computers and a novel of several chapters: what came late is as old as the other one says, or has no day', async () => {
    const id = 'ms-novel', at = (file) => `manuscripts/${id}/${file}`;
    const merged = async (name, back, words, until = 9) => {
      const dir = await archive(name);
      await put(dir, 'imports/obsidian.json', { version: 1, vaults: { v: { vaultPath: '', files: {}, manuscriptsByFolder: { Novel: id } } } });
      await put(dir, at('01-one.md'), 'One.\n');
      await live(dir, 1, 6, { 3: () => put(dir, at('02-two.md'), 'Two.\n') }, { keep: {} });
      const aside = path.join(tmpRoot, `aside-${name}`);
      await fs.rename(copiesDir(dir), aside);
      await fs.rm(abs(dir, at('02-two.md')));
      await copy(dir, 8, { tag: 'two', keep: {} });
      await put(dir, at(back), words);
      await live(dir, 9, until, {}, { tag: 'two', keep: {} });
      assert.equal((await days(dir))[formatChapterId(id, Number(back.slice(0, 2)))], dayOf(9), 'as far as this computer knows');
      for (const x of await fs.readdir(aside)) await fs.rename(path.join(aside, x), path.join(copiesDir(dir), x));
      const seen = [(await days(dir))[formatChapterId(id, Number(back.slice(0, 2)))]];
      await live(dir, until + 1, 30, {}, { tag: 'two' });
      return [...seen, (await days(dir))[formatChapterId(id, Number(back.slice(0, 2)))]];
    };
    assert.deepEqual(await merged('late', '02-two.md', 'Two.\n'), [dayOf(3), dayOf(3)]);
    assert.deepEqual(await merged('late-again', '02-two.md', 'Two.\n', 11), [dayOf(3), dayOf(3)], 'after more copies');
    assert.deepEqual(await merged('late-written', '02-two.md', 'Two, and more of it.\n'), [null, null], 'written in, or another one of that name');
    assert.deepEqual(await merged('late-written-again', '02-two.md', 'Two, and more of it.\n', 11), [null, null], 'after more copies');
    assert.deepEqual(await merged('late-named', '02-second.md', 'Two.\n'), [null, null], 'the words of one that is gone, under its number');
    assert.deepEqual(await merged('late-other', '03-three.md', 'Three.\n'), [dayOf(9), dayOf(9)], 'one that the other computer never had');
  });

  await check('a chapter that stood in the first copy of one computer has no day, whatever the other one made of it that day', async () => {
    const dir = await archive('same-first-day');
    const id = 'ms-novel', rel = `manuscripts/${id}/01-one.md`;
    await put(dir, 'imports/obsidian.json', { version: 1, vaults: { v: { vaultPath: '', files: {}, manuscriptsByFolder: { Novel: id } } } });
    const both = async () => { await put(dir, rel, 'One.\n'); await put(dir, 'memory/notes/Ref.md', 'Ref.\n'); };
    await both();
    await captureArchiveSnapshot(dir, { day: dayOf(3), now: Date.parse(`${dayOf(3)}T08:00:00Z`), auto: true, machineTag: 'one', prune: false });
    const [first] = await copies(dir);
    await fs.rename(path.join(copiesDir(dir), first), path.join(tmpRoot, first));
    for (const x of [rel, 'memory/notes/Ref.md']) await fs.rm(abs(dir, x));
    await copy(dir, 2, { tag: 'two', keep: {} });
    await both();
    await copy(dir, 3, { tag: 'two', keep: {} });
    await fs.rename(path.join(tmpRoot, first), path.join(copiesDir(dir), first));
    assert.deepEqual(only(await days(dir), 'note:Ref.md', formatChapterId(id, 1)), { 'note:Ref.md': null, [formatChapterId(id, 1)]: null });
  });

  await check('the second file that begins with a nought or a year does not get the day of the first', async () => {
    for (const [one, two] of [['0-prologue.md', '0-epilogue.md'], ['2025-03-02-first.md', '2025-03-05-second.md']]) {
      const dir = await archive(`twice-${one}`);
      const id = 'ms-coast';
      await put(dir, `manuscripts/${id}/manuscript.json`, { id, title: 'Coast', chapters: [], nextN: 1 });
      const save = async () => {
        const { manuscript, texts } = await getDraft(dir, id);
        const last = manuscript.chapters.at(-1), key = String(last.n).padStart(2, '0');
        await saveDraft(dir, id, { base: { [key]: texts[key].rev }, order: manuscript.chapters.map((c) => ({ n: c.n, title: c.title })), texts: { [key]: 'And it went on.\n' } });
      };
      await live(dir, 1, 8, { 2: () => put(dir, `manuscripts/${id}/${one}`, 'First.\n'), 3: save, 5: () => put(dir, `manuscripts/${id}/${two}`, 'Second.\n'), 6: save });
      const chapters = Object.entries(await days(dir)).filter(([x]) => x.startsWith(`${id}/`)).sort();
      assert.deepEqual(chapters.map(([, day]) => day), [dayOf(2), dayOf(5)], one);
    }
  });

  await check('a chapter file that begins with a year, a date, a nought or a number that is taken keeps its day too', async () => {
    for (const name of ['1984.md', '2025-03-03-opening.md', '0-prologue.md', '1. Opening.md']) {
      const dir = await archive(`named-${name}`);
      const id = 'ms-coast';
      await put(dir, `manuscripts/${id}/01-first.md`, 'First.\n');
      await put(dir, `manuscripts/${id}/manuscript.json`, { id, title: 'Coast', chapters: [{ n: 1, title: 'First', file: '01-first.md' }], nextN: 2 });
      await live(dir, 1, 8, {
        3: () => put(dir, `manuscripts/${id}/${name}`, 'It began.\n'),
        6: async () => {
          const { manuscript, texts } = await getDraft(dir, id);
          assert.deepEqual(manuscript.chapters.map((c) => c.n), [1, 2]);
          await saveDraft(dir, id, { base: { '02': texts['02'].rev }, order: manuscript.chapters.map((c) => ({ n: c.n, title: c.title })), texts: { '02': 'It began, and went on.\n' } });
          assert.ok(!(await fs.readdir(abs(dir, `manuscripts/${id}`))).includes(name), 'it has a number now');
        },
      });
      assert.equal((await days(dir))[formatChapterId(id, 2)], dayOf(3), name);
    }
  });

  await check('a linked text file that is moved and written in between two copies has no day', async () => {
    const dir = await archive('txt');
    await live(dir, 1, 5, {
      2: () => put(dir, 'memory/notes/Plan.txt', 'A plan.\n'),
      5: async () => {
        await move(dir, 'memory/notes/Plan.txt', 'memory/notes/Done/Plan.txt');
        await put(dir, 'memory/notes/Done/Plan.txt', 'A plan, and more of it.\n');
      },
    });
    assert.deepEqual(only(await days(dir), 'note:Done/Plan.txt'), { 'note:Done/Plan.txt': null });
  });

  await check('a note whose name changes only in capitals keeps its day', async () => {
    const dir = await archive('capitals');
    await live(dir, 1, 4, { 3: async () => { for (const x of ['plan', 'walk']) await put(dir, `memory/notes/${x}.md`, `A ${x}.\n`); } });
    await move(dir, 'memory/notes/plan.md', 'memory/notes/Plan.md');
    assert.equal((await days(dir))['note:Plan.md'], dayOf(3), 'before the next copy');
    await move(dir, 'memory/notes/walk.md', 'memory/notes/Walk.md');
    await put(dir, 'memory/notes/Walk.md', 'A walk, and more of it.\n');
    await copy(dir, 5);
    assert.deepEqual(only(await days(dir), 'note:Plan.md', 'note:Walk.md'), { 'note:Plan.md': dayOf(3), 'note:Walk.md': null });
  });

  await check('a file of another kind among the copies is no copy', async () => {
    const dir = await archive('stray');
    await copy(dir, 1);
    await fs.writeFile(path.join(copiesDir(dir), 'notes.json'), 'not a copy');
    await live(dir, 2, 3, { 3: () => put(dir, 'memory/notes/Fresh.md', 'On the third day.\n') });
    assert.equal((await days(dir))['note:Fresh.md'], dayOf(3));
  });

  await check('a page that is forgotten takes its first day along', async () => {
    const dir = await archive('forgotten');
    const rel = 'memory/notes/Secret.md';
    await live(dir, 1, 6, { 3: () => put(dir, rel, 'Nobody may know.\n') });
    await forgetHistoryPaths(dir, { relPath: rel });
    await fs.rm(abs(dir, rel), { force: true });
    for (const name of await copies(dir)) assert.ok(!(await fs.readFile(path.join(copiesDir(dir), name), 'utf8')).includes('Secret'), name);
  });
} finally {
  closeAllArchiveIndexes();
  closeAllNoteIndexes();
  await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
}

console.log(`failed: ${failed}`);
if (failed) process.exit(1);
