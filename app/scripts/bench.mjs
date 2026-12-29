#!/usr/bin/env node
// Measures Alexandria against the speed budgets in app/docs/tasks/speed.md.
// Runs in about a minute for a given archive, prints middle value (median),
// spread (min-max and IQR), and system load beside every measure, and compares
// two versions by alternating rounds (--compare <other-app-dir>).
//
// Time a packaged launch in a SHOWN window. Electron throttles animation
// frames in a hidden smoke-test window, inflating a two-frame wait by seconds.
// Windows Server 2025, Defender real-time and on-access protection on,
// 20 books, 5,000 notes, 300,000-word novel, existing index (run 52318750123):
// launch to first visible Reader text took 3,488 ms on the first launch,
// then 2,064 / 1,940 / 1,977 ms. Median with fewer sheets 1,983 ms, adding
// parallel chapter stats 1,977 ms, adding a second in-memory pack 1,980 ms.
// The UI and server are already in app.asar. These are observations, separate
// from the browser budgets below. The Windows file cache was not flushed.
//
// Usage:
//   node scripts/bench.mjs [--archive <dir>] [--books <N>] [--theme <name>]
//                          [--runs <N>] [--graphs <csv|all|none>] [--soak <sec>]
//                          [--only <csv>] [--compare <other-app-dir>] [--rounds <N>]
//                          [--json] [--help]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const execFileAsync = promisify(execFile);
const __dir = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_APP_DIR = path.resolve(__dir, '..');
const ALL_GRAPHS = ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'];
const ALL_METRICS = ['open', 'chapter', 'place', 'search', 'memory', 'graph', 'idle'];
const VALID_THEMES = [
  'mordant', 'zwischenraum', 'proof', 'habitus', 'engine',
  'legenda', 'glossa', 'fairsheet', 'selvedge', 'tacet', 'lucubration',
];

const USAGE = `Usage:
  node scripts/bench.mjs [--archive <dir>] [--books <N>] [--theme <name>]
                         [--runs <N>] [--graphs <csv|all|none>] [--soak <sec>]
                         [--only <csv>] [--compare <other-app-dir>] [--rounds <N>]
                         [--json] [--help]

Options:
  --archive <dir>          Archive directory to measure (default: app/dev-archive)
  --books <N>              Reuse or generate a deterministic synthetic N-book archive in tmpdir
  --theme <name>           Theme to open in (default: mordant)
  --runs <N>               Samples per measure (default: 5; open uses min(runs, 3))
  --graphs <csv|all|none>  Graphs to measure at 1920x1080 (default: all)
  --soak <sec>             Extra memory soak duration in seconds (default: 0; use 600 for 10 min)
  --only <csv>             Subset of measures: open,chapter,place,search,memory,graph,idle
  --compare <app-dir>      Alternate rounds between this app/ and another app/ directory
  --rounds <N>             Alternating rounds for --compare (default: 3)
  --json                   Print machine-readable JSON instead of the table
  --help, -h               Show this help text`;

export const BUDGETS = {
  small: {
    label: '10 books',
    openMs: 800,
    chapterMs: 50,
    placeMs: 100,
    searchMs: 50,
    memoryMb: 300,
    graphFps: 60,
    idleCpuPct: 1,
  },
  large: {
    label: '500 books',
    openMs: 2000,
    chapterMs: 50,
    placeMs: 150,
    searchMs: 150,
    memoryMb: 600,
    graphFps: 60,
    idleCpuPct: 1,
  },
};

export function parseBenchArgs(argv, defaultAppDir = DEFAULT_APP_DIR) {
  const opts = {
    appDir: path.resolve(defaultAppDir),
    archive: null,
    books: null,
    theme: 'mordant',
    runs: 5,
    graphs: [...ALL_GRAPHS],
    soak: 0,
    only: [...ALL_METRICS],
    compare: null,
    rounds: 3,
    json: false,
    help: false,
  };

  const valueFlags = new Set([
    '--archive',
    '--books',
    '--theme',
    '--runs',
    '--graphs',
    '--soak',
    '--only',
    '--compare',
    '--rounds',
  ]);

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      opts.help = true;
      continue;
    }
    if (token === '--json') {
      opts.json = true;
      continue;
    }

    let flag = token;
    let rawVal = null;
    const eq = token.indexOf('=');
    if (eq > 0 && token.startsWith('--')) {
      flag = token.slice(0, eq);
      rawVal = token.slice(eq + 1);
    }

    if (!valueFlags.has(flag)) {
      throw new Error(`Unknown argument: ${token}. Run with --help to see available options.`);
    }
    if (rawVal === null) {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
        throw new Error(`Missing value for ${flag}.`);
      }
      rawVal = argv[++i];
    }

    if (flag === '--archive') {
      opts.archive = path.resolve(rawVal);
    } else if (flag === '--books') {
      const n = Number(rawVal);
      if (!Number.isInteger(n) || n < 1 || n > 10000) {
        throw new Error(`--books must be an integer between 1 and 10000 (got "${rawVal}").`);
      }
      opts.books = n;
    } else if (flag === '--theme') {
      const t = String(rawVal).trim().toLowerCase();
      if (!VALID_THEMES.includes(t)) {
        throw new Error(`Unknown theme "${rawVal}". Valid themes: ${VALID_THEMES.join(', ')}.`);
      }
      opts.theme = t;
    } else if (flag === '--runs') {
      const n = Number(rawVal);
      if (!Number.isInteger(n) || n < 1 || n > 50) {
        throw new Error(`--runs must be an integer between 1 and 50 (got "${rawVal}").`);
      }
      opts.runs = n;
    } else if (flag === '--soak') {
      const n = Number(rawVal);
      if (!Number.isFinite(n) || n < 0 || n > 3600) {
        throw new Error(`--soak must be between 0 and 3600 seconds (got "${rawVal}").`);
      }
      opts.soak = n;
    } else if (flag === '--rounds') {
      const n = Number(rawVal);
      if (!Number.isInteger(n) || n < 1 || n > 20) {
        throw new Error(`--rounds must be an integer between 1 and 20 (got "${rawVal}").`);
      }
      opts.rounds = n;
    } else if (flag === '--compare') {
      opts.compare = path.resolve(rawVal);
    } else if (flag === '--graphs') {
      const v = String(rawVal).trim().toLowerCase();
      if (v === 'all') {
        opts.graphs = [...ALL_GRAPHS];
      } else if (v === 'none' || v === '') {
        opts.graphs = [];
      } else {
        const list = v.split(',').map((s) => s.trim()).filter(Boolean);
        for (const g of list) {
          if (!ALL_GRAPHS.includes(g)) {
            throw new Error(`Unknown graph "${g}". Valid graphs: ${ALL_GRAPHS.join(', ')}.`);
          }
        }
        opts.graphs = list;
      }
    } else if (flag === '--only') {
      const list = String(rawVal).trim().toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
      for (const m of list) {
        if (!ALL_METRICS.includes(m)) {
          throw new Error(`Unknown measure "${m}". Valid measures: ${ALL_METRICS.join(', ')}.`);
        }
      }
      opts.only = list;
    }
  }

  return opts;
}

// ---------- statistics ----------
export function percentile(sorted, p) {
  if (!sorted.length) return NaN;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function summarize(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) {
    return { n: 0, median: NaN, p25: NaN, p75: NaN, iqr: NaN, min: NaN, max: NaN };
  }
  const median = percentile(nums, 0.5);
  const p25 = percentile(nums, 0.25);
  const p75 = percentile(nums, 0.75);
  return {
    n: nums.length,
    median,
    p25,
    p75,
    iqr: p75 - p25,
    min: nums[0],
    max: nums[nums.length - 1],
  };
}

// ---------- system load sampling ----------
export function cpuSnapshot() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total, cores: cpus.length, at: Date.now() };
}

export function cpuLoadBetween(a, b) {
  const dTotal = b.total - a.total;
  const dIdle = b.idle - a.idle;
  const pct = dTotal > 0 ? Math.max(0, Math.min(100, ((dTotal - dIdle) / dTotal) * 100)) : 0;
  const avg = os.loadavg();
  const hasLoadAvg = avg.some((x) => x > 0);
  return {
    cpuPct: Math.round(pct * 10) / 10,
    load1m: hasLoadAvg ? Math.round(avg[0] * 100) / 100 : null,
    cores: b.cores,
  };
}

export function formatLoad(load) {
  if (!load || !Number.isFinite(load.cpuPct)) return '-';
  if (load.load1m != null) return `${load.cpuPct.toFixed(0)}% cpu (load ${load.load1m.toFixed(2)})`;
  return `${load.cpuPct.toFixed(0)}% cpu`;
}

// ---------- per-process memory and CPU (cross-platform) ----------
async function sampleProcessTreeWindows(rootPids, sampleCount = 1, intervalMs = 1000) {
  const rootsCsv = rootPids.filter((p) => Number.isInteger(p) && p > 0).join(',');
  if (!rootsCsv) return [];
  const ps = [
    `$roots = @(${rootsCsv})`,
    `$out = @()`,
    `for ($s = 0; $s -lt ${sampleCount}; $s++) {`,
    `  if ($s -gt 0) { Start-Sleep -Milliseconds ${intervalMs} }`,
    `  $all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,PrivatePageCount,WorkingSetSize,KernelModeTime,UserModeTime`,
    `  $byParent = @{}`,
    `  $byId = @{}`,
    `  foreach ($p in $all) {`,
    `    $byId[[int]$p.ProcessId] = $p`,
    `    $pp = [int]$p.ParentProcessId`,
    `    if (-not $byParent.ContainsKey($pp)) { $byParent[$pp] = New-Object System.Collections.Generic.List[int] }`,
    `    $byParent[$pp].Add([int]$p.ProcessId)`,
    `  }`,
    `  $seen = New-Object System.Collections.Generic.HashSet[int]`,
    `  $q = New-Object System.Collections.Generic.Queue[int]`,
    `  foreach ($r in $roots) { if ($seen.Add($r)) { $q.Enqueue($r) } }`,
    `  while ($q.Count -gt 0) {`,
    `    $cur = $q.Dequeue()`,
    `    if ($byParent.ContainsKey($cur)) {`,
    `      foreach ($ch in $byParent[$cur]) { if ($seen.Add($ch)) { $q.Enqueue($ch) } }`,
    `    }`,
    `  }`,
    `  $priv = [int64]0; $ws = [int64]0; $cpu = [int64]0; $n = 0`,
    `  foreach ($id in $seen) {`,
    `    if ($byId.ContainsKey($id)) {`,
    `      $p = $byId[$id]`,
    `      $priv += [int64]$p.PrivatePageCount`,
    `      $ws += [int64]$p.WorkingSetSize`,
    `      $cpu += [int64]$p.KernelModeTime + [int64]$p.UserModeTime`,
    `      $n++`,
    `    }`,
    `  }`,
    `  $out += [pscustomobject]@{ t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); wsBytes = $priv; rawWsBytes = $ws; cpuMs = [math]::Round($cpu / 10000.0, 3); procs = $n }`,
    `}`,
    `$out | ConvertTo-Json -Compress`,
  ].join('\n');

  const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  const parsed = JSON.parse(stdout.trim() || '[]');
  return Array.isArray(parsed) ? parsed : [parsed];
}

function readLinuxProcCpuMs(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const rparen = stat.lastIndexOf(')');
    if (rparen === -1) return null;
    const fields = stat.slice(rparen + 2).split(' ');
    // fields[11] = utime, fields[12] = stime (in clock ticks, typically 100 Hz on Linux)
    const ticks = (Number(fields[11]) || 0) + (Number(fields[12]) || 0);
    return (ticks / 100) * 1000;
  } catch {
    return null;
  }
}

// Summing RSS counts Chromium's shared mappings once for every process.
// smaps_rollup gives resident pages private to that process, in KiB.
function linuxPrivateBytes(pid) {
  try {
    const rollup = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    const clean = /^Private_Clean:\s+(\d+)/m.exec(rollup);
    const dirty = /^Private_Dirty:\s+(\d+)/m.exec(rollup);
    if (clean && dirty) return (Number(clean[1]) + Number(dirty[1])) * 1024;
  } catch { /* no permission or the process has exited */ }
  return null;
}

async function sampleProcessTreePosix(rootPids, sampleCount = 1, intervalMs = 1000, memory = false) {
  const roots = new Set(rootPids.filter((p) => Number.isInteger(p) && p > 0));
  if (!roots.size) return [];
  const useProc = process.platform === 'linux' && fs.existsSync('/proc/self/stat');
  const samples = [];
  for (let s = 0; s < sampleCount; s++) {
    if (s > 0) await new Promise((r) => setTimeout(r, intervalMs));
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,rss=,cputime=']);
    const byId = new Map();
    const byParent = new Map();
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)$/);
      if (!m) continue;
      const pid = Number(m[1]);
      const ppid = Number(m[2]);
      const rssBytes = Number(m[3]) * 1024;
      const procCpu = useProc ? readLinuxProcCpuMs(pid) : null;
      const cpuMs = procCpu != null ? procCpu : parsePosixCpuTime(m[4]);
      byId.set(pid, { pid, ppid, rssBytes, cpuMs });
      if (!byParent.has(ppid)) byParent.set(ppid, []);
      byParent.get(ppid).push(pid);
    }
    const seen = new Set();
    const queue = [...roots];
    for (const r of queue) seen.add(r);
    while (queue.length) {
      const cur = queue.shift();
      for (const ch of byParent.get(cur) || []) {
        if (!seen.has(ch)) {
          seen.add(ch);
          queue.push(ch);
        }
      }
    }
    let wsBytes = 0, privateBytes = useProc && memory ? 0 : null;
    let cpuMs = 0;
    let procs = 0;
    for (const id of seen) {
      const info = byId.get(id);
      if (info) {
        wsBytes += info.rssBytes;
        if (privateBytes !== null && info.rssBytes) {
          const bytes = linuxPrivateBytes(id);
          privateBytes = bytes === null ? null : privateBytes + bytes;
        }
        cpuMs += info.cpuMs;
        procs++;
      }
    }
    samples.push({ t: Date.now(), wsBytes, privateBytes, cpuMs, procs });
  }
  return samples;
}

function parsePosixCpuTime(str) {
  // Formats: [[dd-]hh:]mm:ss(.frac)
  let days = 0;
  let rest = str;
  const dash = rest.indexOf('-');
  if (dash !== -1) {
    days = Number(rest.slice(0, dash)) || 0;
    rest = rest.slice(dash + 1);
  }
  const parts = rest.split(':').map(Number);
  let secs = 0;
  if (parts.length === 3) secs = parts[0] * 3600 + parts[1] * 60 + parts[2];
  else if (parts.length === 2) secs = parts[0] * 60 + parts[1];
  else secs = parts[0] || 0;
  return (days * 86400 + secs) * 1000;
}

async function sampleProcessTrees(rootPids, sampleCount = 1, intervalMs = 1000) {
  if (process.platform === 'win32') {
    return sampleProcessTreeWindows(rootPids, sampleCount, intervalMs);
  }
  return sampleProcessTreePosix(rootPids, sampleCount, intervalMs);
}

// ---------- server & browser lifecycle ----------
async function startBenchServer(appDir, archiveDir) {
  const entry = path.join(appDir, 'server', 'index.mjs');
  if (!fs.existsSync(entry)) {
    throw new Error(`Server entry not found at ${entry}`);
  }
  const t0 = performance.now();
  const proc = spawn(process.execPath, [entry, '--archive', archiveDir, '--port', '0'], {
    cwd: path.resolve(appDir, '..'),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d.toString(); });
  const bound = new Promise((resolve) => {
    proc.stdout.on('data', (d) => {
      stdout += d.toString();
      const m = stdout.match(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/);
      if (m) resolve({ port: Number(m[1]), token: m[2] });
    });
  });

  const started = await Promise.race([
    bound,
    new Promise((r) => setTimeout(() => r(null), 60000).unref()),
    new Promise((r) => proc.once('exit', () => r(null))),
  ]);
  if (!started) {
    if (proc.exitCode === null) proc.kill();
    throw new Error(`Server failed to start within 60s: ${stderr.trim()}`);
  }

  const baseUrl = `http://127.0.0.1:${started.port}`;
  const authUrl = `${baseUrl}/?token=${encodeURIComponent(started.token)}`;
  const headers = { 'X-Alexandria-Token': started.token };
  const deadline = Date.now() + 15000;
  let health = null;
  while (Date.now() < deadline) {
    if (proc.exitCode != null) throw new Error(`Server exited early (${proc.exitCode}): ${stderr}`);
    try {
      const res = await fetch(`${baseUrl}/api/health`, { headers, signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        health = await res.json();
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 40));
  }
  if (!health || !health.ok) {
    if (proc.exitCode === null) proc.kill();
    throw new Error(`Server health check failed: ${stderr}`);
  }
  const bootMs = performance.now() - t0;

  return {
    pid: proc.pid,
    port: started.port,
    token: started.token,
    baseUrl,
    authUrl,
    headers,
    health,
    bootMs,
    async stop() {
      if (proc.exitCode === null) {
        proc.kill();
        await Promise.race([
          new Promise((r) => proc.once('exit', r)),
          new Promise((r) => setTimeout(r, 5000).unref()),
        ]);
      }
    },
  };
}

// On GitHub, rasterizing a page through SwiftShader can stall Chromium for
// seconds on a single flush. Use the UI suites' software drawing path there.
const softwarePaint = process.platform === 'linux' && !!process.env.GITHUB_ACTIONS;
export async function launchBenchBrowser() {
  return chromium.launch({
    channel: process.env.GITHUB_ACTIONS ? undefined : 'msedge',
    headless: true,
    args: [
      ...(process.platform === 'win32' && !process.env.ALEX_TEST_NO_GPU
        ? ['--enable-gpu', '--use-angle=d3d11']
        : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
      '--ignore-gpu-blocklist',
      ...(softwarePaint ? ['--disable-gpu-rasterization', '--disable-accelerated-2d-canvas'] : []),
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--hide-scrollbars',
    ],
  });
}

async function blockArchiveWrites(ctx) {
  // Never mutate a real archive (state.json, last reading place, etc.) while benchmarking.
  await ctx.route('**/api/**', (route) => {
    const req = route.request();
    const method = req.method().toUpperCase();
    if (method === 'GET' || method === 'HEAD') return route.continue();
    const urlPath = new URL(req.url()).pathname;
    if (method === 'POST' && urlPath === '/api/session/ticket') return route.continue();
    return route.fulfill({
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ ok: true, state: {} }),
    });
  });
}

async function authContext(ctx, srv) {
  await blockArchiveWrites(ctx);
  await ctx.addInitScript(({ token, origin }) => {
    if (window.location.origin === origin) {
      window.localStorage.setItem('alexandria.token', token);
    }
  }, { token: srv.token, origin: srv.baseUrl });
}

// ---------- archive resolution ----------
async function ensureArchive(opts) {
  if (opts.archive) {
    if (!fs.existsSync(opts.archive)) {
      throw new Error(`Archive directory does not exist: ${opts.archive}`);
    }
    return opts.archive;
  }

  if (opts.books !== null) {
    const dir = path.join(os.tmpdir(), `alexandria-bench-${opts.books}-seed1`);
    const booksDir = path.join(dir, 'books');
    let count = 0;
    try {
      count = fs.readdirSync(booksDir).length;
    } catch {}
    if (count === opts.books) {
      return dir;
    }
    const genPath = path.join(opts.appDir, 'scripts', 'seed-generator.mjs');
    const { generateSyntheticArchive } = await import(pathToFileURL(genPath).href);
    fs.rmSync(dir, { recursive: true, force: true });
    await generateSyntheticArchive({ archiveDir: dir, books: opts.books, seed: 1, force: true });
    return dir;
  }

  const devArchive = path.join(opts.appDir, 'dev-archive');
  const booksDir = path.join(devArchive, 'books');
  let hasBooks = false;
  try {
    hasBooks = fs.readdirSync(booksDir).length > 0;
  } catch {}
  if (!hasBooks) {
    const seedPath = path.join(opts.appDir, 'scripts', 'seed.mjs');
    const { runSeed } = await import(pathToFileURL(seedPath).href);
    await runSeed(['--archive', devArchive]);
  }
  return devArchive;
}

// ---------- query extraction for realistic search benchmarking ----------
async function pickSearchWords(srv, corpus, desired = 5) {
  const titleWords = new Set();
  for (const w of corpus.works || []) {
    for (const tok of String(w.title || '').toLowerCase().match(/[a-z]{4,}/g) || []) {
      titleWords.add(tok);
    }
  }
  const stop = new Set([
    'which', 'their', 'there', 'about', 'would', 'could', 'should', 'these', 'those',
    'other', 'after', 'before', 'where', 'while', 'under', 'through', 'between', 'every',
    'chapter', 'book', 'library', 'reader', 'studio', 'notes', 'search', 'settings', 'graph',
  ]);
  const picked = [];
  const seen = new Set();

  // Sample several chapters across the archive to find real passage-only words.
  const works = (corpus.works || []).filter((w) => (w.anchorTexts || []).length > 0);
  const step = Math.max(1, Math.floor(works.length / Math.min(works.length, 10)));
  for (let wi = 0; wi < works.length && picked.length < desired; wi += step) {
    const tid = works[wi].anchorTexts[0];
    try {
      const res = await fetch(`${srv.baseUrl}/api/texts/${encodeURIComponent(tid)}`, { headers: srv.headers });
      if (!res.ok) continue;
      const ch = await res.json();
      const text = (ch.blocks || []).map((b) => b.text || '').join(' ');
      const words = text.toLowerCase().match(/\b[a-z]{6,14}\b/g) || [];
      for (const w of words) {
        if (stop.has(w) || titleWords.has(w) || seen.has(w)) continue;
        seen.add(w);
        picked.push(w);
        break;
      }
    } catch {}
  }

  // Fallback if archive has no full-text chapters.
  if (!picked.length) {
    for (const w of corpus.works || []) {
      const tok = String(w.title || '').toLowerCase().match(/[a-z]{4,}/);
      if (tok && !seen.has(tok[0])) {
        seen.add(tok[0]);
        picked.push(tok[0]);
        if (picked.length >= desired) break;
      }
    }
  }
  return picked.length ? picked : ['chapter'];
}

// ---------- individual benchmarks ----------
async function measureOpen(appDir, archiveDir, browser, theme, runs) {
  const openRuns = Math.max(1, Math.min(runs, 3));
  const totalSamples = [];
  const serverSamples = [];
  const pageSamples = [];
  let lastReqCount = 0;
  let lastTransferBytes = 0;
  const c0 = cpuSnapshot();

  for (let i = 0; i < openRuns; i++) {
    const srv = await startBenchServer(appDir, archiveDir);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await blockArchiveWrites(ctx);
    try {
      const page = await ctx.newPage();
      let reqCount = 0;
      let bytes = 0;
      page.on('response', async (res) => {
        reqCount++;
        const cl = Number(res.headers()['content-length'] || 0);
        if (cl > 0) bytes += cl;
      });
      // Pass fresh=1 so Open always measures landing on the Library regardless of saved lastPlace in state.json.
      const targetUrl = `${srv.baseUrl}/?token=${encodeURIComponent(srv.token)}&theme=${encodeURIComponent(theme)}&light=day&fresh=1`;
      const p0 = performance.now();
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => {
        const title = document.querySelector('.page.library .lib-title');
        const book = document.querySelector('.page.library .shelf [role=option][aria-selected=true]');
        const empty = document.querySelector('.page.library [data-empty]');
        return Boolean((title && title.textContent.trim() && book) || empty);
      }, null, { timeout: 30000, polling: 16 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const pageMs = performance.now() - p0;
      serverSamples.push(srv.bootMs);
      pageSamples.push(pageMs);
      totalSamples.push(srv.bootMs + pageMs);
      lastReqCount = reqCount;
      lastTransferBytes = bytes;
    } finally {
      await ctx.close();
      await srv.stop();
    }
  }
  const load = cpuLoadBetween(c0, cpuSnapshot());
  return {
    stats: summarize(totalSamples),
    load,
    details: {
      serverBootMs: summarize(serverSamples),
      pageLoadMs: summarize(pageSamples),
      requests: lastReqCount,
      transferKb: Math.round(lastTransferBytes / 1024),
    },
  };
}

async function measureNextChapter(srv, page, corpus, runs, theme) {
  // Pick a book with at least runs + 1 chapters (or the most chapters available).
  let chosenWork = null;
  let chapters = [];
  for (const w of (corpus.works || []).filter((x) => !x.guide)) {
    if ((w.chapterCount || 0) >= runs + 1) {
      chosenWork = w;
      break;
    }
    if (!chosenWork || (w.chapterCount || 0) > (chosenWork.chapterCount || 0)) {
      chosenWork = w;
    }
  }
  if (!chosenWork) {
    return { stats: summarize([]), load: null, details: { note: 'no multi-chapter book' } };
  }
  const res = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(chosenWork.id)}/texts`, { headers: srv.headers });
  if (res.ok) {
    const data = await res.json();
    chapters = (data.texts || []).map((t) => t.id);
  }
  if (chapters.length < 2) {
    return { stats: summarize([]), load: null, details: { note: 'book has fewer than 2 chapters' } };
  }

  const samples = [];
  const c0 = cpuSnapshot();
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${encodeURIComponent(theme)}&light=day&fresh=1#reader/${encodeURIComponent(chapters[0])}`, {
    waitUntil: 'load',
  });
  await page.waitForSelector('.book .blk, .page.reader .blk', { timeout: 15000 });

  const steps = Math.min(runs, chapters.length - 1);
  for (let i = 0; i < steps; i++) {
    const nextId = chapters[i + 1];
    // Wait for neighbour prefetch to finish, as happens while reading a chapter.
    await page.waitForFunction(
      (id) => Boolean(window.ALEXANDRIA && window.ALEXANDRIA.isTextLoaded(id)),
      nextId,
      { timeout: 5000, polling: 20 }
    ).catch(() => {});

    // From the key that turns the chapter to the picture with its words.
    await page.evaluate((id) => {
      window.__turned = new Promise((resolve) => {
        setTimeout(() => resolve(null), 12000);
        const pressed = (e) => {
          if (e.key !== ']') return;
          removeEventListener('keydown', pressed, true);
          const t0 = performance.now();
          const look = () => {
            const { route, page: shown } = window.AX.state;
            const there = (shown?.id === id || route?.arg === id) && document.querySelector(`.book[data-text="${id}"] .blk, .page.reader .blk`);
            if (there) requestAnimationFrame(() => resolve(performance.now() - t0));
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        };
        addEventListener('keydown', pressed, true);
      });
    }, nextId);
    await page.keyboard.press(']');
    const dt = await page.evaluate(() => window.__turned);
    if (dt === null) throw new Error(`The next chapter (${nextId}) did not come`);
    samples.push(dt);
  }
  const load = cpuLoadBetween(c0, cpuSnapshot());
  return { stats: summarize(samples), load, details: { workId: chosenWork.id, steps } };
}

async function measurePlaces(srv, page, runs, theme) {
  const sequence = ['library', 'reader', 'studio', 'human-memory', 'discovery'];
  const samples = [];
  const byPlace = {};
  const c0 = cpuSnapshot();

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${encodeURIComponent(theme)}&light=day&fresh=1#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library', { timeout: 15000 });

  const totalSteps = Math.max(sequence.length, runs * 2);
  for (let i = 1; i <= totalSteps; i++) {
    const target = sequence[i % sequence.length];
    const dt = await page.evaluate(async (surface) => {
      const link = document.querySelector(`#places a[href="#${surface}"]`);
      if (!link) return null;
      const t0 = performance.now();
      link.click();
      await new Promise((resolve) => {
        const check = () => {
          if (document.documentElement.dataset.surface === surface && document.querySelector('#main .page')) {
            requestAnimationFrame(() => resolve());
          } else {
            requestAnimationFrame(check);
          }
        };
        requestAnimationFrame(check);
      });
      return performance.now() - t0;
    }, target);
    if (typeof dt === 'number') {
      samples.push(dt);
      (byPlace[target] ||= []).push(dt);
    }
  }
  const load = cpuLoadBetween(c0, cpuSnapshot());
  const perPlace = Object.fromEntries(Object.entries(byPlace).map(([k, v]) => [k, Math.round(summarize(v).median * 10) / 10]));
  return { stats: summarize(samples), load, details: { perPlace } };
}

async function measureSearch(srv, page, corpus, runs, theme) {
  const words = await pickSearchWords(srv, corpus, Math.max(runs, 5));
  const samples = [];
  const c0 = cpuSnapshot();

  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${encodeURIComponent(theme)}&light=day&fresh=1#library`, { waitUntil: 'load' });
  await page.waitForSelector('#to-search', { timeout: 15000 });
  await page.click('#to-search');
  await page.waitForSelector('#finder input[role="combobox"]', { timeout: 5000 });

  for (let i = 0; i < Math.min(runs, words.length); i++) {
    const word = words[i];
    // Reset input cleanly and wait for empty state.
    await page.fill('#finder input[role="combobox"]', '');
    await page.waitForTimeout(120);

    const dt = await page.evaluate(async (q) => {
      const input = document.querySelector('#finder input[role="combobox"]');
      const list = document.querySelector('#finder .fi-list');
      if (!input || !list) return null;
      const t0 = performance.now();
      input.value = q;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve, reject) => {
        const deadline = performance.now() + 10000;
        const check = () => {
          // Real search hits highlight the query with <mark>; empty-state "Lately" rows have no <mark>.
          const hit = list.querySelector('.fi-hit:not(.more) mark');
          if (hit) {
            requestAnimationFrame(() => resolve());
            return;
          }
          if (performance.now() > deadline) {
            reject(new Error(`No search hit for "${q}"`));
            return;
          }
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
      return performance.now() - t0;
    }, word);
    if (typeof dt === 'number') samples.push(dt);
  }
  await page.keyboard.press('Escape');
  const load = cpuLoadBetween(c0, cpuSnapshot());
  return { stats: summarize(samples), load, details: { queries: words.slice(0, runs) } };
}

async function measureGraphs(srv, browser, graphs) {
  if (!graphs.length) {
    return { stats: summarize([]), load: null, details: { skipped: true, perGraph: {} } };
  }
  const perGraph = {};
  const c0 = cpuSnapshot();

  for (const gid of graphs) {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    await authContext(ctx, srv);
    const page = await ctx.newPage();
    try {
      const url = `${srv.baseUrl}/ui/graphs/${gid}/index.html?embed=1&hosted=1`;
      await page.goto(url, { waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => Boolean(window.graph && typeof window.graph.direct === 'function'), null, {
        timeout: 25000,
        polling: 50,
      });
      // Let first couple frames settle.
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

      // Record frame timestamps while driving smooth continuous drag/orbit motion.
      const recPromise = page.evaluate(() => new Promise((resolve) => {
        const stamps = [];
        const warmupMs = 250;
        const durationMs = 1750;
        const tStart = performance.now();
        function step(now) {
          if (now - tStart >= warmupMs) stamps.push(now);
          if (now - tStart < warmupMs + durationMs) {
            requestAnimationFrame(step);
          } else {
            resolve(stamps);
          }
        }
        requestAnimationFrame(step);
      }));

      // Drive continuous pointer orbit across the 1920x1080 canvas.
      await page.mouse.move(960, 540);
      await page.mouse.down();
      const dragSteps = 36;
      for (let s = 1; s <= dragSteps; s++) {
        const ang = (s / dragSteps) * Math.PI * 2;
        await page.mouse.move(960 + Math.cos(ang) * 260, 540 + Math.sin(ang) * 140);
        await page.waitForTimeout(50);
      }
      await page.mouse.up();

      const stamps = await recPromise;
      // Group frame deltas into ~250ms windows to get stable FPS samples.
      const bucketFps = [];
      let bStart = 0;
      for (let i = 1; i < stamps.length; i++) {
        const span = stamps[i] - stamps[bStart];
        if (span >= 240) {
          const frames = i - bStart;
          bucketFps.push((frames * 1000) / span);
          bStart = i;
        }
      }
      const stats = summarize(bucketFps);
      perGraph[gid] = {
        median: Math.round(stats.median * 10) / 10,
        min: Math.round(stats.min * 10) / 10,
        max: Math.round(stats.max * 10) / 10,
        frames: stamps.length,
        buckets: bucketFps,
      };
    } finally {
      await ctx.close();
    }
  }
  const load = cpuLoadBetween(c0, cpuSnapshot());
  // Worst graph (lowest median FPS) represents "Any graph while it moves, 1920x1080".
  let worstId = null;
  let worstMedian = Infinity;
  for (const [gid, info] of Object.entries(perGraph)) {
    if (Number.isFinite(info.median) && info.median < worstMedian) {
      worstMedian = info.median;
      worstId = gid;
    }
  }
  const worstBuckets = worstId ? perGraph[worstId].buckets : [];
  return {
    stats: summarize(worstBuckets),
    load,
    details: { worstGraph: worstId, perGraph },
  };
}

async function getBrowserProcessMap(browser) {
  try {
    const cdp = await browser.newBrowserCDPSession();
    try {
      const info = await cdp.send('SystemInfo.getProcessInfo');
      const map = new Map();
      for (const p of info.processInfo || []) {
        if (Number.isInteger(p.id) && p.id > 0) map.set(p.id, p.type || 'other');
      }
      return map;
    } finally {
      await cdp.detach().catch(() => {});
    }
  } catch {
    return new Map();
  }
}

async function sampleMemoryBreakdown(srvPid, browserMap) {
  const browserPids = [...browserMap.keys()];
  const allPids = [srvPid, ...browserPids];
  if (process.platform === 'win32') {
    const filter = allPids.map((id) => `ProcessId=${id}`).join(' OR ');
    const ps = `Get-CimInstance Win32_Process -Filter "${filter}" | Select-Object ProcessId,PrivatePageCount,WorkingSetSize | ConvertTo-Json -Compress`;
    const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    });
    const raw = JSON.parse(stdout.trim() || '[]');
    const rows = Array.isArray(raw) ? raw : [raw];
    let server = 0;
    let renderer = 0;
    let gpu = 0;
    let browserOther = 0;
    for (const r of rows) {
      const mb = (Number(r.PrivatePageCount) || 0) / (1024 * 1024);
      if (r.ProcessId === srvPid) server += mb;
      else {
        const t = browserMap.get(r.ProcessId) || 'other';
        if (t === 'renderer') renderer += mb;
        else if (t === 'GPU') gpu += mb;
        else browserOther += mb;
      }
    }
    return { server, renderer, gpu, browserOther, total: server + renderer + gpu + browserOther };
  }
  if (!browserPids.length) throw new Error('No browser processes to measure');
  const [[srv], [br]] = await Promise.all([
    sampleProcessTreePosix([srvPid], 1, 0, true),
    sampleProcessTreePosix(browserPids, 1, 0, true),
  ]);
  if (!srv.procs || !br.procs) throw new Error('Missing server or browser process');
  const field = srv.privateBytes !== null && br.privateBytes !== null ? 'privateBytes' : 'wsBytes';
  const server = srv[field] / (1024 * 1024);
  const browserTotal = br[field] / (1024 * 1024);
  return { server, renderer: browserTotal, gpu: 0, browserOther: 0, total: server + browserTotal,
    privateResident: field === 'privateBytes', rss: (srv.wsBytes + br.wsBytes) / (1024 * 1024) };
}

async function measureMemory(srv, browser, page, soakSec, theme) {
  if (!page.url() || page.url() === 'about:blank') {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=${encodeURIComponent(theme)}&light=day&fresh=1#library`, { waitUntil: 'load' });
    await page.waitForSelector('.page.library', { timeout: 15000 });
  }
  const c0 = cpuSnapshot();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');

  const samplesMb = [], rss = [];
  let last = { server: 0, renderer: 0, gpu: 0, browserOther: 0, jsHeap: 0 };

  const takeSample = async () => {
    const browserMap = await getBrowserProcessMap(browser);
    const [mem, metrics] = await Promise.all([
      sampleMemoryBreakdown(srv.pid, browserMap),
      cdp.send('Performance.getMetrics'),
    ]);
    const heapEntry = (metrics.metrics || []).find((m) => m.name === 'JSHeapUsedSize');
    const jsHeap = heapEntry ? heapEntry.value / (1024 * 1024) : 0;
    last = { ...mem, jsHeap };
    samplesMb.push(mem.total);
    if (mem.rss != null) rss.push(mem.rss);
    if (process.platform === 'linux' && !mem.privateResident) throw new Error('Cannot read private memory from smaps_rollup');
  };

  if (soakSec > 0) {
    const end = Date.now() + soakSec * 1000;
    const stepMs = Math.max(2000, Math.min(15000, Math.floor((soakSec * 1000) / 8)));
    while (Date.now() < end) {
      await takeSample();
      const left = end - Date.now();
      if (left > 0) await new Promise((r) => setTimeout(r, Math.min(stepMs, left)));
    }
  } else {
    for (let i = 0; i < 3; i++) {
      await takeSample();
      if (i < 2) await new Promise((r) => setTimeout(r, 250));
    }
  }
  await cdp.detach().catch(() => {});
  const load = cpuLoadBetween(c0, cpuSnapshot());
  return {
    stats: summarize(samplesMb),
    load,
    details: {
      serverMb: Math.round(last.server * 10) / 10,
      browserMb: Math.round((last.renderer + last.gpu + last.browserOther) * 10) / 10,
      rssMb: rss.length ? summarize(rss) : undefined,
      privateResident: last.privateResident,
      rendererMb: process.platform === 'win32' ? Math.round(last.renderer * 10) / 10 : undefined,
      gpuMb: Math.round(last.gpu * 10) / 10,
      browserOtherMb: Math.round(last.browserOther * 10) / 10,
      jsHeapMb: Math.round(last.jsHeap * 10) / 10,
      soakSec,
    },
  };
}

async function measureIdleCpu(srv, browser, page, theme) {
  // Settle on Library with nothing moving.
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${encodeURIComponent(theme)}&light=day&fresh=1#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library', { timeout: 15000 });
  await page.waitForTimeout(800);

  const browserMap = await getBrowserProcessMap(browser);
  const pids = [srv.pid, ...browserMap.keys()];

  // Also count how many rAFs run while nothing moves.
  const rafStart = page.evaluate(() => new Promise((resolve) => {
    let count = 0;
    const orig = window.requestAnimationFrame;
    window.requestAnimationFrame = function (cb) {
      count++;
      return orig.call(window, cb);
    };
    setTimeout(() => {
      window.requestAnimationFrame = orig;
      resolve(count);
    }, 3000);
  }));

  const c0 = cpuSnapshot();
  const cores = os.cpus().length || 1;
  // 5 intervals (6 snapshots, 1000ms apart) in one process query.
  const snaps = await sampleProcessTrees(pids, 6, 1000);
  const rafs = await rafStart;
  const load = cpuLoadBetween(c0, cpuSnapshot());

  const totalPctSamples = [];
  const oneCorePctSamples = [];
  for (let i = 1; i < snaps.length; i++) {
    const dt = snaps[i].t - snaps[i - 1].t;
    const dCpu = Math.max(0, snaps[i].cpuMs - snaps[i - 1].cpuMs);
    if (dt > 0) {
      oneCorePctSamples.push((dCpu / dt) * 100);
      totalPctSamples.push((dCpu / (dt * cores)) * 100);
    }
  }
  return {
    stats: summarize(totalPctSamples),
    load,
    details: {
      oneCorePct: summarize(oneCorePctSamples),
      rafsIn3s: rafs,
      cores,
    },
  };
}

// ---------- single full run ----------
async function runBenchmarkOnce(appDir, archiveDir, opts) {
  const want = new Set(opts.only);
  const browser = await launchBenchBrowser();
  let srv = null;
  let ctx = null;
  const results = {};
  let counts = null;

  const safeRun = async (key, fn) => {
    try {
      results[key] = await fn();
    } catch (err) {
      results[key] = { stats: summarize([]), load: null, details: {}, error: err && err.message ? err.message : String(err) };
    }
  };

  try {
    // 1. Open to Library (restarts server cleanly per trial)
    if (want.has('open')) {
      await safeRun('open', () => measureOpen(appDir, archiveDir, browser, opts.theme, opts.runs));
    }

    // Start one server for the remaining interactive measures.
    srv = await startBenchServer(appDir, archiveDir);
    counts = srv.health.counts;
    const corpusRes = await fetch(`${srv.baseUrl}/api/corpus.json?mode=lean`, { headers: srv.headers });
    const corpus = await corpusRes.json();

    ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authContext(ctx, srv);
    const page = await ctx.newPage();

    if (want.has('chapter')) {
      await safeRun('chapter', () => measureNextChapter(srv, page, corpus, opts.runs, opts.theme));
    }
    if (want.has('place')) {
      await safeRun('place', () => measurePlaces(srv, page, opts.runs, opts.theme));
    }
    if (want.has('search')) {
      await safeRun('search', () => measureSearch(srv, page, corpus, opts.runs, opts.theme));
    }
    if (want.has('graph')) {
      await safeRun('graph', () => measureGraphs(srv, browser, opts.graphs));
    }
    if (want.has('memory')) {
      await safeRun('memory', () => measureMemory(srv, browser, page, opts.soak, opts.theme));
    }
    if (want.has('idle')) {
      await safeRun('idle', () => measureIdleCpu(srv, browser, page, opts.theme));
    }

    return {
      appDir,
      archiveDir,
      counts,
      theme: opts.theme,
      softwarePaint,
      results,
    };
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    if (srv) await srv.stop().catch(() => {});
    await browser.close().catch(() => {});
  }
}

// ---------- formatting ----------
function fmtMs(ms) {
  if (!Number.isFinite(ms)) return '-';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

function fmtSpread(stats, unit) {
  if (!stats || !stats.n) return '-';
  if (unit === 'ms') return `${fmtMs(stats.min)}–${fmtMs(stats.max)} (IQR ${fmtMs(stats.iqr)})`;
  if (unit === 'mb') return `${stats.min.toFixed(0)}–${stats.max.toFixed(0)} MB`;
  if (unit === 'fps') return `${stats.min.toFixed(1)}–${stats.max.toFixed(1)} fps`;
  if (unit === 'pct') return `${stats.min.toFixed(2)}–${stats.max.toFixed(2)}%`;
  return '-';
}

function padTable(rows) {
  const widths = rows[0].map((_, c) => Math.max(...rows.map((r) => String(r[c]).length)));
  return rows
    .map((r, i) => {
      const line = r.map((v, c) => String(v).padEnd(widths[c])).join('  ');
      if (i === 0) return line + '\n' + widths.map((w) => '-'.repeat(w)).join('  ');
      return line;
    })
    .join('\n');
}

export function formatReport(report) {
  const works = report.counts?.works ?? 0;
  const budget = works > 50 ? BUDGETS.large : BUDGETS.small;
  const r = report.results;
  const lines = [];

  lines.push(
    `Alexandria speed benchmark — ${works} books, ${report.counts?.texts ?? 0} chapters, ${report.counts?.annotations ?? 0} annotations (budget: ${budget.label}, theme: ${report.theme})`
  );
  lines.push(
    `Machine: ${os.cpus()[0]?.model?.trim() || 'CPU'} (${os.cpus().length} logical cores, ${Math.round(os.totalmem() / 1e9)} GB RAM, ${Math.round(os.freemem() / 1e9)} GB free)`
  );
  if (report.softwarePaint) lines.push('GitHub Linux uses software rasterization and 2D canvas.');
  lines.push('');

  const rows = [['Measure', 'Budget', 'Middle', 'Spread', 'Load', 'Check']];
  const pushRow = (name, budgetStr, valStr, spreadStr, load, ok, errMsg) => {
    const status = errMsg ? `ERR (${errMsg.slice(0, 36)})` : ok == null ? '-' : ok ? 'ok' : 'OVER';
    rows.push([name, budgetStr, valStr, spreadStr, formatLoad(load), status]);
  };

  if (r.open) {
    const m = r.open.stats.median;
    pushRow(
      'Open to a Library you can use',
      fmtMs(budget.openMs),
      fmtMs(m),
      fmtSpread(r.open.stats, 'ms'),
      r.open.load,
      Number.isFinite(m) ? m <= budget.openMs : null,
      r.open.error
    );
  }
  if (r.chapter) {
    const m = r.chapter.stats.median;
    pushRow(
      'Next chapter on screen',
      fmtMs(budget.chapterMs),
      fmtMs(m),
      fmtSpread(r.chapter.stats, 'ms'),
      r.chapter.load,
      Number.isFinite(m) ? m <= budget.chapterMs : null,
      r.chapter.error
    );
  }
  if (r.place) {
    const m = r.place.stats.median;
    pushRow(
      'Go to another place',
      fmtMs(budget.placeMs),
      fmtMs(m),
      fmtSpread(r.place.stats, 'ms'),
      r.place.load,
      Number.isFinite(m) ? m <= budget.placeMs : null,
      r.place.error
    );
  }
  if (r.search) {
    const m = r.search.stats.median;
    pushRow(
      'First search result as you type',
      fmtMs(budget.searchMs),
      fmtMs(m),
      fmtSpread(r.search.stats, 'ms'),
      r.search.load,
      Number.isFinite(m) ? m <= budget.searchMs : null,
      r.search.error
    );
  }
  if (r.memory) {
    const m = r.memory.stats.median;
    const suffix = r.memory.details?.soakSec >= 600 ? ' (10 min)' : r.memory.details?.soakSec > 0 ? ` (${r.memory.details.soakSec}s)` : ' (after run)';
    pushRow(
      'Memory, server and page together' + suffix,
      `${budget.memoryMb} MB`,
      Number.isFinite(m) ? `${Math.round(m)} MB` : '-',
      fmtSpread(r.memory.stats, 'mb'),
      r.memory.load,
      Number.isFinite(m) ? m <= budget.memoryMb : null,
      r.memory.error
    );
  }
  if (r.graph && !r.graph.details?.skipped) {
    const m = r.graph.stats.median;
    const worst = r.graph.details?.worstGraph ? ` (${r.graph.details.worstGraph})` : '';
    pushRow(
      'Any graph while it moves, 1920x1080' + worst,
      `${budget.graphFps} fps`,
      Number.isFinite(m) ? `${m.toFixed(1)} fps` : '-',
      fmtSpread(r.graph.stats, 'fps'),
      r.graph.load,
      Number.isFinite(m) ? m >= budget.graphFps - 2 : null,
      r.graph.error
    );
  }
  if (r.idle) {
    const m = r.idle.stats.median;
    pushRow(
      'Processor while nothing moves',
      `< ${budget.idleCpuPct}%`,
      Number.isFinite(m) ? `${m.toFixed(2)}%` : '-',
      fmtSpread(r.idle.stats, 'pct'),
      r.idle.load,
      Number.isFinite(m) ? m < budget.idleCpuPct : null,
      r.idle.error
    );
  }

  lines.push(padTable(rows));
  lines.push('');

  // Breakdown details
  if (r.open?.details?.serverBootMs) {
    const d = r.open.details;
    lines.push(
      `Open breakdown: server boot ${fmtMs(d.serverBootMs.median)}, page load ${fmtMs(d.pageLoadMs.median)}, ${d.requests} requests, ${d.transferKb} KB transferred.`
    );
  }
  if (r.place?.details?.perPlace) {
    const parts = Object.entries(r.place.details.perPlace).map(([k, v]) => `${k} ${Math.round(v)} ms`);
    lines.push(`Places: ${parts.join(', ')}.`);
  }
  if (r.memory?.details && r.memory.details.serverMb != null) {
    const d = r.memory.details;
    const parts = [`server ${d.serverMb} MB`, `browser ${d.browserMb} MB`];
    if (d.rssMb) lines.push(`Memory measure: ${d.privateResident ? 'private resident' : 'RSS'}; summed RSS ${Math.round(d.rssMb.median)} MB.`);
    if (d.rendererMb || d.gpuMb) {
      parts.push(`renderer ${d.rendererMb} MB, GPU ${d.gpuMb} MB, other ${d.browserOtherMb} MB`);
    }
    parts.push(`JS heap ${d.jsHeapMb} MB`);
    lines.push(`Memory breakdown: ${parts[0]} + ${parts[1]} (${parts.slice(2).join('; ')}).`);
  }
  if (r.graph?.details?.perGraph && Object.keys(r.graph.details.perGraph).length) {
    const parts = Object.entries(r.graph.details.perGraph).map(([g, v]) => `${g} ${v.median} fps (${v.min}-${v.max})`);
    lines.push(`Graphs (1920x1080): ${parts.join(', ')}.`);
  }
  if (r.idle?.details?.oneCorePct) {
    const d = r.idle.details;
    lines.push(`Idle detail: ${d.oneCorePct.median.toFixed(2)}% of one core, ${d.rafsIn3s} rAFs in 3 s.`);
  }
  return lines.join('\n');
}

function formatComparison(nameA, nameB, roundsA, roundsB) {
  const metrics = [
    ['open', 'Open to Library', 'ms', true],
    ['chapter', 'Next chapter', 'ms', true],
    ['place', 'Go to another place', 'ms', true],
    ['search', 'First search result', 'ms', true],
    ['memory', 'Memory (server + page)', 'mb', true],
    ['graph', 'Worst graph (1920x1080)', 'fps', false],
    ['idle', 'Idle processor', 'pct', true],
  ];
  const rows = [['Measure', nameA, nameB, 'Delta', 'Load (A / B)']];
  const fmtVal = (v, unit) => {
    if (!Number.isFinite(v)) return '-';
    if (unit === 'ms') return fmtMs(v);
    if (unit === 'mb') return `${Math.round(v)} MB`;
    if (unit === 'fps') return `${v.toFixed(1)} fps`;
    if (unit === 'pct') return `${v.toFixed(2)}%`;
    return String(v);
  };
  for (const [key, label, unit, lowerIsBetter] of metrics) {
    const valsA = roundsA.map((r) => r.results[key]?.stats?.median).filter(Number.isFinite);
    const valsB = roundsB.map((r) => r.results[key]?.stats?.median).filter(Number.isFinite);
    if (!valsA.length && !valsB.length) continue;
    const sA = summarize(valsA);
    const sB = summarize(valsB);
    const loadA = summarize(roundsA.map((r) => r.results[key]?.load?.cpuPct).filter(Number.isFinite));
    const loadB = summarize(roundsB.map((r) => r.results[key]?.load?.cpuPct).filter(Number.isFinite));
    const diff = sB.median - sA.median;
    const pct = sA.median > 0 ? (diff / sA.median) * 100 : 0;
    const sign = diff > 0 ? '+' : '';
    const minAbs = { ms: 5, mb: 5, fps: 2, pct: 0.2 }[unit] || 0;
    const significant = Math.abs(pct) >= 5 && Math.abs(diff) >= minAbs;
    const better = lowerIsBetter ? diff < 0 : diff > 0;
    const deltaStr = `${sign}${fmtVal(diff, unit)} (${sign}${pct.toFixed(1)}%${significant ? (better ? ' better' : ' worse') : ''})`;
    rows.push([
      label,
      `${fmtVal(sA.median, unit)} (${fmtVal(sA.min, unit)}–${fmtVal(sA.max, unit)})`,
      `${fmtVal(sB.median, unit)} (${fmtVal(sB.min, unit)}–${fmtVal(sB.max, unit)})`,
      deltaStr,
      `${Number.isFinite(loadA.median) ? loadA.median.toFixed(0) : '-'}% / ${Number.isFinite(loadB.median) ? loadB.median.toFixed(0) : '-'}%`,
    ]);
  }
  return `Alternating comparison (${roundsA.length} rounds, AB/BA counterbalanced):\n\n` + padTable(rows);
}

// ---------- CLI entry ----------
export async function runBench(argv = process.argv.slice(2)) {
  const opts = parseBenchArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return { help: true };
  }

  const archiveDir = await ensureArchive(opts);
  const tStart = performance.now();

  if (opts.compare) {
    const roundsA = [];
    const roundsB = [];
    const perRoundOpts = { ...opts, runs: Math.min(opts.runs, 3) };
    for (let r = 0; r < opts.rounds; r++) {
      // Counterbalance order: AB, BA, AB, ...
      const order = r % 2 === 0
        ? [['A', opts.compare, roundsA], ['B', opts.appDir, roundsB]]
        : [['B', opts.appDir, roundsB], ['A', opts.compare, roundsA]];
      for (const [, dir, bucket] of order) {
        bucket.push(await runBenchmarkOnce(dir, archiveDir, perRoundOpts));
      }
    }
    const elapsedSec = Math.round((performance.now() - tStart) / 100) / 10;
    const payload = { archiveDir, rounds: opts.rounds, elapsedSec, baseline: roundsA, candidate: roundsB };
    if (opts.json) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(formatComparison('Baseline', 'Current', roundsA, roundsB));
      console.log(`\nCompleted in ${elapsedSec} s.`);
    }
    return payload;
  }

  const report = await runBenchmarkOnce(opts.appDir, archiveDir, opts);
  report.elapsedSec = Math.round((performance.now() - tStart) / 100) / 10;
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatReport(report));
    console.log(`\nCompleted in ${report.elapsedSec} s.`);
  }
  return report;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  let invoked;
  let selfPath;
  try { invoked = fs.realpathSync(process.argv[1]); } catch { invoked = path.resolve(process.argv[1]); }
  try { selfPath = fs.realpathSync(fileURLToPath(import.meta.url)); } catch { selfPath = path.resolve(fileURLToPath(import.meta.url)); }
  return process.platform === 'win32' ? invoked.toLowerCase() === selfPath.toLowerCase() : invoked === selfPath;
}

if (isMainModule()) {
  runBench().catch((err) => {
    console.error(`Error: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  });
}
