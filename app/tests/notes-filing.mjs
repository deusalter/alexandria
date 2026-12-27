import fs from 'node:fs';
import path from 'node:path';
import { check, end, MS, open } from './helpers/novel.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { syncNoteIndex } from '../server/notes/index-db.mjs';

const root = 'The Salt Assize', where = p => root + '/' + p;
const a = await open({ notes: Object.fromEntries(Object.entries({
  'Places/The strand': 'Quayside ferryman by the harbour. [[Eastmere]]',
  'Places/Ferry house': 'Quayside ferryman at the harbour. [[Eastmere]]',
  'World/Toll': '#customs', 'World/Tariff': '#customs',
  'Other/People in 1920': 'An old register.',
  'Archive/History/Book': '#history', '2020 reports/Plans/Day': '#plans',
  'Secret/Cipher': '#cipher', 'Secret/Second': '#cipher',
}).map(([file, text]) => [where(file + '.md'), text])) });
await syncNoteIndex(a.dir);
const ask = (route, body) => a.call('POST', '/../../notes/' + route, body);
async function add(title, content, folder, more) {
  const r = await ask('file', { title, content, project: MS, folder: root, ...more });
  equal(r.status, 201, r.error);
  equal(r.note.path, where((folder ? folder + '/' : '') + title + '.md'), title);
  equal(a.note(r.note.path), content, 'verbatim');
  return r.note.path;
}
await check('a kind, the name of a template, a cast entry, local terms and a link', async () => {
  await add('Kite', '---\ntype: character\n---\n#customs', 'People', { cast: 'places' });
  await add('Fenn', '', 'People', { template: 'Character' });
  await add('Stern', '---\nType: character\n---', 'People');
  await add('The quay', '', 'Places', { cast: 'places', folder: '' });
  await add('The second toll', '#customs', 'World');
  await add('Night crossing', 'Quayside [[Eastmere]]', 'Places');
  await add('Ferry', 'The quayside ferryman left the harbour.', 'Places');
  await add('Uncertain', 'A vague thought.', '');
});
await check('ignore closed and retired folders and keep explicit locations', async () => {
  await setFolderAgentAccess(a.dir, where('Secret'), false);
  await add('Hidden', '#cipher', '');
  const closed = await a.call('GET', '/../../notes/filing?choices&folder=' + encodeURIComponent(where('Secret')));
  equal(closed.root, undefined, 'no folder control for a closed folder');
  await add('Gone', '#history', '');
  await add('Notes', '#plans', '');
  await add('Already placed', '#customs', 'Places', { folder: where('Places') });
  const r = await a.call('GET', '/../../notes/filing?choices&folder=' + encodeURIComponent(root));
  ok(r.folders.includes(where('People')) && !r.folders.some(f => /Secret|Archive|reports/.test(f)), JSON.stringify(r));
});
await check('a choice survives a binding edit and teaches the next note', async () => {
  const from = await add('Keeper', '#character', 'People');
  const to = where('World/Keeper.md');
  const r = await ask('move', { from, to, filing: {} });
  equal(r.status, 200, r.error);
  const put = await a.call('PUT', '/belongs', { folders: [root], showFirst: true });
  equal(put.status, 200, put.error);
  const saved = JSON.parse(fs.readFileSync(path.join(a.at, 'belongs.json')));
  equal(saved.filing?.people, where('World'), 'plain words');
  await add('Helmsman', '#character', 'World');
  await add('By hand', '#oath', 'People', { folder: where('People'), project: undefined, filing: {} });
  await add('The next oath', '#oath', 'People');
});
await end();
