// What the card on the front page and the page of a letter share: names, days, the words of a letter with its quotations, and
// where on a page the words stand that somebody speaks of.
import { curly, h, shape } from '../js/dom.js';

export const UNSAID = 'A stranger';
/** The day a letter came, as one would say it. */
export function whenOf(date, now = new Date()) {
  const d = new Date(date), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()), far = Math.round((day(now) - day(d)) / 864e5);
  if (Number.isNaN(+d)) return '';
  if (far <= 0) return 'today';
  if (far === 1) return 'yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}
/** What was read, by the names of the chapters. */
export function aboutOf(letter, chapters) {
  const named = letter.about.chapters.map((n) => { const i = chapters.findIndex((c) => Number(c.n) === n), c = chapters[i]; return c ? c.title?.trim() || `Chapter ${i + 1}` : null; }).filter(Boolean);
  if (!named.length) return '';
  if (named.length === chapters.length && named.length > 2) return 'the whole draft';
  return named.length === 1 ? `“${named[0]}”` : named.length === 2 ? `“${named[0]}” and “${named[1]}”` : `“${named[0]}” to “${named.at(-1)}”`;
}
export const nameOf = (letter, agents) => (letter.cold ? UNSAID : shortName(agents, letter.agent));
/** Who writes you a letter signs with a name, not with the name of a program. */
export const shortName = (agents, id) => (agents?.nameOf?.(id) || id || '').replace(/ (Code|CLI)$/, '');
/** What is going on, while a letter is being written. */
export const doing = (letter, name) => ({ cold: `${UNSAID} is reading.`, reading: `${name} is reading.`, doubting: `${name} is trying to prove itself wrong.`, writing: `${name} is writing to you.`, checking: `${name} is holding the letter against your pages.` })[letter.step] || `${letter.cold ? UNSAID : name} is reading.`;

const QUOTED = /“[^“”]{2,900}”|"[^"\n]{2,900}"/g;
/** A paragraph of a letter as pieces: [{ text }] and [{ quote }] for what stands in quotation marks. */
export function piecesOf(text) {
  const out = []; let at = 0;
  for (const m of text.matchAll(QUOTED)) { if (m.index > at) out.push({ text: text.slice(at, m.index) }); out.push({ text: m[0], quote: m[0].slice(1, -1) }); at = m.index + m[0].length; }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
export const paragraphs = (text) => String(text || '').split(/\n{2,}/).map((p) => p.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
/** As much as stands by itself: the first sentence, and the next with it when it is very short. */
export function beginning(text, least = 24) {
  const t = String(text || '').trim(), ends = [...t.matchAll(/[.!?…]["”’)]?(?=\s+[\p{Lu}“"‘(]|$)/gu)].map((m) => m.index + m[0].length);
  return t.slice(0, ends.find((e) => e >= least) ?? t.length);
}

const LETTER = /[\p{L}\p{N}]/u;
/** Only what a quotation has to have in common with the page: its letters and figures. -> { bare, at: [place of each] } */
const bare = (text) => { let s = ''; const at = []; for (let i = 0; i < text.length; i++) if (LETTER.test(text[i])) { s += text[i].toLowerCase(); at.push(i); } return { s, at }; };
/** Where words stand in a text: { from, to } or null. near: 0 to 1, which of several is meant. Signs and spaces may differ. */
export function standsIn(text, words, near = 0) {
  const a = bare(text), b = bare(words).s;
  if (!b) return null;
  const all = []; for (let i = a.s.indexOf(b); i >= 0; i = a.s.indexOf(b, i + 1)) all.push(i);
  if (!all.length) return null;
  const i = all.reduce((x, y) => (Math.abs(y / a.s.length - near) < Math.abs(x / a.s.length - near) ? y : x));
  return { from: a.at[i], to: a.at[i + b.length - 1] + 1 };
}
const proseNodes = (el) => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [];
  let at = 0;
  for (let n; (n = walk.nextNode());) {
    if (n.parentElement?.closest?.('[data-lt-skip]')) continue;
    nodes.push([n, at]);
    at += n.data.length;
  }
  return nodes;
};
const stripRawSigns = (s) => String(s || '')
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/%{2,}[\s\S]*?%{2,}/g, ' ')
  .replace(/\[(?:[^\[\]]*?\s)?-?@[^\[\]]+\]/g, ' ')
  .replace(/\[\^[^\]\s]+\]/g, ' ')
  .replace(/\[\[[^\[\]|#]+(?:#[^\[\]|]+)?\|([^\[\]]+)\]\]/g, '$1')
  .replace(/\[\[(?:[^\[\]/#]+\/)*([^\[\]#]+?)(?:#\^?[^\[\]]+)?\]\]/g, '$1')
  .replace(/\[([^\[\]]+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, '$1');
export const standing = (el, words, near = 0) => {
  const prose = proseNodes(el).map(([n]) => n.data).join('');
  return standsIn(prose, words, near) || standsIn(prose, stripRawSigns(words), near);
};
/** Puts an element around part of a text, one for each piece of writing it runs through, and says which. */
export function around(el, { from, to }, make) {
  const nodes = proseNodes(el), made = [];
  for (const [n, start] of nodes) {
    const a = Math.max(0, from - start), b = Math.min(n.data.length, to - start);
    if (a >= b) continue;
    const mid = a ? n.splitText(a) : n; if (b - a < mid.data.length) mid.splitText(b - a);
    const w = make(); mid.replaceWith(w); w.append(mid); made.push(w);
  }
  return made;
}
/** Something to press that runs on from line to line like any other words, which a button does not. */
export const pressed = (cls, fn, attrs, ...kids) => h('span', { role: 'button', tabindex: '0', class: cls, onclick: fn, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fn(e); } }, ...attrs }, kids);
/** The words of a letter as elements. find(quote) answers what a press on a quotation does, or null when it is not on the page. */
export const drawn = (text, find = () => null, tag = 'p') => paragraphs(curly(text)).map((p) => h(tag, null, piecesOf(p).map((x) => {
  if (!x.quote) return x.text;
  const go = find(x.quote);
  return go ? pressed('lt-q', go, null, x.text) : h('span', { class: 'lt-q' }, x.text);
})));

// ---- a remark, as it stands beside your words: on the page of its letter, and where you write ----
export const KIND = { works: 'Let it stand', fails: 'Does not come off', more: 'More', less: 'Less', open: 'A question' };
export const SETTLED = { meant: 'Meant', left: 'Set aside', done: 'Done', withdrawn: 'Taken back' };
// The signs, each in a square of sixteen.
const SIGN = { works: 'M2 12.5h.01M6 12.5h.01M10 12.5h.01M14 12.5h.01M4.5 6.5l2.4 2.6 4.8-6', fails: 'M1.5 9q1.6-4 3.2 0t3.2 0 3.2 0 3.2 0', more: 'M2.5 13L8 4.5 13.5 13', less: 'M3 13.2c5 .6 9.400-3.600 8-7.700C9.900 2.300 5.800 3.200 6.300 6.300c.5 3 4.700 3.300 7.200-.8', open: 'M5 5.600c.1-3.600 6.200-3.400 6 .1-.1 2.300-3 2.400-3 5M8 13.600h.01' };
export const signOf = (kind) => { const s = shape('svg', { class: 'lt-sign', viewBox: '0 0 16 16', 'aria-hidden': 'true' }); s.append(shape('path', { d: SIGN[kind] || SIGN.open })); return s; };
export const act = (label, fn) => h('button', { type: 'button', onclick: fn }, label);
/** Its sign and what it says, folded to the first sentence, and what can be said against it. whole: all of it is there, and only hidden. */
export function remarkParts(r, { open, press, whole = false }) {
  const says = curly(r.says), first = beginning(says), rest = says.slice(first.length);
  return [h('button', { type: 'button', class: 'lt-r-says', 'aria-expanded': String(open), 'aria-label': `${KIND[r.kind]}: ${first}`, onclick: press }, signOf(r.kind), h('span', null, open ? says : first, whole && !open && rest ? h('span', { class: 'lt-rest' }, rest) : null)),
    (open || whole) && r.against ? h('p', { class: 'lt-r-against' }, curly(r.against)) : null].filter(Boolean);
}
