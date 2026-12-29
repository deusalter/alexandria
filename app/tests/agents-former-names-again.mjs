#!/usr/bin/env node
// The names a private note and its folder had stay unsaid when they change more than once, in the app and outside it, at
// one moment, or while the app is closed; and when an open page takes such a name. Made-up notes only.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';

import { addMemoryEntry } from '../server/memory/index.mjs';
import { recordOutbound, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { followNoteRules, formerNames, learnNoteRules, movedInApp, notesNow } from '../server/notes/moved-outside.mjs';
import { setFoldersAgentAccess, updatePrivacyForMove } from '../server/notes/privacy.mjs';
import { createFolder, moveNoteOrFolder, trashPath } from '../server/notes/store.mjs';
import { check, checkAlone, drewOn, runChecks, TWO } from './helpers/former-names.mjs';

const inApp = (dir, from, to) => moveNoteOrFolder(dir, from, to, { updateLinks: false });
/** A page that names the folder and a note in it that nobody wrote. */
const MORE = 'Kept [[Shut/Unwritten]].\n\n```dataview\nLIST FROM "Shut"\n```';
const more = async ({ put, read }) => {
  put('Open/More.md', MORE);
  const hidden = async (when) => assert.doesNotMatch(await read('Open/More.md'), /shut|unwritten/i, `${when}: the folder`);
  await hidden('before');
  return hidden;
};

check('the folder is moved twice in the app, at once', async (o) => {
  const hidden = await more(o);
  await inApp(o.dir, 'Shut', 'Middle'); await inApp(o.dir, 'Middle', 'Later');
  await hidden('then'); await o.quiet('then');
});
check('the note is moved twice in the app, and then its folder', async (o) => {
  const hidden = await more(o);
  await inApp(o.dir, TWO[0], 'Shut/Plain.md'); await inApp(o.dir, 'Shut/Plain.md', 'Shut/Plainer.md'); await inApp(o.dir, TWO[1], 'Shut/Sums.xlsx'); await inApp(o.dir, 'Shut', 'Later');
  await hidden('then'); await o.quiet('then');
});
check('moved in the app while the names are being learnt', async (o) => {
  await setExclusion(o.dir, `note:${TWO[0]}`, true); await setExclusion(o.dir, `note:${TWO[1]}`, true); await setFoldersAgentAccess(o.dir, [{ folder: 'Shut', allowAgents: true }]);
  let on = true; const learning = (async () => { while (on) await learnNoteRules(o.dir); })();
  for (const [from, to] of [[TWO[0], 'Shut/Plain.md'], ['Shut/Plain.md', 'Shut/Plainer.md'], [TWO[1], 'Open/Sums.xlsx'], ['Shut', 'Later'], ['Later', 'Last']]) await inApp(o.dir, from, to);
  on = false; await learning;
  assert.doesNotMatch(await o.read(), /quince/i);
});
check('deleted, and then its folder is moved in the app', async (o) => {
  const hidden = await more(o);
  for (const rel of TWO) await trashPath(o.dir, rel);
  await inApp(o.dir, 'Shut', 'Later'); await hidden('at once'); await o.quiet('at once');
  await inApp(o.dir, 'Later', 'Last'); await hidden('again'); await o.quiet('again');
});
check('deleted, and then another program moves its folder', async (o) => {
  const hidden = await more(o);
  for (const rel of TWO) fs.rmSync(o.at(rel));
  await o.quiet('deleted'); fs.renameSync(o.at('Shut'), o.at('Later')); await hidden('then'); await o.quiet('then');
});
check('changed while its folder gets another name', async (o) => {
  const hidden = await more(o);
  fs.renameSync(o.at('Shut'), o.at('Later')); o.put('Later/Deep/Quincewood.md', 'The orchard has gone. '.repeat(9)); o.put('Later/Quince sums.xlsx', 'Other sums. '.repeat(7));
  await hidden('then'); await o.quiet('then');
});
check('the folder has another name, and then the notes in it', async (o) => {
  const hidden = await more(o);
  fs.renameSync(o.at('Shut'), o.at('Later')); await hidden('the folder');
  fs.renameSync(o.at('Later/Deep/Quincewood.md'), o.at('Later/Plain.md')); fs.renameSync(o.at('Later/Quince sums.xlsx'), o.at('Later/Sums.xlsx')); fs.renameSync(o.at('Later/Other.md'), o.at('Later/Else.md'));
  await hidden('the notes'); await o.quiet('the notes');
});
check('a closed folder with nothing in it', async (o) => {
  await createFolder(o.dir, 'Zebra'); await setFoldersAgentAccess(o.dir, [{ folder: 'Zebra', allowAgents: false }]);
  o.put('Open/More.md', 'Kept [[Zebra/Unwritten]].'); assert.equal(await o.read('Open/More.md'), 'Kept [[…]].');
  await inApp(o.dir, 'Zebra', 'Later'); assert.equal(await o.read('Open/More.md'), 'Kept [[…]].');
});
check('in the middle of a sentence', async (o) => {
  o.put('Open/More.md', 'The sums are in Quince sums.xlsx since May, and Shut/Deep/Quincewood is where the trees are.');
  fs.renameSync(o.at('Shut'), o.at('Later')); fs.renameSync(o.at('Later/Quince sums.xlsx'), o.at('Later/Plain.xlsx')); fs.rmSync(o.at('Later/Deep/Quincewood.md'));
  assert.equal(await o.read('Open/More.md'), 'The sums are in … since May, and … is where the trees are.');
  assert.equal(await o.call('read_passage', { ref: 'note:Shut/Quince sums.xlsx' }), await o.call('read_passage', { ref: 'note:Shut/Nowhere.xlsx' }));
  assert.equal(await o.call('search_archive', { query: 'Shut/Quince sums.xlsx' }), await o.call('search_archive', { query: 'Shut/Nowhere sums.xlsx' }));
});
/** The text of the private note, and what it was called, at `rel`. */
const unread = async (o, rel, when) => { assert.doesNotMatch(await o.call('read_passage', { ref: `note:${rel}` }), /orchard/, when); await o.quiet(when); };
check('moved in the app, and at once by another program', async (o) => {
  const hidden = await more(o);
  await inApp(o.dir, 'Shut', 'Middle'); fs.renameSync(o.at('Middle'), o.at('Later')); await unread(o, 'Later/Deep/Quincewood.md', 'the folder'); await hidden('the folder');
  fs.renameSync(o.at('Later/Deep/Quincewood.md'), o.at('Open/Plain.md')); await o.read(); await inApp(o.dir, 'Open/Plain.md', 'Open/Plainer.md'); await unread(o, 'Open/Plainer.md', 'the note');
});
check('closed, and moved in the app before anything was learnt', async (o) => {
  const { stop } = followNoteRules(o.dir, new EventEmitter()); await stop(); fs.rmSync(`${o.dir}/.alexandria/note-prints.json`);
  await inApp(o.dir, 'Shut', 'Later'); await unread(o, 'Later/Deep/Quincewood.md', 'then');
});
check('another private note takes the name one had, and that one is opened', async (o) => {
  for (const [name, text] of [['Alphawood', 'About the first garden. '], ['Betawood', 'About the second garden. ']]) { o.put(`Open/${name}.md`, text.repeat(5)); await setExclusion(o.dir, `note:Open/${name}.md`, true); }
  o.put('Open/More.md', 'Kept [[Betawood]].'); assert.equal(await o.read('Open/More.md'), 'Kept [[…]].');
  await inApp(o.dir, 'Open/Alphawood.md', 'Open/Gamma.md'); await inApp(o.dir, 'Open/Betawood.md', 'Open/Alphawood.md');
  await setExclusion(o.dir, 'note:Open/Gamma.md', false); assert.match(await o.read('Open/Gamma.md'), /first garden/);
  assert.equal(await o.read('Open/More.md'), 'Kept [[…]].');
});
check('there and back again', async (o) => {
  await inApp(o.dir, 'Shut', 'Zebra'); o.put('Open/More.md', 'Kept [[Zebra/Unwritten]].'); await inApp(o.dir, 'Zebra', 'Shut');
  assert.equal(await o.read('Open/More.md'), 'Kept [[…]].'); await o.quiet('back');
});
for (const [how, rel] of [['with its name', TWO[0]], ['with its name in other letters', 'Shut/deep/QUINCEWOOD.md']]) {
  check(`a new open page ${how}`, async (o) => {
    await setFoldersAgentAccess(o.dir, [{ folder: 'Shut', allowAgents: true }]);
    const { silent, turnOf, kept } = await drewOn(o.dir, o.call, `note:${TWO[0]}`, 'The orchard behind the house.');
    await setFoldersAgentAccess(o.dir, [{ folder: 'Shut', allowAgents: false }]); await silent('closed');
    fs.renameSync(o.at('Shut'), o.at('Later')); await silent('its folder');
    o.put(rel, 'Open, and written later.');
    await setFoldersAgentAccess(o.dir, [{ folder: 'Shut', allowAgents: true }]);
    await o.named(/^Kept \[\[…\]\], \[\[Shut\/Deep\/Quincewood\|/); // the private one is still called that, elsewhere
    assert.match(await o.read(rel), /^Open, and written later\./);
    assert.match(await o.call('list_notes', { folder: 'Shut' }), /quincewood/i);
    await silent('a page with its name');
    assert.equal(await kept(await turnOf()), 1, 'a turn about the new page');
  });
}
for (const [how, step] of [['the clock is set back', -60_000], ['the clock stands still', 0]]) checkAlone(`moved while ${how}`, async (o) => {
  for (const [name, text] of [['Alphawood', 'About the first garden. '], ['Betawood', 'About the second garden. ']]) { o.put(`Open/${name}.md`, text.repeat(5)); await setExclusion(o.dir, `note:Open/${name}.md`, true); }
  const hidden = async (when, second = '…') => assert.equal(await o.read('Open/More.md'), `Kept [[…]], [[${second}]] and [[…]].`, when), clock = Date.now, at = clock() + 1000; let n = 0;
  o.put('Open/More.md', 'Kept [[Zebra/Unwritten]], [[Tempwood]] and [[Betawood]].'); Date.now = () => at + step * n;
  try {
    for (const [from, to] of [['Shut', 'Zebra'], ['Zebra', 'Shut'], ['Open/Alphawood.md', 'Open/Tempwood.md'], ['Open/Betawood.md', 'Open/Alphawood.md'], ['Open/Tempwood.md', 'Open/Betawood.md']]) { n += 1; await inApp(o.dir, from, to); }
    await hidden('there and back, and two that change places');
    await inApp(o.dir, 'Open/Betawood.md', 'Open/Gamma.md'); n += 1; await inApp(o.dir, 'Open/Alphawood.md', 'Open/Betawood.md'); n += 1; await inApp(o.dir, 'Open/Betawood.md', 'Open/Delta.md');
    await setExclusion(o.dir, 'note:Open/Gamma.md', false); assert.match(await o.read('Open/Gamma.md'), /first garden/); await hidden('one is opened, and the other had its name', 'Tempwood');
  } finally { Date.now = clock; }
});
for (const when of ['before the note is moved', 'before its rule is moved']) checkAlone(`the names are learnt ${when}, and another program moves it on`, async (o) => {
  const done = await movedInApp(o.dir, 'Shut', 'Zebra', true); if (/note/.test(when)) await learnNoteRules(o.dir);
  fs.renameSync(o.at('Shut'), o.at('Zebra')); if (/rule/.test(when)) await learnNoteRules(o.dir);
  await updatePrivacyForMove(o.dir, 'Shut', 'Zebra', true); await done();
  const clock = Date.now, hidden = await (async () => { o.put('Open/More.md', MORE); return async (when) => assert.doesNotMatch(await o.read('Open/More.md'), /shut|unwritten/i, `${when}: the folder`); })();
  try { Date.now = () => clock() + 70_000; await learnNoteRules(o.dir); await o.quiet('a minute later'); await hidden('a minute later'); } finally { Date.now = clock; }
  fs.renameSync(o.at('Zebra'), o.at('Later')); await o.quiet('moved on'); await unread(o, 'Later/Deep/Quincewood.md', 'moved on'); await hidden('moved on');
});
check('another program lets a private note and an open one change places', async (o) => {
  for (const name of ['Plain', 'Chosen']) {
    const mine = `Open/${name}wood.md`, open = `Open/${name}.md`; o.put(mine, `The orchard of ${name}. `.repeat(6)); o.put(open, `Nothing to hide in ${name}. `.repeat(5)); await setExclusion(o.dir, `note:${mine}`, true);
    if (name === 'Chosen') { await setExclusion(o.dir, `note:${open}`, true); await learnNoteRules(o.dir); await setExclusion(o.dir, `note:${open}`, false); await setAllowance(o.dir, `note:${open}`, true); }
    assert.match(await o.read(open), /Nothing to hide/); await learnNoteRules(o.dir);
    fs.renameSync(o.at(mine), o.at('x')); fs.renameSync(o.at(open), o.at(mine)); fs.renameSync(o.at('x'), o.at(open));
    for (const rel of [mine, open]) assert.doesNotMatch(await o.read(rel), /orchard/, `${name}: ${rel}`);
  }
});
check('rules about days are no reason to learn the names again', async (o) => {
  const index = new EventEmitter(), { stop } = followNoteRules(o.dir, index), file = `${o.dir}/.alexandria/note-prints.json`, rest = () => new Promise((next) => setTimeout(next, 500));
  await rest(); const before = fs.statSync(file).mtimeMs, now = await notesNow(o.dir);
  for (const day of ['h-2026-05-01', 'h-2026-05-02']) { await setExclusion(o.dir, day, true); index.emit('notes-or-rules', 'privacy/exclusions.json'); }
  await rest(); assert.deepEqual([fs.statSync(file).mtimeMs, await notesNow(o.dir)], [before, now]);
  await setExclusion(o.dir, 'note:Open/Links.md', true);
  const learnt = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).files['Open/Links.md']; } catch { return null; } };
  for (let i = 0; i < 40 && !learnt(); i++) await rest();
  assert.ok(learnt()); await stop();
});
check('another program holds what was written down for a moment', async (o) => {
  const hidden = await more(o); await inApp(o.dir, 'Shut', 'Later'); const read = fs.promises.readFile; let held = 0;
  fs.promises.readFile = async (file, ...rest) => { if (String(file).startsWith(o.dir) && /note-prints/.test(file) && (held += 1) % 3) throw Object.assign(new Error('held'), { code: 'EBUSY' }); return read(file, ...rest); };
  try { await hidden('held'); await o.quiet('held'); fs.renameSync(o.at('Later'), o.at('Last')); await hidden('moved on'); await o.quiet('moved on'); } finally { fs.promises.readFile = read; }
  assert.ok(held > 3);
});
check('what was written down of the names is damaged', async (o) => {
  await inApp(o.dir, 'Shut', 'Later'); const file = `${o.dir}/.alexandria/note-prints.json`, was = JSON.parse(fs.readFileSync(file, 'utf8'));
  Object.assign(was.was, { 'Shut/None.md': [], 'Shut/Number.md': [[123, 1]], 'Shut/When.md': [['Later/When.md', 'then']], 'Shut/Null.md': null }); was.foldersWas.Old = [[]]; was.seen.push(7, null); was.folders.push({}); was.files['Later/None.md'] = null;
  fs.writeFileSync(file, JSON.stringify(was)); await o.quiet('read again'); await inApp(o.dir, 'Later', 'Later still'); await o.quiet('moved again');
  assert.doesNotMatch(JSON.stringify((({ was, foldersWas }) => [was, foldersWas])(JSON.parse(fs.readFileSync(file, 'utf8')))), /null|then|\[\]/);
});
check('a name with an accent, however it is written', async (o) => {
  const one = 'Verg\u00E9/\u00D6l.md', two = one.normalize('NFD');
  o.put(one, 'The olive press by the river. '.repeat(6)); assert.match(await o.read(one), /olive/);
  const turns = [await drewOn(o.dir, o.call, `note:${one}`, 'The olive press by the river.')];
  await setFoldersAgentAccess(o.dir, [{ folder: 'Verg\u00E9', allowAgents: false }]); await turns[0].silent('closed');
  const { id } = await recordOutbound(o.dir, { agent: 'claude', items: [{ kind: 'linked-note', ref: `note:${two}`, title: 'Oil', text: 'The olive press by the river.' }] });
  await inApp(o.dir, 'Verg\u00E9', 'Later'); await turns[0].silent('moved');
  assert.equal(await turns[0].kept({ id: 'turn-2', by: 'claude', text: 'Fruit trees.', at: new Date().toISOString(), outboundId: id }), 0, 'the other spelling');
  const { former, folders } = await formerNames(o.dir);
  assert.deepEqual([former.map((x) => x.now), folders.map((x) => x.was)], [[['Later/\u00D6l.md']], ['Verg\u00E9']]);
});
check('what an agent remembers of the folder', async (o) => {
  await setFoldersAgentAccess(o.dir, [{ folder: 'Shut', allowAgents: true }]);
  await addMemoryEntry(o.dir, 'claude', { claim: 'Someone keeps a zebrawood orchard.', evidence: [{ ref: 'note-folder:Shut' }], sure: 0.6 }, { stands: true });
  assert.match(await o.call('list_own_memory', {}), /zebrawood/, 'while it is open');
  await setFoldersAgentAccess(o.dir, [{ folder: 'Shut', allowAgents: false }]); await o.read(); await inApp(o.dir, 'Shut', 'Later');
  assert.doesNotMatch(await o.call('list_own_memory', {}), /zebrawood/);
});
check('everything is private but one folder', async (o) => {
  await setExclusion(o.dir, 'all:linked-notes', true); await setAllowance(o.dir, 'note-folder:Open', true); await setExclusion(o.dir, 'note-folder:Shut', false);
  const quiet = async (when) => { const now = await o.read(); assert.match(now, /^Kept \[\[…/); assert.doesNotMatch(now + await o.call('list_notes', { folder: 'Open' }) + (await o.call('search_archive', { query: 'orchard' })), /quince/i, when); };
  await quiet('before'); fs.renameSync(o.at(TWO[0]), o.at('Open/Plain.md')); fs.rmSync(o.at(TWO[1]));
  await quiet('moved into the open folder'); assert.doesNotMatch(await o.call('read_passage', { ref: 'note:Open/Plain.md' }), /orchard/);
});
check('private by itself in a folder you opened', async (o) => {
  o.put('Open/Zebrawood.md', 'Something about a garden. '.repeat(6)); o.put('Open/More.md', 'Kept [[Zebrawood]].');
  await setExclusion(o.dir, 'all:linked-notes', true); await setAllowance(o.dir, 'note-folder:Open', true); await setExclusion(o.dir, 'note:Open/Zebrawood.md', true); assert.equal(await o.read('Open/More.md'), 'Kept [[…]].');
  fs.renameSync(o.at('Open/Zebrawood.md'), o.at('Open/Plain.md')); assert.equal(await o.read('Open/More.md'), 'Kept [[…]].');
  assert.equal(await o.call('read_passage', { ref: 'note:Open/Zebrawood.md' }), (await o.call('read_passage', { ref: 'note:Open/Nowhere.md' })).replaceAll('Nowhere', 'Zebrawood'));
});
check('the app is closed a moment after a folder was', async (o) => {
  const { stop } = followNoteRules(o.dir, new EventEmitter()); o.put('Late/Diary.md', 'About the harvest of that year. '.repeat(4)); await new Promise((next) => setTimeout(next, 300));
  await setFoldersAgentAccess(o.dir, [{ folder: 'Late', allowAgents: false }]); await stop();
  fs.renameSync(o.at('Late'), o.at('Open/Late')); assert.doesNotMatch(await o.call('read_passage', { ref: 'note:Open/Late/Diary.md' }), /harvest/);
});

await runChecks();
