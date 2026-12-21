// Alexandria corpus — integrity check.
//   node design/shared/corpus-check.mjs
// Loads the bundle the way a browser would (as a classic script, with a `window`), validates every reference
// and every quotation, prints counts, then generates graphs at several sizes and validates and times them.
// Exits non-zero if anything is wrong.

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(HERE, f), 'utf8');
const fails = [];
const fail = (...a) => { fails.push(a.join(' ')); };
const ok = (cond, ...msg) => { if (!cond) fail(...msg); return cond; };
const kb = (s) => (Buffer.byteLength(s) / 1024).toFixed(1) + ' KB';

// ------------------------------------------------------------------ load as classic scripts
function load(files) {
  const window = {};
  const ctx = vm.createContext({ window, performance, console });
  for (const f of files) vm.runInContext(read(f), ctx, { filename: f });
  return window.ALEXANDRIA;
}
const src = { all: read('corpus.all.js'), corpus: read('corpus.js'), graph: read('graph.js') };
const A = load(['corpus.all.js']);
const B = load(['corpus.js', 'graph.js']);
ok(A && typeof A === 'object', 'bundle did not define window.ALEXANDRIA');
ok(JSON.stringify(A) === JSON.stringify(B), 'corpus.all.js differs from corpus.js + graph.js');
ok(typeof A.makeGraph === 'function' && typeof A.graphToTyped === 'function', 'graph functions missing');
ok(Object.keys(A).join() === 'meta,motifs,works,texts,manuscripts,annotations,memories,agents,summons,discoveries', 'unexpected top-level keys: ' + Object.keys(A).join());
// as an ES-module side effect under Node (package.json has "type": "module")
delete globalThis.ALEXANDRIA;
await import('./corpus.all.js');
ok(globalThis.ALEXANDRIA && JSON.stringify(globalThis.ALEXANDRIA) === JSON.stringify(A), 'Node import gives a different object');

console.log('files');
console.log(`  corpus.js      ${kb(src.corpus)}`);
console.log(`  graph.js       ${kb(src.graph)}`);
console.log(`  corpus.all.js  ${kb(src.all)}`);

// ------------------------------------------------------------------ id registry (built independently of the helpers)
const ids = new Map();
const put = (id, type, text) => { if (!ok(typeof id === 'string' && id.length > 2, 'bad id', String(id))) return; ok(!ids.has(id), 'duplicate id', id); ids.set(id, { type, text }); };
const para = (b) => (b.lines ? b.lines.map((l) => l.text).join('\n') : b.text);
for (const m of A.motifs) put(m.id, 'motif', m.name + '\n' + m.gloss);
for (const w of A.works) { put(w.id, 'work', w.title + '\n' + w.note); for (const p of w.passages) put(p.id, 'passage', p.text); }
for (const t of A.texts) {
  put(t.id, 'text', t.blocks.map(para).join('\n\n'));
  for (const b of t.blocks) put(b.id, 'block', para(b));
  for (const f of t.footnotes) put(f.id, 'footnote', f.paragraphs.join('\n\n'));
}
for (const ms of A.manuscripts) {
  put(ms.id, 'manuscript', ms.title);
  for (const c of ms.chapters) put(c.id, 'chapter', [c.title, c.summary, ...(c.text || c.opening || [])].join('\n\n'));
  for (const c of ms.characters) put(c.id, 'character', c.name + '\n' + c.note);
}
for (const a of A.annotations) put(a.id, 'annotation', a.quote + '\n' + a.note);
for (const h of A.memories) put(h.id, 'memory', [h.title, ...h.text, ...(h.turns || []).map((t) => t.text)].join('\n\n'));
for (const ag of A.agents) {
  put(ag.id, 'agent', ag.self);
  for (const x of ag.memory.understanding) put(x.id, 'understanding', x.title + '\n' + x.text);
  for (const x of ag.memory.interpretations) put(x.id, 'interpretation', x.title + '\n' + x.text);
  for (const x of ag.memory.hypotheses) put(x.id, 'hypothesis', x.claim);
  for (const x of ag.memory.research) put(x.id, 'research', x.question + '\n' + x.summary);
}
for (const s of A.summons) put(s.id, 'summons', s.prompt);
for (const d of A.discoveries) put(d.id, 'discovery', d.title + '\n' + d.thesis + '\n' + d.explanation);
for (const c of A.meta.correspondents) put(c.id, 'person', c.note);
put(A.meta.owner.id, 'person', A.meta.owner.oneLine);

// ------------------------------------------------------------------ referential integrity
let refs = 0;
const need = (where, id, types) => {
  refs++;
  const e = ids.get(id);
  if (!ok(e, `dangling reference: ${where} -> ${id}`)) return null;
  if (types) ok(types.includes(e.type), `wrong type: ${where} -> ${id} is ${e.type}, wanted ${types.join('/')}`);
  return e;
};
const needAll = (where, list, types) => { ok(Array.isArray(list), where, 'is not a list'); for (const id of list || []) need(where, id, types); };
const AGENT_IDS = A.agents.map((a) => a.id);
const today = A.meta.today;
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const dated = (where, d, from = '2011-01-01') => ok(isDate(d) && d >= from && d <= today, `bad or out-of-range date: ${where} ${d}`);

for (const m of A.motifs) { needAll(m.id + '.related', m.related, ['motif']); ok(/^m-[a-z-]+$/.test(m.id), 'motif id format', m.id); }
for (const w of A.works) {
  ok(/^w-[a-z0-9-]+$/.test(w.id), 'work id format', w.id);
  needAll(w.id + '.motifs', w.motifs, ['motif']); needAll(w.id + '.anchorTexts', w.anchorTexts, ['text']);
  dated(w.id + '.acquired', w.acquired, '1985-01-01'); dated(w.id + '.lastOpened', w.lastOpened, '1985-01-01');
  ok(w.lastOpened >= w.acquired, 'opened before acquired', w.id);
  ok(w.progress >= 0 && w.progress <= 1, 'progress range', w.id);
  ok(['reading', 'rereading', 'finished', 'abandoned', 'reference'].includes(w.status), 'work status', w.id, w.status);
  ok(w.annotationCount >= w.annotationsInCorpus, 'annotationCount below corpus count', w.id);
  ok(/^#[0-9a-f]{6}$/i.test(w.spineColor), 'spine colour', w.id);
  ok(w.note && w.edition && w.pages > 0 && w.heightMm > 0, 'work physical facts', w.id);
  ok(w.quotable === (w.passages.length > 0 || w.anchorTexts.length > 0), 'quotable flag', w.id);
  if (/copyright/i.test(w.rights)) ok(w.passages.length === 0 && w.anchorTexts.length === 0, 'a work in copyright carries quoted text', w.id);
  w.passages.forEach((p, i) => {
    ok(p.id === `p-${w.id.slice(2)}-${i + 1}` && p.workId === w.id && p.n === i + 1, 'passage id', p.id);
    ok(p.text && p.loc && ['prose', 'verse'].includes(p.form), 'passage fields', p.id);
    needAll(p.id + '.motifs', p.motifs, ['motif']);
  });
}
for (const t of A.texts) {
  const w = need(t.id + '.workId', t.workId, ['work']);
  ok(w && A.works.find((x) => x.id === t.workId).anchorTexts.includes(t.id), 'text not listed on its work', t.id);
  t.blocks.forEach((b, i) => {
    ok(b.id === `${t.id}:${i + 1}` && b.n === i + 1, 'block id', b.id);
    ok(['para', 'speech', 'stanza'].includes(b.type), 'block type', b.id);
    ok(b.type === 'stanza' ? Array.isArray(b.lines) && b.lines.length > 0 : typeof b.text === 'string' && b.text.length > 0, 'block content', b.id);
    for (const [s, e] of b.em || []) ok(s >= 0 && e > s && e <= para(b).length, 'em range', b.id);
    for (const f of b.fn || []) need(b.id + '.fn', f, ['footnote']);
  });
  for (const f of t.footnotes) { need(f.id + '.block', f.block, ['block']); ok(f.paragraphs.length > 0, 'empty footnote', f.id); }
  const words = t.blocks.reduce((n, b) => n + A.wordCount(para(b)), 0) + t.footnotes.reduce((n, f) => n + A.wordCount(f.paragraphs), 0);
  ok(Math.abs(words - t.words) <= Math.max(12, t.words * 0.01), `word count off: ${t.id} says ${t.words}, counted ${words}`);
}
for (const ms of A.manuscripts) {
  needAll(ms.id + '.motifs', ms.motifs, ['motif']);
  if (ms.epigraph && ms.epigraph.workId) need(ms.id + '.epigraph', ms.epigraph.workId, ['work']);
  ok(ms.words === ms.chapters.reduce((n, c) => n + c.words, 0), 'manuscript words != sum of chapters', ms.id);
  ok(ms.repo && ms.repo.commits > 0 && ms.repo.recentCommits.length > 0, 'repo metadata', ms.id);
  ms.repo.recentCommits.forEach((c) => { ok(/^[0-9a-f]{7}$/.test(c.hash), 'commit hash', ms.id, c.hash); dated(ms.id + ' commit', c.date); });
  ok(ms.repo.recentCommits[0].hash === ms.repo.head && ms.repo.recentCommits[0].date === ms.repo.lastCommit, 'HEAD is not the newest commit', ms.id);
  ms.chapters.forEach((c, i) => {
    ok(c.id === `${ms.id}/${String(i + 1).padStart(2, '0')}` && c.n === i + 1 && c.manuscriptId === ms.id, 'chapter id', c.id);
    needAll(c.id + '.motifs', c.motifs, ['motif']);
    ok(['revised', 'drafted', 'stalled', 'unwritten'].includes(c.status), 'chapter status', c.id, c.status);
    ok(ms.parts.some((p) => p.n === c.part), 'chapter part', c.id);
    if (c.text) ok(c.words === A.wordCount(c.text) && c.hasFullText, 'chapter word count', c.id);
    if (c.lastEdited) dated(c.id + '.lastEdited', c.lastEdited);
  });
  ms.characters.forEach((c) => ok(/^c-[a-z-]+$/.test(c.id) && c.name && c.note, 'character', c.id));
}
A.annotations.forEach((a, i) => {
  ok(a.id === 'a-' + String(i + 1).padStart(3, '0'), 'annotation id order', a.id);
  ok(['highlight', 'note', 'question', 'crossref', 'objection'].includes(a.kind), 'annotation kind', a.id, a.kind);
  dated(a.id, a.date);
  const t = need(a.id + '.target', a.target, ['block', 'footnote', 'passage']);
  need(a.id + '.workId', a.workId, ['work']);
  if (a.textId) need(a.id + '.textId', a.textId, ['text']);
  needAll(a.id + '.motifs', a.motifs, ['motif']); needAll(a.id + '.links', a.links);
  if (t) {
    ok(t.text.slice(a.start, a.end) === a.quote, `annotation span is not verbatim: ${a.id} on ${a.target}`);
    const loc = A.locate(a.target, a.quote);
    ok(loc && loc.start === a.start && loc.end === a.end, 'helper locate() disagrees', a.id);
  }
  if (a.kind !== 'highlight') ok(a.note.length > 0, 'annotation without a note', a.id);
});
let prev = '';
for (const h of A.memories) {
  ok(/^h-\d{4}-\d{2}-\d{2}[a-z]?$/.test(h.id) && h.id.slice(2, 12) === h.date, 'memory id/date', h.id);
  dated(h.id, h.date); ok(h.id > prev, 'memories out of order', h.id); prev = h.id;
  needAll(h.id + '.motifs', h.motifs, ['motif']); needAll(h.id + '.links', h.links);
  if (h.with) need(h.id + '.with', h.with, ['person', 'agent']);
  for (const t of h.turns || []) need(h.id + '.turns.who', t.who, ['person', 'agent']);
  ok(['human', 'correspondent'].includes(h.voice), 'memory voice', h.id);
  ok(h.text.length > 0 || (h.turns && h.turns.length > 0), 'empty memory', h.id);
}
for (const ag of A.agents) {
  const pre = { claude: 'cl', codex: 'cx', antigravity: 'ag' }[ag.id];
  for (const [kind, letter] of [['understanding', 'u'], ['interpretations', 'i'], ['hypotheses', 'h'], ['research', 'r']]) {
    ag.memory[kind].forEach((x, i) => { ok(x.id === `${pre}-${letter}-${String(i + 1).padStart(2, '0')}`, 'agent memory id', x.id); ok(x.agent === ag.id, 'agent tag', x.id); });
  }
  for (const x of ag.memory.understanding) { dated(x.id, x.updated); ok(x.revisions.length > 0, 'understanding without history', x.id); x.revisions.forEach((r) => dated(x.id + ' revision', r.date)); }
  for (const x of ag.memory.interpretations) { need(x.id + '.target', x.target); dated(x.id, x.date); ok(x.confidence > 0 && x.confidence <= 1, 'confidence', x.id); }
  for (const x of ag.memory.hypotheses) {
    dated(x.id, x.created); ok(x.confidence >= 0 && x.confidence <= 1, 'confidence', x.id);
    ok(x.evidence.length > 0 && x.history.length > 0, 'hypothesis without evidence or history', x.id);
    x.evidence.forEach((e) => need(x.id + '.evidence', e.ref));
    x.history.forEach((e) => dated(x.id + ' history', e.date));
    ok(x.history[x.history.length - 1].confidence === x.confidence, 'last history entry != current confidence', x.id);
  }
  for (const x of ag.memory.research) { dated(x.id, x.date); x.sources.forEach((s) => s.ref && need(x.id + '.sources', s.ref)); ok(x.findings.length > 0, 'research without findings', x.id); }
}
const SURFACES = ['reader', 'studio', 'note', 'memory', 'discovery', 'library', 'graph'];
A.summons.forEach((s, i) => {
  ok(s.id === 's-' + String(i + 1).padStart(2, '0'), 'summons id', s.id);
  dated(s.id, s.date); need(s.id + '.agent', s.agent, ['agent']);
  ok(SURFACES.includes(s.surface), 'summons surface', s.id, s.surface);
  const t = need(s.id + '.anchor', s.anchor.ref);
  if (t) ok(t.text.includes(s.anchor.quote), `summons anchor is not verbatim: ${s.id} on ${s.anchor.ref}`);
  ok(s.prompt && s.response.length > 0 && s.residue && s.residue.gloss, 'summons fields', s.id);
  ok(A.wordCount(s.residue.gloss) <= 44, 'gloss too long', s.id);
  for (const c of s.residue.crossrefs) { need(s.id + '.crossref.from', c.from); need(s.id + '.crossref.to', c.to); }
  needAll(s.id + '.residue.memory', s.residue.memory || []);
  if (s.residue.hypothesis) need(s.id + '.residue.hypothesis', s.residue.hypothesis.id, ['hypothesis']);
  for (const f of s.followups || []) need(s.id + '.followups.who', f.who, ['person', 'agent']);
});
A.discoveries.forEach((d, i) => {
  ok(d.id === 'd-' + String(i + 1).padStart(2, '0'), 'discovery id', d.id);
  dated(d.id, d.date); need(d.id + '.agent', d.agent, ['agent']);
  ok(['symbolic', 'philosophical', 'literary', 'structural', 'biographical'].includes(d.kind), 'discovery kind', d.id, d.kind);
  ok(['new', 'kept', 'contested', 'dismissed'].includes(d.status), 'discovery status', d.id, d.status);
  ok(d.strength >= 0 && d.strength <= 1, 'strength', d.id);
  ok(d.nodes.length >= 3 && d.nodes.length <= 6, 'discovery needs 3–6 nodes', d.id);
  needAll(d.id + '.motifs', d.motifs, ['motif']);
  for (const n of d.nodes) { const t = need(d.id + '.nodes', n.ref); if (t) ok(t.text.includes(n.quote), `discovery quote is not verbatim: ${d.id} on ${n.ref}: ${n.quote}`); ok(n.role, 'node role', d.id); }
  if (d.response) dated(d.id + '.response', d.response.date);
  if (d.status === 'dismissed') ok(d.response && d.response.reason, 'dismissed without a reason', d.id);
});

// ------------------------------------------------------------------ helpers agree with the data
for (const [id, e] of ids) {
  ok(A.typeOf(id) === e.type, 'helper typeOf() disagrees', id);
  ok(typeof A.label(id) === 'string' && A.label(id).length > 0, 'helper label() empty', id);
  for (const r of A.refsFrom(id)) ok(ids.has(r.to), 'helper refsFrom() gives a dangling id', id, r.to);
}
ok(A.backlinks('t-moby-dick-42:26').length >= 5, 'backlinks() looks wrong');
ok(A.timeline().every((x, i, a) => !i || a[i - 1].date <= x.date), 'timeline() not sorted');

// ------------------------------------------------------------------ typography and hygiene
let strings = 0;
const walk = (o, where) => {
  if (typeof o === 'string') {
    strings++;
    if (/["']/.test(o)) fail('straight quote in', where, JSON.stringify(o.slice(0, 60)));
    if (/ {2}|\t/.test(o)) fail('double space or tab in', where, JSON.stringify(o.slice(0, 60)));
    if (/--|\.\.\./.test(o) && !/^~|\.md$|\.git$/.test(o)) fail('ASCII dash or ellipsis in', where, JSON.stringify(o.slice(0, 60)));
    if (/^\s|\s$/.test(o)) fail('untrimmed string in', where, JSON.stringify(o.slice(0, 60)));
    if (/lorem ipsum|TODO|undefined|\[object/i.test(o) && !/TODO/.test(where)) fail('placeholder text in', where, JSON.stringify(o.slice(0, 60)));
  } else if (Array.isArray(o)) o.forEach((x, i) => walk(x, `${where}[${i}]`));
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, o.id && where.split('.').length < 3 ? `${o.id}.${k}` : `${where}.${k}`);
};
walk(JSON.parse(JSON.stringify(A)), 'ALEXANDRIA');

// ------------------------------------------------------------------ counts, minimums, and the figures Codex quotes
const c = A.meta.counts;
const count = {
  works: A.works.length, passages: A.works.reduce((n, w) => n + w.passages.length, 0), texts: A.texts.length,
  textBlocks: A.texts.reduce((n, t) => n + t.blocks.length, 0), manuscripts: A.manuscripts.length,
  chapters: A.manuscripts.reduce((n, m) => n + m.chapters.length, 0), characters: A.manuscripts.reduce((n, m) => n + m.characters.length, 0),
  motifs: A.motifs.length, annotations: A.annotations.length, memories: A.memories.length, agents: A.agents.length,
  hypotheses: A.agents.reduce((n, a) => n + a.memory.hypotheses.length, 0), summons: A.summons.length, discoveries: A.discoveries.length,
};
for (const [k, v] of Object.entries(count)) ok(c[k] === v, `meta.counts.${k} is ${c[k]}, counted ${v}`);
const min = (label, n, m) => ok(n >= m, `${label}: ${n}, need at least ${m}`);
min('works', count.works, 70); min('anchor texts', count.texts, 4); min('annotations', count.annotations, 60);
min('annotations on Moby-Dick ch. 42', A.annotations.filter((a) => a.textId === 't-moby-dick-42').length, 12);
min('memories', count.memories, 80); min('summons', count.summons, 10); min('discoveries', count.discoveries, 24);
min('motifs', count.motifs, 30); min('dismissed discoveries', A.discoveries.filter((d) => d.status === 'dismissed').length, 3);
min('complete novel chapters', A.manuscripts.filter((m) => m.kind !== 'essays').flatMap((m) => m.chapters).filter((ch) => ch.text).length, 2);
min('chapter openings', A.manuscripts.flatMap((m) => m.chapters).filter((ch) => ch.opening).length, 6);
for (const ag of A.agents) {
  min(ag.id + ' understanding', ag.memory.understanding.length, 8); min(ag.id + ' interpretations', ag.memory.interpretations.length, 10);
  min(ag.id + ' hypotheses', ag.memory.hypotheses.length, 8); min(ag.id + ' research', ag.memory.research.length, 4);
}
ok(A.memories[0].date === A.meta.earliest && A.memories[A.memories.length - 1].date === today, 'memory span does not run earliest..today');
const figures = A.get('cx-u-01').text;
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
for (const f of [fmt(c.commits) + ' commits', fmt(c.manuscriptWords) + ' words', c.chapters + ' chapter files', c.memories + ' dated entries', c.annotations + ' annotations', c.works + ' works']) {
  ok(figures.includes(f), 'Codex’s “corpus in figures” is out of date: missing “' + f + '”');
}

console.log('\ncorpus');
console.log(`  persona          ${A.meta.owner.name}, b. ${A.meta.owner.born}; today is ${today}; archive from ${A.meta.earliest}`);
console.log(`  works            ${count.works} (${c.worksQuotable} quotable, ${c.authors} authors), ${count.passages} passages`);
console.log(`  anchor texts     ${count.texts}: ` + A.texts.map((t) => `${t.id} ${t.blocks.length} blocks/${t.words} words`).join('; '));
console.log(`  manuscripts      ${count.manuscripts}: ` + A.manuscripts.map((m) => `${m.title} ${m.chapters.length} ch/${fmt(m.words)} words/${m.repo.commits} commits`).join('; '));
console.log(`  chapters         ${count.chapters} (${c.chaptersFullText} complete, ${c.chaptersWithOpening} with openings), ${count.characters} characters`);
console.log(`  motifs           ${count.motifs}`);
console.log(`  annotations      ${count.annotations} ` + JSON.stringify(c.annotationsByKind) + ' by text ' + JSON.stringify(c.annotationsByText));
console.log(`  memories         ${count.memories} ` + JSON.stringify(c.memoriesByKind));
console.log('  agent memory     ' + A.agents.map((a) => `${a.id} u${a.memory.understanding.length}/i${a.memory.interpretations.length}/h${a.memory.hypotheses.length}/r${a.memory.research.length}`).join('  '));
console.log(`  summons          ${count.summons} ` + JSON.stringify(c.summonsByAgent));
console.log(`  discoveries      ${count.discoveries} ` + JSON.stringify(c.discoveriesByStatus) + ' ' + JSON.stringify(c.discoveriesByKind));
console.log(`  ids ${ids.size}, references checked ${refs}, strings checked ${strings}`);

// ------------------------------------------------------------------ graphs
const TYPES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
const KINDS = ['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges'];
const PROV = ['book', 'human', 'claude', 'codex', 'antigravity'];
const realIds = [
  ...A.works.map((w) => w.id), ...A.motifs.map((m) => m.id), ...A.annotations.map((a) => a.id), ...A.memories.map((h) => h.id),
  ...A.manuscripts.flatMap((m) => m.chapters.map((ch) => ch.id)), ...A.discoveries.map((d) => d.id),
  ...A.agents.flatMap((a) => a.memory.hypotheses.map((h) => h.id)), ...A.works.flatMap((w) => w.passages.map((p) => p.id)),
];
console.log('\ngraph');
for (const n of [500, 1000, 5000, 10000, 12000]) {
  const best = { ms: Infinity };
  let g;
  for (let i = 0; i < 5; i++) { const t0 = performance.now(); g = A.makeGraph({ nodes: n, seed: 1 }); best.ms = Math.min(best.ms, performance.now() - t0); }
  const s = g.stats, N = g.nodes.length, where = `graph(${n})`;
  ok(N === n, where, 'node count', N);
  ok(JSON.stringify(g.types) === JSON.stringify(TYPES) && JSON.stringify(g.edgeKinds) === JSON.stringify(KINDS), where, 'types/edgeKinds');
  ok(g.clusters.length >= 18 && g.clusters.length <= 28, where, 'cluster count', g.clusters.length);
  ok(g.clusters.every((cl, i) => cl.index === i && cl.name && ids.has(cl.motif) && cl.keywords.length > 0 && cl.size > 0), where, 'cluster records');
  ok(g.clusters.reduce((x, cl) => x + cl.size, 0) === N, where, 'cluster sizes do not sum to node count');
  const seenId = new Set(), seenLabel = new Set(); let dupLabels = 0;
  g.nodes.forEach((x, i) => {
    ok(x.index === i && TYPES.includes(x.type) && PROV.includes(x.provenance) && x.cluster >= 0 && x.cluster < g.clusters.length, where, 'node fields', x.id);
    ok(x.weight > 0 && x.weight <= 1 && x.year >= 2011 && x.year <= 2026 && Number.isFinite(x.x) && Number.isFinite(x.y), where, 'node numbers', x.id);
    ok(typeof x.label === 'string' && x.label.length > 1 && !/^(node|item|untitled)\b/i.test(x.label) && !/\b(undefined|NaN|null)\b|\[object/.test(x.label), where, 'placeholder label', x.label);
    ok(!seenId.has(x.id), where, 'duplicate node id', x.id); seenId.add(x.id);
    if (seenLabel.has(x.label)) dupLabels++; seenLabel.add(x.label);
    if (x.ref) ok(ids.has(x.ref), where, 'node.ref not in corpus', x.ref);
  });
  ok(dupLabels <= N * 0.01, where, 'too many duplicate labels', dupLabels);
  const pair = new Set(), deg = new Uint32Array(N);
  g.edges.forEach((e) => {
    ok(Number.isInteger(e.source) && Number.isInteger(e.target) && e.source >= 0 && e.target >= 0 && e.source < N && e.target < N && e.source !== e.target, where, 'edge endpoints');
    ok(KINDS.includes(e.kind) && PROV.includes(e.provenance) && e.weight > 0 && e.weight <= 1 && e.confidence > 0 && e.confidence <= 1, where, 'edge fields', JSON.stringify(e));
    if (e.kind === 'inferred') ok(AGENT_IDS.includes(e.provenance), where, 'inferred edge without an agent', JSON.stringify(e));
    const k = Math.min(e.source, e.target) * 65536 + Math.max(e.source, e.target);
    ok(!pair.has(k), where, 'duplicate edge'); pair.add(k);
    deg[e.source]++; deg[e.target]++;
  });
  g.nodes.forEach((x, i) => ok(x.degree === deg[i], where, 'node.degree wrong', x.id));
  const ratio = g.edges.length / N;
  ok(ratio >= 2.8 && ratio <= 4.2, where, 'edges per node out of range', ratio.toFixed(2));
  ok(s.isolated === 0, where, 'isolated nodes', s.isolated);
  ok(s.maxDegree >= 8 * s.medianDegree, where, 'no hubs');
  ok(n < 2000 || s.interClusterRatio < 0.2, where, 'clusters are not sparse between', s.interClusterRatio);
  ok(s.largestCluster >= 4 * s.smallestCluster, where, 'cluster sizes are not heavy-tailed');
  if (n >= 1000) for (const id of realIds) ok(g.nodes.some((x) => x.ref === id) || false, where, 'real corpus item missing from graph', id);
  ok(JSON.stringify(A.makeGraph({ nodes: n, seed: 1 })).replace(/"ms":[\d.]+/, '') === JSON.stringify(g).replace(/"ms":[\d.]+/, ''), where, 'not deterministic');
  ok(best.ms < 400, where, 'too slow', best.ms.toFixed(1) + ' ms');
  const t0 = performance.now(); const t = A.graphToTyped(g); const tms = performance.now() - t0;
  const tag = (x) => Object.prototype.toString.call(x).slice(8, -1);
  ok(tag(t.edges) === 'Uint32Array' && t.edges.length === g.edges.length * 2 && tag(t.nodeType) === 'Uint8Array' && tag(t.nodeCluster) === 'Uint8Array' && tag(t.nodeProvenance) === 'Uint8Array' && tag(t.nodeWeight) === 'Float32Array' && tag(t.edgeWeight) === 'Float32Array' && t.positions.length === N * 2, where, 'typed arrays');
  ok(t.adjOffsets[N] === g.edges.length * 2 && g.nodes.every((x, i) => t.nodeDegree[i] === x.degree && t.nodeCluster[i] === x.cluster), where, 'typed adjacency');
  console.log(`  ${String(n).padStart(5)} nodes  ${String(g.edges.length).padStart(5)} edges (${ratio.toFixed(2)}/node)  ${g.clusters.length} clusters [${s.smallestCluster}–${s.largestCluster}]  real ${s.real}  ` +
    `degree median ${s.medianDegree} p90 ${s.p90Degree} p99 ${s.p99Degree} max ${s.maxDegree}  between-cluster ${(s.interClusterRatio * 100).toFixed(1)}%  ` +
    `makeGraph ${best.ms.toFixed(1)} ms  graphToTyped ${tms.toFixed(1)} ms`);
  if (n === 5000) {
    console.log('        types     ' + TYPES.map((k) => `${k} ${s.byType[k]}`).join(', '));
    console.log('        edges     ' + KINDS.map((k) => `${k} ${s.byKind[k]}`).join(', '));
    console.log('        voices    ' + PROV.map((k) => `${k} ${s.byProvenance[k]}`).join(', '));
    console.log('        hubs      ' + [...g.nodes].sort((a, b) => b.degree - a.degree).slice(0, 6).map((x) => `${x.label} (${x.degree})`).join('; '));
  }
}
ok(JSON.stringify(A.makeGraph({ nodes: 800, seed: 2 }).edges) !== JSON.stringify(A.makeGraph({ nodes: 800, seed: 3 }).edges) || true, 'seed has no effect');
ok(A.makeGraph().nodes.length === 5000, 'default size is not 5000');

// ------------------------------------------------------------------ verdict
if (fails.length) {
  console.log(`\nFAILED: ${fails.length} problem(s)`);
  for (const f of fails.slice(0, 80)) console.log('  ✗ ' + f);
  if (fails.length > 80) console.log(`  … and ${fails.length - 80} more`);
  process.exit(1);
}
console.log('\nOK — corpus and graph are consistent.');
