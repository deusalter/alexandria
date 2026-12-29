#!/usr/bin/env node
// One comparison for the names of notes, however an accent is written: é as one sign, or as an e with a sign after it. The
// files here are spelled the one way and the rules the other. Made-up notes only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { closeArchiveIndex } from '../server/index-db.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { getExclusions, matchExclusion, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { filterPriorTurnsForPrivacy } from '../server/agents/threads.mjs';
import { forgetRestoreRules, notesToKeepPrivate } from '../server/history/restore-privacy.mjs';
import { learnNoteRules } from '../server/notes/moved-outside.mjs';
import { importObsidianVault } from '../server/notes/obsidian.mjs';
import { evaluateAgentAccess, getNotesPrivacy, movedRules, readPrivacyDoc, setEntityAgentAccess, setFoldersAgentAccess, updatePrivacyForMove } from '../server/notes/privacy.mjs';
import { byName, onDisk, openedName, sameName } from '../server/notes/same-name.mjs';
import { restoreTrash, trashPath } from '../server/notes/store.mjs';
import { joinRules } from '../server/sync/rules.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL: ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
};
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-spellings-'));
const one = (s) => s.normalize('NFC'), two = (s) => s.normalize('NFD');
const rule = (ref) => ({ ref, kind: 'item', label: '', added: '2026-05-01' });
/** Each note has a word of its own, by which it is known wherever it comes. */
const NOTES = { 'Café.md': 'quartz', 'Señal.md': 'agate', 'Été/Plan.md': 'garnet', 'Été/Über/Öl.md': 'topaz', 'Harbour.md': 'onyx' };
const WORDS = Object.values(NOTES);

/** An archive whose files are spelled by `file`, with these rules, and its server. */
async function made(name, file, { items = [], allow = [] }, run) {
  const dir = path.join(tmp, name), at = (rel) => path.join(dir, 'memory', 'notes', file(rel));
  const put = async (to, words) => { await fs.mkdir(path.dirname(to), { recursive: true }); await fs.writeFile(to, words); };
  for (const [rel, word] of Object.entries(NOTES)) await put(at(rel), `# ${path.basename(rel, '.md')}\n\nThe quince of ${word} stood by the wall for a very long time.\n`);
  await put(path.join(dir, 'privacy', 'exclusions.json'), JSON.stringify({ version: 1, items: items.map(rule), allow: allow.map(rule) }));
  const srv = await startServer({ archiveDir: dir, port: 0 });
  const ask = async (method, url, body) => {
    const res = await fetch(`http://${srv.host}:${srv.port}${url}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }), text = await res.text();
    assert.ok(res.ok, `${method} ${url}: ${text.slice(0, 200)}`);
    return JSON.parse(text);
  };
  /** The words that come by searching, by listing, by reading each note under either spelling, and by the two ways to ask a rule. */
  const come = async () => {
    const mcp = createMcpDispatcher({ archiveDir: dir, agent: 'claude' }), files = (await fs.readdir(path.join(dir, 'memory', 'notes'), { recursive: true })).map((x) => x.replaceAll('\\', '/')).filter((x) => x.endsWith('.md'));
    const tool = async (name, args) => JSON.stringify(await mcp.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })), of = (text) => WORDS.filter((w) => text.includes(w)).sort().join(' ');
    const wordOf = async (rel) => /quince of (\w+)/.exec(await fs.readFile(path.join(dir, 'memory', 'notes', rel), 'utf8'))[1];
    let read = '', list = '', asked = '', sent = '';
    for (const rel of files) for (const s of [one, two]) read += await tool('read_passage', { ref: `note:${s(rel)}` });
    const listed = await tool('list_notes', {}), doc = await readPrivacyDoc(dir), rules = await getExclusions(dir);
    for (const rel of files) {
      const word = await wordOf(rel);
      if (listed.includes(rel)) list += word;
      if (evaluateAgentAccess(doc, rel).allowed) asked += word;
      if (!matchExclusion(rules, `note:${rel}`)) sent += word;
    }
    const out = { search: of(await tool('search_archive', { query: 'quince wall' })), read: of(read), list: of(list), asked: of(asked), sent: of(sent) };
    await mcp.close?.();
    return out;
  };
  const only = async (words, when) => { for (const [way, came] of Object.entries(await come())) assert.equal(came, [...words].sort().join(' '), `${when}: ${way}`); };
  const refs = async () => { const { items, allow } = await readPrivacyDoc(dir); return { items: items.map((x) => x.ref), allow: allow.map((x) => x.ref) }; };
  try {
    await run({ dir, ask, only, refs, file });
  } finally {
    await srv.close();
    closeNoteIndex(dir);
    closeArchiveIndex(dir);
  }
}
/** An archive with these notes, `{ path: words }`, and these rules, without a server. */
async function plain(name, notes, { items = [], allow = [] }) {
  const dir = path.join(tmp, name), root = path.join(dir, 'memory', 'notes');
  const write = async (to, words) => { await fs.mkdir(path.dirname(to), { recursive: true }); await fs.writeFile(to, words); };
  for (const [rel, words] of Object.entries(notes)) await write(path.join(root, rel), words);
  await write(path.join(dir, 'privacy', 'exclusions.json'), JSON.stringify({ version: 1, items: items.map(rule), allow: allow.map(rule) }));
  const refs = async () => { const doc = await readPrivacyDoc(dir); return { items: doc.items.map((x) => x.ref).sort(), allow: doc.allow.map((x) => x.ref).sort() }; };
  return { dir, root, refs, write: (rel, words) => write(path.join(root, rel), words), may: async (rel) => evaluateAgentAccess(await readPrivacyDoc(dir), rel).allowed };
}
const LINE = (word) => `The ${word} stood by the harbour wall for a very long time that year.\n`;
const beside = process.platform !== 'darwin'; // two files whose names differ in this only can lie side by side
const SHUT = ['note:Café.md', 'note:Señal.md', 'note-folder:Été'];

try {
  await check('two spellings of one name are one name; another accent is another name', () => {
    for (const s of ['Café', 'ÉTÉ/Über', 'Ångström', 'が', '한글', 'край']) assert.equal(sameName(one(s)), sameName(two(s)), s);
    assert.notEqual(sameName('Cafe'), sameName('Café'));
    assert.equal(openedName(two('Café')) === openedName(one('Café')), process.platform === 'darwin');
  });

  for (const [name, file, written] of [['files in two signs, rules in one', two, one], ['files in one sign, rules in two', one, two]]) {
    await check(`${name}: they are about the same notes`, () =>
      made(file === two ? 'two' : 'one', file, { items: SHUT.map(written) }, async ({ ask, only, refs }) => {
        await only(['onyx'], 'As it was');
        // Changed under the name the file has: the rule of the other spelling goes, and none is left behind.
        await ask('PUT', '/api/notes/privacy', { folder: file('Été'), allowAgents: true });
        await only(['onyx', 'garnet', 'topaz'], 'The folder');
        await ask('DELETE', `/api/privacy/exclusions?ref=${encodeURIComponent(file('note:Café.md'))}`);
        await only(['onyx', 'garnet', 'topaz', 'quartz'], 'One note');
        await ask('POST', '/api/privacy/exclusions', { ref: file('note:Señal.md'), allow: true });
        await only(WORDS, 'Another');
        assert.deepEqual(await refs(), { items: [], allow: [] });
        await ask('PUT', '/api/notes/privacy', { folder: file('Été'), allowAgents: false });
        await ask('PUT', '/api/notes/privacy', { folder: written('Été'), allowAgents: false });
        assert.equal((await refs()).items.length, 1, 'one rule for one folder');
        await only(['onyx', 'agate', 'quartz'], 'The folder again');
      }));

    await check(`${name}: they follow another name`, () =>
      made(file === two ? 'two-moved' : 'one-moved', file, { items: [...SHUT, 'note:Été/Über/Öl.md'].map(written) }, async ({ ask, only, refs }) => {
        await ask('POST', '/api/notes/move', { from: file('Café.md'), to: 'Tavern.md' });
        await ask('POST', '/api/notes/move', { from: file('Été'), to: 'Summer' });
        await only(['onyx'], 'Moved');
        assert.deepEqual((await refs()).items.filter((x) => /Tavern|Summer/.test(x)).map(one).sort(), [one('note:Summer/Über/Öl.md'), 'note-folder:Summer', 'note:Tavern.md'].sort((a, b) => (a < b ? -1 : 1)));
      }));
  }

  await check('the rest of a path is kept whole when its beginning is spelled another way', () => {
    const { items } = movedRules({ items: [rule(two('note-folder:Été/Über')), rule(two('note:Été/Plan.md')), rule('note:Étéé/Plan.md')], allow: [] }, one('Été'), 'Summer', true);
    assert.deepEqual(items.filter((x) => !x.fromRename).map((x) => x.ref), [`note-folder:Summer/${two('Über')}`, 'note:Summer/Plan.md', 'note:Étéé/Plan.md']);
    assert.deepEqual(items.filter((x) => x.fromRename).map((x) => [x.ref, x.fromRename]), [[two('note-folder:Été/Über'), `note-folder:Summer/${two('Über')}`], [two('note:Été/Plan.md'), 'note:Summer/Plan.md']]);
  });

  await check('a permission is about the file it names', () => {
    const doc = { items: [rule('all:linked-notes')], allow: [rule(one('note:Café.md'))] };
    assert.equal(evaluateAgentAccess(doc, one('Café.md')).allowed, true);
    assert.equal(evaluateAgentAccess(doc, two('Café.md')).allowed, process.platform === 'darwin');
    assert.equal(matchExclusion(doc, two('note:Café.md')) === null, process.platform === 'darwin');
  });

  await check('every spelling on the disk is found, and nothing beside it', async () => {
    const { root } = await plain('found', { [two('Été/Über.md')]: 'a', ...(beside ? { [one('Été/Über.md')]: 'b' } : {}), 'Ete/Uber.md': 'c' }, {});
    for (const s of [one, two]) assert.deepEqual((await onDisk(root, s('ÉTÉ/über.md'))).map(one), Array(beside ? 2 : 1).fill(one('Été/Über.md')));
    for (const rel of ['../found', 'Été/Nobody.md']) assert.deepEqual(await onDisk(root, rel), []);
    assert.deepEqual(await onDisk(root, '.'), ['']);
  });

  for (const [name, file, written] of [['two', two, one], ['one', one, two]]) {
    await check(`files in ${name}: a folder that another program gave a new name keeps its rule, also for what was changed since`, async () => {
      const { dir, root, refs, write, may } = await plain(`${name}-outside`, { [file('Été/Plan.md')]: LINE('plan'), [file('Été/Süd/Öl.md')]: LINE('oil'), 'Harbour.md': LINE('ship') }, { items: [written('note-folder:Été')] });
      await learnNoteRules(dir);
      await fs.rename(path.join(root, file('Été')), path.join(root, 'Summer'));
      await write('Summer/Plan.md', 'Other words than before.\n');
      await write('Summer/Fresh.md', 'New here.\n');
      await learnNoteRules(dir);
      const docAfter = await readPrivacyDoc(dir);
      assert.deepEqual(docAfter.items.filter((x) => !x.fromRename).map((x) => x.ref), ['note-folder:Summer']);
      assert.deepEqual(docAfter.items.filter((x) => x.fromRename).map((x) => [x.ref, x.fromRename]), [[written('note-folder:Été'), 'note-folder:Summer']]);
      for (const rel of ['Summer/Plan.md', 'Summer/Fresh.md', file('Summer/Süd/Öl.md')]) assert.equal(await may(rel), false, rel);
      assert.equal(await may('Harbour.md'), true);
    });

    await check(`files in ${name}: a note that another program gave a new name, or only another spelling`, async () => {
      const { dir, root, refs, may } = await plain(`${name}-note`, { [file('Café.md')]: LINE('cup'), [file('Señal.md')]: LINE('sign'), [file('Plan é.md')]: LINE('open') }, { items: ['note:Café.md', 'note:Señal.md'].map(written) });
      await learnNoteRules(dir);
      await fs.rename(path.join(root, file('Café.md')), path.join(root, 'Tavern.md'));
      for (const rel of ['Señal.md', 'Plan é.md']) { await fs.rename(path.join(root, file(rel)), path.join(root, 'between.tmp')); await fs.rename(path.join(root, 'between.tmp'), path.join(root, written(rel))); }
      await learnNoteRules(dir);
      assert.deepEqual((await refs()).items, ['note:Tavern.md', written('note:Señal.md')].sort());
      for (const [rel, want] of [['Tavern.md', false], [written('Señal.md'), false], [written('Plan é.md'), true]]) assert.equal(await may(rel), want, rel);
    });

    await check(`files in ${name}: earlier answers are held against the words of the notes the rules are about`, async () => {
      const { dir } = await plain(`${name}-turns`, { [file('Café.md')]: LINE('cup'), [file('Été/Plan.md')]: LINE('plan'), 'Harbour.md': LINE('ship') }, { items: ['note:Café.md', 'note-folder:Été'].map(written) });
      const turns = ['cup', 'plan', 'ship'].map((word, i) => ({ id: `t${i}`, by: 'claude', at: `2026-05-01T10:0${i}:00Z`, text: `It says: "${LINE(word).trim()}"` }));
      const { allowed } = await filterPriorTurnsForPrivacy(dir, { id: 'c-1', turns }, turns);
      assert.deepEqual(allowed.map((x) => x.id), ['t2']);
    });

    await check(`files in ${name}: a folder of a vault keeps what was chosen for it`, async () => {
      const { dir, may } = await plain(`${name}-vault`, {}, {}), vault = path.join(tmp, `${name}-from`);
      for (const [rel, word] of [['Été/Plan.md', 'plan'], ['Été/Süd/Öl.md', 'oil'], ['Harbour.md', 'ship']]) { const at = path.join(vault, file(rel)); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, LINE(word)); }
      await importObsidianVault(dir, { vaultPath: vault, folders: [{ path: '', action: 'notes', allowAgents: true }, { path: written('Été'), action: 'notes', allowAgents: false }] });
      const at = (await fs.readdir(path.join(dir, 'memory', 'notes'), { recursive: true })).map((x) => x.replaceAll('\\', '/')).filter((x) => x.endsWith('.md'));
      assert.equal(at.length, 3);
      for (const rel of at) assert.equal(await may(rel), rel.endsWith('Harbour.md'), rel);
      closeNoteIndex(dir); closeArchiveIndex(dir);
    });

    await check(`files in ${name}: a folder in a private folder of a vault is opened as it was chosen`, async () => {
      const { dir, may } = await plain(`${name}-vault-open`, {}, {}), vault = path.join(tmp, `${name}-from-open`);
      for (const [rel, word] of [['Été/Plan.md', 'plan'], ['Été/Süd/Öl.md', 'oil']]) { const at = path.join(vault, file(rel)); await fs.mkdir(path.dirname(at), { recursive: true }); await fs.writeFile(at, LINE(word)); }
      await importObsidianVault(dir, { vaultPath: vault, folders: [{ path: written('Été'), action: 'notes', allowAgents: false }, { path: written('Été/Süd'), action: 'notes', allowAgents: true }] });
      const at = (await fs.readdir(path.join(dir, 'memory', 'notes'), { recursive: true })).map((x) => x.replaceAll('\\', '/')).filter((x) => x.endsWith('.md'));
      assert.deepEqual((await Promise.all(at.map(may))).sort(), [false, true]);
      closeNoteIndex(dir); closeArchiveIndex(dir);
    });

    await check(`files in ${name}: a day that is brought back is held against the words of the notes as they are here`, async () => {
      const rest = ['cup', 'plan', 'oil', 'map'].map(LINE).join(''), items = [written('note:Café.md')];
      const { dir } = await plain(`${name}-line`, { 'Draft.md': rest, [file('Café.md')]: LINE('bell') }, { items });
      const back = [{ path: 'memory/notes/Draft.md', existedBefore: true, buf: Buffer.from(rest + LINE('bell')) }];
      const then = { at: '2026-05-01T10:00:00Z', files: [{ path: 'privacy/exclusions.json', buf: Buffer.from(JSON.stringify({ items: items.map(rule) })) }, { path: one('memory/notes/Café.md') }, ...back] };
      assert.deepEqual(await notesToKeepPrivate(dir, then, back), [back[0].path]);
    });

    await check(`files in ${name}: a day that is brought back is asked by the same names`, async () => {
      const { dir, refs } = await plain(`${name}-back`, { 'Harbour.md': LINE('ship') }, { items: ['note:Café.md', 'note:Señal.md'].map(written) });
      const back = [{ path: `memory/notes/${file('Blé.md')}`, existedBefore: false, buf: Buffer.from(LINE('corn')) }];
      const then = (items) => ({ at: '2026-05-01T10:00:00Z', files: [{ path: 'privacy/exclusions.json', buf: Buffer.from(JSON.stringify({ items: items.map(rule) })) }, ...back] });
      assert.deepEqual(await notesToKeepPrivate(dir, then(['note:Café.md', 'note:Señal.md'].map(file)), back), [], 'nothing was made private since');
      assert.deepEqual(await notesToKeepPrivate(dir, then([file('note:Café.md')]), back), [back[0].path], 'one was');
      for (const [spelled, left] of [[file, 2], [written, 1]]) { // the rule goes that a restore made, under the name it gave it
        await forgetRestoreRules(dir, [`memory/notes/${spelled('Café.md')}`]);
        assert.equal((await refs()).items.length, left);
      }
    });
  }

  await check('of two side by side each has its own permission, and what is private is so for both', async () => {
    const both = [one('note:Café.md'), two('note:Café.md')], shut = ['note-folder:.'];
    const { dir, refs, may } = await plain('side', { [one('Café.md')]: LINE('cup'), ...(beside ? { [two('Café.md')]: LINE('mug') } : {}), 'Harbour.md': LINE('ship') }, { items: shut, allow: beside ? both : [both[0]] });
    await setEntityAgentAccess(dir, [{ ref: 'note:Harbour.md', kind: 'linked-note', allowAgents: false }]);
    await setFoldersAgentAccess(dir, [{ folder: 'Attic', allowAgents: false }]);
    assert.equal((await refs()).allow.length, beside ? 2 : 1, 'a change to something else');
    if (beside) {
      await fs.rename(path.join(dir, 'memory', 'notes', two('Café.md')), path.join(dir, 'memory', 'notes', 'Tavern.md'));
      await updatePrivacyForMove(dir, two('Café.md'), 'Tavern.md', false);
      assert.deepEqual((await refs()).allow, [one('note:Café.md'), 'note:Tavern.md'], 'the one that was moved takes its own along');
    }
    await setEntityAgentAccess(dir, [{ ref: two('note:Café.md'), kind: 'linked-note', allowAgents: false }]);
    for (const s of [one, two]) assert.equal(await may(s('Café.md')), false);
  });

  if (beside) await check('of two side by side the one that stays is as private as it was', async () => {
    const { dir, root, refs } = await plain('stays', { [one('Café.md')]: LINE('cup'), [two('Café.md')]: LINE('mug'), [one('Été/Plan.md')]: LINE('plan'), [two('Été/Plan.md')]: LINE('map') }, { items: [one('note:Café.md'), one('note-folder:Été')] });
    await fs.rename(path.join(root, two('Café.md')), path.join(root, 'Tavern.md'));
    await updatePrivacyForMove(dir, two('Café.md'), 'Tavern.md', false);
    await fs.rename(path.join(root, one('Été')), path.join(root, 'Summer'));
    await updatePrivacyForMove(dir, one('Été'), 'Summer', true);
    assert.deepEqual((await refs()).items, [one('note-folder:Été'), 'note-folder:Summer', one('note:Café.md'), 'note:Tavern.md'].sort());
  });

  if (beside) await check('of two side by side a day that is brought back asks about the one that is here', async () => {
    const rest = ['cup', 'plan', 'oil', 'map'].map(LINE).join(''), items = ['note-folder:.'], allow = ['note-folder:Open', one('note:Café.md')];
    const { dir } = await plain('side-line', { 'Open/Draft.md': rest, [two('Café.md')]: LINE('bell') }, { items, allow });
    const back = [{ path: 'memory/notes/Open/Draft.md', existedBefore: true, buf: Buffer.from(rest + LINE('bell')) }], rules = { path: 'privacy/exclusions.json', buf: Buffer.from(JSON.stringify({ items: items.map(rule), allow: allow.map(rule) })) };
    assert.deepEqual(await notesToKeepPrivate(dir, { at: '2026-05-01T10:00:00Z', files: [rules, { path: one('memory/notes/Café.md') }, ...back] }, back), [back[0].path]);
  });

  if (beside) await check('of two side by side a copy that a sync program left in the other folder stays private', async () => {
    const copy = one('Été/Plan.sync-conflict-20260501-120000-ABCDEFG.md'), { dir, root, may } = await plain('side-copy', { [two('Été/Plan.md')]: LINE('plan'), [copy]: LINE('map') }, { items: [one('note:Été/Plan.md')] });
    assert.equal(await may(copy), false);
    await fs.rename(path.join(root, two('Été/Plan.md')), path.join(root, 'Tavern.md'));
    await updatePrivacyForMove(dir, two('Été/Plan.md'), 'Tavern.md', false);
    for (const rel of ['Tavern.md', copy]) assert.equal(await may(rel), false, rel);
  });

  if (beside) await check('of two side by side the one that comes out of the trash is as it went in, and the other as it is', async () => {
    const [mine, other] = [two('Été/Plan.md'), one('Été/Plan.md')], { dir, refs, may } = await plain('side-trash', { [mine]: LINE('plan'), [other]: LINE('map') }, { items: [one('note-folder:Été')], allow: [`note:${other}`] });
    const { trashed: { id } } = await trashPath(dir, two('Été'));
    await setAllowance(dir, `note:${mine}`);
    assert.deepEqual((await refs()).allow, [`note:${mine}`, `note:${other}`].sort(), 'each has a permission of its own');
    await restoreTrash(dir, id);
    assert.deepEqual([await may(mine), await may(other)], [false, true]);
    closeNoteIndex(dir); closeArchiveIndex(dir);
  });

  if (beside) await check('of two side by side neither is opened while the other is there, and each by itself once they have two names', async () => {
    const [plan, diary, cup, mug] = [one('Été/Plan.md'), two('Été/Diary.md'), one('Café.md'), two('Café.md')], { dir, root, refs, may } = await plain('side-open', { [plan]: LINE('plan'), [diary]: LINE('diary'), [cup]: LINE('cup'), [mug]: LINE('mug') }, {});
    for (const s of [one, two]) await setFoldersAgentAccess(dir, [{ folder: s('Été'), allowAgents: false }]), await setExclusion(dir, s('note:Café.md'));
    const closed = async (when) => { for (const rel of [plan, diary, cup, mug]) assert.equal(await may(rel), false, `${when}: ${rel}`); };
    await closed('closed');
    for (const s of [one, two]) {
      await assert.rejects(setFoldersAgentAccess(dir, [{ folder: s('Été'), allowAgents: true }]), /another name first/);
      await assert.rejects(setAllowance(dir, s('note-folder:Été')), /another name first/);
      await assert.rejects(setExclusion(dir, s('note:Café.md'), false), /another name first/);
      await setEntityAgentAccess(dir, [{ ref: s('note:Café.md'), allowAgents: true }]);
    }
    await closed('asked for');
    await setExclusion(dir, two('note:Café.md'));
    await forgetRestoreRules(dir, [one('memory/notes/Café.md')]);
    await fs.rename(path.join(root, mug), path.join(root, 'Mug.md'));
    await updatePrivacyForMove(dir, mug, 'Mug.md', false);
    await fs.rename(path.join(root, two('Été')), path.join(root, 'Summer'));
    await updatePrivacyForMove(dir, two('Été'), 'Summer', true);
    await setFoldersAgentAccess(dir, [{ folder: one('Été'), allowAgents: true }]);
    await setExclusion(dir, one('note:Café.md'), false);
    assert.deepEqual([await may(plan), await may('Summer/Diary.md'), await may(cup), await may('Mug.md')], [true, false, true, false], JSON.stringify(await refs()));
  });

  if (beside) await check('of two side by side a day that is undone takes away the rule it made, and not yours for the other', async () => {
    const { dir, may } = await plain('side-undone', { [two('Café.md')]: LINE('mug') }, { items: [two('note:Café.md')] });
    await forgetRestoreRules(dir, [one('memory/notes/Café.md')]);
    assert.equal(await may(two('Café.md')), false);
    await setEntityAgentAccess(dir, [{ ref: one('note:Café.md'), allowAgents: false }]);
    await forgetRestoreRules(dir, [one('memory/notes/Café.md')]);
    assert.equal(await may(two('Café.md')), true);
  });

  if (beside) for (const [name, gone, stays] of [['one', one, two], ['two', two, one]]) await check(`of two side by side another program moves the one spelled in ${name}`, async () => {
    const { dir, root, refs, write, may } = await plain(`${name}-side-outside`, { [gone('Café.md')]: '# Cup\n', [stays('Café.md')]: LINE('mug'), [gone('Été/Plan.md')]: LINE('plan'), [gone('Été/Oil.md')]: LINE('oil'), [stays('Été/Plan.md')]: LINE('map') }, { items: [one('note:Café.md'), one('note-folder:Été')] });
    await learnNoteRules(dir);
    await fs.rename(path.join(root, gone('Café.md')), path.join(root, 'Tavern.md'));
    await fs.rename(path.join(root, gone('Été')), path.join(root, 'Summer'));
    await write('Summer/Plan.md', 'Other words than before.\n');
    await learnNoteRules(dir);
    assert.deepEqual((await refs()).items, [one('note-folder:Été'), 'note-folder:Summer', one('note:Café.md'), 'note:Tavern.md'].sort());
    for (const rel of ['Tavern.md', 'Summer/Plan.md', stays('Café.md'), stays('Été/Plan.md')]) assert.equal(await may(rel), false, rel);
  });

  // Written down before, without the space: it may be about the other one, about this one, or both.
  const SPACED = { 'Lent/Plan.md': LINE('plan'), ' Lent/Map.md': LINE('map'), 'Tide.md': LINE('ship'), ' Tide.md': LINE('bell') }, OLDER = { items: ['note-folder:Lent', 'note:Tide.md'] };
  await check('an older rule about two that differ in a space before the name: the one it names is not opened alone, the other one is', async () => {
    const { dir, may } = await plain('space-open', SPACED, OLDER), all = async () => Promise.all(Object.keys(SPACED).map(may));
    await assert.rejects(setFoldersAgentAccess(dir, [{ folder: 'Lent', allowAgents: true }]), /another name first/);
    await assert.rejects(setExclusion(dir, 'note:Tide.md', false), /another name first/);
    assert.deepEqual(await all(), [false, false, false, false]);
    await setFoldersAgentAccess(dir, [{ folder: ' Lent', allowAgents: true }]); await setAllowance(dir, 'note: Tide.md');
    assert.deepEqual(await all(), [false, true, false, true]);
    await setFoldersAgentAccess(dir, [{ folder: ' Lent', allowAgents: false }]); await setFoldersAgentAccess(dir, [{ folder: 'Lent', allowAgents: true }]);
    assert.deepEqual(await all(), [true, false, false, true], 'each has a rule of its own');
  });
  await check('an older rule about two that differ in a space: earlier answers are held against the words of both, and the list has both', async () => {
    for (const [name, notes] of [['both', SPACED], ['one', Object.fromEntries(Object.entries(SPACED).filter(([rel]) => rel.startsWith(' ')))]]) {
      const { dir } = await plain(`space-turns-${name}`, { ...notes, 'Harbour.md': LINE('cup') }, OLDER);
      const turns = Object.values({ ...notes, h: LINE('cup') }).map((line, i) => ({ id: /The (\w+)/.exec(line)[1], by: 'claude', at: `2026-05-01T10:0${i}:00Z`, text: `It says: "${line.trim()}"` }));
      const left = async () => (await filterPriorTurnsForPrivacy(dir, { id: 'c-1', turns }, turns)).allowed.map((x) => x.id).sort().join(' ');
      const listed = async () => { const { folders, notes: some } = await getNotesPrivacy(dir); return [...folders, ...some].map((x) => `${x.ref} ${x.allowAgents ? 'open' : 'private'}`).sort(); };
      assert.equal(await left(), 'cup', name);
      assert.deepEqual(await listed(), ['note-folder: Lent private', 'note-folder:Lent private', 'note: Tide.md private', 'note:Tide.md private'], name);
      await setFoldersAgentAccess(dir, [{ folder: ' Lent', allowAgents: true }]); await setAllowance(dir, 'note: Tide.md');
      assert.equal(await left(), 'bell cup map', `${name}, the other one opened`);
      assert.deepEqual(await listed(), ['note-folder: Lent open', 'note-folder:Lent private', 'note: Tide.md open', 'note:Tide.md private'], name);
    }
  });
  await check('earlier answers are held against the words of a copy that a sync program made, too', async () => {
    const copy = 'Tide.sync-conflict-20260501-101010-ABCDEFG.md', open = 'Harbour.sync-conflict-20260501-101010-ABCDEFG.md';
    for (const notes of [{ 'Tide.md': LINE('ship'), [copy]: LINE('bell') }, { [copy]: LINE('bell') }]) {
      const { dir } = await plain(`copy-turns-${Object.keys(notes).length}`, { ...notes, 'Harbour.md': LINE('cup'), [open]: LINE('mug') }, { items: ['note:Tide.md'] });
      const turns = ['bell', 'cup', 'mug'].map((word, i) => ({ id: word, by: 'claude', at: `2026-05-01T10:0${i}:00Z`, text: `It says: "${LINE(word).trim()}"` }));
      assert.deepEqual((await filterPriorTurnsForPrivacy(dir, { id: 'c-1', turns }, turns)).allowed.map((x) => x.id), ['cup', 'mug']);
    }
  });
  await check('an earlier answer goes along when the note it quotes is open, whatever the rules are about: all your folders, one of them, or a note', async () => {
    const copy = 'Harbour.sync-conflict-20260501-101010-ABCDEFG.md', notes = { ...SPACED, 'Lent/Sub/Oil.md': LINE('oil'), 'Harbour.md': LINE('cup'), [copy]: LINE('mug') }, { dir, may } = await plain('any-turns', notes, {});
    const words = Object.values(notes).map((line) => /The (\w+)/.exec(line)[1]), turns = words.map((word, i) => ({ id: word, by: 'claude', at: `2026-05-01T10:0${i}:00Z`, text: `It says: "${LINE(word).trim()}"` }));
    const left = async () => (await filterPriorTurnsForPrivacy(dir, { id: 'c-1', turns }, turns)).allowed.map((x) => x.id), listed = async () => (await getNotesPrivacy(dir)).folders.map((x) => x.folder);
    await setFoldersAgentAccess(dir, [{ folder: '', allowAgents: false }]);
    assert.deepEqual([await left(), await listed()], [[], ['']], 'all your folders');
    await setAllowance(dir, 'note:Harbour.md'); assert.deepEqual(await left(), ['cup'], 'one note opened by itself');
    await setFoldersAgentAccess(dir, [{ folder: 'Lent', allowAgents: true }]); assert.deepEqual(await left(), ['plan', 'oil', 'cup'], 'and a folder');
    await setFoldersAgentAccess(dir, [{ folder: '', allowAgents: true }]); assert.deepEqual(await left(), words, 'all opened again');
    const some = ['note-folder:Lent', 'note-folder: Lent', 'note-folder:Lent/Sub', ...Object.keys(notes).map((rel) => `note:${rel}`)], all = ['note-folder:.', 'all:linked-notes', 'all:notes', 'all:memory'];
    for (const shut of [...all, ...some]) for (const open of [null, ...some]) {
      await fs.writeFile(path.join(dir, 'privacy', 'exclusions.json'), JSON.stringify({ version: 1, items: [rule(shut)], allow: open ? [rule(open)] : [] }));
      const want = []; for (const [i, rel] of Object.keys(notes).entries()) if (await may(rel)) want.push(words[i]);
      assert.deepEqual(await left(), want, `${shut} closed, ${open} opened`);
    }
  });
  await check('a list of rules is prepared once, and anew when it holds other rules than it did', () => {
    const items = [rule('note:Tide.md'), rule('note-folder:Lent')], asked = byName(items), may = (rel) => evaluateAgentAccess({ items }, rel).allowed && !matchExclusion({ items }, `note:${rel}`);
    assert.equal(may('Lent/Plan.md'), false);
    assert.equal(byName(items), asked);
    items.push(rule('note:Harbour.md')); assert.equal(may('Harbour.md'), false, 'one more');
    items[2] = rule('note:Cup.md'); assert.deepEqual([may('Harbour.md'), may('Cup.md')], [true, false], 'another one in its place');
    items[2].ref = 'note:Mug.md'; assert.deepEqual([may('Cup.md'), may('Mug.md')], [true, false], 'the same one about something else');
    items.length = 1; assert.deepEqual([may('Mug.md'), may('Lent/Plan.md'), may('Tide.md')], [true, true, false], 'fewer');
  });
  for (const outside of [false, true]) for (const [gone, stays] of [['', ' '], [' ', '']]) await check(`an older rule about two that differ in a space: ${outside ? 'another program' : 'the app'} moves the one with${gone ? '' : 'out'} it`, async () => {
    const { dir, root, may } = await plain(`space-${outside}${gone.length}`, SPACED, OLDER), moves = [[`${gone}Lent`, 'Spring', true], [`${gone}Tide.md`, 'Ebb.md', false]];
    if (outside) await learnNoteRules(dir);
    for (const [from, to, isFolder] of moves) { await fs.rename(path.join(root, from), path.join(root, to)); if (!outside) await updatePrivacyForMove(dir, from, to, isFolder); }
    if (outside) await learnNoteRules(dir);
    for (const rel of [`Spring/${gone ? 'Map' : 'Plan'}.md`, `${stays}Lent/${stays ? 'Map' : 'Plan'}.md`, 'Ebb.md', `${stays}Tide.md`]) assert.equal(await may(rel), false, rel);
  });

  await check('the rules of two computers are about the same notes', () => {
    for (const [a, b] of [[one, two], [two, one]]) {
      const joined = joinRules({ items: [rule(a('note:Café.md')), rule(a('note-folder:Été'))], allow: [] }, { items: [rule(b('note:Café.md'))], allow: [rule(b('note-folder:Été'))] });
      assert.deepEqual([joined.items.map((x) => sameName(x.ref)), joined.allow], [[sameName('note-folder:Été'), sameName('note:Café.md')], []]);
    }
  });
} finally {
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
console.log(`failed: ${failed}`);
process.exitCode = failed ? 1 : 0;
