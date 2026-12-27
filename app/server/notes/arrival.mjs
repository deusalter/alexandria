import { displayBook } from '../book-title.mjs';
/* What there is to see of a vault that has just come: the days written last, the note the others lead to, a picture, the
   notes written last, and how each manuscript begins. Nothing of it is kept: it is read from the files as they are now. */
import fsp from 'node:fs/promises';
import { safeResolve } from '../fs-atomic.mjs';
import { syncNoteIndex } from './index-db.mjs';
import { extractOpening, parseMarkdown } from './markdown.mjs';
import { readManifest } from './obsidian-scan.mjs';

const DAYS = 3;
const LATEST = 4;
const LEADING = 3; // sentences that lead to the one note
const LONG = 420; // letters of a beginning
const NOTES = 'memory/notes/';
const SMALLEST = 4096; // bytes: under that it is an icon
const readable = (words) => Boolean(words) && !words.includes('\uFFFD'); // not from a file whose letters nobody can read

/** The day an entry stands for: what its head says, or its name. */
const dayOf = (parsed, rel) => String(parsed.frontMatter?.data?.date || '').slice(0, 10) || /(\d{4}-\d{2}-\d{2})/.exec(rel)?.[1] || '';

/** Of the vault that was moved in last: { days: [{ id, date, begins }], linked: { path, title, begins, count, from: [{ path, title, sentence }] }, picture: { path, note: { path, title } }, latest: [{ path, title, begins }], manuscripts: [{ id, title, begins }], books: [{ id, title, author, begins }], templates: [{ id, title, begins }] }. What there is none of is null or empty. */
export async function whatArrived(archiveDir) {
  const manifest = await readManifest(archiveDir);
  const vault = Object.values(manifest.vaults).sort((a, b) => String(b?.lastImportAt || '').localeCompare(String(a?.lastImportAt || '')))[0];
  const none = { days: [], linked: null, picture: null, latest: [], manuscripts: [], books: [], templates: [] };
  if (!vault?.files) return none;
  // Where one of yours with its name was here before, the one beside it is what came.
  const came = Object.values(vault.files).map((f) => (f.lastConflictCopy && !f.destSha256 ? { ...f, destRelPath: f.lastConflictCopy } : f));
  const read = async (rel) => parseMarkdown(await fsp.readFile(safeResolve(archiveDir, ...rel.split('/')), 'utf8'));
  const begins = async (rel) => {
    const text = await fsp.readFile(safeResolve(archiveDir, ...rel.split('/')), 'utf8');
    const words = extractOpening(text, parseMarkdown(text).frontMatter.bodyOffset, LONG);
    return readable(words) ? words : '';
  };

  const days = [];
  const dated = came.filter((f) => f.action === 'daybook' && f.memoryId && f.destRelPath).sort((a, b) => b.destRelPath.localeCompare(a.destRelPath));
  for (const f of dated) {
    if (days.length === DAYS) break;
    try {
      const date = dayOf(await read(f.destRelPath), f.destRelPath);
      const words = await begins(f.destRelPath);
      if (words) days.push({ id: f.memoryId, date, begins: words });
    } catch {
      // thrown away or moved since: the one before it stands here
    }
  }

  const json = async (...at) => JSON.parse(await fsp.readFile(safeResolve(archiveDir, ...at), 'utf8'));
  /** The first few of what went to one place, one for each `by`, told by the first of its files that is still there and has words. */
  const some = async (action, by, tell) => {
    const of = new Map();
    for (const f of came) if (f.action === action && by(f)) of.set(by(f), [...(of.get(by(f)) || []), f]);
    const one = async (files) => {
      let wordless = null;
      for (const f of files.sort((a, b) => (a.chapterN || 0) - (b.chapterN || 0))) {
        const told = await tell(f).catch(() => null);
        if (told?.begins) return told;
        wordless ||= told;
      }
      return wordless;
    };
    return (await Promise.all([...of.values()].map(one))).filter(Boolean).slice(0, 1 + LATEST);
  };
  const more = {
    manuscripts: await some('manuscript', (f) => f.manuscriptId, async (f) => ({ id: f.manuscriptId, title: (await json('manuscripts', f.manuscriptId, 'manuscript.json')).title, begins: await begins(f.destRelPath) })),
    books: await some('sources', (f) => f.workId, async (f) => {
      const { title, author } = displayBook(await json('books', f.workId, 'meta.json'));
      return { id: f.workId, title, author: author || 'Unknown', begins: author === 'Unknown' ? '' : author };
    }),
    templates: await some('templates', (f) => f.destRelPath, async (f) => ({ id: f.destRelPath.slice('templates/'.length), title: f.destRelPath.split('/').pop().replace(/\.md$/i, ''), begins: await begins(f.destRelPath) })),
  };

  const paths = new Set(came.filter((f) => f.action === 'notes' && f.destRelPath?.startsWith(NOTES)).map((f) => f.destRelPath.slice(NOTES.length)));
  const { db } = await syncNoteIndex(archiveDir);
  if (!db || !paths.size) return { ...none, ...more, days };
  const files = new Map(db.prepare('SELECT path, name, kind, title, opening, words, mtime_ms, size FROM files').all().filter((f) => paths.has(f.path)).map((f) => [f.path, f]));
  const links = db.prepare("SELECT source_path, resolved_path, kind, sentence, snippet FROM links WHERE status = 'resolved' AND resolved_path IS NOT NULL ORDER BY source_path, line").all().filter((l) => files.has(l.source_path) && files.has(l.resolved_path) && l.source_path !== l.resolved_path);
  const last = (a, b) => b.mtime_ms - a.mtime_ms || a.path.localeCompare(b.path);

  // Whether a sentence says something beside the names it leads to.
  const says = (f) => /[\p{L}\p{N}]/u.test(f.sentence.replace(/!?\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\)/g, '')) ? 1 : 0;

  // The note most others lead to; of two with as many, the longer one.
  const leading = new Map();
  for (const l of links) {
    if (files.get(l.resolved_path).kind !== 'markdown') continue;
    if (!leading.has(l.resolved_path)) leading.set(l.resolved_path, new Map());
    if (!leading.get(l.resolved_path).has(l.source_path)) leading.get(l.resolved_path).set(l.source_path, l.sentence || l.snippet || '');
  }
  const [first] = [...leading].filter(([, from]) => from.size > 1).sort(([a, x], [b, y]) => y.size - x.size || files.get(b).words - files.get(a).words || a.localeCompare(b));
  let linked = null;
  if (first) {
    const [path, from] = first;
    const some = [...from].map(([p, sentence]) => ({ ...files.get(p), sentence })).filter((f) => f.sentence).sort((a, b) => says(b) - says(a) || last(a, b)).slice(0, LEADING);
    linked = { path, title: files.get(path).title, begins: await begins(NOTES + path).catch(() => ''), count: from.size, from: some.map((f) => ({ path: f.path, title: f.title, sentence: f.sentence })) };
  }

  // A picture that stands in a note, the one of the note written last; without one, the last picture there is.
  const isPicture = (f) => /\.(?:png|jpe?g|webp|gif|avif)$/i.test(f.name) && f.size >= SMALLEST;
  const shown = links.filter((l) => /embed$/.test(l.kind) && isPicture(files.get(l.resolved_path))).sort((a, b) => last(files.get(a.source_path), files.get(b.source_path)))[0];
  const alone = shown ? null : [...files.values()].filter(isPicture).sort(last)[0];
  const picture = shown ? { path: shown.resolved_path, note: { path: shown.source_path, title: files.get(shown.source_path).title } } : alone ? { path: alone.path, note: null } : null;

  const latest = [...files.values()].filter((f) => f.kind === 'markdown' && f.path !== linked?.path && readable(f.opening)).sort(last).slice(0, LATEST);
  return { ...more, days, linked, picture, latest: latest.map((f) => ({ path: f.path, title: f.title, begins: f.opening })) };
}
