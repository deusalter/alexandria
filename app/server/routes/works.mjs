import { notifyArchiveChanged } from '../archive.mjs';
import { notifyFallbackSourcesChanged } from '../runtime-hooks.mjs';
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
      notifyFallbackSourcesChanged(archiveDir, params.id);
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
      notifyFallbackSourcesChanged(archiveDir);
      await notifyArchiveChanged(archiveDir, [`books/${result.workId}`]).catch(() => {});
      sendJson(res, 200, result);
    },
  },
  {
    // Your marks that went to their words when the book was read in again: one Step back, and on once more.
    method: 'POST',
    path: '/api/works/:id/marks',
    paramLabels: { id: 'work id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson, httpError }) {
      const { go } = (await readJsonBody(req)) || {}; if (go !== 'back' && go !== 'on') throw httpError(400, 'go must be "back" or "on".');
      const { marksBack, placeMarksIn } = await import('../import/place-marks.mjs');
      const result = go === 'back' ? { moved: await marksBack(archiveDir, params.id) } : await placeMarksIn(archiveDir, params.id, { again: true });
      await notifyArchiveChanged(archiveDir, ['notes']).catch(() => {});
      sendJson(res, 200, result);
    },
  },
  {
    // Step back an automatic scan-hyphen mend on a book, restoring its exact prior text, marks, and places.
    method: 'POST',
    path: '/api/works/:id/mend/back',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const { restoreBookAsItWas } = await import('../import/mend-existing.mjs');
      const result = await restoreBookAsItWas(archiveDir, params.id);
      sendJson(res, 200, result);
    },
  },
  {
    // Where words of this book that something keeps the place of stand now.
    method: 'POST',
    path: '/api/works/:id/passage',
    paramLabels: { id: 'work id' },
    async handler(req, res, { archiveDir, params, readJsonBody, sendJson, httpError }) {
      const { block, start, quote } = (await readJsonBody(req)) || {}; if (typeof block !== 'string' || typeof quote !== 'string' || !quote.trim() || quote.length > 20000) throw httpError(400, 'block and quote are needed.');
      const [{ passageNow }, { shelfOf }] = await Promise.all([import('../import/same-words.mjs'), import('../scholar/quotations.mjs')]);
      const p = passageNow({ block, start: Number.isInteger(start) ? start : null, quote }, await shelfOf(archiveDir)(params.id));
      sendJson(res, 200, { passage: p && { textId: p.textId, block: p.target, start: p.start, end: p.end, ...(p.apart ? { to: p.to, until: p.until } : {}), ...(p.mended ? { mended: true } : {}) } });
    },
  },
  {
    method: 'DELETE',
    path: '/api/works/:id/added',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const { takeLeftOut } = await import('../import/left-out.mjs');
      const result = await takeLeftOut(archiveDir, params.id);
      await notifyArchiveChanged(archiveDir, [`books/${params.id}`]).catch(() => {});
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/works/:id/added',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson, httpError }) {
      const [{ askAgain, leaveOut }, { bringLeftOut }] = await Promise.all([import('../import/left-out.mjs'), import('../check/index.mjs')]);
      await askAgain(archiveDir, params.id);
      const [given] = await bringLeftOut(archiveDir, { dirs: [`books/${params.id}`] });
      if (!given) {
        await leaveOut(archiveDir, params.id);
        await notifyArchiveChanged(archiveDir, [`books/${params.id}/meta.json`]).catch(() => {});
        throw httpError(409, 'It could not be brought back.');
      }
      sendJson(res, 200, { ok: true });
    },
  },
  {
    method: 'GET',
    path: '/api/works/:id/backlinks',
    paramLabels: { id: 'work id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      const { getBookBacklinks } = await import('../notes/book-links.mjs');
      sendJson(res, 200, await getBookBacklinks(archiveDir, params.id));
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
      notifyFallbackSourcesChanged(archiveDir);
      await notifyArchiveChanged(archiveDir, ['books']).catch(() => {});
      sendJson(res, 200, result);
    },
  },
];
