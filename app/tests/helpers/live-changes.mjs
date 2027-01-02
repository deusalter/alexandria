// What the suites of ui-live-changes share: a book on a shelf, a page that hears what is written elsewhere, and the ways to
// write something there. t.srv is the server, t.read how often the page has read the archive since it was opened.
import fs from 'node:fs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from '../ui-harness.mjs';
import { ownTime, pass } from './time.mjs';

export const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
export const book = title => createSampleEpub({ title, chapters: [{ title: 'Benchmarks', body: Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}: the lead found twelve fathoms of cold water over clean shingle.`) }] });

export async function liveChanges(checks) {
  const { check, finish } = createRunner(), errors = [], t = { read: 0, srv: null };
  let browser = null;
  try {
    t.srv = await startRealServer();
    const { texts: [one] } = await importEpubApi(t.srv.baseUrl, book('The Northern Soundings'), 'soundings.epub');
    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }); await ownTime(context);
    const page = await context.newPage();
    await authenticateContext(page.context(), t.srv);
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/corpus.js') t.read++; });
    const send = async (method, url, body) => (await fetch(t.srv.baseUrl + url, { method, headers: { ...t.srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
    const listening = () => page.waitForFunction(() => window.__heard, null, { timeout: 10000 });
    await page.addInitScript(() => {
      const Plain = window.EventSource;
      window.__streams = [];
      window.EventSource = class extends Plain {
        constructor(...a) {
          super(...a);
          window.__streams.push(this);
          this.addEventListener('ready', () => { window.__heard = (window.__heard || 0) + 1; });
          this.addEventListener('change', e => { window.__told = (window.__told || 0) + 1; (window.__news ||= []).push(...JSON.parse(e.data).changes.map(c => [c.kind, c.action, c.id].join(' '))); });
        }
      };
    });
    const start = async hash => { await page.goto('about:blank'); await page.goto(t.srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint' + hash); await listening(); t.read = 0; };
    const onPage = text => page.waitForFunction(t => document.getElementById('main').innerText.toLowerCase().includes(t.toLowerCase()), text, { timeout: 10000 });
    /** Does something in another window, waits until this one was told, and longer than it waits before it tries again. */
    const elsewhere = async doing => {
      const before = await page.evaluate(() => window.__told || 0), done = await doing();
      await page.waitForFunction(n => (window.__told || 0) > n, before, { timeout: 10000 });
      await pass(page, 1500, { held: true });
      return done;
    };
    const known = id => page.waitForFunction(i => !!window.ALEXANDRIA.get(i), id, { timeout: 10000 });
    const marks = n => page.waitForFunction(k => new Set([...document.querySelectorAll('mark.hl[data-a]')].map(m => m.dataset.a)).size === k, n, { timeout: 10000 });
    const mark = (n, quote = 'twelve fathoms') => send('POST', '/api/annotations', { textId: one, block: n, start: `Paragraph ${n}: the lead found `.length, end: `Paragraph ${n}: the lead found ${quote}`.length, quote, kind: 'mark' });

    await checks(Object.assign(t, { check, page, one, send, listening, start, onPage, elsewhere, known, marks, mark }));
    await check('no script failed', () => equal(errors.join(' | '), '', 'Errors'));
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (t.srv) { await t.srv.stop(); if (t.srv.ours) fs.rmSync(t.srv.ours, { recursive: true, force: true }); }
  }
  if (finish()) process.exitCode = 1;
}
