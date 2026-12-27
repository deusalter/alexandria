#!/usr/bin/env node
// UI test: a discovery that you have looked at leads to its note, also after you gave the note another name in this window. All of it is invented.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), errors = [], must = (ok, what) => { if (!ok) throw new Error(what); }, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-followed-ui-'));
const put = (file, data) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof data === 'string' ? data : JSON.stringify(data)); };
const TIDE = 'The tide does not wait for the clerks, who are asleep.', LAMP = 'A lamp is a promise made to a stranger.', node = (name, quote, folder) => ({ ref: `note:${folder ? folder + '/' : ''}${name}.md`, start: 0, end: quote.length, quote, title: name, folder });
put('memory/notes/Sea/Tides.md', TIDE + '\n'); put('memory/notes/Lamps.md', LAMP + '\n');
put('discoveries/d-1.json', { id: 'd-1', date: '2026-12-01', status: 'kept', agent: 'claude', title: 'Waiting', thesis: 'Both wait.', nodes: [node('Tides', TIDE, 'Sea'), node('Lamps', LAMP, '')], sourceRefs: [], answers: [], pairKey: 'k1' });
let srv, browser;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
  const page = await ctx.newPage(); page.setDefaultTimeout(process.env.CI ? 20000 : 9000); page.on('pageerror', (e) => errors.push(e.message));
  const main = page.locator('#main'), leads = (to) => page.waitForFunction((to) => [...document.querySelectorAll('#main a[href]')].some((a) => decodeURIComponent(a.getAttribute('href')).endsWith(to)), to);
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#discovery/d-1`); await leads('/Sea/Tides.md');
  await runner.check('renamed in its title', async () => {
    await page.evaluate(() => AX.go('#human-memory/n/Sea/Tides.md')); const title = page.locator('textarea.ns-title').first(); await title.waitFor(); await title.fill('Ebb'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.endsWith('Ebb.md')); await page.evaluate(() => AX.go('#discovery/d-1')); await leads('/Sea/Ebb.md'); must(!(await main.innerText()).includes('Tides'), 'its old name still stands there');
  });
  await runner.check('and with its folder', async () => {
    await page.evaluate(async () => { const { api } = await import('/ui/js/archive.js'), { linksFollowed } = await import('/ui/js/mind/folders.js'); linksFollowed(await api('POST', '/api/notes/move', { from: 'Sea', to: 'Coast', updateLinks: true })); }); await leads('/Coast/Ebb.md');
  });
  await runner.check('the page raised no errors', () => must(!errors.length, errors.join(' | ')));
} finally { await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
