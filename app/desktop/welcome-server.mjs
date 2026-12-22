import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { safeResolve } from '../server/fs-atomic.mjs';
import { serveStatic } from '../server/static.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WELCOME_ROOT = path.join(__dirname, 'welcome');
const UI_ROOT = path.resolve(__dirname, '..', 'ui');

const WELCOME_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/**
 * Tiny 127.0.0.1-only HTTP server for the First-Run and Archive Switcher view,
 * reusing bundled fonts, scale.css, and theme CSS without weakening Electron's network filter.
 */
export async function startWelcomeServer() {
  const server = http.createServer((req, res) => {
    (async () => {
      const method = (req.method || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method not allowed');
        return;
      }

      const rawUrl = req.url || '/';
      const pathname = rawUrl.split('?')[0].split('#')[0] || '/';

      if (pathname.startsWith('/ui/')) {
        const handled = await serveStatic(req, res, { uiRoot: UI_ROOT });
        if (!handled && !res.headersSent) {
          res.writeHead(404);
          res.end('Not found');
        }
        return;
      }

      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      let filePath;
      try {
        filePath = safeResolve(WELCOME_ROOT, rel);
      } catch {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      try {
        const data = await fs.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': WELCOME_MIME[ext] || 'application/octet-stream',
          'Content-Length': String(data.length),
          'Cache-Control': 'no-store',
        });
        res.end(method === 'HEAD' ? undefined : data);
      } catch {
        res.writeHead(404);
        res.end('Not found');
      }
    })().catch(() => {
      if (!res.headersSent) {
        res.writeHead(500);
        res.end('Server error');
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', resolve);
    server.listen(0, '127.0.0.1');
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const origin = `http://127.0.0.1:${port}`;

  const close = () =>
    new Promise((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    });

  return { server, port, origin, close };
}
