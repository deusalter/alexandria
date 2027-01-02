/* An agent's helper runs from the installed app and can stay for days. When an update puts another program where it
   started from, it must not go on with the old one. Only the packaged app has such a file; from the source nothing is watched. */
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const UPDATING_MARKER = '.alexandria-updating';
const UPDATING_MAX_AGE_MS = 15 * 60 * 1000;

function origFs() {
  if (!process.versions.electron) return { statSync, readFileSync };
  return createRequire(import.meta.url)('original-fs');
}

// Electron shows an .asar file as a folder; its own original-fs shows the file.
function statFile(file) {
  return origFs().statSync(file);
}

function defaultProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

/** The app's install folder when running out of `<installDir>/resources/app.asar/...`, or null from source. */
export function packagedInstallDir(entry) {
  const program = /^(.*?\.asar)[\\/]/i.exec(entry)?.[1];
  if (!program) return null;
  return path.dirname(path.dirname(program));
}

/** Whether a Windows installer is currently updating this install folder. */
export function isUpdatingProgram(entry, {
  read = (file) => origFs().readFileSync(file, 'utf8'),
  stat = statFile,
  isAlive = defaultProcessAlive,
  now = () => Date.now(),
} = {}) {
  const installDir = packagedInstallDir(entry);
  if (!installDir) return false;
  const marker = path.join(installDir, UPDATING_MARKER);
  let text;
  try {
    text = String(read(marker) || '').trim();
  } catch {
    return false;
  }
  try {
    const s = stat(marker);
    if (!s || !Number.isFinite(s.mtimeMs) || Math.abs(now() - s.mtimeMs) >= UPDATING_MAX_AGE_MS) {
      return false;
    }
  } catch {
    return false;
  }
  const pid = Number.parseInt(text, 10);
  if (Number.isInteger(pid) && pid > 0) return Boolean(isAlive(pid));
  return true;
}

/** entry: the script that runs. Gives a question to ask later: has the program been put anew since now? */
export function replacedProgram(entry, stat = statFile) {
  const program = /^(.*?\.asar)[\\/]/i.exec(entry)?.[1];
  const stamp = () => {
    try { const s = stat(program); return `${s.ino}:${s.size}:${s.mtimeMs}`; } catch { return null; } // half way through an update there may be none
  };
  const was = program ? stamp() : null;
  return () => {
    const now = was && stamp();
    return Boolean(now) && now !== was;
  };
}
