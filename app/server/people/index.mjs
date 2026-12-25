// The people, places and threads of a draft, kept. What the person says of them is manuscripts/<id>/people.json, beside the chapters and
// never in them. What was counted is a cache in .alexandria/people that can be deleted, and is counted again in a thread of its own.
import fs from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { atomicWriteFile, atomicWriteJson, copyToTrash, moveToTrash, safeResolve } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { getDraft } from '../manuscripts/draft.mjs';
import { assertManuscriptId, formatChapterKey, hashBytes, manuscriptDir, manuscriptMetaPath, withManuscriptLock } from '../manuscripts/paths.mjs';
import { KINDS, keyOf } from './cast.mjs';

const LONGEST = 120, MOST = 4000;
// When the finding itself changes everything is counted anew: what was counted is kept under the files that found it.
let how; const HOW = () => (how ||= Promise.all(['cast', 'names', 'threads'].map((f) => fs.readFile(new URL(`./${f}.mjs`, import.meta.url)))).then((l) => hashBytes(Buffer.concat(l))).catch((e) => { how = null; throw e; }));
const filePath = (archiveDir, id) => safeResolve(manuscriptDir(archiveDir, id), 'people.json'), cachePath = (archiveDir, id) => safeResolve(archiveDir, '.alexandria', 'people', `${id}.json`);

// ---- what the person says ----
const isText = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= LONGEST && !/[\n\r\0]/.test(s), isPair = (p) => Array.isArray(p) && p.length === 2 && p.every(isText) && keyOf(p[0]) !== keyOf(p[1]);
const some = (x) => (Array.isArray(x) ? x : typeof x === 'string' ? [x] : []), lineOf = (l) => { const name = l.name.trim(), seen = new Set([keyOf(name)]); return { name, also: some(l.also).filter(isText).map((s) => s.trim()).filter((s) => !seen.has(keyOf(s)) && seen.add(keyOf(s))) }; };
// A hand may write a single name or a single entry where a list belongs, or each name with what else it is called: { "Reyes": ["the captain"] }.
// What could be either is taken for an entry, so that no word in it is ever made into somebody's name.
const listOf = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? 'name' in x || 'also' in x || !Object.values(x).every((v) => v && typeof v === 'object') ? [x] : Object.entries(x).map(([name, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? { name, ...v, name } : { name, also: v })) : some(x)).map((l) => (typeof l === 'string' ? { name: l } : l)), makesSense = (l) => !!l && isText(l.name), pairsOf = (x) => (isPair(x) ? [x] : some(x));
// Only what makes sense is read; what does not is left out here and stays in the file.
function understood(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}, out = {};
  for (const kind of KINDS) out[kind] = listOf(o[kind]).filter(makesSense).map(lineOf);
  out.not = some(o.not).filter(isText); out.apart = pairsOf(o.apart).filter(isPair); return out;
}
// What is said now, in the file as a hand has left it: a note on one of the names stays with it, and so does what says nothing to us.
function written(raw, said) {
  const old = KINDS.flatMap((kind) => listOf(raw[kind]).filter(makesSense).map((l) => ({ kind, l }))), out = { ...raw, ...said };
  // A name that is in two lists keeps to its own; one that is said to be something else brings its notes along.
  const before = (kind, name) => { const is = (o) => keyOf(o.l.name) === keyOf(name), own = old.findIndex((o) => is(o) && o.kind === kind), i = own < 0 ? old.findIndex((o) => is(o) && !said[o.kind].some((l) => keyOf(l.name) === keyOf(name))) : own; return i < 0 ? null : old.splice(i, 1)[0].l; };
  for (const kind of KINDS) out[kind] = [...said[kind].map((l) => { const was = before(kind, l.name); return !was ? l : { ...was, ...l, also: [...l.also, ...some(was.also).filter((s) => !isText(s))] }; }), ...listOf(raw[kind]).filter((l) => !makesSense(l))];
  out.not = [...said.not, ...some(raw.not).filter((s) => !isText(s))]; out.apart = [...said.apart, ...pairsOf(raw.apart).filter((p) => !isPair(p))]; return out;
}
// Whether something stands where a name belongs that is none: it stays in the file, and is not read.
const strange = (x) => (x ?? null) !== null && typeof x !== 'string' && !Array.isArray(x), renamed = (x) => !!x && typeof x === 'object' && !Array.isArray(x) && listOf(x)[0] !== x && Object.values(x).some((v) => v && !Array.isArray(v) && 'name' in v);
const unread = (raw) => strange(raw.not) || strange(raw.apart) || KINDS.some((kind) => renamed(raw[kind])) || KINDS.some((kind) => (raw[kind] ?? null) !== null && (!['string', 'object'].includes(typeof raw[kind]) || listOf(raw[kind]).some((l) => !makesSense(l) || ((l.also ?? null) !== null && !(typeof l.also === 'string' || Array.isArray(l.also)) || !some(l.also).every(isText)))))
  || !some(raw.not ?? []).every(isText) || !pairsOf(raw.apart ?? []).every(isPair);
const plain = (x) => !!x && typeof x === 'object' && !Array.isArray(x), words = (x) => (x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => [...(Array.isArray(x) ? [] : [k]), ...words(v)]) : x === null || x === undefined ? [] : [String(x).trim()]);
// Everything in the file but the words of its form, where they are that: a note may say "people", and somebody be called Also.
const entry = (l) => (plain(l) ? Object.entries(l).flatMap(([k, v]) => [...(k === 'name' || k === 'also' ? [] : [k]), ...words(v)]) : words(l));
const inside = (raw) => Object.entries(raw).flatMap(([k, v]) => k === 'not' || k === 'apart' ? words(v) : !KINDS.includes(k) ? [k, ...words(v)] : Array.isArray(v) ? v.flatMap(entry) : plain(v) && listOf(v)[0] !== v ? Object.entries(v).flatMap(([name, x]) => [name, ...entry(x)]) : entry(v));
// What a hand has written beyond the names themselves, each word as often as it stands there: two may have the same note.
const byHand = (raw) => { const n = new Map(); for (const w of inside(raw)) n.set(w, (n.get(w) || 0) + 1); for (const w of inside(understood(raw))) if (n.get(w) > 0) n.set(w, n.get(w) - 1); return n; };
const loses = (raw, out) => { const kept = byHand(out); return [...byHand(raw)].some(([w, n]) => n > (kept.get(w) || 0)); };
/**
 * What two computers say of the names in a draft, as one: every name with all it is called on either. Two that you hold apart
 * on one of them are not made one by the other, and a name that is somebody is not none.
 */
export function bothSaid(a, b) {
  const [first, second] = JSON.stringify(a) <= JSON.stringify(b) ? [a, b] : [b, a]; // so that both computers come to the same
  const once = (list) => [...new Map(list.map((x) => [JSON.stringify(x), x])).values()], of = (l) => [l.name, ...l.also].map(keyOf), lines = [], odd = {};
  const apart = once([first, second].flatMap((raw) => pairsOf(raw.apart))), held = (x, y) => apart.some((p) => isPair(p) && [x, y].sort().join('\0') === p.map(keyOf).sort().join('\0'));
  for (const kind of KINDS) {
    const all = [first, second].flatMap((raw) => listOf(raw[kind])); odd[kind] = once(all.filter((l) => !makesSense(l)));
    for (const raw of all.filter(makesSense)) {
      const l = { ...raw, ...lineOf(raw) }, its = lines.filter((x) => (of(x.l).includes(keyOf(l.name)) || l.also.some((s) => keyOf(s) === keyOf(x.l.name))) && !held(keyOf(x.l.name), keyOf(l.name))), was = its.shift();
      if (!was) { lines.push({ kind, l }); continue; }
      for (const x of [{ l }, ...its]) was.l = { ...x.l, ...was.l, also: lineOf({ name: was.l.name, also: [...was.l.also, x.l.name, ...x.l.also] }).also };
      for (const x of its) lines.splice(lines.indexOf(x), 1);
    }
  }
  for (const { l } of lines) l.also = l.also.filter((s) => !held(keyOf(l.name), keyOf(s)));
  const out = { ...second, ...first }, some1 = new Set(lines.flatMap(({ l }) => of(l)));
  for (const kind of KINDS) out[kind] = [...lines.filter((x) => x.kind === kind).map((x) => x.l), ...odd[kind]];
  out.not = [...new Map([first, second].flatMap((raw) => some(raw.not)).map((s) => [isText(s) ? keyOf(s) : JSON.stringify(s), s])).values()].filter((s) => !isText(s) || !some1.has(keyOf(s))); out.apart = apart; return out;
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
    const out = written(now.raw, said); if (loses(now.raw, out)) await copyToTrash(archiveDir, filePath(archiveDir, id));
    await atomicWriteJson(filePath(archiveDir, id), out); return { status: 200, rev: (await readSaid(archiveDir, id)).rev, said };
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
  assertManuscriptId(id); const [{ manuscript, texts }, { rev, said, raw, broken }] = await Promise.all([getDraft(archiveDir, id), readSaid(archiveDir, id)]);
  const here = (manuscript.chapters || []).map((c) => { const key = formatChapterKey(c.n), t = texts[key] || { text: '', rev: '' }; return { n: key, text: t.text, rev: t.rev, title: c.title || '', ...(c.part && { part: c.part }) }; });
  const key = hashBytes(Buffer.from(JSON.stringify([await HOW(), said, here.map((c) => [c.n, c.rev])]))), chapters = here.map(({ text, rev: _, ...c }) => ({ ...c, size: text.length }));
  const at = cachePath(archiveDir, id); let kept = null; try { const c = JSON.parse(await fs.readFile(at, 'utf8')); if (c && typeof c.key === 'string' && Array.isArray(c.cast?.lines)) kept = c; } catch { /* none yet, or no use */ }
  const answer = (cast, fresh) => ({ rev, said, chapters, ...cast, fresh, ...(broken ? { unread: true } : unread(raw) && { unread: 'part' }) });
  if (kept?.key === key) return answer(kept.cast, true); if (!now) return answer(kept?.cast || nothing, false);
  const job = at + '\n' + key; let run = counting.get(job);
  if (!run) { run = countApart(here.map(({ n, text }) => ({ n, text })), said).then(async (cast) => { try { await atomicWriteFile(at, JSON.stringify({ key, cast })); } catch { /* it is only a cache */ } return cast; }).finally(() => counting.delete(job)); counting.set(job, run); }
  return answer(await run, true);
}
