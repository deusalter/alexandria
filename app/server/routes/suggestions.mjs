import { askedOf, goOn } from '../agents/going-on.mjs';
import { askForSuggestions, listSuggestions, settleSuggestions, suggestionLineMaps } from '../manuscripts/suggestions.mjs';

const labels = { id: 'manuscript id' };
export const routes = [
  { method: 'GET', path: '/api/manuscripts/:id/suggestions', paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { const suggestions = await listSuggestions(archiveDir, params.id); const lineMaps = await suggestionLineMaps(archiveDir, params.id, suggestions); sendJson(res, 200, { suggestions, asked: askedOf(archiveDir, params.id), lineMaps }); } },
  { method: 'PATCH', path: '/api/manuscripts/:id/suggestions', paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { const body = await readJsonBody(req); sendJson(res, 200, await settleSuggestions(archiveDir, params.id, body?.states, body?.places)); } },
  {
    // With `run`, a name of its own, it goes on when the window that asked is gone (agents/going-on.mjs).
    // Server-sent events: started, suggestion for each as it comes, read after each piece, then done or error.
    method: 'POST', path: '/api/manuscripts/:id/suggestions/ask', paramLabels: labels,
    async handler(req, res, { archiveDir, params, readJsonBody }) {
      const body = (await readJsonBody(req)) || {}, run = goOn(archiveDir, res, { name: body.run, draft: params.id }); let open = false;
      const begin = () => { open = true; run.open(res); }, tell = (event, data) => {
        // Whoever comes back is told how far it has read, and how much it has said.
        if (event === 'suggestion') run.turn.added++; else if (event === 'read') run.turn.done = data.done;
        return run.tell(event, event === 'started' ? { agent: body.agent, added: 0, done: 0, ...data } : data);
      };
      try { const got = await askForSuggestions(archiveDir, params.id, body, { signal: run.signal, open: begin, tell }); if (run.signal.aborted) tell('error', { message: 'Stopped.', code: 'stopped', added: got.added }); else tell('done', got); }
      catch (e) { if (!open) throw e; tell('error', { message: e.message, code: e.errorCode || 'cli_error', added: e.added || 0 }); }
      finally { run.end(); }
    },
  },
];
