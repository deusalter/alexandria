// Pure-JS text normalization, light stemming, boilerplate detection,
// exact verbatim span extraction, and pair key utilities for Alexandria connections.
import { realQuote } from '../agents/quotes.mjs';

export const STOP_WORDS = new Set(
  (
    'a about above across after again against all almost alone along already also although always am among amongst an ' +
    'and another any anyone anything anywhere are around as at be became because become becomes been before began begin ' +
    'behind being below beneath beside besides between beyond both bring brought build built but by can cannot could ' +
    'course cried did do does doing done down during each early either else enough even ever every everyone everything ' +
    'eyes face fact family feel felt few field figure filled final find first five floor followed following for force ' +
    'form former forth found four friend from front full further gave general get give given go goes going good great ' +
    'green ground group had has have he him his hand hands happen ' +
    'happened hard having head hear heard heart help her here herself high himself hold home hope hour hours house ' +
    'how however human hundred i idea if immediately ' +
    'important in indeed inside instead into is it its itself just keep kept kind knew know known land large last late ' +
    'later least leave left less let letter life light like likely line little live lived living long look looked ' +
    'looking lose lost love made make makes making man manner many matter may me mean means meant men might mind mine ' +
    'minute moment money month months more morning most mother move moved much must my myself name near nearly need ' +
    'never new next night no none nor normal north not nothing notice now number of off often oh on once one only open ' +
    'opened or order other others ought our ours ourselves out outside over own paper part particular passed past people ' +
    'perhaps period person picture place plain plan play point possible power present probably problem produce public ' +
    'pull pulled put quite rather reach reached read ready real really reason receive received recent record remain ' +
    'remained remember report represent right river road room round said same save saw say saying says scene school ' +
    'second section see seem seemed seems seen sense sent several shall shape share she short should show showed shown ' +
    'side sight sign simple simply since single sir sitting six small smile so social some someone something sometimes ' +
    'soon sort sound south space speak special spoke stand standing start started state stay step still stood stop ' +
    'stopped story strange street strong study subject such suddenly summer sure surface system table take taken talk ' +
    'tell ten terms than that the their them themselves then there these they thing things think third this those though ' +
    'thought thousand three through throughout thus time times to today together told tonight too took total touch toward ' +
    'towards town trade tried true truly turn turned twelve twenty twice two under understand unit united until up upon ' +
    'us use used using usual value various very view visit voice wait walked wall want wanted warm was watch water way ' +
    'ways we week weeks well went were what whatever when where whether which while white who whole whom whose why wide ' +
    'wife will wind window winter wish with within without woman women wonder word words work worked working world worse ' +
    'worst would write writing written wrong wrote year years yes yet you young your yours yourself ' +
    // Contraction fragments & archaic function words
    'don doesn didn won wouldn couldn shouldn hasn haven hadn wasn weren isn aren mustn needn shan ll ve re ' +
    'shalt thyself thine thee thou hath doth wilt dost wouldst shouldst couldst mightst art wert ere aye ' +
    'wherefore thereof herein thereon whereby wherein unto whilst betwixt hither thither whence thence whither ' +
    'whereon whereof whereupon hereof hereto heretofore hereafter nay yea alas behold methinks prithee ' +
    'tis twas twere oer eer ne er ' +
    // Edition & Project Gutenberg boilerplate
    'gutenberg project ebook ebooks trademark license copyright copyrighted donations foundation distributed ' +
    'literary electronic edition editions etext proofreaders proofreading transcriber online archive gutenbergorg ' +
    'pglaf permission distribute copying refund replacement compliance paragraph paragraphs royalty royalties ' +
    'volunteer volunteers chapter chapters section sections volume volumes pages appendix preface introduction ' +
    'contents index footnote footnotes illustration illustrations translated translation translator note notes title ' +
    'author printed published publisher release language updated encoding unicode ascii'
  ).split(/\s+/)
);

// Common literary discourse / dialogue filler terms that should not drive lexical overlap alone.
export const DIALOGUE_FILLER_WORDS = new Set([
  'soc', 'phaedr', 'socrates', 'phaedrus', 'reply', 'replied', 'answered', 'asked', 'exclaimed',
  'continued', 'resumed', 'interrupted', 'proceed', 'certainly', 'undoubtedly', 'precisely',
  'assuredly', 'indeed', 'truly', 'surely', 'really', 'suppose', 'believe',
]);

export const BOILERPLATE_BLOCK_RE = new RegExp(
  [
    'project gutenberg',
    'gutenberg\\.org',
    'gutenberg-tm',
    'pglaf',
    'distributed proofreading',
    'transcriber[’\']s note',
    'combination of etexts',
    'contained both footnotes and endnotes',
    'renumbered in continuous series',
    'produced by .+ online distributed',
    'end of (?:the )?project gutenberg',
    'start of (?:this|the) project gutenberg',
    'original cover art',
    'granted to the public domain',
    'included with this ebook',
    'this ebook is for the use of',
    'all rights reserved',
    'printed in (?:great britain|the united states|england|america)',
    'published by .+\\d{4}',
    '^\\s*(?:copyright|isbn|library of congress)\\b',
    '^\\s*translated by\\s+[a-z.\\s]{2,50}$',
    '^\\s*table of contents\\s*$',
    '^\\s*(?:chapter|canto|part|book|letter|section)\\s+[ivxlcdm0-9]+\\.?\\s*$',
  ].join('|'),
  'i'
);

export const BOILERPLATE_CHAPTER_TITLE_RE = new RegExp(
  [
    '^\\s*(?:table of )?contents\\s*$',
    '^\\s*(?:title page|copyright|colophon|imprint|cover|frontispiece|illustrations|list of illustrations|index)\\s*$',
    '^\\s*(?:notes? to |endnotes|footnotes|glossary|bibliography|errata)\\b',
    '^\\s*(?:new york|london|boston|oxford|cambridge|edinburgh)\\b.*\\b\\d{4}\\s*$',
    '^\\s*(?:life of [a-z\\s]+|biographical (?:note|sketch|introduction)|memoir of [a-z\\s]+)\\s*$',
    '^\\s*(?:critical opinions|opinions of|estimates of|appreciations of)\\b',
    '^\\s*(?:editor[’\']s (?:note|preface|introduction)|prefatory note)\\s*$',
    '^\\s*introduction\\s*$',
  ].join('|'),
  'i'
);

/**
 * Deterministic 32-bit FNV-1a hash.
 */
export function fnv1a(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Strip diacritics, lowercase, normalize curly punctuation and dashes.
 */
export function normalizeText(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201c\u201d\u2033]/g, '"')
    .replace(/[\u2013\u2014]/g, ' - ')
    .toLowerCase();
}

/**
 * Light deterministic English/literary suffix stemmer (no dependencies).
 * Keeps stems readable and stable across archaic (-eth, -est) and modern inflections.
 */
export function stemWord(raw) {
  let w = String(raw || '').toLowerCase();
  if (w.length <= 3) return w;

  // Archaic verb endings (Browne, KJV, Milton, Whitman)
  if (w.length >= 6 && (w.endsWith('eth') || w.endsWith('est')) && !w.endsWith('iest')) {
    w = w.slice(0, -3);
  }
  if (w.length >= 6 && w.endsWith('ies')) {
    return w.slice(0, -3) + 'y';
  }
  if (w.length >= 6 && w.endsWith('ied')) {
    return w.slice(0, -3) + 'y';
  }
  if (w.length >= 7 && w.endsWith('ation')) {
    return w.slice(0, -5);
  }
  if (w.length >= 6 && w.endsWith('ness')) {
    const base = w.slice(0, -4);
    if (base.length >= 3 && base.endsWith('i')) {
      return base.slice(0, -1) + 'y';
    }
    return base;
  }
  if (w.length >= 6 && w.endsWith('ment')) {
    return w.slice(0, -4);
  }
  if (w.length >= 6 && w.endsWith('able')) {
    return w.slice(0, -4);
  }
  if (w.length >= 6 && w.endsWith('ible')) {
    return w.slice(0, -4);
  }
  if (w.length >= 6 && w.endsWith('ance')) {
    return w.slice(0, -4);
  }
  if (w.length >= 6 && w.endsWith('ence')) {
    return w.slice(0, -4);
  }
  if (w.length >= 6 && w.endsWith('ing')) {
    let base = w.slice(0, -3);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2] && !/[lsz]$/.test(base)) {
      base = base.slice(0, -1);
    }
    return base;
  }
  if (w.length >= 5 && w.endsWith('ed') && !w.endsWith('eed')) {
    let base = w.slice(0, -2);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2] && !/[lsz]$/.test(base)) {
      base = base.slice(0, -1);
    }
    return base;
  }
  if (w.length >= 5 && w.endsWith('ly')) {
    return w.slice(0, -2);
  }
  if (w.length >= 5 && /(?:ches|shes|xes|zes|sses)$/.test(w)) {
    return w.slice(0, -2);
  }
  if (w.length >= 4 && w.endsWith('s') && !/(?:ss|us|is|os)$/.test(w)) {
    return w.slice(0, -1);
  }
  return w;
}

/**
 * Extract ordered raw alphabetic tokens (lowercased, apostrophe suffixes stripped).
 */
export function extractRawWords(text) {
  const cleaned = normalizeText(text).replace(/'[a-z]+/g, ' ');
  return cleaned.match(/[a-z]{2,}/g) || [];
}

/**
 * Extract content words (non-stopword, length >= 3) along with their stems.
 */
export function extractContentTokens(text, { includeDialogueFiller = false } = {}) {
  const words = extractRawWords(text);
  const tokens = [];
  const stems = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w.length < 3) continue;
    if (STOP_WORDS.has(w)) continue;
    if (!includeDialogueFiller && DIALOGUE_FILLER_WORDS.has(w)) continue;
    const s = stemWord(w);
    if (s.length < 3 || STOP_WORDS.has(s)) continue;
    tokens.push(w);
    stems.push(s);
  }
  return { words, tokens, stems };
}

function buildAuthorSurnameRe(workAuthor, global = false) {
  if (!workAuthor) return null;
  const rawParts = String(workAuthor)
    .trim()
    .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'\-\s]/g, ' ')
    .split(/\s+/)
    .filter((p) => p.length >= 4);
  const last = rawParts.pop();
  if (!last) return null;
  const titled = last[0].toUpperCase() + last.slice(1).toLowerCase();
  const upper = last.toUpperCase();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = titled === upper ? `\\b${esc(titled)}\\b` : `\\b(?:${esc(titled)}|${esc(upper)})\\b`;
  return new RegExp(pattern, global ? 'g' : '');
}

/**
 * Detect whether a chapter looks like edition frontmatter/backmatter/TOC/editorial commentary
 * rather than the work's own text.
 */
export function isBoilerplateChapter(textObj, workAuthor = '') {
  if (!textObj || typeof textObj !== 'object') return true;
  const title = String(textObj.title || '').trim();
  const blocks = Array.isArray(textObj.blocks) ? textObj.blocks : [];
  if (blocks.length === 0) return true;

  const blockText = (b) => (b && b.lines ? b.lines.map((l) => (typeof l === 'string' ? l : (l?.text || ''))).join(' ') : String(b?.text || ''));
  const authorReSingle = buildAuthorSurnameRe(workAuthor, false);
  const authorReGlobal = buildAuthorSurnameRe(workAuthor, true);

  if (title && BOILERPLATE_CHAPTER_TITLE_RE.test(title)) {
    if (/^introduction\.?$/i.test(title)) {
      const sample = blocks.slice(0, 5).map(blockText).join(' ');
      const firstLine = blockText(blocks[0]).trim();
      const explicitEditor =
        /^(?:translated|edited|introduction|prefatory\s+note|biographical\s+(?:note|sketch))\s+by\b/i.test(firstLine) ||
        /^(?:editor['’]s\s+note|translator['’]s\s+(?:note|preface))\b/i.test(firstLine) ||
        /\b(?:this\s+(?:book|work|volume|edition|translation)\s+(?:is|was)\s+(?:translated|edited)\s+by|introduction\s+by\s+[A-Z]|in\s+this\s+edition|the\s+present\s+edition|our\s+notes\s+(?:explain|trace|give|provide)|biography\s+of\s+the|who\s+was\s+born\s+in\s+\d{3,4})\b/i.test(sample);
      if (explicitEditor) return true;

      const authorThirdPerson = authorReSingle ? authorReSingle.test(sample) : false;
      const firstPersonVoice = (sample.match(/\b(?:I|we|We|our|Our)\b/g) || []).length;
      // Preserve an author's own first-person (singular or plural) Introduction even if it mentions
      // "works of", "criticism", "published", or another work "translated by" someone else.
      if (firstPersonVoice >= 2 && !authorThirdPerson) {
        return false;
      }

      const hasEditorialCue = /\b(?:treatise|published|edition|author|born in|was written|biography|readers of|dialogues?|symposium|translator|writings? of|works? of|seventeenth century|eighteenth century|nineteenth century|literary history|criticism|commentary)\b/i.test(sample);
      if ((hasEditorialCue && firstPersonVoice === 0) || (authorThirdPerson && firstPersonVoice <= 1)) {
        return true;
      }
      // Fall through to general third-person commentary check
    } else {
      return true;
    }
  }

  // Detect unlabeled editorial introductions/critical commentary written in third person about the work's author
  // (e.g., Jowett's introduction to Plato's Phaedrus or critics' opinions of Emerson).
  if (authorReGlobal && blocks.length >= 4) {
    const opening = blocks.slice(0, 5).map(blockText).join(' ');
    const firstPersonI = (opening.match(/\bI\b/g) || []).length;
    const authorHits = (opening.match(authorReGlobal) || []).length;
    const commentaryRe = /\b(?:dialogues?|treatise|writings? of|works? of|philosophy of|poetical works|later writings|critic|criticism|biograph|edition|translated|literary history)\b/gi;
    const commentaryHits = (opening.match(commentaryRe) || []).length;
    if (authorHits >= 2 && commentaryHits >= 2 && firstPersonI <= 1) {
      return true;
    }
  }

  // Short frontmatter/endmatter chapters where every block is boilerplate or tiny edition notes
  if (blocks.length <= 6) {
    const nonBoilerplate = blocks.filter((b) => !isBoilerplateBlock(blockText(b), { kind: b?.kind || 'p', isHuman: false }));
    if (nonBoilerplate.length === 0) return true;
    const joined = blocks.map(blockText).join(' ');
    const words = typeof textObj.words === 'number' ? textObj.words : countWords(joined);
    if (blocks.length <= 5 && words < 55 && (BOILERPLATE_BLOCK_RE.test(joined) || /^section\s+\d+$/i.test(title))) {
      return true;
    }
  }

  // Detect unlabeled tables of contents (many lines starting with Chapter/Canto/Roman numerals + short titles)
  if (blocks.length >= 6) {
    let tocLike = 0;
    for (const b of blocks) {
      const t = String(b.text || '').trim();
      if (/^(?:chapter|canto|part|book|letter|section|act|scene|[ivxlcdm]+\.?|\d+\.)\s+/i.test(t) && t.length < 140) {
        tocLike++;
      }
    }
    if (tocLike / blocks.length >= 0.65) return true;
  }

  return false;
}

/**
 * Detect whether an individual block is boilerplate, heading-only, or trivial filler.
 */
export function isBoilerplateBlock(text, { kind = 'p', isHuman = false } = {}) {
  const s = String(text || '').trim();
  if (!s) return true;
  if (BOILERPLATE_BLOCK_RE.test(s)) return true;
  if (!isHuman && kind === 'h') return true;
  // Bracketed scholarly footnote markers alone or roman numerals alone
  if (/^[\[\(]?[ivxlcdm0-9.,;\s]+[\]\)]?$/i.test(s)) return true;
  // Dialogue interjections like "Soc. Very true." or "Phaedr. Yes."
  const strippedSpeaker = s.replace(/^(?:[A-Z][a-z]{1,12}\.|\b[A-Z]{2,14}\b:)\s*/, '').trim();
  const wordMatches = strippedSpeaker.match(/\S+/g) || [];
  if (!isHuman && wordMatches.length < 10) return true;
  if (isHuman && wordMatches.length < 4) return true;
  return false;
}

/**
 * Split text into sentences with exact [start, end) character offsets in the original string.
 */
export function splitSentencesWithOffsets(text) {
  const s = String(text || '');
  if (!s.trim()) return [];

  const abbrevRe = /\b(?:Mr|Mrs|Ms|Dr|St|Prof|Sect|Vol|Ch|No|Fig|Capt|Gen|Rev|Hon|Sr|Jr|Soc|Phaedr|p|pp|ed|tr|vs|etc|cf|i\.e|e\.g)\.$/i;
  const out = [];
  let start = 0;

  // Advance start past leading whitespace
  while (start < s.length && /\s/.test(s[start])) start++;

  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    const isEndPunct = ch === '.' || ch === '!' || ch === '?';
    if (!isEndPunct) continue;

    // Include trailing closing quotes / brackets / footnote brackets like [XXIV.]
    let end = i + 1;
    while (end < s.length && /["'”’)\]]/.test(s[end])) end++;

    const atEnd = end >= s.length;
    const nextIsSpace = !atEnd && /\s/.test(s[end]);
    if (!atEnd && !nextIsSpace) continue;

    const candidate = s.slice(start, end);
    if (ch === '.' && abbrevRe.test(candidate.replace(/["'”’)\]]+$/, ''))) {
      continue;
    }

    const trimmed = candidate.trim();
    if (trimmed) {
      const leadWs = candidate.length - candidate.trimStart().length;
      const trailWs = candidate.length - candidate.trimEnd().length;
      out.push({
        text: trimmed,
        start: start + leadWs,
        end: end - trailWs,
      });
    }

    start = end;
    while (start < s.length && /\s/.test(s[start])) start++;
    i = start - 1;
  }

  if (start < s.length) {
    const tail = s.slice(start);
    const trimmed = tail.trim();
    if (trimmed) {
      const leadWs = tail.length - tail.trimStart().length;
      const trailWs = tail.length - tail.trimEnd().length;
      out.push({
        text: trimmed,
        start: start + leadWs,
        end: s.length - trailWs,
      });
    }
  }

  return out;
}

/**
 * Count words in a string.
 */
export function countWords(str) {
  return (String(str || '').match(/\S+/g) || []).length;
}

/**
 * Extract an exact verbatim span of 4..40 words (or the whole text if shorter)
 * from `sourceText`, preferring sentences containing `focusTerms`.
 * Guaranteed: sourceText.slice(start, end) === quote.
 */
export function extractVerbatimSpan(sourceText, focusTerms = [], { minWords = 4, maxWords = 40 } = {}) {
  const s = String(sourceText || '');
  if (!s.trim()) return { quote: '', start: 0, end: 0 };

  const totalWords = countWords(s);
  if (totalWords <= maxWords) {
    const leadWs = s.length - s.trimStart().length;
    const trailWs = s.length - s.trimEnd().length;
    const start = leadWs;
    const end = s.length - trailWs;
    return { quote: s.slice(start, end), start, end };
  }

  const focusSet = new Set(
    (Array.isArray(focusTerms) ? focusTerms : [])
      .map((t) => stemWord(normalizeText(t)))
      .filter((t) => t.length >= 3)
  );

  const sentences = splitSentencesWithOffsets(s);
  if (sentences.length > 0) {
    let best = null;
    let bestScore = -1;

    for (let i = 0; i < sentences.length; i++) {
      const sent = sentences[i];
      const wc = countWords(sent.text);
      const { stems } = extractContentTokens(sent.text);
      let hits = 0;
      for (const st of stems) {
        if (focusSet.has(st)) hits++;
      }
      // Prefer self-contained sentences in the sweet spot (12..38 words) with high focus overlap
      let lenBonus = 0.25;
      if (wc >= 12 && wc <= maxWords) lenBonus = 1.6;
      else if (wc >= 8 && wc < 12) lenBonus = 0.9;
      else if (wc >= minWords && wc < 8) lenBonus = 0.35;
      else if (wc > maxWords && wc <= 70) lenBonus = 0.95;
      else if (wc > 70) lenBonus = 0.6;
      const sc = hits * 3.2 + lenBonus - i * 0.02;
      if (sc > bestScore) {
        bestScore = sc;
        best = { start: sent.start, end: sent.end, idx: i };
      }
    }

    if (best) {
      let { start, end } = best;
      let wc = countWords(s.slice(start, end));

      // If single sentence is short (< 12 words), extend to next sentence if it fits within maxWords
      if (wc < 12 && best.idx + 1 < sentences.length) {
        const nextEnd = sentences[best.idx + 1].end;
        if (countWords(s.slice(start, nextEnd)) <= maxWords) {
          end = nextEnd;
          wc = countWords(s.slice(start, end));
        }
      }

      if (wc <= maxWords) {
        return { quote: s.slice(start, end), start, end };
      }

      // Trim a very long sentence cleanly at a clause boundary or word boundary within maxWords.
      return trimSpanToMaxWords(s, start, end, focusSet, maxWords);
    }
  }

  return trimSpanToMaxWords(s, 0, s.length, focusSet, maxWords);
}

function trimSpanToMaxWords(sourceText, spanStart, spanEnd, focusSet, maxWords) {
  const slice = sourceText.slice(spanStart, spanEnd);
  const tokenRe = /\S+/g;
  const words = [];
  let m;
  while ((m = tokenRe.exec(slice)) !== null) {
    words.push({ text: m[0], start: spanStart + m.index, end: spanStart + m.index + m[0].length });
  }
  if (words.length === 0) return { quote: '', start: spanStart, end: spanStart };
  if (words.length <= maxWords) {
    const start = words[0].start;
    const end = words[words.length - 1].end;
    return { quote: sourceText.slice(start, end), start, end };
  }

  // Pick a window of up to maxWords that maximizes focus hits while preferring clause boundaries.
  let bestStartIdx = 0;
  let bestEndIdx = Math.min(words.length - 1, maxWords - 1);
  let bestScore = -1;

  const targetLen = Math.min(maxWords, Math.max(18, Math.floor(maxWords * 0.85)));
  for (let i = 0; i <= words.length - targetLen; i++) {
    // Only start at index 0 or right after clause punctuation
    if (i > 0 && !/[;:,—–.!?]$/.test(words[i - 1].text)) continue;
    let endIdx = Math.min(words.length - 1, i + targetLen - 1);
    // Snap endIdx slightly backward/forward (within maxWords) to clause/sentence punctuation
    for (let k = Math.min(words.length - 1, i + maxWords - 1); k >= i + Math.floor(targetLen * 0.6); k--) {
      if (/[.!?;:,—–]["'”’)\]]*$/.test(words[k].text)) {
        endIdx = k;
        break;
      }
    }
    let hits = 0;
    for (let k = i; k <= endIdx; k++) {
      const cleaned = normalizeText(words[k].text).replace(/[^a-z]/g, '');
      if (cleaned.length >= 3 && focusSet.has(stemWord(cleaned))) hits++;
    }
    const sc = hits * 3 + (i === 0 ? 0.5 : 0);
    if (sc > bestScore) {
      bestScore = sc;
      bestStartIdx = i;
      bestEndIdx = endIdx;
    }
  }

  const start = words[bestStartIdx].start;
  const end = words[bestEndIdx].end;
  return { quote: sourceText.slice(start, end), start, end };
}

const WORD_CHAR_RE = /[\p{L}\p{N}\p{M}]/u;

function isWordBoundaryMatch(src, start, end) {
  if (start > 0 && WORD_CHAR_RE.test(src[start - 1]) && WORD_CHAR_RE.test(src[start])) {
    return false;
  }
  if (end < src.length && WORD_CHAR_RE.test(src[end - 1]) && WORD_CHAR_RE.test(src[end])) {
    return false;
  }
  return true;
}

/**
 * Locate a quote inside sourceText and return exact { start, end, quote } from sourceText.
 * Tolerates smart/straight quote differences and collapsed whitespace, while ALWAYS returning
 * the exact verbatim slice `sourceText.slice(start, end)` so offsets never drift (including across
 * Unicode characters whose lowercase form expands to multiple UTF-16 code units, such as 'İ').
 * Pass `{ wholeWords: true }` to reject mid-word starts/ends.
 * Returns null if not found.
 */
export function locateVerbatimQuote(sourceText, rawQuote, { wholeWords = false } = {}) {
  const src = String(sourceText || '');
  // A quotation of what an agent was sent may hold a link without its name: it stands for the real one.
  const q = String(realQuote(src, rawQuote) ?? rawQuote ?? '').trim();
  if (!src || !q) return null;

  // 1. Exact match (scan all occurrences when wholeWords is required)
  let searchFrom = 0;
  while (searchFrom <= src.length - q.length) {
    const exactIdx = src.indexOf(q, searchFrom);
    if (exactIdx === -1) break;
    const endIdx = exactIdx + q.length;
    if (!wholeWords || isWordBoundaryMatch(src, exactIdx, endIdx)) {
      return { start: exactIdx, end: endIdx, quote: src.slice(exactIdx, endIdx) };
    }
    searchFrom = exactIdx + 1;
  }

  // 2. Normalized punctuation/whitespace map back to exact original offsets
  // Push one origOffsets entry per UTF-16 code unit of lowercased char so normSrc.length === origOffsets.length.
  const normChars = [];
  const origOffsets = [];
  let prevWasSpace = false;

  for (let i = 0; i < src.length; i++) {
    let ch = src[i];
    if (ch === '\u2018' || ch === '\u2019' || ch === '\u2032') ch = "'";
    else if (ch === '\u201c' || ch === '\u201d' || ch === '\u2033') ch = '"';
    else if (ch === '\u2013' || ch === '\u2014') ch = '-';

    if (/\s/.test(ch)) {
      if (!prevWasSpace && normChars.length > 0) {
        normChars.push(' ');
        origOffsets.push(i);
        prevWasSpace = true;
      }
      continue;
    }
    prevWasSpace = false;
    const lower = ch.toLowerCase();
    for (let k = 0; k < lower.length; k++) {
      normChars.push(lower[k]);
      origOffsets.push(i);
    }
  }

  const normSrc = normChars.join('');
  const normQ = q
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201c\u201d\u2033]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!normQ) return null;
  let normFrom = 0;
  while (normFrom <= normSrc.length - normQ.length) {
    const hit = normSrc.indexOf(normQ, normFrom);
    if (hit === -1) break;

    const start = origOffsets[hit];
    const lastNormIdx = hit + normQ.length - 1;
    let end = origOffsets[lastNormIdx] + 1;
    // Consume any trailing Unicode combining mark attached to the final char
    while (end < src.length && /\p{M}/u.test(src[end])) end++;

    if (!wholeWords || isWordBoundaryMatch(src, start, end)) {
      return { start, end, quote: src.slice(start, end) };
    }
    normFrom = hit + 1;
  }

  return null;
}

/**
 * Symmetric canonical key for an unordered pair of passage refs.
 */
export function canonicalPairKey(refA, refB) {
  const a = String(refA || '').trim();
  const b = String(refB || '').trim();
  return a <= b ? `${a}\0${b}` : `${b}\0${a}`;
}

/**
 * Create a lightweight cooperative yielding helper for long-running archive passes
 * so the Node.js event loop stays responsive to HTTP requests, timers, and aborts.
 */
export function createYieldBudget(sliceMs = 12) {
  let last = performance.now();
  return async () => {
    if (performance.now() - last >= sliceMs) {
      await new Promise((resolve) => setImmediate(resolve));
      last = performance.now();
    }
  };
}
