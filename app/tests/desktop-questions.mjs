// The questions the desktop asks: drawn by the page while it answers, by the system when it cannot. The first part is the rule
// alone, with a stand-in for the window; the second is the app itself, with every system box stubbed out, so none is ever seen.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAsker } from '../desktop/ask.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createRunner } from './ui-harness.mjs';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runner = createRunner();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const Q = { title: 'Unsaved writing', message: 'You have an unsaved note or entry open.', buttons: ['Close Anyway', 'Stay'], defaultId: 1, cancelId: 1 };

/** A window whose page does what it is told to: says it showed the question, answers, or falls silent. */
function standIn(asker, { show = true, answer = null, silent = false } = {}) {
  const win = { sent: [], isDestroyed: () => false };
  const wc = {
    isDestroyed: () => false,
    executeJavaScript: () => (win.silent ? new Promise(() => {}) : Promise.resolve(0)),
    send: (_channel, q) => {
      win.sent.push(q);
      if (q.withdraw || !show) return;
      setTimeout(() => {
        asker.shown(wc, q.id);
        if (answer !== null) asker.answered(wc, q.id, answer);
        else if (silent) win.silent = true;
      }, 5);
    },
  };
  win.webContents = wc;
  return win;
}
const quick = () => createAsker({ wait: 60, beat: 30 });
const system = () => { const s = () => { s.times++; return 1; }; s.times = 0; return s; };

await runner.check('questions: the page answers, and the system is not asked', async () => {
  const asker = quick(), win = standIn(asker, { answer: 0 }), old = system();
  asker.draws(win.webContents);
  assert.equal(await asker.ask(win, Q, old), 0);
  assert.equal(old.times, 0);
  assert.deepEqual(win.sent[0].buttons, ['Close Anyway', 'Stay']);
  assert.equal(win.sent[0].message, Q.message);
});

await runner.check('questions: no page that draws, or one that says nothing, and the system asks as before', async () => {
  for (const make of [(a) => [standIn(a), false], (a) => [standIn(a, { show: false }), true], (a) => [standIn(a, { silent: true }), true]]) {
    const asker = quick(), [win, draws] = make(asker), old = system();
    if (draws) asker.draws(win.webContents);
    assert.equal(await asker.ask(win, Q, old), 1);
    assert.equal(old.times, 1);
    if (draws) assert.equal(win.sent.at(-1).withdraw, true, 'the page takes its own away');
    assert.equal(asker.standing, false);
  }
  const old = system();
  assert.equal(await quick().ask(null, Q, old), 1);
});

await runner.check('questions: a page that is put anew while it asks answers with the no, and a late answer is not heard', async () => {
  const asker = quick(), win = standIn(asker), old = system();
  asker.draws(win.webContents);
  const got = asker.ask(win, Q, old);
  await sleep(40);
  assert.equal(asker.standing, true);
  asker.left(win.webContents);
  assert.equal(await got, 1);
  asker.answered(win.webContents, win.sent[0].id, 0);
  assert.equal(old.times, 0);
});

await runner.check('questions: one at a time, and the second waits for the first', async () => {
  const asker = quick(), win = standIn(asker), old = system();
  asker.draws(win.webContents);
  const first = asker.ask(win, Q, old), second = asker.ask(win, { ...Q, message: 'Second.' }, old);
  await sleep(40);
  assert.equal(win.sent.length, 1);
  asker.answered(win.webContents, win.sent[0].id, 1);
  await first;
  await sleep(40);
  assert.equal(win.sent[1].message, 'Second.');
  asker.answered(win.webContents, win.sent[1].id, 0);
  assert.equal(await second, 0);
});

if (process.platform === 'win32') {
  const { _electron: electron } = await import('playwright-core');
  const open = async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alx-questions-'));
    await ensureArchiveLayout(path.join(root, 'archive'));
    const env = { ...process.env, ALEXANDRIA_HIDE_WINDOW: '1' };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({ args: [APP_DIR, '--archive', path.join(root, 'archive'), '--user-data-dir', path.join(root, 'ud')], cwd: APP_DIR, env, timeout: 90000 });
    // Before anything else: no box of the system may come up on the screen. What would have been asked is written down.
    await app.evaluate(({ dialog }) => {
      globalThis.__system = [];
      globalThis.__say = 1;
      dialog.showMessageBoxSync = (...a) => { globalThis.__system.push(a.at(-1).message); return globalThis.__say; };
      dialog.showMessageBox = async (...a) => { globalThis.__system.push(a.at(-1).message); return { response: globalThis.__say }; };
    });
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.AX?.live, null, { timeout: 60000 });
    const close = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    const asked = () => app.evaluate(() => globalThis.__system.splice(0));
    const stop = async () => {
      await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
      await app.close().catch(() => {});
      await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    };
    return { app, page, close, windows, asked, stop };
  };
  const box = 'dialog.qbox[open]';
  const compose = async (page) => { // a field of the kind that is asked about, and words typed into it
    await page.evaluate(() => {
      const form = document.createElement('form');
      form.className = 'live-mem-form';
      const field = document.createElement('textarea');
      field.id = 'half';
      form.append(field);
      form.style.cssText = 'position: fixed; inset: 0 auto auto 0'; // beside the app: a screen that is only now drawn would take it away
      document.body.append(form);
    });
    await page.locator('#half').fill('half a thought');
  };

  await runner.check('questions live: closing with words not kept is asked by the page; Esc and Stay keep the window, the other button closes it', async () => {
    const { page, close, windows, asked, stop } = await open();
    try {
      await compose(page);
      await close();
      await page.waitForSelector(box);
      assert.equal(await page.locator(`${box} h2`).textContent(), Q.message);
      assert.deepEqual(await page.locator(`${box} button`).allTextContents(), ['Close Anyway', 'Stay']);
      assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Stay');
      await close(); // asked once, however often the window is told to go
      assert.equal(await page.locator(box).count(), 1);
      await page.keyboard.press('Control+k');
      assert.equal(await page.locator('#finder:not([hidden])').count(), 0, 'the keys of the page behind are not heard');
      await page.keyboard.press('Escape');
      await page.waitForSelector(box, { state: 'detached' });
      assert.equal(await windows(), 1);
      assert.equal(await page.locator('#half').inputValue(), 'half a thought');
      await close();
      await page.waitForSelector(box);
      await page.keyboard.press('Enter'); // on Stay
      await page.waitForSelector(box, { state: 'detached' });
      assert.equal(await windows(), 1);
      await close();
      await page.locator(`${box} button:text-is("Close Anyway")`).click();
      for (let i = 0; i < 100 && !page.isClosed(); i++) await sleep(100);
      assert.ok(page.isClosed(), 'the window went');
      assert.deepEqual(await asked().catch(() => []), []);
    } finally {
      await stop();
    }
  });

  await runner.check('questions live: a page that stops answering while it asks is taken over by the system, and nothing closes by itself', async () => {
    const { page, close, windows, asked, stop } = await open();
    try {
      await compose(page);
      await close();
      await page.waitForSelector(box);
      await page.evaluate(() => { setTimeout(() => { const until = Date.now() + 9000; while (Date.now() < until); }, 0); });
      let said = [];
      for (let i = 0; i < 100 && !said.length; i++) { await sleep(100); said = await asked(); }
      assert.deepEqual(said, [Q.message], 'the system asked in its place');
      assert.equal(await windows(), 1, 'and its Stay kept the window');
      await page.waitForSelector(box, { state: 'detached', timeout: 20000 });
      assert.equal(await page.locator('#half').inputValue(), 'half a thought');
    } finally {
      await stop();
    }
  });

  await runner.check('questions live: a page that holds the window back is asked in the page, and each answer is kept to', async () => {
    const { page, close, windows, asked, stop } = await open();
    try {
      await page.evaluate(() => addEventListener('beforeunload', (e) => e.preventDefault()));
      await close();
      await page.waitForSelector(box);
      assert.equal(await page.locator(`${box} .qbox-kind`).textContent(), 'Unsaved writing');
      await page.locator(`${box} button:text-is("Stay")`).click();
      await page.waitForSelector(box, { state: 'detached' });
      assert.equal(await windows(), 1);
      await close();
      await page.locator(`${box} button:has-text("Anyway")`).click();
      for (let i = 0; i < 100 && !page.isClosed(); i++) await sleep(100);
      assert.ok(page.isClosed(), 'the window went');
      assert.deepEqual(await asked().catch(() => []), []);
    } finally {
      await stop();
    }
  });
} else {
  console.log('SKIP questions live: the page draws them on Windows (windows-desktop.yml runs it)');
}

process.exit(runner.finish() ? 1 : 0);
