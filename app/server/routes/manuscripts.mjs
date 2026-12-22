import { createManuscript, saveManuscriptChapter } from '../writes.mjs';
import { MAX_CHAPTER_BYTES, wrapSingle } from '../http.mjs';

export const routes = [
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
