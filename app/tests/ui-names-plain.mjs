#!/usr/bin/env node
// A name is shown as it is written, letter for letter, whatever signs it has: in the five graphs, and on the pages
// where books, drafts and notes are called by it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const { check, finish } = createRunner();
const SIGNS = `<u class="as-read">a</u> & 'b' "c" `, GRAPHS = ['planet', 'murmuration', 'celestial', 'cloisonne', 'pixelfield'];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-names-plain-'));
await generateSyntheticArchive({ archiveDir: dir, books: 5, chapters: 2, notes: 12, manuscripts: 1, memories: 3, seed: 11, force: true });
const NAMES = new Set(['title', 'short', 'author', 'name']);
const signed = (v, k) => (typeof v === 'string' && NAMES.has(k) ? SIGNS + v : Array.isArray(v) ? v.map((x) => signed(x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, signed(x, n)])) : v);
for (const f of fs.readdirSync(dir, { recursive: true }).map(String)) {
  if (/(^|[\\/])\.alexandria([\\/]|$)/.test(f) || !f.endsWith('.json')) continue;
  const at = path.join(dir, f);
  fs.writeFileSync(at, JSON.stringify(signed(JSON.parse(fs.readFileSync(at, 'utf8')))));
}
fs.rmSync(path.join(dir, '.alexandria'), { recursive: true, force: true }); // the index of the names before
fs.mkdirSync(path.join(dir, 'memory', 'notes'), { recursive: true });
fs.writeFileSync(path.join(dir, 'memory', 'notes', 'Signs.md'), `---\ntitle: ${JSON.stringify(SIGNS)}\n---\n# ${SIGNS}\n\nA page.\n`);

let srv = null, browser = null;
try {
  srv = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  // Also what stands on the page for a moment only is seen.
  await context.addInitScript(() => {
    window.read = [];
    new MutationObserver((all) => { for (const { addedNodes } of all) for (const n of addedNodes) if (n.nodeType === 1 && (n.matches('.as-read') || n.querySelector('.as-read'))) window.read.push(n.outerHTML.slice(0, 160)); }).observe(document, { childList: true, subtree: true });
  });
  const works = fs.readdirSync(path.join(dir, 'books')).filter((n) => n.startsWith('w-')), draft = fs.readdirSync(path.join(dir, 'manuscripts')).find((n) => n.startsWith('ms-'));
  const plain = async (page, address, shown) => {
    await page.goto(srv.baseUrl + address, { waitUntil: 'load' });
    await page.waitForFunction(shown, null, { timeout: patient(15000) });
    const read = await page.evaluate(() => window.read);
    if (read.length) throw new Error(`a name is read as more than its letters: ${read[0]}`);
  };
  for (const name of GRAPHS) await check(`${name} shows every name as it is written`, async () => {
    const page = await context.newPage();
    try { await plain(page, `/ui/graphs/${name}/index.html?embed=1&hour=12`, () => window.graph && window.ALEXANDRIA?.works?.some((w) => w.title.includes('class="as-read"')) && document.querySelector('canvas')?.width > 0 && document.fonts.status === 'loaded'); } finally { await page.close(); }
  });
  for (const [name, hash] of [['the Library', '#library'], ['a book’s details', `#library/${works[0]}/details`], ['the Reader', `#reader/${works[0]}`], ['the Studio', `#studio/${draft}`], ['Notes', '#human-memory/n/Signs.md']]) await check(`${name}: the same`, async () => {
    const page = await context.newPage();
    try { await plain(page, `/ui/index.html?theme=mordant&light=day${hash}`, () => (document.querySelector('#main')?.textContent + (document.querySelector('#main textarea.ns-title')?.value || '') + (document.querySelector('#rail-here')?.textContent || '')).includes('class="as-read"')); } finally { await page.close(); }
  });
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(finish() ? 1 : 0);
