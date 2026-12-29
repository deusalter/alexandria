// Lightweight runtime registry so server startup and archive indexing do not need to
// eagerly import optional heavy subsystems (importers, PDF export, agents, scholar) just
// to notify or shut them down if they were never loaded in this process.

const globalShutdownHooks = new Map();
const archiveHooks = new Map();
let sourceFileHook = null;
let fallbackSourcesHook = null;

export function registerShutdownHook(name, fn) {
  if (typeof fn === 'function') globalShutdownHooks.set(name, fn);
}

export function runShutdownHooks() {
  for (const fn of globalShutdownHooks.values()) {
    try {
      const res = fn();
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {}
  }
}

export function registerArchiveHook(name, { close, forget } = {}) {
  archiveHooks.set(name, {
    close: typeof close === 'function' ? close : null,
    forget: typeof forget === 'function' ? forget : null,
  });
}

export function closeArchiveHooks(archiveDir) {
  const pending = [];
  for (const { close } of archiveHooks.values()) {
    if (!close) continue;
    try {
      const res = close(archiveDir);
      if (res && typeof res.then === 'function') pending.push(res.catch(() => {}));
    } catch {}
  }
  return Promise.all(pending);
}

export function forgetArchiveHooks(archiveDir) {
  for (const { forget } of archiveHooks.values()) {
    if (!forget) continue;
    try {
      forget(archiveDir);
    } catch {}
  }
}

export function registerSourceFileHook(fn) {
  sourceFileHook = typeof fn === 'function' ? fn : null;
}

export function notifySourceFileChanged(archiveDir, fileName = null) {
  if (!sourceFileHook) return Promise.resolve();
  return Promise.resolve(sourceFileHook(archiveDir, fileName));
}

export function registerFallbackSourcesHook(fn) {
  fallbackSourcesHook = typeof fn === 'function' ? fn : null;
}

export function notifyFallbackSourcesChanged(archiveDir, bookDirName = null) {
  if (!fallbackSourcesHook) return;
  fallbackSourcesHook(archiveDir, bookDirName);
}
