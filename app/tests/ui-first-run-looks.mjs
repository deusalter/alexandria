#!/usr/bin/env node
// An empty archive: how the guide and the ten classics it offers look before they are yours, in every theme, by day and by night.
import { ALL_THEMES, authenticateContext } from './ui-harness.mjs';
import { act, firstRunSuite, ok, settled, ten } from './helpers/first-run.mjs';

await firstRunSuite(async ({ check, srv, browser, pageErrors, open }) => {
/** What a book nobody knows is drawn with, where a theme draws one: these are only outlines. */
const OUTLINES = { habitus: '.hb-sp:not(:has(.hb-k))', selvedge: '.sv-outline', fairsheet: '.fs-isle.guessed', tacet: '.t-note .offered' };
  for (const [theme, size] of [['mordant', [1280, 800]], ['proof', [1280, 800]], ['tacet', [1920, 1080]]]) await check(`the guide and ten books, all in sight, in ${theme} at ${size.join('×')}`, async () => {
    const page = await open(theme, size), books = await ten(page); ok(await books.count() === 11, `${await books.count()} books`); ok(/^The Guide/.test(await page.locator('.lib-title').innerText()) && await act(page).innerText() === 'Read', 'the guide does not come first');
    const bad = await page.evaluate(() => { const S = document.querySelector('.shelf').getBoundingClientRect(), out = [];
      for (const b of document.querySelectorAll('.shelf [role=option]')) { const r = b.getBoundingClientRect(); if (r.top < S.top - 1 || r.bottom > S.bottom + 1 || r.right > innerWidth) out.push(b.textContent); if (b.scrollWidth > b.clientWidth + 2 && !b.querySelector('.m-spine')) out.push('cut: ' + b.textContent); }
      for (const b of document.querySelectorAll('.lib-hand button, .lib-hand a')) if (b.getBoundingClientRect().bottom > innerHeight) out.push('out of sight: ' + b.textContent);
      return out; });
    ok(!bad.length, bad.join('; ')); ok(await page.locator('.primary').count() === 1 && await page.locator('.primary').innerText() === 'Add your own', 'one thing stands out: your own books'); await page.close();
  });

  await check('in every theme they are drawn as they would stand there, faint, and the chosen one in full', async () => {
    const page = await open('mordant', [1280, 800]), wrong = [], one = { habitus: '.hb-body svg', proof: '.p-plate', fairsheet: '.fs-isle', selvedge: '.sv-silk', tacet: '.t-note' }; await ten(page);
    for (const theme of ALL_THEMES.filter((t) => !['mordant', 'glossa'].includes(t))) {
      await page.evaluate((t) => window.AX.userSetTheme(t, { quiet: true }), theme); await page.waitForFunction((t) => document.documentElement.dataset.theme === t && document.querySelector('.shelf .st-book[aria-selected=true]'), theme); await settled(page);
      if (theme === 'legenda') await page.waitForFunction(() => [...document.querySelectorAll('.shelf .st-book')].every((b) => /data:image\/png/.test(getComputedStyle(b).backgroundImage))); // the first visible books have their ink
      const s = await page.evaluate(([sel, outlines]) => { const all = [...document.querySelectorAll('.shelf .st-book')], strong = (b) => getComputedStyle(b.querySelector(sel) || b).opacity + (b.querySelector('.land') ? getComputedStyle(b.querySelector('.fs-isle > .land:not(.islet)')).fill : ''), look = (b) => { const c = getComputedStyle(b); return c.backgroundColor + c.backgroundImage; }; return { bare: document.querySelectorAll('.shelf .unknown').length + document.querySelectorAll(outlines).length, drawn: sel ? all.filter((b) => b.querySelector(sel)).length : all.length, full: sel ? all.filter((b) => strong(b) === strong(all.find((x) => x.getAttribute('aria-selected') === 'true'))).length : 1, kinds: new Set(all.map(look)).size }; }, [one[theme], Object.values(OUTLINES).join()]);
      if (s.bare || s.drawn !== 11 || s.full !== (theme === 'proof' ? 11 : 1) || /* there a thin print, not a faint one: ui-theme-proof */ (!one[theme] && s.kinds < (theme === 'legenda' ? 3 : 4) /* there by its beast: ui-legenda */)) wrong.push(theme + ' ' + JSON.stringify(s));
    }
    ok(!wrong.length, wrong.join('; ')); await page.close();
  });

  await check('the title on a light cloth can be read, faint, looked at and chosen, by day and by night; a book nobody knows has an outline', async () => {
    const page = await open('mordant', [1280, 800]), wrong = []; await ten(page);
    // The colour of the letters against what is most of the spine.
    const reads = async (el) => { const shot = (await el.screenshot()).toString('base64'); return el.evaluate(async (el, shot) => { const m = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), (x) => x.charCodeAt(0))])), c = new OffscreenCanvas(m.width, m.height).getContext('2d'), light = (r, g, b) => [r, g, b].map((v) => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0); c.drawImage(m, 0, 0);
      const d = c.getImageData(m.width * .2, m.height * .1, m.width * .6, m.height * .8).data, all = []; for (let i = 0; i < d.length; i += 4) all.push(light(d[i], d[i + 1], d[i + 2])); const ink = light(...getComputedStyle(el.querySelector('.st-spine') || el).color.match(/[\d.]+/g).slice(0, 3).map(Number)), ground = all.sort((a, b) => a - b)[all.length >> 1]; return (Math.max(ink, ground) + .05) / (Math.min(ink, ground) + .05); }, shot); };
    for (const theme of ['lucubration', 'zwischenraum', 'engine']) for (const light of ['night', 'day']) {
      await page.evaluate((t) => { window.AX.userSetTheme(t, { quiet: true }); }, theme); await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme); // a look comes when it is chosen
      await page.evaluate((l) => { if (document.documentElement.dataset.light !== l) window.AX.toggleLight(); }, light); await page.waitForFunction((l) => document.documentElement.dataset.light === l, light);
      for (const title of ['Walden', 'Phaedrus']) { const el = page.locator('.shelf .st-book').filter({ hasText: title }), at = {}; await page.locator('.shelf .st-book').first().click(); await page.mouse.move(2, 2); await settled(page); at.faint = await reads(el); await el.hover(); await settled(page); at.hovered = await reads(el); await el.click(); await page.mouse.move(2, 2); await settled(page); at.chosen = await reads(el); for (const [k, v] of Object.entries(at)) if (v < 4.4) wrong.push(`${theme} by ${light}: ${title} ${k} ${v.toFixed(2)}`); }
    }
    await page.evaluate(() => window.AX.userSetTheme('proof', { quiet: true })); await page.waitForSelector('.shelf .p-plate'); const line = await page.evaluate(() => { const b = document.querySelector('.shelf .st-book:not([aria-selected=true])'); b.classList.add('unknown'); const s = getComputedStyle(b.querySelector('.p-plate')); return s.outlineStyle + s.opacity; }); if (line !== 'dashed1') wrong.push('proof: a book nobody knows ' + line);
    ok(!wrong.length, wrong.join('; ')); await page.close();
  });

  await check('of a book nobody knows there is only an outline, chosen or not', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }), wrong = []; await authenticateContext(page.context(), srv); page.setDefaultTimeout(8000); page.on('pageerror', (e) => pageErrors.push('outlines: ' + e.message));
    await page.route('**/api/starters', async (r) => { if (r.request().method() !== 'GET') return r.continue(); const was = await r.fetch(), got = await was.json(); for (const b of [...got.books, got.guide]) delete b?.pages; await r.fulfill({ response: was, json: got }); });
    await page.goto(srv.baseUrl + '/ui/index.html?theme=habitus&light=day&nohint', { waitUntil: 'load' }); await ten(page);
    for (const [theme, at] of Object.entries(OUTLINES)) {
      await page.evaluate((t) => window.AX.userSetTheme(t, { quiet: true }), theme); await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
      await page.waitForFunction((at) => document.querySelectorAll('.shelf .st-book.unknown').length === 11 && [...document.querySelectorAll('.shelf .st-book')].every((b) => b.querySelector(at)), at, { timeout: 4000 }).catch(() => wrong.push(theme));
    }
    ok(!wrong.length, wrong.join(', ')); await page.close();
  });
});
