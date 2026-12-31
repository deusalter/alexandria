#!/usr/bin/env node
// The bar and Settings (docs/design/frame.md): the bar fits every window in every theme and says the same words,
// every command has one key and is listed, and what you choose in Settings is still chosen when you come back.
import fs from 'node:fs';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, createSampleEpub, importEpubApi, pressShortcut, waitForCondition, REPO_ROOT, dressAll } from './ui-harness.mjs';
import { brokenWords } from './narrow.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const themes = fs.readdirSync(path.join(REPO_ROOT, 'app', 'ui', 'themes'));
const [srv, browser] = await Promise.all([startRealServer(), launchBrowser()]), pageErrors = [];
const open = async (page, hash, query = '') => { await page.goto(`${srv.baseUrl}/ui/index.html?nohint${query}${hash}`, { waitUntil: 'load' }); await page.waitForSelector('#main .page'); };
const saved = async () => { const d = await (await fetch(`${srv.baseUrl}/api/state`, { headers: srv.headers })).json(); return d.state || d; };
const worn = (page) => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, light: document.documentElement.dataset.light }));

try {
  await importEpubApi(srv.baseUrl, createSampleEpub());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  await authenticateContext(ctx, srv);
  // A theme with its own faces: only its name in the page would be measured in the letters of the one before.
  await ctx.addInitScript(() => { window.putOn = async (t) => { const { wear } = await import('/ui/js/themes.js'); wear(t, document.documentElement.dataset.light); document.body.getBoundingClientRect(); await document.fonts.ready; }; });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await open(page, '#library', '&theme=mordant&light=day');

  await runner.check('the bar says the same eight words in every theme, whole and on one line, from 900 to 2560 wide', async () => {
    await open(page, '#library', '&nav=top&theme=mordant&light=day');
    await dressAll(page);
    for (const width of [900, 1024, 1280, 1920, 2560]) {
      await page.setViewportSize({ width, height: 800 });
      const wrong = await page.evaluate(async (list) => {
        const out = [], head = document.getElementById('head'), html = document.documentElement;
        for (const t of list) {
          await putOn(t); dispatchEvent(new Event('resize')); await new Promise((r) => requestAnimationFrame(r));
          const words = [...head.querySelectorAll('.place, .tool:not([hidden])')], said = words.map((w) => w.textContent.trim()).join(' | ');
          if (said !== 'Library | Reader | Studio | Notes | Graph | Search | Ask | Settings') out.push(`${t}: ${said}`);
          const wide = [...head.querySelectorAll('.place')].filter((w, i, all) => i && w.getBoundingClientRect().left > all[i - 1].getBoundingClientRect().right + 2).map((w) => w.textContent);
          if (wide.join() !== 'Graph') out.push(`${t}: a wider space before ${wide.join(' and ') || 'nothing'}`);
          const between = (a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().right;
          if (between(words[4], words[5]) < 1.3 * between(words[2], words[3])) out.push(`${t}: Search is ${Math.round(between(words[4], words[5]))} from Graph`);
          if (head.scrollWidth > head.clientWidth) out.push(`${t} is ${head.scrollWidth} wide`);
          words.forEach((w, i) => { const r = w.getBoundingClientRect(), n = words[i + 1] && words[i + 1].getBoundingClientRect(); if (r.height < 28 || w.scrollWidth > w.clientWidth + 1 || r.right > innerWidth || (n && n.left < r.right - 1)) out.push(`${t}: ${w.textContent}`); });
        }
        await putOn('mordant'); return out;
      }, themes);
      ok(!wrong.length, `at ${width}: ${wrong.join(', ')}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('in the smallest windows the bar stands on two lines, no higher, inside the margins, and is not in small print', async () => {
    for (const width of [600, 700, 799]) {
      await page.setViewportSize({ width, height: 800 });
      const wrong = await page.evaluate(async (list) => {
        const out = [], head = document.getElementById('head'), html = document.documentElement, was = html.dataset.theme, box = (e) => e.getBoundingClientRect();
        for (const t of list) {
          await putOn(t); dispatchEvent(new Event('resize')); await new Promise((r) => requestAnimationFrame(r));
          const css = getComputedStyle(head), left = parseFloat(css.paddingLeft), right = head.clientWidth - parseFloat(css.paddingRight), pad = (e) => parseFloat(getComputedStyle(e).paddingRight);
          const places = [...head.querySelectorAll('.place')], tools = [...head.querySelectorAll('.tool:not([hidden])')], mark = head.querySelector('.wordmark');
          if (places.length !== 5 || tools.length !== 3) out.push(`${t}: ${places.length} places, ${tools.length} tools`);
          for (const line of [[mark, ...tools], places]) line.forEach((e, i) => {
            const r = box(e), n = line[i + 1] && box(line[i + 1]), inset = e === mark ? 0 : pad(e);
            if (r.height < 20 || r.top < -1 || r.bottom > 65 || r.left + inset < left - 1 || r.right - inset > right + 1 || (n && n.left < r.right - 1)) out.push(`${t}: ${e.textContent.trim()} ${Math.round(r.left)} to ${Math.round(r.right)}, ${Math.round(r.top)} to ${Math.round(r.bottom)}`);
          });
          const add = document.querySelector('.lib-do'); if (add && box(add).right > right + 1) out.push(`${t}: Add books ends at ${Math.round(box(add).right)}`);
          if (box(places[0]).top < box(tools[0]).bottom - 1) out.push(t + ': the lines lie over one another');
          if (box(head).height > 65 || parseFloat(getComputedStyle(places[0]).fontSize) < 15) out.push(`${t}: ${box(head).height} high, in ${getComputedStyle(places[0]).fontSize}`);
        }
        await putOn(was); return out;
      }, themes);
      ok(!wrong.length, `at ${width}: ${wrong.slice(0, 8).join('; ')}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('in a small window what is read aloud and what is not saved stand in the bar beside the rest, and its name gives way to them', async () => {
    const wrong = []; for (const width of [600, 800, 880]) { await page.setViewportSize({ width, height: 800 });
    wrong.push(...(await page.evaluate(async (list) => {
      const out = [], html = document.documentElement, was = html.dataset.theme, id = (x) => document.getElementById(x), head = id('head'), heard = id('heard'), unsent = id('unsent'), box = (e) => e.getBoundingClientRect(), kept = [heard, unsent].map((e) => [e, e.hidden, [...e.childNodes]]);
      const tool = (words, name = '') => Object.assign(document.createElement('button'), { className: 'tool ' + name, textContent: words });
      for (const both of [false, true]) for (const t of list) {
        await putOn(t); heard.replaceChildren(tool('A Voyage to the Northern Ice, in Two Parts', 'heard-name'), ...(innerWidth < 800 ? ['Pause'] : ['Go on', 'Stop']).map((w) => tool(w))); heard.hidden = false; unsent.textContent = 'Not saved'; unsent.hidden = !both;
        dispatchEvent(new Event('resize')); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const css = getComputedStyle(head), left = parseFloat(css.paddingLeft), right = head.clientWidth - parseFloat(css.paddingRight), mark = head.querySelector('.wordmark'), line = [mark, ...head.querySelectorAll('#tools .tool')].filter((e) => e.checkVisibility()), last = line.at(-1);
        line.forEach((e, i) => { const r = box(e), n = line[i + 1] && box(line[i + 1]); if (n && n.left < r.right - 1) out.push(`${t}: ${e.textContent.trim()} runs into ${line[i + 1].textContent.trim()}`); });
        if (box(last).right - parseFloat(getComputedStyle(last).paddingRight) > right + 1 || box(line[0]).left < left - parseFloat(getComputedStyle(line[0]).paddingLeft) - 1) out.push(`${t}: from ${Math.round(box(line[0]).left)} to ${Math.round(box(last).right)} of ${Math.round(right)}`);
      }
      for (const [e, hidden, nodes] of kept) { e.replaceChildren(...nodes); e.hidden = hidden; } await putOn(was); dispatchEvent(new Event('resize')); return out;
    }, themes)).map((w) => `${width}: ${w}`)); }
    await page.setViewportSize({ width: 1280, height: 800 }); ok(!wrong.length, wrong.slice(0, 8).join('; '));
  });

  await runner.check('in a small window Settings has its parts in a row, and no word is broken or cut in any theme', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page, '#settings/look'); const wrong = []; // how a card grows is not what is looked at
    for (const width of [600, 800]) for (const t of themes) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((t) => window.AX.userSetTheme(t), t); await page.waitForFunction((t) => document.querySelector(`.look[data-id="${t}"][aria-checked=true]`), t); await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => !document.querySelector('.look[aria-checked=true]').getAnimations().length);
      const cut = await page.evaluate(() => { const card = document.querySelector('.look-lectern') || document.querySelector('.look[aria-checked=true]'), name = card.querySelector('.look-in b'), g = document.createRange(); g.selectNodeContents(name); const r = g.getBoundingClientRect(), nav = [...document.querySelectorAll('.set-nav a')].map((e) => Math.round(e.getBoundingClientRect().top)); return [r.right > card.getBoundingClientRect().right && 'its name is cut', new Set(nav).size > 1 && 'the parts are not in a row'].filter(Boolean); });
      wrong.push(...[...cut, ...await brokenWords(page, '.set-nav'), ...await brokenWords(page, '.set-part .set-lines')].map((w) => `${t} at ${width}: ${w}`));
    }
    await page.setViewportSize({ width: 600, height: 800 }); await page.emulateMedia({ forcedColors: 'active' });
    const [line, system] = await page.evaluate(() => { const e = document.createElement('i'); e.style.cssText = 'background: Highlight; forced-color-adjust: none'; document.body.append(e); const c = getComputedStyle(e).backgroundColor; e.remove(); return [getComputedStyle(document.querySelector('.set-nav a.on'), '::after').backgroundColor, c]; }); if (line !== system) wrong.push(`in high contrast the open part is marked in ${line}, not ${system}`);
    await page.emulateMedia({ forcedColors: null, reducedMotion: null }); await page.evaluate(() => window.AX.userSetTheme('mordant')); await page.setViewportSize({ width: 1280, height: 800 }); await open(page, '#library'); ok(!wrong.length, wrong.join('; '));
  });

  await runner.check('in the smallest window the translator of a book is named whole inside the flap', async () => {
    await page.setViewportSize({ width: 600, height: 800 });
    const firstId = await page.evaluate(async () => { const { A } = await import('/ui/js/archive.js'); A.works.forEach((w) => Object.assign(w, { author: 'Dante Alighieri', translator: 'Henry Wadsworth Longfellow' })); return A.works[0].id; });
    const seen = [];
    for (const t of themes) {
      await page.evaluate((t) => { window.AX.userSetTheme(t); location.hash = '#settings/look'; }, t); await page.waitForSelector('.page.settings'); await page.evaluate((id) => { location.hash = '#library/' + id; }, firstId); await page.waitForSelector('.page.library .lib-flap .lib-by'); await page.evaluate(() => document.fonts.ready);
      seen.push(await page.evaluate((t) => {
        const by = document.querySelector('.lib-flap .lib-by'), flap = document.querySelector('.lib-flap');
        const box = by.getBoundingClientRect(), fb = flap.getBoundingClientRect();
        const whole = by.textContent.includes('Dante Alighieri') && by.textContent.includes('Henry Wadsworth Longfellow') && box.right <= fb.right + 2 && by.scrollWidth <= by.clientWidth + 2;
        return `${t}: ${whole ? 'whole' : 'cut'}`;
      }, t));
    }
    await page.evaluate(() => window.AX.userSetTheme('mordant')); await page.setViewportSize({ width: 1280, height: 800 }); await open(page, '#library'); ok(seen.every((x) => / whole$/.test(x)), seen.join('; '));
  });

  await runner.check('what agents changed is said in the bar beside everything else, and Step back can be pressed, at every width in every theme', async () => {
    await open(page, '#library', '&nav=top&theme=mordant&light=day');
    const direct = (list) => page.evaluate((l) => window.alexandria.direct(l), list), by = (agent, verb, params, target = { surface: 'library' }) => ({ agent, verb, target, params, reason: 'Because.' });
    const steps = [[by('claude', 'library.order', { by: 'author' })], [by('codex', 'tokens.tune', { leading: 1.7 }, {})], [by('antigravity', 'tokens.tune', { size: 21 }, {})]];
    for (const some of steps) {
      await direct(some);
      await page.setViewportSize({ width: 620, height: 800 });
      const cut = await page.evaluate(async () => { for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r)); return [...document.querySelectorAll('.tool, #stamp > *')].filter((e) => e.offsetWidth).filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth || !e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }).map((e) => e.textContent); }); // the bar fits itself with the frame after the window's new size
      ok(!cut.length, `in a narrow window these are out of reach: ${cut.join(', ')}`);
      await dressAll(page);
      for (const width of [900, 1024, 1280, 1920]) {
        await page.setViewportSize({ width, height: 800 });
        const wrong = await page.evaluate(async (list) => {
          const out = [], head = document.getElementById('head'), html = document.documentElement, was = html.dataset.theme;
          for (const t of list) {
            await putOn(t); dispatchEvent(new Event('resize')); await new Promise((r) => requestAnimationFrame(r));
            const all = [...head.querySelectorAll('.place, #stamp > *, .tool')].filter((e) => e.offsetWidth), box = (e) => e.getBoundingClientRect();
            all.forEach((e, i) => { if (i && box(e).left < box(all[i - 1]).right - 1 && box(e).top < box(all[i - 1]).bottom && box(all[i - 1]).top < box(e).bottom) out.push(`${t}: ${all[i - 1].textContent} lies over ${e.textContent}`); });
            const back = document.querySelector('.st-back'), r = back && box(back); if (!r || !back.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) out.push(t + ': Step back is covered');
            if (head.scrollWidth > head.clientWidth || box(all.at(-1)).right > innerWidth) out.push(`${t} is ${head.scrollWidth} wide`);
          }
          await putOn(was); return out;
        }, themes);
        ok(!wrong.length, `${some[0].agent} at ${width}: ${wrong.slice(0, 6).join('; ')}`);
      }
    }
    await page.setViewportSize({ width: 1024, height: 800 });
    for (let i = 0; i < 2; i++) { // held twice within a moment, it answers both times, and says so however little room there is
      await page.keyboard.down('u'); await page.waitForFunction(() => document.getElementById('stamp').innerText === 'As it was', null, { timeout: 5000 }); await page.keyboard.up('u'); await page.locator('.st-back').waitFor();
    }
    for (let i = 0; i < steps.length; i++) {
      const before = await page.locator('#stamp').innerText();
      await page.locator('.st-back').click();
      if (i < steps.length - 1) {
        await page.waitForFunction((prev) => document.querySelector('#stamp')?.innerText !== prev, before, { timeout: 5000 });
      }
    }
    await page.locator('#stamp').waitFor({ state: 'hidden', timeout: 5000 });
    ok(await page.locator('#stamp').isHidden(), 'something is left'); await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('the bar marks where you are, and only there', async () => {
    for (const [hash, name] of [['#library', 'Library'], ['#human-memory', 'Notes'], ['#settings', 'Settings']]) {
      await open(page, hash);
      const here = await page.locator('#places [aria-current], #tools [aria-current]').allInnerTexts(); ok(here.join() === name, `${hash} marks ${here}`);
    }
  });

  await runner.check('the keyboard stays on a place in the bar when the light or the theme changes', async () => {
    await open(page, '#library', '&theme=mordant&light=day');
    for (const [what, change] of [['the light', async () => (await import('/ui/js/themes.js')).toggleLight()], ['the theme', async () => (await import('/ui/js/themes.js')).setTheme('proof')]]) {
      const before = await worn(page);
      await page.locator('#places a[href="#graph"]').focus(); await page.evaluate(change);
      await page.waitForFunction((was) => document.documentElement.dataset.light !== was.light || document.documentElement.dataset.theme !== was.theme, before);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const on = await page.evaluate(() => document.activeElement.getAttribute('href') || document.activeElement.tagName); ok(on === '#graph', `after ${what} it is on ${on}`);
    }
    // From Search, too, which is closed before the light changes.
    const light = () => page.evaluate(() => document.documentElement.dataset.light), was = await light();
    await page.keyboard.press('Control+k'); await page.locator('#finder input').fill('day or night'); await page.locator('.fi-hit', { hasText: 'Day or night' }).waitFor(); await page.keyboard.press('Enter');
    await waitForCondition(async () => await light() !== was, 'the light is the same');
    ok(await page.evaluate(() => document.activeElement.getAttribute('href')) === '#graph', 'from Search the keyboard is nowhere');
    // The key of the place you are in leads into its page, as it does from elsewhere.
    await page.keyboard.press('1');
    await waitForCondition(() => page.evaluate(() => !!document.activeElement.closest('#main')), 'the keyboard is still in the bar');
    await page.evaluate(async () => (await import('/ui/js/themes.js')).setTheme('mordant'));
  });

  await runner.check('the key of a place leads into its page from everything in the bar', async () => {
    for (const from of ['#to-search', '#ask', '#to-settings', '.wordmark']) for (const [key, place] of [['1', 'library'], ['Alt+5', null]]) {
      if (!place && from !== '#ask') continue; // held with Alt it is the same key
      await open(page, '#settings'); await page.keyboard.press('Tab'); // two figures in a row would be typing
      await page.locator(from).focus(); await page.keyboard.press(key);
      await page.waitForFunction((was) => document.documentElement.dataset.surface !== 'settings' && (!was || document.documentElement.dataset.surface === was), place);
      await waitForCondition(() => page.evaluate(() => !!document.activeElement.closest('#main')), `from ${from} with ${key} the keyboard is still in the bar`);
    }
  });
  await runner.check('every command has a name and a key of its own, and Settings lists it', async () => {
    await open(page, '#settings/keys');
    const { all, sheet } = await page.evaluate(async () => { const { commands, keyLabel } = await import('./js/commands.js');
      return { all: commands().map((c) => ({ id: c.id, name: c.name, group: c.group, keys: (c.keys || []).map((k) => [k, keyLabel(k)]) })), sheet: document.querySelector('.set-sheet').textContent }; });
    const keys = all.flatMap((c) => c.keys.map(([k]) => k)); ok(all.length > 12 && new Set(keys).size === keys.length, `a key is used twice: ${keys}`);
    for (const c of all) { ok(c.name && c.group, c.id); if (c.keys.length) ok(sheet.includes(c.name) && c.keys.every(([, label]) => sheet.includes(label)), `${c.name} is not listed`); }
  });

  await runner.check('keys are called what they are called on the keyboard', async () => {
    const said = await page.evaluate(async () => { const { keyName } = await import('./js/commands.js');
      const press = (key, o = {}) => keyName(new KeyboardEvent('keydown', { key, ...o }));
      return [press('g'), press('D', { shiftKey: true }), press('?', { shiftKey: true }), press('k', { ctrlKey: true }), press('k', { metaKey: true }), press('ArrowLeft', { altKey: true }), press('©', { altKey: true, code: 'KeyG' }), press('@', { ctrlKey: true, altKey: true, modifierAltGraph: true }), press('Escape')]; });
    ok(said.join('; ') === 'G; Shift D; ?; Ctrl K; Ctrl K; Alt ←; Alt G; @; Esc', said.join('; '));
  });

  await runner.check('Ctrl+comma opens Settings from a text field too, and Esc goes back to where you were', async () => {
    await open(page, '#human-memory'); await page.keyboard.press('Control+,'); await page.waitForSelector('.page.settings');
    await page.keyboard.press('Escape'); await page.waitForFunction(() => location.hash.startsWith('#human-memory'));
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'probe'; document.getElementById('main').append(i); i.focus(); });
    await page.keyboard.press('t'); await page.keyboard.press('Control+,'); await page.waitForSelector('.page.settings');
    ok((await worn(page)).theme === 'mordant', 'a letter typed in a field changed the theme');
  });

  await runner.check('the bar’s buttons open what they say', async () => {
    await open(page, '#library'); await page.click('#to-search'); await page.waitForSelector('#finder:not([hidden]) input'); await page.keyboard.press('Escape');
    await page.click('#to-settings'); await page.waitForSelector('.page.settings'); await page.locator('#rail-here a[href="#settings/archive"], .set-nav a[href="#settings/archive"]').first().click();
    await page.waitForFunction((dir) => document.querySelector('.set-archive > .set-lines:not(.set-wrong) .set-path')?.textContent === dir, srv.archiveDir);
    ok(/1 book/.test(await page.locator('.set-archive').innerText()), 'the archive does not say what it holds');
  });

  await runner.check('a theme chosen in Settings is worn at once, keeps the page where it was, and is there tomorrow', async () => {
    await open(page, '#settings/look'); ok(await page.locator('.look').count() === themes.length, 'a theme is missing');
    await page.locator('.look[data-id=tacet]').click(); await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
    ok(await page.locator('.look[aria-checked=true]').getAttribute('data-id') === 'tacet', 'not marked'); ok(await page.locator('#head').isVisible(), 'the bar went away');
    await waitForCondition(async () => (await saved()).theme === 'tacet', 'the theme was not saved');
    await open(page, ''); ok((await worn(page)).theme === 'tacet', `wears ${(await worn(page)).theme}`);
  });

  await runner.check('arrows move through the themes', async () => {
    await open(page, '#settings/look'); await page.locator('.look[aria-checked=true]').focus(); await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => document.documentElement.dataset.theme !== 'tacet'); await page.keyboard.press('ArrowRight'); await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
  });

  await runner.check('the parts of Settings are gone through with the arrows, and the page under them wears the new theme too', async () => {
    await open(page, '#settings/look');
    const navSel = await page.evaluate(() => document.documentElement.dataset.nav === 'left' ? '#rail-here' : '.set-nav');
    await page.locator(`${navSel} .on`).focus();
    for (const part of ['agents', 'archive', 'keys', 'about']) {
      if (navSel === '.set-nav' && part === 'keys') continue;
      await page.keyboard.press('ArrowDown');
      await page.waitForFunction(([p, sel]) => location.hash === '#settings/' + p && document.activeElement.classList.contains('on') && !!document.activeElement.closest(sel), [part, navSel]);
    }
    await page.click('.set-about a[href="#settings/keys"]');
    await page.locator('.set-places').getByText('Go', { exact: true }).click();
    ok(/Back/.test(await page.locator('.set-sheet').innerText()), 'Back is missing from the keys');
    const close = await page.evaluate(async () => { const { themeOrder, wear } = await import('./js/themes.js'), { theme, light } = document.documentElement.dataset, out = [];
      for (const id of themeOrder) { await wear(id, light); await document.fonts.ready; for (const dd of document.querySelectorAll('.set-sheet dd')) { if (!dd.getClientRects().length) continue; const at = [...dd.querySelectorAll('i')].map((i) => i.getBoundingClientRect()), size = parseFloat(getComputedStyle(dd).fontSize); if (at.some((r, i) => i && r.left - at[i - 1].right < size * .5)) out.push(`${id}: ${dd.textContent} runs together`); if (at[0].left < dd.closest('section').getBoundingClientRect().left - 1) out.push(`${id}: ${dd.textContent} reaches out of its column`); } }
      await wear(theme, light); return out; }); ok(!close.length, close.join('; '));
    await open(page, '#settings/look'); await page.locator('.look[data-id="mordant"]').click(); await page.waitForFunction(() => document.documentElement.dataset.theme === 'mordant'); const before = await page.locator('#ornament').innerHTML();
    await page.locator('.look[data-id="tacet"]').click(); await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet'); ok(before !== await page.locator('#ornament').innerHTML(), 'the ornament of the old theme is still there');
    await page.locator('.look[data-id="mordant"]').click();
  });

  await runner.check('day, night, or as the computer is set', async () => {
    const pick = (id) => page.locator(`.choice [data-id=${id}]`).click(), light = async () => (await worn(page)).light;
    const comes = (is) => page.waitForFunction((is) => document.documentElement.dataset.light === is, is);
    await pick('day'); await comes('day'); await pick('night'); await comes('night');
    await page.emulateMedia({ colorScheme: 'light' }); await pick('computer'); await comes('day');
    await page.emulateMedia({ colorScheme: 'dark' }); await comes('night');
    await waitForCondition(async () => (await saved())['light.computer'] === true, 'not saved');
    await open(page, '#library'); ok(await light() === 'night', 'forgotten after a reload');
    await pressShortcut(page, 'd'); await page.waitForFunction(() => document.documentElement.dataset.light === 'day');
    await waitForCondition(async () => (await saved())['light.computer'] === false, 'D did not take the choice back');
  });

  await runner.check('Mordant’s stains end before the line where words begin, at every size and while the window changes', async () => {
    const p = await ctx.newPage(); await p.setViewportSize({ width: 1280, height: 800 }); await open(p, '#human-memory', '&nav=top&theme=mordant&light=day'); await p.waitForSelector('.m-washes.is-wet');
    for (const [width, height] of [[1280, 800], [1199, 800], [1024, 720], [1040, 1000], [1280, 960], [1280, 1024], [1600, 900], [1920, 1080], [2560, 1440]]) { // one page, resized, and nobody goes anywhere
      await p.setViewportSize({ width, height }); await p.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
      const { stains, edge } = await p.evaluate(() => ({ edge: document.querySelector('.wordmark').getBoundingClientRect().left, stains: [...document.querySelectorAll('.m-washes canvas')].map((c) => {
        const W = c.width, H = c.height, v = new OffscreenCanvas(W, H).getContext('2d'); v.drawImage(c, 0, 0); const d = v.getImageData(0, 0, W, H).data, at = c.getBoundingClientRect(); let from = W, to = 0;
        for (let i = 0, n = 0; i < d.length; i += 4, n++) if (Math.min(d[i], d[i + 1], d[i + 2]) < 238) { from = Math.min(from, n % W); to = Math.max(to, n % W + 1); }
        return c.classList.contains('left') ? at.left + to * at.width / W : innerWidth - at.left - from * at.width / W; // how far it comes in from its side
      }) }));
      ok(stains.length === 4 && stains.every((x) => x > 20 && x < edge), `${width}x${height}: they reach ${stains.map(Math.round)}, words begin at ${edge}`);
    }
    await p.close();
  });

  await runner.check('the lamp of Lucubration does not shine on the words of the bar, on one line, on two and at twice the text size', async () => {
    const told = [];
    for (const place of ['#library', '#reader']) for (const [width, text] of [[1280, '100%'], [700, '100%'], [1280, '200%']]) { // in the Reader the lamp stands behind Settings
      const p = await ctx.newPage(); await p.setViewportSize({ width, height: 800 }); await open(p, place, '&nav=top&theme=lucubration&light=night');
      const lamp = () => p.evaluate(() => document.querySelector('.luc-lamp')?.style.transform); if (place === '#library') await waitForCondition(lamp, 'no lamp'); const stood = await lamp();
      await p.evaluate(async (size) => { document.documentElement.style.fontSize = size; await document.fonts.ready; dispatchEvent(new Event('resize')); await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }); }, text);
      if (stood && text === '200%') await waitForCondition(async () => await lamp() !== stood, 'the lamp stays behind');   // it goes with the chosen book, which goes when the shelf is laid out again
      const words = await p.evaluate(() => [...document.querySelectorAll('#head :is(.place, .tool:not([hidden]))')].map((w) => {
        const line = document.createRange(); line.selectNodeContents(w); const b = line.getBoundingClientRect(), c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(w).color; c.fillRect(0, 0, 1, 1);
        return { word: w.textContent.trim(), box: [b.left, b.top, b.width, b.height].map(Math.round), ink: [...c.getImageData(0, 0, 1, 1).data] };
      }));
      await p.addStyleTag({ content: '#head * { color: transparent !important; } #head *::after { background: none !important; }' });
      const picture = (await p.screenshot({ animations: 'disabled' })).toString('base64');
      told.push(...await p.evaluate(async ({ words, picture, at }) => {
        const image = await createImageBitmap(new Blob([Uint8Array.from(atob(picture), (x) => x.charCodeAt(0))])), c = new OffscreenCanvas(image.width, image.height).getContext('2d'); c.drawImage(image, 0, 0);
        const light = (rgb) => rgb.map((x) => ((x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0.05);
        return words.map(({ word, box, ink }) => {
          const d = c.getImageData(...box).data; let least = 99;
          for (let i = 0; i < d.length; i += 4) { const under = [d[i], d[i + 1], d[i + 2]], a = ink[3] / 255; least = Math.min(least, light(under.map((x, n) => ink[n] * a + x * (1 - a))) / light(under)); }
          return { word, at, least: Math.round(least * 100) / 100 };
        });
      }, { words, picture, at: `${place} ${width} at ${text}` })); await p.close();
    }
    ok(told.length === 48, 'only ' + told.length + ' words'); const faint = told.filter((w) => w.least < (w.at.endsWith('1280 at 100%') ? 5 : 6.2)); // on one line the veil thins behind the words, as it always did
    ok(!faint.length, faint.map((w) => `${w.word} (${w.at}): ${w.least}`).join(', '));
  });

  await runner.check('the light you chose stays when you change the theme, by its spine, by T and after a reload', async () => {
    const wear = async (id) => { await page.locator(`.look[data-id=${id}]`).click(); await page.waitForFunction((t) => document.documentElement.dataset.theme === t, id); return (await worn(page)).light; };
    await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page, '#settings/look'); await wear('mordant'); await page.locator('.choice [data-id=night]').click();
    for (const id of themes) ok(await wear(id) === 'night', `${id} opened by day`);
    await page.locator('.choice [data-id=day]').click(); ok(await wear('lucubration') === 'day', 'a theme that begins at night took the day away'); ok(await wear('glossa') === 'day', 'and after it');
    await page.locator('.choice [data-id=night]').click(); await open(page, '#library'); await pressShortcut(page, 't'); await page.waitForFunction(() => document.documentElement.dataset.theme !== 'glossa');
    ok((await worn(page)).light === 'night', 'T brought the day back'); await waitForCondition(async () => (await saved()).theme === await page.evaluate(() => document.documentElement.dataset.theme), 'not saved');
    await open(page, '#library'); ok((await worn(page)).light === 'night', 'forgotten after a reload'); await page.emulateMedia({ reducedMotion: null });
  });

  await runner.check('an archive that kept a light for each theme goes on in the light of the one you wear', async () => {
    const put = (key, value) => fetch(`${srv.baseUrl}/api/state`, { method: 'PUT', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify(value === undefined ? { key } : { key, value }) });
    await page.goto('about:blank'); for (const [k, v] of [['light', undefined], ['light.computer', false], ['theme', 'mordant'], ['light.mordant', 'night'], ['light.glossa', 'day']]) await put(k, v);
    ok(!('light' in await saved()), 'the server still has the new one'); await open(page, '#settings/look'); ok((await worn(page)).light === 'night', 'not as it was left');
    await page.locator('.look[data-id=glossa]').click(); await page.waitForFunction(() => document.documentElement.dataset.theme === 'glossa'); ok((await worn(page)).light === 'night', 'glossa took its old light');
  });

  await runner.check('Alexandria reopens where you were reading, not in Settings', async () => {
    await open(page, '#human-memory'); await waitForCondition(async () => (await saved()).lastPlace === '#human-memory', 'the place was not saved');
    await open(page, '#settings'); await open(page, ''); ok((await page.evaluate(() => location.hash)).startsWith('#human-memory'), 'opened elsewhere');
  });

  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
