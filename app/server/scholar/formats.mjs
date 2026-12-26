import {
  createImportBatchIndex,
  importSingleSource,
  listSources,
  stripInternalFields,
} from './sources.mjs';
import {
  formatIsoDate,
  formatNameFamilyFirst,
  formatNameForBibtex,
  httpError,
  normalizeDate,
  normalizeNameList,
  parseMonthNumber,
} from './util.mjs';

// ---------------------------------------------------------------------------
// LaTeX decoding & encoding for BibTeX
// ---------------------------------------------------------------------------

const LATEX_ACCENTS = {
  "'": { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', y: 'ý', c: 'ć', n: 'ń', s: 'ś', z: 'ź', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú', Y: 'Ý', C: 'Ć', N: 'Ń', S: 'Ś', Z: 'Ź' },
  '`': { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù' },
  '^': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', A: 'Â', E: 'Ê', I: 'Î', O: 'Ô', U: 'Û' },
  '"': { a: 'ä', e: 'ë', i: 'ï', o: 'ö', u: 'ü', y: 'ÿ', A: 'Ä', E: 'Ë', I: 'Ï', O: 'Ö', U: 'Ü', Y: 'Ÿ' },
  '~': { a: 'ã', n: 'ñ', o: 'õ', A: 'Ã', N: 'Ñ', O: 'Õ' },
  '=': { a: 'ā', e: 'ē', i: 'ī', o: 'ō', u: 'ū', A: 'Ā', E: 'Ē', I: 'Ī', O: 'Ō', U: 'Ū' },
  '.': { z: 'ż', Z: 'Ż', c: 'ċ', C: 'Ċ', e: 'ė', E: 'Ė', g: 'ġ', G: 'Ġ', I: 'İ' },
  'c': { c: 'ç', C: 'Ç', s: 'ş', S: 'Ş', t: 'ţ', T: 'Ţ' },
  'v': { c: 'č', C: 'Č', s: 'š', S: 'Š', z: 'ž', Z: 'Ž', r: 'ř', R: 'Ř', n: 'ň', N: 'Ň', e: 'ě', E: 'Ě' },
  'u': { a: 'ă', g: 'ğ', A: 'Ă', G: 'Ğ' },
  'H': { o: 'ő', u: 'ű', O: 'Ő', U: 'Ű' },
  'r': { a: 'å', A: 'Å', u: 'ů', U: 'Ů' },
  'k': { a: 'ą', A: 'Ą', e: 'ę', E: 'Ę', i: 'į', I: 'Į', u: 'ų', U: 'Ų' },
};

const LATEX_SYMBOLS = {
  '\\ss': 'ß',
  '\\ae': 'æ',
  '\\AE': 'Æ',
  '\\oe': 'œ',
  '\\OE': 'Œ',
  '\\aa': 'å',
  '\\AA': 'Å',
  '\\o': 'ø',
  '\\O': 'Ø',
  '\\l': 'ł',
  '\\L': 'Ł',
  '\\i': 'ı',
  '\\j': 'ȷ',
  '\\textendash': '–',
  '\\textemdash': '—',
  '\\textquoteleft': '‘',
  '\\textquoteright': '’',
  '\\textquotedblleft': '“',
  '\\textquotedblright': '”',
  '\\textasciitilde': '~',
  '\\textasciicircum': '^',
  '\\textbackslash': '\\',
};

export function decodeLatex(raw, { preserveOuterBraces = false, verbatim = false } = {}) {
  let s = String(raw || '');

  if (verbatim) {
    // Preserve URLs, DOIs, ISBNs, ISSNs verbatim: do not turn ~ into space or -- into en-dash.
    s = s.replace(/\\([&%$_#])/g, '$1');
    return s.trim();
  }

  // First handle dotless-i / dotless-j accents: {\'\i}, \'{\i}, \'\i, {\"\i}, etc.
  s = s.replace(/\{\\(['`^"~=.])\s*\{?\\([ij])\}?\}/g, (m, acc, ch) => LATEX_ACCENTS[acc]?.[ch] || ch);
  s = s.replace(/\\(['`^"~=.])\{?\\([ij])\}?/g, (m, acc, ch) => LATEX_ACCENTS[acc]?.[ch] || ch);

  // Symbol-command accents: {\'e}, \'{e}, \'e, \.{Z}, {\"u}
  s = s.replace(/\{\\(['`^"~=.])\s*\{?([A-Za-z])\}?\}/g, (m, acc, ch) => LATEX_ACCENTS[acc]?.[ch] || ch);
  s = s.replace(/\\(['`^"~=.])\{?([A-Za-z])\}?/g, (m, acc, ch) => LATEX_ACCENTS[acc]?.[ch] || ch);

  // Letter-command accents: {\c{c}}, \c{c}, \c c, {\k{a}}, \k{a}, \v{s}, \v s, \u{a}, \H{o}, \r{a}
  s = s.replace(/\{\\([cvuHrk])(?:\{([A-Za-z])\}|\s+([A-Za-z]))\}/g, (m, acc, ch1, ch2) => {
    const ch = ch1 || ch2;
    return LATEX_ACCENTS[acc]?.[ch] || ch;
  });
  s = s.replace(/\\([cvuHrk])(?:\{([A-Za-z])\}|\s+([A-Za-z]))/g, (m, acc, ch1, ch2) => {
    const ch = ch1 || ch2;
    return LATEX_ACCENTS[acc]?.[ch] || ch;
  });

  // An address stands as itself; a link with words of its own stands as its words.
  s = s.replace(/\\url\{([^{}]*)\}/g, '$1').replace(/\\href\{[^{}]*\}\{([^{}]*)\}/g, '$1');

  // Quotation marks as TeX writes them: ``so'' and `so'
  s = s.replace(/``/g, '“').replace(/''/g, '”').replace(/(^|[\s(\[“{])`([^`']+)'(?![A-Za-z])/g, '$1‘$2’');

  // Formatting wrappers: \emph{...}, \textit{...}, \textbf{...}, \textsc{...}
  s = s.replace(/\\(?:emph|textit|textbf|textsc|textrm|textsf|texttt)\{([^{}]*)\}/g, '$1');

  // Named symbol macros (decode \textbackslash and \textasciitilde via placeholders so later rules don't touch them)
  const BACKSLASH_TOKEN = '\uE000BSLASH\uE001';
  const LBRACE_TOKEN = '\uE000LB\uE001';
  const RBRACE_TOKEN = '\uE000RB\uE001';
  const TILDE_TOKEN = '\uE000TILDE\uE001';
  s = s.replace(/\{\\textbackslash(?:\{\})?\}/g, BACKSLASH_TOKEN);
  s = s.replace(/\\textbackslash(?:\{\}|(?![A-Za-z]))/g, BACKSLASH_TOKEN);
  s = s.replace(/\{\\textasciitilde(?:\{\})?\}/g, TILDE_TOKEN);
  s = s.replace(/\\textasciitilde(?:\{\}|(?![A-Za-z]))/g, TILDE_TOKEN);

  for (const [cmd, rep] of Object.entries(LATEX_SYMBOLS)) {
    if (cmd === '\\textbackslash' || cmd === '\\textasciitilde') continue;
    const escaped = cmd.replace(/\\/g, '\\\\');
    s = s.replace(new RegExp(`\\{${escaped}(?:\\{\\})?\\}`, 'g'), rep);
    s = s.replace(new RegExp(`${escaped}(?:\\{\\}|(?![A-Za-z]))`, 'g'), rep);
  }

  // Escaped punctuation (preserve escaped braces via tokens until outer brace stripping completes)
  s = s.replace(/\\\{/g, LBRACE_TOKEN);
  s = s.replace(/\\\}/g, RBRACE_TOKEN);
  s = s.replace(/\\~/g, TILDE_TOKEN);
  s = s.replace(/\\([&%$_#])/g, '$1');

  // Plain TeX non-breaking space (~) -> space, dashes
  s = s.replace(/~/g, ' ');
  s = s.replace(/---/g, '—').replace(/--/g, '–');

  if (!preserveOuterBraces) {
    s = s.replace(/[{}]/g, '');
  }

  s = s
    .replaceAll(BACKSLASH_TOKEN, '\\')
    .replaceAll(LBRACE_TOKEN, '{')
    .replaceAll(RBRACE_TOKEN, '}')
    .replaceAll(TILDE_TOKEN, '~');

  return s.replace(/\s+/g, ' ').trim();
}

function escapeBibtexValue(str, { verbatim = false } = {}) {
  const s = String(str ?? '');
  if (verbatim) {
    return s;
  }
  // Single-pass escaping so inserted braces in \textbackslash{} etc. are never re-escaped!
  return s.replace(/[\\{}&%$#_~^]/g, (ch) => {
    switch (ch) {
      case '\\': return '\\textbackslash{}';
      case '{': return '\\{';
      case '}': return '\\}';
      case '~': return '\\textasciitilde{}';
      case '^': return '\\textasciicircum{}';
      default: return '\\' + ch;
    }
  });
}

// ---------------------------------------------------------------------------
// BibTeX Parser & Serializer
// ---------------------------------------------------------------------------

const BIBTEX_TO_CSL_TYPE = {
  article: 'article-journal',
  book: 'book',
  booklet: 'pamphlet',
  inbook: 'chapter',
  incollection: 'chapter',
  inproceedings: 'paper-conference',
  conference: 'paper-conference',
  proceedings: 'book',
  collection: 'book',
  manual: 'report',
  mastersthesis: 'thesis',
  phdthesis: 'thesis',
  thesis: 'thesis',
  techreport: 'report',
  report: 'report',
  unpublished: 'manuscript',
  manuscript: 'manuscript',
  online: 'webpage',
  electronic: 'webpage',
  webpage: 'webpage',
  misc: 'document',
  periodical: 'periodical',
  dataset: 'dataset',
  reference: 'entry-encyclopedia',
  inreference: 'entry-encyclopedia',
};

const CSL_TO_BIBTEX_TYPE = {
  'article-journal': 'article',
  'article-magazine': 'article',
  'article-newspaper': 'article',
  book: 'book',
  chapter: 'incollection',
  'paper-conference': 'inproceedings',
  thesis: 'phdthesis',
  report: 'techreport',
  manuscript: 'unpublished',
  webpage: 'online',
  pamphlet: 'booklet',
  'entry-encyclopedia': 'inreference',
  dataset: 'dataset',
};

// What a part does not take over from the book, the volume or the journal it names in `crossref`.
const OWN_FIELDS = new Set([
  'title', 'subtitle', 'shorttitle', 'author', 'pages', 'doi', 'url', 'urldate', 'abstract', 'keywords',
  'note', 'annote', 'file', 'crossref', 'xdata', 'type', 'howpublished', 'eprint', 'language', 'langid', 'chapter',
]);

/** The fields of an entry, with those of the entries it names in `crossref` and `xdata` where it has none of its own. */
function withInherited(entry, byKey, seen = new Set()) {
  const { fields } = entry;
  if (!fields.crossref && !fields.xdata) return fields;
  if (seen.has(entry)) return fields;
  const within = new Set(seen).add(entry);
  const named = (list) => String(list || '').split(',').map((k) => byKey.get(k.trim().toLowerCase())).filter(Boolean);
  const out = { ...fields };
  // A date is taken over whole, or not at all.
  const take = (theirs, but = new Set()) => {
    const dated = out.date || out.year;
    for (const [k, v] of Object.entries(theirs)) if (!but.has(k) && !(dated && /^(?:date|year|month)$/.test(k))) out[k] ??= v;
  };
  for (const from of named(fields.xdata)) {
    take(withInherited(from, byKey, within));
  }
  for (const from of named(fields.crossref).slice(0, 1)) {
    const theirs = withInherited(from, byKey, within);
    take(theirs, OWN_FIELDS);
    const isJournal = entry.type === 'article';
    if (theirs.title && !(isJournal ? out.journal || out.journaltitle : out.booktitle)) {
      out[isJournal ? 'journaltitle' : 'booktitle'] = theirs.title;
      if (theirs.subtitle && !isJournal) out.booksubtitle ??= theirs.subtitle;
    }
  }
  return out;
}

// What biblatex calls a thesis or a report in `type`, in words.
const BIBLATEX_KINDS = {
  phdthesis: 'PhD thesis', mathesis: "Master's thesis", bathesis: "Bachelor's thesis", candthesis: 'Candidate thesis',
  techreport: 'Technical report', resreport: 'Research report',
};
const NUMBERED_IN_SERIES = new Set(['book', 'collection', 'proceedings', 'inbook', 'incollection', 'inproceedings', 'conference', 'booklet', 'reference', 'inreference']);
const NUMBERED_ITSELF = new Set(['techreport', 'report', 'manual', 'standard', 'patent']);

/** The address in `\url{...}`, or one written plainly, with the braces and brackets that belong to it, and the words beside it. */
function addressIn(raw) {
  const text = String(raw || '');
  let at = /\\(?:url|href)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(text), address = at?.[1].trim() || '';
  if (!at) {
    at = /\bhttps?:\/\/(?:[^\s{}]|\{[^{}]*\})+/.exec(text);
    address = at?.[0] || '';
    let end = address.length, spare = address.split(')').length - address.split('(').length;
    for (; end; end--) { if (address[end - 1] === ')' && spare > 0) spare--; else if (!/[.,;]/.test(address[end - 1])) break; }
    address = address.slice(0, end);
  }
  const words = decodeLatex((at ? text.replace(at[0], ' ') : text).replace(/\\(?:tt|ttfamily|texttt|small|url)(?![A-Za-z])/g, '')).replace(/\(\s*\)|\[\s*\]/g, ' ');
  return {
    address: address.replace(/[{}]/g, ''),
    words: words.replace(/^(?:[^\p{L}\p{N}“‘]|(?:url|online)(?=\s*(?:[^\p{L}\p{N}\s]|$))|(?:available(?: (?:at|from|online))*|retrieved from|accessed.*)(?![\p{L}\p{N}]))+/iu, '').replace(/(?:[\s,;:([]|[.\s]+(?:online|available(?: (?:at|from|online))*|retrieved from)(?=[\s:]*$))+$/i, ''),
  };
}

function parseBibtexFileField(rawFile) {
  if (!rawFile) return [];
  const results = [];
  for (const part of String(rawFile).split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const segs = [];
    let cur = '';
    for (let i = 0; i < trimmed.length; i++) {
      if (trimmed[i] === '\\' && i + 1 < trimmed.length && (trimmed[i + 1] === ':' || trimmed[i + 1] === ';')) {
        cur += trimmed[i + 1];
        i += 1;
      } else if (trimmed[i] === ':') {
        segs.push(cur);
        cur = '';
      } else {
        cur += trimmed[i];
      }
    }
    segs.push(cur);

    if (segs.length >= 2) {
      const title = segs[0].trim();
      const filePath = segs[1].trim();
      const mimeType = segs[2] ? segs[2].trim() : '';
      if (filePath) {
        results.push({ path: filePath, ...(title ? { title } : {}), ...(mimeType ? { mimeType } : {}) });
      }
    } else if (segs.length === 1 && segs[0].trim()) {
      results.push({ path: segs[0].trim() });
    }
  }
  return results;
}

export function parseBibtex(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const strings = new Map([
    ['jan', 'January'], ['feb', 'February'], ['mar', 'March'], ['apr', 'April'],
    ['may', 'May'], ['jun', 'June'], ['jul', 'July'], ['aug', 'August'],
    ['sep', 'September'], ['oct', 'October'], ['nov', 'November'], ['dec', 'December'],
  ]);
  const entries = [];
  const items = [];
  const warnings = [];
  let pos = 0;
  const len = src.length;

  function skipWsAndComments() {
    while (pos < len) {
      const ch = src[pos];
      if (/\s/.test(ch)) {
        pos += 1;
      } else if (ch === '%') {
        while (pos < len && src[pos] !== '\n') pos += 1;
      } else {
        break;
      }
    }
  }

  function isNewEntryAtPos(idx) {
    if (src[idx] !== '@') return false;
    // Must be at start of file or start of line (only spaces/tabs since last \n)
    let back = idx - 1;
    while (back >= 0 && (src[back] === ' ' || src[back] === '\t' || src[back] === '\r')) back -= 1;
    if (back >= 0 && src[back] !== '\n') return false;
    return /^@[A-Za-z][A-Za-z0-9_-]*\s*[{(]/.test(src.slice(idx, idx + 40));
  }

  function looksLikeFieldLineAt(idx) {
    const lineEnd = src.indexOf('\n', idx);
    const line = src.slice(idx, lineEnd === -1 ? len : lineEnd);
    return /^\s*[A-Za-z][A-Za-z0-9_-]*\s*=\s*(?:[{"0-9]|[A-Za-z]+\s*(?:,|#|\r?$))/.test(line);
  }

  function looksLikeEntryCloseLineAt(idx) {
    const lineEnd = src.indexOf('\n', idx);
    const line = src.slice(idx, lineEnd === -1 ? len : lineEnd);
    return /^\s*[})]\s*$/.test(line);
  }

  function readBraced(contextLabel = '') {
    const start = pos + 1;
    // Phase 1: normal balanced scan. Never cut off valid balanced multi-line values (e.g. notes with "alpha = 0.5,").
    let scan = start;
    let depth = 1;
    let crossedNewEntry = false;
    while (scan < len && depth > 0) {
      const ch = src[scan];
      if (ch === '\\' && scan + 1 < len) {
        scan += 2;
        continue;
      }
      if (ch === '\n' && scan + 1 < len && isNewEntryAtPos(scan + 1)) {
        crossedNewEntry = true;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      scan += 1;
    }

    if (depth === 0) {
      // Check if the closing '}' was actually the entry's own closing brace (on its own line,
      // followed directly by EOF or a new @entry{ with no remaining '}' for the entry).
      const closeIdx = scan - 1;
      const lineStart = src.lastIndexOf('\n', closeIdx - 1) + 1;
      const afterClose = src.slice(scan).trimStart();
      const continuesSameEntry =
        afterClose.startsWith(',') ||
        afterClose.startsWith('#') ||
        afterClose.startsWith('}') ||
        afterClose.startsWith(')');
      const stoleEntryClose =
        looksLikeEntryCloseLineAt(lineStart) &&
        (!afterClose || /^@[A-Za-z][A-Za-z0-9_-]*\s*[{(]/.test(afterClose));
      if ((!crossedNewEntry && !stoleEntryClose) || (crossedNewEntry && !stoleEntryClose && continuesSameEntry)) {
        pos = scan;
        return src.slice(start, closeIdx);
      }
    }

    // Phase 2: value was genuinely unclosed (EOF or crossed a top-level @entry{).
    // Recover gracefully at the next field line, closing brace line, or @entry{ with a warning.
    let rec = start;
    let recDepth = 1;
    while (rec < len && recDepth > 0) {
      const ch = src[rec];
      if (ch === '\\' && rec + 1 < len) {
        rec += 2;
        continue;
      }
      if (ch === '\n' && recDepth === 1) {
        const beforeNl = src.slice(start, rec).trimEnd();
        const nextLine = rec + 1;
        if (nextLine < len && isNewEntryAtPos(nextLine)) {
          warnings.push(`Unclosed braced value in BibTeX entry "${contextLabel}" ended before next "@" entry.`);
          pos = nextLine;
          return beforeNl.replace(/,\s*$/, '');
        }
        if (beforeNl.endsWith(',') && nextLine < len && (looksLikeFieldLineAt(nextLine) || looksLikeEntryCloseLineAt(nextLine))) {
          warnings.push(`Unclosed braced value in BibTeX entry "${contextLabel}" ended before next field.`);
          pos = nextLine;
          return beforeNl.slice(0, -1).trimEnd();
        }
      }
      if (ch === '{') recDepth += 1;
      else if (ch === '}') recDepth -= 1;
      rec += 1;
    }
    warnings.push(`Unclosed braced value in BibTeX entry "${contextLabel}" reached end of file.`);
    pos = rec;
    return src.slice(start, rec - (recDepth === 0 ? 1 : 0));
  }

  function readQuoted(contextLabel = '') {
    const start = pos + 1;
    // Phase 1: normal balanced scan. Never cut off valid balanced multi-line quoted values.
    let scan = start;
    let depth = 0;
    let crossedNewEntry = false;
    let closedAt = -1;
    while (scan < len) {
      const ch = src[scan];
      if (ch === '\\' && scan + 1 < len) {
        scan += 2;
        continue;
      }
      if (ch === '\n' && scan + 1 < len && isNewEntryAtPos(scan + 1)) {
        crossedNewEntry = true;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === '"' && depth === 0) {
        closedAt = scan;
        break;
      }
      scan += 1;
    }

    if (closedAt !== -1 && !crossedNewEntry) {
      pos = closedAt + 1;
      return src.slice(start, closedAt);
    }

    // Phase 2: quoted value was genuinely unclosed; recover cleanly before next field / '}' / '@entry{'.
    let rec = start;
    let recDepth = 0;
    while (rec < len) {
      const ch = src[rec];
      if (ch === '\\' && rec + 1 < len) {
        rec += 2;
        continue;
      }
      if (ch === '\n' && recDepth === 0) {
        const beforeNl = src.slice(start, rec).trimEnd();
        const nextLine = rec + 1;
        if (nextLine < len && isNewEntryAtPos(nextLine)) {
          warnings.push(`Unclosed quoted value in BibTeX entry "${contextLabel}" ended before next "@" entry.`);
          pos = nextLine;
          return beforeNl.replace(/,\s*$/, '');
        }
        if (beforeNl.endsWith(',') && nextLine < len && (looksLikeFieldLineAt(nextLine) || looksLikeEntryCloseLineAt(nextLine))) {
          warnings.push(`Unclosed quoted value in BibTeX entry "${contextLabel}" ended before next field.`);
          pos = nextLine;
          return beforeNl.slice(0, -1).trimEnd();
        }
      }
      if (ch === '{') recDepth += 1;
      else if (ch === '}') recDepth = Math.max(0, recDepth - 1);
      rec += 1;
    }
    warnings.push(`Unclosed quoted value in BibTeX entry "${contextLabel}" reached end of file.`);
    pos = rec;
    return src.slice(start);
  }

  function readAtom(contextLabel = '') {
    skipWsAndComments();
    if (pos >= len) return '';
    const ch = src[pos];
    if (ch === '{') return readBraced(contextLabel);
    if (ch === '"') return readQuoted(contextLabel);
    const start = pos;
    while (pos < len && !/[\s,=#{}()"]/.test(src[pos])) pos += 1;
    const token = src.slice(start, pos);
    const key = token.toLowerCase();
    return strings.has(key) ? strings.get(key) : token;
  }

  function readValue(contextLabel = '') {
    let val = readAtom(contextLabel);
    while (true) {
      skipWsAndComments();
      if (pos < len && src[pos] === '#') {
        pos += 1;
        val += readAtom(contextLabel);
      } else {
        break;
      }
    }
    return val;
  }

  while (pos < len) {
    const at = src.indexOf('@', pos);
    if (at === -1) break;
    pos = at + 1;

    const typeStart = pos;
    while (pos < len && /[A-Za-z0-9_-]/.test(src[pos])) pos += 1;
    const entryType = src.slice(typeStart, pos).toLowerCase();
    skipWsAndComments();
    if (pos >= len || (src[pos] !== '{' && src[pos] !== '(')) {
      continue;
    }
    const openChar = src[pos];
    const closeChar = openChar === '{' ? '}' : ')';
    pos += 1;

    if (entryType === 'comment' || entryType === 'preamble') {
      let depth = 1;
      while (pos < len && depth > 0) {
        if (src[pos] === openChar) depth += 1;
        else if (src[pos] === closeChar) depth -= 1;
        pos += 1;
      }
      continue;
    }

    if (entryType === 'string') {
      skipWsAndComments();
      const kStart = pos;
      while (pos < len && /[A-Za-z0-9_:-]/.test(src[pos])) pos += 1;
      const macroKey = src.slice(kStart, pos).toLowerCase();
      skipWsAndComments();
      if (src[pos] === '=') {
        pos += 1;
        const macroVal = readValue();
        if (macroKey) strings.set(macroKey, macroVal);
      }
      while (pos < len && src[pos] !== closeChar) pos += 1;
      if (src[pos] === closeChar) pos += 1;
      continue;
    }

    skipWsAndComments();
    const keyStart = pos;
    while (pos < len && src[pos] !== ',' && src[pos] !== closeChar && !/\s/.test(src[pos])) {
      pos += 1;
    }
    const citeKey = src.slice(keyStart, pos).trim();
    skipWsAndComments();
    if (src[pos] === ',') pos += 1;

    const fields = {};
    let closedProperly = false;
    while (pos < len) {
      skipWsAndComments();
      if (pos >= len) break;
      if (src[pos] === closeChar) {
        pos += 1;
        closedProperly = true;
        break;
      }
      // Guard against an unclosed entry running into the next @entry{...}
      if (isNewEntryAtPos(pos)) {
        warnings.push(`Unclosed BibTeX entry "${citeKey || entryType}" ended before the next "@" entry.`);
        closedProperly = true;
        break;
      }

      const fStart = pos;
      while (pos < len && /[A-Za-z0-9_:-]/.test(src[pos])) pos += 1;
      const fieldName = src.slice(fStart, pos).toLowerCase();
      skipWsAndComments();
      if (!fieldName) {
        pos += 1;
        continue;
      }
      if (src[pos] !== '=') {
        while (pos < len && src[pos] !== ',' && src[pos] !== closeChar && !isNewEntryAtPos(pos)) pos += 1;
        if (src[pos] === ',') pos += 1;
        continue;
      }
      pos += 1;
      const value = readValue(citeKey || entryType);
      fields[fieldName] = value;
      skipWsAndComments();
      if (src[pos] === ',') pos += 1;
    }

    if (!closedProperly) {
      warnings.push(`Unclosed BibTeX entry "${citeKey || entryType}" reached end of file.`);
    }

    entries.push({ type: entryType, key: citeKey, fields });
  }

  const byKey = new Map();
  for (const e of entries) if (e.key && !byKey.has(e.key.toLowerCase())) byKey.set(e.key.toLowerCase(), e);
  for (const entry of entries) {
    const { type: entryType, key: citeKey } = entry;
    if (entryType === 'xdata') continue;
    const fields = withInherited(entry, byKey);
    const arxiv = fields.eprint && /arxiv/i.test(fields.archiveprefix || fields.eprinttype || '') ? decodeLatex(fields.eprint, { verbatim: true }).replace(/^arxiv:/i, '') : '';
    const printedAt = addressIn(fields.howpublished), noted = entryType === 'misc' ? addressIn(fields.note) : {};
    // The field for an address is taken as it stands, but for a command of TeX around it. A note may only mention an address: it is that of the work when nothing else stands there.
    const address = (/\\(?:url|href)\s*\{/.test(fields.url) && addressIn(fields.url).address) || fields.url || printedAt.address || (arxiv && !fields.doi ? 'https://arxiv.org/abs/' + arxiv : '') || (noted.words ? '' : noted.address);
    // What somebody published is no web page for having an address.
    const cslType = entryType === 'misc' && address && !fields.publisher && !fields.organization && !fields.institution && !printedAt.words ? 'webpage' : BIBTEX_TO_CSL_TYPE[entryType] || 'document';
    const rawTitle = fields.title ? decodeLatex(fields.title) : '';
    const rawSubtitle = fields.subtitle ? decodeLatex(fields.subtitle) : '';
    const title = rawSubtitle && rawTitle && !rawTitle.includes(rawSubtitle)
      ? `${rawTitle}: ${rawSubtitle}`
      : (rawTitle || rawSubtitle);

    if (!title) {
      warnings.push(`Skipped BibTeX entry "${citeKey || entryType}" with no title.`);
      continue;
    }

    const csl = {
      ...(citeKey ? { id: citeKey } : {}),
      type: cslType,
      title,
    };

    if (fields.shorttitle) csl['title-short'] = decodeLatex(fields.shorttitle);
    if (fields.author) csl.author = normalizeNameList(decodeLatex(fields.author, { preserveOuterBraces: true }), { bibtexOrder: true });
    if (fields.editor) csl.editor = normalizeNameList(decodeLatex(fields.editor, { preserveOuterBraces: true }), { bibtexOrder: true });
    if (fields.translator) csl.translator = normalizeNameList(decodeLatex(fields.translator, { preserveOuterBraces: true }), { bibtexOrder: true });

    const container = fields.journaltitle || fields.journal || fields.booktitle;
    if (container) {
      const name = decodeLatex(container), more = container === fields.booktitle && fields.booksubtitle ? decodeLatex(fields.booksubtitle) : '';
      csl['container-title'] = more && !name.includes(more) ? `${name}: ${more}` : name;
    } else if (arxiv && cslType === 'webpage') {
      csl['container-title'] = 'arXiv';
    }
    if (fields.series) csl['collection-title'] = decodeLatex(fields.series);
    if (fields.volume) csl.volume = decodeLatex(fields.volume);
    // The number of a journal is its issue; that of a book is its place in the series, and a report has one of its own.
    if (fields.issue) csl.issue = decodeLatex(fields.issue);
    else if (fields.number) csl[NUMBERED_ITSELF.has(entryType) ? 'number' : NUMBERED_IN_SERIES.has(entryType) ? 'collection-number' : 'issue'] = decodeLatex(fields.number);
    if (fields.pages) csl.page = decodeLatex(fields.pages);
    if (fields.publisher) csl.publisher = decodeLatex(fields.publisher);
    if (fields.school || fields.institution || fields.organization) {
      if (!csl.publisher) csl.publisher = decodeLatex(fields.school || fields.institution || fields.organization);
    }
    if (printedAt.words && !csl.publisher) csl.publisher = printedAt.words;
    if (fields.address || fields.location) csl['publisher-place'] = decodeLatex(fields.location || fields.address);
    if (fields.edition) csl.edition = decodeLatex(fields.edition);
    // Verbatim fields: never replace ~ or -- inside URLs, DOIs, ISBNs, ISSNs
    if (fields.doi) csl.DOI = decodeLatex(fields.doi, { verbatim: true });
    if (fields.isbn) csl.ISBN = decodeLatex(fields.isbn, { verbatim: true });
    if (fields.issn) csl.ISSN = decodeLatex(fields.issn, { verbatim: true });
    if (address) csl.URL = decodeLatex(address, { verbatim: true });
    if (fields.language || fields.langid) csl.language = decodeLatex(fields.language || fields.langid);
    if (fields.abstract) csl.abstract = decodeLatex(fields.abstract);
    if (fields.note || fields.annote) csl.note = decodeLatex(fields.note || fields.annote);
    if (fields.keywords) csl.keyword = decodeLatex(fields.keywords);
    if (fields.chapter) csl['chapter-number'] = decodeLatex(fields.chapter);
    if (fields.type) {
      csl.genre = BIBLATEX_KINDS[fields.type.trim().toLowerCase()] || decodeLatex(fields.type);
    } else if (entryType === 'phdthesis') {
      csl.genre = 'PhD thesis';
    } else if (entryType === 'mastersthesis') {
      csl.genre = "Master's thesis";
    }

    if (fields.date) {
      csl.issued = normalizeDate(decodeLatex(fields.date, { verbatim: true }));
    } else if (fields.year) {
      const yStr = decodeLatex(fields.year, { verbatim: true });
      const yNum = Number(yStr);
      const mNum = parseMonthNumber(fields.month ? decodeLatex(fields.month) : null);
      if (Number.isFinite(yNum)) {
        csl.issued = { 'date-parts': [mNum ? [yNum, mNum] : [yNum]] };
      } else {
        csl.issued = normalizeDate(yStr);
      }
    }

    if (fields.origdate || fields.origyear) {
      csl['original-date'] = normalizeDate(decodeLatex(fields.origdate || fields.origyear, { verbatim: true }));
    }
    if (fields.urldate) {
      csl.accessed = normalizeDate(decodeLatex(fields.urldate, { verbatim: true }));
    }

    if (fields.file) {
      const attachments = parseBibtexFileField(fields.file);
      if (attachments.length) {
        csl._attachments = attachments;
      }
    }

    items.push(csl);
  }

  return { items, warnings };
}

export function serializeBibtex(sources) {
  const blocks = [];
  for (const s of sources) {
    let bibType = CSL_TO_BIBTEX_TYPE[s.type] || 'misc';
    if (s.type === 'thesis' && s.genre && /master/i.test(s.genre)) {
      bibType = 'mastersthesis';
    }
    const key = s.id || 'source';
    const lines = [`@${bibType}{${key},`];
    const addField = (name, val, { verbatim = false } = {}) => {
      if (val == null || val === '') return;
      lines.push(`  ${name} = {${escapeBibtexValue(val, { verbatim })}},`);
    };

    const formatBibNames = (list) =>
      (list || [])
        .map((n) => formatNameForBibtex(n))
        .filter(Boolean)
        .join(' and ');

    if (s.author?.length) addField('author', formatBibNames(s.author));
    if (s.editor?.length) addField('editor', formatBibNames(s.editor));
    if (s.translator?.length) addField('translator', formatBibNames(s.translator));
    addField('title', s.title);
    addField('shorttitle', s['title-short']);

    if (s['container-title']) {
      const containerKey = bibType === 'article' ? 'journal' : 'booktitle';
      addField(containerKey, s['container-title']);
    }
    addField('series', s['collection-title']);
    addField('volume', s.volume);
    addField('number', s.issue || (NUMBERED_ITSELF.has(bibType) ? s.number : s['collection-number']) || s.number);
    if (s.page) addField('pages', String(s.page).replace(/–/g, '--'), { verbatim: true });
    addField('publisher', s.publisher);
    addField('address', s['publisher-place']);
    addField('edition', s.edition);
    if (s.genre && !(bibType === 'phdthesis' && /^phd thesis$/i.test(s.genre)) && !(bibType === 'mastersthesis' && /^master'?s thesis$/i.test(s.genre))) {
      addField('type', s.genre);
    }

    const issuedParts = s.issued?.['date-parts']?.[0];
    if (issuedParts?.[0] != null) {
      if (issuedParts.length >= 3) {
        addField('date', formatIsoDate(s.issued), { verbatim: true });
      }
      addField('year', String(issuedParts[0]), { verbatim: true });
      if (issuedParts[1]) {
        const months = ['', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
        if (months[issuedParts[1]]) lines.push(`  month = ${months[issuedParts[1]]},`);
      }
    } else if (s.issued?.literal) {
      addField('year', s.issued.literal);
    }

    const origDateStr = formatIsoDate(s['original-date']);
    if (origDateStr) addField('origdate', origDateStr, { verbatim: true });

    const accessedStr = formatIsoDate(s.accessed);
    if (accessedStr) addField('urldate', accessedStr, { verbatim: true });

    addField('doi', s.DOI, { verbatim: true });
    addField('isbn', s.ISBN, { verbatim: true });
    addField('issn', s.ISSN, { verbatim: true });
    addField('url', s.URL, { verbatim: true });
    addField('language', s.language);
    addField('abstract', s.abstract);
    addField('note', s.note);
    addField('keywords', s.keyword);

    lines.push('}');
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n') + (blocks.length ? '\n' : '');
}

// ---------------------------------------------------------------------------
// RIS Parser & Serializer
// ---------------------------------------------------------------------------

const RIS_TO_CSL_TYPE = {
  BOOK: 'book',
  EBOOK: 'book',
  EDBOOK: 'book',
  JOUR: 'article-journal',
  EJOUR: 'article-journal',
  JFULL: 'article-journal',
  MGZN: 'article-magazine',
  NEWS: 'article-newspaper',
  CHAP: 'chapter',
  ECHAP: 'chapter',
  CONF: 'paper-conference',
  CPAPER: 'paper-conference',
  THES: 'thesis',
  RPRT: 'report',
  ELEC: 'webpage',
  WEB: 'webpage',
  BLOG: 'post-weblog',
  MANSCPT: 'manuscript',
  ENCYC: 'entry-encyclopedia',
  DICT: 'entry-dictionary',
  DATA: 'dataset',
  PAMP: 'pamphlet',
  MPCT: 'motion_picture',
  MAP: 'map',
  GEN: 'document',
};

const CSL_TO_RIS_TYPE = {
  book: 'BOOK',
  'article-journal': 'JOUR',
  'article-magazine': 'MGZN',
  'article-newspaper': 'NEWS',
  chapter: 'CHAP',
  'paper-conference': 'CPAPER',
  thesis: 'THES',
  report: 'RPRT',
  webpage: 'ELEC',
  manuscript: 'MANSCPT',
  'entry-encyclopedia': 'ENCYC',
  'entry-dictionary': 'DICT',
  dataset: 'DATA',
  pamphlet: 'PAMP',
  document: 'GEN',
};

function parseRisDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const parts = s.split('/');
  if (/^-?\d{1,4}$/.test(parts[0].trim())) {
    const tuple = [Number(parts[0].trim())];
    if (parts[1] && /^\d{1,2}$/.test(parts[1].trim())) {
      const m = Number(parts[1].trim());
      if (m >= 1 && m <= 12) tuple.push(m);
    }
    if (parts[2] && /^\d{1,2}$/.test(parts[2].trim()) && tuple.length === 2) {
      const d = Number(parts[2].trim());
      if (d >= 1 && d <= 31) tuple.push(d);
    }
    return { 'date-parts': [tuple] };
  }
  return normalizeDate(s);
}

function formatRisDate(dateObj) {
  if (!dateObj || typeof dateObj !== 'object') return '';
  const tuple = dateObj['date-parts']?.[0];
  if (Array.isArray(tuple) && tuple[0] != null) {
    const y = String(tuple[0]);
    if (tuple.length === 1) return y;
    const mm = String(tuple[1]).padStart(2, '0');
    const dd = tuple[2] ? String(tuple[2]).padStart(2, '0') : '';
    return `${y}/${mm}/${dd}/`;
  }
  return dateObj.literal || '';
}

function looksLikeIssn(val) {
  return /^\d{4}-\d{3}[\dxX]$/.test(String(val || '').trim());
}

export function parseRis(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const items = [];
  const warnings = [];
  let current = null;
  let lastTag = null;

  function pushRecord(rec) {
    const type = RIS_TO_CSL_TYPE[String(rec.TY || 'GEN').trim().toUpperCase()] || 'document';
    const title = rec.TI?.[0] || rec.T1?.[0] || '';
    if (!title) {
      warnings.push('Skipped RIS record with no title.');
      return;
    }

    const csl = {
      ...(rec.ID?.[0] ? { id: rec.ID[0] } : {}),
      type,
      title,
    };

    if (rec.ST?.[0]) csl['title-short'] = rec.ST[0];
    const authors = [...(rec.AU || []), ...(rec.A1 || [])];
    if (authors.length) csl.author = normalizeNameList(authors, { bibtexOrder: false });
    const editors = [...(rec.ED || []), ...(rec.A2 || [])];
    if (editors.length) csl.editor = normalizeNameList(editors, { bibtexOrder: false });
    const translators = rec.A4 || [];
    if (translators.length) csl.translator = normalizeNameList(translators, { bibtexOrder: false });

    const container = rec.JF?.[0] || rec.JO?.[0] || rec.T2?.[0];
    if (container) csl['container-title'] = container;
    if (rec.J2?.[0]) csl['container-title-short'] = rec.J2[0];
    if (rec.T3?.[0]) csl['collection-title'] = rec.T3[0];
    if (rec.VL?.[0]) csl.volume = rec.VL[0];
    if (rec.IS?.[0]) csl.issue = rec.IS[0];

    const sp = rec.SP?.[0];
    const ep = rec.EP?.[0];
    if (sp && ep) csl.page = `${sp}–${ep}`;
    else if (sp) csl.page = sp;

    if (rec.PB?.[0]) csl.publisher = rec.PB[0];
    if (rec.CY?.[0] || rec.PP?.[0]) csl['publisher-place'] = rec.CY?.[0] || rec.PP?.[0];
    if (rec.ET?.[0]) csl.edition = rec.ET[0];
    if (rec.M3?.[0]) csl.genre = rec.M3[0];
    if (rec.DO?.[0]) csl.DOI = rec.DO[0];

    for (const sn of rec.SN || []) {
      if (looksLikeIssn(sn)) {
        if (!csl.ISSN) csl.ISSN = sn;
      } else {
        if (!csl.ISBN) csl.ISBN = sn;
      }
    }

    if (rec.UR?.[0] || rec.L2?.[0]) csl.URL = rec.UR?.[0] || rec.L2?.[0];
    if (rec.LA?.[0]) csl.language = rec.LA[0];
    if (rec.AB?.[0] || rec.N2?.[0]) csl.abstract = rec.AB?.[0] || rec.N2?.[0];
    if (rec.N1?.length) csl.note = rec.N1.join('\n');
    if (rec.KW?.length) csl.keyword = rec.KW.join(', ');

    const issuedRaw = rec.DA?.[0] || rec.PY?.[0] || rec.Y1?.[0];
    if (issuedRaw) csl.issued = parseRisDate(issuedRaw);
    if (rec.OP?.[0]) csl['original-date'] = parseRisDate(rec.OP[0]);
    if (rec.Y2?.[0]) csl.accessed = parseRisDate(rec.Y2[0]);

    if (rec.L1?.length) {
      csl._attachments = rec.L1.map((p) => ({
        path: p.replace(/^file:\/\//i, ''),
      }));
    }

    items.push(csl);
  }

  for (const line of lines) {
    const m = /^([A-Z0-9]{2})\s{2}-\s?(.*)$/.exec(line);
    if (m) {
      const tag = m[1];
      const val = m[2].trim();
      if (tag === 'TY') {
        if (current) pushRecord(current);
        current = { TY: val };
        lastTag = 'TY';
      } else if (tag === 'ER') {
        if (current) pushRecord(current);
        current = null;
        lastTag = null;
      } else if (current) {
        if (!current[tag]) current[tag] = [];
        if (val) current[tag].push(val);
        lastTag = tag;
      }
    } else if (current && lastTag && lastTag !== 'TY' && line.trim()) {
      const arr = current[lastTag];
      if (Array.isArray(arr) && arr.length) {
        arr[arr.length - 1] += ' ' + line.trim();
      }
    }
  }
  if (current) pushRecord(current);

  return { items, warnings };
}

export function serializeRis(sources) {
  const records = [];
  for (const s of sources) {
    const lines = [];
    const add = (tag, val) => {
      if (val == null || val === '') return;
      lines.push(`${tag}  - ${String(val).replace(/\r?\n/g, ' ')}`);
    };

    add('TY', CSL_TO_RIS_TYPE[s.type] || 'GEN');
    add('ID', s.id);
    add('TI', s.title);
    add('ST', s['title-short']);
    for (const a of s.author || []) add('AU', formatNameFamilyFirst(a));
    for (const e of s.editor || []) add('ED', formatNameFamilyFirst(e));
    for (const t of s.translator || []) add('A4', formatNameFamilyFirst(t));

    if (s['container-title']) {
      add(s.type === 'article-journal' ? 'JO' : 'T2', s['container-title']);
    }
    add('T3', s['collection-title']);
    add('VL', s.volume);
    add('IS', s.issue || s.number);
    if (s.page) {
      const pMatch = /^([^\s–-]+)\s*[–-]\s*([^\s–-]+)$/.exec(String(s.page).trim());
      if (pMatch) {
        add('SP', pMatch[1]);
        add('EP', pMatch[2]);
      } else {
        add('SP', s.page);
      }
    }

    const issuedParts = s.issued?.['date-parts']?.[0];
    if (issuedParts?.[0] != null) {
      add('PY', String(issuedParts[0]));
      if (issuedParts.length > 1) {
        add('DA', formatRisDate(s.issued));
      }
    }
    if (s['original-date']) add('OP', formatRisDate(s['original-date']));
    if (s.accessed) add('Y2', formatRisDate(s.accessed));

    add('PB', s.publisher);
    add('CY', s['publisher-place']);
    add('ET', s.edition);
    add('M3', s.genre);
    add('DO', s.DOI);
    if (s.ISBN) add('SN', s.ISBN);
    if (s.ISSN) add('SN', s.ISSN);
    add('UR', s.URL);
    add('LA', s.language);
    add('AB', s.abstract);
    add('N1', s.note);
    if (s.keyword) {
      for (const kw of String(s.keyword).split(/[,;]/).map((x) => x.trim()).filter(Boolean)) {
        add('KW', kw);
      }
    }
    lines.push('ER  - ');
    records.push(lines.join('\n'));
  }
  return records.join('\n\n') + (records.length ? '\n' : '');
}

// ---------------------------------------------------------------------------
// CSL-JSON Parser & Serializer
// ---------------------------------------------------------------------------

export function parseCslJson(textOrObj) {
  let parsed = textOrObj;
  if (typeof textOrObj === 'string') {
    const trimmed = textOrObj.replace(/^\uFEFF/, '').trim();
    if (!trimmed) return { items: [], warnings: [] };
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw httpError(400, 'Invalid CSL-JSON input.');
    }
  }

  let list;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) {
    list = parsed.items;
  } else if (parsed && typeof parsed === 'object') {
    list = [parsed];
  } else {
    throw httpError(400, 'CSL-JSON must be an object or array of objects.');
  }

  const items = [];
  const warnings = [];
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      warnings.push(`Skipped non-object CSL-JSON entry at index ${i}.`);
      continue;
    }
    items.push(raw);
  }
  return { items, warnings };
}

export function serializeCslJson(sources, { includeInternal = false } = {}) {
  const payload = includeInternal ? sources : sources.map(stripInternalFields);
  return JSON.stringify(payload, null, 2) + '\n';
}

// ---------------------------------------------------------------------------
// Format detection + unified import/export
// ---------------------------------------------------------------------------

export function detectFormat(content, filename = '') {
  const ext = String(filename || '').toLowerCase();
  if (ext.endsWith('.bib') || ext.endsWith('.bibtex')) return 'bibtex';
  if (ext.endsWith('.ris')) return 'ris';
  if (ext.endsWith('.json') || ext.endsWith('.csljson')) return 'csl-json';
  if (ext.endsWith('.rdf')) return 'zotero-rdf';

  const trimmed = String(content || '').replace(/^\uFEFF/, '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'csl-json';
  if (/^TY\s{2}-/m.test(trimmed)) return 'ris';
  if (/^@[A-Za-z]+\s*[{(]/m.test(trimmed)) return 'bibtex';
  if (/^<\?xml|<rdf:RDF\b/i.test(trimmed)) return 'zotero-rdf';
  return null;
}

export async function importSourcesFromText(
  archiveDir,
  { format = null, content, filename = '', onDuplicate = 'rename' } = {}
) {
  if (content == null || (typeof content === 'string' && !content.trim())) {
    throw httpError(400, 'Import content is empty.');
  }

  const resolvedFormat = (format ? String(format).toLowerCase() : detectFormat(content, filename));
  if (!resolvedFormat) {
    throw httpError(400, 'Could not determine bibliography format. Provide BibTeX, RIS, or CSL-JSON.');
  }

  let parsed;
  if (resolvedFormat === 'bibtex' || resolvedFormat === 'bib') {
    parsed = parseBibtex(content);
  } else if (resolvedFormat === 'ris') {
    parsed = parseRis(content);
  } else if (resolvedFormat === 'csl-json' || resolvedFormat === 'csl' || resolvedFormat === 'json') {
    parsed = parseCslJson(content);
  } else {
    throw httpError(400, `Unsupported bibliography format: ${resolvedFormat}`);
  }

  const imported = [];
  const completed = [];
  const skipped = [];
  const errors = [];
  const warnings = [...parsed.warnings];
  const batchIndex = await createImportBatchIndex(archiveDir);

  for (const rawItem of parsed.items) {
    const cleanItem = { ...rawItem };
    delete cleanItem._attachments;
    try {
      const { source, added } = await importSingleSource(
        archiveDir,
        {
          ...cleanItem,
          'x-alexandria': {
            ...(cleanItem['x-alexandria'] || {}),
            importedFrom: resolvedFormat,
          },
        },
        { onDuplicate, batchIndex, replaceAttachments: false }
      );
      if (added) completed.push({ id: source.id, title: source.title, added });
      else imported.push(source);
    } catch (err) {
      if (err && err.statusCode === 409 && (onDuplicate === 'skip' || onDuplicate === 'complete')) {
        skipped.push({ id: rawItem.id || null, title: rawItem.title || '', reason: err.message });
      } else {
        errors.push({ id: rawItem.id || null, title: rawItem.title || '', error: err?.message || String(err) });
      }
    }
  }

  return {
    format: resolvedFormat,
    imported,
    completed,
    skipped,
    errors,
    warnings,
  };
}

export async function exportSources(archiveDir, { format = 'csl-json', ids = null, includeInternal = false } = {}) {
  let sources = await listSources(archiveDir);
  if (Array.isArray(ids) && ids.length) {
    const wanted = new Set(ids.map(String));
    sources = sources.filter((s) => wanted.has(s.id));
  }

  const fmt = String(format || 'csl-json').toLowerCase();
  if (fmt === 'bibtex' || fmt === 'bib') {
    return {
      format: 'bibtex',
      mimeType: 'application/x-bibtex; charset=utf-8',
      extension: '.bib',
      count: sources.length,
      content: serializeBibtex(sources),
    };
  }
  if (fmt === 'ris') {
    return {
      format: 'ris',
      mimeType: 'application/x-research-info-systems; charset=utf-8',
      extension: '.ris',
      count: sources.length,
      content: serializeRis(sources),
    };
  }
  if (fmt === 'csl-json' || fmt === 'csl' || fmt === 'json') {
    return {
      format: 'csl-json',
      mimeType: 'application/vnd.citationstyles.csl+json; charset=utf-8',
      extension: '.json',
      count: sources.length,
      content: serializeCslJson(sources, { includeInternal }),
    };
  }
  throw httpError(400, `Unsupported export format: ${format}`);
}
