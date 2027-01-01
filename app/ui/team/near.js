// How a change is known again. When a compact line-hash trace is kept, compare line hashes against today's text
// (and require all other words of an edited line to still stand in order); otherwise fall back to what stood on
// both sides of it (for changes kept by earlier versions).
import { carryTrace, readLineMap, traceWords } from '../desk/carry.js';
import { NEAR, stands } from '../desk/passage.js';

/** Whether it stands in the text: also while the rest of the work is still being put in, so that words you save in that moment meet it. */
export const isIn = (c) => c.state === 'made' || c.state === 'making';
export const known = (c) => (c.now ? [c, { ...c, ...c.now }, { ...c, before: c.now.before }, { ...c, after: c.now.after }] : [c]);
const letters = (s) => (s.match(/[\p{L}\p{N}]/gu) || []).length, once = (text, s) => { const i = text.indexOf(s); return i >= 0 && text.indexOf(s, i + 1) < 0 ? i : -1; };

/** The message when one or more changes could not be taken back or put in, naming the line(s) that stayed. */
export function stayedNote(asked, what) {
  const ids = asked?.stayed;
  if (!ids?.length) return '';
  const cut = (s) => (s.length > 64 ? s.slice(0, 44).replace(/\s+\S*$/, '') + '…' : s);
  const quote = (s) => { const t = cut(s); return /^[“„«"‘]/.test(t) ? t : `“${t}”`; };
  const lines = ids.map((id) => {
    const c = asked.changes?.find((x) => x.id === id);
    if (!c) return asked.pages?.find((x) => x.id === id)?.title || '';
    const own = (what === 'back' ? c.instead : c.words) || c.words || c.instead || '';
    const before = c.before || '', after = c.after || '';
    return (before.slice(before.lastIndexOf('\n') + 1) + own + after.split('\n')[0]).trim();
  }).filter(Boolean);
  const shown = lines.length ? ` (${lines.slice(0, 2).map(quote).join(', ')}${lines.length > 2 ? '…' : ''})` : '';
  return `${ids.length} change${ids.length === 1 ? '' : 's'} stayed${shown}: you have written there since.`;
}

/** Finds the line-hash trace `{ tr, lines }` for `words` on change `c`, or null when no trace is kept. */
export function traceAnchorFor(c, words, maps = null) {
  const other = (words === c.instead ? c.words : c.instead) || '';
  const order = words === c.instead ? [c.now, c] : [c, c.now];
  for (const k of order) {
    const tr = k?.tr;
    if (!tr || typeof tr.map !== 'string') continue;
    const lines = readLineMap(tr.map, maps);
    if (!lines) continue;
    const tw = traceWords(tr);
    if (tw !== words) continue;
    const oc0 = tr.oc0 ?? tr.c0;
    if (words && other.length > words.length && tr.own?.length === 1 && tr.own[0].startsWith(other, oc0)) continue;
    return { tr, lines };
  }
  return null;
}

/** Where they stand when what you wrote is around them and not among them: their own lines are there as they were, whole, once, and with enough in them to be known by. */
function inItsLines(text, c, words) {
  const l = c.before.slice(c.before.lastIndexOf('\n') + 1), r = c.after.split('\n')[0], own = l + words + r; if (letters(own) < 12 || (l === c.before && l.length >= NEAR) || (r === c.after && r.length >= NEAR)) return -1;
  const all = []; for (let i = text.indexOf(own); i >= 0; i = text.indexOf(own, i + 1)) if ((!i || text[i - 1] === '\n') && /^(?:\n|\s*$)/.test(text.slice(i + own.length))) all.push(i); return all.length === 1 ? all[0] + l.length : -1;
}
const OVER = /(?<=[.!?…]["”’»)*_]*\s)|\n/, DONE = /[.!?…]["”’»)*_]*\s*$/;
/** The rest of the sentence a change stands in, on both sides and as far as it is remembered: [before, after]. Nobody reads half a sentence. */
export function sentenceOf(c) {
  const before = c.before || '', after = c.after || '', own = c.instead || c.words || ''; let l = before.split(OVER).at(-1).trimStart(), r = after.split('\n')[0].split(OVER)[0].trimEnd();
  if (l === before.trimStart() && before.length >= NEAR) l = '…' + l.replace(/^\S*\s+/, '').replace(/^[^[\]]*\]\]/, ''); if (r === after.trimEnd() && after.length >= NEAR && !DONE.test(r)) r = r.replace(/\s+\S*$/, '').replace(/\s*\[\[[^\]]*$/, '') + '…';
  return [DONE.test(before) && (/\s$/.test(before) || /^\s/.test(own)) ? '' : l.replace(/^\s*(?:[-*+>]|\d+[.)])\s+/, ''), DONE.test(own) || (!own.trim() && !l) ? '' : r];
}
/** Where these words (its own, or those it took the place of) stand; -1 when they do not. Where no word is left, the place is known by what stands on both sides of it, or on one side by enough of it: but not when the other words, those of before or those it put there, are there already. */
export function placeOf(text, c, words, cache = null, maps = null) {
  const other = (words === c.instead ? c.words : c.instead) || '';
  const hit = traceAnchorFor(c, words, maps);
  if (hit) {
    if (!words && other) {
      const otherHit = traceAnchorFor(c, other, maps);
      if (otherHit && carryTrace(otherHit.tr, otherHit.lines, text, words, cache) >= 0) return -1;
    }
    const pos = carryTrace(hit.tr, hit.lines, text, other, cache);
    if (pos >= 0 && words && other.length > words.length) {
      const own0 = hit.tr.own?.[0] || '', oc0 = hit.tr.oc0 ?? hit.tr.c0;
      for (let k = other.indexOf(words); k >= 0; k = other.indexOf(words, k + 1)) {
        const wasAlready = hit.tr.own?.length === 1 && oc0 >= k && own0.startsWith(other, oc0 - k);
        if (pos >= k && text.startsWith(other, pos - k) && !wasAlready) return -1;
      }
    }
    return pos;
  }

  // Legacy fallback (changes kept without a trace): identical to trial/next, no stricter.
  const within = (i) => { for (let k = other.indexOf(words); k >= 0; k = other.indexOf(words, k + 1)) if (other.length > words.length && i >= k && text.startsWith(other, i - k)) return true; return false; };
  if (letters(words)) { for (const k of known(c)) { const i = stands(text, { ...k, words }); if (i >= 0 && !within(i)) return i; } for (const k of known(c)) { const i = inItsLines(text, k, words); if (i >= 0 && !within(i)) return i; } return -1; }
  const core = other.trim(), next = (i) => letters(core) > 0 && (text.slice(i + words.length).trimStart().startsWith(core) || text.slice(0, i).trimEnd().endsWith(core));
  const there = (i) => next(i) || (core.length > 24 && [core.slice(0, 24), core.slice(-24)].some((s) => text.slice(Math.max(0, i - other.length - 48), i + words.length + other.length + 48).includes(s)));
  const sides = known(c).map((k) => [k.before.slice(-24), k.after.slice(0, 24)]);
  const both = sides.map(([l, r]) => { const i = letters(l + r) || text === l + words + r ? once(text, l + words + r) : -1; return { at: i + l.length, i, whole: (l.length === 24 || i === 0) && (r.length === 24 || i + (l + words + r).length === text.length), enough: letters(l + r) > 11 }; }).filter((x) => x.i >= 0), sure = both.find((x) => x.whole); if (sure) return sure.at;
  if (letters(core) && known(c).some((k) => stands(text, { ...k, words: other }) >= 0)) return -1;
  const near = both.find((x) => x.enough && !next(x.at)); if (near) return near.at;
  for (const [l, r] of sides) {
    const i = letters(l) > 11 ? once(text, l + words) : -1, j = letters(r) > 11 ? once(text, words + r) : -1; if (i >= 0 && !there(i + l.length)) return i + l.length; if (j >= 0 && !there(j)) return j;
  } return -1;
}
