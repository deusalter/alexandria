#!/usr/bin/env node
// Progressive Proof: a book you do not have yet is a first pull in one ink and the one you choose is printed in both; by night
// the two inks never lie on each other as pink; a title has the room its plate leaves; the marks of the sheet and its colour
// bar keep clear of the bar that scrolls; beside its details a book is its picture alone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), srv = await startRealServer(), browser = await launchBrowser(), errors = [];
async function open(hash, light = 'day', size = [1280, 800]) {
  const c = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
  const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=${light}&nohint${hash}`); return p;
}
/** What each plate is printed with: how much of it is blue, vermilion, and both light inks on each other. */
const inks = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.st-book')].map((b) => {
  const c = b.querySelector('.p-plate'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = { blue: 0, red: 0, pink: 0 };
  for (let i = 0; i < d.length; i += 4) { const [r, g, z] = [d[i], d[i + 1], d[i + 2]]; if (r > 200 && z > 200 && g < 190) n.pink++; else if (z > r + 80) n.blue++; else if (r > z + 120) n.red++; }
  for (const k in n) n[k] = n[k] * 4 / d.length; return [b.id, { ...n, chosen: b.getAttribute('aria-selected') === 'true' }];
})));
const shelf = (p) => p.waitForSelector('.st-book .p-plate');

try {
  for (const light of ['day', 'night']) await runner.check(`ten classics by ${light}: first pulls, and the chosen one printed`, async () => {
    const p = await open('#library/classics', light); await shelf(p);
    const look = async () => { const all = Object.entries(await inks(p)); assert.ok(all.length > 9); for (const [id, n] of all) { assert.ok(n.blue > .02, id + ' is blank'); assert.ok(n.pink < .01, `${id} is pink: ${n.pink}`); assert.equal(n.red > .005, n.chosen, `${id}: ${JSON.stringify(n)}`); } return all.find(([, n]) => n.chosen)[0]; };
    const first = await look(); await p.locator('.shelf').focus(); await p.keyboard.press('ArrowRight');
    await p.waitForFunction((id) => document.querySelector('.st-book[aria-selected=true]')?.id !== id, first); assert.notEqual(await look(), first);
    await p.context().close();
  });
  await runner.check('a title stands on its own cover plate with no side label', async () => {
    const p = await open('#library/classics', 'day', [1540, 800]); await shelf(p); await p.evaluate(() => document.fonts.ready);
    const info = await p.evaluate(() => ({
      sideWords: document.querySelectorAll('.p-words').length,
      religio: [...document.querySelectorAll('.p-cov-title')].filter((t) => t.textContent === 'Religio Medici').map((t) => ({
        text: t.textContent,
        lines: (() => { const r = document.createRange(); r.selectNodeContents(t); return r.getClientRects().length; })(),
        inside: t.getBoundingClientRect().right <= t.closest('.p-face').getBoundingClientRect().right + 1,
      })),
    }));
    assert.equal(info.sideWords, 0, 'Proof must not render side labels beside covers');
    assert.equal(info.religio.length, 1, `expected Religio Medici cover plate: ${JSON.stringify(info)}`);
    assert.equal(info.religio[0].inside, true, `cover title overflowed cover face: ${JSON.stringify(info.religio[0])}`);
    await p.context().close();
  });
  const got = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub'), id = got?.work?.id || (await (await fetch(srv.baseUrl + '/api/works', { headers: srv.headers })).json().catch(() => ({}))).works?.[0]?.id;
  await runner.check('the marks and the colour bar keep clear of the bar that scrolls', async () => {
    for (const size of [[700, 800], [1280, 800], [1920, 1080]]) {
      const p = await open('#reader', 'day', size); await p.waitForSelector('.p-bar i');
      const { at, footOverlap } = await p.evaluate(() => {
        const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
        const regs = [...document.querySelectorAll('.p-reg')].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
        const footOverlap = foot ? regs.filter((r) => r.bottom > foot.top && r.top < foot.bottom).length : 0;
        const at = [...document.querySelectorAll('.p-bar, .p-reg')].map((e) => e.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left, innerWidth - r.right]);
        return { at, footOverlap };
      });
      assert.ok(at.length > 2);
      assert.equal(footOverlap, 0, `${size}: bottom registration mark overlaps Reader foot`);
      for (const r of at) assert.ok(Math.min(...r) >= 16, `${size}: ${r}`); await p.context().close();
    }
  });
  await runner.check('beside its details a book is its picture', async () => {
    const p = await open(`#library/${id}/details?edit=1`); await shelf(p); assert.equal(await p.locator('.p-words').count(), 0);
    assert.equal(await p.locator('.st-book').getAttribute('aria-label').then((x) => !!x), true); await p.context().close();
  });
  await runner.check('with one to four books Proof shows large cover-only bound volumes with readable cover plates', async () => {
    const p = await open('#library', 'night', [1920, 1080]); await shelf(p);
    await p.evaluate(() => document.fonts.ready);
    const few = await p.evaluate(() => {
      const t = document.querySelector('.p-cov-title'), a = document.querySelector('.p-cov-author'), pl = document.querySelector('.p-plate');
      return {
        sideWords: document.querySelectorAll('.p-words').length,
        px: t ? parseFloat(getComputedStyle(t).fontSize) : 0,
        authorPx: a ? parseFloat(getComputedStyle(a).fontSize) : 0,
        coverH: pl ? Math.round(pl.getBoundingClientRect().height) : 0,
        titleText: t?.textContent || '',
      };
    });
    assert.equal(few.sideWords, 0, 'small Proof library must not show side labels');
    assert.ok(few.coverH >= 260, `small library cover too small: ${JSON.stringify(few)}`);
    assert.ok(few.px >= 16 && few.px > few.authorPx, `small library cover title too small: ${JSON.stringify(few)}`);
    assert.ok(!few.titleText.includes('…'), `cover title must not truncate with ellipsis: ${JSON.stringify(few)}`);
    await p.context().close();
  });
  await runner.check('Departure Mono stays >= 13px with bars within 2px across 100/125/150/200%, primary actions use Proof cobalt, and other themes are untouched', async () => {
    for (const dpr of [1, 1.25, 1.5, 2]) {
      const c = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: dpr, reducedMotion: 'reduce' });
      await authenticateContext(c, srv);
      const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
      await p.waitForSelector('#to-search');
      await p.locator('#to-search').click();
      await p.waitForSelector('#finder:not([hidden]) input');
      await p.locator('#finder input').first().fill('Soundings');
      await p.waitForSelector('#finder .fi-go .primary');
      await p.evaluate(() => document.fonts.ready);
      const lib = await p.evaluate(() => {
        const act = getComputedStyle(document.querySelector('#finder .fi-go .primary'));
        return { actBg: act.backgroundColor, actFg: act.color, actPx: parseFloat(act.fontSize), actAdj: act.fontSizeAdjust };
      });
      assert.equal(lib.actBg, 'rgb(46, 64, 214)', `night primary press must be Proof cobalt: ${lib.actBg}`);
      assert.equal(lib.actFg, 'rgb(236, 234, 226)', `night primary press ink: ${lib.actFg}`);
      assert.equal(lib.actAdj, 'none');
      if (dpr === 1) assert.equal(lib.actPx, 22, `primary press at 100% snaps to 22px: ${lib.actPx}`);
      await p.evaluate(async () => { (await import('/ui/js/themes.js')).setLight('day', { quiet: true }); });
      const dayAct = await p.evaluate(() => {
        const act = getComputedStyle(document.querySelector('#finder .fi-go .primary'));
        return { bg: act.backgroundColor, fg: act.color };
      });
      assert.equal(dayAct.bg, 'rgb(43, 59, 217)', `day primary press must be Proof cobalt: ${dayAct.bg}`);
      assert.equal(dayAct.fg, 'rgb(244, 243, 238)', `day primary press ink: ${dayAct.fg}`);
      await p.keyboard.press('Escape');
      await p.waitForSelector('#finder', { state: 'hidden' });
      await p.evaluate(() => { location.hash = '#reader'; });
      await p.waitForSelector('.book .text-head .chap');
      await p.evaluate(() => document.fonts.ready);
      const bars = await p.evaluate(() => {
        const widths = () => ['#places', '#tools', '.read-foot .acts:not(.far)', '.read-foot .acts.far'].map((s) => document.querySelector(s)?.getBoundingClientRect().width || 0);
        const now = widths();
        const dmEls = [...document.querySelectorAll('body *')].filter((e) => {
          const r = e.getBoundingClientRect(); if (!r.width || !r.height) return false;
          const txt = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).join('');
          return txt && getComputedStyle(e).fontFamily.includes('Departure Mono');
        });
        const minPx = Math.min(...dmEls.map((e) => parseFloat(getComputedStyle(e).fontSize)));
        const navAdj = getComputedStyle(document.querySelector('#head .place')).fontSizeAdjust;
        const chapAdj = getComputedStyle(document.querySelector('.book .text-head .chap')).fontSizeAdjust;
        // Compare against un-snapped baseline (font-size-adjust: .47 with standard scale tokens)
        const base = document.createElement('style');
        base.textContent = '#head { font-size: var(--t-3) !important; font-size-adjust: .47 !important; } #head .place, #head .tool { font-size: inherit !important; font-size-adjust: inherit !important; } .read-foot button { font-size: var(--t-2) !important; font-size-adjust: .47 !important; }';
        document.head.append(base);
        const before = widths();
        base.remove();
        return { minPx, navAdj, chapAdj, diffs: now.map((w, i) => +(w - before[i]).toFixed(2)) };
      });
      assert.ok(bars.minPx >= 13, `dpr=${dpr}: pixel letter under 13px: ${bars.minPx}`);
      assert.equal(bars.navAdj, 'none', `dpr=${dpr}: nav font-size-adjust`);
      assert.equal(bars.chapAdj, 'none', `dpr=${dpr}: chap font-size-adjust`);
      assert.ok(bars.diffs.every((d) => d <= 2), `dpr=${dpr}: bar wider by >2px: ${JSON.stringify(bars.diffs)}`);
      // Check switching away to every other theme leaves zero Proof overrides behind
      if (dpr === 1) {
        await p.evaluate(() => { location.hash = '#library'; });
        await p.waitForSelector('#to-search');
        await p.locator('#to-search').click();
        await p.waitForSelector('#finder:not([hidden]) input');
        await p.locator('#finder input').first().fill('Soundings');
        await p.waitForSelector('#finder .fi-go .primary');
        const others = ['mordant', 'legenda', 'engine', 'fairsheet', 'glossa', 'habitus', 'lucubration', 'selvedge', 'tacet', 'zwischenraum'];
        for (const t of others) {
          await p.evaluate(async (name) => {
            await (await import('/ui/js/themes.js')).setTheme(name, { transient: true });
          }, t);
          await p.waitForFunction((name) => document.documentElement.dataset.theme === name, t);
          const check = await p.evaluate((name) => {
            const root = document.documentElement.style;
            const left = ['--pf-t1', '--pf-t2', '--pf-t3', '--pf-t4', '--pf-rt1', '--pf-rt2', '--pf-rt3'].filter((k) => root.getPropertyValue(k));
            const nav = getComputedStyle(document.querySelector('#head .place'));
            const act = getComputedStyle(document.querySelector('#finder .fi-go .primary'));
            return { name, left, navAdj: nav.fontSizeAdjust, actBg: act.backgroundColor };
          }, t);
          assert.deepEqual(check.left, [], `${t} kept Proof CSS variables`);
          assert.equal(check.navAdj, '0.47', `${t} lost font-size-adjust: ${check.navAdj}`);
          assert.notEqual(check.actBg, 'rgb(46, 64, 214)', `${t} took Proof night cobalt`);
          assert.notEqual(check.actBg, 'rgb(43, 59, 217)', `${t} took Proof day cobalt`);
        }
      }
      await c.close();
    }
  });
  await runner.check('by night empty-state and morning halftones never print pink where blue and vermilion meet', async () => {
    const p = await open('#errands', 'night', [1920, 1080]);
    await p.waitForSelector('canvas.no-proof');
    const checkCanvas = () => p.evaluate(() => {
      const all = [...document.querySelectorAll('canvas.no-proof')];
      let blue = 0, red = 0, pink = 0;
      for (const c of all) {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 200) continue;
          const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
          if (r > 200 && b > 200 && g < 190) pink++;
          else if (b > r + 60) blue++;
          else if (r > b + 100) red++;
        }
      }
      return { count: all.length, blue, red, pink };
    });
    const empty = await checkCanvas();
    assert.ok(empty.count > 0 && empty.blue > 100 && empty.red > 50, `empty-state halftone missing inks: ${JSON.stringify(empty)}`);
    assert.equal(empty.pink, 0, `empty-state night halftone printed pink: ${JSON.stringify(empty)}`);
    await p.evaluate(() => { location.hash = '#morning'; });
    await p.waitForSelector('.mn-month canvas.no-proof');
    await p.waitForTimeout(200);
    const morn = await checkCanvas();
    assert.ok(morn.count > 0 && morn.blue > 100 && morn.red > 50, `morning halftone missing inks: ${JSON.stringify(morn)}`);
    assert.equal(morn.pink, 0, `morning night halftone printed pink: ${JSON.stringify(morn)}`);
    await p.context().close();
  });
  await runner.check('the opening initial stands flush left and clear below, and short-title plates keep clear of the label above', async () => {
    const longPara = 'At North Breakwater, Aldous Fen paused beside the granite wall and examined the salt-warped ledger while the tide receded across the shingle. Nothing in the harbor moved except the pale lanterns reflected in the black water, and Bramwell waited by the slipway with a folded chart tucked beneath one arm. For three winters they had recorded every sounding along the eastern reach, trusting only the marks cut directly into stone where no storm could shift a fathom.';
    const shyPara = 'When the extraordinary circumstances surrounding the disappearance became clear he paused beside the granite wall and examined the salt-warped ledger while the tide receded across the shingle. Nothing in the harbor moved except the pale lanterns reflected in the black water, and Bramwell waited by the slipway with a folded chart tucked beneath one arm.';
    const longBook = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Winter Meridian', author: 'Harriet Oakhurst', chapters: [{ title: 'Chapter 1. First Watch', body: [longPara, longPara, longPara, longPara] }, { title: 'Chapter 2. The letter', body: [longPara, longPara, longPara, longPara] }, { title: 'Chapter 3. The letter', body: [shyPara, shyPara, shyPara, shyPara] }] }), 'meridian.epub');
    const msDir = path.join(srv.archiveDir, 'manuscripts', 'ms-letter');
    fs.mkdirSync(msDir, { recursive: true });
    fs.writeFileSync(path.join(msDir, '01-the-letter.md'), 'At dawn the tide fell away from the stone steps.\n', 'utf8');
    fs.writeFileSync(path.join(msDir, 'manuscript.json'), JSON.stringify({ id: 'ms-letter', title: 'The Salt Road', kind: 'novel', parts: [], chapters: [{ id: 'ms-letter/01', n: 1, title: 'The letter', file: '01-the-letter.md' }] }));
    const p = await open(`#reader/${longBook.texts[1]}`, 'night', [1920, 1080]);
    await p.waitForSelector('.book .blk.first.drop.own-letter');
    await p.locator('button.foot-pages:not(.foot-full)').first().click();
    await p.waitForSelector('.book.turned .blk.first.drop.own-letter');
    await p.waitForTimeout(200);
    const readerCheck = await p.evaluate(() => {
      const head = document.querySelector('.text-head'), at = head.getBoundingClientRect();
      const c = head.querySelector('canvas.pf-plates'), cr = c.getBoundingClientRect();
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, sx = c.width / cr.width, sy = c.height / cr.height;
      const chap = head.querySelector('.chap'), chapRect = chap.getBoundingClientRect();
      const chapNums = getComputedStyle(chap).fontVariantNumeric;
      let labelInk = 0;
      const lx0 = Math.max(0, Math.floor((chapRect.left - cr.left) * sx)), lx1 = Math.min(c.width, Math.ceil((chapRect.right - cr.left) * sx));
      const ly0 = Math.max(0, Math.floor((chapRect.top - cr.top) * sy)), ly1 = Math.min(c.height, Math.ceil((chapRect.bottom + 6 - cr.top) * sy));
      for (let y = ly0; y < ly1; y++) for (let x = lx0; x < lx1; x++) if (d[(y * c.width + x) * 4 + 3] > 20) labelInk++;
      const para = document.querySelector('.book p.first.drop'), walk = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
      const lineTops = []; let n;
      while ((n = walk.nextNode())) for (let i = 0; i < n.length; i++) if (/\p{L}/u.test(n.data[i])) {
        const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + 1); const r = rg.getBoundingClientRect();
        if (r.width && (!lineTops.length || Math.abs(lineTops.at(-1).top - r.top) > 10)) lineTops.push({ left: r.left, top: r.top });
      }
      const line1Top = lineTops[1]?.top ?? para.getBoundingClientRect().top, line6Top = lineTops[6]?.top ?? (line1Top + 185);
      // Check max word gap on line 1 beside the initial (no river wider than ~1.5x a normal space).
      const words1 = []; let wStart = null;
      const w2 = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
      while ((n = w2.nextNode())) if (!n.parentElement.closest('[data-x]')) for (let i = 0; i < n.length; i++) {
        if (/\s|\u00ad/.test(n.data[i])) { wStart = null; continue; }
        const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + 1); const r = rg.getBoundingClientRect();
        if (!r.width || Math.abs(r.top - line1Top) > 10 || r.left < at.left + 40) continue;
        if (wStart == null) words1.push({ l: r.left, r: r.right }); else words1.at(-1).r = Math.max(words1.at(-1).r, r.right);
        wStart = i;
      }
      const maxGap = words1.slice(1).reduce((m, w, i) => Math.max(m, w.l - words1[i].r), 0);
      const readPx = parseFloat(getComputedStyle(document.querySelector('.book')).getPropertyValue('--read')) || 20;
      let minX = Infinity, maxY = -Infinity;
      const iy0 = Math.max(0, Math.floor((line1Top - cr.top) * sy)), iy1 = Math.min(c.height, Math.ceil((line6Top + 6 - cr.top) * sy));
      for (let y = iy0; y < iy1; y++) for (let x = 0; x < Math.min(c.width, Math.ceil(160 * sx)); x++) if (d[(y * c.width + x) * 4 + 3] > 20) {
        const px = cr.left + x / sx, py = cr.top + y / sy;
        if (px < minX) minX = px;
        if (py > maxY) maxY = py;
      }
      const cleanText = [...para.childNodes].filter((x) => x.nodeType !== 1 || !x.matches('[data-x]')).map((x) => x.textContent).join('').replaceAll('\u00ad', '').replaceAll('\u00a0', ' ');
      return { leftOff: +(minX - at.left).toFixed(1), gapBelow: +(line6Top - maxY).toFixed(1), labelInk, chapNums, maxGap: +maxGap.toFixed(1), limit: +(readPx * .5).toFixed(1), exactText: cleanText.startsWith('At North Breakwater, Aldous Fen paused') };
    });
    assert.ok(Math.abs(readerCheck.leftOff) <= 2, `initial not flush left: ${JSON.stringify(readerCheck)}`);
    assert.ok(readerCheck.gapBelow >= 10, `initial too close to line below: ${JSON.stringify(readerCheck)}`);
    assert.equal(readerCheck.labelInk, 0, `title plate overlaps Reader chapter label: ${JSON.stringify(readerCheck)}`);
    assert.ok(readerCheck.chapNums.includes('lining-nums'), `uppercase chapter label must use lining-nums: ${readerCheck.chapNums}`);
    assert.ok(readerCheck.maxGap <= readerCheck.limit, `first line beside initial has wide gap: ${JSON.stringify(readerCheck)}`);
    assert.equal(readerCheck.exactText, true, 'paragraph text must remain unchanged');
    // Soft-hyphenated first-line break beside drop cap must also stay tight and preserve text.
    await p.evaluate((id) => { location.hash = `#reader/${id}`; }, longBook.texts[2]);
    await p.waitForSelector('.book.turned .blk.first.drop.own-letter');
    await p.setViewportSize({ width: 1550, height: 800 });
    await p.waitForTimeout(300);
    const shyCheck = await p.evaluate(() => {
      const head = document.querySelector('.text-head'), at = head.getBoundingClientRect();
      const para = document.querySelector('.book p.first.drop'), walk = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
      const lineTops = []; let n;
      while ((n = walk.nextNode())) if (!n.parentElement.closest('[data-x]')) for (let i = 0; i < n.length; i++) if (/\p{L}/u.test(n.data[i])) {
        const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + 1); const r = rg.getBoundingClientRect();
        if (r.width && (!lineTops.length || Math.abs(lineTops.at(-1).top - r.top) > 10)) lineTops.push({ top: r.top });
      }
      const line1Top = lineTops[1]?.top ?? para.getBoundingClientRect().top, words1 = []; let wStart = null;
      const w2 = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
      while ((n = w2.nextNode())) if (!n.parentElement.closest('[data-x]')) for (let i = 0; i < n.length; i++) {
        if (/\s|\u00ad/.test(n.data[i])) { wStart = null; continue; }
        const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + 1); const r = rg.getBoundingClientRect();
        if (!r.width || Math.abs(r.top - line1Top) > 10 || r.left < at.left + 40) continue;
        if (wStart == null) words1.push({ l: r.left, r: r.right }); else words1.at(-1).r = Math.max(words1.at(-1).r, r.right);
        wStart = i;
      }
      const maxGap = words1.slice(1).reduce((m, w, i) => Math.max(m, w.l - words1[i].r), 0);
      const readPx = parseFloat(getComputedStyle(document.querySelector('.book')).getPropertyValue('--read')) || 20;
      const cleanText = [...para.childNodes].filter((x) => x.nodeType !== 1 || !x.matches('[data-x]')).map((x) => x.textContent).join('').replaceAll('\u00ad', '').replaceAll('\u00a0', ' ');
      return { maxGap: +maxGap.toFixed(1), limit: +(readPx * .5).toFixed(1), exactText: cleanText.startsWith('When the extraordinary circumstances surrounding the disappearance became clear he paused') };
    });
    assert.ok(shyCheck.maxGap <= shyCheck.limit, `hyphenated first line beside initial has wide gap: ${JSON.stringify(shyCheck)}`);
    assert.equal(shyCheck.exactText, true, 'hyphenated drop-cap paragraph text must remain unchanged');
    await p.setViewportSize({ width: 1920, height: 1080 });
    await p.evaluate(() => { location.hash = '#studio/ms-letter/01'; });
    await p.waitForSelector('.ed-opens canvas.pf-plates');
    await p.waitForTimeout(200);
    const studioCheck = await p.evaluate(() => {
      const line = document.querySelector('.cm-line.ed-opening'), c = document.querySelector('.ed-opens canvas.pf-plates');
      const lr = line.getBoundingClientRect(), cr = c.getBoundingClientRect(), padTop = parseFloat(getComputedStyle(line).paddingTop) || 0;
      const u = parseFloat(getComputedStyle(document.querySelector('.writing-page')).getPropertyValue('--u')) || 1;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, sx = c.width / cr.width, sy = c.height / cr.height;
      const ly0 = Math.max(0, Math.floor((lr.top + padTop - cr.top) * sy)), ly1 = Math.min(c.height, Math.ceil((lr.top + padTop + 24 * u - cr.top) * sy));
      const lx0 = Math.max(0, Math.floor((lr.left - cr.left) * sx)), lx1 = Math.min(c.width, Math.ceil((lr.left + 120 * u - cr.left) * sx));
      let ink = 0; for (let y = ly0; y < ly1; y++) for (let x = lx0; x < lx1; x++) if (d[(y * c.width + x) * 4 + 3] > 20) ink++;
      return { ink, labelNums: getComputedStyle(line, '::before').fontVariantNumeric };
    });
    assert.equal(studioCheck.ink, 0, `title plate overlaps Studio CHAPTER 1 label: ${studioCheck.ink}`);
    assert.ok(studioCheck.labelNums.includes('lining-nums'), `Studio uppercase chapter label must use lining-nums: ${studioCheck.labelNums}`);
    await p.context().close();
  });
  await runner.check('sheets carry lighter stock with a veil behind Contents, none behind Type, whole-sentence samples, inset Contents numbers, and a quiet night fore-edge', async () => {
    const para = 'At North Breakwater, Aldous Fen paused beside the granite wall and examined the salt-warped ledger while the tide receded across the shingle. Across the sound the signal-house kept its watch through the long January darkness, recording every brigantine in a narrow ledger bound in oiled canvas beside the brass chronometer.';
    const longBook = createSampleEpub({
      title: 'The Winter Meridian', author: 'Harriet Oakhurst',
      chapters: Array.from({ length: 14 }, (_, i) => ({ title: `Chapter ${i + 1}. Sounding ${i + 1}`, body: Array(16).fill(para) })),
    });
    const imported = await importEpubApi(srv.baseUrl, longBook, 'meridian-sheets.epub');
    srv._sheetsTextId = imported.texts[1];
    await fetch(srv.baseUrl + '/api/state', {
      method: 'PATCH', headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: 'proof', light: 'night', type: { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: true, numbers: false } }),
    });
    const p = await open(`#reader/${imported.texts[1]}`, 'night', [1920, 1080]);
    await p.waitForSelector('.book .blk');
    if (!await p.evaluate(() => document.querySelector('.book')?.classList.contains('turned'))) {
      await p.locator('button.foot-pages:not(.foot-full)').first().click();
      await p.waitForSelector('.book.turned .blk');
    }
    await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(200);
    const fore = await p.evaluate(() => {
      const s = document.querySelector('.leaf-stack.right');
      return s ? { w: s.getBoundingClientRect().width, bg: getComputedStyle(s).backgroundImage } : null;
    });
    assert.ok(fore && fore.w > 0 && fore.bg.includes('rgb(22, 24, 30)') && fore.bg.includes('rgb(9, 10, 13)'), `quiet night fore-edge expected: ${JSON.stringify(fore)}`);
    // Type sheet: distinct lighter stock, NO veil over the page, sample starts on a whole sentence
    await p.keyboard.press('y');
    await p.waitForSelector('.type-sheet:not([hidden]) .face-option b');
    const typeCheck = await p.evaluate(() => {
      const host = document.querySelector('.reading-host'), sheet = document.querySelector('.type-sheet');
      const pageBg = getComputedStyle(document.body).backgroundColor, sheetBg = getComputedStyle(sheet).backgroundColor;
      const veil = getComputedStyle(host, '::after').content;
      const sample = document.querySelector('.type-sheet .face-option b')?.textContent?.trim() || '';
      return { pageBg, sheetBg, veil, sample };
    });
    assert.notEqual(typeCheck.sheetBg, typeCheck.pageBg, `Type sheet must use lighter stock: ${JSON.stringify(typeCheck)}`);
    assert.equal(typeCheck.veil, 'none', `Type sheet must not veil the page behind: ${JSON.stringify(typeCheck)}`);
    assert.ok(/^(At North Breakwater|Across the sound)/.test(typeCheck.sample), `Type sample must start at a sentence beginning: ${JSON.stringify(typeCheck.sample)}`);
    await p.keyboard.press('Escape');
    await p.waitForSelector('.type-sheet', { state: 'hidden' });
    // Contents at 1920 then 1280: veil steps back (half as strong at 1280), numbers inset >= 20px, current-row bar at 0px
    await p.keyboard.press('c');
    await p.waitForSelector('.page-panel:not([hidden]) .pp-n');
    const veilWide = await p.evaluate(() => getComputedStyle(document.querySelector('.reading-host'), '::after').backgroundColor);
    await p.setViewportSize({ width: 1280, height: 800 });
    await p.waitForTimeout(200);
    const contents1280 = await p.evaluate(() => {
      const host = document.querySelector('.reading-host'), panel = document.querySelector('.page-panel');
      const veil = getComputedStyle(host, '::after').backgroundColor;
      const ten = [...panel.querySelectorAll('.pp-n')].find((x) => x.textContent.trim() === '10');
      const here = panel.querySelector('.pp-row.here');
      return {
        panelBg: getComputedStyle(panel).backgroundColor,
        pageBg: getComputedStyle(document.body).backgroundColor,
        veil,
        tenLeft: ten ? Math.round(ten.getBoundingClientRect().left) : -1,
        hereLeft: here ? Math.round(here.getBoundingClientRect().left) : -1,
      };
    });
    assert.notEqual(contents1280.panelBg, contents1280.pageBg, 'Contents sheet must differ from page ground');
    assert.ok(veilWide.includes('0.5') && contents1280.veil.includes('0.25'), `veil must halve at 1280: wide=${veilWide} narrow=${contents1280.veil}`);
    assert.ok(Math.abs(contents1280.tenLeft - 24) <= 1, `Contents number "10" must sit at 24px inset at 1280: ${JSON.stringify(contents1280)}`);
    assert.equal(contents1280.hereLeft, 0, `current-row bar stays at left edge: ${JSON.stringify(contents1280)}`);
    await p.context().close();
    await fetch(srv.baseUrl + '/api/state', {
      method: 'PATCH', headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: { turned: false } }),
    });
  });
  await runner.check('Search in a book and Studio Find drop no veil in Proof (night and day), keep matches lit with the chosen one stronger, and remember the last search', async () => {
    for (const mode of ['night', 'day']) {
      await fetch(srv.baseUrl + '/api/state', {
        method: 'PATCH', headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: 'proof', light: mode, type: { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: true, numbers: false } }),
      });
      const p = await open(`#reader/${srv._sheetsTextId}`, mode, [1920, 1080]);
      await p.waitForSelector('.book .blk');
      if (!await p.evaluate(() => document.querySelector('.book')?.classList.contains('turned'))) {
        await p.locator('button.foot-pages:not(.foot-full)').first().click();
        await p.waitForSelector('.book.turned .blk');
      }

      // Contents keeps the veil; Search drops no veil
      await p.keyboard.press('c');
      await p.waitForSelector('.page-panel:not([hidden])');
      const contentsVeil = await p.evaluate(() => getComputedStyle(document.querySelector('.reading-host'), '::after').content);
      assert.notEqual(contentsVeil, 'none', `Contents must keep veil in Proof ${mode}`);
      await p.keyboard.press('Escape');
      await p.waitForSelector('.page-panel', { state: 'hidden' });

      await p.keyboard.press('f');
      await p.waitForSelector('.page-panel:not([hidden]) .pp-find');
      const searchVeil = await p.evaluate(() => getComputedStyle(document.querySelector('.reading-host'), '::after').content);
      assert.equal(searchVeil, 'none', `Reader Search must drop no veil in Proof ${mode}`);

      // Search for a repeated word ("ledger"), scroll down list, click a hit -> stays lit (all + chosen stronger)
      await p.fill('.pp-find', 'ledger');
      await p.waitForSelector('.page-panel .pp-row.words');
      const picked = await p.evaluate(() => {
        const list = document.querySelector('.page-panel .pp-list');
        const rows = [...document.querySelectorAll('.page-panel .pp-row.words')];
        const idx = Math.min(rows.length - 1, 6);
        rows[idx].scrollIntoView({ block: 'center' });
        const scrollTop = list.scrollTop;
        return { idx, count: rows.length, scrollTop };
      });
      assert.ok(picked.count >= 2, `expected repeated search hits, got ${picked.count}`);
      await p.locator('.page-panel .pp-row.words').nth(picked.idx).click();
      await p.waitForSelector('.page-panel', { state: 'hidden' });
      const litAfter = await p.evaluate(() => ({
        find: CSS.highlights?.get('page-find')?.size || 0,
        here: CSS.highlights?.get('page-find-here')?.size || 0,
      }));
      assert.ok(litAfter.here === 1, `chosen hit must stay lit in page-find-here (${mode}): ${JSON.stringify(litAfter)}`);
      assert.ok(litAfter.find >= 1, `other hits on spread must stay lit in page-find (${mode}): ${JSON.stringify(litAfter)}`);

      // Pressing Escape clears both highlights
      await p.keyboard.press('Escape');
      await p.waitForTimeout(100);
      const litAfterEsc = await p.evaluate(() => ({
        find: CSS.highlights?.get('page-find')?.size || 0,
        here: CSS.highlights?.get('page-find-here')?.size || 0,
      }));
      assert.deepEqual(litAfterEsc, { find: 0, here: 0 }, `Escape must clear search highlights (${mode})`);

      // Reopening Search shows the last query and restores the list position & chosen row
      await p.keyboard.press('f');
      await p.waitForSelector('.page-panel:not([hidden]) .pp-row.words');
      const restored = await p.evaluate(() => {
        const inp = document.querySelector('.page-panel .pp-find');
        const list = document.querySelector('.page-panel .pp-list');
        const sel = [...document.querySelectorAll('.page-panel .pp-row.words')].findIndex((r) => r.getAttribute('aria-selected') === 'true');
        return { value: inp?.value, scrollTop: list?.scrollTop, sel };
      });
      assert.equal(restored.value, 'ledger', `Search must reopen with last query (${mode})`);
      assert.equal(restored.sel, picked.idx, `Search must restore selected hit (${mode}): ${JSON.stringify(restored)} vs ${JSON.stringify(picked)}`);
      if (picked.scrollTop > 0) assert.ok(Math.abs(restored.scrollTop - picked.scrollTop) <= 4, `Search must restore list scroll (${mode}): got ${restored.scrollTop} expected ~${picked.scrollTop}`);

      // Pick a hit again, then turn the page -> clears highlights
      await p.locator('.page-panel .pp-row.words').first().click();
      await p.waitForSelector('.page-panel', { state: 'hidden' });
      const litBeforeTurn = await p.evaluate(() => (CSS.highlights?.get('page-find-here')?.size || 0) + (CSS.highlights?.get('page-find')?.size || 0));
      assert.ok(litBeforeTurn >= 1, `hit should be lit before page turn (${mode})`);
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(250);
      const litAfterTurn = await p.evaluate(() => ({
        find: CSS.highlights?.get('page-find')?.size || 0,
        here: CSS.highlights?.get('page-find-here')?.size || 0,
      }));
      assert.deepEqual(litAfterTurn, { find: 0, here: 0 }, `turning the page must clear search highlights (${mode})`);

      // Studio: Contents drops no veil when it stands clear in the margin (1920), dims only when narrow enough to lie over the page, and Find never veils
      await p.evaluate(() => { location.hash = '#studio/ms-letter/01'; });
      await p.waitForSelector('.cm-content');
      await p.locator('.read-foot button').filter({ hasText: /^Contents$/ }).click();
      await p.waitForSelector('.desk-panel.pp-toc:not([hidden])');
      const studioContentsWideVeil = await p.evaluate(() => getComputedStyle(document.querySelector('.desk-host'), '::after').content);
      assert.equal(studioContentsWideVeil, 'none', `Studio Contents in free margin must drop no veil in Proof ${mode}`);
      await p.setViewportSize({ width: 620, height: 800 });
      await p.waitForFunction(() => document.querySelector('.desk-host')?.classList.contains('panel-over'));
      const studioContentsNarrowVeil = await p.evaluate(() => getComputedStyle(document.querySelector('.desk-host'), '::after').content);
      assert.notEqual(studioContentsNarrowVeil, 'none', `Studio Contents lying over narrow page must keep veil in Proof ${mode}`);
      await p.setViewportSize({ width: 1920, height: 1080 });
      await p.keyboard.press('Escape');
      await p.waitForSelector('.desk-panel.pp-toc', { state: 'hidden' });
      await p.locator('.read-foot button').filter({ hasText: /^Find$/ }).click();
      await p.waitForSelector('.desk-panel[aria-label="Find"]:not([hidden])');
      const studioFindVeil = await p.evaluate(() => getComputedStyle(document.querySelector('.desk-host'), '::after').content);
      assert.equal(studioFindVeil, 'none', `Studio Find must drop no veil in Proof ${mode}`);
      await p.context().close();
    }
    await fetch(srv.baseUrl + '/api/state', {
      method: 'PATCH', headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: { turned: false } }),
    });
  });
  await runner.check('Reader selection bar in Proof night belongs to the dark sheets with crisp contrast, leaving Proof day unchanged', async () => {
    const readBar = async (mode) => {
      const p = await open(`#reader/${srv._sheetsTextId}`, mode, [1920, 1080]);
      await p.waitForSelector('.book .blk');
      await p.evaluate(async () => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const b = [...document.querySelectorAll('.book .blk')].find((el) => el._text && el._text.length > 20);
        const r = rangeOf(b, 0, 12);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      });
      await p.waitForSelector('.reading-host .selbar:not([hidden])');
      const info = await p.evaluate(() => {
        const bar = document.querySelector('.reading-host .selbar');
        const btn = bar.querySelector('button');
        const cs = getComputedStyle(bar), bcs = getComputedStyle(btn);
        const parse = (s) => s.match(/\d+/g).map(Number).slice(0, 3);
        const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
        const bg = parse(cs.backgroundColor), fg = parse(bcs.color);
        const l1 = Math.max(lum(bg), lum(fg)), l2 = Math.min(lum(bg), lum(fg));
        return { bg, fg, border: cs.borderTopWidth, ratio: (l1 + 0.05) / (l2 + 0.05) };
      });
      await p.context().close();
      return info;
    };
    const night = await readBar('night');
    assert.deepEqual(night.bg, [27, 29, 37], `Proof night selbar must use dark sheet stock: ${JSON.stringify(night)}`);
    assert.equal(night.border, '1px', `Proof night selbar must carry sheet edge border: ${JSON.stringify(night)}`);
    assert.ok(night.ratio >= 10, `Proof night selbar contrast must stay >= 10:1, got ${night.ratio.toFixed(2)}`);
    const day = await readBar('day');
    assert.ok(day.bg[0] < 60 && day.ratio >= 10, `Proof day selbar stays dark ink on proof stock: ${JSON.stringify(day)}`);
  });
  await runner.check('primary actions such as Search Open use Proof cobalt by night and day without affecting other themes', async () => {
    const p = await open('#library', 'night', [1920, 1080]);
    await p.locator('#to-search').click();
    await p.waitForSelector('#finder:not([hidden]) input');
    await p.locator('#finder input').first().fill('Breakwater');
    await p.waitForSelector('#finder .fi-go .primary');
    const night = await p.evaluate(() => {
      const cs = getComputedStyle(document.querySelector('#finder .fi-go .primary'));
      return { bg: cs.backgroundColor, fg: cs.color };
    });
    assert.equal(night.bg, 'rgb(46, 64, 214)', `night primary press must be Proof cobalt: ${night.bg}`);
    assert.equal(night.fg, 'rgb(236, 234, 226)', `night primary press ink: ${night.fg}`);
    await p.evaluate(async () => { (await import('/ui/js/themes.js')).setLight('day', { quiet: true }); });
    const day = await p.evaluate(() => {
      const cs = getComputedStyle(document.querySelector('#finder .fi-go .primary'));
      return { bg: cs.backgroundColor, fg: cs.color };
    });
    assert.equal(day.bg, 'rgb(43, 59, 217)', `day primary press must be Proof cobalt: ${day.bg}`);
    assert.equal(day.fg, 'rgb(244, 243, 238)', `day primary press ink: ${day.fg}`);
    await p.evaluate(async () => { await (await import('/ui/js/themes.js')).setTheme('mordant', { quiet: true }); });
    await p.waitForFunction(() => document.documentElement.dataset.theme === 'mordant' && getComputedStyle(document.querySelector('#finder .fi-go .primary')).backgroundColor !== 'rgb(43, 59, 217)');
    const mordant = await p.evaluate(() => getComputedStyle(document.querySelector('#finder .fi-go .primary')).backgroundColor);
    assert.notEqual(mordant, 'rgb(43, 59, 217)', 'Mordant must not inherit Proof cobalt');
    await p.context().close();
  });

  await runner.check('cached shelf plates match fresh pulls pixel-for-pixel across sort, light, size, and cover change, and stay bounded', async () => {
    const p = await open('#library', 'night', [1280, 800]);
    await shelf(p);
    await p.waitForTimeout(150);
    const snap = () => p.evaluate((wid) => {
      const c = document.querySelector(`#book-${CSS.escape(wid)} .p-plate`);
      return c ? { w: c.width, h: c.height, url: c.toDataURL() } : null;
    }, id);
    const freshNight = await snap();
    assert.ok(freshNight && freshNight.w > 20, 'missing plate on initial night shelf');
    const sizeAfterFirst = await p.evaluate(async () => (await import('/ui/themes/proof/theme.js')).plateCacheSize());
    assert.ok(sizeAfterFirst > 0 && sizeAfterFirst <= 240, `unexpected cache size: ${sizeAfterFirst}`);

    // Re-draw via Library sort change -> cache hit must be pixel-for-pixel identical
    await p.evaluate(async () => { (await import('/ui/js/router.js')).redraw(); });
    await shelf(p);
    await p.waitForTimeout(100);
    const cachedNight = await snap();
    assert.equal(cachedNight.url, freshNight.url, 'cached night plate differs from fresh pull');

    // Clear cache and re-draw -> fresh pull must also be pixel-for-pixel identical
    await p.evaluate(async () => {
      (await import('/ui/themes/proof/theme.js')).clearPlateCache();
      (await import('/ui/js/router.js')).redraw();
    });
    await shelf(p);
    await p.waitForTimeout(100);
    const freshAgain = await snap();
    assert.equal(freshAgain.url, freshNight.url, 're-pulled plate differs from cached plate');

    // Switch night -> day: pixels must update and match a fresh day pull
    await p.evaluate(async () => {
      const { setLight } = await import('/ui/js/themes.js');
      setLight('day');
    });
    await p.waitForTimeout(150);
    const cachedDay = await snap();
    assert.notEqual(cachedDay.url, freshNight.url, 'day plate stayed stuck on night pixels');
    await p.evaluate(async () => {
      (await import('/ui/themes/proof/theme.js')).clearPlateCache();
      (await import('/ui/js/router.js')).redraw();
    });
    await shelf(p);
    await p.waitForTimeout(100);
    const freshDay = await snap();
    assert.equal(cachedDay.url, freshDay.url, 'cached day plate differs from fresh day pull');

    // Resize viewport: plate dimensions & pixels must update
    await p.setViewportSize({ width: 1920, height: 1080 });
    await p.waitForTimeout(250);
    const bigDay = await snap();
    assert.ok(bigDay.w !== cachedDay.w || bigDay.h !== cachedDay.h, `plate did not resize at 1920x1080: ${JSON.stringify([cachedDay.w, cachedDay.h, bigDay.w, bigDay.h])}`);

    // Upload a brand-new cover image and call newCover -> plate must update (not serve stale cache)
    const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEklEQVR4nGP4z8AARwzEcIIBAH/8AwH5V/2eAAAAAElFTkSuQmCC', 'base64');
    const up = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(id)}/cover`, {
      method: 'PUT', headers: { ...srv.headers, 'Content-Type': 'image/png' }, body: png1,
    });
    assert.ok(up.ok, 'cover upload failed');
    const { work: updatedWork } = await up.json();
    await p.evaluate(async ({ wid, cover }) => {
      const { A, newCover } = await import('/ui/js/archive.js');
      const w = A.get(wid);
      if (w) { w.cover = cover; w.binding = 'picture'; w.coverLost = false; newCover(w); }
      (await import('/ui/js/router.js')).redraw();
    }, { wid: id, cover: updatedWork.cover });
    await shelf(p);
    await p.waitForTimeout(250);
    const withCover = await snap();
    assert.notEqual(withCover.url, bigDay.url, 'cover change served stale plate from cache');
    const finalSize = await p.evaluate(async () => (await import('/ui/themes/proof/theme.js')).plateCacheSize());
    assert.ok(finalSize > 0 && finalSize <= 240, `plate cache exceeded bound: ${finalSize}`);
    await p.context().close();
  });

  await runner.check('Proof small shelf: one very long word breaks or shrinks inside its own cover plate without shrinking neighbouring covers', async () => {
    const fewSrv = await startRealServer();
    try {
      await importEpubApi(fewSrv.baseUrl, createSampleEpub({ title: 'A Short Treatise on Sea Soundings', author: 'A. Bellamy' }), 'soundings.epub');
      await importEpubApi(fewSrv.baseUrl, createSampleEpub({ title: 'Moby-Dick', author: 'H. Melville' }), 'moby.epub');
      const measureShelf = async (light, size) => {
        const c = await browser.newContext({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce' });
        await authenticateContext(c, fewSrv);
        const p = await c.newPage();
        p.on('pageerror', (e) => errors.push(e.message));
        await p.goto(`${fewSrv.baseUrl}/ui/index.html?theme=proof&light=${light}&nohint#library`);
        await shelf(p);
        await p.evaluate(() => document.fonts.ready);
        const books = await p.evaluate(() => [...document.querySelectorAll('.st-book')].map((b) => {
          const t = b.querySelector('.p-cov-title'), a = b.querySelector('.p-cov-author'), band = b.querySelector('.p-cover-band');
          return {
            title: t?.textContent?.trim() || '',
            titlePx: t ? parseFloat(getComputedStyle(t).fontSize) : 0,
            authorPx: a ? parseFloat(getComputedStyle(a).fontSize) : 0,
            overflowX: band && t ? t.getBoundingClientRect().right - band.getBoundingClientRect().right : 0,
          };
        }));
        await c.close();
        return books;
      };
      await importEpubApi(fewSrv.baseUrl, createSampleEpub({ title: 'Über die Brücke zur Donaudampfschifffahrtsgesellschaft und weiter hinaus in die Nacht', author: 'K. Lindemann' }), 'longword.epub');
      for (const [light, size] of [['night', [1920, 1080]], ['day', [1280, 800]]]) {
        const books = await measureShelf(light, size);
        assert.equal(books.length, 3, `expected 3 books on Proof shelf (${size})`);
        for (const b of books) {
          assert.ok(b.titlePx >= 12, `title shrank below 12px (${size}): ${JSON.stringify(b)}`);
          assert.ok(b.overflowX <= 2, `long-word title must not overflow its cover plate (${size}): ${JSON.stringify(b)}`);
          assert.ok(!b.title.includes('…'), `cover title must not use ellipsis (${size}): ${JSON.stringify(b)}`);
        }
        const normal = books.filter((b) => !b.title.includes('Donaudampf'));
        assert.ok(normal.every((b) => b.titlePx > b.authorPx && b.titlePx >= (size[0] >= 1920 ? 18 : 14)),
          `neighbouring covers must keep larger title type (${size}): ${JSON.stringify(books)}`);
      }
    } finally {
      await fewSrv.stop(true);
    }
  });

  await runner.check('Reader Search restores veil when cleared, wheel in Scrolled mode clears lit hits, and leaving removes page-find-here', async () => {
    await fetch(srv.baseUrl + '/api/state', {
      method: 'PATCH', headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: 'proof', light: 'night', type: { size: 20, leading: 1.56, chars: 66, edge: 'even', turned: false, numbers: false } }),
    });
    const p = await open(`#reader/${srv._sheetsTextId}`, 'night', [1920, 1080]);
    await p.waitForSelector('.book .blk');

    // Open Search (no veil), type "ledger" (no veil), clear input -> veil comes back with Contents/tabs
    await p.keyboard.press('f');
    await p.waitForSelector('.page-panel:not([hidden]) .pp-find');
    await p.fill('.pp-find', 'ledger');
    await p.waitForSelector('.page-panel .pp-row.words');
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.reading-host'), '::after').content), 'none', 'Search with query has no veil');
    await p.fill('.pp-find', '');
    await p.waitForFunction(() => !document.querySelector('.page-panel')?.classList.contains('pp-searching'));
    assert.notEqual(await p.evaluate(() => getComputedStyle(document.querySelector('.reading-host'), '::after').content), 'none', 'Emptying Search must restore Proof veil');

    // Search in Scrolled mode, click a hit -> lit; scroll with wheel -> clears both highlights
    await p.fill('.pp-find', 'ledger');
    await p.waitForSelector('.page-panel .pp-row.words');
    await p.locator('.page-panel .pp-row.words').first().click();
    await p.waitForSelector('.page-panel', { state: 'hidden' });
    const litBefore = await p.evaluate(() => ({ find: CSS.highlights?.get('page-find')?.size || 0, here: CSS.highlights?.get('page-find-here')?.size || 0 }));
    assert.ok(litBefore.here === 1 && litBefore.find >= 1, `expected lit search hits in Scrolled mode: ${JSON.stringify(litBefore)}`);
    await p.mouse.move(960, 500);
    await p.mouse.wheel(0, 900);
    await p.waitForTimeout(150);
    const litAfterWheel = await p.evaluate(() => ({ find: CSS.highlights?.get('page-find')?.size || 0, here: CSS.highlights?.get('page-find-here')?.size || 0 }));
    assert.deepEqual(litAfterWheel, { find: 0, here: 0 }, `wheel scroll in Scrolled mode must clear search highlights: ${JSON.stringify(litAfterWheel)}`);

    // Light again, then leave the book -> both page-find and page-find-here are deleted from CSS.highlights
    await p.keyboard.press('f');
    await p.waitForSelector('.page-panel:not([hidden]) .pp-row.words');
    await p.locator('.page-panel .pp-row.words').first().click();
    await p.waitForSelector('.page-panel', { state: 'hidden' });
    await p.evaluate(() => { location.hash = '#library'; });
    await p.waitForSelector('.page.library');
    const leftover = await p.evaluate(() => ({
      hasFind: CSS.highlights?.has('page-find') || false,
      hasHere: CSS.highlights?.has('page-find-here') || false,
    }));
    assert.deepEqual(leftover, { hasFind: false, hasHere: false }, `leaving Reader must delete both search highlights: ${JSON.stringify(leftover)}`);
    await p.context().close();
  });

  await runner.check('Type sheet keeps its Proof paper, full-book position, and face specimens while sliding away', async () => {
    const c = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'no-preference' });
    await authenticateContext(c, srv);
    const p = await c.newPage();
    p.setDefaultTimeout(20000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${srv._sheetsTextId}`);
    await p.waitForSelector('.book .blk');
    if (!await p.evaluate(() => document.querySelector('.reading-host')?.classList.contains('full-book'))) {
      await p.locator('button.foot-pages:not(.foot-full)').first().click();
      await p.waitForSelector('.reading-host.full-book .book.turned .blk');
    }
    await p.keyboard.press('y');
    await p.waitForSelector('.type-sheet:not([hidden]) .face-option');
    await p.waitForTimeout(260);
    const result = await p.evaluate(async () => {
      const sheet = document.querySelector('.type-sheet');
      const openBg = getComputedStyle(sheet).backgroundColor;
      const openTop = getComputedStyle(sheet).top;
      const openFaces = sheet.querySelectorAll('.face-option').length;
      sheet.querySelector('.type-top .ov-close').click();
      const closingHidden = sheet.hidden;
      const closingBg = getComputedStyle(sheet).backgroundColor;
      const closingTop = getComputedStyle(sheet).top;
      const closingFaces = sheet.querySelectorAll('.face-option').length;
      await new Promise((r) => setTimeout(r, 360));
      const afterFaces = sheet.querySelectorAll('.face-option').length;
      return { openBg, openTop, openFaces, closingHidden, closingBg, closingTop, closingFaces, afterFaces };
    });
    assert.equal(result.closingHidden, true, 'Type sheet should begin closing immediately');
    assert.equal(result.closingBg, result.openBg, `Type sheet lost Proof paper while sliding away: ${JSON.stringify(result)}`);
    assert.equal(result.closingTop, result.openTop, `Type sheet jumped vertically while sliding away: ${JSON.stringify(result)}`);
    assert.equal(result.closingFaces, result.openFaces, `Type sheet emptied its faces before finishing slide-out: ${JSON.stringify(result)}`);
    assert.equal(result.afterFaces, 0, `Type sheet must clean up leaving faces after exit completes: ${JSON.stringify(result)}`);
    await c.close();
  });

  await runner.check('dithered covers and screens align to whole device pixels at 1x, 1.25x, 1.5x and 2x', async () => {
    for (const dpr of [1, 1.25, 1.5, 2]) {
      const c = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: dpr });
      await authenticateContext(c, srv);
      const p = await c.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`);
      await p.waitForSelector('canvas.p-plate');
      const plates = await p.evaluate(() => {
        const d = window.devicePixelRatio || 1;
        return [...document.querySelectorAll('canvas.p-plate')].slice(0, 6).map((el) => {
          const r = el.getBoundingClientRect();
          const sx = (r.width * d) / el.width, sy = (r.height * d) / el.height;
          return { w: el.width, h: el.height, sx: +sx.toFixed(4), sy: +sy.toFixed(4), offX: +Math.abs(sx - Math.round(sx)).toFixed(4), offY: +Math.abs(sy - Math.round(sy)).toFixed(4) };
        });
      });
      assert.ok(plates.length > 0, `no covers drawn at dpr ${dpr}`);
      for (const pl of plates) {
        assert.ok(pl.offX < 0.02 && pl.offY < 0.02, `cover plate fractional dot at dpr ${dpr}: ${JSON.stringify(pl)}`);
      }
      await p.evaluate(() => { location.hash = '#errands'; });
      await p.waitForSelector('canvas.no-proof');
      const screenDot = await p.evaluate(() => {
        const d = window.devicePixelRatio || 1, el = document.querySelector('canvas.no-proof'), r = el.getBoundingClientRect();
        const sx = (r.width * d) / el.width, sy = (r.height * d) / el.height;
        return { sx: +sx.toFixed(4), sy: +sy.toFixed(4), offX: +Math.abs(sx - Math.round(sx)).toFixed(4), offY: +Math.abs(sy - Math.round(sy)).toFixed(4) };
      });
      assert.ok(screenDot.offX < 0.02 && screenDot.offY < 0.02, `no-proof screen fractional dot at dpr ${dpr}: ${JSON.stringify(screenDot)}`);
      await c.close();
    }
  });

  await runner.check('Search sheet and Graph Find carry Proof sheet stock by day and night', async () => {
    for (const [light, wantBg] of [['day', 'rgb(244, 243, 238)'], ['night', 'rgb(27, 29, 37)']]) {
      const p = await open('#library', light, [1440, 900]);
      await p.waitForSelector('#to-search');
      await p.keyboard.press('Control+k');
      await p.waitForSelector('#finder:not([hidden]) .fi-sheet');
      const bg = await p.evaluate(() => getComputedStyle(document.querySelector('#finder .fi-sheet')).backgroundColor);
      assert.equal(bg, wantBg, `Proof ${light} Search sheet stock: ${bg}`);
      await p.context().close();
    }
  });

  await runner.check('Proof Library renders bound books with page-proportional thickness, spine hinge, halftone shadows, crisp square edges, and stationary hit-boxes', async () => {
    const corpus = await (await fetch(`${srv.baseUrl}/api/corpus.js`, { headers: srv.headers })).text();
    const inject = `;(() => { const A = ALEXANDRIA, one = A.works[0], get = A.get;
      const extra = [
        { ...one, id: 'w-thin-essay', title: 'Short Essay on Salt', short: 'Short Essay on Salt', author: 'A. Reed', authorSort: 'Reed', pages: 60, spineMm: 6, heightMm: 185, progress: 0.4, status: 'reading' },
        { ...one, id: 'w-long-novel', title: 'Long Novel of the North Sea', short: 'Long Novel of the North Sea', author: 'B. Marsh', authorSort: 'Marsh', pages: 820, spineMm: 48, heightMm: 235, progress: 1, status: 'read' },
        { ...one, id: 'w-read-status', title: 'Finished Charts', short: 'Finished Charts', author: 'C. Gale', authorSort: 'Gale', pages: 210, spineMm: 18, heightMm: 210, progress: 0.5, status: 'read' },
      ];
      A.works.push(...extra);
      A.get = (id) => extra.find((w) => w.id === id) || get(id);
    })();`;
    const c = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await authenticateContext(c, srv);
    const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/api/corpus.js*', (r) => r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: corpus + inject }));
    await p.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#library`, { waitUntil: 'load' });
    await shelf(p);
    await p.waitForSelector('#book-w-thin-essay .p-pages');
    await p.waitForSelector('#book-w-long-novel .p-pages');

    const info = await p.evaluate(() => {
      const measure = (id) => {
        const b = document.getElementById('book-' + id);
        const pg = b.querySelector('.p-pages'), hd = b.querySelector('.p-head'), hg = b.querySelector('.p-hinge'), cs = b.querySelector('.p-cast');
        const face = b.querySelector('.p-face');
        return {
          hasParts: Boolean(pg && hd && hg && cs && face),
          hasRibbon: Boolean(b.querySelector('.p-ribbon')),
          pagesW: pg ? pg.getBoundingClientRect().width : 0,
          headH: hd ? hd.getBoundingClientRect().height : 0,
          radius: [b, face, pg, hd, cs].map((e) => getComputedStyle(e).borderRadius),
          filter: [b, face, pg, hd, cs].map((e) => getComputedStyle(e).filter),
          box: b.getBoundingClientRect(),
        };
      };
      return {
        thin: measure('w-thin-essay'),
        thick: measure('w-long-novel'),
        readOnly: measure('w-read-status'),
        rails: document.querySelectorAll('.p-rail').length,
        hasMs: Boolean(document.querySelector('.p-vol.is-ms')),
      };
    });
    assert.equal(info.thin.hasParts, true, 'thin book missing bound parts');
    assert.equal(info.thick.hasParts, true, 'thick book missing bound parts');
    assert.equal(info.thin.hasRibbon, true, 'book in progress should show reading ribbon');
    assert.equal(info.thick.hasRibbon, false, 'finished book (progress 1) must not show reading ribbon');
    assert.equal(info.readOnly.hasRibbon, false, 'book marked read must not show reading ribbon');
    assert.ok(info.rails >= 1, 'shelf rows should carry a galley rail');
    assert.ok(info.thick.pagesW >= info.thin.pagesW + 8, `long novel must be visibly thicker than short essay: thick=${info.thick.pagesW} thin=${info.thin.pagesW}`);
    assert.ok(info.thick.headH > info.thin.headH, `long novel head-edge must be deeper than short essay: thick=${info.thick.headH} thin=${info.thin.headH}`);
    assert.ok([...info.thin.radius, ...info.thick.radius].every((r) => r === '0px'), 'no rounded corners on Proof books');
    assert.ok([...info.thin.filter, ...info.thick.filter].every((f) => f === 'none'), 'no blur filter on Proof books');

    // First click selects and opens the details flap without leaving Library; clicking another book does not shift its hit-box under the pointer.
    await p.locator('#book-w-thin-essay').click();
    await p.waitForSelector('#book-w-thin-essay[aria-selected=true]');
    await p.waitForSelector('.lib-flap:not([hidden])');
    const beforeSelect = await p.evaluate(() => {
      const b = document.getElementById('book-w-long-novel');
      const r = b.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, pagesW: b.querySelector('.p-pages').getBoundingClientRect().width };
    });
    await p.locator('#book-w-long-novel').click();
    await p.waitForSelector('#book-w-long-novel[aria-selected=true]');
    await p.waitForTimeout(200);
    const afterSelect = await p.evaluate(() => {
      const b = document.getElementById('book-w-long-novel');
      const r = b.getBoundingClientRect();
      const cropsAfterPos = getComputedStyle(b.querySelector('.p-crops'), '::after').backgroundPosition.split(',').map((s) => s.trim());
      return {
        hash: location.hash,
        x: r.x, y: r.y, w: r.width, h: r.height,
        pagesW: b.querySelector('.p-pages').getBoundingClientRect().width,
        cropsVisible: getComputedStyle(b.querySelector('.p-crops')).display !== 'none',
        cropsAfterPos,
      };
    });
    assert.equal(afterSelect.hash, '#library', 'first click must stay in Library');
    assert.equal(afterSelect.cropsVisible, true, 'chosen book shows registration crop brackets');
    assert.equal(afterSelect.cropsAfterPos[2], afterSelect.cropsAfterPos[3],
      `bottom-right crop bracket strokes must meet cleanly: ${JSON.stringify(afterSelect.cropsAfterPos)}`);
    assert.ok(afterSelect.pagesW > beforeSelect.pagesW, `chosen book should open slightly toward you: ${afterSelect.pagesW} vs ${beforeSelect.pagesW}`);
    assert.ok(Math.abs(afterSelect.x - beforeSelect.x) <= 1 && Math.abs(afterSelect.y - beforeSelect.y) <= 1, `book hit-box moved under pointer: ${JSON.stringify(beforeSelect)} -> ${JSON.stringify(afterSelect)}`);
    await p.context().close();
  });

  await runner.check('no page threw an error', async () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
