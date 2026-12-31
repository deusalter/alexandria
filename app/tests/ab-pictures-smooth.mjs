#!/usr/bin/env node
// Fair A/B benchmark on one machine: 0.2.11 (origin/master) vs trial/next, alternating 4 times each.
// Measures plain-baseline, arrival, and leafing at 2560x1440 for #graph/pictures.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  REPO_ROOT,
  authenticateContext,
  checkHealth,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
} from './ui-harness.mjs';
import { profile, seedPaintings } from './helpers/pictures-smooth.mjs';

const MASTER_DIR = path.join(os.tmpdir(), `alex-ab-master-${process.pid}`);

async function startServerFrom(repoRoot) {
  const entry = path.join(repoRoot, 'app', 'server', 'index.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ab-arch-'));
  const proc = spawn(process.execPath, [entry, '--archive', dir, '--port', '0'], {
    cwd: repoRoot,
    env: { ...process.env, ALEXANDRIA_AGENTS: 'none' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '', stdout = '';
  proc.stderr.on('data', (d) => { stderr += d.toString(); });
  const bound = new Promise((resolve) => proc.stdout.on('data', (d) => {
    stdout += d.toString();
    const m = stdout.match(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/);
    if (m) resolve({ port: Number(m[1]), token: m[2] });
  }));
  const started = await Promise.race([
    bound,
    new Promise((r) => setTimeout(() => r(null), 30000).unref()),
    new Promise((r) => proc.once('exit', () => r(null))),
  ]);
  if (!started) {
    proc.kill();
    throw new Error(`Server in ${repoRoot} did not start: ${stderr}`);
  }
  const baseUrl = `http://127.0.0.1:${started.port}`;
  const token = started.token;
  const headers = { 'X-Alexandria-Token': token };
  for (let i = 0; i < 400; i++) {
    const h = await checkHealth(baseUrl, token);
    if (h?.ok) {
      return {
        baseUrl, token, headers, archiveDir: dir,
        async stop() {
          if (proc.exitCode === null) {
            proc.kill();
            await new Promise((r) => proc.once('exit', r));
          }
          fs.rmSync(dir, { recursive: true, force: true });
        },
      };
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  proc.kill();
  throw new Error(`Timed out waiting for health from ${repoRoot}`);
}

const ownWork = (s) => +(s.paintMs + s.layoutMs + s.styleMs + s.decodeMs).toFixed(1);
const longest = (s) => +Math.max(s.longMax || 0, s.maxTaskMs || 0).toFixed(1);
const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1);
};

async function measureOne(label, repoRoot, browser) {
  const srv = await startServerFrom(repoRoot);
  try {
    await importEpubApi(
      srv.baseUrl,
      createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
      'one.epub',
      srv.token,
    );
    await seedPaintings(srv, browser, 10);

    const ctx = await browser.newContext({ viewport: { width: 2560, height: 1440 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    await page.route('**/api/agents', (r) =>
      r.fulfill({ json: { agents: ['claude', 'codex'].map((id) => ({ id, installed: true, version: '1' })) } }),
    );
    const cdp = await ctx.newCDPSession(page);

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`);
    await page.waitForSelector('#main .page');
    await page.waitForTimeout(400);

    const baseline = await profile(cdp, page, `${label}:plain-baseline`, async () => {
      await page.evaluate(
        () => new Promise((done) => {
          const dot = document.createElement('div');
          dot.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none';
          document.body.append(dot);
          let n = 0;
          const end = performance.now() + 900;
          const tick = () => {
            dot.style.transform = `translate3d(${n++ & 1}px,0,0)`;
            if (performance.now() < end && n < 60) requestAnimationFrame(tick);
            else { dot.remove(); done(); }
          };
          requestAnimationFrame(tick);
        }),
      );
    });

    const arrival = await profile(cdp, page, `${label}:arrival`, async () => {
      await page.evaluate(() => { location.hash = '#graph/pictures'; });
      await page.waitForSelector('.pictures[data-ready]');
      await page.waitForTimeout(500);
    });

    const leafing = await profile(cdp, page, `${label}:leafing`, async () => {
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(350);
      for (let i = 0; i < 11; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(260);
      }
      await page.waitForTimeout(350);
    });

    await ctx.close();
    return { baseline, arrival, leafing };
  } finally {
    await srv.stop();
  }
}

let browser = null;
try {
  fs.rmSync(MASTER_DIR, { recursive: true, force: true });
  const clone = spawnSync('git', ['clone', '--depth=1', '--branch', 'master', 'https://github.com/deusalter/alexandria.git', MASTER_DIR], { encoding: 'utf8' });
  if (clone.status !== 0) throw new Error(`git clone master failed: ${clone.stderr || clone.stdout}`);
  fs.symlinkSync(path.join(REPO_ROOT, 'app', 'node_modules'), path.join(MASTER_DIR, 'app', 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const masterSha = spawnSync('git', ['-C', MASTER_DIR, 'rev-parse', '--short=10', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const nextSha = spawnSync('git', ['-C', REPO_ROOT, 'rev-parse', '--short=10', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  console.log(`AB_VERSIONS master=${masterSha} trial_next=${nextSha}`);

  browser = await launchBrowser();
  const order = ['master', 'trial/next', 'trial/next', 'master', 'master', 'trial/next', 'trial/next', 'master'];
  const runs = { master: [], 'trial/next': [] };

  for (let i = 0; i < order.length; i++) {
    const who = order[i];
    const root = who === 'master' ? MASTER_DIR : REPO_ROOT;
    const res = await measureOne(`${who}#${runs[who].length + 1}`, root, browser);
    runs[who].push(res);
    const b = res.baseline, a = res.arrival, l = res.leafing;
    console.log(
      `RUN ${i + 1} [${who.padEnd(10)}] `
      + `base(p95=${b.p95}, own=${ownWork(b)}, max=${longest(b)}) | `
      + `arrival(own=${ownWork(a)} [p=${a.paintMs} l=${a.layoutMs} s=${a.styleMs} d=${a.decodeMs}], max=${longest(a)}, p95=${a.p95}) | `
      + `leafing(own=${ownWork(l)} [p=${l.paintMs} l=${l.layoutMs} s=${l.styleMs} d=${l.decodeMs}], max=${longest(l)}, p95=${l.p95})`,
    );
  }

  for (const who of ['master', 'trial/next']) {
    const list = runs[who];
    const sum = {
      who,
      base_p95: median(list.map((r) => r.baseline.p95)),
      base_own: median(list.map((r) => ownWork(r.baseline))),
      base_max: median(list.map((r) => longest(r.baseline))),
      arr_own: median(list.map((r) => ownWork(r.arrival))),
      arr_paint: median(list.map((r) => r.arrival.paintMs)),
      arr_layout: median(list.map((r) => r.arrival.layoutMs)),
      arr_style: median(list.map((r) => r.arrival.styleMs)),
      arr_decode: median(list.map((r) => r.arrival.decodeMs)),
      arr_max: median(list.map((r) => longest(r.arrival))),
      arr_p95: median(list.map((r) => r.arrival.p95)),
      leaf_own: median(list.map((r) => ownWork(r.leafing))),
      leaf_paint: median(list.map((r) => r.leafing.paintMs)),
      leaf_layout: median(list.map((r) => r.leafing.layoutMs)),
      leaf_style: median(list.map((r) => r.leafing.styleMs)),
      leaf_decode: median(list.map((r) => r.leafing.decodeMs)),
      leaf_max: median(list.map((r) => longest(r.leafing))),
      leaf_p95: median(list.map((r) => r.leafing.p95)),
      leaf_raster: median(list.map((r) => r.leafing.rasterMs)),
    };
    console.log(`MEDIAN [${who}]:`, JSON.stringify(sum));
  }
  console.log('PASS fair A/B comparison completed');
  console.log('failed: 0');
} finally {
  await browser?.close().catch(() => {});
  fs.rmSync(MASTER_DIR, { recursive: true, force: true });
}
