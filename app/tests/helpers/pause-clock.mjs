// Sample only the server. Load it after the sampler has had its first turn.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as tick } from 'node:timers/promises';

const dir = process.argv[2];
const delays = monitorEventLoopDelay({ resolution: 5 });
delays.enable();
async function sample() {
  // Include a synchronous tail even if its HTTP response or IPC message
  // was delivered before the next tick of the histogram.
  const count = delays.count;
  while (delays.count === count) await tick(5);
  const pause = delays.max / 1e6;
  delays.reset();
  return pause;
}
await sample();
const { startServer } = await import('../../server/index.mjs');
const { getActiveArchiveIndex } = await import('../../server/archive.mjs');
const srv = await startServer({ archiveDir: dir, port: 0 });
const index = getActiveArchiveIndex(dir);
process.on('disconnect', () => srv.close());
process.on('message', async msg => {
  if (msg === 'close') {
    await srv.close();
    process.exit(0);
  }
  if (msg === 'index') {
    await index.waitForColdIndex();
    await index.folderList;
  }
  if (msg === 'discovery') {
    const { roomOf } = await import('../../server/connections/thoughts-kept.mjs');
    await roomOf(dir).going;
  }
  process.send({ pause: await sample() });
});
process.send({ base: 'http://127.0.0.1:' + srv.port, token: srv.token, pause: await sample() });
