import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import AdmZip from 'adm-zip';
import { parseDocument } from 'htmlparser2';
import {
  safeResolve,
  ensureDir,
  atomicWriteFile,
  atomicWriteJson,
  readJsonIfExists,
  slugify,
  todayIso,
  wordCount,
} from '../fs-atomic.mjs';
import { importEpubBuffer } from '../epub.mjs';
import { notifyArchiveChanged } from '../index-db.mjs';
import { parseMarkdown } from './markdown.mjs';
import { notesRootDir, syncNoteIndex } from './index-db.mjs';
import { setFoldersAgentAccess, setEntityAgentAccess } from './privacy.mjs';
import {
  MAX_SAVED_REPORTS,
  COPY_CONCURRENCY,
  STREAM_THRESHOLD_BYTES,
  NON_FILE_HASH_SENTINEL,
  SOURCE_DOC_EXTS,
  ANY_DATE_IN_NAME_RE,
  sha256,
  sha256FileStream,
  decodeStrictUtf8,
  isValidIsoDate,
  parseIsoDateCandidate,
  mtimeToIsoDate,
  naturalCompare,
  yamlScalar,
  mapConcurrent,
  statIfExists,
  hashFileIfExists,
  validateObsidianVaultPath,
  validateFolderChoices,
  walkVaultReadOnly,
  readManifest,
  writeManifest,
  listObsidianReports,
  extractChapterOrder,
  cleanChapterTitle,
  orderManuscriptChapters,
  classifyFileAgainstArchive,
  pickConflictSiblingPath,
  toArchiveRelPosix,
  dryRunObsidianVault,
} from './obsidian-scan.mjs';

export {
  validateObsidianVaultPath,
  validateFolderChoices,
  dryRunObsidianVault,
  listObsidianReports,
};

const HTML_FORBIDDEN_TAGS = new Set([
  'script', 'style', 'noscript', 'svg', 'iframe', 'object', 'embed',
  'link', 'meta', 'head', 'template', 'audio', 'video', 'canvas',
  'form', 'input', 'button', 'select', 'textarea', 'nav',
]);
const HTML_HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const HTML_BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'main', 'blockquote', 'pre',
  'li', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);
const BOOKCLOTH_PALETTE = [
  '#3c4f5c', '#6e2e32', '#354d3e', '#8c6a32', '#2b3a55', '#5a4334',
  '#5c6b57', '#4e374b', '#3b3b3d', '#7c432e', '#465446', '#61483b',
];

const importQueues = new Map();

function enqueueImport(archiveDir, fn) {
  const key = path.resolve(archiveDir);
  const prev = importQueues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  importQueues.set(key, next.catch(() => {}));
  return next;
}

function safeNotifyArchive(archiveDir) {
  try {
    Promise.resolve(notifyArchiveChanged(archiveDir, null)).catch(() => {});
  } catch {
    // Non-fatal if unified archive index is not active
  }
}

async function atomicCopyFileStream(srcAbs, destAbs) {
  const dir = path.dirname(destAbs);
  await ensureDir(dir);
  const tmpName = `.${path.basename(destAbs)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  try {
    await pipeline(fs.createReadStream(srcAbs), fs.createWriteStream(tmpPath));
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await fsp.rename(tmpPath, destAbs);
        return;
      } catch (err) {
        lastErr = err;
        if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
          await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  } catch (err) {
    try { await fsp.unlink(tmpPath); } catch {}
    throw err;
  }
}

// ---------- Folder choice inheritance ----------

function buildChoiceResolver(validatedChoices) {
  const byFolder = new Map();
  for (const c of validatedChoices) {
    byFolder.set(c.path, c);
  }

  function ancestorChain(folderPath) {
    const out = [];
    if (folderPath) {
      const parts = folderPath.split('/');
      for (let i = parts.length; i >= 1; i--) {
        out.push(parts.slice(0, i).join('/'));
      }
    }
    out.push('');
    return out;
  }

  return function resolveChoice(folderPath) {
    const chain = ancestorChain(folderPath);
    let action = 'notes';
    let actionOwner = folderPath;
    let actionConfig = null;
    for (const anc of chain) {
      const cfg = byFolder.get(anc);
      if (cfg && cfg.action !== undefined) {
        action = cfg.action;
        actionOwner = anc;
        actionConfig = cfg;
        break;
      }
    }

    let allowAgents = false;
    for (const anc of chain) {
      const cfg = byFolder.get(anc);
      if (cfg && cfg.allowAgents !== undefined) {
        allowAgents = cfg.allowAgents === true;
        break;
      }
    }

    return {
      action,
      allowAgents,
      actionOwner,
      actionConfig,
    };
  };
}

// ---------- Source document text extraction (no scripts/styles, zero new deps) ----------

function deterministicShelfStyle(id, title, pages) {
  const hash = crypto.createHash('sha256').update(`${id}:${title}`).digest();
  const spineColor = BOOKCLOTH_PALETTE[hash[0] % BOOKCLOTH_PALETTE.length];
  const heightMm = 190 + (hash[1] % 51);
  const spineMm = Math.max(8, Math.min(68, Math.round(pages * 0.055 + 4)));
  return { spineColor, heightMm, spineMm };
}

function computeAuthorSort(author) {
  const s = String(author || '').trim();
  if (!s) return 'Unknown';
  if (s.includes(',')) return s;
  const parts = s.split(/\s+/);
  if (parts.length <= 1) return s;
  return `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}`;
}

function markdownToBookBlocks(text) {
  const parsed = parseMarkdown(text);
  const body = text.slice(parsed.frontMatter.endOffset || 0).replace(/\r\n?/g, '\n');
  const rawParas = body.split(/\n{2,}/);
  const blocks = [];

  for (const para of rawParas) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const hMatch = /^#{1,6}\s+(.+?)\s*#*$/.exec(trimmed);
    if (hMatch) {
      blocks.push({ kind: 'h', text: hMatch[1].trim() });
      continue;
    }
    if (/^>\s?/.test(trimmed)) {
      const qText = trimmed
        .split('\n')
        .map((l) => l.replace(/^>\s?/, '').trim())
        .filter(Boolean)
        .join(' ');
      if (qText) blocks.push({ kind: 'quote', text: qText });
      continue;
    }
    const clean = trimmed.replace(/\s+/g, ' ').trim();
    if (clean) blocks.push({ kind: 'p', text: clean });
  }
  return { parsed, blocks };
}

function htmlToBookBlocks(htmlText) {
  const doc = parseDocument(htmlText);
  let htmlTitle = '';
  const blocks = [];

  function extractText(node) {
    if (!node) return '';
    if (node.type === 'text') return node.data || '';
    if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
      const tag = String(node.name || '').toLowerCase();
      if (HTML_FORBIDDEN_TAGS.has(tag)) return '';
      if (tag === 'br') return ' ';
      return (node.children || []).map(extractText).join('');
    }
    return '';
  }

  function hasBlockChild(node) {
    return (node.children || []).some(
      (c) => (c.type === 'tag') && HTML_BLOCK_TAGS.has(String(c.name || '').toLowerCase())
    );
  }

  function walk(node) {
    if (!node) return;
    if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
      const tag = String(node.name || '').toLowerCase();
      if (tag === 'title' && !htmlTitle) {
        const t = (node.children || [])
          .filter((c) => c.type === 'text')
          .map((c) => c.data || '')
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
        if (t) htmlTitle = t;
        return;
      }
      if (HTML_FORBIDDEN_TAGS.has(tag)) return;
      if (HTML_HEADING_TAGS.has(tag)) {
        const t = extractText(node).replace(/\s+/g, ' ').trim();
        if (t) {
          if (!htmlTitle && tag === 'h1') htmlTitle = t;
          blocks.push({ kind: 'h', text: t });
        }
        return;
      }
      if (tag === 'blockquote') {
        const t = extractText(node).replace(/\s+/g, ' ').trim();
        if (t) blocks.push({ kind: 'quote', text: t });
        return;
      }
      if ((tag === 'p' || tag === 'li' || tag === 'pre') || (HTML_BLOCK_TAGS.has(tag) && !hasBlockChild(node))) {
        const t = extractText(node).replace(/\s+/g, ' ').trim();
        if (t) blocks.push({ kind: 'p', text: t });
        return;
      }
    }
    if (node.children) {
      for (const ch of node.children) walk(ch);
    }
  }

  walk(doc);
  return { title: htmlTitle, blocks };
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function docxBufferToBlocks(buf) {
  try {
    const zip = new AdmZip(buf);
    const entry = zip.getEntry('word/document.xml');
    if (!entry) return [];
    const xml = entry.getData().toString('utf8');
    const blocks = [];
    const paraRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
    let pm;
    while ((pm = paraRe.exec(xml)) !== null) {
      const inner = pm[1];
      const texts = [];
      const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
      let tm;
      while ((tm = tRe.exec(inner)) !== null) {
        texts.push(decodeXmlEntities(tm[1]));
      }
      const line = texts.join('').replace(/\s+/g, ' ').trim();
      if (line) {
        const isHeading = /<w:pStyle\b[^>]*w:val="Heading/i.test(inner);
        blocks.push({ kind: isHeading ? 'h' : 'p', text: line });
      }
    }
    return blocks;
  } catch {
    return [];
  }
}

// ---------- Existing memory/yours scanner ----------

async function scanExistingMemories(archiveDir) {
  const yourDir = safeResolve(archiveDir, 'memory', 'yours');
  const existingIds = new Set();
  const existingFiles = new Set();
  let entries = [];
  try {
    entries = await fsp.readdir(yourDir, { withFileTypes: true });
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
    existingFiles.add(entry.name.toLowerCase());
    try {
      const raw = await fsp.readFile(safeResolve(yourDir, entry.name), 'utf8');
      const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
      if (fmMatch) {
        const idMatch = /^id:\s*(.+)$/m.exec(fmMatch[1]);
        if (idMatch) {
          let val = idMatch[1].trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (val) existingIds.add(val);
        }
      }
    } catch {
      // ignore unreadable files
    }
  }
  return { existingIds, existingFiles };
}

function allocateDaybookId(dateStr, slug, existingIds) {
  let id = `h-${dateStr}`;
  if (existingIds.has(id)) {
    const slugId = `h-${dateStr}-${slug}`;
    if (!existingIds.has(slugId)) {
      id = slugId;
    } else {
      let suffix = 2;
      while (existingIds.has(`h-${dateStr}-${suffix}`)) {
        suffix += 1;
      }
      id = `h-${dateStr}-${suffix}`;
    }
  }
  existingIds.add(id);
  return id;
}

function allocateDaybookFilename(dateStr, slug, existingFiles) {
  let filename = `${dateStr}-${slug}.md`;
  if (existingFiles.has(filename.toLowerCase())) {
    let suffix = 2;
    while (existingFiles.has(`${dateStr}-${slug}-${suffix}.md`.toLowerCase())) {
      suffix += 1;
    }
    filename = `${dateStr}-${slug}-${suffix}.md`;
  }
  existingFiles.add(filename.toLowerCase());
  return filename;
}

// ---------- Unknown construct / plugin feature detection ----------

function collectNotUnderstood(file, buf, decoded, parsed, notUnderstood) {
  if (file.ext === '.canvas') {
    notUnderstood.push({
      path: file.relPath,
      kind: 'canvas',
      detail: 'Obsidian Canvas file copied verbatim.',
    });
    return;
  }
  if (file.name.toLowerCase().endsWith('.excalidraw.md') || file.ext === '.excalidraw') {
    notUnderstood.push({
      path: file.relPath,
      kind: 'excalidraw',
      detail: 'Excalidraw drawing file copied verbatim.',
    });
  }
  if ((file.isMarkdown || file.ext === '.txt') && decoded && !decoded.ok) {
    notUnderstood.push({
      path: file.relPath,
      kind: 'non-utf8',
      detail: 'File is not valid UTF-8; copied verbatim as raw bytes.',
    });
    return;
  }
  if (parsed && Array.isArray(parsed.features?.pluginBlocks) && parsed.features.pluginBlocks.length > 0) {
    for (const pb of parsed.features.pluginBlocks) {
      notUnderstood.push({
        path: file.relPath,
        kind: pb.lang || 'plugin-block',
        detail: `Obsidian plugin code block (${pb.lang || 'unknown'}) on line ${pb.line}; kept verbatim.`,
      });
    }
  }
}

// ---------- Main Importer ----------

/**
 * Import an Obsidian vault into the Alexandria archive.
 * Strictly READ-ONLY on `vaultPath`. Atomic writes on archive.
 * Runs a single `syncNoteIndex` + `notifyArchiveChanged` at the end.
 */
export async function importObsidianVault(
  archiveDir,
  { vaultPath, folders = [], onProgress = null } = {}
) {
  const { vaultPath: resolvedVault, vaultKey } = await validateObsidianVaultPath(archiveDir, vaultPath);
  const validatedChoices = validateFolderChoices(folders);

  return enqueueImport(archiveDir, async () => {
    const t0 = performance.now();
    const today = todayIso();
    const manifest = await readManifest(archiveDir);
    if (!manifest.vaults[vaultKey]) {
      manifest.vaults[vaultKey] = {
        vaultPath: resolvedVault,
        lastImportAt: null,
        folderConfigs: [],
        files: {},
        manuscriptsByFolder: {},
      };
    }
    const vaultEntry = manifest.vaults[vaultKey];
    if (!vaultEntry.files || typeof vaultEntry.files !== 'object') vaultEntry.files = {};
    if (!vaultEntry.manuscriptsByFolder || typeof vaultEntry.manuscriptsByFolder !== 'object') {
      vaultEntry.manuscriptsByFolder = {};
    }

    const { files: discoveredFiles, skipped } = await walkVaultReadOnly(resolvedVault);
    const totalWork = discoveredFiles.length;
    const totalDiscovered = totalWork + skipped.length;

    const resolveChoice = buildChoiceResolver(validatedChoices);

    let doneCount = 0;
    let lastProgressAt = 0;
    const emitProgress = (folder, force = false) => {
      if (typeof onProgress !== 'function') return;
      const now = Date.now();
      const step = totalWork <= 50 ? 1 : Math.max(1, Math.floor(totalWork / 100));
      if (force || doneCount === 0 || doneCount === totalWork || doneCount % step === 0 || now - lastProgressAt >= 40) {
        lastProgressAt = now;
        try {
          onProgress({ done: doneCount, total: totalWork, folder: folder || '' });
        } catch {
          // Never let a listener error abort the import
        }
      }
    };

    emitProgress('', true);

    // Report accumulators
    let copied = 0;
    let updated = 0;
    let unchanged = 0;
    let excluded = 0;
    let attachments = 0;
    let notesImported = 0;
    let daybookEntries = 0;
    let totalWords = 0;
    const manuscriptsOut = [];
    const sourcesOut = [];
    const notUnderstood = [];
    const conflicts = [];
    const errors = [];

    // Privacy tracking
    const importedNotesFolders = new Map(); // folderPath -> boolean (allowAgents)
    const entityPrivacyEntries = []; // { ref, kind, label, allowAgents }

    // Track all `notes`-action destination relative paths (inside memory/notes/) for link reporting
    const importedNotePathsForLinks = new Set();

    // Bucket discovered files by effective action
    const notesBucket = [];
    const daybookBucket = [];
    const manuscriptGroups = new Map(); // ownerFolder -> { ownerFolder, config, allowAgents, chapters: [], extras: [] }
    const sourcesBucket = [];

    for (const file of discoveredFiles) {
      const choice = resolveChoice(file.folder);
      if (choice.action === 'exclude') {
        excluded += 1;
        doneCount += 1;
        emitProgress(file.folder);
        continue;
      }

      if (choice.action === 'notes') {
        notesBucket.push({ file, allowAgents: choice.allowAgents });
      } else if (choice.action === 'daybook') {
        if (file.isNote) {
          daybookBucket.push({ file, allowAgents: choice.allowAgents });
        } else {
          // Preserve non-note attachments inside daybook folders under memory/notes
          notesBucket.push({ file, allowAgents: choice.allowAgents });
        }
      } else if (choice.action === 'manuscript') {
        const owner = choice.actionOwner;
        if (!manuscriptGroups.has(owner)) {
          manuscriptGroups.set(owner, {
            ownerFolder: owner,
            config: choice.actionConfig,
            allowAgents: choice.allowAgents,
            chapters: [],
            extras: [],
          });
        }
        const grp = manuscriptGroups.get(owner);
        if (file.isNote) {
          grp.chapters.push(file);
        } else {
          notesBucket.push({ file, allowAgents: choice.allowAgents });
        }
      } else if (choice.action === 'sources') {
        if (SOURCE_DOC_EXTS.has(file.ext)) {
          sourcesBucket.push({ file, allowAgents: choice.allowAgents });
        } else {
          notesBucket.push({ file, allowAgents: choice.allowAgents });
        }
      }
    }

    const recordNotesFolderPrivacy = (folderPath, allowAgents) => {
      if (!importedNotesFolders.has(folderPath)) {
        importedNotesFolders.set(folderPath, allowAgents === true);
      } else if (allowAgents !== true) {
        // Deny wins if conflicting files ever land in the same folder
        importedNotesFolders.set(folderPath, false);
      }
      if (folderPath) {
        const parts = folderPath.split('/');
        for (let i = 1; i < parts.length; i++) {
          const anc = parts.slice(0, i).join('/');
          const ancChoice = resolveChoice(anc);
          if (ancChoice.action === 'notes' && !importedNotesFolders.has(anc)) {
            importedNotesFolders.set(anc, ancChoice.allowAgents === true);
          }
        }
      }
    };

    // ----- 1. Process `notes` bucket (concurrent atomic byte-for-byte copy) -----
    const notesRoot = notesRootDir(archiveDir);
    await mapConcurrent(notesBucket, COPY_CONCURRENCY, async ({ file, allowAgents }) => {
      try {
        recordNotesFolderPrivacy(file.folder, allowAgents);

        const useStream = !file.isNote || file.size > STREAM_THRESHOLD_BYTES;
        let buf = null;
        let srcHash;
        let decoded = null;
        let parsed = null;
        let fileWords = 0;

        if (useStream) {
          srcHash = await sha256FileStream(file.absPath);
        } else {
          buf = await fsp.readFile(file.absPath);
          srcHash = sha256(buf);
          decoded = (file.isMarkdown || file.ext === '.txt') ? decodeStrictUtf8(buf) : null;
          parsed = file.isMarkdown && decoded?.ok
            ? parseMarkdown(decoded.text, { fallbackTitle: file.stem || file.name })
            : null;
          fileWords = parsed ? parsed.words : (file.ext === '.txt' && decoded?.ok ? wordCount(decoded.text) : 0);
        }

        collectNotUnderstood(file, buf, decoded, parsed, notUnderstood);

        const cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, file, srcHash, 'notes');
        const destAbs = safeResolve(notesRoot, ...file.relPath.split('/'));
        const destRel = `memory/notes/${file.relPath}`;

        const writeDest = async (targetAbs) => {
          if (useStream) {
            await atomicCopyFileStream(file.absPath, targetAbs);
          } else {
            await atomicWriteFile(targetAbs, buf);
          }
        };

        if (cls.status === 'same') {
          unchanged += 1;
          if (!cls.prev) {
            vaultEntry.files[file.relPath] = {
              action: 'notes',
              sourceSha256: srcHash,
              destRelPath: destRel,
              destSha256: srcHash,
              importedAt: new Date().toISOString(),
            };
          }
          if (file.isMarkdown) importedNotePathsForLinks.add(file.relPath);
        } else if (cls.status === 'conflict') {
          const siblingAbs = await pickConflictSiblingPath(destAbs, today);
          await writeDest(siblingAbs);
          const keptRel = toArchiveRelPosix(archiveDir, siblingAbs);
          conflicts.push({
            path: file.relPath,
            kept: keptRel,
            reason: cls.conflictReason || 'edited-in-both',
          });
          if (cls.prev) {
            vaultEntry.files[file.relPath] = {
              ...cls.prev,
              sourceSha256: srcHash,
              lastConflictCopy: keptRel,
              importedAt: new Date().toISOString(),
            };
          } else {
            const existingHash = await hashFileIfExists(destAbs);
            vaultEntry.files[file.relPath] = {
              action: 'notes',
              sourceSha256: srcHash,
              destRelPath: destRel,
              destSha256: existingHash === NON_FILE_HASH_SENTINEL ? null : existingHash,
              lastConflictCopy: keptRel,
              importedAt: new Date().toISOString(),
            };
          }
          if (file.isNote) {
            notesImported += 1;
            totalWords += fileWords;
          } else {
            attachments += 1;
          }
          if (file.isMarkdown) {
            importedNotePathsForLinks.add(file.relPath);
            if (keptRel.startsWith('memory/notes/')) {
              importedNotePathsForLinks.add(keptRel.slice('memory/notes/'.length));
            }
          }
        } else {
          // `new` or `changed`
          await writeDest(destAbs);
          if (cls.status === 'changed') updated += 1;
          else copied += 1;

          vaultEntry.files[file.relPath] = {
            action: 'notes',
            sourceSha256: srcHash,
            destRelPath: destRel,
            destSha256: srcHash,
            importedAt: new Date().toISOString(),
          };
          if (file.isNote) {
            notesImported += 1;
            totalWords += fileWords;
          } else {
            attachments += 1;
          }
          if (file.isMarkdown) importedNotePathsForLinks.add(file.relPath);
        }
      } catch (err) {
        errors.push({ path: file.relPath, error: err?.message || String(err) });
      } finally {
        doneCount += 1;
        emitProgress(file.folder);
      }
    });

    // ----- 2. Process `daybook` bucket -----
    if (daybookBucket.length > 0) {
      const yourDir = safeResolve(archiveDir, 'memory', 'yours');
      await ensureDir(yourDir);
      const { existingIds, existingFiles } = await scanExistingMemories(archiveDir);

      for (const { file, allowAgents } of daybookBucket) {
        try {
          const buf = await fsp.readFile(file.absPath);
          const srcHash = sha256(buf);
          const decoded = decodeStrictUtf8(buf);
          const parsed = decoded.ok && file.isMarkdown
            ? parseMarkdown(decoded.text, { fallbackTitle: file.stem || file.name })
            : null;
          collectNotUnderstood(file, buf, decoded, parsed, notUnderstood);

          const cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, file, srcHash, 'daybook');
          if (cls.status === 'same') {
            unchanged += 1;
            if (cls.prev?.memoryId) {
              entityPrivacyEntries.push({
                ref: cls.prev.memoryId,
                kind: 'memory',
                label: file.stem,
                allowAgents,
              });
            }
            doneCount += 1;
            emitProgress(file.folder);
            continue;
          }

          // Determine date: filename YYYY-MM-DD -> front matter date -> mtime
          const nameDateMatch = ANY_DATE_IN_NAME_RE.exec(file.stem);
          const nameDate = nameDateMatch && isValidIsoDate(nameDateMatch[1]) ? nameDateMatch[1] : null;
          const fmDate = parsed
            ? parseIsoDateCandidate(parsed.frontMatter?.data?.date ?? parsed.frontMatter?.data?.created)
            : null;
          const entryDate = nameDate || fmDate || mtimeToIsoDate(file.mtimeMs);

          // Determine title & verbatim body
          const cleanedStem = file.stem.replace(/^\d{4}-\d{2}-\d{2}[\s._-]*/, '').trim();
          const title =
            (parsed && typeof parsed.frontMatter?.data?.title === 'string' && parsed.frontMatter.data.title.trim()) ||
            (parsed && parsed.headings?.find((h) => h.level === 1)?.text) ||
            cleanedStem ||
            file.stem;
          const kind =
            (parsed && typeof parsed.frontMatter?.data?.kind === 'string' && parsed.frontMatter.data.kind.trim()) ||
            'journal';

          const slug = slugify(cleanedStem || title, 'entry');

          let bodyBuf;
          let entryWords = 0;
          if (decoded.ok) {
            const bodyStart = parsed && parsed.frontMatter.hasFrontMatter
              ? parsed.frontMatter.endOffset
              : (decoded.text.startsWith('\uFEFF') ? 1 : 0);
            const verbatimBody = decoded.text.slice(bodyStart);
            entryWords = wordCount(verbatimBody);
            bodyBuf = Buffer.from(verbatimBody, 'utf8');
          } else {
            bodyBuf = buf;
          }

          const buildMemoryBuf = (memId) => {
            const fmText = [
              '---',
              `id: ${yamlScalar(memId)}`,
              `date: ${entryDate}`,
              `title: ${yamlScalar(title)}`,
              `kind: ${yamlScalar(kind)}`,
              '---',
              '',
              '',
            ].join('\n');
            return Buffer.concat([Buffer.from(fmText, 'utf8'), bodyBuf]);
          };

          if (cls.status === 'conflict') {
            const origAbs = safeResolve(archiveDir, ...cls.prev.destRelPath.split('/'));
            const siblingAbs = await pickConflictSiblingPath(origAbs, today);
            const conflictId = allocateDaybookId(entryDate, slug, existingIds);
            const outBuf = buildMemoryBuf(conflictId);
            await atomicWriteFile(siblingAbs, outBuf);
            existingFiles.add(path.basename(siblingAbs).toLowerCase());
            const keptRel = toArchiveRelPosix(archiveDir, siblingAbs);

            conflicts.push({
              path: file.relPath,
              kept: keptRel,
              reason: cls.conflictReason || 'edited-in-both',
            });
            vaultEntry.files[file.relPath] = {
              ...cls.prev,
              sourceSha256: srcHash,
              lastConflictCopy: keptRel,
              importedAt: new Date().toISOString(),
            };
            daybookEntries += 1;
            totalWords += entryWords;
            entityPrivacyEntries.push({ ref: conflictId, kind: 'memory', label: title, allowAgents });
            if (cls.prev.memoryId) {
              entityPrivacyEntries.push({ ref: cls.prev.memoryId, kind: 'memory', label: title, allowAgents });
            }
          } else if (cls.status === 'changed' && cls.prev?.destRelPath) {
            const destAbs = safeResolve(archiveDir, ...cls.prev.destRelPath.split('/'));
            const memId = cls.prev.memoryId || allocateDaybookId(entryDate, slug, existingIds);
            const outBuf = buildMemoryBuf(memId);
            await atomicWriteFile(destAbs, outBuf);
            updated += 1;
            daybookEntries += 1;
            totalWords += entryWords;
            vaultEntry.files[file.relPath] = {
              action: 'daybook',
              sourceSha256: srcHash,
              destRelPath: cls.prev.destRelPath,
              destSha256: sha256(outBuf),
              memoryId: memId,
              importedAt: new Date().toISOString(),
            };
            entityPrivacyEntries.push({ ref: memId, kind: 'memory', label: title, allowAgents });
          } else {
            const memId = allocateDaybookId(entryDate, slug, existingIds);
            const filename = allocateDaybookFilename(entryDate, slug, existingFiles);
            const destAbs = safeResolve(yourDir, filename);
            const destRel = `memory/yours/${filename}`;
            const outBuf = buildMemoryBuf(memId);
            await atomicWriteFile(destAbs, outBuf);
            copied += 1;
            daybookEntries += 1;
            totalWords += entryWords;
            vaultEntry.files[file.relPath] = {
              action: 'daybook',
              sourceSha256: srcHash,
              destRelPath: destRel,
              destSha256: sha256(outBuf),
              memoryId: memId,
              importedAt: new Date().toISOString(),
            };
            entityPrivacyEntries.push({ ref: memId, kind: 'memory', label: title, allowAgents });
          }
        } catch (err) {
          errors.push({ path: file.relPath, error: err?.message || String(err) });
        } finally {
          doneCount += 1;
          emitProgress(file.folder);
        }
      }
    }

    // ----- 3. Process `manuscript` groups -----
    for (const [ownerFolder, grp] of manuscriptGroups.entries()) {
      if (grp.chapters.length === 0) continue;

      const msTitle =
        grp.config?.title ||
        (ownerFolder ? path.posix.basename(ownerFolder) : path.basename(resolvedVault)) ||
        'Untitled Manuscript';

      let msId = vaultEntry.manuscriptsByFolder[ownerFolder] || null;
      if (!msId) {
        const baseSlug = slugify(msTitle, 'manuscript');
        msId = `ms-${baseSlug}`;
        let suffix = 2;
        while (await statIfExists(safeResolve(archiveDir, 'manuscripts', msId))) {
          msId = `ms-${baseSlug}-${suffix}`;
          suffix += 1;
        }
      }

      const msDir = safeResolve(archiveDir, 'manuscripts', msId);
      const metaPath = safeResolve(msDir, 'manuscript.json');
      const existingMeta = await readJsonIfExists(metaPath, null);

      // Read all chapters read-only to compute ordering, titles, hashes, and word counts
      const readChapters = [];
      for (const file of grp.chapters) {
        try {
          const buf = await fsp.readFile(file.absPath);
          const srcHash = sha256(buf);
          const decoded = decodeStrictUtf8(buf);
          const parsed = decoded.ok && file.isMarkdown
            ? parseMarkdown(decoded.text, { fallbackTitle: file.stem || file.name })
            : null;
          collectNotUnderstood(file, buf, decoded, parsed, notUnderstood);
          const order = extractChapterOrder(file, parsed?.frontMatter?.data);
          const chTitle = cleanChapterTitle(file.stem, parsed?.title);
          const chWords = parsed ? parsed.words : (decoded.ok ? wordCount(decoded.text) : 0);
          readChapters.push({
            file,
            buf,
            srcHash,
            title: chTitle,
            order,
            words: chWords,
            relPath: file.relPath,
            name: file.name,
            stem: file.stem,
          });
        } catch (err) {
          errors.push({ path: file.relPath, error: err?.message || String(err) });
          doneCount += 1;
          emitProgress(file.folder);
        }
      }

      if (readChapters.length === 0) continue;

      const ordered = orderManuscriptChapters(readChapters, grp.config?.chapterOrder || null);
      await ensureDir(msDir);

      const usedFilenames = new Set();
      const chapterMetaEntries = [];
      let msWords = 0;

      for (let i = 0; i < ordered.length; i++) {
        const ch = ordered[i];
        const chNum = i + 1;
        const nn = String(chNum).padStart(2, '0');
        const chId = `${msId}/${nn}`;
        let chapterWritten = false;

        try {
          const cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, ch.file, ch.srcHash, 'manuscript');

          let destFile;
          if (cls.prev?.destRelPath && cls.prev.destRelPath.startsWith(`manuscripts/${msId}/`)) {
            destFile = cls.prev.destRelPath.slice(`manuscripts/${msId}/`.length);
          } else {
            const baseSlug = slugify(ch.title, 'chapter');
            destFile = `${nn}-${baseSlug}.md`;
            let suf = 2;
            while (usedFilenames.has(destFile.toLowerCase())) {
              destFile = `${nn}-${baseSlug}-${suf}.md`;
              suf += 1;
            }
          }
          usedFilenames.add(destFile.toLowerCase());

          const destAbs = safeResolve(msDir, destFile);
          const destRel = `manuscripts/${msId}/${destFile}`;

          if (cls.status === 'same') {
            unchanged += 1;
          } else if (cls.status === 'conflict') {
            const siblingAbs = await pickConflictSiblingPath(destAbs, today);
            await atomicWriteFile(siblingAbs, ch.buf);
            const keptRel = toArchiveRelPosix(archiveDir, siblingAbs);
            conflicts.push({
              path: ch.relPath,
              kept: keptRel,
              reason: cls.conflictReason || 'edited-in-both',
            });
            vaultEntry.files[ch.relPath] = {
              ...cls.prev,
              sourceSha256: ch.srcHash,
              lastConflictCopy: keptRel,
              importedAt: new Date().toISOString(),
            };
            totalWords += ch.words;
            chapterWritten = true;
          } else {
            // Write exact chapter bytes verbatim
            await atomicWriteFile(destAbs, ch.buf);
            if (cls.status === 'changed') updated += 1;
            else copied += 1;
            totalWords += ch.words;
            chapterWritten = true;
            vaultEntry.files[ch.relPath] = {
              action: 'manuscript',
              sourceSha256: ch.srcHash,
              destRelPath: destRel,
              destSha256: ch.srcHash,
              manuscriptId: msId,
              chapterN: chNum,
              importedAt: new Date().toISOString(),
            };
          }

          // Compute live word count of the chapter file on disk for manuscript.json
          let diskWords = ch.words;
          try {
            const diskText = await fsp.readFile(destAbs, 'utf8');
            diskWords = wordCount(diskText);
          } catch {}
          msWords += diskWords;

          const prevChMeta = Array.isArray(existingMeta?.chapters)
            ? existingMeta.chapters.find((c) => c && (c.file === destFile || c.id === chId))
            : null;

          chapterMetaEntries.push({
            ...(prevChMeta || {}),
            id: chId,
            manuscriptId: msId,
            n: chNum,
            title: ch.title,
            file: destFile,
            part: prevChMeta?.part || 1,
            words: diskWords,
            status: prevChMeta?.status && prevChMeta.status !== 'unwritten' ? prevChMeta.status : 'drafted',
            lastEdited: chapterWritten ? today : (prevChMeta?.lastEdited || today),
            summary: prevChMeta?.summary || '',
            motifs: Array.isArray(prevChMeta?.motifs) ? prevChMeta.motifs : [],
          });
        } catch (err) {
          errors.push({ path: ch.relPath, error: err?.message || String(err) });
        } finally {
          doneCount += 1;
          emitProgress(ch.file.folder);
        }
      }

      const nextMeta = {
        ...(existingMeta || {}),
        id: msId,
        title: existingMeta?.title || msTitle,
        kind: existingMeta?.kind || 'novel',
        status: existingMeta?.status || 'drafting',
        started: existingMeta?.started || today,
        words: msWords,
        targetWords: existingMeta?.targetWords || 80000,
        premise: existingMeta?.premise || '',
        synopsis: Array.isArray(existingMeta?.synopsis) ? existingMeta.synopsis : [],
        parts: Array.isArray(existingMeta?.parts) ? existingMeta.parts : [],
        characters: Array.isArray(existingMeta?.characters) ? existingMeta.characters : [],
        motifs: Array.isArray(existingMeta?.motifs) ? existingMeta.motifs : [],
        chapters: chapterMetaEntries,
      };
      await atomicWriteJson(metaPath, nextMeta);

      vaultEntry.manuscriptsByFolder[ownerFolder] = msId;
      entityPrivacyEntries.push({
        ref: msId,
        kind: 'manuscript',
        label: nextMeta.title,
        allowAgents: grp.allowAgents,
      });
      manuscriptsOut.push({
        id: msId,
        title: nextMeta.title,
        folder: ownerFolder,
        chapters: chapterMetaEntries.length,
        words: msWords,
      });
    }

    // ----- 4. Process `sources` bucket -----
    if (sourcesBucket.length > 0) {
      const booksRoot = safeResolve(archiveDir, 'books');
      const reservedWorkIds = new Set();
      try {
        for (const name of await fsp.readdir(booksRoot)) {
          reservedWorkIds.add(name);
        }
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }

      const allocateSyncWorkId = (title) => {
        const baseSlug = slugify(title, 'source');
        let id = `w-${baseSlug}`;
        let suffix = 2;
        while (reservedWorkIds.has(id)) {
          id = `w-${baseSlug}-${suffix}`;
          suffix += 1;
        }
        reservedWorkIds.add(id);
        return id;
      };

      // EPUBs use importEpubBuffer which checks books/ on disk, so keep them sequential;
      // run non-EPUB source documents concurrently with pre-reserved unique work IDs.
      const epubSources = sourcesBucket.filter((x) => x.file.ext === '.epub');
      const otherSources = sourcesBucket.filter((x) => x.file.ext !== '.epub');

      const processOneSource = async ({ file, allowAgents }) => {
        try {
          const buf = await fsp.readFile(file.absPath);
          const srcHash = sha256(buf);
          const cls = await classifyFileAgainstArchive(archiveDir, vaultEntry.files, file, srcHash, 'sources');

          if (cls.status === 'same') {
            unchanged += 1;
            if (cls.prev?.workId) {
              entityPrivacyEntries.push({
                ref: cls.prev.workId,
                kind: 'work',
                label: file.stem,
                allowAgents,
              });
            }
            return;
          }

          if (cls.status === 'conflict') {
            const origAbs = safeResolve(archiveDir, ...cls.prev.destRelPath.split('/'));
            const siblingAbs = await pickConflictSiblingPath(origAbs, today);
            await atomicWriteFile(siblingAbs, buf);
            const keptRel = toArchiveRelPosix(archiveDir, siblingAbs);
            conflicts.push({
              path: file.relPath,
              kept: keptRel,
              reason: cls.conflictReason || 'edited-in-both',
            });
            vaultEntry.files[file.relPath] = {
              ...cls.prev,
              sourceSha256: srcHash,
              lastConflictCopy: keptRel,
              importedAt: new Date().toISOString(),
            };
            if (cls.prev.workId) {
              entityPrivacyEntries.push({
                ref: cls.prev.workId,
                kind: 'work',
                label: file.stem,
                allowAgents,
              });
            }
            return;
          }

          if (file.ext === '.epub') {
            const imported = await importEpubBuffer(archiveDir, buf, file.name);
            const workId = imported.work.id;
            reservedWorkIds.add(workId);
            const destRel = `books/${workId}/source.epub`;
            if (cls.status === 'changed') updated += 1;
            else copied += 1;

            const epubWords = (imported.work.pages || 0) * 275;
            totalWords += epubWords;
            vaultEntry.files[file.relPath] = {
              action: 'sources',
              sourceSha256: srcHash,
              destRelPath: destRel,
              destSha256: srcHash,
              workId,
              importedAt: new Date().toISOString(),
            };
            entityPrivacyEntries.push({
              ref: workId,
              kind: 'work',
              label: imported.work.title || file.stem,
              allowAgents,
            });
            sourcesOut.push({
              id: workId,
              title: imported.work.title || file.stem,
              path: file.relPath,
              format: 'epub',
            });
          } else {
            let title = file.stem || file.name;
            let author = 'Unknown';
            let rawBlocks = [];

            if (file.isMarkdown) {
              const decoded = decodeStrictUtf8(buf);
              if (decoded.ok) {
                const { parsed, blocks } = markdownToBookBlocks(decoded.text);
                collectNotUnderstood(file, buf, decoded, parsed, notUnderstood);
                title = parsed.title || title;
                if (typeof parsed.frontMatter?.data?.author === 'string' && parsed.frontMatter.data.author.trim()) {
                  author = parsed.frontMatter.data.author.trim();
                }
                rawBlocks = blocks;
              } else {
                collectNotUnderstood(file, buf, decoded, null, notUnderstood);
              }
            } else if (file.ext === '.txt') {
              const decoded = decodeStrictUtf8(buf);
              if (decoded.ok) {
                rawBlocks = decoded.text
                  .replace(/\r\n?/g, '\n')
                  .split(/\n{2,}/)
                  .map((p) => p.trim())
                  .filter(Boolean)
                  .map((text) => ({ kind: 'p', text }));
              } else {
                collectNotUnderstood(file, buf, decoded, null, notUnderstood);
              }
            } else if (file.ext === '.html' || file.ext === '.htm') {
              const decoded = decodeStrictUtf8(buf);
              const htmlStr = decoded.ok ? decoded.text : buf.toString('latin1');
              const parsedHtml = htmlToBookBlocks(htmlStr);
              if (parsedHtml.title) title = parsedHtml.title;
              rawBlocks = parsedHtml.blocks;
            } else if (file.ext === '.docx') {
              rawBlocks = docxBufferToBlocks(buf);
            } else if (file.ext === '.pdf' || file.ext === '.doc') {
              rawBlocks = [];
            }

            if (rawBlocks.length === 0) {
              rawBlocks = [{ kind: 'p', text: `Source file imported verbatim: ${file.name}` }];
            }

            const workId =
              cls.status === 'changed' && cls.prev?.workId
                ? cls.prev.workId
                : allocateSyncWorkId(title);
            const workSlug = workId.replace(/^w-/, '');
            const textId = `t-${workSlug}-1`;

            const blocks = rawBlocks.map((b, idx) => ({
              id: `${textId}:${idx + 1}`,
              n: idx + 1,
              kind: b.kind || 'p',
              text: b.text,
            }));
            const docWords = blocks.reduce((sum, b) => sum + wordCount(b.text), 0);
            const pages = Math.max(1, Math.round(docWords / 275));
            const { spineColor, heightMm, spineMm } = deterministicShelfStyle(workId, title, Math.max(20, pages));

            const bookDir = safeResolve(archiveDir, 'books', workId);
            const textDir = safeResolve(bookDir, 'text');
            await ensureDir(textDir);

            const sourceFileName = `source${file.ext || ''}`;
            await atomicWriteFile(safeResolve(bookDir, sourceFileName), buf);

            const textObj = {
              id: textId,
              workId,
              n: 1,
              title,
              short: title,
              label: 'Document',
              form: 'prose',
              words: docWords,
              blocks,
              footnotes: [],
            };
            await atomicWriteJson(safeResolve(textDir, '001.json'), textObj);

            const workMeta = {
              id: workId,
              title,
              short: title,
              author,
              authorSort: computeAuthorSort(author),
              year: null,
              yearLabel: '',
              language: 'English',
              originalLanguage: 'English',
              kind: 'source',
              subjects: [],
              motifs: [],
              acquired: today,
              lastOpened: null,
              status: 'unread',
              progress: 0,
              timesRead: 0,
              note: '',
              edition: (file.ext || '').replace(/^\./, '').toUpperCase() || 'SOURCE',
              pages,
              format: 'document',
              spineColor,
              heightMm,
              spineMm,
              rights: 'personal',
              quotable: true,
              sourceFilename: file.name,
              sourcePath: file.relPath,
              textIds: [textId],
            };
            await atomicWriteJson(safeResolve(bookDir, 'meta.json'), workMeta);

            if (cls.status === 'changed') updated += 1;
            else copied += 1;
            totalWords += docWords;

            vaultEntry.files[file.relPath] = {
              action: 'sources',
              sourceSha256: srcHash,
              destRelPath: `books/${workId}/${sourceFileName}`,
              destSha256: srcHash,
              workId,
              importedAt: new Date().toISOString(),
            };
            entityPrivacyEntries.push({
              ref: workId,
              kind: 'work',
              label: title,
              allowAgents,
            });
            sourcesOut.push({
              id: workId,
              title,
              path: file.relPath,
              format: (file.ext || '').replace(/^\./, '') || 'file',
            });
          }
        } catch (err) {
          errors.push({ path: file.relPath, error: err?.message || String(err) });
        } finally {
          doneCount += 1;
          emitProgress(file.folder);
        }
      };

      for (const item of epubSources) {
        await processOneSource(item);
      }
      await mapConcurrent(otherSources, COPY_CONCURRENCY, processOneSource);
    }

    // ----- 5. Apply agent privacy rules (default `false` unless explicitly opted in) -----
    // Sort notes folders shallowest-first so child allow overrides see ancestor exclusions!
    const notesPrivacyEntries = [...importedNotesFolders.entries()]
      .sort(([a], [b]) => {
        const da = a ? a.split('/').length : 0;
        const db = b ? b.split('/').length : 0;
        return da !== db ? da - db : naturalCompare(a, b);
      })
      .map(([folder, allowAgents]) => ({ folder, allowAgents }));

    if (notesPrivacyEntries.length > 0) {
      await setFoldersAgentAccess(archiveDir, notesPrivacyEntries);
    }
    if (entityPrivacyEntries.length > 0) {
      await setEntityAgentAccess(archiveDir, entityPrivacyEntries);
    }

    const privacySummary = {
      defaultAllowAgents: false,
      excludedFolders: notesPrivacyEntries.filter((e) => !e.allowAgents).map((e) => e.folder),
      allowedFolders: notesPrivacyEntries.filter((e) => e.allowAgents).map((e) => e.folder),
      excludedRefs: entityPrivacyEntries.filter((e) => !e.allowAgents).map((e) => e.ref),
    };

    // ----- 6. Single final index sync + archive change notification -----
    const syncRes = await syncNoteIndex(archiveDir);
    safeNotifyArchive(archiveDir);

    // Query resolved & unresolved links across imported `notes` files from SQLite cache
    let linksKept = 0;
    const unresolved = [];
    if (importedNotePathsForLinks.size > 0 && syncRes?.db) {
      const db = syncRes.db;
      const linkRows = db
        .prepare(
          'SELECT source_path, raw_target, status FROM links ORDER BY source_path ASC, line ASC'
        )
        .all();
      for (const r of linkRows) {
        if (!importedNotePathsForLinks.has(r.source_path)) continue;
        if (r.status === 'resolved') {
          linksKept += 1;
        } else if (
          r.status === 'unresolved' ||
          r.status === 'ambiguous' ||
          r.status === 'missing-heading' ||
          r.status === 'missing-block'
        ) {
          unresolved.push({
            path: r.source_path,
            link: r.raw_target,
            reason: r.status,
          });
        }
      }
    }

    emitProgress('', true);

    const nowIso = new Date().toISOString();
    const report = {
      id: `imp-${today}-${crypto.randomBytes(4).toString('hex')}`,
      at: nowIso,
      vaultPath: resolvedVault,
      ms: Math.round((performance.now() - t0) * 100) / 100,
      totalDiscovered,
      copied,
      updated,
      unchanged,
      excluded,
      attachments,
      notesImported,
      manuscripts: manuscriptsOut,
      daybookEntries,
      sources: sourcesOut,
      words: totalWords,
      linksKept,
      unresolved,
      notUnderstood,
      conflicts,
      skipped,
      errors,
      privacy: privacySummary,
    };

    vaultEntry.vaultPath = resolvedVault;
    vaultEntry.lastImportAt = nowIso;
    vaultEntry.folderConfigs = validatedChoices;
    manifest.reports = [report, ...manifest.reports].slice(0, MAX_SAVED_REPORTS);
    await writeManifest(archiveDir, manifest);

    return report;
  });
}
