#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createNote } from '../server/notes/store.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-p2280-'));
const archiveDir = path.join(root, 'archive');
await ensureArchiveLayout(archiveDir);
const notes = path.join(archiveDir, 'memory', 'notes');
await createNote(archiveDir, { path: 'Seed.md', content: 'Seed.\n' });
await fs.writeFile(path.join(notes, 'Chapter #1.md'), 'Hash body.\n');
await fs.writeFile(path.join(notes, 'Two  spaces.md'), 'Spaces body.\n');
await fs.writeFile(path.join(notes, 'Wait....md'), 'Dots body.\n');
await fs.writeFile(path.join(notes, '[draft] Scene.md'), 'Bracket body.\n');
await fs.writeFile(path.join(notes, 'Linker.md'), 'See [[Two  spaces]] and [[Wait...]].\n');
await createNote(archiveDir, { path: 'Novel/One.md', content: 'One.\n' });
await createNote(archiveDir, { path: 'Poems/Two.md', content: 'Two.\n' });

const server = await startRealServer({ archiveDir, keepArchive: true });
const browser = await launchBrowser();
const out = [];
const list = async () => (await fs.readdir(notes)).sort().join(' | ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, server);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const moves = [];
  page.on('request', (r) => { if (r.url().includes('/api/notes/move')) moves.push(r.postData()); });
  page.on('pageerror', (e) => out.push('pageerror ' + e.message));
  const url = (hash) => `${server.baseUrl}/ui/index.html?theme=mordant&nohint#${hash}`;
  const nav = (hash) => page.evaluate((h) => { location.hash = h; }, hash);
  const part = async (name, fn) => { try { await fn(); } catch (e) { out.push(`${name} ERR ${e.message.slice(0, 300)}`); } };

  await part('D', async () => {
    const r = await page.request.post(server.baseUrl + '/api/manuscripts', { data: { title: 'Book', kind: 'novel' } }).catch(() => null);
    await page.goto(url('studio')); await page.reload();
    await page.waitForSelector('.blank-text, .cm-line.ed-opening'); if (await page.locator('.blank-text').count()) { await page.click('.blank-text'); await page.keyboard.type('Start of it.'); }
    await page.waitForFunction(() => /studio\/[^/]+\/\d+/.test(location.hash) && !document.querySelector('.blank-sheet')); await sleep(2000); out.push('D hash ' + await page.evaluate(() => location.hash));
    await page.click('.cm-line.ed-opening'); await page.keyboard.press('End');
    await page.keyboard.type('The ');
    await sleep(11500);
    const read = async () => { const d = path.join(archiveDir, 'manuscripts'); const t = []; for (const id of await fs.readdir(d)) { const m = JSON.parse(await fs.readFile(path.join(d, id, 'manuscript.json'), 'utf8').catch(() => 'null')); if (m) t.push([id, m.title, m.chapters?.map((c) => c.title)]); } return JSON.stringify(t); };
    out.push(`D after 11.5s idle: line=${JSON.stringify(await page.locator('.cm-line.ed-opening').first().textContent())} disk=${await read()}`);
    await page.keyboard.type('End'); await page.keyboard.press('ArrowDown'); await sleep(2000);
    out.push(`D after typing on: line=${JSON.stringify(await page.locator('.cm-line.ed-opening').first().textContent())} disk=${await read()}`);
  });
  await ctx.close();
} finally {
  await browser.close();
  await server.stop(false);
}
await runner.check('report', () => { throw new Error('\n' + out.join('\n')); });
process.exit(runner.finish() ? 1 : 0);
