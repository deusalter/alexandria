// Runs every test file, several at a time, and prints one line each. Full output only for failures.
//   node tests/run.mjs [name ...]   ALEX_TEST_JOBS=<n> changes how many run together (default 4)
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(DIR, '..');
// Helpers, a capture tool, and the one suite that spends real agent calls.
const NOT_TESTS = new Set(['run.mjs', 'ui-harness.mjs', 'ui-capture.mjs', 'ui-summon-live.mjs']);
const want = process.argv.slice(2);
const suites = fs.readdirSync(DIR).filter((f) => f.endsWith('.mjs') && !NOT_TESTS.has(f))
  .filter((f) => !want.length || want.some((w) => f.includes(w)));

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
