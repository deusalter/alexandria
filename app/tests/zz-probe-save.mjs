#!/usr/bin/env node
// You write in a note while another program changes its file: one that is emptied before it is written anew does not take
// your cursor, and the last words before the window closes are kept beside what changed, as private as the note.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes'), file = (n) => path.join(root, n + '.md');
  const put = (n, text) => { fs.mkdirSync(path.dirname(file(n)), { recursive: true }); fs.writeFileSync(file(n), text); };
  const is = (n) => { try { return fs.readFileSync(file(n), 'utf8'); } catch { return null; } };
  const yours = (n) => fs.readdirSync(root).filter((x) => x.startsWith(n + ' (yours')).map((x) => x.slice(0, -3));
  const api = async (method, url, body) => { const r = await fetch(srv.baseUrl + url, { method, headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  await ctx.addInitScript(() => {
    const Plain = window.EventSource;
    window.EventSource = class extends Plain { constructor(...a) { super(...a); this.addEventListener('ready', () => { window.__ready = true; }); } };
  });
  /** A window at a note, with the cursor at the end of its first line. */
  const writingIn = async (n, text = 'High at noon.\n\nLow at six.\n') => {
    put(n, text);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${encodeURIComponent(n)}.md`);
    await page.waitForFunction(() => window.__ready && document.querySelector('.sheet .md-block'));
    await page.locator('.sheet .md-block').first().click();
    await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('End');
    return page;
  };


  const lose = (page, how) => page.evaluate((how) => { const plain = window.fetch; let first = true; window.__puts = []; window.fetch = (u, o) => { if (o?.method === 'PUT' && String(u).includes('/api/notes/file')) { window.__puts.push(1); if (first) { first = false; const sent = plain(u, o); if (how === 'never') return new Promise(() => {}); return sent.then((r) => r.text()).then(() => { window.__lost = true; throw new TypeError('Failed to fetch'); }); } } return plain(u, o); }; }, how);
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  const state = (n) => JSON.stringify({ note: is(n), copies: yours(n).map(is) });
  const OTHER = 'High at midnight, says the other program.\n\nLow at six.\n';
  await ctx.addInitScript(() => { const P = window.EventSource; window.EventSource = class extends P { addEventListener(t, f, o) { super.addEventListener(t, (e) => { if (window.__mute && t !== 'ready') return; f.call(this, e); }, o); } set onmessage(f) { super.onmessage = (e) => { if (!window.__mute) f(e); }; } }; });
  const out = [];
  for (const [n, mute] of [['Heard', false], ['Unheard', true]]) {
    const page = await writingIn(n); await lose(page, 'lost'); if (mute) await page.evaluate(() => { window.__mute = true; }); await page.keyboard.type(' Mine.');
    await page.waitForFunction(() => window.__lost); put(n, OTHER);
    await nap(9000);
    out.push(n + ' after retry puts=' + await page.evaluate(() => window.__puts.length) + ' ' + state(n) + ' page=' + JSON.stringify(await page.evaluate(() => document.querySelector('.sheet').innerText)));
    await page.locator('.sheet .md-block').last().click(); await page.waitForSelector('.md-edit:focus'); await page.keyboard.press('End'); await page.keyboard.type(' Typed after.'); await nap(9000);
    out.push(n + ' after typing ' + state(n)); await page.close();
  }
  {
    const page = await writingIn('Leave'); await lose(page, 'never'); await page.keyboard.type(' Mine.');
    await waitForCondition(() => (is('Leave') || '').includes('Mine.'), 'not written'); put('Leave', OTHER);
    await page.reload(); await nap(4000);
    out.push('LEAVE ' + state('Leave'));
  }
  await runner.check('probe', async () => { throw new Error(out.join(' || ')); });
} finally { await browser?.close(); await srv?.stop(false); }
process.exit(runner.finish() ? 1 : 0);
