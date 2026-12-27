import { createManuscript, saveManuscriptChapter } from '../writes.mjs';
import { httpError, MAX_CHAPTER_BYTES, MAX_DRAFT_BYTES, MAX_JSON_BYTES, wrapSingle } from '../http.mjs';
import {
  applyOutline,
  createNamedVersion,
  getDraft,
  getVersion,
  listOutlineNotes,
  listPlans,
  listVersions,
  MAX_UNDO_BYTES,
  movePlanScene,
  patchManuscript,
  previewOutline,
  restoreVersion,
  saveDraft,
  savePlan,
  saveUndo,
  undoOutline,
  writingDays,
} from '../manuscripts/index.mjs';
import { listStudioProjects } from '../manuscripts/projects.mjs';

async function readOptionalJsonBody(req, readRawBody, maxBytes = MAX_JSON_BYTES) {
  const buf = await readRawBody(req, maxBytes);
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
    method: 'GET',
    path: '/api/studio/projects',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const places = new Map();
      for (const pair of String(query?.get?.('places') || '').split(',')) {
        const [id, rawN] = pair.split(':');
        const n = Number(rawN);
        if (id && Number.isInteger(n) && n > 0) places.set(id, n);
      }
      sendJson(res, 200, await listStudioProjects(archiveDir, { places }));
    },
  },
  {
    method: 'POST',
    path: '/api/manuscripts',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await createManuscript(archiveDir, body);
      sendJson(res, 201, wrapSingle(result, 'manuscript'));
    },
  },
  {
    method: 'PATCH',
    path: '/api/manuscripts/:id',
    paramLabels: { id: 'manuscript id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await patchManuscript(archiveDir, params.id, body);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/manuscripts/:id/draft',
    paramLabels: { id: 'manuscript id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await getDraft(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'PUT',
    path: '/api/manuscripts/:id/draft',
    paramLabels: { id: 'manuscript id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      let body;
      try {
        body = await readJsonBody(req, MAX_DRAFT_BYTES);
      } catch (err) {
        if (err && err.statusCode === 413) {
          throw httpError(413, 'Draft exceeds the 64 MB limit.');
        }
        throw err;
      }
      try {
        const result = await saveDraft(archiveDir, params.id, body);
        sendJson(res, 200, result);
      } catch (err) {
        if (err && err.statusCode === 409 && err.payload) {
          sendJson(res, 409, err.payload);
          return;
        }
        throw err;
      }
    },
  },
  {
    method: 'GET',
    path: '/api/manuscripts/:id/days',
    paramLabels: { id: 'manuscript id' },
    async handler(_req, res, { archiveDir, params, query, sendJson }) {
      const draft = await getDraft(archiveDir, params.id);
      sendJson(res, 200, await writingDays(archiveDir, params.id, draft, { from: query.get('from'), to: query.get('to') }));
    },
  },
  {
    method: 'PUT',
    path: '/api/manuscripts/:id/undo',
    paramLabels: { id: 'manuscript id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      let body;
      try {
        body = await readJsonBody(req, MAX_UNDO_BYTES);
      } catch (err) {
        if (err && err.statusCode === 413) {
          throw httpError(413, 'Undo state exceeds the 4 MB limit.');
        }
        throw err;
      }
      const result = await saveUndo(archiveDir, params.id, body);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/manuscripts/:id/versions',
    paramLabels: { id: 'manuscript id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await listVersions(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/manuscripts/:id/versions',
    paramLabels: { id: 'manuscript id' },
    async handler(req, res, { archiveDir, params, readRawBody, sendJson }) {
      const body = await readOptionalJsonBody(req, readRawBody);
      const result = await createNamedVersion(archiveDir, params.id, body);
      sendJson(res, 201, result);
    },
  },
  {
    method: 'GET',
    path: '/api/manuscripts/:id/versions/:v',
    paramLabels: { id: 'manuscript id', v: 'version id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await getVersion(archiveDir, params.id, params.v);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/manuscripts/:id/versions/:v/restore',
    paramLabels: { id: 'manuscript id', v: 'version id' },
    async handler(req, res, { archiveDir, params, readRawBody, sendJson }) {
      const body = await readOptionalJsonBody(req, readRawBody);
      const result = await restoreVersion(archiveDir, params.id, params.v, body);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/manuscripts/:id/plans',
    paramLabels: { id: 'manuscript id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await listPlans(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/manuscripts/:id/plans/move-scene',
    paramLabels: { id: 'manuscript id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      try {
        const result = await movePlanScene(archiveDir, params.id, body);
        sendJson(res, 200, result);
      } catch (err) {
        if (err && err.statusCode === 409 && err.payload) {
          sendJson(res, 409, err.payload);
          return;
        }
        throw err;
      }
    },
  },
  {
    method: 'PUT',
    path: '/api/manuscripts/:id/plans/:n',
    paramLabels: { id: 'manuscript id', n: 'chapter number' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      try {
        const result = await savePlan(archiveDir, params.id, params.n, body);
        sendJson(res, 200, result);
      } catch (err) {
        if (err && err.statusCode === 409 && err.payload) {
          sendJson(res, 409, err.payload);
          return;
        }
        throw err;
      }
    },
  },
  {
    method: 'GET',
    path: '/api/manuscripts/:id/outline/notes',
    paramLabels: { id: 'manuscript id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      sendJson(res, 200, await listOutlineNotes(archiveDir, params.id));
    },
  },
  {
    method: 'GET',
    path: '/api/manuscripts/:id/outline/preview',
    paramLabels: { id: 'manuscript id' },
    async handler(_req, res, { archiveDir, params, query, sendJson }) {
      const notePath = query?.get?.('path');
      if (!notePath) throw httpError(400, 'Query parameter "path" is required.');
      const rawLevel = query?.get?.('level');
      const level = rawLevel ? Number(rawLevel) : null;
      sendJson(res, 200, await previewOutline(archiveDir, params.id, notePath, level));
    },
  },
  {
    method: 'POST',
    path: '/api/manuscripts/:id/outline/apply',
    paramLabels: { id: 'manuscript id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      sendJson(res, 200, await applyOutline(archiveDir, params.id, body));
    },
  },
  {
    method: 'POST',
    path: '/api/manuscripts/:id/outline/undo',
    paramLabels: { id: 'manuscript id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      sendJson(res, 200, await undoOutline(archiveDir, params.id));
    },
  },
  {
    method: 'PUT',
    path: '/api/manuscripts/:msId/chapters/:n',
    paramLabels: { msId: 'manuscript id', n: 'chapter number' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req, MAX_CHAPTER_BYTES);
      try {
        const result = await saveManuscriptChapter(archiveDir, params.msId, params.n, body);
        sendJson(res, 200, result);
      } catch (err) {
        if (err && err.statusCode === 409 && err.conflict) {
          sendJson(res, 409, {
            error: err.message || 'This chapter changed since you opened it.',
            conflict: true,
            currentRevision: err.currentRevision ?? null,
            currentText: err.currentText ?? null,
          });
          return;
        }
        throw err;
      }
    },
  },
];
