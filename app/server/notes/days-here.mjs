/* Which of your days a link means, asked of the archive's files: dayAt() in ui/js/mind/daybook.js asks the same of what the
   app has read. [[2026-12-22]], [[Daily/2026-12-22 Tuesday]] and [that day](../Daily/2026-12-22.md) all lead to the day itself. */
import fsp from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { parseMarkdown } from './markdown.mjs';
import { mapConcurrent } from './obsidian-scan.mjs';

const DAY = /(?:^|\/)(\d{4}-\d\d-\d\d)(?:[\s._-]+([^/]+))?$/;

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
  const titles = new Map(); // date -> the titles of what you wrote on it
  await mapConcurrent(names, 16, async (name) => {
    const text = await fsp.readFile(safeResolve(dir, name), 'utf8').catch(() => null);
    if (text == null) return;
    const { data } = parseMarkdown(text).frontMatter;
    const date = String(data?.date || '').slice(0, 10) || /^\d{4}-\d\d-\d\d/.exec(name)?.[0];
    if (date) titles.set(date, [...(titles.get(date) || []), String(data?.title || '').trim()]);
  });
  return (target) => {
    const [, date, rest] = DAY.exec(plainOf(target)) || [];
    if (!date || !titles.has(date)) return false;
    return !rest || /^[a-z]+day$/i.test(rest) || titles.get(date).includes(rest);
  };
}
