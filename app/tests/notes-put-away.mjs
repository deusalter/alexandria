import fs from 'node:fs';
import path from 'node:path';
import { check, end, open } from './helpers/novel.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { setEntityAgentAccess, setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { beginMove } from '../server/notes/half-moved.mjs';
import { syncNoteIndex } from '../server/notes/index-db.mjs';

const root = 'The Salt Assize', at = f => root + '/' + f;
const loose = {
  'Tobit.md': '---\ntype: character\n---\n[[./Day]] and [the law](World/The%20salt%20law.md)\n\n## Name',
  'Day.md': '---\ntype: world\n---\n[[./Tobit#Name]]',
  'Secret.md': '#character', 'Maybe.md': '[[The Salt Assize/Tobit]]',
  'Archive/One.md': '#archived', 'Old/Two.md': '', 'Private/Three.md': '',
};
for (let i = 1; i <= 5; i++) {
  loose['Post ' + i + '.md'] = i === 1 ? '---\nType: letters\n---' : '---\ntype: ""\n---\n#letters';
  if (i < 5) loose['Stanza ' + i + '.md'] = '#poems';
}
const a = await open({ notes: Object.fromEntries(Object.entries(loose).map(([f,t]) => [at(f),t])) });
await syncNoteIndex(a.dir);
const url = '/../../notes/put-away', get = () => a.call('GET', url + '?folder=' + encodeURIComponent(root));
const send = body => a.call('POST', url, { root, ...body });
const resolve = async (from, target) => (await a.call('GET', '/../../notes/resolve?' + new URLSearchParams({ from: at(from), target }))).resolvedPath;
const shut = (file, closed) => setEntityAgentAccess(a.dir, [{ ref: 'note:' + at(file), allowAgents: !closed }]);
let chosen, back;
await check('only clear groups of five, no old or closed notes or folders', async () => {
  await setFolderAgentAccess(a.dir, at('Private'), false);
  await shut('Secret.md', true);
  const plan = await get();
  equal(plan.status, 200, plan.error);
  equal(plan.proposed.join(), at('Letters'), JSON.stringify(plan));
  ok(!plan.folders.some(p => /Archive|Old|Private/.test(p)));
  ok(!plan.notes.some(n => n.path === at('Secret.md')));
  chosen = plan.notes.filter(n => n.folder).map(n => n.folder === at('Letters') ? { ...n, proposed: n.folder, folder: at('Post') } : n);
  equal(chosen.length, 7);
});
await check('a stale or unsafe choice moves nothing', async () => {
  for (const folder of ['Archive', 'Private', 'New', '../Outside']) {
    equal((await send({ notes: [...chosen.slice(1), { ...chosen[0], folder: at(folder) }] })).status, 409);
  }
  const post = chosen.find(n => n.proposed);
  for (const folder of ['Archive', '', 'A/B']) {
    const invalid = await send({ notes: [{ ...post, folder: at(folder) }] });
    equal(invalid.status, 400);
    ok(invalid.error.includes('folder'));
  }
  const home = path.join(a.dir, 'memory/notes', root);
  fs.linkSync(path.join(home, 'Day.md'), path.join(home, 'World/Day.md'));
  equal((await send({ notes: chosen })).status, 409);
  fs.renameSync(path.join(home, 'World/Day.md'), path.join(home, 'World/Day.kept'));
  await shut('Tobit.md', true);
  equal((await send({ notes: chosen })).status, 409);
  await shut('Tobit.md', false);
  equal((await send({ notes: [...chosen, chosen[0]] })).status, 409);
  equal(a.note(at('Day.md')), loose['Day.md']);
});
await check('signed once, every word and link preserved, including after reopening', async () => {
  const r = await send({ notes: chosen });
  equal(r.status, 200, r.error);
  equal(r.count, 7);
  const steps = JSON.parse(fs.readFileSync(path.join(a.at, 'belongs.json'))).putAway;
  equal(steps.length, 1); equal(steps[0].by, 'Alexandria');
  back = steps[0].id;
  for (const n of chosen) {
    const name = path.basename(n.path);
    equal(a.note(n.folder + '/' + name), loose[name]);
    equal(a.note(n.path), null);
  }
  equal(a.note(at('Maybe.md')), loose['Maybe.md']);
  equal(await resolve('Maybe.md', at('Tobit')), at('People/Tobit.md'));
  await a.srv.close(); await a.start();
  equal(await resolve('People/Tobit.md', './Day'), at('World/Day.md'));
  equal(await resolve('World/Day.md', './Tobit#Name'), at('People/Tobit.md'));
  equal(await resolve('People/Tobit.md', 'World/The salt law.md'), at('World/The salt law.md'));
});
await check('Step back refuses collisions and closed notes, then brings the group back together', async () => {
  await shut('People/Tobit.md', true);
  equal((await send({ back })).status, 409);
  await shut('People/Tobit.md', false);
  const newFile = path.join(a.dir, 'memory/notes', root, 'Day.md');
  fs.writeFileSync(newFile, 'Another day');
  equal((await send({ back })).status, 409);
  equal(a.note(at('Day.md')), 'Another day');
  fs.renameSync(newFile, newFile + '.kept');
  loose['Day.md'] += '\nAn edit after filing.';
  fs.writeFileSync(path.join(path.dirname(newFile), 'World/Day.md'), loose['Day.md']);
  const r = await send({ back });
  equal(r.status, 200, r.error);
  for (const [f, t] of Object.entries(loose)) equal(a.note(at(f)), t, f);
  equal(fs.existsSync(path.join(path.dirname(newFile), 'Post')), false);
  equal((await send({ back })).status, 409);
});
await check('restart makes the missing folder and signs only the moves that succeeded', async () => {
  await a.srv.close();
  const home = path.join(a.dir, 'memory/notes', root);
  const moves = [['Day.md','World'], ['Post 1.md','Post'], ['Tobit.md','People']].map(([file, folder]) =>
    ({ from: at(file), to: at(folder + '/' + file) }));
  const step = { id: 'in-progress', root, by: 'Alexandria', at: new Date().toISOString(), moves, created: [at('Post')] };
  await beginMove(a.dir, { ...moves[0], isDir: false, versions: moves.slice(1).map(m => [m.from, m.to]), writes: [],
    filing: { project: path.basename(a.at), roots: [root], step } });
  fs.renameSync(path.join(home, 'Day.md'), path.join(home, 'World/Day.md'));
  fs.writeFileSync(path.join(home, 'People/Tobit.md'), 'Another occupant');
  await a.start();
  await syncNoteIndex(a.dir);
  const info = await a.call('GET', url + '?summary&folder=' + encodeURIComponent(root));
  equal(info.back?.count, 2);
  equal(a.note(at('Post/Post 1.md')), loose['Post 1.md']);
  equal(a.note(at('People/Tobit.md')), 'Another occupant');
  equal((await send({ back: step.id })).status, 200);
  for (const [f, t] of Object.entries(loose)) equal(a.note(at(f)), t, f);
  equal(a.note(at('People/Tobit.md')), 'Another occupant');
});
await end();
