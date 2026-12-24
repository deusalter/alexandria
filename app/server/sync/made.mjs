// What agents made for you, when two computers have it twice: an errand, a discovery, a conversation, a look of the graph,
// the morning page; and the settings of discoveries, of which what sends least stays. Nobody
// has to choose between two files of data. Two different things under one name both stay, one of them under another
// name; of one thing that went on in two places, the version that is further along stays, and the other goes to the trash.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, copyToTrash, moveToTrash, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { hashOf, otherId } from '../given-ids.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { withManuscriptLock } from '../manuscripts/paths.mjs';
import { settleDraft } from './chapters.mjs';
import { listOfDraft } from './drafts.mjs';
import { researchOf } from './research.mjs';
import { copyIn } from './pages.mjs';

const PATIENCE_MS = 10 * 60 * 1000;
const PLACES = [
  ['errand', /^errands\/(e-\d{3,})\.json$/],
  ['discovery', /^discoveries\/(d-\d+)\.json$/],
  ['summon', /^summons\/(s-\d+)\.json$/],
  ['settings', /^discoveries\/(settings)\.json$/],
  ['look', /^compositions\/([a-z0-9-]+)\.json$/],
  ['picture', /^compositions\/([a-z0-9-]+)\.jpg$/],
  ['draft', /^manuscripts\/(ms-[a-z0-9-]+)\/manuscript\.json$/i],
  ['morning', /^mornings\/(\d{4}-\d{2}-\d{2})\.json$/],
];
/** What you and the app write in one file, and where both of two versions can stay. */
const writtenOf = (rel) => listOfDraft(rel) || researchOf(rel);
/** `{ kind, id }` of a file that an agent made, or that is settled as those are, or null. */
export function madeOf(rel) {
  for (const [kind, place] of PLACES) {
    const id = place.exec(rel)?.[1];
    if (id) return { kind, id };
  }
  const its = writtenOf(rel);
  return its && { kind: 'written', id: its.id };
}

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const later = (a, b) => {
  const [x, y] = [String(a.at || ''), String(b.at || '')];
  return x === y ? JSON.stringify(a) >= JSON.stringify(b) : x > y;
};
const claimsOf = (errand) => [errand.answer, ...(Array.isArray(errand.earlier) ? errand.earlier : [])].flatMap((a) => (Array.isArray(a?.claims) ? a.claims : []));

/** One errand as two computers have it: the one that is further along, with what you decided and saw on either. */
export function oneErrand(a, b) {
  const [first, second] = later(a, b) ? [a, b] : [b, a];
  const out = structuredClone(first);
  const seen = [a.seenAt, b.seenAt].filter(Boolean).sort()[0];
  if (seen && out.state === 'done') out.seenAt = seen;
  const decided = new Map(claimsOf(second).filter((c) => c.state && c.state !== 'open').map((c) => [`${c.id} ${c.text}`, c]));
  for (const claim of claimsOf(out)) {
    const its = claim.state === 'open' && decided.get(`${claim.id} ${claim.text}`);
    if (its) Object.assign(claim, { state: its.state, ...(its.proposalId ? { proposalId: its.proposalId } : {}) });
  }
  return out;
}

/** One discovery: what you answered to it on either computer, the later answer when you did on both. */
export function oneDiscovery(a, b) {
  const answered = (d) => (d.status && d.status !== 'new' ? `1 ${d.response?.date || ''} ${JSON.stringify(d)}` : `0 ${JSON.stringify(d)}`);
  const [first, second] = answered(a) >= answered(b) ? [a, b] : [b, a], out = structuredClone(first);
  if (!out.response && second.response) out.response = second.response;
  const answers = [...new Map([first, second].flatMap((d) => (Array.isArray(d.answers) ? d.answers : [])).map((x) => [JSON.stringify(x), x])).values()];
  if (answers.length) out.answers = answers.sort((x, y) => String(x.date || '').localeCompare(String(y.date || '')));
  return out;
}

/** One conversation, when one of the two only goes on where the other stops; null when something else was said on each. */
export function oneConversation(a, b) {
  const said = (c) => (Array.isArray(c.turns) ? c.turns : []).map((t) => [t?.by, String(t?.text || '')]);
  const goesOn = (long, short) => long.length >= short.length && short.every(([by, text], i) => long[i][0] === by && (long[i][1] === text || (i === short.length - 1 && long[i][1].startsWith(text))));
  const [x, y] = [said(a), said(b)], [xy, yx] = [goesOn(x, y), goesOn(y, x)];
  if (!xy && !yx) return null;
  const last = (c) => `${c.updatedAt || ''} ${JSON.stringify(c)}`;
  return xy && yx ? (last(a) >= last(b) ? a : b) : xy ? a : b;
}

// What has a number: when two are the same thing, and how they become one.
const NUMBERED = {
  errand: { letter: 'e', folder: 'errands', same: ['asked', 'question', 'agent'], one: oneErrand },
  discovery: { letter: 'd', folder: 'discoveries', same: ['date', 'agent', 'title', 'pairKey'], one: oneDiscovery },
  summon: { letter: 's', folder: 'summons', same: ['createdAt', 'agent', 'prompt'], one: oneConversation },
};
async function settleNumbered(kind, base, file, mine, theirs, id) {
  const { letter, folder, same, one } = NUMBERED[kind];
  if (theirs.id !== id || (mine && mine.id !== id)) return false;
  // While an answer is being written, its conversation is written again and again as this computer has it.
  if (kind === 'summon' && (await import('../agents/threads.mjs')).isConversationRunning(base, id)) return false;
  if (!mine) {
    await atomicWriteJson(file, theirs);
    return true;
  }
  const both = same.every((key) => mine[key] === theirs[key]) ? one(mine, theirs) : null;
  if (both) {
    if (JSON.stringify(both) === JSON.stringify(mine)) return true;
    await copyToTrash(base, file);
    await atomicWriteJson(file, both);
    return true;
  }
  const other = otherId(letter, [same.map((key) => theirs[key] ?? null), kind === 'summon' ? theirs.turns : null]), its = { ...theirs, id: other };
  const to = safeResolve(base, folder, `${other}.json`), there = await readJsonIfExists(to, null);
  await atomicWriteJson(to, (there && one(there, its)) || its);
  return true;
}

/** Of two settings the one that asks agents less, sends less and asks you first. */
export function leastOf(a, b) {
  const out = { ...b, ...a }, less = (x, y) => (typeof x === 'number' && typeof y === 'number' ? Math.min(x, y) : (x ?? y)), modes = ['off', 'ask', 'daily'];
  if (modes.includes(a.mode) && modes.includes(b.mode)) out.mode = modes[Math.min(modes.indexOf(a.mode), modes.indexOf(b.mode))];
  for (const key of ['perDay', 'ceiling']) if (key in out) out[key] = less(a[key], b[key]);
  if (typeof a.idleSeconds === 'number' && typeof b.idleSeconds === 'number') out.idleSeconds = Math.max(a.idleSeconds, b.idleSeconds);
  if (b.respectBattery === true) out.respectBattery = true;
  if ('yes' in out && JSON.stringify(a.yes) !== JSON.stringify(b.yes)) out.yes = null;
  const [x, y] = [a.whileWriting, b.whileWriting].map((w) => (isObject(w) ? w : {}));
  if (a.whileWriting || b.whileWriting) {
    const alike = x.allowed === y.allowed && x.agent === y.agent, { agent, ...rest } = { ...y, ...x };
    out.whileWriting = { ...rest, allowed: alike ? (x.allowed ?? null) : x.allowed === false || y.allowed === false ? false : null, ...(alike && agent ? { agent } : {}) };
    if ('ceiling' in rest) out.whileWriting.ceiling = less(x.ceiling, y.ceiling);
  }
  return out;
}
async function settleSettings(base, file, mine, theirs) {
  const least = mine ? leastOf(mine, theirs) : theirs;
  if (mine && JSON.stringify(least) === JSON.stringify(mine)) return true;
  if (mine) await copyToTrash(base, file);
  await atomicWriteJson(file, least);
  return true;
}

/** The copy of a look's picture that came with the copy of the look: from the same computer, when the names say which. */
async function pictureBeside(base, id, copyName) {
  const dir = safeResolve(base, 'compositions');
  const names = await fs.readdir(dir).catch(() => []);
  const copies = [];
  for (const name of names) if ((await copyIn('compositions', dir, name, names))?.originalName === `${id}.jpg`) copies.push(name);
  const tag = (name) => name.slice(id.length).replace(/\.[^.]+$/, '');
  const name = copies.find((n) => copyName && tag(n) === tag(copyName)) || (copies.length === 1 ? copies[0] : null);
  return name && path.join(dir, name);
}

async function settleLook(base, file, mine, theirs, id, copyName) {
  if (mine && JSON.stringify(mine) === JSON.stringify(theirs)) return true;
  const picture = await pictureBeside(base, id, copyName);
  // The look has come and its picture not yet. After a while the picture of the one that is here has to do.
  if (!picture && copyName && mine) {
    const { ctimeMs } = await fs.stat(safeResolve(base, 'compositions', copyName));
    if (Date.now() - ctimeMs < PATIENCE_MS) return false;
  }
  const from = picture || safeResolve(base, 'compositions', `${id}.jpg`);
  const jpeg = await fs.readFile(from).catch(() => null);
  if (!jpeg?.length) return false; // it has not come yet
  const to = mine ? `${id}-${hashOf(theirs).slice(0, 6)}` : id;
  await atomicWriteFile(safeResolve(base, 'compositions', `${to}.jpg`), jpeg, null);
  await atomicWriteJson(safeResolve(base, 'compositions', `${to}.json`), theirs);
  if (picture) await moveToTrash(base, picture);
  return true;
}

async function settleWritten(base, file, mine, theirs, { both }) {
  const all = mine === null ? theirs : both(mine, theirs);
  if (JSON.stringify(all) === JSON.stringify(mine)) return true;
  if (mine !== null) await copyToTrash(base, file);
  await atomicWriteJson(file, all);
  return true;
}

async function settleMorning(base, file, mine, theirs) {
  if (mine && later(mine, theirs)) return true;
  if (mine) await copyToTrash(base, file);
  await atomicWriteJson(file, theirs);
  return true;
}

/**
 * Makes `rel` right when another computer's version of it lies in `copyAbs`, or git wrote both into it (`sides`, two
 * texts). True when it is done, false when it cannot be done now, null when it is nothing that is settled here.
 */
export async function settleMade(base, rel, { copyAbs = null, sides = null }) {
  const { kind, id } = madeOf(rel) || {};
  if (!kind) return null;
  if (kind === 'picture') return true; // it goes with its look, and is left alone until that is here
  const file = safeResolve(base, ...rel.split('/'));
  const written = kind === 'written' ? writtenOf(rel) : null;
  const inTurn = written
    ? (fn) => written.inTurn(base, fn)
    : kind === 'draft' ? (fn) => withManuscriptLock(base, id, fn)
    : (fn) => withArchiveLock(base, NUMBERED[kind] && kind !== 'discovery' ? NUMBERED[kind].folder : /^(?:discovery|settings)$/.test(kind) ? 'connections' : kind, fn);
  return inTurn(async () => {
    let mine, theirs;
    try {
      [mine, theirs] = sides ? sides.map((text) => JSON.parse(text)) : [await readJsonIfExists(file, null), JSON.parse(await fs.readFile(copyAbs, 'utf8'))];
    } catch {
      return false;
    }
    const fits = written?.fits || isObject;
    if (!fits(theirs) || (mine !== null && !fits(mine))) return null;
    if (written && mine !== null && written.both(mine, theirs) === null) return null; // two different things: you say which
    if (sides) {
      await copyToTrash(base, file);
      await atomicWriteJson(file, mine);
    }
    const settle = NUMBERED[kind] ? (...all) => settleNumbered(kind, ...all) : { draft: settleDraft, look: settleLook, morning: settleMorning, settings: settleSettings }[kind];
    if (written ? !(await settleWritten(base, file, mine, theirs, written)) : !(await settle(base, file, mine, theirs, id, copyAbs && path.basename(copyAbs)))) return false;
    if (copyAbs) await moveToTrash(base, copyAbs);
    return true;
  });
}
