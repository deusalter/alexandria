// One foreground reader per server. No clock or history on the general archive response.
import { getState, putState } from '../writes.mjs';
import { openClock, removeReading, restoreReading, sessions, trimReading } from '../reading/sessions.mjs';
import { readingLine } from '../reading/line.mjs';

const live = new Map(), paused = new Set();
export function powerForReading(monitor) {
  for (const [stop, start] of [['lock-screen', 'unlock-screen'], ['suspend', 'resume']]) {
    monitor.on(stop, () => {
      paused.add(stop);
      for (const entry of live.values()) entry.stop();
    });
    monitor.on(start, () => paused.delete(stop));
  }
}

function reader(req, root) {
  const server = req.socket.server;
  if (live.has(server)) return live.get(server);
  const entry = {
    queue: Promise.resolve(), clock: null, owner: null,
    stop() {
      if (entry.owner) entry.clock.observe(entry.owner, 'blur');
      entry.owner = null;
    },
    run(fn) {
      const work = entry.queue.then(fn);
      entry.queue = work.catch(() => {});
      return work;
    },
    async close() {
      entry.stop();
      await entry.clock?.flush();
      entry.clock = null;
    },
    async receive(client, event, view) {
      if (event === 'focus' && !entry.clock) {
        if ((await getState(root)).state['reading.keep'] === false) return { off: true };
        entry.clock = await openClock(root);
      }
      if (!entry.clock || paused.size) return { paused: true };
      if (event === 'focus') entry.owner = client;
      if (entry.owner !== client) return { paused: true };
      entry.clock.observe(client, event, view);
      if (event === 'blur' || event === 'end') entry.owner = null;
      return { pace: entry.clock.pace(view?.book) };
    },
  };
  live.set(server, entry);
  server.once('close', () => { entry.stop(); live.delete(server); });
  return entry;
}

export const routes = [
  { method: 'GET', path: '/api/reading/sessions', async handler(req, res, { archiveDir, url, sendJson }) {
    const entry = reader(req, archiveDir), book = url.searchParams.get('book');
    const rows = await entry.run(async () => {
      if (book !== null && (await getState(archiveDir)).state['reading.keep'] === false) return [];
      await entry.clock?.flush();
      const all = await sessions(archiveDir);
      return book === null ? all : all.filter(r => r.book === book);
    });
    sendJson(res, 200, { rows });
  } },
  { method: 'GET', path: '/api/reading/line', async handler(req, res, { archiveDir, sendJson }) {
    const entry = reader(req, archiveDir);
    const data = await entry.run(async () => {
      await entry.clock?.flush();
      const rows = await sessions(archiveDir);
      const { snippets, books } = await readingLine(archiveDir, rows);
      return { rows, snippets, books };
    });
    sendJson(res, 200, data);
  } },
  ...['remove', 'trim', 'restore'].map(action => ({
    method: 'POST', path: '/api/reading/sessions/' + action,
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req), entry = reader(req, archiveDir);
      const result = await entry.run(async () => {
        await entry.close();
        if (action === 'remove') return removeReading(archiveDir, body);
        if (action === 'trim') return trimReading(archiveDir, body);
        return restoreReading(archiveDir, body?.trash);
      });
      sendJson(res, 200, result);
    },
  })),
  { method: 'POST', path: '/api/reading/clock', async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
    const client = req.headers['x-alexandria-client'], { event, view } = await readJsonBody(req) || {};
    if (!client || !['focus', 'move', 'pulse', 'jump', 'blur', 'end'].includes(event)) throw httpError(400, 'Unknown reading event.');
    const entry = reader(req, archiveDir);
    sendJson(res, 200, await entry.run(() => entry.receive(client, event, view)));
  } },
  { method: 'GET', path: '/api/reading/keep', async handler(_req, res, { archiveDir, sendJson }) {
    sendJson(res, 200, { keep: (await getState(archiveDir)).state['reading.keep'] !== false });
  } },
  { method: 'PUT', path: '/api/reading/keep', async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
    const { keep } = await readJsonBody(req) || {};
    if (typeof keep !== 'boolean') throw httpError(400, 'Choose whether to keep your reading time.');
    const entry = reader(req, archiveDir);
    await entry.run(async () => {
      if (!keep) await entry.close();
      await putState(archiveDir, { key: 'reading.keep', value: keep });
    });
    sendJson(res, 200, { keep });
  } },
];
