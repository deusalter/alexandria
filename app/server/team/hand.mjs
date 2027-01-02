// An agent's hand on a text: what it hands in, where exactly each change stands, and how it goes in and comes out again.
// Nothing here reads or writes a file. A text is always with plain line ends; `asItWas` gives a file its own back.
import { carryTraceStandsAs } from '../../ui/desk/carry.js';
import { anchor, locate, reworded, runs } from '../../ui/desk/passage.js';
import { endsOf, withEnds } from '../../ui/js/mind/line-ends.js';
import { known, placeOf, traceAnchorFor } from '../../ui/team/near.js';
import { placesOf } from '../../ui/desk/withheld.js';
import { wordsIn } from '../../ui/studio/count.js';
import { computeLineDiff } from '../line-diff.mjs';
import { curled, flat, guarded } from '../manuscripts/suggestions.mjs';
import { LARGE_DELETE_WORDS } from '../manuscripts/versions.mjs';

const MOST_CHANGES = 60, MOST_PAGES = 12, LONGEST_PAGE = 60_000, LONGEST_CHANGE = 30_000, MOST_SEEN = 12;

export const plain = (raw) => raw.replace(/\r\n?/g, '\n');
/** Restores `raw`'s line endings onto `text`, keeping pure LF/CRLF/CR, BOM, and per-line mixed endings intact. */
export function asItWas(raw, text) {
  const ends = endsOf(raw);
  if (typeof ends === 'string') return withEnds(text, ends);
  const diff = computeLineDiff(plain(raw), text);
  const outEnds = [];
  let ai = 0;
  for (let k = 0; k < diff.length;) {
    if (diff[k].type === 'same') {
      outEnds.push(ends[ai] || outEnds.at(-1) || '\n');
      ai++;
      k++;
      continue;
    }
    const remStart = ai;
    let rem = 0, add = 0;
    while (k < diff.length && diff[k].type !== 'same') {
      if (diff[k].type === 'removed') { rem++; ai++; } else add++;
      k++;
    }
    const like = ends[remStart + Math.min(rem, add) - 1] || ends[remStart] || outEnds.at(-1) || ends[0] || '\n';
    for (let j = 0; j < add; j++) outEnds.push((j < rem ? ends[remStart + j] : null) || like);
  }
  const newlines = (text.match(/\n/g) || []).length;
  return withEnds(text, outEnds.slice(0, newlines));
}
export const tidy = (s, most) => s.replace(/\s+/g, ' ').trim().slice(0, most);

// ---- what it hands in ----
// Long prose does not survive being written as JSON, so each piece stands between lines that begin with a sign nobody can know beforehand.
export const formFor = (nonce) => [
  'When you are done, answer in this form and with nothing else. Each line that begins with @@ stands alone. Use as many changes and pages as the request needs, or none.',
  `@@${nonce} change <the reference of the chapter or note>
@@${nonce} words
<the words as they stand there now, character for character, enough of them to occur only once; whole paragraphs are fine. Leave this empty only for a chapter or note that has no words yet.>
@@${nonce} instead
<what stands there after your change>
@@${nonce} why
<the reason, in at most twenty words>
@@${nonce} story
<only when something in the story is otherwise after this change, an event, a fact, what somebody did or knows: first the name of whom or what it concerns and a colon, then what it is now, in at most twenty words>
@@${nonce} propose <the reference of a chapter or note, for a change that goes further than the request; its words, instead, why and story follow in the same way. It is not put in: the writer sees it and decides>
@@${nonce} page <a title for a new page of notes>
<the page, in Markdown, without its title>
@@${nonce} rule <a title for a proposed new project rule, followed by its Markdown like a page. The writer decides whether to keep it and make it a rule>
@@${nonce} gone <the reference of a note that should go to the trash, only if the request asks for that>
@@${nonce} saw <the reference of a chapter or note where you came upon a mistake that the request does not ask about, one for each, at most ${MOST_SEEN}, the gravest first>
@@${nonce} words
<the words there that are wrong, character for character, a sentence at most>
@@${nonce} against <the reference of the place that says otherwise, when there is one>
@@${nonce} words
<its words, in the same way>
@@${nonce} why
<what is wrong, in at most twenty words>
@@${nonce} say
<to the writer: what you did, in at most three short sentences. When they asked a question, the answer instead: first what it comes to, then the places that decide it, each with its chapter, in short sentences, at most 120 words. That you changed nothing goes without saying>
@@${nonce} end`,
].join('\n\n');

const unfenced = (s) => { const t = s.replace(/^\s*\n|\n\s*$/g, ''), m = /^```[^\n]*\n([\s\S]*)\n```$/.exec(t.trim()); return m && !/^```/m.test(m[1]) ? m[1] : t; };

/** An answer in its pieces, each under a line with the sign. One that broke off loses its last piece. */
export function pieces(raw, nonce, kinds) {
  const sign = new RegExp(`^[ \\t>*\`]*@@${nonce}[ \\t]+(${kinds.join('|')})\\b[ \\t]*(.*)$`), parts = []; let before = '';
  for (const line of plain(raw).split('\n')) {
    const m = sign.exec(line); if (m) parts.push({ kind: m[1], name: m[2].replace(/[`*]+$/, '').trim(), body: [] });
    else if (parts.length) parts.at(-1).body.push(line); else before += line + '\n';
  }
  const whole = !parts.length || parts.at(-1).kind === 'end'; if (!whole) parts.pop(); return { before, whole, parts: parts.map(({ kind, name, body }) => ({ kind, name, text: unfenced(body.join('\n')) })) };
}
/** What it hands in. Half a change is never made. */
export function readAnswer(raw, nonce) {
  const { before, whole, parts } = pieces(raw, nonce, ['change', 'propose', 'saw', 'against', 'words', 'instead', 'why', 'story', 'page', 'rule', 'gone', 'say', 'end']), out = { say: '', changes: [], pages: [], gone: [], saw: [], whole };
  if (!parts.length && whole) return { ...out, say: before.trim().slice(0, 1200) };       // plain words, and nothing to put anywhere
  let now = null, to = null;       // to: which of two places the words are of
  for (const { kind, name, text } of parts) {
    if (!['words', 'against'].includes(kind)) to = null;
    if (kind === 'change' || kind === 'propose') { now = { ref: name.replace(/^[[<]|[\]>]$/g, ''), why: '', ...(kind === 'propose' && { proposed: true }) }; out.changes.push(now); }
    else if (kind === 'saw') { now = { ref: name.replace(/^[[<]|[\]>]$/g, ''), why: '' }; out.saw.push(now); }
    else if (kind === 'against') { if (now) to = now.against = { ref: name.replace(/^[[<]|[\]>]$/g, '') }; }
    else if (kind === 'words' || kind === 'instead') { if (now) (to || now)[kind] = text; }
    else if (kind === 'why') { if (now) now.why = tidy(text, 280); }
    else if (kind === 'story') { const s = tidy(text, 280); if (now && /\p{L}/u.test(s) && !/^\W*(?:nothing|none|no|n\/a)\W*$/i.test(s)) now.story = s; }
    if (['page', 'rule', 'gone', 'say'].includes(kind)) now = null;
    if (kind === 'page' || kind === 'rule') out.pages.push({ ...(kind === 'rule' && { proposed: true }), title: tidy(name, 120), text: text.trim() });
    else if (kind === 'gone') out.gone.push({ ref: name.replace(/^[[<]|[\]>]$/g, '') });
    else if (kind === 'say') out.say = text.trim().slice(0, 1200);
  }
  out.changes = out.changes.filter((c) => c.ref && typeof c.words === 'string' && typeof c.instead === 'string' && c.words.length <= LONGEST_CHANGE && c.instead.length <= LONGEST_CHANGE).slice(0, MOST_CHANGES);
  out.saw = out.saw.filter((s) => s.ref && s.words?.trim() && s.why).slice(0, MOST_SEEN); out.gone = out.gone.slice(0, MOST_PAGES); out.pages = out.pages.filter((p) => p.title && p.text && p.text.length <= LONGEST_PAGE).slice(0, MOST_PAGES); return out;
}

// ---- where it stands ----
const WORD_CHAR = /[\p{L}\p{N}]/u;
/** Marks paired inline emphasis delimiters (*, **, ***, _, __) on a single line so loose matching can ignore omitted italics without touching code spans or unmatched punctuation. */
function emphasisMask(str) {
  const n = str.length, skip = new Uint8Array(n), pair = new Int32Array(n).fill(-1), pairs = [];
  const stack = [];
  for (let i = 0; i < n;) {
    const ch = str[i];
    if (ch === '\\' && i + 1 < n) { i += 2; continue; }
    if (ch === '\n') { stack.length = 0; i++; continue; }
    if (ch === '`') {
      let ticks = 1; while (i + ticks < n && str[i + ticks] === '`') ticks++;
      let j = i + ticks, found = -1;
      while (j < n && str[j] !== '\n') {
        if (str[j] === '`') {
          let t2 = 1; while (j + t2 < n && str[j + t2] === '`') t2++;
          if (t2 === ticks) { found = j + t2; break; }
          j += t2; continue;
        }
        j++;
      }
      i = found >= 0 ? found : i + ticks;
      continue;
    }
    if (ch === '*' || ch === '_') {
      let len = 1; while (i + len < n && str[i + len] === ch) len++;
      if (len <= 3) {
        const prev = i > 0 ? str[i - 1] : '', next = i + len < n ? str[i + len] : '';
        const canOpen = !!next && !/\s/.test(next) && (ch === '*' || !WORD_CHAR.test(prev));
        const canClose = !!prev && !/\s/.test(prev) && (ch === '*' || !WORD_CHAR.test(next));
        let matched = -1;
        if (canClose) {
          for (let k = stack.length - 1; k >= 0; k--) {
            if (stack[k].ch === ch && stack[k].len === len && str.slice(stack[k].end, i).trim()) { matched = k; break; }
          }
        }
        if (matched >= 0) {
          const open = stack[matched];
          for (let k = open.start; k < open.end; k++) { skip[k] = 1; pair[k] = i; }
          for (let k = i; k < i + len; k++) { skip[k] = 1; pair[k] = open.start; }
          pairs.push({ ch, len, openStart: open.start, openEnd: open.end, closeStart: i, closeEnd: i + len });
          stack.length = matched;
        } else if (canOpen) {
          stack.push({ ch, len, start: i, end: i + len });
        }
      }
      i += len; continue;
    }
    i++;
  }
  return { skip, pair, pairs };
}

/** True when `[from, to)` touches one delimiter of a matched emphasis pair without wholly enclosing both delimiters. */
function splitsEmphasisPair(pairs, from, to) {
  if (!Array.isArray(pairs) || !pairs.length || from >= to) return false;
  for (const p of pairs) {
    const openTouched = p.openStart < to && p.openEnd > from;
    const closeTouched = p.closeStart < to && p.closeEnd > from;
    if (!openTouched && !closeTouched) continue;
    const openWhole = p.openStart >= from && p.openEnd <= to;
    const closeWhole = p.closeStart >= from && p.closeEnd <= to;
    if (!openWhole || !closeWhole) return true;
  }
  return false;
}

/** Normalizes curly punctuation, combining marks (NFC), ellipses (... <-> …), and optionally inline emphasis or whitespace while keeping exact UTF-16 source spans. */
function normalizeWithMap(str, { stripEmphasis = false, collapseSpace = false } = {}) {
  const { skip, pair, pairs } = stripEmphasis ? emphasisMask(str) : { skip: null, pair: null, pairs: null };
  const chars = [], start = [], end = [], n = str.length;
  for (let i = 0; i < n;) {
    if (skip && skip[i]) { i++; continue; }
    if (collapseSpace && /\s/.test(str[i])) {
      const wsStart = i;
      while (i < n && /\s/.test(str[i])) i++;
      chars.push(' '); start.push(wsStart); end.push(i);
      continue;
    }
    if (str[i] === '.' && str[i + 1] === '.' && str[i + 2] === '.') {
      chars.push('…'); start.push(i); end.push(i + 3); i += 3; continue;
    }
    if (str[i] === '\u2026') {
      chars.push('…'); start.push(i); end.push(i + 1); i += 1; continue;
    }
    const cStart = i;
    const cp = str.codePointAt(i);
    i += cp > 0xffff ? 2 : 1;
    while (i < n && !(skip && skip[i])) {
      const nextCp = str.codePointAt(i), step = nextCp > 0xffff ? 2 : 1;
      if (!/\p{M}/u.test(str.slice(i, i + step))) break;
      i += step;
    }
    const out = flat(str.slice(cStart, i).normalize('NFC'));
    for (let k = 0; k < out.length; k++) { chars.push(out[k]); start.push(cStart); end.push(i); }
  }
  return { norm: chars.join(''), start, end, skip, pair, pairs };
}

/** Finds `needle` in `text` across NFC/NFD accents, …/..., curly punctuation, and (as fallback) omitted inline emphasis. */
export function locateLoose(text, needle, { near = null, collapseSpace = false } = {}) {
  for (const stripEmphasis of [false, true]) {
    const T = normalizeWithMap(text, { stripEmphasis, collapseSpace });
    const N = normalizeWithMap(needle, { stripEmphasis, collapseSpace });
    if (!N.norm) return { problem: 'lost' };
    if (near !== null) {
      let best = -1, bestDist = Infinity;
      for (let idx = T.norm.indexOf(N.norm); idx >= 0; idx = T.norm.indexOf(N.norm, idx + 1)) {
        const dist = Math.abs(T.start[idx] - near);
        if (dist < bestDist) { best = idx; bestDist = dist; }
      }
      if (best >= 0) return { from: T.start[best], to: T.end[best + N.norm.length - 1], T, N, idx: best, stripEmphasis };
      continue;
    }
    const idx = T.norm.indexOf(N.norm);
    if (idx < 0) continue;
    if (T.norm.indexOf(N.norm, idx + 1) >= 0) return { problem: 'twice' };
    return { from: T.start[idx], to: T.end[idx + N.norm.length - 1], T, N, idx, stripEmphasis };
  }
  return { problem: 'lost' };
}

/** Maps edits computed on the agent's `mine` -> `put` back onto `text.slice(a, b)` so untouched italics, NFD accents, and ellipses stay verbatim. */
function mapLooseRuns(text, a, b, mine, put, hit, curl) {
  const { T, N, idx } = hit, nLen = N.norm.length, raw = runs(mine, put);
  if (!raw.length) return [];
  const normAtStart = (pos) => { let k = 0; while (k < nLen && N.start[k] < pos) k++; return k; };
  const normAtEnd = (pos) => { let k = 0; while (k < nLen && N.end[k] <= pos) k++; return k; };
  const mapped = [];
  for (const r of raw) {
    let rf = r.from, rt = r.to, ins = r.insert;
    for (let k = 0; k < nLen; k++) {
      if (N.start[k] < rf && rf < N.end[k]) { ins = mine.slice(N.start[k], rf) + ins; rf = N.start[k]; break; }
    }
    for (let k = 0; k < nLen; k++) {
      if (N.start[k] < rt && rt < N.end[k]) { ins = ins + mine.slice(rt, N.end[k]); rt = N.end[k]; break; }
    }
    const nf = normAtStart(rf), nt = rf === rt ? nf : normAtEnd(rt);
    let of, ot;
    if (nf === nt) {
      of = ot = nf > 0 ? T.end[idx + nf - 1] : a;
    } else {
      of = T.start[idx + nf];
      ot = T.end[idx + nt - 1];
      if (T.skip) {
        while (of > a && T.skip[of - 1] && T.pair[of - 1] >= of && T.pair[of - 1] < ot) of--;
        while (ot < b && T.skip[ot] && T.pair[ot] >= of && T.pair[ot] < ot) ot++;
        if (!ins && of > a && ot < b && T.skip[of - 1] && T.skip[ot] && T.pair[of - 1] === ot) {
          let o2 = of, t2 = ot;
          while (o2 > a && T.skip[o2 - 1] && T.pair[o2 - 1] === ot) o2--;
          while (t2 < b && T.skip[t2] && T.pair[t2] === o2) t2++;
          if (o2 < of && t2 > ot) { of = o2; ot = t2; }
        }
      }
    }
    if (curl && !/['"]/.test(text.slice(of, ot))) ins = curled(ins);
    // Avoid doubling an existing emphasis pair when the replacement wraps the same span in the same delimiter (e.g. *old* -> *very old* stays italic, not bold).
    if (T.pairs?.length && ins) {
      const wrapping = T.pairs.find((p) => p.openEnd === of && p.closeStart === ot);
      if (wrapping) {
        const outer = emphasisMask(ins).pairs.find((q) => q.openStart === 0 && q.closeEnd === ins.length && q.ch === wrapping.ch);
        if (outer) {
          const strip = Math.min(wrapping.len, outer.len);
          ins = ins.slice(strip, ins.length - strip);
        }
      }
    }
    const rel = { from: of - a, to: ot - a, insert: ins };
    const prev = mapped.at(-1);
    if (prev && rel.from <= prev.to) {
      prev.insert += text.slice(a + prev.to, a + Math.max(prev.to, rel.from)) + rel.insert;
      prev.to = Math.max(prev.to, rel.to);
    } else {
      mapped.push(rel);
    }
  }
  // Also deduplicate paired boundary insertions around an existing emphasis span (e.g. inserting "*very " and "*" inside *old*).
  if (T.pairs?.length && mapped.length > 1) {
    const there = text.slice(a, b);
    for (const p of T.pairs) {
      if (p.openEnd < a || p.closeStart > b) continue;
      const oEnd = p.openEnd - a, cStart = p.closeStart - a, delim = p.ch.repeat(p.len);
      const rOpen = mapped.find((r) => r.from === oEnd && r.to <= cStart && r.insert.startsWith(delim));
      const rClose = mapped.find((r) => r !== rOpen && r.to === cStart && r.from >= oEnd && r.insert.endsWith(delim));
      if (!rOpen || !rClose) continue;
      const innerRuns = mapped
        .filter((r) => r.from >= oEnd && r.to <= cStart)
        .map((r) => ({ from: r.from - oEnd, to: r.to - oEnd, insert: r.insert }));
      const inner = reworded(there.slice(oEnd, cStart), innerRuns);
      const outer = emphasisMask(inner).pairs.find((q) => q.openStart === 0 && q.closeEnd === inner.length && q.ch === p.ch);
      if (outer) {
        const strip = Math.min(p.len, outer.len);
        rOpen.insert = rOpen.insert.slice(strip);
        rClose.insert = rClose.insert.slice(0, rClose.insert.length - strip);
      }
    }
  }
  return mapped.filter((r) => r.from !== r.to || r.insert);
}

/** Where words stand in a text, sign for sign or with other white space: { ...anchor }, or null when they are not there. */
export function find(text, words, near = 0) {
  words = String(words || '').trim().replace(/^["“”]+|["“”]+$/g, '').trim(); if (words.length < 3 || words.length > 600) return null;
  const hit = locateLoose(text, words, { near, collapseSpace: true });
  return hit.problem ? null : anchor(text, hit.from, hit.to, false);
}
const has = (s) => /[\p{L}\p{N}]/u.test(s), hidden = (s) => (s.match(/<!--|-->|%{2,}|[\uE000-\uF8FF]/g) || []).join();
/** What a change may not touch in a note: its properties, and what is hidden in it. */
export const guardedNote = (text) => { const out = []; const top = /^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/.exec(text); if (top) out.push([0, top[0].length]); out.push(...placesOf(text)); return out; };

const MADE_UP = /\[\^|\[[^\]\n]*@/;
/**
 * One change as it is kept: only what is different, with what stands around it, so that it is found again in either
 * direction. Or { problem }: 'lost' (its words are not there), 'twice', 'held' (words that are not the writer's own, or hidden).
 */
export function changeIn(text, { words, instead }, { note = false } = {}) {
  instead = plain(instead); if (hidden(instead) !== hidden(words)) return { problem: 'held' };       // nothing is hidden in the text by an agent
  if (!note && !words.trim() && MADE_UP.test(instead)) return { problem: 'held' };
  if (!words.trim()) return has(text) ? { problem: 'lost' } : has(instead) ? { before: '', words: text, after: '', at: 0, instead: instead.trim() + '\n' } : { problem: 'same' };
  const mine = plain(words).trim(), all = flat(text), i = all.indexOf(flat(mine));
  let a, b, loose = null;
  if (i >= 0) {
    if (all.indexOf(flat(mine), i + 1) >= 0) return { problem: 'twice' };
    a = i; b = i + mine.length;
  } else {
    loose = locateLoose(text, mine);
    if (loose.problem) return { problem: loose.problem };
    a = loose.from; b = loose.to;
  }
  let put = instead.trim(); const there = text.slice(a, b), first = text.lastIndexOf('\n', a - 1) + 1, end = text.indexOf('\n', b), last = end < 0 ? text.length : end;       // the paragraphs it is about: from first to last
  const curl = /[‘’“”]/.test(text);
  if (!loose && curl && !/['"]/.test(there)) put = curled(put);
  if (!loose && put) {
    const lineMask = emphasisMask(text.slice(first, last));
    const wrapping = lineMask.pairs.find((p) => first + p.openEnd === a && first + p.closeStart === b);
    if (wrapping) {
      const outer = emphasisMask(put).pairs.find((q) => q.openStart === 0 && q.closeEnd === put.length && q.ch === wrapping.ch);
      if (outer) {
        const strip = Math.min(wrapping.len, outer.len);
        put = put.slice(strip, put.length - strip);
      }
    }
  }
  const kept = note ? guardedNote(text) : guarded(text), free = (from, to) => !kept.some(([x, y]) => from < y && to > x);
  if (loose && put) {
    const mapped = mapLooseRuns(text, a, b, mine, put, loose, curl);
    if (!mapped.length) return { problem: 'same' };
    if (loose.stripEmphasis && mapped.some((r) => splitsEmphasisPair(loose.T.pairs, a + r.from, a + r.to))) {
      return { problem: 'lost' };
    }
    put = reworded(there, mapped);
  }
  if (!put) {      // whole paragraphs leave no hole, a line of a list or a verse no empty one, and a sentence no second space
    if (loose?.T?.skip && a > 0 && b < text.length && loose.T.skip[a - 1] && loose.T.skip[b] && loose.T.pair[a - 1] === b) {
      let a2 = a, b2 = b;
      while (a2 > 0 && loose.T.skip[a2 - 1] && loose.T.pair[a2 - 1] === b) a2--;
      while (b2 < text.length && loose.T.skip[b2] && loose.T.pair[b2] === a2) b2++;
      if (a2 < a && b2 > b && free(a2, b2)) { a = a2; b = b2; }
    }
    if (loose?.stripEmphasis && splitsEmphasisPair(loose.T.pairs, a, b)) {
      return { problem: 'lost' };
    }
    if (b > a && !(text.slice(first, a) + text.slice(b, last)).trim() && free(first, last)) { a = first; b = last; }      // with what sets it in, and the spaces that end a verse
    const line = a === first && b === last, top = !a || text.slice(a - 2, a) === '\n\n';
    if (top && text.slice(b, b + 2) === '\n\n') b += 2; else if (a && top && !text.slice(b).trim() && free(a - 2, a)) a -= 2; else if (line && /^\n[^\n]/.test(text.slice(b, b + 2)) && free(b, b + 1)) b += 1; else if (line && !top && free(a - 1, a)) a -= 1; else if (line && text.slice(b, b + 2) === '\n\n' && free(b, b + 2)) b += 2; else if (text[b] === ' ' && (!a || /\s/.test(text[a - 1])) && free(b, b + 1)) b += 1; else if (text[a - 1] === ' ' && (b === text.length || text[b] === '\n') && free(a - 1, a)) a -= 1;
  }
  const list = runs(text.slice(a, b), put); if (!list.length || flat(there) === flat(put)) return { problem: 'same' };
  if (loose?.stripEmphasis && list.some((r) => splitsEmphasisPair(loose.T.pairs, a + r.from, a + r.to))) {
    return { problem: 'lost' };
  }
  if (list.some((r) => kept.some(([x, y]) => (r.from === r.to ? a + r.from > x && a + r.from < y : a + r.from < y && a + r.to > x)))) return { problem: 'held' };
  if (!note && list.some((r) => MADE_UP.test(r.insert))) return { problem: 'held' };      // no source and no footnote is made up
  const x = list[0].from, y = list.at(-1).to; put = reworded(text.slice(a + x, a + y), list.map((r) => ({ ...r, from: r.from - x, to: r.to - x }))); b = a + y; a += x;
  if (!put && text.slice(a, b).includes('\n')) {
    // Keep a deleted whole line on its own line boundary when neighbouring lines share a prefix (e.g. "- ") or suffix.
    const ls = text.lastIndexOf('\n', a - 1) + 1, pre = text.slice(ls, a);
    if (pre && text.slice(a, b).endsWith('\n' + pre) && free(ls, b - pre.length)) { a = ls; b -= pre.length; }
    else {
      const nl = text.indexOf('\n', b), le = nl < 0 ? text.length : nl, suf = text.slice(b, le);
      if (suf && text.slice(a, b).startsWith(suf + '\n') && free(a + suf.length, le)) { a += suf.length; b = le; }
    }
  }
  if (!has(text.slice(a, b)) || (put && !has(put))) {      // with a word beside it there is more to know it by; but never one of another paragraph, nor of what is hidden or somebody else's
    let p = a, q = b; while (p > 0 && !has(text[p - 1])) p--; while (p > 0 && has(text[p - 1])) p--; while (q < text.length && !has(text[q])) q++; while (q < text.length && has(text[q])) q++;
    const near = (from, to) => from >= first && to <= last && has(text.slice(from, to)) && free(from, to); if (near(p, a)) { put = text.slice(p, a) + put; a = p; } else if (near(b, q)) { put += text.slice(b, q); b = q; }
  }
  return { ...anchor(text, a, b, put), instead: put };
}

const paragraphs = (text) => { const out = []; let at = 0; for (const t of text.split(/(\n\s*\n)/)) { if (t.trim()) out.push({ from: at, to: at + t.trimEnd().length, text: t.trimEnd() }); at += t.length; } return out; };
/** The paragraphs a change touches. */
const around = (text, c) => { const start = c.at + /^\s*/.exec(c.words)[0].length, end = Math.max(start, c.at + c.words.trimEnd().length), all = paragraphs(text), l = all.filter((p) => p.from <= end && p.to >= start), last = all.findLast((p) => p.from <= start) || all[0]; return l.length ? { from: l[0].from, to: l.at(-1).to } : last || { from: 0, to: text.length }; };
/** Whether a change stands in the paragraphs of these words (where they were pointed at). */
export function besideWords(text, part, asked) { const at = locate(text, part), c = changeIn(text, asked); if (at < 0 || c.problem) return true; const p = around(text, { at, words: part.words }); return c.at <= p.to && c.at + c.words.length >= p.from; }
const once = (text, part) => { const i = text.indexOf(part); return i >= 0 && text.indexOf(part, i + 1) < 0 ? i : -1; };
/** Where these paragraphs stand whole, with nothing written on to either end of them. */
const whole = (text, part) => { const i = once(text, part), l = paragraphs(text); return i >= 0 && l.some((p) => p.from === i) && l.some((p) => p.to === i + part.length) ? i : -1; };

/**
 * A change asked of the text as the agent read it (was), in the text as it stands (now). { made } when nobody has
 * written in those paragraphs since; else { waits }: their words stay, and the change is laid beside them, over what
 * stands in that place now, or without a place when nothing does.
 */
export function against(was, now, asked, kind) {
  if (was === null || was === now) { const c = changeIn(now, asked, kind); return c.problem ? c : { made: c }; }
  const then = changeIn(was, asked, kind);
  if (then.problem) { const c = then.problem === 'lost' ? changeIn(now, asked, kind) : then; return c.problem ? c : { made: c }; }    // it may have read what you wrote a moment ago
  const p = around(was, then), stood = was.slice(p.from, p.to), i = whole(now, stood), at = i + then.at - p.from, still = changeIn(now, asked, kind);
  if (i >= 0 && now.startsWith(then.words, at)) return { made: { ...anchor(now, at, at + then.words.length, then.instead), instead: then.instead } }; if (i >= 0 && !still.problem) return { made: still };
  if (!still.problem) return { waits: still };       // you wrote beside it: only its own words are proposed
  const P = paragraphs(was), N = paragraphs(now), nth = (l, from, step) => { for (let k = from; k >= 0 && k < l.length; k += step) { const j = N.findIndex((q) => q.text === l[k].text); if (j >= 0) return j; } return step < 0 ? -1 : N.length; };
  const lo = nth(P, P.findIndex((q) => q.from >= p.from) - 1, -1), hi = nth(P, P.findLastIndex((q) => q.to <= p.to) + 1, 1);
  const wished = was.slice(p.from, then.at) + then.instead + was.slice(then.at + then.words.length, p.to);
  if (hi - lo === 2) { const c = changeIn(now, { words: N[lo + 1].text, instead: wished }, kind); if (!c.problem) return { waits: c }; }
  return { waits: { ...then, place: false } };
}

/** The same change over what you made of its words, when they are not there any more and what stood on both sides of them still is; else null. */
export function standing(text, c, kind) {
  const l = c.before.slice(-24), r = c.after.slice(0, 24), i = l.trim() ? once(text, l) : 0, from = i + l.length, j = r.trim() ? text.indexOf(r, from) : text.trimEnd().length;
  if (i < 0 || j <= from || j - from > c.words.length * 2 + 200 || !has(text.slice(from, j))) return null;
  const now = changeIn(text, { words: text.slice(from, j), instead: c.instead }, kind); return now.problem ? null : now;
}

// ---- in and out ----
const swap = (text, c, from, to) => { const i = placeOf(text, c, from); return i < 0 ? null : text.slice(0, i) + to + text.slice(i + from.length); };
/** All that can be done, in whatever order it can: one change may stand in what is known of its neighbour. -> { text, done: [ids] } */
function each(text, list, one) { const done = []; let left = list; for (let more = true; more && left.length;) { more = false; left = left.filter((c) => { const next = one(text, c); if (next === null) return true; text = next; done.push(c.id); more = true; return false; }); } return { text, done }; }
const filled = (c) => !c.before && !c.after && !has(c.words);       // it was the first there was
export const putIn = (text, list) => each(text, list, (t, c) => (!filled(c) ? swap(t, c, c.words, c.instead) : has(t) ? null : c.instead));
export const takeOut = (text, list) => {
  if (list.length > 1 && list.every((c) => !filled(c))) {
    const r = turned(text, list.map((c) => ({ ...c, state: 'made' })), list.map((c) => c.id), true);
    return { text: r.text, done: r.done };
  }
  return each(text, [...list].reverse(), (t, c) => (!filled(c) ? swap(t, c, c.instead, c.words) : t.trim() === c.instead.trim() ? c.words : swap(t, c, c.instead.trim(), '')));
};
/** Where several stand at one and the same place, because nothing is left of them there, each keeps its turn: `seat`, counted from the second. */
export function seated(list, turn) { for (const x of list) { const n = list.filter((y) => y.at === x.at && turn(y) < turn(x)).length; if (n) x.seat = n; else delete x.seat; } return list; }
/**
 * Puts in, or takes out, `ids` of all the changes in one text, each with its state; and since any of them may stand beside
 * another, says of every one what stands beside it afterwards. -> { text, done: [ids], beside: Map(id -> { before, after, at, snap }) }
 */
export function turned(text, all, ids, back) {
  const it = [...all].sort((a, b) => a.at - b.at || (a.seat || 0) - (b.seat || 0)).map((c, k) => ({ c, k, now: c.state === 'made' ? c.instead : c.words, at: -1, left: ids.includes(c.id) })), done = []; if (back) it.reverse();
  const find = (x) => { if (!filled(x.c)) x.at = placeOf(text, x.c, x.now); else if (x.c.state !== 'made' ? !has(text) : text.trim() === x.c.instead.trim()) Object.assign(x, { at: 0, now: text }); else if (x.c.state === 'made') { x.now = x.c.instead.trim(); x.at = placeOf(text, x.c, x.now); } };
  for (let more = true; more;) {
    more = false; for (const x of it) if (x.at < 0) find(x);
    for (const x of it) if (x.left && x.at >= 0) {
      const to = !back ? x.c.instead : filled(x.c) && x.now !== text ? '' : x.c.words, end = x.at + x.now.length, by = to.length - x.now.length; text = text.slice(0, x.at) + to + text.slice(end);
      for (const y of it) if (y !== x && y.at >= 0) { if (y.at >= end && !(y.at === x.at && !y.now && y.k < x.k)) y.at += by; else if (y.at + y.now.length > x.at) y.at = -1; }
      Object.assign(x, { now: to, left: false, c: { ...x.c, state: back ? 'back' : 'made' } }); done.push(x.c.id); more = true;
    }
  }
  const found = seated(it.filter((x) => x.at >= 0), (x) => x.k);
  return { text, done, beside: new Map(found.filter((x) => !filled(x.c)).map((x) => { const other = x.c.state === 'made' ? x.c.words : x.c.instead; const { before, after, at, tr } = anchor(text, x.at, x.at + x.now.length, other); return [x.c.id, { before, after, at, ...(tr && { tr }), seat: x.seat }]; })) };
}
/** Whether these words (its own, or those it took the place of) stand there with exactly what stood on both sides of them. */
export const standsAs = (text, c, words) => {
  const from = words === c.instead ? c.words : c.instead;
  const tr = traceAnchorFor(c, from);
  if (tr) return carryTraceStandsAs(tr, text, words);
  return known(c).some((k) => { const l = k.before.slice(-24), r = k.after.slice(0, 24), whole = l + words + r; if (!has(whole)) return false; const i = once(text, whole); return i >= 0 && (l.length === 24 || i === 0) && (r.length === 24 || i + whole.length === text.length); });
};

/** Laid into the text by their places, which were all found in it; `to` is where each stands afterwards. Of two that cross, the second is not made. */
export function layIn(text, list) {
  const sorted = [...list].sort((a, b) => a.at - b.at || a.words.length - b.words.length), done = [], crossed = [], ends = (c) => c.at + c.words.length;
  // The last paragraph goes with the empty line before it, any other with the one after it, and so do the lines of a list with their break and sentences with their space. When both go, that gap is only one: those before the last take the one before them too, or the last leaves it.
  const share = (c) => {
    const gap = c.instead ? '' : /^(?:\n\n|\n| )/.exec(c.words)?.[0] || '', g = gap.length, goes = (d) => !d.instead && d.words.endsWith(gap); if (!gap || ends(done.at(-1)) !== c.at + g || !goes(done.at(-1))) return null;
    let k = done.length - 1; while (k > 0 && ends(done[k - 1]) === done[k].at && goes(done[k - 1])) k--; const at = done[k].at - g; if (at < 0 || text.slice(at, at + g) !== gap || (k > 0 && ends(done[k - 1]) > at)) return { ...c, ...anchor(text, c.at + g, ends(c), c.instead) };
    for (; k < done.length; k++) done[k] = { ...done[k], ...anchor(text, done[k].at - g, ends(done[k]) - g, done[k].instead) }; return c;
  };
  for (const c of sorted) { const it = done.length && c.at < ends(done.at(-1)) ? share(c) : c; if (it) done.push(it); else crossed.push(c); }
  let out = text, more = 0; for (const c of [...done].reverse()) out = out.slice(0, c.at) + c.instead + out.slice(c.at + c.words.length);
  const beside = done.map(({ now, ...c }) => { const at = c.at + more; more += c.instead.length - c.words.length; const { before, after, tr } = anchor(out, at, at + c.instead.length, c.words); return { ...c, to: at, now: { before, after, at, ...(tr && { tr }) } }; }); return { text: out, done: beside, crossed };
}
/** Whether so much would go that you should see it first: the chapter, half of it, or more than two hundred words. */
const A_PASSAGE = 25;
/** More than a sentence goes, and little or nothing comes in its place. */
const ENDS = /(?<!(?:^|[^\p{L}])(?:[A-HJ-Z]|Mrs?|Ms|Dr|St|Prof|Sr|Jr))[.!?…]+["'”’»)\]*_]*(?=\s+[^\p{Ll}\s]|\s*$)/gu, one = (s) => flat(s).replace(/\s+/g, ' ').trim();
/** What goes out of a text with a change, and is neither said in other words nor only moved: { words, sentences }. */
export function cutBy(words, instead) {
  const cut = { words: 0, sentences: 0 }, now = one(instead);
  for (const r of runs(words, instead)) { const out = words.slice(r.from, r.to), gone = wordsIn(out), put = wordsIn(r.insert), ends = (out.match(ENDS) || []).length; if (put * 3 >= gone || (gone < 6 && !ends) || now.includes(one(out))) continue; cut.words += gone - put; cut.sentences += ends; }
  return cut;
}
/** More than a sentence, all of these together. */
export const takesOut = (cuts) => cuts.reduce((n, c) => n + c.words, 0) >= A_PASSAGE || cuts.reduce((n, c) => n + c.sentences, 0) > 1;
export function tooMuch(before, after) { const a = wordsIn(before), b = wordsIn(after); return (a > 0 && !b) || a - b > LARGE_DELETE_WORDS || (a > 40 && b < a / 2); }
