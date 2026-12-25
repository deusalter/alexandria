import { wrote } from '../writers.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  atomicWriteFile,
  ensureDir,
  safeResolve,
  slugify,
} from '../fs-atomic.mjs';
import { compileCslStyle } from './csl-engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILTIN_STYLES_DIR = path.join(HERE, 'styles');

export const BUILTIN_STYLE_IDS = [
  'chicago-note-bibliography',
  'chicago-author-date',
  'mla',
  'apa',
];

const BUILTIN_STYLE_SET = new Set(BUILTIN_STYLE_IDS);
const BUILTIN_XML_CACHE = new Map();
const CUSTOM_XML_CACHE = new Map();
const MAX_CUSTOM_XML_CACHE = 64;

async function readBuiltinStyleXml(id) {
  if (BUILTIN_XML_CACHE.has(id)) return BUILTIN_XML_CACHE.get(id);
  const xml = await fs.readFile(path.join(BUILTIN_STYLES_DIR, `${id}.csl`), 'utf8');
  BUILTIN_XML_CACHE.set(id, xml);
  return xml;
}

async function readCustomStyleXmlCached(customPath) {
  const st = await fs.stat(customPath);
  const cached = CUSTOM_XML_CACHE.get(customPath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached.xml;
  }
  const xml = await fs.readFile(customPath, 'utf8');
  if (CUSTOM_XML_CACHE.size >= MAX_CUSTOM_XML_CACHE) {
    CUSTOM_XML_CACHE.delete(CUSTOM_XML_CACHE.keys().next().value);
  }
  CUSTOM_XML_CACHE.set(customPath, { mtimeMs: st.mtimeMs, size: st.size, xml });
  return xml;
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function isSafeStyleId(id) {
  return (
    typeof id === 'string' &&
    id.length >= 1 &&
    id.length <= 128 &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) &&
    !id.includes('..')
  );
}

async function safeReadDir(dirPath) {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

export function customStylesDir(archiveDir) {
  return safeResolve(archiveDir, 'scholar', 'styles');
}

/**
 * List all available CSL styles: the four built-ins plus any custom .csl files in <archive>/scholar/styles/.
 */
export async function listStyles(archiveDir = null) {
  const styles = [];
  const seen = new Set();

  for (const id of BUILTIN_STYLE_IDS) {
    const xml = await readBuiltinStyleXml(id);
    const compiled = compileCslStyle(xml, id);
    seen.add(id);
    styles.push({
      id,
      title: compiled.title,
      class: compiled.styleClass,
      isNoteStyle: compiled.isNoteStyle,
      builtin: true,
    });
  }

  if (archiveDir) {
    const dir = customStylesDir(archiveDir);
    const entries = (await safeReadDir(dir))
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.csl'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));

    for (const fileName of entries) {
      const id = path.basename(fileName, '.csl');
      if (!isSafeStyleId(id) || seen.has(id)) continue;
      try {
        const xml = await readCustomStyleXmlCached(safeResolve(dir, fileName));
        const compiled = compileCslStyle(xml, id);
        seen.add(id);
        styles.push({
          id,
          title: compiled.title,
          class: compiled.styleClass,
          isNoteStyle: compiled.isNoteStyle,
          builtin: false,
          file: `scholar/styles/${fileName}`,
        });
      } catch {
        // Ignore broken custom style files when listing so valid styles remain accessible.
      }
    }
  }

  return styles;
}

/**
 * Load the CSL XML for a built-in or user-added style ID.
 */
export async function getStyleXml(archiveDir, styleId = 'chicago-note-bibliography') {
  const id = String(styleId || 'chicago-note-bibliography').trim();
  if (!isSafeStyleId(id)) {
    throw httpError(400, `Invalid style id: ${styleId}`);
  }

  if (BUILTIN_STYLE_SET.has(id)) {
    const xml = await readBuiltinStyleXml(id);
    return { id, xml, builtin: true };
  }

  if (archiveDir) {
    const customPath = safeResolve(customStylesDir(archiveDir), `${id}.csl`);
    try {
      const xml = await readCustomStyleXmlCached(customPath);
      return { id, xml, builtin: false };
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }

  throw httpError(404, `Citation style "${id}" not found.`);
}

/**
 * Validate and save a user-supplied CSL 1.0 XML style file into <archive>/scholar/styles/<id>.csl.
 */
export async function saveCustomStyle(archiveDir, { id = null, xml, filename = '', overwrite = false } = {}) {
  if (typeof xml !== 'string' || !xml.trim()) {
    throw httpError(400, 'CSL style XML is required.');
  }
  if (xml.length > 2 * 1024 * 1024) {
    throw httpError(413, 'CSL style file exceeds the 2 MB limit.');
  }

  const derivedId =
    id && String(id).trim()
      ? slugify(String(id).trim(), 'custom-style')
      : (filename ? slugify(path.basename(filename, path.extname(filename)), 'custom-style') : '');

  const compiled = compileCslStyle(xml, derivedId || 'custom-style');
  const finalId = derivedId || slugify(compiled.title || compiled.id, 'custom-style');

  if (BUILTIN_STYLE_SET.has(finalId)) {
    throw httpError(400, `Cannot overwrite built-in style "${finalId}". Choose a different style id.`);
  }
  if (!isSafeStyleId(finalId)) {
    throw httpError(400, 'Invalid style id.');
  }

  const dir = customStylesDir(archiveDir);
  await ensureDir(dir);
  const destPath = safeResolve(dir, `${finalId}.csl`);
  let exists = false;
  try {
    await fs.access(destPath);
    exists = true;
  } catch {
    exists = false;
  }
  if (exists) {
    if (!overwrite) {
      throw httpError(409, `Custom style "${finalId}" already exists.`);
    }
    await trashStyleFile(archiveDir, destPath, finalId);
  }

  await atomicWriteFile(destPath, xml, 'utf8');

  return {
    id: finalId,
    title: compiled.title,
    class: compiled.styleClass,
    isNoteStyle: compiled.isNoteStyle,
    builtin: false,
    file: `scholar/styles/${finalId}.csl`,
  };
}

async function trashStyleFile(archiveDir, filePath, styleId) {
  const trashDir = safeResolve(archiveDir, 'trash', 'scholar', 'styles');
  await ensureDir(trashDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = crypto.randomBytes(3).toString('hex');
  const dest = safeResolve(trashDir, `${stamp}-${suffix}-${styleId}.csl`);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      wrote(filePath);
      await fs.rename(filePath, dest);
      return path.relative(path.resolve(archiveDir), dest).replaceAll('\\', '/');
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY') && attempt < 5) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  return null;
}

/**
 * Move a custom CSL style file into <archive>/trash/scholar/styles/ (never permanently deletes).
 */
export async function deleteCustomStyle(archiveDir, styleId) {
  if (!isSafeStyleId(styleId)) {
    throw httpError(400, 'Invalid style id.');
  }
  if (BUILTIN_STYLE_SET.has(styleId)) {
    throw httpError(400, `Built-in style "${styleId}" cannot be deleted.`);
  }

  const filePath = safeResolve(customStylesDir(archiveDir), `${styleId}.csl`);
  try {
    await fs.access(filePath);
  } catch {
    throw httpError(404, `Custom style "${styleId}" not found.`);
  }

  const trashedTo = await trashStyleFile(archiveDir, filePath, styleId);
  return {
    ok: true,
    id: styleId,
    trashedTo,
  };
}
