import fs from 'node:fs/promises';
import path from 'node:path';
import {
  httpError,
  stripSoftHyphens,
  collapseProseWhitespace,
  joinWrappedLines,
  computeSourceHash,
  inspectAndSanitizeImage,
  sanitizeAssetFilename,
  normalizeRanges,
  decodeBrokenUtf8,
  decodeTextBuffer,
  parseYearValue,
  splitBlocksIntoChapters,
  finalizeDocumentWork,
  safeResolve,
} from './common.mjs';

// ---------- YAML Frontmatter Parser ----------

function canOpenQuote(str, idx) {
  let j = idx - 1;
  while (j >= 0 && (str[j] === ' ' || str[j] === '\t')) j--;
  if (j < 0) return true;
  const prev = str[j];
  return prev === '[' || prev === '{' || prev === ',' || prev === ':';
}

function stripYamlComment(raw) {
  let inQuote = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < raw.length) {
        i++;
        continue;
      }
      if (inQuote === "'" && ch === "'" && raw[i + 1] === "'") {
        i++;
        continue;
      }
      if (ch === inQuote) inQuote = '';
    } else if ((ch === '"' || ch === "'") && canOpenQuote(raw, i)) {
      inQuote = ch;
    } else if (
      ch === '#' &&
      (i === 0 || /[ \t]/.test(raw[i - 1])) &&
      (i + 1 === raw.length || /[ \t]/.test(raw[i + 1]))
    ) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

function unquoteYamlKey(rawKey) {
  const k = rawKey.trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    return k.slice(1, -1).toLowerCase();
  }
  return k.toLowerCase();
}

function hasUnclosedFlow(str) {
  let depthSquare = 0;
  let depthCurly = 0;
  let inQuote = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < str.length) {
        i++;
        continue;
      }
      if (inQuote === "'" && ch === "'" && str[i + 1] === "'") {
        i++;
        continue;
      }
      if (ch === inQuote) inQuote = '';
    } else if ((ch === '"' || ch === "'") && canOpenQuote(str, i)) {
      inQuote = ch;
    } else if (ch === '[') {
      depthSquare++;
    } else if (ch === ']') {
      depthSquare = Math.max(0, depthSquare - 1);
    } else if (ch === '{') {
      depthCurly++;
    } else if (ch === '}') {
      depthCurly = Math.max(0, depthCurly - 1);
    }
  }
  return depthSquare > 0 || depthCurly > 0;
}

function hasUnclosedQuote(str) {
  const s = str.trim();
  if (!s || (s[0] !== '"' && s[0] !== "'")) return false;
  const q = s[0];
  for (let i = 1; i < s.length; i++) {
    const ch = s[i];
    if (q === '"' && ch === '\\' && i + 1 < s.length) {
      i++;
      continue;
    }
    if (q === "'" && ch === "'" && s[i + 1] === "'") {
      i++;
      continue;
    }
    if (ch === q) {
      return false;
    }
  }
  return true;
}

function parseYamlFlowMap(raw) {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return {};
  const obj = {};
  const parts = [];
  let cur = '';
  let inQuote = '';
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < inner.length) {
        cur += ch + inner[i + 1];
        i++;
        continue;
      }
      if (inQuote === "'" && ch === "'" && inner[i + 1] === "'") {
        cur += "''";
        i++;
        continue;
      }
      if (ch === inQuote) inQuote = '';
      cur += ch;
    } else if ((ch === '"' || ch === "'") && canOpenQuote(inner, i)) {
      inQuote = ch;
      cur += ch;
    } else if (ch === '[' || ch === '{') {
      depth++;
      cur += ch;
    } else if (ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
      cur += ch;
    } else if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  for (const part of parts) {
    const m = /^([A-Za-z0-9_.-]+|"[^"]+"|'[^']+')[ \t]*:[ \t]*(.*)$/.exec(part);
    if (m) {
      obj[unquoteYamlKey(m[1])] = parseYamlScalar(m[2]);
    }
  }
  return obj;
}

const DOUBLE_QUOTE_ESCAPES = { '\\': '\\', n: '\n', r: '\r', t: '\t', '"': '"', "'": "'" };

function parseYamlScalar(raw) {
  const v = stripYamlComment(String(raw || '').trim()).trim();
  if (!v || v === 'null' || v === '~') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    const inner = v.slice(1, -1);
    return v.startsWith('"')
      ? inner.replace(/\\(?:u([0-9a-f]{4})|x([0-9a-f]{2})|([\\nrt"']))/gi, (all, u, x, ch) =>
        u || x ? String.fromCharCode(parseInt(u || x, 16)) : DOUBLE_QUOTE_ESCAPES[ch] ?? all)
      : inner.replace(/''/g, "'");
  }
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    const items = [];
    let cur = '';
    let inQuote = '';
    let depth = 0;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (inQuote) {
        if (inQuote === '"' && ch === '\\' && i + 1 < inner.length) {
          cur += ch + inner[i + 1];
          i++;
          continue;
        }
        if (inQuote === "'" && ch === "'" && inner[i + 1] === "'") {
          cur += "''";
          i++;
          continue;
        }
        if (ch === inQuote) inQuote = '';
        cur += ch;
      } else if ((ch === '"' || ch === "'") && canOpenQuote(inner, i)) {
        inQuote = ch;
        cur += ch;
      } else if (ch === '[' || ch === '{') {
        depth++;
        cur += ch;
      } else if (ch === ']' || ch === '}') {
        depth = Math.max(0, depth - 1);
        cur += ch;
      } else if (ch === ',' && depth === 0) {
        const val = parseYamlScalar(cur);
        if (val !== null && val !== '') items.push(val);
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) {
      const val = parseYamlScalar(cur);
      if (val !== null && val !== '') items.push(val);
    }
    return items;
  }
  if (v.startsWith('{') && v.endsWith('}')) {
    return parseYamlFlowMap(v);
  }
  return v;
}

function lineIndent(line) {
  let n = 0;
  while (n < line.length && (line[n] === ' ' || line[n] === '\t')) {
    n += line[n] === '\t' ? 2 : 1;
  }
  return n;
}

function foldYamlBlockScalar(rawLines, style, chomp, explicitIndent) {
  let baseIndent = explicitIndent > 0 ? explicitIndent : Infinity;
  if (baseIndent === Infinity) {
    for (const l of rawLines) {
      if (l.trim()) baseIndent = Math.min(baseIndent, lineIndent(l));
    }
  }
  if (!Number.isFinite(baseIndent)) baseIndent = 0;
  const dedented = rawLines.map((l) => {
    if (!l.trim()) return '';
    let removed = 0;
    let idx = 0;
    while (idx < l.length && removed < baseIndent) {
      if (l[idx] === ' ') { removed += 1; idx += 1; }
      else if (l[idx] === '\t') { removed += 2; idx += 1; }
      else break;
    }
    return l.slice(idx);
  });

  while (dedented.length > 0 && dedented[dedented.length - 1] === '' && chomp !== 'keep') {
    dedented.pop();
  }

  if (style === '|') {
    return dedented.join('\n').trim();
  }

  let out = '';
  let blankRun = 0;
  let prevMoreIndented = false;
  for (let i = 0; i < dedented.length; i++) {
    const l = dedented[i];
    if (l === '') {
      blankRun++;
      continue;
    }
    const moreIndented = /^[ \t]/.test(l);
    if (!out) {
      out = l;
    } else if (blankRun > 0) {
      out += '\n'.repeat(blankRun === 1 && !moreIndented && !prevMoreIndented ? 2 : blankRun + 1) + l;
    } else if (moreIndented || prevMoreIndented) {
      out += '\n' + l;
    } else {
      out += ' ' + l;
    }
    blankRun = 0;
    prevMoreIndented = moreIndented;
  }
  return out.trim();
}

const URL_SCHEME_RE = /^(?:https?|ftp|mailto|file|data|urn)$/i;
const BLOCK_SCALAR_RE = /^([|>])(?:(\d+)([+-]?)|([+-]?)(\d*))$/;
const KNOWN_FM_KEYS = new Set([
  'title', 'subtitle', 'author', 'authors', 'translator', 'year', 'date', 'yearlabel',
  'language', 'lang', 'tags', 'collections', 'subjects', 'description', 'abstract',
  'keywords', 'publisher', 'isbn', 'edition', 'series', 'layout', 'draft', 'slug',
  'category', 'categories', 'id', 'uid', 'created', 'updated', 'modified', 'aliases',
]);

function matchYamlKey(trimmedLine) {
  // A name may be in any language and have several words: `größe`, `gelesen am`, `上映年`
  const spaced = /^([\p{L}\p{N}_.-](?:[\p{L}\p{M}\p{N}_./()-]|[ \t](?=[^\s:]))*|"[^"\n]+"|'[^'\n]+')[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/u.exec(trimmedLine);
  if (spaced) {
    return {
      key: unquoteYamlKey(spaced[1]),
      typed: spaced[1],
      rawRest: spaced[2] !== undefined ? stripYamlComment(spaced[2]).trim() : '',
    };
  }
  // Legacy no-space form (`title:Sea Log`), excluding URL schemes (`https://...`)
  const tight = /^([A-Za-z0-9_-]+):(\S.*)$/.exec(trimmedLine);
  if (tight && !URL_SCHEME_RE.test(tight[1]) && !tight[2].startsWith('//')) {
    return {
      key: tight[1].toLowerCase(),
      typed: tight[1],
      rawRest: stripYamlComment(tight[2]).trim(),
    };
  }
  return null;
}

const MAX_YAML_DEPTH = 16;

function parseYamlValue(lines, startIdx, parentIndent, rawRest, depth, meta) {
  if (depth > MAX_YAML_DEPTH) return { ok: false };
  let i = startIdx;

  // 1. Block scalar (`|`, `|-`, `|+`, `>`, `>-`, `>+`, `|2`, etc.)
  const bsMatch = rawRest ? BLOCK_SCALAR_RE.exec(rawRest) : null;
  if (bsMatch) {
    const style = bsMatch[1];
    const explicitIndent = Number(bsMatch[2] || bsMatch[5] || 0);
    const chompMark = bsMatch[3] || bsMatch[4] || '';
    const chomp = chompMark === '-' ? 'strip' : (chompMark === '+' ? 'keep' : 'clip');
    const blockLines = [];
    while (i < lines.length && (!lines[i].trim() || lineIndent(lines[i]) > parentIndent)) {
      blockLines.push(lines[i]);
      i++;
    }
    return { ok: true, value: foldYamlBlockScalar(blockLines, style, chomp, explicitIndent), nextIdx: i };
  }

  // 2. Multi-line flow sequence `[...]` or flow mapping `{...}`
  if ((rawRest.startsWith('[') || rawRest.startsWith('{')) && hasUnclosedFlow(rawRest)) {
    let acc = rawRest;
    while (i < lines.length && hasUnclosedFlow(acc)) {
      const nextClean = stripYamlComment(lines[i]).trim();
      if (nextClean) acc += ' ' + nextClean;
      i++;
    }
    if (hasUnclosedFlow(acc)) return { ok: false };
    return { ok: true, value: parseYamlScalar(acc), nextIdx: i };
  }

  // 3. Multi-line quoted scalar ("..." or '...')
  if ((rawRest.startsWith('"') || rawRest.startsWith("'")) && hasUnclosedQuote(rawRest)) {
    let acc = rawRest;
    let j = i;
    while (j < lines.length && hasUnclosedQuote(acc)) {
      if (lines[j].trim() && lineIndent(lines[j]) <= parentIndent) break;
      const nextLine = lines[j].trim();
      acc += nextLine === '' ? '\n' : ' ' + nextLine;
      j++;
    }
    if (!hasUnclosedQuote(acc)) {
      return { ok: true, value: parseYamlScalar(acc), nextIdx: j };
    }
    // Contraction at the start of a plain scalar (e.g. `title: 'Tis the Season`) — no closing quote anywhere
    if (rawRest.startsWith("'") && /^'[A-Za-z]/.test(rawRest)) {
      return { ok: true, value: stripYamlComment(rawRest).trim(), nextIdx: i };
    }
    return { ok: false };
  }

  // 4. Empty remainder -> look ahead for sequence (same or greater indent), nested mapping, or next-line value
  if (rawRest === '') {
    let k = i;
    while (k < lines.length && (!lines[k].trim() || lines[k].trim().startsWith('#'))) k++;
    if (k >= lines.length) return { ok: true, value: null, nextIdx: k };
    const childIndent = lineIndent(lines[k]);
    const firstTrim = lines[k].trim();
    const isSeqStart = /^-(?:[ \t]+|$)/.test(firstTrim);

    if (childIndent < parentIndent || (childIndent === parentIndent && !isSeqStart)) {
      return { ok: true, value: null, nextIdx: k };
    }
    if (isSeqStart) {
      return parseYamlSequence(lines, k, childIndent, depth + 1, meta);
    }
    if (matchYamlKey(firstTrim)) {
      return parseYamlMapping(lines, k, childIndent, depth + 1, meta);
    }
    // Indented next-line scalar / flow value (e.g. `description:\n  A long summary\n  on two lines.`)
    const firstVal = stripYamlComment(firstTrim).trim();
    if (depth === 0) meta.hadTopContinuation = true;
    return parseYamlValue(lines, k + 1, parentIndent, firstVal, depth + 1, meta);
  }

  // 5. Non-empty scalar with optional indented continuation lines
  let scalarRaw = rawRest;
  while (i < lines.length && lines[i].trim() && !lines[i].trim().startsWith('#') && lineIndent(lines[i]) > parentIndent) {
    if (depth === 0) meta.hadTopContinuation = true;
    const cont = stripYamlComment(lines[i]).trim();
    if (cont) scalarRaw += ' ' + cont;
    i++;
  }
  return { ok: true, value: parseYamlScalar(scalarRaw), nextIdx: i };
}

function parseYamlSequence(lines, startIdx, baseIndent, depth, meta) {
  if (depth > MAX_YAML_DEPTH) return { ok: false };
  const arr = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) {
      i++;
      continue;
    }
    const ind = lineIndent(line);
    if (ind < baseIndent) break;
    if (ind > baseIndent) return { ok: false };
    const trimmed = line.trim();
    if (!/^-(?:[ \t]+|$)/.test(trimmed)) break;

    const afterDash = trimmed.replace(/^-[ \t]*/, '');
    const itemRest = stripYamlComment(afterDash).trim();
    const contentIndent = ind + Math.max(2, trimmed.length - afterDash.length);
    i++;

    if (itemRest === '') {
      const sub = parseYamlValue(lines, i, ind, '', depth + 1, meta);
      if (!sub.ok) return { ok: false };
      if (sub.value !== null && sub.value !== '') arr.push(sub.value);
      i = sub.nextIdx;
      continue;
    }

    const kv = matchYamlKey(itemRest);
    if (kv) {
      const itemObj = {};
      const firstVal = parseYamlValue(lines, i, contentIndent, kv.rawRest, depth + 1, meta);
      if (!firstVal.ok) return { ok: false };
      itemObj[kv.key] = firstVal.value;
      i = firstVal.nextIdx;

      // Consume any sibling keys belonging to this mapping item (at indent > baseIndent)
      while (i < lines.length) {
        const nl = lines[i];
        if (!nl.trim() || nl.trim().startsWith('#')) { i++; continue; }
        const nInd = lineIndent(nl);
        if (nInd <= ind) break;
        const more = parseYamlMapping(lines, i, nInd, depth + 1, meta);
        if (!more.ok) return { ok: false };
        Object.assign(itemObj, more.value);
        i = more.nextIdx;
        break;
      }
      arr.push(itemObj);
      continue;
    }

    const valRes = parseYamlValue(lines, i, ind, itemRest, depth + 1, meta);
    if (!valRes.ok) return { ok: false };
    if (valRes.value !== null && valRes.value !== '') arr.push(valRes.value);
    i = valRes.nextIdx;
  }

  return { ok: true, value: arr, nextIdx: i };
}

function parseYamlMapping(lines, startIdx, baseIndent, depth, meta) {
  if (depth > MAX_YAML_DEPTH) return { ok: false };
  const obj = {};
  let i = startIdx;
  let sawKey = false;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) {
      i++;
      continue;
    }
    const ind = lineIndent(line);
    if (ind < baseIndent) break;
    if (ind > baseIndent) return { ok: false };
    const trimmed = line.trim();
    const kv = matchYamlKey(trimmed);
    if (!kv) return { ok: false };

    sawKey = true;
    if (depth === 0) (meta.typed ??= []).push(kv.typed);
    i++;
    const valRes = parseYamlValue(lines, i, baseIndent, kv.rawRest, depth, meta);
    if (!valRes.ok) return { ok: false };
    obj[kv.key] = valRes.value;
    i = valRes.nextIdx;
  }

  if (!sawKey) return { ok: false };
  return { ok: true, value: obj, nextIdx: i };
}

/**
 * Lines between two `---` rules are metadata only when they contain a known property key
 * (allowing spaced Obsidian keys like `date created:` alongside `title:`/`author:`) or when
 * there are at least two plain lowercase ASCII single-word keys (`status:`, `rating:`).
 * Names in any script, capitalized labels, multi-word phrases without a known key, or prose
 * stay in the book. When in doubt, it stays text.
 */
const PLAIN_ASCII_KEY_RE = /^[a-z][a-z0-9_.-]*$/;
const META_TOKEN_RE = /^(?:[a-z0-9][a-z0-9_.-]*|#[a-z0-9_/-]+|\/\S+|(?:https?|ftp|mailto|file):\/\/\S+)$/;
const TYPED_META_SCALAR_RE = /^(?:-?\d+(?:\.\d+)?|true|false|(?:https?|ftp|mailto|file):\/\/\S+|\/\S+|#[a-z0-9_/-]+|\d{4}-\d{2}(?:-\d{2})?(?:[T ]\S+)?|[a-z0-9]+[_-][a-z0-9_.-]*)$/;
const isNonProseMetaValue = (v) => v === null || typeof v !== 'string' || META_TOKEN_RE.test(v);
const isTypedMetaValue = (v) => v === null || typeof v !== 'string' || TYPED_META_SCALAR_RE.test(v);

function parseFrontmatter(text) {
  const match = /^---[ \t]*\n([\s\S]*?)\n(---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!match) return { fm: {}, body: text };

  const lines = match[1].split('\n');
  const closeFence = match[2];
  const meta = { hadTopContinuation: false };
  const res = parseYamlMapping(lines, 0, 0, 0, meta);
  if (!res.ok || res.nextIdx < lines.length) {
    // Non-YAML prose between two `---` rules is document content, not frontmatter!
    return { fm: {}, body: text };
  }

  const keys = Object.keys(res.value);
  if (keys.length === 0) return { fm: {}, body: text };
  const typed = meta.typed || [];
  const hasKnownKey = keys.some((k) => KNOWN_FM_KEYS.has(k));
  // Guard against prose like `---\nWarning: ...\n...\n` or `---\nNote: ...\n  continued.\n---`
  if (closeFence === '...' && keys.length < 2 && !hasKnownKey) {
    return { fm: {}, body: text };
  }
  if (meta.hadTopContinuation && keys.length === 1 && !hasKnownKey) {
    return { fm: {}, body: text };
  }
  // A lone Date:/Year: line with prose rather than a date/year stays as text.
  if (keys.length === 1 && (keys[0] === 'date' || keys[0] === 'year') && typeof res.value[keys[0]] === 'string' && !/\d/.test(res.value[keys[0]])) {
    return { fm: {}, body: text };
  }
  // Without a known key, only plainly structured lowercase ASCII properties count as metadata;
  // names in any script (Маша:, Zoë:, 太郎:, Korean), lowercase speakers (mom:/dad:),
  // lowercase phrases (for my mother:), capitalized labels (Alice:), and lone unknown keys stay text.
  if (!hasKnownKey) {
    const vals = Object.values(res.value);
    const hasSpokenPunct = vals.some((v) => typeof v === 'string' && /[?!？！]["'”’»]?$/u.test(v));
    const hasMetaShape = vals.some(isTypedMetaValue) || vals.every(isNonProseMetaValue);
    if (keys.length < 2 || typed.some((name) => !PLAIN_ASCII_KEY_RE.test(name)) || hasSpokenPunct || !hasMetaShape) {
      return { fm: {}, body: text };
    }
  }

  return { fm: res.value, body: text.slice(match[0].length) };
}

function extractAuthorString(val) {
  if (!val) return '';
  if (typeof val === 'string') return collapseProseWhitespace(val.replace(WIKI_LINK_RE, (_, inner) => wikiWords(inner)));
  if (Array.isArray(val)) {
    return val
      .map((item) => extractAuthorString(item))
      .filter(Boolean)
      .join(' & ');
  }
  if (typeof val === 'object') {
    if (typeof val.name === 'string' && val.name.trim()) {
      return collapseProseWhitespace(val.name);
    }
    const given = typeof val.given === 'string' ? collapseProseWhitespace(val.given) : '';
    const family = typeof val.family === 'string' ? collapseProseWhitespace(val.family) : '';
    if (given || family) return collapseProseWhitespace(`${given} ${family}`);
  }
  return '';
}

function toStringList(val) {
  if (!val) return [];
  if (Array.isArray(val)) {
    return val
      .map((x) => {
        if (typeof x === 'string' || typeof x === 'number') return collapseProseWhitespace(String(x));
        if (x && typeof x === 'object' && typeof x.name === 'string') return collapseProseWhitespace(x.name);
        return '';
      })
      .filter(Boolean);
  }
  if (typeof val === 'string') {
    return val.split(/[;,]+/).map((x) => collapseProseWhitespace(x)).filter(Boolean);
  }
  return [];
}

// ---------- Basic HTML Entity Decoding ----------

// ---------- What Obsidian and other editors write into Markdown ----------

const WIKI_LINK_RE = /\[\[([^[\]\n]+)\]\]/g;
const PICTURE_NAME_RE = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i;

/** After the bar of a picture stands how wide it is, or what it shows. */
const pictureWords = (parts) => parts.filter((t) => !/^\s*\d+(?:x\d+)?\s*$/.test(t)).join(' ').trim();

/** The words a link such as `Tides`, `Tides#Spring` or `Tides|the tides` is read by. */
function wikiWords(inner) {
  const bar = inner.indexOf('|');
  if (bar >= 0 && inner.slice(bar + 1).trim()) return inner.slice(bar + 1).trim();
  const [page, ...under] = (bar >= 0 ? inner.slice(0, bar) : inner).split('#').map((t) => t.trim());
  return [page, ...under.filter((t) => t && !t.startsWith('^'))].filter(Boolean).join(' > ') || inner;
}

// A fenced block, closed or not, or a piece of code in a line. Nothing in them is changed.
const CODE_RE = /(^[ \t]*(`{3,}(?=[^`\n]*$)|~{3,})[^\n]*(?:\n(?![ \t]*\2[`~]*[ \t]*$)[^\n]*)*(?:\n[^\n]*)?|(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\3(?!`))/gm;

function outsideCode(text, change) {
  let out = '';
  let from = 0;
  for (const m of text.matchAll(CODE_RE)) {
    out += change(text.slice(from, m.index)) + m[0];
    from = m.index + m[0].length;
  }
  return out + change(text.slice(from));
}

/**
 * Takes out what the writer's own editor does not show either: remarks (`%%…%%`, `<!-- … -->`), the names of
 * blocks (`^a1b2c3`), and where the links by name lead (`[id]: address`), which are put where they are used.
 */
function withoutHiddenSigns(text) {
  // Whichever begins first counts, code or remark. One alone on its line takes the line with it, so that it does not part a paragraph.
  const remark = ['<!--', '-->', '%%'].some((sign) => text.includes(sign)) ? '(?:(?<!\\\\)<!--[\\s\\S]*?-->|(?<![\\d%\\\\])%%(?!%)(?:(?!\\n[ \\t]*\\n)[\\s\\S])*?(?<!%)%%(?!%))' : '';
  let body = remark ? text.replace(new RegExp(`${CODE_RE.source}|^[ \\t]*%%[ \\t]*\\n[\\s\\S]*?\\n[ \\t]*%%[ \\t]*(?:\\n|$(?![\\s\\S]))|^[ \\t]*${remark}[ \\t]*\\n|${remark}`, 'gm'), (all, code) => code ?? '') : text;
  body = outsideCode(body, (t) => t.replace(/(?:^|[ \t]+)\^(?=[a-z]*\d)(?=\d*[a-z])[a-z\d]{6}[ \t]*$/gm, ''));

  const idOf = (raw) => raw.trim().replace(/\s+/g, ' ').toLowerCase();
  const places = new Map();
  const PLACE_RE = /^ {0,3}\[(?!\^)([^[\]\n]+)\]:[ \t]*(<[^>\n]*>|\S+)(?:[ \t]+("[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*(?:\n|$)/gm;
  // "as he said [1]", with the source under the text: both stay as they are, as in a printed paper
  const cited = new Set([...body.matchAll(/(?<!\])\[(\d+)\](?![(:[])/g)].map((m) => m[1]));
  body = outsideCode(body, (t) => t.replace(PLACE_RE, (all, id, to, title) => {
    // `[Aside]: goodbye` is a line of the text
    if (!/^(?:<|[a-z][a-z\d+.-]*:|www\.|[./#])|\.\w{2,5}(?:[/#?]|$)/i.test(to)) return all;
    if (cited.has(idOf(id))) return all;
    if (!places.has(idOf(id))) places.set(idOf(id), `${to}${title ? ` "${title.slice(1, -1).replace(/"/g, '')}"` : ''}`);
    return '';
  }));
  if (places.size) {
    body = outsideCode(body, (t) => t.replace(/(?<![\]\\])\[(?!\^)([^[\]]+)\](?![(:])(?:\[([^[\]]*)\])?/g, (all, words, id) => {
      const to = places.get(idOf(id || words));
      return to ? `[${words}](${to})` : all;
    }));
  }
  return body;
}

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

function decodeHtmlEntities(str) {
  return String(str || '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (m, hex, dec, named) => {
    if (hex) {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    if (dec) {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    const low = named.toLowerCase();
    return NAMED_ENTITIES[low] !== undefined ? NAMED_ENTITIES[low] : m;
  });
}

// ---------- Inline Markdown Parser (Exact UTF-16 Offsets) ----------

function isWordChar(ch) {
  return Boolean(ch && /[\p{L}\p{N}]/u.test(ch));
}

function findMatchingDelim(str, startIdx, endIdx, delim, requireWordBoundary) {
  const len = delim.length;
  let i = startIdx;
  while (i <= endIdx - len) {
    if (str[i] === '\\' && i + 1 < endIdx) {
      i += 2;
      continue;
    }
    if (str[i] === '`') {
      let ticks = 0;
      while (i + ticks < endIdx && str[i + ticks] === '`') ticks++;
      const closeTick = str.indexOf('`'.repeat(ticks), i + ticks);
      if (closeTick >= 0 && closeTick + ticks <= endIdx) {
        i = closeTick + ticks;
        continue;
      }
      i += ticks;
      continue;
    }
    if (str.slice(i, i + len) === delim) {
      const prev = i > 0 ? str[i - 1] : '';
      const next = i + len < endIdx ? str[i + len] : '';
      // Avoid matching a longer run of the same delimiter when looking for shorter (e.g. ** inside ***)
      const extraSame = next === delim[0];
      if (!extraSame && prev && !/\s/.test(prev) && (!requireWordBoundary || !isWordChar(next))) {
        return i;
      }
    }
    i++;
  }
  return -1;
}

const MAX_INLINE_SCAN_DEPTH = 64;

function computePairMatches(str, openCh, closeCh) {
  const map = new Map();
  const stack = [];
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\' && i + 1 < str.length) { i++; continue; }
    if (str[i] === openCh) stack.push(i);
    else if (str[i] === closeCh && stack.length > 0) map.set(stack.pop(), i);
  }
  return map;
}

function findLinkEnd(str, openBracketIdx, end, bracketMatches, parenMatches) {
  if (!bracketMatches || !parenMatches) return null;
  const closeBracket = bracketMatches.get(openBracketIdx);
  if (closeBracket === undefined || closeBracket >= end) return null;
  if (closeBracket + 1 >= end || str[closeBracket + 1] !== '(') return null;
  const closeParen = parenMatches.get(closeBracket + 1);
  if (closeParen === undefined || closeParen >= end) return null;
  return {
    labelStart: openBracketIdx + 1,
    labelEnd: closeBracket,
    endIdx: closeParen + 1,
  };
}

function parseMarkdownInline(rawText, footnoteDefs = null) {
  const input = stripSoftHyphens(rawText || '').replace(/\u00A0/g, ' ');
  const segments = [];
  // Precompute bracket/paren pairs ONCE over `input` so both unmatched brackets and deeply nested links stay O(N) time & memory
  const bracketMatches = input.includes('[') ? computePairMatches(input, '[', ']') : null;
  const parenMatches = bracketMatches && input.includes('](') ? computePairMatches(input, '(', ')') : null;

  function scan(start, end, flags, depth = 0) {
    if (start >= end) return;
    if (depth >= MAX_INLINE_SCAN_DEPTH) {
      segments.push({ text: input.slice(start, end), ...flags });
      return;
    }
    // Memoize unmatched delimiters per scan call so unmatched `*`/`_` stays O(N), never O(N^2)
    const noMatchDelims = new Set();
    let i = start;
    while (i < end) {
      const ch = input[i];

      // Backslash escape
      if (ch === '\\' && i + 1 < end && /[\\`*_{}[\]()#+\-.!~|<>&=%^]/.test(input[i + 1])) {
        segments.push({ text: input[i + 1], ...flags });
        i += 2;
        continue;
      }

      // Inline code span
      if (ch === '`') {
        let ticks = 0;
        while (i + ticks < end && input[i + ticks] === '`') ticks++;
        const close = input.indexOf('`'.repeat(ticks), i + ticks);
        if (close >= 0 && close + ticks <= end) {
          let code = input.slice(i + ticks, close);
          if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim().length > 0) {
            code = code.slice(1, -1);
          }
          segments.push({ text: code, ...flags, code: true });
          i = close + ticks;
          continue;
        }
      }

      // A named or numbered character, as in prose. In code it stays as typed.
      if (ch === '&') {
        const entity = /^&(?:#x[0-9a-f]+|#\d+|[a-z]+);/i.exec(input.slice(i, i + 40));
        if (entity && i + entity[0].length <= end) {
          segments.push({ text: decodeHtmlEntities(entity[0]).replace(/\u00A0/g, ' '), ...flags });
          i += entity[0].length;
          continue;
        }
      }

      // Footnote reference [^id]
      if (ch === '[' && i + 1 < end && input[i + 1] === '^') {
        const close = input.indexOf(']', i + 2);
        if (close > i + 2 && close < end) {
          const fnId = input.slice(i + 2, close).trim();
          if (fnId && !/\s/.test(fnId) && footnoteDefs && footnoteDefs.has(fnId)) {
            segments.push({ refId: fnId });
            i = close + 1;
            continue;
          }
        }
      }

      // Inline image ![alt](url) -> keep alt text cleanly
      if (ch === '!' && i + 1 < end && input[i + 1] === '[') {
        const embed = /^!\[\[([^[\]\n]+)\]\]/.exec(input.slice(i, Math.min(end, i + 400)));
        if (embed) {
          const [name, ...said] = embed[1].split('|');
          const picture = PICTURE_NAME_RE.test(name.trim());
          segments.push({ text: picture ? pictureWords(said) : wikiWords(embed[1]), ...flags });
          i += embed[0].length;
          continue;
        }
        const parsed = findLinkEnd(input, i + 1, end, bracketMatches, parenMatches);
        if (parsed) {
          if (parsed.labelEnd > parsed.labelStart) scan(parsed.labelStart, parsed.labelEnd, flags, depth + 1);
          i = parsed.endIdx;
          continue;
        }
      }

      // Link [label](url) or [[page|label]] -> keep label text cleanly
      if (ch === '[') {
        const wiki = /^\[\[([^[\]\n]+)\]\](?!\()/.exec(input.slice(i, Math.min(end, i + 400)));
        if (wiki) {
          segments.push({ text: wikiWords(wiki[1]), ...flags });
          i += wiki[0].length;
          continue;
        }
        const parsed = findLinkEnd(input, i, end, bracketMatches, parenMatches);
        if (parsed) {
          scan(parsed.labelStart, parsed.labelEnd, flags, depth + 1);
          i = parsed.endIdx;
          continue;
        }
      }

      // ~~crossed out~~ and ==marked==, which a book has as slanted
      if ((ch === '~' || ch === '=') && input[i + 1] === ch && input[i + 2] !== ch && input[i - 1] !== ch && i + 2 < end && !/\s/.test(input[i + 2]) && !noMatchDelims.has(ch)) {
        const closeIdx = ch === '=' && /[A-Za-z0-9]/.test(i > start ? input[i - 1] : '') ? -1 : findMatchingDelim(input, i + 2, end, ch + ch, false);
        if (closeIdx > i + 2) {
          scan(i + 2, closeIdx, ch === '~' ? { ...flags, strike: true } : { ...flags, em: true }, depth + 1);
          i = closeIdx + 2;
          continue;
        }
        noMatchDelims.add(ch);
      }

      // Emphasis / Strong delimiters: ***, ___, **, __, *, _
      if (ch === '*' || ch === '_') {
        const prev = i > start ? input[i - 1] : '';
        const wb = ch === '_';
        if (!wb || !isWordChar(prev)) {
          let matched = false;
          for (const len of [3, 2, 1]) {
            const delim = ch.repeat(len);
            if (noMatchDelims.has(delim)) continue;
            if (i + len >= end) continue;
            if (input.slice(i, i + len) !== delim) continue;
            if (input[i + len] === ch) continue;
            const afterOpen = input[i + len];
            if (!afterOpen || /\s/.test(afterOpen)) continue;
            const closeIdx = findMatchingDelim(input, i + len, end, delim, wb);
            if (closeIdx > i + len) {
              const nextFlags = {
                em: flags.em || len === 1 || len === 3,
                strong: flags.strong || len === 2 || len === 3,
                sc: flags.sc,
                strike: flags.strike,
              };
              scan(i + len, closeIdx, nextFlags, depth + 1);
              i = closeIdx + len;
              matched = true;
              break;
            } else {
              noMatchDelims.add(delim);
            }
          }
          if (matched) continue;
        }
      }

      // Strip unsafe inline <script>/<style> blocks and handle simple inline <br>
      if (ch === '<') {
        const rest = input.slice(i, end);
        const scriptMatch = /^<(script|style)\b[^>]*>[\s\S]*?<\/\1>/i.exec(rest);
        if (scriptMatch) {
          i += scriptMatch[0].length;
          continue;
        }
        const brMatch = /^<br\s*\/?>/i.exec(rest);
        if (brMatch) {
          segments.push({ text: ' ', ...flags });
          i += brMatch[0].length;
          continue;
        }
        const address = /^<((?:https?:\/\/|mailto:)[^\s<>]+|[^\s<>@/]+@[^\s<>@]+\.[^\s<>@]+)>/i.exec(input.slice(i, Math.min(end, i + 2000)));
        if (address) {
          segments.push({ text: address[1].replace(/^mailto:/i, ''), ...flags });
          i += address[0].length;
          continue;
        }
      }

      segments.push({ text: ch, ...flags });
      i++;
    }
  }

  scan(0, input.length, { em: false, strong: false, sc: false, strike: false, code: false }, 0);

  // Collapse whitespace cleanly while preserving exact UTF-16 ranges & ref offsets
  let out = '';
  const emRanges = [];
  const strongRanges = [];
  const scRanges = [];
  const strikeRanges = [];
  const codeRanges = [];
  const refPoints = [];
  let curEm = -1;
  let curStrong = -1;
  let curSc = -1;
  let curStrike = -1;
  let curCode = -1;
  let seenNonSpace = false;
  let pendingSpace = false;
  let pendingFlags = null;

  const pushChar = (ch, f) => {
    const pos = out.length;
    out += ch;
    if (f.em) { if (curEm < 0) curEm = pos; } else if (curEm >= 0) { emRanges.push([curEm, pos]); curEm = -1; }
    if (f.strong) { if (curStrong < 0) curStrong = pos; } else if (curStrong >= 0) { strongRanges.push([curStrong, pos]); curStrong = -1; }
    if (f.sc) { if (curSc < 0) curSc = pos; } else if (curSc >= 0) { scRanges.push([curSc, pos]); curSc = -1; }
    if (f.strike) { if (curStrike < 0) curStrike = pos; } else if (curStrike >= 0) { strikeRanges.push([curStrike, pos]); curStrike = -1; }
    if (f.code) { if (curCode < 0) curCode = pos; } else if (curCode >= 0) { codeRanges.push([curCode, pos]); curCode = -1; }
  };

  for (const seg of segments) {
    if (seg.refId) {
      refPoints.push({ at: out.length, id: seg.refId });
      continue;
    }
    const s = seg.text || '';
    for (let k = 0; k < s.length; k++) {
      const ch = s[k];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        if (seenNonSpace) {
          pendingSpace = true;
          pendingFlags = pendingFlags
            ? { em: pendingFlags.em && seg.em, strong: pendingFlags.strong && seg.strong, sc: pendingFlags.sc && seg.sc, strike: pendingFlags.strike && seg.strike, code: pendingFlags.code && seg.code }
            : { em: seg.em, strong: seg.strong, sc: seg.sc, strike: seg.strike, code: seg.code };
        }
      } else {
        if (pendingSpace) {
          pushChar(' ', {
            em: pendingFlags.em && seg.em,
            strong: pendingFlags.strong && seg.strong,
            sc: pendingFlags.sc && seg.sc,
            strike: pendingFlags.strike && seg.strike,
            code: pendingFlags.code && seg.code,
          });
          pendingSpace = false;
          pendingFlags = null;
        }
        seenNonSpace = true;
        pushChar(ch, seg);
      }
    }
  }

  const end = out.length;
  if (curEm >= 0) emRanges.push([curEm, end]);
  if (curStrong >= 0) strongRanges.push([curStrong, end]);
  if (curSc >= 0) scRanges.push([curSc, end]);
  if (curStrike >= 0) strikeRanges.push([curStrike, end]);
  if (curCode >= 0) codeRanges.push([curCode, end]);

  return {
    text: out,
    em: normalizeRanges(emRanges, end),
    strong: normalizeRanges(strongRanges, end),
    sc: normalizeRanges(scRanges, end),
    strike: normalizeRanges(strikeRanges, end),
    ...(codeRanges.length ? { _code: normalizeRanges(codeRanges, end) } : {}),
    refPoints,
  };
}

// ---------- Footnote Definition Extractor (Multi-Paragraph) ----------

function extractFootnoteDefinitions(bodyText) {
  const lines = bodyText.split('\n');
  const keptLines = [];
  const defs = new Map();
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Track fenced code blocks so [^1]: inside code isn't treated as a footnote definition
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const fChar = fenceMatch[1][0];
      const fLen = fenceMatch[1].length;
      if (!inFence) {
        inFence = true;
        fenceChar = fChar;
        fenceLen = fLen;
      } else if (fChar === fenceChar && fLen >= fenceLen && /^ {0,3}(?:`+|~+)[ \t]*$/.test(line)) {
        inFence = false;
      }
      keptLines.push(line);
      i++;
      continue;
    }

    if (inFence) {
      keptLines.push(line);
      i++;
      continue;
    }

    const fnMatch = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(line);
    if (!fnMatch) {
      keptLines.push(line);
      i++;
      continue;
    }

    const id = fnMatch[1].trim();
    const rawParas = [];
    let curParaLines = [];
    if (fnMatch[2].trim()) curParaLines.push(fnMatch[2].trim());
    i++;

    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim()) {
        // Peek past consecutive blank lines to see if an indented continuation paragraph follows
        let peek = i + 1;
        while (peek < lines.length && !lines[peek].trim()) peek++;
        if (peek < lines.length && /^(?: {2,}|\t)\S/.test(lines[peek])) {
          if (curParaLines.length) {
            rawParas.push(joinWrappedLines(curParaLines));
            curParaLines = [];
          }
          i = peek;
          continue;
        }
        break;
      }
      // Indented continuation line
      if (/^(?: {2,}|\t)/.test(next)) {
        curParaLines.push(next.replace(/^(?: {1,4}|\t)/, '').trim());
        i++;
        continue;
      }
      // New footnote definition or structural block ends this footnote
      if (
        /^ {0,3}\[\^[^\]\s]+\]:/.test(next) ||
        /^ {0,3}#{1,6}\s/.test(next) ||
        /^ {0,3}(?:`{3,}|~{3,})/.test(next) ||
        /^ {0,3}>\s?/.test(next) ||
        /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(next)
      ) {
        break;
      }
      // Lazy continuation line directly after first paragraph
      if (curParaLines.length > 0 && rawParas.length === 0) {
        curParaLines.push(next.trim());
        i++;
        continue;
      }
      break;
    }

    if (curParaLines.length) rawParas.push(joinWrappedLines(curParaLines));

    const parsedParas = rawParas.map((p) => parseMarkdownInline(p, null)).filter((p) => p.text.length > 0);
    if (parsedParas.length > 0) {
      defs.set(id, {
        id,
        mark: /^\d+$/.test(id) ? id : String(defs.size + 1),
        paragraphs: parsedParas.map((p) => p.text),
        em: parsedParas.map((p) => p.em),
        strong: parsedParas.map((p) => p.strong),
        sc: parsedParas.map((p) => p.sc),
        strike: parsedParas.map((p) => p.strike),
        ...(parsedParas.some((p) => p._code?.length) ? { _code: parsedParas.map((p) => p._code || []) } : {}),
      });
    }
  }

  return { bodyWithoutDefs: keptLines.join('\n'), footnoteDefs: defs };
}

// ---------- Safe Local Image Loader (Jailed Inside sourceDir) ----------

async function createSafeLocalImageResolver(sourceDir, extractedAssets) {
  if (!sourceDir) return null;
  let realSourceDir;
  try {
    realSourceDir = await fs.realpath(sourceDir);
  } catch {
    return null;
  }
  const cache = new Map();

  return async function resolveLocalImage(rawSrc) {
    const trimmed = String(rawSrc || '').trim().replace(/^<|>$/g, '');
    if (!trimmed) return null;
    // Block URLs, absolute paths, drive letters, and NUL bytes
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\') || trimmed.includes('\0')) {
      return null;
    }
    let decoded = trimmed;
    try {
      decoded = decodeURIComponent(trimmed);
    } catch {
      // keep raw
    }
    if (cache.has(decoded)) return cache.get(decoded);

    let candidate;
    try {
      candidate = safeResolve(sourceDir, decoded);
    } catch {
      cache.set(decoded, null);
      return null;
    }

    let realCandidate;
    try {
      realCandidate = await fs.realpath(candidate);
    } catch {
      cache.set(decoded, null);
      return null;
    }
    const rel = path.relative(realSourceDir, realCandidate);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      cache.set(decoded, null);
      return null;
    }

    let rawBuf;
    try {
      rawBuf = await fs.readFile(realCandidate);
    } catch {
      cache.set(decoded, null);
      return null;
    }

    const checked = inspectAndSanitizeImage(rawBuf, '', decoded);
    if (!checked || (checked.width && checked.height && checked.width <= 2 && checked.height <= 2)) {
      cache.set(decoded, null);
      return null;
    }

    const assetFilename = sanitizeAssetFilename(decoded, extractedAssets.length + 1, checked.ext);
    extractedAssets.push({ filename: assetFilename, buffer: checked.buffer });
    const info = {
      src: `assets/${assetFilename}`,
      width: checked.width,
      height: checked.height,
      filename: assetFilename,
    };
    cache.set(decoded, info);
    return info;
  };
}

// ---------- Block-Level Markdown Parser ----------

function isHrLine(line) {
  return /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line);
}

function isTableSeparatorLine(line) {
  return /^\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)+\|?[ \t]*$/.test(line) ||
    /^\|[ \t]*:?-{2,}:?[ \t]*\|[ \t]*$/.test(line);
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

// An indented bullet or number. A number that long is a year at the start of a wrapped line.
const NESTED_ITEM_RE = /^[ \t]+(?:[-*+]|\d{1,3}[.)])[ \t]+/;

const indentOf = (line) => /^[ \t]*/.exec(line)[0].replace(/\t/g, '    ').length;

/**
 * The lines a fence indented under a list item may hold, closed or not. They are read as they always were, so
 * that no dash of your code is taken for a list's.
 */
function fencedLines(lines) {
  const inside = new Set();
  let close = null;
  for (let i = 0; i < lines.length; i++) {
    if (close) {
      inside.add(i);
      if (close.test(lines[i])) close = null;
    } else {
      const open = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/.exec(lines[i]);
      if (open) close = new RegExp(`^[ \\t]*${open[1][0]}{${open[1].length},}[ \\t]*$`);
    }
  }
  return inside;
}

function findClosingParen(str, openIdx) {
  let depth = 0;
  let inQuote = '';
  let inAngle = false;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\' && i + 1 < str.length) {
      i++;
      continue;
    }
    if (inQuote) {
      if (ch === inQuote) inQuote = '';
      continue;
    }
    if (inAngle) {
      if (ch === '>') inAngle = false;
      continue;
    }
    if (ch === '<' && i === openIdx + 1) {
      inAngle = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && i > openIdx + 1 && /\s/.test(str[i - 1])) {
      inQuote = ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function matchStandaloneImage(line) {
  let s = line.replace(/[ \t]+$/, '');
  // Strip optional Pandoc attribute block `{width=50% #fig:1}` at end of line
  s = s.replace(/[ \t]*\{[^}\n]*\}$/, '');
  // Unwrap linked image `[![alt](src "cap")](href)` (allowing inner `{...}` attrs and parens in href/caption)
  const leadLink = /^ {0,3}\[(!\[[^\]]*\]\()/.exec(s);
  if (leadLink) {
    const innerOpen = leadLink[0].length - 1;
    const innerClose = findClosingParen(s, innerOpen);
    if (innerClose > innerOpen) {
      let pos = innerClose + 1;
      const innerAttr = /^[ \t]*\{[^}\n]*\}/.exec(s.slice(pos));
      if (innerAttr) pos += innerAttr[0].length;
      if (s[pos] === ']' && s[pos + 1] === '(') {
        const outerClose = findClosingParen(s, pos + 1);
        if (outerClose === s.length - 1) {
          s = s.slice(leadLink[0].length - leadLink[1].length, innerClose + 1);
        }
      }
    }
  }
  const embed = /^ {0,3}!\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]$/.exec(s);
  if (embed && PICTURE_NAME_RE.test(embed[1].trim())) {
    return { alt: pictureWords((embed[2] || '').split('|')), rawSrc: embed[1].trim(), caption: '' };
  }
  const head = /^ {0,3}!\[([^\]]*)\]\(/.exec(s);
  if (!head) return null;
  const openIdx = head[0].length - 1;
  const closeIdx = findClosingParen(s, openIdx);
  if (closeIdx !== s.length - 1) return null;
  const alt = head[1] || '';
  const inner = s.slice(openIdx + 1, closeIdx).trim();
  if (!inner) return null;
  if (inner.startsWith('<')) {
    const bm = /^<([^>]+)>(?:\s+(?:"([^"]*)"|'([^']*)'))?$/.exec(inner);
    if (!bm) return null;
    return { alt, rawSrc: `<${bm[1]}>`, caption: bm[2] || bm[3] || '' };
  }
  const tm = /^(.+?)\s+(?:"([^"]*)"|'([^']*)')$/.exec(inner);
  if (tm) return { alt, rawSrc: tm[1].trim(), caption: tm[2] || tm[3] || '' };
  return { alt, rawSrc: inner, caption: '' };
}

async function parseMarkdownBlocks(bodyText, footnoteDefs, resolveLocalImage) {
  const lines = bodyText.split('\n');
  const items = [];
  let i = 0;
  let listEnd = -1; // how many items there were when the last list item ended
  let listColumn = 0; // where that item's words start
  const fenced = fencedLines(lines);
  // A list item under one whose words start at `column`. Further in than that, it is code.
  const nested = (at, column) =>
    !fenced.has(at) && NESTED_ITEM_RE.test(lines[at]) && !isHrLine(lines[at].trim()) && indentOf(lines[at]) <= column + 3;

  const makeResolvedRefs = (refPoints) => {
    const out = [];
    for (const rp of refPoints || []) {
      const fnData = footnoteDefs.get(rp.id);
      if (fnData) out.push({ at: rp.at, key: rp.id, mark: fnData.mark, fnData });
    }
    return out;
  };

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code / verse block (``` or ~~~)
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fenceMatch) {
      const fChar = fenceMatch[1][0];
      const fLen = fenceMatch[1].length;
      const codeLines = [];
      i++;
      while (i < lines.length) {
        const cl = lines[i];
        if (new RegExp(`^ {0,3}${fChar}{${fLen},}[ \\t]*$`).test(cl)) {
          i++;
          break;
        }
        codeLines.push(stripSoftHyphens(cl).replace(/^[ \t]+/, (lead) => lead.replace(/\t/g, '    ')));
        i++;
      }
      while (codeLines.length && !codeLines[0].trim()) codeLines.shift();
      while (codeLines.length && !codeLines[codeLines.length - 1].trim()) codeLines.pop();
      if (codeLines.length > 0) {
        const lineObjs = codeLines.map((l) => {
          const leadSpaces = (l.match(/^( +)/) || [''])[0].length;
          return { text: l.trim(), indent: Math.min(8, Math.floor(leadSpaces / 2)) };
        });
        items.push({
          kind: 'verse',
          text: lineObjs.map((l) => l.text).join('\n'),
          lines: lineObjs,
        });
      }
      continue;
    }

    // ATX Heading (# .. ######)
    const atxMatch = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+[ \t]*)?$/.exec(line);
    if (atxMatch && (atxMatch[2] || '').trim()) {
      const level = atxMatch[1].length;
      const rich = parseMarkdownInline(atxMatch[2].trim(), footnoteDefs);
      if (rich.text) {
        items.push({
          kind: 'h',
          level,
          text: rich.text,
          em: rich.em,
          strong: rich.strong,
          sc: rich.sc,
          strike: rich.strike,
          ...(rich._code?.length ? { _code: rich._code } : {}),
          resolvedRefSpecs: makeResolvedRefs(rich.refPoints),
        });
      }
      i++;
      continue;
    }

    // Horizontal rule / scene break (only when not a Setext underline under a paragraph, handled in paragraph branch)
    if (isHrLine(line)) {
      const trimmed = line.trim();
      items.push({ kind: 'break', text: trimmed === '---' || trimmed === '___' ? '' : trimmed });
      i++;
      continue;
    }

    // Standalone image ![alt](src "caption"), including paths with spaces, {width=...}, or linked images
    const imgMatch = matchStandaloneImage(line);
    if (imgMatch) {
      const alt = collapseProseWhitespace(stripSoftHyphens(imgMatch.alt));
      const rawSrc = imgMatch.rawSrc;
      const caption = collapseProseWhitespace(stripSoftHyphens(imgMatch.caption));
      const resolved = resolveLocalImage ? await resolveLocalImage(rawSrc) : null;
      if (resolved) {
        items.push({
          kind: 'image',
          src: resolved.src,
          ...(resolved.width ? { width: resolved.width } : {}),
          ...(resolved.height ? { height: resolved.height } : {}),
          alt,
          caption,
          text: caption || alt,
        });
      } else {
        for (const words of new Set([alt, caption])) {
          if (words) items.push({ kind: 'p', text: words, em: [], strong: [], sc: [], resolvedRefSpecs: [] });
        }
      }
      i++;
      continue;
    }

    // Blockquote (> ...)
    if (/^ {0,3}>\s?/.test(line)) {
      const quoteParas = [];
      let curQ = [];
      // `> [!note] Mind the tide`: the sign goes, the title is a line of its own
      const callout = /^ {0,3}>\s?\[![\p{L}\p{N}_|-]+\][+-]?[ \t]*(.*)$/u.exec(line);
      if (callout) {
        if (callout[1].trim()) quoteParas.push(callout[1].trim());
        i++;
      }
      while (i < lines.length && /^ {0,3}>\s?/.test(lines[i])) {
        const inner = lines[i].replace(/^ {0,3}>\s?/, '');
        if (!inner.trim()) {
          if (curQ.length) {
            quoteParas.push(joinWrappedLines(curQ));
            curQ = [];
          }
        } else {
          curQ.push(inner.trim());
        }
        i++;
      }
      if (curQ.length) quoteParas.push(joinWrappedLines(curQ));

      for (const qp of quoteParas) {
        const rich = parseMarkdownInline(qp, footnoteDefs);
        if (rich.text) {
          items.push({
            kind: 'quote',
            text: rich.text,
            em: rich.em,
            strong: rich.strong,
            sc: rich.sc,
            strike: rich.strike,
            ...(rich._code?.length ? { _code: rich._code } : {}),
            resolvedRefSpecs: makeResolvedRefs(rich.refPoints),
          });
        }
      }
      continue;
    }

    // GFM Pipe Table (resolves inline markdown and footnote references inside cells)
    if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const rawHeaderCells = splitTableRow(line);
      i += 2;
      const rawRows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !isHrLine(lines[i])) {
        const rowCells = splitTableRow(lines[i]);
        if (rowCells.some(Boolean)) rawRows.push(rowCells);
        i++;
      }

      const tableRefPoints = [];
      const parseRowRich = (rawRow) => rawRow.map((cell) => parseMarkdownInline(cell, footnoteDefs));
      const parsedHeaderRow = rawHeaderCells.some(Boolean) ? parseRowRich(rawHeaderCells) : null;
      const parsedBodyRows = rawRows.map(parseRowRich);

      const headers = parsedHeaderRow ? [parsedHeaderRow.map((c) => c.text)] : [];
      const rows = parsedBodyRows.map((r) => r.map((c) => c.text));

      // Assemble table text while tracking exact UTF-16 offsets of any footnote refs inside cells
      const allRichRows = [...(parsedHeaderRow ? [parsedHeaderRow] : []), ...parsedBodyRows];
      let text = '';
      for (const richRow of allRichRows) {
        const nonEmptyCells = richRow.filter((c) => c.text || c.refPoints.length > 0);
        if (!nonEmptyCells.length) continue;
        if (text.length > 0) text += '\n';
        for (let ci = 0; ci < nonEmptyCells.length; ci++) {
          if (ci > 0) text += ' | ';
          const baseOff = text.length;
          const cell = nonEmptyCells[ci];
          text += cell.text;
          for (const rp of cell.refPoints) {
            tableRefPoints.push({ at: baseOff + rp.at, id: rp.id });
          }
        }
      }

      if (text) {
        items.push({
          kind: 'table',
          caption: '',
          headers,
          rows,
          text,
          resolvedRefSpecs: makeResolvedRefs(tableRefPoints),
        });
      }
      continue;
    }

    // Unordered or Ordered List item (- / * / + / 1.)
    // Preserve ordered numbers (e.g. "1. Boil water", "1984. That was the year.") so numbers are never deleted!
    const under = items.length > 0 && items.length === listEnd && nested(i, listColumn);
    const unorderedMatch = /^ {0,3}[-*+][ \t]+(.*)$/.exec(line) || (under && /^\s*[-*+][ \t]+(.*)$/.exec(line));
    const orderedMatch = !unorderedMatch
      ? /^ {0,3}(\d+[.)])[ \t]+(.*)$/.exec(line) || (under && /^\s*(\d+[.)])[ \t]+(.*)$/.exec(line))
      : null;
    if (unorderedMatch || orderedMatch) {
      const firstLine = orderedMatch
        ? `${orderedMatch[1]} ${orderedMatch[2].trim()}`
        : unorderedMatch[1].trim();
      const itemLines = [firstLine];
      const column = indentOf(line) + /(?:[-*+]|\d+[.)])[ \t]+/.exec(line)[0].length;
      i++;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^ {0,3}(?:[-*+]|\d+[.)])[ \t]+/.test(lines[i]) &&
        !nested(i, column) &&
        !/^ {0,3}#{1,6}\s/.test(lines[i]) &&
        !/^ {0,3}(?:`{3,}|~{3,})/.test(lines[i]) &&
        !/^ {0,3}>\s?/.test(lines[i]) &&
        !isHrLine(lines[i])
      ) {
        itemLines.push(lines[i].trim());
        i++;
      }
      const rich = parseMarkdownInline(joinWrappedLines(itemLines), footnoteDefs);
      if (rich.text) {
        items.push({
          kind: 'p',
          text: rich.text,
          em: rich.em,
          strong: rich.strong,
          sc: rich.sc,
          strike: rich.strike,
          ...(rich._code?.length ? { _code: rich._code } : {}),
          resolvedRefSpecs: makeResolvedRefs(rich.refPoints),
        });
      }
      listEnd = items.length;
      listColumn = column;
      continue;
    }

    // Paragraph (or Setext heading if next line is === or ---)
    const paraLines = [line.trim()];
    i++;
    let setextLevel = 0;
    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim()) break;
      if (/^ {0,3}={2,}[ \t]*$/.test(next)) {
        setextLevel = 1;
        i++;
        break;
      }
      if (/^ {0,3}-{2,}[ \t]*$/.test(next) && !/-[ \t]+-/.test(next)) {
        setextLevel = 2;
        i++;
        break;
      }
      if (
        /^ {0,3}#{1,6}\s/.test(next) ||
        /^ {0,3}(?:`{3,}|~{3,})/.test(next) ||
        /^ {0,3}>\s?/.test(next) ||
        isHrLine(next) ||
        Boolean(matchStandaloneImage(next)) ||
        // CommonMark: only bullet lists or `1.` can interrupt a paragraph (so "1952. He left..." stays in the paragraph!)
        /^ {0,3}(?:[-*+]|1[.)])[ \t]+/.test(next) ||
        (next.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next.trim());
      i++;
    }

    const rich = parseMarkdownInline(joinWrappedLines(paraLines), footnoteDefs);
    if (!rich.text) continue;
    if (setextLevel > 0) {
      items.push({
        kind: 'h',
        level: setextLevel,
        text: rich.text,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
        strike: rich.strike,
        ...(rich._code?.length ? { _code: rich._code } : {}),
        resolvedRefSpecs: makeResolvedRefs(rich.refPoints),
      });
    } else {
      items.push({
        kind: 'p',
        text: rich.text,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
        strike: rich.strike,
        ...(rich._code?.length ? { _code: rich._code } : {}),
        resolvedRefSpecs: makeResolvedRefs(rich.refPoints),
      });
    }
  }

  return items;
}

// ---------- Main Markdown Importer ----------

export async function importMarkdownBuffer(archiveDir, buffer, filename = 'document.md', options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (buf.length === 0) {
    throw httpError(400, 'The file is empty.');
  }

  const rawText = stripSoftHyphens(decodeTextBuffer(buf)).replace(/\r\n?/g, '\n');
  if (!rawText.trim()) {
    throw httpError(400, 'The Markdown file contains no readable text.');
  }

  const { fm, body } = parseFrontmatter(rawText);
  const { bodyWithoutDefs, footnoteDefs } = extractFootnoteDefinitions(withoutHiddenSigns(body));

  const extractedAssets = [];
  const resolveLocalImage = await createSafeLocalImageResolver(
    options._sourceDir || options.sourceDir || null,
    extractedAssets
  );
  const items = await parseMarkdownBlocks(bodyWithoutDefs, footnoteDefs, resolveLocalImage);

  if (items.length === 0) {
    throw httpError(400, 'No readable text could be extracted from this Markdown file.');
  }

  const fileStem = collapseProseWhitespace(path.basename(filename || 'document.md', path.extname(filename || '.md')));
  const fmTitle = typeof fm.title === 'string' ? collapseProseWhitespace(fm.title.replace(WIKI_LINK_RE, (_, inner) => wikiWords(inner))) : '';
  const fmSubtitle = typeof fm.subtitle === 'string' ? collapseProseWhitespace(fm.subtitle) : '';

  const { detectedDocTitle, sections } = splitBlocksIntoChapters(items, {
    fallbackTitle: fmTitle || fileStem || 'Untitled',
    explicitTitle: fmTitle || '',
  });

  if (sections.length === 0) {
    throw httpError(400, 'No readable text could be extracted from this Markdown file.');
  }

  // Keep any unreferenced footnote definitions at the end so no note text is silently discarded
  const referencedFnKeys = new Set();
  for (const sec of sections) {
    for (const it of sec.bodyItems || []) {
      for (const rs of it.resolvedRefSpecs || []) {
        if (rs && rs.key) referencedFnKeys.add(rs.key);
      }
    }
  }
  const unreferencedNotes = [];
  for (const [fnId, fnData] of footnoteDefs.entries()) {
    if (!referencedFnKeys.has(fnId)) {
      unreferencedNotes.push({ fnId, fnData });
    }
  }
  if (unreferencedNotes.length > 0) {
    sections.push({
      title: 'Notes',
      label: '',
      matter: 'back',
      depth: 0,
      tocAncestors: [],
      tocParentGroup: null,
      bodyItems: unreferencedNotes.map(({ fnId, fnData }) => ({
        kind: 'p',
        text: `${fnData.mark || fnId}. ${fnData.paragraphs.join('\n\n')}`,
      })),
    });
  }

  const finalTitle = fmTitle || detectedDocTitle || fileStem || 'Untitled';
  const rawAuthor = extractAuthorString(fm.author) || extractAuthorString(fm.authors);
  const translator = typeof fm.translator === 'string' ? collapseProseWhitespace(fm.translator) : null;
  const parsedYear = parseYearValue(fm.year ?? fm.date);
  const yearLabel = typeof fm.yearlabel === 'string' && fm.yearlabel.trim()
    ? fm.yearlabel.trim()
    : parsedYear.yearLabel;
  const rawLang = typeof fm.language === 'string' ? fm.language : (typeof fm.lang === 'string' ? fm.lang : '');
  const fmTags = toStringList(fm.tags);
  const fmCollections = toStringList(fm.collections);
  const fmSubjects = toStringList(fm.subjects);
  const fmNote = typeof fm.description === 'string' ? fm.description : '';
  const sourceHash = computeSourceHash(buf);

  return finalizeDocumentWork(archiveDir, {
    title: finalTitle,
    subtitle: fmSubtitle,
    author: rawAuthor || 'Unknown',
    translator,
    year: parsedYear.year,
    yearLabel,
    rawLang,
    subjects: fmSubjects,
    tags: fmTags,
    collections: fmCollections,
    note: fmNote,
    edition: 'Markdown',
    sourceFormat: 'md',
    sourceExt: '.md',
    filename,
    sourceBuffer: buf,
    sourceHash,
    assets: extractedAssets,
    sections,
    options,
  });
}

export async function importMarkdownFile(archiveDir, filePath, options = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!filePath || typeof filePath !== 'string') {
    throw httpError(400, 'Markdown file path is required.');
  }
  const resolved = options.allowOutsideArchive ? path.resolve(filePath) : safeResolve(archiveDir, filePath);
  let buf;
  try {
    buf = await fs.readFile(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') throw httpError(404, 'Markdown file was not found.');
    if (err && err.code === 'EISDIR') throw httpError(400, 'Path points to a folder, not a Markdown file.');
    throw err;
  }
  return importMarkdownBuffer(archiveDir, buf, path.basename(resolved), {
    ...options,
    _sourceDir: path.dirname(resolved),
  });
}

function createMemoryImageResolver(assets, extractedAssets) {
  if (!Array.isArray(assets) || !assets.length) return () => null;
  const byRel = new Map();
  const byBase = new Map();
  for (const a of assets) {
    if (!a || typeof a.relPath !== 'string' || typeof a.dataBase64 !== 'string') continue;
    const norm = a.relPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    if (!norm) continue;
    byRel.set(norm, a);
    const base = path.posix.basename(norm);
    if (base && !byBase.has(base)) byBase.set(base, a);
  }
  const cache = new Map();

  return (baseDir) => async function resolveLocalImage(rawSrc) {
    const trimmed = String(rawSrc || '').trim().replace(/^<|>$/g, '');
    if (!trimmed) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\') || trimmed.includes('\0')) {
      return null;
    }
    let decoded = trimmed;
    try {
      decoded = decodeURIComponent(trimmed);
    } catch {
      // keep raw
    }
    const clean = decoded.replace(/\\/g, '/');
    const joined = baseDir ? path.posix.normalize(path.posix.join(baseDir, clean)) : path.posix.normalize(clean);
    const hit = (!joined.startsWith('..') && byRel.get(joined.toLowerCase())) || byBase.get(path.posix.basename(clean).toLowerCase());
    if (!hit) return null;
    const cacheKey = hit.relPath.toLowerCase();
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    let rawBuf;
    try {
      rawBuf = Buffer.from(hit.dataBase64, 'base64');
    } catch {
      cache.set(cacheKey, null);
      return null;
    }
    const checked = inspectAndSanitizeImage(rawBuf, '', hit.relPath);
    if (!checked || (checked.width && checked.height && checked.width <= 2 && checked.height <= 2)) {
      cache.set(cacheKey, null);
      return null;
    }
    const assetFilename = sanitizeAssetFilename(hit.relPath, extractedAssets.length + 1, checked.ext);
    extractedAssets.push({ filename: assetFilename, buffer: checked.buffer });
    const info = {
      src: `assets/${assetFilename}`,
      width: checked.width,
      height: checked.height,
      filename: assetFilename,
    };
    cache.set(cacheKey, info);
    return info;
  };
}

const UNASSIGNED_CP1252 = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);
const BAD_TEXT_CTRL_RE = /[\x00-\x08\x0b\x0e-\x1f\ufffd]/;

/** Decode bytes of an imported text/Markdown file by BOM, UTF-16 heuristic, strict UTF-8, or Windows-1252.
    Returns null when the bytes are binary or in an encoding that cannot be read reliably without losing characters. */
function decodeStrictImportText(buf) {
  if (!buf || !buf.length) return '';
  // Reject UTF-32 BOMs rather than misreading NUL bytes as UTF-16.
  if (
    buf.length >= 4 &&
    ((buf[0] === 0xff && buf[1] === 0xfe && buf[2] === 0x00 && buf[3] === 0x00) ||
      (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0xfe && buf[3] === 0xff))
  ) {
    return null;
  }
  // UTF-16 LE BOM
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    if ((buf.length - 2) % 2 !== 0) return null;
    try {
      const text = new TextDecoder('utf-16le', { fatal: true }).decode(buf.subarray(2));
      return BAD_TEXT_CTRL_RE.test(text) ? null : text;
    } catch {
      return null;
    }
  }
  // UTF-16 BE BOM
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    if ((buf.length - 2) % 2 !== 0) return null;
    try {
      const text = new TextDecoder('utf-16be', { fatal: true }).decode(buf.subarray(2));
      return BAD_TEXT_CTRL_RE.test(text) ? null : text;
    } catch {
      return null;
    }
  }
  // UTF-8 BOM
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(3));
      return BAD_TEXT_CTRL_RE.test(text) ? null : text;
    } catch {
      return null;
    }
  }
  // Heuristic UTF-16 without BOM
  const sampleLen = Math.min(buf.length, 256);
  let evenNuls = 0;
  let oddNuls = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) {
      if (i % 2 === 0) evenNuls++;
      else oddNuls++;
    }
  }
  if (sampleLen >= 16 && buf.length % 2 === 0) {
    if (oddNuls > sampleLen / 4 && evenNuls < 4) {
      try {
        const text = new TextDecoder('utf-16le', { fatal: true }).decode(buf);
        return BAD_TEXT_CTRL_RE.test(text) ? null : text;
      } catch {
        return null;
      }
    }
    if (evenNuls > sampleLen / 4 && oddNuls < 4) {
      try {
        const text = new TextDecoder('utf-16be', { fatal: true }).decode(buf);
        return BAD_TEXT_CTRL_RE.test(text) ? null : text;
      } catch {
        return null;
      }
    }
  }
  // Reject NUL or binary control bytes in non-UTF-16 files
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0x00 || (b >= 0x01 && b <= 0x08) || b === 0x0b || (b >= 0x0e && b <= 0x1f)) return null;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    for (let i = 0; i < buf.length; i++) {
      if (UNASSIGNED_CP1252.has(buf[i])) return null;
    }
    return decodeBrokenUtf8(buf);
  }
}

/** Combine a folder of Markdown/text files into one Library book, one chapter per file. */
export async function importMarkdownBook(archiveDir, { title = '', files = [], assets = [], collections = [] } = {}) {
  if (!archiveDir || typeof archiveDir !== 'string') {
    throw httpError(400, 'Archive directory is required.');
  }
  if (!Array.isArray(files) || files.length === 0) {
    throw httpError(400, 'At least one Markdown file is required.');
  }

  const skipped = [];
  const decoded = [];
  for (const f of files) {
    if (!f || typeof f.relPath !== 'string') continue;
    const relPath = f.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!relPath) continue;
    let rawText = null;
    if (typeof f.dataBase64 === 'string') {
      let buf;
      try {
        buf = Buffer.from(f.dataBase64, 'base64');
      } catch {
        skipped.push(path.posix.basename(relPath));
        continue;
      }
      rawText = decodeStrictImportText(buf);
      if (rawText === null) {
        skipped.push(path.posix.basename(relPath));
        continue;
      }
    } else if (typeof f.content === 'string') {
      rawText = f.content;
    } else {
      continue;
    }
    const content = stripSoftHyphens(rawText).replace(/\r\n?/g, '\n');
    if (content.trim()) decoded.push({ relPath, content });
  }

  const ordered = decoded.sort((a, b) => a.relPath.localeCompare(b.relPath, undefined, { numeric: true, sensitivity: 'base' }));

  if (!ordered.length) {
    if (skipped.length) {
      throw httpError(400, `Could not read the text encoding of ${skipped.slice(0, 3).join(', ')}.`);
    }
    throw httpError(400, 'Those files contain no readable text.');
  }

  const extractedAssets = [];
  const resolverForDir = createMemoryImageResolver(assets, extractedAssets);
  const sections = [];
  const sourceParts = [];
  let rawAuthor = '';
  let translator = null;
  let parsedYear = { year: null, yearLabel: '' };
  let rawLang = '';
  let fmNote = '';
  const fmTags = new Set();
  const fmSubjects = new Set();
  const fmCollections = new Set(Array.isArray(collections) ? collections.map((c) => String(c || '').trim()).filter(Boolean) : []);

  for (const file of ordered) {
    const { fm, body } = parseFrontmatter(file.content);
    const { bodyWithoutDefs, footnoteDefs } = extractFootnoteDefinitions(withoutHiddenSigns(body));
    const dir = path.posix.dirname(file.relPath);
    const items = await parseMarkdownBlocks(bodyWithoutDefs, footnoteDefs, resolverForDir(dir === '.' ? '' : dir));
    if (!items.length) continue;

    if (!rawAuthor) rawAuthor = extractAuthorString(fm.author) || extractAuthorString(fm.authors) || '';
    if (!translator && typeof fm.translator === 'string') translator = collapseProseWhitespace(fm.translator) || null;
    if (!parsedYear.year && !parsedYear.yearLabel && (fm.year ?? fm.date)) {
      const p = parseYearValue(fm.year ?? fm.date);
      parsedYear = {
        year: p.year,
        yearLabel: typeof fm.yearlabel === 'string' && fm.yearlabel.trim() ? fm.yearlabel.trim() : p.yearLabel,
      };
    }
    if (!rawLang) rawLang = typeof fm.language === 'string' ? fm.language : (typeof fm.lang === 'string' ? fm.lang : '');
    if (!fmNote && typeof fm.description === 'string') fmNote = fm.description;
    for (const t of toStringList(fm.tags)) fmTags.add(t);
    for (const s of toStringList(fm.subjects)) fmSubjects.add(s);
    for (const c of toStringList(fm.collections)) fmCollections.add(c);

    const fileStem = collapseProseWhitespace(path.posix.basename(file.relPath, path.posix.extname(file.relPath)));
    const fmTitle = typeof fm.title === 'string'
      ? collapseProseWhitespace(fm.title.replace(WIKI_LINK_RE, (_, inner) => wikiWords(inner)))
      : '';
    let chapterTitle = fmTitle;
    let bodyItems = items;
    if (!chapterTitle && items[0]?.kind === 'h' && items[0].level === 1 && items[0].text) {
      chapterTitle = items[0].text;
      bodyItems = items.slice(1);
    }
    if (!chapterTitle) chapterTitle = fileStem || `Chapter ${sections.length + 1}`;
    if (!bodyItems.length) bodyItems = items;

    const referencedFnKeys = new Set();
    for (const it of bodyItems) {
      for (const rs of it.resolvedRefSpecs || []) {
        if (rs && rs.key) referencedFnKeys.add(rs.key);
      }
    }
    for (const [fnId, fnData] of footnoteDefs.entries()) {
      if (!referencedFnKeys.has(fnId)) {
        bodyItems.push({
          kind: 'p',
          text: `${fnData.mark || fnId}. ${fnData.paragraphs.join('\n\n')}`,
        });
      }
    }

    sections.push({
      title: chapterTitle,
      label: '',
      matter: 'body',
      depth: 0,
      tocAncestors: [],
      tocParentGroup: null,
      bodyItems,
    });
    sourceParts.push(`# ${chapterTitle}\n\n${body.trim()}`);
  }

  if (!sections.length) {
    throw httpError(400, 'No readable text could be extracted from those files.');
  }

  const finalTitle = collapseProseWhitespace(String(title || '').trim()) || sections[0].title || 'Untitled';
  const sourceBuffer = Buffer.from(sourceParts.join('\n\n---\n\n') + '\n', 'utf8');
  const sourceHash = computeSourceHash(sourceBuffer);

  const result = await finalizeDocumentWork(archiveDir, {
    title: finalTitle,
    subtitle: '',
    author: rawAuthor || 'Unknown',
    translator,
    year: parsedYear.year,
    yearLabel: parsedYear.yearLabel,
    rawLang,
    subjects: [...fmSubjects],
    tags: [...fmTags],
    collections: [...fmCollections],
    note: fmNote,
    edition: 'Markdown',
    sourceFormat: 'md',
    sourceExt: '.md',
    filename: `${finalTitle}.md`,
    sourceBuffer,
    sourceHash,
    assets: extractedAssets,
    sections,
    options: { collections: [...fmCollections] },
  });
  return skipped.length ? { ...result, skipped } : result;
}
