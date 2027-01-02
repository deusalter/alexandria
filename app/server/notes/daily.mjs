// Read-only lookup of Obsidian-style daily notes in memory/notes/ for the Daybook.
// Never imports, copies, or merges any file.
import { daysNamed } from '../../ui/js/mind/day-names.js';
import { ensureNoteIndexReady } from './index-db.mjs';

/**
 * Returns indexed markdown notes whose filename/path names a calendar day
 * (e.g. `Daily/2026-12-28.md`, `Daily Notes/2026-12-28.md`, `Journal/2026/12/28.md`,
 * `2026-12-28.md`, `Daily/20261228.md`, `Daily/December 28, 2026.md`).
 */
export async function listDailyNotes(archiveDir, { sync = false } = {}) {
  const { db } = await ensureNoteIndexReady(archiveDir, { force: Boolean(sync) });
  const rows = db
    .prepare("SELECT path, folder, name, title, opening FROM files WHERE kind = 'markdown' ORDER BY path ASC")
    .all();

  const folderOrder = new Map();
  const ambiguous = [];
  const resolved = [];

  for (const row of rows) {
    const bare = row.path.replace(/\.(?:md|markdown|txt)$/i, '');
    const stem = bare.split('/').pop() || '';
    if (!/\d/.test(stem)) continue;
    const dates = daysNamed(bare);
    if (!dates.length) continue;
    if (dates.length === 1) {
      resolved.push({ row, date: dates[0] });
      const m = /^(\d{1,2})([-_/ ])(\d{1,2})\2(\d{4})$/.exec(stem.trim());
      if (m) {
        const a = +m[1], b = +m[3];
        if (a > 12 || b > 12) {
          const stat = folderOrder.get(row.folder) || { dayFirst: 0, monthFirst: 0 };
          if (a > 12) stat.dayFirst++;
          else stat.monthFirst++;
          folderOrder.set(row.folder, stat);
        }
      }
    } else {
      ambiguous.push({ row, bare });
    }
  }

  for (const { row, bare } of ambiguous) {
    const stat = folderOrder.get(row.folder);
    if (!stat || (stat.dayFirst > 0 && stat.monthFirst > 0)) continue;
    const dates = daysNamed(bare, stat.monthFirst > 0);
    if (dates.length === 1) resolved.push({ row, date: dates[0] });
  }

  const daily = resolved.map(({ row, date }) => ({
    date,
    path: row.path,
    folder: row.folder || '',
    title: row.title || row.name.replace(/\.(?:md|markdown|txt)$/i, ''),
    opening: row.opening || '',
  }));
  daily.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.path.localeCompare(b.path)));
  return { daily };
}
