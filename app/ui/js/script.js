// Which way a paragraph runs: the way of its first letter, as every reader and word processor decides it. Signs that are
// not the paragraph's own words are stepped over: notes to self, footnote marks, citations, addresses, code, tags,
// the box of a task, pictures, and where a link leads when it says something else.
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}\u200F\u061C]/u;
const FIRST = /<!--[\s\S]*?-->|<\/?[a-z][^<>]*>|\[\^[^\]\s]+\]|\[![\w-]+\]|\[x\]\s|!\[\[[^\]]*\]\]|\[\[[^\]|]*\||!\[[^\]]*\]\([^()\s]*\)|\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)|&#?\w+;|(?<![\p{L}\p{N}_&/])#([\p{L}\p{N}_/-]+)|\[(?:[^[\]]*?\s)?-?@[^[\]]+\]|(?<=\])\([^()\s]*\)|https?:\/\/\S+|`[^`]*`|([\p{L}\u200E\u200F\u061C])/giu;
const way = (letter) => (RTL.test(letter) ? 'rtl' : 'ltr');

/** 'rtl', 'ltr', or `was` when there is no letter to tell by (nothing yet, a number, a row of dashes). A row of tags
    runs as the first of them. */
export function directionOf(text, was = null) {
  FIRST.lastIndex = 0; let tag = null;
  for (let m; (m = FIRST.exec(text)); ) if (m[2]) return way(m[2]); else tag ||= /\p{L}/u.exec(m[1] || '')?.[0];
  return tag ? way(tag) : was;
}

/** What was drawn, in its order: one that has no letters of its own (el.runs is empty) runs as the one before it. Code
    runs from the left and tells the others nothing. */
export function direct(els) {
  let was = null;
  for (const el of els) {
    if (el.runs) { if (el.tagName !== 'PRE') was = el.runs; }
    else if (was) el.dir = was;
    else el.removeAttribute('dir');
  }
}
