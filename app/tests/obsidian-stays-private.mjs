#!/usr/bin/env node
// Moving in from Obsidian again, and saying this time that agents may read it: what was closed before stays closed, and
// the report names it. The vault is made here.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { readPrivacyDoc, setFolderAgentAccess } from '../server/notes/privacy.mjs';

const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alexandria-stays-private-'));
const archive = path.join(root, 'archive');
const archives = [archive];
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

  await check('only what you said agents may read is named, and not what they can read', async () => {
    await put('Letters/To the pilot.md', 'Come at high water.\n');
    const report = await move([{ path: '', action: 'notes' }, { path: 'Tides', action: 'notes', allowAgents: true }, { path: 'Letters', action: 'notes', allowAgents: true }]);
    assert.deepEqual(named(report), ['Tides/Charts/Neap.md', 'Tides/Late.md', 'Tides/Spring.md']);
    await setFolderAgentAccess(archive, 'Tides', true);
    assert.deepEqual(named(await move([{ path: '', action: 'notes' }, { path: 'Tides', action: 'notes', allowAgents: true }])), ['Tides/Charts/Neap.md']);
  });

  await check('a manuscript of which agents may read a part is one manuscript, and its other chapters are closed', async () => {
    const book = path.join(root, 'book');
    for (const [f, text] of [['Mill/01 Wheel.md', 'Water.\n'], ['Mill/02 Yard.md', 'Forty years.\n'], ['Mill/Later/03 Sale.md', 'Sold.\n']]) {
      await fsp.mkdir(path.dirname(path.join(book, f)), { recursive: true });
      await fsp.writeFile(path.join(book, f), text);
    }
    for (const [may, closed] of [[{ Mill: false, 'Mill/Later': true }, [1, 2]], [{ Mill: true, 'Mill/Later': false }, [3]], [{ Mill: true, 'Mill/Later': true }, []]]) {
      const own = path.join(root, 'own-' + closed.length);
      archives.push(own);
      await fsp.mkdir(own);
      const report = await importObsidianVault(own, { vaultPath: book, folders: [{ path: '', action: 'notes' }, { path: 'Mill', action: 'manuscript', allowAgents: may.Mill }, { path: 'Mill/Later', allowAgents: may['Mill/Later'] }] });
      assert.deepEqual([report.errors, report.manuscripts.length, named(report)], [[], 1, []]);
      const rules = (await readPrivacyDoc(own)).items.filter((x) => x.ref.startsWith('ms-'));
      assert.deepEqual(rules.map((x) => [x.kind, Number(x.ref.split('/')[1])]), closed.map((n) => ['chapter', n]));
    }
  });
} finally {
  for (const dir of archives) {
    await closeNoteIndex(dir);
    await closeArchiveIndex(dir);
  }
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log(failed ? `failed: ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);
