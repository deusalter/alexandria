import path from 'node:path';

export const activeImports = new Map(); // resolvedArchiveDir -> { running, stopping, done, total, folder, vaultPath, startedAt, lastReport, lastError }
export const pendingImportTokens = new Map(); // resolvedArchiveDir -> Set<{ stopping: boolean }>

export function isObsidianImportRunning(archiveDir) {
  const key = path.resolve(archiveDir);
  const state = activeImports.get(key);
  if (state && state.running) return true;
  const pending = pendingImportTokens.get(key);
  return Boolean(pending && pending.size > 0);
}
