/* Where every drawn letter of a note stands in its Markdown. The page draws `**bold**` as bold: this knows which signs
   were left out, so that what you choose on the page can be taken out of the source to the letter. */
import { entity } from './html.js';
import { blocksOf, CALL, headOf, INLINE, ITEM, linksByName, opensPage, TASK_MARK } from './markdown.js';

const WHOLE = '\uFFFC', // something drawn that has no letters of its own
  WHOLES = '.md-math, .md-embed, .md-fn-ref, .md-fn-inline-wrap',
  SPACE = /\s/;

/* A text that was taken out of the source line by line: at[i] is where its letter i stands there. */
const cut = (s, from, to, at) => ({ s: s.slice(from, to), at: at ? at.slice(from, to) : Array.from({ length: to - from }, (_, i) => from + i) });

/** Adds the letters of a line of writing to `out`: { text, from: [], to: [], marks: [{ from, to, a, b, open, close }] }.
    A mark is a pair of signs around words that can be chosen in part; anything else that is drawn otherwise is one piece. */
function letters({ s, at }, out) {
  const place = i => (i < at.length ? at[i] : at.length ? at.at(-1) + 1 : 0),
    end = i => (i ? at[i - 1] + 1 : place(0)),
    plain = (a, z) => {
      for (let i = a; i < z; i++) if (!SPACE.test(s[i])) (out.text += s[i]), out.from.push(at[i]), out.to.push(at[i] + 1);
    },
    piece = (drawn, a, z) => {
      const t = drawn.replace(/\s+/g, '');
      out.text += t;
      for (let i = 0; i < t.length; i++) out.from.push(place(a)), out.to.push(end(z));
    },
    around = (a, z, open, close, words) => {
      const from = a + open,
        to = z - close;
      out.marks.push({ from: place(a), to: end(z), a: place(from), b: end(to), open: s.slice(a, from), close: s.slice(to, z) });
      if (words) letters(cut(s, from, to, at), out);
      else plain(from, to);
    };
  let last = 0;
  for (const m of s.matchAll(INLINE)) {
    const a = m.index,
      z = a + m[0].length,
      g = m.groups;
    plain(last, a);
    last = z;
    if (g.esc) piece(g.esc[1], a, z);
    else if (g.code) around(a, z, g.tick.length, g.tick.length);
    else if (g.wiki) {
      const [target, ...shown] = g.wiki.split('|');
      const alias = shown.join('|');
      if (/[*_=]|<u>/i.test(alias)) {
        // Match the rendered label while keeping the whole link atomic for deletion.
        const label = { text: '', from: [], to: [], marks: [], links: out.links };
        letters(cut(alias, 0, alias.length), label);
        piece(label.text, a, z);
      } else piece(alias || target.replace(/^.*\//, '').replace(/#\^?/, ' › ').replace(/^ › /, ''), a, z);
    } else if (g.embed || g.img != null || g.foot || g.ifoot || g.dmath || g.math) piece(WHOLE, a, z);
    else if (g.named) {
      const to = out.links.get((g.name || g.named).toLowerCase());
      if (to && opensPage(to)) around(a, z, 1, z - a - 1 - g.named.length, true);
      else plain(a, a + 1), letters(cut(s, a + 1, z, at), out);
    } else if (g.html) around(a, z, 2 + g.html.length + g.attrs.length, z - a - 2 - g.html.length - g.attrs.length - g.within.length, true);
    else if (g.angle) piece(g.angle.replace(/^(https?:\/\/(www\.)?|mailto:)/, ''), a, z);
    else if (g.entity) piece(entity(g.entity) ?? m[0], a, z);
    else if (g.href) around(a, z, 1, z - a - 1 - g.text.length, true);
    else if (g.b1 || g.b2 || g.gone || g.mark) around(a, z, 2, 2, true);
    else if (g.i1 || g.i2) around(a, z, 1, 1, true);
    else if (g.url) piece(g.url.replace(/^https?:\/\/(www\.)?/, ''), a, z);
    else if (g.tag) piece('#' + g.tag, a, z);
  }
  plain(last, s.length);
}

function block(b, text, out) {
  const { s, at } = cut(text.s, b.start, b.end, text.at);
  if (b.kind === 'rule') return true;
  if (b.kind === 'text') letters({ s, at }, out);
  else if (b.kind === 'head') {
    const m = headOf({ start: 0, end: s.length }, s);
    const n = out.text.length;
    letters(cut(s, m.at, m.at + m.words.length, at), out);
    if (m.words && !s.startsWith('#')) {
      out.under = { from: at[m.at], to: at[m.at + m.words.length - 1] + 1 };
      if (out.text.length > n) out.heads.push({ from: out.from[n], last: out.to.at(-1), end: at[s.length - 1] + 1 });
    }
  } else if (b.kind === 'code') {
    const lines = s.split('\n'),
      closed = lines.length > 1 && /^ {0,3}(`{3,}|~{3,})/.test(lines.at(-1)),
      a = lines[0].length + 1,
      z = closed ? s.length - lines.at(-1).length - 1 : s.length;
    for (let i = a; i < z; i++) if (!SPACE.test(s[i])) (out.text += s[i]), out.from.push(at[i]), out.to.push(at[i] + 1);
    out.shut = true;
  } else if (b.kind === 'list') {
    let from = 0,
      item = null;
    const done = () => item && letters(item, out);
    for (const line of s.split('\n')) {
      const m = ITEM.exec(line),
        z = from + line.length;
      let a = from;
      if (m) {
        done();
        a += m[0].length;
        a += (TASK_MARK.exec(s.slice(a, z)) || [''])[0].length;
        item = { s: s.slice(a, z), at: at.slice(a, z) };
      } else if (line.trim() && item) {
        a += line.length - line.trimStart().length;
        const more = line.trim();
        item = { s: item.s + '\n' + more, at: [...item.at, at[a] - 1, ...at.slice(a, a + more.length)] };
      }
      from = z + 1;
    }
    done();
  } else if (b.kind === 'quote') {
    let inner = '',
      from = 0;
    const where = [];
    for (const line of s.split('\n')) {
      const a = from + /^( {0,3}> ?)?/.exec(line)[0].length,
        z = from + line.length;
      if (from) (inner += '\n'), where.push(at[from - 1]);
      inner += s.slice(a, z);
      where.push(...at.slice(a, z));
      from = z + 1;
    }
    const call = CALL.exec(inner);
    let rest = 0;
    if (call) {
      const a = call[0].replace(/\n$/, '').length - call[3].length;
      if (call[3]) letters(cut(inner, a, a + call[3].length, where), out);
      else for (const c of call[1].replace(/\s/g, '')) (out.text += out.text ? c : c.toUpperCase()), out.from.push(where[0]), out.to.push(where[a - 1] + 1);
      rest = call[0].length;
    }
    const body = cut(inner, rest, inner.length, where);
    for (const k of blocksOf(body.s, true)) if (!['text', 'head', 'list', 'quote'].includes(k.kind) || !block(k, body, out)) return false;
  } else return false;
  return true;
}

/** The letters of a block as it is drawn, or null when it can only be taken as a whole. links: those by a name, which
    the note has elsewhere. under: the words of a heading that has a line under them; heads: all of those in the block,
    each from its first letter to the end of its last one, and to the end of that line. */
export function lettersOf(b, src, links = linksByName(src)) {
  const out = { text: '', from: [], to: [], marks: [], heads: [], shut: false, links };
  if (src.slice(b.start, b.end).includes('\r')) return null;
  return block(b, { s: src, at: null }, out) && out.text ? out : null;
}

/** The letters on the page: { text, runs: [{ node, n, at: [offset of each letter] }] }. */
export function lettersIn(el) {
  const runs = [],
    walk = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: x => (x.nodeType === 3 || x.matches(WHOLES) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
    });
  let text = '',
    inside = null;
  for (let x = walk.nextNode(); x; x = walk.nextNode()) {
    if (inside && inside.contains(x)) continue;
    if (x.nodeType === 1) {
      inside = x;
      runs.push({ node: x, n: text.length, at: [0] });
      text += WHOLE;
      continue;
    }
    const at = [];
    for (let i = 0; i < x.data.length; i++) if (!SPACE.test(x.data[i])) at.push(i);
    if (at.length) runs.push({ node: x, n: text.length, at });
    for (const i of at) text += x.data[i];
  }
  return { text, runs };
}
