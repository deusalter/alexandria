// Resolve bare [[Title]] and [[Title#Chapter name]] wikilinks against books in the library
// when no note of that name exists, and surface notes linking to a book as backlinks.
import { withArchiveIndex } from '../index-db.mjs';
import { bookAllowance } from '../memory/book-left-out.mjs';
import { ensureNoteIndexReady } from './index-db.mjs';

const STRIP_CHAP_PREFIX_RE = /^(?:(?:chapter|ch\.?|part|book|section|act|scene|canto|letter)\s+[\divxlcdm]+|[\divxlcdm]+)(?:[.:—–\-\s]+|$)/i;
const CHAP_NUM_RE = /^(?:chapter|ch\.?)\s+(\d+)$/i;

export function normBookTitle(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘]/g, "'")
    .replace(/[”“]/g, '"')
    .replace(/[–—]/g, '-')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strip a book's subtitle after ':', ';', or spaced dash (' — ', ' – ', ' - '). */
export function withoutSubtitle(title) {
  const s = String(title || '').trim();
  const m = /\s*(?:[:;]|\s[—–-]\s)\s*/.exec(s);
  if (!m || m.index < 2) return s;
  return s.slice(0, m.index).trim();
}

function stripChapterPrefix(s) {
  return normBookTitle(String(s || '').replace(STRIP_CHAP_PREFIX_RE, ''));
}

/** Match `#Chapter name` against a book's chapters (texts) and extracted headings. */
export function matchBookChapter(texts = [], headings = [], rawChapter = '') {
  const want = normBookTitle(rawChapter);
  if (!want) return null;

  // 1. Exact normalized title or label match on a chapter text
  for (const t of texts) {
    if (normBookTitle(t.title) === want || normBookTitle(t.label) === want) {
      return { textId: t.id, blockId: null, chapterTitle: t.title || t.label || '' };
    }
  }

  // 2. Match after stripping "Chapter N." / "1." prefix, or explicit "Chapter N" -> chapter n
  const numMatch = CHAP_NUM_RE.exec(want);
  const wantNum = numMatch ? Number(numMatch[1]) : null;
  const wantStripped = stripChapterPrefix(rawChapter);
  for (const t of texts) {
    if (wantNum != null && Number.isFinite(t.n) && Number(t.n) === wantNum) {
      return { textId: t.id, blockId: null, chapterTitle: t.title || t.label || '' };
    }
    const tTitleStripped = stripChapterPrefix(t.title);
    const tLabelStripped = stripChapterPrefix(t.label);
    if (tTitleStripped && (tTitleStripped === want || (wantStripped && tTitleStripped === wantStripped))) {
      return { textId: t.id, blockId: null, chapterTitle: t.title || t.label || '' };
    }
    if (tLabelStripped && (tLabelStripped === want || (wantStripped && tLabelStripped === wantStripped))) {
      return { textId: t.id, blockId: null, chapterTitle: t.title || t.label || '' };
    }
  }

  // 3. Match against extracted book headings (for whole-book / single-file works)
  for (const h of headings || []) {
    if (!h?.textId || !h?.title) continue;
    const hNorm = normBookTitle(h.title);
    const hStripped = stripChapterPrefix(h.title);
    if (hNorm === want || (hStripped && (hStripped === want || (wantStripped && hStripped === wantStripped)))) {
      return { textId: h.textId, blockId: h.blockId || null, chapterTitle: h.title };
    }
  }

  return null;
}

function formatBookHit(w, chapterHit = null) {
  return {
    workId: w.id,
    title: w.title || w.short || w.id,
    short: w.short || w.title || w.id,
    author: w.author || '',
    year: w.yearLabel || (w.year ? String(w.year) : ''),
    edition: w.edition && w.edition !== 'EPUB' ? w.edition : '',
    spineColor: w.spineColor || '',
    status: w.status || '',
    textId: chapterHit?.textId || null,
    blockId: chapterHit?.blockId || null,
    chapterTitle: chapterHit?.chapterTitle || null,
  };
}

/**
 * Pure matcher against preloaded works/texts/headings:
 * 1. Exact full title match wins over subtitle-stripped / short-title match.
 * 2. Two books of the same title: the single one currently being read wins; else ambiguous with candidates.
 * 3. Optional `#Chapter name` resolves to that chapter's textId (and blockId if heading).
 */
export function resolveBookFromData(works, textsByWork, headingsByWork, rawTarget) {
  const full = String(rawTarget || '').trim();
  if (!full) return null;
  const hashIdx = full.indexOf('#');
  const rawBook = (hashIdx >= 0 ? full.slice(0, hashIdx) : full).trim();
  const rawSub = hashIdx >= 0 ? full.slice(hashIdx + 1).trim() : '';
  const rawChapter = rawSub.startsWith('^') ? '' : rawSub;
  if (!rawBook || rawBook.startsWith('./') || rawBook.startsWith('../') || rawBook.includes('/')) return null;

  const want = normBookTitle(rawBook);
  if (!want) return null;

  const pool = works.filter((w) => w && !w.guide);
  const allPool = pool.length ? pool : works;

  // Tier 1: exact full title
  let matches = allPool.filter((w) => normBookTitle(w.title) === want);
  // Tier 2: title without subtitle or short title
  if (!matches.length) {
    matches = allPool.filter((w) => {
      const bare = normBookTitle(withoutSubtitle(w.title));
      const short = w.short ? normBookTitle(w.short) : '';
      return bare === want || short === want;
    });
  }
  if (!matches.length && pool.length !== works.length) {
    const guides = works.filter((w) => w?.guide);
    matches = guides.filter((w) => normBookTitle(w.title) === want || normBookTitle(withoutSubtitle(w.title)) === want || (w.short && normBookTitle(w.short) === want));
  }
  if (!matches.length) return null;

  const hitFor = (w) => {
    const ch = rawChapter ? matchBookChapter(textsByWork.get(w.id) || [], headingsByWork.get(w.id) || [], rawChapter) : null;
    return formatBookHit(w, ch);
  };

  if (matches.length === 1) {
    return { status: 'book', book: hitFor(matches[0]), bookCandidates: null };
  }

  // Two books of one title: the one currently being read wins; otherwise return candidates for the chooser.
  const reading = matches.filter((w) => /^reading$/i.test(String(w.status || '').trim()));
  if (reading.length === 1) {
    return { status: 'book', book: hitFor(reading[0]), bookCandidates: null };
  }

  const ordered = [...matches].sort((a, b) =>
    String(a.author || '').localeCompare(String(b.author || ''), 'en') ||
    String(a.yearLabel || a.year || '').localeCompare(String(b.yearLabel || b.year || ''), 'en') ||
    String(a.id).localeCompare(String(b.id)),
  );
  return {
    status: 'ambiguous',
    book: null,
    bookCandidates: ordered.map(hitFor),
  };
}

function loadBookCatalogFromIndex(idx) {
  const works = idx.db.prepare('SELECT id, meta_json FROM works ORDER BY dir_name ASC').all().map((r) => {
    try { return JSON.parse(r.meta_json); } catch { return null; }
  }).filter(Boolean);
  const textsByWork = new Map();
  for (const r of idx.db.prepare('SELECT id, work_id, n, title, label, extra_json FROM texts ORDER BY work_id ASC, seq ASC').all()) {
    let extra = null;
    try { extra = r.extra_json ? JSON.parse(r.extra_json) : null; } catch {}
    if (extra?.leftOut) continue;
    let arr = textsByWork.get(r.work_id);
    if (!arr) { arr = []; textsByWork.set(r.work_id, arr); }
    arr.push(r);
  }
  const headingsByWork = new Map();
  for (const r of idx.db.prepare('SELECT work_id, headings_json FROM book_headings').all()) {
    try {
      const parsed = JSON.parse(r.headings_json);
      if (Array.isArray(parsed)) headingsByWork.set(r.work_id, parsed);
    } catch {}
  }
  return { works, textsByWork, headingsByWork };
}

/** Resolve one raw link target against books in the library. Returns null when no book matches. */
export async function resolveBookLink(archiveDir, rawTarget) {
  if (!rawTarget || !String(rawTarget).trim()) return null;
  return withArchiveIndex(archiveDir, (idx) => {
    const { works, textsByWork, headingsByWork } = loadBookCatalogFromIndex(idx);
    return resolveBookFromData(works, textsByWork, headingsByWork, rawTarget);
  });
}

/** Resolve a batch of raw link targets in a single index read. Returns Map<rawTarget, resolved>. */
export async function resolveBookLinks(archiveDir, rawTargets) {
  const unique = [...new Set((rawTargets || []).map((t) => String(t || '').trim()).filter(Boolean))];
  const out = new Map();
  if (!unique.length) return out;
  return withArchiveIndex(archiveDir, (idx) => {
    const { works, textsByWork, headingsByWork } = loadBookCatalogFromIndex(idx);
    for (const raw of unique) {
      const hit = resolveBookFromData(works, textsByWork, headingsByWork, raw);
      if (hit) out.set(raw, hit);
    }
    return out;
  });
}

/** Notes in `memory/notes/` that link to a book via [[Title]] or [[Title#Chapter]] (where no note of that name won). */
export async function getBookBacklinks(archiveDir, workId, { respectLeftOut = false } = {}) {
  if (!workId) return { workId: '', backlinks: [] };
  const [{ db }, catalog, allow] = await Promise.all([
    ensureNoteIndexReady(archiveDir),
    withArchiveIndex(archiveDir, loadBookCatalogFromIndex),
    respectLeftOut ? bookAllowance(archiveDir, workId) : Promise.resolve(null),
  ]);
  const rows = db.prepare(`
    SELECT l.source_path AS path, f.title AS title, l.target_path_raw AS target, l.heading AS heading, l.line AS line, l.snippet AS snippet, l.sentence AS sentence, l.raw_target AS raw
    FROM links l
    JOIN files f ON f.path = l.source_path
    WHERE l.resolved_path IS NULL AND l.status = 'unresolved'
    ORDER BY f.mtime_ms DESC, l.line ASC
  `).all();

  const backlinks = [];
  const seen = new Set();
  for (const row of rows) {
    if (allow && !allow.mayGo(`note:${row.path}`, 'note')) continue;
    const rawTarget = row.heading ? `${row.target}#${row.heading}` : row.target;
    const hit = resolveBookFromData(catalog.works, catalog.textsByWork, catalog.headingsByWork, rawTarget);
    if (!hit) continue;
    const matched = hit.book?.workId === workId
      ? hit.book
      : hit.bookCandidates?.find((c) => c.workId === workId) || null;
    if (!matched) continue;
    if (allow && matched.textId && !allow.mayGo(matched.textId, 'chapter')) continue;
    const key = `${row.path}\0${row.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    backlinks.push({
      path: row.path,
      title: row.title || row.path.split('/').pop().replace(/\.md$/i, ''),
      line: row.line,
      snippet: row.sentence || row.snippet || '',
      raw: row.raw || '',
      chapterTitle: matched.chapterTitle || null,
      textId: matched.textId || null,
    });
  }
  return { workId, backlinks };
}
