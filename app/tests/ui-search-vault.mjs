import { openReader } from './helpers/reader.mjs';
import search, { prepare } from './looks/search-vault.mjs';

const t = await openReader();
await t.runner.check('find a folder, project, work and written notes among hundreds of plates', async () => {
  await prepare(t.dir);
  await t.restart();
  const page = await t.page('#library', { ready: '.lib-lead', w: 1920, h: 1080 });
  await search({ page });
});
await t.finish();
