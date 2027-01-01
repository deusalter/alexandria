#!/usr/bin/env node
// UI test: in Progressive Proof a folder of notes has its country beside it. A hill is as high as its note is long, a sun as large as
// the number of notes that lead to it, each stands at its note, and it all goes when the theme does.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); }, must = (ok, what) => { if (!ok) throw new Error(what); };
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const notes = path.join(srv.archiveDir, 'memory', 'notes'); let now = Date.now() / 1000 - 9e5;
  const put = (file, text) => { const at = path.join(notes, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text + '\n'); now += 60; fs.utimesSync(at, now, now); };
  put('Quay/Short.md', 'To [[Short]].'); // leads only to itself
  put('Quay/Long.md', 'A pond in winter. '.repeat(200));
  put('Quay/Half.md', 'A pond in winter. '.repeat(50));
  put('Quay/Élan & Ünter.md', 'Reeds. '.repeat(20));
  for (let i = 1; i <= 9; i++) put(`Else/N${i}.md`, `To [[Half]], twice to [[Half|it]]${i < 3 ? ', and ![[Élan & Ünter]]' : ''}.`);
  put('Scripts/Kana.md', '氷の上を歩く。'.repeat(100)); put('Scripts/Latin.md', 'Ice on it. '.repeat(64)); // about 700 letters each
  for (let i = 1; i <= 205; i++) put(`Many/L${i}.md`, 'x'.repeat(i));
  for (let i = 1; i <= 100; i++) put(`Diary/On keeping a diary ${i}.md`, 'The ice has a grain, like wood. '.repeat(i % 3 * 3) + '[[Half]]');
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const open = async (folder, theme = 'proof') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint#human-memory/f/${folder}`); await page.waitForSelector('.fp > a.fp-row'); };
  const drawn = () => page.waitForFunction(() => document.querySelector('.p-range canvas'));
  /** What the ink says, at each note: how far its hill rises above its foot where it is highest, and how much vermilion there is over it. */
  const seen = () => page.evaluate(() => { const sheet = document.querySelector('.p-range'), k = devicePixelRatio;
    const inkAt = (x, y) => { const band = [...sheet.children].find((b) => y >= b.from && y < b.from + b.clientHeight), c = band?.querySelector('canvas'); if (!c) return null; const dot = c.clientWidth / c.width, d = (c.ctx ||= c.getContext('2d')).getImageData(Math.floor(x / dot), Math.floor((y - band.from) / dot), 1, 1).data; return d[3] ? d[0] > 150 && d[2] < 100 ? 'red' : 'ink' : ''; };
    return Object.fromEntries(sheet.hills.map((it) => { const top = it.foot - it.up; let red = 0; for (let y = top - 150; y < top; y += 3) for (let x = it.at - 90; x < it.at + 90; x += 3) if (inkAt(x, y) === 'red') red++; let blue = 0; for (let x = it.at - 12; x < it.at + 13; x += 3) for (let y = top + 9; y < top + 27; y += 3) if (inkAt(x, y) === 'ink') blue++; return [it.path.split('/').pop().replace('.md', ''), { up: Math.round(it.up), sun: Math.round(it.sun), red, blue, foot: Math.round(it.foot) }]; })); });

  await runner.check('a hill is as high as its note is long, and has a sun as large as the notes that lead to it', async () => {
    await open('Quay'); await drawn(); const all = await seen();
    same(Object.keys(all), ['Élan & Ünter', 'Half', 'Long', 'Short'], 'the hills');
    must(all.Long.up > all.Half.up && all.Half.up > all['Élan & Ünter'].up && all['Élan & Ünter'].up > all.Short.up, 'heights ' + JSON.stringify(all));
    must(Math.abs((all.Half.up - 16) / (all.Long.up - 16) - Math.sqrt(900 / 3600)) < .02, 'Half is a quarter as long, so half as high: ' + JSON.stringify(all));
    same([all.Long.sun, all.Short.sun], [0, 0], 'suns where nothing leads'); must(all.Half.sun > all['Élan & Ünter'].sun && all['Élan & Ünter'].sun > 0, 'suns ' + JSON.stringify(all));
    must(all.Half.red > all['Élan & Ünter'].red && all['Élan & Ünter'].red > 20, 'vermilion on the sheet ' + JSON.stringify(all)); for (const [name, it] of Object.entries(all)) must(it.blue > 10, 'no hill is printed at ' + name + JSON.stringify(all));
  });
  await runner.check('a note in Japanese has the hill of an English one with as many letters', async () => {
    await open('Scripts'); await drawn(); const all = await seen(); must(Math.abs(all.Kana.up - all.Latin.up) < 4, JSON.stringify(all));
  });
  await runner.check('with letters too large for both, and when the notes cannot be measured, the list has the side', async () => {
    const wide = () => page.evaluate(() => [document.querySelector('.ns-title').clientWidth, document.querySelectorAll('.p-range').length]);
    await open('Quay', 'mordant'); await page.evaluate(() => { document.documentElement.style.fontSize = '24px'; dispatchEvent(new Event('resize')); }); await page.waitForTimeout(300); const [before] = await wide();
    await open('Quay'); await page.evaluate(() => { document.documentElement.style.fontSize = '24px'; dispatchEvent(new Event('resize')); }); await waitForCondition(async () => { const [w, n] = await wide(); return !n && Math.abs(w - before) < 3; }, 'the name of the folder has no room; before it had ' + before, 5000);
    let no = 0, shut = true; await page.route('**/api/notes/rows', (r) => { no++; return shut ? r.fulfill({ status: 500, body: '{}' }) : r.continue(); }); await open('Quay'); await page.waitForTimeout(1200);
    must(no > 0 && no < 5, `it was asked ${no} times`); must(await page.evaluate(() => !document.querySelector('.has-range')), 'the side is empty'); shut = false;
    await page.setViewportSize({ width: 1300, height: 800 }); await drawn(); await page.unroute('**/api/notes/rows'); await page.setViewportSize({ width: 1280, height: 800 });
  });
  await runner.check('each hill stands at its note, and nothing of it is behind a word or read aloud', async () => {
    for (const [width, height] of [[900, 700], [1280, 800], [1920, 1080]]) {
      await page.setViewportSize({ width, height }); await open('Quay'); await drawn();
      const bad = await page.evaluate(() => { const box = (e) => e.getBoundingClientRect(), sheet = document.querySelector('.p-range'), s = box(sheet), fp = sheet.parentElement; if (sheet.getAttribute('aria-hidden') !== 'true') return 'it is read aloud'; if (Math.abs(s.right - innerWidth) > 20) return 'it ends before the window does';
        for (const e of fp.querySelectorAll('.ns-title, .fp-when, .fp-row b, .fp-opening, .mbt')) if (box(e).right > s.left) return e.textContent + ' is over it';
        return [...fp.querySelectorAll('a.fp-row')].some((r, i) => Math.abs(box(r).bottom - s.top - sheet.hills[i].foot) > 1) ? 'a hill is not at its note' : ''; });
      same(bad, '', `${width}×${height}`);
    }
    await page.setViewportSize({ width: 700, height: 800 }); await open('Quay'); await page.waitForTimeout(400); same(await page.locator('.p-range').count(), 0, 'sheets in a small window');
    await page.setViewportSize({ width: 1280, height: 800 }); await drawn();
  });
  await runner.check('what is written elsewhere meanwhile raises its hill', async () => {
    await open('Quay'); await drawn(); const before = (await seen()).Short.up; fs.writeFileSync(path.join(notes, 'Quay', 'Short.md'), 'It is long now. '.repeat(400));
    await waitForCondition(async () => { try { return (await seen()).Short.up > before + 60; } catch { return false; } }, 'the hill is as low as before', 15000);
  });
  await runner.check('a long folder is printed where you are, with the rest when you ask for it', async () => {
    await open('Many'); await drawn(); const few = () => page.evaluate(() => [document.querySelectorAll('.p-range canvas').length, document.querySelector('.p-range').clientHeight, document.querySelector('.p-range').hills.length]);
    const [printed, tall, hills] = await few(); must(printed < 6 && tall > 9000 && hills < 205, `${printed} bands on ${tall} pixels, ${hills} hills`);
    await page.evaluate(() => { document.querySelector('.fp').scrollTop = 1e6; }); await waitForCondition(async () => page.evaluate(() => { const fp = document.querySelector('.fp'), at = fp.getBoundingClientRect(); return [...document.querySelectorAll('.p-range canvas')].some((c) => { const r = c.getBoundingClientRect(); return r.top < at.bottom - 60 && r.bottom > at.bottom - 60; }); }), 'the foot is not printed', 5000);
    await page.getByRole('button', { name: '5 more' }).click(); await waitForCondition(async () => (await few())[2] === 205, 'the rest has no hills', 8000);
  });
  await runner.check('halfway down a folder the hills stand at their notes and the list stays where it is', async () => {
    const state = () => page.evaluate(() => { const fp = document.querySelector('.fp'), at = fp.getBoundingClientRect(), rows = [...fp.querySelectorAll('a.fp-row')], first = rows.find((r) => r.getBoundingClientRect().bottom > at.top), sheet = document.querySelector('.p-range'); if (!sheet) return null; const top = sheet.getBoundingClientRect().top;
      const here = [...sheet.querySelectorAll('canvas')].some((c) => { const r = c.getBoundingClientRect(); return r.top < at.top + 300 && r.bottom > at.top + 300; });
      return { first: first.querySelector('b').textContent, y: Math.round(first.getBoundingClientRect().top - at.top), off: Math.round(Math.max(...rows.map((r, i) => Math.abs(r.getBoundingClientRect().bottom - top - sheet.hills[i].foot)))), here, rows: rows.length, night: document.documentElement.dataset.light }; });
    const stays = async (what, before, ready) => { await waitForCondition(async () => { const s = await state(); return s?.here && ready(s); }, what + ': nothing is drawn', 8000); await page.waitForTimeout(400); const s = await state(); must(s.off <= 1, `${what}: a hill is ${s.off} from its note`); must(s.first === before.first && Math.abs(s.y - before.y) <= 2, `${what}: ${JSON.stringify(before)}, and then ${JSON.stringify(s)}`); return s; };
    const down = async () => { await open('Diary'); await drawn(); await page.evaluate(() => { document.querySelector('.fp').scrollTop = 4800; }); /* at once, so that the notes between were never in sight */ await page.waitForTimeout(400); return state(); };
    let was = await down(); must(!/ 100$/.test(was.first) && was.off <= 1, 'it did not go down ' + JSON.stringify(was));
    const link = page.locator('a.fp-row', { hasText: was.first.replace(/\d+$/, (n) => n - 2) }).last(); await link.click(); await page.waitForFunction(() => location.hash.includes('/n/')); await page.waitForSelector('.ns'); await page.goBack(); await page.waitForSelector('.fp > a.fp-row'); await stays('back from a note', was, () => true);
    was = await down(); await page.evaluate(() => { document.documentElement.dataset.light = 'night'; }); was = await stays('another light', was, (s) => s.night === 'night');
    was = await down(); fs.writeFileSync(path.join(notes, 'Diary', 'New.md'), 'Written elsewhere.\n'); await stays('a note written elsewhere', was, (s) => s.rows === 101);
    await page.setViewportSize({ width: 1240, height: 800 }); await page.waitForTimeout(500); must((await state()).off <= 1, 'after another width'); await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(async () => { const fp = document.querySelector('.fp'); for (let y = 0; y < fp.scrollHeight; y += 400) { fp.scrollTop = y; await new Promise(requestAnimationFrame); } }); must(await page.locator('.p-range canvas').count() < 16, 'bands far away stay');
  });
  await runner.check('whatever changes the size of the notes, each hill stands at its own, at the top, halfway and at the end', async () => {
    const rest = (rows = 101) => page.waitForFunction((n) => { const fp = document.querySelector('.fp'), sheet = document.querySelector('.p-range'); if (!fp || !sheet) return false; const key = [innerWidth, fp.scrollHeight, sheet.clientHeight, sheet.hills.length, document.querySelectorAll('.p-range canvas').length].join(); if (window.lastKey !== key) { window.lastKey = key; window.since = performance.now(); } return sheet.hills.length === n && performance.now() - window.since > 400; }, rows, { timeout: 8000 }).catch(async () => { throw new Error('it never rests: ' + await page.evaluate(() => [location.hash, innerWidth, document.documentElement.style.fontSize, document.querySelector('.has-range') !== null, document.querySelectorAll('a.fp-row').length, document.querySelector('.p-range')?.hills.length, window.lastKey].join(' '))); });
    const look = async (what) => { const s = await page.evaluate(() => { const fp = document.querySelector('.fp'), rows = [...fp.querySelectorAll('a.fp-row')], sheet = document.querySelector('.p-range'), top = sheet.getBoundingClientRect().top, at = fp.getBoundingClientRect(); return { off: Math.max(...rows.map((r, i) => Math.abs(r.getBoundingClientRect().bottom - top - sheet.hills[i].foot))), bare: ![...sheet.querySelectorAll('canvas')].some((c) => { const r = c.getBoundingClientRect(); return r.top < at.top + 200 && r.bottom > at.top + 200; }), over: Math.round(sheet.getBoundingClientRect().height - Math.max(fp.clientHeight, fp.scrollHeight)), first: rows.find((r) => r.getBoundingClientRect().bottom > at.top + 1)?.querySelector('b').textContent }; }); must(s.off <= 1, `${what}: a hill is ${Math.round(s.off)} from its note`); must(!s.bare, what + ': no land is printed there'); must(!s.over, `${what}: the sheet is ${s.over} longer than the list`); return s.first; };
    const letters = (px) => page.evaluate((v) => { document.documentElement.style.fontSize = v; window.lastKey = ''; dispatchEvent(new Event('resize')); }, px);
    const size = async ([width, height]) => { await page.setViewportSize({ width, height }); await page.evaluate(() => { window.lastKey = ''; }); };
    for (const place of ['top', 'halfway', 'end']) {
      const go = () => page.evaluate((p) => { window.lastKey = ''; const fp = document.querySelector('.fp'); fp.scrollTop = p === 'top' ? 0 : p === 'end' ? 1e6 : 4800; }, place);
      for (const sizes of [[[1366, 1000], [1920, 1080]], [[1920, 1080], [1440, 1000]], [[1280, 800], [1920, 1080], [1280, 800]]]) {
        await size(sizes[0]); await open('Diary'); await rest(); await go(); await rest(); const first = await look(`${place}, ${sizes[0]}`);
        for (const next of sizes.slice(1)) { await size(next); await rest(); const now = await look(`${place}, ${sizes[0]} to ${next}`); if (place === 'halfway') same(now, first, `the first in sight, ${sizes[0]} to ${next}`); }
      }
      await size([1920, 1080]); await rest(); for (const px of ['18px', '14px', '']) { await letters(px); await rest(); await look(`${place}, letters of ${px || 'the usual size'}`); }
    }
    await size([1366, 1000]); await open('Many'); await rest(200); await page.evaluate(() => { window.lastKey = ''; document.querySelector('.fp').scrollTop = 1e6; }); await rest(200); await page.getByRole('button', { name: '5 more' }).click(); await rest(205); await look('more');
    await size([1920, 1080]); await rest(205); await look('more, and wider'); await size([1280, 800]);
  });
  await runner.check('it changes with the light, and goes with the theme', async () => {
    await open('Quay'); await drawn(); const ink = () => page.evaluate(() => { const c = document.querySelector('.p-range canvas'), d = c?.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; d && i < d.length; i += 4) if (d[i + 3] && d[i + 2] > 150) return [...d.slice(i, i + 3)].join(); return ''; }), day = await ink();
    await page.keyboard.press('d'); await waitForCondition(async () => { const n = await ink(); return n && n !== day; }, 'the ink of the day by night', 5000);
    await open('Quay'); await drawn(); await page.keyboard.press('t'); await page.waitForFunction(() => document.documentElement.dataset.theme !== 'proof' && document.querySelector('.fp > a.fp-row')); await waitForCondition(async () => await page.locator('.p-range').count() === 0, 'it outlasts the theme', 3000);
    await open('Quay', 'mordant'); await page.waitForTimeout(400); same(await page.locator('.p-range').count(), 0, 'sheets in another theme');
  });
  same(errors, [], 'errors');
} catch (e) { await runner.check('the suite ran', () => { throw e; }); } finally { await browser?.close(); await srv?.stop(); }
process.exit(runner.finish() ? 1 : 0);
