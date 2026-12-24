import { notifyArchiveChanged } from '../archive.mjs';
import { invalidateFallbackSourcesCache } from '../export/scholar-citations.mjs';
import {
  updateWorkMeta,
  listCollectionsAndTags,
  trashWork,
  listTrash,
  restoreWork,
} from '../import/works.mjs';

export const routes = [
  {
    method: 'PATCH',
    path: '/api/works/:id',
    paramLabels: { id: 'work id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await updateWorkMeta(archiveDir, params.id, body);
      invalidateFallbackSourcesCache(archiveDir, params.id);
      await notifyArchiveChanged(archiveDir, [`books/${params.id}/meta.json`]).catch(() => {});
      sendJson(res, 200, result);
    },
  },
  {
    method: 'DELETE',
    path: '/api/works/:id',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await trashWork(archiveDir, params.id);
      invalidateFallbackSourcesCache(archiveDir);
      await notifyArchiveChanged(archiveDir, ['books']).catch(() => {});
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/collections',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await listCollectionsAndTags(archiveDir);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/trash',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await listTrash(archiveDir);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/trash/:id/restore',
    paramLabels: { id: 'trash id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await restoreWork(archiveDir, params.id);
      invalidateFallbackSourcesCache(archiveDir);
      await notifyArchiveChanged(archiveDir, ['books']).catch(() => {});
      sendJson(res, 200, result);
    },
  },
];
