// Unlinked mention ties (`kind: 'mentions'`, `provenance: 'human'`) between notes and
// other notes, books, and chapters whose name a note's prose mentions without linking to it.
// Runs inside the graph worker in O(words) per note with per-note incremental caching.
import crypto from 'node:crypto';
import { COMMON_WORDS } from './common-words.mjs';
import { bare } from './bare.mjs';
import { UNSPACED } from '../ui/js/match.js';

const MAX_MENTIONS_PER_NOTE = 6;
const MAX_PER_FOLDER_PAIR = 3;
const MAX_WHY_CHARS = 160;
const MAX_PHRASE_WORDS = 8;

const GENERIC_HEADING_RE = /^(?:chapter|part|section|book|volume|act|scene|letter|canto|stanza|note|entry|appendix|day|week|month|year)\s+(?:[0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)$/i;
const PURE_ROMAN_RE = /^[ivxlcdm]+$/i;
const PURE_NUMBER_RE = /^[0-9]+(?:[-/.][0-9]+)*$/;
const CHAPTER_PREFIX_RE = /^(?:chapter|ch\.?|part|section|book|canto|letter)\s+(?:[0-9]+|[ivxlcdm]+)\s*[:.—–-]\s*/i;
// A word begins with a letter or a digit; an accent belongs to it only behind one, and what turns a sign into an emoji never
// does. Chinese, Japanese and Korean stand without spaces, so a Latin name between them is a word of its own.
const EAST = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー`;
const RUN = String.raw`[[\p{L}\p{Nd}]--[${EAST}]][[\p{L}\p{Nd}\p{Mn}\p{Mc}]--[${EAST}\uFE00-\uFE0F]]*`;
const WORD_RE = new RegExp(String.raw`${RUN}(?:['’\-]${RUN})*|[${EAST}][${EAST}\u3099\u309A]*`, 'gv');
const LETTER_RE = /\p{L}/u;
const LETTERS_RE = /\p{L}/gu;
const UPPER_RE = /\p{Lu}/u;

// A name of several words with Chinese or Japanese in it, as it stands between other words. Where Latin letters meet the
// others they may touch or have a space or a bracket between them ("Python入門"); a Latin end of the name is the end of a word.
const NO_SPACES = String.raw`${EAST}\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF`;
const NO_SPACES_RE = new RegExp(`[${NO_SPACES}]`, 'v');
const BETWEEN = String.raw`[^\p{L}\p{M}\p{N}\n.!?;:。！？；：]`;
const LATIN = String.raw`[[\p{L}\p{Nd}]--[${NO_SPACES}]]`;
function unspacedNameRe(words) {
  const latinAt = (word, at) => !NO_SPACES_RE.test([...word].at(at));
  const said = words.map((word, i) => {
    if (!i) return word;
    return (latinAt(words[i - 1], -1) === latinAt(word, 0) ? `${BETWEEN}{1,4}` : `${BETWEEN}{0,4}`) + word;
  }).join('');
  return new RegExp((latinAt(words[0], 0) ? `(?<!${LATIN})` : '') + said + (latinAt(words.at(-1), -1) ? `(?!${LATIN})` : ''), 'gv');
}

function cleanFolder(raw) {
  return typeof raw === 'string'
    ? raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/')
    : '';
}

function topFolderOf(folder) {
  if (!folder) return '.';
  const slash = folder.indexOf('/');
  return slash >= 0 ? folder.slice(0, slash) : folder;
}

function cleanShortBookTitle(title) {
  const s = String(title || '').trim();
  if (!s) return '';
  return s.split(/[;:(]/)[0].replace(/,\s*$/, '').trim();
}

function normalizeToken(raw) {
  return String(raw || '').normalize('NFC').toLowerCase().replace(/’/g, "'");
}

function tokenizeWords(str) {
  const tokens = [];
  const s = String(str || '');
  WORD_RE.lastIndex = 0;
  let m;
  while ((m = WORD_RE.exec(s)) !== null) {
    tokens.push({
      raw: m[0],
      word: normalizeToken(m[0]),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return tokens;
}

function tokenizeLower(str) {
  return tokenizeWords(str).map((t) => t.word);
}

function hasLetterCase(word) {
  for (const ch of String(word || '')) {
    if (ch.toLowerCase() !== ch.toUpperCase()) return true;
  }
  return false;
}

function isEligibleName(words) {
  if (words.length === 0 || words.length > MAX_PHRASE_WORDS) return false;
  if (words.length === 1) {
    const w = words[0];
    if (!LETTER_RE.test(w)) return false;
    if (UNSPACED.test(w)) return (w.match(LETTERS_RE)?.length || 0) >= 2;
    if ([...w].length < 3) return false;
    if (PURE_NUMBER_RE.test(w) || PURE_ROMAN_RE.test(w)) return false;
    if (COMMON_WORDS.has(w)) return false;
    return true;
  }
  const joined = words.join(' ');
  if (GENERIC_HEADING_RE.test(joined)) return false;
  let letters = 0;
  for (let i = 0; i < words.length; i++) {
    const found = words[i].match(LETTERS_RE);
    if (found) letters += found.length;
  }
  return UNSPACED.test(joined) ? letters >= 2 : letters >= 4;
}

function hashKey(parts) {
  const h = crypto.createHash('sha1');
  for (let i = 0; i < parts.length; i++) {
    h.update(parts[i]);
    h.update('\n');
  }
  return h.digest('hex');
}

/**
 * Build an O(1) first-word lookup index for all eligible note, book, and chapter names.
 * Drops any name shared by more than two distinct targets ("not the name of more than two things").
 */
export function buildMentionIndex({ linkedNotes = [], works = [], texts = [], manuscripts = [] } = {}) {
  const phraseTargets = new Map(); // phrase -> Map<targetId, targetMeta>
  const keyParts = [];

  const register = (rawName, target) => {
    if (!rawName || !target || !target.id) return;
    const words = tokenizeLower(rawName);
    if (!isEligibleName(words)) return;
    const phrase = words.join(' ');
    let map = phraseTargets.get(phrase);
    if (!map) {
      map = new Map();
      phraseTargets.set(phrase, map);
    }
    if (!map.has(target.id)) {
      map.set(target.id, target);
    }
  };

  for (let i = 0; i < linkedNotes.length; i++) {
    const n = linkedNotes[i];
    if (!n || !n.id) continue;
    const folder = cleanFolder(n.folder);
    const target = { id: n.id, kind: 'note', folder, topFolder: topFolderOf(folder) };
    const stem = n.relPath ? String(n.relPath).split('/').pop().replace(/\.(?:md|markdown|txt)$/i, '') : '';
    if (n.title) register(n.title, target);
    if (stem && stem !== n.title) register(stem, target);
    keyParts.push(`n:${n.id}|${folder}|${n.title || ''}|${stem}`);
  }

  const workShortById = new Map();
  for (let i = 0; i < works.length; i++) {
    const w = works[i];
    if (!w || !w.id) continue;
    const shortName = w.short || cleanShortBookTitle(w.title);
    workShortById.set(w.id, shortName);
    const target = { id: w.id, kind: 'work', folder: 'Books', topFolder: 'Books' };
    if (shortName) register(shortName, target);
    if (w.title && w.title !== shortName) register(w.title, target);
    keyParts.push(`w:${w.id}|${shortName}|${w.title || ''}`);
  }

  for (let i = 0; i < texts.length; i++) {
    const t = texts[i];
    if (!t || !t.id) continue;
    const bookShort = workShortById.get(t.workId) || '';
    let raw = String(t.title || '').trim();
    if (bookShort && raw.startsWith(`${bookShort} — `)) raw = raw.slice(bookShort.length + 3).trim();
    const stripped = raw.replace(CHAPTER_PREFIX_RE, '').trim();
    const target = { id: t.id, kind: 'chapter', folder: 'Books', topFolder: 'Books' };
    if (raw) register(raw, target);
    if (stripped && stripped !== raw) register(stripped, target);
    if (t.short && t.short !== raw && t.short !== stripped) register(t.short, target);
    keyParts.push(`t:${t.id}|${raw}|${t.short || ''}`);
  }

  for (let i = 0; i < manuscripts.length; i++) {
    const ms = manuscripts[i];
    if (!ms || !ms.id) continue;
    const msTarget = { id: ms.id, kind: 'work', folder: 'Drafts', topFolder: 'Drafts' };
    if (ms.title) register(ms.title, msTarget);
    keyParts.push(`m:${ms.id}|${ms.title || ''}`);
    for (const ch of ms.chapters || []) {
      if (!ch || !ch.id || !ch.title) continue;
      const chTarget = { id: ch.id, kind: 'chapter', folder: 'Drafts', topFolder: 'Drafts' };
      const raw = String(ch.title).trim();
      const stripped = raw.replace(CHAPTER_PREFIX_RE, '').trim();
      register(raw, chTarget);
      if (stripped && stripped !== raw) register(stripped, chTarget);
      keyParts.push(`c:${ch.id}|${raw}`);
    }
  }

  const singleWord = new Map(); // lowerWord -> { targets, cased }
  const multiByFirst = new Map(); // firstLowerWord -> Array<{ words, len, phrase, targets }>
  const unspaced = []; // Array<{ phrase, words, re, targets }>
  const phraseMap = Object.create(null); // phrase -> sorted ['id\x1fkind\x1ffolder', ...]
  const aliveTargets = new Set();

  for (let i = 0; i < linkedNotes.length; i++) if (linkedNotes[i]?.id) aliveTargets.add(linkedNotes[i].id);
  for (let i = 0; i < works.length; i++) if (works[i]?.id) aliveTargets.add(works[i].id);
  for (let i = 0; i < texts.length; i++) if (texts[i]?.id) aliveTargets.add(texts[i].id);
  for (let i = 0; i < manuscripts.length; i++) {
    const ms = manuscripts[i];
    if (!ms?.id) continue;
    aliveTargets.add(ms.id);
    for (const ch of ms.chapters || []) if (ch?.id) aliveTargets.add(ch.id);
  }

  for (const [phrase, targetMap] of phraseTargets) {
    // "not the name of more than two things"
    if (targetMap.size > 2) continue;
    const targets = [...targetMap.values()];
    phraseMap[phrase] = targets.map((t) => `${t.id}\x1f${t.kind}\x1f${t.folder}`).sort();
    const words = phrase.split(' ');
    if (UNSPACED.test(phrase)) {
      const re = words.length > 1 ? unspacedNameRe(words) : null;
      unspaced.push({ phrase, words, re, targets });
    } else if (words.length === 1) {
      singleWord.set(words[0], { targets, cased: hasLetterCase(words[0]) });
    } else {
      const first = words[0];
      let list = multiByFirst.get(first);
      if (!list) {
        list = [];
        multiByFirst.set(first, list);
      }
      list.push({ words, len: words.length, phrase, targets });
    }
  }

  for (const list of multiByFirst.values()) {
    list.sort((a, b) => b.len - a.len || (a.phrase < b.phrase ? -1 : 1));
  }
  unspaced.sort((a, b) => b.phrase.length - a.phrase.length || (a.phrase < b.phrase ? -1 : 1));

  return {
    singleWord,
    multiByFirst,
    unspaced,
    phraseMap,
    aliveTargets,
    namesKey: hashKey(keyParts),
    size: singleWord.size + multiByFirst.size + unspaced.length,
  };
}

/**
 * Mask code fences, inline code, explicit wikilinks (`[[...]]`), markdown links (`[...](...)`),
 * and URLs with spaces/newlines of equal length so character indices match the original text.
 */
function maskNonProse(text) {
  const s = String(text || '');
  if (!s) return '';
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  return s
    .replace(/(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n\2[^\n]*|$)/g, blank)
    .replace(/`[^`\n]+`/g, blank)
    .replace(/!?\[\[[^\]\n]+\]\]/g, blank)
    .replace(/!?\[[^\]\n]*\]\([^)\n]+\)/g, blank)
    .replace(/https?:\/\/\S+/gi, blank);
}

function isUpperFirst(str) {
  if (!str) return false;
  const c = str.charCodeAt(0);
  if (c >= 65 && c <= 90) return true;
  if (c <= 127) return false;
  const ch = [...str][0] || '';
  return UPPER_RE.test(ch) || (ch !== ch.toLowerCase() && ch === ch.toUpperCase());
}

function isHeadingLine(masked, pos) {
  const lineStart = masked.lastIndexOf('\n', pos - 1) + 1;
  return /^\s*#{1,6}\s/.test(masked.slice(lineStart, pos));
}

/**
 * True iff `pos` stands inside a prose sentence (not at the start of the text, line, heading,
 * list item, or blockquote, and not immediately after sentence-ending punctuation).
 */
function isInsideSentence(masked, pos) {
  if (pos <= 0) return false;
  const lineStart = masked.lastIndexOf('\n', pos - 1) + 1;
  const linePrefix = masked.slice(lineStart, pos);
  // Skip markdown heading lines (often Title Case)
  if (/^\s*#{1,6}\s/.test(linePrefix)) return false;
  // Strip leading markdown blockquote / bullet / numbered list prefix
  const stripped = linePrefix.replace(/^\s*(?:(?:>\s*)+|(?:[-*+]\s+)|(?:\d+[.)]\s+))/, '');
  // Trim trailing spaces and opening quotes/brackets before the word
  const before = stripped.replace(/[\s"'(\[“‘]+$/, '');
  if (!before) return false;
  const prev = before[before.length - 1];
  if (prev === '.' || prev === '!' || prev === '?' || prev === ':') return false;
  return true;
}

function hasSentenceBreak(masked, from, to) {
  for (let i = from; i < to; i++) {
    const ch = masked[i];
    if (ch === '\n' || ch === '.' || ch === '!' || ch === '?' || ch === ';' || ch === ':' || ch === '。' || ch === '！' || ch === '？' || ch === '；' || ch === '：') return true;
  }
  return false;
}

function clipSentence(sentence, matchRelStart, matchRelEnd) {
  const clean = sentence.trim();
  if (clean.length <= MAX_WHY_CHARS) return clean;
  // Keep start of sentence if the mention fits near the front
  if (matchRelEnd <= MAX_WHY_CHARS - 4) {
    const cut = clean.slice(0, MAX_WHY_CHARS - 1).replace(/\s+\S*$/, '').trimEnd();
    return (cut.length >= 40 ? cut : clean.slice(0, MAX_WHY_CHARS - 1).trimEnd()) + '…';
  }
  // Otherwise center a 160-char window around the mention
  const mid = Math.floor((matchRelStart + matchRelEnd) / 2);
  let start = Math.max(0, mid - Math.floor((MAX_WHY_CHARS - 2) / 2));
  let end = Math.min(clean.length, start + (MAX_WHY_CHARS - 2));
  start = Math.max(0, end - (MAX_WHY_CHARS - 2));
  if (start > 0) {
    const sp = clean.indexOf(' ', start);
    if (sp > start && sp < matchRelStart) start = sp + 1;
  }
  if (end < clean.length) {
    const sp = clean.lastIndexOf(' ', end);
    if (sp > matchRelEnd && sp > start + 40) end = sp;
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  const maxBody = MAX_WHY_CHARS - prefix.length - suffix.length;
  const body = clean.slice(start, Math.min(end, start + maxBody)).trim();
  return `${prefix}${body}${suffix}`.slice(0, MAX_WHY_CHARS);
}

/** Extract the sentence containing `[matchStart, matchEnd]` from `rawText`, cut cleanly to <= 160 chars. */
export function extractMentionSentence(rawText, matchStart, matchEnd) {
  const s = String(rawText || '');
  const backLimit = Math.max(0, matchStart - 260);
  let start = backLimit;
  for (let i = matchStart - 1; i >= backLimit; i--) {
    const ch = s[i];
    if (ch === '\n') {
      start = i + 1;
      break;
    }
    if (ch === '。' || ch === '！' || ch === '？') {
      start = i + 1;
      break;
    }
    if ((ch === '.' || ch === '!' || ch === '?') && i + 1 < matchStart && /[\s"'”’)\]]/.test(s[i + 1])) {
      start = i + 1;
      break;
    }
  }
  const fwdLimit = Math.min(s.length, matchEnd + 260);
  let end = fwdLimit;
  for (let i = matchEnd; i < fwdLimit; i++) {
    const ch = s[i];
    if (ch === '\n') {
      end = i;
      break;
    }
    if (ch === '.' || ch === '!' || ch === '?' || ch === '。' || ch === '！' || ch === '？') {
      end = i + 1;
      break;
    }
  }

  let seg = s.slice(start, end);
  // Strip leading markdown bullet / blockquote / heading syntax while keeping offset roughly tracked
  const leadMatch = /^[\s>*-]+(?:\d+[.)]\s+)?|^[\s#]+/.exec(seg);
  let relStart = matchStart - start;
  let relEnd = matchEnd - start;
  if (leadMatch) {
    seg = seg.slice(leadMatch[0].length);
    relStart = Math.max(0, relStart - leadMatch[0].length);
    relEnd = Math.max(relStart, relEnd - leadMatch[0].length);
  }
  // Collapse whitespace
  const beforeMatch = seg.slice(0, relStart).replace(/\s+/g, ' ');
  const matchText = seg.slice(relStart, relEnd).replace(/\s+/g, ' ');
  const afterMatch = seg.slice(relEnd).replace(/\s+/g, ' ');
  const combined = (beforeMatch + matchText + afterMatch).trim();
  const leadTrim = (beforeMatch + matchText + afterMatch).length - (beforeMatch + matchText + afterMatch).trimStart().length;
  return clipSentence(combined, Math.max(0, beforeMatch.length - leadTrim), Math.max(0, beforeMatch.length + matchText.length - leadTrim));
}

/**
 * Find up to 6 unlinked mentions for one source note (max 3 per target folder's notes, across top folders first).
 */
export function findMentionsInText(srcNote, rawText, index, linkedTargets = null) {
  if (!rawText || !index || index.size === 0) return [];
  const normRaw = String(rawText || '').normalize('NFC');
  const masked = maskNonProse(normRaw);
  const tokens = tokenizeWords(masked);
  const N = tokens.length;
  if (N === 0) return [];

  const tokLower = new Array(N);
  const tokStart = new Array(N);
  const tokEnd = new Array(N);
  const tokCap = new Array(N);
  for (let i = 0; i < N; i++) {
    tokLower[i] = tokens[i].word;
    tokStart[i] = tokens[i].start;
    tokEnd[i] = tokens[i].end;
    tokCap[i] = isUpperFirst(tokens[i].raw);
  }

  const srcId = srcNote.id;
  const srcFolder = cleanFolder(srcNote.folder);
  const srcTop = topFolderOf(srcFolder);
  const hits = new Map(); // targetId -> { target, start, end, isMulti }

  const recordHit = (target, start, end, isMulti) => {
    if (target.id === srcId) return;
    if (linkedTargets && linkedTargets.has(target.id)) return;
    const prev = hits.get(target.id);
    if (!prev || (isMulti && !prev.isMulti)) {
      hits.set(target.id, { target, start, end, isMulti });
    }
  };

  const { singleWord, multiByFirst, unspaced = [] } = index;

  for (let i = 0; i < N; i++) {
    const w = tokLower[i];

    // 1. Multi-word target names starting with `w`
    const mList = multiByFirst.get(w);
    if (mList) {
      for (let li = 0; li < mList.length; li++) {
        const entry = mList[li];
        const len = entry.len;
        if (i + len > N) continue;
        let ok = true;
        for (let k = 1; k < len; k++) {
          if (tokLower[i + k] !== entry.words[k]) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        if (hasSentenceBreak(masked, tokEnd[i], tokStart[i + len - 1])) continue;
        const targets = entry.targets;
        for (let ti = 0; ti < targets.length; ti++) {
          recordHit(targets[ti], tokStart[i], tokEnd[i + len - 1], true);
        }
      }
    }

    // 2. Single-word unusual target names: capitalized inside a sentence for cased scripts,
    // or anywhere in prose (not on a heading line) for unicameral scripts (Arabic, Hebrew, etc.).
    const sEntry = singleWord.get(w);
    if (sEntry) {
      const ok = sEntry.cased
        ? tokCap[i] && isInsideSentence(masked, tokStart[i])
        : !isHeadingLine(masked, tokStart[i]);
      if (ok) {
        for (let ti = 0; ti < sEntry.targets.length; ti++) {
          recordHit(sEntry.targets[ti], tokStart[i], tokEnd[i], false);
        }
      }
    }
  }

  // 3. Unspaced scripts (Chinese, Japanese, Thai, etc.): match anywhere in prose without requiring spaces.
  if (unspaced.length > 0 && UNSPACED.test(masked)) {
    const maskedLower = masked.toLowerCase();
    for (let ui = 0; ui < unspaced.length; ui++) {
      const entry = unspaced[ui];
      let matchStart = -1;
      let matchEnd = -1;
      if (entry.re) {
        entry.re.lastIndex = 0;
        let um;
        while ((um = entry.re.exec(maskedLower)) !== null) {
          if (!isHeadingLine(masked, um.index)) {
            matchStart = um.index;
            matchEnd = um.index + um[0].length;
            break;
          }
        }
      } else {
        let pos = maskedLower.indexOf(entry.phrase);
        while (pos >= 0 && isHeadingLine(masked, pos)) {
          pos = maskedLower.indexOf(entry.phrase, pos + entry.phrase.length);
        }
        if (pos >= 0) {
          matchStart = pos;
          matchEnd = pos + entry.phrase.length;
        }
      }
      if (matchStart >= 0) {
        for (let ti = 0; ti < entry.targets.length; ti++) {
          recordHit(entry.targets[ti], matchStart, matchEnd, true);
        }
      }
    }
  }

  if (hits.size === 0) return [];

  const tierOf = (t) => {
    if (t.topFolder !== srcTop) return 0; // across top folders first
    if (t.folder !== srcFolder) return 1; // across subfolders next
    return 2; // same folder last
  };

  const candidates = [...hits.values()];
  candidates.sort((a, b) =>
    tierOf(a.target) - tierOf(b.target) ||
    (b.isMulti ? 1 : 0) - (a.isMulti ? 1 : 0) ||
    a.start - b.start ||
    (a.target.id < b.target.id ? -1 : a.target.id > b.target.id ? 1 : 0)
  );

  const selected = [];
  const folderCounts = new Map();
  for (let i = 0; i < candidates.length && selected.length < MAX_MENTIONS_PER_NOTE; i++) {
    const c = candidates[i];
    if (c.target.kind === 'note') {
      const fk = c.target.folder;
      const cur = folderCounts.get(fk) || 0;
      if (cur >= MAX_PER_FOLDER_PAIR) continue;
      folderCounts.set(fk, cur + 1);
    }
    const why = extractMentionSentence(normRaw, c.start, c.end);
    if (!why) continue;
    selected.push({
      noteId: srcId,
      targetId: c.target.id,
      why,
    });
  }
  return selected;
}

function hasSearchFtsTable(db) {
  if (!db) return false;
  try {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'search_fts' LIMIT 1").get());
  } catch {
    return false;
  }
}

function ftsQueryTokens(phrase) {
  // Use the same `normalizeToken` + `bare()` + `WORD_RE` pipeline that `_upsertSearchDoc` uses
  // when inserting into `search_fts` (unicode61 remove_diacritics 2), splitting on
  // apostrophes/hyphens to match unicode61's token boundaries.
  const bared = bare(normalizeToken(phrase));
  if (/[\p{Me}]/u.test(bared)) return null;
  const out = [];
  for (const tok of tokenizeWords(bared)) {
    const parts = tok.word.split(/['’-]+/).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const clean = parts[i].replace(/"/g, '');
      if (clean) out.push(clean);
    }
  }
  return out.length > 0 ? out : null;
}

/**
 * Find every note whose indexed content contains all words of `phrase` using `search_fts`
 * (or the indexed `has_cjk = 1` subset for unspaced scripts like Chinese/Japanese).
 * Returns `null` if FTS cannot answer (caller falls back to scanning).
 */
function findCandidateNotesForPhrases(db, phrases) {
  if (!phrases.length) return new Set();
  if (phrases.length > 150 || !hasSearchFtsTable(db)) return null;
  // CROSS JOIN forces SQLite to drive from the FTS5 inverted index (O(matches)) instead of
  // scanning idx_search_docs_kind across every note in the archive.
  const stmt = db.prepare(
    "SELECT d.entity_id FROM search_fts f CROSS JOIN search_docs d ON d.doc_id = f.rowid WHERE search_fts MATCH ? AND d.kind = 'note-doc'"
  );
  const candidates = new Set();
  const seenExpr = new Set();
  // In a note with Chinese or Japanese any name may stand without spaces, a Latin one too: the index has it as part of a
  // longer word, so these notes are always looked at.
  try {
    for (const row of db.prepare("SELECT entity_id FROM search_docs WHERE kind = 'note-doc' AND has_cjk = 1").all()) {
      if (row?.entity_id) candidates.add(row.entity_id);
    }
  } catch {
    return null;
  }
  for (let i = 0; i < phrases.length; i++) {
    const phrase = normalizeToken(phrases[i]);
    if (UNSPACED.test(phrase)) continue;
    const tokens = ftsQueryTokens(phrase);
    if (!tokens || tokens.length === 0) return null;
    // Words that begin so: in the index a footnote figure is part of the word before it.
    const expr = tokens.length === 1
      ? `content : "${tokens[0]}" *`
      : `content : (${tokens.map((t) => `"${t}" *`).join(' AND ')})`;
    if (seenExpr.has(expr)) continue;
    seenExpr.add(expr);
    try {
      const rows = stmt.all(expr);
      for (let r = 0; r < rows.length; r++) {
        if (rows[r]?.entity_id) candidates.add(rows[r].entity_id);
      }
    } catch {
      return null;
    }
  }
  return candidates;
}

/**
 * Compute unlinked mention ties for all linked notes with incremental per-note caching.
 * - Shares `sharedBodies` (`Map<noteId, content>`) with `computeNoteTermLinks` so no note is read twice.
 * - When the target name set changes (add, rename, delete, folder move, or 1<->2<->3 same-title shifts),
 *   deletions drop dead ties without reading unaffected notes, and additions/renames query `search_fts`
 *   to scan only notes whose text actually holds the changed title(s).
 */
export async function computeNoteMentionLinks(idx, linkedNotes, noteLinks, works, texts, manuscripts, prev = null, sharedBodies = null) {
  if (!Array.isArray(linkedNotes) || linkedNotes.length === 0) {
    return {
      noteMentionLinks: [],
      mentionsNamesKey: '',
      mentionsNoteStates: {},
      mentionsPhraseMap: {},
      mentionsLinkedOut: {},
      scannedCount: 0,
    };
  }

  const index = buildMentionIndex({ linkedNotes, works, texts, manuscripts });
  const namesKey = index.namesKey;
  const curPhraseMap = index.phraseMap;
  const aliveTargets = index.aliveTargets;
  const stateOfNote = (n) => `${n.mtimeMs || 0} ${n.size || 0} ${cleanFolder(n.folder)}`;
  const noteStates = Object.create(null);

  // Build outgoing explicit-link map so mentions never duplicate an explicit link
  const linkedOut = new Map();
  for (let i = 0; i < (noteLinks || []).length; i++) {
    const l = noteLinks[i];
    if (!l || !l.srcId || !l.targetId || l.srcId === l.targetId) continue;
    let set = linkedOut.get(l.srcId);
    if (!set) {
      set = new Set();
      linkedOut.set(l.srcId, set);
    }
    set.add(l.targetId);
  }
  const linkedOutSaved = Object.create(null);
  for (const [srcId, set] of linkedOut) {
    if (set.size > 0) linkedOutSaved[srcId] = [...set].sort();
  }

  const exactNamesMatch = Boolean(prev && prev.mentionsNamesKey === namesKey && prev.mentionsNoteStates);
  const hasDiffablePrev = Boolean(
    !exactNamesMatch && prev && prev.mentionsNoteStates && prev.mentionsPhraseMap && typeof prev.mentionsPhraseMap === 'object'
  );

  let canReuse = exactNamesMatch;
  let candidateIds = null;
  const deletedTargetIds = new Set();
  const aliveLostPhraseTargetIds = new Set();
  const curNoteTargetFolder = new Map();
  for (let i = 0; i < linkedNotes.length; i++) {
    const n = linkedNotes[i];
    if (n && n.id) curNoteTargetFolder.set(n.id, cleanFolder(n.folder));
  }
  const prevNoteTargetFolder = new Map();
  if (hasDiffablePrev) {
    const prevPhraseMap = prev.mentionsPhraseMap;
    // Record the folder of EVERY previous note target (not only dropped ones) so when a note
    // loses one tie to a folder, all of its cached ties to that folder are counted accurately.
    for (const phrase of Object.keys(prevPhraseMap)) {
      const prevArr = prevPhraseMap[phrase];
      for (let i = 0; i < prevArr.length; i++) {
        const [tid, kind, folder] = prevArr[i].split('\x1f');
        if (kind === 'note' && !prevNoteTargetFolder.has(tid)) prevNoteTargetFolder.set(tid, folder);
      }
    }
    const changedPhrases = [];

    for (const phrase of Object.keys(curPhraseMap)) {
      const curArr = curPhraseMap[phrase];
      const prevArr = Object.hasOwn(prevPhraseMap, phrase) ? prevPhraseMap[phrase] : null;
      if (!prevArr) {
        changedPhrases.push(phrase);
        continue;
      }
      const prevSet = new Set(prevArr);
      const curSet = new Set(curArr);
      let gained = false;
      for (let i = 0; i < curArr.length; i++) {
        if (!prevSet.has(curArr[i])) { gained = true; break; }
      }
      if (gained) changedPhrases.push(phrase);
      for (let i = 0; i < prevArr.length; i++) {
        if (curSet.has(prevArr[i])) continue;
        const [tid] = prevArr[i].split('\x1f');
        if (aliveTargets.has(tid)) aliveLostPhraseTargetIds.add(tid);
        else deletedTargetIds.add(tid);
      }
    }
    for (const phrase of Object.keys(prevPhraseMap)) {
      if (Object.hasOwn(curPhraseMap, phrase)) continue;
      const prevArr = prevPhraseMap[phrase];
      for (let i = 0; i < prevArr.length; i++) {
        const [tid] = prevArr[i].split('\x1f');
        if (aliveTargets.has(tid)) aliveLostPhraseTargetIds.add(tid);
        else deletedTargetIds.add(tid);
      }
    }

    candidateIds = findCandidateNotesForPhrases(idx?.db, changedPhrases);
    if (candidateIds !== null) {
      canReuse = true;
    }
  }
  const noteFolderOf = (tid) => (prevNoteTargetFolder.has(tid) ? prevNoteTargetFolder.get(tid) : curNoteTargetFolder.get(tid));

  const prevByNote = new Map();
  const prevLinkedOut = prev?.mentionsLinkedOut && typeof prev.mentionsLinkedOut === 'object' ? prev.mentionsLinkedOut : null;
  if (canReuse) {
    for (const m of prev.noteMentionLinks || []) {
      let arr = prevByNote.get(m.noteId);
      if (!arr) {
        arr = [];
        prevByNote.set(m.noteId, arr);
      }
      arr.push(m);
    }
  }

  const mentionsByNote = new Map();
  const toRead = [];
  for (let i = 0; i < linkedNotes.length; i++) {
    const n = linkedNotes[i];
    if (!n || !n.id) continue;
    const st = stateOfNote(n);
    noteStates[n.id] = st;
    if (!canReuse || !Object.hasOwn(prev.mentionsNoteStates, n.id) || prev.mentionsNoteStates[n.id] !== st) {
      toRead.push(n);
      continue;
    }
    if (candidateIds && candidateIds.has(n.id)) {
      toRead.push(n);
      continue;
    }
    const outSet = linkedOut.get(n.id);
    if (prevLinkedOut && Object.hasOwn(prevLinkedOut, n.id)) {
      const oldOut = prevLinkedOut[n.id];
      let lostAliveLink = false;
      for (let k = 0; k < oldOut.length; k++) {
        if ((!outSet || !outSet.has(oldOut[k])) && aliveTargets.has(oldOut[k])) {
          lostAliveLink = true;
          break;
        }
      }
      if (lostAliveLink) {
        toRead.push(n);
        continue;
      }
    }
    const cached = prevByNote.get(n.id) || [];
    if (cached.length === 0) {
      mentionsByNote.set(n.id, []);
      continue;
    }
    let needsRescan = false;
    let droppedAny = false;
    const kept = [];
    const droppedNoteFolders = new Set();
    for (let k = 0; k < cached.length; k++) {
      const m = cached[k];
      if (aliveLostPhraseTargetIds.has(m.targetId)) {
        needsRescan = true;
        break;
      }
      if (deletedTargetIds.has(m.targetId) || !aliveTargets.has(m.targetId) || (outSet && outSet.has(m.targetId))) {
        droppedAny = true;
        const fk = noteFolderOf(m.targetId);
        if (fk !== undefined) droppedNoteFolders.add(fk);
        continue;
      }
      kept.push(m);
    }
    if (!needsRescan && droppedAny) {
      if (cached.length >= MAX_MENTIONS_PER_NOTE) {
        needsRescan = true;
      } else if (droppedNoteFolders.size > 0) {
        const folderCounts = new Map();
        for (let k = 0; k < cached.length; k++) {
          const fk = noteFolderOf(cached[k].targetId);
          if (fk !== undefined) folderCounts.set(fk, (folderCounts.get(fk) || 0) + 1);
        }
        for (const fk of droppedNoteFolders) {
          if ((folderCounts.get(fk) || 0) >= MAX_PER_FOLDER_PAIR) {
            needsRescan = true;
            break;
          }
        }
      }
    }
    if (needsRescan) {
      toRead.push(n);
    } else {
      mentionsByNote.set(n.id, kept);
    }
  }

  if (toRead.length > 0 && index.size > 0 && idx && idx.db) {
    const CHUNK = 400;
    for (let i = 0; i < toRead.length; i += CHUNK) {
      const slice = toRead.slice(i, i + CHUNK);
      const missing = sharedBodies ? slice.filter((n) => !sharedBodies.has(n.id)) : slice;
      const contentById = sharedBodies || new Map();
      if (missing.length > 0) {
        const refKeys = missing.map((n) => `note-doc:${n.relPath}`);
        const ph = refKeys.map(() => '?').join(',');
        const rows = idx.db
          .prepare(`SELECT entity_id, content FROM search_docs WHERE ref_key IN (${ph})`)
          .all(...refKeys);
        const found = new Map();
        for (let r = 0; r < rows.length; r++) {
          found.set(rows[r].entity_id, rows[r].content || '');
        }
        for (let m = 0; m < missing.length; m++) {
          contentById.set(missing[m].id, found.get(missing[m].id) || '');
        }
      }
      for (let j = 0; j < slice.length; j++) {
        const n = slice[j];
        const body = contentById.get(n.id);
        if (!body) {
          mentionsByNote.set(n.id, []);
          continue;
        }
        mentionsByNote.set(n.id, findMentionsInText(n, body, index, linkedOut.get(n.id) || null));
      }
      if (i + CHUNK < toRead.length) {
        await new Promise((r) => setImmediate(r));
      }
    }
  }

  const noteMentionLinks = [];
  for (let i = 0; i < linkedNotes.length; i++) {
    const arr = mentionsByNote.get(linkedNotes[i].id);
    if (arr && arr.length) {
      for (let j = 0; j < arr.length; j++) noteMentionLinks.push(arr[j]);
    }
  }

  return {
    noteMentionLinks,
    mentionsNamesKey: namesKey,
    mentionsNoteStates: Object.fromEntries(Object.entries(noteStates)),
    mentionsPhraseMap: curPhraseMap,
    mentionsLinkedOut: linkedOutSaved,
    scannedCount: toRead.length,
  };
}
