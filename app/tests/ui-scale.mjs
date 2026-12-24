#!/usr/bin/env node
// The scale (ui/css/scale.css, docs/design/frame.md): the steps are what the document says, they grow with the
// window but not twice on the zoomed reading page, and every face of every theme is drawn at the same height.
import fs from 'node:fs';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, REPO_ROOT, dressAll } from './ui-harness.mjs';

const runner = createRunner();
const doc = fs.readFileSync(path.join(REPO_ROOT, 'app', 'docs', 'design', 'frame.md'), 'utf8');
const themes = fs.readdirSync(path.join(REPO_ROOT, 'app', 'ui', 'themes'));
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const near = (a, b, by) => Math.abs(a - b) <= by;

const srv = await startRealServer();
const browser = await launchBrowser();
try {
  const open = async (width, height, deviceScaleFactor = 1) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
    await authenticateContext(page.context(), srv);
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
    return page;
  };
  // What a token comes to, in pixels, on the page and inside the reading page.
  const px = (page, names) => page.evaluate((list) => {
    const body = document.createElement('div'); body.className = 'reading-body'; document.body.append(body);
    const read = (host, name) => { const i = document.createElement('i'); i.style.cssText = `position:absolute;zoom:1;width:var(${name})`; host.append(i); const v = parseFloat(getComputedStyle(i).width); i.remove(); return v; };
    const out = Object.fromEntries(list.map((n) => [n, { page: read(document.body, n), reading: read(body, n) }]));
    body.remove(); return out;
  }, names);
  const T = [1, 2, 3, 4, 5, 6, 7].map((n) => `--t-${n}`), S = [1, 2, 3, 4, 5, 6, 7].map((n) => `--s-${n}`);

  const small = await open(1280, 800);
  const base = await px(small, [...T, ...S, '--edge']);
  await runner.check('type steps are the ones in frame.md', () => {
    for (const t of T) { const row = doc.match(new RegExp('\\| `' + t + '` \\| (\\d+) / (\\d+)')); ok(row, `${t} is not in the document`); ok(base[t].page === Number(row[1]), `${t} is ${base[t].page}, the document says ${row[1]}`); }
  });
  await runner.check('each space is the sum of the two before it', () => {
    S.slice(2).forEach((s, i) => ok(near(base[s].page, base[S[i]].page + base[S[i + 1]].page, .01), `${s} is ${base[s].page}`));
  });
  await runner.check('the edge narrows in a small window', async () => {
    await small.setViewportSize({ width: 1024, height: 720 });
    const v = await px(small, ['--edge']); ok(base['--edge'].page === 52 && v['--edge'].page === 32, JSON.stringify([base['--edge'], v['--edge']]));
  });
  await small.close();

  const large = await open(1920, 1080);
  await runner.check('sizes grow at 1920, and only once on the reading page', async () => {
    const v = await px(large, ['--t-3', '--s-6']);
    ok(near(v['--t-3'].page, 17 * 7 / 6, .1), `step 3 is ${v['--t-3'].page}`); ok(near(v['--t-3'].reading, 17, .1) && near(v['--s-6'].reading, 52, .1), `on the reading page: ${v['--t-3'].reading}, ${v['--s-6'].reading}`);
  });
  await large.close();

  // Before the pages below: they are drawn eight times as sharp, side by side, and where there is no graphics card
  // another page does not answer until they are done.
  await runner.check('a scrollbar has no track of its own, and none lies along the foot of what Search shows', async () => {
    const page = await open(1280, 800); await page.waitForSelector('.page.library');
    for (const light of ['day', 'night']) for (const hash of ['settings/keys', 'library', 'studio']) { await page.evaluate(([l, h]) => { document.documentElement.dataset.light = l; location.hash = h; }, [light, hash]); await page.waitForFunction((h) => document.documentElement.dataset.surface === h.split('/')[0], hash);
      const bad = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && !/rgba\(0, 0, 0, 0\)$/.test(getComputedStyle(e).scrollbarColor)).map((e) => e.className)); ok(!bad.length, `${light} ${hash}: ${bad.join(', ')}`); }
    await page.keyboard.press('Control+k'); await page.waitForSelector('.fi-see', { state: 'attached' }); ok(await page.evaluate(() => getComputedStyle(document.querySelector('.fi-see')).overflowX) === 'hidden', 'Search scrolls sideways'); await page.close();
  });

  /** How high the ink stands in the corner of the page, in pixels. */
  const inkHeight = async (page) => {
    const png = (await page.screenshot({ clip: { x: 0, y: 0, width: 60, height: 60 } })).toString('base64');
    return page.evaluate(async (d) => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode();
      const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0);
      const a = g.getImageData(0, 0, c.width, c.height).data; let top = -1, end = -1;
      for (let k = 0; k < a.length; k += 4) if (a[k] < 128) { const y = Math.floor(k / 4 / c.width); if (top < 0) top = y; end = y; }
      return (end - top + 1) / 8; }, png);
  };
  const page = await open(300, 200, 8);
  await dressAll(page);
  // The theme's own face comes after those of other scripts (faces.js), which hold no x and are measured on their own below.
  const faces = await page.evaluate(async (list) => { const seen = {}, { wear } = await import('/ui/js/themes.js');
    for (const t of list) { wear(t, 'day'); const cs = getComputedStyle(document.documentElement);
      for (const r of ['label', 'text', 'you', 'display', 'mono', 'claude', 'codex', 'antigravity']) { const f = cs.getPropertyValue(`--f-${r}`).trim(); if (!f && r === 'mono') continue; if (!f) throw new Error(`${t} sets no --f-${r}`); (seen[f.split(',').find((x) => !/^\s*"(the |[^"]* signs")/.test(x)).trim()] ||= `${t} ${r}`); } }
    return Object.entries(seen); }, themes);
  const sameHeight = runner.check(`${faces.length} faces are drawn at the same height`, async () => {
    const wrong = [];
    for (const [face, where] of faces) {
      const loaded = await page.evaluate(async (f) => { const got = await document.fonts.load(`17px ${f}`, 'x');
        document.body.innerHTML = `<div class="even" style="position:fixed;inset:0;z-index:99;background:#fff;color:#000;padding:20px;font-family:${f.replace(/"/g, "'")}">x</div>`;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return got.length; }, face);
      if (!loaded) { wrong.push(`${face} (${where}) is not in fonts.css`); continue; }
      const h = await inkHeight(page);
      if (!near(h / (17 * .47), 1, .12)) wrong.push(`${face} (${where}) is drawn ${Math.round(h / (17 * .47) * 100)}% as high as it should be`);
    }
    ok(!wrong.length, wrong.join('; '));
  });

  // The same letters set beside the theme's own: 1 is as high as its x. A capital is about 1.5, a character of the East about 2.
  const HIGH = { ar: ['لا', 1, 2.3], he: ['ה', .9, 1.7], hi: ['क', 1, 2.1], th: ['ก', .8, 1.7], 'zh-Hans': ['国', 1.4, 2.3], 'zh-Hant': ['國', 1.4, 2.3], ja: ['国', 1.4, 2.3], ko: ['한', 1.4, 2.3] };
  const beside = await open(300, 200, 8);
  const besideHeight = runner.check('letters of other scripts stand at the height of those beside them, in the text and in labels', async () => {
    const wrong = [];
    for (const theme of ['mordant', 'proof']) for (const face of ['text', 'label']) for (const [lang, [letter, least, most]] of Object.entries(HIGH)) {
      const there = await beside.evaluate(async ([theme, face, lang, letter]) => {
        (await import('/ui/js/themes.js')).wear(theme, 'day'); document.body.innerHTML = `<div class="even" lang="${lang}" style="position:fixed;inset:0;z-index:99;background:#fff;color:#000;padding:20px;font-family:var(--f-${face})">${letter}</div>`;
        const got = await document.fonts.load('17px ' + getComputedStyle(document.body.firstChild).fontFamily, letter).catch(() => []); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return got.length;
      }, [theme, face, lang, letter]);
      if (!there) continue; // this computer has no face for it
      const h = await inkHeight(beside) / (17 * .47); if (h < least || h > most) wrong.push(`${letter} (${theme} ${face}, ${lang}) is ${h.toFixed(2)}`);
    }
    ok(!wrong.length, wrong.join('; '));
  });

  const plain = await open(1600, 300, 2); // twice as sharp: at one pixel to a pixel, hairlines fade and look like gaps
  await dressAll(plain);
  // One call per theme: how a label and a field come out, and the title face to try below.
  const inThemes = await plain.evaluate(async (list) => { const { wear } = await import('/ui/js/themes.js'); return list.map((t) => { wear(t, 'day');
    const d = document.createElement('div'); d.className = 'even'; d.innerHTML = '<b class="t2 caps">Books</b><input class="t2"><textarea class="t2"></textarea><select class="t2"></select><button class="t2">x</button>'; document.body.append(d);
    const [label, ...fields] = [...d.children].map((e) => getComputedStyle(e)); const root = getComputedStyle(document.documentElement);
    const out = { t, want: root.getPropertyValue('--label-case').trim(), case: label.textTransform, by: label.fontSizeAdjust, fields: fields.map((f) => f.fontSizeAdjust), display: root.getPropertyValue('--f-display').trim() };
    d.remove(); return out; }); }, themes);
  await runner.check('labels are in capitals only in the themes that ask for it', () => {
    for (const x of inThemes) ok(x.case === x.want && x.by === (x.want === 'uppercase' ? 'cap-height 0.62' : '0.47'), `${x.t} asks for ${x.want}, gets ${x.case} sized by ${x.by}`);
    ok(new Set(inThemes.map((x) => x.want)).size === 2, 'both kinds of theme are tried');
  });
  await runner.check('fields and buttons are the size of the words around them', () => {
    for (const x of inThemes) ok(x.fields.every((f) => f === '0.47'), `${x.t}: ${x.fields}`);
  });
  const titles = [...new Set(inThemes.map((x) => x.display))];
  const apart = runner.check(`the lines of a long title never touch, in ${titles.length} faces`, async () => {
    const wrong = [];
    for (const face of titles) {
      await plain.evaluate(async (f) => { await Promise.all([document.fonts.load(`17px ${f}`, 'x'), document.fonts.load(`italic 17px ${f}`, 'x')]); const q = f.replace(/"/g, "'");
        document.body.innerHTML = `<div class="even" style="position:fixed;inset:0;z-index:99;background:#fff;color:#000;font-family:${q}">` + [5, 6, 7].flatMap((n) => ['normal', 'italic'].map((s) => [n, s]))
          .map(([n, s], i) => `<div class="t${n}" style="position:absolute;top:40px;left:${i * 260 + 20}px;white-space:nowrap;font-style:${s}">pgyq<br>HTlbd</div>`).join('') + '</div>';
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }, face);
      const png = (await plain.screenshot({ clip: { x: 0, y: 0, width: 1580, height: 260 } })).toString('base64');
      const gaps = await plain.evaluate(async (d) => { const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode();
        const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0);
        return [0, 1, 2, 3, 4, 5].map((n) => { const a = g.getImageData((n * 260 + 8) * 2, 0, 520, c.height).data, runs = []; let was = false;
          for (let y = 0; y < c.height; y++) { let ink = false; for (let x = 0; x < 520; x++) if (a[(y * 520 + x) * 4] < 200) { ink = true; break; } if (ink && !was) runs.push([y, y]); if (ink) runs.at(-1)[1] = y; was = ink; }
          return runs.length === 2 ? (runs[1][0] - runs[0][1] - 1) / 2 : 0; }); }, png);
      gaps.forEach((gap, i) => { if (gap < 1) wrong.push(`${face.split(',')[0]} step ${5 + (i >> 1)}${i % 2 ? ' italic' : ''}`); });
    }
    ok(!wrong.length, `these touch: ${wrong.join(', ')}`);
  });
  await Promise.all([sameHeight, besideHeight, apart]);
} finally {
  await browser.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
