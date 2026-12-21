// Zero-dependency static file server shared by serve.mjs and shot.mjs.
// Serves the repository root so every prototype can use ES modules, fetch() and relative paths.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.glsl': 'text/plain; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8', '.frag': 'text/plain; charset=utf-8',
  '.vert': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.map': 'application/json',
  '.bin': 'application/octet-stream',
};

// /design/manifest.json is generated on request (see manifest.mjs), so the gallery always sees the
// current state of design/ on reload. Falls back to the file on disk if generation fails.
async function serveManifest(res) {
  try {
    const { buildManifest, writeManifest } = await import('./manifest.mjs');
    const body = writeManifest(buildManifest());
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    res.end(body);
    return true;
  } catch (err) {
    console.error('manifest generation failed:', err);
    return false;
  }
}

const VERDICTS_REL = '/design/exhibition/owner-verdicts.json';
const MAX_VERDICTS_BYTES = 64 * 1024;
const LOCAL_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLocalOrigin(origin) {
  return !origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin);
}

function readBodyLimit(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error('payload too large'), { status: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!settled) { settled = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', err => { if (!settled) { settled = true; reject(err); } });
  });
}

async function handlePutVerdicts(req, res) {
  const addr = req.socket?.remoteAddress || '';
  if (!LOCAL_ADDRS.has(addr) || !isLocalOrigin(req.headers.origin)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('forbidden');
  }
  let raw;
  try {
    raw = await readBodyLimit(req, MAX_VERDICTS_BYTES);
  } catch (err) {
    res.writeHead(err.status || 400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(err.message || 'bad request');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('must be a JSON object');
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('invalid json: ' + (err.message || err));
  }
  const target = path.join(ROOT, 'design', 'exhibition', 'owner-verdicts.json');
  const tmp = path.join(path.dirname(target), `.owner-verdicts.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(parsed, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, target);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('write failed: ' + (err.message || err));
  }
  res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end('{"ok":true}');
}

export function createStaticServer(root = ROOT) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let rel = decodeURIComponent(url.pathname);
      if (req.method === 'PUT') {
        if (rel === VERDICTS_REL && path.resolve(root) === ROOT) return await handlePutVerdicts(req, res);
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
        return res.end('method not allowed');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
        return res.end('method not allowed');
      }
      if (rel === '/design/manifest.json' && path.resolve(root) === ROOT && await serveManifest(res)) return;
      let file = path.join(root, rel);
      if (!file.startsWith(root)) { res.writeHead(403); return res.end('forbidden'); }
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
        if (!rel.endsWith('/')) { res.writeHead(302, { Location: rel + '/' + url.search }); return res.end(); }
        file = path.join(file, 'index.html');
      }
      if (!fs.existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('404 ' + rel); }
      const stat = fs.statSync(file);
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
      if (req.method === 'HEAD') {
        res.writeHead(200, { ...headers, 'Content-Length': stat.size });
        return res.end();
      }
      const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
      if (range) {
        const start = range[1] ? parseInt(range[1], 10) : 0;
        const end = range[2] ? parseInt(range[2], 10) : stat.size - 1;
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...headers, 'Content-Length': stat.size });
      fs.createReadStream(file).pipe(res);
    } catch (err) {
      res.writeHead(500); res.end(String(err));
    }
  });
}

export function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });
}
