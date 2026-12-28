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
const timed = new Set(['ui-speed-archive.mjs', 'server-pauses.mjs']);
const all = fs.readdirSync(DIR).filter((f) => f.endsWith('.mjs') && !NOT_TESTS.has(f))
  // Timings need a machine to themselves. Ask for this suite by name.
  .filter((f) => !timed.has(f) || want.includes(f.slice(0, -4)) || want.includes(f))
  .filter((f) => !want.length || want.some((w) => f.includes(w))).sort();
// ALEX_TEST_PART=2/6 runs the second of six parts, as on GitHub, where each part has a machine of its own. The longest
// suites go first, each to the part with least to do. Seconds as measured on GitHub Actions; the rest are guessed from the name.
const SECONDS = {
  // Layout audit split by theme across machines (~2 min each).
  'ui-crop-proof': 130, 'ui-crop-mordant': 130, 'ui-crop-legenda': 130, 'ui-crop-engine': 130, 'ui-crop-fairsheet': 130, 'ui-crop-glossa': 130,
  'ui-crop-habitus': 130, 'ui-crop-lucubration': 130, 'ui-crop-selvedge': 130, 'ui-crop-tacet': 130, 'ui-crop-zwischenraum': 130,
  // Cut in halves that share a beginning (helpers/): these were the slowest.
  'ui-pictures-another': 88, 'ui-comes-back-g': 81, 'ui-pictures': 77, 'ui-comes-back-c': 73, 'ui-cloisonne-chosen': 72, 'ui-comes-back-e': 72, 'ui-comes-back-i': 72,
  'ui-graph-planet-books': 70, 'ui-graph-planet-pressed': 70, 'ui-cloisonne-scripts': 69, 'ui-comes-back-a': 69, 'ui-murmuration-under-hand': 67,
  'ui-comes-back-f': 67, 'ui-search-passages': 65, 'ui-search-places': 63, 'ui-pictures-failed': 62, 'ui-pictures-made': 60, 'ui-cloisonne-names': 59,
  'ui-studio-bare': 59, 'ui-rearrange-answers': 57, 'ui-graph-hosted-b': 57, 'ui-pictures-again': 56, 'ui-studio-d': 56, 'ui-graph-names-many': 55,
  'ui-studio-c': 53, 'ui-first-run-adding': 52, 'ui-graph-moved-ten': 52, 'ui-cloisonne-bright': 52, 'ui-first-run': 51, 'ui-murmuration-near': 51,
  'ui-graph-hosted-c': 49, 'ui-graph-moved-many': 48, 'ui-rearrange': 48, 'ui-graph-names-nearer': 48, 'ui-murmuration': 46, 'ui-graph-moved': 45,
  'ui-search': 45, 'ui-comes-back-h': 45, 'ui-comes-back-d': 41, 'ui-first-run-stopping': 37, 'ui-graph-moved-apart': 37, 'ui-rearrange-folded': 37,
  'ui-first-run-looks': 36, 'ui-studio-reads': 25,
  'ui-studio-b': 62, 'ui-graph-names-b': 65, 'ui-graph-names-c': 96, 'ui-library-b': 126, 'ui-library-c': 80,
  'ui-live-changes-b': 39, 'ui-live-changes-c': 42, 'ui-live-changes-d': 81, 'ui-reader-page-c': 90,
  'ui-reader-page-d': 62,
  'ui-pictures-wait': 110, 'ui-graph-pace-b': 110, 'ui-graph-hands-b': 105, 'ui-pictures-kept': 80, 'ui-reader-notes-e': 79, 'ui-reader-notes-d': 65,
  'ui-shelves-c': 61, 'ui-graph-hands-c': 60, 'ui-reader-notes-b': 60, 'ui-reader-notes-c': 60, 'ui-shelves-d': 60, 'ui-shelves-f': 57,
  'ui-reader-sentence-themes': 42, 'ui-shelves-e': 30,
  'ui-graph-names': 130, 'ui-graph-pace': 51, 'ui-studio': 75, 'ui-pictures-asked': 100, 'ui-pictures-asked-b': 96, 'ui-pictures-asked-c': 30, 'ui-shelves-b': 75, 'ui-reader-page-b': 70, 'ui-reader-notes': 85,
  'ui-graph-hands': 78, 'ui-shelves': 79, 'ui-comes-back-b': 130, 'ui-live-changes': 71, 'ui-library': 53,
  'ui-frame': 139, 'ui-research-follows': 97, 'ui-desk-near': 117, 'ui-reader-page-a': 105, 'ui-graph-place': 115,
  'ui-morning-b': 80, 'ui-morning': 60, 'ui-arrange': 81, 'ui-errands': 104, 'ui-waiting': 102,
  'ui-still-themes': 101, 'ui-still': 99, 'ui-calibre': 56, 'ui-cloisonne-enamel': 90, 'ui-composed-whose': 97, 'ui-evening-by-ear': 47,
  'ui-graph-planet-routes': 93, 'ui-proposed': 93, 'ui-check-list': 49, 'ui-notes-kept': 51, 'ui-walk-graph': 82, 'ui-aloud': 81, 'ui-writing-stays': 81,
  'import-security': 80, 'ui-adding': 80, 'ui-ask': 79, 'ui-graph-years': 78, 'ui-said-library': 78, 'ui-reader-sentence': 41, 'ui-graph-words': 73,
  'ui-obsidian-everything': 73, 'ui-templates': 73, 'ui-reader-visit': 70, 'ui-desk-citing': 68, 'ui-start': 66, 'ui-morning-marks': 65,
  'ui-people': 65, 'ui-text-on-demand': 64, 'ui-graph-past': 58, 'ui-desk-press': 61, 'ui-desk-backup': 60, 'ui-graph-hosted-a': 60, 'ui-scholar-evidence': 60,
  'ui-desk-sources': 59, 'ui-notes': 59, 'ui-desk-suggesting': 56, 'ui-only-page': 56, 'ui-reader-returns': 56, 'ui-still-waiting': 56, 'ui-daybook': 54, 'ui-openings': 58, 'ui-openings-studio': 35,
  'ui-details': 53, 'ui-kept': 53, 'ui-reader-long': 52, 'ui-a11y': 51, 'ui-desk-pictures': 51, 'ui-guide': 50, 'ui-said-reader': 50,
  'ui-scale': 48, 'ui-agents-see': 47, 'ui-two': 45, 'ui-desk-bring-in': 43, 'ui-first-book': 42,
  'ui-said-studio': 41, 'ui-aloud-draft': 40, 'ui-graph-days': 38, 'ui-note-follows': 38, 'ui-composed': 37, 'ui-desk-questions': 37, 'ui-desk-quoting': 37,
  'ui-target': 37, 'ui-writing-days': 37, 'ui-desk-table': 36, 'speed-budget': 34, 'ui-graph-titles': 34, 'ui-unsent': 34, 'ui-agents-own': 33,
  'ui-first-line-mark': 33, 'ui-said-journey': 33, 'ui-said-notes': 33, 'ui-said-agents': 29, 'ui-obsidian-canvas': 28, 'ui-walk-library': 28,
  'notes-overwrite': 27, 'studio-draft': 27, 'ui-graph-picture': 27, 'ui-graph-night': 26, 'ui-two-versions': 26, 'ui-reader-blocks': 25, 'ui-word-lookup': 25,
  'agents-closed-names': 24, 'self-check': 24, 'ui-faces': 24, 'ui-said-answers': 24, 'data-copies-private': 23, 'ui-first-weeks': 23, 'ui-graph-rest-a': 23,
  'ui-reader-pdf': 23, 'ui-reader-scripts': 23, 'connections-while-writing': 22, 'ui-library-import': 22, 'ui-movein': 22,
  'ui-walk-reader': 22, 'agents-private-many': 21, 'reader-set': 21, 'ui-agents-walk': 21, 'ui-words': 21, 'look': 20, 'ui-ask-in-sight': 20,
  'ui-walk-themes-a': 20, 'ui-said-within': 19, 'ui-walk-memory': 19, 'agents-private': 18, 'ui-any-day': 18, 'ui-direction': 18,
  'ui-walk-shell': 18, 'durability': 17, 'export-pdf-resilience': 17, 'ui-read-far': 17, 'ui-search-finds': 17, 'ui-sheet': 17,
  'connections-candidates': 16, 'data-large-library': 16, 'self-check-plain': 16, 'connections-look': 15, 'ui-said-choices': 15, 'ui-walk-studio': 15,
  'self-check-books': 14, 'ui-a11y-foundation': 14, 'ui-marks-of-a-day': 14, 'ui-obsidian-embeds': 14, 'ui-reader-plate': 14, 'ui-walk-ask-arrange': 14,
  'agents-errands': 13, 'connections-linked-notes': 13, 'data-sync-two-computers': 13, 'data-two-rules': 13, 'graph-real': 13, 'ui-graph-rest-b': 13,
  'ui-web-import': 13, 'harness': 12, 'self-check-spoiled': 12, 'ui-high-contrast': 12, 'ui-reader-goto': 12, 'reader-two-windows': 11, 'security': 11,
  'server-still': 11, 'studio-editor': 11, 'ui-graph-planet-names': 11, 'ui-walk-themes-b': 11, 'data-cold-index': 10, 'notes-choose': 10,
  'self-check-backups': 10, 'ui-menu': 10, 'ui-obsidian-blocks': 10, 'agents-external-mcp': 9, 'api': 9, 'data-events': 9, 'notes-inner-folder': 9,
  'notes-any-steps': 33, 'notes-moved-outside': 9, 'self-check-history': 9, 'ui-copy-citation': 9, 'ui-reader-ocr': 9, 'data-graph-notes': 8, 'import-highlights': 8, 'notes-cells': 8,
  'scholar-scale': 8, 'ui-graph-programs': 8, 'ui-mac-keys': 8, 'data-graph-cache': 7, 'export-page-full': 7, 'seed': 7, 'ui-about': 7, 'desktop-archives': 6,
  'export-preview': 6, 'import-pdf-from-right': 6, 'manuscripts': 6, 'ui-all-days': 6, 'ui-reader-readings': 6, 'bench': 5, 'data-history-names': 5,
  'data-whose-change': 5, 'export-tables': 5, 'notes-api': 5, 'studio-footnotes': 5, 'suggestions': 5, 'ui-mentions': 5, 'ui-obsidian-math-mermaid': 5,
  'agents-conversations': 4, 'agents-rearrange': 4, 'agents-two': 4, 'check': 4, 'data-history-restore-safety': 4, 'export-pdf': 4, 'land': 4,
  'mordant-shelf': 4, 'notes-outline': 4, 'self-check-gone': 4, 'ui-chosen': 3, 'ui-formula': 3, 'ui-theme-details': 3, 'ui-note-headings': 1,
};
const cost = (f) => SECONDS[f.slice(0, -4)] || (f.startsWith('ui-') ? 20 : 2);
const [, part, parts] = (/^(\d{1,2})\/(\d{1,2})$/.exec(process.env.ALEX_TEST_PART || '1/1') || []).map(Number);
if (!(part >= 1 && part <= parts)) { console.log('ALEX_TEST_PART looks like 2/4'); process.exit(2); }
const deal = Array.from({ length: parts }, () => ({ sum: 0, suites: [] }));
// Halves of one suite want the same things of a machine, so they go to different ones while others have about as little to do.
const parent = (f) => f.slice(0, -4).replace(/-[^-]*$/, ''), kin = (a, b) => (parent(a) === parent(b) && parent(a) !== 'ui') || parent(a) === b.slice(0, -4) || parent(b) === a.slice(0, -4);
const full = (part, f) => part.sum + (part.suites.some((g) => kin(f, g)) ? 40 : 0);
for (const f of all.sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) { const least = deal.reduce((x, y) => (full(y, f) < full(x, f) ? y : x)); least.sum += cost(f); least.suites.push(f); }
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
      if (!ok || timed.has(file)) console.log(out.trim());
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
