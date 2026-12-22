// Which way a paragraph runs: the way of its first letter, as every reader and word processor decides it. Signs that are
// not the paragraph's own words are stepped over: notes to self, footnote marks, citations, addresses, code, tags,
// the box of a task, pictures, and where a link leads when it says something else.
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}\u200F\u061C]/u;
const FIRST = /<!--[\s\S]*?-->|<\/?[a-z][^<>]*>|\[\^[^\]\s]+\]|\[![\w-]+\]|\[x\]\s|!\[\[[^\]]*\]\]|\[\[[^\]|]*\||&#?\w+;|\[(?:[^[\]]*?\s)?-?@[^[\]]+\]|(?<=\])\([^()\s]*\)|https?:\/\/\S+|`[^`]*`|([\p{L}\u200E\u200F\u061C])/giu;

/** 'rtl', 'ltr', or `was` when there is no letter to tell by (nothing yet, a number, a row of dashes). */
export function directionOf(text, was = null) {
  FIRST.lastIndex = 0;
  for (let m; (m = FIRST.exec(text)); ) if (m[1]) return RTL.test(m[1]) ? 'rtl' : 'ltr';
  return was;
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
