// The people, places and threads of a draft, kept. What the person says of them is manuscripts/<id>/people.json, beside the chapters and
// never in them. What was counted is a cache in .alexandria/people that can be deleted, and is counted again in a thread of its own.
import fs from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { atomicWriteFile, atomicWriteJson, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { assertManuscriptId, formatChapterKey, hashBytes, manuscriptDir, manuscriptMetaPath, withManuscriptLock } from '../manuscripts/paths.mjs';
import { KINDS, keyOf } from './cast.mjs';

const HOW = 1, LONGEST = 120, MOST = 4000;   // HOW: raised when the finding itself changes, so that everything is counted anew
const filePath = (archiveDir, id) => safeResolve(manuscriptDir(archiveDir, id), 'people.json'), cachePath = (archiveDir, id) => safeResolve(archiveDir, '.alexandria', 'people', `${id}.json`);

// ---- what the person says ----
const isText = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= LONGEST && !/[\n\r\0]/.test(s), isPair = (p) => Array.isArray(p) && p.length === 2 && p.every(isText) && keyOf(p[0]) !== keyOf(p[1]);
const lineOf = (l) => { const name = l.name.trim(), seen = new Set([keyOf(name)]); return { name, also: (Array.isArray(l.also) ? l.also : []).filter(isText).map((s) => s.trim()).filter((s) => !seen.has(keyOf(s)) && seen.add(keyOf(s))) }; };
// Only what makes sense is read; what does not is left out here and stays in the file.
function understood(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}, out = {};
  for (const kind of KINDS) out[kind] = (Array.isArray(o[kind]) ? o[kind] : []).map((l) => (typeof l === 'string' ? { name: l } : l)).filter((l) => l && isText(l.name)).map(lineOf);
  out.not = (Array.isArray(o.not) ? o.not : []).filter(isText); out.apart = (Array.isArray(o.apart) ? o.apart : []).filter(isPair); return out;
}
async function readSaid(archiveDir, id) {
  let bytes; try { bytes = await fs.readFile(filePath(archiveDir, id)); } catch (e) { if (e.code === 'ENOENT') return { rev: '', said: understood(null), raw: {} }; throw e; }
  let raw = null; try { raw = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); } catch { /* somebody's hand was in it: see saySo */ }
  const broken = !raw || typeof raw !== 'object' || Array.isArray(raw); return { rev: hashBytes(bytes), said: understood(raw), raw: broken ? {} : raw, broken };
}
function checked(said) {
  if (!said || typeof said !== 'object' || Array.isArray(said)) throw httpError(400, 'said must be an object with people, places, threads, not and apart.');
  for (const key of [...KINDS, 'not', 'apart']) if (said[key] !== undefined && (!Array.isArray(said[key]) || said[key].length > MOST)) throw httpError(400, `${key} must be a list.`);
  for (const kind of KINDS) for (const l of said[kind] || []) if (!l || !isText(l.name) || (l.also !== undefined && !(Array.isArray(l.also) && l.also.length <= MOST && l.also.every(isText)))) throw httpError(400, `Each of ${kind} needs a name of at most ${LONGEST} letters.`);
  if (!(said.not || []).every(isText)) throw httpError(400, 'not must be a list of names.'); if (!(said.apart || []).every(isPair)) throw httpError(400, 'apart must be a list of pairs of names.'); return understood(said);
}
const exists = async (archiveDir, id) => { assertManuscriptId(id); try { await fs.access(manuscriptMetaPath(archiveDir, id)); } catch { throw httpError(404, `Manuscript "${id}" not found.`); } };

export async function saySo(archiveDir, id, body) {
  await exists(archiveDir, id); const said = checked(body?.said);
  return withManuscriptLock(archiveDir, id, async () => {
    const now = await readSaid(archiveDir, id); if ((body.rev || '') !== now.rev) return { status: 409, error: 'This was changed somewhere else.', rev: now.rev, said: now.said };
    if (now.broken) await moveToTrash(archiveDir, filePath(archiveDir, id));   // it is not written over
    await atomicWriteJson(filePath(archiveDir, id), { ...now.raw, ...said }); return { status: 200, rev: (await readSaid(archiveDir, id)).rev, said };
  });
}

// ---- what is counted ----
const counting = new Map();
function countApart(texts, said) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), { execArgv: [], workerData: { texts, said } }); let done = false; const end = (fn, value) => { if (done) return; done = true; fn(value); };
    worker.on('message', (m) => (m.error ? end(reject, new Error(m.error)) : end(resolve, m.cast))); worker.on('error', (e) => end(reject, e)); worker.on('exit', (code) => end(reject, new Error(`Counting stopped (${code}).`)));
  });
}
const nothing = { lines: [], perhaps: [], offered: [] };

// What is kept, at once. `fresh` says whether it is of the words as they stand; with `now` it is counted again first when it is not.
export async function castFor(archiveDir, id, { now = false } = {}) {
  assertManuscriptId(id); const [{ manuscript, texts }, { rev, said }] = await Promise.all([getDraft(archiveDir, id), readSaid(archiveDir, id)]);
  const here = (manuscript.chapters || []).map((c) => { const key = formatChapterKey(c.n), t = texts[key] || { text: '', rev: '' }; return { n: key, text: t.text, rev: t.rev, title: c.title || '', ...(c.part && { part: c.part }) }; });
  const key = hashBytes(Buffer.from(JSON.stringify([HOW, said, here.map((c) => [c.n, c.rev])]))), chapters = here.map(({ text, rev: _, ...c }) => ({ ...c, size: text.length }));
  const at = cachePath(archiveDir, id); let kept = null; try { const c = JSON.parse(await fs.readFile(at, 'utf8')); if (c && typeof c.key === 'string' && Array.isArray(c.cast?.lines)) kept = c; } catch { /* none yet, or no use */ }
  const answer = (cast, fresh) => ({ rev, said, chapters, ...cast, fresh });
  if (kept?.key === key) return answer(kept.cast, true); if (!now) return answer(kept?.cast || nothing, false);
  const job = at + '\n' + key; let run = counting.get(job);
  if (!run) { run = countApart(here.map(({ n, text }) => ({ n, text })), said).then(async (cast) => { try { await atomicWriteFile(at, JSON.stringify({ key, cast })); } catch { /* it is only a cache */ } return cast; }).finally(() => counting.delete(job)); counting.set(job, run); }
  return answer(await run, true);
}
