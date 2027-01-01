// The Studio in the desktop app: closing its window loses no word, no name and no undo, whether the archive takes them or not.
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

if (!binary()) console.log('SKIP desktop studio (no Electron binary or no display)');
else {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-desktop-studio-')), archive = path.join(root, 'archive'), MS = 'ms-ferry', dir = path.join(archive, 'manuscripts', MS);
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, '01-low-water.md'), 'The tide went out.'); fs.writeFileSync(path.join(dir, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Ferry', kind: 'novel', parts: [], chapters: [{ id: MS + '/01', n: 1, title: 'Low Water', file: '01-low-water.md' }] }));
  let t = null;
  const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' }; delete env.ELECTRON_RUN_AS_NODE;
  const start = async () => {
    if (t) { const left = t; t = null; left.app.process().kill(); await left.gone; } // a check that failed left its app open, and one archive has one app
    const app = await electron.launch({ executablePath: binary(), args: [path.join(APP, 'desktop', 'main.mjs'), '--archive', archive, '--user-data-dir', path.join(root, 'user')], cwd: APP, env });
    const proc = app.process(); proc.stderr.on('data', (d) => { if (/Waiting for the debugger to disconnect/.test(String(d))) proc.kill(); });   // the app has ended by then, but the debugger may not let go
    const page = await app.firstWindow(); await page.waitForFunction(() => window.AX?.state?.route, null, { timeout: 20000 });
    await page.evaluate((id) => { location.hash = `#studio/${id}/01`; }, MS); await page.waitForFunction(() => window.AX.state.page?.view, null, { timeout: 20000 });
    return { app, page, gone: new Promise((r) => proc.once('exit', r)) };
  };
  const put = (page, text, by = text.length) => page.evaluate(([text, by]) => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(text) + by } }); v.focus(); }, [text, by]), text = (page) => page.evaluate(() => AX.state.page.view.state.doc.toString());
  const close = async (t) => { await t.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; setTimeout(() => w.close(), 0); }); let timer; const left = await Promise.race([t.gone.then(() => true), new Promise((r) => { timer = setTimeout(() => r(false), 15000); })]); clearTimeout(timer); ok(left, 'the app has closed'); };
  const file = () => fs.readFileSync(path.join(dir, '01-low-water.md'), 'utf8'), name = () => JSON.parse(fs.readFileSync(path.join(dir, 'manuscript.json'), 'utf8')).chapters[0].title;
  const copies = () => { try { return fs.readFileSync(path.join(root, 'user', 'recovery', 'drafts.json'), 'utf8'); } catch { return ''; } };
  try {
    await runner.check('words just saved can be undone when the app opens again', async () => {
      t = await start(); await put(t.page, 'went out.'); await t.page.keyboard.type(' Nobody saw it.'); await waitForCondition(() => file().includes('Nobody saw it.'), 'saved', 8000); await close(t); t = null;
      t = await start(); ok((await text(t.page)).includes('Nobody saw it.'), 'there'); await put(t.page, 'Nobody saw it.'); await t.page.keyboard.press('Control+z'); await waitForCondition(() => file() === 'The tide went out.', 'undone in the file', 8000); await close(t); t = null;
    });
    await runner.check('what stands in a field of the contents when the window closes is kept', async () => {
      const kept = () => JSON.parse(fs.readFileSync(path.join(dir, 'manuscript.json'), 'utf8')), fill = async (field, words) => { t = await start(); await t.page.keyboard.press('Alt+c'); await t.page.waitForSelector('.desk-panel .pp-row.here'); await t.page.click(field === '.pp-book' ? '.desk-panel .pp-book-more' : '.desk-panel .pp-row[aria-selected=true] .pp-more'); await t.page.click(field); await t.page.keyboard.press('End'); await t.page.keyboard.type(words); await close(t); t = null; };
      await fill('.pp-about', 'The ferry is late.'); equal(kept().chapters[0].summary, 'The ferry is late.', 'what happens in it'); await fill('.pp-book', ' at Night'); equal(kept().title, 'The Ferry at Night', 'its title');
    });
    await runner.check('a persisted question half typed beside the manuscript closes cleanly and returns at the next start', async () => {
      t = await start(); await t.page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] })); await t.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.emit('did-navigate'); });
      await t.app.evaluate(({ dialog }) => { globalThis.asked = []; dialog.showMessageBoxSync = (_, o) => { globalThis.asked.push(o.buttons.join()); return 1; }; });
      await put(t.page, 'went out.'); await t.page.keyboard.type(' And then'); await t.page.keyboard.press('Alt+a'); await t.page.waitForSelector('.dl-line:focus'); await t.page.keyboard.type('Does the tide');
      await close(t); t = null;
      ok(file().includes('And then'), 'the chapter is saved');
      t = await start(); await t.page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
      await t.page.keyboard.press('Alt+a'); await t.page.waitForFunction(() => document.activeElement.matches('.dl-line') && document.activeElement.value === 'Does the tide', null, { timeout: 10000 });
      await t.page.keyboard.press('End'); await t.page.keyboard.type(' turn?');
      await t.page.keyboard.press('Escape'); await t.page.waitForFunction(() => !document.querySelector('.dl-line')?.offsetParent);
      await t.page.keyboard.press('Alt+a'); await t.page.waitForFunction(() => document.activeElement.matches('.dl-line') && document.activeElement.value === 'Does the tide turn?', null, { timeout: 10000 });
      await t.app.evaluate(({ BrowserWindow, dialog }) => {
        globalThis.asked = [];
        for (const w of BrowserWindow.getAllWindows()) w.webContents.emit('did-navigate');
        dialog.showMessageBoxSync = (_, o) => { globalThis.asked.push(o.buttons.join()); return 1; };
      });
      await close(t); t = null;
      // When saving the manuscript fails (recovery copy kept on disk) while a persisted question is open,
      // closing does not ask to discard the kept question, and both return at the next start.
      t = await start(); await t.page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
      await t.page.keyboard.press('Alt+a'); await t.page.waitForFunction(() => document.activeElement.matches('.dl-line') && document.activeElement.value === 'Does the tide turn?', null, { timeout: 10000 });
      await t.app.evaluate(({ BrowserWindow, dialog }) => {
        globalThis.asked = [];
        for (const w of BrowserWindow.getAllWindows()) w.webContents.emit('did-navigate');
        dialog.showMessageBoxSync = (_, o) => { globalThis.asked.push(o.buttons.join()); return 1; };
      });
      await t.page.route('**/draft', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full"}' }) : r.continue()));
      await put(t.page, 'And then'); await t.page.keyboard.type(' some'); await waitForCondition(() => copies().includes('And then some'), 'kept here', 8000);
      await close(t); t = null;
      t = await start(); await t.page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
      ok((await text(t.page)).includes('And then some'), 'recovered manuscript words return');
      await waitForCondition(() => file().includes('And then some'), 'saved after reopen', 15000);
      await t.page.keyboard.press('Alt+a'); await t.page.waitForFunction(() => document.activeElement.matches('.dl-line') && document.activeElement.value === 'Does the tide turn?', null, { timeout: 10000 });
      await close(t); t = null;
    });
    await runner.check('a half-typed question that would be lost still asks before the window closes', async () => {
      t = await start(); await t.page.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true, version: '1' }] }));
      const asked = () => t.app.evaluate(() => globalThis.asked.map((d) => d.buttons.join())), answer = (n) => t.app.evaluate(({ dialog }, n) => { globalThis.asked = []; dialog.showMessageBoxSync = (_w, o) => { globalThis.asked.push(o); return n; }; }, n);
      await t.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.emit('did-navigate'); });
      // Case 1: persisted question whose state write fails during close.
      await put(t.page, 'went out.'); await t.page.keyboard.press('Alt+a'); const line = t.page.locator('.dl-line');
      await t.page.waitForFunction(() => document.activeElement.matches('.dl-line') && document.activeElement.value === 'Does the tide turn?', null, { timeout: 10000 });
      await t.page.route('**/api/state', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full"}' }) : r.continue()));
      await line.fill(''); await line.click(); await t.page.keyboard.type('Who saw the tide');
      await answer(1); await t.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; setTimeout(() => w.close(), 0); });
      await waitForCondition(async () => (await asked()).length === 1, 'asked when saving the question draft fails', 8000);
      equal([await asked(), await line.inputValue(), await line.evaluate((el) => el.readOnly)], [['Close Anyway,Stay'], 'Who saw the tide', false], 'stay keeps the failed question draft editable');
      await t.page.unroute('**/api/state');
      await t.page.keyboard.press('Escape'); await t.page.waitForFunction(() => !document.querySelector('.dl-line')?.offsetParent);
      // Case 2: unpersisted question (memory-only slot on a route with no document target) still asks even when /api/state works.
      await t.page.evaluate(() => { location.hash = '#settings'; });
      await t.page.waitForFunction(() => window.AX?.state?.route?.surface === 'settings', null, { timeout: 10000 });
      await t.page.keyboard.press('@'); await t.page.waitForSelector('.dl-line:focus');
      equal(await t.page.locator('.dl-line').evaluate((el) => Boolean(el.dataset.kept)), false, 'unpersisted slot is not marked kept');
      await t.page.keyboard.type('Unsaved library question');
      await answer(1); await t.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; setTimeout(() => w.close(), 0); });
      await waitForCondition(async () => (await asked()).length === 1, 'asked for an unpersisted question', 8000);
      equal([await asked(), await t.page.inputValue('.dl-line'), await t.page.locator('.dl-line').evaluate((el) => el.readOnly)], [['Close Anyway,Stay'], 'Unsaved library question', false], 'stay keeps the unpersisted question editable');
      await answer(0); await close(t); t = null;
    });
    await runner.check('a chapter’s name the archive would not take is there when the app opens again', async () => {
      t = await start(); await t.page.route('**/draft', (r) => r.request().method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Disk full"}' }) : r.continue()); await put(t.page, 'Low Water'); await t.page.keyboard.type(' at Dawn');
      await waitForCondition(() => copies().includes('Low Water at Dawn'), 'not copied while the window is open, so a crash would lose it', 8000); await close(t); t = null; equal(name(), 'Low Water', 'not in the archive');
      t = await start(); ok((await text(t.page)).includes('Low Water at Dawn'), 'there'); await waitForCondition(() => name() === 'Low Water at Dawn', 'in the archive now', 8000); await close(t); t = null; equal(/unsaved:/.test(copies()), false, 'and no copy is left');
    });
  } finally { if (t) await t.app.close().catch(() => {}); try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may hold a file of the closed browser for a while */ } }
}
process.exit(runner.finish() ? 1 : 0);
