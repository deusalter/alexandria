import { askForDisagreements, listDisagreements, settleDisagreements } from '../people/disagree.mjs';
import { castFor, saySo } from '../people/index.mjs';
import { chaptersOfNote, notesOfPeople } from '../people/notes.mjs';

const labels = { id: 'manuscript id' };
export const routes = [
  { method: 'GET', path: '/api/manuscripts/:id/people/notes', paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, await notesOfPeople(archiveDir, params.id)); } },
  { method: 'GET', path: '/api/notes/chapters', async handler(_req, res, { archiveDir, query, httpError, sendJson }) { const path = query.get('path'); if (!path) throw httpError(400, 'Query parameter "path" is required.'); sendJson(res, 200, await chaptersOfNote(archiveDir, path)); } },
  { method: 'GET', path: '/api/manuscripts/:id/people', paramLabels: labels, async handler(_req, res, { archiveDir, params, query, sendJson }) { sendJson(res, 200, await castFor(archiveDir, params.id, { now: (query.get ? query.get('now') : query.now) === '1' })); } },
  { method: 'PUT', path: '/api/manuscripts/:id/people', paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { const { status, ...body } = await saySo(archiveDir, params.id, await readJsonBody(req)); sendJson(res, status, body); } },
  { method: 'GET', path: '/api/manuscripts/:id/disagreements', paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, { disagreements: await listDisagreements(archiveDir, params.id) }); } },
  { method: 'PATCH', path: '/api/manuscripts/:id/disagreements', paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, 200, await settleDisagreements(archiveDir, params.id, (await readJsonBody(req))?.states)); } },
  {
    // Server-sent events, as for an agent's edits: started, found for each as it comes, then done or error.
    method: 'POST', path: '/api/manuscripts/:id/disagreements/ask', paramLabels: labels,
    async handler(req, res, { archiveDir, params, readJsonBody }) {
      const body = (await readJsonBody(req)) || {}, ctrl = new AbortController(); let open = false; const gone = () => ctrl.abort(); res.on('close', gone);
      const tell = (event, data) => { if (!res.writableEnded && !res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
      const begin = () => { open = true; res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }); res.flushHeaders?.(); };
      try { tell('done', await askForDisagreements(archiveDir, params.id, body, { signal: ctrl.signal, open: begin, tell })); }
      catch (e) { if (!open) throw e; tell('error', { message: e.message, code: e.errorCode || 'cli_error', added: e.added || 0 }); }
      finally { res.off('close', gone); if (open && !res.writableEnded) res.end(); }
    },
  },
];
