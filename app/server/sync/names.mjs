import path from 'node:path';

// Sync-in-flight temporary files created by cloud sync programs, editors, and OS metadata.
const SYNC_TEMP_RES = [
  /^\.syncthing\..+\.tmp$/i,
  /^~syncthing~.+$/i,
  /^\.dropbox(?:\.attr|\.cache|\.tmp)?$/i,
  /^\.~.+$/,
  /^~\$.+$/,
  /^\..+\.tmp$/i,
  /\.(?:crdownload|part|partial|download|tmp)$/i,
  /^(?:\.DS_Store|Thumbs\.db|desktop\.ini|Icon\r)$/i,
];

// Explicit cloud placeholder filenames (e.g. iCloud Drive `.01-opening.md.icloud`, OneDrive / odrive stubs).
const ICLOUD_PLACEHOLDER_RE = /^\.(.+)\.icloud$/i;
const OTHER_PLACEHOLDER_RE = /^(.+)\.(?:cloudf|cloud|onedrive|gdoc|gsheet|gslides)$/i;

// Conflict copy patterns from major sync tools + Alexandria's own side-by-side conflict copies.
const SYNCTHING_CONFLICT_RE = /^(.+)\.sync-conflict-(\d{8})-(\d{6})(?:-([A-Za-z0-9_-]+))?(\.[^.]+)?$/;
const DROPBOX_CONFLICT_RE = /^(.+?) \(([^()]+?)['\u2019]s conflicted copy (\d{4}-\d{2}-\d{2})(?: \((\d+)\))?\)(\.[^.]+)?$/i;
const ALEXANDRIA_CONFLICT_RE = /^(.+)\.conflict-(\d{8})-(\d{6})(?:-([A-Za-z0-9_-]+))?(\.[^.]+)?$/;
const GIT_TOOL_CONFLICT_RE = /^(.+?)(?:_(BACKUP|BASE|LOCAL|REMOTE)_(\d+)|\.(BASE|LOCAL|REMOTE)\.(\d+))(\.[^.]+)?$/;
const GIT_ORIG_RE = /^(.+)\.orig$/;
// Unambiguous OneDrive hostname suffix (case-SENSITIVE so ordinary titles like Shakespeare-Macbeth,
// Essay-winter, or Intro-Machine-Learning never match!).
const ONEDRIVE_HOST_CONFLICT_RE = /^(.+?)-((?:DESKTOP|LAPTOP|WIN)-[A-Z0-9]{4,16})(\.[^.]+)?$/;
// What Windows itself calls a computer. A name that somebody gave one (`Guide-LAPTOP-GAMING.md`) may be a title too,
// so any other is ambiguous.
const ONEDRIVE_WINDOWS_CONFLICT_RE = /^(.+?)-(DESKTOP-[A-Z0-9]{7}|LAPTOP-[A-Z0-9]{8}|WIN-[A-Z0-9]{11})(\.[^.]+)?$/;
// The model of a Mac is also a word in titles (`Setup-iMac.md` beside `Setup.md`), so it is ambiguous.
const ONEDRIVE_MAC_CONFLICT_RE =
  /^(.+?)-((?:MacBook(?:-?(?:Pro|Air))?|iMac(?:-?Pro)?|Mac-?(?:Mini|Studio|Pro))(?:\d{0,2})?)(\.[^.]+)?$/;
const ONEDRIVE_COPY_CONFLICT_RE = /^(.+?) - Copy(?: \((\d+)\))?(\.[^.]+)?$/i;
const ONEDRIVE_PAREN_CONFLICT_RE = /^(.+?) \((\d{1,2})\)(\.[^.]+)?$/;
const ICLOUD_CONFLICT_RE = /^(.+?) ([2-9]|[1-9]\d)(\.[^.]+)?$/;

// Generic user-created sequential note stems that must NOT be mistaken for iCloud "Foo 2.md" conflicts.
const GENERIC_NUMBERED_STEM_RE = /^(?:untitled|note|chapter|part|draft|entry|section|page|book|source|copy|file|document)$/i;

const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const WINDOWS_ILLEGAL_CHARS_RE = /[<>:"|?*\x00-\x1f]/;

/**
 * Normalize a relative archive path to POSIX separators and NFC Unicode.
 */
export function normalizeNfcPath(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').normalize('NFC');
}

/**
 * Case-insensitive + NFC-normalized key for cross-OS (Windows/macOS) collision detection.
 */
export function canonicalPathKey(relPath) {
  return normalizeNfcPath(relPath).toLowerCase();
}

/**
 * Return true if `fileName` is an in-flight sync temp or OS clutter file that should not be indexed.
 */
export function isSyncTempFile(fileName) {
  const base = path.posix.basename(String(fileName || '').replace(/\\/g, '/'));
  if (!base) return true;
  if (ICLOUD_PLACEHOLDER_RE.test(base)) return true;
  for (const re of SYNC_TEMP_RES) {
    if (re.test(base)) return true;
  }
  return false;
}

/**
 * Detect explicit cloud placeholder filenames (e.g. `.01-opening.md.icloud`).
 * Returns `{ provider, originalName }` or `null`.
 */
export function parsePlaceholderFilename(fileName) {
  const base = path.posix.basename(String(fileName || '').replace(/\\/g, '/'));
  const ic = ICLOUD_PLACEHOLDER_RE.exec(base);
  if (ic) {
    return { provider: 'icloud', originalName: ic[1] };
  }
  const other = OTHER_PLACEHOLDER_RE.exec(base);
  if (other) {
    const ext = path.posix.extname(base).slice(1).toLowerCase();
    const provider = ext === 'onedrive' ? 'onedrive' : 'cloud';
    return { provider, originalName: other[1] };
  }
  return null;
}

/**
 * Detect whether a file stat + filename indicates an evicted / not-yet-downloaded cloud placeholder.
 * - Explicit `.icloud` / `.onedrive` / `.cloud` / `.cloudf` stubs.
 * - POSIX sparse/dataless stubs (`size > 0 && blocks === 0`, used by APFS iCloud & Dropbox Smart Sync).
 */
export function detectCloudPlaceholder(fileName, stat = null) {
  const byName = parsePlaceholderFilename(fileName);
  if (byName) return byName;
  if (
    stat &&
    process.platform !== 'win32' &&
    typeof stat.size === 'number' &&
    stat.size > 0 &&
    typeof stat.blocks === 'number' &&
    stat.blocks === 0
  ) {
    return { provider: 'cloud', originalName: path.posix.basename(String(fileName || '')) };
  }
  return null;
}

/** The names beside a file, ready to be asked many times: `parseConflictFilename` takes it in place of a list. */
export function buildSiblingLookup(siblingNames) {
  if (siblingNames instanceof Map) return siblingNames;
  const map = new Map();
  if (!siblingNames) return map;
  for (const name of siblingNames) {
    if (typeof name !== 'string' || !name) continue;
    const key = canonicalPathKey(name);
    if (!map.has(key)) map.set(key, name);
  }
  return map;
}

function formatCompactTimestamp(ymd, hms) {
  if (!ymd || ymd.length !== 8) return null;
  const date = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
  if (!hms || hms.length !== 6) return date;
  return `${date}T${hms.slice(0, 2)}:${hms.slice(2, 4)}:${hms.slice(4, 6)}Z`;
}

/**
 * Return true when `relPrefix` is a structured machine-named archive directory where numbered
 * duplicates like `01-opening 2.md`, `w-moby 2.jsonl`, `state 2.json`, or `meta (1).json` are
 * genuine iCloud/OneDrive conflict copies rather than user-chosen page titles (unlike `memory/notes/**`).
 */
export function isStructuredArchiveDir(relPrefix) {
  const norm = normalizeNfcPath(relPrefix);
  if (norm === '') return true; // archive root (`state.json`)
  const top = norm.split('/')[0];
  return (
    top === 'notes' ||
    top === 'books' ||
    top === 'manuscripts' ||
    norm.startsWith('memory/agents') ||
    top === 'discoveries' ||
    top === 'proposals' ||
    top === 'privacy' ||
    top === 'summons' ||
    top === 'errands' ||
    top === 'mornings' ||
    top === 'compositions' ||
    /^scholar\/(?:sources|projects)(?:\/|$)/.test(norm)
  );
}

/**
 * The name a sync program's copy was made from, by its own name alone and whether or not that file is still
 * there; null for any other name. For what must rather hold once too often, such as who may read a page.
 */
export function originalNameOf(fileName) {
  const base = path.posix.basename(String(fileName || '').replace(/\\/g, '/'));
  for (const [re, ext] of [
    [SYNCTHING_CONFLICT_RE, 5],
    [DROPBOX_CONFLICT_RE, 5],
    [ALEXANDRIA_CONFLICT_RE, 5],
    [GIT_TOOL_CONFLICT_RE, 6],
    [ONEDRIVE_HOST_CONFLICT_RE, 3],
    [ONEDRIVE_MAC_CONFLICT_RE, 3],
  ]) {
    const m = re.exec(base);
    if (m) return `${m[1]}${m[ext] || ''}`;
  }
  return null;
}

/**
 * Inspect `fileName` (with optional sibling filenames in the same directory) to see if it is
 * a conflict copy created by Syncthing, Dropbox, OneDrive, iCloud, git, or Alexandria itself.
 *
 * By default (`allowAmbiguous = false`), only UNAMBIGUOUS conflict names match (Syncthing, Dropbox,
 * Alexandria, git, strict OneDrive hostnames) so ordinary user-named notes like `Meditations 2.md`,
 * `Standup 2.md`, `Trip (2).md`, or `Plan - Copy.md` are never hidden or touched.
 * Pass `{ allowAmbiguous: true }` only for structured archive directories (`isStructuredArchiveDir`), and `anyStem`
 * where the app gives every name itself, so that `page 2.json` can only be a copy.
 *
 * Returns `null` for ordinary files, or:
 * `{ provider, originalName, matchedSibling, device, timestamp, detail, unambiguous }`
 */
export function parseConflictFilename(fileName, siblingNames = null, { allowAmbiguous = false, anyStem = false } = {}) {
  const base = path.posix.basename(String(fileName || '').replace(/\\/g, '/'));
  if (!base || base.startsWith('.')) return null;

  // Almost no file is a conflict copy, so the neighbours are only read when a name looks like one:
  // reading them for every file made a folder cost the square of its size.
  let sibMap = null;
  const siblings = () => (sibMap ||= buildSiblingLookup(siblingNames));
  const findSibling = (candidate) => siblings().get(canonicalPathKey(candidate)) || null;

  // 1. Syncthing: `<stem>.sync-conflict-YYYYMMDD-HHMMSS-<device><ext>`
  let m = SYNCTHING_CONFLICT_RE.exec(base);
  if (m) {
    const originalName = `${m[1]}${m[5] || ''}`;
    const device = m[4] || null;
    const timestamp = formatCompactTimestamp(m[2], m[3]);
    return {
      provider: 'syncthing',
      originalName: findSibling(originalName) || originalName,
      matchedSibling: findSibling(originalName),
      device,
      timestamp,
      unambiguous: true,
      detail: device ? `Syncthing conflict copy from ${device}` : 'Syncthing conflict copy',
    };
  }

  // 2. Dropbox: `<stem> (<who>'s conflicted copy YYYY-MM-DD[ (n)])<ext>`
  m = DROPBOX_CONFLICT_RE.exec(base);
  if (m) {
    const originalName = `${m[1]}${m[5] || ''}`;
    const device = m[2] || null;
    const timestamp = m[3] || null;
    return {
      provider: 'dropbox',
      originalName: findSibling(originalName) || originalName,
      matchedSibling: findSibling(originalName),
      device,
      timestamp,
      unambiguous: true,
      detail: device ? `Dropbox conflict copy (${device}, ${timestamp})` : `Dropbox conflict copy (${timestamp})`,
    };
  }

  // 3. Alexandria side-by-side conflict copy: `<stem>.conflict-YYYYMMDD-HHMMSS-<tag><ext>`
  m = ALEXANDRIA_CONFLICT_RE.exec(base);
  if (m) {
    const originalName = `${m[1]}${m[5] || ''}`;
    const device = m[4] || null;
    const timestamp = formatCompactTimestamp(m[2], m[3]);
    return {
      provider: 'alexandria',
      originalName: findSibling(originalName) || originalName,
      matchedSibling: findSibling(originalName),
      device,
      timestamp,
      unambiguous: true,
      detail: device ? `Saved conflict copy (${device})` : 'Saved conflict copy',
    };
  }

  // 4. Git mergetool / backup copies
  m = GIT_TOOL_CONFLICT_RE.exec(base);
  if (m) {
    const role = m[2] || m[4];
    const originalName = `${m[1]}${m[6] || ''}`;
    const sib = findSibling(originalName);
    if (sib || role === 'LOCAL' || role === 'REMOTE') {
      return {
        provider: 'git',
        originalName: sib || originalName,
        matchedSibling: sib,
        device: role,
        timestamp: null,
        unambiguous: true,
        detail: `Git ${role.toLowerCase()} conflict copy`,
      };
    }
  }
  m = GIT_ORIG_RE.exec(base);
  if (m) {
    const sib = findSibling(m[1]);
    if (sib) {
      return {
        provider: 'git',
        originalName: sib,
        matchedSibling: sib,
        device: 'orig',
        timestamp: null,
        unambiguous: true,
        detail: 'Git merge backup (.orig)',
      };
    }
  }

  // Patterns below require a matching base file in the same directory so normal filenames
  // are never mistaken for conflict copies.
  if (!siblingNames) return null;

  // 5a. Strict OneDrive hostname suffix: `<stem>-DESKTOP-XXXXXXX<ext>`; any other computer's name, and a Mac's
  // `<stem>-MacBook-Pro<ext>`, in structured archive directories only
  m = ONEDRIVE_WINDOWS_CONFLICT_RE.exec(base) || (allowAmbiguous ? ONEDRIVE_HOST_CONFLICT_RE.exec(base) || ONEDRIVE_MAC_CONFLICT_RE.exec(base) : null);
  if (m) {
    const candidate = `${m[1]}${m[3] || ''}`;
    const sib = findSibling(candidate);
    if (sib && canonicalPathKey(sib) !== canonicalPathKey(base)) {
      return {
        provider: 'onedrive',
        originalName: sib,
        matchedSibling: sib,
        device: m[2],
        timestamp: null,
        unambiguous: ONEDRIVE_WINDOWS_CONFLICT_RE.test(base),
        detail: `OneDrive conflict copy from ${m[2]}`,
      };
    }
  }

  if (!allowAmbiguous) return null;

  // 5b. OneDrive / Windows ` - Copy` suffix (structured archive directories only)
  m = ONEDRIVE_COPY_CONFLICT_RE.exec(base);
  if (m) {
    const candidate = `${m[1]}${m[3] || ''}`;
    const sib = findSibling(candidate);
    if (sib && canonicalPathKey(sib) !== canonicalPathKey(base)) {
      return {
        provider: 'onedrive',
        originalName: sib,
        matchedSibling: sib,
        device: null,
        timestamp: null,
        unambiguous: false,
        detail: 'OneDrive conflict copy',
      };
    }
  }

  // 5c. OneDrive parenthesized copy `<stem> (1)<ext>` (structured archive directories only)
  m = ONEDRIVE_PAREN_CONFLICT_RE.exec(base);
  if (m) {
    const stem = m[1];
    const candidate = `${stem}${m[3] || ''}`;
    const sib = findSibling(candidate);
    if (sib && canonicalPathKey(sib) !== canonicalPathKey(base) && (anyStem || !GENERIC_NUMBERED_STEM_RE.test(stem.trim()))) {
      return {
        provider: 'onedrive',
        originalName: sib,
        matchedSibling: sib,
        device: null,
        timestamp: null,
        unambiguous: false,
        detail: `OneDrive duplicate copy (${m[2]})`,
      };
    }
  }

  // 6. iCloud Drive `<stem> 2<ext>` (structured archive directories only)
  m = ICLOUD_CONFLICT_RE.exec(base);
  if (m) {
    const stem = m[1];
    const candidate = `${stem}${m[3] || ''}`;
    const sib = findSibling(candidate);
    if (sib && canonicalPathKey(sib) !== canonicalPathKey(base) && (anyStem || !GENERIC_NUMBERED_STEM_RE.test(stem.trim()))) {
      return {
        provider: 'icloud',
        originalName: sib,
        matchedSibling: sib,
        device: null,
        timestamp: null,
        unambiguous: false,
        detail: `iCloud conflict copy (${m[2]})`,
      };
    }
  }

  return null;
}

/**
 * Detect standard Git in-file conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`, plus optional diff3 `|||||||`),
 * ignoring markers quoted inside Markdown fenced code blocks (``` or ~~~).
 * Returns `null` when none are present, or `{ oursLabel, theirsLabel, oursText, theirsText, hunkCount }`.
 */
export function detectGitConflictMarkers(text) {
  if (typeof text !== 'string' || !text.includes('<<<<<<<') || !text.includes('>>>>>>>')) {
    return null;
  }
  const normalized = text.replace(/^\uFEFF(?=<{7})/, '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const oursOut = [];
  const theirsOut = [];
  let state = 'normal'; // 'normal' | 'ours' | 'base' | 'theirs'
  let fenceChar = null;
  let fenceLen = 0;
  let oursLabel = null;
  let theirsLabel = null;
  let hunkCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (state === 'normal') {
      const fm = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fm) {
        const ch = fm[1][0];
        const len = fm[1].length;
        if (!fenceChar) {
          fenceChar = ch;
          fenceLen = len;
        } else if (fenceChar === ch && len >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
          fenceChar = null;
          fenceLen = 0;
        }
        oursOut.push(line);
        theirsOut.push(line);
        continue;
      }
      if (!fenceChar && /^<{7}(?: .*)?$/.test(line)) {
        state = 'ours';
        if (oursLabel === null) oursLabel = line.slice(7).trim() || 'HEAD';
      } else {
        oursOut.push(line);
        theirsOut.push(line);
      }
    } else if (state === 'ours') {
      if (/^\|{7}(?: .*)?$/.test(line)) {
        state = 'base';
      } else if (/^={7}$/.test(line)) {
        state = 'theirs';
      } else {
        oursOut.push(line);
      }
    } else if (state === 'base') {
      if (/^={7}$/.test(line)) {
        state = 'theirs';
      }
    } else if (state === 'theirs') {
      if (/^>{7}(?: .*)?$/.test(line)) {
        if (theirsLabel === null) theirsLabel = line.slice(7).trim() || 'incoming';
        hunkCount += 1;
        state = 'normal';
      } else {
        theirsOut.push(line);
      }
    }
  }

  if (hunkCount === 0 || state !== 'normal') return null;
  return {
    oursLabel,
    theirsLabel,
    oursText: oursOut.join('\n'),
    theirsText: theirsOut.join('\n'),
    hunkCount,
  };
}

/**
 * Check a filename segment for Windows/macOS cross-OS portability hazards.
 * Returns an array of plain-English reason strings (empty when portable).
 */
export function checkPortableFilename(name) {
  const seg = String(name || '');
  const issues = [];
  if (!seg) return issues;
  if (WINDOWS_ILLEGAL_CHARS_RE.test(seg)) {
    issues.push('Contains characters Windows does not allow in file names (< > : " | ? *).');
  }
  if (WINDOWS_RESERVED_RE.test(seg)) {
    issues.push('Uses a file name Windows reserves (CON, PRN, AUX, NUL, COM1–9, LPT1–9).');
  }
  if (/[. ]$/.test(seg)) {
    issues.push('Ends with a space or dot, which Windows strips when syncing.');
  }
  if (seg !== seg.normalize('NFC')) {
    issues.push('Uses decomposed accents (macOS NFD) that can differ from Windows (NFC).');
  }
  return issues;
}

/**
 * Classify an archive-relative POSIX path into a semantic domain and UI route hint.
 */
export function classifyArchiveFile(relPath) {
  const rel = normalizeNfcPath(relPath);
  const parts = rel.split('/');
  const top = parts[0] || '';

  if (top === '.alexandria') {
    return { domain: 'cache', isAppendOnlyJsonl: false, openRoute: null };
  }
  if (top === 'notes' && rel.toLowerCase().endsWith('.jsonl')) {
    const workId = path.posix.basename(rel, '.jsonl');
    return { domain: 'annotations', isAppendOnlyJsonl: true, openRoute: `#reader/${workId}` };
  }
  if (top === 'manuscripts' && parts.length >= 3) {
    const msId = parts[1];
    const file = parts[2];
    if (file.toLowerCase() === 'days' && rel.toLowerCase().endsWith('.jsonl')) {
      return { domain: 'writing-days', isAppendOnlyJsonl: true, openRoute: `#studio/${msId}` };
    }
    if (file.toLowerCase() === 'manuscript.json') {
      return { domain: 'manuscript-meta', isAppendOnlyJsonl: false, openRoute: `#studio/${msId}` };
    }
    const chMatch = /^(\d+)/.exec(file);
    const chKey = chMatch ? String(parseInt(chMatch[1], 10)).padStart(2, '0') : null;
    return {
      domain: 'manuscript',
      isAppendOnlyJsonl: false,
      openRoute: chKey ? `#studio/${msId}/${chKey}` : `#studio/${msId}`,
    };
  }
  if (top === 'memory' && parts[1] === 'notes' && parts.length >= 3) {
    const noteRel = parts.slice(2).join('/');
    const encoded = noteRel.split('/').map(encodeURIComponent).join('/');
    return { domain: 'note', isAppendOnlyJsonl: false, openRoute: `#human-memory/n/${encoded}` };
  }
  if (rel === 'memory/yours/words.jsonl') return { domain: 'words', isAppendOnlyJsonl: true, openRoute: '#human-memory/words' };
  if (top === 'memory' && parts[1] === 'yours') {
    const file = parts[2] || '';
    const dateM = /^(\d{4}-\d{2}-\d{2})/.exec(file);
    const fallbackId = dateM ? `h-${dateM[1]}` : null;
    return { domain: 'memory', isAppendOnlyJsonl: false, openRoute: fallbackId ? `#human-memory/${fallbackId}` : '#human-memory' };
  }
  if (top === 'memory' && parts[1] === 'agents' && rel.toLowerCase().endsWith('.jsonl')) {
    const agent = parts[2] || '';
    return { domain: 'agent-memory', isAppendOnlyJsonl: true, openRoute: agent ? `#agent-memory/${encodeURIComponent(agent)}` : '#agent-memory' };
  }
  if (top === 'proposals' && rel.toLowerCase().endsWith('.jsonl')) {
    return { domain: 'proposals', isAppendOnlyJsonl: true, openRoute: '#proposed' };
  }
  if (top === 'privacy' && rel.toLowerCase().endsWith('.jsonl')) {
    return { domain: 'privacy-log', isAppendOnlyJsonl: true, openRoute: '#settings' };
  }
  if (top === 'discoveries' && rel.toLowerCase().endsWith('.jsonl')) {
    return { domain: 'discovery-log', isAppendOnlyJsonl: true, openRoute: '#discovery' };
  }
  if (top === 'discoveries' && rel.toLowerCase().endsWith('.json')) {
    const discId = path.posix.basename(rel, '.json');
    return { domain: 'discovery', isAppendOnlyJsonl: false, openRoute: discId && discId !== 'settings' ? `#discovery/${encodeURIComponent(discId)}` : '#discovery' };
  }
  if (top === 'books' && parts.length >= 3) {
    const workId = parts[1];
    if (parts[2].toLowerCase() === 'meta.json') {
      return { domain: 'book-meta', isAppendOnlyJsonl: false, openRoute: `#reader/${workId}` };
    }
    return { domain: 'book-text', isAppendOnlyJsonl: false, openRoute: `#reader/${workId}` };
  }
  if (rel.toLowerCase() === 'state.json') {
    return { domain: 'state', isAppendOnlyJsonl: false, openRoute: null };
  }
  if (top === 'scholar') {
    return { domain: 'scholar', isAppendOnlyJsonl: rel.toLowerCase().endsWith('.jsonl'), openRoute: '#sources' };
  }
  if (top === 'errands') {
    return { domain: 'errand', isAppendOnlyJsonl: false, openRoute: '#errands' };
  }
  if (top === 'summons') {
    return { domain: 'summon', isAppendOnlyJsonl: false, openRoute: '#human-memory' };
  }
  return { domain: 'other', isAppendOnlyJsonl: rel.toLowerCase().endsWith('.jsonl'), openRoute: null };
}

/**
 * Compute a concise, bounded line-by-line diff between two text versions for side-by-side display.
 * Returns `[{ type: 'same'|'removed'|'added', text }]`. A line with words that both have is worth more than all the empty
 * ones: else a sentence that stands in both is said to differ, for the sake of the empty lines around it.
 */
export function computeLineDiff(currentText, otherText, { maxLcsLines = 1500 } = {}) {
  const a = String(currentText ?? '').replace(/\r\n/g, '\n').split('\n');
  const b = String(otherText ?? '').replace(/\r\n/g, '\n').split('\n');

  if (a.length === b.length && a.every((l, i) => l === b[i])) {
    return a.map((text) => ({ type: 'same', text }));
  }

  // Strip matching prefix and suffix so even large chapters with small edits stay tiny for LCS.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const out = [];
  for (let i = 0; i < start; i++) out.push({ type: 'same', text: a[i] });

  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);

  if (midA.length === 0) {
    for (const text of midB) out.push({ type: 'added', text });
  } else if (midB.length === 0) {
    for (const text of midA) out.push({ type: 'removed', text });
  } else if (midA.length <= maxLcsLines && midB.length <= maxLcsLines) {
    const m = midA.length;
    const n = midB.length;
    const dp = new Uint32Array((m + 1) * (n + 1));
    const stride = n + 1;
    const worth = midA.map((line) => (/[\p{L}\p{N}]/u.test(line) ? maxLcsLines + 1 : 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + worth[i];
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({ type: 'same', text: midA[i] });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        out.push({ type: 'removed', text: midA[i] });
        i++;
      } else {
        out.push({ type: 'added', text: midB[j] });
        j++;
      }
    }
    while (i < m) out.push({ type: 'removed', text: midA[i++] });
    while (j < n) out.push({ type: 'added', text: midB[j++] });
  } else {
    // Bounded fallback for very large files with massive changes: show removed then added.
    for (const text of midA) out.push({ type: 'removed', text });
    for (const text of midB) out.push({ type: 'added', text });
  }

  for (let i = endA + 1; i < a.length; i++) out.push({ type: 'same', text: a[i] });
  return out;
}
