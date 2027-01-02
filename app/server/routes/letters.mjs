import { httpError } from '../http.mjs';
import { askForLetter, goOnWithLetter, letterNow, lettersNow, planLetter, seenLetter, stopLetter } from '../readers/letters.mjs';
import { addMeant, changeMeant, dropMeant, getPoetics, putLetterAway } from '../readers/store.mjs';
import { isTalking, sayTo, settleRemark, stopTalk } from '../readers/talk.mjs';
import { isReading } from '../readers/letters.mjs';

const at = '/api/manuscripts/:id/letters', meant = '/api/manuscripts/:id/poetics', paramLabels = { id: 'manuscript id', letter: 'id', remark: 'id', entry: 'id' };
// fn(archive, parameters, body): one that takes no body is not asked for any.
const route = (method, path, fn, status = 200) => ({ method, path, paramLabels, async handler(req, res, { archiveDir, params, readJsonBody, sendJson }) { sendJson(res, status, await fn(archiveDir, params, ...(fn.length > 2 ? [(await readJsonBody(req)) || {}] : []))); } });

export const routes = [
  route('GET', at, async (dir, { id }) => ({ letters: await lettersNow(dir, id) })),
  route('POST', at, async (dir, { id }, body) => ({ letter: await askForLetter(dir, id, body) }), 202),
  route('POST', `${at}/plan`, async (dir, { id }, body) => planLetter(dir, id, body)),
  route('GET', `${at}/:letter`, async (dir, { id, letter }) => ({ letter: await letterNow(dir, id, letter) })),
  route('POST', `${at}/:letter/stop`, async (dir, { id, letter }) => ({ letter: isTalking(dir, id, letter) ? await stopTalk(dir, id, letter) : await stopLetter(dir, id, letter) })),
  route('POST', `${at}/:letter/go-on`, async (dir, { id, letter }) => ({ letter: await goOnWithLetter(dir, id, letter) }), 202),
  route('POST', `${at}/:letter/seen`, async (dir, { id, letter }) => ({ letter: await seenLetter(dir, id, letter) })),
  route('POST', `${at}/:letter/say`, async (dir, { id, letter }, body) => ({ letter: await sayTo(dir, id, letter, body) }), 202),
  route('PATCH', `${at}/:letter/remarks/:remark`, async (dir, { id, letter, remark }, body) => ({ letter: await settleRemark(dir, id, letter, remark, body) })),
  route('DELETE', `${at}/:letter`, async (dir, { id, letter }) => {
    if (isReading(dir, id, letter) || isTalking(dir, id, letter)) throw httpError(409, 'It is being written. Stop it first.');
    await putLetterAway(dir, id, letter); return { ok: true };
  }),
  route('GET', meant, async (dir, { id }) => ({ entries: await getPoetics(dir, id) })),
  route('POST', meant, async (dir, { id }, { says, n }) => ({ entry: await addMeant(dir, id, { says, n }) }), 201),
  route('PATCH', `${meant}/:entry`, async (dir, { id, entry }, { says, kind }) => ({ entry: await changeMeant(dir, id, entry, { says, kind }) })),
  route('DELETE', `${meant}/:entry`, async (dir, { id, entry }) => { await dropMeant(dir, id, entry); return { ok: true }; }),
];
