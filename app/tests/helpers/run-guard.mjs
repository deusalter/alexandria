// Shared-computer guards for app/tests/run.mjs: caps concurrent suites and browser suites
// across worktrees via PID files in os.tmpdir(), and waits while RAM, Windows committed
// memory, or CPU is saturated.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_MIN_FREE_BYTES = 8 * 1024 ** 3;
export const DEFAULT_MAX_COMMIT_RATIO = 0.85;
export const DEFAULT_BROWSER_PLACES = 4;
export const DEFAULT_CPU_FULL_THRESHOLD = 0.95;
export const DEFAULT_CPU_FULL_MS = 10_000;
export const DEFAULT_MAX_WAIT_MS = 180_000;

export function readWindowsCommittedMemory() {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    const cmd = '$m = Get-CimInstance Win32_PerfRawData_PerfOS_Memory | Select-Object -First 1; if ($m) { "$($m.CommittedBytes) $($m.CommitLimit)" }';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) { resolve(null); return; }
        const parts = stdout.trim().split(/\s+/);
        const committed = Number(parts[0]);
        const limit = Number(parts[1]);
        if (!Number.isFinite(committed) || !Number.isFinite(limit) || committed < 0 || limit <= 0) {
          resolve(null);
          return;
        }
        resolve({ committed, limit, ratio: committed / limit });
      },
    );
  });
}

export function isBrowserSuite(file) {
  return (
    file.startsWith('ui-') ||
    file === 'harness.mjs' ||
    file === 'export-pdf-resilience.mjs' ||
    file === 'security.mjs'
  );
}

function defaultIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e && e.code !== 'ESRCH';
  }
}

export function createSlotQueue({
  dir,
  limit,
  staleMs = 360_000,
  pid = process.pid,
  label = 'suites',
  pollMs = 300,
  jitterMs = 400,
  now = Date.now,
  isAlive = defaultIsAlive,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
}) {
  const held = new Set();
  let told = false;
  const maxSlots = Math.max(1, Number(limit) || 1);

  function isFree(file) {
    try {
      const age = now() - fs.statSync(file).mtimeMs;
      const owner = Number(fs.readFileSync(file, 'utf8').trim());
      if (age > staleMs) return true;
      if (!owner) return age > 5000;
      return !isAlive(owner);
    } catch (e) {
      return e && e.code === 'ENOENT';
    }
  }

  function release(file) {
    if (!file) return;
    held.delete(file);
    try {
      if (fs.readFileSync(file, 'utf8').trim() === String(pid)) fs.rmSync(file, { force: true });
    } catch {
      /* already gone */
    }
  }

  function releaseAll() {
    for (const file of [...held]) release(file);
  }

  async function acquire() {
    fs.mkdirSync(dir, { recursive: true });
    for (;;) {
      for (let i = 0; i < maxSlots; i++) {
        const file = path.join(dir, String(i));
        try {
          if (fs.existsSync(file) && isFree(file)) fs.rmSync(file, { force: true });
          fs.writeFileSync(file, String(pid), { flag: 'wx' });
        } catch {
          continue;
        }
        held.add(file);
        return file;
      }
      if (!told) {
        told = true;
        log(`waiting: ${maxSlots} ${label} are running on this computer`);
      }
      await sleep(pollMs + (jitterMs > 0 ? Math.random() * jitterMs : 0));
    }
  }

  return { acquire, release, releaseAll, held };
}

function cpuTotals(list) {
  let total = 0;
  let idle = 0;
  for (const c of list || []) {
    const t = c.times || {};
    const sum = (t.user || 0) + (t.nice || 0) + (t.sys || 0) + (t.idle || 0) + (t.irq || 0);
    total += sum;
    idle += t.idle || 0;
  }
  return { total, idle };
}

function formatGb(bytes) {
  return (bytes / 1024 ** 3).toFixed(1);
}

export function createResourceGuard({
  minFreeBytes = Math.min(DEFAULT_MIN_FREE_BYTES, Math.floor(os.totalmem() * 0.5)),
  maxCommitRatio = DEFAULT_MAX_COMMIT_RATIO,
  commitPollMs = 2000,
  cpuFullThreshold = DEFAULT_CPU_FULL_THRESHOLD,
  cpuFullMs = DEFAULT_CPU_FULL_MS,
  maxWaitMs = DEFAULT_MAX_WAIT_MS,
  pollMs = 1000,
  freemem = os.freemem,
  readCommit = process.platform === 'win32' ? readWindowsCommittedMemory : null,
  cpus = os.cpus,
  now = Date.now,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
} = {}) {
  let prevCpu = cpuTotals(cpus());
  let prevAt = now();
  let fullSince = null;
  let timer = null;
  let announced = false;
  let lastCommit = null;
  let lastCommitAt = -Infinity;
  let inFlightCommit = null;

  async function getCommit(t) {
    if (!readCommit || !(maxCommitRatio > 0 && maxCommitRatio <= 1)) return null;
    if (lastCommitAt > -Infinity && t - lastCommitAt < commitPollMs) return lastCommit;
    if (!inFlightCommit) {
      inFlightCommit = Promise.resolve()
        .then(() => readCommit())
        .catch(() => null)
        .then((val) => {
          lastCommit = val;
          lastCommitAt = now();
          inFlightCommit = null;
          return val;
        });
    }
    return inFlightCommit;
  }

  function sampleCpu(t = now()) {
    if (t - prevAt < pollMs * 0.5) return 0;
    const cur = cpuTotals(cpus());
    const dTotal = cur.total - prevCpu.total;
    const dIdle = cur.idle - prevCpu.idle;
    const intervalStart = prevAt;
    prevCpu = cur;
    prevAt = t;
    if (dTotal <= 0) return 0;
    const busy = (dTotal - dIdle) / dTotal;
    if (busy >= cpuFullThreshold) {
      if (fullSince === null) fullSince = intervalStart;
    } else {
      fullSince = null;
    }
    return busy;
  }

  function startSampling() {
    if (timer) return;
    timer = setInterval(() => sampleCpu(now()), pollMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function stopSampling() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  async function waitForResources() {
    const started = now();
    let waited = false;
    for (;;) {
      const t = now();
      const free = freemem();
      const lowMem = minFreeBytes > 0 && free < minFreeBytes;
      const commit = await getCommit(t);
      const highCommit = Boolean(commit && commit.limit > 0 && commit.ratio > maxCommitRatio);
      const cpuFull = fullSince !== null && t - fullSince >= cpuFullMs;
      if (!lowMem && !highCommit && !cpuFull) {
        announced = false;
        return { waited, timedOut: false };
      }
      const elapsed = waited ? now() - started : t - started;
      if (elapsed >= maxWaitMs) return { waited: true, timedOut: true };
      waited = true;
      if (!announced) {
        announced = true;
        const why = [];
        if (lowMem) why.push(`${formatGb(free)} GB free (< ${formatGb(minFreeBytes)} GB)`);
        if (highCommit) {
          why.push(
            `${formatGb(commit.committed)}/${formatGb(commit.limit)} GB committed (${Math.round(commit.ratio * 100)}% > ${Math.round(maxCommitRatio * 100)}%)`,
          );
        }
        if (cpuFull) why.push(`processor full for ${Math.round(cpuFullMs / 1000)}s`);
        const cap = maxWaitMs >= 60_000 ? `${Math.round(maxWaitMs / 60_000)}m` : `${Math.round(maxWaitMs / 1000)}s`;
        log(`waiting: ${why.join(' and ')}, up to ${cap}`);
      }
      await sleep(Math.min(pollMs, Math.max(1, maxWaitMs - elapsed)));
      sampleCpu(now());
    }
  }

  return { sampleCpu, startSampling, stopSampling, waitForResources };
}
