// Moving a note is several writes: the note itself, the rules of who may read it, and every link to it. What is about to
// be done is written down first, so that a move which the app did not live to end is ended when it starts again: a
// private folder stays private under its new name, and the links still lead to what they meant.
import fs from 'node:fs/promises';

import { atomicWriteFile, atomicWriteJson, contentRevision, holdsNow, readJsonIfExists, safeResolve, statHere, untilKept } from '../fs-atomic.mjs';
import { getMachineHistoryTag } from '../history/engine.mjs';
import { wasRenamed } from '../history/renamed.mjs';
import { updatePrivacyForMove } from './privacy.mjs';

// Of this computer only, as everything in this folder.
const planOf = (archiveDir) => safeResolve(archiveDir, '.alexandria', 'note-move.json');

/** `writes` are the pages that change with it: { path, was, text }, `path` as it is after the move and `was` the print of what is in it now. Gives the time that the move has. */
export async function beginMove(archiveDir, { from, to, isDir, writes }) {
  const at = new Date().toISOString();
  await atomicWriteJson(planOf(archiveDir), { from, to, isDir, at, writes });
  return at;
}
/** Its earlier days are found under the name it had. Said twice of one move, with the time of that move, it counts once. */
export const nameChanged = async (archiveDir, { from, to, at }) => wasRenamed(archiveDir, await getMachineHistoryTag(archiveDir), `memory/notes/${from}`, `memory/notes/${to}`, new Date(at));
export const endMove = (archiveDir) => fs.rm(planOf(archiveDir), { force: true });

/** With `letGo` a page that cannot be written keeps its old links, so that it does not hold up the next move for ever. */
export async function finishMove(archiveDir, { letGo = false } = {}) {
  const plan = await readJsonIfExists(planOf(archiveDir), null).catch((err) => { if (err instanceof SyntaxError) return null; throw err; });
  if (typeof plan?.from === 'string' && typeof plan.to === 'string' && Array.isArray(plan.writes)) {
    const at = (rel) => safeResolve(archiveDir, 'memory', 'notes', ...rel.split('/'));
    // Not begun, or changed by somebody since: then nothing here is true any more.
    if ((await statHere(at(plan.to))) && !(await statHere(at(plan.from)))) {
      await updatePrivacyForMove(archiveDir, plan.from, plan.to, plan.isDir);
      if (plan.at) await nameChanged(archiveDir, plan).catch(() => {});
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
    }
  }
  await endMove(archiveDir);
}
