import { askFor, backAsked, besideAsked, drawn, getAsked, goOnAsked, leaveAsked, listAsked, lookAsked, planAsked, seenAsked, stopAsked, takeAsked } from '../team/asked.mjs';
import { httpError } from '../http.mjs';
import { novelOf, novelOfNote, sayNovel } from '../team/novel.mjs';
import { modelsOf } from '../team/models.mjs';
import { indexFor } from '../team/theindex.mjs';

const labels = { id: 'manuscript id', asked: 'id' }, at = '/api/manuscripts/:id/asked';
// only: the ids of single changes and pages. Without it, all of the work is meant.
const only = (body) => { const l = body?.only; if (l === undefined || l === null) return null; if (!Array.isArray(l) || !l.length || !l.every((x) => typeof x === 'string')) throw httpError(400, 'only must be a list of ids.'); return l; };
const some = (body) => { const l = only(body); if (!l) throw httpError(400, 'Say which, in only.'); return l; };
const act = (name, fn, { status = 200, bare = false } = {}) => ({ method: 'POST', path: `${at}/:asked/${name}`, paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, status, { asked: (await drawn(archiveDir, params.id, [await fn(archiveDir, params.id, params.asked, bare ? null : await readJsonBody(req))]))[0] }); } });

export const routes = [
  { method: 'GET', path: '/api/agents/:agent/models', paramLabels: { agent: 'agent' }, async handler(_req, res, { params, sendJson }) { sendJson(res, 200, { models: await modelsOf(params.agent) }); } },
  { method: 'GET', path: '/api/novel-of', async handler(_req, res, { archiveDir, query, sendJson }) { sendJson(res, 200, await novelOfNote(archiveDir, query.get('path') || '')); } },
  { method: 'GET', path: '/api/manuscripts/:id/belongs', paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, await novelOf(archiveDir, params.id)); } },
  { method: 'PUT', path: '/api/manuscripts/:id/belongs', paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, 200, await sayNovel(archiveDir, params.id, await readJsonBody(req))); } },
  { method: 'GET', path: '/api/manuscripts/:id/index', paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, await indexFor(archiveDir, params.id)); } },
  { method: 'GET', path: at, paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, { asked: await drawn(archiveDir, params.id, await listAsked(archiveDir, params.id)) }); } },
  { method: 'POST', path: at, paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, 202, { asked: (await drawn(archiveDir, params.id, [await askFor(archiveDir, params.id, await readJsonBody(req))]))[0] }); } },
  { method: 'POST', path: `${at}/plan`, paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, 200, await planAsked(archiveDir, params.id, await readJsonBody(req))); } },
  { method: 'GET', path: `${at}/:asked`, paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, { asked: (await drawn(archiveDir, params.id, [await getAsked(archiveDir, params.id, params.asked)]))[0] }); } },
  act('stop', (dir, ms, id) => stopAsked(dir, ms, id), { bare: true }),
  act('go-on', (dir, ms, id) => goOnAsked(dir, ms, id), { status: 202, bare: true }),
  act('look', (dir, ms, id, body) => lookAsked(dir, ms, id, body?.looks), { status: 202 }),
  act('back', (dir, ms, id, body) => backAsked(dir, ms, id, only(body))),
  act('take', (dir, ms, id, body) => takeAsked(dir, ms, id, only(body))),
  act('leave', (dir, ms, id, body) => leaveAsked(dir, ms, id, some(body))),
  act('beside', (dir, ms, id, body) => besideAsked(dir, ms, id, some(body))),
  act('seen', (dir, ms, id, body) => seenAsked(dir, ms, id, only(body))),
];
