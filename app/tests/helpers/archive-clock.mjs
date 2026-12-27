import { startServer } from '../../server/index.mjs';
import { getActiveArchiveIndex } from '../../server/archive.mjs';
import { listVersions } from '../../server/manuscripts/versions.mjs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import fs from 'node:fs';
const dir=process.argv[2], srv=await startServer({archiveDir:dir,port:0}),idx=getActiveArchiveIndex(dir);
const pause=monitorEventLoopDelay({resolution:5});pause.enable();
const mb=n=>Math.round(n/104857.6)/10;
const counts=o=>Object.fromEntries(o.eventNames().map(n=>[String(n),o.listenerCount(n)]));
const pauseMs=()=>Math.round(pause.max/1e6);
let saves=0,undos=0,versionPosts=0;
srv.server.prependListener('request',req=>{
  if(req.method==='PUT'&&req.url.endsWith('/draft'))saves++;
  if(req.method==='PUT'&&req.url.endsWith('/undo'))undos++;
  if(req.method==='POST'&&req.url.endsWith('/versions'))versionPosts++;
});
process.on('message',async cmd=>{
  if(cmd==='close'){await srv.close();process.exit(0)}
  const versions=await listVersions(dir,'ms-estuary');
  const content=idx.db.prepare("SELECT content FROM search_docs WHERE ref_key LIKE 'ms-ch:ms-estuary:%' AND content LIKE '%The tide reached marker 0 before dawn on day 1.%' LIMIT 1").get()?.content;
  const rows=idx.db.prepare("SELECT count(*) n FROM search_docs WHERE ref_key LIKE 'ms-ch:ms-estuary:%'").get().n;
  const p=pauseMs();pause.reset();
  global.gc();global.gc();
  const mem=process.memoryUsage(),resources={};
  for(const k of process.getActiveResourcesInfo())resources[k]=(resources[k]||0)+1;
  const priv=fs.readFileSync('/proc/self/smaps_rollup','utf8').split('\n').filter(x=>/^Private_(Dirty|Clean):/.test(x)).reduce((a,x)=>a+Number(x.split(/\s+/)[1]),0);
  process.send({saves,undos,versionPosts,versions:versions.length,rows,content,reading:idx.isColdIndexing(),p,
    heap:mb(mem.heapUsed),rss:mb(mem.rss),private:mb(priv*1024),buffers:mb(mem.arrayBuffers),fds:fs.readdirSync('/proc/self/fd').length,
    listeners:counts(idx),http:counts(srv.server),resources});
});
process.send({base:'http://127.0.0.1:'+srv.port,token:srv.token,chapter:idx.db.prepare('SELECT id FROM texts ORDER BY id LIMIT 1').get()?.id});

