#!/usr/bin/env node
// Not to be merged: adds a book from the empty Reader again and again on a busy machine, and says what the page shows when it does not open.
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext } from './ui-harness.mjs';
const browser = await launchBrowser();
let bad = 0;
async function once(name, slow) {
  const srv = await startRealServer(), page = await browser.newPage({ viewport: { width: 1280, height: 800 } }), log = [], t0 = Date.now(), note = x => log.push((Date.now() - t0) + ' ' + x);
  await authenticateContext(page.context(), srv);
  page.on('pageerror', e => note('ERROR ' + e.message)); page.on('console', m => m.type() === 'error' && note('console ' + m.text().slice(0, 160)));
  page.on('response', async r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) { let b = ''; if (/import(\/queue|$)|texts/.test(u.pathname)) b = (await r.text().catch(() => '')).slice(0, 170); note(r.request().method() + ' ' + u.pathname + ' ' + r.status() + ' ' + b); } });
  if (slow > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow });
  await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html#reader'); note('loaded');
  await page.locator('.lib-picker').first().setInputFiles({ name: 'soundings.epub', mimeType: 'application/epub+zip', buffer: createSampleEpub() }); note('given');
  try { await page.waitForSelector('.page.reader .column .blk', { timeout: 15000 }); console.log(`ok ${name} ${Date.now() - t0}`); }
  catch {
    bad++;
    const seen = await page.evaluate(() => ({ main: document.getElementById('main').innerText.slice(0, 200), html: document.getElementById('main').innerHTML.slice(0, 300), hash: location.hash, works: window.ALEXANDRIA?.works?.map(w => [w.id, w.chapterCount, (w.anchorTexts || []).length]), indexing: window.ALEXANDRIA?.meta?.indexing, route: window.AX?.state?.route, toast: document.getElementById('toast')?.innerText }));
    const list = await (await fetch(srv.baseUrl + '/api/import', { headers: srv.headers })).text();
    console.log(`BAD ${name}\n  ${JSON.stringify(seen)}\n  import ${list.slice(0, 400)}\n  ${log.join('\n  ')}`);
  }
  await page.close(); await srv.stop();
}
const until = Date.now() + 150000, load = n => Array.from({ length: n }, () => spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' }));
for (let i = 0; i < 4; i++) await once('quiet', 1);
const busy = load(os.cpus().length * 2);
try { for (let i = 0; Date.now() < until && bad < 4; i++) await once('busy ' + i, [1, 4, 8][i % 3]); } finally { busy.forEach(p => p.kill()); }
await browser.close();
console.log('failed: ' + bad); process.exit(1); // the words are only shown when it fails
