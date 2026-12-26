#!/usr/bin/env node
// UI test: the month on the morning page (ui/js/month.js, and month.js of each theme). It is there in every theme on every day, large,
// and no word stands on it; every day it is another drawing, and the same one all day; it knows the days on which you wrote.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL_THEMES, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-month-')), errors = [];
let srv = null, browser = null, book = null;
/** The morning page at nine on a day. o: size, motion, theme, light, hash. */
async function open(day, o = {}) {
  const c = await browser.newContext({ viewport: { width: o.size?.[0] || 1280, height: o.size?.[1] || 800 }, reducedMotion: o.motion ? 'no-preference' : 'reduce', timezoneId: o.zone || 'Europe/London' }); await authenticateContext(c, srv); await c.clock.setFixedTime(new Date(day + 'T09:00:00Z'));
  const p = await c.newPage(); p.setDefaultTimeout(patient(20000)); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text())); p.drawings = []; p.on('request', (r) => { const m = /themes\/(\w+)\/month\.js/.exec(r.url()); if (m) p.drawings.push(m[1]); });
  await p.goto(`${srv.baseUrl}/ui/index.html?theme=${o.theme || 'mordant'}&light=${o.light || 'day'}&nohint${o.hash || '#morning'}`, { timeout: 45000 }); await p.waitForSelector('.page'); return p;
}
/** Drawn, and drawn again if the letters came after it. dry: Mordant's colours too, which a machine without a graphics card lays slowly. */
const drawn = async (p, dry) => { await p.waitForSelector('.morning.is-set .mn-month.is-drawn canvas', { state: 'attached', timeout: patient(40000) }); await p.evaluate(async () => { await document.fonts.ready; for (let i = 0; i < 4; i++) await new Promise((go) => { requestAnimationFrame(go); }); }); if (dry) await p.waitForFunction(() => [...document.querySelectorAll('.mn-month .no-colour')].every((x) => x.classList.contains('is-dry')), null, { timeout: 60000 }); };
/** Another theme, light, side or thing that leads, on the same day. */
async function wear(p, theme, light, side = 'l', lead = 'reading', dry = false) {
  await p.evaluate(async ([theme, light, side, lead]) => { const t = await import('/ui/js/themes.js'), { go } = await import('/ui/js/router.js'), { store } = await import('/ui/js/store.js'); go('#library'); t.setTheme(theme, { quiet: true }); t.setLight(light, { quiet: true }); const d = new Date(), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-'); store.set('morning', { page: { day, lead, side, order: ['reading', 'found', 'question'].filter((x) => x !== lead), found: 'd-001' }, past: [] }); go('#morning'); }, [theme, light, side, lead]);
  await p.waitForFunction(([theme, light, side]) => document.documentElement.dataset.theme === theme && document.documentElement.dataset.light === light && document.querySelector(`.morning.is-set[data-side=${side}]`), [theme, light, side]); await drawn(p, dry);
}
/** What it covers, and the words that stand on it: letters under which the drawing has edges, or a ground of another colour. */
const look = (p) => p.evaluate(() => {
  const el = document.querySelector('.mn-month'), page = document.querySelector('.mn-sheet').getBoundingClientRect(), words = [], on = [], at = [Infinity, Infinity, -Infinity, -Infinity]; let ink = 0;
  for (let walk = document.createTreeWalker(el.parentNode, NodeFilter.SHOW_TEXT), t; (t = walk.nextNode());) { if (!t.parentNode.checkVisibility()) continue; const r = document.createRange(); r.selectNodeContents(t); for (const b of r.getClientRects()) if (b.width) words.push([t.textContent.slice(0, 40), b]); }
  for (const c of el.querySelectorAll('canvas')) {
    const b = c.getBoundingClientRect(), k = c.width / b.width, data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, a = (x, y) => data[(y * c.width + x) * 4 + 3];
    for (let y = 0; y < c.height; y += 4) for (let x = 0; x < c.width; x += 4) if (a(x, y) > 40) { ink++; at[0] = Math.min(at[0], x / k); at[1] = Math.min(at[1], y / k); at[2] = Math.max(at[2], x / k); at[3] = Math.max(at[3], y / k); }
    // Light may fall on the words, softly; nothing with an edge may stand under them.
    for (const [w, r] of words) { let n = 0, all = 0; const x1 = Math.min(c.width - 2, Math.round((r.right - b.left) * k)), y1 = Math.min(c.height - 2, Math.round((r.bottom - b.top - r.height * .14) * k)); for (let y = Math.max(0, Math.round((r.top - b.top + r.height * .14) * k)); y < y1; y++) for (let x = Math.max(0, Math.round((r.left - b.left) * k)); x < x1; x++) { all++; if (Math.max(Math.abs(a(x, y) - a(x + 1, y)), Math.abs(a(x, y) - a(x, y + 1))) > 36) n++; } if (all && n > all * .004) on.push(`${w} ${(n / all).toFixed(3)}`); }
  }
  return { wide: (at[2] - at[0]) / page.width, high: (at[3] - at[1]) / page.height, ink, on, scrolls: el.parentNode.scrollHeight - el.parentNode.clientHeight, over: el.parentNode.scrollWidth - el.parentNode.clientWidth };
});
/** The drawing as a number, but for what is still wet. */
const print = (p) => p.evaluate(async () => { const all = []; for (const c of document.querySelectorAll('.mn-month canvas:not(.no-colour)')) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 7; for (let i = 0; i < d.length; i += 97) n = (n * 31 + d[i]) >>> 0; all.push(n); } return all.join(); });

try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true }); browser = await launchBrowser();
  const walk = 'We went along the shore, past the boats and the nets and the men who mended them. Nobody spoke, because the wind had taken the breath out of us. Then the road turned up into the hill.', back = 'In the evening the wind came round, and the boats that had gone out before noon were still beyond the point. Somebody had lit the lamp.', post = async (at, body) => { const res = await fetch(srv.baseUrl + at, { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }); assert.ok(res.ok, await res.clone().text()); return res.json(); };
  book = (await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'A Long Walk', author: 'Ann Pell', chapters: [{ title: 'The Road', body: [walk, back, walk] }] }), 'walk.epub')).work; const text = `t-${book.id.slice(2)}-1`;
  fs.mkdirSync(path.join(dir, 'discoveries'), { recursive: true }); fs.writeFileSync(path.join(dir, 'discoveries/d-001.json'), JSON.stringify({ id: 'd-001', date: '2027-03-01', agent: 'claude', kind: 'resonance', title: 'Twice', thesis: 'The same road, and the same lamp at the end of it.', status: 'new', nodes: [1, 2].map((n) => ({ ref: `${text}:${n}`, quote: [walk, back][n - 1] })), answers: [] }));
  // A note of yours on the 3rd, a letter from an agent on the 5th.
  for (const [day, voice, folder] of [['2027-03-03', 'user', 'yours'], ['2027-02-27', 'user', 'yours']]) { const f = path.join(dir, 'memory', folder, `h-${day}.md`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\nid: h-${day}\ndate: ${day}\nvoice: ${voice}\nkind: note\ntitle: Lamp\n---\n\nThe lamp was lit.\n`); }
  { const p = await open('2027-03-01', { hash: '#library' }); await p.evaluate(async (id) => { const { store } = await import('/ui/js/store.js'); store.set('last.reader', id); }, text); await p.waitForTimeout(600); await p.context().close(); }

  const days = [['2027-03-01', 'l', 'day', 'reading', [1280, 800]], ['2027-03-14', 'r', 'night', 'found', [1280, 800]], ['2027-03-31', 'l', 'day', 'found', [1920, 1080]], ['2027-02-28', 'r', 'day', 'reading', [900, 700]]].map(([day, side, light, lead, size]) => () => runner.check(`${day} at ${size.join(' by ')}, by ${light}: every theme draws its month, large, and no word stands on it`, async () => {
      const p = await open(day, { size }), wrong = [];
      for (const theme of ALL_THEMES) { await wear(p, theme, light, side, lead, true); const s = await look(p); if (s.wide < .3 || s.high < .4 || s.ink < 400 || s.on.length || s.scrolls > 0 || s.over > 0) wrong.push(`${theme}: ${JSON.stringify(s)}`); }
      assert.deepEqual(wrong, []); assert.equal(await p.getAttribute('.mn-month', 'aria-hidden'), 'true'); assert.equal(await p.textContent('.mn-month'), ''); assert.ok(await p.isVisible('h1.mn-day')); await p.context().close();
    })), others = [
    () => runner.check('every day it is another drawing, and all day the same one; the date is larger at the end of the month', async () => {
      const days = {}; for (const day of ['2027-03-06', '2027-03-07', '2027-03-06']) { const p = await open(day), got = []; for (const theme of ['mordant', 'legenda', 'zwischenraum', 'engine', 'selvedge']) { await wear(p, theme, 'day'); got.push(await print(p)); } if (days[day]) assert.deepEqual(got, days[day], 'the same day, another drawing'); else days[day] = got; await p.context().close(); }
      days['2027-03-06'].forEach((x, i) => assert.notEqual(x, days['2027-03-07'][i], 'the next day looks the same')); const size = async (day) => { const p = await open(day); await drawn(p); const n = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.mn-day')).fontSize)); await p.context().close(); return n; }; assert.ok(await size('2027-03-31') > await size('2027-03-01') * 1.5);
    }),
    () => runner.check('it comes with the page and in the theme you wear, and another theme or light on the page is drawn anew', async () => {
      const p = await open('2027-03-09', { hash: '#settings/look' }); await p.evaluate(() => window.AX.go('#library')); await p.waitForTimeout(150); assert.deepEqual(p.drawings, []); await p.evaluate(() => window.AX.go('#morning')); await drawn(p); assert.deepEqual(p.drawings, ['mordant']); const was = await print(p);
      await p.evaluate(async () => (await import('/ui/js/themes.js')).setLight('night')); await p.waitForFunction(() => document.documentElement.dataset.light === 'night'); await p.waitForTimeout(200); await drawn(p); const dark = await print(p); assert.notEqual(dark, was);
      await p.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('tacet')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'tacet' && !document.querySelector('.mn-month .no-colour')); await drawn(p); assert.deepEqual(p.drawings, ['mordant', 'tacet']); assert.notEqual(await print(p), dark); await p.context().close();
    }),
    () => runner.check('it holds nothing up: how long a day in the middle and the last day take, in ms', async () => {
      const c = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#settings`); await p.waitForSelector('.page');
      const got = await p.evaluate(async (themes) => { const t = await import('/ui/js/themes.js'), all = []; for (const id of themes) { t.setTheme(id, { quiet: true }); await t.coming('month'); await document.fonts.ready; const took = []; for (const day of [15, 31]) { const el = document.createElement('div'); el.className = 'mn-month'; el.style.cssText = 'position:fixed;inset:0;visibility:hidden'; document.body.append(el); const from = performance.now();
        t.slot('month', el, { w: 1920, h: 1000, u: 1, night: false, seed: 24326, day, days: 31, month: 2, year: 2027, left: true, free: { x: 1120, y: 0, w: 800, h: 1000 }, head: { x: 60, y: 60, w: 1000, h: 60 }, lead: { x: 60, y: 260, w: 1000, h: 260 }, rule: 640, wrote: [3, 9] }); for (const x of el.querySelectorAll('canvas:not(.no-colour)')) x.getContext('2d').getImageData(0, 0, 1, 1); took.push(Math.round(performance.now() - from)); el.remove(); await new Promise((r) => setTimeout(r, 50)); } all.push([id, ...took]); } return all; }, ALL_THEMES);
      console.log('       ' + got.map(([id, mid, last]) => `${id} ${mid} and ${last}`).join(', ')); assert.deepEqual(got.filter(([, mid, last]) => mid > patient(1500) || last > patient(2500)), []); await c.close();
    }),
    () => runner.check('where nothing stands under the line, no line runs through your words', async () => {
      const p = await open('2027-03-02'), wrong = []; await p.addStyleTag({ content: '.mn-rest { display: none !important }' });
      for (const [theme, light, side] of [...ALL_THEMES.map((t) => [t, 'day', 'l']), ['mordant', 'night', 'r'], ['lucubration', 'night', 'r']]) {
        await wear(p, theme, light, side); const n = await p.evaluate(() => { const at = document.querySelector('.mn-day').getBoundingClientRect(); let n = 0; for (const c of document.querySelectorAll('.mn-month canvas')) { const b = c.getBoundingClientRect(), k = c.width / b.width, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, x0 = Math.max(0, Math.round((at.left + at.width * .2 - b.left) * k)), x1 = Math.min(c.width, Math.round((at.right - at.width * .2 - b.left) * k)); for (let y = 0; y < c.height - 1; y++) for (let x = x0; x < x1; x++) if (Math.abs(d[(y * c.width + x) * 4 + 3] - d[((y + 1) * c.width + x) * 4 + 3]) > 30) n++; } return n; });
        const { on } = await look(p); if (n || on.length) wrong.push(`${theme} ${light} ${n} ${on}`);
      }
      assert.deepEqual(wrong, []); await p.context().close();
    }),
    () => runner.check('it knows the days on which you wrote, in Your memory or in a manuscript, and not those of an agent', async () => {
      const ms = await post('/api/manuscripts', { title: 'The Lamp' }); assert.ok(ms.manuscript?.id || ms.id);
      await Promise.all(['Europe/London', 'America/Los_Angeles', 'Asia/Tokyo'].map(async (zone) => {
        const p = await open('2027-03-09', { zone }); await drawn(p); await p.waitForFunction(async () => (await import('/ui/js/store.js')).store.get('month.wrote', null)?.month === '2027-03');
        const had = await p.evaluate(async () => (await import('/ui/js/store.js')).store.get('month.wrote').days); assert.ok(had.includes(3) && !had.includes(2), `${zone}: ${had}`); assert.ok(!had.includes(27), 'a day of another month'); await p.context().close();
      }));
    }),
    () => runner.check('beside a panel or in a narrow window there are only the words, and nothing is fetched for the month', async () => {
      const p = await open('2027-03-10', { size: [700, 800] }); await p.waitForSelector('.morning.is-set'); await p.waitForTimeout(300); assert.ok(!await p.isVisible('.mn-month')); assert.deepEqual(p.drawings, []); assert.ok(await p.isVisible('.mn-lead'));
      await p.setViewportSize({ width: 1280, height: 800 }); await drawn(p); assert.deepEqual(p.drawings, ['mordant']);
      // What the checks beside this one have on the page is kept in the same archive, and could be too tall for the lowest window: here it is the book alone.
      await p.evaluate(async () => { const { store } = await import('/ui/js/store.js'), { go } = await import('/ui/js/router.js'); store.set('morning', { page: { day: '2027-03-10', lead: 'reading', side: 'l', order: ['reading'] }, past: [] }); go('#library'); go('#morning'); }); await p.waitForFunction(() => document.querySelectorAll('.morning.is-set .mn-it').length === 1); await drawn(p);
      await p.setViewportSize({ width: 1280, height: 320 }); await p.waitForFunction(() => !document.querySelector('.mn-month').childElementCount); await p.setViewportSize({ width: 1280, height: 800 }); await drawn(p); await p.context().close();
    }),
    () => runner.check("today's piece comes before your eyes once a day, and never where things are to keep still", async () => {
      const moves = (p) => p.evaluate(() => { const x = document.querySelector('.mn-month .is-today'); return getComputedStyle(x).animationName; }); let p = await open('2027-03-11', { motion: true }); await drawn(p); assert.equal(await moves(p), 'mn-today');
      await p.evaluate(() => { document.querySelector('.mn-month .is-today').first = true; window.AX.go('#library'); window.AX.go('#morning'); }); await drawn(p); assert.equal(await moves(p), 'none', 'it comes again'); assert.ok(await p.evaluate(() => document.querySelector('.mn-month .is-today').first), 'the drawing of the day was made anew on the way back'); await p.context().close(); p = await open('2027-03-12'); await drawn(p); assert.equal(await moves(p), 'none'); await p.context().close();
    }),
  ], lane = async (checks) => { for (const go of checks) await go(); };
  // Two at a time and no more: eleven drawings each.
  await Promise.all([lane(days), lane(others)]);
  await runner.check('and nothing went wrong meanwhile', () => assert.deepEqual([...new Set(errors)], []));
} finally {
  if (browser) await browser.close(); if (srv) await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
