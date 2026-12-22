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
  processEntities: { enabled: true, maxTotalExpansions: 1000 },
});

const STYLE_CACHE = new Map();
const MAX_STYLE_CACHE = 64;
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

  const compiled = {
    id,
    title,
    styleClass,
    isNoteStyle: styleClass === 'note',
    rootAttrs,
    macros,
    citation,
    bibliography,
    styleLocale,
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

function applyTextCase(str, textCase) {
  if (!textCase || !str) return str;
  const s = String(str);
  if (textCase === 'lowercase') return s.toLowerCase();
  if (textCase === 'uppercase') return s.toUpperCase();
  if (textCase === 'capitalize-first') {
    return s.replace(/^(\s*["“‘(\[]*)([a-z\u00e0-\u00ff])/, (m, pre, ch) => pre + ch.toUpperCase());
  }
  if (textCase === 'capitalize-all') {
    return s.replace(/\b([a-z\u00e0-\u00ff])/g, (ch) => ch.toUpperCase());
  }
  if (textCase === 'title') {
    const minor = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'nor', 'of', 'on', 'or', 'per', 'so', 'the', 'to', 'up', 'yet']);
    return s.replace(/\b([A-Za-z\u00c0-\u00ff']+)\b/g, (word, _w, offset) => {
      if (offset > 0 && minor.has(word.toLowerCase())) return word.toLowerCase();
      return word[0].toUpperCase() + word.slice(1);
    });
  }
  if (textCase === 'sentence') {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return s;
}

function applyCaseToRuns(runs, textCase) {
  if (!textCase || !runs.length) return runs;
  if (textCase === 'capitalize-first') {
    let done = false;
    return runs.map((r) => {
      if (done || !r.text) return r;
      const nextText = applyTextCase(r.text, 'capitalize-first');
      if (nextText !== r.text || /[A-Za-z\u00c0-\u00ff]/.test(r.text)) done = true;
      return { ...r, text: nextText };
    });
  }
  return runs.map((r) => ({ ...r, text: applyTextCase(r.text, textCase) }));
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

function appendSmartRun(runs, run, punctuationInQuote) {
  if (!run || !run.text) return;
  let text = run.text;
  if (runs.length) {
    const [prevChar, pLast] = getLastTwoChars(runs);
    const nFirst = text[0];

    // Move comma/period inside closing American quotation mark if enabled,
    // and never insert ',' or '.' after '?' or '!' inside a closing quote.
    if (pLast === '”' && (nFirst === ',' || nFirst === '.')) {
      if (prevChar === nFirst || prevChar === '?' || prevChar === '!') {
        text = text.slice(1);
      } else if (punctuationInQuote) {
        const lastRun = runs[runs.length - 1];
        lastRun.text = lastRun.text.slice(0, -1) + nFirst + '”';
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

function wrapAffixes(runs, attrs, locale) {
  if (!runs.length) return [];
  let res = runs;
  if (attrs['strip-periods'] === 'true') {
    res = stripPeriodsFromRuns(res);
  }
  if (attrs['text-case']) {
    res = applyCaseToRuns(res, attrs['text-case']);
  }
  res = applyFormatToRuns(res, attrs);

  if (attrs.quotes === 'true') {
    const openQ = lookupTerm(locale, 'open-quote') || '“';
    const closeQ = lookupTerm(locale, 'close-quote') || '”';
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
  const parts = String(given).trim().split(/[\s-]+/).filter(Boolean);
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
  const etAlUseFirst = Number(
    (isSubsequent && attrs['et-al-subsequent-use-first']) ||
    attrs['et-al-use-first'] ||
    1
  );

  const delimiter = attrs.delimiter ?? ', ';
  const andAttr = attrs.and;
  const andWord = andAttr === 'symbol'
    ? (lookupTerm(ctx.locale, 'and', 'symbol') || '&')
    : (andAttr === 'text' ? (lookupTerm(ctx.locale, 'and', 'long') || 'and') : '');

  let truncated = false;
  let visible = list;
  if (etAlMin > 0 && list.length >= etAlMin) {
    visible = list.slice(0, Math.max(1, etAlUseFirst));
    truncated = true;
  }

  const formatted = visible.map((n, idx) => formatSingleName(n, attrs, idx === 0)).filter(Boolean);
  if (!formatted.length) return [];

  let nameRuns = [];
  if (truncated) {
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

function formatDateTuple(tuple, parts, dateElAttrs, locale) {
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
        val = dp.form === 'short' && year >= 1000 ? String(year).slice(-2) : formatYearNumber(year);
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
      val = dp.attrs.form === 'short' && year >= 1000
        ? String(year).slice(-2)
        : formatYearNumber(year);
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

function resolveVariable(item, name, ctx) {
  if (name === 'locator') return normalizePageRangeDashes(ctx.citeItem?.locator || '');
  if (name === 'page') return normalizePageRangeDashes(item.page || '');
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
    if (name === 'title') return shortTitleFallback(item.title);
  }
  const val = item[name];
  if (val == null) return '';
  if (typeof val === 'string' || typeof val === 'number') return String(val);
  return val;
}

function shortTitleFallback(title) {
  const s = String(title || '').trim();
  if (!s) return '';
  const beforeColon = s.split(/[:;]/)[0].trim();
  if (beforeColon && beforeColon.length <= 48) return beforeColon;
  const words = beforeColon.split(/\s+/);
  return words.slice(0, 4).join(' ');
}

function hasVariable(item, name, ctx) {
  if (ctx.suppressedVars.has(name)) return false;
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
    const cur = ctx.position || 'first';
    results.push(...positions.map((p) => {
      if (p === cur) return true;
      if (p === 'subsequent' && (cur === 'ibid' || cur === 'ibid-with-locator' || cur === 'near-note')) return true;
      if (p === 'ibid' && cur === 'ibid-with-locator') return true;
      return false;
    }));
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
        const runs = wrapAffixes(inner.runs, attrs, ctx.locale);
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
        return { runs: [], varsAttempted: 1, varsRendered: 0 };
      }
      if (ctx.substituteCapture) ctx.substituteCapture.add(attrs.variable);
      return {
        runs: wrapAffixes(makeRun(str), attrs, ctx.locale),
        varsAttempted: 1,
        varsRendered: 1,
      };
    }
    if (attrs.term) {
      const plural = attrs.plural === 'true';
      const termStr = lookupTerm(ctx.locale, attrs.term, attrs.form || 'long', plural);
      if (!termStr) return { runs: [], varsAttempted: 0, varsRendered: 0 };
      return {
        runs: wrapAffixes(makeRun(termStr), attrs, ctx.locale),
        varsAttempted: 0,
        varsRendered: 0,
      };
    }
    if (attrs.value !== undefined) {
      return {
        runs: wrapAffixes(makeRun(attrs.value), attrs, ctx.locale),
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

    for (const v of vars) {
      varsAttempted += 1;
      if (ctx.suppressedVars.has(v)) continue;
      if (ctx.suppressAuthor && v === 'author') continue;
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
    let runs = [];
    if (Array.isArray(dateVal['date-parts']) && dateVal['date-parts'].length) {
      if (dateVal['date-parts'].length >= 2) {
        const startRuns = formatDateTuple(dateVal['date-parts'][0], parts, attrs, ctx.locale);
        const endRuns = formatDateTuple(dateVal['date-parts'][1], parts, attrs, ctx.locale);
        runs = joinRunGroups([startRuns, endRuns], '–', ctx.locale.punctuationInQuote);
      } else {
        runs = formatDateTuple(dateVal['date-parts'][0], parts, attrs, ctx.locale);
      }
    } else if (typeof dateVal.literal === 'string' && dateVal.literal.trim()) {
      runs = makeRun(dateVal.literal.trim());
    }

    if (!runs.length) {
      return { runs: [], varsAttempted: 1, varsRendered: 0 };
    }
    return {
      runs: wrapAffixes(runs, attrs, ctx.locale),
      varsAttempted: 1,
      varsRendered: 1,
    };
  }

  if (tag === 'number') {
    const varName = attrs.variable;
    const raw = varName ? resolveVariable(item, varName, ctx) : '';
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
    return {
      runs: wrapAffixes(makeRun(formatted), attrs, ctx.locale),
      varsAttempted: 1,
      varsRendered: 1,
    };
  }

  if (tag === 'label') {
    const varName = attrs.variable;
    if (!varName) return { runs: [], varsAttempted: 0, varsRendered: 0 };
    const val = resolveVariable(item, varName, ctx);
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
      runs: wrapAffixes(res.runs, attrs, ctx.locale),
      varsAttempted: res.varsAttempted,
      varsRendered: res.varsRendered,
    };
  }

  return { runs: [], varsAttempted: 0, varsRendered: 0 };
}

function renderSequence(nodes, item, ctx, delimiter = '') {
  const expanded = expandTransparentNodes(nodes, item, ctx);
  const groups = [];
  let varsAttempted = 0;
  let varsRendered = 0;

  for (const child of expanded) {
    const res = renderNode(child, item, ctx);
    varsAttempted += res.varsAttempted;
    varsRendered += res.varsRendered;
    if (res.runs.length) {
      groups.push(res.runs);
    }
  }

  return {
    runs: joinRunGroups(groups, delimiter, ctx.locale.punctuationInQuote),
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
      const raw = item[keyEl.attrs.variable];
      if (raw && typeof raw === 'object' && Array.isArray(raw['date-parts'])) {
        const y = raw['date-parts'][0]?.[0];
        val = y != null ? String(y).padStart(6, '0') : '';
      } else if (typeof raw === 'string' || typeof raw === 'number') {
        val = String(raw);
      }
    }
    ctx.suppressedVars = savedSuppressed;
    parts.push({
      val: val.toLowerCase().trim(),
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

  // 1. Year-suffix disambiguation (same author + same year among cited works)
  const yearSuffixMap = new Map();
  if (style.citation?.attrs?.['disambiguate-add-year-suffix'] === 'true') {
    const groups = new Map();
    for (const id of disambigScopeIds) {
      const item = canonicalById.get(id);
      const aKey = authorGroupKey(item);
      const year = item.issued?.['date-parts']?.[0]?.[0];
      if (!aKey || year == null) continue;
      const gk = `${aKey}::${year}`;
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk).push(id);
    }
    for (const ids of groups.values()) {
      if (ids.length < 2) continue;
      ids.sort((a, b) => (canonicalById.get(a)?.title || '').localeCompare(canonicalById.get(b)?.title || ''));
      ids.forEach((id, idx) => {
        yearSuffixMap.set(id, String.fromCharCode(97 + (idx % 26)));
      });
    }
  }

  // 2. Title disambiguation (e.g. MLA: same author across >= 2 cited works)
  const disambiguateIds = new Set();
  if (style.citation?.attrs?.['disambiguate-add-title'] === 'true') {
    const byAuthor = new Map();
    for (const id of disambigScopeIds) {
      const item = canonicalById.get(id);
      const aKey = authorGroupKey(item);
      if (!aKey) continue;
      if (!byAuthor.has(aKey)) byAuthor.set(aKey, []);
      byAuthor.get(aKey).push(id);
    }
    for (const ids of byAuthor.values()) {
      if (ids.length >= 2) {
        for (const id of ids) disambiguateIds.add(id);
      }
    }
  }

  const seenIds = new Set();
  const citedOrder = [];
  const citationNumberMap = new Map();
  const firstNoteNumberMap = new Map();
  let lastSingleCite = null; // { id, locator, label, suffix }

  function recordClusterHistory(clusterItems, { noteNumber = null } = {}) {
    for (const citeItem of clusterItems) {
      const item = resolveSource(citeItem.key);
      if (!item) continue;
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        citedOrder.push(item.id);
        citationNumberMap.set(item.id, citedOrder.length);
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

  function formatCitationCluster(clusterItems, { inText = false, noteNumber = null } = {}) {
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
        citedOrder.push(item.id);
        citationNumberMap.set(item.id, citedOrder.length);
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
        sectionAttrs,
        citeItem,
        position,
        suppressAuthor,
        citationNumber: citationNumberMap.get(item.id),
        firstReferenceNoteNumber: firstNoteNumberMap.get(item.id) ?? null,
        yearSuffix: yearSuffixMap.get(item.id) || '',
        suppressedVars: new Set(),
        textForm: 'long',
        currentNamesVar: '',
        labelBeforeName: false,
        disambiguate: disambiguateIds.has(item.id),
        macroDepth: 0,
        substituteCapture: null,
        inheritedNamesKids: null,
      };

      const itemBody = layoutEl
        ? renderSequence(layoutEl.children, item, ctx, '').runs
        : makeRun(item.title || item.id);

      const pieces = [];
      if (citeItem.prefix) pieces.push(makeRun(citeItem.prefix + ' '));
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
    let innerRuns = joinRunGroups(renderedItems, delimiter, locale.punctuationInQuote);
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

  function formatBibliography(ids = null) {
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
      sectionAttrs,
      citeItem: null,
      position: 'first',
      suppressAuthor: false,
      citationNumber: null,
      yearSuffix: '',
      suppressedVars: new Set(),
      textForm: 'long',
      currentNamesVar: '',
      labelBeforeName: false,
      disambiguate: false,
      macroDepth: 0,
    };

    const withSortKeys = uniqueItems.map((item) => ({
      item,
      sortKey: extractSortKey(sortEl, item, baseCtx),
    }));

    if (sortEl) {
      withSortKeys.sort((a, b) => compareSortKeys(a.sortKey, b.sortKey));
    }

    return withSortKeys.map(({ item }) => {
      const ctx = {
        ...baseCtx,
        citationNumber: citationNumberMap.get(item.id) || null,
        yearSuffix: yearSuffixMap.get(item.id) || '',
        suppressedVars: new Set(),
        macroDepth: 0,
      };
      let runs = layoutEl
        ? renderSequence(layoutEl.children, item, ctx, '').runs
        : makeRun(item.title || item.id);
      if (layoutEl) {
        runs = wrapAffixes(runs, layoutEl.attrs, locale);
      }
      runs = coalesceRuns(runs);
      return {
        id: item.id,
        runs,
        text: runsToText(runs),
        html: runsToHtml(runs),
      };
    });
  }

  return {
    style: {
      id: styleId && styleId !== 'custom' ? styleId : style.id,
      title: style.title,
      class: style.styleClass,
      isNoteStyle: style.isNoteStyle,
    },
    recordClusterHistory,
    formatCitationCluster,
    formatBibliography,
  };
}
