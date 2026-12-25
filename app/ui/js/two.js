/* One page with two versions, from two computers: where they agree and where they part, and one page out of both.
   Nothing here touches the screen, so it can be tested by itself. */
import { cutting } from './cut.js';

/** The lines both have, and the places they part: [{ same: 'text' } | { mine: 'text' | null, theirs: 'text' | null }], in order.
    diff is the server's, line by line. null is "nothing here", which is not the same as an empty line. */
export function forks(diff) {
  const out = [];
  let same = null, fork = null;
  for (const { type, text } of diff) {
    if (type === 'same') {
      fork = null;
      if (same) same.push(text); else out.push({ same: (same = [text]) });
    } else {
      same = null;
      if (!fork) out.push((fork = { mine: null, theirs: null }));
      const side = type === 'removed' ? 'mine' : 'theirs';
      (fork[side] ||= []).push(text);
    }
  }
  const joined = lines => lines && lines.join('\n');
  return out.map(x => (x.same ? { same: joined(x.same) } : { mine: joined(x.mine), theirs: joined(x.theirs) }));
}

const POINT = /^\s*([-*+>|]|\d+[.)])/;
function count(texts, cut) {
  const n = new Map();
  for (const t of texts) if (t) for (const line of t.split('\n')) for (const { key: s } of cut(line).all) n.set(s, (n.get(s) || 0) + 1);
  return n;
}

/** Sentences that follow one another are one piece: [[from, to], …]. */
const runs = its => its.reduce((all, s) => { const last = all.at(-1); if (last?.[1] === s.from) last[1] = s.to; else all.push([s.from, s.to]); return all; }, []);

/** One page: what both have, and at each fork what you took. picks[i] is { mine, theirs }, for the i-th fork.
    Where you took nothing yet both are kept, so that nothing is lost without your saying so. Nor is a sentence that both
    have, in two places: neither of them took it out, so it stays where you left it when it would be nowhere else. */
export function together(parts, picks = []) {
  let i = 0;
  const all = parts.map(x => {
    if ('same' in x) return { took: [x.same], left: [] };
    const p = picks[i++], open = !p || (!p.mine && !p.theirs), sides = [[x.mine, open || p.mine], [x.theirs, open || p.theirs]].filter(([t]) => t !== null);
    return { took: sides.filter(s => s[1]).map(s => s[0]), left: sides.filter(s => !s[1]).map(s => s[0]) };
  });
  const lost = new Map(); // a sentence of both → how often it is missing
  const cut = all.some(x => x.left.length) ? cutting(parts.flatMap(x => ('same' in x ? [x.same] : [x.mine, x.theirs]))) : null;
  if (cut) {
    const there = count(all.flatMap(x => x.took), cut), theirs = count(parts.map(x => x.same ?? x.theirs), cut);
    for (const [s, n] of count(parts.map(x => x.same ?? x.mine), cut)) { const missing = Math.min(n, theirs.get(s) || 0) - (there.get(s) || 0); if (missing > 0) lost.set(s, missing); }
  }
  /** What of a passage you left has to stay. */
  const kept = text => {
    const out = [];
    for (const line of text.split('\n')) {
      const { all: its, words } = cut(line), stay = its.filter(({ key }) => lost.get(key) > 0 && lost.set(key, lost.get(key) - 1));
      if (stay.length) out.push(stay.length === its.length ? line : runs(stay).map(([from, to]) => words(from, to)).join(' ')); else if (!line.trim() && out.length && out.at(-1).trim()) out.push('');
    }
    return out.join('\n').trimEnd();
  };
  const out = []; let again = false; // the last one was kept
  const put = (text, isKept = false) => {
    const last = out.length ? out.at(-1).split('\n').at(-1) : '';
    if ((isKept || again) && last.trim() && text.split('\n')[0].trim() && !(POINT.test(last) && POINT.test(text))) out.push('');
    out.push(text); again = isKept;
  };
  for (const { took, left } of all) {
    // Two paragraphs stay two; the points of a list, and lines of a table, stay under each other.
    if (took.length === 2 && took.every(t => t.trim() && !POINT.test(t))) took.splice(1, 0, '');
    for (const t of took) put(t);
    for (const t of lost.size ? left : []) { const stays = kept(t); if (stays) put(stays, true); }
  }
  return out.join('\n');
}

/** Spaces at either end of what is marked are not marked, unless they are all that differs. */
const trimmed = parts => parts.flatMap(([t, is]) => {
  const m = is && /^(\s*)([\s\S]*?)(\s*)$/.exec(t);
  return m && m[2] ? [[m[1], false], [m[2], true], [m[3], false]].filter(x => x[0]) : [[t, is]];
}).reduce((all, [t, is]) => { const last = all[all.length - 1]; if (last && last[1] === is) last[0] += t; else all.push([t, is]); return all; }, []);
const pieces = s => s.match(/\s+|[\p{L}\p{N}’']+|[^\s\p{L}\p{N}]/gu) || [];
const MOST = 1200; // words a side: above that the whole passage counts as different
/** The words of a, with those b has not marked: [[text, differs], …]. */
export function apartIn(a, b) {
  if (a === null) return [];
  if (b === null) return [[a, true]];
  const x = pieces(a), y = pieces(b);
  if (x.length > MOST || y.length > MOST) return [[a, true]];
  const w = y.length + 1, far = new Uint16Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      far[i * w + j] = x[i] === y[j] ? far[(i + 1) * w + j + 1] + 1 : Math.max(far[(i + 1) * w + j], far[i * w + j + 1]);
  const out = [];
  const put = (t, is) => { const last = out[out.length - 1]; if (last && last[1] === is) last[0] += t; else out.push([t, is]); };
  for (let i = 0, j = 0; i < x.length;) {
    if (j < y.length && x[i] === y[j]) { put(x[i], false); i++; j++; }
    else if (j < y.length && far[i * w + j + 1] >= far[(i + 1) * w + j]) j++;
    else { put(x[i], true); i++; }
  }
  // A single space between two marked words is marked too: one stroke, not a row of dashes.
  return trimmed(out.reduce((all, part, i) => {
    const gap = !part[1] && /^\s+$/.test(part[0]) && out[i - 1]?.[1] && out[i + 1]?.[1], last = all[all.length - 1], is = part[1] || !!gap;
    if (last && last[1] === is) last[0] += part[0]; else all.push([part[0], is]);
    return all;
  }, []));
}

/** The days on which the page became another: of copies that are the same in a row only the first, and none that is today's page. */
export function changes({ versions, currentExists }) {
  const out = [];
  for (const v of [...versions].reverse()) if (out.at(-1)?.sha256 !== v.sha256) out.push(v);
  if (currentExists && out.at(-1)?.sameAsCurrent) out.pop();
  return out.reverse();
}
/** The lines of both without what stands above a day of the daybook in its file. */
export function words(diff) {
  let a = 0, b = 0;
  if (!diff.length || diff[0].text.trim() !== '---') return diff;
  return diff.filter(({ type, text }) => {
    const past = (type === 'added' || a > 1) && (type === 'removed' || b > 1);
    if (text.trim() === '---') { if (type !== 'added') a++; if (type !== 'removed') b++; }
    return past;
  });
}
