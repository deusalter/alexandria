// Where a note's name is written in other notes without being a link. Nothing is changed here: each place says what
// would have to be written there to make it one, and the person's own words stay inside those brackets.
import fsp from 'node:fs/promises';
import { contentRevision, safeResolve } from '../fs-atomic.mjs';
import { bare } from '../bare.mjs';
import { GOES_ON, UNSPACED } from '../../ui/js/match.js';
import { wordsOnly } from '../../ui/js/mind/drawing-read.js';
import { ordinary } from '../dictionary/english.mjs';
import { decodeStrictUtf8 } from './obsidian-scan.mjs';
import { extractLinkSentence, unlinkable, parseWikiInner } from './markdown.mjs';
import { ensureNoteIndexReady, escapeSqlLike, getCachedLookup, notesRootDir, resolveLinkTarget } from './index-db.mjs';
import { evaluateAgentAccess, readPrivacyDoc } from './privacy.mjs';

const MOST = 30; // places answered
const READ = 400; // notes read in search of them, the last written first

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORD = '[\\p{L}\\p{N}\\p{M}_]';
/** A name in Chinese, Japanese or Thai stands among other words without a space, and in Korean with a small word after it. */
const finder = (name) => {
  const said = [...new Set([name.normalize('NFC'), name.normalize('NFD')])].map(escape).join('|');
  const before = UNSPACED.test([...name][0]) ? '' : `(?<!${WORD})`, after = UNSPACED.test([...name].at(-1)) || GOES_ON.test(name.normalize('NFC')) ? '' : `(?!${WORD})`;
  return new RegExp(`${before}(?:${said})${after}`, 'giu');
};

/** An ordinary word is meant as a name where it has its capital in the middle of a sentence: "I met Mark". */
const named = (text, at) => /^\p{Lu}/u.test(text.slice(at)) && /[\p{Ll}\p{N},;]["“‘(]?[ \t]+["“‘(]?$/u.test(text.slice(Math.max(0, at - 6), at));

/** What no link may be made in: links and their addresses, tags, HTML, sums and headings. */
const SHUT = [
  /<!--[\s\S]*?-->/g,
  /\$\$[\s\S]*?\$\$/g,
  /\$(?!\s)[^$\n]*?(?<!\s)\$(?!\d)/g,
  /<[^<>\n]*>/g, // a tag, or an address in angle brackets
  /!?\[\[[^\n[\]]*\]\]/g,
  /^[ \t>]*\[(?!\^)[^\]\n]*\]:.*$/gm, // where a link by reference leads; a footnote's words are prose
  /!?\[[^\n[\]]*\](?:\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\n[\]]*\])?/g, // links, their addresses, anything else in brackets
  /\b(?:https?|file|obsidian):\S+|\bwww\.\S+/g,
  /(?<![\p{L}\p{N}])#[\p{L}\p{N}_/-]+/gu, // a tag
  /^[ \t>]*#{1,6}[ \t].*$/gm, // a heading, which other links may name word for word
  /^.*(?=\n[ \t>]*(?:=+|-{2,})[ \t]*\r?$)/gm, // and one underlined
];
const blank = (s) => s.replace(/[^\n]/g, '\0');

/** The note with all of that and its front matter, code and comments blanked out, letter for letter. */
function written(content) {
  let out = '',
    from = 0;
  // A comment may hold a block of code, or end inside one: the stretches lie over each other.
  for (const r of unlinkable(content)) {
    if (r.end <= from) continue;
    const start = Math.max(from, r.start);
    out += content.slice(from, start) + blank(content.slice(start, r.end));
    from = r.end;
  }
  out += content.slice(from);
  for (const re of SHUT) out = out.replace(re, blank);
  return out;
}

/** Inside a table the bar of `[[Note|words]]` would end the cell. */
function inTable(content, at) {
  const before = content.slice(0, at).split('\n');
  const line = before.pop() + content.slice(at).split('\n')[0];
  const rule = (s) => s.includes('|') && /^[ \t>|:-]*-[ \t>|:-]*\r?$/.test(s);
  if (/^[ \t>]*\|/.test(line)) return true;
  if (!line.includes('|')) return false;
  for (let i = before.length - 1; i >= 0 && before[i].includes('|'); i--) if (rule(before[i])) return true;
  return rule(content.slice(at).split('\n')[1] || '');
}

/** What to write in `source` in place of `words` so that it leads to `target` and still reads the same. */
function linkFor(table, content, at, words, target, stem, source) {
  const leads = (inner) => resolveLinkTarget(table, parseWikiInner(inner), source).resolvedPath === target;
  if (leads(words)) return `[[${words}]]`;
  const to = leads(stem) ? stem : target.replace(/\.(?:md|markdown)$/i, '');
  return `[[${to}${inTable(content, at) ? '\\' : ''}|${words}]]`;
}

/** The sentence, or what of a very long one stands near the words. */
function around(content, offsets, from, to) {
  const { text, start, end } = extractLinkSentence(content, from, to, offsets);
  if (text.length <= 240) return { text, start, stop: end };
  const a = Math.max(0, start - 100),
    b = Math.min(text.length, end + 100),
    lead = a ? '…' : '';
  return { text: lead + text.slice(a, b) + (b < text.length ? '…' : ''), start: start - a + lead.length, stop: end - a + lead.length };
}

export async function getMentions(archiveDir, path) {
  const { db } = await ensureNoteIndexReady(archiveDir);
  const note = db.prepare("SELECT path, name, ext, aliases_json AS aliases FROM files WHERE path = ? AND kind = 'markdown'").get(path);
  const mentions = [];
  if (!note) return { mentions, more: false };
  const stem = note.name.slice(0, note.name.length - note.ext.length);
  const names = [...new Set([stem, ...JSON.parse(note.aliases || '[]')].map((s) => String(s).trim()))]
    .filter((s) => s.length > 1 && /[\p{L}\p{N}]/u.test(s) && !/[[\]|\n]/.test(s))
    .map((s) => ({ name: s, find: finder(s), common: ordinary(s) }));
  if (!names.length) return { mentions, more: false };

  // The index knows words by the spaces between them: names that stand among others without one are looked for letter by letter.
  const amid = names.filter(({ name }) => UNSPACED.test(name)).map(({ name }) => `%${escapeSqlLike(bare(name))}%`);
  const match = names.map(({ name }) => `body : "${bare(name).replace(/"/g, '""')}"${GOES_ON.test(bare(name)) ? '*' : ''}`).join(' OR ');
  const rows = db
    .prepare(
      `SELECT f.path, f.title FROM notes_fts JOIN files f ON f.path = notes_fts.path
       WHERE notes_fts.rowid IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?${amid.map(() => " UNION SELECT rowid FROM notes_fts WHERE body LIKE ? ESCAPE '\\'").join('')}) AND f.kind = 'markdown' AND f.path <> ? ORDER BY f.mtime_ms DESC, f.path LIMIT ?`,
    )
    .all(match, ...amid, note.path, READ);
  const privacy = await readPrivacyDoc(archiveDir);
  const table = getCachedLookup(archiveDir, db);
  const root = notesRootDir(archiveDir);

  for (const row of rows) {
    // A private note's words are shown nowhere but in itself.
    if (!evaluateAgentAccess(privacy, row.path).allowed) continue;
    let bytes;
    try {
      bytes = await fsp.readFile(safeResolve(root, row.path));
    } catch {
      continue; // moved or gone since it was indexed
    }
    const { ok, text: content } = decodeStrictUtf8(bytes);
    if (!ok) continue;
    const open = written(wordsOnly(content, { own: true })); // nothing is written into a drawing
    let first = null;
    for (const { find, common } of names) {
      for (const m of open.matchAll(find)) {
        if (common && !named(content, m.index)) continue;
        const end = m.index + m[0].length;
        // Of two names that begin at one place, the longer is the one written there.
        if (!first || m.index < first.at || (m.index === first.at && end > first.end)) first = { at: m.index, end };
        break;
      }
    }
    if (!first) continue;
    if (mentions.length === MOST) return { mentions, more: true };
    const words = content.slice(first.at, first.end);
    const offsets = [0, ...[...content.matchAll(/\n/g)].map((m) => m.index + 1)];
    mentions.push({
      path: row.path,
      title: row.title,
      rev: contentRevision(bytes),
      at: first.at,
      end: first.end,
      words,
      link: linkFor(table, content, first.at, words, note.path, stem, row.path),
      ...around(content, offsets, first.at, first.end),
    });
  }
  return { mentions, more: false };
}
