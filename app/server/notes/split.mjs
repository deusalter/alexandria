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
import { openIfNeededForApp, readPrivacyDoc } from './privacy.mjs';
import { getNote, trashPath, validateRelPath } from './store.mjs';

const planOf = archiveDir => safeResolve(archiveDir, '.alexandria', 'note-split.json');
const splitSnapshots = new Map();

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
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
      // Replace target + `#heading` span up to `|` (or innerEnd) with just `newLinkTarget`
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
      // Replace only the file target, keeping `#Subheading` or `#^block` and `|alias` intact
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
      // New note exists: finish shortening source note (if still at sourceBeforeRev) and updating relinks.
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
    if (curSrc && contentRevision(curSrc) === plan.sourceBeforeRev) {
      // Source already restored: finish restoring relinks and trashing the split note.
      for (const r of plan.relinks || []) {
        try {
          await untilKept(async () => {
            const pAbs = at(r.path);
            const cur = await fs.readFile(pAbs).catch(err => (err.code === 'ENOENT' ? null : Promise.reject(err)));
            if (cur && contentRevision(cur) === r.afterRev) {
              await atomicWriteFile(pAbs, r.before, 'utf8', {
                lastLook: () => holdsNow(pAbs, cur.toString('utf8')),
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
        plan._trashAfter = { path: plan.newPath, expectedRev: plan.newContentRev };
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
  }
  return plan._trashAfter || null;
}

/**
 * Splits `[start, end)` from `sourcePathRaw` into a new note in the same folder, leaving `[[New Note]]`
 * in place and updating any links pointing to moved headings or block IDs.
 * `_onStage(name)` is an optional test hook invoked right before `'source'` and `'relinks'` writes.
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
    const sourceContent = rawBuf.toString('utf8');
    if (end > sourceContent.length) {
      throw httpError(400, 'Selected range is beyond the end of the note.');
    }
    const extracted = sourceContent.slice(start, end);
    if (!extracted.trim()) {
      throw httpError(400, 'Nothing selected to move.');
    }

    const { db } = await syncNoteIndex(archiveDir, { alreadyQueued: true });
    const lookup = getCachedLookup(archiveDir, db);

    const folder = path.posix.dirname(sourcePath) === '.' ? '' : path.posix.dirname(sourcePath);
    const baseTitle = deriveTitle(extracted, title);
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
    const newContent = extracted.endsWith('\n') ? extracted : extracted + eol;
    const newContentRev = contentRevision(Buffer.from(newContent, 'utf8'));

    // Collect every heading and block ID that moved into the new note.
    const parsedExtracted = parseMarkdown(extracted);
    const movedHeadings = new Set((parsedExtracted.headings || []).map(h => normalizeHeading(h.text)));
    const movedBlocks = new Set((parsedExtracted.blocks || []).map(b => String(b.id || '').toLowerCase()));
    const topHeadingNorm = topHeading
      ? normalizeHeading(topHeading)
      : parsedExtracted.headings?.[0]?.offset === 0
        ? normalizeHeading(parsedExtracted.headings[0].text)
        : '';
    if (topHeadingNorm) movedHeadings.add(topHeadingNorm);

    // Replace extracted slice in source note with [[newLinkTarget]], and rewrite any self-links pointing to moved headings/blocks.
    const linkToken = `[[${newLinkTarget}]]`;
    const sourceWithLink = sourceContent.slice(0, start) + linkToken + sourceContent.slice(end);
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
        const before = pBuf.toString('utf8');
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

    // 1. Write crash-recovery journal BEFORE mutating any note on disk.
    await atomicWriteJson(planOf(archiveDir), {
      kind: 'split',
      id: splitId,
      sourcePath,
      sourceBeforeRev,
      sourceAfter,
      newPath,
      relinks: relinks.map(({ path: p, wasRev, after }) => ({ path: p, wasRev, after })),
    });

    // 2. Create the new note FIRST so all words exist on disk before source is shortened.
    await atomicWriteFile(newAbs, newContent, 'utf8', {
      lastLook: () => {
        if (isThere(newAbs)) throw httpError(409, `A note called "${finalTitle}" already exists.`);
      },
    });
    if (!newPath.includes('/')) await openIfNeededForApp(archiveDir, newPath, false).catch(() => false);
    await noteOwnAppFile(archiveDir, newPath).catch(() => {});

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
      sourceAfterRev,
      newPath,
      newContentRev,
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

/** One Step back for a split: restores source note and incoming links first, then moves the unmodified new note to trash. */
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
    if (!curSrc || contentRevision(curSrc) !== snap.sourceAfterRev) {
      throw httpError(409, 'The note changed since it was split.');
    }
    const curNew = await fs.readFile(newAbs).catch(() => null);
    if (curNew && contentRevision(curNew) !== snap.newContentRev) {
      throw httpError(409, 'The new note has been edited since it was split.');
    }

    await atomicWriteJson(planOf(archiveDir), {
      kind: 'split-undo',
      id: splitId,
      sourcePath: snap.sourcePath,
      sourceBeforeRev: snap.sourceBeforeRev,
      newPath: snap.newPath,
      newContentRev: snap.newContentRev,
      relinks: snap.relinks.map(({ path: p, afterRev, before }) => ({ path: p, afterRev, before })),
    });

    // 1. Restore source note FIRST so all words are back before removing newPath.
    await atomicWriteFile(srcAbs, snap.sourceBefore, 'utf8', {
      lastLook: () => holdsNow(srcAbs, curSrc.toString('utf8')),
    });

    // 2. Restore incoming link notes whose content still matches our rewrite.
    const restoredLinks = [];
    for (const r of snap.relinks) {
      const pAbs = safeResolve(root, ...r.path.split('/'));
      const cur = await fs.readFile(pAbs).catch(() => null);
      if (cur && contentRevision(cur) === r.afterRev) {
        await atomicWriteFile(pAbs, r.before, 'utf8', {
          lastLook: () => holdsNow(pAbs, cur.toString('utf8')),
        });
        restoredLinks.push(r.path);
      }
    }

    if (curNew) {
      trashAfter = { path: snap.newPath, expectedRev: snap.newContentRev };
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

  // 3. Move the unmodified new note to archive trash cleanly outside enqueueArchiveOp (trashPath takes its own lock).
  if (trashAfter) {
    await trashPath(archiveDir, trashAfter.path, { expectedRev: trashAfter.expectedRev }).catch(() => {});
  }
  const sourceNote = await getNote(archiveDir, snap.sourcePath);
  return { sourceNote, restoredFiles: restored.restoredFiles };
}
