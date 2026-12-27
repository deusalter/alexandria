import { STOP_WORDS, DIALOGUE_FILLER_WORDS } from './text-utils.mjs';
import { parseFrontMatter } from '../notes/markdown.mjs';
import { bare } from '../bare.mjs';
import { isDrawing } from '../../ui/js/mind/drawing-read.js';

const words = /[\p{L}\p{M}]+/gu;
// unicode61 removes Latin accents from its vocabulary. Keep the exact
// spelling for display, and leave the marks belonging to other scripts.
function fold(word) {
  if (/^[a-z]+$/i.test(word)) return word.toLowerCase();
  return bare(word).toLowerCase().replace(/\p{Script=Latin}\p{M}*/gu,
    letter => letter.normalize('NFD').replace(/\p{M}/gu, ''));
}
const same = path => path.normalize('NFC').toLowerCase();

// Use the existing postings for document frequencies. Even a long source
// note contributes a bounded number of lookups and one FTS query.
function evidence(db, text, ref) {
  const terms = new Set();
  for (const [word] of text.matchAll(words)) {
    if (word.length < 3 || word.length > 48) continue;
    const term = fold(word);
    if (!STOP_WORDS.has(term) && !DIALOGUE_FILLER_WORDS.has(term)) terms.add(term);
    if (terms.size >= 128) break;
  }
  if (terms.size < 2) return new Map();
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.freq USING fts5vocab(main, notes_fts, 'row')");
  const count = db.prepare('SELECT count(*) AS n FROM notes_fts').get().n;
  const frequency = db.prepare('SELECT doc FROM freq WHERE term = ?');
  // In an indexed note, singleton words usually occur only in the note itself.
  // Give shared words the first places, leaving room for newly typed words too.
  const own = ref.startsWith('note:') && db.prepare('SELECT 1 FROM files WHERE path = ?').get(ref.slice(5));
  const weights = [], singletons = [];
  for (const term of terms) {
    const n = frequency.get(term)?.doc;
    if (!n || n > Math.max(4, count / 5)) continue;
    (own && n === 1 ? singletons : weights).push([term, Math.log1p(count / n) / Math.log1p(count)]);
  }
  return new Map(weights.sort((a, b) => b[1] - a[1]).concat(singletons).slice(0, 16));
}

// Find the strongest short stretch in the original words. Multiple
// occurrences count only once. Never join distant fragments into a quote.
function excerpt(body, weights, stopped) {
  const hits = [], seen = new Map();
  let best, strength = 0, i = 0;
  for (const match of body.matchAll(words)) {
    if (++i % 512 === 0 && stopped()) return;
    if (match[0].length > 48) continue;
    const term = fold(match[0]);
    if (!weights.has(term)) continue;
    const end = match.index + match[0].length;
    while (hits.length && end - hits[0].at > 240) {
      const old = hits.shift();
      if (seen.get(old.term) === old.at) {
        seen.delete(old.term);
        strength -= weights.get(old.term);
      }
    }
    if (!seen.has(term)) strength += weights.get(term);
    hits.push({ term, at: match.index });
    seen.set(term, match.index);
    if (seen.size >= 2 && strength > (best?.strength || 0) + 1e-9) {
      best = { from: hits[0].at, end, terms: [...seen.keys()], strength };
      if (seen.size === weights.size) break;
    }
  }
  if (!best) return;
  const left = body.slice(Math.max(0, best.from - 65), best.from);
  const right = body.slice(best.end, best.end + 65);
  const before = left.length < 65 ? left : left.replace(/^\S*/, '');
  const after = right.length < 65 ? right : right.replace(/\S*$/, '');
  return {
    excerpt: body.slice(best.from - before.length, best.end + after.length).trim(),
    terms: best.terms, score: best.strength / (1 + best.strength),
  };
}

export function rankNearby(db, { text, ref, limit }, stopped) {
  const weights = evidence(db, text, ref);
  if (weights.size < 2 || stopped()) return [];
  const query = 'body : (' + [...weights.keys()].map(t => '"' + t + '"').join(' OR ') + ')';
  const candidates = db.prepare('SELECT rowid FROM notes_fts WHERE notes_fts MATCH ? ORDER BY rank LIMIT 32');
  const read = db.prepare(`SELECT files.path, files.title, files.size, files.mtime_ms,
      coalesce(said, body) AS original FROM notes_fts JOIN files ON files.path = notes_fts.path
      WHERE notes_fts.rowid = ? AND files.kind IN ('markdown','text')`);
  const out = [];
  for (const { rowid } of candidates.all(query)) {
    if (stopped()) return [];
    const row = read.get(rowid);
    if (!row || same('note:' + row.path) === same(ref) || isDrawing(row.original)) continue;
    const body = row.original.slice(parseFrontMatter(row.original).bodyOffset);
    const found = excerpt(body, weights, stopped);
    if (found) out.push({ path: row.path, title: row.title, size: row.size, mtime: row.mtime_ms, ...found });
  }
  return out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, limit);
}
