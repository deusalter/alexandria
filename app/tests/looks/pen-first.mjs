import fs from 'node:fs';
import path from 'node:path';

const id='ms-night-crossing';
export async function prepare(dir){
  const book=path.join(dir,'manuscripts',id);
  fs.mkdirSync(book,{recursive:true});
  fs.writeFileSync(path.join(book,'manuscript.json'),JSON.stringify({id,kind:'novel',title:'The Night Crossing',chapters:[{n:1,title:'The last boat',file:'01-last-boat.md'}]}));
  fs.writeFileSync(path.join(book,'01-last-boat.md'),`At the top of the quay, a lamp was burning. The glass was black with soot along one side and all its light fell on the steps.

A little boat knocked against the last rung.<!-- Check the tide table. --> No one had tied it up. At each rise of the water the brass rowlocks came level with the stones and then sank out of sight.

The ferry office was dark. The woman in the blue coat stepped out from the doorway. She had been there all along, one gloved hand folded over the other.

“Shall we go?”`);
}
export default async ({page,theme} )=>{
  await page.evaluate(id=>{location.hash='#studio/'+id+'/01'},id);
  await page.waitForSelector('.writing-page .cm-content .cm-line');
  await page.evaluate(()=>{const v=AX.state.page.view;v.dispatch({selection:{anchor:v.state.doc.toString().indexOf('At the top')}});v.focus()});
  await page.keyboard.type('By dusk. ');
  if(theme==='mordant')await page.waitForSelector('.m-leaves .m-tint[href]',{state:'attached',timeout:20000});
  await page.evaluate(()=>document.fonts.ready);
}
