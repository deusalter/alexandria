// What goes on in a window of the app while nobody touches it. Used by ui-still.mjs.
// A page is quiet when for a moment (REST) no timer of its own ran, no picture was asked for, nothing was sent and nothing moves.
// A picture asked for and not drawn yet is waited for: on a busy machine it can come late.
// Counts, not times: a busy machine takes longer to become quiet, and is judged by the same rule.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateSyntheticArchive } from '../../scripts/seed-generator.mjs';
import { authenticateContext, patient } from '../ui-harness.mjs';

const REST = 1300; // longer than a second, so that what looks again every second is caught

/** Twelve books, two manuscripts, some days and notes. */
export async function makeArchive() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-still-'));
  await generateSyntheticArchive({ archiveDir: dir, books: 12, chapters: 4, notes: 30, manuscripts: 2, memories: 6, seed: 11, force: true });
  const notes = path.join(dir, 'memory', 'notes', 'Harbours');
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(notes, 'Soundings.md'), '# Soundings\n\nThe lead line, and [[Tides]].\n\n> [!note] Slack water\n> An hour, no more.\n\n- [ ] Measure twice\n- [x] Once\n\n| Mark | Fathoms |\n| --- | --- |\n| Red | 7 |\n');
  fs.writeFileSync(path.join(notes, 'Tides.md'), '# Tides\n\nTwice a day, and $h = a \\cos(\\omega t)$.\n\n![[Soundings]]\n');
  return dir;
}

/** Runs in every frame before its own scripts. named: where each timer was set is kept, which takes memory of its own. */
function watchFrame(named) {
  const P = (window.__still = { last: performance.now(), log: [], armed: new Map() });
  window.__later = window.setTimeout.bind(window); // for the check itself: not counted
  const Stream = window.EventSource;
  if (Stream) window.EventSource = class extends Stream { constructor(...a) { super(...a); this.addEventListener('change', () => { window.__told = (window.__told || 0) + 1; }); } };
  // The script of a worker that is ended before it came is never said to have come, nor to have failed: only what is still at work is waited for.
  P.workers = [];
  const Hand = window.Worker;
  // A wash has one reply per job. Even if its canvas is gone, the painter
  // still owes that reply and the ten-second deadline is still armed.
  P.painting = new Set();
  if (Hand) window.Worker = class extends Hand {
    #at;
    constructor(url, ...a) {
      super(url, ...a);
      this.#at = new URL(url, location.href).pathname;
      P.workers.push(this.#at);
      if (this.#at.endsWith('/wash-worker.js')) this.addEventListener('message', () => {
        P.painting.delete(this);
        ran('picture', this.#at);
      });
    }
    postMessage(...a) {
      super.postMessage(...a);
      if (this.#at?.endsWith('/wash-worker.js')) P.painting.add(this);
    }
    terminate() {
      P.painting.delete(this);
      const i = P.workers.indexOf(this.#at);
      if (i >= 0) P.workers.splice(i, 1);
      this.#at = null;
      super.terminate();
    }
  };
  const where = () => {
    if (!named) return '';
    const line = new Error().stack.split('\n').slice(3).find((l) => /\/(ui|node_modules)\//.test(l));
    return line ? line.replace(/^.*?\/(ui|node_modules)\//, '').replace(/\?[^:]*/, '').replace(/\)$/, '') : '';
  };
  const ran = (what, at) => { P.last = performance.now(); P.log.push(`${what} ${at}`); if (P.log.length > 400) P.log.shift(); };
  for (const [set, clear] of [['setTimeout', 'clearTimeout'], ['setInterval', 'clearInterval'], ['requestAnimationFrame', 'cancelAnimationFrame']]) {
    const real = window[set].bind(window), stop = window[clear].bind(window), key = (id) => (set[0] === 'r' ? 'r' : 't') + id;
    window[set] = (fn, ms, ...rest) => {
      if (typeof fn !== 'function') return real(fn, ms, ...rest);
      const at = where();
      const id = real((...args) => { if (set !== 'setInterval') P.armed.delete(key(id)); ran(set, at); return fn(...args); }, ms, ...rest);
      P.armed.set(key(id), { what: set, ms: Number(ms) || 0, at, since: performance.now() });
      return id;
    };
    window[clear] = (id) => { P.armed.delete(key(id)); stop(id); };
  }
}

/** Runs in the page: what goes on in it and in every frame in it. */
function look() {
  const all = { rested: Infinity, moving: [], armed: [], log: [], workers: [] };
  const into = (w) => {
    try {
      const P = w.__still;
      if (P) { all.workers.push(...P.workers); all.rested = Math.min(all.rested, w.performance.now() - P.last); all.armed.push(...[...P.armed.values()].map((t) => ({ ...t, age: Math.round(w.performance.now() - t.since) }))); all.log.push(...P.log.slice(-40)); }
      for (const a of w.document.getAnimations()) {
        if (a.playState !== 'running' || (a.timeline && !(a.timeline instanceof w.DocumentTimeline))) continue; // what a hand moves by scrolling stands still by itself
        const el = a.effect?.target;
        all.moving.push(`${a.animationName || a.transitionProperty || 'animation'} on ${el?.id ? '#' + el.id : el?.getAttribute?.('class') ? '.' + el.getAttribute('class').trim().split(/\s+/)[0] : el?.localName}`);
      }
      if (P?.painting.size) all.moving.push('painting a wash');
      // A worker painting the shelf has no timer on the page. Search pauses it.
      if (w.document.querySelector('#main:not([inert]) .m-shelf [data-dry]')) all.moving.push('colour on the shelf');
      for (const f of w.document.querySelectorAll('iframe')) into(f.contentWindow);
    } catch {}
  };
  into(window);
  return all;
}

const tally = (list) => Object.entries(list.reduce((n, x) => ({ ...n, [x]: (n[x] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).map(([x, n]) => (n > 1 ? `${x} (${n} times)` : x));

/** A window on the app that is watched. */
export async function openWatched(browser, srv, { address = '#library', viewport = { width: 1280, height: 800 }, theme = 'mordant', named = true } = {}) {
  const context = await browser.newContext({ viewport });
  await authenticateContext(context, srv);
  await context.addInitScript(watchFrame, named);
  const page = await context.newPage(), sent = [], errors = [];
  let asked = performance.now(), cdp = null;
  const open = new Set(); // sent and not answered; the stream of changes is never answered to the end
  const done = (r) => { asked = performance.now(); open.delete(r); };
  page.on('request', (r) => {
    const at = new URL(r.url()).pathname;
    asked = performance.now(); sent.push(`${r.method()} ${at}`);
    if (r.resourceType() !== 'eventsource' && at !== '/api/events') open.add(r);
  });
  page.on('response', (r) => done(r.request())); // an answer nobody reads is never finished
  page.on('requestfinished', done); page.on('requestfailed', done);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day${address}`, { waitUntil: 'load' });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Waits until nothing goes on, or says what does. Gives back what is still to come: timers that have not run. */
  async function quiet(what, { within = 12000, rest = REST, moving = false } = {}) {
    const until = performance.now() + patient(within);
    for (;;) {
      const now = await page.evaluate(look);
      for (const r of open) { const at = new URL(r.url()).pathname; if (/worker\.js$/.test(at) && !now.workers.includes(at)) open.delete(r); }
      const since = performance.now() - asked, due = now.armed.filter((t) => t.what === 'requestAnimationFrame');
      if (now.rested > rest && since > rest && !open.size && (moving || (!now.moving.length && !due.length))) return now;
      if (performance.now() > until) {
        const why = [now.moving.length && `moves: ${tally(now.moving).join(', ')}`, now.rested <= rest && `runs: ${tally(now.log.slice(-30)).slice(0, 5).join(', ')}`, since <= rest && `asks: ${tally(sent.slice(-10)).join(', ')}`, due.length && `waits for a picture: ${due.map((t) => `${t.at}, for ${t.age} ms`).join(', ')}`, open.size && `waits for: ${[...open].map((r) => new URL(r.url()).pathname).join(', ')}`];
        throw new Error(`${what} is never still. ${why.filter(Boolean).join('. ')}`);
      }
      await wait(Math.min(150, rest / 2));
    }
  }
  /** Whether so many ms pass in which no picture of the window is drawn. A blinking cursor is one of the things only this
      sees: it draws two in a second. The first pictures come because they are asked for, on a busy machine late. */
  const undrawn = (ms, within = patient(12000)) => recorded((r) => performance.now() - r.last >= ms, within);
  /** Whether so many pictures are drawn in this time. The first is the recording's own and can come late on a busy machine. */
  const drawn = (pictures, within) => recorded((r) => r.pictures >= pictures, within);
  async function recorded(enough, within) {
    cdp ||= await context.newCDPSession(page);
    const r = { pictures: 0, last: performance.now() }, until = r.last + within;
    const shown = ({ sessionId }) => { r.pictures++; r.last = performance.now(); cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {}); };
    cdp.on('Page.screencastFrame', shown);
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 200, maxHeight: 200 });
    while (!enough(r) && performance.now() < until) await wait(50);
    const yes = enough(r);
    await cdp.send('Page.stopScreencast'); cdp.off('Page.screencastFrame', shown);
    return yes;
  }
  /** What the window holds when what nobody needs any more is gone. */
  async function held() {
    cdp ||= await context.newCDPSession(page);
    for (let i = 0; i < 2; i++) await cdp.send('HeapProfiler.collectGarbage');
    const { nodes, documents, jsEventListeners: listeners } = await cdp.send('Memory.getDOMCounters');
    const { usedSize } = await cdp.send('Runtime.getHeapUsage');
    return { nodes, listeners, documents, kB: Math.round(usedSize / 1024) };
  }
  return {
    page, context, sent, errors, quiet, undrawn, drawn, held,
    look: () => page.evaluate(look),
    go: (hash) => { asked = performance.now(); return page.evaluate((h) => { location.hash = h; }, hash); },
  };
}

const SOON = 5000; // what comes within five seconds is waited for
const ONCE = /^setTimeout (6000 js\/main\.js|\d{1,5} js\/router\.js)/; // asks once, soon after the start, what the check of your files found; after ten seconds a page the app opened by itself is one you are on
const CLOCK = /^setInterval 5000 reader\/pace\.js/; // says every five seconds that you are still reading, and draws nothing
const name1 = (t) => `${t.what} ${t.ms} ${t.at}`;

/** Goes there and leaves it alone. What is still to come may come once: it is waited for, and must not be set again. */
export async function still(app, name, hash) {
  await app.go(hash);
  const armed = async () => (await app.quiet(name)).armed.filter((t) => !CLOCK.test(name1(t)));
  let left = await armed();
  const long = left.filter((t) => (t.what !== 'setTimeout' || t.ms > SOON) && !ONCE.test(name1(t))).map(name1);
  assert.deepEqual(long, [], `${name} goes on: ${long.join('; ')}`);
  // What comes once is waited for. On a slow machine a picture can still be painted meanwhile, and leaves one of its own: only what comes again and again goes on.
  for (let i = 0; i < 4 && left.some((t) => t.ms <= SOON); i++) {
    await new Promise((r) => setTimeout(r, Math.max(...left.filter((t) => t.ms <= SOON).map((t) => t.ms))));
    left = (await armed()).filter((t) => !ONCE.test(name1(t)));
  }
  if (left.some((t) => t.ms <= SOON || t.what !== 'setTimeout')) assert.deepEqual(left.map(name1), [], `${name} goes on: ${left.map(name1).join('; ')}`);
  assert.ok(await app.undrawn(1100), `${name} is drawn again and again`);
}
