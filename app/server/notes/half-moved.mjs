// Moving a note is several writes: the note itself, the rules of who may read it, and every link to it. What is about to
// be done is written down first, so that a move which the app did not live to end is ended when it starts again: a
// private folder stays private under its new name, and the links still lead to what they meant.
import { signFiling } from './filed-links.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';

import { atomicWriteFile, atomicWriteJson, contentRevision, ensureDir, holdsNow, isThere, readJsonIfExists, renameLetters, renameWithRetry, safeResolve, statHere, untilKept } from '../fs-atomic.mjs';
import { getMachineHistoryTag } from '../history/engine.mjs';
import { wereRenamed } from '../history/renamed.mjs';
import { withRules } from '../sync/rules.mjs';
import { relinkBeyond } from './beyond.mjs';
import { agentAccess, filingRules, readPrivacyDoc, rulesAlong, rulesBack } from './privacy.mjs';

// Of this computer only, as everything in this folder.
const planOf = (archiveDir) => safeResolve(archiveDir, '.alexandria', 'note-move.json');

/**
 * `versions` are the other versions of a note that go with it, `[[from, to]]`: the note itself goes first, and comes back
 * last, so that where it is says which way the others go. `rules` is what `rulesAtBothNames` does. `writes` are the pages
 * that change with it: { path, was, text }, `path` as it is after the move and `was` the print of what is in it now.
 * `beyond` are the chapters and days that change, as `pagesBeyond` gives them. Gives the time that the move has.
 */
export async function beginMove(archiveDir, { from, to, isDir, versions = [], rules = null, filing, writes, beyond = [], selfRevert = null, at = new Date().toISOString() }) {
  await atomicWriteJson(planOf(archiveDir), { from, to, isDir, versions, rules, filing, at, writes, beyond, ...(selfRevert ? { selfRevert } : {}) });
  return at;
}
/** Its earlier days are found under the name it had. Said twice of one move, with the time of that move, it counts once. */
export const namesChanged = async (dir, moves, at) => wereRenamed(dir, await getMachineHistoryTag(dir), moves.map(([from, to]) => ['memory/notes/' + from, 'memory/notes/' + to]), { at });
export const endMove = (archiveDir) => fs.rm(planOf(archiveDir), { force: true });

/** With `letGo` what cannot be done is left, a page with its old links or a version with its old name, so that it does not hold up the next move for ever. */
export async function finishMove(archiveDir, { letGo = false } = {}) {
  const plan = await readJsonIfExists(planOf(archiveDir), null).catch((err) => { if (err instanceof SyntaxError) return null; throw err; });
  if (typeof plan?.from === 'string' && typeof plan.to === 'string' && Array.isArray(plan.writes)) {
    const at = (rel) => safeResolve(archiveDir, 'memory', 'notes', ...rel.split('/'));
    const exists = plan.filing ? isThere : statHere;
    const versions = plan.versions || []; // one that was written down by an earlier Alexandria names none
    const went = await withRules(archiveDir, async () => {
      if (await exists(at(plan.from))) {
        // Not begun. If the note's own heading/links were staged before the rename, restore them if untouched.
        if (plan.selfRevert?.path === plan.from && plan.selfRevert.afterRev && typeof plan.selfRevert.beforeText === 'string') {
          try {
            await untilKept(async () => {
              const now = await fs.readFile(at(plan.from)).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
              if (now && contentRevision(now) === plan.selfRevert.afterRev) {
                await atomicWriteFile(at(plan.from), plan.selfRevert.beforeText, 'utf8', { lastLook: () => holdsNow(at(plan.from), now.toString('utf8')) });
              }
            });
          } catch (err) {
            if (!letGo) throw err;
          }
        }
        // What is at a new name all the same may be of something private, and stays as closed as it is.
        const there = await Promise.all([plan.to, ...versions.map(([, to]) => to)].map((rel) => exists(at(rel))));
        if (plan.rules && !there.some(Boolean)) await rulesBack(archiveDir, plan.rules).catch((err) => { if (!letGo) throw err; });
        return null;
      }
      if (!(await exists(at(plan.to)))) return null; // changed by somebody since: then nothing here is true any more
      const moves = [[plan.from, plan.to, plan.isDir]];
      const doc = plan.filing && await readPrivacyDoc(archiveDir), access = doc && agentAccess(doc);
      const store = plan.filing && await import('./store.mjs');
      for (const [from, to] of versions) {
        if (await exists(at(from))) {
          try {
            if (plan.filing) {
              if (!access(from).allowed || !access(to).allowed) continue;
              // A proposed folder may not have been made when the app stopped.
              const root = safeResolve(archiveDir, 'memory', 'notes');
              const src = await store.assertNoSymlinkEscape(root, from), dest = await store.assertNoSymlinkEscape(root, to);
              if (plan.filing.step.created.includes(path.posix.dirname(to))) await ensureDir(path.dirname(dest));
              await renameWithRetry(src, dest, { lastLook() {
                if (isThere(dest)) throw Object.assign(new Error('The name is taken.'), { statusCode: 409 });
              } });
            } else await renameLetters(at(from), at(to)); // not over what another program put there
          } catch (err) {
            if (err.statusCode !== 409 && !letGo) throw err;
            continue; // it stays, and has a rule of its own where the note has one
          }
        }
        if (await exists(at(to))) moves.push([from, to, false]);
      }
      await rulesAlong(archiveDir, doc ? filingRules(doc, moves) : moves);
      return moves;
    });
    if (went) {
      if (plan.filing) {
        // A new occupant wins. Sign only the moves made, leaving a partial
        // return available for Step back on the notes that are still away.
        const { step } = plan.filing, done = new Set(went.map(([from]) => from));
        if (!step.back) step.moves = step.moves.filter(m => done.has(m.from));
        else if (done.size < step.moves.length) {
          step.returned = [...(step.returned || []), ...step.moves.filter(m => done.has(m.to)).map(m => ({ ...m, back: step.back }))];
          step.moves = step.moves.filter(m => !done.has(m.to));
          delete step.back;
        }
        await signFiling(archiveDir, plan.filing);
      }
      if (plan.at) await namesChanged(archiveDir, went, plan.at).catch(() => {});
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
