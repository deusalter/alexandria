/* Setting items of a list in or out, with all that hangs on them. */
import { ITEM } from './markdown.js';

const wide = s => s.replaceAll('\t', '    ').length;

/** text: a list as it is written; a..b: what is chosen in it. → { from, to, words: what goes there, a, b: what is chosen then },
    the same words when it can go no further, or null where there is no item. */
export function deeper(text, a, b, back) {
  const lines = [];
  for (let at = 0, k = 0; at <= text.length; k++) {
    const s = text.slice(at).split('\n', 1)[0],
      m = ITEM.exec(s);
    lines.push({ s, at, item: !!m && m[2], in: wide(/^\s*/.exec(s)[0]), sign: m ? wide(m[1]) + m[2].length + 1 : 0 });
    at += s.length + 1;
  }
  const of = x => lines.findLastIndex(l => l.at <= x);
  let i = of(a),
    z = of(b);
  while (i > 0 && !lines[i].item) i--; // the item these words belong to
  if (!lines[i].item) return null;
  const first = lines[i],
    above = lines.slice(0, i).findLast(l => l.item && l.in <= first.in),
    over = lines.slice(0, i).findLast(l => l.item && l.in < first.in);
  for (let k = z + 1; k < lines.length; k++) {
    if (!lines[k].s.trim()) continue; // what hangs on it may stand after an empty line
    if (lines[k].in <= first.in && (lines[k].item || k > z + 1)) break;
    z = k;
  }
  const from = first.at,
    to = lines[z].at + lines[z].s.length,
    stay = { from, to, words: text.slice(from, to), a, b };
  if (back ? !first.in : !above || above.in < first.in) return stay;
  const by = back ? first.in - (over ? over.in : 0) : /^\t/m.test(text) ? 4 : above.sign - first.in,
    put = /^\t/m.test(text) ? '\t' : ' '.repeat(by);
  // Its number is the next one where it comes to stand.
  const now = back ? (over ? over.in : 0) : first.in + by;
  let n = 0;
  for (const l of lines.slice(0, i)) if (l.item && l.in <= now) n = l.in === now ? parseInt(l.item, 10) || 0 : 0;
  const moved = lines.slice(i, z + 1).map(l => {
    let lead = /^\s*/.exec(l.s)[0],
      rest = l.s.slice(lead.length);
    if (!l.s.trim()) return l.s;
    if (back) {
      let k = by;
      for (; k > 0 && lead; lead = lead.slice(1)) k -= lead[0] === '\t' ? 4 : 1;
      lead = ' '.repeat(Math.max(0, -k)) + lead; // a part of a tab stays
    }
    else lead = put + lead;
    if (l.in === first.in && /^\d/.test(l.item || '')) rest = rest.replace(/^\d+/, ++n);
    return lead + rest;
  });
  const place = x => {
    const k = Math.max(i, Math.min(z, of(x))),
      before = moved.slice(0, k - i).reduce((s, l) => s + l.length + 1, from);
    return before + Math.max(0, moved[k - i].length - (lines[k].s.length - (x - lines[k].at)));
  };
  return { from, to, words: moved.join('\n'), a: place(a), b: place(b) };
}
