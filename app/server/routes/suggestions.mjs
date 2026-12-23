import { untilGone } from '../http.mjs';
import { askForSuggestions, listSuggestions, settleSuggestions } from '../manuscripts/suggestions.mjs';

const labels = { id: 'manuscript id' };
export const routes = [
  { method: 'GET', path: '/api/manuscripts/:id/suggestions', paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, { suggestions: await listSuggestions(archiveDir, params.id) }); } },
  { method: 'PATCH', path: '/api/manuscripts/:id/suggestions', paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, 200, await settleSuggestions(archiveDir, params.id, (await readJsonBody(req))?.states)); } },
  {
    // Server-sent events: started, suggestion for each as it comes, read after each piece, then done or error.
    method: 'POST', path: '/api/manuscripts/:id/suggestions/ask', paramLabels: labels,
    async handler(req, res, { archiveDir, params, readJsonBody }) {
      const { signal } = untilGone(res), body = (await readJsonBody(req)) || {}; let open = false;
      const tell = (event, data) => { if (!res.writableEnded && !res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
      const begin = () => { open = true; res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }); res.flushHeaders?.(); };
      try { tell('done', await askForSuggestions(archiveDir, params.id, body, { signal, open: begin, tell })); }
      catch (e) { if (!open) throw e; tell('error', { message: e.message, code: e.errorCode || 'cli_error', added: e.added || 0 }); }
      finally { if (open && !res.writableEnded) res.end(); }
    },
  },
];
