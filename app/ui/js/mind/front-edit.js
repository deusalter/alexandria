/* Edit one YAML front-matter property at a time while leaving every other line, comment, and blank line untouched. */

const unquote = raw => {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replace(/\\(["\\])/g, '$1');
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
};

function findEntry(lines, targetKey) {
  let start = -1, end = -1, rawKey = '', rest = '';
  for (let i = 1; i < lines.length - 1; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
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

function splitItems(raw) {
  const out = [];
  let cur = '', quote = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < raw.length) { cur += raw[++i]; continue; }
      if (ch === quote) { quote = ''; continue; }
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ',') { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const needsYamlQuote = (val, inList = false) => {
  if (!val) return false;
  if (/^\s|\s$/.test(val)) return true;
  if (/^[\[\]{}*&!|>'"%@`,-]/.test(val)) return true;
  if (val.includes('[[') || val.includes(']]') || val.includes(': ') || val.endsWith(':') || val.includes(' #')) return true;
  if (inList && val.includes(',')) return true;
  return false;
};

const formatScalar = (val, wasQuoted = false, inList = false) => {
  const s = val.trim();
  if (!s) return '';
  if (wasQuoted || needsYamlQuote(s, inList)) return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  return s;
};

/** Reads the editable plain value for one front-matter key, or null for complex nested objects. */
export function readFrontProp(frontSrc, key, type = 'text') {
  const lines = frontSrc.replace(/\r\n?/g, '\n').split('\n');
  const entry = findEntry(lines, key);
  if (!entry) return null;
  if (type === 'object') return null;
  const body = lines.slice(entry.start + 1, entry.end);
  const rest = entry.rest.trim();
  if (/^[|>][+-]?\d*$/.test(rest)) {
    const text = body.map(l => l.replace(/^[ \t]{1,4}/, '')).join(rest[0] === '>' ? ' ' : '\n').trim();
    return { value: text, isList: false, style: 'block-scalar' };
  }
  const seqLines = body.filter(l => /^[ \t]*-[ \t]+/.test(l));
  if (seqLines.length) {
    const items = seqLines.map(l => unquote(l.replace(/^[ \t]*-[ \t]+/, '')));
    const indent = /^([ \t]*)-/.exec(seqLines[0])[1];
    return { value: items.join(', '), isList: true, style: 'block-list', indent };
  }
  if (rest.startsWith('[') && rest.endsWith(']')) {
    const items = splitItems(rest.slice(1, -1)).map(unquote);
    return { value: items.join(', '), isList: true, style: 'inline-list' };
  }
  const wasQuoted = (rest.startsWith('"') && rest.endsWith('"')) || (rest.startsWith("'") && rest.endsWith("'"));
  return { value: unquote(rest), isList: type === 'tags' || type === 'aliases' || type === 'list', style: 'scalar', wasQuoted };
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
      const keepQuote = info.wasQuoted && !/^(boolean|number|date)$/.test(type);
      replacement = [`${entry.rawKey}: ${formatScalar(trimmed, keepQuote, false)}`];
    }
  }

  const next = [...lines.slice(0, entry.start), ...replacement, ...lines.slice(entry.end)];
  return next.join(eol);
}
