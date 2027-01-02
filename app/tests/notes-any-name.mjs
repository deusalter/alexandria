#!/usr/bin/env node
// Whatever a folder or a note is called, it opens, is found, linked to, renamed and given its name back, thrown away and
// brought back, has its earlier days, goes to an agent or stays private, and moves in from Obsidian. Made-up notes only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runConversationTurn } from '../server/agents/threads.mjs';
import { captureArchiveSnapshot, getPageVersionDetail, listPageHistory, restorePageVersion } from '../server/history/engine.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { beginMove, finishMove } from '../server/notes/half-moved.mjs';
import { makeNote } from '../server/notes/filing.mjs';
import { isNoteAllowedForAgents, readPrivacyDoc, rulesAtBothNames, setEntityAgentAccess, setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { safePath } from '../server/notes/safe-names.mjs';
import { createFolder, createNote, getNote, getNotesTree, keepBeside, listNotes, moveNoteOrFolder, readAttachment, restoreTrash, saveNote, trashPath } from '../server/notes/store.mjs';
import { createTemplate, getTemplate, listTemplates, renderSavedTemplate, restoreTemplate, saveTemplate, trashTemplate } from '../server/notes/templates.mjs';
import { enc, NAMES, said } from './helpers/any-name.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-any-name-'));
const dir = path.join(root, 'archive'), vault = path.join(root, 'Vault'), at = (rel) => path.join(dir, 'memory', 'notes', ...rel.split('/'));
const put = (file, words) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, words); };
const web = (p) => enc(p).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'));
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 700)}`); }
}
/** Goes through all names and tells of every one that fails. */
const each = (name, fn) => check(name, async () => {
  const bad = [];
  for (const [i, n] of NAMES.entries()) await fn(n, i).catch((err) => bad.push(`${said(n)}: ${String(err?.message || err).slice(0, 90)}`));
  assert.equal(bad.length, 0, `${bad.length} names: ${bad.slice(0, 6).join('; ')}`);
});
const note = (n) => `N/${n}.md`, inside = (n, i) => `F/${n}/inside ${i}.md`;

NAMES.forEach((n, i) => {
  put(at(note(n)), `Quagga ${i} by the water.\n`); put(at(inside(n, i)), `Zebra ${i} on the far hill.\n`); put(at(`P/${n}.png`), `picture ${i}`);
  put(at(`L/${i}.md`), `[a](../${web(note(n))}) and [b](../${web(inside(n, i))}) and ![c](../${web(`P/${n}.png`)})\n`);
  put(at(`L/angled ${i}.md`), `[a](<../${enc(note(n))}>)\n`);
  put(path.join(dir, 'templates', 'note', `${n}.md`), `Template ${i}\n`);
  put(path.join(vault, n, `deep ${i}.md`), `Okapi ${i}\n`); put(path.join(vault, `${n}.md`), `Tapir ${i}\n`);
});
fs.mkdirSync(path.join(vault, '.obsidian'));
const words = (rel) => fs.readFileSync(at(rel), 'utf8');
const leads = async (rel, ...to) => assert.deepEqual((await getNote(dir, rel)).outgoingLinks.map((l) => l.resolvedPath), to, `the links of ${rel}`);
const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' });
const asks = async (name, args) => (await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result.content[0].text;

try {
  await each('what is in the list opens, a folder, a note and a picture', async (n, i) => {
    assert.equal((await getNote(dir, note(n))).content, `Quagga ${i} by the water.\n`);
    assert.deepEqual((await listNotes(dir, { folder: `F/${n}` })).notes.map((x) => x.path), [inside(n, i)]);
    assert.equal((await getNotesTree(dir, { folder: `F/${n}` })).folder, `F/${n}`);
    assert.equal((await readAttachment(dir, `P/${n}.png`)).data.toString(), `picture ${i}`);
  });
  await each('links lead there, also after another name and the old one again', async (n, i) => {
    const all = (a, b) => leads(`L/${i}.md`, a, b, `P/${n}.png`);
    await all(note(n), inside(n, i)); await leads(`L/angled ${i}.md`, note(n));
    await moveNoteOrFolder(dir, note(n), `N/plain ${i}.md`); await moveNoteOrFolder(dir, `F/${n}`, `F/plain ${i}`);
    await all(`N/plain ${i}.md`, `F/plain ${i}/inside ${i}.md`); await leads(`L/angled ${i}.md`, `N/plain ${i}.md`);
    await moveNoteOrFolder(dir, `N/plain ${i}.md`, note(n)); await moveNoteOrFolder(dir, `F/plain ${i}`, `F/${n}`);
    await all(note(n), inside(n, i)); await leads(`L/angled ${i}.md`, note(n));
  });
  await each('it goes into another folder under its own name', async (n) => {
    await moveNoteOrFolder(dir, note(n), `Elsewhere/${n}.md`); await moveNoteOrFolder(dir, `Elsewhere/${n}.md`, note(n)); assert.ok(fs.existsSync(at(note(n))));
  });
  await check('wiki links: a # in a name, two names that differ in it, and capitals', async () => {
    put(at('W/a#b.md'), 'One.\n'); put(at('W/Week #1.md'), 'Two.\n'); put(at('W/Week #2.md'), 'Three.\n'); put(at('W/Plain.md'), '# Part\n'); put(at('W/to.md'), '[[a#b]] [[Week #1]] [[W/Week #2]] [[Plain#Part]] [[Nowhere#Part]]\n');
    await getNotesTree(dir, { sync: true }); await leads('W/to.md', 'W/a#b.md', 'W/Week #1.md', 'W/Week #2.md', 'W/Plain.md', null);
    await moveNoteOrFolder(dir, 'W/Week #1.md', 'W/First.md'); await moveNoteOrFolder(dir, 'W/First.md', 'W/Week #1.md'); await leads('W/to.md', 'W/a#b.md', 'W/Week #1.md', 'W/Week #2.md', 'W/Plain.md', null);
    if (process.platform !== 'linux') return;
    put(at('W/cap.md'), '[[N/Case]] [[N/case]] [[Case]] [[case]]\n'); await getNotesTree(dir, { sync: true }); await leads('W/cap.md', 'N/Case.md', 'N/case.md', 'N/Case.md', 'N/case.md');
  });
  if (process.platform !== 'win32') await check('a link by a name with a ? leads to the note that has it, or else to the nearest one, beside those with a #', async () => {
    put(at('Q/What is time.md'), '# Later\n'); put(at('Q/to.md'), '[[What is time?]] [[What is time?#Later]] [[Why? #7]] [[Then #8]] [[How? so]]\n'); await getNotesTree(dir, { sync: true });
    await leads('Q/to.md', 'Q/What is time.md', 'Q/What is time.md', null, null, null);
    // They come later, one at a time: the links that wait for them are found again.
    put(at('Q/Why #7.md'), 'Seven.\n'); await getNotesTree(dir, { sync: true }); put(at('Q/Then #8.md'), 'Eight.\n'); await getNotesTree(dir, { sync: true }); put(at('Q/How? so.md'), 'So.\n'); await getNotesTree(dir, { sync: true });
    await leads('Q/to.md', 'Q/What is time.md', 'Q/What is time.md', 'Q/Why #7.md', 'Q/Then #8.md', 'Q/How? so.md');
    put(at('Q/What is time?.md'), '# Later\n'); await getNotesTree(dir, { sync: true }); await moveNoteOrFolder(dir, 'Q/What is time.md', 'Q/Time.md');
    await leads('Q/to.md', 'Q/What is time?.md', 'Q/What is time?.md', 'Q/Why #7.md', 'Q/Then #8.md', 'Q/How? so.md');
  });
  await check('a link with a heading to a name that Windows keeps for itself', async () => {
    put(at('Q/Aux_.md'), '# Later\n'); put(at('Q/aux to.md'), '[[Aux]] [[Aux#Later]]\n'); await getNotesTree(dir, { sync: true }); await leads('Q/aux to.md', 'Q/Aux_.md', 'Q/Aux_.md');
  });
  if (process.platform !== 'win32') await check('an older rule goes along with a note and its copy, and is written once', async () => {
    const rules = path.join(dir, 'privacy', 'exclusions.json'), read = () => JSON.parse(fs.readFileSync(rules, 'utf8')), copy = (n) => `${n}.sync-conflict-20260101-101010-ABCDEFG.md`;
    fs.mkdirSync(path.dirname(rules), { recursive: true }); fs.writeFileSync(rules, JSON.stringify({ version: 1, items: [{ ref: 'note:once.md', kind: 'linked-note' }] })); put(at(' once.md'), 'One.\n'); put(at(copy(' once')), 'Two.\n'); await getNotesTree(dir, { sync: true });
    await moveNoteOrFolder(dir, ' once.md', 'Twice.md'); const refs = read().items.map((x) => x.ref); assert.equal(new Set(refs).size, refs.length, refs.join()); for (const n of ['Twice.md', copy('Twice')]) assert.equal((await getNote(dir, n)).allowAgents, false, n);
  });
  await each('what you write is saved, an earlier version comes back, and what clashes is kept beside it', async (n, i) => {
    if (!i) await captureArchiveSnapshot(dir, { name: 'before', checkpoint: true });
    const { rev } = await getNote(dir, note(n)), page = `memory/notes/${note(n)}`; await saveNote(dir, note(n), 'Written over.\n', { expectedRev: rev }); assert.equal(words(note(n)), 'Written over.\n');
    const { versions } = await listPageHistory(dir, { relPath: page }), was = await getPageVersionDetail(dir, { relPath: page, versionId: versions.at(-1).id });
    await restorePageVersion(dir, { relPath: page, versionId: versions.at(-1).id, expectedCurrentRev: was.currentRev }); assert.equal(words(note(n)), `Quagga ${i} by the water.\n`);
    const mine = await keepBeside(dir, note(n), 'Mine.\n'); assert.equal(words(mine.path), 'Mine.\n'); fs.rmSync(at(mine.path));
  });
  await each('it goes to the trash and comes back', async (n, i) => {
    for (const rel of [note(n), `F/${n}`]) { const { trashed } = await trashPath(dir, rel); assert.ok(!fs.existsSync(at(rel))); assert.equal((await restoreTrash(dir, trashed.id)).restored.path, rel); }
    assert.equal(words(inside(n, i)), `Zebra ${i} on the far hill.\n`);
  });
  await each('a template', async (n, i) => {
    const { id } = (await listTemplates(dir)).templates.find((t) => t.id === `note/${n}.md`); assert.match(JSON.stringify(await getTemplate(dir, id)), new RegExp(`Template ${i}\\b`));
    const { trashedTo } = await trashTemplate(dir, id); await restoreTemplate(dir, trashedTo); assert.ok(await getTemplate(dir, id));
  });
  await each('an agent is asked about it, and reads it', async (n, i) => {
    let got = ''; await runConversationTurn(dir, { agent: 'claude', prompt: 'What is this?', anchor: { ref: `note:${inside(n, i)}` }, runner: async ({ prompt }) => { got = prompt; return 'A note.'; } });
    assert.match(got, new RegExp(`Zebra ${i} on`)); for (const more of ['', '#Hill']) assert.match(await asks('read_passage', { ref: `note:${inside(n, i)}${more}` }), new RegExp(`Zebra ${i} on`), more);
  });
  await each('private stays private, by every name and in the trash', async (n, i) => {
    const shut = async (rel, when) => { for (const more of ['', '#Hill']) assert.doesNotMatch(await asks('read_passage', { ref: `note:${rel}${more}` }), /Zebra/, when); assert.equal((await getNote(dir, rel)).allowAgents, false, when); };
    await setFoldersAgentAccess(dir, [{ folder: `F/${n}`, allowAgents: false }]); await shut(inside(n, i), 'closed');
    const { trashed } = await trashPath(dir, `F/${n}`); await restoreTrash(dir, trashed.id); await shut(inside(n, i), 'back from the trash');
    await moveNoteOrFolder(dir, `F/${n}`, `F/plain ${i}`); await shut(`F/plain ${i}/inside ${i}.md`, 'renamed'); await moveNoteOrFolder(dir, `F/plain ${i}`, `F/${n}`); await shut(inside(n, i), 'its name again');
  });
  if (process.platform !== 'win32') await check('private inside a folder with a space at either end stays private: renamed, thrown away, moved by another program, and by an older rule', async () => {
    const shut = async (rel, when) => { assert.doesNotMatch(await asks('read_passage', { ref: `note:${rel}` }), /Heron/, `${rel} ${when}`); assert.doesNotMatch(await asks('search_archive', { query: 'Heron' }), /salt marsh/, `${rel} ${when}, by a search`); assert.equal((await getNote(dir, rel)).allowAgents, false, `${rel} ${when}`); };
    for (const [i, [top, closed]] of [[' a', ' a'], ['b ', 'b '], [' c', ' c/sub'], ['d ', 'd /sub'], [' e ', ' e /sub']].entries()) { // a name of its own each time: no rule of the one before helps
      const x = `${top}/sub/x.md`, plain = `Plain ${i}`; put(at(x), 'Heron on the salt marsh.\n'); await getNotesTree(dir, { sync: true });
      await setFoldersAgentAccess(dir, [{ folder: closed, allowAgents: false }]); await shut(x, 'closed');
      await moveNoteOrFolder(dir, top, plain); await shut(`${plain}/sub/x.md`, 'renamed'); await moveNoteOrFolder(dir, plain, top); await shut(x, 'its name again');
      const { trashed } = await trashPath(dir, top); await restoreTrash(dir, trashed.id); await shut(x, 'back from the trash');
      fs.renameSync(at(top), at(plain)); await getNotesTree(dir, { sync: true }); await shut(`${plain}/sub/x.md`, 'renamed by another program');
      fs.rmSync(at(plain), { recursive: true }); await getNotesTree(dir, { sync: true });
    }
    // Written down before, without the space: about the folder, one in it, a note in it, and a note alone.
    const rules = path.join(dir, 'privacy', 'exclusions.json');
    for (const [i, [top, ref]] of [[' o', 'note-folder:o'], [' p', 'note-folder:p/sub'], [' q', 'note:q/sub/x.md'], ['s ', 'note-folder:s']].entries()) {
      put(at(`${top}/sub/x.md`), 'Heron on the salt marsh.\n'); const doc = JSON.parse(fs.readFileSync(rules, 'utf8')); doc.items.push({ ref, kind: 'note-folder' }); fs.writeFileSync(rules, JSON.stringify(doc));
      await getNotesTree(dir, { sync: true }); await shut(`${top}/sub/x.md`, 'by an older rule'); await moveNoteOrFolder(dir, top, `Newer ${i}`); await shut(`Newer ${i}/sub/x.md`, `renamed, by the older rule ${ref}`);
    }
  });
  if (process.platform !== 'win32') await check('a move that broke off is ended, and an older rule without the space went along', async () => {
    const rules = path.join(dir, 'privacy', 'exclusions.json'), doc = JSON.parse(fs.readFileSync(rules, 'utf8')); doc.items.push({ ref: 'note-folder:half', kind: 'note-folder' }); fs.writeFileSync(rules, JSON.stringify(doc));
    put(at(' half/x.md'), 'Heron.\n'); let kept = null; const moves = [[' half', 'Whole', true]], plan = { from: ' half', to: 'Whole', isDir: true, writes: [] };
    await rulesAtBothNames(dir, moves, async (r) => { kept = r; await beginMove(dir, { ...plan, rules: r }); }); assert.ok(kept?.items.includes('note-folder:Whole'), JSON.stringify(kept));
    fs.renameSync(at(' half'), at('Whole')); await finishMove(dir); await getNotesTree(dir, { sync: true }); assert.equal((await getNote(dir, 'Whole/x.md')).allowAgents, false);
    const now = fs.readFileSync(rules, 'utf8'); await beginMove(dir, { ...plan, rules: kept }); await finishMove(dir); assert.equal(fs.readFileSync(rules, 'utf8'), now, 'done twice, it changes nothing more');
  });
  await check('something that is gone is not renamed, and the message says so', () => assert.rejects(moveNoteOrFolder(dir, 'Gone#x', 'Else'), { statusCode: 404 }));
  await check('nothing new gets a name that a link or Windows cannot have, inside such a folder neither', async () => {
    for (const bad of ['What?', 'a:b', 'con', 'a|b', 'C#', 'x'.repeat(300)]) {
      await assert.rejects(createFolder(dir, `New/${bad}`), { statusCode: 400 }, bad); await assert.rejects(createNote(dir, { path: `New/${bad}.md`, content: '' }), { statusCode: 400 }, bad);
      await assert.rejects(moveNoteOrFolder(dir, 'W/Plain.md', `W/${bad}.md`), { statusCode: 400 }, bad);
    }
    for (const n of NAMES) assert.equal((await createNote(dir, { path: `F/${n}/new.md`, content: 'New.\n' })).path, `F/${n}/new.md`);
    assert.equal((await createFolder(dir, ' Spaced ')).folder, 'Spaced');
    for (const out of ['../x.md', 'C:/x.md', 'a/../../x.md']) await assert.rejects(getNote(dir, out), { statusCode: 400 }, out);
    await assert.rejects(getNote(dir, `${'y'.repeat(400)}.md`), { statusCode: 404 });
  });
  await check('a vault with such names moves in whole', async () => {
    const to = path.join(root, 'moved'); fs.mkdirSync(to); await importObsidianVault(to, { vaultPath: vault, folders: [] });
    const seen = new Set(), walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) walk(path.join(d, e.name)); else seen.add(fs.readFileSync(path.join(d, e.name), 'utf8').trim()); };
    walk(path.join(to, 'memory')); assert.deepEqual(NAMES.filter((n, i) => !seen.has(`Okapi ${i}`) || !seen.has(`Tapir ${i}`)).map(said), []);
  });
  await each('what is private in a vault is private when it moves in', async (n, i) => {
    if (n === n.trim() && i > 8) return; // a few ordinary ones, and all with a space at an end
    const from = path.join(root, `Vault ${i}`), to = path.join(root, `moved ${i}`); fs.mkdirSync(path.join(from, '.obsidian'), { recursive: true }); fs.mkdirSync(to); put(path.join(from, 'Open/y.md'), 'Open.\n'); put(path.join(from, n, 'sub/x.md'), 'Closed.\n');
    await importObsidianVault(to, { vaultPath: from, folders: ['', 'Open', n, `${n}/sub`].map((p) => ({ path: p, action: 'notes', allowAgents: !p.startsWith(n) })) });
    assert.deepEqual([(await getNote(to, `${safePath(n)}/sub/x.md`)).allowAgents, (await getNote(to, 'Open/y.md')).allowAgents], [false, true]);
  });
  await check('copies, renames, restores, and templates keep note access rules accurate', async () => {
    // 1. Default-closed shared library: copy beside, rename, and trash+restore all keep the note's rule
    const shared = path.join(root, 'shared-beside');
    fs.mkdirSync(path.join(shared, 'memory', 'notes', 'Box'), { recursive: true });
    fs.mkdirSync(path.join(shared, 'memory', 'notes', 'OpenDir'), { recursive: true });
    fs.mkdirSync(path.join(shared, 'privacy'), { recursive: true });
    fs.writeFileSync(path.join(shared, 'privacy', 'exclusions.json'), JSON.stringify({
      version: 1,
      updated: new Date().toISOString(),
      sharedNotesClosedOnce: true,
      items: [
        { ref: 'all:linked-notes', kind: 'scope', label: '', added: '2026-12-30' },
        { ref: 'note:OpenDir/Named.md', kind: 'linked-note', label: 'OpenDir/Named.md', added: '2026-12-30' },
      ],
      allow: [
        { ref: 'note:Open.md', kind: 'linked-note', label: 'Open.md', added: '2026-12-30' },
        { ref: 'note-folder:OpenDir', kind: 'note-folder', label: 'OpenDir', added: '2026-12-30' },
      ],
    }));
    put(path.join(shared, 'memory', 'notes', 'Arrived.md'), 'Arrived outside.\n');
    put(path.join(shared, 'memory', 'notes', 'Open.md'), 'Opened before.\n');
    put(path.join(shared, 'memory', 'notes', 'Box', 'Inside.md'), 'Inside default-closed folder.\n');
    put(path.join(shared, 'memory', 'notes', 'OpenDir', 'Named.md'), 'Closed by name.\n');

    const copyClosed = await keepBeside(shared, 'Arrived.md', 'Edited arrived copy.\n');
    const copyOpen = await keepBeside(shared, 'Open.md', 'Edited open copy.\n');
    const copyFolder = await keepBeside(shared, 'Box/Inside.md', 'Edited folder copy.\n');
    const copyNamed = await keepBeside(shared, 'OpenDir/Named.md', 'Edited named copy.\n');
    assert.equal(copyClosed.allowAgents, false, 'copy beside default-closed top note stays closed');
    assert.equal(copyOpen.allowAgents, true, 'copy beside open note stays open');
    assert.equal(copyFolder.allowAgents, false, 'copy beside default-closed folder note stays closed');
    assert.equal(copyNamed.allowAgents, false, 'copy beside name-closed note stays closed');

    // Renaming a default-closed top-level copy or note must not open it; renaming an open note keeps it open
    await moveNoteOrFolder(shared, copyClosed.path, 'Arrived Copy Renamed.md');
    assert.equal(await isNoteAllowedForAgents(shared, 'Arrived Copy Renamed.md'), false, 'renamed default-closed copy stays closed');
    await moveNoteOrFolder(shared, 'Arrived.md', 'Arrived Renamed.md');
    assert.equal(await isNoteAllowedForAgents(shared, 'Arrived Renamed.md'), false, 'renamed default-closed note stays closed');
    await moveNoteOrFolder(shared, copyOpen.path, 'Open Copy Renamed.md');
    assert.equal(await isNoteAllowedForAgents(shared, 'Open Copy Renamed.md'), true, 'renamed open copy stays open');

    // Trashing and restoring a default-closed note must not open it; an open note stays open
    const trClosed = await trashPath(shared, 'Arrived Copy Renamed.md');
    const resClosed = await restoreTrash(shared, trClosed.trashed.id);
    assert.equal(await isNoteAllowedForAgents(shared, resClosed.restored.path), false, 'restored default-closed note stays closed');
    const trOpen = await trashPath(shared, 'Open Copy Renamed.md');
    const resOpen = await restoreTrash(shared, trOpen.trashed.id);
    assert.equal(await isNoteAllowedForAgents(shared, resOpen.restored.path), true, 'restored open note stays open');

    // 2. Temporary hold (settings still arriving): keepBeside must NOT write a lasting rule, and must NOT open the copy while held
    const pending = path.join(root, 'pending-settings');
    fs.mkdirSync(path.join(pending, 'memory', 'notes'), { recursive: true });
    fs.writeFileSync(path.join(pending, 'archive.json'), JSON.stringify({
      version: 1,
      settings: { count: 1, updated: new Date().toISOString() },
    }));
    put(path.join(pending, 'memory', 'notes', 'Waiting.md'), 'Waiting for settings.\n');
    assert.equal(await isNoteAllowedForAgents(pending, 'Waiting.md'), false, 'source is held while settings are pending');
    const copyWaiting = await keepBeside(pending, 'Waiting.md', 'Copy while settings pending.\n');
    assert.equal(await isNoteAllowedForAgents(pending, copyWaiting.path), false, 'copy stays held while settings are pending');
    assert.equal(fs.existsSync(path.join(pending, 'privacy', 'exclusions.json')), false, 'no lasting rule file written for temporary hold');
    // Once settings arrive with zero blocking rules for Waiting.md, both source and copy are allowed
    fs.mkdirSync(path.join(pending, 'privacy'), { recursive: true });
    fs.writeFileSync(path.join(pending, 'privacy', 'exclusions.json'), JSON.stringify({
      version: 1,
      updated: new Date().toISOString(),
      items: [{ ref: 'note:Other.md', kind: 'linked-note', label: 'Other.md', added: '2026-12-30' }],
    }));
    assert.equal(await isNoteAllowedForAgents(pending, 'Waiting.md'), true, 'source opens once settings arrive');
    assert.equal(await isNoteAllowedForAgents(pending, copyWaiting.path), true, 'copy opens once settings arrive (no lasting rule added)');

    // 3. Template made from a closed note starts new notes closed; template from an open note starts them open
    const tplDir = path.join(root, 'tpl-access');
    fs.mkdirSync(path.join(tplDir, 'memory', 'notes', 'Desk'), { recursive: true });
    put(path.join(tplDir, 'memory', 'notes', 'Desk', 'PrivateNote.md'), '# Private\n\nKeep quiet.\n');
    put(path.join(tplDir, 'memory', 'notes', 'Desk', 'OpenNote.md'), '# Open\n\nRegular draft.\n');
    await setEntityAgentAccess(tplDir, [{ ref: 'note:Desk/PrivateNote.md', kind: 'linked-note', label: 'Desk/PrivateNote.md', allowAgents: false }]);

    const closedTpl = await createTemplate(tplDir, {
      kind: 'note',
      name: 'Quiet Plan',
      content: '# Private\n\nKeep quiet.\n',
      fromPage: true,
      fromNote: 'Desk/PrivateNote.md',
    });
    assert.equal(closedTpl.startClosed, true, 'template from closed note records startClosed');
    const editedTpl = await saveTemplate(tplDir, closedTpl.id, { page: '# Private\n\nKeep quiet and calm.\n' });
    assert.equal(editedTpl.startClosed, true, 'saving template page preserves startClosed');
    const renderedClosed = await renderSavedTemplate(tplDir, { id: closedTpl.id });
    assert.equal(renderedClosed.template.startClosed, true, 'rendered template reports startClosed');
    assert.ok(!renderedClosed.text.includes('agents: off'), 'template control line stripped from rendered text');

    const newFromClosed = await makeNote(tplDir, {
      folder: 'Desk',
      title: 'From Quiet Plan',
      content: renderedClosed.text,
      startClosed: renderedClosed.template.startClosed,
    });
    assert.equal(newFromClosed.allowAgents, false, 'new note from closed-note template starts closed');
    assert.equal(await isNoteAllowedForAgents(tplDir, newFromClosed.path), false, 'new note from closed-note template stays closed on disk');

    const openTpl = await createTemplate(tplDir, {
      kind: 'note',
      name: 'Regular Plan',
      content: '# Open\n\nRegular draft.\n',
      fromPage: true,
      fromNote: 'Desk/OpenNote.md',
    });
    assert.equal(openTpl.startClosed, false, 'template from open note is not marked startClosed');
    const renderedOpen = await renderSavedTemplate(tplDir, { id: openTpl.id });
    const newFromOpen = await makeNote(tplDir, {
      folder: 'Desk',
      title: 'From Regular Plan',
      content: renderedOpen.text,
      startClosed: renderedOpen.template.startClosed,
    });
    assert.equal(newFromOpen.allowAgents, true, 'new note from open-note template starts open');

    // Also verify closed-note template under normal open settings leaves exclusions untouched for open notes
    const docAfter = await readPrivacyDoc(tplDir);
    assert.ok(docAfter.items.some((x) => x.ref === `note:${newFromClosed.path}`), 'closed-template note has explicit rule');
    assert.ok(!docAfter.items.some((x) => x.ref === `note:${newFromOpen.path}`), 'open-template note has no exclusion rule');
  });
} finally {
  await mcp.close(); closeAllNoteIndexes(); fs.rmSync(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
