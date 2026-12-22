/* One page with two versions, from two computers: where they agree and where they part, and one page out of both.
   Nothing here touches the screen, so it can be tested by itself. */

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

/** One page: what both have, and at each fork what you took. picks[i] is { mine, theirs }, for the i-th fork.
    Where you took nothing yet both are kept, so that nothing is lost without your saying so. */
export function together(parts, picks = []) {
  let i = 0;
  return parts.flatMap(x => {
    if ('same' in x) return [x.same];
    const p = picks[i++], open = !p || (!p.mine && !p.theirs);
    const took = [open || p.mine ? x.mine : null, open || p.theirs ? x.theirs : null].filter(t => t !== null);
    // Two paragraphs stay two; the points of a list, and lines of a table, stay under each other.
    return took.length === 2 && took.every(t => t.trim() && !/^\s*([-*+>|]|\d+[.)])/.test(t)) ? [took[0], '', took[1]] : took;
  }).join('\n');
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
