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
  if (state.nextLinkSep === undefined || state.nextLinkSep < openBracket) {
    state.nextLinkSep = str.indexOf('](', openBracket + 1);
  }
  if (state.nextLinkSep < 0) {
    state.noBracketClose = true;
    return null;
  }

  // Build a single O(N) balanced [...] index map lazily on the first candidate link on this line.
  if (!state.bracketMatch) {
    const map = new Map();
    const stack = [];
    for (let k = openBracket; k < str.length; k++) {
      const ch = str[k];
      if (ch === '\n') { stack.length = 0; continue; }
      if (ch === '\\' && k + 1 < str.length) { k++; continue; }
      if (ch === '[') stack.push(k);
      else if (ch === ']' && stack.length) map.set(stack.pop(), k);
    }
    state.bracketMatch = map;
  }
  const closeBracket = state.bracketMatch.get(openBracket);
  if (closeBracket === undefined) return null;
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
function parseInlineLine(line, depth = 0) {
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
        const children = depth < 16 ? parseInlineLine(m.label, depth + 1) : [{ kind: 'text', raw: m.label, text: m.label }];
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
        const delim = {
          ch,
          count,
          origLen: count,
          start: i,
          end: runEnd,
          canOpen,
          canClose,
          node: null,
          dPrev: null,
          dNext: null,
        };
        const node = appendNode({ kind: 'text', raw, text: raw, _delim: delim });
        delim.node = node;
        pushDelim(delim);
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
    const rawStart = op.start + op.count - use;
    const rawEnd = closer.start + (closer.origLen - closer.count) + use;
    const rawSlice = line.slice(rawStart, rawEnd);
    let wrapped;
    if (children.length === 1 && children[0].kind === kind) {
      wrapped = {
        kind,
        raw: rawSlice,
        text: children[0].text,
        children: children[0].children,
      };
    } else if (
      children.length === 1 &&
      ((kind === 'em' && children[0].kind === 'strong') || (kind === 'strong' && children[0].kind === 'em'))
    ) {
      wrapped = {
        kind: 'strong-em',
        raw: rawSlice,
        text: children[0].text,
        children: children[0].children,
      };
    } else {
      const cleanChildren = children.map(({ prev: _p, next: _n, _delim, ...rest }) => {
        if (_delim) {
          const s = _delim.ch.repeat(_delim.count);
          return { ...rest, raw: s, text: s };
        }
        return rest;
      });
      const textVal = cleanChildren.length === 1 ? cleanChildren[0].text : cleanChildren.map((c) => c.text).join('');
      wrapped = {
        kind,
        raw: rawSlice,
        text: textVal,
        children: cleanChildren,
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
    }

    if (closer.count === 0) {
      const nextD = closer.dNext;
      closer.node.prev.next = closer.node.next;
      closer.node.next.prev = closer.node.prev;
      removeDelim(closer);
      closer = nextD;
    }
  }

  // Flatten linked list into clean token objects, materializing remaining delimiter lengths once and merging adjacent plain text nodes.
  const out = [];
  for (let n = head.next; n && n !== tail; n = n.next) {
    const { prev: _p, next: _n, _delim, ...tok } = n;
    if (_delim) {
      const s = _delim.ch.repeat(_delim.count);
      tok.raw = s;
      tok.text = s;
    }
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

const RAW_ANGLE_URL_RE = /<(?:https?:\/\/|mailto:)[^>\s]+>/gi;
const RAW_BARE_URL_RE = /(^|[\s([{"'“‘«—–-])https?:\/\/[^\s<>)\]"'”’»]+/gi;
const INLINE_TAG_RE = /(^|[\s([{"'“‘«—–-])#([\p{L}][\p{L}\p{N}_/-]*)/gu;
const MID_HEADING_RE = /(^|\s)#{1,6}[ \t]+(?=\S)/g;

function stripTrailingTruncatedLink(s) {
  const lineStart = s.lastIndexOf('\n') + 1;
  const lastClose = s.lastIndexOf(']');
  const wikiIdx = s.lastIndexOf('[[');
  if (wikiIdx >= lineStart && wikiIdx > lastClose) {
    const tail = s.slice(wikiIdx + 2);
    const bar = tail.indexOf('|');
    return s.slice(0, wikiIdx) + (bar >= 0 ? tail.slice(bar + 1) : tail);
  }
  if (lastClose >= lineStart && s[lastClose + 1] === '(' && s.indexOf(')', lastClose + 2) < 0) {
    const openIdx = s.lastIndexOf('[', lastClose - 1);
    if (openIdx >= lineStart && openIdx < lastClose) {
      const label = s.slice(openIdx + 1, lastClose);
      if (label.length > 0) {
        const start = openIdx > lineStart && s[openIdx - 1] === '!' ? openIdx - 1 : openIdx;
        return s.slice(0, start) + label;
      }
    }
  }
  return s;
}

function stripRawUrlsAndTags(str) {
  let s = String(str || '');
  // Preserve fallback host if the whole string is only a bare/angle URL
  const onlyUrl = /^\s*<?(https?:\/\/([^/\s<>)]+)[^\s<>)]*)>?\s*$/i.exec(s);
  if (onlyUrl) return onlyUrl[2];
  s = s
    .replace(RAW_ANGLE_URL_RE, '')
    .replace(RAW_BARE_URL_RE, '$1')
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '');
  s = stripTrailingTruncatedLink(s)
    .replace(/\[\[|\]\]/g, '')
    .replace(INLINE_TAG_RE, '$1$2');
  return s;
}

function stripLoneDelims(str) {
  let s = String(str || '');
  const counts = new Map();
  const countOf = (d) => {
    if (!counts.has(d)) counts.set(d, s.split(d).length - 1);
    return counts.get(d);
  };
  s = s.replace(/(^|[\s(“‘«\-–—])(\*{1,3}|__|==|~~|`)(?=\S)/g, (m, pre, d) => (countOf(d) === 1 ? pre : m));
  counts.clear();
  s = s.replace(/(?<=\S)(\*{1,3}|__|==|~~|`)(?=$|[\s.,;:!?”’»…\-–—])/g, (m, d) => (countOf(d) === 1 ? '' : m));
  return s;
}

function cutPlainWord(s, maxWords, maxChars, ellipsis) {
  let out = s.replace(/\s+/g, ' ').trim();
  if (!out) return '';
  let cut = false;
  if (Number.isFinite(maxWords) && maxWords > 0) {
    const words = out.split(' ');
    if (words.length > maxWords) {
      out = words.slice(0, maxWords).join(' ');
      cut = true;
    }
  }
  if (Number.isFinite(maxChars) && maxChars > 0 && out.length > maxChars) {
    const slice = out.slice(0, maxChars);
    const sp = slice.lastIndexOf(' ');
    if (sp > 0) {
      out = slice.slice(0, sp);
    } else if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      let best = '';
      for (const seg of new Intl.Segmenter('en', { granularity: 'word' }).segment(out)) {
        if (seg.index + seg.segment.length > maxChars) break;
        best += seg.segment;
      }
      out = best.trim() || slice;
    } else {
      out = slice;
    }
    cut = true;
  }
  if (!cut) return out;
  const trimmed = out.replace(/[,;:\s–—-]+$/, '').trim() || out;
  return ellipsis ? trimmed + '…' : trimmed;
}

/**
 * Clean a note, answer, or title into a single readable plain-text line:
 * strips Markdown headings, emphasis stars, wikilinks, raw links, and inline #tags,
 * and cuts strictly on a word boundary.
 */
export function plainLine(text, { maxWords = Infinity, maxChars = Infinity, ellipsis = true } = {}) {
  const raw = String(text || '');
  if (!raw.trim()) return '';
  let s = plainMarkdown(raw, { blocks: true, collapse: false });
  s = s.replace(MID_HEADING_RE, '$1');
  s = stripRawUrlsAndTags(s);
  s = stripLoneDelims(s.replace(/\s+/g, ' ').trim());
  return cutPlainWord(s, maxWords, maxChars, ellipsis);
}

const escHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const curlyQuotesFn = (s) => String(s ?? '')
  .replace(/(^|[\s([{“‘—–-])"(?=\S)/g, '$1“')
  .replace(/"/g, '”')
  .replace(/(^|[\s([{“—–-])'(?=\S)/g, '$1‘')
  .replace(/'/g, '’');

function prepareForInlineHtml(text) {
  let s = String(text || '').replace(/\r\n?/g, '\n');
  s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  s = s.replace(/\[\^[^\]\s]+\]/g, '');
  s = s.replace(/(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n[ \t]*\2[ \t]*(?=\n|$)/g, '$1$3');
  s = stripBlockPrefixes(s);
  s = s.replace(MID_HEADING_RE, '$1');
  return s;
}

/**
 * Render a short note/answer/preview line as safe HTML keeping genuine bold and italic
 * (`<strong>` / `<em>`), with zero raw stars, `[[ ]]`, `#`, or raw links, cut strictly at a word.
 */
export function inlineMarkdownHtml(text, { maxWords = Infinity, maxChars = Infinity, curlyQuotes = false, ellipsis = true } = {}) {
  const raw = String(text || '');
  if (!raw.trim()) return '';
  const prepared = prepareForInlineHtml(raw);
  const tokens = parseInlineTokens(prepared);

  // Flatten formatted tokens into a linear list of { text, bold, italic } runs while stripping raw links/tags/lone marks.
  const runs = [];
  const pushText = (str, bold, italic) => {
    const cleaned = stripLoneDelims(stripRawUrlsAndTags(str));
    if (!cleaned) return;
    if (runs.length && runs[runs.length - 1].bold === bold && runs[runs.length - 1].italic === italic) {
      runs[runs.length - 1].text += cleaned;
    } else {
      runs.push({ text: cleaned, bold, italic });
    }
  };
  // Flatten formatted tokens iteratively (explicit stack so deep nesting never overflows the call stack).
  const stack = [{ toks: tokens, idx: 0, bold: false, italic: false }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.idx >= frame.toks.length) {
      stack.pop();
      continue;
    }
    const tok = frame.toks[frame.idx++];
    if (tok.kind === 'strong') {
      stack.push({ toks: tok.children || [{ kind: 'text', text: tok.text }], idx: 0, bold: true, italic: frame.italic });
    } else if (tok.kind === 'em') {
      stack.push({ toks: tok.children || [{ kind: 'text', text: tok.text }], idx: 0, bold: frame.bold, italic: true });
    } else if (tok.kind === 'strong-em') {
      stack.push({ toks: tok.children || [{ kind: 'text', text: tok.text }], idx: 0, bold: true, italic: true });
    } else if (tok.kind === 'link' || tok.kind === 'image') {
      if (tok.children?.length) stack.push({ toks: tok.children, idx: 0, bold: frame.bold, italic: frame.italic });
      else pushText(tok.text, frame.bold, frame.italic);
    } else {
      pushText(tok.text, frame.bold, frame.italic);
    }
  }

  // Normalize whitespace across runs so consecutive spaces collapse cleanly without losing boundaries between styled runs.
  const normRuns = [];
  let prevEndedSpace = true;
  for (const r of runs) {
    let t = r.text.replace(/\s+/g, ' ');
    if (prevEndedSpace) t = t.replace(/^ /, '');
    if (!t) continue;
    prevEndedSpace = t.endsWith(' ');
    normRuns.push({ text: t, bold: r.bold, italic: r.italic });
  }
  while (normRuns.length && !normRuns[normRuns.length - 1].text.trim()) normRuns.pop();
  if (normRuns.length) normRuns[normRuns.length - 1].text = normRuns[normRuns.length - 1].text.trimEnd();
  if (!normRuns.length) return '';

  const bounded = Number.isFinite(maxWords) || Number.isFinite(maxChars);
  let outRuns = normRuns;
  let cut = false;

  if (bounded) {
    // Split runs into word/space pieces while preserving formatting, then take whole words within limits.
    const pieces = [];
    for (const r of normRuns) {
      for (const m of r.text.matchAll(/\s+|\S+/g)) {
        pieces.push({ text: m[0], space: /^\s+$/.test(m[0]), bold: r.bold, italic: r.italic });
      }
    }
    const kept = [];
    let wordsUsed = 0;
    let charsUsed = 0;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (p.space) {
        if (kept.length) kept.push(p);
        continue;
      }
      const nextSpaceLen = kept.length && kept[kept.length - 1].space ? 1 : 0;
      const nextChars = charsUsed + nextSpaceLen + p.text.length;
      if (wordsUsed >= maxWords || (charsUsed > 0 && nextChars > maxChars)) {
        cut = true;
        break;
      }
      if (wordsUsed === 0 && p.text.length > maxChars && Number.isFinite(maxChars)) {
        const sliced = cutPlainWord(p.text, Infinity, maxChars, false);
        kept.push({ ...p, text: sliced });
        cut = true;
        break;
      }
      if (nextSpaceLen) charsUsed += 1;
      kept.push(p);
      wordsUsed += 1;
      charsUsed += p.text.length;
    }
    while (kept.length && kept[kept.length - 1].space) kept.pop();
    if (cut && kept.length) {
      kept[kept.length - 1] = {
        ...kept[kept.length - 1],
        text: kept[kept.length - 1].text.replace(/[,;:\s–—-]+$/, '') || kept[kept.length - 1].text,
      };
    }
    outRuns = [];
    for (const p of kept) {
      if (outRuns.length && outRuns[outRuns.length - 1].bold === p.bold && outRuns[outRuns.length - 1].italic === p.italic) {
        outRuns[outRuns.length - 1].text += p.text;
      } else {
        outRuns.push({ text: p.text, bold: p.bold, italic: p.italic });
      }
    }
  }

  let html = outRuns.map((r) => {
    const t = escHtml(curlyQuotes ? curlyQuotesFn(r.text) : r.text);
    if (r.bold && r.italic) return `<strong><em>${t}</em></strong>`;
    if (r.bold) return `<strong>${t}</strong>`;
    if (r.italic) return `<em>${t}</em>`;
    return t;
  }).join('');
  if (cut && ellipsis && html) html += '…';
  return html;
}
