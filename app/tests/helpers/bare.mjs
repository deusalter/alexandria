// An empty page with the app's stylesheets, served from the disk: for trying one module of the interface by itself.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, createRunner } from '../ui-harness.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), SEED = path.join(APP, 'dev-archive', 'books');
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

export async function openBare(styles = []) {
  const browser = await launchBrowser(), runner = createRunner(), errors = [];
  return {
    runner,
    async page({ w = 1280, h = 800, body = '', reduced = true } = {}) {
      const p = await (await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: reduced ? 'reduce' : 'no-preference' })).newPage(); p.setDefaultTimeout(process.env.CI ? 20000 : 10000); p.on('pageerror', (e) => errors.push(e.message));
      await p.route('**/*', (route) => {
        const at = decodeURIComponent(new URL(route.request().url()).pathname), file = path.join(APP, at);
        if (at === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="en" data-theme="none"><meta charset="utf-8">${styles.map((s) => `<link rel="stylesheet" href="/ui/${s}">`).join('')}<body style="margin:0">${body}` });
        return fs.existsSync(file) ? route.fulfill({ contentType: TYPES[path.extname(file)] || 'text/plain', body: fs.readFileSync(file) }) : route.fulfill({ status: 404, body: '' });
      });
      await p.goto('http://alexandria.test/'); return p;
    },
    async finish() { if (errors.length) console.log('FAIL the page raised errors: ' + [...new Set(errors)].slice(0, 3).join(' | ')); await browser.close(); process.exit(runner.finish() || errors.length ? 1 : 0); },
  };
}
// Chapters of a seeded book, as they are kept, by their ids; or the first so many of them.
export function chapters(book, ...ids) {
  const dir = path.join(SEED, book, 'text'), all = fs.readdirSync(dir).sort(), read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); if (typeof ids[0] === 'number') return all.slice(0, ids[0]).map(read);
  const got = new Map(); for (const f of all) { const c = read(f); if (ids.includes(c.id)) got.set(c.id, c); } return ids.map((id) => { if (!got.has(id)) throw new Error('not in the seeded books: ' + id); return got.get(id); });
}
export const equal = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); };
export const ok = (v, what) => { if (!v) throw new Error(what); };
