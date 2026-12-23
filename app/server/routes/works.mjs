import { notifyArchiveChanged } from '../archive.mjs';
import { bringLeftOut } from '../check/index.mjs';
import { askAgain, takeLeftOut } from '../import/left-out.mjs';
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
      await notifyArchiveChanged(archiveDir, ['books']).catch(() => {});
      sendJson(res, 200, result);
    },
  },
  {
    method: 'DELETE',
    path: '/api/works/:id/added',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const result = await takeLeftOut(archiveDir, params.id);
      await notifyArchiveChanged(archiveDir, [`books/${params.id}`]).catch(() => {});
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/works/:id/added',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      await askAgain(archiveDir, params.id);
      const [given] = await bringLeftOut(archiveDir, { dirs: [`books/${params.id}`] });
      if (!given) await notifyArchiveChanged(archiveDir, [`books/${params.id}/meta.json`]).catch(() => {});
      sendJson(res, 200, { ok: Boolean(given) });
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
      await notifyArchiveChanged(archiveDir, ['books']).catch(() => {});
      sendJson(res, 200, result);
    },
  },
];
