#!/usr/bin/env node
// Moving in from Obsidian again, and saying this time that agents may read it: what was closed before stays closed, and
// the report names it. The vault is made here.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { trashWork } from '../server/import/works.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { readPrivacyDoc, setFolderAgentAccess } from '../server/notes/privacy.mjs';

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-stays-private-'));
const archive = path.join(root, 'archive');
const vault = path.join(root, 'vault');
const put = async (rel, text) => {
  const at = path.join(vault, ...rel.split('/'));
  await fsp.mkdir(path.dirname(at), { recursive: true });
  await fsp.writeFile(at, text);
};
const move = (folders) => importObsidianVault(archive, { vaultPath: vault, folders });
const named = (report) => report.staysPrivate.map((x) => x.path);
const closedNow = async () => (await readPrivacyDoc(archive)).items.map((x) => x.ref).sort();
const to = (may) => [
  { path: '', action: 'notes', allowAgents: may },
  { path: 'Days', action: 'daybook', allowAgents: may },
  { path: 'Novel', action: 'manuscript', allowAgents: may },
  { path: 'Papers', action: 'sources', allowAgents: may },
];
let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${e.message}`);
  }
};

try {
  await fsp.mkdir(archive, { recursive: true });
  await put('Harbour.md', 'The harbour at low water.\n');
  await put('Tides/Spring.md', 'High water.\n');
  await put('Tides/Spring-DESKTOP-9K2AB1C.md', 'High water, from another computer.\n');
  await put('Tides/Charts/Neap.md', 'Low water.\n');
  await put('Tides/chart.png', 'not a picture\n');
  await put('Days/2026-03-01.md', 'Rain all day.\n');
  await put('Novel/01 The mole.md', '# The mole\n\nNobody stood on it.\n');
  await put('Papers/Soundings.txt', 'Nine fathoms, and sand.\n');

  await check('what you keep private is not told as something that stays private against your word', async () => {
    const report = await move(to(false));
    assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
    assert.deepEqual(named(report), []);
  });

  await check('a second move that opens all of it names what stays private, and opens none of it', async () => {
    const before = await closedNow();
    await put('Tides/Late.md', 'It came after the first move.\n');
    const report = await move(to(true));
    assert.deepEqual(await closedNow(), before, 'a rule went away');
    assert.deepEqual(named(report), ['Days/2026-03-01.md', 'Harbour.md', 'Novel/01 The mole.md', 'Papers/Soundings.txt', 'Tides/Charts/Neap.md', 'Tides/Late.md', 'Tides/Spring.md']);
    for (const x of report.staysPrivate) assert.equal(Boolean(x.ref), !/^(Harbour|Tides)/.test(x.path), `${x.path} does not say what became of it`);
  });

  await check('a day, a chapter and a book you have thrown away since are not named', async () => {
    const all = await move(to(true));
    const refOf = (rel) => all.staysPrivate.find((x) => x.path === rel)?.ref;
    const [day, chapter, book] = [refOf('Days/2026-03-01.md'), refOf('Novel/01 The mole.md'), refOf('Papers/Soundings.txt')];
    assert.ok(day && chapter && book, JSON.stringify(all.staysPrivate));
    const yours = path.join(archive, 'memory', 'yours');
    for (const f of await fsp.readdir(yours)) if (f.startsWith('2026-03-01')) await fsp.rename(path.join(yours, f), path.join(root, f));
    await trashWork(archive, book);
    const [novel] = await fsp.readdir(path.join(archive, 'manuscripts'));
    const about = path.join(archive, 'manuscripts', novel, 'manuscript.json');
    const doc = JSON.parse(await fsp.readFile(about, 'utf8'));
    const gone = doc.chapters.find((c) => c.id === chapter);
    await fsp.rename(path.join(archive, 'manuscripts', novel, gone.file), path.join(root, 'gone.md'));
    await fsp.writeFile(about, JSON.stringify({ ...doc, chapters: doc.chapters.filter((c) => c !== gone) }));
    const again = await move(to(true));
    assert.deepEqual(named(again).filter((x) => !/^(Harbour|Tides)/.test(x)), []);
  });

  await check('only what you said agents may read is named, and not what they can read', async () => {
    await put('Letters/To the pilot.md', 'Come at high water.\n');
    const report = await move([{ path: '', action: 'notes' }, { path: 'Tides', action: 'notes', allowAgents: true }, { path: 'Letters', action: 'notes', allowAgents: true }]);
    assert.deepEqual(named(report), ['Tides/Charts/Neap.md', 'Tides/Late.md', 'Tides/Spring.md']);
    await setFolderAgentAccess(archive, 'Tides', true);
    assert.deepEqual(named(await move([{ path: '', action: 'notes' }, { path: 'Tides', action: 'notes', allowAgents: true }])), ['Tides/Charts/Neap.md']);
  });
} finally {
  closeNoteIndex(archive);
  closeArchiveIndex(archive);
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(failed ? `failed: ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);
