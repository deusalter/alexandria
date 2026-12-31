import { getStateWithMeta } from '../writes.mjs';
import { readFile } from 'node:fs/promises';
import { atomicWriteFile, safeResolve } from '../fs-atomic.mjs';

const cacheFile = dir => safeResolve(dir, '.alexandria', 'book-pages.json');
const count = n => Number.isSafeInteger(n) && n > 0 && n <= 10000000;
const validBreak = pair => Array.isArray(pair) && pair.length === 2 &&
  Number.isSafeInteger(pair[0]) && pair[0] >= 0 && pair[0] <= 1000000 &&
  Number.isSafeInteger(pair[1]) && pair[1] >= 0 && pair[1] <= 10000000;
function validBreaks(breaks) {
  if (breaks === undefined) return true;
  if (!breaks || typeof breaks !== 'object' || Array.isArray(breaks)) return false;
  const entries = Object.entries(breaks);
  if (entries.length > 64) return false;
  let total = 0;
  for (const [k, v] of entries) {
    if (typeof k !== 'string' || k.length > 256 || !Array.isArray(v) || v.length > 2000) return false;
    total += v.length;
    if (total > 12000) return false;
    if (!v.every(validBreak)) return false;
  }
  return true;
}
function valid(row) {
  return typeof row?.id === 'string' && row.id.length <= 256 &&
    typeof row.key === 'string' && row.key.length <= 512 &&
    typeof row.layout === 'string' && row.layout.length <= 512 &&
    Array.isArray(row.pages) && row.pages.length > 0 && row.pages.length <= 50000 && row.pages.every(count) &&
    Array.isArray(row.exact) && row.exact.length === row.pages.length && row.exact.every(n => n === null || count(n)) &&
    validBreaks(row.breaks);
}
async function pageCounts(dir) {
  try {
    const rows = JSON.parse(await readFile(cacheFile(dir), 'utf8'));
    return Array.isArray(rows) ? rows.filter(valid).slice(0, 256) : [];
  } catch { return []; }
}
let pending = Promise.resolve();

// What the page needs before its first paint: the state as you left it, and your theme put on, so that
// a night theme does not open with a flash of day. With no light chosen for it, a theme's own first one shows.
const script = (state, meta) => `{
  const state = window.ALEXANDRIA_STATE = ${JSON.stringify(state)}, meta = window.ALEXANDRIA_STATE_META = ${JSON.stringify(meta)}, page = document.documentElement.dataset;
  if (!/[?&]fresh(?:=|&|$)/.test(location.search)) {
    try {
      const raw = localStorage.getItem('alexandria:state-pending:' + meta.archive);
      const pending = raw ? JSON.parse(raw) : null;
      if (pending && typeof pending === 'object' && !Array.isArray(pending)) {
        for (const [k, e] of Object.entries(pending)) {
          if (k === '__proto__' || k === 'constructor' || k === 'prototype' || k === '_rev') continue;
          if (e && typeof e.s === 'number' && e.s > ((meta.keys && meta.keys[k]) || 0)) {
            if ('v' in e) state[k] = e.v; else delete state[k];
          }
        }
      }
    } catch {}
  }
  if (typeof state.theme === 'string') page.theme = state.theme; // else the first one, which the page names itself
  const light = state['light.computer'] === true ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day') : state.light ?? state['light.' + page.theme]; // one for all themes; an older archive kept one for each
  if (typeof light === 'string') page.light = light; else delete page.light;
  // Only the worn theme's sheet is fetched now, before anything is painted; the others when wanted (ui/js/loader.js).
  const worn = 'themes/' + (new URLSearchParams(location.search).get('theme') || page.theme) + '/theme.css';
  for (const link of document.querySelectorAll('link[data-lazy]')) if (link.dataset.lazy === worn) link.href = worn;
  // Its faces are asked for with it, and not only when the first word is drawn: else the first page is seen in others for a moment.
  const sheet = [...document.querySelectorAll('link[data-lazy]')].find((l) => l.dataset.lazy === worn);
  sheet?.addEventListener('load', () => {
    const s = getComputedStyle(document.documentElement), of = (name) => s.getPropertyValue(name).trim();
    const label = of('--f-label'), display = of('--f-display'), text = of('--f-text'), you = of('--f-you');
    const titleStyle = (of('--title-style') || 'normal') + ' ' + (of('--title-weight') || 400);
    for (const [style, face] of [['400', label], ['italic', label], [titleStyle, display], ['400', text], ['400', you]]) {
      if (face) document.fonts.load(style + ' 16px ' + face, 'Aa').catch(() => {});
    }
  }, { once: true });
}
`;

export const routes = [
  {
    method: 'PUT',
    path: '/api/book-pages',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const row = await readJsonBody(req);
      if (!valid(row)) return sendJson(res, 400, { error: 'Invalid page counts.' });
      const { id, key, layout, pages, exact, breaks } = row;
      const keptBreaks = breaks && Object.keys(breaks).length ? breaks : undefined;
      const isComplete = r => Array.isArray(r.exact) && r.exact.length > 0 && r.exact.every(n => n !== null);
      const save = pending.then(async () => {
        const rows = await pageCounts(archiveDir);
        const incoming = { id, key, layout, pages, exact, ...(keptBreaks ? { breaks: keptBreaks } : {}) };
        const sameAll = [incoming, ...rows.filter(old => old.id === id && old.key !== key)];
        const sameComplete = sameAll.filter(isComplete).slice(0, 6);
        const samePartial = sameAll.filter(r => !isComplete(r)).slice(0, Math.max(1, 6 - sameComplete.length));
        const sameKept = isComplete(incoming)
          ? [...sameComplete, ...samePartial]
          : [incoming, ...sameComplete, ...samePartial.filter(r => r !== incoming)].slice(0, Math.max(6, 1 + sameComplete.length));
        const next = [];
        let entries = 0;
        const push = (r) => {
          if (next.length >= 256 || entries + r.pages.length > 100000) return false;
          next.push(r);
          entries += r.pages.length;
          return true;
        };
        for (const r of sameKept) push(r);
        for (const old of rows) {
          if (old.id === id) continue;
          if (!push(old)) break;
        }
        await atomicWriteFile(cacheFile(archiveDir), JSON.stringify(next));
      });
      pending = save.catch(() => {});
      await save;
      sendJson(res, 200, { ok: true });
    },
  },
  {
    method: 'GET',
    path: '/api/start.js',
    async handler(_req, res, { archiveDir }) {
      const [{ state, meta }, counts] = await Promise.all([getStateWithMeta(archiveDir), pageCounts(archiveDir)]);
      const body = Buffer.from(script(state, meta) + 'window.ALEXANDRIA_PAGE_COUNTS = ' + JSON.stringify(counts) + ';\n', 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
      });
      res.end(body);
    },
  },
];
