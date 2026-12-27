// The days of yours that lead to a note: what stands in the daybook is not among the notes, and links to them all the same.
import { memoryEntries, withArchiveIndex } from '../index-db.mjs';
import { ensureNoteIndexReady, getCachedLookup, resolveLinkTarget } from './index-db.mjs';
import { extractLinkSentence, parseMarkdown, parseWikiInner } from './markdown.mjs';

const YOU = new Set(['human', 'you', 'owner']);
const WAYS = /\[\[([^[\]\n]+)\]\]|\]\(<?([^()<>\n]+(?:\([^()\n]*\)[^()<>\n]*)*)>?\)/g;

/** What a link in a day names, as a page of the daybook reads it: [Ana](../People/Ana%20M.md) is [[People/Ana M]]. */
function meant(wiki, address) {
  if (wiki !== undefined) return wiki;
  if (/^[a-z][a-z\d+.-]*:|^#/i.test(address)) return null;
  let to = address.replace(/\s+"[^"]*"$/, '');
  try { to = decodeURIComponent(to); } catch { /* a % that stands for itself */ }
  return to.replace(/^(?:\.\.?\/)+/, '').replace(/\.md(?=#|$)/i, '');
}

/** { days: [{ id, date, text, start, end }] }, the last day first: the first sentence of each that leads to the note, and where in it. */
export async function getDaysLeading(archiveDir, path) {
  const { db } = await ensureNoteIndexReady(archiveDir);
  if (!db.prepare('SELECT 1 FROM files WHERE path = ?').get(path)) return { days: [] };
  const table = getCachedLookup(archiveDir, db), known = new Map();
  const leads = (inner) => {
    if (!inner) return false;
    if (!known.has(inner)) known.set(inner, resolveLinkTarget(table, parseWikiInner(inner), '').resolvedPath === path);
    return known.get(inner);
  };
  const entries = await withArchiveIndex(archiveDir, (index) => memoryEntries(index.db).map((x) => x.m));
  const days = [];
  for (const m of entries) {
    if (m.turns || (m.voice && !YOU.has(m.voice))) continue;
    const text = (m.text || []).join('\n\n');
    if (![...text.matchAll(WAYS)].some(([, wiki, address]) => leads(meant(wiki, address)))) continue;
    // Read once more as the page it is: what stands in code leads nowhere.
    const found = parseMarkdown(text).links.find((l) => { const [way] = l.raw.matchAll(WAYS); return way && leads(meant(way[1], way[2])); });
    if (!found) continue;
    const offsets = [0, ...[...text.matchAll(/\n/g)].map((n) => n.index + 1)];
    days.push({ id: m.id, date: m.date, ...extractLinkSentence(text, found.start, found.end, offsets) });
  }
  return { days: days.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)) };
}
