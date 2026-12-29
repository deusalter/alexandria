/* On a Mac an app opened from the Finder or the Dock is given only the system's own folders to find programs in, not the
   ones your Terminal knows. Codex or Antigravity, installed with Homebrew or npm, would not be found, and neither would
   the node they run on. So your login shell is asked once for its PATH. When it does not answer in time, the usual
   folders are looked through instead. Nothing is written anywhere. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SYSTEM = new Set(['/usr/bin', '/bin', '/usr/sbin', '/sbin']);
const MARK = '__alexandria_path__';
const { posix } = path;

/** Only what launchd gives: started from a Terminal, or in a test, the PATH is already the right one. */
export const isBarePath = (value) => String(value || '').split(':').filter(Boolean).every((dir) => SYSTEM.has(dir));

/** Where Homebrew, npm and the agents' own installers put programs on a Mac. */
export const usualFolders = (home) => [
  posix.join(home, '.local/bin'), '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin',
  posix.join(home, '.npm-global/bin'), posix.join(home, '.bun/bin'), posix.join(home, '.volta/bin'), posix.join(home, '.cargo/bin'), posix.join(home, 'bin'),
];

/** What the shell printed between the two marks; a greeting of its own may stand around it. Cut off halfway, it counts for nothing. */
export function pathFrom(printed) {
  const parts = String(printed || '').split(MARK);
  return parts.length > 2 ? parts[1].trim().split(':').filter((dir) => dir.startsWith('/')) : [];
}

function askShell(shell, env, timeoutMs) {
  return new Promise((resolve) => {
    let printed = '', child;
    const done = () => { clearTimeout(timer); resolve(printed); };
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child?.kill('SIGKILL'); } catch {} } done(); }, timeoutMs);
    try {
      // printenv and not "$PATH": every shell can start a program, and each writes a variable in its own way.
      child = spawn(shell, ['-ilc', `printf ${MARK}; /usr/bin/printenv PATH; printf ${MARK}`], { env: { ...env, DISABLE_AUTO_UPDATE: 'true' }, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    } catch { return done(); }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (part) => { if (printed.length < 65_536) printed += part; });
    child.on('error', done);
    child.on('close', done);
  });
}

/** The PATH to look for programs in: the shell's own order first, then what was there, then the usual folders that exist. */
export async function widerPath({ env = process.env, home = os.homedir(), timeoutMs = 5000, ask = askShell, exists = existsSync } = {}) {
  const shell = String(env.SHELL || '').startsWith('/') ? env.SHELL : '/bin/zsh';
  const own = pathFrom(await ask(shell, env, timeoutMs).catch(() => ''));
  return [...new Set([...own, ...String(env.PATH || '').split(':').filter(Boolean), ...usualFolders(home).filter((dir) => exists(dir))])].join(':');
}

let asked = null;
/** Before a program is looked for. Asks once; everything started afterwards gets the wider PATH too. */
export function findLikeTerminal({ platform = process.platform, env = process.env, ...rest } = {}) {
  if (platform !== 'darwin' || !isBarePath(env.PATH)) return asked ?? Promise.resolve();
  return (asked ??= widerPath({ env, ...rest }).then((wider) => { env.PATH = wider; }));
}
