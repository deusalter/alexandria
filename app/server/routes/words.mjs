// The words you looked up. See app/CONTRACT.md.
import { bringWordBack, keepWord, listWords, takeOutWord } from '../words.mjs';

const paramLabels = { id: 'word id' };
export const routes = [
  { method: 'GET', path: '/api/words', async handler(_req, res, { archiveDir, sendJson }) { sendJson(res, 200, { words: await listWords(archiveDir) }); } },
  { method: 'POST', path: '/api/words', async handler(req, res, { archiveDir, readJsonBody, sendJson }) { sendJson(res, 200, await keepWord(archiveDir, (await readJsonBody(req)) || {})); } },
  { method: 'DELETE', path: '/api/words/:id', paramLabels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, await takeOutWord(archiveDir, params.id)); } },
  { method: 'POST', path: '/api/words/:id/restore', paramLabels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, 200, await bringWordBack(archiveDir, params.id, (await readJsonBody(req))?.trash)); } },
];
