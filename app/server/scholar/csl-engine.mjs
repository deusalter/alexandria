import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LOCALE_PATH = path.join(HERE, 'styles', 'locale-en-us.xml');
const MAX_MACRO_DEPTH = 32;

const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  parseTagValue: false,
  htmlEntities: true,
  processEntities: { enabled: true, maxTotalExpansions: 10000 },
});

const STYLE_CACHE = new Map();
const MAX_STYLE_CACHE = 64;
const BIB_ENTRY_CACHE = new Map();
const MAX_BIB_ENTRY_CACHE = 4096;
let defaultLocaleCache = null;

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

// ---------------------------------------------------------------------------
// Ordered XML node helpers
// ---------------------------------------------------------------------------

function nodeTag(node) {
  for (const k of Object.keys(node)) {
    if (k !== ':@' && k !== '#text' && k !== '?xml' && k !== '#comment') return k;
  }
  return null;
}

function nodeAttrs(node) {
  const raw = node[':@'] || {};
  const attrs = {};
  for (const [k, v] of Object.entries(raw)) {
    attrs[k.startsWith('@_') ? k.slice(2) : k] = String(v);
  }
  return attrs;
}

function nodeChildren(node, tag) {
  const kids = node[tag];
  return Array.isArray(kids) ? kids : [];
}

function nodeText(node, tag) {
  const kids = nodeChildren(node, tag);
  let out = '';
  for (const k of kids) {
    if (k['#text'] !== undefined) out += String(k['#text']);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Locale parsing
// ---------------------------------------------------------------------------

function parseLocaleNode(localeNode) {
  const terms = new Map();
  let punctuationInQuote = null;

  for (const child of nodeChildren(localeNode, 'locale')) {
    const tag = nodeTag(child);
    if (tag === 'style-options') {
      const attrs = nodeAttrs(child);
      if (attrs['punctuation-in-quote'] !== undefined) {
        punctuationInQuote = attrs['punctuation-in-quote'] === 'true';
      }
    } else if (tag === 'terms') {
      for (const tNode of nodeChildren(child, 'terms')) {
        if (nodeTag(tNode) !== 'term') continue;
        const attrs = nodeAttrs(tNode);
        const name = attrs.name;
        if (!name) continue;
        const form = attrs.form || 'long';
        const key = `${name}|${form}`;
        const kids = nodeChildren(tNode, 'term');
        let single = null;
        let multiple = null;
        let plain = '';
        for (const k of kids) {
          const kt = nodeTag(k);
          if (kt === 'single') single = nodeText(k, 'single');
          else if (kt === 'multiple') multiple = nodeText(k, 'multiple');
          else if (k['#text'] !== undefined) plain += String(k['#text']);
        }
        if (single !== null || multiple !== null) {
          terms.set(key, { single: single ?? multiple ?? '', multiple: multiple ?? single ?? '' });
        } else {
          terms.set(key, { single: plain, multiple: plain });
        }
      }
    }
  }
  return { terms, punctuationInQuote };
}

export function parseLocaleXml(xmlString) {
  const raw = String(xmlString || '');
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(raw)) {
    throw httpError(400, 'CSL locale XML must not contain DOCTYPE or ENTITY declarations.');
  }
  const parsed = xmlParser.parse(raw);
  const localeNode = parsed.find((n) => nodeTag(n) === 'locale');
  if (!localeNode) return { terms: new Map(), punctuationInQuote: true };
  const res = parseLocaleNode(localeNode);
  return {
    terms: res.terms,
    punctuationInQuote: res.punctuationInQuote ?? true,
  };
}

export function getDefaultLocale() {
  if (!defaultLocaleCache) {
    const xml = fs.readFileSync(DEFAULT_LOCALE_PATH, 'utf8');
    defaultLocaleCache = parseLocaleXml(xml);
  }
  return defaultLocaleCache;
}

function mergeLocales(base, override) {
  if (!override) return base;
  const terms = new Map(base.terms);
  for (const [k, v] of override.terms.entries()) {
    terms.set(k, v);
  }
  return {
    terms,
    punctuationInQuote: override.punctuationInQuote ?? base.punctuationInQuote,
  };
}

function lookupTerm(locale, name, form = 'long', plural = false) {
  const tryForms =
    form === 'verb-short' ? ['verb-short', 'verb', 'short', 'long']
      : form === 'symbol' ? ['symbol', 'short', 'long']
        : form === 'short' ? ['short', 'long']
          : form === 'verb' ? ['verb', 'long']
            : ['long'];

  for (const f of tryForms) {
    const entry = locale.terms.get(`${name}|${f}`);
    if (entry) {
      return plural ? entry.multiple : entry.single;
    }
  }
  return '';
}

// ---------------------------------------------------------------------------
// Style compilation (XML -> lightweight AST with validation & cycle checks)
// ---------------------------------------------------------------------------

function compileElement(node) {
  const tag = nodeTag(node);
  if (!tag) return null;
  const attrs = nodeAttrs(node);
  const children = [];
  for (const k of nodeChildren(node, tag)) {
    const compiled = compileElement(k);
    if (compiled) children.push(compiled);
  }
  return { tag, attrs, children };
}

function collectMacroCalls(nodes, out = new Set()) {
  for (const el of nodes) {
    if (el.tag === 'text' && el.attrs.macro) {
      out.add(el.attrs.macro);
    }
    if (el.children?.length) {
      collectMacroCalls(el.children, out);
    }
  }
  return out;
}

function assertNoMacroCycles(macros) {
  const edges = new Map();
  for (const [name, nodes] of macros.entries()) {
    edges.set(name, collectMacroCalls(nodes));
  }

  // 0 = unvisited, 1 = visiting, 2 = done
  const state = new Map();
  function dfs(name) {
    state.set(name, 1);
    for (const next of edges.get(name) || []) {
      if (!macros.has(next)) continue;
      const st = state.get(next) || 0;
      if (st === 1) {
        throw httpError(400, `CSL style contains a cyclic macro reference involving "${name}" and "${next}".`);
      }
      if (st === 0) dfs(next);
    }
    state.set(name, 2);
  }

  for (const name of macros.keys()) {
    if ((state.get(name) || 0) === 0) dfs(name);
  }
}

export function compileCslStyle(xmlString, fallbackId = 'custom') {
  const key = String(xmlString || '');
  if (!key.trim()) {
    throw httpError(400, 'CSL style XML is empty.');
  }
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(key)) {
    throw httpError(400, 'CSL XML must not contain DOCTYPE or ENTITY declarations.');
  }

  const cached = STYLE_CACHE.get(key);
  if (cached) return cached;

  const valid = XMLValidator.validate(key);
  if (valid !== true) {
    const reason = valid?.err?.msg || 'Malformed XML.';
    throw httpError(400, `Invalid CSL XML style: ${reason}`);
  }

  let parsed;
  try {
    parsed = xmlParser.parse(key);
  } catch {
    throw httpError(400, 'Invalid CSL XML style.');
  }

  const styleNode = parsed.find((n) => nodeTag(n) === 'style');
  if (!styleNode) {
    throw httpError(400, 'CSL file is missing a root <style> element.');
  }

  const rootAttrs = nodeAttrs(styleNode);
  const styleClass = rootAttrs.class === 'note' ? 'note' : 'in-text';
  let title = fallbackId;
  let id = fallbackId;
  let isDependent = false;
  const macros = new Map();
  let citation = null;
  let bibliography = null;
  let styleLocale = null;

  for (const child of nodeChildren(styleNode, 'style')) {
    const tag = nodeTag(child);
    if (tag === 'info') {
      for (const infoChild of nodeChildren(child, 'info')) {
        const it = nodeTag(infoChild);
        if (it === 'title') title = nodeText(infoChild, 'title').trim() || title;
        else if (it === 'id') id = nodeText(infoChild, 'id').trim() || id;
        else if (it === 'link') {
          const la = nodeAttrs(infoChild);
          if (la.rel === 'independent-parent') isDependent = true;
        }
      }
    } else if (tag === 'locale') {
      const attrs = nodeAttrs(child);
      if (!attrs['xml:lang'] || attrs['xml:lang'].toLowerCase().startsWith('en')) {
        const parsedLoc = parseLocaleNode(child);
        styleLocale = styleLocale ? mergeLocales(styleLocale, parsedLoc) : parsedLoc;
      }
    } else if (tag === 'macro') {
      const attrs = nodeAttrs(child);
      if (attrs.name) {
        const kids = [];
        for (const k of nodeChildren(child, 'macro')) {
          const c = compileElement(k);
          if (c) kids.push(c);
        }
        macros.set(attrs.name, kids);
      }
    } else if (tag === 'citation') {
      citation = compileElement(child);
    } else if (tag === 'bibliography') {
      bibliography = compileElement(child);
    }
  }

  if (isDependent) {
    throw httpError(400, 'Dependent CSL styles (with an independent-parent link) are not supported. Add the independent parent .csl file instead.');
  }
  const hasCitationLayout = Boolean(citation?.children?.some((c) => c.tag === 'layout'));
  if (!citation || !hasCitationLayout) {
    throw httpError(400, 'CSL style must define a <citation> element with a <layout>.');
  }

  assertNoMacroCycles(macros);

  function treeHas(node, pred) {
    if (!node) return false;
    if (pred(node)) return true;
    for (const c of node.children || []) {
      if (treeHas(c, pred)) return true;
    }
    return false;
  }
  const allTrees = [citation, bibliography, ...[...macros.values()].flat()];
  const hasExplicitYearSuffix = allTrees.some((n) => treeHas(n, (x) => x.tag === 'text' && x.attrs?.variable === 'year-suffix'));
  const hasDisambiguateCondition = allTrees.some((n) => treeHas(n, (x) => (x.tag === 'if' || x.tag === 'else-if') && x.attrs?.disambiguate === 'true'));

  const compiled = {
    id,
    title,
    styleClass,
    isNoteStyle: styleClass === 'note',
    pageRangeFormat: rootAttrs['page-range-format'] || '',
    rootAttrs,
    macros,
    citation,
    bibliography,
    styleLocale,
    hasExplicitYearSuffix,
    hasDisambiguateCondition,
  };

  if (STYLE_CACHE.size >= MAX_STYLE_CACHE) {
    const firstKey = STYLE_CACHE.keys().next().value;
    STYLE_CACHE.delete(firstKey);
  }
  STYLE_CACHE.set(key, compiled);
  return compiled;
}

// ---------------------------------------------------------------------------
// Rich-text runs representation & formatting
// ---------------------------------------------------------------------------

function makeRun(text, fmt = {}) {
  if (!text) return [];
  const run = { text: String(text) };
  if (fmt.italic) run.italic = true;
  if (fmt.bold) run.bold = true;
  if (fmt.smallCaps) run.smallCaps = true;
  if (fmt.superscript) run.superscript = true;
  return [run];
}

function sameFmt(a, b) {
  return (
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.smallCaps) === Boolean(b.smallCaps) &&
    Boolean(a.superscript) === Boolean(b.superscript)
  );
}

export function coalesceRuns(runs) {
  const out = [];
  for (const r of runs) {
    if (!r || !r.text) continue;
    const prev = out[out.length - 1];
    if (prev && sameFmt(prev, r)) {
      prev.text += r.text;
    } else {
      const copy = { text: r.text };
      if (r.italic) copy.italic = true;
      if (r.bold) copy.bold = true;
      if (r.smallCaps) copy.smallCaps = true;
      if (r.superscript) copy.superscript = true;
      out.push(copy);
    }
  }
  return out;
}

function applyFormatToRuns(runs, attrs) {
  const addItalic = attrs['font-style'] === 'italic' || attrs['font-style'] === 'oblique';
  const clearItalic = attrs['font-style'] === 'normal';
  const addBold = attrs['font-weight'] === 'bold';
  const clearBold = attrs['font-weight'] === 'normal';
  const addSmallCaps = attrs['font-variant'] === 'small-caps';
  const addSup = attrs['vertical-align'] === 'sup';
  if (!addItalic && !clearItalic && !addBold && !clearBold && !addSmallCaps && !addSup) {
    return runs;
  }
  return runs.map((r) => {
    const next = { ...r };
    if (addItalic) next.italic = true;
    if (clearItalic) delete next.italic;
    if (addBold) next.bold = true;
    if (clearBold) delete next.bold;
    if (addSmallCaps) next.smallCaps = true;
    if (addSup) next.superscript = true;
    return next;
  });
}

const TITLE_CASE_MINOR = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'down', 'for', 'from', 'in', 'into',
  'nor', 'of', 'on', 'onto', 'or', 'over', 'per', 'so', 'the', 'till', 'to', 'up', 'via', 'with', 'yet',
]);
const NAME_PARTICLES = new Set(['von', 'van', 'de', 'du', 'la', 'le', 'der', 'den', 'ten', 'ter', 'zu', 'd']);

function isEnglishItem(item) {
  if (!item || !item.language) return true;
  const lang = String(item.language).trim();
  if (!lang) return true;
  return /^(?:en(?:[-_]|$)|eng(?:[-_]|$)|english(?:\b|$))/i.test(lang);
}

function splitNocaseSegments(str) {
  const s = String(str || '');
  if (!s.includes('<span')) return [{ text: s, nocase: false }];
  const out = [];
  const re = /<span\s+class=["']nocase["']>([\s\S]*?)<\/span>/gi;
  let last = 0;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) out.push({ text: s.slice(last, m.index), nocase: false });
    out.push({ text: m[1], nocase: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last), nocase: false });
  return out;
}

const CASE_WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:[’'`][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu;
const LOWER_ABBREVS = new Set(['vs', 'cf', 'etc', 'al']); // before their full stop
const AFTER_ABBREV_RE = /(?<![\p{L}\p{M}])(?:vs|cf|etc|al)\.\s*$/u; // a full stop that ends no sentence
const LOWER_DOTTED_ABBREVS = new Set(['e.g.', 'i.e.', 'a.m.', 'p.m.', 's.v.', 'q.v.', 'n.d.', 'n.b.', 'a.k.a.']);

function dottedClusterAt(s, start, end) {
  let a = start;
  let b = end;
  while (a > 0 && /[\p{L}\p{M}.]/u.test(s[a - 1])) a--;
  while (b < s.length && /[\p{L}\p{M}.]/u.test(s[b])) b++;
  return s.slice(a, b);
}

function hasInternalOrAllCaps(word) {
  // One letter with its accent written apart is still one letter.
  if (word.replace(/\p{M}+/gu, '').length > 1 && word === word.toUpperCase() && /\p{Lu}/u.test(word)) return true;
  if (/\p{Lu}/u.test(word.slice(1))) return true;
  return false;
}

function titleCasePlain(str, { isStart = true, isEnd = true } = {}) {
  const s = String(str || '');
  const tokens = [...s.matchAll(CASE_WORD_RE)];
  if (!tokens.length) return s;

  let out = '';
  let lastIdx = 0;
  for (let ti = 0; ti < tokens.length; ti++) {
    const tok = tokens[ti];
    const word = tok[0];
    const start = tok.index;
    const end = start + word.length;
    out += s.slice(lastIdx, start);
    lastIdx = end;

    const afterChar = s[end] || '';
    const beforeChar = start > 0 ? s[start - 1] : '';
    const baseLen = word.replace(/\p{M}+/gu, '').length;
    if (baseLen === 1 && (afterChar === '.' || beforeChar === '.')) {
      const cluster = dottedClusterAt(s, start, end).toLowerCase();
      if (/^(?:\p{Script=Latin}\p{M}*\.){2,}$/u.test(cluster) && !LOWER_DOTTED_ABBREVS.has(cluster)) {
        out += word[0].toUpperCase() + word.slice(1);
      } else {
        out += word;
      }
      continue;
    }
    if (hasInternalOrAllCaps(word)) {
      out += word;
      continue;
    }
    // "vs.", "etc.", "et al.", and the s of "u.s.’s"
    if (ti > 0 && ((afterChar === '.' && LOWER_ABBREVS.has(word)) || (word === 'et' && /^\s+al\./.test(s.slice(end))) || (/[’']/.test(beforeChar) && s[start - 2] === '.'))) {
      out += word;
      continue;
    }
    if (beforeChar === '-' && start >= 2 && /\d/.test(s[start - 2])) {
      out += word;
      continue;
    }

    const beforeText = s.slice(0, start);
    const isFirst = isStart && ti === 0;
    const isLast = isEnd && ti === tokens.length - 1;
    // A word the title itself begins with a capital may begin a sentence, even after "etc."
    const afterAbbrev = !/^\p{Lu}/u.test(word) && (AFTER_ABBREV_RE.test(beforeText) || /(?:\p{L}\p{M}*\.){2,}\s*$/u.test(beforeText));
    const afterStopPunct = /(?:[:?!.]|—)\s*["“‘'(\[]*$/.test(beforeText) && !afterAbbrev;
    const lower = word.toLowerCase();

    const nextTok = tokens[ti + 1]?.[0] || '';
    if (!isFirst && !afterStopPunct && NAME_PARTICLES.has(lower) && word === lower && /^\p{Lu}/u.test(nextTok)) {
      out += word;
      continue;
    }

    if (!isFirst && !isLast && !afterStopPunct && TITLE_CASE_MINOR.has(lower)) {
      out += lower;
    } else if (/^\p{Script=Latin}/u.test(word)) {
      out += word[0].toUpperCase() + word.slice(1);
    } else {
      out += word;
    }
  }
  out += s.slice(lastIdx);
  return out;
}

function sentenceCasePlain(str) {
  const s = String(str || '');
  let out = '';
  let lastIdx = 0;
  const tokens = [...s.matchAll(CASE_WORD_RE)];
  for (let ti = 0; ti < tokens.length; ti++) {
    const tok = tokens[ti];
    const word = tok[0];
    const start = tok.index;
    const end = start + word.length;
    out += s.slice(lastIdx, start);
    lastIdx = end;

    const beforeText = s.slice(0, start);
    const isFirst = ti === 0;
    const afterStopPunct = /[:?!.]\s*["“‘'(\[]*$/.test(beforeText) && !(AFTER_ABBREV_RE.test(beforeText) && !/^\p{Lu}/u.test(word));
    if (isFirst || afterStopPunct) {
      out += hasInternalOrAllCaps(word) ? word : (word[0].toUpperCase() + word.slice(1).toLowerCase());
    } else if (hasInternalOrAllCaps(word)) {
      out += word;
    } else {
      out += word.toLowerCase();
    }
  }
  out += s.slice(lastIdx);
  return out;
}

function applyTextCase(str, textCase, item = null) {
  if (!str) return str;
  const segments = splitNocaseSegments(str);
  if (!textCase) return segments.map((seg) => seg.text).join('');
  if (textCase === 'title' && !isEnglishItem(item)) {
    return segments.map((seg) => seg.text).join('');
  }
  if (textCase === 'capitalize-first') {
    let done = false;
    return segments
      .map((seg) => {
        if (seg.nocase || done) return seg.text;
        const next = seg.text.replace(/^(\s*["“‘'(\[]*)(\p{Ll})/u, (m, pre, ch) => pre + ch.toUpperCase());
        if (next !== seg.text || /\p{L}/u.test(seg.text)) done = true;
        return next;
      })
      .join('');
  }
  return segments
    .map((seg, idx) => {
      if (seg.nocase) return seg.text;
      const s = seg.text;
      if (textCase === 'lowercase') return s.toLowerCase();
      if (textCase === 'uppercase') return s.toUpperCase();
      if (textCase === 'capitalize-all') {
        return s.replace(CASE_WORD_RE, (w) => w[0].toUpperCase() + w.slice(1));
      }
      if (textCase === 'title') {
        return titleCasePlain(s, { isStart: idx === 0, isEnd: idx === segments.length - 1 });
      }
      if (textCase === 'sentence') return sentenceCasePlain(s);
      return s;
    })
    .join('');
}

function applyCaseToRuns(runs, textCase, item = null) {
  if (!runs.length) return runs;
  if (!textCase) {
    return runs.map((r) => (r.text.includes('<span') ? { ...r, text: splitNocaseSegments(r.text).map((s) => s.text).join('') } : r));
  }
  if (textCase === 'capitalize-first') {
    let done = false;
    return runs.map((r) => {
      if (done || !r.text) return r;
      const nextText = applyTextCase(r.text, 'capitalize-first', item);
      if (nextText !== r.text || /\p{L}/u.test(r.text)) done = true;
      return { ...r, text: nextText };
    });
  }
  return runs.map((r) => ({ ...r, text: applyTextCase(r.text, textCase, item) }));
}

function stripPeriodsFromRuns(runs) {
  return runs.map((r) => ({ ...r, text: r.text.replace(/\./g, '') }));
}

function runsToText(runs) {
  return runs.map((r) => r.text).join('');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function runsToHtml(runs) {
  return coalesceRuns(runs)
    .map((r) => {
      let out = escapeHtml(r.text);
      if (r.italic) out = `<i>${out}</i>`;
      if (r.bold) out = `<b>${out}</b>`;
      if (r.smallCaps) out = `<span class="small-caps">${out}</span>`;
      if (r.superscript) out = `<sup>${out}</sup>`;
      return out;
    })
    .join('');
}

function getLastTwoChars(runs) {
  let last = '';
  let secondLast = '';
  for (let i = runs.length - 1; i >= 0; i--) {
    const t = runs[i]?.text || '';
    for (let j = t.length - 1; j >= 0; j--) {
      if (!last) last = t[j];
      else {
        secondLast = t[j];
        return [secondLast, last];
      }
    }
  }
  return [secondLast, last];
}

function joinRunGroups(groups, delimiter = '', punctuationInQuote = true) {
  const out = [];
  for (const g of groups) {
    if (!g || !g.length) continue;
    if (out.length && delimiter) {
      appendSmartText(out, delimiter, punctuationInQuote);
    }
    for (const run of g) {
      appendSmartRun(out, run, punctuationInQuote);
    }
  }
  return out;
}

function appendSmartText(runs, text, punctuationInQuote) {
  if (!text) return;
  appendSmartRun(runs, { text }, punctuationInQuote);
}

/** How many closing quotation marks a text ends with. An apostrophe at the end of a word is none: “The Readers’”. */
function closingMarks(text) {
  const open = [];
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const closes = (c === '”' && open.at(-1) === '“') || (c === '’' && open.at(-1) === '‘' && !/[\p{L}\p{N}]/u.test(text[i + 1] || ''));
    if (closes) open.pop();
    else if (c === '“' || c === '‘') open.push(c);
    count = closes ? count + 1 : 0;
  }
  return Math.max(1, count);
}

/** The runs without the last `count` signs. */
function withoutEnd(runs, count) {
  const out = [...runs];
  while (count > 0 && out.length) {
    const last = out.pop();
    if (last.text.length > count) out.push({ ...last, text: last.text.slice(0, -count) });
    count -= last.text.length;
  }
  return out;
}

function appendSmartRun(runs, run, punctuationInQuote) {
  if (!run || !run.text) return;
  let text = run.text;
  if (runs.length) {
    const [prevChar, pLast] = getLastTwoChars(runs);
    const nFirst = text[0];

    // Move comma/period inside closing American quotation mark if enabled,
    // and never insert ',' or '.' after '?' or '!' inside a closing quote.
    if (pLast === '”' && (nFirst === ',' || nFirst === '.')) {
      // Inside all the marks that close here: “What Is ‘Art.’”
      const before = runsToText(runs), marks = closingMarks(before), inner = marks > 1 ? before.at(-marks - 1) : prevChar;
      if (inner === nFirst || inner === '?' || inner === '!') {
        text = text.slice(1);
      } else if (punctuationInQuote) {
        const lastRun = runs[runs.length - 1], kept = withoutEnd(runs, marks);
        runs.splice(0, runs.length, ...kept, { ...lastRun, text: nFirst + before.slice(-marks) });
        text = text.slice(1);
      }
    } else if (
      (pLast === '.' && nFirst === '.') ||
      (pLast === ',' && nFirst === ',') ||
      (pLast === ';' && nFirst === ';') ||
      (pLast === ':' && nFirst === ':') ||
      (pLast === ' ' && nFirst === ' ')
    ) {
      text = text.slice(1);
    } else if ((pLast === '?' || pLast === '!') && (nFirst === '.' || nFirst === ',')) {
      text = text.slice(1);
    }
  }
  if (!text) return;
  runs.push({ ...run, text });
}

/**
 * Marks inside what is set in quotation marks are the other kind, both of a pair: “Notes on ‘Quoted’ Titles”,
 * “A ‘“Nested” Case’”. Marks of other languages („Faust“) stay as they are, and so does an apostrophe.
 */
const quotedWithin = (runs) => runs.map((r) => (/[„‟]/.test(r.text) ? r : {
  ...r,
  text: r.text.replace(/“([^“”]*)”/g, (_, inner) => `‘${inner.replace(/‘([^‘]*?)’(?![\p{L}\p{N}])/gu, '“$1”')}’`),
}));

function wrapAffixes(runs, attrs, locale, item = null) {
  if (!runs.length) return [];
  let res = runs;
  if (attrs['strip-periods'] === 'true') {
    res = stripPeriodsFromRuns(res);
  }
  res = applyCaseToRuns(res, attrs['text-case'], item);
  res = applyFormatToRuns(res, attrs);

  if (attrs.quotes === 'true') {
    const openQ = lookupTerm(locale, 'open-quote') || '“';
    const closeQ = lookupTerm(locale, 'close-quote') || '”';
    res = quotedWithin(res);
    res = [
      ...makeRun(openQ),
      ...res,
      ...makeRun(closeQ),
    ];
  }

  const out = [];
  if (attrs.prefix) appendSmartText(out, attrs.prefix, locale.punctuationInQuote);
  for (const r of res) appendSmartRun(out, r, locale.punctuationInQuote);
  if (attrs.suffix) appendSmartText(out, attrs.suffix, locale.punctuationInQuote);
  return out;
}

// ---------------------------------------------------------------------------
// Inheritable name options cascade (<style> -> <citation|bibliography> -> <name>)
// ---------------------------------------------------------------------------

const INHERITABLE_NAME_ATTRS = [
  'and',
  'delimiter-precedes-et-al',
  'delimiter-precedes-last',
  'et-al-min',
  'et-al-use-first',
  'et-al-subsequent-min',
  'et-al-subsequent-use-first',
  'et-al-use-last',
  'initialize',
  'initialize-with',
  'name-as-sort-order',
  'sort-separator',
];

function buildInheritedNameOptions(styleRootAttrs, sectionAttrs, nameElAttrs) {
  const out = {};
  const layers = [styleRootAttrs || {}, sectionAttrs || {}, nameElAttrs || {}];

  for (const layer of layers) {
    for (const k of INHERITABLE_NAME_ATTRS) {
      if (layer[k] !== undefined) out[k] = layer[k];
    }
    if (layer['name-form'] !== undefined) out.form = layer['name-form'];
    if (layer['name-delimiter'] !== undefined) out.delimiter = layer['name-delimiter'];
  }
  if (nameElAttrs?.form !== undefined) out.form = nameElAttrs.form;
  if (nameElAttrs?.delimiter !== undefined) out.delimiter = nameElAttrs.delimiter;
  return out;
}

// ---------------------------------------------------------------------------
// Formatting helpers for names, dates, numbers, labels
// ---------------------------------------------------------------------------

function formatInitials(given, initializeWith) {
  if (!given) return '';
  const parts = String(given).trim().split(/[\s.-]+/).filter(Boolean);
  return parts
    .map((p) => {
      const ch = p[0];
      if (!ch) return '';
      return ch.toUpperCase() + initializeWith;
    })
    .join('')
    .trim();
}

function formatSingleName(name, opts, isFirst) {
  if (!name || typeof name !== 'object') return '';
  if (name.literal) return name.literal;

  const form = opts.form || 'long';
  const familyPart = [name['non-dropping-particle'], name.family].filter(Boolean).join(' ').trim();
  const givenRaw = name.given ? String(name.given).trim() : '';
  const shouldInitialize = opts['initialize-with'] !== undefined && opts.initialize !== 'false';
  const givenPart = shouldInitialize && givenRaw
    ? formatInitials(givenRaw, opts['initialize-with'])
    : givenRaw;

  if (form === 'short') {
    return familyPart || givenPart || '';
  }

  const invert =
    opts['name-as-sort-order'] === 'all' ||
    (opts['name-as-sort-order'] === 'first' && isFirst);

  if (invert && familyPart && givenPart) {
    const sep = opts['sort-separator'] ?? ', ';
    const base = `${familyPart}${sep}${givenPart}`;
    return name.suffix ? `${base}${sep}${name.suffix}` : base;
  }

  const parts = [];
  if (givenPart) parts.push(givenPart);
  if (name['dropping-particle']) parts.push(name['dropping-particle']);
  if (familyPart) parts.push(familyPart);
  if (name.suffix) parts.push(name.suffix);
  return parts.join(' ').trim();
}

function formatNameListNode(names, nameEl, labelEl, etAlEl, ctx) {
  const list = Array.isArray(names) ? names : [];
  if (!list.length) return [];

  const attrs = buildInheritedNameOptions(ctx.style.rootAttrs, ctx.sectionAttrs, nameEl?.attrs);

  const form = attrs.form || 'long';
  if (form === 'count') {
    return makeRun(String(list.length));
  }

  const isSubsequent = ctx.position === 'subsequent' || ctx.position === 'ibid' || ctx.position === 'ibid-with-locator';
  const etAlMin = Number(
    (isSubsequent && attrs['et-al-subsequent-min']) ||
    attrs['et-al-min'] ||
    0
  );
  const rawUseFirst =
    (isSubsequent && attrs['et-al-subsequent-use-first'] !== undefined)
      ? Number(attrs['et-al-subsequent-use-first'])
      : (attrs['et-al-use-first'] !== undefined ? Number(attrs['et-al-use-first']) : 1);
  const etAlUseFirst = rawUseFirst + (ctx.extraEtAlUseFirst || 0);

  const effectiveAttrs = ctx.expandGivenNames && attrs.form === 'short'
    ? {
        ...attrs,
        form: 'long',
        ...(ctx.expandGivenNames === 'initials' && attrs['initialize-with'] === undefined
          ? { 'initialize-with': '. ' }
          : (ctx.expandGivenNames === 'full' ? { initialize: 'false' } : {})),
      }
    : attrs;

  const delimiter = effectiveAttrs.delimiter ?? ', ';
  const andAttr = effectiveAttrs.and;
  const andWord = andAttr === 'symbol'
    ? (lookupTerm(ctx.locale, 'and', 'symbol') || '&')
    : (andAttr === 'text' ? (lookupTerm(ctx.locale, 'and', 'long') || 'and') : '');

  let truncated = false;
  let useLastEllipsis = false;
  let visible = list;
  if (etAlMin > 0 && list.length >= etAlMin && etAlUseFirst < list.length) {
    if (etAlUseFirst <= 0) {
      return [];
    }
    if (effectiveAttrs['et-al-use-last'] === 'true' && list.length >= etAlUseFirst + 2) {
      visible = [...list.slice(0, etAlUseFirst), list[list.length - 1]];
      useLastEllipsis = true;
    } else {
      visible = list.slice(0, etAlUseFirst);
      truncated = true;
    }
  }

  const formatted = visible.map((n, idx) => formatSingleName(n, effectiveAttrs, idx === 0)).filter(Boolean);
  if (!formatted.length) return [];

  let nameRuns = [];
  if (useLastEllipsis && formatted.length >= 2) {
    const head = formatted.slice(0, -1).join(delimiter);
    const tail = formatted[formatted.length - 1];
    nameRuns = makeRun(`${head}${delimiter}… ${tail}`);
  } else if (truncated) {
    const etAlTerm = lookupTerm(ctx.locale, etAlEl?.attrs?.term || 'et-al') || 'et al.';
    const dpe = attrs['delimiter-precedes-et-al'] || 'contextual';
    const sep = dpe === 'always' || (dpe === 'contextual' && formatted.length >= 2) ? delimiter : ' ';
    nameRuns = [
      ...makeRun(formatted.join(delimiter) + sep),
      ...wrapAffixes(makeRun(etAlTerm), etAlEl?.attrs || {}, ctx.locale),
    ];
  } else if (formatted.length === 1) {
    nameRuns = makeRun(formatted[0]);
  } else if (formatted.length === 2) {
    if (andWord) {
      const dpl = attrs['delimiter-precedes-last'] || 'contextual';
      const firstInverted = attrs['name-as-sort-order'] === 'all' || attrs['name-as-sort-order'] === 'first';
      const needsComma =
        dpl === 'always' ||
        (dpl === 'after-inverted-name' && firstInverted);
      nameRuns = makeRun(
        needsComma
          ? `${formatted[0]}${delimiter}${andWord} ${formatted[1]}`
          : `${formatted[0]} ${andWord} ${formatted[1]}`
      );
    } else {
      nameRuns = makeRun(formatted.join(delimiter));
    }
  } else {
    const head = formatted.slice(0, -1).join(delimiter);
    const tail = formatted[formatted.length - 1];
    if (andWord) {
      const dpl = attrs['delimiter-precedes-last'] || 'contextual';
      const sep = dpl === 'never' ? ` ${andWord} ` : `${delimiter}${andWord} `;
      nameRuns = makeRun(`${head}${sep}${tail}`);
    } else {
      nameRuns = makeRun(`${head}${delimiter}${tail}`);
    }
  }

  if (nameEl) {
    nameRuns = wrapAffixes(nameRuns, nameEl.attrs, ctx.locale);
  }

  if (labelEl) {
    const plural = list.length > 1;
    const roleTerm = lookupTerm(ctx.locale, ctx.currentNamesVar, labelEl.attrs.form || 'long', plural);
    if (roleTerm) {
      const labelRuns = wrapAffixes(makeRun(roleTerm), labelEl.attrs, ctx.locale);
      if (ctx.labelBeforeName) {
        return joinRunGroups([labelRuns, nameRuns], '', ctx.locale.punctuationInQuote);
      }
      return joinRunGroups([nameRuns, labelRuns], '', ctx.locale.punctuationInQuote);
    }
  }

  return nameRuns;
}

function formatOrdinal(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n);
  const abs = Math.abs(Math.trunc(num));
  const mod100 = abs % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  const mod10 = abs % 10;
  if (mod10 === 1) return `${num}st`;
  if (mod10 === 2) return `${num}nd`;
  if (mod10 === 3) return `${num}rd`;
  return `${num}th`;
}

function toRoman(num) {
  const n = Math.trunc(Number(num));
  if (!Number.isFinite(n) || n <= 0 || n >= 4000) return String(num);
  const pairs = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'],
    [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'],
    [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let rem = n;
  let out = '';
  for (const [val, sym] of pairs) {
    while (rem >= val) {
      out += sym;
      rem -= val;
    }
  }
  return out;
}

function formatYearNumber(y) {
  const num = Number(y);
  if (!Number.isFinite(num)) return String(y);
  return num < 0 ? `${-num} BC` : String(num);
}

function buildLocalizedDateParts(form, datePartsAttr, overrideParts) {
  const allowed =
    datePartsAttr === 'year' ? new Set(['year'])
      : datePartsAttr === 'year-month' ? new Set(['year', 'month'])
        : new Set(['year', 'month', 'day']);

  const overrides = new Map();
  for (const dp of overrideParts || []) {
    if (dp.attrs?.name) overrides.set(dp.attrs.name, dp.attrs);
  }

  if (form === 'numeric') {
    const seq = [];
    if (allowed.has('month')) seq.push({ name: 'month', attrs: { name: 'month', form: 'numeric', ...(overrides.get('month') || {}) } });
    if (allowed.has('day')) seq.push({ name: 'day', attrs: { name: 'day', form: 'numeric', ...(overrides.get('day') || {}) } });
    if (allowed.has('year')) seq.push({ name: 'year', attrs: { name: 'year', ...(overrides.get('year') || {}) } });
    return { seq, localizedForm: 'numeric' };
  }

  // Localized 'text' (en-US): "Month Day, Year" / "Month Year" / "Year"
  const seq = [];
  if (allowed.has('month')) seq.push({ name: 'month', attrs: { name: 'month', form: 'long', ...(overrides.get('month') || {}) } });
  if (allowed.has('day')) seq.push({ name: 'day', attrs: { name: 'day', ...(overrides.get('day') || {}) } });
  if (allowed.has('year')) seq.push({ name: 'year', attrs: { name: 'year', ...(overrides.get('year') || {}) } });
  return { seq, localizedForm: 'text' };
}

function formatDateTuple(tuple, parts, dateElAttrs, locale, yearSuffix = '') {
  const [year, month, day] = tuple;
  const form = dateElAttrs.form || '';

  if (form === 'numeric' || form === 'text' || !parts.length) {
    const { seq, localizedForm } = buildLocalizedDateParts(
      form || 'text',
      dateElAttrs['date-parts'] || 'year-month-day',
      parts
    );
    const rendered = [];
    for (const entry of seq) {
      const dp = entry.attrs;
      let val = '';
      if (dp.name === 'year' && year != null) {
        val = (dp.form === 'short' && year >= 1000 ? String(year).slice(-2) : formatYearNumber(year)) + yearSuffix;
      } else if (dp.name === 'month' && month != null) {
        if (dp.form === 'numeric') val = String(month);
        else if (dp.form === 'numeric-leading-zeros') val = String(month).padStart(2, '0');
        else val = lookupTerm(locale, `month-${String(month).padStart(2, '0')}`, dp.form || 'long') || String(month);
      } else if (dp.name === 'day' && day != null) {
        val = dp.form === 'numeric-leading-zeros'
          ? String(day).padStart(2, '0')
          : (dp.form === 'ordinal' ? formatOrdinal(day) : String(day));
      }
      if (val) rendered.push({ name: dp.name, runs: wrapAffixes(makeRun(val), dp, locale) });
    }
    if (!rendered.length) return [];

    if (localizedForm === 'numeric') {
      return joinRunGroups(rendered.map((r) => r.runs), '/', locale.punctuationInQuote);
    }
    // Text form (en-US): "January 2, 2024" or "January 2024" or "2024"
    const out = [];
    for (let i = 0; i < rendered.length; i++) {
      const cur = rendered[i];
      if (i > 0) {
        const prev = rendered[i - 1];
        const sep = prev.name === 'day' && cur.name === 'year' ? ', ' : ' ';
        appendSmartText(out, sep, locale.punctuationInQuote);
      }
      for (const r of cur.runs) appendSmartRun(out, r, locale.punctuationInQuote);
    }
    return out;
  }

  // Explicit <date-part> children without localized form
  const groups = [];
  for (const dp of parts) {
    const name = dp.attrs.name;
    let val = '';
    if (name === 'year' && year != null) {
      val = (dp.attrs.form === 'short' && year >= 1000
        ? String(year).slice(-2)
        : formatYearNumber(year)) + yearSuffix;
    } else if (name === 'month' && month != null) {
      const mKey = `month-${String(month).padStart(2, '0')}`;
      if (dp.attrs.form === 'numeric') val = String(month);
      else if (dp.attrs.form === 'numeric-leading-zeros') val = String(month).padStart(2, '0');
      else val = lookupTerm(locale, mKey, dp.attrs.form || 'long') || String(month);
    } else if (name === 'day' && day != null) {
      val = dp.attrs.form === 'numeric-leading-zeros'
        ? String(day).padStart(2, '0')
        : (dp.attrs.form === 'ordinal' ? formatOrdinal(day) : String(day));
    }
    if (val) {
      groups.push(wrapAffixes(makeRun(val), dp.attrs, locale));
    }
  }
  return joinRunGroups(groups, dateElAttrs.delimiter || '', locale.punctuationInQuote);
}

function isPluralLocatorOrPage(val) {
  const s = String(val || '').trim();
  if (!s) return false;
  return /[-–—,&]|\band\b|\bff\.?\b/i.test(s);
}

function isNumericValue(val) {
  if (val == null || val === '') return false;
  return /^\s*\d/.test(String(val));
}

// ---------------------------------------------------------------------------
// Evaluator core
// ---------------------------------------------------------------------------

function normalizePageRangeDashes(val) {
  return String(val || '').replace(/\b([0-9]+[a-zA-Z0-9.]*|[ivxlcdmIVXLCDM]+)\s*-\s*([0-9a-zA-Z]+)/g, '$1–$2');
}

/** Pages as a style prints them: 304–345 is 304–45 in Chicago and in MLA, and stays whole in APA. */
export function formatPageRanges(val, format) {
  const said = normalizePageRangeDashes(val);
  if (!format) return said;
  return said.replace(/(?<![\p{L}\d.:/]|\d,)(\d+)\s*–\s*(\d+)(?![\p{L}\d.:/]|,\d)/gu, (as, from, to) => {
    const whole = to.length < from.length ? from.slice(0, from.length - to.length) + to : to;
    if (Number(whole) <= Number(from)) return as;
    if (whole.length !== from.length || format === 'expanded') return `${from}–${whole}`;
    let same = 0;
    while (from[same] === whole[same]) same += 1;
    const changed = whole.length - same, last = (n) => `${from}–${whole.slice(-Math.min(whole.length, Math.max(n, changed)))}`;
    if (format === 'minimal') return last(1);
    if (format === 'minimal-two') return last(2);
    if (!/^chicago/.test(format)) return as;
    const n = Number(from);
    if (n < 100 || n % 100 === 0) return `${from}–${whole}`;
    if (n % 100 < 10) return last(1);
    // Until its fifteenth edition Chicago gave four figures whole when three of them change.
    if (/^chicago(-15)?$/.test(format) && from.length === 4 && changed === 3) return `${from}–${whole}`;
    return last(2);
  });
}

function resolveVariable(item, name, ctx) {
  if (name === 'locator') return normalizePageRangeDashes(ctx.citeItem?.locator || '');
  if (name === 'page') return formatPageRanges(item.page || '', ctx.style?.pageRangeFormat);
  if (name === 'page-first') {
    if (item['page-first'] != null && String(item['page-first']).trim()) return String(item['page-first']).trim();
    if (item.page != null && String(item.page).trim()) {
      const m = /^([^\s–—,-]+)/.exec(String(item.page).trim());
      return m ? m[1] : '';
    }
    return '';
  }
  if (name === 'citation-number') return ctx.citationNumber != null ? String(ctx.citationNumber) : '';
  if (name === 'first-reference-note-number') {
    return ctx.firstReferenceNoteNumber != null ? String(ctx.firstReferenceNoteNumber) : '';
  }
  if (name === 'year-suffix') return ctx.yearSuffix || '';
  if (ctx.textForm === 'short') {
    if (item[`${name}-short`]) return String(item[`${name}-short`]);
    if (name === 'title') return ctx.shortTitles?.get(item.id) || shortTitleFallback(item.title);
  }
  const val = item[name];
  if (val == null) return '';
  if (typeof val === 'string' || typeof val === 'number') return String(val);
  return val;
}

const SHORT_TITLE_STOP_WORDS = new Set([
  // English articles, conjunctions, prepositions
  'a', 'an', 'the',
  'and', 'or', 'nor', 'but', 'for', 'yet', 'so', 'as', 'than', 'that', 'whether',
  'of', 'in', 'on', 'at', 'to', 'by', 'with', 'from', 'into', 'onto', 'upon',
  'about', 'above', 'across', 'after', 'against', 'along', 'amid', 'among',
  'around', 'before', 'behind', 'below', 'beneath', 'beside', 'between',
  'beyond', 'during', 'except', 'inside', 'near', 'off', 'outside', 'over',
  'past', 'per', 'since', 'through', 'throughout', 'toward', 'towards',
  'under', 'underneath', 'until', 'up', 'versus', 'vs', 'via', 'within', 'without',
  // Common French, German, Italian, Spanish articles, conjunctions, prepositions
  'de', 'du', 'des', 'la', 'le', 'les', 'et', 'ou', 'en', 'au', 'aux', 'pour', 'par', 'sur', 'dans', 'avec', 'sans',
  'der', 'die', 'das', 'den', 'dem', 'ein', 'eine', 'und', 'oder', 'von', 'zu', 'zum', 'zur', 'mit', 'für', 'über', 'aus', 'bei', 'nach',
  'del', 'della', 'delle', 'dei', 'di', 'da', 'il', 'lo', 'gli', 'el', 'los', 'las', 'y', 'e', 'o', 'con', 'por', 'para',
]);

function isShortTitleStopWord(word) {
  const norm = String(word || '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();
  return !norm || SHORT_TITLE_STOP_WORDS.has(norm);
}

function cleanShortTitleTail(str) {
  return str.replace(/[\s,;:\u2013\u2014-]+$/, '').trim();
}

function shortTitleFallback(title) {
  const s = String(title || '').trim();
  if (!s) return '';
  const beforeColon = s.split(/[:;]/)[0].trim();
  if (!beforeColon) return s;
  if (beforeColon.length <= 48) return beforeColon;
  const words = beforeColon.split(/\s+/);
  if (words.length <= 4) return beforeColon;

  const trimmed = words.slice(0, 4);
  const endedOnStop = isShortTitleStopWord(trimmed[trimmed.length - 1]);
  while (trimmed.length > 1 && isShortTitleStopWord(trimmed[trimmed.length - 1])) {
    trimmed.pop();
  }
  const contentCount = trimmed.filter((w) => !isShortTitleStopWord(w)).length;

  // When trimming trailing articles/prepositions/conjunctions leaves a complete
  // phrase (at least two content words, e.g. "Sounding Leads"), prefer it.
  if (contentCount >= 2) {
    return cleanShortTitleTail(trimmed.join(' '));
  }

  // Otherwise, if the 4-word cut ended on a stop-word (e.g. "On the Genealogy of ..."),
  // extend forward to include the next content word while keeping the short title compact.
  if (endedOnStop) {
    const extended = words.slice(0, 4);
    for (let i = 4; i < words.length && extended.length < 7; i++) {
      extended.push(words[i]);
      if (!isShortTitleStopWord(words[i])) {
        const candidate = cleanShortTitleTail(extended.join(' '));
        if (candidate.length <= 48) return candidate;
        break;
      }
    }
  }

  return cleanShortTitleTail((contentCount >= 1 ? trimmed : words.slice(0, 4)).join(' '));
}

/**
 * Two works of one author whose titles shorten to the same words, and what each is called instead: a few words more, or
 * its whole title. A short title somebody wrote is never touched. Map of id -> title.
 */
function partShortTitles(items) {
  const said = (t) => `${(String(t || '').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) || []).join(' ')} `; // its words, whatever stands between them
  const groups = new Map();
  for (const item of items) {
    const short = String(item['title-short'] || shortTitleFallback(item.title));
    if (!short) continue;
    const key = `${authorGroupKey(item)}\0${short.toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ item, short });
  }
  const out = new Map();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const { item, short } of group) {
      if (item['title-short']) continue;
      const title = String(item.title).trim();
      const others = group.filter((g) => g.item !== item).map((g) => said(g.item.title));
      if (others.every((o) => o === said(title))) continue; // one title: more of it would not tell them apart
      const alone = (t) => !others.some((o) => o.startsWith(said(t)));
      const main = title.split(/[:;]/)[0].trim();
      const words = main.split(/\s+/);
      let longer = null;
      for (let n = short.split(/\s+/).length + 1; n <= words.length && !longer; n++) {
        const t = cleanShortTitleTail(words.slice(0, n).join(' '));
        if (!isShortTitleStopWord(words[n - 1]) && alone(t)) longer = t;
      }
      out.set(item.id, longer || title);
    }
  }
  return out;
}

/** Whatever stands in for an author who is not named is printed there, and nowhere else in the citation. */
function printedInPlace(name, ctx, { atOnce = false } = {}) {
  if (!ctx.substituteCapture) return;
  ctx.substituteCapture.add(name);
  if (atOnce) ctx.suppressedVars.add(name); // a name or a title not twice there either; of a date the year and then the day
}

// What a style asks about a source is about the source: a name printed in the author's place is still its newspaper's.
function hasVariable(item, name, ctx) {
  const val = resolveVariable(item, name, ctx);
  if (Array.isArray(val)) return val.length > 0;
  if (val && typeof val === 'object') {
    if (Array.isArray(val['date-parts']) && val['date-parts'].length) return true;
    if (typeof val.literal === 'string' && val.literal.trim()) return true;
    return Object.keys(val).length > 0;
  }
  return Boolean(val && String(val).trim());
}

function evaluateCondition(attrs, item, ctx) {
  const matchMode = attrs.match || 'all';
  const results = [];

  if (attrs.type) {
    const types = attrs.type.trim().split(/\s+/);
    results.push(...types.map((t) => item.type === t));
  }
  if (attrs.variable) {
    const vars = attrs.variable.trim().split(/\s+/);
    results.push(...vars.map((v) => hasVariable(item, v, ctx)));
  }
  if (attrs.position) {
    const positions = attrs.position.trim().split(/\s+/);
    const cur = ctx.position;
    if (!cur) {
      results.push(...positions.map(() => false));
    } else {
      results.push(...positions.map((p) => {
        if (p === cur) return true;
        if (p === 'subsequent' && (cur === 'ibid' || cur === 'ibid-with-locator' || cur === 'near-note')) return true;
        if (p === 'ibid' && cur === 'ibid-with-locator') return true;
        return false;
      }));
    }
  }
  if (attrs.locator) {
    const locs = attrs.locator.trim().split(/\s+/);
    const curLabel = ctx.citeItem?.label || 'page';
    const hasLoc = Boolean(ctx.citeItem?.locator);
    results.push(...locs.map((l) => hasLoc && curLabel === l));
  }
  if (attrs['is-numeric']) {
    const vars = attrs['is-numeric'].trim().split(/\s+/);
    results.push(...vars.map((v) => isNumericValue(resolveVariable(item, v, ctx))));
  }
  if (attrs['is-uncertain-date']) {
    const vars = attrs['is-uncertain-date'].trim().split(/\s+/);
    results.push(...vars.map((v) => Boolean(item[v]?.circa)));
  }
  if (attrs.disambiguate) {
    results.push(Boolean(ctx.disambiguate));
  }

  if (!results.length) return true;
  if (matchMode === 'any') return results.some(Boolean);
  if (matchMode === 'none') return results.every((r) => !r);
  return results.every(Boolean);
}

/**
 * Resolve <choose> nodes transparently so selected branch children participate directly
 * in the enclosing <group> or <layout> delimiter (CSL 1.0.2 specification).
 */
function expandTransparentNodes(nodes, item, ctx) {
  const flat = [];
  for (const child of nodes) {
    if (child.tag === 'choose') {
      for (const branch of child.children) {
        if (branch.tag === 'if' || branch.tag === 'else-if') {
          if (evaluateCondition(branch.attrs, item, ctx)) {
            flat.push(...expandTransparentNodes(branch.children, item, ctx));
            break;
          }
        } else if (branch.tag === 'else') {
          flat.push(...expandTransparentNodes(branch.children, item, ctx));
          break;
        }
      }
    } else {
      flat.push(child);
    }
  }
  return flat;
}

function renderNode(el, item, ctx) {
  const { tag, attrs, children } = el;

  if (tag === 'text') {
    if (attrs.macro) {
      const macroNodes = ctx.style.macros.get(attrs.macro);
      if (!macroNodes) return { runs: [], varsAttempted: 0, varsRendered: 0 };
      if (ctx.macroDepth >= MAX_MACRO_DEPTH) {
        throw httpError(400, `CSL macro recursion limit exceeded at "${attrs.macro}".`);
      }
      ctx.macroDepth += 1;
      try {
        const inner = renderSequence(macroNodes, item, ctx, '');
        const runs = wrapAffixes(inner.runs, attrs, ctx.locale, item);
        return { runs, varsAttempted: inner.varsAttempted, varsRendered: inner.varsRendered };
      } finally {
        ctx.macroDepth -= 1;
      }
    }
    if (attrs.variable) {
      if (ctx.suppressedVars.has(attrs.variable)) {
        return { runs: [], varsAttempted: 1, varsRendered: 0 };
      }
      const prevForm = ctx.textForm;
      ctx.textForm = attrs.form || 'long';
      const val = resolveVariable(item, attrs.variable, ctx);
      ctx.textForm = prevForm;
      const str = typeof val === 'string' ? val.trim() : '';
      if (!str) {
        // Per CSL 1.0.2, an empty year-suffix never triggers <group> suppression (e.g. <group><text term="no date"/><text variable="year-suffix"/></group>)
        const attempted = attrs.variable === 'year-suffix' ? 0 : 1;
        return { runs: [], varsAttempted: attempted, varsRendered: 0 };
      }
      printedInPlace(attrs.variable, ctx, { atOnce: true });
      return {
        runs: wrapAffixes(makeRun(str), attrs, ctx.locale, item),
        varsAttempted: 1,
        varsRendered: 1,
      };
    }
    if (attrs.term) {
      const plural = attrs.plural === 'true';
      const termStr = lookupTerm(ctx.locale, attrs.term, attrs.form || 'long', plural);
      if (!termStr) return { runs: [], varsAttempted: 0, varsRendered: 0 };
      return {
        runs: wrapAffixes(makeRun(termStr), attrs, ctx.locale, item),
        varsAttempted: 0,
        varsRendered: 0,
      };
    }
    if (attrs.value !== undefined) {
      return {
        runs: wrapAffixes(makeRun(attrs.value), attrs, ctx.locale, item),
        varsAttempted: 0,
        varsRendered: 0,
      };
    }
    return { runs: [], varsAttempted: 0, varsRendered: 0 };
  }

  if (tag === 'names') {
    const vars = String(attrs.variable || '').trim().split(/\s+/).filter(Boolean);
    const ownNameEl = children.find((c) => c.tag === 'name') || null;
    const ownLabelEl = children.find((c) => c.tag === 'label') || null;
    const ownEtAlEl = children.find((c) => c.tag === 'et-al') || null;
    const inherited = ctx.inheritedNamesKids || null;

    // Inside <substitute>, nested <names> (even via macros) inherit parent <name>/<label>/<et-al> when omitted
    const nameEl = ownNameEl || inherited?.nameEl || null;
    const labelEl = ownLabelEl || inherited?.labelEl || null;
    const etAlEl = ownEtAlEl || inherited?.etAlEl || null;
    const subEl = children.find((c) => c.tag === 'substitute') || null;

    let labelBeforeName = false;
    if (ownLabelEl) {
      const labelIdx = children.findIndex((c) => c.tag === 'label');
      const nameIdx = children.findIndex((c) => c.tag === 'name');
      labelBeforeName = nameIdx !== -1 && labelIdx < nameIdx;
    } else if (inherited?.labelEl) {
      labelBeforeName = Boolean(inherited.labelBeforeName);
    }

    const groups = [];
    let varsAttempted = 0;
    let varsRendered = 0;

    // Combine identical editor + translator lists into a single editortranslator render (CSL 1.0.2)
    const sameEdTrans =
      vars.includes('editor') &&
      vars.includes('translator') &&
      !ctx.suppressedVars.has('editor') &&
      !ctx.suppressedVars.has('translator') &&
      Array.isArray(item.editor) &&
      Array.isArray(item.translator) &&
      item.editor.length > 0 &&
      item.editor.length === item.translator.length &&
      item.editor.every((e, idx) => {
        const t = item.translator[idx];
        return (
          (e?.family || '') === (t?.family || '') &&
          (e?.given || '') === (t?.given || '') &&
          (e?.literal || '') === (t?.literal || '')
        );
      });

    let combinedDone = false;
    for (const v of vars) {
      varsAttempted += 1;
      if (ctx.suppressedVars.has(v)) continue;
      if (ctx.suppressAuthor && v === 'author') continue;
      if (sameEdTrans && (v === 'editor' || v === 'translator')) {
        if (combinedDone) continue;
        combinedDone = true;
        const prevVar = ctx.currentNamesVar;
        const prevOrder = ctx.labelBeforeName;
        ctx.currentNamesVar = 'editortranslator';
        ctx.labelBeforeName = labelBeforeName;
        const formatted = formatNameListNode(item.editor, nameEl, labelEl, etAlEl, ctx);
        ctx.currentNamesVar = prevVar;
        ctx.labelBeforeName = prevOrder;
        if (formatted.length) {
          if (ctx.substituteCapture) {
            ctx.substituteCapture.add('editor');
            ctx.substituteCapture.add('translator');
          }
          groups.push(formatted);
          varsRendered += 1;
        }
        continue;
      }
      const val = item[v];
      if (Array.isArray(val) && val.length) {
        const prevVar = ctx.currentNamesVar;
        const prevOrder = ctx.labelBeforeName;
        ctx.currentNamesVar = v;
        ctx.labelBeforeName = labelBeforeName;
        const formatted = formatNameListNode(val, nameEl, labelEl, etAlEl, ctx);
        ctx.currentNamesVar = prevVar;
        ctx.labelBeforeName = prevOrder;
        if (formatted.length) {
          if (ctx.substituteCapture) ctx.substituteCapture.add(v);
          groups.push(formatted);
          varsRendered += 1;
        }
      }
    }

    if (!groups.length && subEl && !(ctx.suppressAuthor && vars.includes('author'))) {
      const prevCapture = ctx.substituteCapture;
      const prevInherited = ctx.inheritedNamesKids;
      ctx.inheritedNamesKids = { nameEl, labelEl, etAlEl, labelBeforeName };
      try {
        for (const candidate of subEl.children) {
          const captured = new Set();
          ctx.substituteCapture = captured;
          const subRes = renderNode(candidate, item, ctx);
          varsAttempted += subRes.varsAttempted;
          if (subRes.runs.length) {
            groups.push(subRes.runs);
            varsRendered += Math.max(1, subRes.varsRendered);
            // Suppress EVERY variable rendered by the winning substitute (including inside macros, <choose>, or <group>)
            for (const sv of captured) {
              ctx.suppressedVars.add(sv);
              if (prevCapture) prevCapture.add(sv);
            }
            if (candidate.attrs?.variable) {
              for (const sv of candidate.attrs.variable.trim().split(/\s+/)) {
                ctx.suppressedVars.add(sv);
                if (prevCapture) prevCapture.add(sv);
              }
            }
            break;
          }
        }
      } finally {
        ctx.substituteCapture = prevCapture;
        ctx.inheritedNamesKids = prevInherited;
      }
    }

    const namesDelimiter =
      attrs.delimiter ??
      ctx.sectionAttrs?.['names-delimiter'] ??
      ctx.style.rootAttrs?.['names-delimiter'] ??
      ', ';
    const joined = joinRunGroups(groups, namesDelimiter, ctx.locale.punctuationInQuote);
    return {
      runs: wrapAffixes(joined, attrs, ctx.locale),
      varsAttempted: Math.max(1, varsAttempted),
      varsRendered,
    };
  }

  if (tag === 'date') {
    const varName = attrs.variable;
    if (!varName || ctx.suppressedVars.has(varName)) {
      return { runs: [], varsAttempted: 1, varsRendered: 0 };
    }
    const dateVal = item[varName];
    if (!dateVal || typeof dateVal !== 'object') {
      return { runs: [], varsAttempted: 1, varsRendered: 0 };
    }
    const parts = children.filter((c) => c.tag === 'date-part');
    const implicitSuffix =
      varName === 'issued' && ctx.yearSuffix && !ctx.style.hasExplicitYearSuffix && !ctx.yearSuffixApplied
        ? ctx.yearSuffix
        : '';
    let runs = [];
    if (Array.isArray(dateVal['date-parts']) && dateVal['date-parts'].length) {
      if (dateVal['date-parts'].length >= 2) {
        const startRuns = formatDateTuple(dateVal['date-parts'][0], parts, attrs, ctx.locale, '');
        const endRuns = formatDateTuple(dateVal['date-parts'][1], parts, attrs, ctx.locale, implicitSuffix);
        // From July to August of one year is one year where only the year is asked for.
        const alike = runsToText(startRuns) === runsToText(formatDateTuple(dateVal['date-parts'][1], parts, attrs, ctx.locale, ''));
        runs = alike ? endRuns : joinRunGroups([startRuns, endRuns], '–', ctx.locale.punctuationInQuote);
      } else {
        runs = formatDateTuple(dateVal['date-parts'][0], parts, attrs, ctx.locale, implicitSuffix);
      }
      if (implicitSuffix) ctx.yearSuffixApplied = true;
    } else if (typeof dateVal.literal === 'string' && dateVal.literal.trim() && (attrs.form || !parts.length || parts.some((p) => p.attrs?.name === 'year'))) {
      // A date in words is told once, with the year, and not again where its month and day are asked for.
      runs = makeRun(dateVal.literal.trim() + implicitSuffix);
      if (implicitSuffix) ctx.yearSuffixApplied = true;
    }

    if (!runs.length) {
      return { runs: [], varsAttempted: 1, varsRendered: 0 };
    }
    printedInPlace(varName, ctx);
    return {
      runs: wrapAffixes(runs, attrs, ctx.locale, item),
      varsAttempted: 1,
      varsRendered: 1,
    };
  }

  if (tag === 'number') {
    const varName = attrs.variable;
    const raw = varName && !ctx.suppressedVars.has(varName) ? resolveVariable(item, varName, ctx) : '';
    if (!raw) return { runs: [], varsAttempted: 1, varsRendered: 0 };
    let formatted = String(raw).trim();
    const numMatch = /^\d+/.exec(formatted);
    if (numMatch) {
      const n = Number(numMatch[0]);
      if (attrs.form === 'ordinal' || attrs.form === 'long-ordinal') {
        formatted = formatOrdinal(n);
      } else if (attrs.form === 'roman') {
        formatted = toRoman(n);
      }
    }
    printedInPlace(varName, ctx);
    return {
      runs: wrapAffixes(makeRun(formatted), attrs, ctx.locale),
      varsAttempted: 1,
      varsRendered: 1,
    };
  }

  if (tag === 'label') {
    const varName = attrs.variable;
    if (!varName) return { runs: [], varsAttempted: 0, varsRendered: 0 };
    // The word goes where its number goes: "11th ed." in the author's place leaves no "ed." behind.
    const elsewhere = ctx.suppressedVars.has(varName) && !ctx.substituteCapture?.has(varName);
    const val = elsewhere ? '' : resolveVariable(item, varName, ctx);
    if (!val) return { runs: [], varsAttempted: 1, varsRendered: 0 };
    const termName = varName === 'locator' ? (ctx.citeItem?.label || 'page') : varName;
    const pluralAttr = attrs.plural || 'contextual';
    const plural =
      pluralAttr === 'always'
        ? true
        : (pluralAttr === 'never'
          ? false
          : Boolean((varName === 'locator' && ctx.citeItem?.locatorPlural) || isPluralLocatorOrPage(val)));
    const term = lookupTerm(ctx.locale, termName, attrs.form || 'long', plural);
    if (!term) return { runs: [], varsAttempted: 1, varsRendered: 0 };
    return {
      runs: wrapAffixes(makeRun(term), attrs, ctx.locale),
      varsAttempted: 1,
      varsRendered: 1,
    };
  }

  if (tag === 'choose') {
    const expanded = expandTransparentNodes([el], item, ctx);
    return renderSequence(expanded, item, ctx, '');
  }

  if (tag === 'group') {
    const res = renderSequence(children, item, ctx, attrs.delimiter || '');
    if (res.varsAttempted > 0 && res.varsRendered === 0) {
      return { runs: [], varsAttempted: res.varsAttempted, varsRendered: 0 };
    }
    return {
      runs: wrapAffixes(res.runs, attrs, ctx.locale, item),
      varsAttempted: res.varsAttempted,
      varsRendered: res.varsRendered,
    };
  }

  return { runs: [], varsAttempted: 0, varsRendered: 0 };
}

// A number that brings its word along ("Vol. 2") does not get it twice from the term before it.
const SAID_ALREADY = {
  volume: /^(?:vols?|volumes?)(?:\.\s*|\s+)(?=\S)/i,
  issue: /^(?:nos?|nrs?|numbers?|issues?)(?:\.\s*|\s+)(?=\S)/i,
  number: /^(?:nos?|nrs?|numbers?)(?:\.\s*|\s+)(?=\S)/i,
};

function renderSequence(nodes, item, ctx, delimiter = '', { secondFieldAlign = false } = {}) {
  const expanded = expandTransparentNodes(nodes, item, ctx);
  const renderedParts = [];
  let varsAttempted = 0;
  let varsRendered = 0;

  for (const child of expanded) {
    const res = renderNode(child, item, ctx);
    varsAttempted += res.varsAttempted;
    varsRendered += res.varsRendered;
    if (res.runs.length) {
      const word = SAID_ALREADY[renderedParts.at(-1)?.term];
      if (word?.test(res.runs[0].text)) res.runs = [{ ...res.runs[0], text: res.runs[0].text.replace(word, '') }, ...res.runs.slice(1)];
      renderedParts.push({ runs: res.runs, display: child.attrs?.display || '', term: child.tag === 'text' ? child.attrs?.term : '' });
    }
  }

  const out = [];
  let prevDisplay = '';
  for (let pi = 0; pi < renderedParts.length; pi++) {
    const part = renderedParts[pi];
    if (out.length) {
      if (delimiter) {
        appendSmartText(out, delimiter, ctx.locale.punctuationInQuote);
      } else if (
        (secondFieldAlign && pi === 1) ||
        prevDisplay === 'left-margin' ||
        part.display === 'right-inline' ||
        prevDisplay === 'block' ||
        part.display === 'block' ||
        part.display === 'indent'
      ) {
        const [, pLast] = getLastTwoChars(out);
        const nFirst = part.runs[0]?.text?.[0] || '';
        if (pLast && !/\s/.test(pLast) && nFirst && !/\s/.test(nFirst)) {
          appendSmartText(out, ' ', ctx.locale.punctuationInQuote);
        }
      }
    }
    for (const run of part.runs) {
      appendSmartRun(out, run, ctx.locale.punctuationInQuote);
    }
    prevDisplay = part.display;
  }

  return {
    runs: out,
    varsAttempted,
    varsRendered,
  };
}

// ---------------------------------------------------------------------------
// Public CSL Processor API
// ---------------------------------------------------------------------------

function extractSortKey(sortEl, item, ctx) {
  if (!sortEl) return '';
  const parts = [];
  for (const keyEl of sortEl.children) {
    if (keyEl.tag !== 'key') continue;
    const savedSuppressed = new Set(ctx.suppressedVars);
    ctx.suppressedVars = new Set();
    let val = '';
    if (keyEl.attrs.macro) {
      const mNodes = ctx.style.macros.get(keyEl.attrs.macro) || [];
      val = runsToText(renderSequence(mNodes, item, ctx, '').runs);
    } else if (keyEl.attrs.variable) {
      const raw = keyEl.attrs.variable === 'citation-number' ? ctx.citationNumber : item[keyEl.attrs.variable];
      if (raw && typeof raw === 'object' && Array.isArray(raw['date-parts'])) {
        const y = raw['date-parts'][0]?.[0];
        val = y != null ? String(y).padStart(6, '0') : '';
      } else if (typeof raw === 'string' || typeof raw === 'number') {
        val = String(raw);
      }
    }
    ctx.suppressedVars = savedSuppressed;
    parts.push({
      // A title stands under its first letter, whether the style sets it in quotation marks or not.
      val: val.toLowerCase().replace(/["“”„‟«»‹›]|^\s*[‘‚']/g, '').trim(),
      desc: keyEl.attrs.sort === 'descending',
    });
  }
  return parts;
}

const SORT_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function compareSortKeys(a, b) {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i]?.val ?? '';
    const bv = b[i]?.val ?? '';
    const cmp = SORT_COLLATOR.compare(av, bv);
    if (cmp !== 0) return a[i]?.desc ? -cmp : cmp;
  }
  return 0;
}

function authorGroupKey(item) {
  return (item.author || item.editor || [])
    .map((n) => (n.family || n.literal || '').toLowerCase())
    .join('|');
}

/**
 * Create a CSL engine instance for a compiled style, a map of sources, and optional locale XML.
 * `citedIds` (optional iterable) restricts year-suffix and author-title disambiguation strictly
 * to works actually cited in the manuscript, never leaking uncited library entries.
 */
export function createCslProcessor({
  styleXml,
  styleId = 'custom',
  sources = new Map(),
  localeXml = null,
  citedIds = null,
}) {
  const style = compileCslStyle(styleXml, styleId);
  const baseLocale = localeXml ? mergeLocales(getDefaultLocale(), parseLocaleXml(localeXml)) : getDefaultLocale();
  const locale = mergeLocales(baseLocale, style.styleLocale);

  const sourceMap = new Map();
  const canonicalById = new Map();
  const rawList = sources instanceof Map
    ? [...sources.entries()]
    : (Array.isArray(sources) ? sources : Object.values(sources || {})).filter(Boolean).map((s) => [s.id, s]);

  for (const [k, s] of rawList) {
    if (!s || typeof s !== 'object') continue;
    const cid = s.id || k;
    canonicalById.set(cid, s);
    sourceMap.set(k, s);
    sourceMap.set(cid, s);
    if (typeof s['citation-key'] === 'string' && s['citation-key'].trim() && !sourceMap.has(s['citation-key'].trim())) {
      sourceMap.set(s['citation-key'].trim(), s);
    }
  }

  function resolveSource(key) {
    return sourceMap.get(key) || null;
  }

  // Scope disambiguation strictly to canonical cited IDs when provided
  const disambigScopeIds = citedIds
    ? [...new Set([...citedIds].map((k) => resolveSource(k)?.id).filter(Boolean))]
    : [...canonicalById.keys()];

  const citeLayoutEl = style.citation?.children.find((c) => c.tag === 'layout') || null;
  const citeSectionAttrs = style.citation?.attrs || {};

  const shortTitles = partShortTitles(disambigScopeIds.map((id) => canonicalById.get(id)).filter(Boolean));
  const yearSuffixMap = new Map();
  const disambiguateIds = new Set();
  const extraEtAlMap = new Map();
  const expandGivenMap = new Map();

  function previewCiteText(id, overrides = {}) {
    const item = canonicalById.get(id);
    if (!item || !citeLayoutEl) return '';
    const ctx = {
      style,
      locale,
      shortTitles,
      sectionAttrs: citeSectionAttrs,
      citeItem: { key: id, sourceId: id, locator: '', label: 'page' },
      position: 'first',
      suppressAuthor: false,
      citationNumber: null,
      firstReferenceNoteNumber: null,
      yearSuffix: overrides.yearSuffix ?? (yearSuffixMap.get(id) || ''),
      yearSuffixApplied: false,
      extraEtAlUseFirst: overrides.extraEtAlUseFirst ?? (extraEtAlMap.get(id) || 0),
      expandGivenNames: overrides.expandGivenNames ?? (expandGivenMap.get(id) || null),
      suppressedVars: new Set(),
      textForm: 'long',
      currentNamesVar: '',
      labelBeforeName: false,
      disambiguate: overrides.disambiguate ?? disambiguateIds.has(id),
      macroDepth: 0,
      substituteCapture: null,
      inheritedNamesKids: null,
    };
    return runsToText(renderSequence(citeLayoutEl.children, item, ctx, '').runs).trim();
  }

  function findCollisionGroups(ids) {
    const buckets = new Map();
    for (const id of ids) {
      const txt = previewCiteText(id);
      if (!txt) continue;
      if (!buckets.has(txt)) buckets.set(txt, []);
      buckets.get(txt).push(id);
    }
    return [...buckets.values()].filter((g) => g.length >= 2);
  }

  const wantsAddNames = citeSectionAttrs['disambiguate-add-names'] === 'true';
  const wantsAddGiven = citeSectionAttrs['disambiguate-add-givenname'] === 'true';
  const wantsAddYearSuffix = citeSectionAttrs['disambiguate-add-year-suffix'] === 'true';
  const wantsDisambigCond =
    citeSectionAttrs['disambiguate-add-title'] === 'true' || style.hasDisambiguateCondition;

  if (disambigScopeIds.length >= 2 && (wantsAddNames || wantsAddGiven || wantsAddYearSuffix || wantsDisambigCond)) {
    // Step 1: disambiguate-add-names (expand et al. counts for colliding multi-author works,
    // rolling back any item whose added names fail to reduce its collision group)
    if (wantsAddNames) {
      function bucketSizes(ids) {
        const counts = new Map();
        const textById = new Map();
        for (const id of ids) {
          const txt = previewCiteText(id);
          textById.set(id, txt);
          if (txt) counts.set(txt, (counts.get(txt) || 0) + 1);
        }
        const sizes = new Map();
        for (const id of ids) {
          const txt = textById.get(id);
          sizes.set(id, txt ? counts.get(txt) : 1);
        }
        return sizes;
      }

      const bestExtra = new Map();
      const bestGroupSize = bucketSizes(disambigScopeIds);
      let maxAuthors = 0;
      for (const id of disambigScopeIds) {
        bestExtra.set(id, 0);
        const item = canonicalById.get(id);
        const n = (item?.author || item?.editor || []).length;
        if (n > maxAuthors) maxAuthors = n;
      }
      const maxSteps = Math.min(Math.max(maxAuthors, 1), 32);

      for (let step = 1; step <= maxSteps; step++) {
        const cols = findCollisionGroups(disambigScopeIds);
        if (!cols.length) break;
        const expandedIds = [];
        for (const group of cols) {
          for (const id of group) {
            const item = canonicalById.get(id);
            const authorCount = (item?.author || item?.editor || []).length;
            if (authorCount > 1 && (extraEtAlMap.get(id) || 0) < authorCount) {
              extraEtAlMap.set(id, step);
              expandedIds.push(id);
            }
          }
        }
        if (!expandedIds.length) break;
        const nextSizes = bucketSizes(disambigScopeIds);
        for (const id of expandedIds) {
          const sz = nextSizes.get(id) ?? 1;
          if (sz < (bestGroupSize.get(id) ?? Infinity)) {
            bestGroupSize.set(id, sz);
            bestExtra.set(id, step);
          }
        }
      }

      // Restore the smallest extraEtAl count that actually reduced each item's collision group
      extraEtAlMap.clear();
      for (const [id, extra] of bestExtra.entries()) {
        if (extra > 0) extraEtAlMap.set(id, extra);
      }
    }

    // Step 2: disambiguate-add-givenname (expand initials / full given name for colliding authors)
    if (wantsAddGiven) {
      const cols = findCollisionGroups(disambigScopeIds);
      for (const group of cols) {
        const distinctGivens = new Set(
          group.map((id) => canonicalById.get(id)?.author?.[0]?.given || '').filter(Boolean)
        );
        if (distinctGivens.size >= 2) {
          for (const id of group) expandGivenMap.set(id, 'initials');
          const stillColliding = findCollisionGroups(group);
          if (stillColliding.length) {
            for (const id of group) expandGivenMap.set(id, 'full');
          }
        }
      }
    }

    // Step 3: <if disambiguate="true"> / disambiguate-add-title (e.g. MLA short titles)
    if (wantsDisambigCond) {
      const cols = findCollisionGroups(disambigScopeIds);
      for (const group of cols) {
        for (const id of group) disambiguateIds.add(id);
      }
    }

    // Step 4: disambiguate-add-year-suffix (same rendered citation, e.g. same author + same year)
    if (wantsAddYearSuffix) {
      const cols = findCollisionGroups(disambigScopeIds);
      for (const group of cols) {
        const sorted = [...group].sort((a, b) =>
          (canonicalById.get(a)?.title || '').localeCompare(canonicalById.get(b)?.title || '')
        );
        sorted.forEach((id, idx) => {
          yearSuffixMap.set(id, String.fromCharCode(97 + (idx % 26)));
        });
      }
    }
  }

  const seenIds = new Set();
  const citedOrder = [];
  const citationNumberMap = new Map();
  const firstNoteNumberMap = new Map();
  let lastSingleCite = null; // { id, locator, label, suffix }

  function count(id) {
    if (citationNumberMap.has(id)) return;
    citedOrder.push(id);
    citationNumberMap.set(id, citedOrder.length);
  }

  // Notes are numbered from 1 in every chapter. A style that sends the reader back to a note by its number ("n 3") can
  // mean only a note of the same chapter, so there a work is cited in full the first time in each chapter.
  const pointsToNotes = style.isNoteStyle && String(styleXml || '').includes('first-reference-note-number');
  function startChapter() {
    if (!pointsToNotes) return;
    seenIds.clear();
    firstNoteNumberMap.clear();
    lastSingleCite = null;
  }

  function recordClusterHistory(clusterItems, { noteNumber = null } = {}) {
    for (const citeItem of clusterItems) {
      const item = resolveSource(citeItem.key);
      if (!item) continue;
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        count(item.id);
        if (noteNumber != null && !firstNoteNumberMap.has(item.id)) {
          firstNoteNumberMap.set(item.id, noteNumber);
        }
      }
    }
    if (clusterItems.length === 1) {
      const single = resolveSource(clusterItems[0].key);
      if (single) {
        lastSingleCite = {
          id: single.id,
          locator: clusterItems[0].locator || '',
          label: clusterItems[0].label || 'page',
          suffix: clusterItems[0].suffix || '',
        };
        return;
      }
    }
    lastSingleCite = null;
  }

  /** unread: nobody comes past this citation, so the ones after it are written as if it were not there. */
  function formatCitationCluster(clusterItems, { unread = false, ...options } = {}) {
    if (!unread) return formatCluster(clusterItems, options);
    const seen = [...seenIds], notes = [...firstNoteNumberMap], last = lastSingleCite, counted = citedOrder.length;
    const out = formatCluster(clusterItems, options);
    seenIds.clear();
    for (const id of seen) seenIds.add(id);
    firstNoteNumberMap.clear();
    for (const [id, n] of notes) firstNoteNumberMap.set(id, n);
    lastSingleCite = last;
    for (const id of citedOrder.splice(counted)) citationNumberMap.delete(id);
    return out;
  }

  function formatCluster(clusterItems, { inText = false, noteNumber = null, within = false } = {}) { // within: in the middle of a note of the person's own
    const layoutEl = style.citation?.children.find((c) => c.tag === 'layout') || null;
    const sectionAttrs = style.citation?.attrs || {};
    const renderedItems = [];

    for (const citeItem of clusterItems) {
      const item = resolveSource(citeItem.key);
      if (!item) {
        renderedItems.push(makeRun(`[?${citeItem.key}]`));
        continue;
      }

      const alreadySeen = seenIds.has(item.id);
      if (!alreadySeen) {
        seenIds.add(item.id);
        count(item.id);
        if (noteNumber != null && !firstNoteNumberMap.has(item.id)) {
          firstNoteNumberMap.set(item.id, noteNumber);
        }
      }

      // Exact CSL 1.0.2 position semantics:
      // - Never emit bare 'ibid' after a citation that carried a locator OR an unparsed suffix,
      //   because bare 'Ibid.' implies the exact previously cited page/passage.
      let position = 'first';
      if (clusterItems.length === 1 && lastSingleCite && lastSingleCite.id === item.id) {
        const curLoc = citeItem.locator || '';
        const curLbl = citeItem.label || 'page';
        const curSuf = citeItem.suffix || '';
        const prevHadQualifier = Boolean(lastSingleCite.locator || lastSingleCite.suffix);
        if (curLoc) {
          position = (curLoc === lastSingleCite.locator && curLbl === lastSingleCite.label && !lastSingleCite.suffix && !curSuf)
            ? 'ibid'
            : 'ibid-with-locator';
        } else if (!prevHadQualifier) {
          position = 'ibid';
        } else {
          position = 'subsequent';
        }
      } else if (alreadySeen) {
        position = 'subsequent';
      }

      const suppressAuthor = Boolean(citeItem.suppressAuthor || (inText && !style.isNoteStyle));

      const ctx = {
        style,
        locale,
        shortTitles,
        sectionAttrs,
        citeItem,
        position,
        suppressAuthor,
        citationNumber: citationNumberMap.get(item.id),
        firstReferenceNoteNumber: firstNoteNumberMap.get(item.id) ?? null,
        yearSuffix: yearSuffixMap.get(item.id) || '',
        yearSuffixApplied: false,
        extraEtAlUseFirst: extraEtAlMap.get(item.id) || 0,
        expandGivenNames: expandGivenMap.get(item.id) || null,
        suppressedVars: new Set(),
        textForm: 'long',
        currentNamesVar: '',
        labelBeforeName: false,
        disambiguate: disambiguateIds.has(item.id),
        macroDepth: 0,
        substituteCapture: null,
        inheritedNamesKids: null,
      };

      let itemBody = layoutEl
        ? renderSequence(layoutEl.children, item, ctx, '').runs
        : makeRun(item.title || item.id);

      // In note styles, a note beginning with lowercase "ibid" capitalizes its opening word
      if (style.isNoteStyle && renderedItems.length === 0 && !citeItem.prefix && itemBody.length) {
        if (/^ibid\b/.test(itemBody[0].text)) {
          itemBody = [{ ...itemBody[0], text: itemBody[0].text[0].toUpperCase() + itemBody[0].text.slice(1) }, ...itemBody.slice(1)];
        }
      }

      const pieces = [];
      // A note begins with a capital: "see Ong" is "See Ong" there.
      const opens = style.isNoteStyle && !within && renderedItems.length === 0;
      if (citeItem.prefix) pieces.push(makeRun((opens ? citeItem.prefix.replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : citeItem.prefix) + ' '));
      if (itemBody.length) pieces.push(itemBody);
      if (citeItem.suffix) {
        const sep = /^[,.;:!?]/.test(citeItem.suffix) ? '' : ', ';
        pieces.push(makeRun(sep + citeItem.suffix));
      }
      renderedItems.push(joinRunGroups(pieces, '', locale.punctuationInQuote));
    }

    if (clusterItems.length === 1) {
      const single = resolveSource(clusterItems[0].key);
      if (single) {
        lastSingleCite = {
          id: single.id,
          locator: clusterItems[0].locator || '',
          label: clusterItems[0].label || 'page',
          suffix: clusterItems[0].suffix || '',
        };
      } else {
        lastSingleCite = null;
      }
    } else {
      lastSingleCite = null;
    }

    const delimiter = layoutEl?.attrs?.delimiter ?? '; ';
    let innerRuns;
    if (
      sectionAttrs.collapse === 'citation-number' &&
      renderedItems.length >= 3 &&
      clusterItems.every((ci) => !ci.prefix && !ci.suffix && !ci.locator && resolveSource(ci.key))
    ) {
      // Collapse consecutive runs of >= 3 citation numbers (e.g. [4], [2], [1], [3] -> [1]–[4])
      const numbered = renderedItems.map((runs, idx) => ({
        num: citationNumberMap.get(resolveSource(clusterItems[idx].key).id),
        runs,
      }));
      const citeSortEl = style.citation?.children.find((c) => c.tag === 'sort');
      if (citeSortEl) {
        numbered.sort((a, b) => a.num - b.num);
      }
      const collapsedGroups = [];
      let i = 0;
      while (i < numbered.length) {
        let j = i;
        while (j + 1 < numbered.length && numbered[j + 1].num === numbered[j].num + 1) {
          j += 1;
        }
        if (j - i >= 2) {
          collapsedGroups.push(
            joinRunGroups([numbered[i].runs, numbered[j].runs], '–', locale.punctuationInQuote)
          );
        } else {
          for (let k = i; k <= j; k++) collapsedGroups.push(numbered[k].runs);
        }
        i = j + 1;
      }
      innerRuns = joinRunGroups(collapsedGroups, delimiter, locale.punctuationInQuote);
    } else {
      innerRuns = joinRunGroups(renderedItems, delimiter, locale.punctuationInQuote);
    }
    if (layoutEl) {
      innerRuns = wrapAffixes(innerRuns, layoutEl.attrs, locale);
    }

    if (inText && !style.isNoteStyle && clusterItems.length === 1) {
      const item = resolveSource(clusterItems[0].key);
      if (item) {
        const authorMacro = style.macros.get('author-short');
        const ctx = {
          style,
          locale,
          shortTitles,
          sectionAttrs,
          citeItem: clusterItems[0],
          position: 'first',
          suppressAuthor: false,
          citationNumber: citationNumberMap.get(item.id),
          yearSuffix: yearSuffixMap.get(item.id) || '',
          suppressedVars: new Set(),
          textForm: 'long',
          currentNamesVar: '',
          labelBeforeName: false,
          disambiguate: disambiguateIds.has(item.id),
          macroDepth: 0,
        };
        const authorRuns = authorMacro
          ? renderSequence(authorMacro, item, ctx, '').runs
          : makeRun((item.author?.[0]?.family || item.title || item.id));
        if (authorRuns.length) {
          innerRuns = joinRunGroups([authorRuns, innerRuns], ' ', locale.punctuationInQuote);
        }
      }
    }

    const runs = coalesceRuns(innerRuns);
    return {
      runs,
      text: runsToText(runs),
      html: runsToHtml(runs),
    };
  }

  const styleUsesCitationNumber = /citation-number/.test(String(styleXml || ''));

  function formatBibliography(ids = null, { entryCacheScope = null } = {}) {
    const bibEl = style.bibliography;
    const layoutEl = bibEl?.children.find((c) => c.tag === 'layout') || null;
    const sortEl = bibEl?.children.find((c) => c.tag === 'sort') || null;
    const sectionAttrs = bibEl?.attrs || {};

    const targetIds = Array.isArray(ids) ? ids : citedOrder;
    const uniqueItems = [];
    const seen = new Set();
    for (const rawId of targetIds) {
      const item = resolveSource(rawId);
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      uniqueItems.push(item);
    }

    const baseCtx = {
      style,
      locale,
      shortTitles,
      sectionAttrs,
      citeItem: null,
      position: null,
      suppressAuthor: false,
      citationNumber: null,
      yearSuffix: '',
      yearSuffixApplied: false,
      extraEtAlUseFirst: 0,
      expandGivenNames: null,
      suppressedVars: new Set(),
      textForm: 'long',
      currentNamesVar: '',
      labelBeforeName: false,
      disambiguate: false,
      macroDepth: 0,
    };

    const secondFieldAlign = Boolean(sectionAttrs['second-field-align']);
    // In the order they are cited, unless the style sorts them. A work cited only where nobody comes is numbered after
    // the ones that are read.
    let next = citedOrder.length;
    const numbers = new Map(uniqueItems.map((item) => [item.id, citationNumberMap.get(item.id) || (citedOrder.length ? ++next : null)]));
    uniqueItems.sort((a, b) => numbers.get(a.id) - numbers.get(b.id));
    const prepared = uniqueItems.map((item) => {
      const citNum = numbers.get(item.id);
      const ySuf = yearSuffixMap.get(item.id) || '';
      const cacheKey = entryCacheScope
        ? `${entryCacheScope}\0${item.id}\0${ySuf}\0${styleUsesCitationNumber ? (citNum || 0) : 0}`
        : null;
      if (cacheKey) {
        const hit = BIB_ENTRY_CACHE.get(cacheKey);
        if (hit) return hit;
      }

      const sortCtx = { ...baseCtx, citationNumber: citNum, yearSuffix: ySuf, suppressedVars: new Set() };
      const sortKey = extractSortKey(sortEl, item, sortCtx);
      const ctx = {
        ...baseCtx,
        citationNumber: citNum,
        yearSuffix: ySuf,
        yearSuffixApplied: false,
        suppressedVars: new Set(),
        macroDepth: 0,
      };
      let runs = layoutEl
        ? renderSequence(layoutEl.children, item, ctx, '', { secondFieldAlign }).runs
        : makeRun(item.title || item.id);
      if (layoutEl) {
        runs = wrapAffixes(runs, layoutEl.attrs, locale, item);
      }
      runs = coalesceRuns(runs);
      const rec = {
        sortKey,
        entry: {
          id: item.id,
          runs,
          text: runsToText(runs),
          html: runsToHtml(runs),
        },
      };
      if (cacheKey) {
        if (BIB_ENTRY_CACHE.size >= MAX_BIB_ENTRY_CACHE) {
          BIB_ENTRY_CACHE.delete(BIB_ENTRY_CACHE.keys().next().value);
        }
        BIB_ENTRY_CACHE.set(cacheKey, rec);
      }
      return rec;
    });

    if (sortEl) {
      prepared.sort((a, b) => compareSortKeys(a.sortKey, b.sortKey));
    }

    // A style may say that a work is not listed (Chicago cites a dictionary in the notes alone). Then there is no line for it.
    return prepared.map((x) => x.entry).filter((entry) => entry.text.trim());
  }

  return {
    style: {
      id: styleId && styleId !== 'custom' ? styleId : style.id,
      title: style.title,
      class: style.styleClass,
      isNoteStyle: style.isNoteStyle,
    },
    startChapter,
    recordClusterHistory,
    formatCitationCluster,
    formatBibliography,
  };
}
