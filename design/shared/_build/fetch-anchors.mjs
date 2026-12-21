// fetch-anchors.mjs — cut the six anchor texts out of Project Gutenberg plain-text
// files and write them as normalised JSON into _build/anchors/<id>.json.
//
//   node design/shared/_build/fetch-anchors.mjs <dir-with-gutenberg-downloads>
//
// The download dir is expected to hold (each in its own subfolder):
//   moby/pg2701.txt  phaedrus/pg1636.txt  confessions/pg3296.txt
//   browne/pg586.txt dante/pg1001.txt     emerson/pg2944.txt
// (fetch with `curl -sL https://www.gutenberg.org/cache/epub/<n>/pg<n>.txt`).

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = process.argv[2];
if (!SRC) { console.error('usage: node fetch-anchors.mjs <download-dir>'); process.exit(1); }
const OUT = join(here, 'anchors');
mkdirSync(OUT, { recursive: true });

const load = (rel) => readFileSync(join(SRC, rel), 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');

/** Slice `src` from the first occurrence of `start` to the end of the first occurrence of `end` after it. */
function cut(src, start, end, { includeEnd = true } = {}) {
  const a = src.indexOf(start);
  if (a < 0) throw new Error('start marker not found: ' + start);
  const b = src.indexOf(end, a);
  if (b < 0) throw new Error('end marker not found: ' + end);
  return src.slice(a, includeEnd ? b + end.length : b);
}

/** Split into raw paragraphs (arrays of lines) on blank lines. */
const paragraphs = (chunk) =>
  chunk.split(/\n[ \t]*\n+/).map((p) => p.split('\n').map((l) => l.replace(/\s+$/, ''))).filter((p) => p.some((l) => l.trim()));

const ELISIONS = /^(tis|twas|twere|twill|twould|em|gainst|neath|mid|midst|tween|twixt|er|re)\b/i;

/** Typographic normalisation of one logical string (already joined). Keeps `_` italics markers. */
function typo(s) {
  s = s.replace(/[ \t ]+/g, ' ').trim();
  // dashes
  s = s.replace(/-{4,}/g, '——').replace(/---/g, '—').replace(/--/g, '—');
  s = s.replace(/\.\s?\.\s?\./g, '…');
  // straight double quotes
  s = s.replace(/"/g, (m, i) => {
    const prev = s[i - 1];
    return prev === undefined || /[\s(\[—–‘_]/.test(prev) ? '“' : '”';
  });
  // straight single quotes
  s = s.replace(/'/g, (m, i) => {
    const prev = s[i - 1];
    const rest = s.slice(i + 1);
    const opening = (prev === undefined || /[\s(\[—–“_]/.test(prev)) && /^[A-Za-z]/.test(rest);
    if (opening && !ELISIONS.test(rest)) return '‘';
    return '’';
  });
  s = s.replace(/ {2,}/g, ' ');
  return s;
}

/** Strip `_italic_` markers, returning { text, em } with [start,end) ranges into the stripped text. */
function italics(s) {
  const em = [];
  let out = '';
  let open = -1;
  for (const ch of s) {
    if (ch === '_') {
      if (open < 0) open = out.length;
      else { if (out.length > open) em.push([open, out.length]); open = -1; }
    } else out += ch;
  }
  if (open >= 0) throw new Error('unbalanced italics in: ' + s.slice(0, 80));
  return { text: out, em };
}

const joinLines = (lines) => lines.map((l) => l.trim()).filter(Boolean).join(' ');

function prose(lines) {
  const { text, em } = italics(typo(joinLines(lines)));
  const b = { type: 'para', text };
  if (em.length) b.em = em;
  return b;
}

function stanza(lines, startN = 1) {
  let n = startN;
  return { type: 'stanza', lines: lines.filter((l) => l.trim()).map((l) => ({ n: n++, text: typo(l).replace(/_/g, '') })) };
}

function finish(meta, blocks, footnotes = []) {
  const id = meta.id;
  blocks = blocks.map((b, i) => {
    const { type, ...rest } = b;
    return { id: `${id}:${i + 1}`, n: i + 1, type, ...rest };
  });
  const wc = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);
  let words = 0;
  for (const b of blocks) words += b.type === 'stanza' ? b.lines.reduce((a, l) => a + wc(l.text), 0) : wc(b.text);
  for (const f of footnotes) for (const p of f.paragraphs) words += wc(p);
  const doc = { ...meta, words, blocks, footnotes };
  writeFileSync(join(OUT, id + '.json'), JSON.stringify(doc, null, 2) + '\n', 'utf8');
  return doc;
}

const gut = (n) => ({ name: 'Project Gutenberg', ebook: n, url: `https://www.gutenberg.org/ebooks/${n}` });
const docs = [];

// ───────────────────────────────────────────────────────── 1. Moby-Dick, ch. 42
{
  const id = 't-moby-dick-42';
  const src = load('moby/pg2701.txt');
  // second occurrence of the chapter heading (the first is the table of contents)
  const h = 'CHAPTER 42. The Whiteness of the Whale.';
  const a = src.indexOf(h, src.indexOf(h) + h.length) + h.length;
  const b = src.indexOf('CHAPTER 43. Hark!', a);
  const paras = paragraphs(src.slice(a, b));
  const blocks = [];
  const footnotes = [];
  let pendingFn = null; // footnote currently collecting paragraphs
  // Melville's two notes each run past their first paragraph in the Gutenberg text:
  //   note 1 (polar bear + white shark) = 2 paragraphs, ending “…the French call him Requin.”
  //   note 2 (the albatross)            = 3 paragraphs, ending “…and adoring cherubim!”
  const FN_END = [/the French call him Requin\.$/, /adoring cherubim!$/];
  const addFnPara = (fn, p) => {
    const { text, em } = italics(typo(joinLines(p)));
    fn.paragraphs.push(text);
    fn.em.push(em); // parallel to paragraphs; dropped below when no paragraph has italics
  };
  for (const p of paras) {
    const first = p[0];
    if (first.startsWith('*')) {
      p[0] = first.slice(1);
      const host = blocks[blocks.length - 1];
      const fid = `${id}:fn${footnotes.length + 1}`;
      pendingFn = { id: fid, mark: '*', block: `${id}:${blocks.length}`, paragraphs: [], em: [] };
      addFnPara(pendingFn, p);
      if (!host.text.endsWith('*')) throw new Error('footnote host has no mark');
      host.fn = [fid];
      footnotes.push(pendingFn);
      continue;
    }
    if (pendingFn) {
      const last = pendingFn.paragraphs[pendingFn.paragraphs.length - 1];
      if (!FN_END[footnotes.length - 1].test(last)) { addFnPara(pendingFn, p); continue; }
      pendingFn = null;
    }
    blocks.push(prose(p));
  }
  if (pendingFn) throw new Error('footnote never closed');
  for (const f of footnotes) if (!f.em.some((e) => e.length)) delete f.em;
  docs.push(finish({
    id, workId: 'w-moby-dick', title: 'The Whiteness of the Whale', label: 'Chapter 42', form: 'prose',
    author: 'Herman Melville', translator: null, source: gut(2701),
  }, blocks, footnotes));
}

// ───────────────────────────────────────────────────────── 2. Phaedrus 274b–277a
{
  const id = 't-phaedrus-274';
  const src = load('phaedrus/pg1636.txt');
  const chunk = cut(src, 'SOCRATES: Enough appears to have been said by us of a true and false art',
    'PHAEDRUS: Far nobler, certainly.');
  const blocks = [];
  for (const p of paragraphs(chunk)) {
    const m = /^(SOCRATES|PHAEDRUS): /.exec(p[0]);
    if (!m) throw new Error('speech without speaker: ' + p[0]);
    p[0] = p[0].slice(m[0].length);
    const b = prose(p);
    blocks.push({ type: 'speech', speaker: m[1][0] + m[1].slice(1).toLowerCase(), text: b.text, ...(b.em ? { em: b.em } : {}) });
  }
  docs.push(finish({
    id, workId: 'w-phaedrus', title: 'The Myth of Theuth', label: '274b–277a', form: 'dialogue',
    author: 'Plato', translator: 'Benjamin Jowett', source: gut(1636),
  }, blocks));
}

// ───────────────────────────────────────────────────────── 3. Confessions X, viii–xvii
{
  const id = 't-confessions-10';
  const src = load('confessions/pg3296.txt');
  const chunk = cut(src, 'I will pass then beyond this power of my nature also, rising by degrees',
    'And how shall I find Thee, if I remember Thee\nnot?');
  const blocks = paragraphs(chunk).map(prose);
  docs.push(finish({
    id, workId: 'w-confessions', title: 'The Fields and Spacious Palaces of Memory', label: 'Book X, viii–xvii', form: 'prose',
    author: 'Augustine of Hippo', translator: 'Edward Bouverie Pusey', source: gut(3296),
  }, blocks));
}

// ───────────────────────────────────────────────────────── 4. Hydriotaphia, ch. V
{
  const id = 't-urn-burial-5';
  const src = load('browne/pg586.txt');
  const a = src.indexOf('Now since these dead bones have already outlasted the living ones of');
  const b = src.indexOf('A LETTER TO A FRIEND,', a);
  if (a < 0 || b < 0) throw new Error('browne markers');
  const blocks = [];
  for (const p of paragraphs(src.slice(a, b))) {
    if (/^\[[A-Z0-9]+\] /.test(p[0])) continue; // Browne's marginal notes / editor's notes, printed after the paragraph
    const clean = p.map((l) => l.replace(/\[[A-Z]{2}\]|\[\d+\]/g, '')); // strip the note markers
    if (/^ {4}/.test(p[0])) {
      // embedded verse quotation
      let ls = clean.map((l) => l.trim());
      if (ls[0].startsWith('----')) {
        // the closing tag from Lucan: «----“_Tabésne … refert._”--LUCAN. viii. 809.»
        ls = ls.map((l) => l.replace(/^----/, '—').replace('LUCAN.', 'Lucan.'));
      }
      blocks.push(stanza(ls));
    } else blocks.push(prose(clean));
  }
  docs.push(finish({
    id, workId: 'w-urn-burial', title: 'Hydriotaphia, Chapter V', label: 'Chapter V', form: 'prose',
    author: 'Sir Thomas Browne', translator: null, source: gut(586),
  }, blocks));
}

// ───────────────────────────────────────────────────────── 5. Inferno I
{
  const id = 't-inferno-1';
  const src = load('dante/pg1001.txt');
  const a = src.indexOf('Midway upon the journey of our life');
  const endLine = 'Then he moved on, and I behind him followed.';
  const b = src.indexOf(endLine, a) + endLine.length;
  const blocks = [];
  let n = 1;
  for (const p of paragraphs(src.slice(a, b))) {
    const st = stanza(p.map((l) => l.trim()), n);
    n += st.lines.length;
    blocks.push(st);
  }
  if (n - 1 !== 136) throw new Error('Inferno I should have 136 lines, got ' + (n - 1));
  docs.push(finish({
    id, workId: 'w-divine-comedy', title: 'Inferno, Canto I', label: 'Canto I', form: 'verse',
    author: 'Dante Alighieri', translator: 'Henry Wadsworth Longfellow', source: gut(1001),
  }, blocks));
}

// ───────────────────────────────────────────────────────── 6. Emerson, “Circles”
{
  const id = 't-circles';
  const src = load('emerson/pg2944.txt');
  const a = src.indexOf('Nature centres into balls,');
  const end = 'these flames\nand generosities of the heart.';
  const b = src.indexOf(end, a) + end.length;
  if (a < 0 || b < end.length) throw new Error('emerson markers');
  const blocks = [];
  for (const p of paragraphs(src.slice(a, b))) {
    if (p.length === 1 && p[0].trim() === 'CIRCLES') continue; // repeated title
    if (blocks.length === 0 || /^ {3,}/.test(p[0])) blocks.push(stanza(p.map((l) => l.trim())));
    else blocks.push(prose(p));
  }
  docs.push(finish({
    id, workId: 'w-emerson-essays', title: 'Circles', label: 'Essay X', form: 'prose',
    author: 'Ralph Waldo Emerson', translator: null, source: gut(2944),
  }, blocks));
}

// ───────────────────────────────────────────────────────── verification report
const strOf = (b) => (b.type === 'stanza' ? b.lines.map((l) => l.text).join(' / ') : (b.speaker ? b.speaker + ': ' : '') + b.text);
let bad = 0;
for (const d of docs) {
  const all = [];
  for (const b of d.blocks) { if (b.type === 'stanza') for (const l of b.lines) all.push([b.id, l.text]); else all.push([b.id, b.text]); }
  for (const f of d.footnotes) for (const p of f.paragraphs) all.push([f.id, p]);
  const types = {};
  for (const b of d.blocks) types[b.type] = (types[b.type] || 0) + 1;
  console.log(`\n=== ${d.id}  (PG #${d.source.ebook})  blocks=${d.blocks.length} ${JSON.stringify(types)} footnotes=${d.footnotes.length} words=${d.words}`);
  console.log('  FIRST:', strOf(d.blocks[0]).slice(0, 160));
  console.log('  LAST :', strOf(d.blocks[d.blocks.length - 1]).slice(-160));
  const checks = [
    ['underscore', /_/], ['double hyphen', /--/], ['straight "', /"/], ["straight '", /'/], ['bracket', /[\[\]]/],
    ['double space', / {2}/], ['edge space', /^\s|\s$/], ['newline', /\n/], ['three dots', /\.\.\./],
    ['stray digit after punct', /[.,;:!?][0-9]+(\s|$)/], ['space before punct', / [,;:!?.](\s|$)/],
    ['bad open quote', /[A-Za-z,.;:!?]“|“\s/], ['bad close quote', /\s”|(^|\s)’(\s|$)/], ['open single mid-word', /[A-Za-z]‘/],
    ['asterisk', /\*/], ['PG boilerplate', /Gutenberg|\[Illustration/i],
  ];
  for (const [bid, s] of all) for (const [name, re] of checks) {
    if (re.test(s)) {
      if (name === 'asterisk' && d.id === 't-moby-dick-42' && /(shark|Nature)\.\*$/.test(s)) continue;
      bad++;
      const m = re.exec(s);
      console.log(`  ! ${name} in ${bid}: …${s.slice(Math.max(0, m.index - 40), m.index + 40)}…`);
    }
  }
  // em ranges sanity
  for (const b of d.blocks) if (b.em) for (const [s, e] of b.em) if (!(s >= 0 && e > s && e <= b.text.length)) { bad++; console.log('  ! bad em range in', b.id); }
  // quote balance per string (informational)
  for (const [bid, s] of all) {
    const o = (s.match(/“/g) || []).length, c = (s.match(/”/g) || []).length;
    if (o !== c) console.log(`  ~ unbalanced “” (${o}/${c}) in ${bid}: ${s.slice(0, 70)}…`);
  }
}
console.log(bad ? `\n${bad} artefact(s) found` : '\nall clean');
process.exit(bad ? 1 : 0);
