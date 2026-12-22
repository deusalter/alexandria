#!/usr/bin/env node
// The bar and Settings (docs/design/frame.md): the bar fits every window in every theme and says the same words,
// every command has one key and is listed, and what you choose in Settings is still chosen when you come back.
import fs from 'node:fs';
import path from 'node:path';
import { startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi, pressShortcut, waitForCondition, REPO_ROOT } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const themes = fs.readdirSync(path.join(REPO_ROOT, 'app', 'ui', 'themes'));
const srv = await startRealServer(), browser = await launchBrowser(), pageErrors = [];
const open = async (page, hash, query = '') => { await page.goto(`${srv.baseUrl}/ui/index.html?nohint${query}${hash}`, { waitUntil: 'load' }); await page.waitForSelector('#main .page'); };
const saved = async () => { const d = await (await fetch(`${srv.baseUrl}/api/state`)).json(); return d.state || d; };
const worn = (page) => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, light: document.documentElement.dataset.light }));

try {
  await importEpubApi(srv.baseUrl, createSampleEpub());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await open(page, '#library', '&theme=mordant&light=day');

  await runner.check('the bar says the same ten words in every theme, whole and on one line, from 900 to 2560 wide', async () => {
    for (const width of [900, 1024, 1280, 1920, 2560]) {
      await page.setViewportSize({ width, height: 800 });
      const wrong = await page.evaluate(async (list) => {
        const out = [], head = document.getElementById('head'), html = document.documentElement;
        for (const t of list) {
          html.dataset.theme = t; await document.fonts.ready; dispatchEvent(new Event('resize')); await new Promise((r) => requestAnimationFrame(r));
          const words = [...head.querySelectorAll('.place, .tool')], said = words.map((w) => w.textContent.trim()).join(' | ');
          if (said !== 'Library | Reader | Studio | Notes | Agents’ memory | Discoveries | Graph | Search | Ask | Settings') out.push(`${t}: ${said}`);
          if (head.scrollWidth > head.clientWidth) out.push(`${t} is ${head.scrollWidth} wide`);
          words.forEach((w, i) => { const r = w.getBoundingClientRect(), n = words[i + 1] && words[i + 1].getBoundingClientRect(); if (r.height < 28 || w.scrollWidth > w.clientWidth + 1 || r.right > innerWidth || (n && n.left < r.right - 1)) out.push(`${t}: ${w.textContent}`); });
        }
        html.dataset.theme = 'mordant'; return out;
      }, themes);
      ok(!wrong.length, `at ${width}: ${wrong.join(', ')}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('the bar marks where you are, and only there', async () => {
    for (const [hash, name] of [['#library', 'Library'], ['#human-memory', 'Notes'], ['#settings', 'Settings']]) {
      await open(page, hash);
      const here = await page.locator('#head [aria-current]').allInnerTexts(); ok(here.join() === name, `${hash} marks ${here}`);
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
    await open(page, '#library'); await page.click('#to-search'); await page.waitForSelector('#goto:not([hidden]) input'); await page.keyboard.press('Escape');
    await page.click('#to-settings'); await page.waitForSelector('.page.settings'); await page.click('.set-nav >> text=Archive');
    await page.waitForFunction((dir) => document.querySelector('.set-path')?.textContent === dir, srv.archiveDir);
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
    const now = await worn(page); ok(now.theme !== 'tacet', 'still tacet'); await page.keyboard.press('ArrowRight'); ok((await worn(page)).theme === 'tacet', 'did not come back');
  });

  await runner.check('day, night, or as the computer is set', async () => {
    const pick = (id) => page.locator(`.choice [data-id=${id}]`).click(), light = async () => (await worn(page)).light;
    await pick('day'); ok(await light() === 'day', 'day'); await pick('night'); ok(await light() === 'night', 'night');
    await page.emulateMedia({ colorScheme: 'light' }); await pick('computer'); ok(await light() === 'day', 'does not follow the computer');
    await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    await waitForCondition(async () => (await saved())['light.computer'] === true, 'not saved');
    await open(page, '#library'); ok(await light() === 'night', 'forgotten after a reload');
    await pressShortcut(page, 'd'); await page.waitForFunction(() => document.documentElement.dataset.light === 'day');
    await waitForCondition(async () => (await saved())['light.computer'] === false, 'D did not take the choice back');
  });

  await runner.check('Alexandria reopens where you were reading, not in Settings', async () => {
    await open(page, '#human-memory'); await waitForCondition(async () => (await saved()).lastPlace === '#human-memory', 'the place was not saved');
    await open(page, '#settings'); await open(page, ''); ok((await page.evaluate(() => location.hash)).startsWith('#human-memory'), 'opened elsewhere');
  });

  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
