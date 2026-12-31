// Safe Markdown mark stripping and inline tokenization for plain labels and agent diff cards.
// Strips Markdown marks ONLY where they are real Markdown syntax — never leading years ("1851. "),
// spaced or compact arithmetic ("2 * 3 * 4", "5*3*2", "2**10", "a==b"), Python splats
// ("fn(*args, **kwargs)"), identifier underscores ("__init__", "foo_bar_baz"), or balanced
// parentheses/brackets inside link labels and URLs. Runs in linear O(N) time even on long
// paragraphs with many unmatched delimiters.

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
const PUNCT_RE = /[\p{P}\p{S}]/u;
const SPACE_RE = /\s/;
const DIGIT_RE = /\d/;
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
function matchLinkAt(str, pos, state) {
  const isImage = str[pos] === '!' && str[pos + 1] === '[';
  const openBracket = isImage ? pos + 1 : pos;
  if (str[openBracket] !== '[' || !UNESCAPED(str, pos)) return null;

  // Wiki-link [[Target]] or [[Target|Label]]
  if (!isImage && str[openBracket + 1] === '[') {
    if (state.noWikiClose) return null;
    const close = str.indexOf(']]', openBracket + 2);
    if (close < 0) {
      state.noWikiClose = true;
      return null;
    }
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

  if (state.noBracketClose) return null;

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
  if (depth !== 0) {
    state.noBracketClose = true;
    return null;
  }
  const closeBracket = i - 1;
  if (str[closeBracket + 1] !== '(') return null;
  if (state.noParenClose) return null;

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
  if (pDepth !== 0) {
    state.noParenClose = true;
    return null;
  }
  const label = str.slice(openBracket + 1, closeBracket);
  let href = str.slice(closeBracket + 2, j - 1).trim();
  if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1);
  return { kind: isImage ? 'image' : 'link', wiki: false, from: pos, to: j, label, href };
}

/** Scan a Markdown inline code span starting at `pos` (`` ` ``), or return null. O(N) via failed-length memo. */
function matchCodeAt(str, pos, state) {
  if (str[pos] !== '`' || !UNESCAPED(str, pos)) return null;
  let n = 1;
  while (str[pos + n] === '`') n++;
  if (state.noCodeLen.has(n)) return null;
  const ticks = '`'.repeat(n);
  let scan = pos + n;
  while (scan < str.length) {
    const idx = str.indexOf(ticks, scan);
    if (idx < 0) {
      state.noCodeLen.add(n);
      return null;
    }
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
  state.noCodeLen.add(n);
  return null;
}

/** Classify a contiguous delimiter run at [pos, pos + count) on a single line. */
function classifyDelimRun(line, pos, count, ch) {
  const prev = pos > 0 ? line[pos - 1] : '';
  const next = pos + count < line.length ? line[pos + count] : '';
  const prevIsSpace = !prev || SPACE_RE.test(prev);
  const nextIsSpace = !next || SPACE_RE.test(next);
  const prevIsPunct = Boolean(prev) && PUNCT_RE.test(prev);
  const nextIsPunct = Boolean(next) && PUNCT_RE.test(next);
  const leftFlanking = !nextIsSpace && (!nextIsPunct || prevIsSpace || prevIsPunct);
  const rightFlanking = !prevIsSpace && (!prevIsPunct || nextIsSpace || nextIsPunct);

  if (ch === '*') {
    // Preserve compact arithmetic like 5*3*2 and 2**10.
    if (prev && next && DIGIT_RE.test(prev) && DIGIT_RE.test(next)) {
      return { canOpen: false, canClose: false };
    }
    return { canOpen: leftFlanking, canClose: rightFlanking };
  }
  if (ch === '_') {
    const canOpen = leftFlanking && (!rightFlanking || prevIsPunct) && !(prev && IDENT_BEFORE.test(prev));
    const canClose = rightFlanking && (!leftFlanking || nextIsPunct) && !(next && IDENT_AFTER.test(next));
    return { canOpen, canClose };
  }
  if (ch === '~') {
    if (count !== 2) return { canOpen: false, canClose: false };
    return { canOpen: leftFlanking, canClose: rightFlanking };
  }
  if (ch === '=') {
    // Preserve equality expressions like a==b or c==d.
    if (count !== 2) return { canOpen: false, canClose: false };
    const canOpen = leftFlanking && !(prev && IDENT_BEFORE.test(prev));
    const canClose = rightFlanking && !(next && IDENT_AFTER.test(next));
    return { canOpen, canClose };
  }
  return { canOpen: false, canClose: false };
}

/**
 * Resolve inline tokens on a single line (no '\n') in strictly linear O(N) time using a
 * CommonMark-style delimiter stack with per-delimiter opener-bottom tracking.
 */
function parseInlineLine(line) {
  if (!line) return [];
  const state = { noBracketClose: false, noParenClose: false, noWikiClose: false, noCodeLen: new Set() };

  // Doubly-linked list of nodes so emphasis wrapping is O(1) per matched pair.
  const head = { kind: 'sentinel', prev: null, next: null };
  const tail = { kind: 'sentinel', prev: head, next: null };
  head.next = tail;
  const appendNode = (node) => {
    node.prev = tail.prev;
    node.next = tail;
    tail.prev.next = node;
    tail.prev = node;
    return node;
  };

  // Doubly-linked delimiter stack.
  let delimHead = null;
  let delimTail = null;
  const pushDelim = (d) => {
    d.dPrev = delimTail;
    d.dNext = null;
    if (delimTail) delimTail.dNext = d;
    else delimHead = d;
    delimTail = d;
  };
  const removeDelim = (d) => {
    if (d.dPrev) d.dPrev.dNext = d.dNext;
    else delimHead = d.dNext;
    if (d.dNext) d.dNext.dPrev = d.dPrev;
    else delimTail = d.dPrev;
    d.dPrev = null;
    d.dNext = null;
  };

  let buf = '';
  const flush = () => {
    if (!buf) return;
    appendNode({ kind: 'text', raw: buf, text: buf });
    buf = '';
  };

  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '\\' && i + 1 < line.length && /[*_~=`[\]\\]/.test(line[i + 1])) {
      flush();
      appendNode({ kind: 'text', raw: line.slice(i, i + 2), text: line[i + 1] });
      i += 2;
      continue;
    }
    if (ch === '`') {
      const m = matchCodeAt(line, i, state);
      if (m) {
        flush();
        appendNode({ kind: 'code', raw: line.slice(m.from, m.to), text: m.text });
        i = m.to;
        continue;
      }
      // Consume the whole unmatched backtick run as literal text so we never re-check interior ticks.
      let runEnd = i + 1;
      while (runEnd < line.length && line[runEnd] === '`') runEnd++;
      buf += line.slice(i, runEnd);
      i = runEnd;
      continue;
    }
    if (ch === '[' || (ch === '!' && line[i + 1] === '[')) {
      const m = matchLinkAt(line, i, state);
      if (m) {
        flush();
        const children = parseInlineLine(m.label);
        appendNode({
          kind: m.kind,
          wiki: m.wiki,
          raw: line.slice(m.from, m.to),
          text: children.map((c) => c.text).join(''),
          href: m.href,
          children,
        });
        i = m.to;
        continue;
      }
    }
    if (ch === '*' || ch === '_' || ch === '~' || ch === '=') {
      let runEnd = i + 1;
      while (runEnd < line.length && line[runEnd] === ch) runEnd++;
      const count = runEnd - i;
      const { canOpen, canClose } = classifyDelimRun(line, i, count, ch);
      if (canOpen || canClose) {
        flush();
        const raw = line.slice(i, runEnd);
        const node = appendNode({ kind: 'text', raw, text: raw });
        pushDelim({
          ch,
          count,
          origLen: count,
          start: i,
          end: runEnd,
          canOpen,
          canClose,
          node,
          dPrev: null,
          dNext: null,
        });
        i = runEnd;
        continue;
      }
      buf += line.slice(i, runEnd);
      i = runEnd;
      continue;
    }
    buf += ch;
    i += 1;
  }
  flush();

  // CommonMark delimiter resolution pass (linear O(N) via openerBottom).
  const openerBottom = new Map();
  let closer = delimHead;
  while (closer) {
    if (!closer.canClose) {
      closer = closer.dNext;
      continue;
    }
    const bottomKey = `${closer.ch}:${closer.origLen % 3}:${closer.canOpen ? 1 : 0}`;
    const bottom = openerBottom.get(bottomKey) || null;
    let opener = closer.dPrev;
    let matched = null;

    while (opener && opener !== bottom) {
      if (opener.ch === closer.ch && opener.canOpen) {
        const oddMatch = (closer.canOpen || opener.canClose)
          && ((opener.origLen + closer.origLen) % 3 === 0)
          && (opener.origLen % 3 !== 0 || closer.origLen % 3 !== 0);
        if (!oddMatch) {
          const use = (closer.ch === '~' || closer.ch === '=')
            ? 2
            : (opener.count >= 2 && closer.count >= 2 ? 2 : 1);
          // Guard dunder identifiers (__init__) and underscore-containing spans (_a_b_).
          // Any earlier opener would also span past `opener` (containing '_'), so break immediately to stay O(N).
          if (closer.ch === '_') {
            const innerStart = opener.end - (opener.count - use);
            const innerEnd = closer.start + (closer.origLen - closer.count);
            const inner = line.slice(innerStart, innerEnd);
            if ((use === 2 && isDunderIdentifier(line, innerStart - 2, innerEnd + 2, inner)) || (use === 1 && inner.includes('_'))) {
              break;
            }
          }
          matched = { opener, use };
          break;
        }
      }
      opener = opener.dPrev;
    }

    if (!matched) {
      openerBottom.set(bottomKey, closer.dPrev);
      if (!closer.canOpen) {
        const next = closer.dNext;
        removeDelim(closer);
        closer = next;
      } else {
        closer = closer.dNext;
      }
      continue;
    }

    const { opener: op, use } = matched;
    // Collect child nodes strictly between op.node and closer.node.
    const children = [];
    let cur = op.node.next;
    while (cur && cur !== closer.node) {
      const next = cur.next;
      children.push(cur);
      cur = next;
    }
    const kind = closer.ch === '~' ? 'del' : closer.ch === '=' ? 'mark' : (use === 2 ? 'strong' : 'em');
    const delimStr = closer.ch.repeat(use);
    let wrapped;
    if (
      children.length === 1 &&
      ((kind === 'em' && children[0].kind === 'strong') || (kind === 'strong' && children[0].kind === 'em'))
    ) {
      wrapped = {
        kind: 'strong-em',
        raw: `${delimStr}${children[0].raw}${delimStr}`,
        text: children[0].text,
        children: children[0].children,
      };
    } else {
      wrapped = {
        kind,
        raw: `${delimStr}${children.map((c) => c.raw).join('')}${delimStr}`,
        text: children.map((c) => c.text).join(''),
        children: children.map(({ prev: _p, next: _n, ...rest }) => rest),
      };
    }

    // Splice wrapped node between op.node and closer.node.
    wrapped.prev = op.node;
    wrapped.next = closer.node;
    op.node.next = wrapped;
    closer.node.prev = wrapped;

    // Drop any unclosed delimiters between op and closer.
    let between = op.dNext;
    while (between && between !== closer) {
      const nextD = between.dNext;
      removeDelim(between);
      between = nextD;
    }

    op.count -= use;
    closer.count -= use;
    if (op.count === 0) {
      op.node.prev.next = op.node.next;
      op.node.next.prev = op.node.prev;
      removeDelim(op);
    } else {
      op.node.raw = op.ch.repeat(op.count);
      op.node.text = op.node.raw;
    }

    if (closer.count === 0) {
      const nextD = closer.dNext;
      closer.node.prev.next = closer.node.next;
      closer.node.next.prev = closer.node.prev;
      removeDelim(closer);
      closer = nextD;
    } else {
      closer.node.raw = closer.ch.repeat(closer.count);
      closer.node.text = closer.node.raw;
    }
  }

  // Flatten linked list into clean token objects, merging adjacent plain text nodes.
  const out = [];
  for (let n = head.next; n && n !== tail; n = n.next) {
    const { prev: _p, next: _n, ...tok } = n;
    if (tok.kind === 'text' && out.length && out[out.length - 1].kind === 'text') {
      out[out.length - 1].raw += tok.raw;
      out[out.length - 1].text += tok.text;
    } else {
      out.push(tok);
    }
  }
  return out;
}

/**
 * Tokenize one piece of inline Markdown into plain/formatted tokens without mutating non-mark syntax.
 * Each token has `{ kind, raw, text, href?, children? }`.
 */
export function parseInlineTokens(text) {
  const str = String(text || '');
  if (!str) return [];
  if (!str.includes('\n')) return parseInlineLine(str);
  const lines = str.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) {
      if (out.length && out[out.length - 1].kind === 'text') {
        out[out.length - 1].raw += '\n';
        out[out.length - 1].text += '\n';
      } else {
        out.push({ kind: 'text', raw: '\n', text: '\n' });
      }
    }
    for (const tok of parseInlineLine(lines[i])) {
      if (tok.kind === 'text' && out.length && out[out.length - 1].kind === 'text') {
        out[out.length - 1].raw += tok.raw;
        out[out.length - 1].text += tok.text;
      } else {
        out.push(tok);
      }
    }
  }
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
 * - Preserves spaced and compact arithmetic ("2 * 3 * 4", "5*3*2", "2**10", "a==b")
 * - Preserves identifier underscores and Python splats ("__init__", "foo_bar_baz", "fn(*args, **kwargs)")
 * - Strips nested emphasis ("*a **b** c*") and links with nested brackets/parens in linear time
 */
export function plainMarkdown(text, { blocks = true, collapse = false, keepComments = false } = {}) {
  let s = String(text || '').replace(/\r\n?/g, '\n');
  if (!keepComments) s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  s = s.replace(/\[\^[^\]\s]+\]/g, '');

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

  // Mask HTML comments when keeping them so marks inside comments aren't tokenized as emphasis.
  const comments = [];
  if (keepComments && s.includes('<!--')) {
    s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, (m) => {
      const id = comments.length;
      comments.push(m);
      return `\uE004${id}\uE005`;
    });
  }

  s = parseInlineTokens(s).map((t) => t.text).join('');
  if (comments.length) {
    s = s.replace(/\uE004(\d+)\uE005/g, (_, idx) => comments[Number(idx)] ?? '');
  }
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
  const counts = new Map();
  const countOf = (d) => {
    if (!counts.has(d)) counts.set(d, s.split(d).length - 1);
    return counts.get(d);
  };
  s = s.replace(/(^|[\s(“‘«\-–—])(\*{1,3}|__|==|~~|`)(?=\S)/g, (m, pre, d) => (countOf(d) === 1 ? pre : m));
  counts.clear();
  s = s.replace(/(?<=\S)(\*{1,3}|__|==|~~|`)(?=$|[\s.,;:!?”’»…\-–—])/g, (m, d) => (countOf(d) === 1 ? '' : m));
  return s.replace(/\s+/g, ' ').trim();
}
