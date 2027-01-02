// A note that is being written when the desktop window closes is in the archive afterwards, and so is where you were.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { createRunner, waitForCondition } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url), runner = createRunner();
const binary = () => { if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD === '1' || (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)) return null; try { const b = require('electron'); return fs.existsSync(b) ? b : null; } catch { return null; } };

if (!binary()) console.log('SKIP desktop note (no Electron binary or no display)');
else {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-desktop-note-')), archive = path.join(root, 'archive'), dir = 'w-frankenstein';
  fs.cpSync(path.join(APP, 'dev-archive', 'books', dir), path.join(archive, 'books', dir), { recursive: true });
  const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' }; delete env.ELECTRON_RUN_AS_NODE;
  const start = async (itself = false) => {
    const app = await electron.launch({ executablePath: binary(), args: [path.join(APP, 'desktop', 'main.mjs'), '--archive', archive, '--user-data-dir', path.join(root, 'user')], cwd: APP, env });
    const proc = app.process(); proc.stderr.on('data', (d) => { if (/Waiting for the debugger to disconnect/.test(String(d))) proc.kill(); });   // the app has ended by then, but the debugger may not let go
    const page = await app.firstWindow(); await page.waitForFunction(() => window.AX?.state?.route, null, { timeout: 20000 });
    if (!itself) await page.evaluate((id) => { location.hash = `#reader/${id}`; }, dir); await page.waitForSelector('.book .blk', { timeout: 15000 });
    return { app, page, gone: new Promise((r) => proc.once('exit', r)) };
  };
  const note = async (page, words, nth = 0) => {
    await page.evaluate((n) => { const el = [...document.querySelectorAll('.book .blk')].filter((b) => b.textContent.length > 60)[n], s = getSelection(), r = document.createRange(); r.selectNodeContents(el); s.removeAllRanges(); s.addRange(r); }, nth);
    await page.keyboard.press('n'); await page.waitForFunction(() => document.activeElement?.classList.contains('nt')); await page.keyboard.type(words);
  };
  const close = async (t) => { await t.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; setTimeout(() => w.close(), 0); }); let timer; const left = await Promise.race([t.gone.then(() => true), new Promise((r) => { timer = setTimeout(() => r(false), 15000); })]); clearTimeout(timer); ok(left, 'the app has closed'); };
  const saved = () => fs.readFileSync(path.join(archive, 'notes', `${dir}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).note);
  const copies = () => { try { return fs.readFileSync(path.join(root, 'user', 'recovery', 'drafts.json'), 'utf8'); } catch { return ''; } };
  // A new library opens in Pages, where a narrow page keeps a note you closed out of the text until you press its words.
  const stands = async (page, words, nth = 0) => {
    const nt = page.locator('.book.reading-now .nt', { hasText: words }), mark = page.locator('.book.reading-now mark.k-note').nth(nth);
    await nt.waitFor({ state: 'attached', timeout: 15000 }); await mark.waitFor();
    if (!(await nt.isVisible())) await mark.click();
    await nt.waitFor({ timeout: 10000 });
  };
  let t = null;
  try {
    await runner.check('a note being written when the window closes is saved, once', async () => {
      t = await start(); await note(t.page, 'Written as the window closed'); await close(t); t = null;
      equal(saved(), ['Written as the window closed']); equal(/unsaved:-notes/.test(copies()), false, 'no copy of it is left, which would bring it back after you remove it');
    });
    await runner.check('and stands on its page when the app opens again', async () => {
      t = await start(); await stands(t.page, 'Written as the window closed'); await close(t); t = null;
      equal(saved().length, 1, 'still one');
    });
    await runner.check('a note the archive would not take is there when the app opens again', async () => {
      t = await start(); await t.page.route('**/api/annotations*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full"}' })); await note(t.page, 'Refused at first', 1);
      const copied = () => /"unsaved:-notes[^"]*"[^}]*Refused at first/.test(copies());
      await waitForCondition(copied, 'not copied while the window is open, so a crash would lose it', 8000); await close(t); t = null; equal(saved().length, 1, 'not in the archive');
      t = await start(); await stands(t.page, 'Refused at first', 1); await close(t); t = null; equal(saved().filter((n) => n === 'Refused at first').length, 1, 'kept, once');
    });
    await runner.check('where you were as the window closed, and night, are there when the app opens again, however slow the last save was', async () => {
      const block = () => window.AX.state.page?.flow?.place()?.block || null, state = () => JSON.parse(fs.readFileSync(path.join(archive, 'state.json'), 'utf8'));
      const chosen = state(); chosen.type = { ...chosen.type, turned: false }; fs.writeFileSync(path.join(archive, 'state.json'), JSON.stringify(chosen));   // this one is about Scroll
      t = await start(); await t.page.waitForFunction(() => document.querySelector('.page-run')?.scrollHeight > 3000);
      await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.session.webRequest.onBeforeRequest({ urls: ['*://*/api/state*'] }, (d, go) => setTimeout(go, d.method === 'PUT' ? 400 : 0, {})));
      const left = await t.page.evaluate(async () => { const s = document.querySelector('.page-run'), f = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), at = () => window.AX.state.page.flow.place().block, on = async () => { const was = at(); do { s.scrollTop += 700; await f(); await f(); } while (!at() || at() === was); return at(); }; const rested = await on(); while (window.AX.store.get('lastPlaceState')?.block !== rested) await f(); await on(); window.AX.toggleLight(); return { block: window.AX.state.page.flow.place().block, light: window.AX.store.get('light') }; });
      ok(left.block, 'the page did not move'); await close(t); t = null;
      equal([state()['place.' + dir]?.block, state().light], [left.block, left.light], 'the archive knows');
      t = await start(true); await t.page.waitForFunction(block); equal(await t.page.evaluate(() => [window.AX.state.page.flow.place().block, window.AX.store.get('light')]), [left.block, left.light], 'it opens there'); await close(t); t = null;
    });
  } finally { if (t) await t.app.close().catch(() => {}); try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may hold a file of the closed browser for a while */ } }
}
process.exit(runner.finish() ? 1 : 0);
