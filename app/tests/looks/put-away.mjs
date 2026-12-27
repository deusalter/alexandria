import fs from 'node:fs';
import path from 'node:path';
import { syncNoteIndex } from '../../server/notes/index-db.mjs';
export const project = 'The North Passage';
const groups = {
  People: ['Ansel Bell', 'Iris Venn', 'The keeper of the lights','Rose and the collector','The first mate','Keir Hart','Old Salt','Clara Moss','Jonas Crow','Ada Bell','Merrin Rose','Doctor Flint','The widow','Ruth Gold'],
  Places: ['Greywater Sound', 'The old ferry house','Crow Sound','Limekiln Pier','Eastmere','Marble Quay','The north wall','Dove Sound','Blackthorn','Finch Harbour','Little Haven','Bell Marsh','The Narrows'],
  Plot: ['At the wheel','The third bell','A change of course','After the storm','The dog returns','The signal','The first crossing','A death at sea','News from the cape','The lamp goes out'],
  History: ['The salt tax','1887, winter','The old chart','The island court','Before the first bridge','The fire at the docks','The loss of the Argo','The last regatta','The ferrymen'],
  Letters: ['To Ada, April', 'To Ada, June', 'To Finch, the night of the storm', 'From the pilot', 'From Finch, undated','The birthday card','A note under the door','To the harbourmaster'],
  'Leave here': ['A second ending', 'The mill at dusk','Early fragments','Monday','The long road','A question']
};
export async function prepare(dir) {
  const ms = 'ms-north-passage', work = path.join(dir, 'manuscripts', ms);
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'manuscript.json'), JSON.stringify({ id: ms, title: project, kind: 'novel', chapters: [] }));
  fs.writeFileSync(path.join(work, 'belongs.json'), JSON.stringify({ folders: [project], showFirst: true }));
  function put(file, text) {
    const to = path.join(dir,'memory/notes/The North Passage',file + '.md');
    fs.mkdirSync(path.dirname(to),{recursive:true}); fs.writeFileSync(to,text);
  }
  for (const [name,notes] of Object.entries(groups)) for (const title of notes) put(title, (name === 'Leave here' ? '' : '---\ntype: ' + name + '\n---\n') + 'The light is out at the east pier.');
  for (const folder of ['People','Places','Plot','History','Rules','Archive']) for (let i=0;i<40;i++) put(folder + '/Entry ' + i, folder);
  await syncNoteIndex(dir);
}

export default async function visit({ page }) {
  await page.evaluate(name => { location.hash = '#human-memory/f/' + name; }, project);
  await page.locator('.pa-open').click();
  await page.waitForSelector('.pa-index .pa-row');
  await page.mouse.move(10, 140);
}
