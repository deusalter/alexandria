#!/usr/bin/env node
// Verifies scripts/check.mjs catches missing files, missing exports, bad dynamic imports,
// bad Worker paths, broken HTML <script src>/<link href>, and broken CSS url(...) with file and line numbers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_SCRIPT = path.join(APP_DIR, 'scripts', 'check.mjs');

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name} — ${err?.message || err}`);
  }
}

function makeFixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-check-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function runCheck(dir, { direct = true } = {}) {
  const args = direct
    ? ['--experimental-vm-modules', '--no-warnings', CHECK_SCRIPT, dir]
    : [CHECK_SCRIPT, dir];
  const res = spawnSync(process.execPath, args, { encoding: 'utf8', cwd: APP_DIR });
  return {
    status: res.status,
    output: (res.stdout || '') + (res.stderr || ''),
  };
}

await check('passes on the real app directory and runs cleanly via plain node invocation too', () => {
  const res = runCheck(APP_DIR, { direct: false });
  assert.equal(res.status, 0, res.output);
  assert.match(res.output, /failed: 0/);
});

await check('passes on a clean fixture covering static imports, re-exports, dynamic imports, workers, HTML, CSS, and comments', () => {
  const dir = makeFixture({
    'ui/js/leaf.js': 'export const alpha = 1;\nexport default function main() {}\n',
    'ui/js/barrel.js': "export * from './leaf.js';\nexport { default as leafMain } from './leaf.js';\n",
    'ui/js/worker.js': 'self.onmessage = () => {};\n',
    'ui/js/app.js': [
      "import leafDef, { alpha } from './leaf.js';",
      "import { alpha as a2, leafMain } from './barrel.js';",
      'import { readFileSync } from "node:fs";',
      '// import { nope } from "./commented-out.js";',
      '/* new Worker("./commented-worker.js") */',
      'const fakeStr = "import(\'./string-only.js\')";',
      'const dynamicVar = "./runtime-" + a2 + ".js";',
      'export async function load() {',
      '  const { alpha: loaded, ...rest } = await import("./leaf.js");',
      '  const { derived } = await import("./leaf.js").then((m) => ({ derived: m.alpha }));',
      '  await import(dynamicVar);',
      '  new Worker(new URL("./worker.js", import.meta.url));',
      '  new Worker("./js/worker.js");',
      '  return [leafDef, alpha, leafMain, readFileSync, loaded, rest, derived, fakeStr];',
      '}',
    ].join('\n'),
    'ui/img/dot.png': 'png',
    'ui/css/app.css': [
      '/* url("../img/commented-out.png") */',
      '.a::before { content: "url(../img/in-string.png)"; }',
      '.b { background: url("../img/dot.png?v=1"); }',
      '.c { background: url("data:image/svg+xml,%3Csvg%3E%3Crect filter=\'url(%23n)\'/%3E%3C/svg%3E"); }',
      '.d { clip-path: url(#mask); }',
    ].join('\n'),
    'ui/index.html': [
      '<!doctype html>',
      '<!-- <script src="js/commented-out.js"></script> -->',
      '<link rel="stylesheet" href="css/app.css">',
      '<link rel="icon" href="data:,">',
      '<script data-src="js/not-a-src.js">const x = "<script src=\\"js/in-inline.js\\"></script>";</script>',
      '<script src="/api/start.js"></script>',
      '<script type="module" src="js/app.js"></script>',
    ].join('\n'),
  });
  try {
    const res = runCheck(dir);
    assert.equal(res.status, 0, res.output);
    assert.match(res.output, /failed: 0/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check('catches missing files in static import, export-from, dynamic import, and Worker with file and line numbers', () => {
  const dir = makeFixture({
    'ui/js/notes.js': [
      'const x = 1;',
      "import { openMenu } from './mind/menu.js';",
      "export { helper } from './missing-reexport.js';",
      "export * from './missing-star.js';",
      'export async function go() {',
      "  await import('./missing-dyn.js');",
      "  new Worker('./missing-worker.js');",
      "  new Worker(new URL('./missing-meta-worker.js', import.meta.url));",
      '  return openMenu + x;',
      '}',
    ].join('\n'),
  });
  try {
    const res = runCheck(dir);
    assert.notEqual(res.status, 0, 'expected check to fail');
    assert.match(res.output, /ui\/js\/notes\.js:2:.*missing module '\.\/mind\/menu\.js'/);
    assert.match(res.output, /ui\/js\/notes\.js:3:.*missing module '\.\/missing-reexport\.js'/);
    assert.match(res.output, /ui\/js\/notes\.js:4:.*missing module '\.\/missing-star\.js'/);
    assert.match(res.output, /ui\/js\/notes\.js:6:.*missing file '\.\/missing-dyn\.js'/);
    assert.match(res.output, /ui\/js\/notes\.js:7:.*missing worker '\.\/missing-worker\.js'/);
    assert.match(res.output, /ui\/js\/notes\.js:8:.*missing worker '\.\/missing-meta-worker\.js'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check('catches missing named, default, re-exported, builtin, and dynamically destructured exports without cascading to healthy callers', () => {
  const dir = makeFixture({
    'ui/js/provider.js': 'export const realOne = 1;\n',
    'ui/js/barrel.js': "export * from './provider.js';\n",
    'ui/js/broken-dep.js': [
      "import { ghost } from './provider.js';",
      "import { zzNope } from 'node:url';",
      'export const goodExport = ghost || zzNope;',
    ].join('\n'),
    'ui/js/healthy-caller.js': [
      "import { realOne } from './provider.js';",
      "import { fileURLToPath } from 'node:url';",
      "import { goodExport } from './broken-dep.js';",
      'export const result = [realOne, fileURLToPath, goodExport];',
    ].join('\n'),
    'ui/js/consumer.js': [
      "import defMissing, {",
      '  realOne,',
      '  missingNamed,',
      "} from './provider.js';",
      "import { missingThroughStar } from './barrel.js';",
      "export { missingReexport } from './provider.js';",
      "import { notARealFsExport } from 'node:fs';",
      'export async function run() {',
      "  const { missingDyn } = await import('./provider.js');",
      '  return [defMissing, realOne, missingNamed, missingThroughStar, notARealFsExport, missingDyn];',
      '}',
    ].join('\n'),
  });
  try {
    const res = runCheck(dir);
    assert.notEqual(res.status, 0, 'expected check to fail');
    assert.match(res.output, /ui\/js\/broken-dep\.js:1:.*'\.\/provider\.js' does not export 'ghost'/);
    assert.match(res.output, /ui\/js\/broken-dep\.js:2:.*'node:url' does not export 'zzNope'/);
    assert.doesNotMatch(res.output, /ui\/js\/healthy-caller\.js:/, 'healthy caller must not get a false cascade error');
    assert.match(res.output, /ui\/js\/consumer\.js:1:.*'\.\/provider\.js' does not export 'default'/);
    assert.match(res.output, /ui\/js\/consumer\.js:3:.*'\.\/provider\.js' does not export 'missingNamed'/);
    assert.match(res.output, /ui\/js\/consumer\.js:5:.*'\.\/barrel\.js' does not export 'missingThroughStar'/);
    assert.match(res.output, /ui\/js\/consumer\.js:6:.*'\.\/provider\.js' does not export 'missingReexport'/);
    assert.match(res.output, /ui\/js\/consumer\.js:7:.*'node:fs' does not export 'notARealFsExport'/);
    assert.match(res.output, /ui\/js\/consumer\.js:9:.*'\.\/provider\.js' does not export 'missingDyn'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check('catches missing HTML <script src>/<link href>, missing CSS url(...) and @import, wrong casing, syntax errors, and conflict markers', () => {
  const dir = makeFixture({
    'ui/js/sub/menu.js': 'export const ok = 1;\n',
    'ui/js/case-bad.js': "import { ok } from './Sub/menu.js';\nimport { ok as ok2 } from './sub/Menu.js';\nconsole.log(ok, ok2);\n",
    'ui/js/broken-syntax.js': 'export const a = 1;\nconst = ;\n',
    'ui/js/conflict.js': 'const a = 1;\n<<<<<<< HEAD\nconst b = 2;\n',
    'ui/css/theme.css': [
      '@import "./missing-inc.css";',
      '.hero {',
      '  background-image: url("../img/missing-bg.png");',
      '}',
    ].join('\n'),
    'ui/index.html': [
      '<!doctype html>',
      '<link rel="stylesheet" href="css/missing.css">',
      '<script type="module" src="js/missing-entry.js"></script>',
    ].join('\n'),
  });
  try {
    const res = runCheck(dir);
    assert.notEqual(res.status, 0, 'expected check to fail');
    assert.match(res.output, /ui\/js\/case-bad\.js:1:.*missing module '\.\/Sub\/menu\.js'/);
    assert.match(res.output, /ui\/js\/case-bad\.js:2:.*missing module '\.\/sub\/Menu\.js'/);
    assert.match(res.output, /ui\/js\/broken-syntax\.js:2:/);
    assert.match(res.output, /ui\/js\/conflict\.js:2:.*conflict marker/);
    assert.match(res.output, /ui\/css\/theme\.css:1:.*missing stylesheet url '\.\/missing-inc\.css'/);
    assert.match(res.output, /ui\/css\/theme\.css:3:.*missing stylesheet url '\.\.\/img\/missing-bg\.png'/);
    assert.match(res.output, /ui\/index\.html:2:.*missing <link href> 'css\/missing\.css'/);
    assert.match(res.output, /ui\/index\.html:3:.*missing <script src> 'js\/missing-entry\.js'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check('handles statement regexes after } and if (...), CSS strings containing /*, and page-relative Worker paths', () => {
  const dir = makeFixture({
    'ui/index.html': '<!doctype html><script type="module" src="js/app.js"></script>\n',
    'ui/js/w.js': 'self.onmessage = () => {};\n',
    'ui/js/app.js': [
      'export function afterBlock(s) {',
      '  if (s) { s = 1; }',
      "  /'/.test(s);",
      '}',
      'export async function afterIf(s) {',
      '  if (s) /`/.test(s);',
      "  await import('./missing-after-regex.js');",
      "  new Worker('./w.js');",
      '}',
    ].join('\n'),
    'ui/css/strings.css': [
      '.a::after { content: "/*"; }',
      '.b { background: url("../img/missing-after-str.png"); }',
      '/* trailing comment */',
    ].join('\n'),
  });
  try {
    const res = runCheck(dir);
    assert.notEqual(res.status, 0, 'expected check to fail');
    assert.match(res.output, /ui\/js\/app\.js:7:.*missing file '\.\/missing-after-regex\.js'/);
    assert.match(res.output, /ui\/js\/app\.js:8:.*missing worker '\.\/w\.js'/);
    assert.match(res.output, /ui\/css\/strings\.css:2:.*missing stylesheet url '\.\.\/img\/missing-after-str\.png'/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
