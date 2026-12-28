/* Edit one YAML front-matter property at a time while leaving every other line, comment, and blank line untouched. */

const unquote = raw => {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\(.)/g, (_, ch) => {
      if (ch === '"' || ch === '\\') return ch;
      if (ch === 'n') return '\n';
      if (ch === 'r') return '\r';
      if (ch === 't') return '\t';
      return '\\' + ch;
    });
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
};

/** Whether a raw single-line YAML value has a trailing unquoted # comment (e.g. `foo # note`). */
function hasTrailingComment(raw) {
  let quote = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote === '"') {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') quote = '';
      continue;
    }
    if (quote === "'") {
      if (ch === "'" && raw[i + 1] === "'") { i++; continue; }
      if (ch === "'") quote = '';
      continue;
    }
    if ((ch === '"' || ch === "'") && (i === 0 || /[\s,[]/.test(raw[i - 1]))) { quote = ch; continue; }
    if (ch === '#' && i > 0 && /[ \t]/.test(raw[i - 1])) return true;
  }
  return false;
}

/** Whether a single-line YAML value is a properly balanced quoted string with nothing trailing after the closing quote. */
function isSingleQuotedScalar(raw) {
  const s = raw.trim();
  if (s.length < 2) return false;
  if (s[0] === '"') {
    for (let i = 1; i < s.length; i++) {
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === '"') return i === s.length - 1;
    }
    return false;
  }
  if (s[0] === "'") {
    for (let i = 1; i < s.length; i++) {
      if (s[i] === "'" && s[i + 1] === "'") { i++; continue; }
      if (s[i] === "'") return i === s.length - 1;
    }
    return false;
  }
  return false;
}

function findEntry(lines, targetKey) {
  let start = -1, end = -1, rawKey = '', rest = '';
  for (let i = 1; i < lines.length - 1; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line) || /^-(?:[ \t]|$)/.test(line)) continue; // an item of a list that is not set in belongs to the name above it
    const m = /^([^\s:#][^:]*?):[ \t]*(.*)$/.exec(line);
    if (!m) continue;
    if (start >= 0) {
      end = i;
      break;
    }
    if (unquote(m[1]) === targetKey) {
      start = i;
      rawKey = m[1];
      rest = m[2];
    }
  }
  if (start < 0) return null;
  if (end < 0) end = lines.length - 1;
  // Trim trailing blank/comment lines belonging before the next key or closing ---
  while (end > start + 1 && (!lines[end - 1].trim() || /^\s*#/.test(lines[end - 1]))) end--;
  return { start, end, rawKey, rest };
}

/** Splits a comma-separated list string, treating quotes only when they open an item (never apostrophes inside words like O'Neil). */
function splitItems(raw) {
  const out = [];
  let cur = '', quote = '', started = false;
  const push = () => {
    const v = cur.trim();
    if (v) out.push(v);
    cur = '';
    started = false;
  };
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < raw.length) {
        const next = raw[++i];
        cur += next === 'n' ? '\n' : next === 'r' ? '\r' : next === 't' ? '\t' : next;
        continue;
      }
      if (quote === "'" && ch === "'" && raw[i + 1] === "'") { cur += "'"; i++; continue; }
      if (ch === quote) { quote = ''; continue; }
      cur += ch;
      continue;
    }
    if (!started && (ch === ' ' || ch === '\t')) continue;
    if (!started && (ch === '"' || ch === "'")) { quote = ch; started = true; continue; }
    if (ch === ',') { push(); continue; }
    started = true;
    cur += ch;
  }
  push();
  return out;
}

const displayListItem = val => {
  const s = String(val);
  if (s.includes(',') || /^\s|\s$/.test(s) || /^["']/.test(s)) {
    return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  }
  return s;
};

const needsYamlQuote = (val, inList = false) => {
  if (!val) return false;
  if (/^\s|\s$/.test(val)) return true;
  if (/^[\[\]{}*&!|>'"%@`,#?-]/.test(val)) return true;
  if (val.includes('[[') || val.includes(']]') || val.includes(': ') || val.endsWith(':') || val.includes(' #') || /[\n\r\t]/.test(val)) return true;
  if (inList && val.includes(',')) return true;
  return false;
};

const formatScalar = (val, wasQuoted = false, inList = false) => {
  const s = val.trim();
  if (!s) return '';
  if (wasQuoted || needsYamlQuote(s, inList)) {
    return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"';
  }
  return s;
};

/** Reads the editable plain value for one front-matter key, or null for multi-line/complex YAML that should open in Source. */
export function readFrontProp(frontSrc, key, type = 'text') {
  const lines = frontSrc.replace(/\r\n?/g, '\n').split('\n');
  const entry = findEntry(lines, key);
  if (!entry) return null;
  if (type === 'object') return null;
  const body = lines.slice(entry.start + 1, entry.end);
  const rest = entry.rest.trim();

  // Never flatten block scalars (| / >) into a single-line input.
  if (/^[|>#&*!]/.test(rest)) return null;

  if (body.length > 0) {
    // Any extra lines after a non-empty rest (e.g. continued scalar, multi-line flow list) must open in Source.
    if (rest) return null;
    const items = [];
    let indent = null;
    for (const line of body) {
      // Blank lines, comments, or nested sub-keys inside a list would be lost if flattened: open in Source.
      const m = /^([ \t]*)-[ \t]+(.*)$/.exec(line);
      if (!m) return null;
      const itemRaw = m[2].trim();
      if (!itemRaw || /^[#&*!]/.test(itemRaw) || hasTrailingComment(itemRaw)) return null;
      // Nested mapping item (`- key: value`) or block scalar item (`- |`): open in Source.
      if (!isSingleQuotedScalar(itemRaw) && (/^[^:\s][^:]*:(?:\s|$)/.test(itemRaw) || /^[|>][+-]?\d*$/.test(itemRaw) || itemRaw.startsWith('[') || itemRaw.startsWith('{'))) return null;
      if (indent === null) indent = m[1];
      const val = unquote(itemRaw);
      if (/[\n\r]/.test(val)) return null;
      items.push(val);
    }
    if (!items.length) return null;
    return { value: items.map(displayListItem).join(', '), isList: true, style: 'block-list', indent: indent ?? '  ' };
  }

  // Single-line entry: reject inline trailing comments or unclosed flow collections so nothing is silently dropped.
  if (hasTrailingComment(rest)) return null;
  if (rest.startsWith('[')) {
    if (!rest.endsWith(']') || /[\[\]{}]/.test(rest.slice(1, -1))) return null;
    const items = splitItems(rest.slice(1, -1));
    if (items.some(x => /[\n\r]/.test(x))) return null;
    return { value: items.map(displayListItem).join(', '), isList: true, style: 'inline-list' };
  }
  if (rest.startsWith('{')) return null;

  const wasQuoted = isSingleQuotedScalar(rest);
  const value = wasQuoted ? unquote(rest) : rest;
  if (/[\n\r]/.test(value)) return null;
  return { value, isList: type === 'tags' || type === 'aliases' || type === 'list', style: 'scalar', wasQuoted };
}

/** Replaces only the named front-matter property in frontSrc, preserving every other line and comment. */
export function writeFrontProp(frontSrc, key, nextRaw, type = 'text') {
  const eol = frontSrc.includes('\r\n') ? '\r\n' : '\n';
  const lines = frontSrc.replace(/\r\n?/g, '\n').split('\n');
  const entry = findEntry(lines, key);
  if (!entry) return frontSrc;
  const info = readFrontProp(frontSrc, key, type);
  if (!info) return frontSrc;

  let replacement;
  const isTag = type === 'tags';
  if (info.isList) {
    const items = splitItems(nextRaw)
      .map(s => (isTag ? s.replace(/^#/, '') : s).trim())
      .filter(Boolean);
    if (!items.length) {
      replacement = [`${entry.rawKey}:`];
    } else if (info.style === 'block-list') {
      const ind = info.indent ?? '  ';
      replacement = [`${entry.rawKey}:`, ...items.map(x => `${ind}- ${formatScalar(x, false, false)}`)];
    } else {
      replacement = [`${entry.rawKey}: [${items.map(x => formatScalar(x, false, true)).join(', ')}]`];
    }
  } else {
    const trimmed = nextRaw.trim();
    if (!trimmed) {
      replacement = [`${entry.rawKey}:`];
    } else {
      replacement = [`${entry.rawKey}: ${formatScalar(trimmed, info.wasQuoted, false)}`];
    }
  }

  const next = [...lines.slice(0, entry.start), ...replacement, ...lines.slice(entry.end)];
  return next.join(eol);
}
