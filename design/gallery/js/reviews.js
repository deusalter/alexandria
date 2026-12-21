// Review parsing: `## <id>` sections per item, and scores wherever they can be read (tables or "7/10" prose).
// Everything here is best-effort: unparseable reviews still render, they just contribute no scores.
import { fetchText } from './util.js';
import { splitSections } from './md.js';

let M = null; let ids = []; let names = [];
const cache = new Map();

export function initReviews(manifest) {
  M = manifest; cache.clear();
  ids = [...M.directions.map(d => d.id), ...M.graphs.map(g => g.id), ...M.studies.map(s => s.id)];
  names = [
    ...M.directions.map(d => [d.id, d.name]), ...M.graphs.map(g => [g.id, g.title]),
    ...M.directions.map(d => [d.id, d.id.replace(/^\d+-/, '')]),
  ].filter(([, n]) => n && n.length > 3);
}

const clean = s => String(s || '').replace(/<[^>]+>/g, '').replace(/[`*_~]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim();

export function matchId(text) {
  const t = clean(text);
  const tok = t.split(/[\s—–:·|(),]+/)[0];
  if (ids.includes(tok)) return tok;
  const low = t.toLowerCase();
  for (const k of ids) if (new RegExp('(^|[^a-z0-9-])' + k.replace(/[-]/g, '\\-') + '($|[^a-z0-9-])', 'i').test(low)) return k;
  for (const [k, n] of names) if (low === n.toLowerCase() || low.startsWith(n.toLowerCase() + ' ') || low.includes('“' + n.toLowerCase())) return k;
  for (const [k, n] of names) if (n.length > 5 && low.includes(n.toLowerCase())) return k;
  return null;
}

export function normCriterion(label) {
  const l = clean(label).toLowerCase().replace(/\s+/g, ' ').trim();
  if (!l) return null;
  if (/artist|potential/.test(l) || l === 'ap') return 'Artistic potential';
  if (/implement|execution|built|quality/.test(l) || l === 'iq') return 'Implementation';
  if (/^(rank|#|no\.?|n|id|count|nodes?|fps|ms|year)$/.test(l)) return null;
  const t = l.replace(/\(.*?\)/g, '').replace(/score|\/ ?10|out of 10/g, '').trim();
  if (!t || t.length > 34) return null;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const NUM = /^\D{0,4}?(\d{1,2}(?:\.\d{1,2})?)\s*(?:\/\s*10)?\s*[*_]*\s*$/;

function tableScores(md, sectionId, put) {
  const lines = md.split(/\r?\n/);
  for (let i = 0; i < lines.length - 2; i++) {
    if (!/^\s*\|/.test(lines[i]) || !/^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) continue;
    const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    const head = cells(lines[i]);
    let j = i + 2;
    for (; j < lines.length && /^\s*\|/.test(lines[j]); j++) {
      const row = cells(lines[j]);
      let id = null; let idCol = -1;
      for (let c = 0; c < row.length && !id; c++) { const m = !NUM.test(row[c]) && matchId(row[c]); if (m) { id = m; idCol = c; } }
      if (!id && sectionId) id = sectionId;
      if (!id) continue;
      row.forEach((cell, c) => {
        if (c === idCol) return;
        const m = NUM.exec(clean(cell)); if (!m) return;
        const v = parseFloat(m[1]); if (!(v >= 0 && v <= 10)) return;
        let crit = normCriterion(head[c] || '');
        // A two-column "criterion | score" table inside an item's own section.
        if (!crit && sectionId && row.length === 2) crit = normCriterion(row[0]);
        if (crit) put(id, crit, v);
      });
    }
    i = j;
  }
}

function proseScores(md, id, put) {
  if (!id) return;
  const text = md.replace(/^\s*\|.*$/gm, '');
  const re = /([A-Za-z][A-Za-z \-/&]{2,40}?)\s*[*_]*\s*[:：=—–-]?\s*[*_]*\s*(\d{1,2}(?:\.\d)?)\s*(?:\/|out of)\s*10\b/g;
  for (const m of text.matchAll(re)) {
    const lbl = m[1].split(/[·•;,.(|]/).pop();
    const crit = normCriterion(lbl);
    const v = parseFloat(m[2]);
    if (crit && v <= 10) put(id, crit, v, true);
  }
}

export async function loadReview(r) {
  if (cache.has(r.src)) return cache.get(r.src);
  const p = (async () => {
    const text = await fetchText(r.src, true);
    const secs = splitSections(text, 2);
    const scores = {};        // id -> crit -> value
    const put = (id, crit, v, weak) => {
      scores[id] ||= {};
      if (weak && scores[id][crit] != null) return;   // tables beat prose
      scores[id][crit] = v;
    };
    const sections = {};
    for (const s of secs) {
      const id = s.heading ? matchId(s.heading) : null;
      if (id) sections[id] = (sections[id] ? sections[id] + '\n\n' : '') + s.body;
      tableScores(s.body, id, put);
    }
    for (const s of secs) { const id = s.heading ? matchId(s.heading) : null; if (id) proseScores(s.body, id, put); }
    const title = (/^#\s+(.+)$/m.exec(text) || [])[1] || r.title || r.id;
    return { ...r, text, title, sections, scores, overview: secs.find(s => /overview|summary/i.test(s.heading))?.body || '' };
  })();
  cache.set(r.src, p);
  p.catch(() => cache.delete(r.src));
  return p;
}

export async function loadAll() {
  const list = M?.reviews?.list || [];
  const out = await Promise.all(list.map(r => loadReview(r).catch(e => ({ ...r, error: String(e.message || e), sections: {}, scores: {} }))));
  return out;
}

// Matrix: { criteria: [crit], reviewers: [{id,title}], rows: [{id, kind, cells: {crit: {rid: v}}, mean: {crit: v}}] }
export function matrix(reviews) {
  const critCount = new Map();
  const rows = new Map();
  for (const r of reviews) for (const [id, cs] of Object.entries(r.scores || {})) for (const [c, v] of Object.entries(cs)) {
    critCount.set(c, (critCount.get(c) || 0) + 1);
    if (!rows.has(id)) rows.set(id, {});
    (rows.get(id)[c] ||= {})[r.id] = v;
  }
  const core = ['Artistic potential', 'Implementation'];
  const criteria = [...core.filter(c => critCount.has(c)), ...[...critCount.entries()].filter(([c, n]) => !core.includes(c) && n >= 2).sort((a, b) => b[1] - a[1]).map(([c]) => c)];
  const order = id => { const i = ids.indexOf(id); return i < 0 ? 999 : i; };
  return {
    criteria,
    reviewers: reviews.filter(r => Object.keys(r.scores || {}).length).map(r => ({ id: r.id, title: r.title })),
    rows: [...rows.entries()].sort((a, b) => order(a[0]) - order(b[0])).map(([id, cells]) => {
      const mean = {};
      for (const c of criteria) { const vs = Object.values(cells[c] || {}); if (vs.length) mean[c] = vs.reduce((a, b) => a + b, 0) / vs.length; }
      return { id, cells, mean };
    }),
  };
}
