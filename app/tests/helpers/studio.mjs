// A small archive with one manuscript, a real server over it, and pages in which the Studio's modules can be tried.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, patient } from '../ui-harness.mjs';
import { closing, openedContext, openedServer } from './opened.mjs';
export { equal, ok } from './bare.mjs';

const MS = 'ms-the-salt-road';
export const SALT = { title: 'The Salt Road', parts: [{ n: 1, title: 'Out' }], chapters: [{ n: 1, title: 'The Weighbridge', part: 1, text: 'The lorries came down before light.\n\nNobody spoke.' }, { n: 2, title: 'Toll', part: 1, text: 'First.\n\nSecond.\n\n***\n\nThird.\n' }, { n: 3, title: 'Sea', part: 1, text: 'Windows line.\r\n\r\nAnother.\r\n' }] };
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-'), nn = (n) => String(n).padStart(2, '0');

export async function openStudio() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-studio-')), browser = await launchBrowser(), runner = closing(createRunner()), errors = [], servers = [];
  const t = {
    browser, runner, errors, MS,
    // Every check has an archive of its own, so that they can run beside each other.
    async archive(ms = SALT) {
      const dir = fs.mkdtempSync(path.join(root, 'a-')), at = path.join(dir, 'manuscripts', MS), chapters = (ms?.chapters || []).map(({ text, ...c }) => ({ ...c, file: `${nn(c.n)}-${slug(c.title) || 'untitled'}.md`, text }));
      if (ms) { fs.mkdirSync(at, { recursive: true }); for (const c of chapters) fs.writeFileSync(path.join(at, c.file), c.text); fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id: MS, title: ms.title, kind: ms.kind || 'novel', parts: ms.parts || [], chapters: chapters.map(({ text, ...c }) => ({ id: `${MS}/${nn(c.n)}`, ...c })) }, null, 2)); }
      const srv = await startRealServer({ archiveDir: dir, keepArchive: true }); openedServer(servers, srv);
      const files = () => { for (let n = 0; ; n++) try { return Object.fromEntries(fs.readdirSync(at).filter((f) => f.endsWith('.md')).map((f) => [f.slice(0, 2), fs.readFileSync(path.join(at, f), 'utf8')])); } catch (e) { if (e.code !== 'ENOENT' || n > 4) throw e; } };   // a chapter may be moved while they are read
      return { dir, at, base: srv.baseUrl, files, meta: () => JSON.parse(fs.readFileSync(path.join(at, 'manuscript.json'), 'utf8')), file: (n) => path.join(at, fs.readdirSync(at).find((f) => f.startsWith(nn(n)))),
        api: async (method, url, body) => { const r = await fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return r.json(); } };
    },
    // Open the archive first: a window is signed in to those there are, and no archive touches the windows of a check beside it.
    async context(o = {}) { const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'], ...o }); openedContext(c); for (const s of [...servers]) await authenticateContext(c, s); return c; },
    watch(p) { p.setDefaultTimeout(patient(15000)); p.on('pageerror', (e) => errors.push(e.message)); return p; },
    async finish() { if (errors.length) console.log('FAIL the page raised errors: ' + [...new Set(errors)].slice(0, 3).join(' | ')); await browser.close(); for (const s of servers) await s.stop(false); fs.rmSync(root, { recursive: true, force: true }); process.exit(runner.finish() || errors.length ? 1 : 0); },
  };
  return t;
}
