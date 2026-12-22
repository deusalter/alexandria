#!/usr/bin/env node
/**
 * Prove Alexandria's CSL 1.0.2 engine against:
 *   1. The public CSL processor test suite (citation-style-language/test-suite)
 *   2. Twenty widely used official styles from citation-style-language/styles
 *
 * External test fixtures and official style XML files are fetched into the OS
 * temp directory only (never committed to this repository or bundled in the app).
 *
 * Usage:
 *   node app/scripts/prove-csl.mjs [--suite] [--styles] [--verbose] [--category <prefix>]
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCslProcessor } from '../server/scholar/csl-engine.mjs';

const CACHE_ROOT = path.join(os.tmpdir(), 'alexandria-csl-proof');
const SUITE_DIR = path.join(CACHE_ROOT, 'test-suite');
const STYLES_DIR = path.join(CACHE_ROOT, 'styles');

const TOP_20_STYLES = [
  'apa',
  'modern-language-association',
  'chicago-notes-bibliography',
  'chicago-notes-bibliography-17th-edition',
  'chicago-author-date',
  'oscola',
  'harvard-cite-them-right',
  'elsevier-harvard',
  'american-sociological-association',
  'american-political-science-association',
  'american-anthropological-association',
  'ieee',
  'association-for-computing-machinery',
  'nature',
  'science',
  'cell',
  'american-medical-association',
  'elsevier-vancouver',
  'american-chemical-society',
  'springer-basic-author-date',
];

const ORDINARY_CORPUS = [
  {
    id: 'book-one',
    type: 'book',
    title: 'Memory and the Written Word',
    author: [{ family: 'Havelock', given: 'Eric A.' }],
    publisher: 'Harvard University Press',
    'publisher-place': 'Cambridge, MA',
    issued: { 'date-parts': [[1963]] },
  },
  {
    id: 'etal-article',
    type: 'article-journal',
    title: 'Collaborative indexing in historical archives',
    author: [
      { family: 'Alvarez', given: 'Maria' },
      { family: 'Bauer', given: 'Lukas' },
      { family: 'Chen', given: 'Wei' },
      { family: 'Diallo', given: 'Aminata' },
      { family: 'Evans', given: 'Gareth' },
    ],
    'container-title': 'Journal of Archival Studies',
    volume: '42',
    issue: '3',
    page: '115-142',
    DOI: '10.1000/jas.2021.42.3',
    issued: { 'date-parts': [[2021]] },
  },
  {
    id: 'same-author-a',
    type: 'book',
    title: 'Reading in Silence',
    author: [{ family: 'Manguel', given: 'Alberto' }],
    publisher: 'Yale University Press',
    'publisher-place': 'New Haven',
    issued: { 'date-parts': [[2020]] },
  },
  {
    id: 'same-author-b',
    type: 'book',
    title: 'Libraries of the Night',
    author: [{ family: 'Manguel', given: 'Alberto' }],
    publisher: 'Yale University Press',
    'publisher-place': 'New Haven',
    issued: { 'date-parts': [[2020]] },
  },
  {
    id: 'translated-book',
    type: 'book',
    title: 'Phaedrus',
    author: [{ family: 'Plato' }],
    translator: [{ family: 'Nehamas', given: 'Alexander' }, { family: 'Woodruff', given: 'Paul' }],
    publisher: 'Hackett',
    'publisher-place': 'Indianapolis',
    issued: { 'date-parts': [[1995]] },
    'original-date': { 'date-parts': [[-370]] },
  },
  {
    id: 'edited-chapter',
    type: 'chapter',
    title: 'The materiality of the codex',
    author: [{ family: 'Chartier', given: 'Roger' }],
    editor: [{ family: 'Cavallo', given: 'Guglielmo' }, { family: 'Chartier', given: 'Roger' }],
    'container-title': 'A History of Reading in the West',
    publisher: 'University of Massachusetts Press',
    'publisher-place': 'Amherst',
    page: '269-283',
    issued: { 'date-parts': [[1999]] },
  },
  {
    id: 'webpage-unsigned',
    type: 'webpage',
    title: 'Principles of Digital Preservation',
    'container-title': 'Library of Congress',
    URL: 'https://www.loc.gov/preservation/digital/',
    accessed: { 'date-parts': [[2024, 5, 12]] },
    issued: { 'date-parts': [[2023]] },
  },
  {
    id: 'no-date-book',
    type: 'book',
    title: 'Sailing Directions for the North Sea',
    author: [{ family: 'Admiralty Hydrographic Office', literal: 'Admiralty Hydrographic Office' }],
    publisher: 'HMSO',
    'publisher-place': 'London',
  },
  {
    id: 'same-team-a',
    type: 'article-journal',
    title: 'Zeta indexing in historical archives',
    author: [
      { family: 'Alvarez', given: 'Maria' },
      { family: 'Bauer', given: 'Lukas' },
      { family: 'Chen', given: 'Wei' },
      { family: 'Diallo', given: 'Aminata' },
      { family: 'Evans', given: 'Gareth' },
      { family: 'Fox', given: 'Hannah' },
    ],
    'container-title': 'Journal of Archival Studies',
    volume: '41',
    page: '10-25',
    issued: { 'date-parts': [[2020]] },
  },
  {
    id: 'same-team-b',
    type: 'article-journal',
    title: 'Alpha indexing in historical archives',
    author: [
      { family: 'Alvarez', given: 'Maria' },
      { family: 'Bauer', given: 'Lukas' },
      { family: 'Chen', given: 'Wei' },
      { family: 'Diallo', given: 'Aminata' },
      { family: 'Evans', given: 'Gareth' },
      { family: 'Fox', given: 'Hannah' },
    ],
    'container-title': 'Journal of Archival Studies',
    volume: '41',
    page: '26-40',
    issued: { 'date-parts': [[2020]] },
  },
  {
    id: 'french-book',
    type: 'book',
    title: 'L’ordre des livres : lecteurs, auteurs, bibliothèques en Europe',
    language: 'fr',
    author: [{ family: 'Chartier', given: 'Roger' }],
    publisher: 'Alinea',
    'publisher-place': 'Aix-en-Provence',
    issued: { 'date-parts': [[1992]] },
  },
];

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function ensureTestSuite() {
  await fs.mkdir(CACHE_ROOT, { recursive: true });
  const humansDir = path.join(SUITE_DIR, 'processor-tests', 'humans');
  if (await pathExists(humansDir)) return humansDir;

  console.log('Cloning citation-style-language/test-suite into OS temp dir...');
  execFileSync(
    'git',
    ['clone', '--depth', '1', 'https://github.com/citation-style-language/test-suite.git', SUITE_DIR],
    { stdio: 'inherit' }
  );
  return humansDir;
}

async function ensureTop20Styles() {
  await fs.mkdir(STYLES_DIR, { recursive: true });
  const styles = [];
  for (const id of TOP_20_STYLES) {
    const file = path.join(STYLES_DIR, `${id}.csl`);
    let xml;
    if (await pathExists(file)) {
      xml = await fs.readFile(file, 'utf8');
    } else {
      const url = `https://raw.githubusercontent.com/citation-style-language/styles/master/${id}.csl`;
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to fetch ${id}.csl: HTTP ${res.status}`);
      }
      xml = await res.text();
      await fs.writeFile(file, xml, 'utf8');
    }
    styles.push({ id, xml });
  }
  return styles;
}

function parseFixtureFile(raw) {
  const sections = {};
  const re = />>=+\s*([A-Z0-9_-]+)\s*=+>>\r?\n([\s\S]*?)\r?\n<<=+\s*\1\s*=+<</g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    sections[m[1]] = m[2];
  }
  return sections;
}

function stripTagsAndNormalize(s) {
  return String(s || '')
    .replace(/<div class="csl-entry">/g, '')
    .replace(/<\/div>/g, '')
    .replace(/<div class="csl-bib-body">/g, '')
    .replace(/<span[^>]*>/g, '')
    .replace(/<\/span>/g, '')
    .replace(/<\/?(?:i|em|b|strong|sup|sub|sc)>/gi, '')
    .replace(/&#38;/g, '&')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#8211;/g, '–')
    .replace(/&#8212;/g, '—')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function normalizeFixtureExpected(raw, mode) {
  const clean = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (mode === 'bibliography') {
    const entries = [...clean.matchAll(/<div class="csl-entry">([\s\S]*?)<\/div>/g)]
      .map((m) => stripTagsAndNormalize(m[1]));
    if (entries.length) return entries.join('\n');
  }
  // Remove leading >>[0] / ..[0] markers in multi-citation results
  return clean
    .split('\n')
    .map((line) => stripTagsAndNormalize(line.replace(/^(?:>>|\.\.)\[\d+\]\s*/, '')))
    .filter(Boolean)
    .join('\n');
}

function runSuiteFixture(name, sections) {
  const mode = (sections.MODE || '').trim();
  if (mode !== 'citation' && mode !== 'bibliography') {
    return { status: 'skipped', reason: `mode:${mode || 'unknown'}` };
  }
  if (!sections.CSL || !sections.INPUT || sections.RESULT == null) {
    return { status: 'skipped', reason: 'incomplete-fixture' };
  }

  let inputItems;
  try {
    inputItems = JSON.parse(sections.INPUT);
  } catch {
    return { status: 'skipped', reason: 'bad-input-json' };
  }
  if (!Array.isArray(inputItems)) {
    return { status: 'skipped', reason: 'non-array-input' };
  }

  const sources = new Map();
  for (const item of inputItems) {
    if (item && item.id != null) {
      sources.set(String(item.id), { ...item, id: String(item.id) });
    }
  }

  let proc;
  try {
    proc = createCslProcessor({
      styleXml: sections.CSL,
      styleId: name,
      sources,
      citedIds: [...sources.keys()],
    });
  } catch (err) {
    return { status: 'error', reason: err?.message || String(err) };
  }

  let actualText = '';
  try {
    if (mode === 'bibliography') {
      const bib = proc.formatBibliography([...sources.keys()]);
      actualText = bib.map((e) => stripTagsAndNormalize(e.text)).join('\n');
    } else if (sections['CITATION-ITEMS']) {
      const clusters = JSON.parse(sections['CITATION-ITEMS']);
      const lines = [];
      let noteNum = 1;
      for (const cl of clusters) {
        const items = cl.map((it) => ({
          key: String(it.id),
          sourceId: sources.has(String(it.id)) ? String(it.id) : null,
          locator: it.locator != null ? String(it.locator) : '',
          label: it.label || 'page',
          prefix: it.prefix || '',
          suffix: it.suffix || '',
          suppressAuthor: Boolean(it['suppress-author']),
          missing: !sources.has(String(it.id)),
        }));
        const res = proc.formatCitationCluster(items, { noteNumber: noteNum++ });
        lines.push(stripTagsAndNormalize(res.text));
      }
      actualText = lines.join('\n');
    } else if (sections.CITATIONS) {
      const citations = JSON.parse(sections.CITATIONS);
      const lines = [];
      let noteNum = 1;
      for (const entry of citations) {
        const rawCl = Array.isArray(entry) ? entry[0] : entry;
        const cItems = rawCl?.citationItems || [];
        const items = cItems.map((it) => ({
          key: String(it.id),
          sourceId: sources.has(String(it.id)) ? String(it.id) : null,
          locator: it.locator != null ? String(it.locator) : '',
          label: it.label || 'page',
          prefix: it.prefix || '',
          suffix: it.suffix || '',
          suppressAuthor: Boolean(it['suppress-author']),
          missing: !sources.has(String(it.id)),
        }));
        const res = proc.formatCitationCluster(items, { noteNumber: noteNum++ });
        lines.push(stripTagsAndNormalize(res.text));
      }
      actualText = lines.join('\n');
    } else {
      const items = [...sources.keys()].map((id) => ({
        key: id,
        sourceId: id,
        locator: '',
        label: 'page',
        prefix: '',
        suffix: '',
        suppressAuthor: false,
        missing: false,
      }));
      const res = proc.formatCitationCluster(items, { noteNumber: 1 });
      actualText = stripTagsAndNormalize(res.text);
    }
  } catch (err) {
    return { status: 'error', reason: err?.message || String(err) };
  }

  const expectedText = normalizeFixtureExpected(sections.RESULT, mode);
  if (actualText === expectedText) {
    return { status: 'pass' };
  }
  return { status: 'fail', expected: expectedText, actual: actualText };
}

function checkOrdinaryQuality(styleId, text, label) {
  const issues = [];
  const s = String(text || '');
  if (!s.trim()) issues.push(`${label}: empty output`);
  if (/\bundefined\b|\bNaN\b|\[object Object\]/.test(s)) issues.push(`${label}: JS artifact in "${s}"`);
  if (/\(\s*\)/.test(s)) issues.push(`${label}: empty parens in "${s}"`);
  if (/,\s*,|:\s*,|;\s*,/.test(s)) issues.push(`${label}: stray punctuation in "${s}"`);
  if (/(?:[a-z]{4,})\.\s*,/.test(s)) issues.push(`${label}: period-comma after word in "${s}"`);
  if (/^\s*[,;:.]/.test(s)) issues.push(`${label}: leading punctuation in "${s}"`);
  // Check obvious doubled titles/words like "Principles of Digital Preservation. Principles of Digital Preservation"
  const dupTitle = /([A-Z][a-zA-Z’']+(?:\s+[a-zA-Z’']+){2,})\W+\1/.exec(s);
  if (dupTitle) issues.push(`${label}: duplicated phrase "${dupTitle[1]}" in "${s}"`);
  return issues;
}

async function runTop20Benchmark(verbose) {
  const styles = await ensureTop20Styles();
  const sources = new Map(ORDINARY_CORPUS.map((s) => [s.id, s]));
  const allIds = ORDINARY_CORPUS.map((s) => s.id);

  const summary = [];
  for (const { id, xml } of styles) {
    const issues = [];
    let styleClass = '?';
    let styleTitle = id;
    try {
      const proc = createCslProcessor({ styleXml: xml, styleId: id, sources, citedIds: allIds });
      styleClass = proc.style.class;
      styleTitle = proc.style.title;

      const citeSeq = [
        { name: 'book-first', items: [{ key: 'book-one', sourceId: 'book-one', locator: '42', label: 'page' }] },
        { name: 'book-ibid', items: [{ key: 'book-one', sourceId: 'book-one', locator: '45', label: 'page' }] },
        { name: 'etal', items: [{ key: 'etal-article', sourceId: 'etal-article', locator: '120', label: 'page' }] },
        { name: 'book-subsequent', items: [{ key: 'book-one', sourceId: 'book-one', locator: '50', label: 'page' }] },
        { name: 'same-author-a', items: [{ key: 'same-author-a', sourceId: 'same-author-a' }] },
        { name: 'same-author-b', items: [{ key: 'same-author-b', sourceId: 'same-author-b' }] },
        { name: 'same-team-a', items: [{ key: 'same-team-a', sourceId: 'same-team-a' }] },
        { name: 'same-team-b', items: [{ key: 'same-team-b', sourceId: 'same-team-b' }] },
        { name: 'translated', items: [{ key: 'translated-book', sourceId: 'translated-book', locator: '275a', label: 'page' }] },
        { name: 'chapter', items: [{ key: 'edited-chapter', sourceId: 'edited-chapter', locator: '271', label: 'page' }] },
        { name: 'webpage', items: [{ key: 'webpage-unsigned', sourceId: 'webpage-unsigned' }] },
        { name: 'no-date', items: [{ key: 'no-date-book', sourceId: 'no-date-book' }] },
        { name: 'french', items: [{ key: 'french-book', sourceId: 'french-book', locator: '18', label: 'page' }] },
      ];

      const citeOutputs = {};
      let noteNum = 1;
      for (const step of citeSeq) {
        const res = proc.formatCitationCluster(step.items, { noteNumber: noteNum++ });
        citeOutputs[step.name] = res.text;
        issues.push(...checkOrdinaryQuality(id, res.text, `cite:${step.name}`));
      }

      // Specific semantic assertions for ordinary use
      if (styleClass === 'in-text' && !/^\s*[\[(]?\d+[\])]?\s*$/.test(citeOutputs['same-author-a'])) {
        if (citeOutputs['same-author-a'] === citeOutputs['same-author-b']) {
          issues.push(`disambiguation: same-author-a and same-author-b rendered identically ("${citeOutputs['same-author-a']}")`);
        }
        if (citeOutputs['same-team-a'] === citeOutputs['same-team-b']) {
          issues.push(`disambiguation: same-team-a and same-team-b rendered identically ("${citeOutputs['same-team-a']}")`);
        }
        if (/et al\./i.test(citeOutputs.etal) && citeOutputs['same-team-a'].includes('Fox')) {
          issues.push(`disambiguation: same-team-a expanded all 6 identical authors instead of et al. ("${citeOutputs['same-team-a']}")`);
        }
      }
      if (styleClass === 'note') {
        if (citeOutputs['book-first'] === citeOutputs['book-subsequent']) {
          issues.push(`subsequent-note: book-subsequent identical to book-first`);
        }
      }
      // Check French title didn't get mangled into English Title Case ("De", "Des", "En")
      const bib = proc.formatBibliography(allIds);
      const bibById = new Map(bib.map((b) => [b.id, b.text]));
      for (const entry of bib) {
        issues.push(...checkOrdinaryQuality(id, entry.text, `bib:${entry.id}`));
      }
      const frenchBib = bibById.get('french-book') || '';
      if (frenchBib.includes('Des Livres') || frenchBib.includes('En Europe')) {
        issues.push(`non-english-title: English title-casing applied to French title ("${frenchBib}")`);
      }

      if (verbose && issues.length) {
        console.log(`\n[${id}] (${styleClass}) — ${issues.length} issue(s):`);
        for (const iss of issues) console.log(`  - ${iss}`);
      }
      summary.push({ id, title: styleTitle, class: styleClass, ok: issues.length === 0, issues });
    } catch (err) {
      summary.push({ id, title: styleTitle, class: styleClass, ok: false, issues: [`CRASH: ${err?.message || err}`] });
    }
  }

  const passed = summary.filter((s) => s.ok).length;
  console.log(`\n=== Top 20 Official CSL Styles Ordinary-Use Check: ${passed}/${summary.length} clean ===`);
  for (const s of summary) {
    console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.id.padEnd(42)} (${s.class.padEnd(7)}) ${s.ok ? '' : `${s.issues.length} issue(s): ${s.issues[0]}`}`);
  }
  return summary;
}

async function runOfficialSuite(categoryFilter, verbose) {
  const humansDir = await ensureTestSuite();
  const files = (await fs.readdir(humansDir))
    .filter((f) => f.endsWith('.txt'))
    .sort();

  const stats = { pass: 0, fail: 0, error: 0, skipped: 0 };
  const byCategory = new Map();
  const sampleFailures = [];

  for (const file of files) {
    const name = file.replace(/\.txt$/, '');
    const cat = name.split('_')[0];
    if (categoryFilter && cat !== categoryFilter) continue;

    const raw = await fs.readFile(path.join(humansDir, file), 'utf8');
    const sections = parseFixtureFile(raw);
    const res = runSuiteFixture(name, sections);
    stats[res.status] += 1;

    if (!byCategory.has(cat)) byCategory.set(cat, { pass: 0, fail: 0, error: 0, skipped: 0 });
    byCategory.get(cat)[res.status] += 1;

    if ((res.status === 'fail' || res.status === 'error') && sampleFailures.length < (verbose ? 60 : 15)) {
      sampleFailures.push({ name, ...res });
    }
  }

  const totalRun = stats.pass + stats.fail + stats.error;
  const pct = totalRun ? ((stats.pass / totalRun) * 100).toFixed(1) : '0.0';
  console.log(`\n=== Official CSL Test Suite: ${stats.pass}/${totalRun} passed (${pct}%), ${stats.error} errors, ${stats.skipped} skipped ===`);
  const catRows = [...byCategory.entries()].sort((a, b) => (b[1].fail + b[1].error) - (a[1].fail + a[1].error));
  for (const [cat, c] of catRows) {
    const tot = c.pass + c.fail + c.error;
    if (!tot) continue;
    const cp = ((c.pass / tot) * 100).toFixed(0).padStart(3);
    console.log(`  ${cat.padEnd(18)} ${String(c.pass).padStart(4)}/${String(tot).padEnd(4)} (${cp}%)  err:${c.error}`);
  }

  if (sampleFailures.length && verbose) {
    console.log('\nSample failures:');
    for (const f of sampleFailures) {
      if (f.status === 'error') {
        console.log(`  ERR  ${f.name}: ${f.reason}`);
      } else {
        console.log(`  FAIL ${f.name}\n    expected: ${JSON.stringify(f.expected)}\n    actual:   ${JSON.stringify(f.actual)}`);
      }
    }
  }
  return { stats, byCategory };
}

const args = process.argv.slice(2);
const wantSuite = args.includes('--suite') || (!args.includes('--styles') && !args.includes('--suite'));
const wantStyles = args.includes('--styles') || (!args.includes('--styles') && !args.includes('--suite'));
const verbose = args.includes('--verbose');
const catIdx = args.indexOf('--category');
const categoryFilter = catIdx !== -1 ? args[catIdx + 1] : null;

if (wantStyles) await runTop20Benchmark(verbose);
if (wantSuite) await runOfficialSuite(categoryFilter, verbose);
