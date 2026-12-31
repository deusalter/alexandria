// Crash-safe splitting of a heading section or chosen passage out of a note into a new note beside it.
// Order of writes guarantees zero word loss even if the server stops mid-operation:
// 1. Write journal (.alexandria/note-split.json)
// 2. Atomically create the new note (all extracted words now exist in BOTH files)
// 3. Atomically update the source note (replacing the slice with a link to the new note)
// 4. Atomically update any notes linking to moved headings or block IDs
// 5. Remove journal and update the index.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { carry, endsOf, plain, withEnds } from '../../ui/js/mind/line-ends.js';
import { mergeText } from '../../ui/js/mind/merge.js';
import {
  atomicWriteFile,
  atomicWriteJson,
  contentRevision,
  holdsNow,
  isThere,
  readJsonIfExists,
  safeResolve,
  untilKept,
} from '../fs-atomic.mjs';
import { getActiveArchiveIndex } from '../index-db.mjs';
import { noteOwnAppFile } from '../sync/folder-arrival.mjs';
import {
  bumpArchiveWriteGen,
  enqueueArchiveOp,
  getCachedLookup,
  indexSingleFile,
  notesRootDir,
  queryBacklinks,
  resolveLinkTarget,
  settleNotes,
  syncNoteIndex,
} from './index-db.mjs';
import { normalizeHeading, parseMarkdown } from './markdown.mjs';
import {
  isNoteAllowedForAgents,
  noteRef,
  openIfNeededForApp,
  readPrivacyDoc,
  setEntityAgentAccess,
} from './privacy.mjs';
import { getNote, trashPath, validateRelPath } from './store.mjs';

const planOf = archiveDir => safeResolve(archiveDir, '.alexandria', 'note-split.json');
const splitSnapshots = new Map();
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function decodeStrictUtf8(buf) {
  try {
    return { ok: true, text: strictUtf8.decode(buf) };
  } catch {
    return { ok: false, text: '' };
  }
}

function sanitizeTitle(raw) {
  const clean = String(raw || '')
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|[. ]+$/g, '')
    .slice(0, 80)
    .trim();
  return clean || 'Excerpt';
}

function deriveTitle(slice, explicitTitle) {
  if (explicitTitle && sanitizeTitle(explicitTitle)) return sanitizeTitle(explicitTitle);
  const firstLine =
    String(slice || '')
      .split(/\r?\n/)
      .find(l => l.trim()) || '';
  const cleaned = firstLine.replace(/^#{1,6}\s+/, '').replace(/[*_`~[\]]/g, '').trim();
  return sanitizeTitle(cleaned);
}

/** Finds markdown footnote definitions `[^id]: ...` outside fenced code blocks in LF text. */
function findFootnoteDefs(plainText) {
  const lines = plainText.split('\n');
  const lineStarts = [];
  let pos = 0;
  for (const line of lines) {
    lineStarts.push(pos);
    pos += line.length + 1;
  }
  const defs = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceChar = fence[1][0];
        fenceLen = fence[1].length;
      } else if (fence[1][0] === fenceChar && fence[1].length >= fenceLen && /^[ \t]*$/.test(line.slice(fence[0].length))) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    const m = /^\[\^([^\]\s]+)\]:/.exec(line);
    if (!m) continue;
    const id = m[1];
    let last = i;
    let j = i + 1;
    const isBlockStart = l =>
      /^(?:\[\^[^\]\s]+\]:|[ \t]{0,3}(?:#{1,6}(?:\s|$)|`{3,}|~{3,}|>|(?:[-*_][ \t]*){3,}$|[-*+][ \t]+|\d+[.)][ \t]+|\|))/.test(l);
    while (j < lines.length) {
      if (/^(?:[ \t]{2,}|\t)\S/.test(lines[j])) {
        last = j;
        j++;
      } else if (/^[ \t]*$/.test(lines[j])) {
        let k = j + 1;
        while (k < lines.length && /^[ \t]*$/.test(lines[k])) k++;
        if (k < lines.length && /^(?:[ \t]{2,}|\t)\S/.test(lines[k])) {
          last = k;
          j = k + 1;
        } else {
          break;
        }
      } else if (!/^[ \t]*$/.test(lines[j - 1]) && !isBlockStart(lines[j])) {
        last = j;
        j++;
      } else {
        break;
      }
    }
    const start = lineStarts[i];
    const end = lineStarts[last] + lines[last].length;
    defs.push({ id, key: id.toLowerCase(), start, end, text: plainText.slice(start, end) });
    i = last;
  }
  return defs;
}

/** Collects lowercase footnote reference IDs `[^id]` (excluding `[^id]:` defs and code). */
function findFootnoteCalls(plainText) {
  const cleaned = plainText
    .replace(/(^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}\2[ \t]*(?=\n|$)|$)/g, '$1')
    .replace(/`[^`\n]*`/g, '');
  const out = new Set();
  for (const m of cleaned.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) {
    out.add(m[1].toLowerCase());
  }
  return out;
}

/** Rewrites wikilinks/embeds in `content` that point to a moved heading or block ID of `sourcePath`. */
function rewriteMovedSectionLinks(content, filePath, { lookup, sourcePath, newLinkTarget, topHeadingNorm, movedHeadings, movedBlocks }) {
  const text = String(content || '');
  const parsed = parseMarkdown(text);
  const edits = [];

  for (const link of parsed.links) {
    if (link.external) continue;
    if (link.kind !== 'wikilink' && link.kind !== 'embed') continue;
    const isSelf = !link.target && filePath === sourcePath;
    let pointsToSource = isSelf;
    if (!pointsToSource) {
      const res = resolveLinkTarget(lookup, link, filePath);
      pointsToSource = res?.resolvedPath === sourcePath;
    }
    if (!pointsToSource) continue;

    let dropSubpath = false;
    let matched = false;
    if (link.blockId && movedBlocks.has(link.blockId.toLowerCase())) {
      matched = true;
    } else if (link.heading) {
      const norm = normalizeHeading(link.heading);
      if (topHeadingNorm && norm === topHeadingNorm) {
        matched = true;
        dropSubpath = true;
      } else if (movedHeadings.has(norm)) {
        matched = true;
      }
    }
    if (!matched) continue;

    if (dropSubpath) {
      const inner = text.slice(link.innerStart, link.innerEnd);
      const pipeIdx = link.alias != null ? inner.lastIndexOf('|') : -1;
      const replaceEnd = pipeIdx >= 0 ? link.innerStart + pipeIdx : link.innerEnd;
      const orig = text.slice(link.targetStart, replaceEnd);
      const leadWs = orig.match(/^\s*/)[0];
      const trailWs = orig.match(/\s*$/)[0];
      edits.push({
        start: link.targetStart,
        end: replaceEnd,
        replacement: leadWs + newLinkTarget + trailWs,
      });
    } else {
      const orig = text.slice(link.targetStart, link.targetEnd);
      const leadWs = orig.match(/^\s*/)[0];
      const trailWs = orig.match(/\s*$/)[0];
      edits.push({
        start: link.targetStart,
        end: link.targetEnd,
        replacement: leadWs + newLinkTarget + trailWs,
      });
    }
  }

  if (!edits.length) return { content: text, changes: 0 };
  edits.sort((a, b) => b.start - a.start);
  let out = text;
  for (const e of edits) {
    out = out.slice(0, e.start) + e.replacement + out.slice(e.end);
  }
  return { content: out, changes: edits.length };
}

function safeNotify(archiveDir, relPaths) {
  try {
    const idx = getActiveArchiveIndex(archiveDir);
    if (idx?.notifyChanged) idx.notifyChanged(relPaths.map(p => 'memory/notes/' + p));
  } catch {}
}

/** Computes restored text for a linking note during undo (verbatim if unchanged, 3-way merged if edited since split). */
function restoreRelinkText(curBuf, r) {
  if (!curBuf) return null;
  if (contentRevision(curBuf) === r.afterRev) return { beforeDisk: curBuf.toString('utf8'), restored: r.before };
  const dec = decodeStrictUtf8(curBuf);
  if (!dec.ok) return null;
  if (r.after == null) return null;
  const merged = mergeText(r.after, r.before, dec.text);
  if (!merged || !merged.changed) return null;
  return { beforeDisk: dec.text, restored: merged.text };
}

/** Completes or cleans up a split/undo interrupted by a server stop. Called on startup and before writes. */
export async function finishSplit(archiveDir, { letGo = false, alreadyQueued = false } = {}) {
  const plan = await readJsonIfExists(planOf(archiveDir), null).catch(err => {
    if (err instanceof SyntaxError) return null;
    throw err;
  });
  if (!plan || typeof plan !== 'object') return;

  const at = rel => safeResolve(archiveDir, 'memory', 'notes', ...rel.split('/'));
  const touched = [];

  if (plan.kind === 'split' && plan.sourcePath && plan.newPath) {
    const newAbs = at(plan.newPath);
    const srcAbs = at(plan.sourcePath);
    if (await isThere(newAbs)) {
      if (plan.sourceClosed && (await isNoteAllowedForAgents(archiveDir, plan.newPath))) {
        await setEntityAgentAccess(archiveDir, [
          { ref: noteRef(plan.newPath), kind: 'linked-note', label: plan.newPath, allowAgents: false },
        ]).catch(() => {});
      }
      try {
        await untilKept(async () => {
          const cur = await fs.readFile(srcAbs).catch(err => (err.code === 'ENOENT' ? null : Promise.reject(err)));
          if (cur && contentRevision(cur) === plan.sourceBeforeRev) {
            await atomicWriteFile(srcAbs, plan.sourceAfter, 'utf8', {
              lastLook: () => holdsNow(srcAbs, cur.toString('utf8')),
            });
            touched.push(plan.sourcePath);
          }
        });
      } catch (err) {
        if (!letGo) throw err;
      }
      for (const r of plan.relinks || []) {
        try {
          await untilKept(async () => {
            const pAbs = at(r.path);
            const cur = await fs.readFile(pAbs).catch(err => (err.code === 'ENOENT' ? null : Promise.reject(err)));
            if (cur && contentRevision(cur) === r.wasRev) {
              await atomicWriteFile(pAbs, r.after, 'utf8', {
                lastLook: () => holdsNow(pAbs, cur.toString('utf8')),
              });
              touched.push(r.path);
            }
          });
        } catch (err) {
          if (!letGo) throw err;
        }
      }
      touched.push(plan.newPath);
    }
  } else if (plan.kind === 'split-undo' && plan.sourcePath && plan.newPath) {
    const srcAbs = at(plan.sourcePath);
    const newAbs = at(plan.newPath);
    const curSrc = await fs.readFile(srcAbs).catch(() => null);
    if (curSrc && contentRevision(curSrc) === plan.sourceRestoredRev) {
      for (const r of plan.relinks || []) {
        try {
          await untilKept(async () => {
            const pAbs = at(r.path);
            const cur = await fs.readFile(pAbs).catch(err => (err.code === 'ENOENT' ? null : Promise.reject(err)));
            const planBack = restoreRelinkText(cur, r);
            if (planBack) {
              await atomicWriteFile(pAbs, planBack.restored, 'utf8', {
                lastLook: () => holdsNow(pAbs, planBack.beforeDisk),
              });
              touched.push(r.path);
            }
          });
        } catch (err) {
          if (!letGo) throw err;
        }
      }
      const curNew = await fs.readFile(newAbs).catch(() => null);
      if (curNew && contentRevision(curNew) === plan.newContentRev) {
        plan._trashAfter = {
          path: plan.newPath,
          expectedRev: plan.newContentRev,
          openedForApp: Boolean(plan.openedForApp),
        };
      }
      touched.push(plan.sourcePath);
    }
  }

  await fs.rm(planOf(archiveDir), { force: true }).catch(() => {});
  for (const rel of new Set(touched)) {
    await indexSingleFile(archiveDir, rel, { reResolveAll: true }).catch(() => {});
  }
  if (touched.length) safeNotify(archiveDir, [...new Set(touched)]);
  if (!alreadyQueued && plan._trashAfter) {
    await trashPath(archiveDir, plan._trashAfter.path, { expectedRev: plan._trashAfter.expectedRev }).catch(() => {});
    if (plan._trashAfter.openedForApp && !(await isThere(at(plan._trashAfter.path)))) {
      await setEntityAgentAccess(archiveDir, [
        { ref: noteRef(plan._trashAfter.path), kind: 'linked-note', label: plan._trashAfter.path, allowAgents: true },
      ]).catch(() => {});
    }
  }
  return plan._trashAfter || null;
}

/**
 * Splits `[start, end)` (counted in LF `plain` text, matching `sheet.js`) from `sourcePathRaw` into a new note
 * in the same folder, leaving `[[New Note]]` in place, moving or copying needed footnote definitions, and updating
 * any links whose resolved target heading or block ID actually moved.
 */
export async function splitNote(
  archiveDir,
  { path: sourcePathRaw, start, end, title = '', topHeading = '', expectedRev = null },
  { _onStage = null } = {},
) {
  const sourcePath = validateRelPath(sourcePathRaw);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) {
    throw httpError(400, 'Valid start and end offsets are required.');
  }

  await settleNotes(archiveDir);
  return enqueueArchiveOp(archiveDir, async () => {
    bumpArchiveWriteGen(archiveDir);
    await finishSplit(archiveDir, { letGo: true, alreadyQueued: true });
    await readPrivacyDoc(archiveDir);

    const root = notesRootDir(archiveDir);
    const srcAbs = safeResolve(root, ...sourcePath.split('/'));
    const rawBuf = await fs.readFile(srcAbs).catch(err => {
      if (err.code === 'ENOENT') throw httpError(404, 'Source note not found.');
      throw err;
    });
    const sourceBeforeRev = contentRevision(rawBuf);
    if (expectedRev && expectedRev !== sourceBeforeRev) {
      throw httpError(409, 'This note changed on disk since you opened it.');
    }
    const decodedSource = decodeStrictUtf8(rawBuf);
    if (!decodedSource.ok) {
      throw httpError(422, 'This file is not UTF-8 and cannot be split.');
    }
    const sourceContent = decodedSource.text;
    const plainSrc = plain(sourceContent);
    const origEnds = endsOf(sourceContent);
    if (end > plainSrc.length) {
      throw httpError(400, 'Selected range is beyond the end of the note.');
    }
    const extractedPlain = plainSrc.slice(start, end);
    if (!extractedPlain.trim()) {
      throw httpError(400, 'Nothing selected to move.');
    }

    const { db } = await syncNoteIndex(archiveDir, { alreadyQueued: true });
    const lookup = getCachedLookup(archiveDir, db);

    const folder = path.posix.dirname(sourcePath) === '.' ? '' : path.posix.dirname(sourcePath);
    const baseTitle = deriveTitle(extractedPlain, title);
    let finalTitle = baseTitle;
    let newPath = folder ? `${folder}/${finalTitle}.md` : `${finalTitle}.md`;
    for (let n = 2; n <= 999; n++) {
      const candidateAbs = safeResolve(root, ...newPath.split('/'));
      if (!(await isThere(candidateAbs))) break;
      finalTitle = `${baseTitle} ${n}`;
      newPath = folder ? `${folder}/${finalTitle}.md` : `${finalTitle}.md`;
    }
    const newAbs = safeResolve(root, ...newPath.split('/'));
    if (await isThere(newAbs)) {
      throw httpError(409, `A note called "${finalTitle}" already exists.`);
    }

    const existingStemMatches = lookup.byStemLower.get(finalTitle.toLowerCase()) || [];
    const newLinkTarget = existingStemMatches.length === 0 ? finalTitle : newPath.replace(/\.md$/i, '');
    const eol = sourceContent.includes('\r\n') ? '\r\n' : '\n';

    // Handle footnote definitions: move when all calls moved, copy when some calls remain.
    const allDefs = findFootnoteDefs(plainSrc);
    const movedCalls = findFootnoteCalls(extractedPlain);
    const defsToAppendToNew = [];
    const defsToRemoveFromSource = [];
    const defsToKeepInSourceCopy = [];

    const outsideWithoutSlice = plainSrc.slice(0, start) + '\n' + plainSrc.slice(end);
    const outsideCallsAll = findFootnoteCalls(outsideWithoutSlice);

    for (const def of allDefs) {
      const defInsideSlice = def.start >= start && def.end <= end;
      if (defInsideSlice) {
        // Definition moved into the new note; if calls remain in the source note, copy the definition back to source.
        if (outsideCallsAll.has(def.key)) {
          defsToKeepInSourceCopy.push(def.text);
        }
      } else if (def.end <= start || def.start >= end) {
        // Definition stays outside the slice; if the moved slice calls it, bring it along.
        if (!movedCalls.has(def.key)) continue;
        defsToAppendToNew.push(def.text);
        // Check whether any call remains outside [start, end) (excluding this def itself).
        const restParts = [];
        const excl = [
          { a: start, b: end },
          { a: def.start, b: def.end },
        ].sort((x, y) => x.a - y.a);
        let cur = 0;
        for (const r of excl) {
          if (r.a > cur) restParts.push(plainSrc.slice(cur, r.a));
          cur = Math.max(cur, r.b);
        }
        if (cur < plainSrc.length) restParts.push(plainSrc.slice(cur));
        const remainingCalls = findFootnoteCalls(restParts.join('\n'));
        if (!remainingCalls.has(def.key)) {
          defsToRemoveFromSource.push(def);
        }
      }
    }

    let newPlain = extractedPlain;
    if (defsToAppendToNew.length) {
      newPlain = newPlain.replace(/\n+$/, '') + '\n\n' + defsToAppendToNew.join('\n\n');
    }
    const newWithEnds = newPlain.replace(/\n/g, eol);
    const newContent = newWithEnds.endsWith('\n') ? newWithEnds : newWithEnds + eol;
    const newContentRev = contentRevision(Buffer.from(newContent, 'utf8'));

    // Determine which headings and block IDs actually OWNED incoming links (first occurrence in source note, by 1-based line).
    const sliceStartLine = plainSrc.slice(0, start).split('\n').length;
    const sliceEndLine = plainSrc.slice(0, Math.max(start, end - 1)).split('\n').length;
    const parsedSource = parseMarkdown(plainSrc);
    const firstHeadingLine = new Map();
    for (const h of parsedSource.headings || []) {
      const norm = normalizeHeading(h.text);
      if (!firstHeadingLine.has(norm)) firstHeadingLine.set(norm, h.line);
    }
    const firstBlockLine = new Map();
    for (const b of parsedSource.blocks || []) {
      const key = String(b.id || '').toLowerCase();
      if (key && !firstBlockLine.has(key)) firstBlockLine.set(key, b.line);
    }

    const parsedExtracted = parseMarkdown(extractedPlain);
    const movedHeadings = new Set();
    for (const h of parsedExtracted.headings || []) {
      const norm = normalizeHeading(h.text);
      const firstAt = firstHeadingLine.get(norm);
      if (firstAt != null && firstAt >= sliceStartLine && firstAt <= sliceEndLine) {
        movedHeadings.add(norm);
      }
    }
    const movedBlocks = new Set();
    for (const b of parsedExtracted.blocks || []) {
      const key = String(b.id || '').toLowerCase();
      const firstAt = firstBlockLine.get(key);
      if (key && firstAt != null && firstAt >= sliceStartLine && firstAt <= sliceEndLine) {
        movedBlocks.add(key);
      }
    }
    const candidateTopNorm = topHeading
      ? normalizeHeading(topHeading)
      : parsedExtracted.headings?.[0]?.line === 1
        ? normalizeHeading(parsedExtracted.headings[0].text)
        : '';
    const topFirstAt = candidateTopNorm ? firstHeadingLine.get(candidateTopNorm) : null;
    const topHeadingNorm = topFirstAt != null && topFirstAt >= sliceStartLine && topFirstAt <= sliceEndLine ? candidateTopNorm : '';
    if (topHeadingNorm) movedHeadings.add(topHeadingNorm);

    // Apply slice replacement and moved footnote removals in descending offset order on LF text.
    const linkToken = `[[${newLinkTarget}]]`;
    const sourceEdits = [{ start, end, replacement: linkToken }];
    for (const def of defsToRemoveFromSource) {
      let s = def.start;
      let e = def.end;
      if (e < plainSrc.length && plainSrc[e] === '\n') e++;
      while (s > 0 && plainSrc[s - 1] === '\n' && (e >= plainSrc.length || plainSrc[e] === '\n')) {
        s--;
        break;
      }
      sourceEdits.push({ start: s, end: e, replacement: '' });
    }
    sourceEdits.sort((a, b) => b.start - a.start);
    let sourcePlainAfter = plainSrc;
    for (const ed of sourceEdits) {
      sourcePlainAfter = sourcePlainAfter.slice(0, ed.start) + ed.replacement + sourcePlainAfter.slice(ed.end);
    }
    if (defsToKeepInSourceCopy.length) {
      sourcePlainAfter = sourcePlainAfter.replace(/\n+$/, '') + '\n\n' + defsToKeepInSourceCopy.join('\n\n') + (plainSrc.endsWith('\n') ? '\n' : '');
    }
    // Preserve exact original line endings for every untouched line in the source note.
    const sourceWithLink = withEnds(sourcePlainAfter, carry(origEnds, plainSrc, sourcePlainAfter));

    const selfRewritten =
      movedHeadings.size || movedBlocks.size
        ? rewriteMovedSectionLinks(sourceWithLink, sourcePath, {
            lookup,
            sourcePath,
            newLinkTarget,
            topHeadingNorm,
            movedHeadings,
            movedBlocks,
          })
        : { content: sourceWithLink, changes: 0 };
    const sourceAfter = selfRewritten.content;
    const sourceAfterRev = contentRevision(Buffer.from(sourceAfter, 'utf8'));

    // Find every other note linking to sourcePath whose link targets a moved heading or block ID.
    const relinks = [];
    if (movedHeadings.size || movedBlocks.size) {
      const backlinks = queryBacklinks(db, sourcePath) || [];
      const candidatePaths = [...new Set(backlinks.map(b => b.sourcePath).filter(p => p && p !== sourcePath))];
      for (const rel of candidatePaths) {
        const pAbs = safeResolve(root, ...rel.split('/'));
        const pBuf = await fs.readFile(pAbs).catch(() => null);
        if (!pBuf) continue;
        const dec = decodeStrictUtf8(pBuf);
        if (!dec.ok) continue;
        const before = dec.text;
        const rw = rewriteMovedSectionLinks(before, rel, {
          lookup,
          sourcePath,
          newLinkTarget,
          topHeadingNorm,
          movedHeadings,
          movedBlocks,
        });
        if (rw.changes > 0) {
          relinks.push({
            path: rel,
            wasRev: contentRevision(pBuf),
            afterRev: contentRevision(Buffer.from(rw.content, 'utf8')),
            before,
            after: rw.content,
          });
        }
      }
    }

    const splitId = crypto.randomUUID();
    const sourceAllowed = await isNoteAllowedForAgents(archiveDir, sourcePath);

    // 1. Write crash-recovery journal BEFORE mutating any note on disk.
    await atomicWriteJson(planOf(archiveDir), {
      kind: 'split',
      id: splitId,
      sourcePath,
      sourceBeforeRev,
      sourceAfter,
      newPath,
      sourceClosed: !sourceAllowed,
      relinks: relinks.map(({ path: p, wasRev, after }) => ({ path: p, wasRev, after })),
    });

    if (!sourceAllowed && (await isNoteAllowedForAgents(archiveDir, newPath))) {
      await setEntityAgentAccess(archiveDir, [
        { ref: noteRef(newPath), kind: 'linked-note', label: newPath, allowAgents: false },
      ]);
    }

    // 2. Create the new note FIRST so all words exist on disk before source is shortened.
    await atomicWriteFile(newAbs, newContent, 'utf8', {
      lastLook: () => {
        if (isThere(newAbs)) throw httpError(409, `A note called "${finalTitle}" already exists.`);
      },
    });
    let openedForApp = false;
    if (sourceAllowed) {
      if (!newPath.includes('/')) {
        openedForApp = Boolean(await openIfNeededForApp(archiveDir, newPath, false).catch(() => false));
      }
      await noteOwnAppFile(archiveDir, newPath).catch(() => {});
    }

    if (_onStage) await _onStage('source');

    // 3. Atomically shorten the source note (guarded against concurrent changes).
    await atomicWriteFile(srcAbs, sourceAfter, 'utf8', {
      lastLook: () => holdsNow(srcAbs, sourceContent),
    });

    if (_onStage) await _onStage('relinks');

    // 4. Atomically rewrite each incoming link note.
    for (const r of relinks) {
      const pAbs = safeResolve(root, ...r.path.split('/'));
      await atomicWriteFile(pAbs, r.after, 'utf8', {
        lastLook: () => holdsNow(pAbs, r.before),
      });
    }

    // 5. Clear journal and refresh index.
    await fs.rm(planOf(archiveDir), { force: true }).catch(() => {});
    const allTouched = [newPath, sourcePath, ...relinks.map(r => r.path)];
    for (const rel of allTouched) {
      await indexSingleFile(archiveDir, rel, { reResolveAll: true });
    }
    safeNotify(archiveDir, allTouched);

    splitSnapshots.set(splitId, {
      sourcePath,
      sourceBefore: sourceContent,
      sourceBeforeRev,
      sourceAfter,
      sourceAfterRev,
      newPath,
      newContentRev,
      openedForApp,
      relinks,
    });
    while (splitSnapshots.size > 32) splitSnapshots.delete(splitSnapshots.keys().next().value);

    const [sourceNote, newNote] = await Promise.all([
      getNote(archiveDir, sourcePath, { alreadyQueued: true }),
      getNote(archiveDir, newPath, { alreadyQueued: true }),
    ]);
    return {
      splitId,
      sourceNote,
      newNote,
      updatedFiles: relinks.map(r => r.path),
    };
  });
}

/** One Step back for a split: restores source note and incoming links (merging edits made since split), then trashes the unmodified new note. */
export async function undoSplitNote(archiveDir, splitId) {
  const snap = splitSnapshots.get(splitId);
  if (!snap) {
    throw httpError(404, 'Nothing left to step back.');
  }

  await settleNotes(archiveDir);
  let trashAfter = null;
  const restored = await enqueueArchiveOp(archiveDir, async () => {
    bumpArchiveWriteGen(archiveDir);
    await finishSplit(archiveDir, { letGo: true, alreadyQueued: true });

    const root = notesRootDir(archiveDir);
    const srcAbs = safeResolve(root, ...snap.sourcePath.split('/'));
    const newAbs = safeResolve(root, ...snap.newPath.split('/'));

    const curSrc = await fs.readFile(srcAbs).catch(() => null);
    if (!curSrc) {
      throw httpError(409, 'The note is no longer there.');
    }
    const decSrc = decodeStrictUtf8(curSrc);
    if (!decSrc.ok) {
      throw httpError(422, 'This file is not UTF-8.');
    }
    let nextSourceText;
    if (contentRevision(curSrc) === snap.sourceAfterRev) {
      nextSourceText = snap.sourceBefore;
    } else {
      const mergedSrc = mergeText(snap.sourceAfter, snap.sourceBefore, decSrc.text);
      if (!mergedSrc) {
        throw httpError(409, 'The note changed where it was split.');
      }
      nextSourceText = mergedSrc.text;
    }
    const sourceRestoredRev = contentRevision(Buffer.from(nextSourceText, 'utf8'));

    const curNew = await fs.readFile(newAbs).catch(() => null);
    if (curNew && contentRevision(curNew) !== snap.newContentRev) {
      throw httpError(409, 'The new note has been edited since it was split.');
    }

    await atomicWriteJson(planOf(archiveDir), {
      kind: 'split-undo',
      id: splitId,
      sourcePath: snap.sourcePath,
      sourceRestoredRev,
      newPath: snap.newPath,
      newContentRev: snap.newContentRev,
      openedForApp: Boolean(snap.openedForApp),
      relinks: snap.relinks.map(({ path: p, afterRev, before, after }) => ({ path: p, afterRev, before, after })),
    });

    // 1. Restore source note FIRST so all words are back before removing newPath.
    await atomicWriteFile(srcAbs, nextSourceText, 'utf8', {
      lastLook: () => holdsNow(srcAbs, decSrc.text),
    });

    // 2. Restore incoming link notes (verbatim if unchanged, 3-way merged if edited since split).
    const restoredLinks = [];
    for (const r of snap.relinks) {
      const pAbs = safeResolve(root, ...r.path.split('/'));
      const cur = await fs.readFile(pAbs).catch(() => null);
      const planBack = restoreRelinkText(cur, r);
      if (planBack) {
        await atomicWriteFile(pAbs, planBack.restored, 'utf8', {
          lastLook: () => holdsNow(pAbs, planBack.beforeDisk),
        });
        restoredLinks.push(r.path);
      }
    }

    if (curNew) {
      trashAfter = { path: snap.newPath, expectedRev: snap.newContentRev, openedForApp: Boolean(snap.openedForApp) };
    }

    await fs.rm(planOf(archiveDir), { force: true }).catch(() => {});
    splitSnapshots.delete(splitId);

    const allTouched = [snap.sourcePath, ...restoredLinks];
    for (const rel of allTouched) {
      await indexSingleFile(archiveDir, rel, { reResolveAll: true });
    }
    safeNotify(archiveDir, allTouched);
    return { restoredFiles: restoredLinks };
  });

  if (trashAfter) {
    await trashPath(archiveDir, trashAfter.path, { expectedRev: trashAfter.expectedRev }).catch(() => {});
    if (trashAfter.openedForApp) {
      const root = notesRootDir(archiveDir);
      const newAbs = safeResolve(root, ...trashAfter.path.split('/'));
      if (!(await isThere(newAbs))) {
        await setEntityAgentAccess(archiveDir, [
          { ref: noteRef(trashAfter.path), kind: 'linked-note', label: trashAfter.path, allowAgents: true },
        ]).catch(() => {});
      }
    }
  }
  const sourceNote = await getNote(archiveDir, snap.sourcePath);
  return { sourceNote, restoredFiles: restored.restoredFiles };
}
