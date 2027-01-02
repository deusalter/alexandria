#!/usr/bin/env node
// Runs existing-book scan mending over a given archive directory and prints numbers only
// (no book titles, IDs, file paths, or words from any book).
//   node scripts/mend-archive.mjs <archiveDir> [--apply]
import fs from 'node:fs/promises';
import path from 'node:path';
import { mendExistingBook, recoverPendingMends } from '../server/import/mend-existing.mjs';

const args = process.argv.slice(2);
const dryRun = !args.includes('--apply') || args.includes('--dry-run');
const targetArg = args.find((a) => !a.startsWith('-'));

if (!targetArg) {
  console.error('Usage: node scripts/mend-archive.mjs <archiveDir> [--apply]');
  process.exit(2);
}

const archiveDir = path.resolve(targetArg);
const booksDir = path.join(archiveDir, 'books');

if (!dryRun) {
  await recoverPendingMends(archiveDir).catch(() => { console.log(JSON.stringify({ recoveryFailed: 1 })); process.exit(1); });
}

const entries = (await fs.readdir(booksDir, { withFileTypes: true }).catch(() => []))
  .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
  .sort((a, b) => a.name.localeCompare(b.name));

const summary = { booksLookedAt: entries.length, booksMended: 0, chaptersMended: 0,
  faultsMended: 0, notesMoved: 0, notesNotPlaceable: 0, leftAlone: {} };
for (const ent of entries) {
  const res = await mendExistingBook(archiveDir, ent.name, { dryRun })
    .catch(e => ({ why: e.code === 'MEND_LOCKED' ? 'locked' : 'error' }));
  summary.notesNotPlaceable += res.notesNotPlaceable || 0;
  if (res.status === 'mended') {
    summary.booksMended++;
    summary.chaptersMended += res.chaptersMended;
    summary.faultsMended += res.count;
    summary.notesMoved += res.notesMoved;
  } else summary.leftAlone[res.why] = (summary.leftAlone[res.why] || 0) + 1;
}
console.log(JSON.stringify(summary, null, 2));
