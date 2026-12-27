import { openReader } from './helpers/reader.mjs';
import visit, { prepare } from './looks/notes-in-ask.mjs';

const t = await openReader();
await t.runner.check('open folders and choose what to read in a large imported work', async () => {
  await prepare(t.dir);
  await t.restart();
  const page = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080 });
  await visit({ page });
});
await t.finish();
