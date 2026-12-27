import { chooseRule, ruleList, projectSkills } from '../agents/project-rules.mjs';
import { askFor, backAsked, besideAsked, drawn, getAsked, goOnAsked, leaveAsked, listAsked, planAsked, seenAsked, stopAsked, takeAsked } from '../team/asked.mjs';
import { homeNotes } from '../team/studio-notes.mjs';
import { httpError, MAX_DRAFT_BYTES } from '../http.mjs';
import { novelOf, novelOfNote, sayNovel } from '../team/novel.mjs';

const labels = { id: 'manuscript id', asked: 'id' }, at = '/api/manuscripts/:id/asked';
// only: the ids of single changes and pages. Without it, all of the work is meant.
const only = (body) => { const l = body?.only; if (l === undefined || l === null) return null; if (!Array.isArray(l) || !l.length || !l.every((x) => typeof x === 'string')) throw httpError(400, 'only must be a list of ids.'); return l; };
const some = (body) => { const l = only(body); if (!l) throw httpError(400, 'Say which, in only.'); return l; };
const act = (name, fn, { status = 200, bare = false } = {}) => ({ method: 'POST', path: `${at}/:asked/${name}`, paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, status, { asked: (await drawn(archiveDir, params.id, [await fn(archiveDir, params.id, params.asked, bare ? null : await readJsonBody(req))]))[0] }); } });

export const routes = [
  {
    method: 'POST', path: '/api/studio/notes',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const result = await homeNotes(archiveDir, await readJsonBody(req, MAX_DRAFT_BYTES), res);
      if (result && !res.destroyed) sendJson(res, 200, result);
    },
  },
  { method: 'GET', path: '/api/project-skills', async handler(_req, res, { archiveDir, query, sendJson }) { sendJson(res, 200, await projectSkills(archiveDir, query.get('ref'))); } },
  { method: 'GET', path: '/api/project-rules', async handler(_req, res, { archiveDir, query, sendJson }) { sendJson(res, 200, await ruleList(archiveDir, Object.fromEntries(query))); } },
  { method: 'PUT', path: '/api/project-rules', async handler(req, res, { archiveDir, readJsonBody, sendJson }) { await chooseRule(archiveDir, await readJsonBody(req)); sendJson(res, 200, { ok: true }); } },
  { method: 'GET', path: '/api/novel-of', async handler(_req, res, { archiveDir, query, sendJson }) { sendJson(res, 200, await novelOfNote(archiveDir, query.get('path') || '')); } },
  { method: 'GET', path: '/api/manuscripts/:id/belongs', paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, await novelOf(archiveDir, params.id)); } },
  { method: 'PUT', path: '/api/manuscripts/:id/belongs', paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, 200, await sayNovel(archiveDir, params.id, await readJsonBody(req))); } },
  { method: 'GET', path: at, paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, { asked: await drawn(archiveDir, params.id, await listAsked(archiveDir, params.id)) }); } },
  { method: 'POST', path: at, paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, 202, { asked: (await drawn(archiveDir, params.id, [await askFor(archiveDir, params.id, await readJsonBody(req))]))[0] }); } },
  { method: 'POST', path: `${at}/plan`, paramLabels: labels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, 200, await planAsked(archiveDir, params.id, await readJsonBody(req))); } },
  { method: 'GET', path: `${at}/:asked`, paramLabels: labels, async handler(_req, res, { archiveDir, params, sendJson }) { sendJson(res, 200, { asked: (await drawn(archiveDir, params.id, [await getAsked(archiveDir, params.id, params.asked)]))[0] }); } },
  act('stop', (dir, ms, id) => stopAsked(dir, ms, id), { bare: true }),
  act('go-on', (dir, ms, id) => goOnAsked(dir, ms, id), { status: 202, bare: true }),
  act('back', (dir, ms, id, body) => backAsked(dir, ms, id, only(body))),
  act('take', (dir, ms, id, body) => takeAsked(dir, ms, id, only(body))),
  act('leave', (dir, ms, id, body) => leaveAsked(dir, ms, id, some(body))),
  act('beside', (dir, ms, id, body) => besideAsked(dir, ms, id, some(body))),
  act('seen', (dir, ms, id, body) => seenAsked(dir, ms, id, only(body))),
];
