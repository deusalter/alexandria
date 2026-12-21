#!/usr/bin/env node
// linkcheck.mjs — verify all local paths referenced by design/manifest.json and
// top-level .html files in design/, design/gallery/, and design/exhibition/.
//
//   node design/tools/linkcheck.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESIGN = path.resolve(HERE, '..');
const ROOT = path.resolve(DESIGN, '..');

const IGNORED_RE = /^(?:https?:\/\/|data:|mailto:|javascript:|tel:|blob:)/i;
const PATH_KEYS = new Set([
  'path', 'prototype', 'design', 'hero', 'src', 'tour', 'url', 'ambientUrl',
  'notes', 'index', 'readme', 'page', 'css', 'js', 'video', 'journal',
  'poster', 'href',
]);

function stripQueryHash(raw) {
  const q = raw.indexOf('?');
  const h = raw.indexOf('#');
  let end = raw.length;
  if (q !== -1 && q < end) end = q;
  if (h !== -1 && h < end) end = h;
  return raw.slice(0, end);
}

function safeDecode(p) {
  try { return decodeURIComponent(p); } catch { return p; }
}

function shouldIgnore(raw) {
  const s = raw.trim();
  if (!s) return true;
  if (s.startsWith('#')) return true;
  if (IGNORED_RE.test(s)) return true;
  if (s.includes('${')) return true; // JS template placeholder
  return false;
}

function resolveLocal(raw, baseDir) {
  const clean = safeDecode(stripQueryHash(raw.trim()));
  if (!clean) return null;
  if (clean.startsWith('/')) {
    return path.resolve(ROOT, clean.slice(1));
  }
  return path.resolve(baseDir, clean);
}

function checkManifest(manifestPath, results) {
  const raw = fs.readFileSync(manifestPath, 'utf8');
  const data = JSON.parse(raw);
  const relSource = path.relative(ROOT, manifestPath).replace(/\\/g, '/');

  function visit(val, jsonPath, parentKey, parentPath) {
    if (typeof val === 'string') {
      const isKnownPath = PATH_KEYS.has(parentKey)
        || /\.routes\.[^.]+$/.test(jsonPath)
        || /\.levels\.[^.]+$/.test(jsonPath);
      const looksLikeLocalPath = /^\/design\//.test(val) || /^\.\.?\//.test(val);
      if (!isKnownPath && !looksLikeLocalPath) return;
      if (shouldIgnore(val)) return;

      const baseDir = parentPath
        ? resolveLocal(parentPath, ROOT)
        : path.dirname(manifestPath);
      const target = resolveLocal(val, baseDir || path.dirname(manifestPath));
      if (!target) return;

      results.checked++;
      if (!fs.existsSync(target)) {
        results.missing.push({
          source: `${relSource} (${jsonPath})`,
          ref: val,
          resolved: path.relative(ROOT, target).replace(/\\/g, '/'),
        });
      }
    } else if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        visit(val[i], `${jsonPath}[${i}]`, parentKey, parentPath);
      }
    } else if (val && typeof val === 'object') {
      const nextParentPath = (typeof val.path === 'string' && val.path.startsWith('/'))
        ? val.path
        : parentPath;
      for (const [k, v] of Object.entries(val)) {
        const nextPath = jsonPath ? `${jsonPath}.${k}` : k;
        visit(v, nextPath, k, nextParentPath);
      }
    }
  }

  visit(data, '', '', null);
}

function checkHtmlFile(htmlPath, results) {
  const raw = fs.readFileSync(htmlPath, 'utf8');
  const relSource = path.relative(ROOT, htmlPath).replace(/\\/g, '/');
  const baseDir = path.dirname(htmlPath);

  // Strip HTML comments and <script>/<style> bodies so commented-out examples or JS strings aren't misparsed.
  const cleaned = raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => {
      // Keep the opening <script ...> tag (for src="...")
      const openEnd = m.indexOf('>');
      return openEnd === -1 ? '' : m.slice(0, openEnd + 1);
    })
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const attrRe = /\b(?:href|src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  let match;
  while ((match = attrRe.exec(cleaned)) !== null) {
    const val = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (shouldIgnore(val)) continue;
    // Skip protocol-relative URLs like //cdn.example.com
    if (val.startsWith('//')) continue;

    const target = resolveLocal(val, baseDir);
    if (!target) continue;

    results.checked++;
    if (!fs.existsSync(target)) {
      results.missing.push({
        source: relSource,
        ref: val,
        resolved: path.relative(ROOT, target).replace(/\\/g, '/'),
      });
    }
  }
}

function listDirectHtml(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isFile() && d.name.toLowerCase().endsWith('.html'))
    .map(d => path.join(dir, d.name))
    .sort();
}

function main() {
  const results = { checked: 0, missing: [] };

  const manifestPath = path.join(DESIGN, 'manifest.json');
  checkManifest(manifestPath, results);

  const htmlFiles = [
    ...listDirectHtml(DESIGN),
    ...listDirectHtml(path.join(DESIGN, 'gallery')),
    ...listDirectHtml(path.join(DESIGN, 'exhibition')),
  ];
  for (const f of htmlFiles) checkHtmlFile(f, results);

  console.log(`Checked ${results.checked} local paths across manifest.json and ${htmlFiles.length} HTML files.`);
  if (results.missing.length === 0) {
    console.log('Missing: 0');
    process.exit(0);
  }

  console.log(`Missing: ${results.missing.length}`);
  for (const m of results.missing) {
    console.log(`  MISSING  ${m.source} -> ${m.ref}`);
  }
  process.exit(1);
}

main();
