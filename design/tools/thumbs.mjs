#!/usr/bin/env node
// thumbs.mjs — generates screen-size WebP thumbnails into design/exhibition/thumbs/
// mirroring paths relative to design/. Safe to re-run: skips up-to-date thumbnails.
//
//   node design/tools/thumbs.mjs            create missing or stale thumbnails
//   node design/tools/thumbs.mjs --force    regenerate all thumbnails
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESIGN = path.resolve(HERE, '..');
const THUMBS = path.join(DESIGN, 'exhibition', 'thumbs');
const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const FORCE = process.argv.includes('--force');
const CONCURRENCY = 6;

const ls = dir => {
  try { return fs.readdirSync(dir).filter(n => !n.startsWith('.')).sort(); }
  catch { return []; }
};
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function thumbPathFor(absSrc) {
  const rel = path.relative(DESIGN, absSrc);
  const parsed = path.parse(rel);
  return path.join(THUMBS, parsed.dir, parsed.name + '.webp');
}

function collectJobs() {
  const jobs = [];
  const seen = new Set();
  const add = (absSrc, maxW, quality = 85) => {
    const key = path.resolve(absSrc);
    if (seen.has(key) || !fs.existsSync(key)) return;
    if (!IMG_EXT.has(path.extname(key).toLowerCase())) return;
    seen.add(key);
    jobs.push({ src: key, dest: thumbPathFor(key), maxW, quality });
  };

  // 1. Direction exhibition captures (3200x2000 -> 1200w)
  const capRoot = path.join(DESIGN, 'exhibition', 'originals', 'captures-2x');
  for (const dir of ls(capRoot)) {
    const d = path.join(capRoot, dir);
    if (!isDir(d)) continue;
    for (const f of ls(d)) add(path.join(d, f), 1200, 86);
  }

  // 2. Graph stills matching 01..06 (excluding 10k and @2x) -> 1200w
  const graphRoot = path.join(DESIGN, 'graphs');
  for (const gid of ls(graphRoot)) {
    if (gid.startsWith('_')) continue;
    const shotsDir = path.join(graphRoot, gid, 'shots');
    if (!isDir(shotsDir)) continue;
    for (const f of ls(shotsDir)) {
      const fl = f.toLowerCase();
      if (/^0[1-6]-/.test(fl) && !fl.includes('10k') && !fl.includes('@2x')) {
        add(path.join(shotsDir, f), 1200, 86);
      }
    }
  }

  // 3. Innovation showcase crops (up to 1600w so wide motion strips stay legible)
  const showcaseRoot = path.join(DESIGN, 'exhibition', 'showcase');
  for (const f of ls(showcaseRoot)) add(path.join(showcaseRoot, f), 1600, 86);

  // 4. Large print contact sheets (root + directions/) -> small thumbnails (640w)
  const exRoot = path.join(DESIGN, 'exhibition');
  for (const f of ls(exRoot)) {
    const abs = path.join(exRoot, f);
    if (!isDir(abs) && IMG_EXT.has(path.extname(f).toLowerCase())) add(abs, 640, 82);
  }
  const exDirs = path.join(exRoot, 'directions');
  for (const f of ls(exDirs)) {
    const abs = path.join(exDirs, f);
    if (!isDir(abs) && IMG_EXT.has(path.extname(f).toLowerCase())) add(abs, 640, 82);
  }

  return jobs;
}

function isStale(src, dest) {
  if (FORCE || !fs.existsSync(dest)) return true;
  try {
    const s = fs.statSync(src);
    const d = fs.statSync(dest);
    return d.size === 0 || d.mtimeMs < s.mtimeMs;
  } catch { return true; }
}

function runFfmpeg(job) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(job.dest), { recursive: true });
    const tmp = job.dest + `.${process.pid}.tmp.webp`;
    // Scale down to maxW without ever upscaling; preserve aspect ratio cleanly.
    const vf = `scale='min(${job.maxW},iw)':-1:flags=lanczos`;
    const args = [
      '-y', '-loglevel', 'error',
      '-i', job.src,
      '-vf', vf,
      '-c:v', 'libwebp',
      '-quality', String(job.quality),
      '-compression_level', '4',
      '-frames:v', '1',
      tmp,
    ];
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => {
      if (code === 0 && fs.existsSync(tmp) && fs.statSync(tmp).size > 0) {
        try { fs.renameSync(tmp, job.dest); resolve(); }
        catch (e) { try { fs.unlinkSync(tmp); } catch {} reject(e); }
      } else {
        try { fs.unlinkSync(tmp); } catch {}
        reject(new Error(`ffmpeg exited ${code} for ${path.relative(DESIGN, job.src)}: ${err.trim()}`));
      }
    });
  });
}

async function main() {
  const t0 = Date.now();
  const jobs = collectJobs();
  const todo = jobs.filter(j => isStale(j.src, j.dest));
  let done = 0, failed = 0;

  let idx = 0;
  async function worker() {
    while (idx < todo.length) {
      const job = todo[idx++];
      try {
        await runFfmpeg(job);
        done++;
      } catch (e) {
        failed++;
        console.error('[thumbs]', e.message);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length || 1) }, worker));

  const skipped = jobs.length - todo.length;
  console.log(`thumbs: ${done} generated, ${skipped} up-to-date, ${failed} failed (${jobs.length} total) — ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (failed) process.exit(1);
}

main();
