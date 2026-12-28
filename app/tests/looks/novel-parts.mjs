// library empty do=tests/looks/novel-parts.mjs
import fs from 'node:fs';
import path from 'node:path';
import { exportManuscriptEpub } from '../../server/export/epub.mjs';
import { importEpubBuffer } from '../../server/epub.mjs';
import { wordNote } from '../../ui/studio/word-note.js';

const book = 'The Outgoing Tide', author = 'Avery Quill';
const parts = ['Coast', 'Inland', 'Return'];
const names = 'The Last Ferry|Firelight|The Second Key|Salt|A House with Two Doors|Earthworks|The Evening Tide|A Letter from the Pilot|Field Notes|The Boatman|Sails|The Unpaid Fare|The Buoy|Across the Flats|Crows|Winter Lodgings|A Compass|Butterflies|The Watch|Elderflower|Evening Paper|Mile End|The Trouble with the Map|The Quay|Postmarks|Telling Time|The Longest Way Back to the Place We Had Left Behind|The Return Ticket|Low Water|Mercury|The Rival|Seven Bells|Sunday|Moorings|A Second Crossing|October|On the Bridge|The Next Tide|The Night Ferry|Home'.split('|');
const part = i => i < 13 ? 0 : i < 27 ? 1 : 2;
const passages = [
  'The ferry had gone. On the quay a child was walking patiently around a puddle, holding one end of a string. The other end ran all the way to the lamp above the ticket office.',
  'In the narrow street behind the inn we found a man selling maps. He had drawn them himself from memory, and none showed the way to the station. He offered to put it in for another penny.',
  '“It is a question of where you stand,” Nell said. She turned the paper over and began drawing on the back, her pencil following the shadow of her hand.',
  'From the upper window I could see the steps leading down to the water. Somebody had painted a number on each of them. Before long I could see only the top three.',
  'The tide brought in a little wooden horse. For a long while it held its head above the water, then it went under without a sound.',
  'We had come this far without a word of the letter. Now, with no one near enough to hear us, she reached into the pocket of her coat and brought it out.',
  'We read the letter twice. At the bottom, in a different hand, was a small drawing of a bird in flight. I had seen it once before on the wall of a waiting room.',
  'There was still time. The ticket office would open at six, and in the hour that remained we could walk the whole length of the harbour and back again.'
];
const chapters = names.map((name,i) => [
  ...(i ? ['The ledger for day ' + (i+1) + ' lay open on the table.'] : []),
  ...Array.from({length: 8}, (_,j)=>passages[(i+j)%8]),
  ...(i===0 ? ['*Wait for the tide.*','***','Two lines in **blue ink** ran across the page.','*The salt in the air,  \nThe sand in my shoes.*'] : []),
  i===39 ? 'We were home at last.' : 'I put ticket number ' + (i+1) + ' in my pocket.'
].join('\n\n'));

const note = wordNote(0, 'Editor', '2020-05-03T12:00:00Z', 'Check the crossing.');
chapters[3] += '\n\nThe '+note.start+'ferry'+note.end+' stopped.';
chapters[7] += '\n\n> Dear Nell,\n> I kept the letter.\n> Yours, Robin'.replaceAll('\n','  \n');
chapters[10] += '\n\n| The wind was fair,\n| The sea was still.';
chapters[17] += '\n\nAt the gate.[^1]\n\n[^1]: The old ferry gate.';
const id = 'ms-tide';
const meta = {
  id, title:book, byline:author, kind:'novel',
  parts:parts.map((title,i)=>({n:i+1,title})),
  chapters:names.map((title,i)=>({title,n:i+1,part:part(i)+1,file:(i+1)+'.md'})),
};
export function writeNovel(dir) {
  const root=path.join(dir,'manuscripts',id);
  fs.mkdirSync(root,{recursive:true});
  fs.writeFileSync(path.join(root,'manuscript.json'),JSON.stringify(meta));
  chapters.forEach((s,i)=>fs.writeFileSync(path.join(root,meta.chapters[i].file),s));
  return {meta,chapters};
}
export async function prepare(dir) {
  writeNovel(dir);
  const epub = await exportManuscriptEpub(dir,id);
  await importEpubBuffer(dir,epub.buffer,epub.filename);
}
export default async ({page,dir})=>{
  const work=fs.readdirSync(path.join(dir,'books')).find(n=>n.startsWith('w-'));
  await page.evaluate(work=>{location.hash='#reader/'+work;},work);
  await page.waitForFunction(()=>!!window.AX?.state.page?.flow?.active);
  await page.keyboard.press('c');
  const rows=page.locator('.page-panel .pp-row.pp-part');
  await rows.first().waitFor();
  if(await rows.count()!==3 || await rows.locator('.pp-n').count() ||
      (await rows.first().locator('.pp-t').textContent())!=='Part 1 · Coast') throw Error('Part and chapter numbers mixed');
  await rows.first().locator('.pp-p').waitFor();
};
