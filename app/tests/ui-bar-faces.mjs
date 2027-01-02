#!/usr/bin/env node
// Left navigation bar faces for Mordant, Proof, Legenda and Glossa (plus generic CSS/slot hooks):
// - Zero text shift (0px) with vs without #rail-face across 1280x800, 1920x1080, 2560x1440, day and night
// - Nothing lies over a word (Proof Bayer dots strictly after word; Mordant rootlets clear of Settings; Legenda lighter over word)
// - Mordant blossom glides on place change (and stays still under prefers-reduced-motion: reduce)
// - Nothing runs while folded or while reading a book
// - Generic --rail-active-y hook present when open, cleared in Top mode, #rail-face hidden in forced-colors
import assert from 'node:assert/strict';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
} from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;
const errors = [];

const ALL_ELEVEN = [
  'mordant', 'proof', 'legenda', 'glossa',
  'zwischenraum', 'habitus', 'engine', 'fairsheet', 'selvedge', 'tacet', 'lucubration',
];
const SEVEN = ['zwischenraum', 'habitus', 'engine', 'fairsheet', 'selvedge', 'tacet', 'lucubration'];
const SIZES = [
  [1280, 800],
  [1920, 1080],
  [2560, 1440],
];

async function settleFace(page) {
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
  await page.waitForTimeout(80);
}

try {
  srv = await startRealServer({ name: 'bar-faces', env: { ...process.env, ALEXANDRIA_AGENTS: 'none' } });
  const epub = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({
      title: 'The Saltings Ledger',
      author: 'Clara Fenwick',
      year: '1894',
      chapters: [
        { title: 'Chapter I. Low Water', body: Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1}: The tide ebbed past the granite steps before the survey boat left its mooring across the harbour bar.`) },
        { title: 'Chapter II. Fog', body: Array.from({ length: 10 }, (_, i) => `Paragraph ${i + 1}: Twelve casts along the outer channel returned shell and grey clay against the 1884 chart.`) },
      ],
    }),
    'saltings.epub',
  );
  const ch1 = epub.texts[0];

  const post = (p, body) => fetch(`${srv.baseUrl}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body),
  }).then((r) => r.json());
  const msRes = await post('/api/manuscripts', { title: 'Harbour Draft', kind: 'novel' });
  const msId = msRes.manuscript?.id || msRes.id;
  await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/chapters/1`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', ...srv.headers },
    body: JSON.stringify({ title: 'First Watch', text: 'The outer mole stood dry above the spring tide.' }),
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`${srv.baseUrl}/ui/index.html?nav=left&theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
  await settleFace(page);

  await runner.check('All eleven bar faces move 0px of bar text across day/night and 1280/1920/2560, and expose generic --rail-active-y hooks', async () => {
    for (const theme of ALL_ELEVEN) {
      for (const light of ['day', 'night']) {
        await page.evaluate(([th, lt]) => {
          window.AX.userSetTheme(th, { quiet: true });
          window.AX.setLight(lt);
        }, [theme, light]);
        for (const [w, h] of SIZES) {
          await page.setViewportSize({ width: w, height: h });
          await page.waitForFunction((th) => {
            const face = document.getElementById('rail-face');
            return document.documentElement.dataset.theme === th && face && face.childElementCount > 0;
          }, theme, { timeout: 8000 });
          await settleFace(page);

          const check = await page.evaluate(() => {
            const head = document.getElementById('head');
            const face = document.getElementById('rail-face');
            const measure = () => {
              const items = [
                head.querySelector('.wordmark'),
                ...head.querySelectorAll('#places .place'),
                ...head.querySelectorAll('#rail-here .rh-item'),
                ...head.querySelectorAll('#tools .tool'),
              ].filter(Boolean);
              return items.map((el) => {
                const r = el.getBoundingClientRect();
                return [Math.round(r.left * 10), Math.round(r.top * 10), Math.round(r.width * 10), Math.round(r.height * 10)];
              });
            };
            const withFace = measure();
            const cs = getComputedStyle(face);
            const activeY = head.style.getPropertyValue('--rail-active-y').trim();
            const placesY = head.style.getPropertyValue('--rail-places-y').trim();
            const toolsY = head.style.getPropertyValue('--rail-tools-y').trim();
            const ariaHidden = face.getAttribute('aria-hidden');
            const pe = cs.pointerEvents;
            // Temporarily hide #rail-face and verify zero text box moves by even 1px
            face.style.display = 'none';
            const withoutFace = measure();
            face.style.display = '';
            let maxDiff = 0;
            for (let i = 0; i < withFace.length; i++) {
              for (let j = 0; j < 4; j++) {
                maxDiff = Math.max(maxDiff, Math.abs(withFace[i][j] - withoutFace[i][j]) / 10);
              }
            }
            return { maxDiff, activeY, placesY, toolsY, ariaHidden, pe, count: withFace.length };
          });
          assert.equal(check.ariaHidden, 'true', `${theme}/${light} ${w}x${h}: #rail-face must be aria-hidden="true"`);
          assert.equal(check.pe, 'none', `${theme}/${light} ${w}x${h}: #rail-face must have pointer-events: none`);
          assert.ok(check.activeY.endsWith('px') && check.placesY.endsWith('px') && check.toolsY.endsWith('px'), `${theme}/${light} ${w}x${h}: missing CSS hooks: ${JSON.stringify(check)}`);
          assert.ok(check.maxDiff <= 0.1, `${theme}/${light} ${w}x${h}: text moved by ${check.maxDiff}px with #rail-face`);
        }
      }
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
  });

  await runner.check('Proof Bayer wash starts strictly after the active word (0 dots behind letters) in day and night', async () => {
    for (const light of ['day', 'night']) {
      await page.evaluate((lt) => { window.AX.userSetTheme('proof', { quiet: true }); window.AX.setLight(lt); }, light);
      await page.waitForSelector('#rail-face canvas.p-bar-face', { timeout: 8000 });
      await settleFace(page);
      const proof = await page.evaluate(() => {
        const head = document.getElementById('head');
        const hr = head.getBoundingClientRect();
        const act = document.querySelector('#places .place.here');
        const rg = document.createRange();
        rg.selectNodeContents(act);
        const tr = rg.getBoundingClientRect();
        const c = document.querySelector('#rail-face canvas.p-bar-face');
        const dpr = c.width / Math.max(1, c.clientWidth);
        const g = c.getContext('2d');
        const x0 = Math.max(4, Math.floor((tr.left - hr.left) * dpr));
        const x1 = Math.ceil((tr.right - hr.left) * dpr);
        const y0 = Math.floor((tr.top - hr.top) * dpr);
        const y1 = Math.ceil((tr.bottom - hr.top) * dpr);
        const overData = g.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
        let overNonZero = 0;
        for (let i = 3; i < overData.length; i += 4) if (overData[i] > 0) overNonZero++;
        const ax0 = Math.ceil((tr.right - hr.left + 12) * dpr);
        const ax1 = Math.floor((hr.width - 18) * dpr);
        const afterData = g.getImageData(ax0, y0, Math.max(1, ax1 - ax0), Math.max(1, y1 - y0)).data;
        let afterNonZero = 0;
        for (let i = 3; i < afterData.length; i += 4) if (afterData[i] > 0) afterNonZero++;
        return { overNonZero, afterNonZero };
      });
      assert.equal(proof.overNonZero, 0, `Proof ${light}: Bayer dots must not stand behind letters: ${JSON.stringify(proof)}`);
      assert.ok(proof.afterNonZero > 20, `Proof ${light}: Bayer wash must appear after the active word: ${JSON.stringify(proof)}`);
    }
  });

  await runner.check('Mordant rootlets clear Settings, blossom clears text, and blossom glides on place change (instant with reduced motion)', async () => {
    await page.evaluate(() => { window.AX.userSetTheme('mordant', { quiet: true }); window.AX.setLight('day'); });
    await page.waitForSelector('#rail-face svg.m-bar-svg', { timeout: 8000 });
    await settleFace(page);
    const mordantGeo = await page.evaluate(() => {
      const hr = document.getElementById('head').getBoundingClientRect();
      const toolsTop = document.getElementById('tools').getBoundingClientRect().top - hr.top;
      const svg = document.querySelector('#rail-face svg.m-bar-svg');
      const bloom = svg.querySelector('.m-bar-bloom');
      const act = document.querySelector('#places .place.here');
      const rg = document.createRange(); rg.selectNodeContents(act);
      const textRight = rg.getBoundingClientRect().right - hr.left;
      const bloomR = bloom.getBoundingClientRect();
      // Check every non-moving path stays strictly above #tools ("Settings")
      let maxStaticBottom = 0;
      for (const p of svg.querySelectorAll(':scope > path')) {
        const b = p.getBoundingClientRect().bottom - hr.top;
        if (b > maxStaticBottom) maxStaticBottom = b;
      }
      return {
        toolsTop: Math.round(toolsTop),
        maxStaticBottom: Math.round(maxStaticBottom),
        textRight: Math.round(textRight),
        bloomLeft: Math.round(bloomR.left - hr.left),
        y1: bloom.style.transform,
        transNormal: getComputedStyle(bloom).transitionDuration,
      };
    });
    assert.ok(mordantGeo.maxStaticBottom <= mordantGeo.toolsTop + 2, `Mordant vine/rootlets must stay above Settings: ${JSON.stringify(mordantGeo)}`);
    assert.ok(mordantGeo.bloomLeft > mordantGeo.textRight + 20, `Mordant blossom must clear active word: ${JSON.stringify(mordantGeo)}`);
    assert.notEqual(mordantGeo.transNormal, '0s', `Mordant blossom should transition softly on place change: ${JSON.stringify(mordantGeo)}`);

    // Switch place to Studio: blossom moves along the stem on the same SVG without rebuilding text layout
    await page.evaluate((id) => window.AX.go(`#studio/${id}/home`), msId);
    await page.waitForSelector('.page.studio-front', { timeout: 10000 });
    await settleFace(page);
    const y2 = await page.evaluate(() => document.querySelector('#rail-face .m-bar-bloom')?.style.transform || '');
    assert.notEqual(y2, mordantGeo.y1, `Mordant blossom must move to Studio: ${mordantGeo.y1} -> ${y2}`);

    // Under prefers-reduced-motion: reduce, transition is 0s
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await settleFace(page);
    const transReduced = await page.evaluate(() => getComputedStyle(document.querySelector('#rail-face .m-bar-bloom')).transitionDuration);
    assert.equal(transReduced, '0s', `Mordant blossom must not animate under reduced motion, got ${transReduced}`);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => window.AX.go('#library'));
    await page.waitForSelector('.page.library .shelf', { timeout: 10000 });
  });

  await runner.check('Legenda hatching is lighter where the active word stands, and Glossa renders in day & night', async () => {
    for (const light of ['day', 'night']) {
      await page.evaluate((lt) => { window.AX.userSetTheme('legenda', { quiet: true }); window.AX.setLight(lt); }, light);
      await page.waitForSelector('#rail-face canvas.lg-bar-face', { timeout: 8000 });
      await settleFace(page);
      const lg = await page.evaluate(() => {
        const hr = document.getElementById('head').getBoundingClientRect();
        const act = document.querySelector('#places .place.here');
        const rg = document.createRange(); rg.selectNodeContents(act);
        const tr = rg.getBoundingClientRect();
        const c = document.querySelector('#rail-face canvas.lg-bar-face');
        const dpr = c.width / Math.max(1, c.clientWidth);
        const g = c.getContext('2d');
        const avgAlpha = (x0, x1) => {
          const y0 = Math.floor((tr.top - hr.top) * dpr), y1 = Math.ceil((tr.bottom - hr.top) * dpr);
          const d = g.getImageData(Math.floor(x0 * dpr), y0, Math.max(1, Math.ceil((x1 - x0) * dpr)), Math.max(1, y1 - y0)).data;
          let sum = 0; for (let i = 3; i < d.length; i += 4) sum += d[i];
          return sum / (d.length / 4);
        };
        const overWord = avgAlpha(tr.left - hr.left, tr.right - hr.left);
        const afterWord = avgAlpha(tr.right - hr.left + 12, Math.min(hr.width - 30, tr.right - hr.left + 72));
        const toolsTop = document.getElementById('tools').getBoundingClientRect().top - hr.top;
        const seamInk = (yc) => {
          const d = g.getImageData(Math.floor(5 * dpr), Math.floor((yc - 4) * dpr), Math.ceil(9 * dpr), Math.ceil(9 * dpr)).data;
          let nz = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) nz++;
          return nz;
        };
        const seamTools = seamInk(toolsTop);
        const searchRowY = Math.round(document.getElementById('to-search').getBoundingClientRect().top + document.getElementById('to-search').getBoundingClientRect().height / 2 - hr.top);
        const besideSearch = seamInk(searchRowY);
        return { overWord, afterWord, seamTools, besideSearch };
      });
      assert.ok(lg.afterWord > lg.overWord * 2, `Legenda ${light}: hatching behind word should be much lighter than after word: ${JSON.stringify(lg)}`);
      assert.ok(lg.seamTools > 0, `Legenda ${light}: conservator stitch must stay on the section seam above Search: ${JSON.stringify(lg)}`);
      assert.equal(lg.besideSearch, 0, `Legenda ${light}: no doubled conservator stitch beside Search: ${JSON.stringify(lg)}`);
    }

    for (const light of ['day', 'night']) {
      await page.evaluate((lt) => { window.AX.userSetTheme('glossa', { quiet: true }); window.AX.setLight(lt); }, light);
      await page.waitForSelector('#rail-face svg.gl-bar-svg', { timeout: 8000 });
      await settleFace(page);
      const glCount = await page.evaluate(() => document.querySelectorAll('#rail-face svg.gl-bar-svg :is(line, path)').length);
      assert.ok(glCount >= 10, `Glossa ${light}: expected Talmudic lines & swelled rules, got ${glCount}`);
    }
  });

  await runner.check('Engine wheel clears Settings, Habitus slip stays word-height, Lucubration keeps >= 4.5:1 contrast, Selvedge switches blackletter/text at 26px, and seven glide softly', async () => {
    // 1. Paper Engine: wheel clip ends strictly above #tools (Settings)
    await page.evaluate(() => { window.AX.userSetTheme('engine', { quiet: true }); window.AX.setLight('day'); });
    await page.waitForSelector('#rail-face svg.en-bar-svg', { timeout: 8000 });
    await settleFace(page);
    const eng = await page.evaluate(() => {
      const hr = document.getElementById('head').getBoundingClientRect();
      const toolsTop = Math.round(document.getElementById('tools').getBoundingClientRect().top - hr.top);
      const clipH = Number(document.querySelector('#rail-face #en-wheel-clip rect')?.getAttribute('height') || 0);
      return { toolsTop, clipH };
    });
    assert.ok(eng.clipH > 0 && eng.clipH < eng.toolsTop, `Paper Engine wheel clip must end above Settings: ${JSON.stringify(eng)}`);

    // 2. Habitus: determination slip is word-height (<= 22px) and starts strictly after the active word
    await page.evaluate(() => { window.AX.userSetTheme('habitus', { quiet: true }); window.AX.setLight('day'); });
    await page.waitForSelector('#rail-face svg.hb-bar-svg', { timeout: 8000 });
    await settleFace(page);
    const hb = await page.evaluate(() => {
      const hr = document.getElementById('head').getBoundingClientRect();
      const act = document.querySelector('#places .place.here');
      const rg = document.createRange(); rg.selectNodeContents(act);
      const textRight = Math.round(rg.getBoundingClientRect().right - hr.left);
      const poly = document.querySelectorAll('#rail-face .hb-bar-active polygon')[1];
      const r = poly.getBoundingClientRect();
      return { slipH: Math.round(r.height), slipLeft: Math.round(r.left - hr.left), textRight };
    });
    assert.ok(hb.slipH > 8 && hb.slipH <= 22, `Habitus slip should be compact word-height: ${JSON.stringify(hb)}`);
    assert.ok(hb.slipLeft > hb.textRight + 6, `Habitus slip must start after active word: ${JSON.stringify(hb)}`);

    // 3. Lucubration: active word contrast >= 4.5:1 in both night and day, and lamp ellipse stays clear of the word
    for (const light of ['night', 'day']) {
      await page.evaluate((lt) => { window.AX.userSetTheme('lucubration', { quiet: true }); window.AX.setLight(lt); }, light);
      await page.waitForSelector('#rail-face svg.lu-bar-svg', { timeout: 8000 });
      await settleFace(page);
      const lu = await page.evaluate(() => {
        const parseRgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
        const lum = ([r, g, b]) => {
          const f = (v) => (v / 255 <= 0.04045 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const ratio = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
        const head = document.getElementById('head');
        const hr = head.getBoundingClientRect();
        const act = document.querySelector('#places .place.here');
        const rg = document.createRange(); rg.selectNodeContents(act);
        const textRight = Math.round(rg.getBoundingClientRect().right - hr.left);
        const ell = document.querySelector('#rail-face .lu-bar-active ellipse');
        const glowLeft = Math.round(Number(ell.getAttribute('cx')) - Number(ell.getAttribute('rx')));
        const fg = parseRgb(getComputedStyle(act).color);
        const bg = parseRgb(getComputedStyle(head).backgroundColor);
        return { contrast: +ratio(fg, bg).toFixed(2), textRight, glowLeft };
      });
      assert.ok(lu.contrast >= 4.5, `Lucubration ${light}: active word contrast must be >= 4.5:1, got ${JSON.stringify(lu)}`);
      assert.ok(lu.glowLeft >= lu.textRight, `Lucubration ${light}: lamp glow edge must stay clear of active word: ${JSON.stringify(lu)}`);
    }

    // 4. Selvedge: blackletter (>= 26px) at 1920, text letter (never blackletter < 26px) at 1280
    await page.evaluate(() => { window.AX.userSetTheme('selvedge', { quiet: true }); window.AX.setLight('day'); });
    await page.waitForSelector('#rail-face svg.sv-bar-svg', { timeout: 8000 });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await settleFace(page);
    const svWide = await page.evaluate(() => {
      const cs = getComputedStyle(document.querySelector('#head .wordmark'));
      return { family: cs.fontFamily, size: parseFloat(cs.fontSize) };
    });
    assert.ok(svWide.size >= 26, `Selvedge at 1920 must keep blackletter >= 26px: ${JSON.stringify(svWide)}`);
    assert.ok(/Jacquard|Unifraktur/i.test(svWide.family), `Selvedge at 1920 should use blackletter display face: ${JSON.stringify(svWide)}`);
    await page.setViewportSize({ width: 1280, height: 800 });
    await settleFace(page);
    const svNarrow = await page.evaluate(() => {
      const cs = getComputedStyle(document.querySelector('#head .wordmark'));
      return { family: cs.fontFamily, size: parseFloat(cs.fontSize) };
    });
    assert.ok(!/Jacquard|Unifraktur/i.test(svNarrow.family), `Selvedge at 1280 must fall back to text letter instead of <26px blackletter: ${JSON.stringify(svNarrow)}`);
    await page.setViewportSize({ width: 1920, height: 1080 });

    // 5. All seven active indicators glide smoothly normally and stay still under reduced motion
    for (const theme of SEVEN) {
      await page.evaluate((th) => { window.AX.userSetTheme(th, { quiet: true }); }, theme);
      await page.waitForFunction(() => document.querySelector('#rail-face [class$="-bar-glide"]'), null, { timeout: 8000 });
      await settleFace(page);
      const normalDur = await page.evaluate(() => getComputedStyle(document.querySelector('#rail-face [class$="-bar-glide"]')).transitionDuration);
      assert.notEqual(normalDur, '0s', `${theme}: active indicator should glide softly on place change`);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const redDur = await page.evaluate(() => getComputedStyle(document.querySelector('#rail-face [class$="-bar-glide"]')).transitionDuration);
      assert.equal(redDur, '0s', `${theme}: active indicator must be still under reduced motion`);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
  });

  await runner.check('No line of any theme crosses any word in the bar (including flush-right continuation names)', async () => {
    // Visit a book and a chapter first so Reader and Studio show live flush-right continuation names in #places
    await page.evaluate((id) => window.AX.go('#reader/' + id), ch1);
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    await page.evaluate((id) => window.AX.go(`#studio/${id}/01`), msId);
    await page.waitForSelector('.writing-page .cm-content', { timeout: 15000 });
    await page.evaluate(() => window.AX.go('#library'));
    await page.waitForSelector('.page.library .shelf', { timeout: 15000 });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForFunction(() => [...document.querySelectorAll('#places .rail-resume:not([hidden])')].length >= 1, null, { timeout: 8000 });

    const checkNoCross = async (where) => {
      for (const theme of ALL_ELEVEN) {
        await page.evaluate((th) => { window.AX.userSetTheme(th, { quiet: true }); window.AX.setLight('day'); }, theme);
        await settleFace(page);
        const hits = await page.evaluate(() => {
          const head = document.getElementById('head');
          const svg = document.querySelector('#rail-face svg');
          if (!head || !svg) return [];
          const hr = head.getBoundingClientRect();
          const textBoxes = [];
          const collectText = (root) => {
            if (!root) return;
            const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            for (let n; (n = w.nextNode());) {
              if (!n.nodeValue?.trim()) continue;
              const p = n.parentElement;
              if (!p || p.closest('#rail-face, #skip, [hidden]')) continue;
              const cs = getComputedStyle(p);
              if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
              const pr = p.getBoundingClientRect();
              if (pr.width <= 1 || pr.height <= 1) continue;
              const rg = document.createRange();
              rg.selectNodeContents(n);
              const tr = rg.getBoundingClientRect();
              const left = Math.max(pr.left, tr.left);
              const right = Math.min(pr.right, tr.right);
              const top = Math.max(pr.top, tr.top);
              const bottom = Math.min(pr.bottom, tr.bottom);
              if (right - left > 2 && bottom - top > 2 && bottom <= hr.bottom + 1 && top >= hr.top - 1) {
                textBoxes.push({ text: n.nodeValue.trim().slice(0, 28), left, right, top, bottom });
              }
            }
          };
          collectText(head);
          const bad = [];
          const shapes = svg.querySelectorAll('line, path');
          for (const sh of shapes) {
            const cs = getComputedStyle(sh);
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
            const stroke = sh.getAttribute('stroke') || cs.stroke;
            if (!stroke || stroke === 'none') continue;
            const ctm = sh.getScreenCTM?.();
            if (!ctm) continue;
            let clipRect = null;
            const clipped = sh.closest('[clip-path]');
            if (clipped) {
              const m = clipped.getAttribute('clip-path')?.match(/#([^)]+)/);
              const cr = m && svg.querySelector(`#${m[1]} rect`);
              if (cr) clipRect = cr.getBoundingClientRect();
            }
            const len = typeof sh.getTotalLength === 'function' ? sh.getTotalLength() : 0;
            const steps = Math.max(4, Math.min(40, Math.ceil(len / 8)));
            for (let i = 0; i <= steps; i++) {
              const pt = sh.getPointAtLength(len * (i / steps));
              const sx = pt.x * ctm.a + pt.y * ctm.c + ctm.e;
              const sy = pt.x * ctm.b + pt.y * ctm.d + ctm.f;
              if (clipRect && (sx < clipRect.left || sx > clipRect.right || sy < clipRect.top || sy > clipRect.bottom)) continue;
              for (const tb of textBoxes) {
                if (sx > tb.left + 1 && sx < tb.right - 1 && sy > tb.top + 1 && sy < tb.bottom - 1) {
                  bad.push({ tag: sh.tagName, text: tb.text, sx: Math.round(sx - hr.left), sy: Math.round(sy - hr.top), boxL: Math.round(tb.left - hr.left), boxR: Math.round(tb.right - hr.left) });
                  break;
                }
              }
              if (bad.length >= 3) break;
            }
            if (bad.length >= 3) break;
          }
          return bad;
        });
        assert.deepEqual(hits, [], `${theme} (${where}): bar face line crossed text: ${JSON.stringify(hits)}`);
      }
    };

    await checkNoCross('Library with resumes');
    // Also verify Studio home where the active Studio row itself carries a flush-right continuation name
    await page.evaluate((id) => window.AX.go(`#studio/${id}/home`), msId);
    await page.waitForSelector('.page.studio-front', { timeout: 10000 });
    await checkNoCross('Studio home with active resume');
    await page.evaluate(() => window.AX.go('#library'));
    await page.waitForSelector('.page.library .shelf', { timeout: 10000 });
  });

  await runner.check('Nothing runs in #rail-face while folded in Reader, and forced-colors hides #rail-face', async () => {
    await page.evaluate(() => { window.AX.userSetTheme('proof', { quiet: true }); window.AX.setLight('night'); });
    await page.waitForSelector('#rail-face canvas.p-bar-face', { timeout: 8000 });
    await page.emulateMedia({ forcedColors: 'active' });
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('rail-face')).display), 'none', 'forced-colors must hide #rail-face');
    await page.emulateMedia({ forcedColors: 'none' });

    await page.evaluate((id) => window.AX.go('#reader/' + id), ch1);
    await page.waitForSelector('.book .blk', { timeout: 15000 });
    await page.waitForFunction(() => document.documentElement.dataset.railFolded === 'true' && !document.documentElement.dataset.railPeek);
    await page.waitForTimeout(150);

    await page.evaluate(() => {
      window.__faceMuts = 0;
      const face = document.getElementById('rail-face');
      window.__faceObs = new MutationObserver((list) => { window.__faceMuts += list.length; });
      window.__faceObs.observe(face, { childList: true, subtree: true, attributes: true });
      const orig = HTMLCanvasElement.prototype.getContext;
      window.__canvasDraws = 0;
      const c = face.querySelector('canvas');
      if (c) {
        const g = orig.call(c, '2d');
        const origClear = g.clearRect.bind(g);
        g.clearRect = (...args) => { window.__canvasDraws++; return origClear(...args); };
      }
    });

    // Scroll, mark a word, and resize/trigger archive change while folded: zero face work
    await page.evaluate(() => {
      const sc = document.querySelector('.page-run');
      if (sc) sc.scrollTop = 260;
    });
    const pos = await page.evaluate(() => {
      const p = document.querySelector('.book .column p.blk');
      const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) {
        const m = n.nodeValue?.match(/[A-Za-z]{5,}/);
        if (!m) continue;
        const rg = document.createRange();
        rg.setStart(n, m.index); rg.setEnd(n, m.index + m[0].length);
        const r = rg.getBoundingClientRect();
        if (r.width > 4 && r.height > 4) return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      }
      return null;
    });
    assert.ok(pos, 'expected visible word in Reader');
    await page.mouse.dblclick(pos.x, pos.y);
    await page.waitForSelector('.reading-host .selbar:not([hidden])', { timeout: 8000 });
    await page.locator('.reading-host .selbar button', { hasText: /^Mark$/i }).first().click();
    await page.waitForSelector('.book .column mark.hl', { timeout: 8000 });
    await page.waitForTimeout(220);

    const foldedWork = await page.evaluate(() => {
      window.__faceObs?.disconnect();
      return { muts: window.__faceMuts, canvasDraws: window.__canvasDraws };
    });
    assert.deepEqual(foldedWork, { muts: 0, canvasDraws: 0 }, `Folded Reader must do zero #rail-face work: ${JSON.stringify(foldedWork)}`);
  });

  assert.deepEqual(errors, [], `Unexpected page errors:\n${errors.join('\n')}`);
  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(true).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
