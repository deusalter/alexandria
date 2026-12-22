import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { serveStatic } from './static.mjs';
import {
  ensureArchiveLayout,
  retainArchiveIndex,
  releaseArchiveIndex,
  beginArchiveMutation,
  flushArchiveWatchChanges,
  endArchiveMutation,
} from './archive.mjs';
import { attachArchiveEvents, closeEventStreams } from './events.mjs';
import { httpError, sendJson } from './http.mjs';
import { loadRoutes, dispatchApi } from './router.mjs';
import { ensureBackupScheduler, stopBackupScheduler } from './routes/export.mjs';

const DEFAULT_ARCHIVE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive');
const DEFAULT_PORT = 4180;
const BIND_HOST = '127.0.0.1';

function isLongRunningAgentRoute(pathname) {
  return (
    pathname === '/api/summon' ||
    pathname.startsWith('/api/summon/') ||
    pathname === '/api/arrange' ||
    pathname.startsWith('/api/arrange/')
  );
}

function mutationScopeForPath(pathname) {
  if (pathname === '/api/arrange' || pathname.startsWith('/api/arrange/')) return [];
  if (pathname === '/api/annotations' || pathname.startsWith('/api/annotations/')) return ['notes'];
  if (pathname === '/api/manuscripts' || pathname.startsWith('/api/manuscripts/')) return ['manuscripts'];
  if (pathname === '/api/drafts' || pathname.startsWith('/api/drafts/')) return ['manuscripts'];
  if (pathname === '/api/memory' || pathname.startsWith('/api/memory/')) return ['memory/yours'];
  if (pathname === '/api/notes' || pathname.startsWith('/api/notes/')) return ['memory/notes'];
  if (pathname === '/api/state' || pathname.startsWith('/api/state/')) return ['state.json'];
  if (pathname === '/api/summon' || pathname.startsWith('/api/summon/')) return ['summons'];
  if (pathname === '/api/agents' || pathname.startsWith('/api/agents/')) return ['memory/agents'];
  if (pathname === '/api/works' || pathname.startsWith('/api/works/') || pathname === '/api/import' || pathname.startsWith('/api/import/') || pathname === '/api/trash' || pathname.startsWith('/api/trash/')) {
    return ['books:meta'];
  }
  return null;
}

export function createAppServer({ archiveDir, routesDir, routes } = {}) {
  const resolvedArchiveDir = path.resolve(archiveDir || DEFAULT_ARCHIVE);
  let loadedRoutes = routes || null;
  let routesPromise = null;
  const inFlightMutations = new Set();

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
        const method = (req.method || 'GET').toUpperCase();
        const isMutation = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
        const rawClientId = req.headers['x-alexandria-client'];
        const clientId = typeof rawClientId === 'string' && rawClientId.trim() ? rawClientId.trim().slice(0, 128) : null;
        const scope = isMutation ? mutationScopeForPath(parsedUrl.pathname) : null;
        const tracksIndexMutation = isMutation && !(Array.isArray(scope) && scope.length === 0);
        const tracksCloseWait = isMutation && !isLongRunningAgentRoute(parsedUrl.pathname);
        if (tracksIndexMutation) {
          await flushArchiveWatchChanges(resolvedArchiveDir).catch(() => {});
          beginArchiveMutation(resolvedArchiveDir, scope, { clientId });
        }
        let settleMutation = null;
        let mutationToken = null;
        if (tracksCloseWait) {
          mutationToken = new Promise((resolve) => { settleMutation = resolve; });
          inFlightMutations.add(mutationToken);
        }
        try {
          await dispatchApi(activeRoutes, req, res, parsedUrl, resolvedArchiveDir);
        } finally {
          if (tracksIndexMutation) {
            try {
              await endArchiveMutation(resolvedArchiveDir, scope, { clientId }).catch(() => {});
            } finally {
              if (tracksCloseWait) {
                inFlightMutations.delete(mutationToken);
                settleMutation();
              }
            }
          } else if (tracksCloseWait) {
            inFlightMutations.delete(mutationToken);
            settleMutation();
          }
        }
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

  server._waitForMutations = async () => {
    while (inFlightMutations.size > 0) {
      await Promise.allSettled([...inFlightMutations]);
    }
  };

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

  const routesPromise = loadRoutes(routesDir);
  await ensureArchiveLayout(resolvedArchiveDir, { deferTempCleanup: true });
  const archiveIndex = retainArchiveIndex(resolvedArchiveDir, { watch: true });
  let routes;
  try {
    [, routes] = await Promise.all([
      archiveIndex.warmStart({ watch: true }),
      routesPromise,
    ]);
  } catch (err) {
    releaseArchiveIndex(resolvedArchiveDir);
    throw err;
  }
  attachArchiveEvents(resolvedArchiveDir);
  ensureBackupScheduler(resolvedArchiveDir);
  let releasedIndex = false;
  const releaseIndexOnce = () => {
    if (releasedIndex) return;
    releasedIndex = true;
    stopBackupScheduler(resolvedArchiveDir);
    closeEventStreams(resolvedArchiveDir);
    releaseArchiveIndex(resolvedArchiveDir);
  };

  const server = createAppServer({
    archiveDir: resolvedArchiveDir,
    routes,
  });

  try {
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
  } catch (err) {
    releaseIndexOnce();
    throw err;
  }

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  const close = () =>
    new Promise((resolve, reject) => {
      closeEventStreams(resolvedArchiveDir);
      server.close(async (err) => {
        try {
          if (typeof server._waitForMutations === 'function') {
            await server._waitForMutations();
          }
          await archiveIndex.flushPendingSync().catch(() => {});
        } finally {
          releaseIndexOnce();
        }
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
