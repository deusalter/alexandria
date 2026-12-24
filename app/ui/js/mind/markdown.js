/* Markdown as a page. The source is never rewritten here: it is cut into blocks that remember where they came
   from, and each block is drawn. sheet.js puts a block's own source under your hands when you press it. */
import { h } from '../dom.js';
import { address as webAddress, entity, HTML, htmlBlock, tinted } from './html.js';
import { bothWays, direct, directionOf, languageOf, runs, speak } from '../script.js';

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
  SIGN = /^\s*(?:[#>*+|-]|\d+\.)/,
  LINK_DEF = /^ {0,3}\[([^\]^\n][^\]\n]*)\]:[ \t]+(<[^>\n]*>|\S+).*$/;

/** A heading, with signs before it or a line under it: { level, words, at: where its words begin in the block }. */
export function headOf(b, src) {
  const text = src.slice(b.start, b.end).replaceAll('\r', ''),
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
    if (src.includes(']:')) for (const l of src.split(/\r?\n/)) {
      const m = LINK_DEF.exec(l);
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

const INDENTED = /^(?: {4}|\t)\s*\S/;
/** Cuts source into blocks: [{ kind, start, end }]. Blank lines between them belong to none. */
export function blocksOf(src) {
  const lines = [];
  for (let i = 0; i <= src.length;) {
    let j = src.indexOf('\n', i);
    if (j < 0) j = src.length;
    lines.push({ at: i, end: j, text: src.slice(i, j).replace(/\r$/, '') });
    i = j + 1;
  }
  const out = [],
    blank = l => !l || !l.text.trim(),
    push = (kind, a, z) => out.push({ kind, start: lines[a].at, end: lines[z].at + lines[z].text.length });
  let i = 0;
  if (lines[0] && lines[0].text === '---') {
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
  while (i < lines.length) {
    const l = lines[i];
    if (blank(l)) {
      i++;
      continue;
    }
    let z = i,
      m;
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
    } else if (/^ {0,3}<!--/.test(l.text) && (z = lines.findIndex((x, k) => k >= i && x.text.includes('-->'))) >= 0 && /-->\s*$/.test(lines[z].text)) push('comment', i, z);
    else if ((z = htmlBlock(lines, i)) >= 0) push('html', i, z);
    else if ((z = i) >= 0 && /^\s*%%/.test(l.text)) {
      if (!/%%.*%%/.test(l.text)) {
        z = Math.min(i + 1, lines.length - 1);
        while (z < lines.length - 1 && !lines[z].text.includes('%%')) z++;
      }
      push('comment', i, z);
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
      while (!under() && !blank(lines[z + 1]) && !NOTE_DEF.test(lines[z + 1].text) && !opens(lines[z + 1], lines[z + 2])) z++;
      if (under()) {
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
    /\*(?=\S)(?<i1>[^*]*?[^\s*])\*(?!\*)/,
    /(?<![\p{L}\p{N}_])_(?=\S)(?<i2>[^_]*?[^\s_])_(?![\p{L}\p{N}_])/,
    /(?<url>https?:\/\/(?:[^\s<>()\]]|\([^\s<>()\]]*\))*(?:[^\s<>()\].,;:!?'"”’]|\([^\s<>()\]]*\)))/,
    /(?<=^|[\s([{"'“‘.,;:!?])#(?<tag>[\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/,
    /(?<id>\s\^[A-Za-z0-9-]+)(?=$|\n)/,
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

/** ctx: { link(target, shown) → element, embed(target) → element, tag(name) → element }. */
export function inline(text, ctx) {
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
      out.push(ctx.link(target.trim(), shown.join('|') || target.replace(/^.*\//, '').replace(/#\^?/, ' › ').replace(/^ › /, '')));
    } else if (g.img != null) out.push(ctx.embed(led(g.img), g.alt));
    else if (g.href) {
      const to = led(g.href);
      out.push(...(opensPage(to) ? [ctx.address(to, inline(g.text, ctx))] : inline(g.text, ctx)));
    } else if (g.named) {
      const to = ctx.links?.get((g.name || g.named).toLowerCase());
      if (to && opensPage(to)) out.push(ctx.address(to, inline(g.named, ctx)));
      else out.push('[', ...inline(m[0].slice(1), ctx));
    } else if (g.html) out.push(tinted(g, inline(g.within, ctx), ctx, opensPage));
    else if (g.angle) out.push(ctx.address(webAddress(g.angle), [g.angle.replace(/^(https?:\/\/(www\.)?|mailto:)/, '')]));
    else if (g.entity) out.push(entity(g.entity) ?? m[0]);
    else if (g.picture) {
      const at = n => new RegExp(`\\s${n}\\s*=\\s*["']?([^"'>]+)`).exec(g.picture)?.[1].trim() || '',
        wide = parseInt(at('width'), 10);
      if (at('src')) out.push(ctx.embed(entity(at('src'), true), [at('alt'), wide].filter(Boolean).join('|')));
    } else if (g.frame) {
      const to = entity(g.frame, true);
      if (/^https?:/i.test(to)) out.push(ctx.address(to, [to.replace(/^https?:\/\/(www\.)?/, '')]));
    } else if (g.foot) {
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
  const item = k =>
    h(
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
            'aria-label': TASK_LABELS[k.box.mark] || 'Task ' + k.box.mark,
            'data-task': k.box.mark,
            onclick: e => {
              e.stopPropagation();
              ctx.tick(k.box.at, !k.box.on);
            },
          })
        : null,
      k.parts.flatMap((p, i) => (p.items ? draw(p.items) : said(p.lines, !i))),
    );
  /** The lines of an item: its first words stand beside its sign, whatever follows stands under them. */
  const said = (lines, first) => {
    const body = lines.map(l => l.text).join('\n'),
      blocks = blocksOf(first && ITEM.test(lines[0].text) ? 'x'.repeat(lines[0].text.length) + body.slice(lines[0].text.length) : body),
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
    return [beside === null ? null : h('span', runs(beside), inline(beside, ctx)), ...inside(blocks, body, { ...ctx, tick })];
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

function splitYamlInlineList(raw) {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  const out = [];
  let cur = '',
    quote = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (quote === "'" && ch === "'" && inner[i + 1] === "'") {
        cur += "''";
        i++;
      } else if (quote === '"' && ch === '\\' && i + 1 < inner.length) {
        cur += ch + inner[i + 1];
        i++;
      } else {
        if (ch === quote) quote = null;
        cur += ch;
      }
    } else if ((ch === "'" || ch === '"') && /(^|[{:,])\s*$/.test(cur)) {
      quote = ch; // one inside an item is an apostrophe
      cur += ch;
    } else if (ch === ',') {
      const val = unquoteYaml(cur);
      if (val) out.push(val);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const last = unquoteYaml(cur);
  if (last) out.push(last);
  return out;
}

/** Front matter in which a list in brackets that goes on over several lines is on one. (The server reads it the same way.) */
function wholeLists(lines) {
  // How many brackets are open, which quote, and whether an item starts, after a piece of the list.
  const read = (s, [depth, quote, starts]) => {
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quote) {
        if (quote === '"' && c === '\\') i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (/\s/.test(c)) continue;
      if (starts && (c === '"' || c === "'")) quote = c; // one inside an item is an apostrophe
      else if (c === '[') depth++;
      else if (c === ']') depth--;
      starts = '[,{:'.includes(c);
    }
    return [depth, quote, starts];
  };
  const bare = s => s.replace(/\s#\s[^'"]*$/, ''); // without a remark at its end
  const deep = s => s.length - s.trimStart().length;
  const out = [];
  let prose = -1; // how far in the property stands whose lines are prose
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (prose >= 0 && (!line.trim() || deep(line) > prose)) {
      out.push(line);
      continue;
    }
    prose = /:[ \t]*[|>][+-]?\d*[ \t]*$/.test(line) ? deep(line) : -1;
    if (/^\s*[^\s:#-][^:]*:[ \t]*\[/.test(line)) {
      const first = bare(line);
      let z = i,
        at = read(first.slice(first.indexOf('[', first.indexOf(':'))), [0, null, false]);
      const pieces = [first],
        next = s => deep(s) <= deep(line) && /^\s*[^\s#[\]'",:][^[\]",:]*:([ \t]|$)/.test(s);
      // As far as the next property, and never so far that a list that has no end costs time.
      while (at[0] > 0 && z - i < 1000 && z + 1 < lines.length && (at[1] || !next(lines[z + 1]))) {
        const more = lines[++z].trim();
        if (!more || more.startsWith('# ')) continue;
        pieces.push(bare(more));
        at = read(pieces.at(-1), at);
      }
      if (at[0] <= 0 && z > i) (line = pieces.join(' ')), (i = z); // one that never ends is read as it stands
    }
    out.push(line);
  }
  return out;
}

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
    const seq = cur ? /^[ \t]*-[ \t]+(.*)$/.exec(line) : null;
    if (seq) {
      const val = unquoteYaml(seq[1]),
        under = cur.nested.at(-1); // a list inside a property inside this one
      if (val) (under && !under.value ? under.list : cur.list).push(val);
      continue;
    }

    // Top-level key (no leading indentation)
    const top = /^([^\s:#][^:]*?):[ \t]*(.*)$/.exec(line);
    if (top) {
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
        cur.nested.push({ key: unquoteYaml(key), deep, value: inline ? '' : unquoteYaml(rest), list: inline ? splitYamlInlineList(rest.trim()) : [] });
      }
    }
  }
  if (blockMode && cur) {
    cur.value = (blockMode === '>' ? cur.blockLines.join(' ') : cur.blockLines.join('\n')).trim();
  }

  const rows = props
    .map(item => {
      const type = propTypeOf(item.key, item);
      if (type === 'tags') {
        const tagList = item.list.length
          ? item.list
          : item.value
            ? item.value.split(/[,\s]+/).filter(Boolean)
            : [];
        if (!tagList.length) return null;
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
      if (!text) return null;
      return h(
        'span',
        { class: 'md-prop', 'data-prop-key': item.key, 'data-prop-type': type },
        h('i', { class: 'md-prop-key' }, item.key),
        h('span', { class: 'md-prop-val', ...runs(text) }, inline(text, ctx)),
      );
    })
    .filter(Boolean);

  return h('div', { class: 'md-front md-props', hidden: rows.length === 0 ? true : null }, rows);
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

/* HTML that stands by itself. Words in it are read like others; what is made of cells and items is taken over tag by tag. */
function html(src, ctx, base) {
  const [, open, tag, more, within] = /^(\s*<([a-z]\w*)([^<>]*)>)([\s\S]*)<\/\2\s*>\s*$/i.exec(src),
    kind = tag.toLowerCase(),
    part = from => {
      const body = within.slice(from);
      return inside(blocksOf(body), body, { ...ctx, tick: (at, on) => ctx.tick(base + open.length + from + at, on) });
    };
  if (kind === 'details') {
    const name = /^\s*<summary[^<>]*>([\s\S]*?)<\/summary\s*>/i.exec(within),
      el = h('div', { class: 'md-details' + (/\sopen\b/i.test(more) ? '' : ' is-folded'), 'data-fold': /\sopen\b/i.test(more) ? '+' : '-' });
    el.append(folder(el, name ? inline(name[1].trim(), ctx) : 'Details'), h('div', { class: 'md-call-body' }, part(name ? name[0].length : 0)));
    return el;
  }
  if (/^(table|ul|ol|dl|blockquote|pre|figure)$/.test(kind)) {
    const doc = new DOMParser().parseFromString(src, 'text/html').body;
    return h('div', { class: kind === 'table' ? 'md-table' : null }, taken(doc, ctx));
  }
  const way = /(?:\salign\s*=\s*["']?|text-align\s*:\s*)(left|center|right|justify)\b/i.exec(more)?.[1].toLowerCase() || (kind === 'center' ? 'center' : null),
    head = /^h([1-6])$/.exec(kind);
  return h('div', { style: way ? { textAlign: way } : null }, head ? h('h' + Math.min(6, +head[1] + 1), null, inline(within.trim(), ctx)) : part(0));
}
const TAKEN = new Set('table caption thead tbody tfoot tr th td ul ol li dl dt dd blockquote pre code figure figcaption p b strong i em u s del ins sub sup kbd mark small br hr h2 h3 h4 h5 h6'.split(' ')),
  LEFT = new Set(['script', 'style', 'template', 'title', 'noscript', 'object', 'embed', 'svg', 'math', 'form']);
const taken = (el, ctx) =>
  [...el.childNodes].flatMap(x => {
    if (x.nodeType === 3) return x.data;
    const tag = x.localName;
    if (x.nodeType !== 1 || LEFT.has(tag)) return [];
    if (tag === 'img') return x.getAttribute('src') ? ctx.embed(x.getAttribute('src'), [x.getAttribute('alt'), parseInt(x.getAttribute('width'), 10)].filter(Boolean).join('|')) : [];
    const kids = taken(x, ctx),
      to = tag === 'a' && x.getAttribute('href');
    if (to && opensPage(to)) return ctx.address(to, kids);
    return TAKEN.has(tag) ? h(tag, { colspan: x.getAttribute('colspan'), rowspan: x.getAttribute('rowspan') }, kids) : kids;
  });

function drawn(b, src, ctx) {
  const text = src.slice(b.start, b.end).replaceAll('\r', '');
  switch (b.kind) {
    case 'front':
      return front(text, ctx);
    case 'head': {
      const { level, words } = headOf(b, src);
      return h('h' + Math.min(6, level + 1), { id: 'h-' + words.toLowerCase() }, inline(words, ctx));
    }
    case 'code': {
      const lines = text.split('\n'),
        closed = lines.length > 1 && FENCE.test(lines.at(-1)),
        fenceMatch = FENCE.exec(lines[0]),
        lang = fenceMatch ? lines[0].slice(fenceMatch[0].length).trim().split(/\s+/)[0].toLowerCase() : '';
      return h('pre', { 'data-lang': lang || null }, h('code', null, lines.slice(1, closed ? -1 : undefined).join('\n')));
    }
    case 'indented':
      return h('pre', null, h('code', null, text.replace(/^(?: {1,4}|\t)/gm, '')));
    case 'html':
      return html(src.slice(b.start, b.end), ctx, b.start);
    case 'math': {
      const expr = text.replace(/^\s*\$\$|\$\$\s*$/g, '').trim();
      return h('pre', { class: 'md-math md-math-block', 'data-math': expr }, expr);
    }
    case 'comment':
      return h('p', { class: 'md-aside' }, text.replace(/^\s*(?:%%|<!--)|(?:%%|-->)\s*$/g, '').trim());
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
      const bodyBlocks = blocksOf(bodySrc);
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
          h('div', { class: 'md-foot-body' }, inline(bodySrc, ctx), ' ', back),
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
      const kids = inside(blocksOf(body), body, { ...ctx, tick });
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
    default:
      return h('p', { class: text.split('\n').every(l => LINK_DEF.test(l)) ? 'md-aside' : null }, inline(text, ctx));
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
