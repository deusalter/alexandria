// One foreground reader per server. No clock or history on the general archive response.
import { getState, putState } from '../writes.mjs';
import { openClock, sessions } from '../reading/sessions.mjs';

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
  { method: 'GET', path: '/api/reading/sessions', async handler(req, res, { archiveDir, sendJson }) {
    const entry = reader(req, archiveDir);
    await entry.queue;
    await entry.clock?.flush();
    sendJson(res, 200, { rows: await sessions(archiveDir) });
  } },
  { method: 'POST', path: '/api/reading/clock', async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
    const client = req.headers['x-alexandria-client'], { event, view } = await readJsonBody(req) || {};
    if (!client || !['focus', 'move', 'pulse', 'jump', 'blur', 'end'].includes(event)) throw httpError(400, 'Unknown reading event.');
    const entry = reader(req, archiveDir);
    const answer = entry.queue.then(() => entry.receive(client, event, view));
    entry.queue = answer.catch(() => {});
    sendJson(res, 200, await answer);
  } },
  { method: 'GET', path: '/api/reading/keep', async handler(_req, res, { archiveDir, sendJson }) {
    sendJson(res, 200, { keep: (await getState(archiveDir)).state['reading.keep'] !== false });
  } },
  { method: 'PUT', path: '/api/reading/keep', async handler(req, res, { archiveDir, readJsonBody, sendJson, httpError }) {
    const { keep } = await readJsonBody(req) || {};
    if (typeof keep !== 'boolean') throw httpError(400, 'Choose whether to keep your reading time.');
    const entry = reader(req, archiveDir);
    const work = entry.queue.then(async () => {
      if (!keep) { entry.stop(); entry.clock = null; }
      await putState(archiveDir, { key: 'reading.keep', value: keep });
    });
    entry.queue = work.catch(() => {});
    await work;
    sendJson(res, 200, { keep });
  } },
];
