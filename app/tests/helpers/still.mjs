// What goes on in the app while nobody touches it. Used by ui-still*.mjs.
// A page is quiet when for a second no timer of its own ran, no picture was asked for, nothing was sent and nothing moves.
// Counts, not times: a busy machine takes longer to become quiet, and is judged by the same rule.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { generateSyntheticArchive } from '../../scripts/seed-generator.mjs';
import { REPO_ROOT, SERVER_ENTRY, authenticateContext, patient } from '../ui-harness.mjs';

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

/** The real server in a process of its own, watched from inside (still-server.mjs). No agent program is within reach. */
export async function startWatchedServer(archiveDir) {
  const probe = pathToFileURL(path.join(REPO_ROOT, 'app', 'tests', 'helpers', 'still-server.mjs')).href;
  const proc = fork(SERVER_ENTRY, ['--archive', archiveDir, '--port', '0'], {
    cwd: REPO_ROOT, execArgv: ['--expose-gc', '--import', probe], stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, PATH: path.dirname(process.execPath), Path: path.dirname(process.execPath) },
  });
  let said = '', wrong = '';
  proc.stderr.on('data', (d) => { wrong += d; });
  const { port, token } = await new Promise((resolve, reject) => {
    const late = setTimeout(() => { proc.kill(); reject(new Error(`the server did not start: ${wrong}`)); }, patient(20000));
    proc.once('exit', (code) => { clearTimeout(late); reject(new Error(`the server stopped (${code}): ${wrong}`)); });
    proc.stdout.on('data', (d) => {
      const m = (said += d).match(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/);
      if (m) { clearTimeout(late); resolve({ port: m[1], token: m[2] }); }
    });
  });
  return {
    baseUrl: `http://127.0.0.1:${port}`, token, headers: { 'X-Alexandria-Token': token }, archiveDir,
    /** What it has started and not finished, and what ran since it was last asked. */
    goesOn: () => new Promise((resolve) => { proc.once('message', resolve); proc.send('what goes on'); }),
    async stop() {
      if (proc.exitCode !== null) return;
      const gone = new Promise((r) => proc.once('exit', r));
      proc.kill();
      await gone;
    },
  };
}

/** Runs in every frame before its own scripts. */
function watchFrame() {
  const P = (window.__still = { last: performance.now(), log: [], armed: new Map() });
  const where = () => {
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
      P.armed.set(key(id), { what: set, ms: Number(ms) || 0, at });
      return id;
    };
    window[clear] = (id) => { P.armed.delete(key(id)); stop(id); };
  }
}

/** Runs in the page: what goes on in it and in every frame in it. */
function look() {
  const all = { rested: Infinity, moving: [], armed: [], log: [] };
  const into = (w) => {
    try {
      const P = w.__still;
      if (P) { all.rested = Math.min(all.rested, w.performance.now() - P.last); all.armed.push(...P.armed.values()); all.log.push(...P.log.slice(-40)); }
      for (const a of w.document.getAnimations()) {
        if (a.playState !== 'running') continue;
        const el = a.effect?.target;
        all.moving.push(`${a.animationName || a.transitionProperty || 'animation'} on ${el?.id ? '#' + el.id : el?.getAttribute?.('class') ? '.' + el.getAttribute('class').trim().split(/\s+/)[0] : el?.localName}`);
      }
      for (const f of w.document.querySelectorAll('iframe')) into(f.contentWindow);
    } catch {}
  };
  into(window);
  return all;
}

const tally = (list) => Object.entries(list.reduce((n, x) => ({ ...n, [x]: (n[x] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).map(([x, n]) => (n > 1 ? `${x} (${n} times)` : x));

/** A window on the app that is watched. */
export async function openWatched(browser, srv, { address = '#library', viewport = { width: 1280, height: 800 }, theme = 'mordant' } = {}) {
  const context = await browser.newContext({ viewport });
  await authenticateContext(context, srv);
  await context.addInitScript(watchFrame);
  const page = await context.newPage(), sent = [], errors = [];
  let asked = performance.now();
  page.on('request', (r) => { asked = performance.now(); sent.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day${address}`, { waitUntil: 'load' });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Waits until nothing goes on, or says what does. Gives back what is still to come: timers that have not run. */
  async function quiet(what, { within = 12000 } = {}) {
    const until = performance.now() + patient(within);
    for (;;) {
      const now = await page.evaluate(look), since = performance.now() - asked;
      if (now.rested > 1000 && since > 1000 && !now.moving.length) return now;
      if (performance.now() > until) {
        const why = [now.moving.length && `moves: ${tally(now.moving).join(', ')}`, now.rested <= 1000 && `runs: ${tally(now.log.slice(-30)).slice(0, 5).join(', ')}`, since <= 1000 && `asks: ${tally(sent.slice(-10)).join(', ')}`];
        throw new Error(`${what} is never still. ${why.filter(Boolean).join('. ')}`);
      }
      await wait(150);
    }
  }
  return {
    page, context, sent, errors, quiet,
    look: () => page.evaluate(look),
    go: (hash) => page.evaluate((h) => { location.hash = h; }, hash),
  };
}
