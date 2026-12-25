/* A line of a page in sentences, so that one of them can stand by itself: never half a name, half an address, or bold that nothing closes. */
const cutter = new Intl.Segmenter('en', { granularity: 'sentence' });
/** Short for something, so that the sentence goes on: a title, a letter, a word without a vowel ("Sgt."). */
const SHORT = /(?:^|[^\p{L}\p{N}])(?:\p{L}|\p{L}+\.\p{L}+|(?![^.]*[aeiouy])[a-z]{2,5}|Prof|Capt|Col|Gen|Rev|Hon|Maj|Adm|Gov|Sen|Rep|Pres|Mme|Mlle|Mmes|Messrs|Sra|Sta|Ste|Abp|Sect|Ave|Dept|Univ|esp|approx|viz|ibid|resp|usw|ca)\.\s*$/iu;
/** Short for something only before a number: "No." and "art." are words as well. */
const BEFORE = /(?:^|[^\p{L}\p{N}])(?:nos?|figs?|sec|vols?|chap|arts?|op|ed|bk|pts?|lib|cap|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.\s*$/iu, NUMBER = /^(?:\d|[IVXLC]+\b)/;
const DAY = /(?:^|\s)\d{1,2}\.\s+$/, MONTH = /^(?:Jan|Feb|M[aä]r|Apr|Mai|Jun|Jul|Aug|Sep|Okt|Nov|Dez)/; // "am 3. Mai"
/** Nothing is cut inside these: code, a link, a formula, an address. */
const WHOLE = /(`+)(?!`).*?[^`]\1(?!`)|!?\[\[[^\]]*\]\]|!?\[[^\]]*\]\([^)]*\)|\$\$.+?\$\$|\$(?=\S)[^$]*?[^\s$]\$(?!\d)|<[^<>\s][^<>]*>|(?:https?:|www\.)\S+/g;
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

/** The sentences of a line, without the sign of a list, a quote or a heading before it: { all: [{ key, from, to }], words(from, to) }.
    key is what is compared, without its signs; words() are the words from one place to another, with what is bold there bold. */
export function cut(line) {
  const start = /^\s*(?:(?:[-*+>]|\d+[.)]|#{1,6})\s+)*/.exec(line)[0].length, text = line.slice(start);
  const whole = [...text.matchAll(WHOLE)].map(m => [m.index, m.index + m[0].length]), marks = signs(text, whole), ends = [0];
  for (const { index, segment } of cutter.segment(text)) {
    let end = index + segment.length;
    if (end < text.length && !/\s$/.test(segment) && !/[。！？｡]\P{L}*$/u.test(segment)) { // what closes it belongs to it
      const more = /^(?:[*_~=]+|\[\^[^\]]*\])+(?:\s+|$)/.exec(text.slice(end)); if (!more) continue;
      end += more[0].length;
    }
    const before = text.slice(ends.at(-1), end).replace(/[*_~=]+(?=\s*$)/, ''), after = text.slice(end);
    if (after && (whole.some(([a, b]) => end > a && end < b) || SHORT.test(before) || (BEFORE.test(before) && NUMBER.test(after)) || (DAY.test(before) && MONTH.test(after)))) continue;
    if (end > ends.at(-1)) ends.push(end);
  }
  if (ends.at(-1) < text.length) ends.push(text.length);
  const words = (from, to) => {
    const its = text.slice(from, to), first = from + its.length - its.trimStart().length, last = from + its.trimEnd().length;
    const opens = marks.filter(m => m.from < first && m.to > first).sort((a, b) => a.from - b.from), closes = marks.filter(m => m.from < last && m.to >= last).sort((a, b) => b.from - a.from);
    return opens.map(m => m.sign).join('') + text.slice(first, last) + closes.map(m => m.sign).join('');
  };
  const bare = (from, to) => { let out = '', at = from; for (const [a, b] of marks.flatMap(m => [[m.from - m.sign.length, m.from], [m.to, m.to + m.sign.length]]).sort((a, b) => a[0] - b[0])) if (a >= from && a < to) { out += text.slice(at, a); at = b; } return (out + text.slice(at, Math.max(at, to))).trim(); };
  return { all: ends.slice(1).map((to, i) => ({ key: bare(ends[i], to), from: ends[i], to })).filter(s => /[\p{L}\p{N}]/u.test(s.key)), words };
}
