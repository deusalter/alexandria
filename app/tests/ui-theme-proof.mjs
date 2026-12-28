#!/usr/bin/env node
// Progressive Proof: a book you do not have yet is a first pull in one ink and the one you choose is printed in both; by night
// the two inks never lie on each other as pink; a title has the room its plate leaves; the marks of the sheet and its colour
// bar keep clear of the bar that scrolls; beside its details a book is its picture alone.
import assert from 'node:assert/strict';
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
const shelf = (p) => p.waitForSelector('.st-book[aria-selected=true] .p-plate');

try {
  for (const light of ['day', 'night']) await runner.check(`ten classics by ${light}: first pulls, and the chosen one printed`, async () => {
    const p = await open('#library/classics', light); await shelf(p);
    const look = async () => { const all = Object.entries(await inks(p)); assert.ok(all.length > 9); for (const [id, n] of all) { assert.ok(n.blue > .02, id + ' is blank'); assert.ok(n.pink < .01, `${id} is pink: ${n.pink}`); assert.equal(n.red > .005, n.chosen, `${id}: ${JSON.stringify(n)}`); } return all.find(([, n]) => n.chosen)[0]; };
    const first = await look(); await p.locator('.shelf').focus(); await p.keyboard.press('ArrowRight');
    await p.waitForFunction((id) => document.querySelector('.st-book[aria-selected=true]')?.id !== id, first); assert.notEqual(await look(), first);
    await p.context().close();
  });
  await runner.check('a title has the room its plate leaves', async () => {
    const p = await open('#library/classics'); await shelf(p); await p.evaluate(() => document.fonts.ready);
    const lines = await p.evaluate(() => [...document.querySelectorAll('.p-title')].filter((t) => t.textContent === 'Religio Medici').map((t) => { const r = document.createRange(); r.selectNodeContents(t); return r.getClientRects().length; })); assert.deepEqual(lines, [1]);
    await p.context().close();
  });
  const got = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub'), id = got?.work?.id || (await (await fetch(srv.baseUrl + '/api/works', { headers: srv.headers })).json().catch(() => ({}))).works?.[0]?.id;
  await runner.check('the marks and the colour bar keep clear of the bar that scrolls', async () => {
    for (const size of [[700, 800], [1280, 800], [1920, 1080]]) {
      const p = await open('#reader', 'day', size); await p.waitForSelector('.p-bar i');
      const at = await p.evaluate(() => [...document.querySelectorAll('.p-bar, .p-reg')].map((e) => e.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left, innerWidth - r.right])); assert.ok(at.length > 2);
      for (const r of at) assert.ok(Math.min(...r) >= 16, `${size}: ${r}`); await p.context().close();
    }
  });
  await runner.check('beside its details a book is its picture', async () => {
    const p = await open(`#library/${id}/details`); await shelf(p); assert.equal(await p.locator('.p-words').count(), 0);
    assert.equal(await p.locator('.st-book').getAttribute('aria-label').then((x) => !!x), true); await p.context().close();
  });
  await runner.check('sheets carry lighter stock with a veil behind Contents, none behind Type, whole-sentence samples, inset Contents numbers, and a quiet night fore-edge', async () => {
    const para = 'At North Breakwater, Aldous Fen paused beside the granite wall and examined the salt-warped ledger while the tide receded across the shingle. Across the sound the signal-house kept its watch through the long January darkness, recording every brigantine in a narrow ledger bound in oiled canvas beside the brass chronometer.';
    const longBook = createSampleEpub({
      title: 'The Winter Meridian', author: 'Harriet Oakhurst',
      chapters: Array.from({ length: 14 }, (_, i) => ({ title: `Chapter ${i + 1}. Sounding ${i + 1}`, body: Array(16).fill(para) })),
    });
    const imported = await importEpubApi(srv.baseUrl, longBook, 'meridian-sheets.epub', srv.token);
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
    assert.ok(contents1280.tenLeft >= 20, `Contents number "10" must be inset at 1280: ${JSON.stringify(contents1280)}`);
    assert.equal(contents1280.hereLeft, 0, `current-row bar stays at left edge: ${JSON.stringify(contents1280)}`);
    await p.context().close();
  });
  await runner.check('no page threw an error', async () => assert.deepEqual(errors, []));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
