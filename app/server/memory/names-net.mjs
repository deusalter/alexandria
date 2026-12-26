// The net under the rules for links in closed-names.mjs. The name of a private file with its ending, or with a folder in it
// ("Teasel, 2025.xlsx", "Shut/Bramble", "../Foxglove.png"), is no ordinary word: it is found from its dots and slashes, whatever
// stands around it. A name without either ("Dreams") is a word too, and needs a link or its like around it to be meant.

const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', sol: '/', period: '.' };
/** Without &amp; and its like. */
export const unsigned = (t) => t.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,6}));/gi, (raw, hex, dec, name) => {
  if (name) return SIGNS[name.toLowerCase()] ?? raw;
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : raw;
});
/** Without %20 and its like. A lone % is part of the name. */
export const decoded = (t) => t.replace(/(?:%[0-9a-f]{2})+/gi, (run) => Buffer.from(run.replace(/%/g, ''), 'hex').toString('utf8'));

/** What says which kind of file it is, for one that is not written yet. */
const KNOWN = String.raw`\.(?:md|markdown|txt|csv|tsv|canvas|base|excalidraw|pdf|epub|docx?|html?|png|jpe?g|gif|webp|svg|avif|bmp|ico|mp3|wav|ogg|m4a|flac|aac|mp4|webm|mov|mkv|sql|sqlite3?|db|dump|jsonl?|xml|ya?ml|log|tar|zip|7z|rar|gz|xlsx?|pptx?|od[tsp]|rtf|heic|tiff?|tex|ics|vcf|eml|mbox)(?:\.(?:gz|bz2|xz|zip|bak|old))?(?![\p{L}\p{N}])`;
const ENDING = /(?<=[^/])\.[a-z0-9][a-z0-9_-]{0,15}$/;

/** A run of letters and signs that are what they are, one written for another, and a space or several. */
const PLAIN = /(?:[!-$(-*,-.0-[\]-~]|\/(?!\.?[\\/])|'(?!')| (?![\s+]))+/y;
const SPACES = /[\s+]+/y;
const ENCODED = new RegExp(String.raw`%(?:25)*(?:[cd][0-9a-f]NEXT|e[0-9a-f]NEXT{2}|f[0-7]NEXT{3}|[0-9a-f]{2})`.replaceAll('NEXT', '(?:%(?:25)*[89ab][0-9a-f])'), 'iy'); // one letter of it
const SIGN = /&(?:amp;|#38;|#x26;)*(?:#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/iy;
const SLASHES = /(?:[\\/]+\.)*[\\/]+/y;
const ALIKE = { '’': "'", '‘': "'", '‛': "'", '′': "'", '“': '"', '”': '"', '„': '"', '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '−': '-', '…': '…' };

/** What is written for another sign, read until nothing in it is: %2520, &amp;amp;, %26amp; and &#37;20. from: where it begins in the text. → [it, where it ends] or null */
function meant(text, from) {
  let to = from, t = '';
  for (let n = 0; n < 6; n += 1) {
    const rule = t ? (t.endsWith('&') ? /(?:#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6})(?:;|%(?:25)*3b)/iy : t.endsWith('%') ? /[0-9a-f]{2}/iy : null) : text[from] === '%' ? ENCODED : SIGN;
    if (!rule) break;
    rule.lastIndex = to;
    const more = rule.exec(text)?.[0];
    if (!more) break;
    t += more; to += more.length;
    for (let was = null, k = 0; was !== t && k < 6; k += 1) { was = t; t = unsigned(decoded(t)); }
  }
  return t ? [t, to] : null;
}

const simple = (t) => {
  let out = '';
  for (const c of t) out += ALIKE[c] ?? c.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '');
  return out.replace(/[\s+]+/g, ' ').replace(/(?:[\\/]+\.)*[\\/]+/g, '/');
};
const small = (t) => t.toLowerCase().replace(/\p{M}/gu, '');

/**
 * A text as names are compared: one case, no accents, one space for several, / for \, and nothing encoded; with the way back to
 * where each part of it stands. asLines: \n is a new line, as in JSON, and no folder with an n. cased: the same in its own case.
 */
function read(text, asLines = false) {
  const parts = [], asWritten = [], at = [], from = [], lines = [];
  let length = 0, i = 0;
  const put = (t, to) => {
    if ((t === ' ' || t === '/') && parts.at(-1)?.at(-1) === t) t = ''; // written in two ways one after the other
    const low = small(t); at.push(length); from.push(i); parts.push(low); asWritten.push(low.length === t.length ? t : low); length += low.length; i = to;
  };
  const next = (rule) => { rule.lastIndex = i; return rule.exec(text)?.[0]; };
  while (i < text.length) {
    let run = next(PLAIN);
    if (run) { put(run, i + run.length); continue; }
    if ((run = next(SPACES))) { if (run.includes('\n')) lines.push(length); put(' ', i + run.length); continue; }
    const c = text[i];
    if ((c === '%' || c === '&') && (run = meant(text, i))) { put(simple(run[0]), run[1]); continue; }
    if (c === '\\' && asLines && /[nrt]/.test(text[i + 1] || '')) { lines.push(length); put(' ', i + 2); continue; }
    // A \ before a sign belongs to the sign; before a letter, or twice, it is the step of a path.
    if (c === '\\' && !/[\p{L}\p{N}\\/]/u.test((/[%&]/.test(text[i + 1] || '') && meant(text, i + 1)?.[0]) || text[i + 1] || '')) { put('', i + 1); continue; }
    if ((c === '\\' || c === '/') && (run = next(SLASHES))) { put('/', i + run.length); continue; }
    if (c === "'") { put("'", i + 2); continue; } // written twice within ' ', it stands for itself
    const one = String.fromCodePoint(text.codePointAt(i));
    put(simple(one), i + one.length);
  }
  at.push(length); from.push(text.length);
  const begins = new Set([0, ...lines.map((k) => k + 1)]);
  const partOf = (k) => { let a = 0, b = at.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (at[m] <= k) a = m; else b = m - 1; } return a; };
  return {
    text: parts.join(''),
    cased: asWritten.join(''),
    /** Where the letter at k begins in the text as it was given, and where the one before k ends. */
    start(k) { const p = partOf(k); return at[p + 1] - at[p] === from[p + 1] - from[p] ? from[p] + k - at[p] : from[p]; },
    end(k) { const p = partOf(k - 1); return at[p + 1] - at[p] === from[p + 1] - from[p] ? from[p] + k - at[p] : from[p + 1]; },
    /** Where the line ends in which k stands. */
    line(k) { let a = 0, b = lines.length; while (a < b) { const m = (a + b) >> 1; if (lines[m] < k) a = m + 1; else b = m; } return lines[a] ?? length; },
    begins: (k) => begins.has(k),
  };
}

/** Letters that are written with spaces between the words, and those that are not: there a name may begin and end anywhere. */
const LETTER = /[\p{L}\p{N}]/u, APART = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
const isLetter = (c) => c !== undefined && (c < '\u0080' ? /[a-z0-9]/i.test(c) : LETTER.test(c) && !APART.test(c));
/** The word before k and the one that begins at k: by these a name is looked up. */
const before = (t, k) => { let i = k; while (i > 0 && k - i < 60 && isLetter(t[i - 1])) i -= 1; return i < k ? t.slice(i, k) : APART.test(t[k - 1] || '') ? t[k - 1] : ''; };
const after = (t, k) => { let i = k; while (i < t.length && i - k < 60 && isLetter(t[i])) i += 1; return i > k ? t.slice(k, i) : APART.test(t[k] || '') ? t[k] : ''; };
const edge = (t, k) => !(isLetter(t[k - 1]) && isLetter(t[k]));

/** Whether a path without an ending may as well be a date or a number: 2025/01, 1/2. */
const NUMBER = /^\d{1,4}(?:\/\d{1,4})+$/;
/** The ends of a path, the longest first. */
const tailsOf = (path) => { const steps = path.split('/'); return steps.map((_, i) => steps.slice(i).join('/')); };

/**
 * The private paths by the words around the first dot or slash of every end of them that is no ordinary word: for those words,
 * how long the names are and where it stands in them, the longest first.
 */
function indexOf(paths, folders, within) {
  const names = new Map(), inFolders = new Map(), whole = new Map(), onlyFolders = new Set(), fulls = new Map(), known = new RegExp(KNOWN + '$', 'u');
  let longest = 60;
  /** Where a folder lies that is called so. */
  const lies = (name, rel) => { if (!fulls.has(name)) fulls.set(name, new Set()); fulls.get(name).add(rel); };
  const put = (name, full, folder = false) => {
    if (whole.has(name)) { if (full) whole.set(name, true); return; }
    whole.set(name, full);
    if (folder) onlyFolders.add(name);
    longest = Math.max(longest, name.length);
    const at = name.search(/[./]/), key = before(name, at) + name[at] + after(name, at + 1);
    if (!names.has(key)) names.set(key, new Map());
    names.get(key).set(`${name.length} ${at}`, [name.length, at]);
  };
  for (const rel of paths) {
    for (const [i, tail] of tailsOf(read(rel).text.trim()).entries()) {
      const full = i === 0 && tail.includes('/');
      if (tail.includes('/') || ENDING.test(tail)) put(tail, full);
      // Shut\_draft.md: before a sign a \ is taken for one that belongs to it.
      if (/\/[^\p{L}\p{N}/]/u.test(tail) && ENDING.test(tail)) put(tail.replace(/\/(?=[^\p{L}\p{N}/])/gu, ''), false);
      // Without its ending it is still a path. And what is packed still has one: sums.sql
      for (let one = tail; ENDING.test(one);) {
        one = one.replace(ENDING, '');
        if (one.includes('/') ? !NUMBER.test(one) : known.test(one)) put(one, full);
        if (!known.test(one)) break;
      }
    }
  }
  for (const rel of folders) {
    for (const [i, name] of tailsOf(read(rel).text.trim()).entries()) {
      if (name.includes('/') && !NUMBER.test(name)) put(name, i === 0, true);
      lies(name, rel);
      const key = before(name, name.length);
      if (!inFolders.has(key)) inFolders.set(key, new Set());
      inFolders.get(key).add(name);
    }
  }
  // "images/new.png" may lie anywhere: a folder in a private one counts only with what it lies in.
  for (const rel of within) for (const [i, name] of tailsOf(read(rel).text.trim()).entries()) if (name.includes('/') && !NUMBER.test(name)) { put(name, i === 0, true); lies(name, rel); }
  for (const [key, some] of names) names.set(key, [...some.values()].sort((a, b) => b[0] - a[0]));
  for (const [key, some] of inFolders) inFolders.set(key, new Set([...some].sort((a, b) => b.length - a.length)));
  return { names, whole, onlyFolders, inFolders, fulls, longest: Math.min(longest + 2, 400), sorted: [...whole.keys()].sort() };
}
/** The same for as long as the private files are the same. */
let last = { key: null, index: null };
function indexFor(paths, folders, within) {
  const key = [paths, folders, within].map((some) => some.join('\n')).join('\0');
  if (last.key !== key) last = { key, index: indexOf(paths, folders, within) };
  return last.index;
}
/** Whether one of these, in their order, begins so. */
function anyBegins(sorted, start) {
  let a = 0, b = sorted.length;
  while (a < b) { const m = (a + b) >> 1; if (sorted[m] < start) a = m + 1; else b = m; }
  return Boolean(sorted[a]?.startsWith(start));
}

/**
 * Addresses in the web, and what our own numbers for a chapter look like. An address ends where something else may begin: in a
 * table with commas, in a line of code, at a \n. What stands behind such a sign in one is hidden only if a private file is called so.
 * An & in it may be written &amp; or \u0026, and a name in it may have a word in brackets: Mercury_(planet)
 */
const NOT_YOURS = /\b(?!obsidian:|file:)[a-z][a-z0-9+.-]{0,30}:\/\/(?:&(?:amp|#38|#x26);(?:amp;)*|\\u0026|\([\p{L}\p{N}_%+-]+\)(?=[\w/?#])|[!#$%&*+./:=?@~\w-]|(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}])[\p{L}\p{N}])*|\bms-[\w-]{1,80}\/\d+/giu;
const TO_ENDING = new RegExp(String.raw`^(?:[^"\x60<>|()[\]…:;?!]|[:;?!](?! )){0,160}?${KNOWN}`, 'iu');
const TOKEN = /^[^\s"'`()[\]<>|,;…]+/, IS_KNOWN = new RegExp(KNOWN + '$', 'iu');
const SPACED = new RegExp(String.raw`^[^\s"\x60()[\]<>|,;:…]+(?: [^\s"\x60()[\]<>|,;:…]+){1,5}?(?<=${KNOWN})`, 'iu');
/** What stands before a path that is all there is: nothing, a mark of a list, a colon, a quotation mark. */
const ALONE = /(?:^|[:,[({"'`>=]|(?:^|\s)[-*+]|(?:^|\s)\d{1,9}[.)]|\])\s*$/;

/**
 * Whether words end with the whole path of an open page, and only lead up to it: "life balance in Open/Harbour.md". A name
 * without its folder does not say so: "plans and harbour.md" may be one page, and so may "My Open/Harbour.md".
 */
export function leadToOpen(words, page) {
  for (let i = words.length - 1, n = 0; i > 0 && n < 8; i -= 1) {
    if (!/[\s,(]/.test(words[i - 1]) || /\s/.test(words[i])) continue;
    n += 1;
    const name = words.slice(i).trim().replace(/^(?:\.{1,2}\/)+/, '');
    if (name.includes('/') && [name, `${name}.md`].some((rel) => page(rel) === 'open')) return !/(?<![\p{L}\p{N}])[\p{Lu}\p{N}][\p{L}\p{N}]*\s+$/u.test(words.slice(0, i));
  }
  return false;
}

/**
 * paths: every private file. folders: the private folders, within: those in them. open(name): whether an open page goes by it, opens: all such names.
 * page(rel): 'open', 'closed' or null for a whole path. shut(rel): whether a page there is private, or would be. letIn(rel): whether
 * it lies in a folder that you let be read, within a private one.
 * → hide(text, { folder, whole, sure, said, json, put }): the text with … for every one of them, or with what put(as it stands
 * there, where, as it is read) says. folder: where the page lies whose text it is. sure: only the files that are there, none that
 * a private folder may have. json: \n is a new line in it, and nothing else.
 */
export function netOf({ paths, folders, within: foldersIn, open, opens, page, shut, letIn }) {
  let index = null, openSorted = null;
  const openOnes = () => (openSorted ||= [...opens()].map((name) => read(name).text).sort());
  return function hide(text, { folder = null, whole = false, sure = false, said = null, json = false, put = () => '…' } = {}) {
    if (!/[./\\]|%(?:25)*(?:2[ef]|5c)|&(?:#|sol|period|amp)/i.test(text)) return text;
    index ||= indexFor(paths(), folders(), foldersIn());
    if (!index.names.size && !index.inFolders.size) return text;
    // In JSON \n is a new line; elsewhere it may be the beginning of a folder: Shut\new
    const lines = /\\[nrt]/.test(text);
    return !lines ? pass(text, false) : json ? pass(text, true) : pass(pass(text, true), false, /\\[nrt]/);

    function pass(raw, asLines, only = null) {
      const all = read(raw, asLines), t = all.text, found = [], web = [...raw.matchAll(NOT_YOURS)].map((m) => [m.index, m.index + m[0].length]);
      const anchor = /(?<![\p{L}\p{N}./…])(?:\.\/)*(?:\.\.\/)+|[./]/gu;
      let done = 0, w = 0, stops = -1;
      for (let m; (m = anchor.exec(t));) {
        const at = all.start(m.index);
        while (w < web.length && web[w][1] <= at) w += 1;
        if (web[w] && web[w][0] <= at) continue;
        // "work\nindex.html" is two lines more often than a page nindex.html that you will write in Work.
        const settled = (one) => (one && !((sure || only) && one.guess) ? one : null);
        const hit = settled(m[0].length > 1 ? folder !== null && stepsUp(m.index, m.index + m[0].length) : known(m.index) || (m[0] === '/' && within(m.index))) || (m[0].length < 2 && !whole && !only && cutShort(m.index));
        if (!hit) { if (m[0].length > 1) anchor.lastIndex = m.index + m[0].length - (folder === null ? 1 : 0); continue; }
        const span = [all.start(hit.from), all.end(hit.to)];
        // The steps before it belong to it, wherever they lead from.
        if (hit.shut && folder === null) { const steps = /(?<![\p{L}\p{N}./])(?:\.{1,2}\/)+$/u.exec(t.slice(Math.max(done, hit.from - 60), hit.from)); if (steps) span[0] = all.start(hit.from - steps[0].length); }
        if (hit.shut && (!only || only.test(raw.slice(...span)))) { found.push([...span, t.slice(hit.from, hit.to)]); said?.add(t.slice(hit.from, hit.to)); }
        done = hit.to;
        anchor.lastIndex = Math.max(hit.to, m.index + 1);
      }
      let out = '', last = 0;
      for (const [from, to, name] of found) { if (from < last) continue; out += raw.slice(last, from) + put(raw.slice(from, to), from, name); last = to; }
      return out + raw.slice(last);

      /** The longest private name whose first dot or slash this is, unless what stands there is the name of an open page. */
      function known(k) {
        for (const [length, at] of index.names.get(before(t, k) + t[k] + after(t, k + 1)) || []) {
          const from = k - at, to = from + length, name = from < done || to > t.length ? '' : t.slice(from, to);
          if (!name || !index.whole.has(name) || !edge(t, from) || !edge(t, to)) continue;
          const goesOn = t[to] === '/' && isLetter(t[to + 1]), isFolder = index.onlyFolders.has(name);
          if (goesOn && !isFolder && !ENDING.test(name)) continue;
          if (isFolder && !goesOn && t[to] === '/') return { from, to: to + 1, shut: true };
          const openOne = openAround(from, to, index.whole.get(name));
          if (openOne || !goesOn) return openOne || { from, to, shut: true };
          const more = isFolder && (within(to) || unwritten(from, to + 1, Math.min(all.line(to), to + 300), { folders: index.fulls.get(name), sure: true }));
          if (more) return more;
          const end = to + TOKEN.exec(t.slice(to, to + 300))[0].replace(/[^\p{L}\p{N}]+$/u, '').length;
          if (!isFolder || wouldBeShut(index.fulls.get(name), to + 1, end)) return { from, to: end, shut: true, guess: true };
        }
        return null;
      }
      /**
       * What a cut left of a private path or a file's name, unless an open one begins so too. Where a text was cut … stands at the
       * end of it; without that mark only what is long can have been cut. All else is a word like another: "config.js"
       */
      function cutShort(k) {
        if (stops <= k) { const stop = /["<>|…]|\.\.\.|$/g; stop.lastIndex = k + 1; stops = stop.exec(t).index; }
        const end = stops, marked = t[end] === '…' ? 1 : t.startsWith('...', end) ? 3 : 0;
        if (end - k > 300 || end === k + 1 || end > all.line(k) || '<>|'.includes(t[end] || '…') || !isLetter(t[end - 1]) || (t[k] === '.' && t.slice(k, end).includes(' '))) return null;
        if (marked && !(all.line(end + marked) <= end + marked + 1 || /^ ?(?:["<>|\]]|$)/.test(t.slice(end + marked, end + marked + 2)))) return null;
        for (let from = k, n = 0; from >= Math.max(done, k - 160) && n < 24; from -= 1) {
          if (!isLetter(t[from]) || !edge(t, from)) continue;
          n += 1;
          const start = t.slice(from, end);
          if (!anyBegins(index.sorted, start)) continue;
          if (anyBegins(openOnes(), start) || (!marked && (ENDING.test(start) || end < 200 || /["<>|]/.test(t.slice(end - 200, end))))) return null;
          return { from, to: end, shut: true };
        }
        return null;
      }
      /** An open page whose name reaches further than the private one, or is the same. */
      function openAround(from, to, full) {
        const starts = [], ends = [], line = Math.min(all.line(to), to + index.longest);
        for (let i = from; i >= Math.max(done, from - 160) && starts.length < 24; i -= 1) if (edge(t, i) && t[i] !== ' ') { if (all.line(i) < to && i < from) break; starts.push(i); }
        for (let i = line; i >= to; i -= 1) if (edge(t, i) && t[i - 1] !== ' ') ends.push(i);
        for (const end of ends.slice(-24)) for (const start of starts) {
          if (start === from && end === to && full) continue;
          const name = nameAt(start, end);
          if (name && open(name)) return { from: start, to: end, shut: false };
        }
        return null;
      }
      /** ../ and what follows it, seen from the folder of the page: a page that is there, or one that is not written yet. */
      function stepsUp(from, k) {
        const steps = folder.split('/').filter(Boolean);
        for (const step of t.slice(from, k).split('/')) if (step === '..') { if (!steps.length) return null; steps.pop(); }
        const base = steps.length ? steps.join('/') + '/' : '', stop = Math.min(all.line(k), k + 300), first = read(base).text + t.slice(k, k + 1) + after(t, k + 1);
        if (anyBegins(index.sorted, first) || anyBegins(openOnes(), first)) for (let i = stop; i > k; i -= 1) {
          if (!edge(t, i) || t[i - 1] === ' ') continue;
          const rel = base + nameAt(k, i), is = page(rel) || page(rel + '.md');
          if (is) return { from, to: i, shut: is === 'closed' };
        }
        return unwritten(from, k, stop, { relOf: (end) => base + nameAt(k, end), sure: true });
      }
      /** Whether a page would be private at this path in one of these folders: not in one that you let be read. */
      function wouldBeShut(some, from, to) { const rest = nameAt(from, to); return [...some || []].some((rel) => !letIn(`${rel}/${rest}`) && page(`${rel}/${rest}`) !== 'open'); }
      /** A path in a private folder that no file has yet. */
      function within(k) {
        for (const name of index.inFolders.get(before(t, k)) || []) {
          const from = k - name.length;
          if (from < done || !t.startsWith(name, from) || !edge(t, from) || t[from - 1] === '/') continue;
          const hit = unwritten(from, k + 1, Math.min(all.line(k), k + 300), { folders: index.fulls.get(name), sure: name.includes('/') });
          if (hit && !open(nameAt(from, hit.to))) return hit;
        }
        return null;
      }
      /**
       * How far the path of a page goes that is not there. relOf: its whole path; or folders: where the private folder lies that it
       * names. sure: no words, as "Work/life" may be where Work is private.
       */
      function unwritten(from, k, stop, { relOf = null, folders: some = null, sure: isPath = false }) {
        const mark = /["'`]/.exec(t[from - 1] || '')?.[0], rest = t.slice(k, stop), close = mark ? rest.indexOf(mark) : -1;
        /** Whether a name with spaces may go so far. "Work/life balance and README.md" are words. */
        const goesTo = (end) => {
          const words = all.cased.slice(k, end), spaces = words.split(' ').length - 1;
          return end > k && (!spaces || ((isPath || spaces <= (/^\p{Ll}/u.test(words) ? 2 : 5)) && !leadToOpen(words, page)));
        };
        let to = 0;
        if (close > 0) to = k + close;
        else if (all.begins(from) || ALONE.test(t.slice(Math.max(0, from - 24), from))) to = k + (TO_ENDING.exec(rest)?.[0].length || 0);
        // In a list an open page may come after it.
        const listed = () => { for (let comma; (comma = t.lastIndexOf(',', to - 1)) > k && isApart(nameAt(comma + 1, to));) to = comma; };
        listed();
        if (!goesTo(to)) { to = k + (TOKEN.exec(rest)?.[0].replace(/[^\p{L}\p{N}]+$/u, '').length || 0); listed(); }
        if (!(to > k)) return null;
        // A name with a space in it goes on to its ending, unless what stands there is an open page.
        if (!IS_KNOWN.test(t.slice(k, to))) {
          const more = k + (SPACED.exec(rest)?.[0].length || 0);
          if (more > to && goesTo(more)) to = more;
        }
        if (!(relOf ? shut(relOf(to)) : IS_KNOWN.test(t.slice(k, to)) && wouldBeShut(some, k, to))) return null;
        // What follows may be the path of a file that is there, only not from here.
        for (let i = k; i < stop; i += 1) if (t[i] === '/' || t[i] === '.') { const more = known(i); if (more?.shut && more.from < to && more.to > to) to = more.to; }
        return { from, to, shut: true, guess: true };
      }
      /** Whether something else begins behind a comma: an open page, one that would be open, or an address. */
      function isApart(name) {
        if (open(name) || letIn(name) || /^[a-z][a-z0-9+.-]*:\/\//i.test(name)) return true;
        const first = read(name).text.split('/')[0];
        return name.includes('/') && !index.inFolders.get(before(first, first.length))?.has(first) && anyBegins(openOnes(), `${first}/`);
      }
      /** What stands there as you would write it. */
      function nameAt(from, to) { return all.cased.slice(from, to).trim(); }
    }
  };
}
