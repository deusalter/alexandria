// A reader's invented vault, for the temporary ten-book archive on the picture runner.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { png, pdf, wav } from './vault-of-everything.mjs';
import { importObsidianVault } from '../../server/notes/obsidian.mjs';
import { createProject } from '../../server/scholar/notes.mjs';

const project = 'The Tidal Atlas';
const shelves = {
  [project]: 'Research|Characters|Places|Plot|Drafts|Research/Charts|Research/Charts/Admiralty|Research/Charts/Admiralty/Estuaries|Characters/The pilots|Characters/The council|Places/Inland|Places/On the river|Plot/First voyage|Plot/Return|Drafts/Cut pages|Drafts/Endings|Research/Letters|Research/Ships|Research/Tide tables',
  'Field books': 'Outer banks|Marshes|Waterways|Hills|Northern roads|Coves|Cliffs|Caves|Headlands|Island walks',
  'Reading': 'Poetry|Voyages|Fiction|Natural history|Essays|Old maps|Drama|Translations|Philosophy|Collected letters',
  'Commonplace': 'Names|Fragments|Lines to keep|Dreams|Phrases|Riddles|Epigraphs|Beginnings|Ends',
  'Correspondence': 'Letters sent|Replies|Unsent|Postcards|At sea|In town|At home',
  'Weather': 'Spring|Summer|Autumn|Winter|Storms|Floods|Ice',
  'Workroom': 'Ink|Paper|Types|Prints|Bindings|Proofs',
  'Other stories': 'The Green Hotel|Orchard Street|A Fine Thread|Hearth|The Fifth Bell|Skylark|Thin Air',
  'Botany': 'Seeds|Grasses|Seaweed|Trees|Flowers|Ferns',
};
const part = s => s.split('|');
const starts = part('A letter from|A crossing at|The last boat to|A house near|Signals from|Returning to|Ink studies of|A walk past|Sailing to|A detour round|The bells of|After rain at|Lanterns at|Watching|The long road to|An old name for|A sketch of|Low water at|A warning from|The wreck off');
const ends = part('in June|before the flood|by night|in the fog|at dawn|in winter|in the dry season|under sail|after the fire|at noon|in spring|at dusk|in a headwind|on market day|in snow|at first light|in October|from memory|on the way home|at high water');
const places = part('Rook Island|Marble Quay|Silver Strand|Beacon Hill|Gannet Point|Finch Harbour|Starling Bay|Eastmere|Blackthorn|The Narrows|Bell Marsh|Crow Sound|The Shallows|Oyster Bank|Little Haven|Dove Sound|Windmill Reach|White Rock|The Breakers|Widow Creek');
const people = part('Mara Venn|Jonas Crow|Ivo Fell|Simeon Rust|Ellis Pike|Ruth Finch|Sylvie Dale|Ada Bell|Oliver Harrow|Agnes Dean|Kit Moss|Nora Vale');
const verbs = part('found a letter in the lining of a coat|waited on the slip until the lamps went out|heard the sound of oars beyond the wall|came home with a copper nail in one pocket|drew a second island in the margin|had never seen the channel so narrow|kept the first map rolled inside a sleeve|looked for the ferry without much hope|left a mark in chalk on the bottom step|sent a parcel back with the pilot|counted the windows on the far bank');
const detail = part('The tide had gone out so far that the children walked across the bay to school.|A pair of turnstones worked the stony edge of the river.|On the chart the wall was a solid black line, straight as a ruler.|By morning the road was under water again.|The mill lay empty apart from a loft of pigeons.|One lamp still burned in the long room above the shop.|The door was blue when I knew it. Someone has painted it white.|The ferryman kept his watch ten minutes fast.|There is a second name for this point in the parish register.');
function passage(i) {
  const name = people[i % people.length], where = places[Math.floor(i / 3) % places.length];
  return name + ' ' + verbs[i % verbs.length] + '. ' + detail[i % detail.length] + ' I remember the first day at ' + where + ' differently. ' + detail[(i + 4) % detail.length];
}
function long(i) {
  const words = [];
  for (let j = 0; words.length < 20000; j++) words.push(...passage(i + j).split(' '));
  return words.slice(0, 20000).map((w, n) => n && n % 95 === 0 ? '\n\n' + w : w).join(' ');
}
function write(root, file, body) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, body);
}
function make(vault) {
  const folders = Object.entries(shelves).flatMap(([root, s]) => part(s).map(f => root + '/' + f));
  const inside = folders.filter(f => f.startsWith(project + '/')).length;
  const notes = [];
  for (let i = 0; i < 4000; i++) {
    const folder = i < 400 ? folders[0] : i < 1333 ? folders[1 + (i - 400) % (inside - 1)] : folders[inside + (i - 1333) % (folders.length - inside)];
    const k = i * 7919 % 8000;
    let name = starts[k % 20] + ' ' + places[Math.floor(k / 20) % 20] + ' ' + ends[Math.floor(k / 400)];
    if (i === 0) name = 'The river at half tide';
    if (i === 1) name = 'A pilot’s account of the winter flood';
    if (i === 400) name = 'Mara Venn';
    if (i === 401) name = 'Crow Sound';
    notes.push({ folder, name });
  }
  const link = n => '[[' + notes[n].name + ']]';
  for (const [i, { folder, name }] of notes.entries()) {
    const see = i % 31 === 0 && i < 1333 ? 0 : i % 19 === 0 ? 400 : (i + 1) % 4000;
    let body = (i % 4 ? '' : '---\ntags: [coast, log]\nstatus: open\n---\n\n') +
      passage(i) + '\n\nSee ' + link(see) + ' and ' + link((i * 17 + 77) % 4000) + '.\n\n' + passage(i + 139);
    if (i === 0) body = '---\naliases: [Half tide]\ntags: [atlas, soundings]\nplace: Crow Sound\nsurveyed: 1873-03-11\nstatus: To check\n---\n\nAt half tide every post makes a second, thinner line in the water. [[Mara Venn]] calls the two lines the hours of the river.\n\n![[Plates/Estuary 1.png|480]]\n\n## The lower reach\n\nThe north bank of [[Crow Sound]] has moved since the winter flood. Look again at ' + link(1) + '.\n\n![[Plates/Estuary 2.png|310]]\n\n![[Plates/Missing.png|290]]';
    if (i === 400) body = '---\nrole: Pilot\nage: 34\nhome: Crow Sound\ntags: [atlas, crew]\n---\n\nMara knows the channels under the new wall. Nobody has asked how.\n\nAt dawn the pilot takes a second bearing on [[The river at half tide]].\n\n## What nobody knows\n\nThe new soundings at [[Crow Sound]] are in the hand of a man lost at sea ten years ago.';
    if ([1, 188, 790, 1325, 2050, 3441].includes(i)) body = long(i) + '\n\nSee ' + link(0) + '.';
    if (i > 1 && i < 400) body += '\n\n![[Plates/Estuary ' + (i + 1) + '.png|360]]';
    write(vault, folder + '/' + name + '.md', body + '\n');
  }
  const images = Array.from({ length: 10 }, (_, i) => png(620 + i * 8, 270 + i * 16));
  for (let i = 1; i <= 400; i++) write(vault, 'Plates/Estuary ' + i + '.png', images[i % images.length]);
  for (let i = 1; i <= 100; i++) {
    write(vault, 'Plates/Tides ' + i + '.pdf', pdf());
    write(vault, 'Plates/Water ' + i + '.wav', wav());
  }
  for (let n = 1; n <= 30; n++) {
    const title = starts[n % 20] + ' ' + places[(n * 3 + Math.floor(n / 20)) % 20];
    const body = Array.from({ length: 12 + n * 7 % 26 }, (_, j) => passage(37 * n + j)).join('\n\n');
    write(vault, project + '/Chapters/' + String(n).padStart(2, '0') + ' ' + title + '.md', '# ' + title + '\n\n' + body + '\n');
  }
  return folders.length + Object.keys(shelves).length + 2;
}
export async function prepare(dir) {
  const vaultPath = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fixture-'));
  try {
    const folders = make(vaultPath);
    const r = await importObsidianVault(dir, { vaultPath, folders: [
      { path: '', action: 'notes', allowAgents: true },
      { path: project + '/Chapters', action: 'manuscript', title: project, allowAgents: true },
    ] });
    const ms = r.manuscripts[0];
    if (r.notesImported !== 4000 || r.attachments !== 600 || ms?.chapters !== 30 || r.errors.length)
      throw Error('Import ' + JSON.stringify([r.notesImported, r.attachments, ms, r.skipped.length, r.errors.slice(0, 1)]));
    write(dir, 'manuscripts/' + ms.id + '/belongs.json', JSON.stringify({ folders: [project], showFirst: false }));
    await createProject(dir, { title: 'The soundings' });
    return { ms: ms.id, folders, importMs: r.ms };
  } finally { fs.rmSync(vaultPath, { recursive: true, force: true }); }
}
