import fs from 'node:fs';
import path from 'node:path';
import { syncNoteIndex } from '../../server/notes/index-db.mjs';
const groups = {
  People: ['Ansel Bell', 'Iris Venn', 'The keeper of the lights','Rose and the collector','The first mate','Keir Hart','Old Salt','Clara Moss','Jonas Crow','Ada Bell','Merrin Rose','Doctor Flint','The widow','Ruth Gold'],
  Places: ['Greywater Sound', 'The old ferry house','Crow Sound','Limekiln Pier','Eastmere','Marble Quay','The north wall','Dove Sound','Blackthorn','Finch Harbour','Little Haven','Bell Marsh','The Narrows'],
  Plot: ['At the wheel','The third bell','A change of course','After the storm','The dog returns','The signal','The first crossing','A death at sea','News from the cape','The lamp goes out'],
  History: ['The salt tax','1887, winter','The old chart','The island court','Before the first bridge','The fire at the docks','The loss of the Argo','The last regatta','The ferrymen'],
  Letters: ['To Ada, April', 'To Ada, June', 'To Finch, the night of the storm', 'From the pilot', 'From Finch, undated','The birthday card','A note under the door','To the harbourmaster'],
  'Leave here': ['A second ending', 'The mill at dusk','Early fragments','Monday','The long road','A question']
};
export async function prepare(dir) {
  function put(file, text) {
    const to = path.join(dir,'memory/notes/The North Passage',file + '.md');
    fs.mkdirSync(path.dirname(to),{recursive:true}); fs.writeFileSync(to,text);
  }
  for (const [name,notes] of Object.entries(groups)) for (const title of notes) put(title, 'The light is out at the east pier.');
  for (const folder of ['People','Places','Plot','History','Rules','Archive']) for (let i=0;i<40;i++) put(folder + '/Entry ' + i, folder);
  fs.writeFileSync(path.join(dir,'memory/notes/The North Passage/Iris Venn.md'), 'The last lighthouse keeper on [[Greywater Sound]]. The first to cross the ice in the winter of 1887.\n\n## The crossing\n\nIris keeps a spare key in the lining of the oilskin coat, sewn under a row of brass buttons. On the morning of the crossing the second button is gone.\n\n> A lamp will tell you where you are. It cannot tell you how far you have come.\n\n## By the east pier\n\nAt low tide, a flight of steps comes out of the sea. Twelve lead down to the sand. Iris counts thirteen.');
  await syncNoteIndex(dir);
}

export default async function({page}) {
  await page.evaluate(()=>{location.hash='#human-memory/f/The North Passage'});
  await page.waitForSelector('.fp-dir');
  await page.addStyleTag({url:'/ui/css/filing.css'});
  await page.evaluate(async data=>{
    const {putAwayPage}=await import('/ui/js/mind/put-away.js');
    const root='The North Passage', full=f=>root+'/'+f;
    const notes=Object.entries(data).flatMap(([f,ns])=>ns.map(title=>({title,folder:f==='Leave here'?'':full(f)})));
    document.querySelector('.nt-leaf').replaceChildren(putAwayPage({root,folders:['People','Places','Plot','History','Rules'].map(full),proposed:[full('Letters')],notes}));
  },groups);
  await page.locator('.pa-row').nth(1).hover();
}
