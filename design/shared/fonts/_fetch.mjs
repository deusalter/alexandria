#!/usr/bin/env node
// _fetch.mjs — reproduces the whole Alexandria font pantry.
//
//   node design/shared/fonts/_fetch.mjs              download whatever is missing, then rebuild fonts.css / fonts.json / README.md
//   node design/shared/fonts/_fetch.mjs --force      re-download everything
//   node design/shared/fonts/_fetch.mjs --offline    no network: rebuild the indexes from _lock.json and the files on disk
//   node design/shared/fonts/_fetch.mjs --only eb-garamond,junicode
//
// Sources: the Fontsource API (https://api.fontsource.org/v1/fonts/<id>) for exact file URLs, unicode-ranges and licences;
// full upstream files (google/fonts, project repos) where OpenType features must survive. Nothing is guessed:
// axes, weight ranges, features, x-heights and licences in fonts.json are read back out of the downloaded binaries.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAMILIES, CATEGORY_ORDER, CATEGORY_TITLES } from './_catalog.mjs';
import { inspect } from './_sfnt.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = '/design/shared/fonts';
const LOCK = path.join(HERE, '_lock.json');
const argv = process.argv.slice(2);
const FORCE = argv.includes('--force'), OFFLINE = argv.includes('--offline');
const ONLY = argv.includes('--only') ? new Set(argv[argv.indexOf('--only') + 1].split(',')) : null;
const OK_LICENCES = new Set(['OFL-1.1', 'Apache-2.0', 'Apache License, Version 2.0', 'UFL-1.0', 'MIT', 'CC0-1.0']);
const SUBSET_ORDER = ['greek-ext', 'greek', 'hebrew', 'linear-b', 'ogham', 'runic', 'glagolitic', 'latin-ext', 'latin'];

const lock = fs.existsSync(LOCK) ? JSON.parse(fs.readFileSync(LOCK, 'utf8')) : {};
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, as = 'buffer', tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'font-pantry-fetch/1.0' }, redirect: 'follow' });
      if (r.status === 404) { const e = new Error('404 ' + url); e.notFound = true; throw e; }
      if (!r.ok) throw new Error(r.status + ' ' + url);
      return as === 'json' ? await r.json() : Buffer.from(await r.arrayBuffer());
    } catch (e) { last = e; if (e.notFound) break; await sleep(600 * (i + 1)); }
  }
  throw last;
}

const isFont = (b) => { const s = b.toString('latin1', 0, 4); return s === 'wOF2' || s === 'OTTO' || s === 'true' || b.readUInt32BE(0) === 0x00010000; };

async function download(url, dest) {
  if (!FORCE && fs.existsSync(dest) && fs.statSync(dest).size > 0) return false;
  const buf = await get(url);
  if (!isFont(buf)) throw new Error('not a font file: ' + url);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return true;
}

// ── resolve one family into a list of concrete files ──────────────────────────────────────────────
async function resolveFontsource(fam) {
  const spec = fam.src;
  const meta = await get(`https://api.fontsource.org/v1/fonts/${fam.id}`, 'json');
  if (!OK_LICENCES.has(meta.license)) throw new Error(`licence "${meta.license}" not on the allow-list`);
  const subsets = spec.subsets.filter((s) => meta.subsets.includes(s));
  const entry = { licence: meta.license, version: meta.version, npmVersion: meta.npmVersion, upstream: meta.source, via: 'fontsource', files: [] };
  const styles = (spec.styles || meta.styles).filter((s) => meta.styles.includes(s)).sort().reverse(); // normal, italic
  if (meta.variable && !spec.static) {
    const v = await get(`https://api.fontsource.org/v1/variable/${fam.id}`, 'json');
    const tags = Object.keys(v.axes).filter((t) => t !== 'ital');
    const custom = tags.some((t) => t === t.toUpperCase());
    const keys = [...new Set([custom ? 'full' : null, tags.length > 1 ? 'standard' : null, tags.length === 1 ? tags[0] : null, 'full', 'standard', 'wght', 'opsz'].filter(Boolean))];
    for (const style of styles) for (const subset of subsets) {
      let done = false;
      for (const key of keys) {
        const url = `https://cdn.jsdelivr.net/fontsource/fonts/${fam.id}:vf@${meta.npmVersion}/${subset}-${key}-${style}.woff2`;
        const file = `${fam.id}-${subset}-${key}-${style}.woff2`;
        try { await download(url, path.join(HERE, fam.id, file)); entry.files.push({ file, url, style, subset, variable: true, unicodeRange: meta.unicodeRange?.[subset] || null }); done = true; break; }
        catch (e) { if (!e.notFound) throw e; }
      }
      if (!done) throw new Error(`no variable file for ${subset}/${style}`);
    }
  } else {
    const weights = (spec.weights || (meta.weights.length <= 2 ? meta.weights : [400, 700])).filter((w) => meta.weights.includes(w));
    const italics = spec.italics || weights;
    for (const style of styles) for (const weight of weights) {
      if (style === 'italic' && !italics.includes(weight)) continue;
      for (const subset of subsets) {
        const url = meta.variants?.[weight]?.[style]?.[subset]?.url?.woff2;
        if (!url) continue;
        const file = `${fam.id}-${subset}-${weight}-${style}.woff2`;
        try { await download(url, path.join(HERE, fam.id, file)); } catch (e) { if (e.notFound) continue; throw e; }
        entry.files.push({ file, url, style, weight, subset, unicodeRange: meta.unicodeRange?.[subset] || null });
      }
    }
  }
  if (!entry.files.length) throw new Error('resolved to zero files');
  return entry;
}

async function resolveUpstream(fam) {
  const entry = { licence: fam.src.licence || 'OFL-1.1', upstream: fam.src.home, via: 'upstream', files: [] };
  for (const f of fam.src.files) {
    await download(f.url, path.join(HERE, fam.id, f.file));
    entry.files.push({ file: f.file, url: f.url, style: f.style, ...(f.weight ? { weight: f.weight } : {}), subset: 'full', unicodeRange: null });
  }
  return entry;
}

async function resolveAll() {
  const queue = FAMILIES.filter((f) => !ONLY || ONLY.has(f.id));
  let i = 0;
  const worker = async () => {
    while (i < queue.length) {
      const fam = queue[i++];
      try {
        lock[fam.id] = fam.src.kind === 'fontsource' ? await resolveFontsource(fam) : await resolveUpstream(fam);
        process.stdout.write(`  ok  ${fam.id} (${lock[fam.id].files.length} files)\n`);
      } catch (e) { failures.push({ id: fam.id, error: e.message }); process.stdout.write(`  !!  ${fam.id}: ${e.message}\n`); }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  fs.writeFileSync(LOCK, JSON.stringify(lock, null, 1));
}

// ── build the indexes from what is actually on disk ───────────────────────────────────────────────
const NOTABLE = ['smcp', 'c2sc', 'pcap', 'onum', 'lnum', 'pnum', 'tnum', 'liga', 'dlig', 'hlig', 'calt', 'clig', 'swsh', 'cswh', 'salt', 'hist', 'titl',
  'frac', 'numr', 'dnom', 'sups', 'subs', 'sinf', 'ordn', 'zero', 'case', 'cpsp', 'locl', 'ornm'];
const fmt = (f) => f.endsWith('.woff2') ? 'woff2' : f.endsWith('.otf') ? 'opentype' : 'truetype';
const num = (n) => Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);

function build() {
  const families = []; const css = []; let total = 0;
  for (const fam of FAMILIES) {
    const L = lock[fam.id];
    if (!L) continue;
    const files = L.files.filter((f) => fs.existsSync(path.join(HERE, fam.id, f.file)));
    if (!files.length) continue;
    const feats = new Set(); let axes = null, primary = null, licenceText = '', versionText = '', color = null;
    const weights = new Set(); let italics = false;
    const order = (f) => SUBSET_ORDER.indexOf(f.subset) < 0 ? 0 : SUBSET_ORDER.indexOf(f.subset);
    files.sort((a, b) => (a.style === b.style ? 0 : a.style === 'normal' ? -1 : 1) || (a.weight || 0) - (b.weight || 0) || order(a) - order(b));
    const outFiles = [];
    for (const f of files) {
      const abs = path.join(HERE, fam.id, f.file);
      const buf = fs.readFileSync(abs); const info = inspect(buf);
      total += buf.length;
      info.gsub.forEach((t) => feats.add(t));
      if (info.gpos.includes('kern')) feats.add('kern');
      if (info.color) color = info.color;
      if (f.style === 'italic') italics = true;
      const isPrimary = f.style === 'normal' && (f.subset === 'latin' || f.subset === 'full') && (!f.weight || f.weight === 400 || !primary);
      if (isPrimary && (!primary || f.weight === 400)) { primary = info; }
      if (info.axes && f.style === 'normal' && !axes) axes = info.axes;
      if (info.licence) licenceText = info.licence; if (info.version) versionText = info.version;
      const fa = info.axes || {};
      let weight = f.weight ? String(f.weight) : fa.wght ? `${num(fa.wght.min)} ${num(fa.wght.max)}` : String(info.weightClass && !fa.wght ? (fam.id === 'unifrakturcook' ? 700 : 400) : 400);
      if (fa.wght) { for (let w = Math.ceil(fa.wght.min / 100) * 100; w <= fa.wght.max; w += 100) weights.add(w); } else weights.add(Number(weight));
      const desc = [`font-family: "${fam.css}"`, `font-style: ${f.style === 'italic' ? 'italic' : fa.slnt ? `oblique ${num(Math.min(-fa.slnt.max, -fa.slnt.min))}deg ${num(Math.max(-fa.slnt.max, -fa.slnt.min))}deg` : 'normal'}`,
        `font-weight: ${weight}`];
      if (fa.wdth) desc.push(`font-stretch: ${num(fa.wdth.min)}% ${num(fa.wdth.max)}%`);
      desc.push('font-display: swap', `src: url("${WEB_ROOT}/${fam.id}/${f.file}") format("${fmt(f.file)}")`);
      if (f.unicodeRange) desc.push(`unicode-range: ${f.unicodeRange}`);
      css.push({ cat: fam.category, text: `@font-face { ${desc.join('; ')}; }` });
      outFiles.push({ path: `${WEB_ROOT}/${fam.id}/${f.file}`, style: f.style, weight, subset: f.subset, bytes: buf.length, ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}) });
    }
    const nameLicence = /open font licen[cs]e|OFL/i.test(licenceText) ? 'OFL-1.1' : /apache/i.test(licenceText) ? 'Apache-2.0' : null;
    const all = [...feats].sort();
    const P = primary || {};
    families.push({
      id: fam.id, family: fam.css, css: `"${fam.css}"`, group: fam.group || fam.css, category: fam.category, classification: fam.cls,
      licence: L.licence, licenceInFile: nameLicence, licenceText: licenceText ? licenceText.replace(/\s+/g, ' ').slice(0, 160) : null,
      source: L.upstream, deliveredVia: L.via === 'fontsource' ? `Fontsource CDN (npm @fontsource${files[0].variable ? '-variable' : ''}/${fam.id}@${L.npmVersion})` : 'full upstream file',
      version: (L.version || versionText || '').replace(/^Version\s*/i, '').split(';')[0].trim() || null,
      variable: !!axes, axes: axes ? Object.fromEntries(Object.entries(axes).map(([t, a]) => [t, { min: a.min, default: a.default, max: a.max, name: a.name }])) : null,
      weights: [...weights].sort((a, b) => a - b), italics, color,
      subsets: [...new Set(files.map((f) => f.subset))],
      features: { notable: all.filter((t) => NOTABLE.includes(t) || /^ss\d\d$/.test(t) || /^cv\d\d$/.test(t) || t === 'kern'), all },
      metrics: { unitsPerEm: P.upm, xHeight: P.xHeight ? +P.xHeight.toFixed(3) : null, capHeight: P.capHeight ? +P.capHeight.toFixed(3) : null,
        ascender: P.ascender ? +P.ascender.toFixed(3) : null, descender: P.descender ? +P.descender.toFixed(3) : null },
      sketch: fam.sketch, bestUse: fam.use,
      bytes: outFiles.reduce((s, f) => s + f.bytes, 0), files: outFiles,
    });
  }
  return { families, css, total };
}

function writeCss(b) {
  const head = `/* Alexandria font pantry — generated by _fetch.mjs on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.
   ${b.families.length} CSS families, ${(b.total / 1048576).toFixed(1)} MB. Every face is open-licensed (see fonts.json / README.md).
   Usage:  <link rel="stylesheet" href="/design/shared/fonts/fonts.css">   then   font-family: "EB Garamond", serif;
   Only the faces a page actually uses are fetched (each @font-face is lazy; unicode-range splits subsets). */\n`;
  let out = head;
  for (const cat of CATEGORY_ORDER) {
    const rows = b.css.filter((c) => c.cat === cat);
    if (!rows.length) continue;
    out += `\n/* ── ${CATEGORY_TITLES[cat]} ${'─'.repeat(Math.max(4, 70 - CATEGORY_TITLES[cat].length))} */\n` + rows.map((r) => r.text).join('\n') + '\n';
  }
  fs.writeFileSync(path.join(HERE, 'fonts.css'), out);
}

async function main() {
  if (!OFFLINE) { console.log(`Resolving ${FAMILIES.length} families…`); await resolveAll(); }
  const b = build();
  let extra = {};
  try { extra = await import('./_editorial.mjs'); } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }
  if (extra.RECIPES) for (const f of b.families) if (extra.RECIPES[f.id]) f.recipe = extra.RECIPES[f.id];
  if (extra.PIXEL) for (const f of b.families) if (extra.PIXEL[f.id]) Object.assign(f, extra.PIXEL[f.id]);
  writeCss(b);
  const counts = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, { cssFamilies: b.families.filter((f) => f.category === c).length, groups: new Set(b.families.filter((f) => f.category === c).map((f) => f.group)).size }]));
  const index = {
    name: 'Alexandria font pantry', generated: new Date().toISOString().slice(0, 10), root: WEB_ROOT, stylesheet: `${WEB_ROOT}/fonts.css`,
    totalBytes: b.total, counts, categories: CATEGORY_TITLES,
    pairings: extra.PAIRINGS || [], families: b.families,
  };
  fs.writeFileSync(path.join(HERE, 'fonts.json'), JSON.stringify(index, null, 1));
  if (extra.renderReadme) fs.writeFileSync(path.join(HERE, 'README.md'), extra.renderReadme(index));
  const groups = new Set(b.families.map((f) => f.group)).size;
  console.log(`\n${b.families.length} CSS families in ${groups} family groups, ${(b.total / 1048576).toFixed(2)} MB`);
  for (const c of CATEGORY_ORDER) console.log(`  ${c.padEnd(12)} ${String(counts[c].groups).padStart(3)} groups  ${String(counts[c].cssFamilies).padStart(3)} css families`);
  const mismatched = b.families.filter((f) => f.licenceInFile && f.licenceInFile !== f.licence);
  const unverified = b.families.filter((f) => !f.licenceInFile);
  if (mismatched.length) console.log('licence mismatch (index vs name table):', mismatched.map((f) => f.id).join(', '));
  if (unverified.length) console.log('no licence string in name table (index licence only):', unverified.map((f) => f.id).join(', '));
  const missing = FAMILIES.filter((f) => !b.families.find((x) => x.id === f.id)).map((f) => f.id);
  if (missing.length) console.log('MISSING:', missing.join(', '));
  if (failures.length) { console.log('FAILED:'); for (const f of failures) console.log('  ', f.id, '—', f.error); process.exitCode = 1; }
}
await main();
