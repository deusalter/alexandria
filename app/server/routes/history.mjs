import { getActiveArchiveIndex, notifyArchiveChanged } from '../archive.mjs';
import { syncNoteIndex } from '../notes/index-db.mjs';
import {
  getHistoryRestoreStatus,
  recoverInterruptedHistoryRestore,
  restoreArchiveToDaySafe,
} from '../history/restore.mjs';
import {
  captureArchiveSnapshot,
  forgetHistoryPaths,
  getHistoryDay,
  getHistoryDayFile,
  getPageVersionDetail,
  listHistoryDays,
  listPageHistory,
  resolveRefToArchivePath,
  restorePageVersion,
} from '../history/engine.mjs';
import { findCutWords } from '../history/cut-words.mjs';
import { nameOfPage, withNames } from '../history/page-names.mjs';
import { keepWritten } from '../check/index.mjs';
import { keepPrivateBack } from '../memory/privacy.mjs';
import { archiveQueueKey, enqueueWrite } from '../writes.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/history/days',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await listHistoryDays(archiveDir);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/history/snapshot',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const snapshot = await captureArchiveSnapshot(archiveDir, {
        name: body && typeof body.name === 'string' ? body.name : null,
        auto: Boolean(body && body.auto),
        checkpoint: !(body && body.auto),
        day: body && typeof body.day === 'string' ? body.day : null,
      });
      sendJson(res, 201, { snapshot });
    },
  },
  {
    method: 'GET',
    path: '/api/history/days/:id',
    paramLabels: { id: 'day snapshot id' },
    async handler(_req, res, { archiveDir, params, query, sendJson }) {
      const result = await getHistoryDay(archiveDir, params.id, {
        q: query.get('q'),
        domain: query.get('domain'),
      });
      sendJson(res, 200, { ...result, files: await withNames(archiveDir, params.id, result.files) });
    },
  },
  {
    method: 'GET',
    path: '/api/history/days/:id/file',
    paramLabels: { id: 'day snapshot id' },
    async handler(_req, res, { archiveDir, params, query, sendJson }) {
      const result = await getHistoryDayFile(archiveDir, params.id, query.get('path'));
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/history/cut',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      sendJson(res, 200, { found: await findCutWords(archiveDir, query.get('q') || '') });
    },
  },
  {
    method: 'GET',
    path: '/api/history/page',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const result = await listPageHistory(archiveDir, {
        relPath: query.get('path'),
        ref: query.get('ref'),
        on: query.get('on'),
      });
      const last = result.currentExists ? null : result.versions.find((v) => v.source === 'snapshot'); // of a page that is gone, the last day that had it
      sendJson(res, 200, { ...result, ...(await nameOfPage(archiveDir, result.path, last?.id.replace(/^snap:/, '')).catch(() => null)) });
    },
  },
  {
    method: 'GET',
    path: '/api/history/page/version',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const result = await getPageVersionDetail(archiveDir, {
        relPath: query.get('path'),
        ref: query.get('ref'),
        versionId: query.get('versionId'),
        on: query.get('on'),
      });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/history/page/restore',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const page = { relPath: body?.path, ref: body?.ref, versionId: body?.versionId, on: body?.on };
      const restore = (more = {}) =>
        restorePageVersion(archiveDir, {
          ...more,
          ...page,
          mode: body?.mode || 'replace',
          expectedCurrentRev: body?.expectedCurrentRev,
          keepBothName: body?.keepBothName,
        });
      // Marks and notes in a book: in turn with whatever else writes them, so that a note you are just writing is either
      // there before, and nothing is brought back over it, or comes after.
      const marks = async () => {
        if (page.versionId === 'absent') return restore({ noted: false });
        const was = await getPageVersionDetail(archiveDir, page);
        const goes = body?.expectedCurrentRev === undefined || body.expectedCurrentRev === was.currentRev;
        if (goes && was.domain === 'annotations') await keepPrivateBack(archiveDir, was.currentText, was.text);
        return restore({ noted: false });
      };
      let result;
      try {
        result = await ((await resolveRefToArchivePath(archiveDir, page)).toLowerCase().startsWith('notes/') ? enqueueWrite(archiveQueueKey(archiveDir, 'notes'), marks).finally(() => keepWritten(archiveDir).catch(() => {})) /* the marks that are gone with it did not go by themselves, also when the app stops here */ : restore());
      } catch (err) {
        if (err && err.statusCode === 409 && 'currentRev' in err) {
          sendJson(res, 409, { error: err.message, currentRev: err.currentRev });
          return;
        }
        throw err;
      }
      const idx = getActiveArchiveIndex(archiveDir);
      if (idx && !idx.closed) {
        await idx.sync({ force: true }).catch(() => {});
      }
      if (result.path.startsWith('memory/notes/')) await syncNoteIndex(archiveDir).catch(() => {}); // so that the folder has it at once
      notifyArchiveChanged(archiveDir, {
        changes: [
          {
            kind: 'history',
            action: 'restored-page',
            relPath: result.path,
            mode: result.mode,
          },
        ],
      });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/history/forget',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await forgetHistoryPaths(archiveDir, {
        relPath: body?.path,
        ref: body?.ref,
        paths: body?.paths,
        on: body?.on,
      });
      notifyArchiveChanged(archiveDir, {
        changes: [
          {
            kind: 'history',
            action: 'forgotten',
            paths: result.paths,
            removedObjects: result.removedObjects,
          },
        ],
      });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/history/days/:id/restore',
    paramLabels: { id: 'day snapshot id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const keepNewerFiles = body && Object.prototype.hasOwnProperty.call(body, 'keepNewerFiles')
        ? body.keepNewerFiles !== false
        : true;
      const createCheckpoint = body && Object.prototype.hasOwnProperty.call(body, 'createCheckpoint')
        ? body.createCheckpoint !== false
        : true;
      const result = await restoreArchiveToDaySafe(archiveDir, params.id, {
        keepNewerFiles,
        createCheckpoint,
        undo: body?.undo === true,
      });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/history/restore-status',
    async handler(_req, res, { archiveDir, sendJson }) {
      const status = await getHistoryRestoreStatus(archiveDir);
      sendJson(res, 200, status);
    },
  },
  {
    method: 'POST',
    path: '/api/history/recover',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await recoverInterruptedHistoryRestore(archiveDir, { here: body?.here === true });
      sendJson(res, 200, result);
    },
  },
];
