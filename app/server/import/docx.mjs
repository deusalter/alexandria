import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import { parseDocument } from 'htmlparser2';
import {
  httpError,
  stripSoftHyphens,
  collapseProseWhitespace,
  detectDirection,
  computeSourceHash,
  inspectAndSanitizeImage,
  sanitizeAssetFilename,
  normalizeRanges,
  decodeTextBuffer,
  cleanHeadingTitle,
  splitBlocksIntoChapters,
  finalizeDocumentWork,
  SCENE_BREAK_TEXT_RE,
  safeResolve,
} from './common.mjs';

const flatXmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
});

function toArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function normalizeZipPath(p) {
  let s = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  try {
    s = decodeURIComponent(s);
  } catch {
    // keep raw
  }
  return path.posix.normalize(s).replace(/^\/+/, '');
}

function getZipEntry(zip, entryPath) {
  const norm = normalizeZipPath(entryPath);
  const direct = zip.getEntry(norm);
  if (direct) return direct;
  const lower = norm.toLowerCase();
  for (const e of zip.getEntries()) {
    if (normalizeZipPath(e.entryName).toLowerCase() === lower) {
      return e;
    }
  }
  return null;
}

function readZipText(zip, entryPath) {
  const entry = getZipEntry(zip, entryPath);
  if (!entry) return null;
  return decodeTextBuffer(entry.getData());
}

function readZipBuffer(zip, entryPath) {
  const entry = getZipEntry(zip, entryPath);
  if (!entry) return null;
  return entry.getData();
}

// ---------- XML DOM Helpers (htmlparser2 xmlMode) ----------

function isEl(node) {
  return Boolean(node && node.type === 'tag');
}

function localTag(node) {
  if (!isEl(node)) return '';
  const name = String(node.name || '');
  const idx = name.indexOf(':');
  return (idx >= 0 ? name.slice(idx + 1) : name).toLowerCase();
}

function getXmlAttr(node, targetLocal) {
  if (!node || !node.attribs) return undefined;
  const want = targetLocal.toLowerCase();
  for (const [k, v] of Object.entries(node.attribs)) {
    const kl = k.toLowerCase();
    const local = kl.includes(':') ? kl.slice(kl.indexOf(':') + 1) : kl;
    if (kl === want || local === want) return String(v);
  }
  return undefined;
}

function childElements(node, tagFilter = null) {
  if (!node || !node.children) return [];
  const out = [];
  for (const ch of node.children) {
    if (!isEl(ch)) continue;
    if (!tagFilter || localTag(ch) === tagFilter) out.push(ch);
  }
  return out;
}

function findFirstChild(node, tag) {
  if (!node || !node.children) return null;
  for (const ch of node.children) {
    if (isEl(ch) && localTag(ch) === tag) return ch;
  }
  return null;
}

function findFirstDescendant(node, tag) {
  if (!node || !node.children) return null;
  for (const ch of node.children) {
    if (!isEl(ch)) continue;
    if (localTag(ch) === tag) return ch;
    const deeper = findFirstDescendant(ch, tag);
    if (deeper) return deeper;
  }
  return null;
}

function findAllDescendants(node, tag, out = []) {
  if (!node || !node.children) return out;
  for (const ch of node.children) {
    if (!isEl(ch)) continue;
    if (localTag(ch) === tag) out.push(ch);
    findAllDescendants(ch, tag, out);
  }
  return out;
}

function textContentRaw(node) {
  if (!node) return '';
  if (node.type === 'text') return node.data || '';
  if (!node.children) return '';
  return node.children.map(textContentRaw).join('');
}

function readOoxmlToggle(parentNode, tag) {
  const el = findFirstChild(parentNode, tag);
  if (!el) return undefined;
  const val = getXmlAttr(el, 'val');
  if (val === undefined || val === '') return true;
  const low = val.trim().toLowerCase();
  if (low === '0' || low === 'false' || low === 'off' || low === 'none') return false;
  return true;
}

function readStrikeToggle(rPr) {
  const s = readOoxmlToggle(rPr, 'strike');
  const d = readOoxmlToggle(rPr, 'dstrike');
  if (s === true || d === true) return true;
  if (s === false || d === false) return false;
  return undefined;
}

function isLinkStyleName(styleId, styleName) {
  return /hyperlink/i.test(String(styleId || '')) || /hyperlink/i.test(String(styleName || ''));
}

// ---------- Core Metadata, Styles, and Relationships ----------

function extractFlatText(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string' || typeof val === 'number') return String(val).trim();
  if (Array.isArray(val)) {
    for (const item of val) {
      const t = extractFlatText(item);
      if (t) return t;
    }
    return '';
  }
  if (typeof val === 'object' && val['#text'] !== undefined) {
    return String(val['#text']).trim();
  }
  return '';
}

function parseCoreMetadata(zip) {
  const xml = readZipText(zip, 'docProps/core.xml');
  if (!xml) return {};
  let parsed;
  try {
    parsed = flatXmlParser.parse(xml);
  } catch {
    return {};
  }
  const props =
    parsed?.['cp:coreProperties'] ||
    parsed?.coreProperties ||
    Object.values(parsed || {}).find((v) => v && typeof v === 'object') ||
    {};

  const getField = (name) =>
    extractFlatText(props[`dc:${name}`] ?? props[`cp:${name}`] ?? props[`dcterms:${name}`] ?? props[name]);

  const title = collapseProseWhitespace(getField('title'));
  const creator = collapseProseWhitespace(getField('creator'));
  const rawSubject = collapseProseWhitespace(getField('subject'));
  const rawKeywords = collapseProseWhitespace(getField('keywords'));
  const description = collapseProseWhitespace(getField('description'));
  const language = collapseProseWhitespace(getField('language'));

  const splitList = (s) =>
    s ? s.split(/[;,]+/).map((x) => collapseProseWhitespace(x)).filter(Boolean) : [];

  return {
    title,
    creator,
    subjects: splitList(rawSubject),
    tags: splitList(rawKeywords),
    description,
    language,
  };
}

function parseRels(zip, relsPath, baseDir = 'word') {
  const xml = readZipText(zip, relsPath);
  const map = new Map();
  if (!xml) return map;
  let parsed;
  try {
    parsed = flatXmlParser.parse(xml);
  } catch {
    return map;
  }
  const root = parsed?.Relationships || Object.values(parsed || {}).find((v) => v && typeof v === 'object');
  for (const rel of toArray(root?.Relationship)) {
    const id = rel?.['@_Id'];
    const target = rel?.['@_Target'];
    const targetMode = String(rel?.['@_TargetMode'] || '').toLowerCase();
    const type = String(rel?.['@_Type'] || '');
    if (!id || !target) continue;
    let resolved = '';
    if (targetMode !== 'external' && !/^(?:https?:|mailto:|file:)/i.test(target)) {
      if (target.startsWith('/')) {
        resolved = normalizeZipPath(target);
      } else {
        resolved = normalizeZipPath(baseDir ? `${baseDir}/${target}` : target);
      }
    }
    map.set(id, { id, type, target, targetMode, fullPath: resolved });
  }
  return map;
}

function classifyHeadingFromStyleName(styleId, styleName) {
  const candidates = [String(styleId || '').trim(), String(styleName || '').trim()].filter(Boolean);
  for (const c of candidates) {
    if (/^title$/i.test(c)) return { role: 'title', level: 0 };
    if (/^subtitle$/i.test(c)) return { role: 'subtitle', level: 0 };
    const hm = c.match(/^heading\s*([1-6])$/i) || c.match(/^h([1-6])$/i);
    if (hm) return { role: 'heading', level: parseInt(hm[1], 10) };
    if (/^(?:quote|intense\s*quote|block\s*text|block\s*quote|blockquote|epigraph)$/i.test(c)) {
      return { role: 'quote', level: 0 };
    }
  }
  return null;
}

function parseStyles(zip) {
  const xml = readZipText(zip, 'word/styles.xml');
  const rawStyles = new Map();
  if (xml) {
    const doc = parseDocument(xml, { xmlMode: true, decodeEntities: true });
    const stylesRoot = findFirstDescendant(doc, 'styles') || doc;

    for (const st of childElements(stylesRoot, 'style')) {
      const id = getXmlAttr(st, 'styleid') || '';
      if (!id) continue;
      const type = (getXmlAttr(st, 'type') || 'paragraph').toLowerCase();
      const nameEl = findFirstChild(st, 'name');
      const name = nameEl ? (getXmlAttr(nameEl, 'val') || '') : '';
      const basedOnEl = findFirstChild(st, 'basedon');
      const basedOn = basedOnEl ? (getXmlAttr(basedOnEl, 'val') || '') : '';

      const pPr = findFirstChild(st, 'ppr');
      const rPr = findFirstChild(st, 'rpr');

      let outlineLvl = undefined;
      let bidi = undefined;
      let numId = undefined;
      let ilvl = undefined;
      if (pPr) {
        const ol = findFirstChild(pPr, 'outlinelvl');
        if (ol) {
          const v = parseInt(getXmlAttr(ol, 'val') || '', 10);
          if (Number.isFinite(v) && v >= 0 && v <= 9) outlineLvl = v;
        }
        bidi = readOoxmlToggle(pPr, 'bidi');
        const numPr = findFirstChild(pPr, 'numpr');
        if (numPr) {
          const nidEl = findFirstChild(numPr, 'numid');
          const ilvlEl = findFirstChild(numPr, 'ilvl');
          if (nidEl) numId = String(getXmlAttr(nidEl, 'val') || '').trim();
          if (ilvlEl) {
            const iv = parseInt(getXmlAttr(ilvlEl, 'val') || '', 10);
            if (Number.isFinite(iv) && iv >= 0 && iv <= 8) ilvl = iv;
          }
        }
      }

      let em = undefined;
      let strong = undefined;
      let sc = undefined;
      let u = undefined;
      let strike = undefined;
      let vertAlign = undefined;
      let rtl = undefined;
      if (rPr) {
        em = readOoxmlToggle(rPr, 'i');
        strong = readOoxmlToggle(rPr, 'b');
        sc = readOoxmlToggle(rPr, 'smallcaps');
        u = readOoxmlToggle(rPr, 'u');
        strike = readStrikeToggle(rPr);
        const va = String(getXmlAttr(findFirstChild(rPr, 'vertalign'), 'val') || '').toLowerCase();
        if (va) vertAlign = va;
        rtl = readOoxmlToggle(rPr, 'rtl');
      }

      rawStyles.set(id, { id, type, name, basedOn, outlineLvl, bidi, numId, ilvl, em, strong, sc, u, strike, vertAlign, rtl });
    }
  }

  const resolvedCache = new Map();
  function resolveStyle(id, seen = new Set()) {
    if (!id) return null;
    if (resolvedCache.has(id)) return resolvedCache.get(id);
    const raw = rawStyles.get(id);
    if (!raw) {
      // Even if style isn't declared in styles.xml, infer from styleId name
      const byName = classifyHeadingFromStyleName(id, '');
      const fallback = {
        id,
        name: id,
        role: byName ? byName.role : 'body',
        headingLevel: byName && byName.role === 'heading' ? byName.level : 0,
        bidi: false,
        em: false,
        strong: false,
        sc: false,
        u: false,
        strike: false,
        vertAlign: '',
        isLink: isLinkStyleName(id, ''),
        rtl: false,
      };
      resolvedCache.set(id, fallback);
      return fallback;
    }
    if (seen.has(id)) return null;
    seen.add(id);
    const parent = raw.basedOn ? resolveStyle(raw.basedOn, seen) : null;

    const ownClass = classifyHeadingFromStyleName(raw.id, raw.name);
    const outlineLvl = raw.outlineLvl !== undefined ? raw.outlineLvl : undefined;
    let role = ownClass ? ownClass.role : (parent ? parent.role : 'body');
    let headingLevel = ownClass && ownClass.role === 'heading'
      ? ownClass.level
      : (parent ? parent.headingLevel : 0);

    if (outlineLvl !== undefined) {
      if (outlineLvl >= 0 && outlineLvl <= 5 && role !== 'title' && role !== 'subtitle') {
        role = 'heading';
        headingLevel = outlineLvl + 1;
      } else if (outlineLvl === 9 && !ownClass) {
        role = 'body';
        headingLevel = 0;
      }
    }

    const res = {
      id: raw.id,
      name: raw.name || raw.id,
      role,
      headingLevel,
      bidi: raw.bidi !== undefined ? raw.bidi : Boolean(parent?.bidi),
      numId: raw.numId !== undefined ? raw.numId : parent?.numId,
      ilvl: raw.ilvl !== undefined ? raw.ilvl : parent?.ilvl,
      em: raw.em !== undefined ? raw.em : Boolean(parent?.em),
      strong: raw.strong !== undefined ? raw.strong : Boolean(parent?.strong),
      sc: raw.sc !== undefined ? raw.sc : Boolean(parent?.sc),
      u: raw.u !== undefined ? raw.u : Boolean(parent?.u),
      strike: raw.strike !== undefined ? raw.strike : Boolean(parent?.strike),
      vertAlign: raw.vertAlign !== undefined ? raw.vertAlign : (parent?.vertAlign || ''),
      isLink: isLinkStyleName(raw.id, raw.name) || Boolean(parent?.isLink),
      rtl: raw.rtl !== undefined ? raw.rtl : Boolean(parent?.rtl),
    };
    resolvedCache.set(id, res);
    return res;
  }

  return {
    get: (id) => resolveStyle(id),
  };
}

// ---------- Numbering (word/numbering.xml) ----------

function toRomanNumeral(num) {
  if (!Number.isInteger(num) || num <= 0 || num >= 4000) return String(num);
  const table = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let n = num;
  let out = '';
  for (const [val, sym] of table) {
    while (n >= val) { out += sym; n -= val; }
  }
  return out;
}

function toAlphaNumeral(num, upper = false) {
  if (!Number.isInteger(num) || num <= 0) return String(num);
  // Word's OOXML lowerLetter/upperLetter repeats letters after 26: a..z, aa, bb, cc...
  const ch = String.fromCharCode((upper ? 65 : 97) + ((num - 1) % 26));
  return ch.repeat(Math.floor((num - 1) / 26) + 1);
}

function normalizeBulletGlyph(raw, ilvl = 0) {
  const s = String(raw || '').trim();
  if (!s) return ilvl === 0 ? '\u2022' : ilvl === 1 ? '\u25E6' : '\u25AA';
  const code = s.charCodeAt(0);
  if ((code >= 0xe000 && code <= 0xf8ff) || /^[onqv\u00A7]$/.test(s)) {
    if (s === 'o' || code === 0xf06f) return '\u25E6';
    if (code === 0xf0a7 || s === '\u00A7') return '\u25AA';
    return '\u2022';
  }
  return s;
}

function formatNumberingValue(n, numFmt, ilvl = 0, lvlText = '') {
  const fmt = String(numFmt || 'decimal').toLowerCase();
  if (fmt === 'none') return '';
  if (fmt === 'bullet') return normalizeBulletGlyph(lvlText, ilvl);
  if (fmt === 'decimalzero') return n >= 0 && n < 10 ? `0${n}` : String(n);
  if (fmt === 'lowerletter') return toAlphaNumeral(n, false);
  if (fmt === 'upperletter') return toAlphaNumeral(n, true);
  if (fmt === 'lowerroman') return toRomanNumeral(n).toLowerCase();
  if (fmt === 'upperroman') return toRomanNumeral(n);
  return String(n);
}

function parseLvlElement(lvlEl) {
  const ilvl = parseInt(getXmlAttr(lvlEl, 'ilvl') || '0', 10);
  const startEl = findFirstChild(lvlEl, 'start');
  const startRaw = startEl ? parseInt(getXmlAttr(startEl, 'val') || '1', 10) : 1;
  const numFmtEl = findFirstChild(lvlEl, 'numfmt');
  const numFmt = numFmtEl ? String(getXmlAttr(numFmtEl, 'val') || 'decimal').trim() : 'decimal';
  const lvlTextEl = findFirstChild(lvlEl, 'lvltext');
  const lvlText = lvlTextEl ? String(getXmlAttr(lvlTextEl, 'val') ?? '') : (numFmt.toLowerCase() === 'bullet' ? '\u2022' : `%${ilvl + 1}.`);
  const suffEl = findFirstChild(lvlEl, 'suff');
  const suff = suffEl ? String(getXmlAttr(suffEl, 'val') || 'tab').trim().toLowerCase() : 'tab';
  const isLgl = readOoxmlToggle(lvlEl, 'islgl') === true;
  return {
    ilvl: Number.isFinite(ilvl) && ilvl >= 0 && ilvl <= 8 ? ilvl : 0,
    start: Number.isFinite(startRaw) ? startRaw : 1,
    numFmt,
    lvlText,
    suff,
    isLgl,
  };
}

function parseNumbering(zip, styles = null) {
  const abstractNums = new Map();
  const nums = new Map();
  const styleLinkMap = new Map();
  const xml = readZipText(zip, 'word/numbering.xml');
  if (!xml) return { abstractNums, nums };

  const doc = parseDocument(xml, { xmlMode: true, decodeEntities: true });
  const root = findFirstDescendant(doc, 'numbering') || doc;

  for (const absEl of childElements(root, 'abstractnum')) {
    const absId = String(getXmlAttr(absEl, 'abstractnumid') || '').trim();
    if (!absId) continue;
    const levels = new Map();
    for (const lvlEl of childElements(absEl, 'lvl')) {
      const info = parseLvlElement(lvlEl);
      levels.set(info.ilvl, info);
    }
    const styleLinkEl = findFirstChild(absEl, 'stylelink');
    const styleLink = styleLinkEl ? String(getXmlAttr(styleLinkEl, 'val') || '').trim() : '';
    const numStyleLinkEl = findFirstChild(absEl, 'numstylelink');
    const numStyleLink = numStyleLinkEl ? String(getXmlAttr(numStyleLinkEl, 'val') || '').trim() : '';
    if (styleLink) styleLinkMap.set(styleLink, absId);
    abstractNums.set(absId, { levels, numStyleLink });
  }

  for (const numEl of childElements(root, 'num')) {
    const numId = String(getXmlAttr(numEl, 'numid') || '').trim();
    if (!numId) continue;
    const absRef = findFirstChild(numEl, 'abstractnumid');
    const abstractNumId = absRef ? String(getXmlAttr(absRef, 'val') || '').trim() : '';
    const lvlOverrides = new Map();
    for (const ov of childElements(numEl, 'lvloverride')) {
      const ilvl = parseInt(getXmlAttr(ov, 'ilvl') || '0', 10);
      if (!Number.isFinite(ilvl) || ilvl < 0 || ilvl > 8) continue;
      const startOvEl = findFirstChild(ov, 'startoverride');
      const startOverride = startOvEl ? parseInt(getXmlAttr(startOvEl, 'val') || '', 10) : undefined;
      const inlineLvlEl = findFirstChild(ov, 'lvl');
      lvlOverrides.set(ilvl, {
        startOverride: Number.isFinite(startOverride) ? startOverride : undefined,
        lvl: inlineLvlEl ? parseLvlElement(inlineLvlEl) : null,
      });
    }
    nums.set(numId, { abstractNumId, lvlOverrides });
  }

  // Follow w:numStyleLink chains to the linked numbering style's abstractNum levels
  for (const [absId, abs] of abstractNums) {
    if (!abs.numStyleLink || abs.levels.size > 0) continue;
    let cur = abs;
    const seen = new Set([absId]);
    for (let hop = 0; hop < 8 && cur?.numStyleLink; hop++) {
      const linkName = cur.numStyleLink;
      const linkedStyle = styles?.get(linkName);
      let nextAbsId = '';
      if (linkedStyle?.numId) {
        const linkedNum = nums.get(linkedStyle.numId);
        if (linkedNum?.abstractNumId) nextAbsId = linkedNum.abstractNumId;
      }
      if (!nextAbsId && styleLinkMap.has(linkName)) {
        nextAbsId = styleLinkMap.get(linkName);
      }
      if (!nextAbsId || seen.has(nextAbsId)) break;
      seen.add(nextAbsId);
      const nextAbs = abstractNums.get(nextAbsId);
      if (!nextAbs) break;
      if (nextAbs.levels.size > 0) {
        abs.levels = nextAbs.levels;
        break;
      }
      cur = nextAbs;
    }
  }

  return { abstractNums, nums };
}

function resolveListMarker(numId, rawIlvl, numbering, state) {
  if (!numId || numId === '0') return '';
  const ilvl = Number.isFinite(rawIlvl) && rawIlvl >= 0 && rawIlvl <= 8 ? rawIlvl : 0;
  const num = numbering?.nums?.get(numId);
  if (!num) return '';

  const absKey = num.abstractNumId ? `abs:${num.abstractNumId}` : `num:${numId}`;
  const abs = numbering.abstractNums.get(num.abstractNumId);
  const getLvlSpec = (k) => {
    const ov = num.lvlOverrides.get(k);
    const base = ov?.lvl || abs?.levels.get(k) || { ilvl: k, start: 1, numFmt: 'decimal', lvlText: `%${k + 1}.`, suff: 'tab', isLgl: false };
    return {
      ...base,
      start: ov?.startOverride !== undefined ? ov.startOverride : base.start,
      hasStartOverride: ov?.startOverride !== undefined,
    };
  };

  const spec = getLvlSpec(ilvl);
  if (!state.counters.has(absKey)) state.counters.set(absKey, new Array(9).fill(undefined));
  const counters = state.counters.get(absKey);

  for (let k = 0; k < ilvl; k++) {
    if (counters[k] === undefined) {
      counters[k] = getLvlSpec(k).start;
    }
  }
  const overrideKey = `${numId}:${ilvl}`;
  if (spec.hasStartOverride && !state.appliedOverrides.has(overrideKey)) {
    state.appliedOverrides.add(overrideKey);
    counters[ilvl] = spec.start;
  } else if (counters[ilvl] === undefined) {
    counters[ilvl] = spec.start;
  } else {
    counters[ilvl] += 1;
  }
  for (let k = ilvl + 1; k < 9; k++) {
    counters[k] = undefined;
  }

  const fmtLow = String(spec.numFmt || 'decimal').toLowerCase();
  if (fmtLow === 'none') return '';
  if (fmtLow === 'bullet') {
    const glyph = normalizeBulletGlyph(spec.lvlText, ilvl);
    return glyph ? `${glyph}${spec.suff === 'nothing' ? '' : ' '}` : '';
  }

  const rawTpl = spec.lvlText || `%${ilvl + 1}.`;
  const rendered = rawTpl.replace(/%([1-9])/g, (_, d) => {
    const k = parseInt(d, 10) - 1;
    const kSpec = getLvlSpec(k);
    const val = counters[k] !== undefined ? counters[k] : kSpec.start;
    const fmt = spec.isLgl && k <= ilvl ? 'decimal' : kSpec.numFmt;
    return formatNumberingValue(val, fmt, k, kSpec.lvlText);
  });
  const trimmed = rendered.trim();
  if (!trimmed) return '';
  return `${trimmed}${spec.suff === 'nothing' ? '' : ' '}`;
}

// ---------- OMML Equation Formatting (m:oMath / m:oMathPara) ----------

const MATH_OP_RE = /[\s+\-*/=<>^_\u2013\u2014\u2212\u2217\u00B1\u2213\u00D7\u00B7\u22C5\u00F7\u2227-\u222A\u2264\u2265\u2260\u2248\u2261\u2295\u2297\u2190-\u21FF,;]/;

function isWrappedInSingleParens(s) {
  if (!s || s.length < 2 || s[0] !== '(' || s[s.length - 1] !== ')') return false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth += 1;
    else if (s[i] === ')') {
      depth -= 1;
      if (depth === 0 && i < s.length - 1) return false;
    }
  }
  return depth === 0;
}

function wrapMathPart(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  if (t.length <= 1) return t;
  if (isWrappedInSingleParens(t)) return t;
  return MATH_OP_RE.test(t) ? `(${t})` : t;
}

/** An equation in one line of plain text: `x^2/(2a)`. Its nodes are { type, name, attribs, children }, and { type: 'text', data }. */
export const equationText = (node) => collapseProseWhitespace(formatOmmlNode(node)).replace(/^\| /, '|'); // a bar with a space after it begins a line of verse

function formatOmmlNode(node, depth = 0) {
  if (!node || depth > 64) return '';
  if (node.type === 'text') return '';
  if (!isEl(node)) return '';
  const tag = localTag(node);
  if (tag.endsWith('pr') || tag === 'rpr' || tag === 'ctrlpr' || tag === 'del' || tag === 'movefrom') return '';
  const fmt = (n) => formatOmmlNode(n, depth + 1);

  if (tag === 't') return textContentRaw(node);
  if (tag === 'r') {
    return (node.children || []).map(fmt).join('');
  }
  if (tag === 'omathpara') {
    const eqs = childElements(node, 'omath').map(fmt).filter(Boolean);
    if (eqs.length) return eqs.join('; ');
    return (node.children || []).map(fmt).join('');
  }
  if (tag === 'eqarr') {
    const rows = childElements(node, 'e').map((e) => fmt(e).trim()).filter(Boolean);
    return rows.join('; ');
  }
  if (tag === 'f') {
    const num = fmt(findFirstChild(node, 'num')).trim();
    const den = fmt(findFirstChild(node, 'den')).trim();
    if (!num && !den) return '';
    return `${wrapMathPart(num)}/${wrapMathPart(den)}`;
  }
  if (tag === 'ssup') {
    const e = fmt(findFirstChild(node, 'e')).trim();
    const sup = fmt(findFirstChild(node, 'sup')).trim();
    return sup ? `${wrapMathPart(e, true)}^${wrapMathPart(sup)}` : e;
  }
  if (tag === 'ssub') {
    const e = fmt(findFirstChild(node, 'e')).trim();
    const sub = fmt(findFirstChild(node, 'sub')).trim();
    return sub ? `${wrapMathPart(e, true)}_${wrapMathPart(sub)}` : e;
  }
  if (tag === 'ssubsup') {
    const e = fmt(findFirstChild(node, 'e')).trim();
    const sub = fmt(findFirstChild(node, 'sub')).trim();
    const sup = fmt(findFirstChild(node, 'sup')).trim();
    return `${wrapMathPart(e, true)}${sub ? `_${wrapMathPart(sub)}` : ''}${sup ? `^${wrapMathPart(sup)}` : ''}`;
  }
  if (tag === 'rad') {
    const deg = fmt(findFirstChild(node, 'deg')).trim();
    const e = fmt(findFirstChild(node, 'e')).trim();
    if (!deg || deg === '2') return `\u221A(${e})`;
    if (deg === '3') return `\u221B(${e})`;
    if (deg === '4') return `\u221C(${e})`;
    return `root(${deg}, ${e})`;
  }
  if (tag === 'nary') {
    const naryPr = findFirstChild(node, 'narypr');
    const chrEl = naryPr ? findFirstChild(naryPr, 'chr') : null;
    const chr = (chrEl && getXmlAttr(chrEl, 'val')) || '\u222B';
    const sub = fmt(findFirstChild(node, 'sub')).trim();
    const sup = fmt(findFirstChild(node, 'sup')).trim();
    const e = fmt(findFirstChild(node, 'e')).trim();
    return `${chr}${sub ? `_${wrapMathPart(sub)}` : ''}${sup ? `^${wrapMathPart(sup)}` : ''}${e ? ` ${e}` : ''}`;
  }
  if (tag === 'd') {
    const dPr = findFirstChild(node, 'dpr');
    const begEl = dPr ? findFirstChild(dPr, 'begchr') : null;
    const endEl = dPr ? findFirstChild(dPr, 'endchr') : null;
    const sepEl = dPr ? findFirstChild(dPr, 'sepchr') : null;
    const beg = begEl ? (getXmlAttr(begEl, 'val') ?? '(') : '(';
    const end = endEl ? (getXmlAttr(endEl, 'val') ?? ')') : ')';
    const sep = sepEl ? (getXmlAttr(sepEl, 'val') ?? '|') : '|';
    const parts = childElements(node, 'e').map((e) => fmt(e).trim());
    return `${beg}${parts.join(sep)}${end}`;
  }
  if (tag === 'func') {
    const fn = fmt(findFirstChild(node, 'fname')).trim();
    const arg = fmt(findFirstChild(node, 'e')).trim();
    if (!fn) return arg;
    return arg ? (isWrappedInSingleParens(arg) ? `${fn}${arg}` : `${fn}(${arg})`) : fn;
  }
  if (tag === 'limlow') {
    const e = fmt(findFirstChild(node, 'e')).trim();
    const lim = fmt(findFirstChild(node, 'lim')).trim();
    return lim ? `${e}_${wrapMathPart(lim)}` : e;
  }
  if (tag === 'limupp') {
    const e = fmt(findFirstChild(node, 'e')).trim();
    const lim = fmt(findFirstChild(node, 'lim')).trim();
    return lim ? `${e}^${wrapMathPart(lim)}` : e;
  }
  if (tag === 'acc') {
    const accPr = findFirstChild(node, 'accpr');
    const chrEl = accPr ? findFirstChild(accPr, 'chr') : null;
    const rawChr = chrEl ? getXmlAttr(chrEl, 'val') : '\u0302';
    const e = fmt(findFirstChild(node, 'e')).trim();
    if (!e) return '';
    const ACCENT_MAP = {
      '^': '\u0302', '~': '\u0303', '\u00AF': '\u0304', '\u02D9': '\u0307',
      '\u00A8': '\u0308', '\u02C7': '\u030C', '\u2192': '\u20D7', '\u20D7': '\u20D7',
    };
    const mark = ACCENT_MAP[rawChr] || rawChr || '\u0302';
    if (e.length === 1) return `${e}${mark}`;
    const MULTI_NAME = { '\u0302': 'hat', '\u0303': 'tilde', '\u0304': 'bar', '\u20D7': 'vec' };
    return MULTI_NAME[mark] ? `${MULTI_NAME[mark]}(${e})` : `${e}${mark}`;
  }
  if (tag === 'bar') {
    const barPr = findFirstChild(node, 'barpr');
    const posEl = barPr ? findFirstChild(barPr, 'pos') : null;
    const pos = String(posEl ? getXmlAttr(posEl, 'val') || 'top' : 'top').toLowerCase();
    const e = fmt(findFirstChild(node, 'e')).trim();
    if (!e) return '';
    const mark = pos === 'bot' ? '\u0332' : '\u0304';
    return e.length === 1 ? `${e}${mark}` : (pos === 'bot' ? `underline(${e})` : `bar(${e})`);
  }
  if (tag === 'm') {
    const rows = childElements(node, 'mr').map((mr) =>
      childElements(mr, 'e').map((e) => fmt(e).trim()).join(', ')
    );
    return `[${rows.join('; ')}]`;
  }
  let out = '';
  let prevWasFrac = false;
  for (const ch of node.children || []) {
    const piece = fmt(ch);
    if (!piece) continue;
    if (prevWasFrac && /^[\p{L}\p{N}(]/u.test(piece)) out += ' ';
    out += piece;
    prevWasFrac = isEl(ch) && localTag(ch) === 'f';
  }
  return out;
}

// ---------- Rich Run Segment Normalization (Exact UTF-16 Offsets) ----------

// The ways a stretch of a run can be set.
const LOOKS = ['em', 'strong', 'sc', 'u', 'strike', 'sup', 'sub'];
const looksOf = (from, and) => Object.fromEntries(LOOKS.map((k) => [k, Boolean(from[k] && (!and || and[k]))]));

const applyBreaks = (pd) => pd.breakAt.reduce((t, at) => t.slice(0, at) + '\n' + t.slice(at + 1), pd.text);

function normalizeDocxSegments(segments, { preserveBreaks = false } = {}) {
  if (!preserveBreaks) {
    let out = '';
    const ranges = Object.fromEntries(LOOKS.map((k) => [k, []]));
    const open = {};
    const refPoints = [];
    const breakAt = []; // the spaces that were a line break typed inside the paragraph
    let seenNonSpace = false;
    let pendingSpace = false;
    let pendingBreaks = 0;
    let pendingFlags = null;

    const pushChar = (ch, flags) => {
      const pos = out.length;
      out += ch;
      for (const k of LOOKS) {
        if (flags[k]) { open[k] ??= pos; } else if (open[k] !== undefined) { ranges[k].push([open[k], pos]); delete open[k]; }
      }
    };

    for (const seg of segments) {
      if (seg.refKey) {
        // Place reference at current output position (trailing whitespace before ref is not inserted)
        refPoints.push({ at: out.length, key: seg.refKey, mark: seg.mark || '' });
        continue;
      }
      if (seg.lineBreak) {
        if (seenNonSpace) {
          pendingSpace = true;
          pendingBreaks += 1;
          pendingFlags = looksOf({});
        }
        continue;
      }
      const str = stripSoftHyphens(seg.text || '').replace(/\u00A0/g, ' ');
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
          if (seenNonSpace) {
            pendingSpace = true;
            pendingFlags = looksOf(seg, pendingFlags);
          }
        } else {
          if (pendingBreaks > 0) {
            for (let b = 0; b < pendingBreaks; b++) {
              breakAt.push(out.length);
              pushChar(' ', looksOf({}));
            }
            pendingSpace = false;
            pendingBreaks = 0;
            pendingFlags = null;
          } else if (pendingSpace) {
            pushChar(' ', looksOf(seg, pendingFlags));
            pendingSpace = false;
            pendingFlags = null;
          }
          seenNonSpace = true;
          pushChar(ch, seg);
        }
      }
    }

    const end = out.length;
    for (const k of LOOKS) if (open[k] !== undefined) ranges[k].push([open[k], end]);

    return {
      text: out,
      ...Object.fromEntries(LOOKS.map((k) => [k, normalizeRanges(ranges[k], end)])),
      breakAt,
      refPoints,
    };
  }

  // Verse / preserveBreaks mode
  const rawLines = [[]];
  for (const seg of segments) {
    if (seg.lineBreak) {
      rawLines.push([]);
      continue;
    }
    if (seg.refKey) {
      rawLines[rawLines.length - 1].push(seg);
      continue;
    }
    const text = stripSoftHyphens(seg.text || '').replace(/\r\n?/g, '\n');
    const parts = text.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) rawLines.push([]);
      if (parts[i]) rawLines[rawLines.length - 1].push({ ...seg, text: parts[i] });
    }
  }

  const normLines = rawLines.map((rl) => normalizeDocxSegments(rl, { preserveBreaks: false }));
  while (normLines.length && !normLines[0].text) normLines.shift();
  while (normLines.length && !normLines[normLines.length - 1].text) normLines.pop();

  let offset = 0;
  const textParts = [];
  const all = Object.fromEntries(LOOKS.map((k) => [k, []]));
  const allRefs = [];
  for (let i = 0; i < normLines.length; i++) {
    const l = normLines[i];
    if (i > 0) offset += 1;
    textParts.push(l.text);
    for (const k of LOOKS) for (const [s, e] of l[k]) all[k].push([offset + s, offset + e]);
    for (const rp of l.refPoints) allRefs.push({ ...rp, at: offset + rp.at });
    offset += l.text.length;
  }
  const fullText = textParts.join('\n');
  return {
    text: fullText,
    lines: normLines.map((l) => ({ text: l.text, indent: 0 })),
    ...Object.fromEntries(LOOKS.map((k) => [k, normalizeRanges(all[k], fullText.length)])),
    breakAt: [],
    refPoints: allRefs,
  };
}

// ---------- Paragraph Extraction ----------

function extractParagraphData(pNode, { styles, rels, resolveRelImage, isInsideNote = false, numbering = null, numState = null }) {
  const pPr = findFirstChild(pNode, 'ppr');
  const pStyleEl = pPr ? findFirstChild(pPr, 'pstyle') : null;
  const pStyleId = pStyleEl ? (getXmlAttr(pStyleEl, 'val') || '') : '';
  const pStyle = pStyleId ? styles.get(pStyleId) : null;

  let role = pStyle ? pStyle.role : 'body';
  let headingLevel = pStyle ? pStyle.headingLevel : 0;
  let isBidi = Boolean(pStyle?.bidi);
  let hasBottomBorder = false;
  let numId = pStyle?.numId;
  let ilvl = pStyle?.ilvl ?? 0;
  let isListItem = Boolean(numId && numId !== '0');
  let isParagraphDeleted = false;

  if (pPr) {
    const pMarkRPr = findFirstChild(pPr, 'rpr');
    if (pMarkRPr && (findFirstChild(pMarkRPr, 'del') || findFirstChild(pMarkRPr, 'movefrom'))) {
      isParagraphDeleted = true;
    }
    const ol = findFirstChild(pPr, 'outlinelvl');
    if (ol) {
      const v = parseInt(getXmlAttr(ol, 'val') || '', 10);
      if (Number.isFinite(v) && v >= 0 && v <= 5 && role !== 'title' && role !== 'subtitle') {
        role = 'heading';
        headingLevel = v + 1;
      } else if (v === 9) {
        role = 'body';
        headingLevel = 0;
      }
    }
    const bidiToggle = readOoxmlToggle(pPr, 'bidi');
    if (bidiToggle !== undefined) isBidi = bidiToggle;

    const numPr = findFirstChild(pPr, 'numpr');
    if (numPr) {
      const nidEl = findFirstChild(numPr, 'numid');
      const ilvlEl = findFirstChild(numPr, 'ilvl');
      if (nidEl) numId = String(getXmlAttr(nidEl, 'val') || '').trim();
      if (ilvlEl) {
        const iv = parseInt(getXmlAttr(ilvlEl, 'val') || '', 10);
        if (Number.isFinite(iv) && iv >= 0 && iv <= 8) ilvl = iv;
      }
      isListItem = Boolean(numId && numId !== '0');
    }

    const pBdr = findFirstChild(pPr, 'pbdr');
    if (pBdr) {
      const bottom = findFirstChild(pBdr, 'bottom');
      if (bottom) {
        const bVal = String(getXmlAttr(bottom, 'val') || '').toLowerCase();
        if (bVal && bVal !== 'none' && bVal !== 'nil') hasBottomBorder = true;
      }
    }
  }

  const segments = [];
  const images = [];
  const textBoxNodes = [];
  let brCount = 0;
  let rtlChars = 0;
  let totalRunChars = 0;

  function collectMathText(mathNode) {
    return equationText(mathNode);
  }

  function collectTextBoxes(node) {
    if (!isEl(node)) return;
    const tag = localTag(node);
    if (tag === 'alternatecontent') {
      const choice = findFirstChild(node, 'choice');
      const branch = choice || findFirstChild(node, 'fallback');
      if (branch) collectTextBoxes(branch);
      return;
    }
    if (tag === 'txbxcontent') {
      textBoxNodes.push(node);
      return;
    }
    for (const c of node.children || []) {
      collectTextBoxes(c);
    }
  }

  function walkRun(rNode, rtlOverride = false, inLink = false) {
    const rPr = findFirstChild(rNode, 'rpr');
    const rStyleEl = rPr ? findFirstChild(rPr, 'rstyle') : null;
    const rStyle = rStyleEl ? styles.get(getXmlAttr(rStyleEl, 'val') || '') : null;

    let em = Boolean(rStyle?.em ?? pStyle?.em);
    let strong = Boolean(rStyle?.strong ?? pStyle?.strong);
    let sc = Boolean(rStyle?.sc ?? pStyle?.sc);
    const linked = inLink || Boolean(rStyle?.isLink || pStyle?.isLink);
    // A link is underlined by Word or Google Docs; here a link is not a word somebody underlined.
    let u = linked ? false : Boolean(rStyle?.u ?? pStyle?.u);
    let strike = Boolean(rStyle?.strike ?? pStyle?.strike);
    const styleVert = rStyle?.vertAlign || pStyle?.vertAlign || '';
    let sup = styleVert === 'superscript';
    let sub = styleVert === 'subscript';
    let rtl = Boolean(rtlOverride || (rStyle?.rtl ?? pStyle?.rtl));

    if (rPr) {
      const iVal = readOoxmlToggle(rPr, 'i');
      if (iVal !== undefined) em = iVal;
      const bVal = readOoxmlToggle(rPr, 'b');
      if (bVal !== undefined) strong = bVal;
      const scVal = readOoxmlToggle(rPr, 'smallcaps');
      if (scVal !== undefined) sc = scVal;
      const uVal = readOoxmlToggle(rPr, 'u');
      if (uVal !== undefined && !linked) u = uVal;
      const strikeVal = readStrikeToggle(rPr);
      if (strikeVal !== undefined) strike = strikeVal;
      const raised = String(getXmlAttr(findFirstChild(rPr, 'vertalign'), 'val') || '').toLowerCase();
      if (raised) { sup = raised === 'superscript'; sub = raised === 'subscript'; }
      const rtlVal = readOoxmlToggle(rPr, 'rtl');
      if (rtlVal !== undefined) rtl = rtlVal;
    }

    for (const ch of rNode.children || []) {
      if (!isEl(ch)) continue;
      const tag = localTag(ch);
      if (tag === 'rpr') continue;

      if (tag === 't' || tag === 'deltext') {
        if (tag === 'deltext') continue;
        const txt = textContentRaw(ch);
        if (txt) {
          segments.push({ text: txt, em, strong, sc, u, strike, sup, sub });
          const cleanLen = txt.trim().length;
          totalRunChars += cleanLen;
          if (rtl) rtlChars += cleanLen;
        }
      } else if (tag === 'tab') {
        segments.push({ text: ' ', em, strong, sc, u, strike, sup, sub });
      } else if (tag === 'nobreakhyphen') {
        segments.push({ text: '-', em, strong, sc, u, strike, sup, sub });
      } else if (tag === 'softhyphen') {
        // Strip soft hyphens unconditionally
      } else if (tag === 'br' || tag === 'cr') {
        const brType = String(getXmlAttr(ch, 'type') || '').toLowerCase();
        if (brType !== 'page' && brType !== 'column') {
          brCount++;
          segments.push({ lineBreak: true });
        }
      } else if (tag === 'footnotereference' && !isInsideNote) {
        const id = getXmlAttr(ch, 'id');
        if (id !== undefined && id !== '') {
          segments.push({ refKey: `fn:${id}` });
        }
      } else if (tag === 'endnotereference' && !isInsideNote) {
        const id = getXmlAttr(ch, 'id');
        if (id !== undefined && id !== '') {
          segments.push({ refKey: `en:${id}` });
        }
      } else if (tag === 'footnoteref' || tag === 'endnoteref') {
        // Word's own auto-number placeholder inside footnote/endnote body: omit so note text starts cleanly
      } else if (tag === 'alternatecontent') {
        const choice = findFirstChild(ch, 'choice');
        const branch = choice || findFirstChild(ch, 'fallback');
        if (branch) {
          collectTextBoxes(branch);
          if (resolveRelImage) {
            const blips = findAllDescendants(branch, 'blip');
            const vmlImgs = findAllDescendants(branch, 'imagedata');
            const docPr = findFirstDescendant(branch, 'docpr');
            const alt = collapseProseWhitespace(
              (docPr ? (getXmlAttr(docPr, 'descr') || getXmlAttr(docPr, 'title') || getXmlAttr(docPr, 'name')) : '') || ''
            );
            for (const blip of blips) {
              const rId = getXmlAttr(blip, 'embed') || getXmlAttr(blip, 'link');
              if (rId) {
                const info = resolveRelImage(rId, rels);
                if (info) images.push({ ...info, alt });
              }
            }
            for (const vImg of vmlImgs) {
              const rId = getXmlAttr(vImg, 'id') || getXmlAttr(vImg, 'relid');
              if (rId) {
                const info = resolveRelImage(rId, rels);
                if (info) images.push({ ...info, alt });
              }
            }
          }
        }
      } else if (tag === 'drawing' || tag === 'pict') {
        collectTextBoxes(ch);
        if (resolveRelImage) {
          const blips = findAllDescendants(ch, 'blip');
          const vmlImgs = findAllDescendants(ch, 'imagedata');
          const docPr = findFirstDescendant(ch, 'docpr');
          const alt = collapseProseWhitespace(
            (docPr ? (getXmlAttr(docPr, 'descr') || getXmlAttr(docPr, 'title') || getXmlAttr(docPr, 'name')) : '') || ''
          );
          for (const blip of blips) {
            const rId = getXmlAttr(blip, 'embed') || getXmlAttr(blip, 'link');
            if (rId) {
              const info = resolveRelImage(rId, rels);
              if (info) images.push({ ...info, alt });
            }
          }
          for (const vImg of vmlImgs) {
            const rId = getXmlAttr(vImg, 'id') || getXmlAttr(vImg, 'relid');
            if (rId) {
              const info = resolveRelImage(rId, rels);
              if (info) images.push({ ...info, alt });
            }
          }
        }
      }
    }
  }

  function walkInlineChildren(container, rtlOverride = false, inLink = false) {
    for (const ch of container.children || []) {
      if (!isEl(ch)) continue;
      const tag = localTag(ch);
      if (
        tag === 'ppr' || tag === 'del' || tag === 'movefrom' || tag === 'prooferr' ||
        tag === 'bookmarkstart' || tag === 'bookmarkend' ||
        tag === 'commentrangestart' || tag === 'commentrangeend' || tag === 'commentreference' ||
        tag === 'movefromrangestart' || tag === 'movefromrangeend' ||
        tag === 'movetorangestart' || tag === 'movetorangeend'
      ) {
        continue;
      }
      if (tag === 'r') {
        walkRun(ch, rtlOverride, inLink);
      } else if (tag === 'hyperlink') {
        walkInlineChildren(ch, rtlOverride, true);
      } else if (tag === 'fldsimple') {
        const instr = String(getXmlAttr(ch, 'instr') || '');
        walkInlineChildren(ch, rtlOverride, inLink || /^\s*HYPERLINK\b/i.test(instr));
      } else if (tag === 'ins' || tag === 'moveto' || tag === 'smarttag' || tag === 'customxml') {
        walkInlineChildren(ch, rtlOverride, inLink);
      } else if (tag === 'dir' || tag === 'bdo') {
        const dirVal = String(getXmlAttr(ch, 'val') || '').toLowerCase();
        walkInlineChildren(ch, rtlOverride || dirVal === 'rtl', inLink);
      } else if (tag === 'sdt') {
        const content = findFirstChild(ch, 'sdtcontent');
        if (content) walkInlineChildren(content, rtlOverride, inLink);
      } else if (tag === 'omath' || tag === 'omathpara') {
        const mathTxt = collectMathText(ch);
        if (mathTxt) {
          segments.push({ text: mathTxt, em: false, strong: false, sc: false });
          totalRunChars += mathTxt.trim().length;
        }
      } else if (tag === 'alternatecontent') {
        const choice = findFirstChild(ch, 'choice');
        const branch = choice || findFirstChild(ch, 'fallback');
        if (branch) {
          collectTextBoxes(branch);
          walkInlineChildren(branch, rtlOverride, inLink);
        }
      }
    }
  }
  walkInlineChildren(pNode);

  // Detect verse-like line breaks if >= 2 manual line breaks with short lines
  let isVerse = false;
  if (brCount >= 2 && role === 'body') {
    const preview = normalizeDocxSegments(segments, { preserveBreaks: true });
    const lines = preview.text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 3) {
      const avg = lines.reduce((s, l) => s + l.length, 0) / lines.length;
      const max = Math.max(...lines.map((l) => l.length));
      if (avg < 95 && max < 160) isVerse = true;
    }
  }

  const normalized = normalizeDocxSegments(segments, { preserveBreaks: isVerse });
  if (isListItem && numbering && numState && !isParagraphDeleted) {
    // Advance the list counter for live numbered paragraphs (including truly empty ones, but never tracked-deleted/moved paragraphs),
    // and always prepend the marker to non-empty items (including verse items, keeping their line breaks intact).
    const marker = resolveListMarker(numId, ilvl, numbering, numState);
    if (marker && normalized.text) {
      const shift = marker.length;
      normalized.text = marker + normalized.text;
      if (Array.isArray(normalized.lines) && normalized.lines.length > 0) {
        const first = normalized.lines[0];
        if (typeof first === 'string') {
          normalized.lines = [marker + first, ...normalized.lines.slice(1)];
        } else if (first && typeof first === 'object') {
          normalized.lines = [{ ...first, text: marker + (first.text || '') }, ...normalized.lines.slice(1)];
        }
      }
      normalized.em = normalized.em.map(([s, e]) => [s + shift, e + shift]);
      normalized.strong = normalized.strong.map(([s, e]) => [s + shift, e + shift]);
      normalized.sc = normalized.sc.map(([s, e]) => [s + shift, e + shift]);
      normalized.u = normalized.u.map(([s, e]) => [s + shift, e + shift]);
      for (const k of ['strike', 'sup', 'sub']) normalized[k] = normalized[k].map(([s, e]) => [s + shift, e + shift]);
      normalized.breakAt = normalized.breakAt.map((at) => at + shift);
      normalized.refPoints = normalized.refPoints.map((rp) => ({ ...rp, at: rp.at + shift }));
    }
  }
  const isRtl = isBidi || (totalRunChars > 0 && rtlChars / totalRunChars >= 0.5);

  return {
    role,
    headingLevel,
    isListItem,
    isVerse,
    isRtl,
    hasBottomBorder,
    images,
    textBoxNodes,
    ...normalized,
  };
}

// ---------- Footnotes & Endnotes Extraction ----------

function parseNotesXml(zip, xmlPath, keyPrefix, styles, numbering = null) {
  const map = new Map();
  const xml = readZipText(zip, xmlPath);
  if (!xml) return map;

  const doc = parseDocument(xml, { xmlMode: true, decodeEntities: true });
  const rootTag = keyPrefix === 'fn' ? 'footnotes' : 'endnotes';
  const itemTag = keyPrefix === 'fn' ? 'footnote' : 'endnote';
  const root = findFirstDescendant(doc, rootTag) || doc;

  let displayNum = 0;
  for (const noteEl of childElements(root, itemTag)) {
    const id = getXmlAttr(noteEl, 'id');
    const noteType = String(getXmlAttr(noteEl, 'type') || '').toLowerCase();
    if (noteType === 'separator' || noteType === 'continuationseparator' || noteType === 'continuationnotice') {
      continue;
    }
    const numId = parseInt(id || '', 10);
    if (Number.isFinite(numId) && numId <= 0) continue;
    if (id === undefined || id === '') continue;

    const paragraphs = [];
    const emList = [];
    const strongList = [];
    const scList = [];
    const uList = [];
    const strikeList = [];
    const supList = [];
    const subList = [];
    const noteNumState = { counters: new Map(), appliedOverrides: new Set() };

    for (const p of childElements(noteEl, 'p')) {
      const pData = extractParagraphData(p, { styles, rels: null, resolveRelImage: null, isInsideNote: true, numbering, numState: noteNumState });
      if (pData.text) {
        paragraphs.push(applyBreaks(pData));
        emList.push(pData.em);
        strongList.push(pData.strong);
        scList.push(pData.sc);
        uList.push(pData.u);
        strikeList.push(pData.strike);
        supList.push(pData.sup);
        subList.push(pData.sub);
      }
    }

    if (paragraphs.length > 0) {
      displayNum++;
      map.set(`${keyPrefix}:${id}`, {
        mark: String(displayNum),
        paragraphs,
        em: emList,
        strong: strongList,
        sc: scList,
        u: uList,
        strike: strikeList,
        sup: supList,
        sub: subList,
      });
    }
  }
  return map;
}

// ---------- Table Extraction ----------

function extractDocxTable(tblNode, { styles, rels, resolveRelImage, allNotes, numbering = null, numState = null }) {
  const tblPr = findFirstChild(tblNode, 'tblpr');
  const tblLook = tblPr ? findFirstChild(tblPr, 'tbllook') : null;
  const lookFirstRow = tblLook && (getXmlAttr(tblLook, 'firstrow') === '1' || getXmlAttr(tblLook, 'firstrow') === 'true');

  const trNodes = childElements(tblNode, 'tr');
  if (!trNodes.length) return null;

  const parsedRows = [];
  let hasExplicitHeader = false;
  const cellImages = [];

  for (const tr of trNodes) {
    const trPr = findFirstChild(tr, 'trpr');
    const isHeaderRow = Boolean(trPr && findFirstChild(trPr, 'tblheader'));
    if (isHeaderRow) hasExplicitHeader = true;

    const cells = [];
    const cellRefs = [];
    let allBold = true;
    let anyNonEmpty = false;

    for (const tc of childElements(tr, 'tc')) {
      const tcPr = findFirstChild(tc, 'tcpr');
      const gridSpanEl = tcPr ? findFirstChild(tcPr, 'gridspan') : null;
      const colspan = Math.min(20, Math.max(1, parseInt(gridSpanEl ? (getXmlAttr(gridSpanEl, 'val') || '1') : '1', 10) || 1));

      const cellParts = [];
      const localRefs = [];
      let cellLen = 0;
      let cellBold = true;

      const walkCellContainer = (node) => {
        for (const ch of node.children || []) {
          if (!isEl(ch)) continue;
          const tag = localTag(ch);
          if (tag === 'del' || tag === 'movefrom') continue;
          if (tag === 'p') {
            const pd = extractParagraphData(ch, { styles, rels, resolveRelImage, numbering, numState });
            for (const img of pd.images) cellImages.push(img);
            if (pd.text || pd.refPoints.length > 0) {
              if (cellParts.length > 0) cellLen += 1; // space separator
              const baseOff = cellLen;
              cellParts.push(pd.text);
              cellLen += pd.text.length;
              for (const rp of pd.refPoints) {
                localRefs.push({ at: baseOff + rp.at, key: rp.key });
              }
              const fullyBold = pd.text.length > 0 && pd.strong.length === 1 && pd.strong[0][0] === 0 && pd.strong[0][1] === pd.text.length;
              if (pd.text && !fullyBold) cellBold = false;
            }
            for (const tb of pd.textBoxNodes || []) walkCellContainer(tb);
          } else if (tag === 'sdt') {
            const content = findFirstChild(ch, 'sdtcontent');
            if (content) walkCellContainer(content);
          } else if (tag === 'tbl') {
            const nested = extractDocxTable(ch, { styles, rels, resolveRelImage, allNotes, numbering, numState });
            if (nested && nested.table && (nested.table.text || (nested.table.resolvedRefSpecs && nested.table.resolvedRefSpecs.length > 0))) {
              if (cellParts.length > 0) cellLen += 1;
              const rawNested = nested.table.text || '';
              const flat = rawNested.replace(/\n+/g, '; ');
              const baseOff = cellLen;
              cellParts.push(flat);
              cellLen += flat.length;
              cellBold = false;
              for (const rp of nested.table.resolvedRefSpecs || []) {
                const mappedAt = rawNested.slice(0, rp.at).replace(/\n+/g, '; ').length;
                localRefs.push({ at: baseOff + mappedAt, key: rp.key });
              }
            }
            if (nested && nested.images) cellImages.push(...nested.images);
          } else if (tag === 'ins' || tag === 'moveto' || tag === 'customxml') {
            walkCellContainer(ch);
          }
        }
      };

      walkCellContainer(tc);
      const cellText = cellParts.join(' ').trim();
      if (cellText || localRefs.length > 0) {
        anyNonEmpty = true;
        if (cellText && !cellBold) allBold = false;
      }
      cells.push(cellText);
      cellRefs.push(localRefs);
      for (let k = 1; k < colspan; k++) {
        cells.push('');
        cellRefs.push([]);
      }
    }

    if (anyNonEmpty) {
      parsedRows.push({ cells, cellRefs, isHeaderRow, allBold });
    }
  }

  if (!parsedRows.length && cellImages.length === 0) return null;
  if (!parsedRows.length) return { table: null, images: cellImages };

  const headers = [];
  const rows = [];
  const orderedRows = [];
  for (let i = 0; i < parsedRows.length; i++) {
    const pr = parsedRows[i];
    const treatAsHeader = hasExplicitHeader
      ? (pr.isHeaderRow && rows.length === 0)
      : (i === 0 && parsedRows.length >= 2 && (lookFirstRow || pr.allBold));
    if (treatAsHeader) headers.push(pr.cells);
    else rows.push(pr.cells);
    orderedRows.push(pr);
  }

  // Assemble table text while preserving exact UTF-16 footnote offsets
  let text = '';
  const resolvedRefSpecs = [];
  for (const pr of orderedRows) {
    const nonEmpty = [];
    for (let ci = 0; ci < pr.cells.length; ci++) {
      if (pr.cells[ci] || (pr.cellRefs[ci] && pr.cellRefs[ci].length > 0)) {
        nonEmpty.push({ txt: pr.cells[ci], refs: pr.cellRefs[ci] || [] });
      }
    }
    if (!nonEmpty.length) continue;
    if (text.length > 0) text += '\n';
    for (let ci = 0; ci < nonEmpty.length; ci++) {
      if (ci > 0) text += ' | ';
      const baseOff = text.length;
      text += nonEmpty[ci].txt;
      for (const rp of nonEmpty[ci].refs) {
        const fnData = allNotes ? allNotes.get(rp.key) : null;
        if (fnData) {
          resolvedRefSpecs.push({ at: baseOff + rp.at, key: rp.key, mark: fnData.mark, fnData });
        }
      }
    }
  }

  if (!text && resolvedRefSpecs.length === 0) return { table: null, images: cellImages };

  return {
    table: {
      kind: 'table',
      caption: '',
      headers,
      rows,
      text,
      resolvedRefSpecs,
    },
    images: cellImages,
  };
}

// ---------- Main DOCX Importer ----------

export async function importDocxBuffer(archiveDir, buffer, filename = 'document.docx', options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length === 0) {
    throw httpError(400, 'The file is empty.');
  }

  let zip;
  try {
    zip = new AdmZip(buf);
  } catch {
    throw httpError(400, 'File is not a valid Word document.');
  }

  const documentXml = readZipText(zip, 'word/document.xml');
  if (!documentXml) {
    throw httpError(400, 'Word document is missing word/document.xml.');
  }

  const core = parseCoreMetadata(zip);
  const styles = parseStyles(zip);
  const numbering = parseNumbering(zip, styles);
  const numState = { counters: new Map(), appliedOverrides: new Set() };
  const rels = parseRels(zip, 'word/_rels/document.xml.rels', 'word');
  const footnotesMap = parseNotesXml(zip, 'word/footnotes.xml', 'fn', styles, numbering);
  const endnotesMap = parseNotesXml(zip, 'word/endnotes.xml', 'en', styles, numbering);
  const allNotes = new Map([...footnotesMap, ...endnotesMap]);

  const assetCache = new Map();
  const extractedAssets = [];
  const resolveRelImage = (rId, relMap) => {
    if (!relMap || !relMap.has(rId)) return null;
    const rel = relMap.get(rId);
    if (!rel.fullPath) return null;
    const key = rel.fullPath.toLowerCase();
    if (assetCache.has(key)) return assetCache.get(key);
    const rawBuf = readZipBuffer(zip, rel.fullPath);
    if (!rawBuf) {
      assetCache.set(key, null);
      return null;
    }
    const checked = inspectAndSanitizeImage(rawBuf, '', rel.fullPath);
    if (!checked) {
      assetCache.set(key, null);
      return null;
    }
    if (checked.width && checked.height && checked.width <= 2 && checked.height <= 2) {
      assetCache.set(key, null);
      return null;
    }
    const assetFilename = sanitizeAssetFilename(rel.fullPath, extractedAssets.length + 1, checked.ext);
    extractedAssets.push({ filename: assetFilename, buffer: checked.buffer });
    const info = {
      src: `assets/${assetFilename}`,
      width: checked.width,
      height: checked.height,
      filename: assetFilename,
    };
    assetCache.set(key, info);
    return info;
  };

  const docDom = parseDocument(documentXml, { xmlMode: true, decodeEntities: true });
  const bodyEl = findFirstDescendant(docDom, 'body');
  if (!bodyEl) {
    throw httpError(400, 'Word document body is missing.');
  }

  const items = [];
  let inlineTitle = '';
  let inlineSubtitle = '';
  let seenBodyContent = false;

  function walkBodyContainer(container) {
    for (const ch of container.children || []) {
      if (!isEl(ch)) continue;
      const tag = localTag(ch);

      if (tag === 'del' || tag === 'movefrom') continue;

      if (tag === 'sdt') {
        const content = findFirstChild(ch, 'sdtcontent');
        if (content) walkBodyContainer(content);
        continue;
      }

      if (tag === 'ins' || tag === 'moveto' || tag === 'customxml') {
        walkBodyContainer(ch);
        continue;
      }

      if (tag === 'alternatecontent') {
        const choice = findFirstChild(ch, 'choice');
        const branch = choice || findFirstChild(ch, 'fallback');
        if (branch) walkBodyContainer(branch);
        continue;
      }

      if (tag === 'tbl') {
        const tblRes = extractDocxTable(ch, { styles, rels, resolveRelImage, allNotes, numbering, numState });
        if (tblRes) {
          if (tblRes.table) {
            seenBodyContent = true;
            items.push(tblRes.table);
          }
          for (const img of tblRes.images || []) {
            seenBodyContent = true;
            items.push({
              kind: 'image',
              src: img.src,
              ...(img.width ? { width: img.width } : {}),
              ...(img.height ? { height: img.height } : {}),
              alt: img.alt || '',
              caption: '',
              text: img.alt || '',
            });
          }
        }
        continue;
      }

      if (tag !== 'p') continue;

      const pd = extractParagraphData(ch, { styles, rels, resolveRelImage, numbering, numState });

      // Emit any embedded images first
      for (const img of pd.images) {
        seenBodyContent = true;
        const caption = !pd.text ? '' : '';
        items.push({
          kind: 'image',
          src: img.src,
          ...(img.width ? { width: img.width } : {}),
          ...(img.height ? { height: img.height } : {}),
          alt: img.alt || '',
          caption,
          text: img.alt || '',
        });
      }

      // Empty paragraph with bottom border -> horizontal rule / scene break
      if (!pd.text) {
        if (pd.hasBottomBorder && pd.images.length === 0) {
          items.push({ kind: 'break', text: '' });
        }
        for (const tb of pd.textBoxNodes || []) walkBodyContainer(tb);
        continue;
      }

      // Title / Subtitle paragraphs at start of document
      if (!seenBodyContent && pd.role === 'title' && !inlineTitle) {
        inlineTitle = cleanHeadingTitle(pd.text);
        for (const tb of pd.textBoxNodes || []) walkBodyContainer(tb);
        continue;
      }
      if (!seenBodyContent && pd.role === 'subtitle' && !inlineSubtitle) {
        inlineSubtitle = cleanHeadingTitle(pd.text);
        for (const tb of pd.textBoxNodes || []) walkBodyContainer(tb);
        continue;
      }

      // Scene break ornaments (* * *, ---, etc.)
      if (pd.role === 'body' && SCENE_BREAK_TEXT_RE.test(pd.text)) {
        items.push({ kind: 'break', text: pd.text });
        for (const tb of pd.textBoxNodes || []) walkBodyContainer(tb);
        continue;
      }

      // Resolve footnote / endnote references attached to this paragraph
      const resolvedRefSpecs = [];
      for (const rp of pd.refPoints) {
        const fnData = allNotes.get(rp.key);
        if (fnData) {
          resolvedRefSpecs.push({ at: rp.at, key: rp.key, mark: fnData.mark, fnData });
        }
      }

      const dir = pd.isRtl ? 'rtl' : detectDirection(pd.text, '', core.language || '');
      const dirProp = dir === 'rtl' ? { dir: 'rtl' } : {};

      if (pd.role === 'heading') {
        items.push({
          kind: 'h',
          level: Math.max(1, Math.min(6, pd.headingLevel || 1)),
          text: pd.text,
          em: pd.em,
          strong: pd.strong,
          sc: pd.sc,
          u: pd.u,
          strike: pd.strike,
          sup: pd.sup,
          sub: pd.sub,
          resolvedRefSpecs,
          ...dirProp,
        });
      } else if (pd.role === 'quote') {
        seenBodyContent = true;
        items.push({
          kind: 'quote',
          ...(pd.breakAt.length ? { breaks: true } : {}),
          text: applyBreaks(pd),
          em: pd.em,
          strong: pd.strong,
          sc: pd.sc,
          u: pd.u,
          strike: pd.strike,
          sup: pd.sup,
          sub: pd.sub,
          resolvedRefSpecs,
          ...dirProp,
        });
      } else if (pd.isVerse) {
        seenBodyContent = true;
        items.push({
          kind: 'verse',
          text: pd.text,
          lines: pd.lines,
          em: pd.em,
          strong: pd.strong,
          sc: pd.sc,
          u: pd.u,
          strike: pd.strike,
          sup: pd.sup,
          sub: pd.sub,
          resolvedRefSpecs,
          ...dirProp,
        });
      } else {
        seenBodyContent = true;
        // A line break typed inside the paragraph stays one. It takes the place of one space, so nothing else moves.
        items.push({
          kind: 'p',
          ...(pd.breakAt.length ? { breaks: true } : {}),
          text: applyBreaks(pd),
          em: pd.em,
          strong: pd.strong,
          sc: pd.sc,
          u: pd.u,
          strike: pd.strike,
          sup: pd.sup,
          sub: pd.sub,
          resolvedRefSpecs,
          ...dirProp,
        });
      }

      // Walk any text boxes anchored inside this paragraph so callouts/sidebars are never dropped
      for (const tb of pd.textBoxNodes || []) walkBodyContainer(tb);
    }
  }

  walkBodyContainer(bodyEl);

  if (items.length === 0 && !inlineTitle) {
    throw httpError(400, 'No readable text could be extracted from this Word document.');
  }
  if (items.length === 0 && inlineTitle) {
    items.push({ kind: 'h', level: 1, text: inlineTitle });
  }

  const fileStem = collapseProseWhitespace(path.basename(filename || 'document.docx', path.extname(filename || '.docx')));
  const { detectedDocTitle, sections } = splitBlocksIntoChapters(items, {
    fallbackTitle: inlineTitle || core.title || fileStem || 'Untitled',
    explicitTitle: inlineTitle || core.title || '',
  });

  if (sections.length === 0) {
    throw httpError(400, 'No readable text could be extracted from this Word document.');
  }

  // Prefer the visible document Title paragraph over stale docProps/core.xml template titles
  const finalTitle = inlineTitle || core.title || detectedDocTitle || fileStem || 'Untitled';
  const sourceHash = computeSourceHash(buf);

  return finalizeDocumentWork(archiveDir, {
    title: finalTitle,
    subtitle: inlineSubtitle,
    author: core.creator || 'Unknown',
    rawLang: core.language || '',
    subjects: core.subjects || [],
    tags: core.tags || [],
    note: core.description || '',
    edition: 'Word',
    sourceFormat: 'docx',
    sourceExt: '.docx',
    filename,
    sourceBuffer: buf,
    sourceHash,
    assets: extractedAssets,
    sections,
    options,
  });
}

export async function importDocxFile(archiveDir, filePath, options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!filePath || typeof filePath !== 'string') {
    throw httpError(400, 'Word document path is required.');
  }
  const resolved = options.allowOutsideArchive ? path.resolve(filePath) : safeResolve(archiveDir, filePath);
  let buf;
  try {
    buf = await fs.readFile(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw httpError(404, 'Word document was not found.');
    if (err && err.code === 'EISDIR') throw httpError(400, 'Path points to a folder, not a Word document.');
    throw err;
  }
  return importDocxBuffer(archiveDir, buf, path.basename(resolved), options);
}
