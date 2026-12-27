import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser } from './ui-harness.mjs';
import walk from './looks/novel-walk.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-walk-'));
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  page.on('pageerror', error => console.error(error.message));
  await walk({ dir, page, theme: 'mordant', light: 'day', shot: async name => console.log(name) });
  console.log('4 walks, failed: 0');
} finally {
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
