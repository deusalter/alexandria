// A scan is a picture of every page with the words a machine read off it underneath. Sizes in it are guesses and letters are
// misread, so nothing here goes by size alone: a running head is known by standing where its neighbours stand and saying
// nearly what they say, a chapter by its number in the row of numbers or by the heads that follow it.
import { collapseProseWhitespace, romanToInt, wordNumberToInt, SCENE_BREAK_TEXT_RE } from './common.mjs';

const median = (list) => { const s = list.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
const lettersOf = (text) => text.toLowerCase().replace(/[^\p{L}]+/gu, '');

/** Whether the pages are pictures with their words underneath, asked of a few of them. */
export async function isScan(doc, { OPS, Util }) {
  const n = doc.numPages, asked = [...new Set([0.2, 0.35, 0.5, 0.65, 0.8].map((at) => Math.min(n, Math.max(1, Math.round(n * at)))))];
  let scans = 0, withWords = 0;
  for (const at of asked) {
    const page = await doc.getPage(at), { width, height } = page.getViewport({ scale: 1 });
    const { fnArray, argsArray } = await page.getOperatorList().catch(() => ({ fnArray: [], argsArray: [] }));
    let m = [1, 0, 0, 1, 0, 0], hidden = false, words = false, covered = 0, over = 0;
    const stack = [];
    fnArray.forEach((fn, i) => {
      if (fn === OPS.save) stack.push(m);
      else if (fn === OPS.restore) m = stack.pop() || m;
      else if (fn === OPS.transform) m = Util.transform(m, argsArray[i]);
      else if (fn === OPS.setTextRenderingMode) hidden ||= argsArray[i][0] === 3;
      else if (fn === OPS.showText) words = true;
      else if (fn === OPS.paintImageXObject || fn === OPS.paintImageMaskXObject) { const area = Math.abs(m[0] * m[3] - m[1] * m[2]); covered += area; if (words) over += area; }
    });
    if (!words) continue;
    withWords++;
    if ((hidden ? covered : over) >= width * height * 0.8) scans++;
  }
  return scans > 0 && scans * 2 > withWords;
}

// The lines of a page as rows from top to bottom: a head and its number are often read as two lines side by side.
function rowsOf(page) {
  const rows = [];
  for (const line of page.lines.slice().sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && line.y - row.y <= Math.max(2, Math.min(line.height, row.height) * 0.45)) { row.lines.push(line); row.height = Math.max(row.height, line.height); } else rows.push({ lines: [line], y: line.y, height: line.height });
  }
  for (const row of rows) {
    row.lines.sort((a, b) => a.x0 - b.x0);
    row.text = collapseProseWhitespace(row.lines.map((l) => l.text).join(' '));
    row.x0 = row.lines[0].x0;
    row.x1 = Math.max(...row.lines.map((l) => l.x1));
    row.at = row.y / page.height;
    row.letters = lettersOf(row.text);
  }
  return rows;
}

/** How alike two readings are, from 0 to 1, by the pairs of letters they share. */
export function likeness(a, b) {
  if (a.length < 2 || b.length < 2) return a === b && a ? 1 : 0;
  const pairs = new Map();
  for (let i = 1; i < a.length; i++) pairs.set(a.slice(i - 1, i + 1), (pairs.get(a.slice(i - 1, i + 1)) || 0) + 1);
  let same = 0;
  for (let i = 1; i < b.length; i++) { const p = b.slice(i - 1, i + 1), left = pairs.get(p) || 0; if (left) { same++; pairs.set(p, left - 1); } }
  return (2 * same) / (a.length + b.length - 2);
}

// "i6", "lo", "2o6" and "24°" are how a machine reads 16, 10, 206 and 240.
const DIGIT = { o: 0, O: 0, Q: 0, D: 0, '°': 0, i: 1, I: 1, l: 1, L: 1, '|': 1, '!': 1, T: 1, z: 2, Z: 2, S: 5, s: 5, b: 6, G: 6, B: 8, g: 9, q: 9 };
function numberIn(token) {
  if (!token || token.length > 5 || !/^[\doOQD°iIlL|!TzZSsbGBgq]+$/.test(token) || (!/\d/.test(token) && token.length > 3)) return null;
  const n = Number([...token].map((c) => DIGIT[c] ?? c).join(''));
  return n > 0 && n < 5000 ? n : null;
}
const ROMAN = [[100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
const toRoman = (n) => { let s = ''; for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v; } return s; };
const isRoman = (s) => { const n = romanToInt(s); return n && n < 200 && toRoman(n) === s.toUpperCase() ? n : null; };

/** The numbers printed on the pages, by what the heads and feet of their neighbours say: page index -> label. */
function printedNumbers(tops, feet) {
  const said = tops.map((rows, i) => {
    const at = [];
    for (const row of [...rows, ...feet[i].slice(-1)]) {
      const words = row.text.split(' ');
      if (row.text.length > 90) continue;
      for (const w of new Set([words[0], words.at(-1)])) {
        const bare = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}°]+$/gu, ''), n = numberIn(bare), r = isRoman(bare);
        if (n) at.push(`1:${i - n}`);
        if (r) at.push(`r:${i - r}`);
      }
    }
    return new Set(at);
  });
  const sure = said.map((own, i) => {
    let best = null, most = 2;
    for (const o of own) {
      let votes = 0;
      for (let j = Math.max(0, i - 6); j <= i + 6 && j < said.length; j++) if (said[j].has(o)) votes++;
      if (votes > most) { most = votes; best = o; }
    }
    return best;
  });
  const labels = sure.map(() => ''), write = (i, o) => { const n = i - Number(o.slice(2)); if (n > 0) labels[i] = o[0] === 'r' ? toRoman(n).toLowerCase() : String(n); };
  let last = -1;
  sure.forEach((o, i) => {
    if (!o) return;
    if (last >= 0 && sure[last] === o) for (let j = last + 1; j < i; j++) write(j, o);
    else {
      // The first page of a chapter carries no number, and neither does the first of the book.
      for (let j = i - 1; j > last && i - j <= 2; j--) write(j, o);
      if (last >= 0 && sure[last][0] === 'r' && o[0] === '1' && i - last <= 10) for (let j = last + 1; j < i && !labels[j]; j++) write(j, sure[last]);
    }
    write(i, o);
    last = i;
  });
  return labels;
}

const UNITS = 'chapter lecture book part section letter canto essay act discourse stave'.split(' ');
// "CHAPTEE XI", "CHAPTER ILI.", "LECTURES IV AND V": the word for a part of a book and what stands for its number.
function unitOf(text) {
  const m = /^[^\p{L}\p{N}]{0,4}(\p{Lu}\p{L}{2,8})[.,:]?\s+(.{1,80})$/u.exec(text);
  if (!m) return null;
  const word = m[1].toLowerCase();
  const unit = UNITS.find((u) => word === u || word === `${u}s` || (u.length > 5 && Math.abs(word.length - u.length) <= 1 && word[0] === u[0] && likeness(word, u) >= 0.6));
  if (!unit) return null;
  // "CHAPTER I. Of the Bridge", "CHAPTER I. — OF THE BRIDGE", and 'CHAPTER III: "THE WINTER"' say the title in the same line.
  const said = /^([\p{L}\p{N}|!-]{1,12})\s*(?:[.:]\s*[—–-]\s*|[.:]\s+|\s?[—–]\s*|\s-\s*)(["'“‘]?\p{Lu}.{2,})$/u.exec(m[2]), titled = said && (isNumbered(said[1]) || /^\p{Lu}{1,2}$/u.test(said[1]));
  if (!titled && m[2].length > 40) return null;
  return { unit: unit[0].toUpperCase() + unit.slice(1), many: word.endsWith('s') && word !== unit, number: titled ? said[1] : m[2], title: titled ? said[2] : '' };
}

const LIKE_A_NUMBER = /^\W*(?:\d{1,3}|[IVXLCivxlcmnHYUTKJj1|!\s]{1,9})\W*$/;
const isNumbered = (text) => LIKE_A_NUMBER.test(text) || Boolean(wordNumberToInt(text.replace(/\W+$/, '')));
// What a number was before it was misread, given the one before it. An unlikely one is not guessed at.
const MISREAD = { l: 'I', L: 'I', 1: 'I', i: 'I', '|': 'I', '!': 'I', T: 'I', t: 'I', j: 'I', J: 'I', n: 'II', H: 'II', m: 'III', U: 'II', u: 'II', Y: 'V', y: 'V', v: 'V', x: 'X', K: 'X' };
const oneOff = (a, b) => {   // the same but for one letter
  let i = 0, j = 0;
  while (i < a.length && a[i] === b[i]) i++;
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
};
function numeral(raw, before = 0, after = null) {
  const said = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), s = said.replace(/[^\p{L}\p{N}|!]+/gu, '');
  if (!s || s.length > 9) return null;
  const clear = /^\d+$/.test(said) ? Number(said) : isRoman(said) ?? wordNumberToInt(said);
  if (clear === before + 1) return clear;
  const meant = [...s].map((c) => MISREAD[c] ?? c).join('').toUpperCase(), n = isRoman(meant), next = before + 1;
  if (n === next || (!clear && oneOff(meant, toRoman(next)) && (n === null || after === next + 1))) return next;
  return [clear, n].find((x) => x > before && x <= before + 8) ?? ([clear, n].includes(1) ? 1 : null);
}
const numbersOf = (u, before, after) => {
  if (!u.many) return [numeral(u.number, before, after)];
  const out = [];
  for (const part of u.number.split(/\s*(?:,|&|\band\b)\s*/i).filter(Boolean)) out.push(numeral(part, out.at(-1) ?? before));
  return out;
};

const KNOWN_PART = /^(?:the\s+)?(?:contents|table of contents|preface|editorial preface|author'?s preface|foreword|introduction|introductory|prologue|epilogue|conclusion|appendi(?:x|ces)|bibliography|notes|glossary|(?:general )?index(?: of [\p{L} ]+)?|list of [\p{L} ]+)[\s.,:;'"^*]*$/iu;
const upperShare = (text) => { const all = text.match(/\p{L}/gu) || []; return all.length ? all.filter((c) => c !== c.toLowerCase()).length / all.length : 0; };
// Words, and not what a machine makes of a stain or a drawing.
const isWords = (text) => (text.match(/\p{L}/gu) || []).length >= 4 && (text.match(/[\p{L}\s.,'’—-]/gu) || []).length / text.length >= 0.88 && /(?=\p{L}*[aeiouyàâäáéèêëíìîïóòôöúùûüæœAEIOUYÀÂÄÁÉÈÊËÍÌÎÏÓÒÔÖÚÙÛÜÆŒ\u0370-\uffff])\p{L}{3,}/u.test(text);

/**
 * Takes the running heads, the page numbers and what a foot repeats out of the pages of a scan, writes each page's printed
 * number on it, marks the lines that are headings (`line.scanLevel`, 0 for all others), and finds where the parts of the
 * book begin: [{ page, line, label, title, depth }] in their order, or [] when nothing in it can be trusted.
 */
export function readScan(pages, pdfLabels, droppedOut = null) {
  const rows = pages.map(rowsOf), step = median(rows.flatMap((r) => r.slice(1).map((x, i) => x.y - r[i].y).filter((d) => d > 4 && d < 35))) || 12;
  const tops = rows.map((r) => r.slice(0, 4).filter((x) => x.at <= 0.22)), feet = rows.map((r) => r.slice(-2).filter((x) => x.at >= 0.8));
  const near = (i, reach, fn, times = 1) => { for (let j = Math.max(0, i - reach); j <= i + reach && j < pages.length; j++) if (j !== i && fn(j) && !--times) return true; return false; };

  // The numbers a scan's file gives its pages were read by a machine too ("4" for "iv"): what its neighbours bear out goes first.
  const read = printedNumbers(tops, feet), mostly = read.filter(Boolean).length > pages.length / 2;
  const nearest = (i, d) => { for (let j = i + d; read[j] !== undefined; j += d) if (/^\d/.test(read[j])) return Number(read[j]); return null; };
  const labels = read.map((l, i) => {
    const given = String(pdfLabels?.[i] || '').trim();
    return l || (!mostly || (nearest(i, -1) !== null && nearest(i, -1) < given && given < (nearest(i, 1) ?? Infinity)) ? given : '');
  });
  pages.forEach((p, i) => { p.printed = labels[i]; p.pageLabel = labels[i] || String(p.page); });

  // Nothing that may be a line of the text is ever taken for a head, nor any head that has one above it.
  const lineLength = median(rows.flatMap((r, i) => r.filter((x) => x.x1 - x.x0 > pages[i].width * 0.6).map((x) => x.text.length))) || 60;
  const prose = (row) => {
    const words = row.text.split(' '), long = words.filter((w) => /\p{L}{4}/u.test(w));
    return row.text.length >= lineLength * 0.5 && words.length >= 5 && upperShare(row.text) < 0.5 && long.filter((w) => /^\P{L}*\p{Ll}/u.test(w)).length * 2 >= long.length;
  };
  const gapOf = (i, row) => (rows[i][rows[i].indexOf(row) + 1]?.y ?? Infinity) - row.y;
  const left = (i) => median(rows[i].filter((r) => r.x1 - r.x0 > pages[i].width * 0.5).map((r) => r.x0)) || pages[i].width;
  const apart = (row, i) => row.x0 - left(i) > pages[i].width * 0.15 || gapOf(i, row) >= step * 1.25;   // "To." can be the end of a sentence
  const above = (i, row) => rows[i].slice(0, rows[i].indexOf(row));
  const isLabel = (w, i) => Boolean(labels[i]) && (w.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase() === labels[i] || numberIn(w.replace(/[^\p{L}\p{N}°|!]+/gu, '')) === Number(labels[i]));
  const edges = (row) => [row.text.split(' ')[0], row.text.split(' ').at(-1)];
  // The heads that are certain: they say what a neighbour's says, in the same place, or bear the number of their page.
  // "To" and "is" can be 10 and 15, and a short line of the text can be there twice: these wait for the others (below).
  const bears = (row, i) => row.text.length <= 90 && !prose(row) && edges(row).some((w) => isLabel(w, i) && (/\d/.test(w) || (row.lines.some((l) => l.text === w) && (row.lines.length > 1 || apart(row, i))) || upperShare(row.text) >= 0.6));
  const alike = (row, i) => row.letters.length >= 4 && !(row.at > 0.12 && unitOf(row.text)) && (row.letters.length >= 8 || upperShare(row.text) >= 0.6) && near(i, 6, (j) => tops[j].some((x) => (Math.abs(x.at - row.at) <= 0.04 && likeness(x.letters, row.letters) >= 0.6) || (rows[i][0] === row && row.at < x.at && rows[i].filter(prose).length >= 4 && likeness(x.letters, row.letters) >= 0.75)), prose(row) ? 3 : 1);   // two pages can begin alike; what might be text is a head only where it stands again and again
  const heads = tops.map((own, i) => own.find((row) => (bears(row, i) || alike(row, i)) && !above(i, row).some(prose)) || null);
  // "CHAPTER V." and "CHAPTER VI." stand alike too, but lower than the heads do. (Higher is a page that was cut closer.)
  const usual = (i) => { const at = []; for (let j = Math.max(0, i - 8); j <= i + 8 && j < pages.length; j++) if (heads[j]) at.push(heads[j].at); return at.length >= 3 ? median(at) : null; };
  heads.map((h, i) => (h && usual(i) !== null && h.at - usual(i) > 0.05 ? i : -1)).forEach((i) => { if (i >= 0) heads[i] = null; });
  const certain = heads.map((h, i) => (h ? { at: h.at, gap: gapOf(i, h) / pages[i].height, letters: h.letters } : null));
  const full = rows.filter((r) => r.length >= 5).length, hasHeads = certain.filter(Boolean).length >= Math.max(3, full * 0.3);
  const gap = median(certain.filter(Boolean).map((c) => c.gap).filter(Number.isFinite));
  if (hasHeads) {
    pages.forEach((page, i) => {
      let head = heads[i];
      if (!head) {
        // One too garbled to be known by its words stands in the same place, as far from the text. A title page has none.
        const at = usual(i);
        if (at !== null && rows[i].filter((r) => r.x1 - r.x0 > page.width * 0.6).length >= 4) head = tops[i].find((row) => Math.abs(row.at - at) <= gap * 0.4 && gapOf(i, row) >= Math.max(gap * page.height * 0.7, step * 1.25) && !above(i, row).some(prose) && (!prose(row) || edges(row).some((w) => /\d/.test(w) && isLabel(w, i)))) || null;
      }
      if (!head) return;
      const gone = new Set(rows[i].splice(0, rows[i].indexOf(head) + 1).flatMap((r) => r.lines));   // and the stains above it
      page.lines = page.lines.filter((l) => !gone.has(l));
      rows[i].head = head;
    });
  }
  pages.forEach((page, i) => {
    const gone = new Set();
    for (const row of feet[i].slice().reverse()) {
      // "is." can end a page, on page 15 too: a number read as letters stands apart from the text.
      const number = row.text.length <= 8 && isLabel(row.text, i) && (/\d/.test(row.text) || row.x0 - left(i) > pages[i].width * 0.15 || row.y - (rows[i][rows[i].indexOf(row) - 1]?.y ?? -Infinity) >= step * 1.25);
      // "Digitized by …" stands under page after page. A note that names the same book as the one before it does not.
      let near = 0, same = 0;
      for (let j = Math.max(0, i - 4); j <= i + 4 && j < pages.length; j++) if (j !== i && feet[j].length) { near++; if (feet[j].some((x) => Math.abs(x.at - row.at) <= 0.03 && likeness(x.letters, row.letters) >= 0.7)) same++; }
      if (!number && !(row.letters.length >= 6 && same >= 3 && same > near / 2)) break;
      for (const l of row.lines) gone.add(l);
    }
    if (!gone.size) return;
    page.lines = page.lines.filter((l) => !gone.has(l));
    rows[i].splice(0, rows[i].length, ...rows[i].filter((r) => !gone.has(r.lines[0])));
  });

  // Where the lines of the text begin and end, page by page.
  const column = rows.map((_, i) => {
    // A left page and a right one stand differently; a page of an index or a picture says nothing, so those around it are asked.
    const wide = [];
    for (let d = 0; d <= 24 && wide.length < 20; d += 2) for (const j of d ? [i - d, i + d] : [i]) wide.push(...(rows[j] || []).filter((x) => x.lines.length === 1 && x.x1 - x.x0 > pages[j].width * 0.6));
    return wide.length ? { x0: median(wide.map((x) => x.x0)), x1: median(wide.map((x) => x.x1)) } : { x0: 0, x1: pages[i].width };
  });
  const centred = (row, i) => Math.abs((row.x0 + row.x1) / 2 - (column[i].x0 + column[i].x1) / 2) <= (column[i].x1 - column[i].x0) * 0.09;
  const alone = (r, k) => (k === 0 || r[k].y - r[k - 1].y >= step * 1.45) && (k === r.length - 1 || r[k + 1].y - r[k].y >= step * 1.3);

  for (const p of pages) for (const l of p.lines) l.scanLevel = 0;
  const mark = (row, level, group) => { for (const l of row.lines) { l.scanLevel = level; l.scanGroup = group; } };
  rows.forEach((r, i) => r.forEach((row, k) => {
    if (row.text.length <= 90 && centred(row, i) && alone(r, k) && ((isWords(row.text) && upperShare(row.text) >= 0.85) || isRoman(row.text.replace(/\W+$/, '')))) mark(row, 3, row);
  }));

  // A head all through the book is the book's own name, and no chapter's.
  const headed = (r) => Boolean(r.head) && r.head.letters.length > 1 && !(r.head.text.length <= 8 && (numberIn(r.head.text.replace(/[^\p{L}\p{N}]+/gu, '')) || isRoman(r.head.text.replace(/\W+/g, ''))));
  const allThrough = (letters) => { const at = certain.flatMap((c, i) => (c && likeness(c.letters, letters) >= 0.75 ? [i] : [])); return at.length > 2 && at.at(-1) - at[0] > pages.length * 0.6; };
  const found = [], bare = [];
  rows.forEach((r, i) => {
    const inside = r.filter((row) => unitOf(row.text)).length > 2 || [r.head, ...r.slice(0, 3)].some((row) => row && /contents/i.test(row.text) && row.text.length < 40);   // a table of contents
    const wide = r.filter((row) => row.x1 - row.x0 > (column[i].x1 - column[i].x0) * 0.85).length;
    r.forEach((row, k) => {
      const top = k <= 3 && !headed(r), u = !inside && row.text.length <= 90 && (centred(row, i) || (top && (/^\W*\p{Lu}{4}/u.test(row.text) || (unitOf(row.text)?.title && row.x1 - row.x0 < (column[i].x1 - column[i].x0) * 0.9)))) && unitOf(row.text);
      if (u && u.number.split(/\s*(?:,|&|\band\b)\s*/i).every((x) => !x || u.title || isNumbered(x)) && (top ? row.at > 0.1 : alone(r, k))) { found.push({ i, k, row, u }); return; }
      const known = KNOWN_PART.test(row.text) && (!inside || /contents/i.test(row.text));
      if (!headed(r) && k <= (known ? 5 : 2) && row.at >= 0.12 && centred(row, i) && isWords(row.text) && !allThrough(row.letters) && found.at(-1)?.i !== i) {
        const follows = hasHeads && !inside && wide >= 3 && [1, 2, 3, 4, 5, 6].filter((d) => rows[i + d]?.head && likeness(rows[i + d].head.letters, row.letters) >= 0.75).length >= (labels[i] ? 1 : 2);
        const said = found.at(-1)?.known && i - found.at(-1).i <= 3 && likeness(found.at(-1).row.letters, row.letters) >= 0.8;   // a leaf with only the word, and the word again
        if ((known || follows) && !said) found.push({ i, k, row, known });
        return;
      }
      if (/^[IVXLHUTYin1l]{1,6}[\s.,:]*$/.test(row.text) && centred(row, i) && alone(r, k)) bare.push({ i, k, row, bare: true });
    });
  });

  // Numbers alone are chapters only in a book that names its parts in no other way, and only when they count from one.
  if (found.filter((f) => !f.known).length < 2) {
    const run = []; let n = 0;
    for (const b of bare) { const x = numeral(b.row.text, n); if (x && x > n && x <= n + 2) { n = x; run.push({ ...b, n }); } }
    if (run.length >= 3 && run[0].n <= 2) found.push(...run);
    found.sort((a, b) => a.i - b.i || a.k - b.k);
  }

  const last = {}, openings = [];
  // A part holds the chapters, unless the parts come after the first of them and count from one again and again.
  const units = found.filter((f) => f.u), first = (test) => units.findIndex((f) => test(f.u.unit)), isOther = (x) => !/^(?:Book|Part)$/.test(x);
  const small = first(isOther) >= 0 && first((x) => x === 'Part') > first(isOther) && units.filter((f) => f.u.unit === 'Part' && numeral(f.u.number) === 1).length > 1;
  const outer = (x) => x === 'Book' || (x === 'Part' && !small), deep = units.some((f) => outer(f.u.unit)) && units.some((f) => !outer(f.u.unit));
  let inside = false;
  for (const [at, f] of found.entries()) {
    const r = rows[f.i], own = openings.at(-1);
    if (own && own.page === pages[f.i].page && own.rows.has(f.row)) continue;   // the title under "CHAPTER V."
    const taken = new Set([f.row]);
    let label = '', title = '', depth = 0;
    if (f.u || f.bare) {
      const unit = f.u?.unit || 'Chapter', after = found.slice(at + 1).find((x) => x.u?.unit === unit)?.u, ns = f.u ? numbersOf(f.u, last[unit] || 0, after && isRoman(after.number.replace(/^\W+|\W+$/g, ''))) : [f.n];
      if (ns.every(Boolean)) { last[unit] = ns.at(-1); label = `${unit}${ns.length > 1 ? 's' : ''} ${ns.length > 1 ? `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}` : ns[0]}`; }
      if (outer(unit)) { inside = true; for (const k of Object.keys(last)) if (k !== unit) delete last[k]; } else if (deep && inside) depth = 1;
      if (small && unit === 'Part') depth++; else if (small) delete last.Part;
      const under = [];
      for (let k = f.k + 1; k < r.length && under.length < 4; k++) {
        const row = r[k], capitals = upperShare(row.text) >= 0.55, words = row.text.split(' ').filter((w) => w.length > 3);
        if (under.length && row.y - under.at(-1).y > Math.max(step, under.at(-1).height) * 1.75) break;
        // A title in the line of the number can go on under it, from the same edge: "The Paradoxes of Chris-", "tianity".
        const goes = Boolean(f.u?.title) && Math.abs(row.x0 - f.row.x0) <= pages[f.i].width * 0.02 && row.x1 < f.row.x1, broken = goes && /\p{L}-$/u.test((under.at(-1) || f.row).text);
        if (!(centred(row, f.i) || goes) || !isWords(row.text) || unitOf(row.text) || !(capitals || broken || (row.x1 - row.x0 < (column[f.i].x1 - column[f.i].x0) * 0.8 && words.length && words.every((w) => /^\P{L}*\p{Lu}/u.test(w)) && !/[,;]$/.test(row.text)))) break;
        under.push(row); taken.add(row);
      }
      title = [label ? f.u?.title : f.u?.title && f.row.text, ...under.map((x) => x.text)].filter(Boolean).join(' ').replace(/(\p{L})- (?=\p{Ll})/gu, '$1');
    } else title = f.row.text;
    for (const row of taken) mark(row, depth + 1, taken);   // "CHAPTER V." and its title are one heading
    title = title
      .replace(/^[^\p{L}\p{N}("'‘“]+|[\s.,:;*^]+$/gu, '')
      .replace(/^([“"‘'])(.+?)[”"’']$/u, '$2')
      .replace(/^[^\p{L}\p{N}("'‘“]+|[\s.,:;*^'"]+$/gu, '')
      .slice(0, 160);
    openings.push({ page: pages[f.i].page, line: f.row.lines[0], label, title: title || label || f.row.text, depth, rows: taken, chapter: !f.known });
  }
  const noWord = (w, i, keepFirst = '') => {
    const bare = w.replace(/[^\p{L}\p{N}]+/gu, '');
    if (keepFirst && bare.toLowerCase() === keepFirst) return false;
    return !/\p{L}{2}/u.test(bare) || /^[[(]|\d/.test(w) || isLabel(bare, i) || Boolean(isRoman(bare));
  };
  openings.forEach((o, k) => {
    // The title was read once, over the chapter, and once more on every other page of it: what most of them say is right.
    // Unless the contents say it as it stands: a head can be misread the same way every time.
    const said = new Map(), own = lettersOf(o.title);
    const leadWord = /^\p{L}(?=\s)/u.exec(o.title)?.[0]?.toLowerCase() || '';
    const borneOut = rows.slice(0, openings.find((x) => x.chapter)?.page - 1 || 0).some((r) => r.some((row) => row.letters === own && !o.rows.has(row)));
    for (let i = o.page; i < (openings[k + 1]?.page ?? pages.length + 1) - 1; i++) {
      const words = (rows[i].head?.text || '').split(' ');
      while (words.length && noWord(words[0], i, leadWord)) words.shift();
      while (words.length && noWord(words.at(-1), i)) words.pop();
      const text = words.join(' ').replace(/[\s.,:;*^'"]+$/, ''), letters = lettersOf(text);
      if (letters && (likeness(letters, own) >= 0.7 || oneOff(letters, own)) && Math.abs(letters.length - own.length) <= Math.max(1, own.length * 0.1)) said.set(letters, { text, n: (said.get(letters)?.n || 0) + 1 });
    }
    const best = [...said].sort((a, b) => b[1].n - a[1].n)[0];
    if (best && !borneOut && best[0] !== own && best[1].n >= 3 && best[1].n > (said.get(own)?.n || 0)) o.title = upperShare(o.title) >= 0.85 ? best[1].text.toUpperCase() : best[1].text;
  });
// A normal word has at least 4 letters in ordinary case (lowercase, Title-case, or ALL-CAPS)
// without a 3+-letter repeated smear like "mmmmm" or alternating OCR case like "JUyLhX".
const CLEAN_WORD_RE = /^(?:\p{Lu}?\p{Ll}{3,}|\p{Lu}{4,}|\p{Lo}{2,})$/u;
const hasCleanWord = (text, minWords = 1) => {
  const words = text.split(/[\s.,;:'"“”‘’?!()[\]—–-]+/).filter(Boolean);
  let count = 0;
  for (const w of words) {
    if (/(.)\1\1/u.test(w)) continue;
    if (CLEAN_WORD_RE.test(w)) {
      count++;
      if (count >= minWords) return true;
    }
  }
  return false;
};

// Never drop plain words in any script, numbers, scene breaks/ornaments, or balanced math/quotes.
const PLAIN_WORD_OR_NUM_RE = /^["'“‘«(\[]*[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*[.,!?;:'"”’»)\]]*$/u;
const BREAK_OR_ORNAMENT_RE = /^(?:[*~•·—–\-_=§⁂?!.()\[\]\s]{1,16})$/;
const hasBalancedPairs = (s) => {
  const pairs = [['(', ')'], ['[', ']'], ['{', '}'], ['<', '>']];
  let matched = false;
  for (const [o, c] of pairs) {
    let depth = 0;
    for (const ch of s) {
      if (ch === o) { depth++; matched = true; }
      else if (ch === c) { if (depth === 0) return false; depth--; }
    }
    if (depth !== 0) return false;
  }
  const bars = (s.match(/\|/g) || []).length;
  if (bars > 0 && bars % 2 === 0) matched = true;
  return matched;
};
const isMathLike = (s) =>
  /[=<>+\-*/]/.test(s) &&
  (/\^[0-9{]/.test(s) || /_[0-9{]/.test(s) || hasBalancedPairs(s) || /\b[a-zA-Z]\s*=\s*/.test(s));

// Unmistakable OCR stain/endpaper gibberish ONLY on prose-free leaves:
// requires several signs of noise together and never drops plain words, numbers, breaks, or math.
function isScanNoiseLine(text, isBoardOrEndpaper) {
  const s = String(text || '').trim();
  if (!s) return true;
  if (SCENE_BREAK_TEXT_RE.test(s)) return false;
  if (PLAIN_WORD_OR_NUM_RE.test(s)) {
    // Only a lowercase vertical-stroke paper-grain smear (e.g. "mmuimmmmmimi") on a board/endpaper leaf.
    if (
      isBoardOrEndpaper &&
      s.length >= 10 &&
      s === s.toLowerCase() &&
      /^[ilmnuvw]+$/.test(s) &&
      /([ilmnuvw])\1{4,}/.test(s)
    ) {
      return true;
    }
    return false;
  }
  if (BREAK_OR_ORNAMENT_RE.test(s)) return false;
  if (isMathLike(s) || hasBalancedPairs(s)) return false;
  if (hasCleanWord(s, 1)) return false;

  // Require at least two independent noise signals together.
  let signals = 0;
  if (/\^(?![0-9{])|\\/.test(s)) signals++;                   // non-math caret or backslash stain
  if (/[a-z][A-Z]/.test(s)) signals++;                         // alternating mid-word OCR case ("JUyLhX", "r^Yf")
  if (/[•¬`~]/.test(s)) signals++;                             // OCR stain glyph
  const distinctJunk = new Set((s.match(/[\^\\/`•¬~'"{}[\]<>]/g) || []));
  if (distinctJunk.size >= 2) signals++;                       // mixed junk punctuation/symbols
  if (!/[\p{L}\p{N}]/u.test(s) && isBoardOrEndpaper) signals++; // stray non-break symbol on an endpaper
  return signals >= 2;
}

  const trusted = openings.filter((o) => o.chapter).length >= 2 ? openings : [];
  for (const o of trusted) for (const row of o.rows) for (const l of row.lines) l.opens = o;
  for (const o of openings) delete o.rows;

  // Locate the first and last leaves with prose. In the middle of prose nothing is dropped, ever.
  const hasProse = (page) =>
    page.lines.some((l) => l.opens || l.scanLevel > 0 || l.table || hasCleanWord(l.text || '', 2));
  const isProseLeaf = (page) => {
    let proseLines = 0;
    for (const l of page.lines) {
      if (l.opens || l.scanLevel > 0 || l.table) return true;
      if (hasCleanWord(l.text || '', 3)) proseLines++;
    }
    return proseLines >= 2;
  };
  const firstProseIdx = pages.findIndex(isProseLeaf);
  const lastProseIdx = pages.findLastIndex(isProseLeaf);

  // Drop only unmistakable multi-signal noise on boards/endpapers (before first or after last prose leaf)
  // or on a prose-free interior leaf that is not between two halves of a sentence. Record every dropped line.
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (!page.lines.length || hasProse(page)) continue;
    const isBoardOrEndpaper = firstProseIdx >= 0 && (i < firstProseIdx || i > lastProseIdx);
    if (!isBoardOrEndpaper) {
      // Interior prose-free leaf: never drop if it may sit between two halves of a sentence.
      let prevLine = null;
      for (let j = i - 1; j >= 0; j--) {
        if (pages[j].lines.length) { prevLine = pages[j].lines.at(-1); break; }
      }
      let nextLine = null;
      for (let j = i + 1; j < pages.length; j++) {
        if (pages[j].lines.length) { nextLine = pages[j].lines[0]; break; }
      }
      const prevUnfinished = Boolean(prevLine && !/[.!?:…]["'”’)\]]*$/.test((prevLine.text || '').trim()));
      const nextContinues = Boolean(nextLine && /^\p{Ll}/u.test((nextLine.text || '').trim()));
      if (prevUnfinished || nextContinues) continue;
    }
    const kept = [];
    for (const l of page.lines) {
      if (l.opens || l.scanLevel > 0 || l.table || !isScanNoiseLine(l.text, isBoardOrEndpaper)) {
        kept.push(l);
      } else if (Array.isArray(droppedOut)) {
        droppedOut.push({ page: page.page, pageLabel: page.pageLabel || String(page.page), text: String(l.text || '').trim() });
      }
    }
    page.lines = kept;
  }
  return trusted;
}

/** The blocks of a scan by its own parts, and by its pages where it has none that can be trusted. */
export function partsOfScan(blocks, openings, pages, bookTitle, leaves = 40) {
  const parts = [], add = (title, from, to, more = {}) => { if (to > from) parts.push({ title, depth: 0, tocPath: [title], blocks: blocks.slice(from, to), outlineNodes: [], ...more }); };
  const starts = openings.map((o) => ({ o, at: blocks.findIndex((b) => b.opens === o) })).filter((s) => s.at >= 0);
  const end = starts[0]?.at ?? blocks.length;

  // Before the first of them: the leaves without a number, then the numbered ones, forty at a time.
  const numbered = pages.some((p) => /^\d+$/.test(p.printed)), first = numbered ? pages.find((p) => p.printed === '1') || pages.find((p) => /^\d+$/.test(p.printed)) : pages[0];
  let from = blocks.findIndex((b) => b.page >= first.page);
  if (from < 0 || from > end) from = end;
  add(bookTitle || 'Opening', 0, from);
  // Two volumes in one file count from one twice: no part goes over that.
  const nth = (page) => (/^\d+$/.test(pages[page - 1]?.printed) ? Number(pages[page - 1].printed) : null);
  const upTo = (page) => { let was = nth(page); for (let p = page + 1; p < page + leaves; p++) { const n = nth(p); if (n !== null && was !== null && n < was) return p; was = n ?? was; } return page + leaves; };
  for (let page = first.page, next; from < end; page = next) {
    next = upTo(page);
    let to = blocks.findIndex((b, i) => i >= from && b.page >= next);
    if (to < 0 || to > end) to = end;
    if (to === from) continue;
    const a = pages[page - 1], b = pages[Math.max(page, Math.min(next - 1, blocks[to - 1].endPage || blocks[to - 1].page)) - 1];
    const name = a.pageLabel === b.pageLabel ? `Page ${a.pageLabel}` : `Pages ${a.pageLabel}–${b.pageLabel}`;
    add(name, from, to);
    from = to;
  }

  starts.forEach(({ o, at }, k) => {
    const to = starts[k + 1]?.at ?? blocks.length, above = o.depth ? starts.slice(0, k).findLast((s) => s.o.depth < o.depth)?.o.title : '';
    add(o.title, at, to, { opens: o, depth: o.depth, tocPath: above ? [above, o.title] : [o.title], ...(o.label ? { label: o.label } : {}) });
  });
  return parts;
}
