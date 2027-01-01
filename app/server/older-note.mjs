// What you wrote some time ago, for the morning page: GET /api/morning/note?day=YYYY-MM-DD → { notes: [{ id, date, title, content }] }.
// Which passage of it stands there is the page's to say (ui/js/morning.js). Nothing here is sent to an agent. Why: docs/design/morning.md.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { loadArchive } from './archive.mjs';
import { buildPrivacyChecker } from './connections/judge.mjs';
import { safeResolve } from './fs-atomic.mjs';
import { ensureNoteIndexReady, notesRootDir } from './notes/index-db.mjs';
import { decodeStrictUtf8 } from './notes/obsidian-scan.mjs';
import { agentAccess, readPrivacyDoc } from './notes/privacy.mjs';
import { getState } from './writes.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REST = 7 * 86_400_000; // what you wrote this week is not older
const FEW = 12;              // words: with fewer there is nothing to read in it
const SOME = 8, SEEK = 160;  // so many are sent, out of so many that are looked into: a list or a table has no sentence that could stand on the page
const LONG = 24_000;         // so much of a long one
/** A page others wrote, or a form to fill in: it is not shown as something you wrote. */
const NOT_YOURS = /^(source|url|link|authors?|asin|isbn(1[03])?|book-?id)$|^kindle|-plugin$/i;
const FORMS = /(^|\/)([_ ]*templates?(\/|$)|my clippings[^/]*$)/i;
/** What a reading app wrote out of a book: a list of whose it is, or the lines a Kindle draws between its clippings. */
const COPIED = /^[ \t]*(?:[-*+][ \t]+)?\**(?:authors?|full title)\**::?\**[ \t]*\S|^#{1,6}[ \t]+metadata[ \t]*$|^={10}[ \t]*\r?\n[\s\S]*^={10}[ \t]*$/im;

const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
/** How long some words are, also in a script that puts no spaces between them (as the page counts them, ui/js/morning.js). */
const length = (s) => (s.match(/\S+/g) || []).length + Math.round((s.match(UNSPACED) || []).length * 0.4);
const FRONT = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?=\n|$)/, HELD = /^ {0,3}(`{3,}|~{3,})[\s\S]*?(\n {0,3}\1[^\n]*$|$(?![\s\S]))|%%[\s\S]*?%%|<!--[\s\S]*?-->/gm;
const LINES = /^[ \t]*(?:(?:(?:[-*+]|\d{1,9}[.)])[ \t]+\[[^\]\n]\]|\[\^[^\]\n]+\]:).*(?:\n[ \t]+\S.*)*|(?:>|\||#{1,6}[ \t]).*|<?https?:\S+[ \t]*)$/gm, LINKS = /!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)/g;
const ENDED = /[.!?…。！？؟।]["”’'»」)\]*_]*$/, BUSY = /https?:|www\.|::|\{\{|<%|\$\$|<\/?[a-z]/i, MARK = /^(?:[-*+]|\d{1,9}[.)])[ \t]+/, TAGS = /(?:\s+#[^\s#]+)+$/;
/** Whether there is a sentence in it that could stand on the page, as the page looks for one (passageIn, ui/js/morning.js): eight words that end as a sentence does, or twelve
    that do not, and no field or address among them. Tasks, headings, quotations, tables, code and links do not count. */
function tells(text) {
  const good = (s, n) => length(s) >= n && !BUSY.test(s);
  return text.replace(/\r\n?/g, '\n').replace(FRONT, '').replace(HELD, '').replace(LINES, '').replace(LINKS, ' ').split(/\n(?=[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t])|\n[ \t]*\n/).some((p) => {
    let words = '';
    for (const line of p.split('\n').map((l) => l.trim().replace(MARK, '').replace(TAGS, '')).filter(Boolean)) { words += (words && ' ') + line; if (ENDED.test(line)) { if (good(words, 8)) return true; words = ''; } }
    return good(words, 12) && !/[:,;–—-]$/.test(words);
  });
}

const lot = (s) => createHash('sha1').update(s).digest('hex');
const dayIn = (s) => { const d = /(?:^|\D)(\d{4}-\d{2}-\d{2})(?!\d)/.exec(String(s ?? ''))?.[1]; return d && !Number.isNaN(Date.parse(d)) ? d : null; };
const json = (s) => { try { return JSON.parse(s) || {}; } catch { return {}; } };

/** Your linked notes, as { id, path, title, date, at }: date is one you wrote yourself, in its name or its properties; at is when its file was last written. */
async function linked(archiveDir) {
  if (!(await fs.stat(notesRootDir(archiveDir)).catch(() => null))) return [];
  const { db } = await ensureNoteIndexReady(archiveDir);
  return db.prepare(`SELECT path, stem, title, mtime_ms, frontmatter_json FROM files WHERE kind IN ('markdown', 'text') AND (words >= ${FEW} OR size >= 90)`).all().flatMap((r) => {
    const said = json(r.frontmatter_json);
    if (FORMS.test(r.path) || Object.keys(said).some((k) => NOT_YOURS.test(k) && String(said[k] ?? '').trim())) return [];
    return [{ id: `note:${r.path}`, path: r.path, title: r.title || r.stem, date: dayIn(r.stem) || dayIn(said.date) || dayIn(said.created), at: r.mtime_ms }];
  });
}
/** Your days. Letters and what others say in them are left out. */
const days = async (archiveDir) => ((await loadArchive(archiveDir, { includeBlocks: false, includeTexts: false })).memories || [])
  .filter((m) => m.voice !== 'correspondent' && m.kind !== 'letter')
  .map((m) => ({ id: m.id, title: m.title || '', date: dayIn(m.date), at: Date.parse(dayIn(m.date)), content: [].concat(m.text || []).join('\n\n') })).filter((m) => length(m.content) >= FEW);

async function read(archiveDir, x) {
  let content = x.content;
  if (x.path) {
    const got = await fs.readFile(safeResolve(notesRootDir(archiveDir), ...x.path.split('/'))).then(decodeStrictUtf8, () => null);
    if (!got?.ok) return null; // gone since, or no text
    if (COPIED.test(got.text)) return null; // they are not your words
    content = got.text;
  }
  return { id: x.id, date: x.date, title: x.title, content: content.slice(0, LONG) };
}

/** The ones for a day, the best first: written on this day of another year, and else in an order that is another each day. What you were just in, and what
    stood on an earlier page, is not among them. What you keep from agents comes when nothing else does. id: only this one, as it is now. */
export async function olderNotes(archiveDir, { day, id = null, now = Date.now() } = {}) {
  if (!DAY.test(day || '')) return [];
  const [notes, mine] = await Promise.all([id?.startsWith('note:') || !id ? linked(archiveDir) : [], id?.startsWith('note:') ? [] : days(archiveDir)]);
  if (id) return (await Promise.all([...notes, ...mine].filter((x) => x.id === id).map((x) => read(archiveDir, x)))).filter(Boolean);
  if (!notes.length && !mine.length) return [];
  const state = (await getState(archiveDir)).state || {}, last = state['last.note'] || {}, pages = [state.morning?.page, ...(state.morning?.past || [])].filter(Boolean);
  const been = new Set([...(Array.isArray(state.lately) ? state.lately : []).map((x) => `note:${x}`), `note:${last.path}`, last.day, ...pages.flatMap((p) => [p.note, p.question, p.asked])]);
  const old = (x) => x.at < now - REST;
  // Where your notes have just come in, their files are all new. Then it cannot be told by them.
  const rested = notes.filter(old), some = [...(rested.length * 2 < notes.length ? notes : rested), ...mine.filter(old)].filter((x) => !been.has(x.id));
  if (!some.length) return [];
  const [open, privacy] = await Promise.all([readPrivacyDoc(archiveDir).then(agentAccess), buildPrivacyChecker(archiveDir)]), kept = new Set(some.filter((x) => (x.path ? !open(x.path).allowed : privacy.isExcluded({ ref: x.id }))));
  const years = (x) => x.date && x.date.slice(5) === day.slice(5) && x.date < day, rank = (x) => (kept.has(x) ? 2 : 0) + (years(x) ? 0 : 1);
  const order = some.map((x) => [rank(x), lot(day + x.id), x]).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1)).slice(0, SEEK).map((x) => x[2]), got = [];
  while (order.length && got.length < SOME) got.push(...(await Promise.all(order.splice(0, SOME).map((x) => read(archiveDir, x)))).filter((x) => x && length(x.content) >= FEW && tells(x.content)));
  return got.slice(0, SOME);
}
