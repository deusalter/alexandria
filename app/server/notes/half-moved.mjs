// Moving a note is several writes: the note itself, the rules of who may read it, and every link to it. What is about to
// be done is written down first, so that a move which the app did not live to end is ended when it starts again: a
// private folder stays private under its new name, and the links still lead to what they meant.
import { signFiling } from './filed-links.mjs';
import fs from 'node:fs/promises';

import { atomicWriteFile, atomicWriteJson, contentRevision, holdsNow, readJsonIfExists, renameLetters, safeResolve, statHere, untilKept } from '../fs-atomic.mjs';
import { getMachineHistoryTag } from '../history/engine.mjs';
import { wasRenamed } from '../history/renamed.mjs';
import { withRules } from '../sync/rules.mjs';
import { relinkBeyond } from './beyond.mjs';
import { rulesAlong, rulesBack } from './privacy.mjs';

// Of this computer only, as everything in this folder.
const planOf = (archiveDir) => safeResolve(archiveDir, '.alexandria', 'note-move.json');

/**
 * `versions` are the other versions of a note that go with it, `[[from, to]]`: the note itself goes first, and comes back
 * last, so that where it is says which way the others go. `rules` is what `rulesAtBothNames` does. `writes` are the pages
 * that change with it: { path, was, text }, `path` as it is after the move and `was` the print of what is in it now.
 * `beyond` are the chapters and days that change, as `pagesBeyond` gives them. Gives the time that the move has.
 */
export async function beginMove(archiveDir, { from, to, isDir, versions = [], rules = null, filing, writes, beyond = [], at = new Date().toISOString() }) {
  await atomicWriteJson(planOf(archiveDir), { from, to, isDir, versions, rules, filing, at, writes, beyond });
  return at;
}
/** Its earlier days are found under the name it had. Said twice of one move, with the time of that move, it counts once. */
export const nameChanged = async (archiveDir, { from, to, at }) => wasRenamed(archiveDir, await getMachineHistoryTag(archiveDir), `memory/notes/${from}`, `memory/notes/${to}`, { at });
export const endMove = (archiveDir) => fs.rm(planOf(archiveDir), { force: true });

/** With `letGo` what cannot be done is left, a page with its old links or a version with its old name, so that it does not hold up the next move for ever. */
export async function finishMove(archiveDir, { letGo = false } = {}) {
  const plan = await readJsonIfExists(planOf(archiveDir), null).catch((err) => { if (err instanceof SyntaxError) return null; throw err; });
  if (typeof plan?.from === 'string' && typeof plan.to === 'string' && Array.isArray(plan.writes)) {
    const at = (rel) => safeResolve(archiveDir, 'memory', 'notes', ...rel.split('/'));
    const versions = plan.versions || []; // one that was written down by an earlier Alexandria names none
    const went = await withRules(archiveDir, async () => {
      if (await statHere(at(plan.from))) {
        // Not begun. What is at a new name all the same may be of something private, and stays as closed as it is.
        const there = await Promise.all([plan.to, ...versions.map(([, to]) => to)].map((rel) => statHere(at(rel))));
        if (plan.rules && !there.some(Boolean)) await rulesBack(archiveDir, plan.rules).catch((err) => { if (!letGo) throw err; });
        return null;
      }
      if (!(await statHere(at(plan.to)))) return null; // changed by somebody since: then nothing here is true any more
      const moves = [[plan.from, plan.to, plan.isDir]];
      for (const [from, to] of versions) {
        if (await statHere(at(from))) {
          try {
            await renameLetters(at(from), at(to)); // not over what another program put there
          } catch (err) {
            if (err.statusCode !== 409 && !letGo) throw err;
            continue; // it stays, and has a rule of its own where the note has one
          }
        }
        if (await statHere(at(to))) moves.push([from, to, false]);
      }
      await rulesAlong(archiveDir, moves);
      return moves;
    });
    if (went) {
      if (plan.filing) await signFiling(archiveDir, plan.filing);
      if (plan.at) for (const [from, to] of went) await nameChanged(archiveDir, { from, to, at: plan.at }).catch(() => {});
      for (const { path, was, text } of plan.writes) {
        try {
          await untilKept(async () => {
            const now = await fs.readFile(at(path)).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
            if (now && contentRevision(now) === was) await atomicWriteFile(at(path), text, 'utf8', { lastLook: () => holdsNow(at(path), now.toString('utf8')) });
          });
        } catch (err) {
          if (!letGo) throw err;
        }
      }
      if (Array.isArray(plan.beyond)) await relinkBeyond(archiveDir, plan.beyond).catch((err) => { if (!letGo) throw err; });
    }
  }
  await endMove(archiveDir);
}
