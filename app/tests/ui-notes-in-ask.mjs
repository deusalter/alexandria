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
    const [, , list] = choose({ chapters: [], notes: [note('Port/A', true), note('Port/B', false), note('Port/Pilots/1/C', false),
      note('Port/Pilots/10/D', true), note('Port/Pilots/2/E', true)],
      novel: { folders: ['Port'] }, reads: { notes: [] } }, []);
    list.querySelector('[data-k="folder Port"]').click();
    document.body.append(list);
    const right = () => list.querySelector('[data-k="folder Port/Pilots"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    right(); right();
    const focus = document.activeElement.dataset.k;
    list.remove();
    return { out, focus };
  });
  equal(changes.out, [['notes', ['Port/A']]], 'only the open note in this folder');
  equal(changes.focus, 'folder Port/Pilots/2', 'skip the private folder and come to 2 before 10');
});
await t.finish();
