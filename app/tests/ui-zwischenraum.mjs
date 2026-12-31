#!/usr/bin/env node
// What belongs to Zwischenraum alone: the photograph of a shelf ends where the page does, the one beside a book's details
// keeps clear of them, a leaf keeps clear of the scroll bar, and what speaks for a claim or against it is a print on its pin.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-zw-')), runner = createRunner(), errors = [];
const put = (file, text) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); };
const seeded = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir, '--books', '9', '--manuscripts', '0'], { cwd: APP, encoding: 'utf8' }); if (seeded.status) throw new Error(seeded.stderr);
for (const b of fs.readdirSync(path.join(dir, 'books'))) { const at = path.join(dir, 'books', b, 'meta.json'); fs.writeFileSync(at, JSON.stringify({ ...JSON.parse(fs.readFileSync(at, 'utf8')), acquired: new Date().toISOString().slice(0, 10) })); } // one year, one photograph
put('manuscripts/ms-a/01.md', 'It began.\n\n' + 'The river was low that year, and the stones stood out of it. '.repeat(200)); put('manuscripts/ms-a/manuscript.json', JSON.stringify({ id: 'ms-a', title: 'The Weir', kind: 'essay', parts: [], chapters: [{ id: 'ms-a/01', n: 1, title: 'One', file: '01.md' }] }));
const srv = await startRealServer({ archiveDir: dir, keepArchive: true }), browser = await launchBrowser();
const send = async (url, body) => { const r = await fetch(srv.baseUrl + url, { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`); return r.json(); };
const open = async (place, width, height, light = 'day') => {
  const c = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); await authenticateContext(c, srv); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=zwischenraum&light=${light}#${place}`); return p;
};
try {
  const { project } = await send('/api/scholar/projects', { title: 'The Weir', manuscriptId: 'ms-a' }), note = async (body) => (await send(`/api/scholar/projects/${project.id}/notes`, body)).note;
  const q = await note({ kind: 'question', title: 'Who opened it?' }), claim = await note({ kind: 'claim', title: 'The miller did.', parentId: q.id });
  const passage = (title, relation, more) => note({ kind: 'evidence', title, parentId: claim.id, links: [{ ref: claim.id, relation }], ...more });
  await passage('He had the only key, and he said so himself to everybody who asked him.', 'supports'); await passage('He was away from March until the hay was in.', 'contradicts');
  await passage('His name is in the book of tolls on nine Sundays.', 'supports'); await passage('The gate was rotten and may have gone by itself.', 'contradicts', { status: 'proposed', proposedBy: 'claude' });
  await passage('Kurz', 'context'); await passage('Nein', 'contradicts');
  for (const [i, agent] of ['claude', 'codex', 'antigravity'].entries()) await passage(`Taken from an agent, ${i}.`, i ? 'supports' : 'context', { status: 'verified', proposedBy: agent });

  for (const [w, h] of [[1280, 800], [1920, 1080], [700, 800]]) await runner.check(`the photograph of the shelf is as wide as the page, or as its few books, at ${w}`, async () => {
    const p = await open('settings', w, h); await p.waitForSelector('#main .page'); await p.evaluate(async () => { (await import('/ui/js/store.js')).store.set('libSort', 'acquired'); location.hash = '#library'; }); await p.waitForSelector('.z-photo'); // by date added: one year, one photograph
    const [n, left, right, full, before, after] = await p.evaluate(() => { const m = document.getElementById('main').getBoundingClientRect(), all = [...document.querySelectorAll('.z-photo')].map((x) => x.getBoundingClientRect()), books = [...document.querySelectorAll('.page.library .shelf [role=option]')].map((x) => x.getBoundingClientRect()); return [all.length, all[0].left - m.left, m.right - all[0].right, all[0].width / m.width, Math.min(...books.map((b) => b.left)) - all[0].left, all[0].right - Math.max(...books.map((b) => b.right))]; });
    ok(n === 1, `${n} photographs: ${await p.locator('.st-group').allTextContents()}`); // Where the books take less than about three quarters of the page, the photograph ends behind the last of them (#2129).
    ok(full > .66 ? Math.abs(left - right) < 1.5 : w === 700 && before >= 0 && Math.abs(before - after) < 1.5, `${left} at the left, ${right} at the right, ${full} of the page, ${before} before the first book, ${after} after the last`); await p.context().close();
  });
  const id = JSON.parse(fs.readFileSync(path.join(dir, 'books', fs.readdirSync(path.join(dir, 'books'))[0], 'meta.json'), 'utf8')).id;
  for (const [w, h] of [[1280, 800], [1280, 1080], [1920, 1080], [2560, 1440]]) await runner.check(`a book keeps clear of its details, and is not marked as chosen, at ${w}×${h}`, async () => {
    const p = await open(`library/${id}/details?edit=1`, w, h); await p.waitForSelector('.det-body .z-photo');
    const [gap, ring] = await p.evaluate(() => [document.querySelector('.det-fields').getBoundingClientRect().left - document.querySelector('.z-photo').getBoundingClientRect().right, getComputedStyle(document.querySelector('.det-body .st-book')).boxShadow]);
    ok(gap >= 28, `${gap} between them`); ok(ring === 'none', ring); await p.context().close();
  });
  await runner.check('the leaf in the Studio keeps clear of the scroll bar', async () => {
    const p = await open('studio/ms-a/01', 1280, 800); await p.waitForSelector('.z-leaf'); const right = await p.locator('.z-leaf').evaluate((x) => x.getBoundingClientRect().right); ok(right <= 1262, `it ends at ${right}`); await p.context().close();
  });
  for (const [w, light] of [[1280, 'day'], [1280, 'night'], [700, 'day']]) await runner.check(`what speaks for a claim and against it hangs as prints, at ${w} by ${light}`, async () => {
    const p = await open('questions/ms-a', w, 800, light); await p.waitForSelector('.ask-side .ask-c'); await p.locator('.ask-side .ask-c').first().click(); await p.waitForFunction(() => document.querySelectorAll('.ask-main .ask-one').length === 9 && document.querySelectorAll('.ask-beam path').length > 6);
    const wrong = await p.evaluate(() => {
      const said = [], pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const lum = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0); };
      const against = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); }, all = [...document.querySelectorAll('.ask-main .ask-one')], ground = 'rgb(14, 14, 13)';
      for (const li of all) {
        const css = getComputedStyle(li), name = li.textContent.slice(0, 20) || li.querySelector('textarea')?.value.slice(0, 20);
        for (const t of li.querySelectorAll('textarea, .ask-body, blockquote, .ask-foot > b, .ask-foot > a, .ask-foot > span:not(.ask-do, .ask-take)')) if (against(getComputedStyle(t).color, css.backgroundColor) < 4.5) said.push(`${name}: words too faint on it`);
        for (const b of li.querySelectorAll('.ask-do button, .ask-take button')) if (against(getComputedStyle(b).color, ground) < 4.5) said.push(`${name}: ${b.textContent} too faint on the cloth`);
        for (const b of li.querySelectorAll('.ask-do button, .ask-take button')) { const r = document.createRange(); r.selectNodeContents(b); if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) said.push(`${name}: ${b.textContent} is broken`); }
        if (li.dataset.agent && !li.querySelector('.ask-foot > b')) said.push(`${name}: nobody has signed it`);
        if ((css.borderTopStyle === 'dashed') !== li.classList.contains('waits')) said.push(`${name}: its edge is ${css.borderTopStyle}`);
      }
      const box = all.map((li) => li.getBoundingClientRect()); box.forEach((a, i) => { if (a.right > innerWidth || a.width < 40) said.push('out of the page'); box.slice(i + 1).forEach((b) => { if (a.left < b.right + 6 && b.left < a.right + 6 && a.top < b.bottom + 6 && b.top < a.bottom + 6) said.push('two prints touch'); }); });
      return said;
    });
    ok(!wrong.length, wrong.join('; ')); await p.context().close();
  });
  await runner.check('the book page and Studio dashboard keep Swiss unruled type, chinagraph-red primary action, >= 4.5:1 ink on black ground, and legible day facing-page foot', async () => {
    const firstTextId = JSON.parse(fs.readFileSync(path.join(dir, 'books', fs.readdirSync(path.join(dir, 'books'))[0], 'meta.json'), 'utf8')).textIds[0];
    await send('/api/annotations', { textId: firstTextId, block: `${firstTextId}:1`, start: 0, end: 12, quote: 'Opening line', note: 'Set beside the pond.', kind: 'note' });
    const p = await open(`library/${id}/details`, 1440, 900, 'day');
    await p.waitForSelector('.book-sheet .bs-focus-note');
    const bookCheck = await p.evaluate(() => {
      const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const lum = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0); };
      const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return +((x + .05) / (y + .05)).toFixed(2); };
      const head = getComputedStyle(document.querySelector('.bs-head'));
      const btn = getComputedStyle(document.querySelector('.bs-actions .primary'));
      const margin = document.querySelector('.bs-margin');
      const mcs = margin ? getComputedStyle(margin) : null;
      const ground = getComputedStyle(document.body).backgroundColor;
      const low = [];
      for (const el of document.querySelectorAll('.bs-by, .bs-title, .bs-facts span:not(.sep), .bs-tab, .bs-focus-where, .bs-focus-quote, .bs-focus-note, .bs-pg, .bs-snip, .bs-note')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const c = cr(getComputedStyle(el).color, ground);
        if (c < 4.5) low.push(`${el.className}:${c}`);
      }
      return {
        headBorder: parseFloat(head.borderBottomWidth),
        btnBg: btn.backgroundColor,
        btnBorder: parseFloat(btn.borderTopWidth),
        marginBorder: mcs ? parseFloat(mcs.borderLeftWidth) : 0,
        marginAlign: mcs ? mcs.alignSelf : 'start',
        low,
      };
    });
    ok(bookCheck.headBorder === 0, `book head border: ${bookCheck.headBorder}`);
    ok(bookCheck.btnBg === 'rgb(184, 53, 30)' && bookCheck.btnBorder === 0, `primary action: ${JSON.stringify(bookCheck)}`);
    ok(bookCheck.marginBorder === 0 && bookCheck.marginAlign === 'start', `margin: ${JSON.stringify(bookCheck)}`);
    ok(!bookCheck.low.length, `book page ink < 4.5:1 on black ground: ${bookCheck.low.join(', ')}`);

    await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=zwischenraum&light=day#studio/ms-a/table`);
    await p.waitForSelector('.tb-open-sheet');
    const studioCheck = await p.evaluate(() => {
      const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const lum = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0); };
      const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return +((x + .05) / (y + .05)).toFixed(2); };
      const sheet = getComputedStyle(document.querySelector('.tb-open-sheet'));
      const head = getComputedStyle(document.querySelector('.tb-head'));
      const title = getComputedStyle(document.querySelector('.tb-open-title'));
      const ground = getComputedStyle(document.body).backgroundColor;
      const low = [];
      for (const el of document.querySelectorAll('.tb-title-text, .tb-stats, .tb-folio-no, .tb-open-title, .tb-open-prose, .tb-sheet-no, .tb-sheet-title, .tb-sheet-excerpt, .tb-ledger-h, .tb-going-line')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const c = cr(getComputedStyle(el).color, ground);
        if (c < 4.5) low.push(`${el.className}:${c}`);
      }
      return {
        sheetBg: sheet.backgroundColor,
        sheetBorder: parseFloat(sheet.borderTopWidth),
        headBorder: parseFloat(head.borderBottomWidth),
        titleColor: title.color,
        low,
      };
    });
    ok(studioCheck.sheetBg === 'rgba(0, 0, 0, 0)' && studioCheck.sheetBorder === 0 && studioCheck.headBorder === 0, `studio unruled: ${JSON.stringify(studioCheck)}`);
    ok(studioCheck.titleColor === 'rgb(242, 236, 224)', `studio title contrast on dark ground: ${studioCheck.titleColor}`);
    ok(!studioCheck.low.length, `studio ink < 4.5:1 on black ground: ${studioCheck.low.join(', ')}`);

    await p.evaluate(async () => {
      const s = window.AX.store;
      s.set('type', { ...(s.get('type', {}) || {}), turned: true }, { immediate: true });
      await s.settled();
    });
    await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=zwischenraum&light=day#reader/${firstTextId}`);
    await p.waitForSelector('.reading-host.turning.full-book .read-foot button');
    await p.keyboard.press('c');
    await p.waitForSelector('.page-panel:not([hidden])');
    const readerCheck = await p.evaluate(() => {
      const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const lum = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0); };
      const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return +((x + .05) / (y + .05)).toFixed(2); };
      const foot = document.querySelector('.reading-host.turning.full-book > .read-foot');
      const leaf = getComputedStyle(document.documentElement).getPropertyValue('--leaf').trim();
      const footLow = [...foot.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => [b.textContent.trim(), cr(getComputedStyle(b).color, leaf)]).filter(([, c]) => c < 4.5);
      const veil = getComputedStyle(document.querySelector('.reading-host'), '::after').backgroundColor;
      const veilAlpha = parseFloat((veil.match(/[\d.]+\)$/) || ['0'])[0]);
      return { footLow, veil, veilAlpha };
    });
    ok(!readerCheck.footLow.length, `day facing-page foot buttons too faint on leaf: ${JSON.stringify(readerCheck.footLow)}`);
    ok(readerCheck.veilAlpha > 0 && readerCheck.veilAlpha <= 0.1, `day Contents veil should be a light breath: ${readerCheck.veil}`);
    await p.keyboard.press('Escape');
    await p.keyboard.press('y');
    await p.waitForSelector('.type-sheet:not([hidden])');
    const typeVeil = await p.evaluate(() => getComputedStyle(document.querySelector('.reading-host'), '::after').content);
    ok(typeVeil === 'none', `Type sheet must cast no veil: ${typeVeil}`);
    await p.context().close();
  });
  await runner.check('no page threw an error', () => ok(!errors.length, errors.join('; ')));
} finally { await browser.close(); await srv.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(runner.finish() ? 1 : 0);
