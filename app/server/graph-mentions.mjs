// Unlinked mention ties (`kind: 'mentions'`, `provenance: 'human'`) between notes and
// other notes, books, and chapters whose name a note's prose mentions without linking to it.
// Runs inside the graph worker in O(words) per note with per-note incremental caching.
import crypto from 'node:crypto';
import { COMMON_WORDS } from './common-words.mjs';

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
  return raw.normalize('NFC').toLowerCase().replace(/’/g, "'");
}

function tokenizeLower(str) {
  const words = [];
  const s = String(str || '');
  WORD_RE.lastIndex = 0;
  let m;
  while ((m = WORD_RE.exec(s)) !== null) {
    words.push(normalizeToken(m[0]));
  }
  return words;
}

function isEligibleName(words) {
  if (words.length === 0 || words.length > MAX_PHRASE_WORDS) return false;
  if (words.length === 1) {
    const w = words[0];
    if ([...w].length < 3) return false;
    if (PURE_NUMBER_RE.test(w) || PURE_ROMAN_RE.test(w)) return false;
    if (!LETTER_RE.test(w)) return false;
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
  return letters >= 4;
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

  const singleWord = new Map(); // lowerWord -> Target[]
  const multiByFirst = new Map(); // firstLowerWord -> Array<{ words, len, phrase, targets }>

  for (const [phrase, targetMap] of phraseTargets) {
    // "not the name of more than two things"
    if (targetMap.size > 2) continue;
    const targets = [...targetMap.values()];
    const words = phrase.split(' ');
    if (words.length === 1) {
      singleWord.set(words[0], targets);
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

  return {
    singleWord,
    multiByFirst,
    namesKey: hashKey(keyParts),
    size: singleWord.size + multiByFirst.size,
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
  const c = str.charCodeAt(0);
  if (c >= 65 && c <= 90) return true;
  if (c <= 127) return false;
  const ch = [...str][0] || '';
  return UPPER_RE.test(ch) || (ch !== ch.toLowerCase() && ch === ch.toUpperCase());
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
    if (ch === '\n' || ch === '.' || ch === '!' || ch === '?' || ch === ';' || ch === ':') return true;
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
    if (ch === '.' || ch === '!' || ch === '?') {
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
  const masked = maskNonProse(rawText);
  const tokLower = [];
  const tokStart = [];
  const tokEnd = [];
  const tokCap = [];

  WORD_RE.lastIndex = 0;
  let m;
  while ((m = WORD_RE.exec(masked)) !== null) {
    const raw = m[0];
    tokLower.push(normalizeToken(raw));
    tokStart.push(m.index);
    tokEnd.push(m.index + raw.length);
    tokCap.push(isUpperFirst(raw));
  }

  const N = tokLower.length;
  if (N === 0) return [];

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

  const { singleWord, multiByFirst } = index;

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

    // 2. Single-word unusual target names: capitalized inside a sentence
    if (tokCap[i]) {
      const sTargets = singleWord.get(w);
      if (sTargets && isInsideSentence(masked, tokStart[i])) {
        for (let ti = 0; ti < sTargets.length; ti++) {
          recordHit(sTargets[ti], tokStart[i], tokEnd[i], false);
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
    const why = extractMentionSentence(rawText, c.start, c.end);
    if (!why) continue;
    selected.push({
      noteId: srcId,
      targetId: c.target.id,
      why,
    });
  }
  return selected;
}

/**
 * Compute unlinked mention ties for all linked notes with incremental per-note caching.
 * Only notes whose `mtimeMs`/`size` changed since `prev` are read from `search_docs` when the
 * target name set (`namesKey`) is unchanged.
 */
export async function computeNoteMentionLinks(idx, linkedNotes, noteLinks, works, texts, manuscripts, prev = null) {
  if (!Array.isArray(linkedNotes) || linkedNotes.length === 0) {
    return { noteMentionLinks: [], mentionsNamesKey: '', mentionsNoteStates: {}, scannedCount: 0 };
  }

  const index = buildMentionIndex({ linkedNotes, works, texts, manuscripts });
  const namesKey = index.namesKey;
  const stateOfNote = (n) => `${n.mtimeMs || 0} ${n.size || 0}`;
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

  const canReuse = Boolean(prev && prev.mentionsNamesKey === namesKey && prev.mentionsNoteStates);
  const prevByNote = new Map();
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
    if (canReuse && Object.hasOwn(prev.mentionsNoteStates, n.id) && prev.mentionsNoteStates[n.id] === st) {
      // Drop any previously cached mention if an explicit link was added in the same note (mtime changes anyway,
      // but double-checking linkedOut is O(1) and keeps the invariant airtight).
      const cached = prevByNote.get(n.id) || [];
      const outSet = linkedOut.get(n.id);
      mentionsByNote.set(n.id, outSet ? cached.filter((m) => !outSet.has(m.targetId)) : cached);
    } else {
      toRead.push(n);
    }
  }

  if (toRead.length > 0 && index.size > 0 && idx && idx.db) {
    const CHUNK = 400;
    for (let i = 0; i < toRead.length; i += CHUNK) {
      const slice = toRead.slice(i, i + CHUNK);
      const refKeys = slice.map((n) => `note-doc:${n.relPath}`);
      const ph = refKeys.map(() => '?').join(',');
      const rows = idx.db
        .prepare(`SELECT entity_id, content FROM search_docs WHERE ref_key IN (${ph})`)
        .all(...refKeys);
      const contentById = new Map();
      for (let r = 0; r < rows.length; r++) {
        contentById.set(rows[r].entity_id, rows[r].content || '');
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
    scannedCount: toRead.length,
  };
}
