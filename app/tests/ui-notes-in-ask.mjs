import { equal, openReader } from './helpers/reader.mjs';
import visit, { prepare } from './looks/notes-in-ask.mjs';

const t = await openReader();
await t.runner.check('open folders and choose what to read in a large imported work', async () => {
  await prepare(t.dir);
  await t.restart();
  const page = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080 });
  await visit({ page });
  const changes = await page.evaluate(async () => {
    const { makeChoices } = await import('/ui/team/read-picker.js');
    const out = [], choose = makeChoices((list, picked) => out.push([list, picked]), () => {});
    const note = (path, open) => ({ path, title: path.split('/').at(-1), open });
    const [, , list] = choose({ chapters: [], notes: [note('Port/A', true), note('Port/B', false), note('Port/Pilots/C', true)],
      novel: { folders: ['Port'] }, reads: { notes: [] } }, []);
    list.querySelector('[data-k="folder Port"]').click();
    return out;
  });
  equal(changes, [['notes', ['Port/A']]], 'only the open note in this folder');
});
await t.finish();
