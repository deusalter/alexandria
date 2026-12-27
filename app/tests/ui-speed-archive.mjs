import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { launchBrowser } from './ui-harness.mjs';
import { startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/archive.mjs';
import { prepare,openGraph } from './looks/first-second.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'first-graph-'));
const browser=await launchBrowser();
let srv;
try {
  await generateSyntheticArchive({archiveDir:dir,books:500,seed:1});
  await prepare(dir);
  srv=await startServer({archiveDir:dir,port:0});
  await getActiveArchiveIndex(dir).waitForColdIndex();
  for(let i=0;i<3;i++){
    const page=await browser.newPage({viewport:{width:1920,height:1080}});
    await page.route('**/api/graph/sight?*',route=>route.request().method()==='POST'?route.fulfill({status:204}):route.continue());
    await page.goto('http://127.0.0.1:'+srv.port+'/?token='+srv.token+'&theme=mordant&fresh=1&nohint#library');
    await openGraph(page);
    await page.waitForFunction(()=>window.graphTimes.drawn);
    const t=await page.evaluate(()=>window.graphTimes);
    console.log('GRAPH',i,JSON.stringify(t));assert.ok(!t.fail&&t.first&&t.frame);
    await page.close();
  }
}finally{await browser.close();await srv?.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})}
console.log('failed: 0');
