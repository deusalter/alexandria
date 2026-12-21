import {
  createSource,
  listSources,
  stripInternalFields,
} from './sources.mjs';
import {
  extractYear,
  formatNameFamilyFirst,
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
  'c': { c: 'ç', C: 'Ç', s: 'ş', S: 'Ş', t: 'ţ', T: 'Ţ' },
  'v': { c: 'č', C: 'Č', s: 'š', S: 'Š', z: 'ž', Z: 'Ž', r: 'ř', R: 'Ř', n: 'ň', N: 'Ň' },
  'u': { a: 'ă', g: 'ğ', A: 'Ă', G: 'Ğ' },
  'H': { o: 'ő', u: 'ű', O: 'Ő', U: 'Ű' },
  'r': { a: 'å', A: 'Å', u: 'ů', U: 'Ů' },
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
  '\\textendash': '–',
  '\\textemdash': '—',
  '\\textquoteleft': '‘',
  '\\textquoteright': '’',
  '\\textquotedblleft': '“',
  '\\textquotedblright': '”',
};

export function decodeLatex(raw, { preserveOuterBraces = false } = {}) {
  let s = String(raw || '');
  // Accents like {\'e}, \'e, \'{e}, \c{c}, \v{s}
  s = s.replace(/\{\\(['`^"~=cvuHr])\s*\{?([A-Za-z])\}?\}/g, (m, acc, ch) => LATEX_ACCENTS[acc]?.[ch] || ch);
  s = s.replace(/\\(['`^"~=])\{?([A-Za-z])\}?/g, (m, acc, ch) => LATEX_ACCENTS[acc]?.[ch] || ch);
  s = s.replace(/\\([cvuHr])\{([A-Za-z])\}/g, (m, acc, ch) => LATEX_ACCENTS[acc]?.[ch] || ch);

  // Named symbol macros like {\ss}, \ae{}
  for (const [cmd, rep] of Object.entries(LATEX_SYMBOLS)) {
    const escaped = cmd.replace(/\\/g, '\\\\');
    s = s.replace(new RegExp(`\\{${escaped}\\}`, 'g'), rep);
    s = s.replace(new RegExp(`${escaped}(?:\\{\\}|(?![A-Za-z]))`, 'g'), rep);
  }

  // Formatting wrappers: \emph{...}, \textit{...}, \textbf{...}, \textsc{...}
  s = s.replace(/\\(?:emph|textit|textbf|textsc|textrm|textsf|texttt)\{([^{}]*)\}/g, '$1');

  // Escaped punctuation
  s = s.replace(/\\([&%$_#{}])/g, '$1');
  s = s.replace(/~/g, ' ');
  s = s.replace(/---/g, '—').replace(/--/g, '–');

  if (!preserveOuterBraces) {
    // Strip BibTeX case-protection braces
    s = s.replace(/[{}]/g, '');
  }
  return s.replace(/\s+/g, ' ').trim();
}

function escapeBibtexValue(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_])/g, '\\$1')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}');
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

function parseBibtexFileField(rawFile) {
  if (!rawFile) return [];
  // Zotero Better BibTeX / JabRef format: "Label:path/to/file.pdf:application/pdf;Label2:..."
  const results = [];
  for (const part of String(rawFile).split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    // Split on unescaped colons (preserving Windows drive letter like C:\)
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

  function readBraced() {
    pos += 1; // skip '{'
    let depth = 1;
    const start = pos;
    while (pos < len && depth > 0) {
      const ch = src[pos];
      if (ch === '\\' && pos + 1 < len) {
        pos += 2;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      pos += 1;
    }
    return src.slice(start, pos - (depth === 0 ? 1 : 0));
  }

  function readQuoted() {
    pos += 1; // skip '"'
    let depth = 0;
    const start = pos;
    while (pos < len) {
      const ch = src[pos];
      if (ch === '\\' && pos + 1 < len) {
        pos += 2;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === '"' && depth === 0) {
        pos += 1;
        return src.slice(start, pos - 1);
      }
      pos += 1;
    }
    return src.slice(start);
  }

  function readAtom() {
    skipWsAndComments();
    if (pos >= len) return '';
    const ch = src[pos];
    if (ch === '{') return readBraced();
    if (ch === '"') return readQuoted();
    const start = pos;
    while (pos < len && !/[\s,=#{}()"]/.test(src[pos])) pos += 1;
    const token = src.slice(start, pos);
    const key = token.toLowerCase();
    return strings.has(key) ? strings.get(key) : token;
  }

  function readValue() {
    let val = readAtom();
    while (true) {
      skipWsAndComments();
      if (pos < len && src[pos] === '#') {
        pos += 1;
        val += readAtom();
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

    // Read entry type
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

    // Read citation key
    skipWsAndComments();
    const keyStart = pos;
    while (pos < len && src[pos] !== ',' && src[pos] !== closeChar && !/\s/.test(src[pos])) {
      pos += 1;
    }
    const citeKey = src.slice(keyStart, pos).trim();
    skipWsAndComments();
    if (src[pos] === ',') pos += 1;

    const fields = {};
    while (pos < len) {
      skipWsAndComments();
      if (pos >= len || src[pos] === closeChar) {
        if (src[pos] === closeChar) pos += 1;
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
        while (pos < len && src[pos] !== ',' && src[pos] !== closeChar) pos += 1;
        if (src[pos] === ',') pos += 1;
        continue;
      }
      pos += 1;
      const value = readValue();
      fields[fieldName] = value;
      skipWsAndComments();
      if (src[pos] === ',') pos += 1;
    }

    const cslType = BIBTEX_TO_CSL_TYPE[entryType] || 'document';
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
    if (fields.author) csl.author = normalizeNameList(decodeLatex(fields.author, { preserveOuterBraces: true }));
    if (fields.editor) csl.editor = normalizeNameList(decodeLatex(fields.editor, { preserveOuterBraces: true }));
    if (fields.translator) csl.translator = normalizeNameList(decodeLatex(fields.translator, { preserveOuterBraces: true }));

    const container = fields.journaltitle || fields.journal || fields.booktitle;
    if (container) csl['container-title'] = decodeLatex(container);
    if (fields.series) csl['collection-title'] = decodeLatex(fields.series);
    if (fields.volume) csl.volume = decodeLatex(fields.volume);
    if (fields.number || fields.issue) csl.issue = decodeLatex(fields.issue || fields.number);
    if (fields.pages) csl.page = decodeLatex(fields.pages);
    if (fields.publisher) csl.publisher = decodeLatex(fields.publisher);
    if (fields.school || fields.institution || fields.organization) {
      if (!csl.publisher) csl.publisher = decodeLatex(fields.school || fields.institution || fields.organization);
    }
    if (fields.address || fields.location) csl['publisher-place'] = decodeLatex(fields.location || fields.address);
    if (fields.edition) csl.edition = decodeLatex(fields.edition);
    if (fields.doi) csl.DOI = decodeLatex(fields.doi);
    if (fields.isbn) csl.ISBN = decodeLatex(fields.isbn);
    if (fields.issn) csl.ISSN = decodeLatex(fields.issn);
    if (fields.url) csl.URL = decodeLatex(fields.url);
    if (fields.language || fields.langid) csl.language = decodeLatex(fields.language || fields.langid);
    if (fields.abstract) csl.abstract = decodeLatex(fields.abstract);
    if (fields.note || fields.annote) csl.note = decodeLatex(fields.note || fields.annote);
    if (fields.keywords) csl.keyword = decodeLatex(fields.keywords);
    if (fields.chapter) csl['chapter-number'] = decodeLatex(fields.chapter);
    if (entryType === 'phdthesis' && !csl.genre) csl.genre = 'PhD thesis';
    if (entryType === 'mastersthesis' && !csl.genre) csl.genre = "Master's thesis";

    // Issued date
    if (fields.date) {
      csl.issued = normalizeDate(decodeLatex(fields.date));
    } else if (fields.year) {
      const yStr = decodeLatex(fields.year);
      const yNum = Number(yStr);
      const mNum = parseMonthNumber(fields.month ? decodeLatex(fields.month) : null);
      if (Number.isFinite(yNum)) {
        csl.issued = { 'date-parts': [mNum ? [yNum, mNum] : [yNum]] };
      } else {
        csl.issued = normalizeDate(yStr);
      }
    }

    if (fields.origdate || fields.origyear) {
      csl['original-date'] = normalizeDate(decodeLatex(fields.origdate || fields.origyear));
    }
    if (fields.urldate) {
      csl.accessed = normalizeDate(decodeLatex(fields.urldate));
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
    const bibType = CSL_TO_BIBTEX_TYPE[s.type] || 'misc';
    const key = s.id || 'source';
    const lines = [`@${bibType}{${key},`];
    const addField = (name, val) => {
      if (val == null || val === '') return;
      lines.push(`  ${name} = {${escapeBibtexValue(val)}},`);
    };

    const formatBibNames = (list) =>
      (list || [])
        .map((n) => (n.literal ? `{${n.literal}}` : formatNameFamilyFirst(n)))
        .filter(Boolean)
        .join(' and ');

    if (s.author?.length) addField('author', formatBibNames(s.author));
    if (s.editor?.length) addField('editor', formatBibNames(s.editor));
    if (s.translator?.length) addField('translator', formatBibNames(s.translator));
    addField('title', s.title);
    addField('shorttitle', s['title-short']);

    if (s['container-title']) {
      const containerKey =
        bibType === 'article' ? 'journal' : 'booktitle';
      addField(containerKey, s['container-title']);
    }
    addField('series', s['collection-title']);
    addField('volume', s.volume);
    addField('number', s.issue);
    if (s.page) addField('pages', String(s.page).replace(/–/g, '--'));
    addField('publisher', s.publisher);
    addField('address', s['publisher-place']);
    addField('edition', s.edition);

    const issuedParts = s.issued?.['date-parts']?.[0];
    if (issuedParts?.[0] != null) {
      addField('year', String(issuedParts[0]));
      if (issuedParts[1]) {
        const months = ['', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
        if (months[issuedParts[1]]) lines.push(`  month = ${months[issuedParts[1]]},`);
      }
    } else if (s.issued?.literal) {
      addField('year', s.issued.literal);
    }

    const origYear = extractYear(s['original-date']);
    if (origYear != null) addField('origdate', String(origYear));

    addField('doi', s.DOI);
    addField('isbn', s.ISBN);
    addField('issn', s.ISSN);
    addField('url', s.URL);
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
  // Standard RIS date: YYYY/MM/DD/other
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
    if (authors.length) csl.author = normalizeNameList(authors);
    const editors = [...(rec.ED || []), ...(rec.A2 || [])];
    if (editors.length) csl.editor = normalizeNameList(editors);
    const translators = rec.A4 || [];
    if (translators.length) csl.translator = normalizeNameList(translators);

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
    add('IS', s.issue);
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
        const mm = String(issuedParts[1]).padStart(2, '0');
        const dd = issuedParts[2] ? String(issuedParts[2]).padStart(2, '0') : '';
        add('DA', `${issuedParts[0]}/${mm}/${dd}/`);
      }
    }

    add('PB', s.publisher);
    add('CY', s['publisher-place']);
    add('ET', s.edition);
    add('DO', s.DOI);
    add('SN', s.ISBN || s.ISSN);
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
  const skipped = [];
  const errors = [];
  const warnings = [...parsed.warnings];

  for (const rawItem of parsed.items) {
    const cleanItem = { ...rawItem };
    delete cleanItem._attachments;
    try {
      const saved = await createSource(
        archiveDir,
        {
          ...cleanItem,
          'x-alexandria': {
            ...(cleanItem['x-alexandria'] || {}),
            importedFrom: resolvedFormat,
          },
        },
        {
          overwrite: onDuplicate === 'overwrite',
          renameOnDuplicate: onDuplicate === 'rename',
        }
      );
      imported.push(saved);
    } catch (err) {
      if (err && err.statusCode === 409 && onDuplicate === 'skip') {
        skipped.push({ id: rawItem.id || null, title: rawItem.title || '', reason: err.message });
      } else {
        errors.push({ id: rawItem.id || null, title: rawItem.title || '', error: err?.message || String(err) });
      }
    }
  }

  return {
    format: resolvedFormat,
    imported,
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
