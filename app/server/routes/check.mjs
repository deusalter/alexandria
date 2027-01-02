import { claimNotices, getCheck, resolveCheck, runCheck } from '../check/index.mjs';
import { listUnreadableFiles, probeArchiveUnreadableNow } from '../sync/unreadable.mjs';
import { getVectors, missingFromApp } from '../vectors-fetch.mjs';
import { noBackup } from './export.mjs';

function waitingItems(archiveDir) {
  return listUnreadableFiles(archiveDir).map((w) => ({
    id: `wait:${w.relPath}`,
    code: 'waiting',
    head: 'Waiting for files',
    name: w.name,
    file: w.relPath,
    problem: w.reason,
    since: w.since,
    fix: { kind: 'retry', label: 'Try again' },
  }));
}

/** What needs you, and apart from it what is missing from the app itself. */
const listed = async (archiveDir) => {
  const base = await getCheck(archiveDir);
  return {
    ...base,
    items: [...waitingItems(archiveDir), ...(base.items || [])],
    app: await missingFromApp(archiveDir),
  };
};

export const routes = [
  {
    method: 'GET',
    path: '/api/archive/check',
    async handler(_req, res, { archiveDir, sendJson }) {
      const none = await noBackup(archiveDir);
      sendJson(res, 200, { ...(await listed(archiveDir)), ...(none ? { noBackup: none } : {}) });
    },
  },
  {
    method: 'POST',
    path: '/api/archive/check',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      await probeArchiveUnreadableNow(archiveDir);
      await runCheck(archiveDir, { full: body?.full === true });
      sendJson(res, 200, await listed(archiveDir));
    },
  },
  {
    method: 'POST',
    path: '/api/archive/check/notice',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      sendJson(res, 200, { ids: await claimNotices(archiveDir, body?.ids) });
    },
  },
  {
    method: 'POST',
    path: '/api/archive/check/resolve',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const isWaitRetry =
        (typeof body?.id === 'string' && body.id.startsWith('wait:')) ||
        (Array.isArray(body?.ids) && body.ids.length > 0 && body.ids.every((id) => typeof id === 'string' && id.startsWith('wait:')));
      if (isWaitRetry) {
        const before = listUnreadableFiles(archiveDir).length;
        const left = await probeArchiveUnreadableNow(archiveDir);
        const done =
          left.length === 0
            ? 'Read.'
            : left.length < before
              ? 'Read what arrived; still waiting for the rest.'
              : 'Still waiting for the file.';
        return sendJson(res, 200, { ...(await listed(archiveDir)), done });
      }
      try {
        const resolved = await resolveCheck(archiveDir, body);
        sendJson(res, 200, {
          ...resolved,
          items: [...waitingItems(archiveDir), ...(resolved.items || [])],
          app: await missingFromApp(archiveDir),
        });
      } catch (err) {
        if (!err?.items) throw err;
        sendJson(res, 409, {
          error: err.message,
          items: [...waitingItems(archiveDir), ...err.items],
          app: await missingFromApp(archiveDir),
        });
      }
    },
  },
  {
    method: 'POST',
    path: '/api/app/vectors',
    async handler(_req, res, { archiveDir, sendJson }) {
      try {
        await getVectors(archiveDir);
      } catch (err) {
        console.error(`The word vectors could not be fetched: ${err?.message || err}`);
        return sendJson(res, 502, { error: 'The file could not be fetched.' });
      }
      sendJson(res, 200, { ...(await listed(archiveDir)), done: 'Search by meaning is on.' });
    },
  },
];
