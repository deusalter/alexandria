// Measure the server in its own process. Time spent driving Chromium or reading
// the files to check a save must not count as a pause in the server.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { startServer } from '../../server/index.mjs';
import { getActiveArchiveIndex } from '../../server/archive.mjs';
import { getObsidianImportProgress } from '../../server/notes/obsidian.mjs';

const dir = process.argv[2];
const delays = monitorEventLoopDelay({ resolution: 5 });
delays.enable();
const srv = await startServer({ archiveDir: dir, port: 0 });
const index = getActiveArchiveIndex(dir);
const overlap = { cold: [], importing: [] };
srv.server.prependListener('request', req => {
  if (req.method !== 'PUT' || req.url === '/api/state') return;
  if (index.isColdIndexing()) overlap.cold.push(req.url);
  const { running, done, total } = getObsidianImportProgress(dir);
  if (running && done > 0 && done < total) overlap.importing.push(req.url);
});
process.on('disconnect', () => srv.close());
process.on('message', async msg => {
  if (msg === 'close') {
    await srv.close();
    process.exit(0);
  } else if (msg === 'index') {
    await index.waitForColdIndex();
    const rows = index.db.prepare("SELECT kind, count(*) AS n FROM files WHERE kind IN ('book_text','linked_note') GROUP BY kind").all();
    process.send({ counts: Object.fromEntries(rows.map(r => [r.kind, r.n])) });
  } else {
    process.send({ pause: delays.max / 1e6, overlap });
    delays.reset();
  }
});
process.send({ base: `http://127.0.0.1:${srv.port}`, token: srv.token });
