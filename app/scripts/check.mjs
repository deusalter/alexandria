// Fast static checks: every script parses, and nothing in the app reaches into the design prototypes.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'dev-archive', 'dist', 'stills', 'starter-library', 'fonts', 'vendor']);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (SKIP.has(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);

const files = walk(APP);
const problems = [];
for (const f of files.filter((n) => /\.(js|mjs|css|html)$/.test(n))) {
  const rel = path.relative(APP, f).replaceAll('\\', '/');
  const src = fs.readFileSync(f, 'utf8');
  if (!rel.startsWith('scripts/') && !rel.startsWith('tests/') && /["'(]\/design\/|\.\.\/directions\//.test(src)) problems.push(`${rel}: loads a prototype file`);
  if (/^(<{7}|>{7}) /m.test(src)) problems.push(`${rel}: conflict marker`);
}
const scripts = files.filter((n) => /\.(js|mjs)$/.test(n));
// Parse everything in one child process: about a second, instead of one process per file.
const child = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', `
  import fs from 'node:fs'; import vm from 'node:vm';
  const files = JSON.parse(fs.readFileSync(0, 'utf8')); let bad = 0;
  for (const f of files) { const src = fs.readFileSync(f, 'utf8').replace(/^#!.*/, '');
    try { if (/^\\s*(import|export)\\b/m.test(src)) new vm.SourceTextModule(src, { identifier: f }); else new vm.Script(src, { filename: f }); }
    catch (e) { bad++; console.log(f + ': ' + e.message); } }
  process.exit(bad ? 1 : 0);`], { input: JSON.stringify(scripts), encoding: 'utf8' });
if (child.status !== 0) problems.push((child.stdout + child.stderr).trim());
problems.forEach((p) => console.log(p));
console.log(`checked ${files.length} files, ${scripts.length} scripts; failed: ${problems.length}`);
process.exit(problems.length ? 1 : 0);
