// What leaves the Studio by the clipboard, for programs that set type themselves: italics, headings, quotations, lists
// and tables, footnotes as real footnotes, and citations as they print. Your notes to self stay here.
import { directionOf } from '../js/script.js';
import { pictureIn } from './picture.js';
import { apart } from './carry.js';
import { pieces } from './setting.js';

export const OURS = '<meta name="generator" content="Alexandria">';     // by this the Studio knows its own words again and takes the Markdown beside them
const BREAK = /^\s*(\*\s?\*\s?\*|#)\s*$/, ITEM = /^(\s*)(?:[-*+]|(\d{1,3})[.)])\s+(?=\S)/, HEAD = /^(#{1,3})\s+(?=\S)/, RULE = /^\s*\|?\s*:?-{3,}/;
const safe = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), way = (t) => (directionOf(t) === 'rtl' ? ' dir="rtl"' : '');
// What follows a word without a space: the end, a space, a point, or a sign that closes something.
const CLOSES = /(?:[*_=~"']|<\/[a-z]+>|<!--[\s\S]*?-->)*(?:$|[\s.,;:!?)\]}”’»…])/iy, closes = (t, at) => { CLOSES.lastIndex = at; return CLOSES.test(t); };
// Without the notes to self and the marks of quotations, and without the space that stood before them.
const bare = (t) => t.replace(/\\<!--|([ \t]?)<!--[\s\S]*?-->/g, (m, gap, at) => (m[0] === '\\' ? m : gap && !closes(t, at + m.length) ? gap : ''));

const TAGS = { em: ['<i>', '</i>'], strong: ['<b>', '</b>'], both: ['<b><i>', '</i></b>'], u: ['<u>', '</u>'], mark: ['<mark>', '</mark>'], strike: ['<s>', '</s>'], sc: ['<span class="smallcaps">', '</span>'] };

// markdown: what `leaving` gives. printed: the citations in it, in order: { raw, note, html, name, alone, foot }; foot is
// the id of the footnote it stands in. -> HTML, or null when there is nothing in it that plain words do not say.
export function htmlOf(markdown, printed = []) {
  const text = bare(markdown), { notes } = apart(text), words = new Map(notes.toReversed().map((n) => [n.id, n.text])), foot = [], seen = new Map(), left = [...printed];
  let main = text; for (const n of notes.toReversed()) main = main.slice(0, n.from) + main.slice(n.to);
  const cited = (raw, foot) => left.find((c) => c.raw === raw && c.foot === foot) || printed.findLast((c) => c.raw === raw && !c.foot === !foot), taken = (c) => { const i = left.indexOf(c); if (i >= 0) left.splice(i, 1); return c; };
  // One without brackets is a piece of the line too, where it is not part of another.
  const openCites = [...new Set(printed.map((c) => c.raw).filter((x) => x[0] !== '['))].sort((a, b) => b.length - a.length);
  function parts(t, open) {
    const all = pieces(t, 0, [], { open }); if (openCites.length && t.includes('@')) for (const raw of openCites) for (let from = t.indexOf(raw); from >= 0; from = t.indexOf(raw, from + 1)) { const to = from + raw.length; if (!/[\p{L}\p{N}\\]$/u.test(t.slice(0, from)) && !/^[\p{L}\p{N}_]/u.test(t.slice(to)) && !all.some((p) => p.from < to && p.to > from)) all.push({ kind: 'cite', from, to, text: raw }); }
    return all.sort((a, b) => a.from - b.from || b.to - a.to);
  }
  // The two ways Word writes a footnote down, so that it is one again there. Elsewhere it is a small number and a list at the end.
  const sign = (n, a, b) => `<a style="mso-footnote-id:ftn${n}" href="#_${b}${n}" name="_${a}${n}" title=""><span class="MsoFootnoteReference"><span style="mso-special-character:footnote"><![if !supportFootnotes]><sup>${n}</sup><![endif]></span></span></a>`;
  const note = (it) => foot.push(it), number = (n) => sign(n, 'ftnref', 'ftn');
  function inline(t, inNote, open = false) {           // inNote: the id of the footnote these words are of
    let out = '', i = 0; const all = parts(t, open);
    for (const [k, p] of all.entries()) {
      if (p.from < i) continue; out += safe(t.slice(i, p.from)); i = p.to;
      if (p.kind === 'esc') out += safe(t.slice(p.from + 1, p.to));
      else if (p.kind === 'link') out += inline(t.slice(p.from + p.a, p.to - p.b), inNote, false);
      else if (TAGS[p.kind]) { const [a, b] = TAGS[p.kind]; out += a + inline(t.slice(p.from + p.a, p.to - p.b), inNote, false) + b; }
      else if (p.kind === 'ref') { const was = seen.get(p.id); if (was) out += `<sup>${was}</sup>`; else if (inNote != null || !words.has(p.id)) out += safe(t.slice(p.from, p.to)); else { seen.set(p.id, foot.length + 1); out += number(note({ id: p.id, text: words.get(p.id).replace(/^\[\^[^\]]+\]:/, '') })); } }
      else if (p.kind === 'cite') {
        const c = cited(p.text, inNote); if (!c || c.missing) { out += safe(p.text); continue; } taken(c);
        if (inNote != null) { out += c.alone && /^(?:[.,;:!?\])”’"']|[ \t]+\p{Ll})/u.test(t.slice(p.to)) ? c.html.replace(/\.((?:<\/[^>]+>)*)$/, '$1') : c.html; continue; }
        if (!c.note) { out += c.html; continue; }
        const run = [c]; for (const x of all.slice(k + 1)) { const d = x.kind === 'cite' && /^[ \t]*$/.test(t.slice(i, x.from)) && cited(x.text); if (!d || !d.note || d.missing || d.name) break; run.push(taken(d)); i = x.to; }   // side by side in the line, side by side after the point
        const after = /^[.,;:!?”’)]*/.exec(t.slice(i))[0]; i += after.length; out = (c.name ? out + safe(c.name) : out.replace(/ $/, '')) + safe(after) + run.map((x) => number(note({ html: x.html }))).join('<sup>,</sup>');   // the number stands after the point, as a printer sets it
      }
    }
    return out + safe(t.slice(i));
  }
  const list = (rows) => {
    let out = ''; const open = [], shut = () => { out += `</li></${open.pop().tag}>`; };
    for (const { deep, n, t } of rows) { const tag = n ? 'ol' : 'ul'; while (open.length > 1 && open.at(-1).deep > deep) shut(); if (open.length && open.at(-1).deep >= deep && open.at(-1).tag !== tag) shut(); if (!open.length || open.at(-1).deep < deep) { open.push({ deep, tag }); out += `<${tag}${n > 1 ? ` start="${n}"` : ''}>`; } else out += '</li>'; out += '<li>' + inline(t, undefined, true); }
    while (open.length) shut(); return out;
  };
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

  const lines = main.split('\n').map((l) => l.trimEnd()), out = []; let i = 0;
  const run = (own) => { const from = i++; while (i < lines.length && lines[i].trim() && own(lines[i])) i++; return lines.slice(from, i); };
  while (i < lines.length) {
    const l = lines[i], h = HEAD.exec(l), p = pictureIn(l); if (!l.trim()) { i++; continue; }
    if (BREAK.test(l)) { out.push({ html: '<p align="center" style="text-align:center">* * *</p>' }); i++; }
    else if (p) { if (p.caption) out.push({ html: `<p><i>${inline(p.caption).replace(/(?<!<b>)<i>(.*?)<\/i>/g, '</i>$1<i>')}</i></p>` }); i++; }
    else if (h) { const t = l.slice(h[0].length); out.push({ html: `<h${h[1].length}${way(t)}>${inline(t)}</h${h[1].length}>` }); i++; }
    else if (/^>/.test(l)) { const t = run((x) => /^>/.test(x)).map((x) => x.replace(/^(?:>\s?)+/, '')).join('\n').split(/\n\s*\n/).filter((x) => x.trim()).map((x) => `<p${way(x)}>${inline(x.trim(), undefined, true).replace(/\n/g, '<br>')}</p>`).join(''), last = out.at(-1); if (last?.quote) last.quote += t; else out.push({ quote: t }); }
    else if (ITEM.test(l)) { const rows = []; for (;;) { for (const x of run((x) => ITEM.test(x) || /^\s/.test(x))) { const m = ITEM.exec(x); if (m) rows.push({ deep: m[1].replace(/\t/g, '    ').length, n: Number(m[2]) || 0, t: x.slice(m[0].length) }); else rows.at(-1).t += ' ' + x.trim(); } let k = i; while (k < lines.length && !lines[k].trim()) k++; if (k === i || !ITEM.test(lines[k] || '') || BREAK.test(lines[k])) break; i = k; } out.push({ html: list(rows) }); }
    else if (/^\s*\|/.test(l) && RULE.test(lines[i + 1] || '')) { const [top, , ...rest] = run((x) => /^\s*\|/.test(x)); out.push({ html: `<table border="1" style="border-collapse:collapse"><tr>${cells(top).map((c) => `<th>${inline(c)}</th>`).join('')}</tr>${rest.map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</table>` }); }
    else { const t = run((x) => !(BREAK.test(x) || HEAD.test(x) || pictureIn(x) || /^>/.test(x) || /^\s*(?:[-*+]|1[.)])\s+\S/.test(x) || (/^\s*\|/.test(x) && RULE.test(lines[i + 1] || '')))).map((x) => x.trim()).join('\n'); out.push({ p: inline(t, undefined, true).replace(/\n/g, '<br>'), t }); }
  }
  // Part of one paragraph goes into the middle of another there: it brings no paragraph of its own.
  const one = out.length === 1 && out[0].p != null; if (!out.length && text !== markdown) return OURS;   // a note to self and nothing else: it stays here
  if (!out.length || (one && !foot.length && out[0].p === safe(markdown.trim()))) return null;
  let html = OURS + (one ? out[0].p : out.map((b) => b.html || (b.quote ? `<blockquote>${b.quote}</blockquote>` : `<p${way(b.t)}>${b.p}</p>`)).join('\n'));
  if (foot.length) html += '\n<div style="mso-element:footnote-list"><![if !supportFootnotes]><hr align="left" size="1" width="33%"><![endif]>' + foot.map((t, k) => `<div style="mso-element:footnote" id="ftn${k + 1}">${(t.html ? [t.html] : t.text.trim().split(/\n[ \t]*\n/).map((x) => inline(x.trim().replace(/\s*\n\s*/g, ' '), t.id))).map((x, j) => `<p class="MsoFootnoteText">${j ? '' : sign(k + 1, 'ftn', 'ftnref') + ' '}${x}</p>`).join('')}</div>`).join('') + '</div>';
  return html;
}
