// What the card on the front page and the page of a letter share: names, days, the words of a letter with its quotations, and
// where on a page the words stand that somebody speaks of.
import { curly, h } from '../js/dom.js';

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
/** Where words stand in an element, as letters of its text: { from, to } or null. near: 0 to 1, which of several is meant. */
export function standing(el, words, near = 0) {
  const text = el.textContent, a = bare(text), b = bare(words).s;
  if (!b) return null;
  const all = []; for (let i = a.s.indexOf(b); i >= 0; i = a.s.indexOf(b, i + 1)) all.push(i);
  if (!all.length) return null;
  const i = all.reduce((x, y) => (Math.abs(y / a.s.length - near) < Math.abs(x / a.s.length - near) ? y : x));
  return { from: a.at[i], to: a.at[i + b.length - 1] + 1 };
}
/** Puts an element around part of a text, one for each piece of writing it runs through, and says which. */
export function around(el, { from, to }, make) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = []; let at = 0;
  for (let n; (n = walk.nextNode());) { nodes.push([n, at]); at += n.data.length; }
  const made = [];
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
