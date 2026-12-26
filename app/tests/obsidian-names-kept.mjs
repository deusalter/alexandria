#!/usr/bin/env node
// Moving in from Obsidian: a note whose name not every computer takes comes in under the nearest one, as private as it was
// to be, and links by its old name lead to it. A name with accents is one name, however its letters are put together.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, withArchiveIndex } from '../server/index-db.mjs';
import { getExclusions } from '../server/memory/privacy.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { dryRunObsidianVault } from '../server/notes/obsidian-scan.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { placeAmongNotes, safePath } from '../server/notes/safe-names.mjs';
import { getOutgoingLinks } from '../server/notes/store.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${String(e.stack || e).replace(/\s+/g, ' ').slice(0, 900)}`);
  }
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-names-kept-'));
const vault = path.join(tmp, 'vault'), archive = path.join(tmp, 'archive'), notes = path.join(archive, 'memory', 'notes');
const apart = 'Naïve'.normalize('NFD');
/** What each file is called in the vault -> what it is called here. */
const NAMES = {
  'What is time?.md': 'What is time.md',
  'What is time.md': null,
  'Ideas: old/On "being": one.md': 'Ideas old/On being one.md',
  'Ideas: old/Shot 10:30:05.png': 'Ideas old/Shot 10 30 05.png',
  'Open?/A * star.md': 'Open/A star.md',
  'Lists/aux.md': 'Lists/aux_.md',
  [`Lists/${apart}.md`]: null,
  'Links.md': null,
};
const LINKS = '[[Lists/../What is time?]] [[On "being": one#Later]] ![[Shot 10:30:05.png]] [[A * star|that]] [[aux]] [[Naïve]] [[Lists/Naïve]] [[Nothing: here]]\n';
const put = (f, text) => {
  fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true });
  fs.writeFileSync(path.join(vault, f), text);
};
fs.mkdirSync(archive);
const move = () => importObsidianVault(archive, { vaultPath: vault, folders: [{ path: '', action: 'notes' }, { path: 'Open?', action: 'notes', allowAgents: true }, { path: 'Ideas: old', action: 'notes' }] });

try {
  await check('the nearest name that every computer takes, and two never in one place', () => {
    const all = { 'a/b.md': 'a/b.md', 'Said: so.md': 'Said so.md', '"Quoted"?.md': 'Quoted.md', '???.md': 'Untitled.md', 'con': 'con_', 'NUL.md': 'NUL_.md', 'Content.md': 'Content.md', '../x': '../x', '1. First.md': '1. First.md' };
    for (const [name, safe] of Object.entries(all)) assert.equal(safePath(name), safe);
    const files = ['A?.md', 'A.md', 'A*.md'].map((relPath) => ({ relPath, ext: '.md' }));
    placeAmongNotes(files);
    assert.deepEqual(files.map((f) => f.at), ['A, 2.md', 'A.md', 'A, 3.md']);
    placeAmongNotes(files.slice(2), { 'A*.md': { action: 'notes', destRelPath: 'memory/notes/A, 3.md' } });
    assert.equal(files[2].at, 'A, 3.md', 'it stays where it came before');
  });
  if (process.platform === 'win32') console.log('SKIP the rest: no such file can be made here');
  else {
    for (const name of Object.keys(NAMES)) put(name, name === 'Links.md' ? LINKS.replace('Lists/../', '') : `Words of ${name}\n\n## Later\n\nMore.\n`);
    const report = await (async () => {
      const dry = await dryRunObsidianVault(archive, { vaultPath: vault });
      assert.deepEqual([dry.skipped, dry.totals.new], [[], Object.keys(NAMES).length]);
      return move();
    })().catch((e) => ({ failed: e }));
    await check('all of them come, byte for byte, and the report says which are called something else', async () => {
      assert.ok(!report.failed, report.failed?.stack);
      assert.deepEqual([report.copied, report.skipped, report.errors, report.conflicts, report.syncCopies], [Object.keys(NAMES).length, [], [], [], []]);
      const here = { ...NAMES, 'What is time?.md': 'What is time, 2.md' };
      for (const [was, is] of Object.entries(here)) assert.deepEqual(fs.readFileSync(path.join(notes, is || was)), fs.readFileSync(path.join(vault, was)), was);
      assert.deepEqual(Object.fromEntries(report.renamed.map((x) => [x.path, x.kept.replace('memory/notes/', '')])), Object.fromEntries(Object.entries(here).filter(([, is]) => is)));
      const again = await move();
      assert.deepEqual([again.copied, again.updated, again.unchanged, again.conflicts], [0, 0, Object.keys(NAMES).length, []]);
    });
    await check('links by the old names lead there, and only what is not there leads nowhere', async () => {
      const { links } = await getOutgoingLinks(archive, 'Links.md');
      assert.deepEqual(links.map((l) => l.resolvedPath), ['What is time.md', 'Ideas old/On being one.md', 'Ideas old/Shot 10 30 05.png', 'Open/A star.md', 'Lists/aux_.md', `Lists/${apart}.md`, `Lists/${apart}.md`, null]);
      assert.deepEqual(report.unresolved.map((x) => x.link), ['[[Nothing: here]]']);
    });
    await check('a link finds a note that comes later', async () => {
      put('Nothing: here.md', 'Here now.\n');
      await move();
      assert.equal((await getOutgoingLinks(archive, 'Links.md')).links.at(-1).resolvedPath, 'Nothing here.md');
    });
    await check('the Graph draws those links too', async () => {
      const seen = await withArchiveIndex(archive, async (index) => {
        await index.sync();
        return index.db.prepare("SELECT target_id FROM note_links WHERE src_id = 'note:Links.md' AND status = 'resolved'").all().map((r) => r.target_id);
      });
      for (const id of ['note:Ideas old/On being one.md', 'note:Open/A star.md', 'note:Lists/aux_.md', 'note:Nothing here.md']) assert.ok(seen.includes(id), `${id} is not in ${seen}`);
    });
    await check('what was to stay private is private under its new name, and what you opened is open', async () => {
      const refs = new Set((await getExclusions(archive)).items.map((x) => x.ref));
      for (const ref of ['note-folder:Ideas old', 'note:What is time, 2.md', 'note:Nothing here.md']) assert.ok(refs.has(ref), `${ref} is not in ${[...refs]}`);
      assert.ok(![...refs].some((r) => /[?*"]|:.*:/.test(r) || r === 'note-folder:Open'), [...refs].join());
      assert.deepEqual([report.privacy.allowedFolders, report.staysPrivate], [['Open'], []]);
    });
  }
} finally {
  await closeNoteIndex(archive);
  await closeArchiveIndex(archive);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
