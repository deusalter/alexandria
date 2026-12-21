// Alexandria corpus — build script.
//   node design/shared/_build/build.mjs
// Reads the authored parts (./parts/*.mjs), the fetched anchor texts (./anchors/*.json) and passages
// (./passages.json); normalises typography; resolves and verifies every quotation; writes the two
// static deliverables next to this folder:
//   ../corpus.js       window.ALEXANDRIA = { ...data, ...helpers }   (complete on its own)
//   ../corpus.all.js   corpus.js + graph.js concatenated              (one tag loads everything)
// Nothing here runs in the browser. The outputs are plain classic scripts with no dependencies.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { meta, motifs } from './parts/00-meta.mjs';
import { works as worksSrc } from './parts/10-library.mjs';
import { manuscripts as msSrc } from './parts/20-manuscripts.mjs';
import { annotations as annSrc } from './parts/30-annotations.mjs';
import { memories as memSrc } from './parts/40-memory.mjs';
import { claude } from './parts/50-agent-claude.mjs';
import { codex } from './parts/51-agent-codex.mjs';
import { antigravity } from './parts/52-agent-antigravity.mjs';
import { summons as sumSrc } from './parts/60-summons.mjs';
import { discoveries as discSrc } from './parts/70-discoveries.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '..');
const errors = [];
const warnings = [];
const err = (...a) => errors.push(a.join(' '));
const warn = (...a) => warnings.push(a.join(' '));

// ------------------------------------------------------------------ typography
function smarten(s) {
  s = s.replace(/\.\.\./g, '…').replace(/--/g, '—').replace(/ {2,}/g, ' ');
  s = s.replace(/"/g, (m, i) => (i === 0 || /[\s(\[{—–‘“/]/.test(s[i - 1]) ? '“' : '”'));
  return s.replace(/'/g, '’');
}
function deepSmarten(o) {
  if (typeof o === 'string') return smarten(o);
  if (Array.isArray(o)) return o.map(deepSmarten);
  if (o && typeof o === 'object') { const r = {}; for (const [k, v] of Object.entries(o)) r[k] = deepSmarten(v); return r; }
  return o;
}
const wc = (s) => ((Array.isArray(s) ? s.join(' ') : String(s || '')).match(/\S+/g) || []).length;
const pm = (arr) => (arr || []).map((x) => (x.startsWith('m-') ? x : 'm-' + x));
const fmtInt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

// ------------------------------------------------------------------ sources
const anchorOrder = ['t-moby-dick-42', 't-phaedrus-274', 't-confessions-10', 't-urn-burial-5', 't-inferno-1', 't-circles'];
const anchorShort = {
  't-moby-dick-42': 'ch. 42', 't-phaedrus-274': '274b–277a', 't-confessions-10': 'bk. X', 't-urn-burial-5': 'ch. V',
  't-inferno-1': 'Inferno I', 't-circles': 'Circles',
};
const anchors = anchorOrder.map((id) => JSON.parse(fs.readFileSync(path.join(HERE, 'anchors', id + '.json'), 'utf8')));
const passagesSrc = JSON.parse(fs.readFileSync(path.join(HERE, 'passages.json'), 'utf8'));

const M = deepSmarten(meta);
const MOTIFS = deepSmarten(motifs);
const motifIds = new Set(MOTIFS.map((m) => m.id));

// ------------------------------------------------------------------ texts (anchor chapters)
const texts = anchors.map((t) => {
  const blocks = t.blocks.map((b) => ({ ...b }));
  const footnotes = (t.footnotes || []).map((f) => ({ ...f }));
  return {
    id: t.id, workId: t.workId, title: t.title, label: t.label, short: anchorShort[t.id], form: t.form,
    author: t.author, translator: t.translator || null, source: t.source,
    words: t.words, blockCount: blocks.length,
    paragraphs: blocks.filter((b) => b.type === 'para').length,
    speeches: blocks.filter((b) => b.type === 'speech').length,
    stanzas: blocks.filter((b) => b.type === 'stanza').length,
    lines: blocks.reduce((n, b) => n + (b.lines ? b.lines.length : 0), 0),
    blocks, footnotes,
  };
});

// ------------------------------------------------------------------ works
const SORT = {
  'Augustine of Hippo': 'Augustine', 'Sir Thomas Browne': 'Browne, Sir Thomas', 'Dante Alighieri': 'Dante Alighieri',
  'Michel de Montaigne': 'Montaigne, Michel de', 'Alexander von Humboldt': 'Humboldt, Alexander von',
  'King James Version': 'Bible', 'Pliny the Elder': 'Pliny the Elder', 'Matsuo Bashō': 'Bashō, Matsuo',
  'Sei Shōnagon': 'Sei Shōnagon', 'Ibn Khaldūn': 'Ibn Khaldūn', 'Anonymous (formerly attributed to Cicero)': 'Anonymous',
  'United Kingdom Hydrographic Office': 'Hydrographic Office', 'Rear-Admiral W. J. L. Wharton': 'Wharton, W. J. L.',
  'Ordnance Survey': 'Ordnance Survey',
};
const authorSort = (a) => {
  if (SORT[a]) return SORT[a];
  const parts = a.split(' ');
  return parts.length === 1 ? a : parts[parts.length - 1] + ', ' + parts.slice(0, -1).join(' ');
};
const HEIGHT = {
  'trade paperback': 229, paperback: 198, 'small hardback': 178, hardback: 234, 'slim hardback': 190, folio: 330,
  boxed: 250, 'slim paperback': 190, pamphlet: 210, scans: 297,
};
const SHORT = {
  'w-moby-dick': 'Moby-Dick', 'w-urn-burial': 'Urn-Burial', 'w-divine-comedy': 'The Divine Comedy',
  'w-emerson-essays': 'Emerson, Essays', 'w-montaigne': 'Montaigne, Essays', 'w-dickinson': 'Dickinson, Poems', 'w-donne': 'Donne, Poems',
  'w-arnold': 'Arnold, Poems', 'w-hopkins': 'Hopkins, Poems', 'w-swift': 'Swift, Poems', 'w-bishop': 'Bishop, Poems',
  'w-keats-letters': 'Keats, Letters', 'w-thoreau-journal': 'Thoreau, Journal', 'w-narrow-road': 'The Narrow Road to the Deep North',
  'w-chart-5011': 'Chart 5011', 'w-pym': 'Arthur Gordon Pym', 'w-name-books': 'Name Books', 'w-kjv': 'Bible (KJV)',
};
const shortTitle = (w) => SHORT[w.id] || w.title.split(/[;:(]/)[0].replace(/,\s*$/, '').trim();

const works = worksSrc.map((src) => {
  const w = deepSmarten(src);
  const ps = passagesSrc[w.id];
  const inline = w.passages || [];
  const pas = [...(ps ? ps.passages.map((p) => ({ ...p, language: p.language || ps.language })) : []), ...inline];
  const quotable = pas.length > 0 || !!(w.anchors && w.anchors.length);
  if (!(w.fmt in HEIGHT)) err('unknown format', w.id, w.fmt);
  const h = hash(w.id);
  const out = {
    id: w.id, title: w.title, short: shortTitle(w), author: w.author, authorSort: authorSort(w.author),
    year: w.year, yearLabel: w.yearLabel || (w.year < 0 ? `${-w.year} BC` : String(w.year)),
    translator: w.tr || null, translationYear: w.trYear || null,
    language: w.lang, originalLanguage: w.orig || w.lang,
    kind: w.kind, subjects: w.subj || [], motifs: pm(w.m),
    acquired: w.acq, status: w.status, progress: w.prog, lastOpened: w.last, timesRead: w.read,
    annotationCount: w.notes, annotationsInCorpus: 0,
    note: w.note,
    edition: w.ed, pages: w.pages, format: w.fmt,
    heightMm: HEIGHT[w.fmt] + (h % 9) - 4,
    spineMm: w.fmt === 'scans' ? 0 : Math.max(4, Math.min(72, Math.round(w.pages * (w.fmt === 'folio' ? 0.09 : 0.055) + 4))),
    spineColor: w.col,
    rights: w.rights || (quotable ? 'public domain' : 'copyright'),
    quotable,
    textSource: ps ? { name: /Australia/.test(ps.source) ? 'Project Gutenberg Australia' : 'Project Gutenberg', ebook: ps.gutenberg ?? null, citation: ps.source, edition: ps.edition || null } : null,
    anchorTexts: w.anchors || [],
    passages: pas.map((p, i) => ({
      id: `p-${w.id.slice(2)}-${i + 1}`, workId: w.id, n: i + 1, loc: p.loc, form: p.form,
      language: p.language || w.lang, text: p.text, ...(p.note ? { sourceNote: p.note } : {}), motifs: [],
    })),
  };
  if (!out.acquired || !out.note || !out.edition) err('work missing fields', w.id);
  return out;
});
for (const k of Object.keys(passagesSrc)) if (!works.find((w) => w.id === k)) err('passages.json work not in library:', k);
for (const t of texts) {
  const w = works.find((x) => x.id === t.workId);
  if (!w || !w.anchorTexts.includes(t.id)) err('anchor text not attached to work', t.id);
  else if (!w.textSource) w.textSource = { name: t.source.name, ebook: t.source.ebook, citation: `${t.source.name} eBook #${t.source.ebook} (${t.source.url})`, edition: null };
}

// ------------------------------------------------------------------ manuscripts
const manuscripts = msSrc.map((src) => {
  const ms = deepSmarten(src);
  const chapters = ms.chapters.map((c) => {
    const { m, ...rest } = c;
    const words = c.text ? wc(c.text) : c.words;
    return { ...rest, manuscriptId: ms.id, words, hasFullText: !!c.text, motifs: pm(m) };
  });
  return { ...ms, words: chapters.reduce((n, c) => n + c.words, 0), motifs: pm(ms.motifs), chapters };
});

// ------------------------------------------------------------------ registry of ids -> text used for quote verification
const reg = new Map();
const put = (id, type, text, extra = {}) => { if (reg.has(id)) err('duplicate id', id); reg.set(id, { id, type, text, ...extra }); };
for (const m of MOTIFS) put(m.id, 'motif', [m.name, m.gloss].join('\n'));
for (const w of works) {
  put(w.id, 'work', [w.title, w.note].join('\n'));
  for (const p of w.passages) put(p.id, 'passage', p.text, { workId: w.id });
}
for (const t of texts) {
  const btxt = (b) => (b.lines ? b.lines.map((l) => l.text).join('\n') : b.text);
  put(t.id, 'text', t.blocks.map(btxt).join('\n\n'), { workId: t.workId });
  for (const b of t.blocks) put(b.id, 'block', btxt(b), { workId: t.workId, textId: t.id });
  for (const f of t.footnotes) put(f.id, 'footnote', f.paragraphs.join('\n\n'), { workId: t.workId, textId: t.id });
}
for (const ms of manuscripts) {
  put(ms.id, 'manuscript', [ms.title, ms.premise, ...ms.synopsis].join('\n'));
  for (const c of ms.chapters) put(c.id, 'chapter', [c.title, c.summary, ...(c.text || c.opening || [])].join('\n\n'));
  for (const c of ms.characters) put(c.id, 'character', [c.name, c.note].join('\n'));
}
for (const c of M.correspondents) put(c.id, 'person', c.note);
put(M.owner.id, 'person', M.owner.oneLine);

// ------------------------------------------------------------------ annotations
const resolveTarget = (target) => {
  let m;
  if ((m = /^(w-[\w-]+)#(\d+)$/.exec(target))) return `p-${m[1].slice(2)}-${m[2]}`;
  return target;
};
const annotations = annSrc.map((src, i) => {
  const a = deepSmarten(src);
  const id = 'a-' + String(i + 1).padStart(3, '0');
  const tid = resolveTarget(a.target);
  const r = reg.get(tid);
  if (!r) { err('annotation target missing', id, a.target); return null; }
  const start = r.text.indexOf(a.quote);
  if (start === -1) err('annotation quote not found', id, tid, JSON.stringify(a.quote));
  const out = {
    id, date: a.date, kind: a.kind, workId: r.workId, textId: r.textId || null, target: tid, targetType: r.type,
    quote: a.quote, start, end: start + a.quote.length, note: a.note, motifs: pm(a.m), links: a.links || [],
  };
  return out;
}).filter(Boolean);
for (const a of annotations) put(a.id, 'annotation', [a.quote, a.note].join('\n'));
for (const w of works) {
  w.annotationsInCorpus = annotations.filter((a) => a.workId === w.id).length;
  if (w.annotationCount < w.annotationsInCorpus) { warn('annotationCount raised', w.id, w.annotationCount, '->', w.annotationsInCorpus); w.annotationCount = w.annotationsInCorpus; }
  for (const p of w.passages) {
    const ms = [...new Set(annotations.filter((a) => a.target === p.id).flatMap((a) => a.motifs))];
    p.motifs = ms.length ? ms.slice(0, 4) : w.motifs.slice(0, 2);
  }
}

// ------------------------------------------------------------------ memories
const people = new Set([M.owner.id, ...M.correspondents.map((c) => c.id), 'claude', 'codex', 'antigravity']);
const memories = memSrc.map((src) => {
  const h = deepSmarten(src);
  const { m, ...rest } = h;
  if (!h.id.startsWith('h-' + h.date)) err('memory id/date mismatch', h.id, h.date);
  if (h.with && !people.has(h.with)) err('memory.with unknown', h.id, h.with);
  for (const t of h.turns || []) if (!people.has(t.who)) err('turn.who unknown', h.id, t.who);
  const out = { ...rest, voice: h.voice || 'human', links: h.links || [], motifs: pm(m) };
  out.words = wc(out.text) + wc((out.turns || []).map((t) => t.text));
  return out;
});
memories.sort((a, b) => (a.id < b.id ? -1 : 1));
for (const h of memories) put(h.id, 'memory', [h.title, ...h.text, ...(h.turns || []).map((t) => t.text)].join('\n\n'));

// ------------------------------------------------------------------ agents
const agentsRaw = [claude, codex, antigravity].map(deepSmarten);
const agents = agentsRaw.map((a) => {
  const mem = a.memory;
  const tag = (kind) => (x) => ({ ...x, agent: a.id, kind });
  const research = mem.research.map((r) => ({
    ...r, sources: r.sources.map(({ workId, ...s }) => ({ ...s, ...(workId ? { ref: workId } : {}) })),
  }));
  return {
    ...a,
    memory: {
      understanding: mem.understanding.map(tag('understanding')),
      interpretations: mem.interpretations.map(tag('interpretation')),
      hypotheses: mem.hypotheses.map(tag('hypothesis')),
      research: research.map(tag('research')),
    },
  };
});
for (const a of agents) {
  put(a.id, 'agent', a.self);
  for (const x of a.memory.understanding) put(x.id, 'understanding', [x.title, x.text].join('\n'));
  for (const x of a.memory.interpretations) put(x.id, 'interpretation', [x.title, x.text].join('\n'));
  for (const x of a.memory.hypotheses) put(x.id, 'hypothesis', [x.claim, ...x.evidence.map((e) => e.note)].join('\n'));
  for (const x of a.memory.research) put(x.id, 'research', [x.question, x.summary, ...x.findings].join('\n'));
}

// ------------------------------------------------------------------ discoveries, summons
const discoveries = discSrc.map((src) => {
  const d = deepSmarten(src);
  const { m, ...rest } = d;
  return { ...rest, motifs: pm(m) };
});
for (const d of discoveries) put(d.id, 'discovery', [d.title, d.thesis, d.explanation].join('\n'));
const summons = sumSrc.map(deepSmarten);
for (const s of summons) put(s.id, 'summons', [s.prompt, ...s.response].join('\n'));

// ------------------------------------------------------------------ quote verification
const verify = (where, ref, quote) => {
  const r = reg.get(ref);
  if (!r) return err('missing ref', where, ref);
  if (quote != null && !r.text.includes(quote)) err('quote not verbatim', where, ref, JSON.stringify(quote));
};
for (const d of discoveries) for (const n of d.nodes) verify(d.id, n.ref, n.quote);
for (const s of summons) {
  verify(s.id, s.anchor.ref, s.anchor.quote);
  const g = wc(s.residue.gloss);
  if (g > 44) warn('gloss long', s.id, g, 'words');
  const rw = wc(s.response);
  if (rw < 110 || rw > 380) warn('response length', s.id, rw);
}

// ------------------------------------------------------------------ generic reference check (the checker repeats this independently)
const need = (where, id) => { if (!reg.has(id)) err('dangling ref', where, '->', id); };
for (const m of MOTIFS) for (const r of m.related) need(m.id, r);
const needMotifs = (x) => { for (const m of x.motifs || []) if (!motifIds.has(m)) err('unknown motif', x.id, m); };
works.forEach((w) => { needMotifs(w); w.anchorTexts.forEach((t) => need(w.id, t)); w.passages.forEach(needMotifs); });
manuscripts.forEach((ms) => { needMotifs(ms); ms.chapters.forEach(needMotifs); });
annotations.forEach((a) => { needMotifs(a); a.links.forEach((l) => need(a.id, l)); });
memories.forEach((h) => { needMotifs(h); h.links.forEach((l) => need(h.id, l)); });
discoveries.forEach((d) => { needMotifs(d); need(d.id, d.agent); });
agents.forEach((a) => {
  a.memory.interpretations.forEach((x) => need(x.id, x.target));
  a.memory.hypotheses.forEach((x) => x.evidence.forEach((e) => need(x.id, e.ref)));
  a.memory.research.forEach((x) => x.sources.forEach((s) => s.ref && need(x.id, s.ref)));
});
summons.forEach((s) => {
  need(s.id, s.agent);
  s.residue.crossrefs.forEach((c) => { need(s.id, c.from); need(s.id, c.to); });
  (s.residue.memory || []).forEach((m) => need(s.id, m));
  if (s.residue.hypothesis) need(s.id, s.residue.hypothesis.id);
});

// ------------------------------------------------------------------ counts, and the figures Codex quotes about the corpus
const sum = (xs, f) => xs.reduce((n, x) => n + f(x), 0);
const allChapters = manuscripts.flatMap((ms) => ms.chapters);
const countBy = (xs, f) => xs.reduce((a, x) => { const k = f(x); a[k] = (a[k] || 0) + 1; return a; }, {});
const counts = {
  works: works.length,
  worksQuotable: works.filter((w) => w.quotable).length,
  authors: new Set(works.map((w) => w.author)).size,
  passages: sum(works, (w) => w.passages.length),
  texts: texts.length,
  textBlocks: sum(texts, (t) => t.blocks.length),
  textFootnotes: sum(texts, (t) => t.footnotes.length),
  textWords: sum(texts, (t) => t.words),
  manuscripts: manuscripts.length,
  chapters: allChapters.length,
  chaptersFullText: allChapters.filter((c) => c.text).length,
  chaptersWithOpening: allChapters.filter((c) => c.opening).length,
  manuscriptWords: sum(manuscripts, (ms) => ms.words),
  manuscriptWordsInCorpus: sum(allChapters, (c) => wc(c.text || c.opening || [])),
  characters: sum(manuscripts, (ms) => ms.characters.length),
  commits: sum(manuscripts, (ms) => ms.repo.commits),
  motifs: MOTIFS.length,
  annotations: annotations.length,
  annotationsByKind: countBy(annotations, (a) => a.kind),
  annotationsByText: Object.fromEntries(texts.map((t) => [t.id, annotations.filter((a) => a.textId === t.id).length])),
  memories: memories.length,
  memoriesByKind: countBy(memories, (h) => h.kind),
  memoryWords: sum(memories, (h) => h.words),
  agents: agents.length,
  agentMemory: Object.fromEntries(agents.map((a) => [a.id, {
    understanding: a.memory.understanding.length, interpretations: a.memory.interpretations.length,
    hypotheses: a.memory.hypotheses.length, research: a.memory.research.length,
  }])),
  hypotheses: sum(agents, (a) => a.memory.hypotheses.length),
  summons: summons.length,
  summonsByAgent: countBy(summons, (s) => s.agent),
  discoveries: discoveries.length,
  discoveriesByStatus: countBy(discoveries, (d) => d.status),
  discoveriesByKind: countBy(discoveries, (d) => d.kind),
  discoveriesByAgent: countBy(discoveries, (d) => d.agent),
};
const tokens = {
  commits: fmtInt(counts.commits), words: fmtInt(counts.manuscriptWords), chapters: counts.chapters,
  chaptersWithProse: allChapters.filter((c) => c.words > 0).length, memories: counts.memories,
  annotations: counts.annotations, works: counts.works, texts: counts.texts,
};
const fill = (o) => {
  if (typeof o === 'string') return o.replace(/\{\{(\w+)\}\}/g, (m, k) => { if (!(k in tokens)) err('unknown token', k); return tokens[k]; });
  if (Array.isArray(o)) return o.map(fill);
  if (o && typeof o === 'object') { for (const k of Object.keys(o)) o[k] = fill(o[k]); return o; }
  return o;
};
agents.forEach(fill);

M.counts = counts;
M.generated = M.today;

// ------------------------------------------------------------------ emit
const DATA = { meta: M, motifs: MOTIFS, works, texts, manuscripts, annotations, memories, agents, summons, discoveries };
if (/\{\{\w+\}\}/.test(JSON.stringify(DATA))) err('unfilled token left in data');

const line = (x) => JSON.stringify(x);
const arr = (xs) => '[\n' + xs.map((x) => '    ' + line(x)).join(',\n') + '\n  ]';
const body = [
  '  "meta": ' + JSON.stringify(M, null, 1).replace(/\n/g, '\n  '),
  '  "motifs": ' + arr(MOTIFS),
  '  "works": ' + arr(works),
  '  "texts": ' + arr(texts),
  '  "manuscripts": ' + arr(manuscripts),
  '  "annotations": ' + arr(annotations),
  '  "memories": ' + arr(memories),
  '  "agents": ' + arr(agents),
  '  "summons": ' + arr(summons),
  '  "discoveries": ' + arr(discoveries),
].join(',\n');

const header = `/*!
 * ALEXANDRIA — shared design corpus, v${M.version}. Generated file: edit design/shared/_build/parts/*.mjs and
 * run \`node design/shared/_build/build.mjs\`, not this.
 *
 * A classic script (not a module). In a browser it defines window.ALEXANDRIA; under Node it sets
 * globalThis.ALEXANDRIA and, where CommonJS is available, module.exports.
 *
 * LOAD ORDER
 *   Either   <script src="/design/shared/corpus.all.js"></script>          (corpus + graph, one request)
 *   or       <script src="/design/shared/corpus.js"></script>              (this file: all content + helpers)
 *            <script src="/design/shared/graph.js"></script>               (adds makeGraph / graphToTyped)
 *   corpus.js has no dependencies. graph.js must come after it. Never load corpus.all.js with either of the others.
 *
 * SHAPE (see design/shared/CORPUS.md for every field)
 *   ALEXANDRIA.meta          persona (${M.owner.name}), correspondents, provenance legend, counts, today = ${M.today}
 *   ALEXANDRIA.motifs        ${counts.motifs} recurring ideas                          m-…
 *   ALEXANDRIA.works         ${counts.works} books in the library, ${counts.passages} quoted passages       w-… / p-…-n
 *   ALEXANDRIA.texts         ${counts.texts} anchor texts in full, ${counts.textBlocks} blocks              t-… / t-…:n / t-…:fnN
 *   ALEXANDRIA.manuscripts   ${counts.manuscripts} books in progress, ${counts.chapters} chapters                ms-… / ms-…/NN / c-…
 *   ALEXANDRIA.annotations   ${counts.annotations} highlights, notes, questions, objections      a-NNN
 *   ALEXANDRIA.memories      ${counts.memories} dated entries of human memory, 2011–2026      h-YYYY-MM-DD
 *   ALEXANDRIA.agents        Claude Code, Codex, Antigravity, each with its own memory  cl-… / cx-… / ag-…
 *   ALEXANDRIA.summons       ${counts.summons} recorded summonings of an agent                  s-NN
 *   ALEXANDRIA.discoveries   ${counts.discoveries} connections surfaced by the agents               d-NN
 *   helpers                  get(id) entry(id) typeOf(id) label(id) textOf(id) provenanceOf(id) dateOf(id)
 *                            refsFrom(id) backlinks(id) annotationsOn(id) byMotif(id) timeline() locate(id, quote)
 *                            agent(id) formatDate(iso) wordCount(text)
 *
 * Quotations from books are from public-domain editions (Project Gutenberg); works in copyright carry
 * metadata and the owner's notes only. Everything else here is fiction written for this project.
 */
`;

const runtime = fs.readFileSync(path.join(HERE, 'runtime.js'), 'utf8');
const corpusJs = `${header}(function (root) {
  'use strict';
  var A = {
${body}
  };

${runtime}
  root.ALEXANDRIA = A;
  if (typeof module !== 'undefined' && module.exports) module.exports = A;
})(typeof window !== 'undefined' ? window : globalThis);
`;

// ------------------------------------------------------------------ report
for (const w of warnings) console.log('warn:', w);
if (errors.length) {
  for (const e of errors) console.log('ERROR:', e);
  console.log(`\n${errors.length} error(s); nothing written.`);
  process.exit(1);
}
fs.writeFileSync(path.join(OUT, 'corpus.js'), corpusJs);
const graphPath = path.join(OUT, 'graph.js');
if (fs.existsSync(graphPath)) {
  const banner = '/*! ALEXANDRIA — corpus.all.js = corpus.js + graph.js, concatenated by _build/build.mjs. Load this file alone. */\n';
  fs.writeFileSync(path.join(OUT, 'corpus.all.js'), banner + corpusJs + '\n' + fs.readFileSync(graphPath, 'utf8'));
} else {
  console.log('note: graph.js not found; corpus.all.js not written');
}
console.log(JSON.stringify(counts, null, 1));
console.log('tokens', JSON.stringify(tokens));
console.log('corpus.js', (Buffer.byteLength(corpusJs) / 1024).toFixed(1), 'KB');
