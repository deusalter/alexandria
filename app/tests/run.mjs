// Runs every test file, several at a time, and prints one line each. Full output only for failures.
//   node tests/run.mjs [name ...]   ALEX_TEST_JOBS=<n> changes how many run together (default 4)
//   node tests/run.mjs --list       names what it would run, and runs nothing
// Many worktrees share one computer, so at most three full runs (ALEX_TEST_RUNS) go at once; others wait their turn.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(DIR, '..');
// Helpers, a capture tool, and the one suite that spends real agent calls.
const NOT_TESTS = new Set(['run.mjs', 'ui-harness.mjs', 'ui-capture.mjs', 'ui-summon-live.mjs']);
const want = process.argv.slice(2).filter((a) => a !== '--list');
const all = fs.readdirSync(DIR).filter((f) => f.endsWith('.mjs') && !NOT_TESTS.has(f))
  .filter((f) => !want.length || want.some((w) => f.includes(w))).sort();
// ALEX_TEST_PART=2/4 runs the second of four parts, for GitHub, where each part has a machine of its own. The longest
// suites go first, each to the part with least to do. Seconds as measured there; the rest are guessed from the name.
const SECONDS = { 'ui-walk-graph': 110, 'ui-graph-rest': 90, 'ui-arrange': 75, 'ui-walk-shell': 55, 'ui-walk-reader': 54, 'ui-walk-ask-arrange': 52, 'ui-reader-notes': 44, 'graph-real': 40 };
const cost = (f) => SECONDS[f.slice(0, -4)] || (f.startsWith('ui-') ? 35 : 10);
const [, part, parts] = (/^(\d{1,2})\/(\d{1,2})$/.exec(process.env.ALEX_TEST_PART || '1/1') || []).map(Number);
if (!(part >= 1 && part <= parts)) { console.log('ALEX_TEST_PART looks like 2/4'); process.exit(2); }
const deal = Array.from({ length: parts }, () => ({ sum: 0, suites: [] }));
for (const f of all.sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) { const least = deal.reduce((x, y) => (y.sum < x.sum ? y : x)); least.sum += cost(f); least.suites.push(f); }
const { suites } = deal[part - 1];
if (process.argv.includes('--list')) { console.log(suites.join('\n')); process.exit(0); }

// A turn is a file naming the process that holds it. One left behind by a process that has gone, or older than
// 15 minutes, is free. After three minutes a waiting run goes ahead without a turn, so nothing can block it for good.
async function takeTurn() {
  if (want.length || process.env.CI) return;
  const dir = path.join(os.tmpdir(), 'alexandria-test-runs'); fs.mkdirSync(dir, { recursive: true });
  const count = Math.max(1, Number(process.env.ALEX_TEST_RUNS) || 3); const began = Date.now(); let told = false;
  const isFree = (file) => { try {
    const { mtimeMs } = fs.statSync(file); const pid = Number(fs.readFileSync(file, 'utf8'));
    if (Date.now() - mtimeMs > 15 * 60000) return true;
    if (!pid) return Date.now() - mtimeMs > 5000;
    process.kill(pid, 0); return false;
  } catch (e) { return e.code === 'ESRCH'; } };
  while (Date.now() - began < 180000) {
    for (let i = 0; i < count; i++) {
      const file = path.join(dir, `turn-${i}`);
      // Either step can lose to another run doing the same; then this turn is not ours.
      try { if (fs.existsSync(file) && isFree(file)) fs.rmSync(file, { force: true });
        fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); } catch { continue; }
      process.on('exit', () => { try { if (fs.readFileSync(file, 'utf8') === String(process.pid)) fs.rmSync(file); } catch { /* already gone */ } });
      if (told) console.log(`started after ${Math.round((Date.now() - began) / 1000)}s`);
      return;
    }
    if (!told) { told = true; console.log(`waiting: ${count} other test runs are going on this computer`); }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log('waited three minutes, going ahead');
}
await takeTurn();

const seeded = spawnSync(process.execPath, [path.join(APP, 'scripts', 'seed.mjs')], { encoding: 'utf8' });
if (seeded.status !== 0) { console.log(seeded.stdout + seeded.stderr); process.exit(1); }

const run = (file) => new Promise((resolve) => {
  const t = Date.now(); let out = '';
  const p = spawn(process.execPath, [path.join(DIR, file)], { cwd: APP });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => { out += '\nTimed out after 5 minutes.'; p.kill(); }, 300000);
  p.on('close', (code) => { clearTimeout(timer);
    const ok = code === 0 && !/^FAIL /m.test(out);
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${file} ${((Date.now() - t) / 1000).toFixed(1)}s`);
    if (!ok) console.log(out.trim());
    resolve(ok); });
});

const queue = suites.slice(); let failed = 0;
const worker = async () => { while (queue.length) if (!(await run(queue.shift()))) failed++; };
await Promise.all(Array.from({ length: Number(process.env.ALEX_TEST_JOBS) || 4 }, worker));
console.log(`${suites.length} suites, failed: ${failed}`);
process.exit(failed ? 1 : 0);
