/* Markdown as a page. The source is never rewritten here: it is cut into blocks that remember where they came
   from, and each block is drawn. sheet.js puts a block's own source under your hands when you press it. */
import { h } from '../dom.js';
import { address as webAddress, detailsEnd, entity, HTML, itemsOf, wholeLists } from './html.js';
import { bothWays, direct, directionOf, languageOf, runs, speak } from '../script.js';

/** Every line ends in \n or \r\n, and every letter is where it was. */
const inPlace = t => (t.includes('\r') ? t.replace(/\r(?!\n)/g, '\n') : t);

const FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/,
  HEAD = /^#{1,6}(\s|$)/,
  RULE = /^ {0,3}([-*_])( *\1){2,} *$/,
  QUOTE = /^ {0,3}>/;
export const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)/;
export const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/,
  NOTE_DEF = /^\[\^([^\]]+)\]:[ \t]?/;
/** How a callout begins: its kind, whether it folds, and its name. What stands after a line in the brackets is for its look. */
export const CALL = /^\[!([^\]|\n]+)(?:\|[^\]\n]*)?\]([+-])?[ \t]*(.*)(?:\n|$)/;
const UNDER = /^ {0,3}(?:={3,}|-{3,})\s*$/, // a line under words makes them a heading, unless they are a sign of something else
  SIGN = /^\s*(?:[#>|]|[*+-](?:\s|$)|\d+\.)/,
  LINK_DEF = /^ {0,3}\[([^\]^\n][^\]\n]*)\]:[ \t]+(<[^>\n]*>|\S+).*$/;

/** A heading, with signs before it or a line under it: { level, words, at: where its words begin in the block }. */
export function headOf(b, src) {
  const text = inPlace(src.slice(b.start, b.end)).replaceAll('\r', ''),
    m = /^(#{1,6}\s*)(.*?)(?:(?:^|\s+)#+)?\s*$/s.exec(text);
  if (m) return { level: m[1].trim().length, words: m[2], at: m[1].length };
  const [line, under] = text.split('\n');
  return { level: under?.includes('=') ? 1 : 2, words: line.trim(), at: line.length - line.trimStart().length };
}

/** Where the links by a name lead that a note has at its end: [name]: address */
let read = ['', new Map()];
export function linksByName(src) {
  if (read[0] !== src) {
    const all = new Map();
    let code = null; // one written in code is an example
    if (src.includes(']:')) for (const l of src.split(/\r?\n/)) {
      if (code ? shuts(l, code) : FENCE.test(l)) {
        code = code ? null : FENCE.exec(l)[1];
        continue;
      }
      const m = !code && LINK_DEF.exec(l);
      if (m && !all.has(m[1].toLowerCase())) all.set(m[1].toLowerCase(), m[2].replace(/^<(.*)>$/, '$1'));
    }
    read = [src, all];
  }
  return read[1];
}

const CALLOUT_ALIASES = {
  note: 'note',
  abstract: 'abstract',
  summary: 'abstract',
  tldr: 'abstract',
  info: 'info',
  todo: 'todo',
  tip: 'tip',
  hint: 'tip',
  important: 'tip',
  success: 'success',
  check: 'success',
  done: 'success',
  question: 'question',
  help: 'question',
  faq: 'question',
  warning: 'warning',
  caution: 'warning',
  attention: 'warning',
  failure: 'failure',
  fail: 'failure',
  missing: 'failure',
  danger: 'danger',
  error: 'danger',
  bug: 'bug',
  example: 'example',
  quote: 'quote',
  cite: 'quote',
};

const CALLOUT_TONES = {
  note: 'note',
  info: 'note',
  abstract: 'note',
  todo: 'note',
  tip: 'good',
  question: 'note',
  example: 'note',
  success: 'good',
  warning: 'care',
  failure: 'bad',
  danger: 'bad',
  bug: 'bad',
  quote: 'quote',
};

export const TASK_MARK = /^\[([ xX/\-><?!*"lbiSIpcfkwud])\](\s+|$)/;
const TASK_LABELS = {
  ' ': 'Not done',
  x: 'Done',
  X: 'Done',
  '-': 'Cancelled',
  '/': 'In progress',
  '>': 'Forwarded',
  '<': 'Scheduled',
  '?': 'Question',
  '!': 'Important',
};

/** Whether a line ends the code that a fence of these signs began. */
export const shuts = (line, fence) => line.trim().startsWith(fence) && !line.trim().slice(fence.length).replaceAll(fence[0], '').trim();
/** The fence that begins code inside an item of a list: set in, or right after its sign. */
export const fenceIn = line => /^(?:\s+|\s*(?:[-*+]|\d{1,9}[.)])\s+)(`{3,}(?!.*`)|~{3,})/.exec(line)?.[1];

const footSlug = id => String(id).toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
const jumpBehavior = () => (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/** Tracks open `%%` and `<!--` comments across lines, skipping inline code spans and escaped markers. */
function commentState(text, st = { obs: false, html: false }) {
  let { obs, html } = st;
  for (let i = 0; i < text.length; ) {
    if (obs) {
      const end = text.indexOf('%%', i);
      if (end < 0) return { obs: true, html: false };
      obs = false;
      i = end + 2;
    } else if (html) {
      const end = text.indexOf('-->', i);
      if (end < 0) return { obs: false, html: true };
      html = false;
      i = end + 3;
    } else {
      const c = text[i];
      if (c === '\\') {
        i += 2;
      } else if (c === '`') {
        let k = 1;
        while (text[i + k] === '`') k++;
        const end = text.indexOf('`'.repeat(k), i + k);
        i = end >= 0 ? end + k : i + k;
      } else if (c === '%' && text[i + 1] === '%') {
        obs = true;
        i += 2;
      } else if (c === '<' && text.startsWith('<!--', i)) {
        html = true;
        i += 4;
      } else {
        i++;
      }
    }
  }
  return { obs, html };
}

/** Text left after removing closed `%% ... %%` and `<!-- ... -->` comments (outside inline code). */
function stripClosedComments(chunk) {
  let out = '';
  for (let i = 0; i < chunk.length; ) {
    const c = chunk[i];
    if (c === '\\' && i + 1 < chunk.length) {
      out += chunk.slice(i, i + 2);
      i += 2;
    } else if (c === '`') {
      let k = 1;
      while (chunk[i + k] === '`') k++;
      const end = chunk.indexOf('`'.repeat(k), i + k);
      const to = end >= 0 ? end + k : i + k;
      out += chunk.slice(i, to);
      i = to;
    } else if (c === '%' && chunk[i + 1] === '%') {
      const end = chunk.indexOf('%%', i + 2);
      if (end >= 0) i = end + 2;
      else { out += chunk.slice(i); break; }
    } else if (c === '<' && chunk.startsWith('<!--', i)) {
      const end = chunk.indexOf('-->', i + 4);
      if (end >= 0) i = end + 3;
      else { out += chunk.slice(i); break; }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Trims leading/trailing `<br>` elements left behind when stripped comments stood on their own lines. */
function trimCommentBreaks(nodes) {
  const isBr = n => n && n.tagName === 'BR';
  const isBlankText = n => typeof n === 'string' && !n.trim();
  const out = [];
  for (const n of nodes) {
    if (isBr(n) && isBr(out.at(-1))) continue;
    out.push(n);
  }
  while (out.length && (isBr(out[0]) || (isBlankText(out[0]) && isBr(out[1])))) out.shift();
  while (out.length && (isBr(out.at(-1)) || (isBlankText(out.at(-1)) && isBr(out.at(-2))))) out.pop();
  return out;
}

const INDENTED = /^(?: {4}|\t)\s*\S/;
/** Cuts source into blocks: [{ kind, start, end }]. Blank lines between them belong to none.
    part: it is what stands in an item, a quotation or a footnote, and has no properties of its own. */
export function blocksOf(src, part) {
  src = inPlace(src);
  const lines = [];
  // Some programs begin a file with a sign nobody sees. It belongs to no block, and stays.
  for (let i = src[0] === '\uFEFF' ? 1 : 0; i <= src.length;) {
    let j = src.indexOf('\n', i);
    if (j < 0) j = src.length;
    lines.push({ at: i, end: j, text: src.slice(i, j).replace(/\r$/, '') });
    i = j + 1;
  }
  const out = [],
    blank = l => !l || !l.text.trim(),
    push = (kind, a, z) => out.push({ kind, start: lines[a].at, end: lines[z].at + lines[z].text.length });
  let i = 0;
  if (!part && lines[0] && lines[0].text === '---') {
    const z = lines.findIndex((l, k) => k > 0 && /^(---|\.\.\.)\s*$/.test(l.text));
    if (z > 0) {
      push('front', 0, z);
      i = z + 1;
    }
  }
  const isTable = (l, next) => !!next && l.text.includes('|') && next.text.includes('|') && next.text.includes('-') && TABLE_RULE.test(next.text);
  const opens = (l, next) =>
    FENCE.test(l.text) ||
    HEAD.test(l.text) ||
    QUOTE.test(l.text) ||
    RULE.test(l.text) ||
    ITEM.test(l.text) ||
    isTable(l, next);
  let lastObs = -1,
    lastHtmlClose = -1;
  for (let k = lines.length - 1; k >= 0 && (lastObs < 0 || lastHtmlClose < 0); k--) {
    const t = lines[k].text;
    if (lastObs < 0 && t.includes('%%')) lastObs = k;
    if (lastHtmlClose < 0 && t.includes('-->')) lastHtmlClose = k;
  }
  const hasCloser = (st, at) => (st.obs && lastObs > at) || (st.html && lastHtmlClose > at);
  while (i < lines.length) {
    const l = lines[i];
    if (blank(l)) {
      i++;
      continue;
    }
    let z = i,
      m,
      det;
    if ((m = FENCE.exec(l.text))) {
      z = i + 1;
      while (z < lines.length && !shuts(lines[z].text, m[1])) z++;
      z = Math.min(z, lines.length - 1);
      push('code', i, z);
    } else if (/^\s*\$\$/.test(l.text)) {
      if (!/\$\$.*\$\$/.test(l.text)) {
        z = Math.min(i + 1, lines.length - 1);
        while (z < lines.length - 1 && !lines[z].text.includes('$$')) z++;
      }
      push('math', i, z);
    } else if ((det = detailsEnd(lines, i)) >= 0) push('details', i, (z = det));
    else if (/^\s*(?:%%|<!--)/.test(l.text)) {
      let st = commentState(l.text);
      while ((st.obs || st.html) && z < lines.length - 1) {
        z++;
        st = commentState(lines[z].text, st);
      }
      const chunk = lines.slice(i, z + 1).map(x => x.text).join('\n');
      const unclosed = st.obs || st.html;
      const leftover = stripClosedComments(chunk);
      const pure = unclosed
        ? !leftover.replace(/(?:%%|<!--)[\s\S]*$/, '').trim()
        : !leftover.trim();
      if (pure) {
        push('comment', i, z);
      } else {
        if ((st.obs || st.html) && !hasCloser(st, z)) st = { obs: false, html: false };
        while (z < lines.length - 1) {
          if (!st.obs && !st.html && (blank(lines[z + 1]) || NOTE_DEF.test(lines[z + 1].text) || opens(lines[z + 1], lines[z + 2]))) break;
          z++;
          st = commentState(lines[z].text, st);
          if ((st.obs || st.html) && !hasCloser(st, z)) st = { obs: false, html: false };
        }
        push('text', i, z);
      }
    } else if (HEAD.test(l.text)) push('head', i, i);
    else if (RULE.test(l.text)) push('rule', i, i);
    else if (QUOTE.test(l.text)) {
      while (!blank(lines[z + 1]) && !HEAD.test(lines[z + 1].text)) z++;
      push('quote', i, z);
    } else if (isTable(l, lines[i + 1])) {
      while (!blank(lines[z + 1]) && lines[z + 1].text.includes('|')) z++;
      push('table', i, z);
    } else if (ITEM.test(l.text)) {
      for (;;) {
        // Code in an item goes on to its end, also over empty lines. Without an end it is read like other lines.
        const fence = fenceIn(lines[z].text),
          shut = fence ? lines.findIndex((x, k) => k > z && shuts(x.text, fence)) : -1;
        if (shut > 0) z = shut;
        const n = lines[z + 1];
        if (!n) break;
        if (!blank(n)) {
          if (HEAD.test(n.text) || /^(?:`{3}|~{3}|>)/.test(n.text) || (RULE.test(n.text) && !/^\s/.test(n.text))) break;
          z++;
          continue;
        }
        const after = lines[z + 2];
        if (after && !blank(after) && (ITEM.test(after.text) || /^(?:\s{2,}|\t)/.test(after.text))) z += 2;
        else break;
      }
      push('list', i, z);
    } else if (NOTE_DEF.test(l.text)) {
      for (;;) {
        const n = lines[z + 1];
        if (!n) break;
        if (!blank(n)) {
          if (NOTE_DEF.test(n.text) || (!/^(?: {2,}|\t)/.test(n.text) && opens(n, lines[z + 2]))) break;
          z++;
          continue;
        }
        const after = lines[z + 2];
        if (after && !blank(after) && /^(?: {2,}|\t)/.test(after.text)) z += 2;
        else break;
      }
      push('footnote', i, z);
    } else if (INDENTED.test(l.text)) {
      for (let k = i + 1; k < lines.length && (blank(lines[k]) || INDENTED.test(lines[k].text)); k++) if (!blank(lines[k])) z = k;
      push('indented', i, z);
    } else {
      const under = () => lines[z + 1] && UNDER.test(lines[z + 1].text) && !SIGN.test(lines[z].text);
      let st = commentState(l.text);
      if ((st.obs || st.html) && !hasCloser(st, z)) st = { obs: false, html: false };
      while (z < lines.length - 1) {
        if (!st.obs && !st.html && (under() || blank(lines[z + 1]) || NOTE_DEF.test(lines[z + 1].text) || opens(lines[z + 1], lines[z + 2]))) break;
        z++;
        st = commentState(lines[z].text, st);
        if ((st.obs || st.html) && !hasCloser(st, z)) st = { obs: false, html: false };
      }
      if (!st.obs && !st.html && under()) {
        if (z > i) push('text', i, z - 1);
        push('head', z, ++z);
      } else push('text', i, z);
    }
    i = z + 1;
  }
  return out;
}

export const INLINE = new RegExp(
  [
    /(?<esc>\\[\\`*_{}[\]()#+\-.!|~=$%<>&])/,
    /(?<tick>`+)(?<code>[^`]|[^`][\s\S]*?[^`])\k<tick>(?!`)/,
    /!\[\[(?<embed>[^\]\n]+)\]\]/,
    /\[\[(?<wiki>[^\]\n]+)\]\]/,
    /!\[(?<alt>[^\]\n]*)\]\((?<img>(?:[^()\n]|\([^()\n]*\))+|[^)\n]+)\)/,
    /\[(?<text>[^\]\n]+)\]\((?<href>(?:[^()\n]|\([^()\n]*\))+|[^)\n]+)\)/,
    /\[(?<named>[^[\]^\n][^[\]\n]*)\]\[(?<name>[^[\]\n]*)\]/,
    /\[\^(?<foot>[^\]\n]+)\]/,
    /\^\[(?<ifoot>(?:\\[\[\]]|\[\[[^\]\n]+\]\]|\[[^\]\n]*\]\([^)\n]*\)|\[[^[\]\n]*\]|[^\]\n])+)\]/,
    /%%(?<hidden>[\s\S]*?)%%/,
    ...HTML,
    /(?<!\\)\$\$(?<dmath>[^$\n]+?)\$\$/,
    /(?<!\\|\$)\$(?!\s)(?<math>(?:\\\$|[^$\n])+?)(?<!\s|\\)\$(?!\$|\d)/,
    /\*\*(?=\S)(?<b1>[\s\S]*?\S)\*\*(?!\*)/,
    /(?<![\p{L}\p{N}])__(?=\S)(?<b2>[\s\S]*?\S)__(?![\p{L}\p{N}])/,
    /~~(?=\S)(?<gone>[\s\S]*?\S)~~/,
    /==(?=\S)(?<mark>[\s\S]*?\S)==/,
    /\*(?=\S)(?<i1>(?:\\.|\*\*(?=\S)(?:\\.|[^*\\])+?\*\*|[^*\\])*?[^\s*])\*(?!\*)/,
    /(?<![\p{L}\p{N}_])_(?=\S)(?<i2>[^_]*?[^\s_])_(?![\p{L}\p{N}_])/,
    /(?<url>https?:\/\/(?:[^\s<>()\]]|\([^\s<>()\]]*\))*(?:[^\s<>()\].,;:!?'"”’]|\([^\s<>()\]]*\)))/,
    /(?<=^|[\s([{"'“‘.,;:!?])#(?<tag>[\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/,
    /(?<id>\s\^[A-Za-z0-9_-]+)(?=$|\n)/,
    /(?<br>\n)/,
  ]
    .map(r => r.source)
    .join('|'),
  'gu',
);

/** Addresses that open a page or a letter, and places in the archive. Anything else is only words.
    A browser leaves out tabs, line ends and what cannot be seen at the front, so they are left out here as well. */
export const opensPage = address => {
  const u = address.replace(/^[\0- ]+|[\t\r\n]/g, '');
  return /^(https?|mailto):/i.test(u) || !/^[a-z][a-z0-9+.-]*:/i.test(u);
};

/** Where an address in a link leads, without its angles and its title. */
const led = to => to.split(/\s+["']/)[0].trim().replace(/^<(.*)>$/, '$1');

const OPEN_PUNCT = /[\p{P}\p{S}]/u;
/** If a paragraph begins with *, **, *** or _ that is never closed in it, returns how many signs stay open at 0; else 0. */
function unclosedLead(text) {
  const m = /^(\*{1,3}(?=[^\s*])|_(?=[^\s_]))/.exec(text);
  if (!m) return 0;
  const ch = m[1][0], n0 = m[1].length, len = text.length;
  const stack = [{ pos: 0, len: n0 }];
  for (let i = n0; i < len; ) {
    const c = text[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '`') {
      let k = 1; while (i + k < len && text[i + k] === '`') k++;
      const end = text.indexOf('`'.repeat(k), i + k);
      i = end >= 0 ? end + k : i + k; continue;
    }
    if (c === '<' && text.startsWith('<!--', i)) { const e = text.indexOf('-->', i + 4); i = e >= 0 ? e + 3 : len; continue; }
    if (c === '%' && text[i + 1] === '%') { const e = text.indexOf('%%', i + 2); i = e >= 0 ? e + 2 : len; continue; }
    if (c !== ch) { i++; continue; }
    let n = 1; while (i + n < len && text[i + n] === ch) n++;
    if ((ch === '_' && n !== 1) || (ch === '*' && n > 3)) { i += n; continue; }
    const prev = text[i - 1] || '', next = text[i + n] || '';
    if (ch === '*' && /\d/.test(prev) && /\d/.test(next)) { i += n; continue; }
    const ps = !prev || /\s/.test(prev), ns = !next || /\s/.test(next), pp = !ps && OPEN_PUNCT.test(prev), np = !ns && OPEN_PUNCT.test(next);
    const left = !ns && (!np || ps || pp), right = !ps && (!pp || ns || np);
    const canOpen = ch === '_' ? left && (!right || pp) : left, canClose = ch === '_' ? right && (!left || np) : right;
    let rem = n;
    if (canClose) {
      while (rem > 0) {
        let k = -1, any = -1;
        for (let j = stack.length - 1; j >= 0; j--) {
          if (i <= stack[j].pos + stack[j].len) continue;
          if (any < 0) any = j;
          if (stack[j].len === rem || (rem === 3 && stack[j].len < 3) || stack[j].len === 3) { k = j; break; }
        }
        if (k < 0) k = any;
        if (k < 0) break;
        const f = stack[k], u = Math.min(rem, f.len);
        if (f.len === u) stack.length = k; else { f.len -= u; stack.length = k + 1; }
        rem -= u;
      }
    }
    if (!stack.length || stack[0].pos !== 0) return 0;
    if (rem > 0 && canOpen) stack.push({ pos: i + (n - rem), len: rem });
    i += n;
  }
  return stack.length && stack[0].pos === 0 ? stack[0].len : 0;
}

/** ctx: { link(target, shown) → element, embed(target) → element, tag(name) → element, blanks: properties without a value are named }. */
export function inline(text, ctx, top = false) {
  if (top) {
    const open = unclosedLead(text);
    if (open) {
      const inner = inline(text.slice(open), ctx, false);
      return [open === 1 ? h('em', null, inner) : open === 2 ? h('strong', null, inner) : h('strong', null, h('em', null, inner))];
    }
  }
  const out = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const g = m.groups;
    if (g.esc) out.push(g.esc[1]);
    else if (g.code) out.push(h('code', null, g.code.trim() || g.code));
    else if (g.embed) out.push(ctx.embed(g.embed));
    else if (g.wiki) {
      const [target, ...shown] = g.wiki.split('|');
      const alias = shown.join('|');
      out.push(ctx.link(target.trim(), (shown.length && /[*_=]|<u>/i.test(alias) ? inline(alias, ctx) : alias) || target.replace(/^.*\//, '').replace(/#\^?/, ' › ').replace(/^ › /, '')));
    } else if (g.img != null) out.push(ctx.embed(led(g.img), g.alt));
    else if (g.href) {
      const to = led(g.href);
      out.push(...(opensPage(to) ? [ctx.address(to, inline(g.text, ctx))] : inline(g.text, ctx)));
    } else if (g.named) {
      const to = ctx.links?.get((g.name || g.named).toLowerCase());
      if (to && opensPage(to)) out.push(ctx.address(to, inline(g.named, ctx)));
      else out.push('[', ...inline(m[0].slice(1), ctx));
    } else if (g.html) {
      const tag = g.html.toLowerCase();
      const sc = tag === 'span' && /\bclass=(?:"[^"]*\b(?:smallcaps|small-caps|sc)\b[^"]*"|'[^']*\b(?:smallcaps|small-caps|sc)\b[^']*')/i.test(g.attrs || '');
      out.push(h(tag, sc ? { class: 'sc' } : null, inline(g.within, ctx)));
    }
    else if (g.angle) out.push(ctx.address(webAddress(g.angle), [g.angle.replace(/^(https?:\/\/(www\.)?|mailto:)/, '')]));
    else if (g.entity) out.push(entity(g.entity) ?? m[0]);
    else if (g.foot) {
      const id = g.foot;
      out.push(
        h(
          'button',
          {
            type: 'button',
            class: 'md-fn-ref',
            'data-footnote-id': id,
            'aria-label': 'Footnote ' + id,
            onclick: e => {
              e.stopPropagation();
              const root = e.currentTarget.closest('.sheet') || document;
              const target = [...root.querySelectorAll('.md-foot')].find(x => x.dataset.footnoteId === id);
              if (target) {
                target.scrollIntoView({ block: 'nearest', behavior: jumpBehavior() });
                target.focus?.({ preventScroll: true });
              }
            },
          },
          h('sup', null, id),
        ),
      );
    } else if (g.ifoot) {
      const body = h('span', { class: 'md-fn-inline-body', hidden: true }, inline(g.ifoot, ctx));
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'md-fn-inline',
          'aria-expanded': 'false',
          'aria-label': 'Inline footnote',
          onclick: e => {
            e.stopPropagation();
            const show = body.hidden;
            body.hidden = !show;
            btn.setAttribute('aria-expanded', String(show));
          },
        },
        h('sup', null, '†'),
      );
      out.push(h('span', { class: 'md-fn-inline-wrap' }, btn, body));
    } else if (g.dmath) out.push(h('span', { class: 'md-math md-math-display', 'data-math': g.dmath.trim() }, g.dmath.trim()));
    else if (g.math) out.push(h('code', { class: 'md-math', 'data-math': g.math }, g.math));
    else if (g.b1 || g.b2) out.push(h('strong', null, inline(g.b1 || g.b2, ctx)));
    else if (g.i1 || g.i2) out.push(h('em', null, inline(g.i1 || g.i2, ctx)));
    else if (g.gone) out.push(h('s', null, inline(g.gone, ctx)));
    else if (g.mark) out.push(h('mark', null, inline(g.mark, ctx)));
    else if (g.url) out.push(ctx.address(g.url, [g.url.replace(/^https?:\/\/(www\.)?/, '')]));
    else if (g.tag) out.push(ctx.tag(g.tag));
    else if (g.br || g.brk) out.push(h('br'));
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** The words of a line as they are said: without its footnotes, and a space where it breaks. */
function plain(line) {
  const words = line.cloneNode(true);
  for (const x of words.querySelectorAll('.md-fn-ref, .md-fn-inline-wrap')) x.remove();
  for (const x of words.querySelectorAll('br')) x.replaceWith(' ');
  return words.textContent.replace(/\s+/g, ' ').trim();
}
/* A list. What stands in an item is drawn as it would be on the page: words, code, a table, a quotation, a list. */
function list(src, ctx, base) {
  const root = { depth: -1, parts: [] };
  let stack = [root],
    at = 0,
    code = null, // the fence that is open, and how far it is set in
    gap = false; // the line before is empty
  /** A line of an item, and where its words stand in the source. */
  const say = (item, text, from) => {
    if (!item.parts.at(-1)?.lines) item.parts.push({ lines: [] });
    item.parts.at(-1).lines.push({ text, from });
  };
  const rows = src.split('\n').map(x => x.replace(/\r$/, ''));
  const opens = (i, text, deep) => {
    const m = FENCE.exec(text);
    if (m && rows.slice(i + 1).some(x => shuts(x, m[1]))) code = { fence: m[1], deep };
  };
  src.split('\n').forEach((whole, i) => {
    const line = rows[i],
      from = base + at,
      last = stack.at(-1),
      m = !code && ITEM.exec(line);
    at += whole.length + 1;
    if (m) {
      const depth = m[1].replaceAll('\t', '    ').length;
      while (stack.length > 1 && stack.at(-1).depth >= depth) stack.pop();
      let text = line.slice(m[0].length),
        box = null;
      const t = TASK_MARK.exec(text);
      if (t) {
        box = { on: /[xX]/.test(t[1]), mark: t[1], at: from + m[0].length + 1 };
        text = text.slice(t[0].length);
      }
      const over = stack.at(-1),
        item = { depth, sign: /\d/.test(m[2]) ? m[2].at(-1) : '', n: parseInt(m[2], 10), box, parts: [] };
      say(item, text, from + line.length - text.length);
      if (!over.parts.at(-1)?.items) over.parts.push({ items: [] });
      over.parts.at(-1).items.push(item);
      stack.push(item);
      gap = false;
      return opens(i, text, m[0].length);
    }
    if (last === root) return;
    if (code) {
      const text = line.slice(Math.min(code.deep, /^\s*/.exec(line)[0].length));
      if (shuts(line, code.fence)) code = null;
      return say(last, text, from + line.length - text.length);
    }
    const text = line.trimStart(),
      deep = line.length - text.length;
    if (gap && text) {
      // After an empty line it belongs to the item it is set in under.
      const far = line.slice(0, deep).replaceAll('\t', '    ').length,
        k = stack.findLastIndex(x => x !== root && x.depth < far);
      if (k > 0) stack = stack.slice(0, k + 1);
    }
    gap = !text;
    say(stack.at(-1), text, from + deep);
    opens(i, text, deep);
  });
  // Bullets after numbers are a list of their own, and so are numbers with another sign after them.
  const draw = items => {
    const parts = [];
    for (const k of items) (parts.length && parts.at(-1)[0].sign === k.sign ? parts.at(-1) : (parts.push([]), parts.at(-1))).push(k);
    return parts.length > 1 ? h('div', null, parts.map(one)) : one(parts[0]);
  };
  const one = items => h(items[0].sign ? 'ol' : 'ul', { start: items[0].sign && items[0].n !== 1 ? items[0].n : null }, items.map(item));
  const item = k => {
    const parts = k.parts.flatMap((p, i) => (p.items ? draw(p.items) : said(p.lines, !i))),
      is = k.box && (TASK_LABELS[k.box.mark] || 'Task ' + k.box.mark), // done or not is heard from the box itself
      task = k.box && parts[0] ? plain(parts[0]) : '';
    return h(
      'li',
      {
        class: k.box ? 'md-task' + (k.box.on ? ' done' : '') + (k.box.mark === '-' ? ' cancelled' : '') : null,
        'data-task': k.box ? k.box.mark : null,
      },
      k.box
        ? h('button', {
            type: 'button',
            class: 'md-box',
            role: 'checkbox',
            'aria-checked': String(k.box.on),
            'aria-label': !task ? is : /[ xX]/.test(k.box.mark) ? task : `${task}, ${is}`,
            'data-task': k.box.mark,
            onclick: e => {
              e.stopPropagation();
              ctx.tick(k.box.at, !k.box.on);
            },
          })
        : null,
      parts,
    );
  };
  /** The lines of an item: its first words stand beside its sign, whatever follows stands under them. */
  const said = (lines, first) => {
    const body = lines.map(l => l.text).join('\n'),
      blocks = blocksOf(first && ITEM.test(lines[0].text) ? 'x'.repeat(lines[0].text.length) + body.slice(lines[0].text.length) : body, true),
      starts = [];
    let to = 0;
    for (const l of lines) {
      starts.push([to, l.from]);
      to += l.text.length + 1;
    }
    const tick = (at, on) => {
      const [a, z] = starts.findLast(([a]) => a <= at);
      ctx.tick(z + at - a, on);
    };
    const beside = first && (!blocks[0] || (blocks[0].kind === 'text' && blocks[0].start === 0)) ? body.slice(0, blocks.shift()?.end || 0) : null;
    return [beside === null ? null : h('span', runs(beside), inline(beside, ctx, true)), ...inside(blocks, body, { ...ctx, tick })];
  };
  return root.parts.length ? draw(root.parts.flatMap(p => p.items || [])) : h('p', null, src);
}
function table(src, ctx) {
  // A line of a cell's own ends it, also between two backticks. Only a row that would have too many cells then is read
  // with the lines inside its code as part of the code.
  const cells = l => {
    const plain = split(l, false);
    return plain.length > cols ? split(l, true) : plain;
  };
  const split = (l, code) => {
    const trimmed = l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
    const out = [];
    let cur = '',
      inCode = false;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch === '\\' && trimmed[i + 1] === '|') {
        cur += '|';
        i++;
        continue;
      }
      if (code && ch === '`') {
        if (inCode || trimmed.indexOf('`', i + 1) >= 0) inCode = !inCode;
        cur += ch;
        continue;
      }
      if (ch === '|' && !inCode) {
        out.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const [top, rule, ...rows] = src.split('\n');
  let cols = split(rule, false).length;
  const headCells = cells(top);
  const bodyRows = rows.map(cells);
  const align = cells(rule).map(c => (/^:.*:$/.test(c) ? 'center' : /:$/.test(c) ? 'right' : null));
  cols = Math.max(headCells.length, ...bodyRows.map(r => r.length));
  const row = (tag, pre) => l => {
    const list = pre || l;
    const padded = Array.from({ length: cols }, (_, i) => (i < list.length ? list[i] : ''));
    return h(
      'tr',
      null,
      padded.map((c, i) => h(tag, { style: align[i] ? { textAlign: align[i] } : null }, h('span', runs(c), inline(c, ctx)))),
    );
  };
  return h('div', { class: 'md-table' }, h('table', null, h('thead', null, row('th', headCells)(top)), h('tbody', null, bodyRows.map(r => row('td', r)(r)))));
}

function unquoteYaml(raw) {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

const splitYamlInlineList = raw => itemsOf(raw.slice(1, -1)).map(unquoteYaml).filter(Boolean);

function propTypeOf(key, item) {
  if (/^tags?$/i.test(key)) return 'tags';
  if (/^alias(es)?$/i.test(key)) return 'aliases';
  if (item.nested.length) return 'object';
  if (item.list.length) return 'list';
  const v = item.value;
  if (/^(true|false)$/i.test(v)) return 'boolean';
  if (/^-?\d+(?:\.\d+)?$/.test(v)) return 'number';
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/.test(v)) return 'date';
  if (/\[\[[^\]\n]+\]\]/.test(v)) return 'link';
  return 'text';
}

/** Front matter as structured properties: tags, scalars, dates, booleans, lists, links, and nested mappings. */
function front(src, ctx) {
  const lines = wholeLists(src.split('\n').slice(1, -1).map(l => l.replace(/\r$/, '')));
  const props = [];
  let cur = null;
  let blockMode = null;
  let hangs = null; // how far in an item stands that has a list of its own

  for (const line of lines) {
    if (blockMode && cur) {
      if (!line.trim()) {
        cur.blockLines.push('');
        continue;
      }
      if (/^[ \t]+/.test(line)) {
        cur.blockLines.push(line.replace(/^[ \t]{1,4}/, ''));
        continue;
      }
      cur.value = (blockMode === '>' ? cur.blockLines.join(' ') : cur.blockLines.join('\n')).trim();
      blockMode = null;
    }
    if (!line.trim() || /^\s*#/.test(line)) continue;

    // Sequence items (`- val`, indented or zero-indented under the current key) MUST be tested
    // before top-level keys so unindented `- garden` and `- name: Ada` attach to `cur`.
    const seq = cur ? /^([ \t]*)-[ \t]+(.*)$/.exec(line) : null;
    if (seq) {
      const val = unquoteYaml(seq[2]),
        deep = seq[1].length,
        under = cur.nested.at(-1), // a list inside a property inside this one
        list = under && !under.value ? under.list : cur.list;
      if (hangs !== null && deep > hangs) list.push(list.pop().replace(/:\s*$|$/, m => (m ? ': ' : ', ')) + val);
      else {
        if (val) list.push(val);
        hangs = val && /:$/.test(seq[2].trim()) ? deep : null;
      }
      continue;
    }

    // Top-level key (no leading indentation)
    const top = /^([^\s:#][^:]*?):[ \t]*(.*)$/.exec(line);
    if (top) {
      hangs = null;
      const key = unquoteYaml(top[1]);
      const rest = top[2].trim();
      cur = { key, value: '', list: [], nested: [], blockLines: [] };
      props.push(cur);
      if (/^[|>][+-]?\d*$/.test(rest)) {
        blockMode = rest[0];
      } else if (rest.startsWith('[') && rest.endsWith(']')) {
        cur.list = splitYamlInlineList(rest);
      } else if (rest) {
        cur.value = unquoteYaml(rest);
      }
      continue;
    }

    if (!cur) continue;
    const sub = /^([ \t]+)([^\s:#][^:]*?):[ \t]*(.*)$/.exec(line);
    if (sub) {
      const [, { length: deep }, key, rest] = sub,
        under = cur.nested.at(-1),
        more = `, ${unquoteYaml(key)}: ${unquoteYaml(rest)}`;
      if (cur.list.length > 0) {
        // Continuation property of the last object inside a list (e.g. `- name: Ada\n  role: lead`)
        cur.list[cur.list.length - 1] += more;
      } else if (under?.list.length && deep > under.deep) {
        under.list[under.list.length - 1] += more;
      } else {
        const inline = /^\[(?!\[).*\]$/.test(rest.trim());
        hangs = null;
        cur.nested.push({ key: unquoteYaml(key), deep, value: inline ? '' : unquoteYaml(rest), list: inline ? splitYamlInlineList(rest.trim()) : [] });
      }
    }
  }
  if (blockMode && cur) {
    cur.value = (blockMode === '>' ? cur.blockLines.join(' ') : cur.blockLines.join('\n')).trim();
  }

  const headingNorm = ctx.quietFront
    ? String(typeof ctx.heading === 'function' ? ctx.heading() : ctx.heading || '').trim().normalize('NFC').toLowerCase()
    : '';
  const bodyTags = ctx.quietFront && ctx.bodyTags instanceof Set ? ctx.bodyTags : null;
  const fileDates = ctx.quietFront && ctx.fileDates ? (typeof ctx.fileDates === 'function' ? ctx.fileDates() : ctx.fileDates) : null;
  const PLAIN_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:Z|[+-]\d{2}:?\d{2})?)?$/;
  const ymdLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const sameFileDate = (val, ms) => {
    if (!Number.isFinite(ms) || ms <= 0) return false;
    const s = String(val || '').trim();
    const m = PLAIN_DATE_RE.exec(s);
    if (!m) return false;
    const y = +m[1], mo = +m[2], da = +m[3];
    const check = new Date(Date.UTC(y, mo - 1, da));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== da) return false;
    const fd = new Date(ms);
    const localDay = ymdLocal(fd), utcDay = fd.toISOString().slice(0, 10);
    if (!m[4]) return `${m[1]}-${m[2]}-${m[3]}` === localDay || `${m[1]}-${m[2]}-${m[3]}` === utcDay;
    const parsed = Date.parse(s.replace(' ', 'T'));
    if (!Number.isFinite(parsed)) return false;
    const pd = new Date(parsed);
    return ymdLocal(pd) === localDay || pd.toISOString().slice(0, 10) === utcDay;
  };
  const isQuiet = (item, type, tagList) => {
    if (!ctx.quietFront) return false;
    const k = item.key.trim().toLowerCase();
    if (k === 'title' && !item.nested.length && !item.list.length && headingNorm) {
      return item.value.trim().normalize('NFC').toLowerCase() === headingNorm;
    }
    if ((k === 'updated' || k === 'created') && !item.nested.length && !item.list.length && fileDates) {
      const mtimeMs = Number(fileDates.updated);
      const bornMs = Number(fileDates.created);
      const targetMs = k === 'updated'
        ? mtimeMs
        : (Number.isFinite(bornMs) && bornMs > 0 && (!Number.isFinite(mtimeMs) || mtimeMs <= 0 || bornMs <= mtimeMs + 60_000) ? bornMs : mtimeMs);
      return sameFileDate(item.value, targetMs);
    }
    if (type === 'tags' && tagList?.length && bodyTags?.size) {
      return tagList.every(t => bodyTags.has(t.replace(/^#/, '').toLowerCase()));
    }
    return false;
  };
  let hiddenProps = 0;

  // One without a value yet waits for it on a page that you can write on.
  const blank = item => (ctx.blanks ? h('span', { class: 'md-prop', 'data-prop-key': item.key }, h('i', { class: 'md-prop-key' }, item.key)) : null);
  const rows = props
    .map(item => {
      const type = propTypeOf(item.key, item);
      if (type === 'tags') {
        const tagList = item.list.length
          ? item.list
          : item.value
            ? item.value.split(/[,\s]+/).filter(Boolean)
            : [];
        if (isQuiet(item, type, tagList)) { hiddenProps++; return null; }
        if (!tagList.length) return blank(item);
        return h(
          'span',
          { class: 'md-prop', 'data-prop-key': item.key, 'data-prop-type': 'tags' },
          h('i', { class: 'md-prop-key' }, item.key),
          h(
            'span',
            { class: 'md-prop-val' },
            tagList.flatMap((t, idx) => [idx > 0 ? ' ' : null, ctx.tag(t.replace(/^#/, ''))]),
          ),
        );
      }
      if (isQuiet(item, type)) { hiddenProps++; return null; }
      if (item.nested.length) {
        return h(
          'span',
          { class: 'md-prop', 'data-prop-key': item.key, 'data-prop-type': 'object' },
          h('i', { class: 'md-prop-key' }, item.key),
          h(
            'span',
            { class: 'md-prop-val' },
            item.nested.flatMap((n, idx) => [
              idx > 0 ? ', ' : null,
              h('span', { class: 'md-prop-sub' }, h('i', null, n.key), ': ', inline(n.list.join(', ') || n.value, ctx)),
            ]),
          ),
        );
      }
      const text = item.list.length ? item.list.join(', ') : item.value;
      if (!text) return blank(item);
      return h(
        'span',
        { class: 'md-prop', 'data-prop-key': item.key, 'data-prop-type': type },
        h('i', { class: 'md-prop-key' }, item.key),
        h('span', { class: 'md-prop-val', ...runs(text) }, inline(text, ctx)),
      );
    })
    .filter(Boolean);

  return h('div', { class: 'md-front md-props', hidden: rows.length === 0 ? true : null, 'data-hidden-props': hiddenProps ? String(hiddenProps) : null }, rows);
}

/** Draws one block, running the way of its first letter. What has none runs as what is before or around it. */
export function draw(b, src, ctx) {
  if (!ctx.links) ctx = { ...ctx, links: linksByName(src) };
  const el = drawn(b, src, ctx),
    way = NOT_WORDS.has(b.kind) ? 'ltr' : directionOf(src.slice(b.start, b.end));
  el.runs = b.kind === 'rule' || b.kind === 'front' ? null : way;
  if (el.runs) el.dir = el.runs;
  if (b.kind === 'text') el.classList.toggle('both', bothWays(src.slice(b.start, b.end)));
  if (!NOT_WORDS.has(b.kind)) speak(el, languageOf(src.slice(b.start, b.end)));
  // Latin letters inside a list or a quotation of another language are not of that language.
  if (el.lang) for (const x of el.querySelectorAll('*')) if (x.runs && !x.lang) x.lang = '';
  return el;
}
const NOT_WORDS = new Set(['code', 'math', 'indented']);
const inside = (blocks, src, ctx) => {
  const els = blocks.map(k => draw(k, src, ctx));
  direct(els);
  return els;
};

/** The name of something that folds, to press. */
function folder(el, name) {
  const toggle = h(
    'button',
    {
      type: 'button',
      class: 'md-call-toggle',
      'aria-expanded': String(!el.classList.contains('is-folded')),
      onclick: e => {
        e.stopPropagation();
        const folded = el.classList.toggle('is-folded');
        toggle.setAttribute('aria-expanded', String(!folded));
      },
    },
    h('span', { class: 'md-call-name' }, name),
    h('span', { class: 'md-call-chev', 'aria-hidden': 'true' }),
  );
  return h('div', { class: 'md-call-head' }, toggle);
}

/** <details> with a <summary>: it folds, and holds what a page holds. */
function details(src, ctx, base) {
  const [, open, more, within] = /^(\s*<details([^<>]*)>)([\s\S]*)<\/details\s*>\s*$/i.exec(src),
    name = /^\s*<summary[^<>]*>([\s\S]*?)<\/summary\s*>/i.exec(within),
    from = name ? name[0].length : 0,
    body = within.slice(from),
    shown = /\sopen\b/i.test(more),
    el = h('div', { class: 'md-details' + (shown ? '' : ' is-folded'), 'data-fold': shown ? '+' : '-' });
  el.append(
    folder(el, name ? inline(name[1].trim(), ctx) : 'Details'),
    h('div', { class: 'md-call-body' }, inside(blocksOf(body, true), body, { ...ctx, tick: (at, on) => ctx.tick(base + open.length + from + at, on) })),
  );
  return el;
}

function drawn(b, src, ctx) {
  const text = src.slice(b.start, b.end).replaceAll('\r', '');
  switch (b.kind) {
    case 'front':
      return front(text, ctx);
    case 'head': {
      const { level, words } = headOf(b, src);
      return h('h' + Math.min(6, level + 1), { class: 'md-h', id: 'h-' + words.toLowerCase() }, inline(words, ctx));
    }
    case 'code': {
      const lines = text.split('\n'),
        fenceMatch = FENCE.exec(lines[0]),
        closed = lines.length > 1 && shuts(lines.at(-1), fenceMatch[1]),
        lang = fenceMatch ? lines[0].slice(fenceMatch[0].length).trim().split(/\s+/)[0].toLowerCase() : '';
      const words = lines.slice(1, closed ? -1 : undefined).join('\n');
      if (['base', 'dataview', 'tasks'].includes(lang) && ctx.base) return ctx.base(words, lang);
      return h('pre', { 'data-lang': lang || null }, h('code', null, words));
    }
    case 'indented':
      return h('pre', null, h('code', null, text.replace(/^(?: {1,4}|\t)/gm, '')));
    case 'details':
      return details(src.slice(b.start, b.end), ctx, b.start);
    case 'math': {
      const expr = text.replace(/^\s*\$\$|\$\$\s*$/g, '').trim();
      return h('pre', { class: 'md-math md-math-block', 'data-math': expr }, expr);
    }
    case 'comment':
      return h('p', { class: 'md-aside md-obs-comment', hidden: true });
    case 'rule':
      return h('hr');
    case 'table':
      return table(text, ctx);
    case 'list':
      return list(src.slice(b.start, b.end), ctx, b.start);
    case 'footnote': {
      const rawBlock = src.slice(b.start, b.end);
      const rawLines = rawBlock.split('\n');
      const firstPlain = rawLines[0].replace(/\r$/, '');
      const m = NOTE_DEF.exec(firstPlain);
      const id = m[1];
      const slug = footSlug(id);
      const starts = []; // map offsets in bodySrc back to offsets in src so task ticking hits the exact character
      let from = b.start,
        to = 0;
      const bodyLines = rawLines.map((rawLine, idx) => {
        const plain = rawLine.replace(/\r$/, '');
        const stripped = idx === 0 ? plain.slice(m[0].length) : plain.replace(/^(?: {1,4}|\t)/, '');
        const prefixLen = plain.length - stripped.length;
        starts.push([to, from + prefixLen]);
        to += stripped.length + 1;
        from += rawLine.length + 1;
        return stripped;
      });
      const bodySrc = bodyLines.join('\n');
      const tick = (at, on) => {
        const hit = starts.findLast(([a]) => a <= at);
        if (hit) ctx.tick(hit[1] + at - hit[0], on);
      };
      const bodyBlocks = blocksOf(bodySrc, true);
      const back = h(
        'a',
        {
          class: 'md-fn-back',
          href: '#fnref-' + slug,
          'aria-label': 'Back to footnote ' + id,
          onclick: e => {
            e.preventDefault();
            e.stopPropagation();
            const root = e.currentTarget.closest('.sheet') || document;
            const ref = [...root.querySelectorAll('.md-fn-ref')].find(x => x.dataset.footnoteId === id);
            if (ref) {
              ref.scrollIntoView({ block: 'nearest', behavior: jumpBehavior() });
              ref.focus?.({ preventScroll: true });
            }
          },
        },
        '↩',
      );
      if (bodyBlocks.length <= 1 && (!bodyBlocks[0] || bodyBlocks[0].kind === 'text')) {
        return h(
          'div',
          { class: 'md-foot', id: 'fn-' + slug, 'data-footnote-id': id, tabindex: '-1' },
          h('sup', { class: 'md-foot-id' }, id),
          h('div', { class: 'md-foot-body' }, inline(bodySrc, ctx, true), ' ', back),
        );
      }
      const rendered = inside(bodyBlocks, bodySrc, { ...ctx, tick });
      const last = rendered.at(-1);
      if (last && last.tagName === 'P') last.append(' ', back);
      else rendered.push(back);
      return h(
        'div',
        { class: 'md-foot', id: 'fn-' + slug, 'data-footnote-id': id, tabindex: '-1' },
        h('sup', { class: 'md-foot-id' }, id),
        h('div', { class: 'md-foot-body' }, rendered),
      );
    }
    case 'quote': {
      const starts = [], // where each line begins, here and in the source
        inner = src
          .slice(b.start, b.end)
          .split('\n')
          .map(l => l.replace(/\r$/, ''))
          .map(l => l.replace(/^ {0,3}> ?/, ''))
          .join('\n'),
        call = CALL.exec(inner),
        body = call ? inner.slice(call[0].length) : inner;
      let from = b.start,
        to = 0;
      for (const l of src.slice(b.start, b.end).split('\n')) {
        const words = l.replace(/\r$/, '').replace(/^ {0,3}> ?/, '');
        starts.push([to, from + l.replace(/\r$/, '').length - words.length]);
        to += words.length + 1;
        from += l.length + 1;
      }
      const tick = (at, on) => {
        const here = at + (call ? call[0].length : 0),
          [a, z] = starts.findLast(([a]) => a <= here);
        ctx.tick(z + here - a, on);
      };
      const kids = inside(blocksOf(body, true), body, { ...ctx, tick });
      if (!call) {
        return h('blockquote', null, kids);
      }
      const rawKind = call[1].toLowerCase();
      const kind = CALLOUT_ALIASES[rawKind] || rawKind;
      const tone = CALLOUT_TONES[kind] || 'note';
      const fold = call[2] || '';
      const labelNodes = call[3] ? inline(call[3], ctx) : [call[1][0].toUpperCase() + call[1].slice(1)];
      const bodyEl = kids.length ? h('div', { class: 'md-call-body' }, kids) : null;
      const quoteEl = h('blockquote', {
        class: 'md-call' + (fold === '-' ? ' is-folded' : ''),
        'data-callout': kind,
        'data-callout-raw': rawKind,
        'data-tone': tone,
        'data-fold': fold || null,
      });
      if (fold) {
        quoteEl.append(folder(quoteEl, labelNodes));
      } else {
        quoteEl.append(h('p', { class: 'md-call-name' }, labelNodes));
      }
      if (bodyEl) quoteEl.append(bodyEl);
      return quoteEl;
    }
    default: {
      if (/^\s*\^[A-Za-z0-9_-]+\s*$/.test(text)) return h('p', { class: 'md-id', hidden: true }); // the name of the block above it, for links
      const hadComment = text.includes('%%') || text.includes('<!--');
      if (hadComment && !stripClosedComments(text).trim()) return h('p', { class: 'md-aside md-obs-comment', hidden: true });
      const parts = inline(text, ctx, true);
      return h('p', { class: text.split('\n').every(l => LINK_DEF.test(l)) ? 'md-aside' : null }, hadComment ? trimCommentBreaks(parts) : parts);
    }
  }
}

/** Where in a block's source the nth drawn character is: marks that are not drawn are stepped over. */
export function sourceOffset(source, drawn) {
  let j = 0;
  for (const c of drawn) {
    const k = source.indexOf(c, j);
    if (k < 0 || k - j > 400) continue;
    j = k + 1;
  }
  return j;
}

const FENCED = /^[ \t>]*(`{3,}|~{3,})[\s\S]*?(?:\n[ \t>]*\1[^\n]*|(?![\s\S]))/gm;
/** Where a piece of a block ends that is drawn by itself: an item of a list, a paragraph, a heading, the name of a callout, a cell. */
function apart(s) {
  const cuts = [0, s.length];
  for (const m of s.matchAll(/^[ \t>]*(?:$|(?:[-*+]|\d{1,9}[.)])(?=[ \t])|(?:#{1,6}[ \t]|\[!).*$)/gm)) cuts.push(m.index, .../[-*+.)]$/.test(m[0]) && !/[#[]/.test(m[0]) ? [] : [m.index + m[0].length]);
  for (const m of s.matchAll(/^[ \t>]*\|.*$/gm)) for (const x of m[0].matchAll(/\||$/g)) cuts.push(m.index + x.index);
  return cuts;
}
/** Where the words in a sign begin in it, for those that hold words with signs of their own. */
const inner = g => (g.b1 || g.b2 || g.gone || g.mark || g.ifoot ? 2 : g.i1 || g.i2 || g.text || g.named ? 1 : 0);
/** The signs round these words, or round more than these, that the page draws bold for (n: 2) or in italics (1): [where the first ones begin, where the last ones do]. */
export function starred(s, from, to, n) {
  s = s.replace(FENCED, code => 'x'.repeat(code.length));
  const cuts = apart(s);
  if (cuts.some(c => c > from && c < to)) return null;
  const look = (a, z) => {
    for (const m of s.slice(a, z).matchAll(INLINE)) {
      const g = m.groups, first = a + m.index, words = first + (g.html ? 2 + g.html.length + g.attrs.length : inner(g)), last = words + (g.b1 || g.b2 || g.i1 || g.i2 || g.gone || g.mark || g.ifoot || g.text || g.named || g.within || '').length;
      if (first + m[0].length <= from) continue;
      if (words === first || from < words || to > last) return null;
      return (n === 2 ? g.b1 || g.b2 : g.i1 || g.i2) ? [first, last] : look(words, last);
    }
    return null;
  };
  return look(Math.max(...cuts.filter(c => c <= from)), Math.min(...cuts.filter(c => c >= to)));
}
// Ctrl B and Ctrl I as you type: once for bold, your words, once more and you go on plain. The Studio and the notes ask here.
// n: how many stars, 1 or 2. before, after: the line on both sides of the caret.
// -> what goes in for so many letters back and ahead, and how far the caret moves; or null: there is nothing to end here.
export function ended(before, after, n) {
  if (!/^\*+\s*$/.test(after)) before = before.replace(/^[ \t>]*\*(?=[ \t])/, sign => ' '.repeat(sign.length)); // the sign of an item
  const close = /^\*+/.exec(after)?.[0].length || 0, open = []; // what is open at the caret: { n: its stars, to: where its words begin }
  let shut = []; // what ended just before the caret, the innermost first
  for (const m of before.matchAll(/(?<!\\)\*+/g)) {
    const to = m.index + m[0].length, last = to === before.length, next = last ? after[0] : before[to];
    let k = m[0].length;
    if (m.index && !/\s/.test(before[m.index - 1])) {
      const done = [];
      for (let t; k && (t = open.at(-1)) && (t.n <= k || t.n === 3);) {
        const by = Math.min(k, t.n); // bold and italic at once can end one after the other
        done.push(by), (k -= by);
        if (by === t.n) open.pop(); else t.n -= by;
      }
      if (last && !k) shut = done;
    }
    // Begun and only a space written since: open too, when its other signs stand behind the caret.
    if (k && next && (!/\s/.test(next) || (close >= k && !before.slice(to).trim()))) open.push({ n: k, to });
  }
  const fits = k => k === n || k === 3, top = open.at(-1), sum = l => l.reduce((a, k) => a + k, 0), air = s => /\s*$/.exec(s)[0]; // the space after the last word is plain
  if (top && fits(top.n) && close >= n && (n === 2 || close !== 2)) {
    const words = before.slice(top.to), rest = air(words);
    if (!words) return { back: n, ahead: n, insert: '', caret: -n }; // nothing written: they go again
    if (rest.length === words.length) return { back: n + rest.length, ahead: n, insert: rest, caret: -n };
    return { back: rest.length, ahead: n, insert: '*'.repeat(n) + rest, caret: n };
  }
  // The other one was begun inside it and is still open: both end.
  const j = open.slice(0, -1).findLastIndex(x => x.n === n), all = j < 0 ? 0 : sum(open.slice(j).map(x => x.n));
  if (all && close >= all) {
    const cut = top.to === before.length ? top.n : 0, rest = air(before.slice(0, before.length - cut));
    return { back: cut + rest.length, ahead: all, insert: '*'.repeat(all - cut) + rest, caret: all - 2 * cut };
  }
  // Straight after bold words, once more: you go on with them.
  const i = shut.findIndex(fits);
  return i >= 0 && !/^[\p{L}\p{N}]/u.test(after) && (!close || open.length) ? { back: 0, ahead: 0, insert: '', caret: -Math.min(n, shut[i]) - sum(shut.slice(i + 1)) } : null;
}

// ---------- stretches of source drawn as running words (used by formatting in Notes) ----------
function scanCommentsAndCode(s) {
  const comments = [], codes = [];
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      i += 2;
    } else if (c === '`') {
      let k = 1;
      while (s[i + k] === '`') k++;
      const end = s.indexOf('`'.repeat(k), i + k);
      if (end >= 0) {
        codes.push({ a: i, b: end + k });
        i = end + k;
      } else {
        i += k;
      }
    } else if (c === '%' && s[i + 1] === '%') {
      const end = s.indexOf('%%', i + 2);
      if (end >= 0) {
        comments.push({ a: i, b: end + 2, multi: s.slice(i, end + 2).includes('\n'), unclosed: false });
        i = end + 2;
      } else {
        comments.push({ a: i, b: s.length, multi: true, unclosed: true });
        break;
      }
    } else if (c === '<' && s.startsWith('<!--', i)) {
      const end = s.indexOf('-->', i + 4);
      if (end >= 0) {
        comments.push({ a: i, b: end + 3, multi: s.slice(i, end + 3).includes('\n'), unclosed: false });
        i = end + 3;
      } else {
        comments.push({ a: i, b: s.length, multi: true, unclosed: true });
        break;
      }
    } else {
      i++;
    }
  }
  return { comments, codes };
}

function insideAny(spans, pos) {
  return spans.some(x => pos >= x.a && pos < x.b);
}

function emitProseLines(text, mapAt, kind, out, { fragment = false, singleLine = false } = {}) {
  if (!text.length) {
    out.push({ from: mapAt(0), to: mapAt(0), kind, fragment: true });
    return;
  }
  if (/^\s*\^[A-Za-z0-9_-]+\s*$/.test(text)) return;
  if (!singleLine && text.split('\n').every(l => LINK_DEF.test(l.replace(/\r$/, '')))) return;
  const { comments, codes } = scanCommentsAndCode(text);
  const excluded = comments.filter(c => {
    if (c.multi || c.unclosed) return true;
    const inner = text.slice(c.a + (text[c.a] === '%' ? 2 : 4), c.b - (text[c.a] === '%' ? 2 : 3));
    return /[*=_<]/.test(inner);
  });
  for (let lineLo = 0; lineLo <= text.length; ) {
    const nl = text.indexOf('\n', lineLo);
    const rawHi = nl < 0 ? text.length : nl;
    const lineHi = rawHi > lineLo && text[rawHi - 1] === '\r' ? rawHi - 1 : rawHi;
    const lineText = text.slice(lineLo, lineHi);
    const skipLine = !singleLine && (LINK_DEF.test(lineText) || /^\s*\^[A-Za-z0-9_-]+\s*$/.test(lineText));
    if (!skipLine) {
      let effHi = lineHi;
      const idM = /[ \t]\^[A-Za-z0-9_-]+[ \t]*$/.exec(lineText);
      if (idM && !insideAny(codes, lineLo + idM.index) && !insideAny(comments, lineLo + idM.index)) {
        effHi = lineLo + idM.index;
      }
      // Subtract excluded comment spans from [lineLo, effHi).
      const subs = [];
      let cur = lineLo;
      for (const c of excluded) {
        if (c.b <= cur) continue;
        if (c.a >= effHi) break;
        if (c.a > cur) subs.push([cur, Math.min(c.a, effHi)]);
        cur = Math.max(cur, c.b);
      }
      if (cur < effHi) subs.push([cur, effHi]);
      else if (!lineText.length && !excluded.some(c => lineLo >= c.a && lineLo < c.b)) subs.push([lineLo, lineLo]);
      for (const [a, b] of subs) {
        if (a === b) {
          out.push({ from: mapAt(a), to: mapAt(a), kind, fragment: true });
          continue;
        }
        if (!stripClosedComments(text.slice(a, b)).trim()) continue;
        out.push({
          from: mapAt(a),
          to: mapAt(b - 1) + 1,
          kind,
          fragment: fragment || a > lineLo || b < lineHi,
        });
      }
    }
    if (nl < 0) break;
    lineLo = nl + 1;
  }
}

function walkListRuns(src, base, mapAt, out) {
  const root = { depth: -1, parts: [] };
  let stack = [root], at = 0, code = null, gap = false;
  const say = (item, text, from) => {
    if (!item.parts.at(-1)?.lines) item.parts.push({ lines: [] });
    item.parts.at(-1).lines.push({ text, from });
  };
  const rawLines = src.split('\n');
  const rows = rawLines.map(x => x.replace(/\r$/, ''));
  const opens = (i, text, deep) => {
    const m = FENCE.exec(text);
    if (m && rows.slice(i + 1).some(x => shuts(x, m[1]))) code = { fence: m[1], deep };
  };
  rawLines.forEach((whole, i) => {
    const line = rows[i], from = base + at, last = stack.at(-1), m = !code && ITEM.exec(line);
    at += whole.length + 1;
    if (m) {
      const depth = m[1].replaceAll('\t', '    ').length;
      while (stack.length > 1 && stack.at(-1).depth >= depth) stack.pop();
      let text = line.slice(m[0].length);
      const t = TASK_MARK.exec(text);
      if (t) text = text.slice(t[0].length);
      const over = stack.at(-1), item = { depth, parts: [] };
      say(item, text, from + line.length - text.length);
      if (!over.parts.at(-1)?.items) over.parts.push({ items: [] });
      over.parts.at(-1).items.push(item);
      stack.push(item);
      gap = false;
      return opens(i, text, m[0].length);
    }
    if (last === root) return;
    if (code) {
      const text = line.slice(Math.min(code.deep, /^\s*/.exec(line)[0].length));
      if (shuts(line, code.fence)) code = null;
      return say(last, text, from + line.length - text.length);
    }
    const text = line.trimStart(), deep = line.length - text.length;
    if (gap && text) {
      const far = line.slice(0, deep).replaceAll('\t', '    ').length;
      const k = stack.findLastIndex(x => x !== root && x.depth < far);
      if (k > 0) stack = stack.slice(0, k + 1);
    }
    gap = !text;
    say(stack.at(-1), text, from + deep);
    opens(i, text, deep);
  });
  const visitLines = (lines, first) => {
    if (lines.length === 1 && !lines[0].text.length) {
      out.push({ from: mapAt(lines[0].from), to: mapAt(lines[0].from), kind: 'p', fragment: true });
      return;
    }
    const body = lines.map(l => l.text).join('\n');
    const starts = [];
    let to = 0;
    for (const l of lines) {
      starts.push([to, l.from]);
      to += l.text.length + 1;
    }
    const mapItem = off => {
      const hit = starts.findLast(([a]) => a <= off);
      return mapAt(hit[1] + (off - hit[0]));
    };
    const parseSrc = first && ITEM.test(lines[0].text) ? 'x'.repeat(lines[0].text.length) + body.slice(lines[0].text.length) : body;
    walkBlocks(body, blocksOf(parseSrc, true), mapItem, out);
  };
  const visitItems = items => {
    for (const it of items) {
      it.parts.forEach((p, idx) => {
        if (p.items) visitItems(p.items);
        else visitLines(p.lines, idx === 0);
      });
    }
  };
  visitItems(root.parts.flatMap(p => p.items || []));
}

function walkTableRuns(src, base, mapAt, out) {
  const rawLines = src.split('\n');
  let off = base;
  rawLines.forEach((whole, idx) => {
    const line = whole.replace(/\r$/, '');
    const lineStart = off;
    off += whole.length + 1;
    if (idx === 1) return; // table alignment divider
    const pipes = [];
    let inCode = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '\\' && line[i + 1] === '|') { i++; continue; }
      if (ch === '`') {
        if (inCode || line.indexOf('`', i + 1) >= 0) inCode = !inCode;
        continue;
      }
      if (ch === '|' && !inCode) pipes.push(i);
    }
    const cuts = [0, ...pipes, line.length];
    for (let k = 0; k < cuts.length - 1; k++) {
      const a = k === 0 ? cuts[k] : cuts[k] + 1;
      const b = cuts[k + 1];
      if (b <= a) continue;
      if ((k === 0 || k === cuts.length - 2) && !line.slice(a, b).trim()) continue;
      emitProseLines(line.slice(a, b), i => mapAt(lineStart + a + i), 'p', out, { fragment: true, singleLine: true });
    }
  });
}

function walkBlocks(src, blocks, mapAt, out, { quote = false } = {}) {
  for (const b of blocks) {
    if (b.kind === 'front' || b.kind === 'code' || b.kind === 'indented' || b.kind === 'math' || b.kind === 'comment' || b.kind === 'rule') continue;
    if (b.kind === 'head') {
      const raw = src.slice(b.start, b.end);
      const m = headOf({ start: 0, end: raw.length }, raw);
      emitProseLines(m.words, i => mapAt(b.start + m.at + i), 'h', out, { fragment: true, singleLine: true });
    } else if (b.kind === 'table') {
      walkTableRuns(src.slice(b.start, b.end), b.start, mapAt, out);
    } else if (b.kind === 'list') {
      walkListRuns(src.slice(b.start, b.end), b.start, mapAt, out);
    } else if (b.kind === 'footnote') {
      const rawBlock = src.slice(b.start, b.end);
      const rawLines = rawBlock.split('\n');
      const firstPlain = rawLines[0].replace(/\r$/, '');
      const m = NOTE_DEF.exec(firstPlain);
      if (!m) continue;
      const starts = [];
      let from = b.start, to = 0;
      const bodyLines = rawLines.map((rawLine, idx) => {
        const plain = rawLine.replace(/\r$/, '');
        const stripped = idx === 0 ? plain.slice(m[0].length) : plain.replace(/^(?: {1,4}|\t)/, '');
        const prefixLen = plain.length - stripped.length;
        starts.push([to, from + prefixLen]);
        to += stripped.length + 1;
        from += rawLine.length + 1;
        return stripped;
      });
      const bodySrc = bodyLines.join('\n');
      const mapFoot = off => {
        const hit = starts.findLast(([a]) => a <= off);
        return mapAt(hit[1] + (off - hit[0]));
      };
      if (bodySrc) walkBlocks(bodySrc, blocksOf(bodySrc, true), mapFoot, out);
    } else if (b.kind === 'details') {
      const raw = src.slice(b.start, b.end);
      const dm = /^(\s*<details([^<>]*)>)([\s\S]*)<\/details\s*>\s*$/i.exec(raw);
      if (!dm) continue;
      const openLen = dm[1].length, within = dm[3];
      const name = /^(\s*<summary[^<>]*>)([\s\S]*?)<\/summary\s*>/i.exec(within);
      let bodyStart = 0;
      if (name) {
        emitProseLines(name[2], i => mapAt(b.start + openLen + name[1].length + i), 'p', out, { fragment: true, singleLine: true });
        bodyStart = name[0].length;
      }
      const body = within.slice(bodyStart);
      if (body) walkBlocks(body, blocksOf(body, true), i => mapAt(b.start + openLen + bodyStart + i), out);
    } else if (b.kind === 'quote') {
      const rawLines = src.slice(b.start, b.end).split('\n');
      const starts = [];
      let from = b.start, to = 0;
      const stripped = rawLines.map(rawLine => {
        const plain = rawLine.replace(/\r$/, '');
        const words = plain.replace(/^ {0,3}> ?/, '');
        starts.push([to, from + plain.length - words.length]);
        to += words.length + 1;
        from += rawLine.length + 1;
        return words;
      });
      const inner = stripped.join('\n');
      const mapInner = off => {
        const hit = starts.findLast(([a]) => a <= off);
        return mapAt(hit[1] + (off - hit[0]));
      };
      const call = CALL.exec(inner);
      if (call) {
        if (call[3]) {
          const titleIn = call[0].replace(/\n$/, '').length - call[3].length;
          emitProseLines(call[3], i => mapInner(titleIn + i), 'q', out, { fragment: true, singleLine: true });
        }
        const bodyOff = call[0].length, body = inner.slice(bodyOff);
        if (body) walkBlocks(body, blocksOf(body, true), i => mapInner(bodyOff + i), out, { quote: true });
      } else if (!inner.length) {
        out.push({ from: mapInner(0), to: mapInner(0), kind: 'q', fragment: true });
      } else {
        walkBlocks(inner, blocksOf(inner, true), mapInner, out, { quote: true });
      }
    } else {
      emitProseLines(src.slice(b.start, b.end), i => mapAt(b.start + i), quote ? 'q' : 'p', out);
    }
  }
}

/** Source stretches that the page draws as running words: [{ from, to, kind, fragment }].
 *  Everything not drawn as prose (front matter, code, math, comments, rules, link defs, block ids,
 *  table dividers, structural prefixes, HTML wrapper tags) is excluded. */
export function proseRuns(src) {
  const out = [];
  walkBlocks(src, blocksOf(src), i => i, out);
  return out;
}
