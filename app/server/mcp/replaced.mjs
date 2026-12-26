/* An agent's helper runs from the installed app and can stay for days. When an update puts another program where it
   started from, it must not go on with the old one. Only the packaged app has such a file; from the source nothing is watched. */
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';

// Electron shows an .asar file as a folder; its own original-fs shows the file.
function statFile(file) {
  if (!process.versions.electron) return statSync(file);
  return createRequire(import.meta.url)('original-fs').statSync(file);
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
