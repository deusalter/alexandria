// Safe Markdown mark stripping and inline tokenization for plain labels and agent diff cards.
// Strips Markdown marks ONLY where they are real Markdown syntax — never leading years ("1851. "),
// spaced arithmetic ("2 * 3 * 4"), identifier underscores ("__init__", "foo_bar_baz"), or balanced
// parentheses/brackets inside link labels and URLs.

const DUNDER_NAMES = new Set([
  'init', 'new', 'del', 'str', 'repr', 'len', 'eq', 'ne', 'lt', 'le', 'gt', 'ge', 'hash', 'bool',
  'call', 'iter', 'next', 'enter', 'exit', 'name', 'main', 'file', 'doc', 'dict', 'class', 'slots',
  'all', 'proto', 'dirname', 'filename', 'future', 'version', 'author', 'module', 'qualname',
  'builtins', 'import', 'debug', 'annotations', 'bases', 'mro', 'subclasses', 'wrapped', 'spec',
  'loader', 'package', 'path', 'getitem', 'setitem', 'delitem', 'getattr', 'setattr', 'delattr',
  'getattribute', 'contains', 'reversed', 'missing', 'add', 'sub', 'mul', 'truediv', 'floordiv',
  'mod', 'pow', 'matmul', 'lshift', 'rshift', 'and', 'or', 'xor', 'neg', 'pos', 'abs', 'invert',
  'int', 'float', 'bytes', 'format', 'index', 'round', 'trunc', 'floor', 'ceil', 'copy', 'deepcopy',
  'reduce', 'getstate', 'setstate', 'await', 'aiter', 'anext', 'aenter', 'aexit', 'get', 'set',
  'delete', 'prepare', 'fspath', 'dir', 'sizeof', 'weakref', 'defaults', 'kwdefaults', 'code',
  'closure', 'globals', 'func', 'self', 'args', 'origin', 'parameters', 'metadata', 'buffer',
  'cplusplus', 'stdc', 'gnuc', 'attribute', 'declspec', 'pragma', 'inline', 'asm', 'typeof',
  'alignof', 'restrict', 'va_args',
]);

const IDENT_BEFORE = /[\p{L}\p{N}_.]/u;
const IDENT_AFTER = /[\p{L}\p{N}_(]/u;
const ALL_CAPS_IDENT = /^[A-Z][A-Z0-9_]+$/;
const UNESCAPED = (s, i) => {
  let n = 0;
  for (let k = i - 1; k >= 0 && s[k] === '\\'; k--) n++;
  return n % 2 === 0;
};

/** Whether `__inner__` at [start, end) is a code dunder / identifier rather than Markdown bold. */
function isDunderIdentifier(str, start, end, inner) {
  const prev = start > 0 ? str[start - 1] : '';
  const next = end < str.length ? str[end] : '';
  if (prev && IDENT_BEFORE.test(prev)) return true;
  if (next && IDENT_AFTER.test(next)) return true;
  if (inner.includes('_')) return true;
  if (ALL_CAPS_IDENT.test(inner)) return true;
  if (DUNDER_NAMES.has(inner)) return true;
  return false;
}

/** Scan a balanced Markdown link/image starting at `pos` (`[` or `![`), or return null. */
function matchLinkAt(str, pos) {
  const isImage = str[pos] === '!' && str[pos + 1] === '[';
  const openBracket = isImage ? pos + 1 : pos;
  if (str[openBracket] !== '[' || !UNESCAPED(str, pos)) return null;

  // Wiki-link [[Target]] or [[Target|Label]]
  if (!isImage && str[openBracket + 1] === '[') {
    const close = str.indexOf(']]', openBracket + 2);
    if (close > openBracket + 2) {
      const inner = str.slice(openBracket + 2, close);
      if (!inner.includes('\n')) {
        const bar = inner.indexOf('|');
        const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
        const label = bar >= 0 ? inner.slice(bar + 1) : inner;
        return { kind: 'link', wiki: true, from: pos, to: close + 2, label, href: target };
      }
    }
    return null;
  }

  // Scan balanced [...] label (never across newline)
  let depth = 1;
  let i = openBracket + 1;
  while (i < str.length && depth > 0) {
    const ch = str[i];
    if (ch === '\n') return null;
    if (ch === '\\' && i + 1 < str.length) { i += 2; continue; }
    if (ch === '[') depth++;
    else if (ch === ']') depth--;
    i++;
  }
  if (depth !== 0) return null;
  const closeBracket = i - 1;
  if (str[closeBracket + 1] !== '(') return null;

  // Scan balanced (...) destination, supporting <...> destinations and nested (...)
  let j = closeBracket + 2;
  let pDepth = 1;
  let inAngle = false;
  while (j < str.length && pDepth > 0) {
    const ch = str[j];
    if (ch === '\n') return null;
    if (ch === '\\' && j + 1 < str.length) { j += 2; continue; }
    if (ch === '<' && j === closeBracket + 2) { inAngle = true; j++; continue; }
    if (inAngle) {
      if (ch === '>') inAngle = false;
      j++;
      continue;
    }
    if (ch === '(') pDepth++;
    else if (ch === ')') pDepth--;
    j++;
  }
  if (pDepth !== 0) return null;
  const label = str.slice(openBracket + 1, closeBracket);
  let href = str.slice(closeBracket + 2, j - 1).trim();
  if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1);
  return { kind: isImage ? 'image' : 'link', wiki: false, from: pos, to: j, label, href };
}

/** Scan a Markdown inline code span starting at `pos` (`` ` ``), or return null. */
function matchCodeAt(str, pos) {
  if (str[pos] !== '`' || !UNESCAPED(str, pos)) return null;
  let n = 1;
  while (str[pos + n] === '`') n++;
  const ticks = '`'.repeat(n);
  let scan = pos + n;
  while (scan < str.length) {
    const idx = str.indexOf(ticks, scan);
    if (idx < 0) return null;
    if (str[idx - 1] !== '`' && str[idx + n] !== '`') {
      let inner = str.slice(pos + n, idx);
      if (inner.includes('\n')) return null;
      if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()) {
        inner = inner.slice(1, -1);
      }
      return { kind: 'code', from: pos, to: idx + n, text: inner };
    }
    scan = idx + 1;
  }
  return null;
}

/** Scan a paired delimiter span (`***`, `**`, `__`, `~~`, `==`, `*`, `_`) at `pos`, or return null. */
function matchDelimAt(str, pos) {
  if (!UNESCAPED(str, pos)) return null;
  const ch = str[pos];
  let delim = '';
  let kind = '';
  if (ch === '*') {
    if (str.startsWith('***', pos)) { delim = '***'; kind = 'strong-em'; }
    else if (str.startsWith('**', pos)) { delim = '**'; kind = 'strong'; }
    else { delim = '*'; kind = 'em'; }
  } else if (ch === '_') {
    if (str.startsWith('__', pos)) { delim = '__'; kind = 'strong'; }
    else { delim = '_'; kind = 'em'; }
  } else if (ch === '~' && str.startsWith('~~', pos)) {
    delim = '~~'; kind = 'del';
  } else if (ch === '=' && str.startsWith('==', pos)) {
    delim = '=='; kind = 'mark';
  } else {
    return null;
  }

  const len = delim.length;
  // Opening delimiter must be immediately followed by a non-space (prevents "2 * 3 * 4")
  const afterOpen = str[pos + len];
  if (!afterOpen || /\s/.test(afterOpen) || afterOpen === ch) return null;
  // Underscore marks never open right after a word char or dot ("foo_bar", "obj.__init__")
  if (ch === '_' && pos > 0 && IDENT_BEFORE.test(str[pos - 1])) return null;

  let scan = pos + len;
  while (scan < str.length) {
    const idx = str.indexOf(delim, scan);
    if (idx < 0) return null;
    const inner = str.slice(pos + len, idx);
    if (inner.includes('\n')) return null;
    const beforeClose = str[idx - 1];
    const afterClose = str[idx + len] || '';
    const okClose = beforeClose && !/\s/.test(beforeClose) && UNESCAPED(str, idx)
      && (ch !== '*' || str[idx + len] !== '*')
      && (ch !== '_' || (str[idx + len] !== '_' && (!afterClose || !IDENT_AFTER.test(afterClose))));
    if (okClose) {
      if (delim === '__' && isDunderIdentifier(str, pos, idx + len, inner)) return null;
      if (delim === '_' && inner.includes('_')) { scan = idx + 1; continue; }
      return { kind, from: pos, to: idx + len, inner };
    }
    scan = idx + 1;
  }
  return null;
}

/**
 * Tokenize one piece of inline Markdown into plain/formatted tokens without mutating non-mark syntax.
 * Each token has `{ kind, raw, text, href?, children? }`.
 */
export function parseInlineTokens(text) {
  const str = String(text || '');
  const out = [];
  let buf = '';
  const flush = () => { if (buf) { out.push({ kind: 'text', raw: buf, text: buf }); buf = ''; } };

  let i = 0;
  while (i < str.length) {
    const ch = str[i];
    // Backslash-escaped Markdown punctuation
    if (ch === '\\' && i + 1 < str.length && /[*_~=`[\]\\]/.test(str[i + 1])) {
      flush();
      out.push({ kind: 'text', raw: str.slice(i, i + 2), text: str[i + 1] });
      i += 2;
      continue;
    }
    // Inline code span
    if (ch === '`') {
      const m = matchCodeAt(str, i);
      if (m) {
        flush();
        out.push({ kind: 'code', raw: str.slice(m.from, m.to), text: m.text });
        i = m.to;
        continue;
      }
    }
    // Links & images (balanced [...] and (...), plus [[wiki]])
    if (ch === '[' || (ch === '!' && str[i + 1] === '[')) {
      const m = matchLinkAt(str, i);
      if (m) {
        flush();
        const children = parseInlineTokens(m.label);
        const labelPlain = children.map((c) => c.text).join('');
        out.push({
          kind: m.kind,
          wiki: m.wiki,
          raw: str.slice(m.from, m.to),
          text: labelPlain,
          href: m.href,
          children,
        });
        i = m.to;
        continue;
      }
    }
    // Paired emphasis / strike / highlight
    if (ch === '*' || ch === '_' || ch === '~' || ch === '=') {
      const m = matchDelimAt(str, i);
      if (m) {
        flush();
        const children = parseInlineTokens(m.inner);
        out.push({
          kind: m.kind,
          raw: str.slice(m.from, m.to),
          text: children.map((c) => c.text).join(''),
          children,
        });
        i = m.to;
        continue;
      }
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}

/** Strip Markdown block prefixes (headings, blockquotes, list items) per line without stripping years ("1851. "). */
function stripBlockPrefixes(text) {
  const lines = text.split('\n');
  const orderedCount = lines.filter((l) => /^\s*(?:>\s*)*\d{1,2}\.\s+\S/.test(l)).length;
  return lines.map((line) => {
    let cur = line;
    // Strip fenced code delimiter lines while leaving code body intact
    if (/^\s*(?:`{3,}|~{3,})[^\n]*$/.test(cur)) return '';
    for (let pass = 0; pass < 4; pass++) {
      const next = cur
        .replace(/^(\s*)#{1,6}\s+/, '$1')
        .replace(/^(\s*)(?:>\s*)+/, '$1')
        .replace(/^(\s*)[*+-]\s+(?=\S)/, '$1');
      if (next !== cur) { cur = next; continue; }
      // Strip 1-2 digit ordered list markers only when genuinely a list (starts at 1. or multiple list lines);
      // never strip 3-4 digit years like "1851. " or "753. ".
      const ord = /^(\s*)(\d{1,2})\.\s+(?=\S)/.exec(cur);
      if (ord && (ord[2] === '1' || orderedCount >= 2)) {
        cur = cur.slice(ord[0].length);
        cur = ord[1] + cur;
        continue;
      }
      break;
    }
    return cur;
  }).join('\n');
}

/**
 * Strip Markdown marks into clean plain text, touching marks ONLY where they are real Markdown syntax.
 * - Preserves leading years ("1851. The Pequod...")
 * - Preserves spaced math ("2 * 3 * 4")
 * - Preserves identifier underscores ("__init__", "foo_bar_baz", "obj.__proto__")
 * - Strips links with nested brackets and balanced parens without leaving a stray ")"
 */
export function plainMarkdown(text, { blocks = true, collapse = false } = {}) {
  let s = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/\[\^[^\]\s]+\]/g, '');

  // Mask fenced code blocks so lines inside fences are not stripped as headings/lists/emphasis
  const fences = [];
  if (blocks) {
    s = s.replace(/(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n[ \t]*\2[ \t]*(?=\n|$)/g, (_, pre, _f, body) => {
      const id = fences.length;
      fences.push(body);
      return `${pre}\uE002${id}\uE003`;
    });
    s = stripBlockPrefixes(s);
  }

  s = parseInlineTokens(s).map((t) => t.text).join('');
  if (fences.length) {
    s = s.replace(/\uE002(\d+)\uE003/g, (_, idx) => fences[Number(idx)] ?? '');
  }
  return collapse ? s.replace(/\s+/g, ' ').trim() : s;
}

/**
 * Strip lone unmatched formatting marks at the start/end of a truncated selection quote
 * (e.g. "**half bold" -> "half bold"), without ever touching matched identifiers like "__init__".
 */
export function stripTruncatedMarks(text) {
  let s = plainMarkdown(text, { blocks: true, collapse: true });
  const countOf = (str, d) => str.split(d).length - 1;
  s = s.replace(/(^|[\s(“‘«\-–—])(\*{1,3}|__|==|~~|`)(?=\S)/g, (m, pre, d) => (countOf(s, d) === 1 ? pre : m));
  s = s.replace(/(?<=\S)(\*{1,3}|__|==|~~|`)(?=$|[\s.,;:!?”’»…\-–—])/g, (m, d) => (countOf(s, d) === 1 ? '' : m));
  return s.replace(/\s+/g, ' ').trim();
}
