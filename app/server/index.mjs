import fs from 'node:fs/promises';
import http from 'node:http';
import { setImmediate as nextTurn } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { sendMissing, serveStatic } from './static.mjs';
import { lastWritten, translateWriteError } from './fs-atomic.mjs';
import {
  httpReadError,
  isUnreadableFileError,
  noteUnreadableFile,
  setUnreadableReadyHandler,
  stopUnreadableMonitor,
} from './sync/unreadable.mjs';
import { answerFor } from './writers.mjs';
import { closeNoteIndex, syncNoteIndex } from './notes/index-db.mjs';
import { followEntryRules } from './memory/privacy.mjs';
import { followNoteRules } from './notes/moved-outside.mjs';
import { enterArchiveRequest } from './archive-gate.mjs';
import { MAX_URL_LENGTH, httpError, sendJson } from './http.mjs';
import { loadRoutes, loadRoutesTwoTier, dispatchApi } from './router.mjs';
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
import { closeArchiveHooks, forgetArchiveHooks, runShutdownHooks } from './runtime-hooks.mjs';
import { saidAtStart } from './vectors-fetch.mjs';

// The desktop shares this event loop. Give it a turn before compiling the
// archive core, and keep optional heavy subsystems (importers, PDF export,
// backup scheduler, agents) lazy until needed or after the port is listening.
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
  { invalidateSyncCache, notePeerActivity, startSyncMonitor, stopSyncMonitor },
  { assertTestAppDataInTempDir, clearArchiveOpening, clearSettingsPendingCache, isTestSuiteProcess, noteArchiveOpening },
  { recordHistoryActivity, startHistoryScheduler, stopHistoryScheduler },
  { finishMove },
  { finishSplit },
  { finishAllRenames },
  { noted },
] = await Promise.all([
  import('./archive.mjs'),
  import('./events.mjs'),
  import('./sync/engine.mjs'),
  import('./sync/archive-meta.mjs'),
  import('./history/engine.mjs'),
  import('./notes/half-moved.mjs'),
  import('./notes/split.mjs'),
  import('./manuscripts/draft.mjs'),
  import('./manuscripts/days.mjs'),
]);

let checkMod = null;
let checkModPromise = null;
const loadCheckMod = () => (checkModPromise ||= import('./check/index.mjs').then((m) => (checkMod = m)));

export const BOOT_ROUTE_FILES = [
  'annotations.mjs',
  'data.mjs',
  'daybook.mjs',
  'events.mjs',
  'manuscripts.mjs',
  'memory.mjs',
  'notes.mjs',
  'reading.mjs',
  'start.mjs',
  'state.mjs',
];

export const DEFERRED_ROUTE_HINTS = [
  ['/api/works', 'works.mjs'],
  ['/api/works', 'pdf-source.mjs'],
  ['/api/works', 'import.mjs'],
  ['/api/works', 'scholar.mjs'],
  ['/api/works', 'agents.mjs'],
  ['/api/trash', 'works.mjs'],
  ['/api/collections', 'works.mjs'],
  ['/api/notes', 'people.mjs'],
  ['/api/manuscripts', 'suggestions.mjs'],
  ['/api/manuscripts', 'pictures.mjs'],
  ['/api/manuscripts', 'people.mjs'],
  ['/api/manuscripts', 'scholar.mjs'],
  ['/api/manuscripts', 'asked.mjs'],
  ['/api/manuscripts', 'letters.mjs'],
  ['/api/studio/notes', 'asked.mjs'],
  ['/api/project-skills', 'asked.mjs'],
  ['/api/project-rules', 'asked.mjs'],
  ['/api/novel-of', 'asked.mjs'],
  ['/api/search', 'search.mjs'],
  ['/api/graph', 'graph.mjs'],
  ['/api/links', 'graph.mjs'],
  ['/api/errands', 'errands.mjs'],
  ['/api/two', 'two.mjs'],
  ['/api/import', 'import.mjs'],
  ['/api/ocr', 'import.mjs'],
  ['/api/export', 'export.mjs'],
  ['/api/drafts', 'export.mjs'],
  ['/api/backup', 'export.mjs'],
  ['/api/history', 'history.mjs'],
  ['/api/sync', 'sync.mjs'],
  ['/api/words', 'words.mjs'],
  ['/api/starters', 'starters.mjs'],
  ['/api/guide', 'starters.mjs'],
  ['/api/morning', 'morning.mjs'],
  ['/api/answers', 'answers.mjs'],
  ['/api/compositions', 'compositions.mjs'],
  ['/api/discoveries', 'connections.mjs'],
  ['/api/connections', 'connections.mjs'],
  ['/api/sources', 'scholar.mjs'],
  ['/api/styles', 'scholar.mjs'],
  ['/api/scholar', 'scholar.mjs'],
  ['/api/dictionary', 'dictionary.mjs'],
  ['/api/archive', 'check.mjs'],
  ['/api/app', 'check.mjs'],
  ['/api/agents', 'agents.mjs'],
  ['/api/mcp', 'agents.mjs'],
  ['/api/summon', 'agents.mjs'],
  ['/api/conversations', 'agents.mjs'],
  ['/api/arrange', 'agents.mjs'],
  ['/api/arrangements', 'agents.mjs'],
  ['/api/agent-memory', 'agents.mjs'],
  ['/api/privacy', 'agents.mjs'],
  ['/api/proposals', 'agents.mjs'],
];

async function hasPath(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

async function recoverOwnRestoreIfMarked(archiveDir) {
  if (!(await hasPath(path.join(archiveDir, '.trash', '.restore-in-progress.json')))) return;
  const { recoverOwnRestore } = await import('./export/backup.mjs');
  await recoverOwnRestore(archiveDir);
}

async function recoverHistoryRestoreIfMarked(archiveDir) {
  const entries = await fs.readdir(path.join(archiveDir, '.trash')).catch(() => []);
  if (!entries.some((name) => name.startsWith('.history-restore-in-progress-') && name.endsWith('.json'))) return;
  const { recoverInterruptedHistoryRestore } = await import('./history/restore.mjs');
  await recoverInterruptedHistoryRestore(archiveDir);
}

async function recoverReplacesIfStaged(archiveDir) {
  const entries = await fs.readdir(path.join(archiveDir, '.alexandria', 'import-staging'), { withFileTypes: true }).catch(() => []);
  if (!entries.some((e) => e.isDirectory() && /^prev-(.+)-\d+-[0-9a-f]{4}$/.test(e.name))) return;
  const { recoverInterruptedReplaces } = await import('./import/common.mjs');
  await recoverInterruptedReplaces(archiveDir);
}

async function recoverPendingMendsIfMarked(archiveDir) {
  const booksDir = path.join(archiveDir, 'books');
  const entries = await fs.readdir(booksDir, { withFileTypes: true }).catch(() => []);
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'));
  if (dirs.length === 0) return;
  const checks = await Promise.all(
    dirs.map(async (ent) => {
      const bookDir = path.join(booksDir, ent.name);
      return (await hasPath(path.join(bookDir, '.mend-plan.json'))) || (await hasPath(path.join(bookDir, '.mend-journal.json')));
    })
  );
  if (!checks.some(Boolean)) return;
  const { recoverPendingMends } = await import('./import/mend-existing.mjs');
  await recoverPendingMends(archiveDir);
}

async function resumeImportQueueIfFileExists(archiveDir) {
  if (!(await hasPath(path.join(archiveDir, '.alexandria', 'import-queue.json')))) return;
  const { resumeImportQueueIfPending } = await import('./import/queue.mjs');
  await resumeImportQueueIfPending(archiveDir);
}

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
  if (pathname === '/api/reading/open') return []; // in-memory reader presence, writes nothing
  if (pathname.startsWith('/api/reading/sessions/')) return [];
  if (pathname === '/api/reading/keep') return ['state.json'];
  if (pathname === '/api/privacy/preview' || pathname === '/api/export/citation') return [];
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
  if (pathname.startsWith('/api/conversations/') && pathname.endsWith('/keep-note')) return ['summons', 'memory/notes'];
  if (pathname === '/api/conversations' || pathname.startsWith('/api/conversations/')) return ['summons'];
  if (pathname === '/api/agents' || pathname.startsWith('/api/agents/')) return ['memory/agents'];
  if (pathname === '/api/agent-memory' || pathname.startsWith('/api/agent-memory/')) return ['memory/agents'];
  if (pathname === '/api/discoveries/settings') return ['discoveries'];
  if (pathname === '/api/works' || pathname.startsWith('/api/works/') || pathname === '/api/import' || pathname.startsWith('/api/import/') || pathname === '/api/trash' || pathname.startsWith('/api/trash/')) {
    return ['books:meta'];
  }
  return null;
}

export function createAppServer({ archiveDir, routesDir, routes, routePlan, token } = {}) {
  const resolvedArchiveDir = path.resolve(archiveDir || DEFAULT_ARCHIVE);
  const serverToken = resolveServerToken(token);
  const ticketStore = createTicketStore();
  let loadedRoutes = routes || null;
  let routesPromise = null;
  const inFlightMutations = new Set();
  const inFlightAgentMutations = new Set();

  async function getRoutes(method, pathname) {
    if (loadedRoutes) return loadedRoutes;
    if (routePlan) {
      if (routePlan.fullRoutes) {
        loadedRoutes = routePlan.fullRoutes;
        return loadedRoutes;
      }
      const resolved = await routePlan.resolve(method, pathname);
      if (routePlan.fullRoutes) loadedRoutes = routePlan.fullRoutes;
      return resolved;
    }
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
        const method = (req.method || 'GET').toUpperCase();
        const activeRoutes = await getRoutes(method, parsedUrl.pathname);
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
            parsedUrl.pathname !== '/api/reading/open' &&
            parsedUrl.pathname !== '/api/book-pages' &&
            parsedUrl.pathname !== '/api/chunk-cuts' &&
            parsedUrl.pathname !== '/api/connections/nearby-note' &&
            parsedUrl.pathname !== '/api/connections/while-writing' &&
            parsedUrl.pathname !== '/api/studio/notes' &&
            parsedUrl.pathname !== FETCH_FOR_APP;
          const rawClientId = req.headers['x-alexandria-client'];
          const clientId = typeof rawClientId === 'string' && rawClientId.trim() ? rawClientId.trim().slice(0, 128) : null;
          const scope = isMutation ? mutationScopeForPath(parsedUrl.pathname) : null;
          if (isMutation && parsedUrl.pathname !== '/api/discoveries/settings') {
            notePeerActivity(resolvedArchiveDir);
            if (checkMod) checkMod.noteCheckActivity(resolvedArchiveDir);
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
      let handledErr = err;
      if (handledErr && !(typeof handledErr.statusCode === 'number' && handledErr.statusCode >= 400 && handledErr.statusCode < 600)) {
        if (isUnreadableFileError(handledErr)) {
          const rawPath = typeof handledErr.path === 'string' ? handledErr.path : '';
          const relFromArchive = rawPath
            ? path.relative(resolvedArchiveDir, path.resolve(rawPath)).split(path.sep).join('/')
            : '';
          const rel = relFromArchive && !relFromArchive.startsWith('..') && !path.isAbsolute(relFromArchive)
            ? relFromArchive
            : (rawPath ? path.basename(rawPath) : '');
          if (rel && relFromArchive && !relFromArchive.startsWith('..')) {
            noteUnreadableFile(resolvedArchiveDir, rel, handledErr);
          }
          handledErr = httpReadError(rel || 'this file', handledErr);
        } else {
          handledErr = translateWriteError(handledErr);
        }
      }
      const statusCode =
        handledErr && typeof handledErr.statusCode === 'number' && handledErr.statusCode >= 400 && handledErr.statusCode < 600
          ? handledErr.statusCode
          : 500;
      const message =
        handledErr && typeof handledErr.message === 'string' && handledErr.message.trim()
          ? handledErr.message.trim()
          : 'Internal server error.';

      if (!res.headersSent) {
        sendJson(res, statusCode, {
          error: message,
          ...(handledErr?.private ? { private: handledErr.private } : {}),
          ...(handledErr?.code ? { code: handledErr.code } : {}),
          ...(handledErr?.leftOut ? { leftOut: handledErr.leftOut } : {}),
          ...(handledErr?.unreadable ? { unreadable: true } : {}),
        }); // what can be opened to agents where you asked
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
  if (isTestSuiteProcess() || process.env.ALEXANDRIA_TEST_REQUIRE_TEMP_APP_DATA === '1') {
    assertTestAppDataInTempDir('server');
  }
  const resolvedArchiveDir = path.resolve(archiveDir || DEFAULT_ARCHIVE);
  const bindHost = BIND_HOST;
  if (host && host !== BIND_HOST) {
    throw httpError(400, 'Alexandria server only binds to 127.0.0.1.');
  }

  const serverToken = resolveServerToken(token);
  const useTwoTier = !routesDir;
  const routesPromise = useTwoTier ? loadRoutesTwoTier(BOOT_ROUTE_FILES, undefined, { hints: DEFERRED_ROUTE_HINTS }) : loadRoutes(routesDir);
  await recoverOwnRestoreIfMarked(resolvedArchiveDir).catch(() => {});
  await ensureArchiveLayout(resolvedArchiveDir, { tempCleanup: false });
  await Promise.all([
    recoverHistoryRestoreIfMarked(resolvedArchiveDir).catch(() => {}),
    recoverReplacesIfStaged(resolvedArchiveDir).catch(() => {}),
    recoverPendingMendsIfMarked(resolvedArchiveDir).catch(() => {}),
    finishAllRenames(resolvedArchiveDir).catch(() => {}),
    finishMove(resolvedArchiveDir).catch(() => {}),
    finishSplit(resolvedArchiveDir).catch(() => {}),
    noteArchiveOpening(resolvedArchiveDir).catch(() => {}),
    import('./manuscripts/versions.mjs').then((m) => m.removeLegacySnapFiles(resolvedArchiveDir)).catch(() => {}),
  ]);
  const archiveIndex = retainArchiveIndex(resolvedArchiveDir, { watch: true });
  const syncMonitor = startSyncMonitor(resolvedArchiveDir, {
    isBusy: () => archiveIndex.isColdIndexing(),
    onAutoMerged: async () => {
      if (!archiveIndex.closed) {
        await archiveIndex.sync({ force: true }).catch(() => {});
      }
    },
  });
  let routes = null;
  let routePlan = null;
  try {
    const [, loaded] = await Promise.all([
      archiveIndex.warmStart({ watch: true }),
      routesPromise,
      syncMonitor && syncMonitor.readyPromise ? syncMonitor.readyPromise.catch(() => {}) : null,
    ]);
    if (useTwoTier) routePlan = loaded;
    else routes = loaded;
  } catch (err) {
    await stopSyncMonitor(resolvedArchiveDir).catch(() => {});
    releaseArchiveIndex(resolvedArchiveDir);
    throw err;
  }
  attachArchiveEvents(resolvedArchiveDir);
  setUnreadableReadyHandler(resolvedArchiveDir, async (recoveredRelPaths) => {
    if (archiveIndex.closed) return;
    clearSettingsPendingCache(resolvedArchiveDir);
    invalidateSyncCache(resolvedArchiveDir);
    await archiveIndex.sync({ force: true }).catch(() => {});
    if (recoveredRelPaths.some((r) => r.startsWith('memory/notes/'))) {
      await syncNoteIndex(resolvedArchiveDir).catch(() => {});
    }
    broadcastArchiveChange(resolvedArchiveDir, [
      { kind: 'sync', action: 'arrived', relPaths: recoveredRelPaths },
      { kind: 'check', action: 'updated' },
    ]);
  });
  const entryRules = await followEntryRules(resolvedArchiveDir, archiveIndex);
  const noteRules = followNoteRules(resolvedArchiveDir, archiveIndex);
  const folder = new AbortController();
  archiveIndex.startFolderList(
    () => syncNoteIndex(resolvedArchiveDir, { signal: folder.signal }),
    { signal: folder.signal }
  );
  startHistoryScheduler(resolvedArchiveDir, { isBusy: () => archiveIndex.isColdIndexing() });
  let releasedIndex = false;
  let mendScheduler = null;
  let descScheduler = null;
  let stopBackupFn = null;
  let checkStarted = false;
  let postListenTimer = null;
  let warmRestTimer = null;
  let warmAtlasTimer = null;
  let warmAtlasStarted = false;
  const clearPostListen = () => {
    if (postListenTimer) { clearTimeout(postListenTimer); postListenTimer = null; }
    if (warmRestTimer) { clearTimeout(warmRestTimer); warmRestTimer = null; }
    if (warmAtlasTimer) { clearTimeout(warmAtlasTimer); warmAtlasTimer = null; }
  };
  const releaseIndexOnce = ({ closeHooks = true } = {}) => {
    if (releasedIndex) return;
    releasedIndex = true;
    clearPostListen();
    mendScheduler?.stop();
    descScheduler?.stop();
    runShutdownHooks();
    if (closeHooks) closeArchiveHooks(resolvedArchiveDir).catch(() => {});
    stopHistoryScheduler(resolvedArchiveDir);
    if (stopBackupFn) stopBackupFn(resolvedArchiveDir);
    if (checkStarted && checkMod) checkMod.stopCheckScheduler(resolvedArchiveDir).catch(() => {});
    stopUnreadableMonitor(resolvedArchiveDir);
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
    routePlan,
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
  } catch (err) {
    // Another Alexandria may have this archive open at that port: what its check found is not written over.
    if (checkStarted && checkMod) await checkMod.stopCheckScheduler(resolvedArchiveDir, { keep: false }).catch(() => {});
    await releaseIndexOnce({ closeHooks: false });
    throw err;
  }

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  // Start background schedulers and warm up deferred routes shortly after listening so the
  // first page and API requests answer without event-loop contention. When a cold index is
  // running, defer non-urgent route warm-up until it finishes so reads and saves stay fast.
  const postListenDelayMs = process.env.ALEXANDRIA_MEND_DELAY_MS !== undefined ? 0 : 150;
  const warmRestDelayMs = process.env.ALEXANDRIA_MEND_DELAY_MS !== undefined ? 0 : 2500;
  const runWarmRest = async () => {
    warmRestTimer = null;
    if (releasedIndex) return;
    if (archiveIndex.isColdIndexing() && process.env.ALEXANDRIA_MEND_DELAY_MS === undefined) {
      warmRestTimer = setTimeout(runWarmRest, 500);
      if (typeof warmRestTimer.unref === 'function') warmRestTimer.unref();
      return;
    }
    try {
      const { ensureBackupScheduler, stopBackupScheduler } = await import('./routes/export.mjs');
      if (releasedIndex) return;
      ensureBackupScheduler(resolvedArchiveDir);
      stopBackupFn = stopBackupScheduler;
    } catch {}
    await nextTurn();
    if (releasedIndex) return;
    try {
      const [{ startBookMendScheduler }, { isBookOpenInReader, onReaderBookClosed }] = await Promise.all([
        import('./import/mend-existing.mjs'),
        import('./routes/reading.mjs'),
      ]);
      if (releasedIndex) return;
      mendScheduler = startBookMendScheduler(resolvedArchiveDir, {
        isBusy: () => archiveIndex.isColdIndexing(),
        isBookOpen: (workId) => isBookOpenInReader(server, workId),
        subscribeBookClosed: (fn) => onReaderBookClosed(server, fn),
      });
    } catch {}
    await nextTurn();
    if (releasedIndex) return;
    try {
      const { startDescriptionBackfillScheduler } = await import('./import/description.mjs');
      if (releasedIndex) return;
      descScheduler = startDescriptionBackfillScheduler(resolvedArchiveDir, {
        isBusy: () => archiveIndex.isColdIndexing(),
      });
    } catch {}
    await nextTurn();
    if (releasedIndex) return;
    if (routePlan) {
      await routePlan.warmRest({
        shouldPause: () => releasedIndex || (archiveIndex.isColdIndexing() && process.env.ALEXANDRIA_MEND_DELAY_MS === undefined),
      }).catch(() => {});
      if (!releasedIndex && !routePlan.fullRoutes && archiveIndex.isColdIndexing() && process.env.ALEXANDRIA_MEND_DELAY_MS === undefined) {
        warmRestTimer = setTimeout(runWarmRest, 500);
        if (typeof warmRestTimer.unref === 'function') warmRestTimer.unref();
      }
    }
    await nextTurn();
    void runWarmAtlas();
  };
  const runWarmAtlas = async () => {
    warmAtlasTimer = null;
    if (releasedIndex || warmAtlasStarted) return;
    if (archiveIndex.isColdIndexing()) {
      warmAtlasTimer = setTimeout(runWarmAtlas, 250);
      if (typeof warmAtlasTimer.unref === 'function') warmAtlasTimer.unref();
      return;
    }
    warmAtlasStarted = true;
    try {
      const { warmAtlasGraphInBackground } = await import('./graph-cache.mjs');
      if (releasedIndex) return;
      await warmAtlasGraphInBackground(resolvedArchiveDir, {
        shouldPause: () => releasedIndex || archiveIndex.closed || archiveIndex.isColdIndexing(),
      });
    } catch {}
  };
  const runPostListen = async () => {
    postListenTimer = null;
    if (releasedIndex) return;
    resumeImportQueueIfFileExists(resolvedArchiveDir).catch(() => {});
    if (archiveIndex.isColdIndexing() && process.env.ALEXANDRIA_MEND_DELAY_MS === undefined) {
      postListenTimer = setTimeout(runPostListen, 500);
      if (typeof postListenTimer.unref === 'function') postListenTimer.unref();
      return;
    }
    try {
      const mod = await loadCheckMod();
      if (releasedIndex) return;
      checkStarted = true;
      await mod.startCheckScheduler(resolvedArchiveDir, { isBusy: () => archiveIndex.isColdIndexing() });
    } catch {}
    if (releasedIndex) return;
    if (warmRestDelayMs <= 0) {
      await nextTurn();
      await runWarmRest();
    } else {
      warmRestTimer = setTimeout(runWarmRest, warmRestDelayMs);
      if (typeof warmRestTimer.unref === 'function') warmRestTimer.unref();
    }
  };
  postListenTimer = setTimeout(runPostListen, postListenDelayMs);
  if (typeof postListenTimer.unref === 'function') postListenTimer.unref();

  const close = () =>
    new Promise((resolve, reject) => {
      clearPostListen();
      closeEventStreams(resolvedArchiveDir);
      const hooksClosed = Promise.all([closeAnswers(resolvedArchiveDir), closeArchiveHooks(resolvedArchiveDir)]).catch(() => {});
      server.close(async (err) => {
        try {
          await hooksClosed;
          if (typeof server._waitForMutations === 'function') {
            await server._waitForMutations();
          }
          await Promise.all([closeAnswers(resolvedArchiveDir), closeArchiveHooks(resolvedArchiveDir)]).catch(() => {});
          await noted();
          await stopSyncMonitor(resolvedArchiveDir).catch(() => {});
          clearArchiveOpening(resolvedArchiveDir);
          await archiveIndex.stopColdWorker().catch(() => {});
          folder.abort();
          await archiveIndex.folderList;
          if (checkStarted && checkMod) {
            await checkMod.stopCheckScheduler(resolvedArchiveDir).catch(() => {});
          } else {
            const prefix = `${resolvedArchiveDir}${path.sep}`;
            const hasOwnWrites = [...lastWritten().keys()].some((k) => k === resolvedArchiveDir || k.startsWith(prefix));
            if (hasOwnWrites) {
              const mod = await loadCheckMod().catch(() => null);
              if (mod) await mod.keepWritten(resolvedArchiveDir).catch(() => {});
            }
          }
          await archiveIndex.flushPendingSync().catch(() => {});
          await entryRules.stop();
          await noteRules.stop();
        } finally {
          await releaseIndexOnce({ closeHooks: false });
          forgetAnswers(resolvedArchiveDir);
          forgetArchiveHooks(resolvedArchiveDir);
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
      await Promise.race([late, Promise.allSettled([closeAnswers(dir), closeArchiveHooks(dir)])]);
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
