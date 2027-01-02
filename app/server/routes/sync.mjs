import { getActiveArchiveIndex, notifyArchiveChanged } from '../archive.mjs';
import { syncNoteIndex } from '../notes/index-db.mjs';
import {
  getSyncConflictDetail,
  reconcileSyncArchive,
  resolveSyncConflict,
  saveConflictCopy,
  undoSyncConflictResolution,
} from '../sync/engine.mjs';

async function syncIndexIfMerged(archiveDir, result) {
  if (result && result.status && result.status.autoMerged > 0) {
    const idx = getActiveArchiveIndex(archiveDir);
    if (idx && !idx.closed) {
      await idx.sync({ force: true }).catch(() => {});
    }
    await syncNoteIndex(archiveDir).catch(() => {});
    notifyArchiveChanged(archiveDir, {
      changes: [{ kind: 'sync', action: 'merged', count: result.status.autoMerged }],
    });
  }
}

export const routes = [
  {
    method: 'GET',
    path: '/api/sync/status',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await reconcileSyncArchive(archiveDir, { autoMerge: true, cleanCache: false });
      await syncIndexIfMerged(archiveDir, result);
      sendJson(res, 200, result.status);
    },
  },
  {
    method: 'POST',
    path: '/api/sync/scan',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await reconcileSyncArchive(archiveDir, {
        autoMerge: true,
        cleanCache: true,
        force: true,
      });
      await syncIndexIfMerged(archiveDir, result);
      sendJson(res, 200, {
        status: result.status,
        conflicts: result.conflicts,
      });
    },
  },
  {
    method: 'GET',
    path: '/api/sync/conflicts',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await reconcileSyncArchive(archiveDir, { autoMerge: true, cleanCache: false });
      await syncIndexIfMerged(archiveDir, result);
      sendJson(res, 200, {
        conflicts: result.conflicts,
        count: result.conflicts.length,
      });
    },
  },
  {
    method: 'GET',
    path: '/api/sync/conflicts/:id',
    paramLabels: { id: 'conflict id' },
    async handler(_req, res, { archiveDir, params, httpError, sendJson }) {
      const conflict = await getSyncConflictDetail(archiveDir, params.id);
      if (!conflict) {
        throw httpError(404, 'Conflict not found.');
      }
      sendJson(res, 200, { conflict });
    },
  },
  {
    method: 'POST',
    path: '/api/sync/conflicts/:id/resolve',
    paramLabels: { id: 'conflict id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      let result;
      try {
        result = await resolveSyncConflict(archiveDir, params.id, body);
      } catch (err) {
        if (err && err.statusCode === 409 && err.conflict) {
          sendJson(res, 409, { error: err.message, conflict: err.conflict });
          return;
        }
        throw err;
      }
      const idx = getActiveArchiveIndex(archiveDir);
      if (idx && !idx.closed) {
        await idx.sync({ force: true }).catch(() => {});
      }
      await syncNoteIndex(archiveDir).catch(() => {});
      notifyArchiveChanged(archiveDir, {
        changes: [
          {
            kind: 'sync',
            action: 'resolved',
            id: params.id,
            relPath: result.keptPath,
            remainingCount: result.remainingCount,
          },
        ],
      });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/sync/conflicts/undo',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await undoSyncConflictResolution(archiveDir, body?.undoId);
      const idx = getActiveArchiveIndex(archiveDir);
      if (idx && !idx.closed) {
        await idx.sync({ force: true }).catch(() => {});
      }
      await syncNoteIndex(archiveDir).catch(() => {});
      notifyArchiveChanged(archiveDir, {
        changes: [
          {
            kind: 'sync',
            action: 'conflict',
            id: result.conflictId,
            relPath: result.relPath,
            conflictsCount: result.remainingCount,
          },
        ],
      });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/sync/keep-copy',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await saveConflictCopy(archiveDir, body);
      notifyArchiveChanged(archiveDir, {
        changes: [
          {
            kind: 'sync',
            action: 'conflict',
            id: result.conflict ? result.conflict.id : null,
            relPath: result.relPath,
          },
        ],
      });
      sendJson(res, 201, result);
    },
  },
];
