#!/usr/bin/env node
// Small stories by chance: notes that share a few names are written, copied, thrown away, brought back, renamed and
// forgotten. After every step each note has the earlier days that were its own, and no word of another one is lost.
// In every second story another program moves and deletes notes too, and tells nobody. Then a note may lack days, but it
// never has, and never takes along, those of another one as long as anything says that there were two.
//   node tests/data-history-stories.mjs [first story] [how many]
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { captureArchiveSnapshot, forgetHistoryPaths, getPageVersionDetail, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { restoreArchiveToDaySafe } from '../server/history/restore.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { moveNoteOrFolder, restoreTrash, trashPath } from '../server/notes/store.mjs';

const [first = 1, many = 40] = process.argv.slice(2).map(Number);
const STEPS = 16, N = 'memory/notes/', NAMES = ['Untitled.md', 'Bell.md', 'T/Untitled.md', 'T/Bell.md', 'U/Bell.md'], FOLDERS = ['T', 'U'];
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-history-stories-'));
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-01T08:00:00') });

/** The same numbers every time for one story. */
const chance = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

async function story(seed) {
  const outside = seed % 2 === 0, dir = path.join(tmpRoot, String(seed)), rnd = chance(seed), pick = (list) => list[Math.floor(rnd() * list.length)];
  await ensureArchiveLayout(dir);
  const abs = (name) => path.join(dir, 'memory', 'notes', ...name.split('/'));
  const told = [], notes = [], thrown = [], copies = []; // what happened; every note; what lies in the trash; each copy: name → { note, words }
  const living = () => notes.filter((n) => n.name), at = (name) => living().find((n) => n.name === name), within = (n, top) => n.name === top || n.name.startsWith(`${top}/`);
  const put = async (name, words) => { await fs.mkdir(path.dirname(abs(name)), { recursive: true }); await fs.writeFile(abs(name), words); await fs.utimes(abs(name), Date.now() / 1000, Date.now() / 1000); }; // by the clock of the story
  const isThere = (name) => fs.stat(abs(name)).then(() => true, () => false);
  const its = (note) => copies.filter((c) => c.of.has(note)).map((c) => c.of.get(note).words).reverse();
  let count = 0;

  const steps = {
    write: async () => {
      const name = pick(NAMES);
      if (await isThere(name)) return null;
      const note = { id: notes.length, name, words: `n${notes.length} w${++count}\n` };
      notes.push(note);
      await put(name, note.words);
      return `n${note.id} is written as ${name}`;
    },
    change: async () => {
      const note = pick(living());
      if (!note) return null;
      note.words = `n${note.id} w${++count}\n`;
      note.fresh = true;
      if (note.moved) note.lost = true; // under its new name no copy has words of it that an earlier one has
      await put(note.name, note.words);
      return `${note.name} is changed`;
    },
    copy: async () => {
      const { id } = await captureArchiveSnapshot(dir, { checkpoint: true, name: 'A copy', prune: false });
      for (const n of living()) n.moved = n.fresh = false;
      copies.push({ id, of: new Map(living().map((n) => [n, { name: n.name, words: n.words }])) });
      return 'a copy is made';
    },
    throw: async () => {
      const what = pick([...living().map((n) => n.name), ...FOLDERS]);
      if (!what || !(await isThere(what))) return null;
      const { trashed } = await trashPath(dir, what), went = living().filter((n) => within(n, what));
      thrown.push({ id: trashed.id, what, went: went.map((note) => ({ note, rest: note.name.slice(what.length) })) });
      for (const n of went) { n.name = null; n.lost ||= n.moved; }
      return `${what} is thrown away`;
    },
    bringBack: async () => {
      const item = pick(thrown);
      if (!item) return null;
      const { restored } = await restoreTrash(dir, item.id).catch((err) => { if (err.statusCode !== 409) throw err; return {}; });
      if (!restored) return null; // the same words are there already
      thrown.splice(thrown.indexOf(item), 1);
      for (const { note, rest } of item.went) note.name = restored.path + rest;
      return `${item.what} comes back as ${restored.path}`;
    },
    bringDayBack: async () => {
      // The earlier days of one that lies in the trash alone are opened from a copy, and it comes back by it.
      const item = pick(thrown.filter((t) => t.went.length === 1 && !t.went[0].rest)), note = item?.went[0].note;
      const copy = note && !note.lost && pick(copies.filter((c) => c.of.has(note)));
      if (!copy) return null;
      thrown.splice(thrown.indexOf(item), 1);
      const { name, words } = copy.of.get(note);
      const done = await restorePageVersion(dir, { relPath: N + name, versionId: `snap:${copy.id}`, on: `snap:${copy.id}` });
      Object.assign(note, { name: done.path.slice(N.length), words });
      return `n${note.id} comes back as ${note.name} by the copy ${copies.indexOf(copy) + 1}`;
    },
    allBack: async () => {
      const copy = pick(copies), keepNewerFiles = rnd() < 0.5;
      if (!copy) return null;
      const was = new Map(living().map((n) => [n, { name: n.name, words: n.words }]));
      const done = await restoreArchiveToDaySafe(dir, copy.id, { keepNewerFiles });
      if (done.checkpointId) copies.push({ id: done.checkpointId, of: was });
      for (const n of living()) if (!(await isThere(n.name))) n.name = null; // what is newer, or what an earlier going back had brought
      const stays = ({ name, words }) => at(name)?.words === words; // a file that says the same is not written
      const comes = [...copy.of].filter(([, x]) => !stays(x));
      for (const [note, { name }] of comes) if (at(name) && at(name) !== note) at(name).name = null; // its words are in the trash
      for (const [note, { name, words }] of comes) {
        if (note.name === name) { note.words = words; continue; }
        let is = note;
        if (note.name) notes.push(is = { id: notes.length }); // it stands under another name too: this is one of its own
        for (const t of thrown.filter((x) => x.went.some((w) => w.note === note))) thrown.splice(thrown.indexOf(t), 1);
        Object.assign(is, { name, words });
      }
      return `all goes back to the copy ${copies.indexOf(copy) + 1}${keepNewerFiles ? '' : ', and what is newer goes'}`;
    },
    rename: async () => {
      const from = pick([...living().map((n) => n.name), ...FOLDERS]), to = FOLDERS.includes(from) ? pick(FOLDERS) : pick(NAMES);
      if (!from || (await isThere(to)) || !(await isThere(from))) return null;
      const goes = living().filter((n) => within(n, from));
      await moveNoteOrFolder(dir, from, to);
      for (const n of goes) { n.name = to + n.name.slice(from.length); n.lost ||= n.moved; }
      return `${from} is called ${to}`;
    },
    moveOutside: async () => {
      const note = pick(living()), to = pick(NAMES);
      if (!note || (await isThere(to))) return null;
      const from = note.name;
      await fs.mkdir(path.dirname(abs(to)), { recursive: true });
      await fs.rename(abs(from), abs(to));
      Object.assign(note, { name: to, lost: note.lost || note.moved || note.fresh, moved: true, strayed: true, was: from });
      return `another program moves ${from} to ${to}`;
    },
    deleteOutside: async () => {
      const note = pick(living());
      if (!note) return null;
      const from = note.name;
      await fs.unlink(abs(from));
      Object.assign(note, { name: null, lost: true });
      return `another program deletes ${from}`;
    },
    forget: async () => {
      if (rnd() < 0.5) return null;
      const note = pick(living());
      if (!note) return null;
      await forgetHistoryPaths(dir, { relPath: N + note.name });
      for (const c of copies) c.of.delete(note);
      note.lost ||= note.strayed; // the copy that told where it went is forgotten too
      return `${note.name} is forgotten`;
    },
  };

  /** After another program was there: no word of one that is not `lost`, and that was not forgotten, is another's or gone. */
  const lookOutside = async () => {
    const whose = new Map(notes.flatMap((n) => its(n).map((w) => [w, n])));
    for (const note of living()) {
      for (const v of (await listPageHistory(dir, { relPath: N + note.name })).versions) {
        const { text } = await getPageVersionDetail(dir, { relPath: N + note.name, versionId: v.id }), other = whose.get(text);
        assert.ok(!other || other === note || other.lost, `n${note.id}, ${note.name}, has ${text.trim()}`);
      }
    }
    const kept = new Set(await Promise.all((await fs.readdir(path.join(dir, 'history', 'objects'), { recursive: true, withFileTypes: true }).catch(() => [])).filter((e) => e.isFile()).map((e) => fs.readFile(path.join(e.parentPath, e.name), 'utf8'))));
    assert.deepEqual([...whose].filter(([w, n]) => !n.lost && !kept.has(w)).map(([w]) => w), [], 'words that are gone');
  };
  const look = async () => {
    if (outside) return lookOutside();
    for (const note of living()) {
      const { path: found, versions } = await listPageHistory(dir, { relPath: N + note.name });
      const words = [];
      for (const v of versions) words.push((await getPageVersionDetail(dir, { relPath: N + note.name, versionId: v.id })).text);
      assert.deepEqual([found, words], [N + note.name, its(note)], `the days of n${note.id}, ${note.name}`);
    }
    for (const c of copies) {
      for (const [note, { name, words }] of c.of) {
        const page = { relPath: N + name, on: `snap:${c.id}` };
        assert.equal((await getPageVersionDetail(dir, { ...page, versionId: page.on })).text, words, `${name} in copy ${copies.indexOf(c) + 1}`);
        if (c === copies.at(-1)) assert.equal((await listPageHistory(dir, page)).versions.length, its(note).length, `the days of n${note.id} from its copy`);
      }
    }
    const kept = new Set(await Promise.all((await fs.readdir(path.join(dir, 'history', 'objects'), { recursive: true, withFileTypes: true }).catch(() => [])).filter((e) => e.isFile()).map((e) => fs.readFile(path.join(e.parentPath, e.name), 'utf8'))));
    assert.deepEqual([...kept].filter((w) => /^n\d+ w/.test(w)).sort(), [...new Set(notes.flatMap(its))].sort(), 'the words that are kept');
  };

  for (let i = 0; i < STEPS; i += 1) {
    mock.timers.setTime(Date.now() + 60000);
    const step = pick(['write', 'write', 'write', 'change', 'copy', 'copy', 'copy', 'throw', 'throw', 'bringBack', 'bringBack', 'bringDayBack', 'rename', 'rename', 'forget', ...(!outside && rnd() < 0.3 ? ['allBack'] : []), ...(outside ? ['moveOutside', 'moveOutside', 'deleteOutside'] : [])]);
    let what = null;
    try {
      what = await steps[step]();
      if (!what) { i -= 0.5; continue; }
      for (const n of living()) if (n.moved && at(n.was)) n.lost = true; // another has its name before a copy was made: it may as well be a copy of that one
      told.push(what);
      await look();
    } catch (err) {
      return [...told, `then: ${String(err.stack || err).slice(0, 1500)}`].join('\n    ');
    }
  }
  await closeAllNoteIndexes(); // Windows deletes no open file
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  return null;
}

let failed = 0;
try {
  for (let seed = first; seed < first + many; seed += 1) {
    const went = await story(seed);
    if (!went) continue;
    failed += 1;
    console.log(`FAIL: story ${seed}\n    ${went}`);
  }
  if (!failed) console.log(`PASS: ${many} stories, each note with the days that were its own`);
} finally {
  mock.timers.reset();
  await closeAllNoteIndexes?.();
  await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(`failed: ${failed}`);
if (failed) process.exit(1);
