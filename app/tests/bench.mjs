#!/usr/bin/env node
// Fast tests for scripts/bench.mjs: argument parsing, statistics, load formatting, table output, and that it still finds
// its way in the app, so that no row stays empty without a word.
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import {
  BUDGETS,
  cpuLoadBetween,
  cpuSnapshot,
  formatLoad,
  formatReport,
  launchBenchBrowser,
  parseBenchArgs,
  runBench,
  summarize,
} from '../scripts/bench.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name} — ${err && err.message ? err.message : String(err)}`);
  }
}

await check('on Linux at GitHub the benchmark draws pages with the same software rasterizer as the UI suites', async () => {
  const launch = mock.method(chromium, 'launch', async options => options);
  try {
    const { args } = await launchBenchBrowser();
    const software = process.platform === 'linux' && !!process.env.GITHUB_ACTIONS;
    assert.equal(args.includes('--disable-gpu-rasterization'), software);
    assert.equal(args.includes('--disable-accelerated-2d-canvas'), software);
  } finally { launch.mock.restore(); }
});

await check('parseBenchArgs handles defaults and flags', () => {
  const def = parseBenchArgs([]);
  assert.equal(def.theme, 'mordant');
  assert.equal(def.runs, 5);
  assert.equal(def.graphs.length, 5);
  assert.equal(def.soak, 0);
  assert.equal(def.json, false);

  const custom = parseBenchArgs(['--books', '500', '--runs=3', '--graphs', 'celestial,planet', '--only', 'open,search', '--json']);
  assert.equal(custom.books, 500);
  assert.equal(custom.runs, 3);
  assert.deepEqual(custom.graphs, ['celestial', 'planet']);
  assert.deepEqual(custom.only, ['open', 'search']);
  assert.equal(custom.json, true);

  const noGraphs = parseBenchArgs(['--graphs', 'none']);
  assert.deepEqual(noGraphs.graphs, []);
});

await check('parseBenchArgs rejects invalid options', () => {
  assert.throws(() => parseBenchArgs(['--bogus']), /Unknown argument/);
  assert.throws(() => parseBenchArgs(['--books', '0']), /between 1 and 10000/);
  assert.throws(() => parseBenchArgs(['--graphs', 'unknown']), /Unknown graph/);
  assert.throws(() => parseBenchArgs(['--only', 'nope']), /Unknown measure/);
  assert.throws(() => parseBenchArgs(['--theme', 'nosuchtheme']), /Unknown theme/);
  assert.throws(() => parseBenchArgs(['--runs']), /Missing value/);
});

await check('summarize computes median, quartiles, IQR, and bounds', () => {
  const s = summarize([40, 10, 20, 50, 30]);
  assert.equal(s.n, 5);
  assert.equal(s.median, 30);
  assert.equal(s.p25, 20);
  assert.equal(s.p75, 40);
  assert.equal(s.iqr, 20);
  assert.equal(s.min, 10);
  assert.equal(s.max, 50);

  const empty = summarize([]);
  assert.equal(empty.n, 0);
  assert.ok(Number.isNaN(empty.median));
});

await check('cpuSnapshot and formatLoad produce readable load text', () => {
  const a = cpuSnapshot();
  const b = { idle: a.idle + 70, total: a.total + 100, cores: a.cores, at: a.at + 100 };
  const load = cpuLoadBetween(a, b);
  assert.equal(load.cpuPct, 30);
  assert.match(formatLoad(load), /^30% cpu/);
});

await check('formatReport prints all seven budget rows with spread and load', () => {
  const load = { cpuPct: 24.0, load1m: null, cores: 8 };
  const text = formatReport({
    counts: { works: 500, texts: 6000, annotations: 400 },
    theme: 'mordant',
    results: {
      open: { stats: summarize([1100, 1200, 1300]), load, details: { serverBootMs: summarize([500]), pageLoadMs: summarize([700]), requests: 40, transferKb: 320 } },
      chapter: { stats: summarize([22, 25, 28]), load, details: {} },
      place: { stats: summarize([35, 40, 48]), load, details: { perPlace: { library: 40, reader: 35 } } },
      search: { stats: summarize([70, 80, 95]), load, details: {} },
      memory: { stats: summarize([240, 250, 260]), load, details: { serverMb: 120, browserMb: 130, jsHeapMb: 40, soakSec: 0 } },
      graph: { stats: summarize([58, 60, 60]), load, details: { worstGraph: 'planet', perGraph: { planet: { median: 60, min: 58, max: 60 } } } },
      idle: { stats: summarize([0.1, 0.2, 0.3]), load, details: { oneCorePct: summarize([0.8]), rafsIn3s: 0, cores: 8 } },
    },
  });
  assert.match(text, /budget: 500 books/);
  assert.match(text, /Open to a Library you can use/);
  assert.match(text, /Next chapter on screen/);
  assert.match(text, /Go to another place/);
  assert.match(text, /First search result as you type/);
  assert.match(text, /Memory, server and page together/);
  assert.match(text, /Any graph while it moves, 1920x1080/);
  assert.match(text, /Processor while nothing moves/);
  assert.match(text, /24% cpu/);
  assert.equal(BUDGETS.large.openMs, 2000);
});

await check('formatReport preserves passing rows when one measure fails', () => {
  const load = { cpuPct: 12.0, load1m: null, cores: 8 };
  const text = formatReport({
    counts: { works: 0, texts: 0, annotations: 0 },
    theme: 'mordant',
    results: {
      open: { stats: summarize([400]), load, details: { serverBootMs: summarize([200]), pageLoadMs: summarize([200]), requests: 20, transferKb: 100 } },
      search: { stats: summarize([]), load: null, details: {}, error: 'No search hit for "chapter"' },
    },
  });
  assert.match(text, /Open to a Library you can use/);
  assert.match(text, /ERR \(No search hit/);
});

await check('in the app as it is, the next chapter, the other places and a search each have their figures', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-bench-'));
  const print = console.log;
  try {
    await generateSyntheticArchive({ archiveDir: dir, books: 3, chapters: 4, notes: 5, seed: 3, force: true });
    console.log = () => {};
    const { results } = await runBench(['--archive', dir, '--runs', '3', '--graphs', 'none', '--only', 'chapter,place,search', '--json']);
    console.log = print;
    for (const key of ['chapter', 'place', 'search']) {
      assert.equal(results[key].error, undefined, `${key}: ${results[key].error}`);
      assert.ok(results[key].stats.n >= 3, `${key} was measured ${results[key].stats.n} times`);
    }
  } finally {
    console.log = print;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
