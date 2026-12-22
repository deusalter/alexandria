import { createAnnotation, updateAnnotation, deleteAnnotation, restoreAnnotation } from '../writes.mjs';
import { MAX_JSON_BYTES, httpError, wrapSingle } from '../http.mjs';

function sendConflict(res, sendJson, err) {
  sendJson(res, 409, {
    error: err.message || 'This note changed since you opened it.',
    conflict: true,
    currentRev: err.currentRev ?? null,
    annotation: err.annotation ?? null,
  });
}

async function readOptionalRevBody(req, readRawBody) {
  const buf = await readRawBody(req, MAX_JSON_BYTES);
  const text = buf.toString('utf8').trim();
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw httpError(400, 'Invalid JSON in request body.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw httpError(400, 'Request body must be a JSON object.');
  }
  return parsed;
}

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
      try {
        const result = await updateAnnotation(archiveDir, params.id, body);
        sendJson(res, 200, wrapSingle(result, 'annotation'));
      } catch (err) {
        if (err && err.statusCode === 409 && err.conflict) {
          sendConflict(res, sendJson, err);
          return;
        }
        throw err;
      }
    },
  },
  {
    method: 'DELETE',
    path: '/api/annotations/:id',
    paramLabels: { id: 'annotation id' },
    async handler(req, res, { archiveDir, params, query, readRawBody, sendJson }) {
      const qRev = query.get('rev') ?? query.get('expectedRev') ?? query.get('baseRevision');
      let opts = {};
      if (qRev !== null) {
        opts = { rev: qRev };
      } else {
        const body = await readOptionalRevBody(req, readRawBody);
        if (body.rev !== undefined || body.expectedRev !== undefined || body.baseRevision !== undefined) {
          opts = {
            rev: body.rev,
            expectedRev: body.expectedRev,
            baseRevision: body.baseRevision,
          };
        }
      }
      try {
        const result = await deleteAnnotation(archiveDir, params.id, opts);
        sendJson(res, 200, {
          ok: true,
          ...(result?.trash ? { trash: result.trash } : {}),
          ...(result?.workId ? { workId: result.workId } : {}),
        });
      } catch (err) {
        if (err && err.statusCode === 409 && err.conflict) {
          sendConflict(res, sendJson, err);
          return;
        }
        throw err;
      }
    },
  },
  {
    method: 'POST',
    path: '/api/annotations/:id/restore',
    paramLabels: { id: 'annotation id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await restoreAnnotation(archiveDir, params.id, body);
      sendJson(res, 200, wrapSingle(result, 'annotation'));
    },
  },
];
