import { normalizeAgentId } from '../agents/cli.mjs';
import {
  askForComposition,
  compositionToHandOn,
  isNameless,
  keepComposition,
  listCompositions,
  MOST_BYTES,
  nameOf,
  pictureOfComposition,
  removeComposition,
} from '../compositions.mjs';

const asking = new Set(); // `${archive}::${agent}`: an agent makes one at a time

export const routes = [
  {
    method: 'GET',
    path: '/api/compositions',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, { compositions: await listCompositions(archiveDir) });
    },
  },
  {
    method: 'POST',
    path: '/api/compositions',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      sendJson(res, 201, { composition: await keepComposition(archiveDir, (await readJsonBody(req, MOST_BYTES)) || {}) });
    },
  },
  {
    method: 'GET',
    path: '/api/compositions/picture-for-agents',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, { names: !(await isNameless(archiveDir)) });
    },
  },
  {
    // One look: SSE asked {} when it has gone to the agent, colour { name, hex }, title { title }, then done { composition } | { refused } | { done } or error { message, code }.
    method: 'POST',
    path: '/api/compositions/ask',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = (await readJsonBody(req, MOST_BYTES)) || {},
        key = `${archiveDir}::${normalizeAgentId(body.agent)}`;
      if (asking.has(key)) return sendJson(res, 409, { error: `${nameOf(body.agent)} is already making one. Wait for it, or stop it.` });
      asking.add(key);
      const stop = new AbortController(),
        gone = () => stop.abort();
      res.on('close', gone);
      const open = () => {
        if (res.headersSent) return;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
      };
      const tell = (event, data) => {
        if (res.writableEnded || stop.signal.aborted) return;
        open();
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      try {
        tell('done', await askForComposition(archiveDir, body, { signal: stop.signal, tell }));
      } catch (e) {
        if (e.statusCode && !res.headersSent)
          return sendJson(res, e.statusCode, { error: e.message, ...(e.errorCode ? { code: e.errorCode } : {}) });
        if (!e.aborted) tell('error', { message: e.message, code: e.errorCode || 'cli_error' });
      } finally {
        res.off('close', gone);
        asking.delete(key);
        if (res.headersSent && !res.writableEnded) res.end();
      }
    },
  },
  {
    method: 'GET',
    path: '/api/compositions/:id/picture',
    paramLabels: { id: 'composition' },
    async handler(_req, res, { archiveDir, params }) {
      const jpeg = await pictureOfComposition(archiveDir, params.id);
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': jpeg.length, 'Cache-Control': 'private, max-age=86400' });
      res.end(jpeg);
    },
  },
  {
    method: 'GET',
    path: '/api/compositions/:id/file',
    paramLabels: { id: 'composition' },
    async handler(_req, res, { archiveDir, params }) {
      const text = JSON.stringify(await compositionToHandOn(archiveDir, params.id), null, 2) + '\n';
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${params.id}.json"`,
        'Cache-Control': 'no-store',
      });
      res.end(text);
    },
  },
  {
    method: 'DELETE',
    path: '/api/compositions/:id',
    paramLabels: { id: 'composition' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      await removeComposition(archiveDir, params.id);
      sendJson(res, 200, { ok: true });
    },
  },
];
