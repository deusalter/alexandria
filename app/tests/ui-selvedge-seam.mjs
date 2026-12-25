#!/usr/bin/env node
// Selvedge: in the list of discoveries the two books are sewn together, each in its dye in the Library; the knot says what
// you answered, and how tautly it hangs how sure the agent was.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const app = path.join(import.meta.dirname, '..'), runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-selvedge-')), errors = [];
const all = JSON.parse(fs.readFileSync(path.join(app, 'tests/fixtures/discoveries-starter.json'), 'utf8')), put = (d) => { fs.mkdirSync(path.join(dir, 'discoveries'), { recursive: true }); fs.writeFileSync(path.join(dir, 'discoveries', d.id + '.json'), JSON.stringify(d)); };
let srv = null, browser = null;
const open = async (kind, { theme = 'selvedge', w = 1280, light = 'day' } = {}) => { const c = await browser.newContext({ viewport: { width: w, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=${light}&nohint#discovery/${kind}`, { timeout: 45000 }); await p.waitForSelector('.ix-row'); return p; };
const seams = async (p) => { await p.waitForFunction(() => { const l = [...document.querySelectorAll('.ix-row')]; return l.length && l.every((r) => document.querySelector(`.sv-seam[data-of="${r.dataset.id}"]`)?.style.top === r.style.top); }); return p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.ix-row')].sort((a, b) => a.dataset.id.localeCompare(b.dataset.id)).map((r) => { const s = document.querySelector(`.sv-seam[data-of="${r.dataset.id}"]`); return [r.dataset.id, { dyes: s.dataset.dyes, status: s.dataset.status, sag: s.dataset.sag, hidden: s.getAttribute('aria-hidden') }]; }))); };
/** Whether a cord lies on words, by their boxes on the page. */
const touched = (p) => p.evaluate(() => { const boxes = [...document.querySelectorAll('.ix-row :is(.ix-title, .ix-words bdi, .ix-book)')].flatMap((e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].map((b) => { const lead = (b.height - parseFloat(getComputedStyle(e).fontSize)) / 2; return { l: b.left, r: b.right, t: b.top + lead, b: b.bottom - lead, words: e.textContent }; }); }), out = new Set(); for (const path of document.querySelectorAll('.sv-seam path')) { const m = path.getScreenCTM(), long = path.getTotalLength(); for (let i = 0; i <= long; i += 3) { const q = path.getPointAtLength(i).matrixTransform(m); for (const b of boxes) if (q.x > b.l && q.x < b.r && q.y > b.t && q.y < b.b) out.add(b.words); } } return [...out]; });

try {
  for (const b of fs.readdirSync(path.join(app, 'dev-archive/books'))) fs.cpSync(path.join(app, 'dev-archive/books', b), path.join(dir, 'books', b), { recursive: true });
  const set = { 'd-007': ['kept', .9], 'd-002': ['kept', .66], 'd-013': ['kept', .7], 'd-012': ['contested', .74], 'd-003': ['dismissed', .74] }; for (const d of all) put({ ...d, ...(set[d.id] ? { status: set[d.id][0], strength: set[d.id][1] } : { status: 'new' }) });
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();

  await runner.check('each side has the dye of its book in the Library, and it hangs as slack as the agent was unsure', async () => {
    const p = await open('kept'); equal(await seams(p), { 'd-002': { dyes: 'violet leaf', status: 'kept', sag: '2', hidden: 'true' }, 'd-007': { dyes: 'lapis sun', status: 'kept', sag: '0', hidden: 'true' }, 'd-013': { dyes: 'sun leaf', status: 'kept', sag: '1', hidden: 'true' } });
    const low = (id) => p.evaluate((id) => { const r = document.querySelector(`.ix-row[data-id=${id}]`), t = document.querySelectorAll(`.sv-seam[data-of=${id}] > g`)[2].getBoundingClientRect(), b = [...r.querySelectorAll('.ix-title, .ix-words')].map((e) => e.getBoundingClientRect().bottom); return t.bottom - Math.max(...b); }, id);
    const [taut, half, slack] = [await low('d-007'), await low('d-013'), await low('d-002')]; ok(taut < half && half < slack, `${taut} ${half} ${slack}`); equal(await touched(p), [], 'words with a cord on them');
  });
  await runner.check('contested they pull apart, dismissed they never meet', async () => {
    const between = async (p) => { await seams(p); return p.evaluate(() => { const [a, b] = [...document.querySelector('.sv-seam').querySelectorAll(':scope > g')].slice(2, 4).map((g) => g.getBoundingClientRect()); return b.left - a.right; }); };
    const c = await open('contested'), d = await open('dismissed', { light: 'night' }), k = await open('kept'); equal([(await seams(c))['d-012'].status, (await seams(d))['d-003'].status], ['contested', 'dismissed']);
    ok(await between(d) > 40, 'a gap'); ok(await between(c) < 5, 'they touch'); equal([await k.evaluate(() => document.querySelector('.sv-seam').children.length), await c.evaluate(() => document.querySelector('.sv-seam').children.length)], [6, 4], 'only what is kept has a knot'); equal([...await touched(c), ...await touched(d)], []);
  });
  await runner.check('a long list has the stitches of each row, also of those that come when it is scrolled, and what you look for', async () => {
    for (let i = 0; i < 60; i++) put({ ...all[i % all.length], id: 'd-1' + String(i).padStart(2, '0'), status: 'kept' });
    await waitForCondition(async () => (await (await fetch(srv.baseUrl + '/api/discoveries', { headers: srv.headers })).json()).total === all.length + 60, 'the server has seen them', 20000);
    const p = await open('kept'); await p.waitForFunction(() => document.querySelectorAll('.ix-row').length > 10); const first = await seams(p); await p.evaluate(() => { const v = document.querySelector('.ix-view'); v.scrollTop = v.scrollHeight; }); await p.waitForFunction((ids) => ![...document.querySelectorAll('.ix-row')].some((r) => ids.includes(r.dataset.id)), Object.keys(first)); ok(Object.keys(await seams(p)).length > 5); equal(await touched(p), []);
    await p.fill('.ix-find', 'wildflowers'); await p.waitForFunction(() => [...document.querySelectorAll('.ix-title')].every((t) => /wildflowers/.test(t.textContent))); ok(Object.values(await seams(p)).every((s) => s.dyes === 'leaf leaf'));
    const other = await open('kept', { theme: 'mordant' }); equal(await other.locator('.sv-seam').count(), 0, 'in no other theme');
  });
  await runner.check('a book that is no longer in the Library leaves undyed silk, not the raspberry of your own words', async () => {
    const [a] = all.find((d) => d.id === 'd-007').nodes; put({ ...all.find((d) => d.id === 'd-007'), id: 'd-300', status: 'dismissed', nodes: [{ ...a, ref: 't-a-book-that-went-1:2' }, all.find((d) => d.id === 'd-007').nodes[1]] });
    await waitForCondition(async () => (await (await fetch(srv.baseUrl + '/api/discoveries', { headers: srv.headers })).json()).total === all.length + 61, 'the server has seen it', 20000);
    const p = await open('dismissed'); equal((await seams(p))['d-300'].dyes, 'raw sun');
  });
  equal([...new Set(errors)], [], 'errors on the pages');
} catch (err) { console.log('FAIL ' + (err?.stack || err)); process.exitCode = 1; } finally { await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); if (runner.finish()) process.exitCode = 1; }
