// Fifty paragraphs of The Winter Post. Each row gives a note, a passage worth
// reading beside it, and four ordinary paragraphs where the margin should stay clear.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { marginNote } from '../server/connections/margin.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { closeNoteIndex, syncNoteIndex } from '../server/notes/index-db.mjs';
import { winter } from './looks/quiet-margin.mjs';

const scenes = [
  ['The crossing', 'The brass key with the scarlet wool opens the ferry office on the far bank.',
    'Inside was the brass key to the ferry office. There was still a thread of scarlet wool in the bow.',
    'She put the key away.', 'There was ice on the ferry rail.', 'Emil came in with a scarlet nose.', 'The office was shut.'],
  ['Postmark', 'The violet postmark belongs to the sorting room in Larch Street.',
    'The violet postmark could only have been put there in the sorting room on Larch Street.',
    'A violet cloud passed over the roof.', 'Sorting was done for the day.', 'He left the room.', 'The postmark had run.'],
  ['Weather', 'The river gauge at Rill Bridge broke during the October thaw.',
    'During the October thaw Emil had crossed Rill Bridge to read the river gauge.',
    'She looked across the river.', 'It was colder than October.', 'They would have a thaw.', 'The bridge was empty.'],
  ['Night boat', 'A canvas hood hides the green lantern on the night boat.',
    'She recognised the night boat by its green lantern and the tear in the canvas hood.',
    'His collar was green.', 'The boat was late.', 'The night had changed him.', 'There was no lantern.'],
  ['Debts', 'The grocer records unpaid candles in a ledger bound in calfskin.',
    'The grocer reached for the calfskin ledger and drew a line through the unpaid candles.',
    'Alma had nothing left.', 'Two candles burned in the window.', 'The grocer coughed.', 'The ledger was gone.'],
  ['Ticket', 'A punch shaped like a crescent stamps the tickets for soldiers.',
    'The soldiers held out their tickets and Alma took the crescent punch from its hook.',
    'They had no tickets.', 'She had been told to expect soldiers.', 'The moon was thin.', 'He made a fist.'],
  ['Missing mail', 'The leather satchel was recovered from the reeds below the lime kiln.',
    'There in the reeds below the lime kiln lay a torn leather satchel.',
    'A leather glove floated past.', 'The reeds bent westward.', 'He burnt the letters.', 'Nobody had come.'],
  ['Marta', 'Marta repairs the telegraph relay with a silver knitting needle.',
    'Marta pulled a silver knitting needle from the sleeve and tapped the telegraph relay.',
    'Marta was asleep.', 'Somebody had cut the telegraph wire.', 'She could hear the rain.', 'His hair was silver.'],
  ['Supper', 'Smoked haddock and pickled walnuts are served on the eve of the auction.',
    'On the eve of the auction they ate smoked haddock and pickled walnuts.',
    'The auction was over.', 'The plates were warm.', 'A man smoked by the door.', 'They took their time.'],
  ['Will', 'The solicitor sealed the codicil with blue wax and an ivory stamp.',
    'Under the blue wax of the codicil she saw the outline of the ivory stamp.',
    'The solicitor got up.', 'Emil turned blue.', 'All she needed was a stamp.', 'He heard the bell.'],
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-margin-'));
const { root, id } = await winter(dir);
const put = (name, text) => fs.writeFileSync(path.join(root, 'memory/notes/The Winter Post', name + '.md'), text);
const ask = (text, open) => marginNote(root, { ref: id + '/01', text, open, signal: new AbortController().signal });
try {
  for (const [name, words] of scenes) put(name, words);
  put('Agent', '---\nby: Claude Code\n---\nCopper shutters hid the ruined observatory.');
  put('Changes', 'A sealed envelope under the velvet cushion.');
  const asked = path.join(root, 'manuscripts', id, 'asked');
  fs.mkdirSync(asked);
  fs.writeFileSync(path.join(asked, 'a-0001.json'), JSON.stringify({ changes: [{ state: 'made', path: 'The Winter Post/Changes.md' }] }));
  await syncNoteIndex(root);
  let kept = 0, shown = 0;
  for (const [name, words, good, ...ordinary] of scenes) {
    for (const text of [good, ...ordinary]) {
      const item = await ask(text);
      if (!item) continue;
      shown++;
      if (text === good && item.title === name && words.includes(item.excerpt)) kept++;
      else console.error({ text, item });
    }
  }
  assert.deepEqual({ kept, shown }, { kept: 10, shown: 10 });
  assert.equal(await ask('Copper shutters hid the ruined observatory.'), null);
  assert.equal(await ask('A sealed envelope under the velvet cushion.'), null);
  const target = (await ask(scenes[1][2])).ref;
  const synced = path.join(asked, 'a-0002.json');
  fs.writeFileSync(synced, JSON.stringify({ changes: [{ state: 'making', path: target.slice(5) }] }));
  assert.equal(await ask(scenes[1][2]), null);
  fs.writeFileSync(synced, JSON.stringify({ changes: [] }));
  fs.writeFileSync(path.join(asked, 'a-0003.json'), '{');
  assert.equal((await ask(scenes[1][2]))?.ref, target);
  const rare = 'Saffron ribbons bound the vanished lighthouse keeper’s porcelain compass beneath crimson magnolias.';
  fs.writeFileSync(path.join(asked, 'a-0004.json'), '{"changes":{}}');
  put('Another map', '---\nAuthor: Claude Code\n---\n' + rare);
  put('A map', rare);
  put('The compass', rare.replace('crimson magnolias', 'the magnolias'));
  await syncNoteIndex(root);
  await setExclusion(root, 'note:The Winter Post/A map.md', true);
  assert.equal((await ask(rare))?.ref, 'note:The Winter Post/The compass.md');
  assert.equal((await ask(scenes[1][2], target)).content, scenes[1][1]);
  await setExclusion(root, target, true);
  assert.equal(await ask(scenes[1][2], target), null);
  await setExclusion(root, 'note-folder:The Winter Post', true);
  assert.equal(await ask(scenes[2][2]), null);
} finally {
  closeNoteIndex(root);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('failed: 0');
