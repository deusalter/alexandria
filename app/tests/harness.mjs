#!/usr/bin/env node
// The tests' own machinery: the parts GitHub runs hold every suite once, and waits hold out on its slow machines.
import { isInsideTempDir } from './helpers/test-app-data.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aggregateReports, failingChecksOf, formatSweepMarkdown } from '../scripts/sweep-report.mjs';
import {
  DEFAULT_BROWSER_PLACES,
  DEFAULT_MAX_COMMIT_RATIO,
  createResourceGuard,
  createSlotQueue,
  isBrowserSuite,
  readWindowsCommittedMemory,
} from './helpers/run-guard.mjs';
import { checksNamedIn, leftUndone } from './helpers/every-check.mjs';
import { createRunner } from './ui-harness.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} — ${e.message}`); } };
const node = (args, env) => new Promise((done) => { let out = ''; const p = spawn(process.execPath, args, { cwd: DIR, env: { ...process.env, ALEX_TEST_PART: '', ...env } });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; }); p.on('close', (code) => done({ code, out: out.trim() })); });
const list = async (part) => { const { code, out } = await node(['run.mjs', '--list'], { ALEX_TEST_PART: part }); assert.equal(code, 0, out); return out.split(/\r?\n/).filter(Boolean); };

await check('four, six, eight and twelve parts together hold every suite exactly once', async () => {
  for (const n of [4, 6, 8, 12]) {
    const reqs = ['', ...Array.from({ length: n }, (_, i) => `${i + 1}/${n}`)];
    const [all, ...parts] = await Promise.all(reqs.map(list));
    assert.ok(all.includes('harness.mjs') && all.length > 40);
    assert.ok(parts.every((p) => p.length));
    assert.deepEqual(parts.flat().sort(), all.sort());
  }
});
await check('no suite waits in the page with an async function, whose promise Playwright takes for a yes', async () => {
  const all = fs.readdirSync(DIR, { recursive: true }).filter((f) => f.endsWith('.mjs')), hasty = new RegExp('waitForFunction\\(' + '\\s*async|until\\(p, ' + 'async'); // until(p, ...) hands on to it
  assert.deepEqual(all.filter((f) => hasty.test(fs.readFileSync(path.join(DIR, f), 'utf8'))), [], 'use waitInPage from ui-harness.mjs');
});
await check('a suite that stops early, or leaves a named check out, does not pass', async () => {
  const c = 'check'; // so that the made-up checks below are not taken for this suite's own
  const source = [
    `await ${c}('the first', f);`,
    `// ${c}('put aside', f);`,
    `await runner.${c}("it's the second", f);`,
    `await ${c}(\`made for \${theme}\`, f);`,
  ].join('\n');
  assert.deepEqual(checksNamedIn(source), ['the first', "it's the second"]);
  assert.deepEqual(leftUndone(source, "PASS the first\nPASS: it's the second\nfailed: 0"), []);
  for (const last of ['passed: 2, failed: 0', 'all passed', 'ALL PASSED', 'All 2 checks passed.', '2 passed, 0 failed']) {
    assert.deepEqual(leftUndone('', `PASS the first\n${last}`), [], last);
  }
  assert.equal(leftUndone('', 'PASS all that failed: 2 times is passed on').length, 1, 'a check\'s own line closes nothing');
  assert.deepEqual(leftUndone(source, 'PASS the first'), ['the line that ends a suite, "failed: N"']);
  assert.deepEqual(leftUndone(source, 'PASS the first\nfailed: 0'), ["it's the second"]);
  assert.deepEqual(leftUndone(source, 'PASS the first\nSKIP the second, no window here\nfailed: 0'), []);
  const helperDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-every-check-'));
  try {
    fs.mkdirSync(path.join(helperDir, 'helpers'), { recursive: true });
    fs.writeFileSync(path.join(helperDir, 'helpers', 'demo.mjs'), [
      'export async function runDemo(hour, extra) {',
      `  await runner.${c}(\`at hour \${hour} enamel holds\`, () => {});`,
      `  if (extra) await runner.${c}("only when asked", () => {});`,
      `  await runner.${c}("nothing broke on the way", () => {});`,
      '}',
    ].join('\n'));
    const caller = "import { runDemo } from './helpers/demo.mjs';\nawait runDemo(12, false);\n";
    const callerPath = path.join(helperDir, 'ui-demo.mjs');
    assert.deepEqual(leftUndone(caller, 'PASS at hour 12 enamel holds\nPASS nothing broke on the way\nfailed: 0', callerPath), []);
    assert.deepEqual(leftUndone(caller, 'PASS at hour 12 enamel holds\nfailed: 0', callerPath), ['nothing broke on the way']);
    assert.deepEqual(leftUndone(caller, 'PASS nothing broke on the way\nfailed: 0', callerPath), ['at hour ${hour} enamel holds']);
  } finally {
    fs.rmSync(helperDir, { recursive: true, force: true });
  }
  const runner = createRunner(), log = console.log, said = [];
  console.log = (line) => said.push(line);
  try {
    runner[c]('never ends', () => new Promise(() => {}));
    assert.equal(runner.finish(), 1);
  } finally {
    console.log = log;
  }
  assert.match(said[0], /^FAIL never ends/);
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

await check('run-guard caps browser slots across worktrees, clears dead PIDs, waits for RAM/commit/CPU up to the cap, and skips on CI', async () => {
  assert.equal(DEFAULT_BROWSER_PLACES, 4);
  assert.equal(DEFAULT_MAX_COMMIT_RATIO, 0.85);
  for (const b of [
    'ui-reader-page-a.mjs', 'ui-reader-page-b.mjs', 'data-cold-index.mjs', 'graph-real.mjs', 'notes-overwrite.mjs', 'speed-budget.mjs',
    'desktop-archives.mjs', 'desktop-note.mjs', 'desktop-packaging.mjs', 'desktop-shell.mjs',
    'desktop-studio.mjs', 'desktop-updates-icons.mjs', 'reader-set.mjs', 'studio-draft.mjs',
    'studio-editor.mjs', 'export-pdf.mjs', 'export-routes.mjs', 'harness.mjs', 'security.mjs',
  ]) {
    assert.equal(isBrowserSuite(b, DIR), true, `${b} must count as a browser suite`);
  }
  assert.equal(isBrowserSuite('old-archive.mjs', DIR), false);
  assert.equal(isBrowserSuite('router.mjs', DIR), false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-guard-test-'));
  try {
    // 0. Source detection catches a future non-ui suite that launches a browser.
    fs.writeFileSync(path.join(tmp, 'future-browser.mjs'), 'import { launchBrowser } from "./ui-harness.mjs";\n');
    fs.writeFileSync(path.join(tmp, 'future-plain.mjs'), 'console.log("ok");\n');
    assert.equal(isBrowserSuite('future-browser.mjs', tmp), true);
    assert.equal(isBrowserSuite('future-plain.mjs', tmp), false);

    // 1. Shared slot queue clears dead PIDs safely under contention and keeps a live slot past staleMs via heartbeat.
    const slotDir = path.join(tmp, 'browser-slots');
    fs.mkdirSync(slotDir, { recursive: true });
    fs.writeFileSync(path.join(slotDir, '0'), '999999'); // dead process left behind
    const livePids = new Set([1001, 1002, 1003]);
    const logs = [];
    const q1 = createSlotQueue({ dir: slotDir, limit: 2, pid: 1001, label: 'browser suites', pollMs: 10, jitterMs: 0, isAlive: (p) => livePids.has(p), log: (m) => logs.push(m) });
    const q2 = createSlotQueue({ dir: slotDir, limit: 2, pid: 1002, label: 'browser suites', pollMs: 10, jitterMs: 0, isAlive: (p) => livePids.has(p), log: (m) => logs.push(m) });
    const q3 = createSlotQueue({ dir: slotDir, limit: 2, pid: 1003, label: 'browser suites', pollMs: 10, jitterMs: 0, isAlive: (p) => livePids.has(p), log: (m) => logs.push(m) });
    const [s1, s2] = await Promise.all([q1.acquire(), q2.acquire()]);
    assert.notEqual(s1, s2, 'two concurrent waiters clearing a dead slot must never hold the same slot');
    let gotThird = false;
    const p3 = q3.acquire().then((f) => { gotThird = true; return f; });
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(gotThird, false, 'third browser suite must wait while both slots are held');
    assert.ok(logs.some((l) => /waiting: 2 browser suites are running on this computer/.test(l)), `missing wait line: ${logs}`);
    q1.release(s1);
    const s3 = await p3;
    assert.equal(gotThird, true);
    q2.release(s2);
    q3.release(s3);

    // 1b. Live holder's heartbeat keeps its slot even after waiting/running longer than staleMs.
    const hbDir = path.join(tmp, 'hb-slots');
    const hb1 = createSlotQueue({ dir: hbDir, limit: 1, staleMs: 60, heartbeatMs: 15, pid: 2001, pollMs: 10, jitterMs: 0, isAlive: () => true, log: () => {} });
    const hb2 = createSlotQueue({ dir: hbDir, limit: 1, staleMs: 60, heartbeatMs: 15, pid: 2002, pollMs: 10, jitterMs: 0, isAlive: () => true, log: () => {} });
    const h1 = await hb1.acquire();
    let stolen = false;
    const waitHb2 = hb2.acquire().then((f) => { stolen = true; return f; });
    await new Promise((r) => setTimeout(r, 110)); // > staleMs (60 ms)
    assert.equal(stolen, false, 'live holder must keep its slot past staleMs while heartbeating');
    hb1.release(h1);
    const h2 = await waitHb2;
    assert.equal(stolen, true);
    hb2.release(h2);

    // 2. Resource guard waits while memory < 8 GB free and resumes once memory rises, logging one line.
    let clock = 0;
    let freeBytes = 4 * 1024 ** 3;
    let cpuTotal = 1000;
    let cpuIdle = 500;
    const memLogs = [];
    const memGuard = createResourceGuard({
      minFreeBytes: 8 * 1024 ** 3,
      maxWaitMs: 180_000,
      pollMs: 1000,
      freemem: () => freeBytes,
      readCommit: null,
      cpus: () => [{ times: { user: cpuTotal - cpuIdle, nice: 0, sys: 0, idle: cpuIdle, irq: 0 } }],
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        cpuTotal += 100;
        cpuIdle += 50;
        if (clock >= 3000) freeBytes = 10 * 1024 ** 3;
      },
      log: (m) => memLogs.push(m),
    });
    const memRes = await memGuard.waitForResources();
    assert.deepEqual(memRes, { waited: true, timedOut: false });
    assert.equal(clock, 3000);
    assert.equal(memLogs.length, 1);
    assert.match(memLogs[0], /^waiting: 4\.0 GB free \(< 8\.0 GB\), up to 3m$/);

    // 2b. Resource guard waits while Windows committed memory is above 85%, caches within commitPollMs, and resumes when it drops.
    clock = 0;
    let commitReads = 0;
    const commitLogs = [];
    const commitGuard = createResourceGuard({
      minFreeBytes: 8 * 1024 ** 3,
      maxCommitRatio: 0.85,
      commitPollMs: 2000,
      maxWaitMs: 180_000,
      pollMs: 1000,
      freemem: () => 20 * 1024 ** 3,
      readCommit: async () => {
        commitReads++;
        const limit = 65 * 1024 ** 3;
        const committed = (clock >= 2000 ? 50 : 60) * 1024 ** 3;
        return { committed, limit, ratio: committed / limit };
      },
      cpus: () => [{ times: { user: cpuTotal - cpuIdle, nice: 0, sys: 0, idle: cpuIdle, irq: 0 } }],
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        cpuTotal += 100;
        cpuIdle += 50;
      },
      log: (m) => commitLogs.push(m),
    });
    const commitRes = await commitGuard.waitForResources();
    assert.deepEqual(commitRes, { waited: true, timedOut: false });
    assert.equal(clock, 2000);
    assert.equal(commitReads, 2, 'should cache committed memory across 1s ticks within 2s commitPollMs');
    assert.equal(commitLogs.length, 1);
    assert.match(commitLogs[0], /^waiting: 60\.0\/65\.0 GB committed \(92% > 85%\), up to 3m$/);

    if (process.platform === 'win32') {
      const liveCommit = await readWindowsCommittedMemory();
      assert.ok(liveCommit && !liveCommit.error && liveCommit.limit > 0 && liveCommit.committed >= 0 && liveCommit.ratio >= 0, `unexpected Windows commit sample: ${JSON.stringify(liveCommit)}`);
    }

    // 2c. Failed committed-memory query warns once and does not block.
    const warnLogs = [];
    const warnGuard = createResourceGuard({
      minFreeBytes: 8 * 1024 ** 3,
      commitPollMs: 0,
      freemem: () => 20 * 1024 ** 3,
      readCommit: async () => ({ error: 'timeout' }),
      cpus: () => [{ times: { user: 100, nice: 0, sys: 0, idle: 900, irq: 0 } }],
      log: (m) => warnLogs.push(m),
    });
    assert.deepEqual(await warnGuard.waitForResources(), { waited: false, timedOut: false });
    assert.deepEqual(await warnGuard.waitForResources(), { waited: false, timedOut: false });
    assert.equal(warnLogs.length, 1);
    assert.match(warnLogs[0], /committed-memory check skipped/);

    // 3. Resource guard waits when CPU has been >= 95% full for 10 s, and goes on anyway after 3 minutes.
    clock = 0;
    cpuTotal = 1000;
    cpuIdle = 500;
    const cpuLogs = [];
    const cpuGuard = createResourceGuard({
      minFreeBytes: 8 * 1024 ** 3,
      cpuFullMs: 10_000,
      maxWaitMs: 180_000,
      pollMs: 1000,
      freemem: () => 16 * 1024 ** 3,
      readCommit: null,
      cpus: () => [{ times: { user: cpuTotal - cpuIdle, nice: 0, sys: 0, idle: cpuIdle, irq: 0 } }],
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        cpuTotal += 100;
        cpuIdle += 1; // 99% busy continuously
      },
      log: (m) => cpuLogs.push(m),
    });
    // 9 seconds full should not wait yet.
    for (let i = 0; i < 9; i++) {
      clock += 1000;
      cpuTotal += 100;
      cpuIdle += 1;
      cpuGuard.sampleCpu(clock);
    }
    assert.deepEqual(await cpuGuard.waitForResources(), { waited: false, timedOut: false });
    // Reaching 10 seconds full triggers waiting up to 3 minutes, then goes on anyway.
    clock += 1000;
    cpuTotal += 100;
    cpuIdle += 1;
    cpuGuard.sampleCpu(clock);
    const capRes = await cpuGuard.waitForResources();
    assert.deepEqual(capRes, { waited: true, timedOut: true });
    assert.equal(clock, 190_000);
    assert.equal(cpuLogs.length, 1);
    assert.match(cpuLogs[0], /^waiting: processor full for 10s, up to 3m$/);

    // 4. End-to-end run.mjs waits and prints one line when free RAM is below threshold, and skips both on CI.
    const placesDir = path.join(tmp, 'e2e-places');
    const browserDir = path.join(tmp, 'e2e-browser');
    const waitRun = await node(['run.mjs', 'old-archive.mjs'], {
      CI: '',
      ALEX_TEST_PLACES_DIR: placesDir,
      ALEX_TEST_BROWSER_PLACES_DIR: browserDir,
      ALEX_TEST_MIN_FREE_GB: '999999',
      ALEX_TEST_MAX_COMMIT_PCT: '0',
      ALEX_TEST_MAX_WAIT_MS: '60',
    });
    assert.equal(waitRun.code, 0, waitRun.out);
    assert.match(waitRun.out, /waiting: .* GB free \(< 999999\.0 GB\)/);

    const ciRun = await node(['run.mjs', 'old-archive.mjs'], {
      CI: 'true',
      ALEX_TEST_PLACES_DIR: placesDir,
      ALEX_TEST_BROWSER_PLACES_DIR: browserDir,
      ALEX_TEST_MIN_FREE_GB: '999999',
      ALEX_TEST_MAX_COMMIT_PCT: '1',
      ALEX_TEST_MAX_WAIT_MS: '5000',
    });
    assert.equal(ciRun.code, 0, ciRun.out);
    assert.doesNotMatch(ciRun.out, /^waiting:/m);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await check('tests isolate app-data into a temporary folder and fail if a suite server resolves outside it', async () => {
  const probe = path.join(DIR, 'helpers', 'app-data-probe.mjs');
  const outsideDir = path.resolve(DIR, '..', '.outside-temp-app-data-probe');
  const customTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-custom-appdata-'));
  try {
    // 1. Standalone suite (`node tests/<suite>.mjs`) with ALEXANDRIA_APP_DATA unset uses os.tmpdir().
    const cleanEnv = { ALEXANDRIA_APP_DATA: '', ALEXANDRIA_TEST_REQUIRE_TEMP_APP_DATA: '' };
    const solo = await node([probe, 'normal'], cleanEnv);
    assert.equal(solo.code, 0, solo.out);
    const soloInfo = JSON.parse(solo.out.split(/\r?\n/).pop());
    assert.equal(isInsideTempDir(soloInfo.appData), true, `standalone appData not in tmpdir: ${soloInfo.appData}`);
    assert.equal(isInsideTempDir(soloInfo.envAppData), true, `standalone env not in tmpdir: ${soloInfo.envAppData}`);

    // 2. Suite that sets ALEXANDRIA_APP_DATA itself keeps its own temporary folder.
    const ownDir = path.join(customTmp, 'own');
    const custom = await node([probe, 'custom', ownDir], cleanEnv);
    assert.equal(custom.code, 0, custom.out);
    const customInfo = JSON.parse(custom.out.split(/\r?\n/).pop());
    assert.equal(path.resolve(customInfo.appData), path.resolve(ownDir));

    // 3. Standalone suite whose server resolves app-data outside os.tmpdir() fails loudly.
    const cleared = await node([probe, 'clear-env'], cleanEnv);
    assert.notEqual(cleared.code, 0, 'server with cleared ALEXANDRIA_APP_DATA must fail');
    assert.match(cleared.out, /outside temporary directory/);

    const outside = await node([probe, 'outside', outsideDir], cleanEnv);
    assert.notEqual(outside.code, 0, 'server with outside ALEXANDRIA_APP_DATA must fail');
    assert.match(outside.out, /outside temporary directory/);
    assert.equal(fs.existsSync(outsideDir), false, 'outside directory must never be created');

    // 4. ui-harness.mjs sets a temporary ALEXANDRIA_APP_DATA before importing sync code and rejects outside dirs.
    const uiOk = await node(
      [
        '--input-type=module',
        '-e',
        `import { startRealServer } from './ui-harness.mjs';
import { resolveAppDataDir } from '../server/sync/archive-meta.mjs';
const srv = await startRealServer();
await srv.stop();
console.log(JSON.stringify({ appData: resolveAppDataDir(), envAppData: process.env.ALEXANDRIA_APP_DATA || '' }));`,
      ],
      cleanEnv
    );
    assert.equal(uiOk.code, 0, uiOk.out);
    const uiInfo = JSON.parse(uiOk.out.split(/\r?\n/).pop());
    assert.equal(isInsideTempDir(uiInfo.appData), true, `ui-harness appData not in tmpdir: ${uiInfo.appData}`);

    const uiBad = await node(
      [
        '--input-type=module',
        '-e',
        `import { startRealServer } from './ui-harness.mjs';
await startRealServer({ env: { ...process.env, ALEXANDRIA_APP_DATA: ${JSON.stringify(outsideDir)} } });`,
      ],
      cleanEnv
    );
    assert.notEqual(uiBad.code, 0, 'ui-harness startRealServer with outside app-data must fail');
    assert.match(uiBad.out, /outside temporary directory/);
    assert.equal(fs.existsSync(outsideDir), false, 'outside directory must never be created by ui-harness');

    // 5. tests/run.mjs assigns a temporary ALEXANDRIA_APP_DATA and fails if forced outside os.tmpdir().
    const runOk = await node(['run.mjs', 'old-archive.mjs'], { CI: '1', ...cleanEnv });
    assert.equal(runOk.code, 0, runOk.out);
    const runBad = await node(['run.mjs', 'data-one-note.mjs'], { CI: '1', ALEXANDRIA_APP_DATA: outsideDir, ALEXANDRIA_TEST_REQUIRE_TEMP_APP_DATA: '' });
    assert.notEqual(runBad.code, 0, 'run.mjs with outside ALEXANDRIA_APP_DATA must fail');
    assert.match(runBad.out, /outside temporary directory/);
    assert.equal(fs.existsSync(outsideDir), false, 'outside directory must never be created by run.mjs');
  } finally {
    fs.rmSync(customTmp, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
