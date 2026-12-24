// What agents made for you, when two computers have it twice: an errand, a look of the graph, the morning page. Nobody
// has to choose between two files of data. Two different things under one name both stay, one of them under another
// name; of one thing that went on in two places, the version that is further along stays, and the other goes to the trash.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, copyToTrash, moveToTrash, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { withArchiveLock } from '../memory/lock.mjs';
import { copyIn } from './pages.mjs';

const PATIENCE_MS = 10 * 60 * 1000;
const PLACES = [
  ['errand', /^errands\/(e-\d{3,})\.json$/],
  ['look', /^compositions\/([a-z0-9-]+)\.json$/],
  ['picture', /^compositions\/([a-z0-9-]+)\.jpg$/],
  ['morning', /^mornings\/(\d{4}-\d{2}-\d{2})\.json$/],
];
/** `{ kind, id }` of a file that an agent made, or null. */
export function madeOf(rel) {
  for (const [kind, place] of PLACES) {
    const id = place.exec(rel)?.[1];
    if (id) return { kind, id };
  }
  return null;
}

const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
/** Both computers settle the same two files, and must come to the same name. */
const hashOf = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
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

async function settleErrand(base, file, mine, theirs, id) {
  if (theirs.id !== id || (mine && mine.id !== id)) return false;
  if (!mine) await atomicWriteJson(file, theirs);
  else if (['asked', 'question', 'agent'].every((key) => mine[key] === theirs[key])) {
    const one = oneErrand(mine, theirs);
    if (JSON.stringify(one) !== JSON.stringify(mine)) {
      await copyToTrash(base, file);
      await atomicWriteJson(file, one);
    }
  } else {
    const other = `e-9${String(BigInt(`0x${hashOf([theirs.asked, theirs.question, theirs.agent]).slice(0, 15)}`) % 10n ** 12n).padStart(12, '0')}`;
    const to = safeResolve(base, 'errands', `${other}.json`);
    const there = await readJsonIfExists(to, null);
    const its = { ...theirs, id: other };
    await atomicWriteJson(to, there ? oneErrand(there, its) : its);
  }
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
  return withArchiveLock(base, kind === 'errand' ? 'errands' : kind, async () => {
    let mine, theirs;
    try {
      [mine, theirs] = sides ? sides.map((text) => JSON.parse(text)) : [await readJsonIfExists(file, null), JSON.parse(await fs.readFile(copyAbs, 'utf8'))];
    } catch {
      return false;
    }
    if (!isObject(theirs) || (mine !== null && !isObject(mine))) return null;
    if (sides) {
      await copyToTrash(base, file);
      await atomicWriteJson(file, mine);
    }
    const settle = { errand: settleErrand, look: settleLook, morning: settleMorning }[kind];
    if (!(await settle(base, file, mine, theirs, id, copyAbs && path.basename(copyAbs)))) return false;
    if (copyAbs) await moveToTrash(base, copyAbs);
    return true;
  });
}
