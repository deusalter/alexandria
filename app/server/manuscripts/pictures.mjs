// The pictures of a manuscript: plain files in `manuscripts/<id>/pictures/`, named in a chapter by a line of their own
// (ui/studio/picture.js). They are only ever added: an older version of a chapter, or one Undo, may still need them.
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, ensureDir, readJsonIfExists, safeResolve, slugify } from '../fs-atomic.mjs';
import { httpError } from '../http.mjs';
import { readImageDimensions } from '../import/common.mjs';
import { FOLDER, NAME, pictureIn, wayOf } from '../../ui/studio/picture.js';
import { manuscriptDir, manuscriptMetaPath, withManuscriptLock } from './paths.mjs';

export const MAX_PICTURE_BYTES = 40 * 1024 * 1024;
const KINDS = [['.png', 'image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]], ['.jpg', 'image/jpeg', [0xff, 0xd8, 0xff]], ['.gif', 'image/gif', [0x47, 0x49, 0x46, 0x38]]];

/** What a picture is by its own bytes: { ext, mime, width, height }, or null when it is none that every export can hold. */
export function readPicture(buf) {
  const kind = KINDS.find(([, , first]) => first.every((b, i) => buf[i] === b));
  if (!kind) return null;
  const { width, height } = readImageDimensions(buf, kind[0]);
  return width && height ? { ext: kind[0], mime: kind[1], width, height } : null;
}

/**
 * A photograph without what the camera wrote about it (where it was taken, when, by which device), which would leave
 * with every export. The picture itself is not touched. One that is to be turned keeps that alone, or it would lie on its side.
 */
export function withoutCameraNotes(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return buf;
  const way = wayOf(buf), kept = [buf.subarray(0, 2)];
  if (way > 1 && way < 9) kept.push(Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0II*\0', 'latin1'), 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, way, 0, 0, 0, 0, 0, 0, 0]));
  let at = 2;
  while (at + 4 <= buf.length && buf[at] === 0xff && buf[at + 1] !== 0xda) {
    const end = at + 2 + buf.readUInt16BE(at + 2), part = buf.subarray(at, end), mark = buf[at + 1];
    if (end > buf.length || end < at + 4) return buf;
    const camera = mark === 0xe1 && part.toString('latin1', 4, 8) === 'Exif';
    if (!camera && mark !== 0xed && !(mark === 0xe1 && part.toString('latin1', 4, 8) === 'http')) kept.push(part);
    at = end;
  }
  return buf[at] === 0xff ? Buffer.concat([...kept, buf.subarray(at)]) : buf;
}

/** Keeps a picture and answers with the address a chapter names it by. The same picture twice is kept once. */
export async function addPicture(archiveDir, msId, bytes, filename = '') {
  if (!bytes?.length || !readPicture(bytes)) throw httpError(415, 'It is not a PNG, JPEG or GIF picture.');
  const data = withoutCameraNotes(bytes), { ext, width, height } = readPicture(data);
  const stem = slugify(path.basename(String(filename)).replace(/\.[^.]*$/, ''), 'picture').slice(0, 60).replace(/-+$/, '').replace(/^(con|prn|aux|nul|com\d|lpt\d)$/, 'picture') || 'picture';
  return withManuscriptLock(archiveDir, msId, async () => {
    if (!await readJsonIfExists(manuscriptMetaPath(archiveDir, msId), null)) throw httpError(404, 'Manuscript not found.');
    const dir = safeResolve(manuscriptDir(archiveDir, msId), 'pictures');
    await ensureDir(dir);
    for (let n = 1; ; n++) {
      const name = `${stem}${n > 1 ? '-' + n : ''}${ext}`, file = safeResolve(dir, name), was = await fs.readFile(file).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
      if (was && !was.equals(data)) continue;
      if (!was) await atomicWriteFile(file, data);
      return { src: FOLDER + name, name, width, height };
    }
  });
}

/** Writes the pictures a new manuscript comes with, under the names its chapters call them by (name -> bytes). */
export async function keepPictures(msDir, pictures) {
  if (!pictures.size) return;
  const dir = safeResolve(msDir, 'pictures');
  await ensureDir(dir);
  for (const [name, bytes] of pictures) await atomicWriteFile(safeResolve(dir, name), withoutCameraNotes(bytes));
}

/** One picture: { name, data, ext, mime, width, height }, or null when it is not there. */
export async function getPicture(msDir, name) {
  if (!NAME.test(name)) return null;
  try {
    const data = await fs.readFile(safeResolve(msDir, 'pictures', name)), is = readPicture(data);
    return is && { name, data, ...is };
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'EISDIR') return null;
    throw e;
  }
}

/** How large each picture is, so that a page can leave room for them: [{ name, width, height }]. */
export async function listPictures(msDir) {
  const names = (await fs.readdir(safeResolve(msDir, 'pictures')).catch((e) => { if (e.code === 'ENOENT') return []; throw e; })).filter((n) => NAME.test(n));
  const all = await Promise.all(names.map(async (name) => {
    let file;
    try {
      file = await fs.open(safeResolve(msDir, 'pictures', name));
      const { bytesRead, buffer } = await file.read(Buffer.alloc(65536), 0, 65536, 0), is = readPicture(buffer.subarray(0, bytesRead)) || await getPicture(msDir, name); // the size nearly always stands near the beginning
      return is && { name, width: is.width, height: is.height };
    } catch { return null; } finally { await file?.close(); }
  }));
  return all.filter(Boolean);
}

/** The pictures these texts name, by the address they are named by. */
export async function picturesOf(msDir, texts) {
  const found = new Map();
  for (const text of texts) for (const line of String(text || '').split(/\r?\n/)) {
    const p = pictureIn(line.replace(/^(?:\s*>)+\s?/, ''));
    if (p && !found.has(p.src)) found.set(p.src, await getPicture(msDir, p.name));
  }
  for (const [src, picture] of found) if (!picture) found.delete(src);
  return found;
}

/** As large as it can stand in a space, never larger than it is (at 96 to the inch). All in inches. */
export function sizeIn(picture, wide, high) {
  const w = picture.width / 96, h = picture.height / 96, k = Math.min(1, wide / w, high / h);
  return { w: w * k, h: h * k };
}
