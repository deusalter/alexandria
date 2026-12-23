import fs from 'node:fs/promises';
import path from 'node:path';
import {
  httpError,
  stripSoftHyphens,
  collapseProseWhitespace,
  computeSourceHash,
  inspectAndSanitizeImage,
  sanitizeAssetFilename,
  normalizeRanges,
  decodeTextBuffer,
  parseYearValue,
  splitBlocksIntoChapters,
  finalizeDocumentWork,
  safeResolve,
} from './common.mjs';

// ---------- YAML Frontmatter Parser ----------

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
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '#' && (i === 0 || /[ \t]/.test(raw[i - 1]))) {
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
    } else if (ch === '"' || ch === "'") {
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
      if (ch === inQuote) inQuote = '';
      cur += ch;
    } else if (ch === '"' || ch === "'") {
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

function parseYamlScalar(raw) {
  const v = stripYamlComment(String(raw || '').trim()).trim();
  if (!v || v === 'null' || v === '~') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    const inner = v.slice(1, -1);
    return v.startsWith('"')
      ? inner
          .replace(/\\n/g, '\n')
          .replace(/\\t/g, '\t')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\')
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
        if (ch === inQuote) inQuote = '';
        cur += ch;
      } else if (ch === '"' || ch === "'") {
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

  // Trim trailing empty lines according to chomp indicator (default 'clip' / 'strip' -> trim for metadata)
  while (dedented.length > 0 && dedented[dedented.length - 1] === '' && chomp !== 'keep') {
    dedented.pop();
  }

  if (style === '|') {
    return dedented.join('\n').trim();
  }

  // Folded (`>`): join consecutive non-blank, non-more-indented lines with spaces; keep blank lines as paragraph breaks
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

const TOP_YAML_KEY_RE = /^([A-Za-z0-9_.-]+|"[^"\n]+"|'[^'\n]+')[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/;
const NESTED_YAML_KEY_RE = /^([A-Za-z0-9_.-]+|"[^"\n]+"|'[^'\n]+')[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/;
const BLOCK_SCALAR_RE = /^([|>])(?:(\d+)([+-]?)|([+-]?)(\d*))$/;

function parseFrontmatter(text) {
  const match = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!match) return { fm: {}, body: text };

  const fm = {};
  const lines = match[1].split('\n');
  let hasValidKey = false;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) {
      i++;
      continue;
    }
    if (lineIndent(line) > 0) {
      // Unexpected indented line at top level -> not valid YAML frontmatter
      return { fm: {}, body: text };
    }
    const kvMatch = TOP_YAML_KEY_RE.exec(line);
    if (!kvMatch) {
      // Non-YAML prose between two `---` rules is document content, not frontmatter!
      return { fm: {}, body: text };
    }

    hasValidKey = true;
    const key = unquoteYamlKey(kvMatch[1]);
    const rawRest = kvMatch[2] !== undefined ? stripYamlComment(kvMatch[2]).trim() : '';
    i++;

    // 1. Block scalar (`|`, `|-`, `|+`, `>`, `>-`, `>+`, `|2`, etc.)
    const bsMatch = rawRest ? BLOCK_SCALAR_RE.exec(rawRest) : null;
    if (bsMatch) {
      const style = bsMatch[1];
      const explicitIndent = Number(bsMatch[2] || bsMatch[5] || 0);
      const chompMark = bsMatch[3] || bsMatch[4] || '';
      const chomp = chompMark === '-' ? 'strip' : (chompMark === '+' ? 'keep' : 'clip');
      const blockLines = [];
      while (i < lines.length && (!lines[i].trim() || lineIndent(lines[i]) > 0)) {
        blockLines.push(lines[i]);
        i++;
      }
      fm[key] = foldYamlBlockScalar(blockLines, style, chomp, explicitIndent);
      continue;
    }

    // 2. Multi-line flow sequence `[...]` or flow mapping `{...}`
    if ((rawRest.startsWith('[') || rawRest.startsWith('{')) && hasUnclosedFlow(rawRest)) {
      let acc = rawRest;
      while (i < lines.length && hasUnclosedFlow(acc)) {
        const nextClean = stripYamlComment(lines[i]).trim();
        if (nextClean) acc += ' ' + nextClean;
        i++;
      }
      if (hasUnclosedFlow(acc)) return { fm: {}, body: text };
      fm[key] = parseYamlScalar(acc);
      continue;
    }

    // 3. Multi-line quoted scalar ("..." or '...')
    if ((rawRest.startsWith('"') || rawRest.startsWith("'")) && hasUnclosedQuote(rawRest)) {
      let acc = rawRest;
      while (i < lines.length && hasUnclosedQuote(acc)) {
        const nextLine = lines[i].trim();
        acc += nextLine === '' ? '\n' : ' ' + nextLine;
        i++;
      }
      if (hasUnclosedQuote(acc)) return { fm: {}, body: text };
      fm[key] = parseYamlScalar(acc);
      continue;
    }

    // 4. Empty value -> block sequence (`- ...`) or nested mapping (`  subkey: ...`)
    if (rawRest === '') {
      const childLines = [];
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim() || l.trim().startsWith('#')) {
          childLines.push(l);
          i++;
          continue;
        }
        const ind = lineIndent(l);
        if (ind > 0 || /^-(?:[ \t]+|$)/.test(l)) {
          childLines.push(l);
          i++;
          continue;
        }
        break;
      }

      const firstReal = childLines.find((l) => l.trim() && !l.trim().startsWith('#'));
      if (!firstReal) {
        fm[key] = null;
        continue;
      }

      const baseInd = lineIndent(firstReal);
      if (/^-(?:[ \t]+|$)/.test(firstReal.trim())) {
        // Block sequence (scalars or mapping items like Pandoc `authors:`)
        const arr = [];
        let ci = 0;
        while (ci < childLines.length) {
          const cl = childLines[ci];
          if (!cl.trim() || cl.trim().startsWith('#')) { ci++; continue; }
          const ind = lineIndent(cl);
          const trimmed = cl.trim();
          if (ind === baseInd && /^-(?:[ \t]+(.*)|)$/.test(trimmed)) {
            const itemRaw = stripYamlComment(trimmed.replace(/^-[ \t]*/, '')).trim();
            ci++;
            const subLines = [];
            while (ci < childLines.length) {
              const nl = childLines[ci];
              if (!nl.trim() || nl.trim().startsWith('#')) { subLines.push(nl); ci++; continue; }
              if (lineIndent(nl) > baseInd) { subLines.push(nl); ci++; continue; }
              break;
            }
            const itemKv = itemRaw ? NESTED_YAML_KEY_RE.exec(itemRaw) : null;
            if (itemKv || (itemRaw === '' && subLines.some((s) => NESTED_YAML_KEY_RE.test(s.trim())))) {
              const itemObj = {};
              if (itemKv) {
                itemObj[unquoteYamlKey(itemKv[1])] = parseYamlScalar(itemKv[2] || '');
              }
              for (const sl of subLines) {
                const st = sl.trim();
                if (!st || st.startsWith('#')) continue;
                const sm = NESTED_YAML_KEY_RE.exec(st);
                if (sm && !Object.prototype.hasOwnProperty.call(itemObj, unquoteYamlKey(sm[1]))) {
                  itemObj[unquoteYamlKey(sm[1])] = parseYamlScalar(sm[2] || '');
                }
              }
              arr.push(itemObj);
            } else if (itemRaw && BLOCK_SCALAR_RE.test(itemRaw)) {
              const bsm = BLOCK_SCALAR_RE.exec(itemRaw);
              const cm = bsm[3] || bsm[4] || '';
              const val = foldYamlBlockScalar(
                subLines,
                bsm[1],
                cm === '-' ? 'strip' : (cm === '+' ? 'keep' : 'clip'),
                Number(bsm[2] || bsm[5] || 0)
              );
              if (val) arr.push(val);
            } else {
              let fullScalar = itemRaw;
              for (const sl of subLines) {
                const st = stripYamlComment(sl).trim();
                if (st) fullScalar = fullScalar ? `${fullScalar} ${st}` : st;
              }
              const val = parseYamlScalar(fullScalar);
              if (val !== null && val !== '') arr.push(val);
            }
          } else {
            // Unexpected unindented non-list line inside sequence
            return { fm: {}, body: text };
          }
        }
        fm[key] = arr;
      } else {
        // Nested mapping (may contain deeper nested mappings/lists/block scalars)
        const obj = {};
        let ci = 0;
        let sawSubKey = false;
        while (ci < childLines.length) {
          const cl = childLines[ci];
          if (!cl.trim() || cl.trim().startsWith('#')) { ci++; continue; }
          const ind = lineIndent(cl);
          const trimmed = cl.trim();
          if (ind === baseInd) {
            const sm = NESTED_YAML_KEY_RE.exec(trimmed);
            if (!sm) return { fm: {}, body: text };
            sawSubKey = true;
            const subKey = unquoteYamlKey(sm[1]);
            let subRest = sm[2] !== undefined ? stripYamlComment(sm[2]).trim() : '';
            ci++;
            if ((subRest.startsWith('[') || subRest.startsWith('{')) && hasUnclosedFlow(subRest)) {
              while (ci < childLines.length && hasUnclosedFlow(subRest)) {
                const nextClean = stripYamlComment(childLines[ci]).trim();
                if (nextClean) subRest += ' ' + nextClean;
                ci++;
              }
              if (hasUnclosedFlow(subRest)) return { fm: {}, body: text };
              obj[subKey] = parseYamlScalar(subRest);
              continue;
            }
            if ((subRest.startsWith('"') || subRest.startsWith("'")) && hasUnclosedQuote(subRest)) {
              while (ci < childLines.length && hasUnclosedQuote(subRest)) {
                const nextLine = childLines[ci].trim();
                subRest += nextLine === '' ? '\n' : ' ' + nextLine;
                ci++;
              }
              if (hasUnclosedQuote(subRest)) return { fm: {}, body: text };
              obj[subKey] = parseYamlScalar(subRest);
              continue;
            }
            const deeper = [];
            while (ci < childLines.length) {
              const nl = childLines[ci];
              if (!nl.trim() || nl.trim().startsWith('#')) { deeper.push(nl); ci++; continue; }
              if (lineIndent(nl) > baseInd) { deeper.push(nl); ci++; continue; }
              break;
            }
            if (subRest && BLOCK_SCALAR_RE.test(subRest)) {
              const bsm = BLOCK_SCALAR_RE.exec(subRest);
              obj[subKey] = foldYamlBlockScalar(deeper, bsm[1], 'clip', Number(bsm[2] || bsm[5] || 0));
            } else if (subRest !== '') {
              obj[subKey] = parseYamlScalar(subRest);
            } else {
              obj[subKey] = null;
            }
          } else if (ind > baseInd) {
            // Deeper nested line already attached to previous subkey
            ci++;
          } else {
            return { fm: {}, body: text };
          }
        }
        if (!sawSubKey) return { fm: {}, body: text };
        fm[key] = obj;
      }
      continue;
    }

    // 5. Plain scalar, optionally continuing onto indented lines
    let scalarRaw = rawRest;
    while (i < lines.length && lines[i].trim() && lineIndent(lines[i]) > 0) {
      const cont = stripYamlComment(lines[i]).trim();
      if (cont) scalarRaw += ' ' + cont;
      i++;
    }
    fm[key] = parseYamlScalar(scalarRaw);
  }

  if (!hasValidKey) return { fm: {}, body: text };
  return { fm, body: text.slice(match[0].length) };
}

function extractAuthorString(val) {
  if (!val) return '';
  if (typeof val === 'string') return collapseProseWhitespace(val);
  if (Array.isArray(val)) {
    return val
      .map((item) => {
        if (typeof item === 'string') return collapseProseWhitespace(item);
        if (item && typeof item === 'object' && typeof item.name === 'string') {
          return collapseProseWhitespace(item.name);
        }
        return '';
      })
      .filter(Boolean)
      .join(' & ');
  }
  if (typeof val === 'object' && typeof val.name === 'string') {
    return collapseProseWhitespace(val.name);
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
      if (ch === '\\' && i + 1 < end && /[\\`*_{}[\]()#+\-.!~|<>&]/.test(input[i + 1])) {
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
          segments.push({ text: code, ...flags });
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
        const parsed = findLinkEnd(input, i + 1, end, bracketMatches, parenMatches);
        if (parsed) {
          if (parsed.labelEnd > parsed.labelStart) scan(parsed.labelStart, parsed.labelEnd, flags, depth + 1);
          i = parsed.endIdx;
          continue;
        }
      }

      // Link [label](url) -> keep label text cleanly
      if (ch === '[') {
        const parsed = findLinkEnd(input, i, end, bracketMatches, parenMatches);
        if (parsed) {
          scan(parsed.labelStart, parsed.labelEnd, flags, depth + 1);
          i = parsed.endIdx;
          continue;
        }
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
      }

      segments.push({ text: ch, ...flags });
      i++;
    }
  }

  scan(0, input.length, { em: false, strong: false, sc: false }, 0);

  // Collapse whitespace cleanly while preserving exact UTF-16 ranges & ref offsets
  let out = '';
  const emRanges = [];
  const strongRanges = [];
  const scRanges = [];
  const refPoints = [];
  let curEm = -1;
  let curStrong = -1;
  let curSc = -1;
  let seenNonSpace = false;
  let pendingSpace = false;
  let pendingFlags = null;

  const pushChar = (ch, f) => {
    const pos = out.length;
    out += ch;
    if (f.em) { if (curEm < 0) curEm = pos; } else if (curEm >= 0) { emRanges.push([curEm, pos]); curEm = -1; }
    if (f.strong) { if (curStrong < 0) curStrong = pos; } else if (curStrong >= 0) { strongRanges.push([curStrong, pos]); curStrong = -1; }
    if (f.sc) { if (curSc < 0) curSc = pos; } else if (curSc >= 0) { scRanges.push([curSc, pos]); curSc = -1; }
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
            ? { em: pendingFlags.em && seg.em, strong: pendingFlags.strong && seg.strong, sc: pendingFlags.sc && seg.sc }
            : { em: seg.em, strong: seg.strong, sc: seg.sc };
        }
      } else {
        if (pendingSpace) {
          pushChar(' ', {
            em: pendingFlags.em && seg.em,
            strong: pendingFlags.strong && seg.strong,
            sc: pendingFlags.sc && seg.sc,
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

  return {
    text: out,
    em: normalizeRanges(emRanges, end),
    strong: normalizeRanges(strongRanges, end),
    sc: normalizeRanges(scRanges, end),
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
            rawParas.push(curParaLines.join(' '));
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

    if (curParaLines.length) rawParas.push(curParaLines.join(' '));

    const parsedParas = rawParas.map((p) => parseMarkdownInline(p, null)).filter((p) => p.text.length > 0);
    if (parsedParas.length > 0) {
      defs.set(id, {
        id,
        mark: /^\d+$/.test(id) ? id : String(defs.size + 1),
        paragraphs: parsedParas.map((p) => p.text),
        em: parsedParas.map((p) => p.em),
        strong: parsedParas.map((p) => p.strong),
        sc: parsedParas.map((p) => p.sc),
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

const STANDALONE_IMG_RE = /^ {0,3}!\[([^\]]*)\]\((<[^>]+>|[^)\s]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\)[ \t]*$/;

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

    // Standalone image ![alt](src "caption")
    const imgMatch = STANDALONE_IMG_RE.exec(line);
    if (imgMatch) {
      const alt = collapseProseWhitespace(stripSoftHyphens(imgMatch[1] || ''));
      const rawSrc = imgMatch[2] || '';
      const caption = collapseProseWhitespace(stripSoftHyphens(imgMatch[3] || imgMatch[4] || ''));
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
      while (i < lines.length && /^ {0,3}>\s?/.test(lines[i])) {
        const inner = lines[i].replace(/^ {0,3}>\s?/, '');
        if (!inner.trim()) {
          if (curQ.length) {
            quoteParas.push(curQ.join(' '));
            curQ = [];
          }
        } else {
          curQ.push(inner.trim());
        }
        i++;
      }
      if (curQ.length) quoteParas.push(curQ.join(' '));

      for (const qp of quoteParas) {
        const rich = parseMarkdownInline(qp, footnoteDefs);
        if (rich.text) {
          items.push({
            kind: 'quote',
            text: rich.text,
            em: rich.em,
            strong: rich.strong,
            sc: rich.sc,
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
      const rich = parseMarkdownInline(itemLines.join(' '), footnoteDefs);
      if (rich.text) {
        items.push({
          kind: 'p',
          text: rich.text,
          em: rich.em,
          strong: rich.strong,
          sc: rich.sc,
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
        STANDALONE_IMG_RE.test(next) ||
        // CommonMark: only bullet lists or `1.` can interrupt a paragraph (so "1952. He left..." stays in the paragraph!)
        /^ {0,3}(?:[-*+]|1[.)])[ \t]+/.test(next) ||
        (next.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next.trim());
      i++;
    }

    const rich = parseMarkdownInline(paraLines.join(' '), footnoteDefs);
    if (!rich.text) continue;
    if (setextLevel > 0) {
      items.push({
        kind: 'h',
        level: setextLevel,
        text: rich.text,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
        resolvedRefSpecs: makeResolvedRefs(rich.refPoints),
      });
    } else {
      items.push({
        kind: 'p',
        text: rich.text,
        em: rich.em,
        strong: rich.strong,
        sc: rich.sc,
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
  const { bodyWithoutDefs, footnoteDefs } = extractFootnoteDefinitions(body);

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
  const fmTitle = typeof fm.title === 'string' ? collapseProseWhitespace(fm.title) : '';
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
