// Ensures test suites and harnesses never write into the user's real app-data folder.
// Import this module FIRST (before any server/sync modules) in test harnesses.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let ownedTempAppData = null;

function canonicalPath(targetPath) {
  const abs = path.resolve(targetPath);
  const parts = [];
  let cur = abs;
  for (;;) {
    try {
      const real = fs.realpathSync(cur);
      const joined = parts.length ? path.join(real, ...parts.reverse()) : real;
      return process.platform === 'win32' ? joined.toLowerCase() : joined;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) {
        return process.platform === 'win32' ? abs.toLowerCase() : abs;
      }
      parts.push(path.basename(cur));
      cur = parent;
    }
  }
}

/** True when `targetPath` resolves inside (or equal to) the OS temporary directory. */
export function isInsideTempDir(targetPath, tmpRoot = os.tmpdir()) {
  if (!targetPath || typeof targetPath !== 'string') return false;
  const base = canonicalPath(tmpRoot);
  const target = canonicalPath(targetPath);
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Guarantee `process.env.ALEXANDRIA_APP_DATA` is set for this test process.
 * Leaves any already-set value intact (so suites that configure their own keep it).
 */
export function ensureTestAppData() {
  process.env.ALEXANDRIA_TEST_REQUIRE_TEMP_APP_DATA = '1';
  if (typeof process.env.ALEXANDRIA_APP_DATA === 'string' && process.env.ALEXANDRIA_APP_DATA.trim()) {
    return path.resolve(process.env.ALEXANDRIA_APP_DATA.trim());
  }
  if (!ownedTempAppData) {
    ownedTempAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-test-appdata-'));
    const dir = ownedTempAppData;
    process.once('exit', () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    });
  }
  process.env.ALEXANDRIA_APP_DATA = ownedTempAppData;
  return ownedTempAppData;
}

/** Fail loudly when a test server's resolved app-data folder falls outside the temporary directory. */
export function assertTempAppData(appDataDir, label = 'server') {
  if (!isInsideTempDir(appDataDir)) {
    throw new Error(`Test ${label} resolved app-data folder outside temporary directory: ${appDataDir}`);
  }
}

ensureTestAppData();
