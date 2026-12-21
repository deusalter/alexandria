#!/usr/bin/env node
// manifest.mjs — scans design/ and describes everything in it for the gallery (design/index.html).
//
//   node design/tools/manifest.mjs          writes design/manifest.json
//   import { buildManifest, writeManifest } from './manifest.mjs'
//
// Tolerant by construction: every meta.json / mockups.json / tour.json is optional and may be
// malformed; the filesystem is the ground truth, meta only adds titles and captions. Unknown
// folders are listed under `other`. Nothing in here may throw out of buildManifest().
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DESIGN = path.resolve(HERE, '..');
export const MANIFEST_PATH = path.join(DESIGN, 'manifest.json');

export const SURFACES = [
  { id: 'library', label: 'Library' },
  { id: 'reader', label: 'Reader' },
  { id: 'studio', label: 'Writing Studio' },
  { id: 'summon', label: 'Summoning' },
  { id: 'human-memory', label: 'Human Memory' },
  { id: 'agent-memory', label: 'Agent Memory' },
  { id: 'discovery', label: 'Discovery' },
  { id: 'graph', label: 'Knowledge Graph' },
];
const SURFACE_IDS = SURFACES.map(s => s.id);

const IMG = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg']);
const VID = new Set(['.webm', '.mp4', '.mov']);
const DOC = new Set(['.md', '.markdown']);
const KNOWN_TOP = new Set(['directions', 'mockups', 'graphs', 'studies', 'research', 'reviews', 'exhibition',
  'shell', 'intelligent-ui', 'themes-prep', 'docs', 'shared', 'tools', 'gallery', 'manifest.json', 'index.html', 'node_modules']);

// ---------- small, safe helpers ----------
const url = abs => '/design/' + path.relative(DESIGN, abs).split(path.sep).join('/');
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const ls = dir => { try { return fs.readdirSync(dir).filter(n => !n.startsWith('.')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })); } catch { return []; } };
const ext = f => path.extname(f).toLowerCase();
const str = v => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'number' ? String(v) : '');
const arr = v => (Array.isArray(v) ? v : []);
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

function readJSON(p) {
  if (!exists(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); }
  catch (e) { return { __error: String(e.message || e) }; }
}
function readText(p, max = 200000) {
  try { return fs.readFileSync(p, 'utf8').slice(0, max); } catch { return ''; }
}
function mdTitle(p) {
  const t = readText(p, 4000);
  const m = /^#\s+(.+)$/m.exec(t);
  return m ? m[1].replace(/[*_`]/g, '').trim() : path.basename(p, path.extname(p));
}
function mdLede(p) {
  const t = readText(p, 6000).split(/\r?\n/);
  for (const line of t) {
    const l = line.trim();
    if (!l || l.startsWith('#') || l.startsWith('|') || l.startsWith('```') || l.startsWith('---')) continue;
    return l.replace(/[*_`]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').slice(0, 320);
  }
  return '';
}
function mtime(p) { try { return Math.round(fs.statSync(p).mtimeMs); } catch { return 0; } }
function size(p) { try { return fs.statSync(p).size; } catch { return 0; } }

// ---------- image dimensions (header sniffing, cached by mtime+size) ----------
const dimCache = new Map();
function imageSize(p) {
  let st; try { st = fs.statSync(p); } catch { return null; }
  const key = p + '|' + st.mtimeMs + '|' + st.size;
  if (dimCache.has(key)) return dimCache.get(key);
  let out = null;
  try {
    const fd = fs.openSync(p, 'r');
    let buf = Buffer.alloc(Math.min(st.size, 64));
    fs.readSync(fd, buf, 0, buf.length, 0);
    // Only JPEG (marker walk) and SVG need more than the first bytes.
    if ((buf[0] === 0xff && buf[1] === 0xd8) || ext(p) === '.svg') { buf = Buffer.alloc(Math.min(st.size, 256 * 1024)); fs.readSync(fd, buf, 0, buf.length, 0); }
    fs.closeSync(fd);
    out = sniff(buf, ext(p));
  } catch { out = null; }
  dimCache.set(key, out);
  return out;
}
function sniff(b, e) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const c = b.toString('ascii', 12, 16);
    if (c === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (c === 'VP8L') { const n = b.readUInt32LE(21); return { w: (n & 0x3fff) + 1, h: ((n >> 14) & 0x3fff) + 1 }; }
    if (c === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (e === '.svg') {
    const t = b.toString('utf8', 0, Math.min(b.length, 4000));
    const vb = /viewBox="[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)"/.exec(t);
    if (vb) return { w: Math.round(+vb[1]), h: Math.round(+vb[2]) };
  }
  return null;
}

// A HiDPI capture is meant to be shown at half its pixel width.
const density = f => (/(@2x|[-_]2x|[-_]x2)\b/i.test(f) ? 2 : 1);

function image(abs, extra = {}) {
  const d = imageSize(abs);
  return { src: url(abs), file: path.basename(abs), w: d?.w || null, h: d?.h || null, density: density(path.basename(abs)), ...extra };
}

function surfaceOf(text) {
  const t = String(text || '').toLowerCase();
  const out = [];
  for (const s of SURFACE_IDS) if (t.includes(s)) out.push(s);
  if (/memory/.test(t.replace(/(human|agent)-memory/g, ''))) out.push('human-memory', 'agent-memory');
  if (!out.length) {
    if (/summon|gloss|ask/.test(t)) out.push('summon');
    if (/studio|manuscript|writing/.test(t)) out.push('studio');
    if (/discover|swell|graft/.test(t)) out.push('discovery');
    if (/graph|chart|plate|planisphere/.test(t) && !out.length) out.push('graph');
  }
  return out;
}

// Files in a shots/ dir, merged with meta captions. Meta order first, then unlisted files.
function collectShots(dir, metaShots, base) {
  const shotsDir = path.join(dir, 'shots');
  const seen = new Set();
  const images = [], videos = [];
  for (const s of arr(metaShots)) {
    const o = obj(s) || (typeof s === 'string' ? { file: s } : null);
    if (!o) continue;
    const f = str(o.file || o.src || o.path || o.shot);
    if (!f) continue;
    const abs = /^\/?design\//.test(f) ? path.resolve(DESIGN, '..', f.replace(/^\//, '')) : path.resolve(base || dir, f);
    const fixed = exists(abs) ? abs : path.join(shotsDir, path.basename(f));
    if (!exists(fixed)) continue;
    seen.add(path.resolve(fixed));
    const e = ext(fixed);
    const entry = { caption: str(o.caption || o.title || o.note), surface: str(o.surface) || null, listed: true };
    if (VID.has(e)) videos.push({ src: url(fixed), file: path.basename(fixed), ...entry });
    else if (IMG.has(e)) images.push(image(fixed, entry));
  }
  for (const f of ls(shotsDir)) {
    const abs = path.resolve(shotsDir, f);
    if (seen.has(abs) || isDir(abs)) continue;
    const e = ext(f);
    const entry = { caption: '', surface: null, listed: false };
    if (VID.has(e)) videos.push({ src: url(abs), file: f, ...entry });
    else if (IMG.has(e)) images.push(image(abs, entry));
  }
  for (const im of images) {
    if (!im.surface) { const s = surfaceOf(im.file); im.surface = s[0] || null; }
    im.hero = /hero/i.test(im.file);
    im.tour = /^tour-/i.test(im.file);
  }
  return { images, videos };
}

function mdFiles(dir, recurse = false, depth = 0) {
  const out = [];
  for (const f of ls(dir)) {
    const abs = path.join(dir, f);
    if (isDir(abs)) { if (recurse && depth < 3 && !f.startsWith('_') && f !== 'node_modules') out.push(...mdFiles(abs, true, depth + 1)); continue; }
    if (DOC.has(ext(f))) out.push({ src: url(abs), file: f, title: mdTitle(abs), lede: mdLede(abs), bytes: size(abs), mtime: mtime(abs) });
  }
  return out;
}

function extraFields(meta, known) {
  const o = obj(meta); if (!o) return {};
  const out = {};
  for (const [k, v] of Object.entries(o)) if (!known.includes(k) && !k.startsWith('__')) out[k] = v;
  return out;
}

function resolveLink(dirAbs, link) {
  const l = str(link);
  if (!l) return null;
  if (/^https?:/.test(l)) return l;
  if (l.startsWith('/')) return l;
  if (l.startsWith('design/')) return '/' + l;
  return url(path.join(dirAbs, l.split(/[?#]/)[0])) + l.slice(l.split(/[?#]/)[0].length);
}

// ---------- sections ----------
const DIR_KNOWN = ['id', 'name', 'title', 'tagline', 'premise', 'influences', 'palette', 'fonts', 'spatialModel', 'provenance',
  'honestyRule', 'surfaces', 'shots', 'keys', 'weaknesses', 'knownWeaknesses', 'unresolved', 'hero'];

function directions() {
  const root = path.join(DESIGN, 'directions');
  return ls(root).filter(d => isDir(path.join(root, d)) && !d.startsWith('_')).map(id => {
    const dir = path.join(root, id);
    const meta = readJSON(path.join(dir, 'meta.json')) || {};
    const m = obj(meta) || {};
    const { images, videos } = collectShots(dir, m.shots, dir);
    const routes = {};
    const surf = obj(m.surfaces) || {};
    const protoFile = exists(path.join(dir, 'index.html')) ? 'index.html' : null;
    for (const s of SURFACE_IDS) {
      const r = surf[s] ? resolveLink(dir, surf[s]) : protoFile ? url(path.join(dir, protoFile)) + '#' + s : null;
      if (r) routes[s] = r;
    }
    for (const [k, v] of Object.entries(surf)) if (!routes[k]) { const r = resolveLink(dir, v); if (r) routes[k] = r; }
    const weak = m.weaknesses ?? m.knownWeaknesses ?? m.unresolved ?? null;
    const heroFile = str(m.hero);
    let hero = heroFile ? images.find(i => i.file === path.basename(heroFile)) : null;
    hero = hero || images.find(i => i.surface === 'library' && !i.tour && !i.hero) || images.find(i => i.hero && i.w && i.w >= 1800) || images[0] || null;
    return {
      id, num: (/^(\d+)/.exec(id) || [])[1] || '',
      name: str(m.name || m.title) || id.replace(/^\d+-/, '').replace(/^./, c => c.toUpperCase()),
      tagline: str(m.tagline), premise: str(m.premise),
      influences: arr(m.influences).map(str).filter(Boolean),
      palette: arr(m.palette).map(p => (typeof p === 'string' ? { hex: p, role: '' } : { hex: str(p?.hex), role: str(p?.role) })).filter(p => p.hex),
      fonts: arr(m.fonts).map(str).filter(Boolean),
      spatialModel: str(m.spatialModel), provenance: str(m.provenance), honestyRule: str(m.honestyRule),
      keys: typeof m.keys === 'string' ? m.keys : obj(m.keys) || '',
      weaknesses: Array.isArray(weak) ? weak.map(w => (typeof w === 'string' ? w : str(w?.text || w?.title || JSON.stringify(w)))) : typeof weak === 'string' ? [weak] : null,
      path: url(dir) + '/',
      prototype: protoFile ? url(path.join(dir, protoFile)) : null,
      routes,
      design: exists(path.join(dir, 'DESIGN.md')) ? url(path.join(dir, 'DESIGN.md')) : null,
      docs: mdFiles(dir).filter(d => d.file !== 'DESIGN.md'),
      hero: hero ? hero.src : null,
      shots: images, videos,
      tour: exists(path.join(dir, 'shots', 'tour.json')) ? url(path.join(dir, 'shots', 'tour.json')) : null,
      metaError: meta.__error || null,
      status: !exists(path.join(dir, 'meta.json')) ? 'in-progress' : meta.__error ? 'meta-error' : (images.length ? 'ready' : 'no-shots'),
      extra: extraFields(meta, DIR_KNOWN),
      mtime: mtime(dir),
    };
  });
}

function mockups(dirIds) {
  const root = path.join(DESIGN, 'mockups');
  return ls(root).filter(d => isDir(path.join(root, d))).map(id => {
    const dir = path.join(root, id);
    const meta = readJSON(path.join(dir, 'mockups.json')) || readJSON(path.join(dir, 'meta.json')) || {};
    const m = obj(meta) || {};
    const list = arr(m.images || m.shots || (Array.isArray(meta) ? meta : []));
    const seen = new Set(); const images = [];
    for (const it of list) {
      const o = obj(it) || (typeof it === 'string' ? { file: it } : null); if (!o) continue;
      const f = str(o.file || o.src); if (!f) continue;
      const abs = path.resolve(dir, f); if (!exists(abs) || !IMG.has(ext(abs))) continue;
      seen.add(abs);
      const surfaces = [...new Set([...surfaceOf(o.surface), ...surfaceOf(path.basename(f))])];
      images.push(image(abs, { caption: str(o.caption), surface: str(o.surface) || surfaces[0] || null, surfaces, prompt: str(o.prompt) }));
    }
    for (const f of ls(dir)) {
      const abs = path.resolve(dir, f);
      if (seen.has(abs) || !IMG.has(ext(f))) continue;
      const surfaces = surfaceOf(f);
      images.push(image(abs, { caption: '', surface: surfaces[0] || null, surfaces, prompt: '' }));
    }
    return {
      id, direction: dirIds.includes(id) ? id : null, probe: id.startsWith('_'),
      title: str(m.title) || (id === 'graph-visions' ? 'Graph visions' : id),
      generator: str(m.generator), path: url(dir) + '/', images, metaError: meta.__error || null,
    };
  });
}

function graphs() {
  const root = path.join(DESIGN, 'graphs');
  return ls(root).filter(d => isDir(path.join(root, d)) && !d.startsWith('_')).map(id => {
    const dir = path.join(root, id);
    const meta = readJSON(path.join(dir, 'meta.json')) || {};
    const m = obj(meta) || {};
    const { images, videos } = collectShots(dir, m.shots, dir);
    const metaVideo = str(m.video);
    if (metaVideo) {
      const abs = path.resolve(dir, metaVideo);
      if (exists(abs) && !videos.some(v => v.src === url(abs))) videos.unshift({ src: url(abs), file: path.basename(abs), caption: 'Ambient', listed: true });
    }
    const level = l => images.find(i => new RegExp(`(^|[-_])${l}(\\.|[-_]|$)`, 'i').test(i.file) && !i.tour && !/10k/.test(i.file)) || null;
    const proto = exists(path.join(dir, 'index.html')) ? url(path.join(dir, 'index.html')) : null;
    const hero = images.find(i => i.hero) || level('far') || images[0] || null;
    return {
      id, title: str(m.title) || id, tagline: str(m.tagline), concept: str(m.concept), technique: str(m.technique),
      renderer: str(m.renderer), honestyRule: str(m.honestyRule), performance: str(m.performance),
      nodesDefault: typeof m.nodesDefault === 'number' ? m.nodesDefault : null,
      nodesTested: typeof m.nodesTested === 'number' ? m.nodesTested : null,
      keys: typeof m.keys === 'string' ? m.keys : obj(m.keys) || '',
      url: resolveLink(dir, m.url) || proto, ambientUrl: resolveLink(dir, m.ambientUrl) || (proto ? proto + '?ambient=1' : null),
      prototype: proto, path: url(dir) + '/',
      notes: exists(path.join(dir, 'NOTES.md')) ? url(path.join(dir, 'NOTES.md')) : null,
      docs: mdFiles(dir).filter(d => d.file !== 'NOTES.md'),
      levels: { far: level('far')?.src || null, mid: level('mid')?.src || null, near: level('near')?.src || null },
      hero: hero ? hero.src : null,
      video: videos[0]?.src || null,
      shots: images, videos, metaError: meta.__error || null,
      extra: extraFields(meta, ['id', 'title', 'tagline', 'concept', 'technique', 'renderer', 'honestyRule', 'performance', 'nodesDefault', 'nodesTested', 'keys', 'url', 'ambientUrl', 'shots', 'video']),
    };
  });
}

function studies() {
  const root = path.join(DESIGN, 'studies');
  return ls(root).filter(d => isDir(path.join(root, d)) && !d.startsWith('_')).map(id => {
    const dir = path.join(root, id);
    const meta = readJSON(path.join(dir, 'meta.json')) || {};
    const m = obj(meta) || {};
    const used = new Set();
    const img = f => {
      const s = str(f); if (!s) return null;
      const abs = path.resolve(dir, s); if (!exists(abs)) return null;
      used.add(abs);
      return VID.has(ext(abs)) ? { src: url(abs), file: path.basename(abs), video: true } : image(abs);
    };
    const pieces = arr(m.studies || m.pieces || m.items).map((p, i) => {
      const o = obj(p); if (!o) return null;
      const variants = arr(o.variants).map(v => {
        const vo = obj(v); if (!vo) return null;
        return { id: str(vo.id) || '', title: str(vo.title) || str(vo.id), note: str(vo.note || vo.caption), url: resolveLink(dir, vo.url), shot: img(vo.shot || vo.file) };
      }).filter(Boolean);
      const frames = arr(o.frames).map(img).filter(Boolean);
      const shots = arr(o.shots).map(s => img(obj(s) ? s.file : s)).filter(Boolean);
      return {
        id: str(o.id) || String(i + 1), title: str(o.title) || str(o.id) || `Study ${i + 1}`,
        note: str(o.note || o.description), question: str(o.question), answer: str(o.answer), verdict: str(o.verdict),
        url: resolveLink(dir, o.url), shot: img(o.shot || o.image), video: img(o.video), frames, shots, variants,
      };
    }).filter(Boolean);
    const loose = [];
    for (const f of ls(path.join(dir, 'shots'))) {
      const abs = path.resolve(dir, 'shots', f);
      if (used.has(abs) || isDir(abs)) continue;
      if (IMG.has(ext(f))) loose.push(image(abs, { caption: '' }));
      else if (VID.has(ext(f))) loose.push({ src: url(abs), file: f, video: true, caption: '' });
    }
    // Attach loose files to the piece whose id they start with (dark variants, ambient videos, tour frames).
    for (const p of pieces) {
      const re = new RegExp('^(tour-)?' + p.id.replace(/[^a-z0-9]/gi, '.') + '([-_.]|$)', 'i');
      for (let i = loose.length - 1; i >= 0; i--) {
        const f = loose[i];
        if (!re.test(f.file)) continue;
        if (f.video && !p.video) p.video = f; else p.shots.push(f);
        loose.splice(i, 1);
      }
      p.shots.reverse();
    }
    const readme = ['README.md', 'NOTES.md', 'DESIGN.md'].map(f => path.join(dir, f)).find(exists);
    return {
      id, title: str(m.title) || (readme ? mdTitle(readme) : id.charAt(0).toUpperCase() + id.slice(1)),
      lede: readme ? mdLede(readme) : '',
      path: url(dir) + '/', index: exists(path.join(dir, 'index.html')) ? url(path.join(dir, 'index.html')) : null,
      readme: readme ? url(readme) : null, docs: mdFiles(dir).filter(d => !readme || d.src !== url(readme)),
      pieces, loose, metaError: meta.__error || null,
      extra: extraFields(meta, ['id', 'title', 'studies', 'pieces', 'items']),
    };
  });
}

function reviews(knownIds) {
  const root = path.join(DESIGN, 'reviews');
  const files = ls(root).filter(f => DOC.has(ext(f)) && !isDir(path.join(root, f)));
  const evRoot = path.join(root, 'evidence');
  const evDirs = ls(evRoot).filter(d => isDir(path.join(evRoot, d)));
  // Evidence folders are named by reviewer id, which may be a prefix of the review file name (02-reading -> 02-reading-writing.md).
  const evidenceIdFor = rid => evDirs.find(d => d === rid) || evDirs.filter(d => rid.startsWith(d + '-') || rid.startsWith(d)).sort((a, b) => b.length - a.length)[0] || rid;
  const evidenceFor = rid => {
    const d = path.join(evRoot, rid);
    if (!isDir(d)) return [];
    const out = [];
    const walk = (dir, depth) => {
      for (const f of ls(dir)) {
        const abs = path.join(dir, f);
        if (isDir(abs)) { if (depth < 2) walk(abs, depth + 1); continue; }
        if (IMG.has(ext(f))) out.push(image(abs, { group: path.relative(d, dir).split(path.sep).join('/') }));
        else if (VID.has(ext(f))) out.push({ src: url(abs), file: f, video: true, group: path.relative(d, dir).split(path.sep).join('/') });
      }
    };
    walk(d, 0);
    return out;
  };
  const list = files.map(f => {
    const abs = path.join(root, f);
    const id = path.basename(f, ext(f));
    const text = readText(abs, 2_000_000);
    const sections = [];
    for (const mm of text.matchAll(/^##\s+(.+)$/gm)) {
      const h = mm[1].trim();
      const tok = h.split(/[\s—–:·|(]+/)[0].replace(/[`*_]/g, '');
      const match = knownIds.find(k => k === tok) || knownIds.find(k => h.toLowerCase().includes(k.toLowerCase()) && k.length > 3);
      sections.push({ heading: h, id: match || null });
    }
    const md = /\*([^*\n]{10,400})\*/.exec(text.split(/\r?\n/).slice(0, 8).join('\n'));
    return {
      id, file: f, src: url(abs), title: mdTitle(abs), byline: md ? md[1] : '', bytes: size(abs), mtime: mtime(abs),
      sections, evidenceId: evidenceIdFor(id), evidence: evidenceFor(evidenceIdFor(id)),
    };
  });
  const claimed = new Set(list.map(r => r.evidenceId));
  const orphanEvidence = ls(evRoot).filter(d => isDir(path.join(evRoot, d)) && !claimed.has(d)).map(d => ({ id: d, evidence: evidenceFor(d) }));
  return { list, orphanEvidence, dirExists: isDir(root) };
}

const titleFromFile = f => path.basename(f, path.extname(f)).replace(/^\d+[a-z]?-/, '').replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase());
const dirIdFrom = f => { const m = /^(\d{2}-[a-z0-9]+)/i.exec(path.basename(f)); return m && isDir(path.join(DESIGN, 'directions', m[1])) ? m[1] : null; };
const IMG_SIBLING = stem => [...IMG].some(x => exists(stem + x));
function exhibition() {
  const root = path.join(DESIGN, 'exhibition');
  if (!isDir(root)) return { exists: false, sheets: [], docs: [], pages: [], originals: [], other: [] };
  const sheets = [], docs = [], pages = [], originals = [], other = [];
  const walk = (dir, depth) => {
    for (const f of ls(dir)) {
      const abs = path.join(dir, f);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (isDir(abs)) { if (depth < 3 && !f.startsWith('_') && !f.startsWith('.') && f !== 'thumbs') walk(abs, depth + 1); continue; }
      if (f.startsWith('_')) continue;
      const e = ext(f);
      const isOrig = rel.startsWith('originals/');
      const stem = abs.slice(0, -e.length);
      const page = ['.html', '.htm'].map(x => stem + x).find(exists);
      const folder = path.relative(root, dir).split(path.sep).join('/');
      if (IMG.has(e)) (isOrig ? originals : sheets).push(image(abs, { rel, folder, title: titleFromFile(f), direction: dirIdFrom(f) || dirIdFrom(path.basename(dir)), page: page ? url(page) : null }));
      else if (VID.has(e)) other.push({ src: url(abs), file: f, rel, video: true });
      else if (DOC.has(e)) docs.push({ src: url(abs), file: f, rel, title: mdTitle(abs), lede: mdLede(abs), bytes: size(abs) });
      else if ((e === '.html' || e === '.htm') && IMG_SIBLING(stem)) continue;
      else if (e === '.html' || e === '.htm') pages.push({ src: url(abs), file: f, rel, title: (/<title>([^<]+)<\/title>/i.exec(readText(abs, 8000)) || [])[1] || f });
      else if (e !== '.json') other.push({ src: url(abs), file: f, rel });
    }
  };
  walk(root, 0);
  return { exists: true, sheets, docs, pages, originals, other };
}

function docs() {
  const top = ls(DESIGN).filter(f => DOC.has(ext(f))).map(f => {
    const abs = path.join(DESIGN, f);
    return { src: url(abs), file: f, title: mdTitle(abs), lede: mdLede(abs), group: 'Briefs', bytes: size(abs), mtime: mtime(abs) };
  });
  const dd = path.join(DESIGN, 'docs');
  const inDocs = []; const sheets = [];
  for (const f of ls(dd)) {
    const abs = path.join(dd, f);
    if (isDir(abs)) {
      if (f === 'agents') continue;
      const imgs = ls(abs).filter(g => IMG.has(ext(g)));
      if (imgs.length) sheets.push({ id: f, title: titleFromFile(f), path: url(abs) + '/', images: imgs.map(g => image(path.join(abs, g), { title: titleFromFile(g), direction: dirIdFrom(g) })) });
      for (const g of ls(abs)) if (DOC.has(ext(g))) {
        const a2 = path.join(abs, g);
        inDocs.push({ src: url(a2), file: g, title: mdTitle(a2), lede: mdLede(a2), group: f === 'handoffs' ? 'Handoffs' : f, bytes: size(a2), mtime: mtime(a2) });
      }
    } else if (DOC.has(ext(f))) inDocs.push({ src: url(abs), file: f, title: mdTitle(abs), lede: mdLede(abs), group: f.toUpperCase().startsWith('JOURNAL') ? 'Journal' : 'Docs', bytes: size(abs), mtime: mtime(abs) });
  }
  const shared = ['shared/CORPUS.md', 'shared/fonts/README.md', 'shared/vendor/README.md'].map(r => path.join(DESIGN, r)).filter(exists)
    .map(abs => ({ src: url(abs), file: path.basename(abs), title: mdTitle(abs), lede: mdLede(abs), group: 'Shared', bytes: size(abs), mtime: mtime(abs) }));
  const agentsDir = path.join(dd, 'agents');
  const agents = ls(agentsDir).filter(f => f.endsWith('.txt')).map(f => ({ id: path.basename(f, '.txt'), model: readText(path.join(agentsDir, f), 200).trim().split(/\r?\n/)[0] }));
  const journal = inDocs.find(d => d.group === 'Journal') || null;
  return { list: [...top, ...inDocs, ...shared], agents, sheets, journal: journal ? journal.src : null };
}

function research() {
  const root = path.join(DESIGN, 'research');
  return ls(root).filter(f => DOC.has(ext(f))).map(f => {
    const abs = path.join(root, f);
    return { id: path.basename(f, ext(f)), src: url(abs), file: f, title: mdTitle(abs), lede: mdLede(abs), bytes: size(abs), mtime: mtime(abs) };
  });
}

function parseThemeMeta(jsText, fallbackId) {
  let name = fallbackId;
  let swatch = null;
  if (!jsText) return { name, swatch };
  const blockMatch = /AX\.theme\s*\(\s*\{([\s\S]{0,3000})/.exec(jsText);
  let header = blockMatch ? blockMatch[1] : jsText.slice(0, 6000);
  const slotsIdx = header.search(/\bslots\s*:/);
  if (slotsIdx > 0) header = header.slice(0, slotsIdx);
  const findName = s => {
    const m = /\bname\s*:\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(s);
    return m && m[2].trim() ? m[2].replace(/\\(['"`\\])/g, '$1').trim() : '';
  };
  const findSwatch = s => {
    const m = /\bswatch\s*:\s*\{([^}]*)\}/.exec(s);
    if (!m) return null;
    const out = {};
    for (const c of m[1].matchAll(/([a-zA-Z0-9_-]+)\s*:\s*(['"`])(#[0-9a-fA-F]{3,8})\2/g)) out[c[1]] = c[3];
    return Object.keys(out).length ? out : null;
  };
  name = findName(header) || findName(blockMatch ? blockMatch[1] : jsText) || fallbackId;
  swatch = findSwatch(header) || findSwatch(blockMatch ? blockMatch[1] : jsText);
  return { name, swatch };
}

function splitShotName(stem) {
  const m = /^(\d+)[-_](.+)$/.exec(stem);
  return m ? { num: m[1], place: m[2] } : { num: '', place: stem };
}

function shellSection() {
  const root = path.join(DESIGN, 'shell');
  const prepRoot = path.join(DESIGN, 'themes-prep');
  const hasShell = isDir(root);
  const entryAbs = hasShell ? path.join(root, 'index.html') : null;
  const entry = entryAbs && exists(entryAbs) ? url(entryAbs) : null;

  const themesDir = path.join(root, 'themes');
  const themeIds = hasShell ? ls(themesDir).filter(d => isDir(path.join(themesDir, d)) && !d.startsWith('_')) : [];
  const themes = themeIds.map(id => {
    const dir = path.join(themesDir, id);
    const jsPath = path.join(dir, 'theme.js');
    const cssPath = path.join(dir, 'theme.css');
    const meta = exists(jsPath) ? parseThemeMeta(readText(jsPath, 2000000), id) : { name: id, swatch: null };
    return {
      id,
      name: meta.name || id,
      swatch: meta.swatch,
      css: exists(cssPath) ? url(cssPath) : null,
      js: exists(jsPath) ? url(jsPath) : null,
      shots: [],
    };
  });
  const themeById = new Map(themes.map(t => [t.id, t]));
  const matchOrder = [...themeIds].sort((a, b) => b.length - a.length);

  const shotsDir = path.join(root, 'shots');
  const agentShots = [];
  const otherShots = [];
  if (hasShell && isDir(shotsDir)) {
    for (const f of ls(shotsDir)) {
      const abs = path.join(shotsDir, f);
      if (isDir(abs) || !IMG.has(ext(f))) continue;
      const stem = f.slice(0, -ext(f).length);
      if (/^agent[-_]/i.test(f)) {
        const { num, place } = splitShotName(stem.replace(/^agent[-_]/i, ''));
        agentShots.push(image(abs, { num, place }));
        continue;
      }
      const tid = matchOrder.find(id => stem.startsWith(id + '-') || stem.startsWith(id + '_'));
      if (tid) {
        const { num, place } = splitShotName(stem.slice(tid.length + 1));
        themeById.get(tid).shots.push(image(abs, { theme: tid, num, place }));
      } else {
        const prefixMatch = /^[a-z0-9]+[-_](\d+)[-_](.+)$/i.exec(stem);
        const { num, place } = prefixMatch ? { num: prefixMatch[1], place: prefixMatch[2] } : splitShotName(stem);
        otherShots.push(image(abs, { num, place }));
      }
    }
  }

  const notes = hasShell
    ? ls(root).filter(f => DOC.has(ext(f)) && !isDir(path.join(root, f))).map(f => {
        const abs = path.join(root, f);
        return { src: url(abs), file: f, title: mdTitle(abs), bytes: size(abs), mtime: mtime(abs) };
      })
    : [];

  const specimens = isDir(prepRoot)
    ? ls(prepRoot).filter(d => isDir(path.join(prepRoot, d)) && !d.startsWith('_')).map(id => {
        const sdir = path.join(prepRoot, id);
        const sp = path.join(sdir, 'specimen.png');
        const ix = path.join(sdir, 'index.html');
        const hasSp = exists(sp);
        const hasIx = exists(ix);
        if (!hasSp && !hasIx) return null;
        return {
          id,
          num: (/^(\d+)/.exec(id) || [])[1] || '',
          name: id.replace(/^\d+-/, '').replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase()),
          specimen: hasSp ? image(sp) : null,
          index: hasIx ? url(ix) : null,
          path: url(sdir) + '/',
        };
      }).filter(Boolean)
    : [];

  return { exists: hasShell, url: entry, themes, agentShots, otherShots, notes, specimens };
}

function intelligentUiSection() {
  const root = path.join(DESIGN, 'intelligent-ui');
  const hasDir = isDir(root);
  const entryAbs = hasDir ? path.join(root, 'index.html') : null;
  const entry = entryAbs && exists(entryAbs) ? url(entryAbs) : null;
  const shotsDir = path.join(root, 'shots');
  let shot = null;
  if (hasDir && isDir(shotsDir)) {
    const files = ls(shotsDir).filter(f => !isDir(path.join(shotsDir, f)) && IMG.has(ext(f)));
    const pick = files.find(f => /hero/i.test(f))
      || files.find(f => /vellum|1600/i.test(f))
      || files[0]
      || null;
    if (pick) shot = image(path.join(shotsDir, pick));
  }
  return {
    exists: hasDir && !!entry,
    title: 'Intelligent UI',
    url: entry,
    shot,
  };
}

function otherFolders() {
  return ls(DESIGN).filter(f => isDir(path.join(DESIGN, f)) && !KNOWN_TOP.has(f)).map(f => {
    const dir = path.join(DESIGN, f);
    const files = [];
    const walk = (d, depth) => { for (const g of ls(d)) { const a = path.join(d, g); if (isDir(a)) { if (depth < 2) walk(a, depth + 1); } else files.push(a); } };
    walk(dir, 0);
    return {
      id: f, path: url(dir) + '/', index: exists(path.join(dir, 'index.html')) ? url(path.join(dir, 'index.html')) : null,
      images: files.filter(a => IMG.has(ext(a))).slice(0, 200).map(a => image(a)),
      docs: files.filter(a => DOC.has(ext(a))).map(a => ({ src: url(a), file: path.basename(a), title: mdTitle(a) })),
      count: files.length,
    };
  });
}

function guard(name, fn, fallback, errors) {
  try { return fn(); } catch (e) { errors.push(`${name}: ${e && e.stack ? e.stack.split('\n').slice(0, 2).join(' ') : e}`); return fallback; }
}

export function buildManifest() {
  const errors = [];
  const dirs = guard('directions', directions, [], errors);
  const dirIds = dirs.map(d => d.id);
  const mk = guard('mockups', () => mockups(dirIds), [], errors);
  const gr = guard('graphs', graphs, [], errors);
  const st = guard('studies', studies, [], errors);
  const knownIds = [...dirIds, ...gr.map(g => g.id), ...st.map(s => s.id), ...st.flatMap(s => s.pieces.map(p => p.id)).filter(x => x.length > 3)];
  const rv = guard('reviews', () => reviews(knownIds), { list: [], orphanEvidence: [], dirExists: false }, errors);
  const ex = guard('exhibition', exhibition, { exists: false, sheets: [], docs: [], pages: [], originals: [], other: [] }, errors);
  const sh = guard('shell', shellSection, { exists: false, url: null, themes: [], agentShots: [], otherShots: [], notes: [], specimens: [] }, errors);
  const iui = guard('intelligentUi', intelligentUiSection, { exists: false, title: 'Intelligent UI', url: null, shot: null }, errors);
  const dc = guard('docs', docs, { list: [], agents: [], journal: null }, errors);
  const rs = guard('research', research, [], errors);
  const ot = guard('other', otherFolders, [], errors);
  return {
    version: 1,
    generated: new Date().toISOString(),
    surfaces: SURFACES,
    directions: dirs, mockups: mk, graphs: gr, studies: st,
    research: rs, reviews: rv, exhibition: ex, shell: sh, intelligentUi: iui, docs: dc, other: ot,
    errors,
  };
}

// Writes design/manifest.json; returns the JSON text. Skips the write if nothing but the timestamp changed.
export function writeManifest(m = buildManifest()) {
  const text = JSON.stringify(m, null, 1);
  try {
    const old = fs.existsSync(MANIFEST_PATH) ? fs.readFileSync(MANIFEST_PATH, 'utf8') : '';
    const strip = s => s.replace(/"generated":\s*"[^"]*"/, '');
    if (strip(old) !== strip(text)) fs.writeFileSync(MANIFEST_PATH, text);
  } catch { /* read-only checkout: still return the text */ }
  return text;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t0 = Date.now();
  const m = buildManifest();
  writeManifest(m);
  const n = m.directions.reduce((a, d) => a + d.shots.length, 0);
  console.log(`manifest: ${m.directions.length} directions (${n} shots), ${m.mockups.length} mockup sets, ${m.graphs.length} graphs, ` +
    `${m.studies.length} studies, ${m.research.length} research, ${m.reviews.list.length} reviews, ` +
    `exhibition ${m.exhibition.exists ? 'present' : 'absent'}, shell ${m.shell.themes.length} themes (${m.shell.specimens.length} specimens), ${m.docs.list.length} docs, ${m.other.length} other — ${Date.now() - t0} ms`);
  if (m.errors.length) console.log('errors:\n  ' + m.errors.join('\n  '));
}
