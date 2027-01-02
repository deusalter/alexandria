import http from 'node:http';
import { setImmediate as nextTurn } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { sendMissing, serveStatic } from './static.mjs';
import { answerFor } from './writers.mjs';
import { closeNoteIndex, syncNoteIndex } from './notes/index-db.mjs';
import { followEntryRules } from './memory/privacy.mjs';
import { followNoteRules } from './notes/moved-outside.mjs';
import { enterArchiveRequest } from './archive-gate.mjs';
import { MAX_URL_LENGTH, httpError, sendJson } from './http.mjs';
import { loadRoutes, dispatchApi } from './router.mjs';
import {
  API_SECURITY_HEADERS,
  PREVIEW_ENDPOINT,
  createTicketStore,
  extractHeaderToken,
  generateToken,
  isValidConfiguredToken,
  isAllowedHost,
  isAllowedOrigin,
  checkSecFetchSite,
  validateApiAuth,
} from './security.mjs';
import { closeAnswers, forgetAnswers } from './agents/going-on.mjs';
import { saidAtStart } from './vectors-fetch.mjs';

// The desktop shares this event loop. Load the archive, import/export,
// agents and background work in separate turns. The same dependencies
// are ready before either a desktop or a command-line server can start.
await nextTurn();
const [
  {
    ensureArchiveLayout,
    retainArchiveIndex,
    releaseArchiveIndex,
    beginArchiveMutation,
    flushArchiveWatchChanges,
    endArchiveMutation,
    tellOfFiles,
  },
  { attachArchiveEvents, broadcastArchiveChange, closeEventStreams },
  { notePeerActivity, startSyncMonitor, stopSyncMonitor },
  { clearArchiveOpening, noteArchiveOpening },
  { recordHistoryActivity, startHistoryScheduler, stopHistoryScheduler },
  { finishMove },
  { finishAllRenames },
  { noted },
] = await Promise.all([
  import('./archive.mjs'),
  import('./events.mjs'),
  import('./sync/engine.mjs'),
  import('./sync/archive-meta.mjs'),
  import('./history/engine.mjs'),
  import('./notes/half-moved.mjs'),
  import('./manuscripts/draft.mjs'),
  import('./manuscripts/days.mjs'),
]);

await nextTurn();
const { attachArchiveEvents, broadcastArchiveChange, closeEventStreams } = await import('./events.mjs');
const { shutdownAllOcrWorkers } = await import('./import/ocr.mjs');
const { resumeImportQueueIfPending, closeImportQueue } = await import('./import/queue.mjs');
const { closePdfWorkers } = await import('./export/pdf.mjs');
const { notePeerActivity, startSyncMonitor, stopSyncMonitor } = await import('./sync/engine.mjs');
const { clearArchiveOpening, noteArchiveOpening } = await import('./sync/archive-meta.mjs');
const { ensureBackupScheduler, stopBackupScheduler } = await import('./routes/export.mjs');

await nextTurn();
const { closeErrands, forgetErrands } = await import('./agents/errands.mjs');
const { closeTwo, forgetTwo } = await import('./agents/two.mjs');
const { closeAsked, forgetAsked } = await import('./team/asked.mjs');

await nextTurn();
const {
  recordHistoryActivity,
  startHistoryScheduler,
  stopHistoryScheduler,
} = await import('./history/engine.mjs');
const { recoverInterruptedHistoryRestore } = await import('./history/restore.mjs');
const { recoverOwnRestore } = await import('./export/backup.mjs');
const { finishMove } = await import('./notes/half-moved.mjs');
const { recoverInterruptedReplaces } = await import('./import/common.mjs');
const { recoverPendingMends, startBookMendScheduler } = await import('./import/mend-existing.mjs');
const { isBookOpenInReader, onReaderBookClosed } = await import('./routes/reading.mjs');
const { finishAllRenames } = await import('./manuscripts/draft.mjs');
const { noted } = await import('./manuscripts/days.mjs');
const { noteCheckActivity, startCheckScheduler, stopCheckScheduler } = await import('./check/index.mjs');
await nextTurn();

const DEFAULT_ARCHIVE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive');
const DEFAULT_PORT = 4180;
const BIND_HOST = '127.0.0.1';

function isLongRunningAgentRoute(pathname) {
  return (
    pathname === '/api/summon' ||
    pathname.startsWith('/api/summon/') ||
    pathname === '/api/arrange' ||
    pathname.startsWith('/api/arrange/') ||
    pathname === '/api/compositions/ask'
  );
}

// A fetch from the network for the app's own caches. Nothing of yours is written, so nothing waits for it.
const FETCH_FOR_APP = '/api/app/vectors';

function resolveServerToken(explicitToken) {
  if (explicitToken !== undefined && explicitToken !== null) {
    if (!isValidConfiguredToken(explicitToken)) {
      throw httpError(400, 'Server token must be 32-256 URL-safe characters.');
    }
    return explicitToken;
  }
  return generateToken();
}

// These tell the index which files they changed (safeNotifyDataIndex in notes/store.mjs): with thousands of notes, looking
// through all of them again after each would keep everybody waiting.
const NAMES_ITS_FILES = new Set(['file', 'attachment', 'move', 'trash', 'trash/restore'].map((what) => `/api/notes/${what}`));

function mutationScopeForPath(pathname) {
  if (pathname === '/api/graph/sight') return []; // a cached preview, never part of the index
  if (pathname.startsWith('/api/reading/sessions/')) return [];
  if (pathname === '/api/reading/keep') return ['state.json'];
  if (pathname === '/api/arrange' || pathname.startsWith('/api/arrange/')) return [];
  if (pathname === '/api/connections/nearby-note' || pathname === '/api/connections/while-writing') return [];
  if (pathname === '/api/dictionary/folder') return [];
  if (pathname === '/api/words' || pathname.startsWith('/api/words/')) return []; // the index does not have them
  if (pathname === '/api/history' || pathname.startsWith('/api/history/')) return [];
  if (pathname === '/api/sync' || pathname.startsWith('/api/sync/')) return [];
  if (pathname.startsWith('/api/answers/')) return []; // what is stopped there is told of where it was asked
  if (pathname === '/api/errands' || pathname.startsWith('/api/errands/')) return [];
  if (pathname === '/api/two' || pathname.startsWith('/api/two/')) return ['summons'];
  if (pathname.startsWith('/api/archive/')) return [];
  // Neither compositions nor templates are indexed: saving or filling one in must not rescan the archive.
  if (pathname === '/api/compositions' || pathname.startsWith('/api/compositions/')) return [];
  if (pathname === '/api/templates' || pathname.startsWith('/api/templates/')) return [];
  if (pathname === '/api/annotations' || pathname.startsWith('/api/annotations/')) return ['notes'];
  if (pathname === '/api/manuscripts' || pathname.startsWith('/api/manuscripts/')) return ['manuscripts'];
  if (pathname === '/api/drafts' || pathname.startsWith('/api/drafts/')) return ['manuscripts'];
  if (pathname === '/api/memory' || pathname.startsWith('/api/memory/')) return ['memory/yours'];
  if (pathname === '/api/notes' || pathname.startsWith('/api/notes/')) return ['memory/notes'];
  if (pathname === '/api/state' || pathname.startsWith('/api/state/')) return ['state.json'];
  // An agent may be at work in these for minutes: what is written elsewhere meanwhile must not wait for it.
  if (pathname === '/api/summon' || pathname.startsWith('/api/summon/')) return ['summons'];
  if (pathname === '/api/conversations' || pathname.startsWith('/api/conversations/')) return ['summons'];
  if (pathname === '/api/agents' || pathname.startsWith('/api/agents/')) return ['memory/agents'];
  if (pathname === '/api/agent-memory' || pathname.startsWith('/api/agent-memory/')) return ['memory/agents'];
  if (pathname === '/api/discoveries/settings') return ['discoveries'];
  if (pathname === '/api/works' || pathname.startsWith('/api/works/') || pathname === '/api/import' || pathname.startsWith('/api/import/') || pathname === '/api/trash' || pathname.startsWith('/api/trash/')) {
    return ['books:meta'];
  }
  return null;
}

export function createAppServer({ archiveDir, routesDir, routes, token } = {}) {
  const resolvedArchiveDir = path.resolve(archiveDir || DEFAULT_ARCHIVE);
  const serverToken = resolveServerToken(token);
  const ticketStore = createTicketStore();
  let loadedRoutes = routes || null;
  let routesPromise = null;
  const inFlightMutations = new Set();
  const inFlightAgentMutations = new Set();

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
      if (rawUrl.length > MAX_URL_LENGTH) {
        sendJson(res, 414, { error: 'Request URL is too long.' });
        return;
      }

      const addr = server.address();
      const listeningPort = typeof addr === 'object' && addr ? addr.port : null;

      if (!isAllowedHost(req.headers.host, listeningPort)) {
        sendJson(res, 403, { error: 'Forbidden host.' });
        return;
      }

      if (!isAllowedOrigin(req.headers.origin, listeningPort)) {
        sendJson(res, 403, { error: 'Forbidden origin.' });
        return;
      }

      const qIdx = rawUrl.indexOf('?');
      const hashIdx = rawUrl.indexOf('#');
      let endIdx = rawUrl.length;
      if (qIdx !== -1 && qIdx < endIdx) endIdx = qIdx;
      if (hashIdx !== -1 && hashIdx < endIdx) endIdx = hashIdx;
      const rawPath = rawUrl.slice(0, endIdx) || '/';
      const isApi = rawPath === '/api' || rawPath.startsWith('/api/');

      if (!checkSecFetchSite(req, { isApi })) {
        sendJson(res, 403, { error: 'Cross-site request blocked.' });
        return;
      }

      if (isApi) {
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
        if (!validateApiAuth(req, parsedUrl, serverToken, ticketStore)) {
          const hadToken = Boolean(extractHeaderToken(req));
          sendJson(res, 403, {
            error: hadToken
              ? 'Alexandria restarted. Open the new link printed when the server started, or reopen the desktop app.'
              : 'Open this archive using the link printed when the server started, or through the desktop app.',
            code: 'invalid_token',
          });
          return;
        }
        for (const [k, v] of Object.entries(API_SECURITY_HEADERS)) {
          res.setHeader(k, v);
        }
        if (parsedUrl.pathname === '/api/session/ticket') {
          const method = (req.method || 'GET').toUpperCase();
          if (method !== 'POST') {
            sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
            return;
          }
          const target = new Map([['events', '/api/events'], ['preview', PREVIEW_ENDPOINT]]).get(parsedUrl.searchParams.get('target')) || '/api/corpus.js';
          const ticket = ticketStore.issue({ pathname: target, uses: target === '/api/corpus.js' ? 4 : 1 });
          sendJson(res, 200, { ticket });
          return;
        }
        const activeRoutes = await getRoutes();
        const method = (req.method || 'GET').toUpperCase();
        const bypassGate =
          parsedUrl.pathname === '/api/events' ||
          parsedUrl.pathname === '/api/backup/restore' ||
          parsedUrl.pathname === '/api/backup/recover' ||
          parsedUrl.pathname === '/api/history/recover' ||
          /^\/api\/history\/days\/[^/]+\/restore$/.test(parsedUrl.pathname) ||
          parsedUrl.pathname === FETCH_FOR_APP;
        const releaseGate = bypassGate ? null : await enterArchiveRequest(resolvedArchiveDir);
        try {
          const isMutation =
            (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
            parsedUrl.pathname !== '/api/reading/clock' &&
            parsedUrl.pathname !== '/api/book-pages' &&
            parsedUrl.pathname !== '/api/connections/nearby-note' &&
            parsedUrl.pathname !== '/api/connections/while-writing' &&
            parsedUrl.pathname !== '/api/studio/notes' &&
            parsedUrl.pathname !== FETCH_FOR_APP;
          const rawClientId = req.headers['x-alexandria-client'];
          const clientId = typeof rawClientId === 'string' && rawClientId.trim() ? rawClientId.trim().slice(0, 128) : null;
          const scope = isMutation ? mutationScopeForPath(parsedUrl.pathname) : null;
          if (isMutation && parsedUrl.pathname !== '/api/discoveries/settings') {
            notePeerActivity(resolvedArchiveDir);
            noteCheckActivity(resolvedArchiveDir);
            if (!parsedUrl.pathname.startsWith('/api/history')) {
              recordHistoryActivity(resolvedArchiveDir);
            }
          }
          const said = isMutation && NAMES_ITS_FILES.has(parsedUrl.pathname);
          const tracksIndexMutation = isMutation && !(Array.isArray(scope) && scope.length === 0);
          const isAgentRoute = isMutation && isLongRunningAgentRoute(parsedUrl.pathname);
          const mutationPool = isAgentRoute ? inFlightAgentMutations : inFlightMutations;
          const begun = !((method === 'PUT' || method === 'POST') && parsedUrl.pathname === '/api/notes/file'); // you are writing: one note, again and again
          if (tracksIndexMutation) {
            await flushArchiveWatchChanges(resolvedArchiveDir).catch(() => {});
            if (begun) beginArchiveMutation(resolvedArchiveDir, scope, { said });
          }
          let settleMutation = null;
          let mutationToken = null;
          if (isMutation) {
            mutationToken = new Promise((resolve) => { settleMutation = resolve; });
            mutationPool.add(mutationToken);
          }
          try {
            const answer = () => dispatchApi(activeRoutes, req, res, parsedUrl, resolvedArchiveDir);
            const tell = (wrote) => endArchiveMutation(resolvedArchiveDir, scope, { clientId, wrote, said, begun }).catch(() => {});
            // These are in no index, but the other windows want to hear of them.
            const isTold = isMutation && /^\/api\/(?:compositions|templates)(?:\/|$)/.test(parsedUrl.pathname);
            const tellOnly = (wrote) => tellOfFiles(resolvedArchiveDir, wrote).catch(() => {});
            await (tracksIndexMutation ? answerFor(clientId, answer, tell) : isTold ? answerFor(clientId, answer, tellOnly) : answer());
            if (isMutation && /^\/api\/(?:notes\/privacy|privacy\/exclusions)$/.test(parsedUrl.pathname)) broadcastArchiveChange(resolvedArchiveDir, [{ kind: 'privacy' }], { clientId }); // what is open anywhere follows at once
          } finally {
            if (isMutation) {
              mutationPool.delete(mutationToken);
              settleMutation();
            }
          }
        } finally {
          if (releaseGate) releaseGate();
        }
        return;
      }

      const handled = await serveStatic(req, res, { token: serverToken, ticketStore });
      if (!handled && !res.headersSent) {
        sendMissing(req, res);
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
        sendJson(res, statusCode, { error: message, ...(err?.private ? { private: err.private } : {}) }); // what can be opened to agents where you asked
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 30_000;
  server.maxHeadersCount = 100;
  server.alexandriaToken = serverToken;

  server._waitForMutations = async () => {
    while (inFlightMutations.size > 0) {
      await Promise.allSettled([...inFlightMutations]);
    }
    if (inFlightAgentMutations.size > 0) {
      await Promise.race([
        Promise.allSettled([...inFlightAgentMutations]),
        new Promise((resolve) => {
          const t = setTimeout(resolve, 2000);
          if (typeof t.unref === 'function') t.unref();
        }),
      ]);
    }
  };

  return server;
}

export async function startServer({
  archiveDir,
  port = DEFAULT_PORT,
  host = BIND_HOST,
  routesDir,
  token,
} = {}) {
  const resolvedArchiveDir = path.resolve(archiveDir || DEFAULT_ARCHIVE);
  const bindHost = BIND_HOST;
  if (host && host !== BIND_HOST) {
    throw httpError(400, 'Alexandria server only binds to 127.0.0.1.');
  }

  const serverToken = resolveServerToken(token);
  const routesPromise = loadRoutes(routesDir);
  await recoverOwnRestore(resolvedArchiveDir).catch(() => {});
  await ensureArchiveLayout(resolvedArchiveDir, { tempCleanup: false });
  await Promise.all([
    recoverHistoryRestoreIfMarked(resolvedArchiveDir).catch(() => {}),
    recoverReplacesIfStaged(resolvedArchiveDir).catch(() => {}),
    recoverPendingMendsIfMarked(resolvedArchiveDir).catch(() => {}),
    finishAllRenames(resolvedArchiveDir).catch(() => {}),
    finishMove(resolvedArchiveDir).catch(() => {}),
    noteArchiveOpening(resolvedArchiveDir).catch(() => {}),
  ]);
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
  const entryRules = await followEntryRules(resolvedArchiveDir, archiveIndex);
  const noteRules = followNoteRules(resolvedArchiveDir, archiveIndex);
  const folder = new AbortController();
  archiveIndex.startFolderList(() => syncNoteIndex(resolvedArchiveDir, { signal: folder.signal }));
  const syncMonitor = startSyncMonitor(resolvedArchiveDir, {
    isBusy: () => archiveIndex.isColdIndexing(),
    onAutoMerged: async () => {
      if (!archiveIndex.closed) {
        await archiveIndex.sync({ force: true }).catch(() => {});
      }
    },
  });
  if (syncMonitor && syncMonitor.readyPromise) {
    await syncMonitor.readyPromise.catch(() => {});
  }
  ensureBackupScheduler(resolvedArchiveDir);
  startHistoryScheduler(resolvedArchiveDir, { isBusy: () => archiveIndex.isColdIndexing() });
  await startCheckScheduler(resolvedArchiveDir, { isBusy: () => archiveIndex.isColdIndexing() });
  let releasedIndex = false;
  let mendScheduler = null;
  const releaseIndexOnce = () => {
    if (releasedIndex) return;
    releasedIndex = true;
    mendScheduler?.stop();
    shutdownAllOcrWorkers();
    closeImportQueue(resolvedArchiveDir);
    closePdfWorkers().catch(() => {});
    stopHistoryScheduler(resolvedArchiveDir);
    stopBackupScheduler(resolvedArchiveDir);
    stopCheckScheduler(resolvedArchiveDir).catch(() => {});
    entryRules.stop();
    noteRules.stop();
    closeEventStreams(resolvedArchiveDir);
    const stopped = closeNoteIndex(resolvedArchiveDir);
    releaseArchiveIndex(resolvedArchiveDir);
    return stopped;
  };

  const server = createAppServer({
    archiveDir: resolvedArchiveDir,
    routes,
    token: serverToken,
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
    mendScheduler = startBookMendScheduler(resolvedArchiveDir, {
      isBusy: () => archiveIndex.isColdIndexing(),
      isBookOpen: (workId) => isBookOpenInReader(server, workId),
      subscribeBookClosed: (fn) => onReaderBookClosed(server, fn),
    });
  } catch (err) {
    // Another Alexandria may have this archive open at that port: what its check found is not written over.
    await stopCheckScheduler(resolvedArchiveDir, { keep: false }).catch(() => {});
    await releaseIndexOnce();
    throw err;
  }

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  resumeImportQueueIfPending(resolvedArchiveDir).catch(() => {});

  const close = () =>
    new Promise((resolve, reject) => {
      closeEventStreams(resolvedArchiveDir);
      const errandsClosed = Promise.all([closeAnswers(resolvedArchiveDir), closeErrands(resolvedArchiveDir), closeTwo(resolvedArchiveDir), closeAsked(resolvedArchiveDir)]).catch(() => {});
      const queueClosed = closeImportQueue(resolvedArchiveDir).catch(() => {});
      server.close(async (err) => {
        try {
          await errandsClosed;
          await queueClosed;
          if (typeof server._waitForMutations === 'function') {
            await server._waitForMutations();
          }
          await noted();
          await stopSyncMonitor(resolvedArchiveDir).catch(() => {});
      clearArchiveOpening(resolvedArchiveDir);
          await archiveIndex.stopColdWorker().catch(() => {});
          folder.abort();
          await archiveIndex.folderList;
          await stopCheckScheduler(resolvedArchiveDir).catch(() => {});
          await archiveIndex.flushPendingSync().catch(() => {});
          await entryRules.stop();
          await noteRules.stop();
        } finally {
          forgetAnswers(resolvedArchiveDir);
          forgetErrands(resolvedArchiveDir);
          forgetTwo(resolvedArchiveDir);
          forgetAsked(resolvedArchiveDir);
          await releaseIndexOnce();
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
    token: serverToken,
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
    } else {
      // A misspelt option would otherwise start a server on the port that was not asked for.
      throw new Error(`There is no option ${arg}. --help lists them.`);
    }
  }

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port number: ${port}`);
  }

  return { archiveDir, port };
}

const OPTIONS = `npm start -- [options]
  --port <number>     The port to listen on (${DEFAULT_PORT}; 0 takes a free one)
  --archive <folder>  The archive to open (dev-archive, inside app)
  --help, -h          Print this and stop`;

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
    if (process.argv.slice(2).some((arg) => arg === '--help' || arg === '-h')) return console.log(OPTIONS);
    const { archiveDir, port } = parseCliArgs(process.argv.slice(2));
    const envToken = process.env.ALEXANDRIA_TOKEN ? process.env.ALEXANDRIA_TOKEN.trim() : undefined;
    const started = await startServer({ archiveDir, port, token: envToken });
    // Told to end, it first ends the agents' programs, so that none goes on alone, and keeps what had come.
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
      const dir = started.archiveDir, late = new Promise((done) => setTimeout(done, 3000));
      await Promise.race([late, Promise.allSettled([closeAnswers(dir), closeErrands(dir), closeTwo(dir), closeAsked(dir)])]);
      process.kill(process.pid, signal); // and now as it would have
    });
    console.log(
      `Alexandria server listening at http://${started.host}:${started.port}/ (archive: ${started.archiveDir})`
    );
    console.log(
      `Open http://${started.host}:${started.port}/?token=${started.token}`
    );
    const missing = await saidAtStart(started.archiveDir);
    if (missing) console.warn(missing);
  })().catch((err) => {
    console.error(`Failed to start Alexandria server: ${err?.message || err}`);
    process.exit(1);
  });
}
