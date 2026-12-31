// Minimal standalone probe (imports only server modules, never any test harness) used by harness.mjs
// to verify that standalone suites (`node tests/<suite>.mjs`) keep app data inside os.tmpdir().
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../../server/index.mjs';
import { resolveAppDataDir } from '../../server/sync/archive-meta.mjs';

const mode = process.argv[2] || 'normal';
if (mode === 'clear-env') {
  delete process.env.ALEXANDRIA_APP_DATA;
} else if (mode === 'outside' && process.argv[3]) {
  process.env.ALEXANDRIA_APP_DATA = process.argv[3];
} else if (mode === 'custom' && process.argv[3]) {
  process.env.ALEXANDRIA_APP_DATA = process.argv[3];
}

const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-appdata-probe-'));
let srv = null;
try {
  srv = await startServer({ archiveDir, port: 0 });
  console.log(JSON.stringify({ appData: resolveAppDataDir(), envAppData: process.env.ALEXANDRIA_APP_DATA || '' }));
} finally {
  if (srv) await srv.close().catch(() => {});
  fs.rmSync(archiveDir, { recursive: true, force: true });
}
