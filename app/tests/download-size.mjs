#!/usr/bin/env node
// Verifies the bundled asset footprint: every font file is WOFF2, every font file on disk
// is declared in fonts.css and actually used, no declared font is missing, and ui/fonts stays lean.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONTS_DIR = path.join(APP, 'ui', 'fonts');

const walk = (d) =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]
  );

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name} — ${err && err.message ? err.message : String(err)}`);
  }
}

const css = fs.readFileSync(path.join(FONTS_DIR, 'fonts.css'), 'utf8');
const declared = [];
for (const m of css.matchAll(/@font-face\s*\{[^}]*font-family:\s*"([^"]+)"[^}]*url\("\/ui\/fonts\/([^"]+)"/g)) {
  declared.push({ family: m[1], rel: m[2] });
}

check('every declared font in fonts.css exists on disk and uses WOFF2', () => {
  assert.ok(declared.length > 0, 'no @font-face rules found');
  for (const { rel } of declared) {
    assert.ok(rel.endsWith('.woff2'), `expected WOFF2 font, found ${rel}`);
    assert.ok(fs.existsSync(path.join(FONTS_DIR, rel)), `missing font file ${rel}`);
  }
});

check('no orphan or uncompressed TTF/OTF font files remain in app/ui/fonts', () => {
  const referenced = new Set(declared.map((d) => d.rel));
  const onDisk = walk(FONTS_DIR).filter((f) => !f.endsWith('fonts.css'));
  const orphans = [];
  const uncompressed = [];
  for (const f of onDisk) {
    const rel = path.relative(FONTS_DIR, f).replaceAll('\\', '/');
    if (!referenced.has(rel) && !/\/(OFL\.txt|LICENSE\.md)$/.test(rel)) orphans.push(rel); // a licence that scripts/licences.mjs reads, for a face that does not carry its own
    if (/\.(ttf|otf)$/i.test(rel)) uncompressed.push(rel);
  }
  assert.deepEqual(orphans, [], `orphan font files: ${orphans.join(', ')}`);
  assert.deepEqual(uncompressed, [], `uncompressed font files: ${uncompressed.join(', ')}`);
});

check('bundled ui/fonts stays under 14.5 MB', () => {
  const totalBytes = walk(FONTS_DIR).reduce((s, f) => s + fs.statSync(f).size, 0);
  const mb = totalBytes / (1024 * 1024);
  assert.ok(mb < 14.5, `ui/fonts is ${mb.toFixed(2)} MB (budget: < 14.5 MB)`);
});

function isFontFamilyUsed(corpus, fam) {
  const esc = fam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Exact quoted family ("Fam" or 'Fam'), or an unquoted CSS font-family token bounded by CSS delimiters.
  if (new RegExp(`["']${esc}["']`).test(corpus)) return true;
  if (new RegExp(`[:,][ \\t]*${esc}[ \\t]*(?=[,;}\\r\\n])`).test(corpus)) return true;
  return false;
}

check('every declared font family is used and installer excludes tests, dev-archive, docs, scripts, and duplicate starter-library', () => {
  // Prefix-similar family names must not satisfy a shorter family name.
  assert.equal(isFontFamilyUsed('body { font-family: "Redaction 10", serif; }', 'Redaction'), false);
  assert.equal(isFontFamilyUsed('body { font-family: "IM Fell English SC", serif; }', 'IM Fell English'), false);
  assert.equal(isFontFamilyUsed('body { font-family: Redaction 10, serif; }', 'Redaction'), false);
  assert.equal(isFontFamilyUsed('body { font-family: Redaction, serif; }', 'Redaction'), true);
  assert.equal(isFontFamilyUsed('document.fonts.load(\'600 20px "Cormorant Garamond"\')', 'Cormorant Garamond'), true);

  const families = [...new Set(declared.map((d) => d.family))].sort();
  const codeFiles = [...walk(path.join(APP, 'ui')), ...walk(path.join(APP, 'server'))].filter(
    (f) => /\.(css|js|mjs|html|json)$/i.test(f) && !f.endsWith('fonts.css')
  );
  const corpus = codeFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const unused = families.filter((fam) => !isFontFamilyUsed(corpus, fam));
  assert.deepEqual(unused, [], `unused font families in fonts.css: ${unused.join(', ')}`);

  const yml = fs.readFileSync(path.join(APP, 'electron-builder.yml'), 'utf8');
  for (const pat of ['!tests/**', '!dev-archive/**', '!docs/**', '!scripts/**', '!starter-library/**', '!node_modules/@napi-rs/**']) {
    assert.ok(yml.includes(pat), `electron-builder.yml must exclude ${pat} from app.asar`);
  }
});

check('tests/import-pdf.mjs passes when @napi-rs/canvas is blocked (matching packaged app.asar)', () => {
  const blockHook = [
    "import { registerHooks } from 'node:module';",
    "registerHooks({ resolve(specifier, context, nextResolve) {",
    "  if (specifier === '@napi-rs/canvas' || specifier.startsWith('@napi-rs/canvas/')) {",
    "    const err = new Error('Blocked @napi-rs/canvas in test'); err.code = 'ERR_MODULE_NOT_FOUND'; throw err;",
    "  }",
    "  return nextResolve(specifier, context);",
    "}});",
  ].join('\n');
  const hookUrl = `data:text/javascript;base64,${Buffer.from(blockHook, 'utf8').toString('base64')}`;
  execFileSync(process.execPath, ['--import', hookUrl, path.join(APP, 'tests', 'import-pdf.mjs')], {
    cwd: APP,
    stdio: 'pipe',
    timeout: 120000,
  });
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
