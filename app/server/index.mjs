import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { serveStatic } from './static.mjs';
import { ensureArchiveLayout } from './archive.mjs';
import { httpError, sendJson } from './http.mjs';
import { loadRoutes, dispatchApi } from './router.mjs';

const DEFAULT_ARCHIVE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive');
const DEFAULT_PORT = 4180;
const BIND_HOST = '127.0.0.1';

export function createAppServer({ archiveDir, routesDir, routes } = {}) {
  const resolvedArchiveDir = path.resolve(archiveDir || DEFAULT_ARCHIVE);
  let loadedRoutes = routes || null;
  let routesPromise = null;

  async function getRoutes() {
    if (loadedRoutes) return loadedRoutes;
    if (!routesPromise) {
      routesPromise = loadRoutes(routesDir).then(
        (r) => {
          loadedRoutes = r;
          return r;
        },
        (err) => {
          routesPromise = null;
          throw err;
        }
      );
    }
    return routesPromise;
  }

  const server = http.createServer((req, res) => {
    (async () => {
      const rawUrl = req.url || '/';
      const qIdx = rawUrl.indexOf('?');
      const hashIdx = rawUrl.indexOf('#');
      let endIdx = rawUrl.length;
      if (qIdx !== -1 && qIdx < endIdx) endIdx = qIdx;
      if (hashIdx !== -1 && hashIdx < endIdx) endIdx = hashIdx;
      const rawPath = rawUrl.slice(0, endIdx) || '/';

      if (rawPath === '/api' || rawPath.startsWith('/api/')) {
        let parsedUrl;
        try {
          parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
        } catch {
          sendJson(res, 400, { error: 'Malformed request URL.' });
          return;
        }
        if (parsedUrl.pathname !== '/api' && !parsedUrl.pathname.startsWith('/api/')) {
          sendJson(res, 403, { error: 'Invalid API path.' });
          return;
        }
        const activeRoutes = await getRoutes();
        await dispatchApi(activeRoutes, req, res, parsedUrl, resolvedArchiveDir);
        return;
      }

      const handled = await serveStatic(req, res);
      if (!handled && !res.headersSent) {
        sendJson(res, 404, { error: 'Not found.' });
      }
    })().catch((err) => {
      const statusCode =
        err && typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
          ? err.statusCode
          : 500;
      const message =
        err && typeof err.message === 'string' && err.message.trim()
          ? err.message.trim()
          : 'Internal server error.';

      if (!res.headersSent) {
        sendJson(res, statusCode, { error: message });
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  return server;
}

export async function startServer({
  archiveDir,
  port = DEFAULT_PORT,
  host = BIND_HOST,
  routesDir,
} = {}) {
  const resolvedArchiveDir = path.resolve(archiveDir || DEFAULT_ARCHIVE);
  const bindHost = BIND_HOST;
  if (host && host !== BIND_HOST) {
    throw httpError(400, 'Alexandria server only binds to 127.0.0.1.');
  }

  await ensureArchiveLayout(resolvedArchiveDir);
  const routes = await loadRoutes(routesDir);

  const server = createAppServer({
    archiveDir: resolvedArchiveDir,
    routes,
  });

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, bindHost);
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  const close = () =>
    new Promise((resolve, reject) => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
    });

  return {
    server,
    port: actualPort,
    host: bindHost,
    archiveDir: resolvedArchiveDir,
    close,
  };
}

function parseCliArgs(argv) {
  let archiveDir = null;
  let port = DEFAULT_PORT;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--archive') {
      const val = argv[++i];
      if (!val) throw new Error('Missing value for --archive.');
      archiveDir = val;
    } else if (arg.startsWith('--archive=')) {
      const val = arg.slice('--archive='.length);
      if (!val) throw new Error('Missing value for --archive.');
      archiveDir = val;
    } else if (arg === '--port') {
      const val = argv[++i];
      if (val === undefined) throw new Error('Missing value for --port.');
      port = Number(val);
    } else if (arg.startsWith('--port=')) {
      const val = arg.slice('--port='.length);
      if (!val) throw new Error('Missing value for --port.');
      port = Number(val);
    }
  }

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port number: ${port}`);
  }

  return { archiveDir, port };
}

function isDirectEntry() {
  if (!process.argv[1]) return false;
  const entry = path.resolve(process.argv[1]);
  const self = path.resolve(fileURLToPath(import.meta.url));
  if (process.platform === 'win32') {
    return entry.toLowerCase() === self.toLowerCase();
  }
  return entry === self;
}

if (isDirectEntry()) {
  (async () => {
    const { archiveDir, port } = parseCliArgs(process.argv.slice(2));
    const started = await startServer({ archiveDir, port });
    console.log(
      `Alexandria server listening at http://${started.host}:${started.port}/ (archive: ${started.archiveDir})`
    );
  })().catch((err) => {
    console.error(`Failed to start Alexandria server: ${err?.message || err}`);
    process.exit(1);
  });
}
