// Where nothing holds all the words you typed: the chapters of books and the notes that hold most of those that tell, near
// one another. What the page holds itself (your chapters, days, marks, questions) it looks through itself, by the same rule.
import { CJK_RE, blockPlainText, getSearchMetaCache, readChaptersParallel } from './search.mjs';
import { fold, mostOf, nearTerms, nearer } from '../ui/js/match.js';
import { withArchiveIndex } from './archive.mjs';
import { forIndex } from './bare.mjs';

const FEW = 5, READ = 24, WORDS_BETWEEN = 60, NOTE = 5, BOOK = 1; // the last two as search.mjs numbers what it finds

/** The ways a word is asked of the index, each by itself: NEAR takes no OR. */
const waysOf = ({ s, whole }) => forIndex(s.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim(), !whole).replace(/^\(|\)$/g, '').split(' OR ');

export async function nearestTo(archiveDir, q) {
  const terms = nearTerms(String(q || '').slice(0, 512)), none = { hits: [] };
  if (!terms.length || terms.some((t) => CJK_RE.test(t.s))) return none; // the index does not know these words one by one
  return withArchiveIndex(archiveDir, async (idx) => {
    await idx.sync();
    const meta = getSearchMetaCache(idx), of = (id) => (meta.dense ? { kc: meta.kindCode[id], wi: meta.workIdx[id] } : meta.sparseMap.get(id) || {});
    const asked = idx.db.prepare('SELECT rowid AS id FROM search_fts WHERE search_fts MATCH ?'), ways = terms.map(waysOf), has = new Map();
    // Which words stand near another one, in every chapter and note: the index knows it, so only the best have to be read.
    const near = (said, which) => { for (const { id } of asked.all(`{title content} : (${said})`)) has.set(id, (has.get(id) || 0) | which); };
    if (terms.length === 1) near(ways[0].join(' OR '), 1);
    for (let i = 0; i < terms.length; i++) for (let j = i + 1; j < terms.length; j++) near(ways[i].flatMap((a) => ways[j].map((b) => `NEAR(${a} ${b}, ${WORDS_BETWEEN})`)).join(' OR '), (1 << i) | (1 << j));
    const count = (bits) => { let n = 0; for (; bits; bits &= bits - 1) n++; return n; };
    const some = [...has].map(([id, bits]) => ({ id, n: count(bits), ...of(id) })).filter((x) => (x.kc === BOOK || x.kc === NOTE) && x.n * 2 > terms.length)
      .sort((a, b) => b.n - a.n || (b.kc === NOTE) - (a.kc === NOTE) || a.id - b.id);
    const look = [BOOK, NOTE].flatMap((kc) => some.filter((x) => x.kc === kc).slice(0, READ));
    if (!look.length) return none;
    const row = idx.db.prepare('SELECT kind, entity_id, work_id, text_id, title, subtitle, content FROM search_docs WHERE doc_id = ?'), rows = look.map((x) => ({ ...x, ...row.get(x.id) }));
    const chapters = await readChaptersParallel(idx, rows.filter((r) => r.kc === BOOK).map((r) => r.text_id)), hits = [];
    for (const r of rows) {
      const parts = r.kc === BOOK ? (chapters.get(r.text_id)?.blocks || []).map((b) => ({ block: b.id, text: blockPlainText(b) })) : [{ text: r.title || '', name: true }, ...String(r.content || '').split(/\n\s*\n/).map((text) => ({ text: text.trim() }))];
      const best = mostOf(parts.map((p) => fold(p.text)), terms); if (!best) continue;
      const part = parts[best.at], hit = { n: best.n, wide: best.wide, title: r.title || '', subtitle: r.subtitle || '', guide: meta.guideIdx > 0 && r.wi === meta.guideIdx };
      hits.push(r.kc === BOOK ? { ...hit, kind: 'passage', workId: r.work_id, textId: r.text_id, block: part.block, text: part.text, open: `#reader/${r.text_id}?at=${part.block}` }
        : { ...hit, kind: 'note', path: String(r.entity_id).replace(/^note:/, ''), text: part.name ? '' : part.text });
    }
    return { hits: hits.sort((a, b) => a.guide - b.guide || nearer(a, b)).slice(0, FEW) };
  });
}
