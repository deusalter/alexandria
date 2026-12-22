#!/usr/bin/env node
// The tests' own machinery: the parts GitHub runs hold every suite once, and waits hold out on its slow machines.
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
