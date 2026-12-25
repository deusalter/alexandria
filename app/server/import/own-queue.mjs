// What a kept import queue may name. A held upload lies in the queue's own folder, and a file is read from inside the
// archive; from elsewhere only when this computer wrote that down for this very folder, which `sealFor` tells.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const within = (root, p) => {
  const rel = path.relative(root, p);
  return Boolean(rel) && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
};

/** Where the files of an item lie: every path in it that is opened as it stands. */
const placesIn = (rec) => [rec.sourcePath, rec.sourceDir, rec.sourceRoot, rec.otherFormats?.first?.filePath, rec.calibreMeta?.coverPath].filter((p) => typeof p === 'string' && p);

/** (item) => its seal, or null where a folder cannot be told from another one: then nothing outside is taken up again. */
export async function sealFor(archiveDir) {
  const stat = await fs.stat(archiveDir, { bigint: true }).catch(() => null);
  if (!stat?.birthtimeNs || !stat.ino) return () => null;
  const key = crypto.createHash('sha256').update([stat.ino, stat.birthtimeNs, os.homedir()].join('\0')).digest();
  return (rec) => crypto.createHmac('sha256', key).update(JSON.stringify([rec.id, placesIn(rec), rec.otherFormats?.relPath ?? null])).digest('hex');
}

/** Whether every place of an item is inside the archive, also behind a link on the disk. */
export async function isWithin(archiveDir, rec) {
  const root = await fs.realpath(archiveDir).catch(() => archiveDir);
  for (const p of placesIn(rec)) {
    if (p !== archiveDir && !within(archiveDir, p)) return false;
    const real = await fs.realpath(p).catch((err) => (err?.code === 'ENOENT' ? null : ''));
    if (real === '' || (real && real !== root && !within(root, real))) return false;
  }
  return true;
}

/** Whether a folder is where its name says, below `root`: no link on the way leads elsewhere. `root` may be one, when a person
    keeps it on another disk. A folder that is not there yet is. */
export async function standsIn(root, dir) {
  try {
    return (await fs.realpath(dir)) === path.join(await fs.realpath(root), path.relative(root, dir));
  } catch (err) {
    return err?.code === 'ENOENT' && !(await fs.lstat(dir).catch(() => null));
  }
}

/** The held upload of an item, when it lies in the queue's folder and is a file of its own; else null. */
export async function heldIn(stagingDir, file) {
  if (!file || path.dirname(file) !== stagingDir || !(await standsIn(path.dirname(stagingDir), stagingDir))) return null;
  const stat = await fs.lstat(file).catch(() => null);
  return !stat || stat.isFile() ? file : null;
}
