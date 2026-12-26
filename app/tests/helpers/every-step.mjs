// Stops the app for good, as a crash or a pulled plug does, just before each single thing that one action does to the disk.
//   await everyStep({ seed, call: { module: 'server/notes/store.mjs', fn: 'trashPath', args: ['Quay.md'] }, look })
// `call` is done in a process of its own on a copy of `seed`, once for every step. `look(dir, step)` then says what is there.
import { spawn } from 'node:child_process';
import nodeFs from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const OWN = fileURLToPath(import.meta.url), APP = path.resolve(path.dirname(OWN), '..', '..');
const AT_ONCE = 4;

async function act(dir, last, { module, fn, args }) {
  const work = (await import(pathToFileURL(path.join(APP, module))))[fn];
  let steps = 0;
  const before = (file) => {
    const rel = path.relative(dir, String(file));
    if (rel.startsWith('..') || /^(?:\.alexandria.[^.]+\.db|history\b(?![\\/]renamed\b))/.test(rel)) return;
    if (++steps === last) process.kill(process.pid, 'SIGKILL');
  };
  for (const name of ['rename', 'unlink', 'rm', 'rmdir', 'link', 'copyFile', 'writeFile', 'open']) {
    const real = fs[name];
    fs[name] = async (a, b, ...rest) => {
      if (name !== 'open' || (typeof b === 'string' && /[wax+]/.test(b))) before(a);
      return real(a, b, ...rest);
    };
  }
  const { renameSync } = nodeFs; // what takes its place at once, right after a last look
  nodeFs.renameSync = (a, b) => { before(a); return renameSync(a, b); };
  syncBuiltinESMExports();
  await work(dir, ...args);
  process.exit(0);
}

const stopped = (dir, step, call) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['--no-warnings', OWN, dir, String(step), JSON.stringify(call)], { stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  child.stderr.on('data', (d) => { said += d; });
  child.once('error', reject);
  // Windows knows no signals: one that was stopped ends with 1 there, and says nothing.
  const ended = (code, signal) => signal === 'SIGKILL' || (process.platform === 'win32' && code === 1 && !said);
  child.once('close', (code, signal) => (ended(code, signal) ? resolve(true) : code === 0 ? resolve(false) : reject(new Error(said))));
});

/** Gives how many steps there were. */
export async function everyStep({ seed, call, look }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-every-step-'));
  try {
    for (let from = 1; ; from += AT_ONCE) {
      const went = await Promise.all(Array.from({ length: AT_ONCE }, async (_, i) => {
        const step = from + i, dir = path.join(root, String(step));
        await fs.cp(seed, dir, { recursive: true });
        const was = await stopped(dir, step, call);
        try {
          await look(dir, step);
        } catch (err) {
          err.message = `stopped before step ${step}: ${err.message}`;
          throw err;
        }
        return was;
      }));
      if (went.includes(false)) return from + went.indexOf(false) - 1;
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[1] === OWN) await act(process.argv[2], Number(process.argv[3]), JSON.parse(process.argv[4]));
