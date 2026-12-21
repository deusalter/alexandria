import { createAnnotation, updateAnnotation, deleteAnnotation } from '../writes.mjs';
import { wrapSingle } from '../http.mjs';

export const routes = [
  {
    method: 'POST',
    path: '/api/annotations',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await createAnnotation(archiveDir, body);
      sendJson(res, 201, wrapSingle(result, 'annotation'));
    },
  },
  {
    method: 'PATCH',
    path: '/api/annotations/:id',
    paramLabels: { id: 'annotation id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await updateAnnotation(archiveDir, params.id, body);
      sendJson(res, 200, wrapSingle(result, 'annotation'));
    },
  },
  {
    method: 'DELETE',
    path: '/api/annotations/:id',
    paramLabels: { id: 'annotation id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      await deleteAnnotation(archiveDir, params.id);
      sendJson(res, 200, { ok: true });
    },
  },
];
