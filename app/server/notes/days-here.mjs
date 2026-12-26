/* Which of your days a link means, asked of the archive's files: dayAt() in ui/js/mind/daybook.js asks the same of what the
   app has read. [[2026-12-22]], [[Daily/2026-12-22 Tuesday]] and [that day](../Daily/2026-12-22.md) all lead to the day itself. */
import fsp from 'node:fs/promises';
import { parseFrontMatter } from '../front-matter.mjs';
import { safeResolve, todayIso } from '../fs-atomic.mjs';
import { mapConcurrent } from './obsidian-scan.mjs';
import { dayCalled } from '../../ui/js/mind/day-names.js';

const DAY = /(?:^|\/)(\d{4}-\d\d-\d\d)(?:[\s._-]+([^/]+))?$/;

const YOU = ['human', 'you', 'owner'];

const plainOf = (target) => {
  const path = String(target || '').split('#')[0].trim().replace(/\.(?:md|markdown)$/i, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // a % that stands for itself
  }
};

/** Resolves to a function that says of a link's target whether it leads to a day of yours. */
export async function daysHere(archiveDir) {
  const dir = safeResolve(archiveDir, 'memory', 'yours');
  const names = (await fsp.readdir(dir).catch(() => [])).filter((n) => n.toLowerCase().endsWith('.md'));
  const days = []; // { date, source } of each
  const titles = new Map(); // date -> the titles of what you wrote on it, as the archive's index has them
  await mapConcurrent(names, 16, async (name) => {
    const text = await fsp.readFile(safeResolve(dir, name), 'utf8').catch(() => null);
    if (text == null) return;
    const { fm } = parseFrontMatter(text.replace(/^\uFEFF/, ''));
    if (Array.isArray(fm.turns) || (fm.voice && !YOU.includes(fm.voice))) return; // somebody else's words, or a conversation
    const [, day, words] = /^(\d{4}-\d\d-\d\d)(?:-(.+))?\.md$/i.exec(name) || [];
    const date = (typeof fm.date === 'string' && fm.date) || day || todayIso((await fsp.stat(safeResolve(dir, name))).mtime);
    const title = (typeof fm.title === 'string' && fm.title) || (words || '').replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
    days.push({ date, source: name });
    titles.set(date, [...(titles.get(date) || []), title]);
  });
  return (target) => {
    const [, date, rest] = DAY.exec(plainOf(target)) || [];
    if (!date) return Boolean(dayCalled(plainOf(target), days));
    if (!titles.has(date)) return false;
    return !rest || /^[a-z]+day$/i.test(rest) || titles.get(date).includes(rest);
  };
}
