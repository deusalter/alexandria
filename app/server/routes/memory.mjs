import { createMemoryEntry } from '../writes.mjs';
import { wrapSingle } from '../http.mjs';

export const routes = [
  {
    method: 'POST',
    path: '/api/memory',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await createMemoryEntry(archiveDir, body);
      sendJson(res, 201, wrapSingle(result, 'entry'));
    },
  },
];
