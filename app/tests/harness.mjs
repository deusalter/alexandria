#!/usr/bin/env node
// The tests' own machinery: the parts GitHub runs hold every suite once, and waits hold out on its slow machines.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aggregateReports, failingChecksOf, formatSweepMarkdown } from '../scripts/sweep-report.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} — ${e.message}`); } };
const node = (args, env) => new Promise((done) => { let out = ''; const p = spawn(process.execPath, args, { cwd: DIR, env: { ...process.env, ALEX_TEST_PART: '', ...env } });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; }); p.on('close', (code) => done({ code, out: out.trim() })); });
const list = async (part) => { const { code, out } = await node(['run.mjs', '--list'], { ALEX_TEST_PART: part }); assert.equal(code, 0, out); return out.split(/\r?\n/).filter(Boolean); };

await check('four and six parts together hold every suite exactly once', async () => {
  for (const n of [4, 6]) {
    const reqs = ['', ...Array.from({ length: n }, (_, i) => `${i + 1}/${n}`)];
    const [all, ...parts] = await Promise.all(reqs.map(list));
    assert.ok(all.includes('harness.mjs') && all.length > 40);
    assert.ok(parts.every((p) => p.length));
    assert.deepEqual(parts.flat().sort(), all.sort());
  }
});
await check('a part that makes no sense is refused', async () => {
  for (const { code, out } of await Promise.all(['0/4', '5/4', '1.5/4', '1/Infinity', '1/2.5', '2/4/9', 'two', '-1/4'].map((p) => node(['run.mjs', '--list'], { ALEX_TEST_PART: p })))) {
    assert.equal(code, 2, out); assert.match(out, /looks like 2\/4/);
  }
});
await check('--repeat runs a suite the requested number of times and rejects invalid counts', async () => {
  for (const bad of ['0', '-2', '1.5', 'abc', '']) {
    const { code, out } = await node(['run.mjs', `--repeat=${bad}`, 'old-archive.mjs'], { CI: '1' });
    assert.equal(code, 2, out);
    assert.match(out, /positive integer/);
  }
  // CI=1 skips shared-computer places so a nested run inside harness.mjs cannot deadlock when ALEX_TEST_PLACES=1.
  const { code, out } = await node(['run.mjs', '--repeat', '3', 'old-archive.mjs'], { CI: '1' });
  assert.equal(code, 0, out);
  assert.match(out, /ok\s+old-archive\.mjs 3\/3 \(avg /);
  assert.match(out, /1 suites x 3 runs \(3 total\), failed: 0/);
});

await check('--report writes suite run counts and sweep-report builds one Markdown table', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-sweep-test-'));
  try {
    const repPath = path.join(tmp, 'p1-b1.json');
    const { code, out } = await node(['run.mjs', '--repeat', '2', '--report', repPath, 'old-archive.mjs'], { CI: '1' });
    assert.equal(code, 0, out);
    const data = JSON.parse(fs.readFileSync(repPath, 'utf8'));
    assert.deepEqual(data.suites, [{ suite: 'old-archive.mjs', runs: 2, failures: 0, failingChecks: {} }]);

    const agg = aggregateReports([
      data,
      {
        part: '1/6',
        repeat: 2,
        suites: [
          { suite: 'old-archive.mjs', runs: 2, failures: 0, failingChecks: {} },
          { suite: 'ui-sample.mjs', runs: 2, failures: 1, failingChecks: { 'first | check': 1 } },
        ],
      },
      {
        part: '1/6',
        repeat: 2,
        suites: [
          { suite: 'ui-sample.mjs', runs: 2, failures: 2, failingChecks: { 'first | check': 2, 'second check': 1 } },
        ],
      },
    ]);
    assert.equal(agg.totalRuns, 8);
    assert.equal(agg.totalFailures, 3);
    assert.equal(agg.rows[0].suite, 'ui-sample.mjs');
    const { markdown, ok } = formatSweepMarkdown(agg, { expectedShards: 3, expectedRuns: 4 });
    assert.equal(ok, false);
    assert.match(markdown, /\| Suite \| Runs \| Failures \| Failing check \|/);
    assert.match(markdown, /\| `ui-sample\.mjs` \| 4 \| 3 \| first \\\| check \(3\); second check \|/);
    assert.match(markdown, /\| `old-archive\.mjs` \| 4 \| 0 \| — \|/);

    // CLI mode writes summary file and exits 0 when all shards pass.
    const summaryDir = path.join(tmp, 'clean');
    fs.mkdirSync(summaryDir, { recursive: true });
    fs.copyFileSync(repPath, path.join(summaryDir, 'a.json'));
    const sumFile = path.join(tmp, 'summary.md');
    const cli = await node(['../scripts/sweep-report.mjs', summaryDir, '--expected-shards', '1', '--expected-runs', '2', '--summary', sumFile], {});
    assert.equal(cli.code, 0, cli.out);
    assert.match(fs.readFileSync(sumFile, 'utf8'), /\| `old-archive\.mjs` \| 2 \| 0 \| — \|/);

    // Missing shard fails loudly.
    const miss = await node(['../scripts/sweep-report.mjs', summaryDir, '--expected-shards', '2', '--expected-runs', '2'], {});
    assert.equal(miss.code, 1, miss.out);
    assert.match(miss.out, /received 1 of 2 shard reports/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check('failingChecksOf extracts check names, timeouts, and crash errors', () => {
  assert.deepEqual(
    failingChecksOf('PASS one\nFAIL: first check — expected 1\nFAIL second check — timeout\nfailed: 2\n', 1),
    ['first check', 'second check']
  );
  assert.deepEqual(failingChecksOf('Timed out after 5 minutes.', null), ['Timed out after 5 minutes']);
  assert.deepEqual(
    failingChecksOf('Timed out after 5 minutes.FAIL planet: choosing, following, coming back, keys — closed\n', null),
    ['planet: choosing, following, coming back, keys (timed out)']
  );
  assert.deepEqual(failingChecksOf('TypeError: boom\n    at x.mjs:1:1', 1), ['TypeError: boom']);
  assert.deepEqual(failingChecksOf('', 1), ['exit 1']);
});

await check('sweep workflow is manual-only, never cancels siblings, and caps at 12 machines', () => {
  const ymlPath = path.resolve(DIR, '..', '..', '.github', 'workflows', 'sweep.yml');
  if (!fs.existsSync(ymlPath)) return; // sparse checkout in ci.yml only checks out app/ and .githooks
  const yml = fs.readFileSync(ymlPath, 'utf8');
  assert.match(yml, /\bworkflow_dispatch:/);
  assert.doesNotMatch(yml, /^\s*(push|pull_request|schedule):/m);
  assert.doesNotMatch(yml, /cancel-in-progress:\s*true/);
  assert.match(yml, /fail-fast:\s*false/);
  const mp = /max-parallel:\s*(\d+)/.exec(yml);
  assert.ok(mp && Number(mp[1]) >= 1 && Number(mp[1]) <= 12, 'max-parallel must be between 1 and 12');
  const tm = /timeout-minutes:\s*(\d+)/.exec(yml);
  assert.ok(tm && Number(tm[1]) >= 120, 'sweep job timeout-minutes must cover 10 rounds of the slowest shard');
});

// Each wait is given 0.3 s for something that takes 1 s.
const waits = `import { launchBrowser, waitForCondition } from './ui-harness.mjs';
const browser = await launchBrowser(); let page; const short = { timeout: 300 };
const late = () => page.setContent('<p>now</p><script>setTimeout(() => { const b = document.createElement("button"); b.textContent = "late"; document.body.append(b); window.late = 1; }, 1000)</script>');
const said = {};
for (const [name, wait] of Object.entries({
  selector: () => page.waitForSelector('button', short), function: () => page.waitForFunction(() => window.late, null, short),
  click: () => page.locator('button').click(short), locator: () => page.locator('button').waitFor(short),
  condition: () => waitForCondition(() => page.evaluate(() => window.late), 'late', 300) })) {
  page = await browser.newPage(); await late(); said[name] = await wait().then(() => 'held out', () => 'gave up');
}
await browser.close(); console.log(Object.values(said).join());`;
await check('waits hold out on GitHub, and give up when told to on your computer', async () => {
  const [there, here] = await Promise.all([{ CI: 'true' }, { CI: '' }].map((env) => node(['--input-type=module', '-e', waits], env)));
  assert.equal(there.out, Array(5).fill('held out').join());
  assert.equal(here.out, Array(5).fill('gave up').join());
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
