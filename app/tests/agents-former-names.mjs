#!/usr/bin/env node
// A private note that was deleted, or has another name now, is still linked by its old one from open pages. An agent
// reads, lists and finds those pages without that name. Made-up notes only.
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { streamAgentReply } from '../server/agents/cli.mjs';
import { setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { moveNoteOrFolder, trashPath } from '../server/notes/store.mjs';
import { check, drewOn, HIDDEN, LINKS, runChecks, TWO } from './helpers/former-names.mjs';

check('deleted by another program', async ({ at, quiet, again }) => {
  for (const rel of TWO) fs.rmSync(at(rel));
  await quiet('at once'); again(); await quiet('another agent');
});
check('thrown away in the app', async ({ dir, quiet }) => {
  for (const rel of TWO) await trashPath(dir, rel);
  await quiet('then');
});
check('private by itself, and thrown away', async ({ dir, quiet }) => {
  for (const rel of TWO) await setExclusion(dir, `note:${rel}`, true);
  await setExclusion(dir, 'note-folder:Shut', false); await quiet('each by itself', true);
  for (const rel of TWO) await trashPath(dir, rel);
  await quiet('then', true);
});
check('its folder has another name, twice', async ({ at, quiet, again }) => {
  fs.renameSync(at('Shut'), at('Later')); await quiet('once'); again();
  fs.renameSync(at('Later'), at('Open/Inside')); await quiet('twice');
});
check('the files have other names', async ({ at, quiet }) => {
  fs.renameSync(at(TWO[0]), at('Shut/Plain.md')); fs.renameSync(at(TWO[1]), at('Open/Plain.xlsx')); await quiet('by another program');
  fs.renameSync(at('Shut/Plain.md'), at('Shut/Plainer.md')); await quiet('once more');
});
check('moved in the app, where a link was not changed with it', async ({ dir, quiet }) => {
  await moveNoteOrFolder(dir, TWO[0], 'Shut/Plain.md', { updateLinks: false }); await quiet('the note');
  await moveNoteOrFolder(dir, 'Shut', 'Later', { updateLinks: false }); await quiet('its folder');
});
check('the app asks an agent before it has seen the new name', async ({ dir, at }) => {
  const sent = async () => { let got = ''; await streamAgentReply({ agent: 'claude', archiveDir: dir, prompt: `Earlier in this conversation:\n${LINKS}`, runner: async ({ prompt }) => { got = prompt; return 'Yes.'; } }); return got.split('\n').slice(1).join('\n'); };
  assert.equal(await sent(), HIDDEN, 'before');
  fs.renameSync(at('Shut'), at('Later')); assert.equal(await sent(), HIDDEN, 'its folder');
  fs.rmSync(at('Later/Deep/Quincewood.md')); assert.equal(await sent(), HIDDEN, 'deleted');
});
check('an earlier turn that drew on it, and what an agent remembers of it', async ({ dir, at, call, again }) => {
  await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: true }]);
  const { silent } = await drewOn(dir, call, `note:${TWO[0]}`, 'The orchard behind the house.');
  await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]); await silent('closed');
  fs.renameSync(at('Shut'), at('Later')); await silent('its folder'); again();
  fs.renameSync(at('Later/Deep/Quincewood.md'), at('Later/Plain.md')); await silent('the note');
  fs.rmSync(at('Later/Plain.md')); await silent('deleted');
});
check('what you open again is named again, by its old name too', async ({ dir, at, read, named }) => {
  fs.renameSync(at('Shut'), at('Later')); await read();
  await setFoldersAgentAccess(dir, [{ folder: 'Later', allowAgents: true }]); assert.equal(await named(/^Kept \[\[Quincewood\]\].*sums\.xlsx$/s), LINKS);
});
check('and so is one you open by itself', async ({ dir, at, read, named }) => {
  fs.renameSync(at(TWO[0]), at('Shut/Plain.md')); await read();
  await setAllowance(dir, 'note:Shut/Plain.md', true); await named(/^Kept \[\[Quincewood\]\]/);
});
check('an open page may have the name a private one had', async ({ at, put, read, named }) => {
  fs.rmSync(at(TWO[0])); await read(); put('Open/Quincewood.md', 'Open, and written later.');
  await named(/^Kept \[\[Quincewood\]\], \[\[…\]\]/);
});

await runChecks();
