/* A line of a page in sentences, so that one of them can stand by itself: never half a name, half an address, or bold that nothing closes. */
const cutter = new Intl.Segmenter('en', { granularity: 'sentence' });
/** A title: the name comes after it. */
const TITLE = /(?:^|[^\p{L}\p{N}’'])(?:Mr|Mrs|Ms|Dr|Prof|Capt|Sgt|Lt|Rev|Mme|Mlle|Messrs|Hr)\.\s*$/u;
/** Short for something, or the end of a sentence: "H. Hale" and "Plan B.", "Baker St." and "St. Croix". */
const DOUBT = /(?:^|[^\p{L}\p{N}’'])(?:\p{L}|\d{1,2}|\p{L}+\.\p{L}+|(?![^.]*[aeiouy])[a-z]{2,5}|Col|Gen|Hon|Maj|Adm|Gov|Sen|Rep|Pres|Insp|Supt|Det|Const|Lieut|Comm|Bros|Geo|Wm|al|etc|Co|Inc|Mmes|Sra|Sta|Ste|Abp|Sect|Ave|Dept|Univ|esp|approx|viz|ibid|resp|usw|ca|Abt|Ing|Dipl)\.\s*$/iu;
/** Short for something only before a number: "No." and "art." are words as well. */
const BEFORE = /(?:^|[^\p{L}\p{N}’'])(?:nos?|figs?|sec|vols?|chap|arts?|op|ed|bk|pts?|lib|cap|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.\s*$/iu, NUMBER = /^(?:\d|[IVXLC]+\b)/;
/** Nothing is cut inside these: code, a link, a formula, an address. */
const WHOLE = /(?<!`)(`+)(?!`).{0,2000}?[^`]\1(?!`)|!?\[\[[^\[\]]*\]\]|!?\[[^\[\]]*\]\([^()\s]*\)|\$\$[^$]+\$\$|\$(?=\S)[^$]*?[^\s$]\$(?!\d)|<[^<>\s][^<>]*>|(?:https?:|www\.)\S+/g;
const MARK = /\\.|\*{1,3}|_{1,3}|~~|==/g;

/** Where words are bold, slanted or marked: [{ sign, from, to }], from the first letter in it to behind the last. */
function signs(line, whole) {
  const open = [], out = [];
  for (const { 0: sign, index } of line.matchAll(MARK)) {
    const end = index + sign.length, last = line[index - 1] ?? ' ', next = line[end] ?? ' ';
    if (sign[0] === '\\' || whole.some(([a, b]) => index >= a && index < b)) continue;
    const at = /\s/.test(last) || (sign[0] === '_' && /[\p{L}\p{N}]/u.test(next)) ? -1 : open.findLastIndex(o => o.sign === sign);
    if (at >= 0) { out.push({ sign, from: open[at].from, to: index }); open.length = at; }
    else if (!/\s/.test(next) && !(sign[0] === '_' && /[\p{L}\p{N}]/u.test(last))) open.push({ sign, from: end });
  }
  return out;
}

/** A line, without the sign of a list, a quote or a heading before it, and the places where it can be cut: [place, whether that is in doubt]. */
function parted(line) {
  const text = line.slice(/^\s*(?:(?:[-*+>]|\d+[.)]|#{1,6})\s+)*/.exec(line)[0].length);
  const whole = [...text.matchAll(WHOLE)].map(m => [m.index, m.index + m[0].length]), marks = signs(text, whole), ends = [[0, false]];
  for (const { index, segment } of cutter.segment(text)) {
    let end = index + segment.length;
    if (end < text.length && !/\s$/.test(segment) && !/[。！？｡]\P{L}*$/u.test(segment)) { // what closes it belongs to it
      const more = /^(?:[*_~=]+|\[\^[^\]]*\])+(?:\s+|$)/.exec(text.slice(end)); if (!more) continue;
      end += more[0].length;
    }
    const before = text.slice(Math.max(ends.at(-1)[0], end - 60), end).replace(/[*_~=]+(?=\s*$)/, '');
    if (end >= text.length || end <= ends.at(-1)[0] || whole.some(([a, b]) => end > a && end < b) || TITLE.test(before)) continue;
    ends.push([end, DOUBT.test(before) || (BEFORE.test(before) && NUMBER.test(text.slice(end, end + 9)))]);
  }
  if (text) ends.push([text.length, false]);
  /** The words from one place to another, with what is bold there bold. */
  const words = (from, to) => {
    const its = text.slice(from, to), first = from + its.length - its.trimStart().length, last = from + its.trimEnd().length;
    const opens = marks.filter(m => m.from < first && m.to > first).sort((a, b) => a.from - b.from), closes = marks.filter(m => m.from < last && m.to >= last).sort((a, b) => b.from - a.from);
    return opens.map(m => m.sign).join('') + text.slice(first, last) + closes.map(m => m.sign).join('');
  };
  const at = marks.flatMap(m => [[m.from - m.sign.length, m.from], [m.to, m.to + m.sign.length]]).sort((a, b) => a[0] - b[0]);
  const bare = (from, to) => { let out = '', on = from; for (const [a, b] of at) if (a >= from && a < to) { out += text.slice(on, a); on = b; } return (out + text.slice(on, Math.max(on, to))).trim(); };
  const pieces = places => places.slice(1).map(([to], i) => ({ key: bare(places[i][0], to), from: places[i][0], to })).filter(s => /[\p{L}\p{N}]/u.test(s.key));
  return { ends, words, bare, pieces };
}

/** Cuts the lines of some texts: line → { all: [{ key, from, to }], words(from, to) }. key is what is compared, without the signs of bold.
    Where it is in doubt whether a sentence ends, it does when what stands before or after it stands by itself elsewhere in these texts. */
export function cutting(texts) {
  const known = new Map(), alone = new Set(), done = new Map();
  for (const t of texts) for (const line of (t || '').split('\n')) if (!known.has(line)) {
    const one = parted(line); known.set(line, one);
    for (const { key } of one.pieces(one.ends.filter(e => !e[1]))) alone.add(key);
  }
  return line => {
    if (!done.has(line)) {
      const { ends, words, bare, pieces } = known.get(line) || parted(line), real = [];
      ends.forEach(([at, doubt], i) => { if (!doubt || alone.has(bare(real.at(-1)[0], at)) || alone.has(bare(at, ends[i + 1][0])) || alone.has(bare(at, ends.slice(i + 1).find(e => !e[1])[0]))) real.push([at]); });
      done.set(line, { all: pieces(real), words });
    }
    return done.get(line);
  };
}
