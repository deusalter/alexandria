import fs from 'node:fs/promises';
import path from 'node:path';
import { processIsGone } from '../check/files.mjs';
import { safeResolve, ensureDir } from '../fs-atomic.mjs';

const STALE_LOCK_MS = 30_000;
const NAMELESS_LOCK_MS = 2_000; // the name of its process is written into it at once
const LOCK_TIMEOUT_MS = 15_000;

const inProcessQueues = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Whether the process that made this lock is gone. */
async function isLeft(lockPath) {
  const [stat, said] = await Promise.all([fs.stat(lockPath), fs.readFile(lockPath, 'utf8')]);
  const age = Date.now() - stat.mtimeMs;
  return age > STALE_LOCK_MS || (said ? processIsGone(Number.parseInt(said, 10)) : age > NAMELESS_LOCK_MS);
}

/** One at a time, and looked at once more: another may have taken it away already, and have made its own. */
async function takeAway(lockPath) {
  const turn = `${lockPath}.left`;
  try {
    await (await fs.open(turn, 'wx')).close();
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    const since = Date.now() - (await fs.stat(turn).then((s) => s.mtimeMs, () => Date.now()));
    if (since > NAMELESS_LOCK_MS) await fs.unlink(turn).catch(() => {}); // whoever took this turn stopped in it
    await sleep(10);
    return;
  }
  try {
    if (await isLeft(lockPath)) await fs.unlink(lockPath);
  } finally {
    await fs.unlink(turn).catch(() => {});
  }
}

async function acquireFileLock(lockPath, timeoutMs = LOCK_TIMEOUT_MS) {
  await ensureDir(path.dirname(lockPath));
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;

  while (true) {
    try {
      const handle = await fs.open(lockPath, 'wx');
      try {
        await handle.writeFile(`${process.pid}\n${Date.now()}\n`, 'utf8');
      } finally {
        await handle.close();
      }
      return async () => {
        try {
          await fs.unlink(lockPath);
        } catch (err) {
          if (!err || err.code !== 'ENOENT') {
            // Best-effort cleanup; ignore transient unlock errors on exit.
          }
        }
      };
    } catch (err) {
      if (!err || (err.code !== 'EEXIST' && err.code !== 'EPERM' && err.code !== 'EACCES')) {
        throw err;
      }

      // Check for a stale lock left behind by a crashed process.
      try {
        if (await isLeft(lockPath)) {
          await takeAway(lockPath);
          continue;
        }
      } catch (gone) {
        // Lock disappeared between open and stat; retry immediately.
        if (gone?.code === 'ENOENT') continue;
      }

      if (Date.now() >= deadline) {
        const timeoutErr = new Error(`Timed out waiting for archive lock "${path.basename(lockPath)}".`);
        timeoutErr.statusCode = 503;
        throw timeoutErr;
      }

      attempt += 1;
      const delay = Math.min(60, 4 + attempt * 3) + Math.floor(Math.random() * 8);
      await sleep(delay);
    }
  }
}

/**
 * Serialize archive mutations both within this Node process and across processes
 * (e.g., HTTP server + stdio MCP server sharing one archive folder).
 */
export function withArchiveLock(archiveDir, lockName, fn) {
  const key = `${path.resolve(archiveDir)}::${lockName}`;
  const prev = inProcessQueues.get(key) || Promise.resolve();

  const run = async () => {
    const lockPath = safeResolve(archiveDir, '.alexandria', 'locks', `${lockName}.lock`);
    const release = await acquireFileLock(lockPath);
    try {
      return await fn();
    } finally {
      await release();
    }
  };

  const next = prev.then(run, run);
  inProcessQueues.set(key, next.catch(() => {}));
  return next;
}
