// Runs every test file, several at a time, and prints one line each. Full output only for failures.
//   node tests/run.mjs [name ...]   ALEX_TEST_JOBS=<n> changes how many run together (default 4)
//   node tests/run.mjs --list       names what it would run, and runs nothing
//   node tests/run.mjs --repeat 50  runs the selected suites 50 times and reports any flakes
//   node tests/run.mjs --report out.json  writes per-suite run/failure counts and failing check names
// Many worktrees share one computer, so all runs together run at most one suite for every four cores at once
// (ALEX_TEST_PLACES); the others wait for a place.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { failingChecksOf } from '../scripts/sweep-report.mjs';
import { leftUndone } from './helpers/every-check.mjs';
import {
  DEFAULT_BROWSER_PLACES,
  DEFAULT_MAX_COMMIT_RATIO,
  DEFAULT_MIN_FREE_BYTES,
  createResourceGuard,
  createSlotQueue,
  isBrowserSuite,
} from './helpers/run-guard.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(DIR, '..');
// Helpers, a capture tool, and the one suite that spends real agent calls.
const NOT_TESTS = new Set(['run.mjs', 'ui-harness.mjs', 'ear.mjs', 'ui-capture.mjs', 'ui-summon-live.mjs', 'narrow.mjs']);
let listOnly = false;
let repeat = 1;
let reportPath = '';
const want = [];
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === '--list') listOnly = true;
  else if (arg === '--repeat') {
    const raw = process.argv[++i];
    repeat = Number(raw);
    if (!Number.isInteger(repeat) || repeat < 1) { console.log('--repeat expects a positive integer'); process.exit(2); }
  } else if (arg.startsWith('--repeat=')) {
    const raw = arg.slice('--repeat='.length);
    repeat = Number(raw);
    if (!Number.isInteger(repeat) || repeat < 1) { console.log('--repeat expects a positive integer'); process.exit(2); }
  } else if (arg === '--report') {
    reportPath = process.argv[++i] || '';
    if (!reportPath) { console.log('--report expects a file path'); process.exit(2); }
  } else if (arg.startsWith('--report=')) {
    reportPath = arg.slice('--report='.length);
    if (!reportPath) { console.log('--report expects a file path'); process.exit(2); }
  } else {
    want.push(arg);
  }
}
const all = fs.readdirSync(DIR).filter((f) => f.endsWith('.mjs') && !NOT_TESTS.has(f))
  .filter((f) => !want.length || want.some((w) => f.includes(w))).sort();
// ALEX_TEST_PART=2/6 runs the second of six parts, for GitHub, where each part has a machine of its own. The longest
// suites go first, each to the part with least to do. Seconds as measured on GitHub Actions; the rest are guessed from the name.
const SECONDS = {
  'ui-reader-notes': 177, 'ui-live-changes': 165, 'ui-library': 148, 'ui-shelves-b': 145, 'ui-shelves': 130,
  'ui-comes-back-a': 115, 'ui-comes-back-b': 110, 'ui-reader-page-b': 126, 'ui-studio': 125, 'ui-rearrange': 119, 'ui-reader-page-a': 106, 'ui-frame': 105,
  'ui-graph-words': 94, 'ui-graph-hosted-b': 90, 'ui-desk-near': 77, 'ui-notes': 71, 'ui-first-run': 69,
  'ui-walk-graph': 68, 'ui-graph-pace': 67, 'ui-writing-stays': 67, 'ui-search': 66, 'ui-check-list': 64,
  'ui-still': 62, 'ui-still-themes': 75, 'ui-details': 59, 'ui-templates': 59, 'ui-adding': 57, 'ui-scholar-evidence': 55,
  'ui-text-on-demand': 53, 'ui-notes-kept': 52, 'ui-desk-sources': 50, 'ui-desk-press': 48, 'ui-ask': 48,
  'ui-arrange': 48, 'ui-morning': 46, 'ui-graph-planet-routes': 44, 'ui-said-library': 44, 'ui-discoveries': 43,
  'ui-a11y': 42, 'ui-daybook': 41, 'ui-desk-citing': 37, 'ui-agents-memory': 35, 'ui-unsent': 35, 'ui-composed': 34,
  'ui-graph-hosted-a': 33, 'ui-desk-suggesting': 33, 'ui-scale': 32, 'ui-walk-reader': 31, 'ui-aloud': 30,
  'ui-kept': 30, 'notes-overwrite': 30, 'ui-desk-pictures': 29, 'ui-start': 28, 'ui-graph-place': 27,
  'ui-walk-themes-a': 27, 'ui-discovery-reply': 27, 'ui-agents-see': 25, 'ui-discoveries-notes': 25,
  'ui-ask-in-sight': 24, 'ui-web-import': 23, 'look': 23, 'import-security': 22, 'graph-real': 21,
  'export-pdf-resilience': 18, 'self-check': 18, 'ui-walk-shell': 17, 'ui-walk-library': 17, 'ui-direction': 17,
  'ui-all-days': 17, 'ui-graph-rest-a': 17, 'ui-desk-table': 16, 'ui-first-line-mark': 16, 'connections-routes': 16,
  'ui-walk-ask-arrange': 16, 'data-large-library': 16, 'durability': 15, 'ui-two-versions': 15, 'ui-desk-backup': 15,
  'ui-reader-ocr': 14, 'ui-library-import': 14, 'studio-draft': 14, 'speed-budget': 14, 'ui-copy-citation': 13,
  'connections-while-writing': 13, 'connections-candidates': 13, 'data-sync-two-computers': 13, 'ui-movein': 12,
  'ui-walk-themes-b': 12, 'ui-obsidian-blocks': 12, 'ui-sheet': 12, 'desktop-archives': 12, 'ui-walk-studio': 12,
  'ui-walk-memory': 12, 'ui-mac-keys': 11, 'ui-about': 11, 'security': 10, 'ui-a11y-foundation': 10,
  'ui-obsidian-canvas': 10, 'data-copies-private': 10, 'scholar-scale': 10, 'harness': 10, 'data-graph-cache': 9,
  'ui-menu': 9, 'ui-graph-programs': 8, 'import-pdf-from-right': 8, 'server-still': 8, 'ui-obsidian-embeds': 8,
  'api': 8, 'connections-linked-notes': 7, 'seed': 7, 'data-graph-notes': 6, 'reader-set': 5, 'agents-external-mcp': 5,
  'import-highlights': 5, 'export-routes': 5, 'export-pdf': 5,
};
const cost = (f) => SECONDS[f.slice(0, -4)] || (f.startsWith('ui-') ? 20 : 2);
const [, part, parts] = (/^(\d{1,2})\/(\d{1,2})$/.exec(process.env.ALEX_TEST_PART || '1/1') || []).map(Number);
if (!(part >= 1 && part <= parts)) { console.log('ALEX_TEST_PART looks like 2/4'); process.exit(2); }
const deal = Array.from({ length: parts }, () => ({ sum: 0, suites: [] }));
for (const f of all.sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) { const least = deal.reduce((x, y) => (y.sum < x.sum ? y : x)); least.sum += cost(f); least.suites.push(f); }
const { suites } = deal[part - 1];
if (listOnly) { console.log(suites.join('\n')); process.exit(0); }

// A place is a file naming the run that holds it, for as long as one suite takes. One left behind by a run that has
// gone, or older than a suite may take, is free, so a wait always ends.
const LONGEST = 300000;
const generalPlaces = createSlotQueue({
  dir: process.env.ALEX_TEST_PLACES_DIR || path.join(os.tmpdir(), 'alexandria-test-places'),
  limit: Math.max(1, Number(process.env.ALEX_TEST_PLACES) || Math.max(4, Math.round(os.cpus().length / 4))),
  staleMs: LONGEST + 60000,
  label: 'suites',
});
const browserPlaces = createSlotQueue({
  dir: process.env.ALEX_TEST_BROWSER_PLACES_DIR || path.join(os.tmpdir(), 'alexandria-browser-places'),
  limit: Math.max(1, Number(process.env.ALEX_TEST_BROWSER_PLACES) || DEFAULT_BROWSER_PLACES),
  staleMs: LONGEST + 60000,
  label: 'browser suites',
});
const hasMinFree = process.env.ALEX_TEST_MIN_FREE_GB !== undefined && process.env.ALEX_TEST_MIN_FREE_GB !== '';
const minFreeEnv = hasMinFree ? Number(process.env.ALEX_TEST_MIN_FREE_GB) : NaN;
const hasMaxCommit = process.env.ALEX_TEST_MAX_COMMIT_PCT !== undefined && process.env.ALEX_TEST_MAX_COMMIT_PCT !== '';
const maxCommitEnv = hasMaxCommit ? Number(process.env.ALEX_TEST_MAX_COMMIT_PCT) : NaN;
const hasMaxWait = process.env.ALEX_TEST_MAX_WAIT_MS !== undefined && process.env.ALEX_TEST_MAX_WAIT_MS !== '';
const maxWaitEnv = hasMaxWait ? Number(process.env.ALEX_TEST_MAX_WAIT_MS) : NaN;
const resourceGuard = createResourceGuard({
  minFreeBytes: Number.isFinite(minFreeEnv) && minFreeEnv >= 0
    ? Math.round(minFreeEnv * 1024 ** 3)
    : Math.min(DEFAULT_MIN_FREE_BYTES, Math.floor(os.totalmem() * 0.5)),
  maxCommitRatio: Number.isFinite(maxCommitEnv) && maxCommitEnv >= 0
    ? maxCommitEnv / 100
    : DEFAULT_MAX_COMMIT_RATIO,
  ...(Number.isFinite(maxWaitEnv) && maxWaitEnv > 0 ? { maxWaitMs: maxWaitEnv } : {}),
});
const releasePlaces = () => { browserPlaces.releaseAll(); generalPlaces.releaseAll(); resourceGuard.stopSampling(); };
process.on('exit', releasePlaces);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { releasePlaces(); process.exit(sig === 'SIGINT' ? 130 : 143); });
if (!process.env.CI) resourceGuard.startSampling();

const seeded = spawnSync(process.execPath, [path.join(APP, 'scripts', 'seed.mjs')], { encoding: 'utf8' });
if (seeded.status !== 0) { console.log(seeded.stdout + seeded.stderr); process.exit(1); }

const run = (file, round = 1) => new Promise((resolve) => {
  const t = Date.now(); let out = '';
  const p = spawn(process.execPath, [path.join(DIR, file)], { cwd: APP });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => {
    out += '\nTimed out after 5 minutes.\n';
    try { p.kill(); } catch {}
    setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 5000).unref();
  }, LONGEST);
  p.on('close', (code) => { clearTimeout(timer);
    const ms = Date.now() - t;
    let ok = code === 0 && !/^FAIL[: ]/m.test(out);
    const undone = ok ? leftUndone(fs.readFileSync(path.join(DIR, file), 'utf8'), out) : [];
    if (undone.length) {
      ok = false;
      out += undone.map((what) => `\nFAIL: did not run: ${what}`).join('');
    }
    if (repeat === 1 || !ok) {
      const prefix = repeat > 1 ? `[${round}/${repeat}] ` : '';
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${prefix}${file} ${(ms / 1000).toFixed(1)}s`);
      if (!ok) console.log(out.trim());
    }
    resolve({ ok, ms, failingChecks: ok ? [] : failingChecksOf(out, code) }); });
});

const jobs = Math.max(1, Number(process.env.ALEX_TEST_JOBS) || 4);
let failed = 0;
const stats = new Map(suites.map((f) => [f, { passes: 0, fails: 0, sumMs: 0, maxMs: 0, failingChecks: Object.create(null) }]));

function writeReport() {
  if (!reportPath) return;
  const abs = path.resolve(reportPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const payload = {
    part: `${part}/${parts}`,
    repeat,
    suites: [...stats.entries()].map(([suite, s]) => ({
      suite,
      runs: s.passes + s.fails,
      failures: s.fails,
      failingChecks: { ...s.failingChecks },
    })),
  };
  const tmp = `${abs}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, abs);
}

for (let round = 1; round <= repeat; round++) {
  const queue = suites.slice();
  const worker = async () => {
    while (queue.length) {
      const file = queue.shift();
      let browserPlace = null;
      let place = null;
      try {
        if (!process.env.CI) {
          if (isBrowserSuite(file, DIR)) browserPlace = await browserPlaces.acquire();
          place = await generalPlaces.acquire();
          await resourceGuard.waitForResources();
        }
        const { ok, ms, failingChecks } = await run(file, round);
        const st = stats.get(file);
        st.sumMs += ms;
        if (ms > st.maxMs) st.maxMs = ms;
        if (ok) st.passes++;
        else {
          st.fails++;
          failed++;
          for (const name of failingChecks) st.failingChecks[name] = (st.failingChecks[name] || 0) + 1;
        }
        writeReport();
      } finally {
        if (place) generalPlaces.release(place);
        if (browserPlace) browserPlaces.release(browserPlace);
      }
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  if (repeat > 1) {
    const roundFails = [...stats.values()].reduce((n, s) => n + s.fails, 0);
    console.log(`round ${round}/${repeat} complete (total failures so far: ${roundFails})`);
  }
}
writeReport();

if (repeat > 1) {
  for (const [f, s] of stats.entries()) {
    const total = s.passes + s.fails;
    const tag = s.fails === 0 ? 'ok   ' : (s.passes === 0 ? 'FAIL ' : 'FLAKY');
    const avg = (s.sumMs / total / 1000).toFixed(1);
    const max = (s.maxMs / 1000).toFixed(1);
    console.log(`${tag} ${f} ${s.passes}/${total} (avg ${avg}s, max ${max}s)`);
  }
  console.log(`${suites.length} suites x ${repeat} runs (${suites.length * repeat} total), failed: ${failed}`);
} else {
  console.log(`${suites.length} suites, failed: ${failed}`);
}
process.exit(failed ? 1 : 0);
