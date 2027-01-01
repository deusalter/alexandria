// Request-scoped read cache for privacy & exclusion lookups.
// Lives ONLY for the duration of a single async request (never across requests)
// and is invalidated immediately whenever any privacy rule, leave-out list, or
// outbound ledger entry is mutated for that archive.
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';

const scopeStorage = new AsyncLocalStorage();
const archiveEpoch = new Map(); // resolvedArchiveDir -> monotonic integer

export function privacyEpochOf(archiveDir) {
  const key = path.resolve(archiveDir);
  return archiveEpoch.get(key) || 0;
}

export function bumpPrivacyEpoch(archiveDir) {
  const key = path.resolve(archiveDir);
  archiveEpoch.set(key, (archiveEpoch.get(key) || 0) + 1);
  const store = scopeStorage.getStore();
  if (store && store.dir === key) {
    store.cache.clear();
  }
}

export function invalidatePrivacyReadScope(archiveDir) {
  const store = scopeStorage.getStore();
  if (!store) return;
  if (!archiveDir || store.dir === path.resolve(archiveDir)) {
    store.cache.clear();
  }
}

/**
 * Run `fn` inside a fresh request-scoped cache for `archiveDir` (reusing an existing
 * enclosing scope for the same archive if already active).
 */
export function withPrivacyReadScope(archiveDir, fn) {
  const dir = path.resolve(archiveDir);
  const existing = scopeStorage.getStore();
  if (existing && existing.dir === dir) {
    return fn();
  }
  return scopeStorage.run({ dir, cache: new Map() }, fn);
}

/**
 * Return a request-scoped cached value for `(archiveDir, cacheKey)` if called inside
 * `withPrivacyReadScope` and the archive's mutation epoch has not changed; otherwise
 * compute via `loader()` fresh. Rejected promises are never retained.
 */
export function getPrivacyScopeValue(archiveDir, cacheKey, loader) {
  const store = scopeStorage.getStore();
  if (!store) return loader();
  const dir = path.resolve(archiveDir);
  if (store.dir !== dir) return loader();
  const epoch = privacyEpochOf(dir);
  const entry = store.cache.get(cacheKey);
  if (entry && entry.epoch === epoch) {
    return entry.promise;
  }
  const promise = Promise.resolve().then(loader);
  const record = { epoch, promise };
  store.cache.set(cacheKey, record);
  promise.catch(() => {
    if (store.cache.get(cacheKey) === record) store.cache.delete(cacheKey);
  });
  return promise;
}
