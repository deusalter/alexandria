#!/usr/bin/env node
// Takes the pictures look-on-github.mjs asks for, on the machine it runs on: from app/, with the same words, and out=FOLDER.
//
// do=FILE names a module of the branch that brings the page into a state before its picture is taken:
//   export async function prepare(dir) {}                 // if you want: puts files into the archive before the app opens
//   export default async ({ page, shot, theme, light, place, size, base, headers }) => {
//     await page.getByText('Contents').click();           // page is Playwright's
//     await shot('contents');                             // a picture on the way; one is taken at the end in any case
//   };
// Each picture then has an app and an archive of its own, so that what one types does not stand in the next.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as filled from './look-full.mjs';
import { planOf, taken } from './look-on-github.mjs';

const app = process.cwd(), plan = planOf(process.argv.slice(2), app), out = path.resolve(plan.out || 'pictures'), GITHUB = !!process.env.GITHUB_ACTIONS;
if (taken(out)) { console.log(`out=${plan.out} is a file, not a folder.`); process.exit(2); }
const { chromium } = createRequire(path.join(app, 'package.json'))('playwright-core'), { startRealServer, authenticateContext } = await import(pathToFileURL(path.join(app, 'tests/ui-harness.mjs')));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-looks-')), began = Date.now(), said = [];
let script = null, browser = null;
const say = (line) => { said.push(line); console.log(line); };
fs.mkdirSync(out, { recursive: true });

// ---------- archives ----------
const archives = new Map();
const archive = (kind) => { if (!archives.has(kind)) archives.set(kind, made(kind)); return archives.get(kind); };
async function made(kind) {
  const dir = path.join(temp, kind), seed = (...args) => { const r = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir, ...args], { cwd: app, encoding: 'utf8' }); if (r.status) throw new Error(`no archive: ${r.stdout}${r.stderr}`); };
  fs.mkdirSync(dir);
  if (/^\d/.test(kind)) seed('--books', String(parseInt(kind, 10))); else if (kind !== 'empty') seed();
  if (kind === 'full') {
    await filled.files(dir, app);
    const srv = await startRealServer({ archiveDir: dir, keepArchive: true });
    for (const line of await filled.sent(dir, { base: srv.baseUrl, headers: srv.headers })) say(`     the full archive lacks ${line}`);
    await srv.stop(false);
  }
  return dir;
}
const servers = new Map();
/** The app over one of the archives; with a script, over a copy nobody else has. */
async function serve(kind) {
  if (!script) { if (!servers.has(kind)) servers.set(kind, archive(kind).then((archiveDir) => startRealServer({ archiveDir, keepArchive: true }))); return { srv: await servers.get(kind), done() {} }; }
  const dir = fs.mkdtempSync(path.join(temp, 'own-')); fs.cpSync(await archive(kind), dir, { recursive: true });
  const gone = () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  try { await script.prepare?.(dir); const srv = await startRealServer({ archiveDir: dir, keepArchive: true }); return { srv, async done() { await srv.stop(false); gone(); } }; } catch (err) { gone(); throw err; }
}

// ---------- one picture ----------
/** In the page: true once letters, pictures and movements are there and nothing has changed for a moment. */
const settle = () => new Promise((done) => {
  let changed = performance.now(); const from = changed, watch = new MutationObserver(() => { changed = performance.now(); });
  watch.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const look = () => {
    const now = performance.now(), moves = document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime < 1e7);
    const there = document.getElementById('main')?.childElementCount && document.fonts.status === 'loaded' && [...document.images].every((i) => i.complete || i.loading === 'lazy') && !document.querySelector('[data-dry]') && !moves;
    if (there && now - changed > 350) { watch.disconnect(); done(true); } else if (now - from > 9000) { watch.disconnect(); done(false); } else setTimeout(look, 60);
  };
  look();
});
const graphHere = () => {
  const host = document.getElementById('graph-host'), win = host?.classList.contains('on') && [...host.querySelectorAll('iframe')].find((f) => !f.hidden)?.contentWindow;
  if (!win) return document.querySelector('.graph-stage') ? null : { none: true };
  const no = [...win.document.querySelectorAll('#fail, #nogl')].find((e) => e.getClientRects().length); if (no) return { no: no.innerText.replace(/\s+/g, ' ').trim() || 'it says no' };
  return host.dataset.state === 'ready' && win.graph && (!win.graph.resting || win.graph.resting()) ? { drawn: true } : null;
};
/** Letters the app's own faces do not have. Another computer has other faces for them, so they are named, not shown as if they were right. */
async function strangers(page) {
  const cdp = await page.context().newCDPSession(page), found = new Map(), texts = [];
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const walk = (n) => { const words = (n.children || []).filter((c) => c.nodeType === 3).map((c) => c.nodeValue).join('').trim(); if (words && !/^(SCRIPT|STYLE|TITLE)$/.test(n.nodeName)) texts.push([n.nodeId, words]); (n.children || []).forEach(walk); };
  walk((await cdp.send('DOM.getDocument', { depth: -1 })).root);
  await Promise.all(texts.slice(0, 1500).map(async ([nodeId, words]) => { for (const f of (await cdp.send('CSS.getPlatformFontsForNode', { nodeId }).catch(() => ({ fonts: [] }))).fonts) if (!f.isCustomFont) found.set(f.familyName, found.get(f.familyName) || words.slice(0, 24)); }));
  await cdp.detach();
  return [...found].map(([face, words]) => `“${words}” partly in ${face}`);
}
async function take(shot) {
  const t = Date.now(), notes = [], [width, height] = shot.size.split('x').map(Number), graph = shot.place.startsWith('graph'), states = new Set(); let context = null, done = null;
  try {
    const own = await serve(shot.archive), { srv } = own; done = own.done;
    context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    await authenticateContext(context, srv);
    const page = await context.newPage(); page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => notes.push(`error on the page: ${e.message.slice(0, 160)}`));
    const which = graph && shot.place.split('/')[1];
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=${shot.theme}&light=${shot.light}#${which ? 'settings' : shot.place}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('main')?.childElementCount);
    if (which) await page.evaluate(async (g) => { (await import('/ui/js/store.js')).store.set('graph.' + document.documentElement.dataset.theme, g); (await import('/ui/js/router.js')).go('#graph', { replace: true }); }, which);
    if (await page.evaluate(() => document.documentElement.dataset.light) !== shot.light) notes.push(`${shot.theme} has no ${shot.light}`);
    const ready = async () => {
      if (await page.evaluate(() => !!window.graphTimes && !window.graphTimes.drawn)) return;
      if (graph) for (let still = 0; still < 3; still++) { if (still) await page.waitForTimeout(250); const g = await page.waitForFunction(graphHere, null, { timeout: 75000, polling: 150 }).then((x) => x.jsonValue(), () => ({ no: 'it was not ready after 75 seconds' })); if (g.no) { shot.not = `This graph cannot be drawn without a graphics card: ${g.no}`; throw new Error(shot.not); } }
      if (!await page.evaluate(settle)) notes.push('still changing when it was taken');
    };
    const picture = (file) => page.screenshot({ path: path.join(out, file), timeout: 60000 });
    await ready();
    if (script) await script.default?.({ page, theme: shot.theme, light: shot.light, place: shot.place, size: shot.size, base: srv.baseUrl, headers: srv.headers, dir: srv.archiveDir,
      async shot(name) { await ready(); const word = String(name).replace(/[^\w-]+/g, '-'); let state = word; for (let n = 2; states.has(state.toLowerCase()); n++) state = `${word}-${n}`; states.add(state.toLowerCase()); const file = shot.file.replace(/\.png$/, `.${state}.png`); await picture(file); (shot.more ||= []).push({ ...shot, more: null, file, state: name }); } });
    await ready();
    await picture(shot.file); shot.taken = true;
    if (graph && await blank(shot.file)) { shot.taken = false; shot.not = 'This graph came out empty without a graphics card.'; fs.rmSync(path.join(out, shot.file)); notes.push(shot.not); }
    notes.push(...await strangers(page));
  } catch (err) { shot.not ||= String(err?.message || err).split('\n')[0].slice(0, 300); notes.push(shot.not); } finally { await context?.close().catch(() => {}); try { await done?.(); } catch (err) { notes.push(`its app did not close: ${err.message}`); } }
  say(`${shot.taken ? 'ok  ' : 'FAIL'} ${shot.file.slice(0, -4)}  ${((Date.now() - t) / 1000).toFixed(1)} s${[...new Set(notes)].map((n) => `\n       ${n}`).join('')}`);
}
/** Whether the middle of a picture is one flat colour. */
async function blank(file) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async (src) => {
      const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas').getContext('2d'); c.canvas.width = 96; c.canvas.height = 60;
      c.drawImage(i, i.width * .15, i.height * .2, i.width * .7, i.height * .6, 0, 0, 96, 60); const d = c.getImageData(0, 0, 96, 60).data; let sum = 0, sq = 0; const n = d.length / 4;
      for (let k = 0; k < d.length; k += 4) { const l = d[k] * .3 + d[k + 1] * .59 + d[k + 2] * .11; sum += l; sq += l * l; }
      return sq / n - (sum / n) ** 2 < 1;
    }, `data:image/png;base64,${fs.readFileSync(path.join(out, file)).toString('base64')}`);
  } finally { await page.close(); }
}

// ---------- the sheet ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
async function sheet({ name, shots }) {
  const cells = shots.flatMap((s) => [...(s.more || []), s]); if (cells.length < 2) return;
  const face = pathToFileURL(path.join(app, 'ui/fonts/ibm-plex-sans/ibm-plex-sans-latin-standard-normal.woff2')), html = path.join(temp, name + '.html'), one = (key) => new Set(cells.map((s) => s[key])).size === 1;
  const label = (s) => [one('theme') ? '' : s.theme, one('place') ? '' : s.place, one('light') ? '' : s.light, s.state].filter(Boolean).join(' · ') || s.place;
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>@font-face{font-family:P;src:url("${face}")}*{margin:0;box-sizing:border-box}body{background:#6f7072;color:#fff;font:600 19px/28px P;padding:12px;width:1944px}
    h1{font:600 21px/34px P;padding-bottom:6px}main{display:grid;grid-template-columns:repeat(${Math.min(plan.columns, cells.length)},minmax(0,1fr));gap:12px}img,.no{width:100%;display:block}.no{aspect-ratio:${cells[0].size.replace('x', '/')};display:grid;place-items:center;padding:12%;background:#333;text-align:center}</style>
    <h1>${esc([one('theme') && cells[0].theme, one('place') && cells[0].place, one('light') && cells[0].light, cells[0].size, cells[0].archive].filter(Boolean).join(' · '))}</h1>
    <main>${cells.map((s) => `<div>${esc(label(s))}${s.not ? `<div class="no">${esc(s.not)}</div>` : `<img src="${pathToFileURL(path.join(out, s.file))}">`}</div>`).join('')}</main>`);
  const page = await browser.newPage({ viewport: { width: 1944, height: 900 } });
  await page.goto(pathToFileURL(html).href); await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode().catch(() => {}))]));
  await page.screenshot({ path: path.join(out, name), fullPage: true }); await page.close();
}

try {
  if (plan.script) script = await import(pathToFileURL(path.join(app, plan.script)));
  browser = await chromium.launch({
    channel: GITHUB ? undefined : 'msedge', ignoreDefaultArgs: ['--hide-scrollbars'],
    args: [...(process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--ignore-gpu-blocklist', '--font-render-hinting=none', '--disable-lcd-text'],
  });
  const all = plan.sheets.flatMap((s) => s.shots), quick = all.filter((s) => !s.place.startsWith('graph')), graphs = all.filter((s) => s.place.startsWith('graph'));
  const work = async (list, jobs) => { const rest = [...list]; await Promise.all(Array.from({ length: jobs }, async () => { while (rest.length) await take(rest.shift()); })); };
  for (const kind of new Set(all.map((s) => s.archive))) await archive(kind);
  await work(quick, Number(process.env.ALEX_LOOK_JOBS) || (GITHUB ? os.cpus().length : 1));
  await work(graphs, GITHUB ? 2 : 1); // without a graphics card one of them takes all the cores it is given
  for (const s of plan.sheets) await sheet(s);
  const failed = all.filter((s) => !s.taken).length;
  say(`${all.length - failed} of ${all.length} pictures in ${Math.round((Date.now() - began) / 1000)} s`);
  process.exitCode = failed ? 1 : 0;
} catch (err) {
  say(`FAIL ${String(err?.message || err).split('\n')[0].slice(0, 300)}`); process.exitCode = 1;
} finally {
  fs.writeFileSync(path.join(out, 'said.txt'), said.join('\n') + '\n');
  await Promise.allSettled([browser?.close(), ...[...servers.values()].map(async (s) => (await s).stop(false))]);
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
