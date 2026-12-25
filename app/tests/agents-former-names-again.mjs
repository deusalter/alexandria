#!/usr/bin/env node
// The names a private note and its folder had stay unsaid when they change more than once, in the app and outside it, at
// one moment, or while the app is closed; and when an open page takes such a name. Made-up notes only.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';

import { recordOutbound, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { followNoteRules, formerNames, learnNoteRules } from '../server/notes/moved-outside.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { createFolder, moveNoteOrFolder, trashPath } from '../server/notes/store.mjs';
import { check, drewOn, runChecks, TWO } from './helpers/former-names.mjs';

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
    await o.named(/^Kept \[\[…\]\], \[\[Shut\/Deep\/Quincewood\|/); // the private one is still called that, elsewhere
    assert.match(await o.read(rel), /^Open, and written later\./);
    assert.match(await o.call('list_notes', { folder: 'Shut' }), /quincewood/i);
    await silent('a page with its name');
    assert.equal(await kept(await turnOf()), 1, 'a turn about the new page');
  });
}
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
  await o.call('add_own_memory', { claim: 'Someone keeps a zebrawood orchard.', evidence: [{ ref: 'note-folder:Shut' }], sure: 0.6 });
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
