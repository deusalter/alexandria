#!/usr/bin/env node
// UI test: Notes backlinks exclude same-note self-links (#Heading / #^block) and format #Heading and #^block cleanly in snippets.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  const put = (rel, text) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };

  put('Harbour/Guide.md', '# Guide\n\nSee [[#Tides]] and [[#^note-1]] below.\n\n## Tides\n\nLow water at six. ^note-1\n');
  put('Harbour/Log.md', '# Log\n\nChecked [[Guide#Tides]] and [[Guide#^note-1]] before sailing.\n');

  must((await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers })).ok, 'tree sync failed');

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('same-note heading/block links do not appear as backlinks and #Heading/#^block format cleanly in snippets', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/n/${encodeURIComponent('Harbour/Guide.md')}`);
    await page.waitForSelector('.mg-from');
    const info = await page.evaluate(() => ({
      badge: document.querySelector('.ns-back-count')?.textContent?.trim(),
      sources: [...document.querySelectorAll('.mg-from .mg-by')].map(e => e.textContent.trim()),
      snippets: [...document.querySelectorAll('.mg-from .mg-say')].map(e => e.textContent.trim()),
    }));
    must(!info.sources.includes('Guide'), 'self-link appeared in Linked from: ' + JSON.stringify(info));
    must(info.sources.every(s => s === 'Log'), 'expected only Log in Linked from: ' + JSON.stringify(info));
    must(info.badge === '2 backlinks', 'expected 2 backlinks from Log (excluding 2 self-links), got: ' + JSON.stringify(info));
    must(info.snippets.some(s => s.includes('Guide › Tides') && !s.includes('Guide#Tides')), 'heading link showed raw #: ' + JSON.stringify(info.snippets));
    must(info.snippets.some(s => s.includes('Guide › note-1') && !s.includes('#^note-1')), 'block link showed raw #^: ' + JSON.stringify(info.snippets));
  });

  await runner.check('no page errors', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
