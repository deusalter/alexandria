import { openStudio } from './helpers/studio.mjs';
import walk from './looks/novel-walk.mjs';
const t=await openStudio();
await t.runner.check('a novel written elsewhere',async()=>{
  const a=await t.archive(null);
  const page=t.watch(await (await t.context()).newPage());
  await page.goto(a.base+'/ui/index.html?theme=mordant&nohint#studio/new');
  await walk({page,dir:a.dir});
});
await t.finish();
