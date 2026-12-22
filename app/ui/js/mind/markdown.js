/* Markdown as a page. The source is never rewritten here: it is cut into blocks that remember where they came
   from, and each block is drawn. sheet.js puts a block's own source under your hands when you press it. */
import { h } from '../dom.js';

const FENCE = /^ {0,3}(`{3,}|~{3,})/,
  HEAD = /^#{1,6}(\s|$)/,
  RULE = /^ {0,3}([-*_])( *\1){2,} *$/,
  ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)/,
  QUOTE = /^ {0,3}>/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/,
  NOTE_DEF = /^\[\^([^\]]+)\]:\s?/;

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
      while (
        z < lines.length &&
        !(lines[z].text.trim().startsWith(m[1]) && !lines[z].text.trim().slice(m[1].length).replaceAll(m[1][0], '').trim())
      )
        z++;
      z = Math.min(z, lines.length - 1);
      push('code', i, z);
    } else if (/^\s*\$\$/.test(l.text)) {
      if (!/\$\$.*\$\$/.test(l.text)) {
        z = Math.min(i + 1, lines.length - 1);
        while (z < lines.length - 1 && !lines[z].text.includes('$$')) z++;
      }
      push('math', i, z);
    } else if (/^\s*%%/.test(l.text)) {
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
        const n = lines[z + 1];
        if (!n) break;
        if (!blank(n)) {
          if (HEAD.test(n.text) || (FENCE.test(n.text) && !/^\s/.test(n.text))) break;
          z++;
          continue;
        }
        const after = lines[z + 2];
        if (after && !blank(after) && (ITEM.test(after.text) || /^\s{2,}/.test(after.text))) z += 2;
        else break;
      }
      push('list', i, z);
    } else {
      while (!blank(lines[z + 1]) && !opens(lines[z + 1], lines[z + 2])) z++;
      push(NOTE_DEF.test(l.text) ? 'footnote' : 'text', i, z);
    }
    i = z + 1;
  }
  return out;
}

const INLINE = new RegExp(
  [
    /(?<esc>\\[\\`*_{}[\]()#+\-.!|~=$%>])/,
    /(?<tick>`+)(?<code>[^`]|[^`][\s\S]*?[^`])\k<tick>(?!`)/,
    /!\[\[(?<embed>[^\]\n]+)\]\]/,
    /\[\[(?<wiki>[^\]\n]+)\]\]/,
    /!\[(?<alt>[^\]\n]*)\]\((?<img>[^)\n]+)\)/,
    /\[(?<text>[^\]\n]+)\]\((?<href>[^)\n]+)\)/,
    /\[\^(?<foot>[^\]\n]+)\]/,
    /%%(?<hidden>[\s\S]*?)%%/,
    /\$(?<math>[^$\n]+)\$/,
    /\*\*(?=\S)(?<b1>[\s\S]*?\S)\*\*(?!\*)/,
    /(?<![\p{L}\p{N}])__(?=\S)(?<b2>[\s\S]*?\S)__(?![\p{L}\p{N}])/,
    /~~(?=\S)(?<gone>[\s\S]*?\S)~~/,
    /==(?=\S)(?<mark>[\s\S]*?\S)==/,
    /\*(?=\S)(?<i1>[^*]*?[^\s*])\*(?!\*)/,
    /(?<![\p{L}\p{N}_])_(?=\S)(?<i2>[^_]*?[^\s_])_(?![\p{L}\p{N}_])/,
    /(?<url>https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"”’])/,
    /(?<=^|\s)#(?<tag>[\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/,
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
    } else if (g.img != null) out.push(ctx.embed(g.img.split(/\s+"/)[0], g.alt));
    else if (g.href) {
      const to = g.href.split(/\s+"/)[0];
      out.push(...(opensPage(to) ? [ctx.address(to, inline(g.text, ctx))] : inline(g.text, ctx)));
    } else if (g.foot) out.push(h('sup', null, g.foot));
    else if (g.math) out.push(h('code', { class: 'md-math', 'data-math': g.math }, g.math));
    else if (g.b1 || g.b2) out.push(h('strong', null, inline(g.b1 || g.b2, ctx)));
    else if (g.i1 || g.i2) out.push(h('em', null, inline(g.i1 || g.i2, ctx)));
    else if (g.gone) out.push(h('s', null, inline(g.gone, ctx)));
    else if (g.mark) out.push(h('mark', null, inline(g.mark, ctx)));
    else if (g.url) out.push(ctx.address(g.url, [g.url.replace(/^https?:\/\/(www\.)?/, '')]));
    else if (g.tag) out.push(ctx.tag(g.tag));
    else if (g.br) out.push(h('br'));
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function list(src, ctx, base) {
  const root = { depth: -1, el: null, kids: [] };
  const stack = [root];
  let at = 0;
  for (const whole of src.split('\n')) {
    const line = whole.replace(/\r$/, ''),
      m = ITEM.exec(line),
      start = at;
    at += whole.length + 1;
    if (!m) {
      const last = stack.at(-1);
      if (line.trim() && last !== root) last.body.push('\n' + line.trim());
      continue;
    }
    const depth = m[1].replaceAll('\t', '    ').length;
    while (stack.length > 1 && stack.at(-1).depth >= depth) stack.pop();
    let text = line.slice(m[0].length),
      box = null;
    const t = /^\[([ xX/-])\](\s+|$)/.exec(text);
    if (t) {
      box = { on: /[xX]/.test(t[1]), at: base + start + m[0].length + 1 };
      text = text.slice(t[0].length);
    }
    const item = { depth, ordered: /\d/.test(m[2]), n: parseInt(m[2], 10), box, body: [text], kids: [] };
    stack.at(-1).kids.push(item);
    stack.push(item);
  }
  // Bullets after numbers are a list of their own.
  const draw = kids => {
    const runs = [];
    for (const k of kids) (runs.length && runs.at(-1)[0].ordered === k.ordered ? runs.at(-1) : (runs.push([]), runs.at(-1))).push(k);
    return runs.length > 1 ? h('div', null, runs.map(one)) : one(runs[0]);
  };
  const one = kids => {
    const ordered = kids[0].ordered;
    return h(
      ordered ? 'ol' : 'ul',
      { start: ordered && kids[0].n !== 1 ? kids[0].n : null },
      kids.map(k =>
        h(
          'li',
          { class: k.box ? 'md-task' + (k.box.on ? ' done' : '') : null },
          k.box
            ? h('button', {
                type: 'button',
                class: 'md-box',
                role: 'checkbox',
                'aria-checked': String(k.box.on),
                'aria-label': 'Done',
                onclick: e => {
                  e.stopPropagation();
                  ctx.tick(k.box.at, !k.box.on);
                },
              })
            : null,
          h('span', null, inline(k.body.join(''), ctx)),
          k.kids.length ? draw(k.kids) : null,
        ),
      ),
    );
  };
  return root.kids.length ? draw(root.kids) : h('p', null, src);
}
function table(src, ctx) {
  const cells = l =>
    l
      .trim()
      .replace(/^\|/, '')
      .replace(/(?<!\\)\|$/, '')
      .split(/(?<!\\)\|/)
      .map(c => c.trim().replaceAll('\\|', '|'));
  const [top, rule, ...rows] = src.split('\n');
  const align = cells(rule).map(c => (/^:.*:$/.test(c) ? 'center' : /:$/.test(c) ? 'right' : null));
  const row = tag => l =>
    h(
      'tr',
      null,
      cells(l).map((c, i) => h(tag, { style: align[i] ? { textAlign: align[i] } : null }, inline(c, ctx))),
    );
  return h('div', { class: 'md-table' }, h('table', null, h('thead', null, row('th')(top)), h('tbody', null, rows.map(row('td')))));
}
/** Front matter as the few things worth seeing: tags, then the other names and values. */
function front(src, ctx) {
  const lines = src.split('\n').slice(1, -1),
    out = [];
  let key = null;
  for (const l of lines) {
    const m = /^([\w -]+):\s*(.*)$/.exec(l),
      i = /^\s*-\s+(.*)$/.exec(l);
    if (m) {
      key = [m[1], m[2] ? [m[2]] : []];
      out.push(key);
    } else if (i && key) key[1].push(i[1]);
  }
  const clean = v =>
    v
      .replace(/^\[|\]$/g, '')
      .split(/,\s*/)
      .map(x => x.replace(/^["']|["']$/g, '').trim())
      .filter(Boolean);
  return h(
    'div',
    { class: 'md-front' },
    out.map(([k, v]) => {
      const vs = v.flatMap(clean);
      return vs.length
        ? /^tags?$/i.test(k)
          ? h(
              'span',
              null,
              vs.flatMap(t => [ctx.tag(t.replace(/^#/, '')), ' ']),
            )
          : h('span', null, h('i', null, k), ' ', inline(vs.join(', '), ctx))
        : null;
    }),
  );
}

/** Draws one block. */
export function draw(b, src, ctx) {
  const text = src.slice(b.start, b.end).replaceAll('\r', '');
  switch (b.kind) {
    case 'front':
      return front(text, ctx);
    case 'head': {
      const m = /^(#{1,6})\s*(.*?)(?:(?:^|\s+)#+)?\s*$/s.exec(text);
      return h('h' + Math.min(6, m[1].length + 1), { id: 'h-' + m[2].toLowerCase() }, inline(m[2], ctx));
    }
    case 'code': {
      const lines = text.split('\n'),
        closed = lines.length > 1 && FENCE.test(lines.at(-1)),
        fenceMatch = FENCE.exec(lines[0]),
        lang = fenceMatch ? lines[0].slice(fenceMatch[0].length).trim().split(/\s+/)[0].toLowerCase() : '';
      return h('pre', { 'data-lang': lang || null }, h('code', null, lines.slice(1, closed ? -1 : undefined).join('\n')));
    }
    case 'math': {
      const expr = text.replace(/^\s*\$\$|\$\$\s*$/g, '').trim();
      return h('pre', { class: 'md-math md-math-block', 'data-math': expr }, expr);
    }
    case 'comment':
      return h('p', { class: 'md-aside' }, text.replace(/^\s*%%|%%\s*$/g, '').trim());
    case 'rule':
      return h('hr');
    case 'table':
      return table(text, ctx);
    case 'list':
      return list(src.slice(b.start, b.end), ctx, b.start);
    case 'footnote': {
      const m = NOTE_DEF.exec(text);
      return h('p', { class: 'md-foot' }, h('sup', null, m[1]), ' ', inline(text.slice(m[0].length), ctx));
    }
    case 'quote': {
      const starts = [], // where each line begins, here and in the source
        inner = src
          .slice(b.start, b.end)
          .split('\n')
          .map(l => l.replace(/\r$/, ''))
          .map(l => l.replace(/^ {0,3}> ?/, ''))
          .join('\n'),
        call = /^\[!([\w-]+)\][+-]?[ \t]*(.*)(?:\n|$)/.exec(inner),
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
      const kids = blocksOf(body).map(k => draw(k, body, { ...ctx, tick }));
      return h(
        'blockquote',
        { class: call ? 'md-call' : null },
        call ? h('p', { class: 'md-call-name' }, call[2] ? inline(call[2], ctx) : call[1][0].toUpperCase() + call[1].slice(1)) : null,
        kids,
      );
    }
    default:
      return h('p', null, inline(text, ctx));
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
