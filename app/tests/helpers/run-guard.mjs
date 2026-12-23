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

const KNOWN_BROWSER_SUITES = new Set([
  'data-cold-index.mjs',
  'export-csl.mjs',
  'export-pdf-resilience.mjs',
  'export-pdf.mjs',
  'export-routes.mjs',
  'graph-real.mjs',
  'harness.mjs',
  'notes-overwrite.mjs',
  'reader-set.mjs',
  'security.mjs',
  'speed-budget.mjs',
  'studio-draft.mjs',
  'studio-editor.mjs',
  'studio-footnotes.mjs',
  'studio-copy.mjs',
  'studio-paste.mjs',
]);

const BROWSER_SOURCE_RE =
  /\b(?:launchBrowser|openBare|openStudio|openReader|runGraphHosted|runGraphRest|playwright-core|_electron|exportPdf|renderPdf)\b|from\s+['"][^'"]*(?:playwright|export\/pdf)|['"]playwright['"]|format:\s*['"]pdf['"]/;

export function readWindowsCommittedMemory() {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    const cmd = '$m = Get-CimInstance Win32_PerfRawData_PerfOS_Memory | Select-Object -First 1; if ($m) { "$($m.CommittedBytes) $($m.CommitLimit)" }';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ error: err ? err.message : 'empty output' });
          return;
        }
        const parts = stdout.trim().split(/\s+/);
        const committed = Number(parts[0]);
        const limit = Number(parts[1]);
        if (!Number.isFinite(committed) || !Number.isFinite(limit) || committed < 0 || limit <= 0) {
          resolve({ error: 'unexpected output' });
          return;
        }
        resolve({ committed, limit, ratio: committed / limit });
      },
    );
  });
}

export function isBrowserSuite(file, dir = '') {
  if (file.startsWith('ui-') || file.startsWith('desktop-') || KNOWN_BROWSER_SUITES.has(file)) return true;
  if (!dir) return false;
  try {
    return BROWSER_SOURCE_RE.test(fs.readFileSync(path.join(dir, file), 'utf8'));
  } catch {
    return false;
  }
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
  heartbeatMs = Math.max(1000, Math.min(30_000, Math.floor(staleMs / 4))),
  pid = process.pid,
  label = 'suites',
  pollMs = 300,
  jitterMs = 400,
  now = Date.now,
  isAlive = defaultIsAlive,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
}) {
  const held = new Map(); // file -> ownerTag
  let told = false;
  let seq = 0;
  let beat = null;
  const maxSlots = Math.max(1, Number(limit) || 1);

  function parseOwnerPid(raw) {
    return Number(String(raw || '').trim().split(':')[0]);
  }

  function isFree(file) {
    try {
      const age = now() - fs.statSync(file).mtimeMs;
      const owner = parseOwnerPid(fs.readFileSync(file, 'utf8'));
      if (!owner) return age > 5000;
      if (!isAlive(owner)) return true;
      return age > staleMs;
    } catch (e) {
      return e && e.code === 'ENOENT';
    }
  }

  function refreshHeld() {
    const t = new Date(now());
    for (const file of held.keys()) {
      try { fs.utimesSync(file, t, t); } catch {}
    }
  }

  function ensureHeartbeat() {
    if (beat || heartbeatMs <= 0) return;
    beat = setInterval(refreshHeld, heartbeatMs);
    if (typeof beat.unref === 'function') beat.unref();
  }

  function stopHeartbeat() {
    if (beat && held.size === 0) {
      clearInterval(beat);
      beat = null;
    }
  }

  function clearIfFree(file) {
    const claim = `${file}.claim`;
    try {
      if (fs.existsSync(claim) && now() - fs.statSync(claim).mtimeMs > 5000) fs.rmSync(claim, { force: true });
    } catch {}
    try {
      fs.writeFileSync(claim, String(pid), { flag: 'wx' });
    } catch {
      return false;
    }
    try {
      if (!isFree(file)) return false;
      fs.rmSync(file, { force: true });
      return true;
    } catch {
      return false;
    } finally {
      try { fs.rmSync(claim, { force: true }); } catch {}
    }
  }

  function release(file) {
    if (!file) return;
    const tag = held.get(file);
    held.delete(file);
    stopHeartbeat();
    if (!tag) return;
    try {
      if (fs.readFileSync(file, 'utf8').trim() === tag) fs.rmSync(file, { force: true });
    } catch {
      /* already gone */
    }
  }

  function releaseAll() {
    for (const file of [...held.keys()]) release(file);
  }

  async function acquire() {
    fs.mkdirSync(dir, { recursive: true });
    for (;;) {
      for (let i = 0; i < maxSlots; i++) {
        const file = path.join(dir, String(i));
        const tag = `${pid}:${++seq}:${Math.random().toString(36).slice(2, 8)}`;
        try {
          if (fs.existsSync(file) && isFree(file)) clearIfFree(file);
          fs.writeFileSync(file, tag, { flag: 'wx' });
        } catch {
          continue;
        }
        held.set(file, tag);
        ensureHeartbeat();
        return file;
      }
      if (!told) {
        told = true;
        log(`waiting: ${maxSlots} ${label} are running on this computer`);
      }
      await sleep(pollMs + (jitterMs > 0 ? Math.random() * jitterMs : 0));
    }
  }

  return { acquire, release, releaseAll, refreshHeld, held };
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
  let commitWarned = false;

  async function getCommit(t) {
    if (!readCommit || !(maxCommitRatio > 0 && maxCommitRatio <= 1)) return null;
    if (lastCommitAt > -Infinity && t - lastCommitAt < commitPollMs) return lastCommit;
    if (!inFlightCommit) {
      inFlightCommit = Promise.resolve()
        .then(() => readCommit())
        .catch((err) => ({ error: err && err.message ? err.message : 'failed' }))
        .then((val) => {
          if (val && val.error) {
            if (!commitWarned) {
              commitWarned = true;
              log(`note: committed-memory check skipped (${val.error}); using RAM and CPU guards`);
            }
            lastCommit = null;
          } else {
            lastCommit = val;
          }
          lastCommitAt = now();
          inFlightCommit = null;
          return lastCommit;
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
