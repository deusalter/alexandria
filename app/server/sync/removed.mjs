// What you took out of a file of lines (a mark in a book, what an agent remembers, a note it proposed), so that a sync
// does not bring it back. When two computers changed such a file, the lines of both are kept: one that is gone here and
// still stands in the other copy looks like a new one. The archive's trash knows better, and it is synced as well.
//
// A line only stays away when it is, letter for letter, the one that was taken out, and stands in one of the two copies.
// Changed since, or brought back since, it is kept: rather a line too many than one too few.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { atomicWriteFile, safeResolve, slugify } from '../fs-atomic.mjs';
import { linePrint } from './merge.mjs';

const BROUGHT_BACK = /^(\d{8}T\d{9}Z)-[a-f0-9]+-brought-back\.json$/;
const stampOf = (iso) => String(iso || '').replace(/[-:.]/g, '');
const names = (dir) => fs.readdir(dir).catch(() => []);

/** The start and end of the names under which the marks taken out of one book stand in the trash, after the time. */
export const removedMarkName = (workId, id = null) => ({
  start: `notes__${slugify(workId, 'work').slice(0, 40)}__`,
  end: `${id === null ? '' : slugify(id, 'note').slice(0, 32)}__removed.jsonl`,
});

/** Say it before lines are put back from an earlier day or a backup: what was taken out until now may stand there again. */
export async function bringingBack(archiveDir) {
  const now = new Date().toISOString();
  const name = `${stampOf(now)}-${crypto.randomBytes(4).toString('hex')}-brought-back.json`;
  await atomicWriteFile(safeResolve(archiveDir, '.trash', name), `${JSON.stringify({ at: now })}\n`, 'utf8');
}

/** The prints of the lines you took out of this file, since anything was last brought back. */
export async function removedFrom(archiveDir, relPath) {
  const parts = String(relPath).split('/');
  const trash = safeResolve(archiveDir, '.trash');
  const trashed = await names(trash);
  const since = trashed.map((name) => BROUGHT_BACK.exec(name)?.[1]).filter(Boolean).sort().at(-1) || '';
  const prints = new Set();

  if (parts.length === 2 && parts[0] === 'notes') {
    const { start, end } = removedMarkName(parts[1].replace(/\.jsonl$/i, ''));
    for (const name of trashed) {
      const [, stamp, rest] = /^(\d{8}T\d{9}Z)-[a-f0-9]+-(.+)$/.exec(name) || [];
      if (!stamp || stamp <= since || !rest.startsWith(start) || !rest.endsWith(end)) continue;
      const line = await fs.readFile(safeResolve(trash, name), 'utf8').then(JSON.parse).catch(() => null);
      if (line) prints.add(linePrint(line));
    }
    return prints;
  }

  const agent = parts[0] === 'memory' && parts[1] === 'agents' ? parts[2] : null;
  if (!agent && relPath !== 'proposals/notes.jsonl') return prints;
  const dir = safeResolve(archiveDir, 'trash', agent ? 'agent-memory' : 'proposals');
  for (const name of await names(dir)) {
    if (!name.endsWith('.json') || (agent && !name.includes(`-${agent}-`))) continue;
    const it = await fs.readFile(safeResolve(dir, name), 'utf8').then(JSON.parse).catch(() => null);
    if (typeof it?.was === 'string' && stampOf(it.deletedAt) > since) prints.add(it.was);
  }
  return prints;
}
