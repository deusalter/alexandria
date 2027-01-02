// The app's "Alt" commands on a pretended Mac and a pretended PC: what is held, what the buttons say and what a screen
// reader hears agree, and the letters typed with Option or AltGr (ç ś ł @) land in the draft and start nothing.
import fs from 'node:fs';
import path from 'node:path';
import { anchor } from '../ui/desk/passage.js';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner, TEXT = 'The lorries came down very slowly before light.\n\nNobody spoke.';
const WORDS = 'came down very slowly', at = TEXT.indexOf(WORDS);
const SUGGESTION = { id: 's-0001', agent: 'claude', date: '2026-12-22T09:00:00.000Z', asked: 'tighten this', chapter: 1, kind: 'wordy', why: '', state: 'open', ...anchor(TEXT, at, at + WORDS.length), instead: 'crept down' };
const ALT = 1, CTRL = 2, META = 4, SHIFT = 8;

async function open(platform) {
  const a = await t.archive({ title: 'The Salt Road', kind: 'novel', chapters: [{ n: 1, title: 'One', text: TEXT }] }), file = path.join(a.at, 'suggestions.json');
  fs.writeFileSync(file, JSON.stringify([SUGGESTION]));
  const c = await t.context();
  await c.addInitScript((name) => Object.defineProperty(navigator, 'platform', { get: () => name }), platform);
  const p = t.watch(await c.newPage());
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 });
  await p.waitForSelector('.ed-in');
  const cdp = await c.newCDPSession(p);
  // A real key press, with the text the system would type for it: it lands unless the app takes the key.
  const press = async (modifiers, key, code, text) => {
    const event = { modifiers, key, code, windowsVirtualKeyCode: code.charCodeAt(code.length - 1) };
    await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...event, ...(text && { text, unmodifiedText: text }) });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const caret = (words, after) => p.evaluate(([words, after]) => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(words) + after } }); v.focus(); }, [words, after]);
  const said = (selector) => p.$eval(selector, (b) => [b.title, b.getAttribute('aria-keyshortcuts')]);
  const state = () => JSON.parse(fs.readFileSync(file, 'utf8'))[0].state;
  return { a, p, press, caret, said, state, chapter: () => a.files()['01'] };
}
const within = async (what, name) => { for (let i = 0; i < 300; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };
const button = (name) => `.read-foot button:text-is("${name}")`;

for (const run of [
  () => check('on a Mac the commands are ⌃⌘, and the buttons and a screen reader say so', async () => {
    const { p, press, caret, said, chapter } = await open('MacIntel');
    equal(await said(button('Contents')), ['Contents (⌃⌘ C)', 'Control+Meta+C'], 'Contents');
    await caret('came', 0); await p.waitForSelector('.sug.here');
    equal(await said('.sug-acts button:text-is("Take")'), ['⌃⌘ T', 'Control+Meta+T'], 'Take');
    equal(await said('.sug-acts button:text-is("Leave")'), ['⌃⌘ L', 'Control+Meta+L'], 'Leave');
    await press(CTRL | META, 't', 'KeyT'); await within(() => chapter().includes('crept down'), 'taken');
    const finding = () => p.locator('.pp-find:visible').count();
    await press(CTRL | META, 'f', 'KeyF'); equal(await finding(), 0, '⌃⌘F is the Mac\'s full screen, not Find');
    await press(META, 'f', 'KeyF'); await within(async () => await finding() > 0, '⌘F finds'); await press(META, 'f', 'KeyF');
    await press(CTRL | META, 'c', 'KeyC'); await p.waitForSelector('.pp-row');
    // ⌃⌘D, ⌃⌘F and ⌃⌘Q are the Mac's own.
    equal(await p.evaluate(async () => { const { altKey } = await import('./js/commands.js'); return ['d', 'f', 'q', 'g'].map((key) => altKey({ key, code: 'Key' + key.toUpperCase(), ctrlKey: true, metaKey: true })); }), ['', '', '', 'g'], 'left to the Mac');
    equal(await p.evaluate(() => [...document.querySelectorAll('.read-foot [aria-keyshortcuts]')].filter((b) => /^Control\+Meta\+[DFQ]$/.test(b.getAttribute('aria-keyshortcuts'))).map((b) => b.textContent)), [], 'and no button here waits for one of them');
    await p.close();
  }),
  () => check('on a Mac what Option types lands in the draft and starts nothing', async () => {
    const { p, press, caret, state, chapter } = await open('MacIntel');
    await caret('very', 0); await p.waitForSelector('.sug.here');   // inside the suggested words, where ⌥L once left it
    for (const [sign, code] of [['ç', 'KeyC'], ['ś', 'KeyS'], ['ł', 'KeyL'], ['@', 'KeyL'], ['†', 'KeyT']]) await press(ALT, sign, code, sign);
    await within(() => chapter().includes('came down çśł@†very slowly'), 'typed: ' + chapter());
    equal(await p.locator('.pp-row').count(), 0, 'nothing opened'); equal(state(), 'open', 'the suggestion is as it was'); ok(await p.evaluate(() => AX.state.page.view.hasFocus), 'still writing');
    // Somewhere to go back to: the Library, then your draft again.
    await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); await p.evaluate((ms) => AX.go('#studio/' + ms + '/01'), t.MS);
    await p.waitForFunction(() => AX.state.route.surface === 'studio' && AX.state.page?.view?.dom.isConnected);
    await caret('Nobody', 0); await press(META, 'f', 'KeyF'); await p.waitForFunction(() => document.activeElement?.matches('input.pp-find')); // a plain field
    await p.keyboard.press('Alt+ArrowLeft'); await new Promise((r) => setTimeout(r, 500));
    equal(await p.evaluate(() => AX.state.route.surface), 'studio', 'Option with an arrow moves in the words and goes nowhere');
    await p.close();
  }),
  () => check('on a PC the commands are Alt, and what AltGr types lands in the draft', async () => {
    const { p, press, caret, said, state, chapter } = await open('Win32');
    equal(await said(button('Contents')), ['Contents (Alt C)', 'Alt+C'], 'Contents');
    await caret('very', 0); await p.waitForSelector('.sug.here');
    // The app must leave each press alone. Only Windows types for Ctrl and Alt together (that is its AltGr), so only there can the letters be seen to land.
    await p.evaluate(() => { window.__left = []; window.addEventListener('keydown', (e) => e.key.length === 1 && !e.defaultPrevented && window.__left.push(e.key)); });
    for (const [sign, code] of [['ł', 'KeyL'], ['@', 'KeyQ'], ['ś', 'KeyS']]) await press(ALT | CTRL, sign, code, sign);
    equal(await p.evaluate(() => window.__left), ['ł', '@', 'ś'], 'left alone');
    if (process.platform === 'win32') await within(() => chapter().includes('came down ł@śvery slowly'), 'typed: ' + chapter());
    equal(await p.locator('.pp-row').count(), 0, 'nothing opened'); equal(state(), 'open', 'the suggestion is as it was');
    await caret('Nobody', 0); await press(ALT, 'c', 'KeyC'); await p.waitForSelector('.pp-row');
    await p.close();
  }),
  () => check('on a Mac Option+I dead key, ⌃⌘I Plan card, ⌃⌘⇧A Quick Ask, ⌘[/⌘] history, and ⌃⌘P switcher all work', async () => {
    const { p, press, caret } = await open('MacIntel');
    await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed: true, version: '1' }] }));
    await caret('very', 0);
    // Option+I on a Mac keyboard sends a Dead key (ˆ): must NOT open the Plan card.
    await press(ALT, 'Dead', 'KeyI');
    await new Promise((r) => setTimeout(r, 150));
    equal(await p.locator('.ch-plan-slot.is-open:visible').count(), 0, 'Option+I dead key does not open Plan card');
    // ⌃⌘I opens the Plan card.
    await press(CTRL | META, 'i', 'KeyI');
    await p.waitForSelector('.ch-plan-slot.is-open:visible');
    await p.keyboard.press('Escape');
    await within(async () => (await p.locator('.ch-plan-slot.is-open:visible').count()) === 0, 'Plan card closed');
    // ⌃⌘⇧A opens Quick Ask (not full Ask) even while focused in Studio.
    await caret('very', 0);
    await press(CTRL | META | SHIFT, 'A', 'KeyA');
    await p.waitForSelector('.qk-leaf:visible');
    equal(await p.locator('.dl-dock:visible').count(), 0, '⌃⌘⇧A opens Quick Ask, not full Ask');
    await p.keyboard.press('Escape');
    await within(async () => (await p.locator('.qk-leaf:visible').count()) === 0, 'Quick Ask closed');
    // ⌘[ and ⌘] step Back and Forward on Mac.
    await p.evaluate(() => AX.go('#library'));
    await p.waitForSelector('.page.library');
    await press(META, '[', 'BracketLeft');
    await p.waitForFunction(() => AX.state.route.surface === 'studio');
    await press(META, ']', 'BracketRight');
    await p.waitForFunction(() => AX.state.route.surface === 'library');
    // On Studio Home, Option+P (π) does not open switcher, while ⌃⌘P does.
    await p.evaluate((ms) => AX.go(`#studio/${ms}/home`), t.MS);
    await p.waitForSelector('.page.studio-table .tb-head');
    await press(ALT, 'π', 'KeyP', 'π');
    await new Promise((r) => setTimeout(r, 150));
    equal(await p.locator('.tb-switcher-menu:visible').count(), 0, 'Option+P does not open switcher');
    await press(CTRL | META, 'p', 'KeyP');
    await p.waitForSelector('.tb-switcher-menu:visible');
    await p.keyboard.press('Escape');
    await p.close();
  }),
  () => check('on a Mac Settings Keys uses ⌘ (never Ctrl) and finds "cmd", and Search aligns cleanly with traffic lights and unbroken titles', async () => {
    const a = await t.archive({ title: 'INTRODUCTION', kind: 'novel', chapters: [{ n: 1, title: 'INTRODUCTION', text: TEXT }] });
    const c = await t.context({ viewport: { width: 1280, height: 800 } });
    await c.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }));
    const p = t.watch(await c.newPage());
    await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#settings/keys`, { timeout: 45000 });
    await p.waitForSelector('.set-shortcuts dd');

    // 1. Settings -> Keys shows zero Ctrl labels and finds ⌘ shortcuts when searching "cmd".
    const keysCheck = await p.evaluate(() => {
      const labels = [...document.querySelectorAll('.set-shortcuts dd')].map((d) => d.textContent.trim());
      const hasCtrl = labels.filter((s) => /\bCtrl\b/.test(s));
      const hasCmd = labels.some((s) => s.includes('⌘'));
      return { hasCtrl, hasCmd };
    });
    equal(keysCheck.hasCtrl, [], 'Settings -> Keys on Mac has zero Ctrl labels');
    ok(keysCheck.hasCmd, 'Settings -> Keys on Mac shows ⌘ labels');
    await p.fill('input[aria-label="Find a shortcut"]', 'cmd');
    const cmdFound = await p.evaluate(() =>
      [...document.querySelectorAll('.set-shortcuts dl > div:not([hidden]) dt')].map((d) => d.textContent.trim()),
    );
    ok(cmdFound.includes('Search') && cmdFound.includes('Settings'), 'searching "cmd" finds ⌘ shortcuts: ' + cmdFound.join(', '));

    // 2. macOS Search sheet aligns .fi-field with results on desktop floating sheets, clears 52px traffic-light band when folded, and indents in full-bleed small windows.
    await p.evaluate(() => document.documentElement.classList.add('desktop-mac'));
    await p.keyboard.press('Meta+k');
    await p.waitForSelector('#finder:not([hidden]) input');
    await p.fill('#finder input', 'INTRODUCTION');
    await p.waitForSelector('#finder .fi-see .fi-title');

    const dockedGeo = await p.evaluate(() => {
      const field = document.querySelector('#finder .fi-field').getBoundingClientRect();
      const body = document.querySelector('#finder .fi-body').getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(document.querySelector('#finder .fi-body')).paddingLeft) || 0;
      const t = document.querySelector('#finder .fi-see .fi-title');
      const lh = parseFloat(getComputedStyle(t).lineHeight) || 40;
      return {
        fieldLeft: Math.round(field.left),
        bodyContentLeft: Math.round(body.left + pad),
        titleLines: Math.round(t.getBoundingClientRect().height / lh),
      };
    });
    ok(Math.abs(dockedGeo.fieldLeft - dockedGeo.bodyContentLeft) <= 2, `floating Search field aligns with results on Mac: ${JSON.stringify(dockedGeo)}`);
    equal(dockedGeo.titleLines, 1, `single-word INTRODUCTION fits on one line in Proof night Search preview: ${JSON.stringify(dockedGeo)}`);

    const foldedGeo = await p.evaluate(() => {
      document.documentElement.dataset.railFolded = 'true';
      const sheet = document.querySelector('#finder .fi-sheet').getBoundingClientRect();
      const field = document.querySelector('#finder .fi-field').getBoundingClientRect();
      const body = document.querySelector('#finder .fi-body').getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(document.querySelector('#finder .fi-body')).paddingLeft) || 0;
      delete document.documentElement.dataset.railFolded;
      return { sheetTop: Math.round(sheet.top), fieldLeft: Math.round(field.left), bodyContentLeft: Math.round(body.left + pad) };
    });
    ok(foldedGeo.sheetTop >= 52, `folded-bar Mac Search sheet clears 52px traffic-light band: ${JSON.stringify(foldedGeo)}`);
    ok(Math.abs(foldedGeo.fieldLeft - foldedGeo.bodyContentLeft) <= 2, `folded-bar Mac Search field aligns with results: ${JSON.stringify(foldedGeo)}`);

    await p.setViewportSize({ width: 680, height: 700 });
    const narrowFieldLeft = await p.evaluate(() => Math.round(document.querySelector('#finder .fi-field').getBoundingClientRect().left));
    ok(narrowFieldLeft >= 100, `full-bleed narrow Mac Search clears traffic lights (>=100px), got ${narrowFieldLeft}`);

    await p.close();
  }),

  () => check('on a Mac, Studio Replace uses ⌘ ⌥ R (not ⌘ H which hides the app) and Reader Whole screen shows ⌃⌘ F (not F11)', async () => {
    const { p, press, caret } = await open('MacIntel');
    await caret('lorries', 0);
    await press(META | ALT, '®', 'KeyR');
    await p.waitForSelector('.pp-second:not([hidden]) input[placeholder="Replace with"]', { timeout: 6000 });
    const swapTitle = await p.locator('.pp-swap').getAttribute('title');
    equal(swapTitle, '⌘ ⌥ R', `Find panel Replace tooltip shows ⌘ ⌥ R on Mac, got ${swapTitle}`);
    await p.keyboard.press('Escape');

    await p.evaluate(() => AX.go('#settings/keys'));
    await p.waitForSelector('.set-shortcuts');
    const labels = await p.evaluate(() => {
      const findRow = (place, label) => {
        const nav = [...document.querySelectorAll('.set-places button')].find((b) => b.textContent.trim() === place);
        nav?.click();
        const row = [...document.querySelectorAll('.set-shortcuts dl > div')].find((r) => r.querySelector('dt')?.textContent?.trim() === label);
        return row?.querySelector('dd')?.textContent?.trim() || '';
      };
      return {
        wholeScreen: findRow('Reader', 'Whole screen'),
        replace: findRow('Studio', 'Replace'),
      };
    });
    ok(labels.wholeScreen.includes('⌃⌘ F') && !labels.wholeScreen.includes('F11'), `Mac Reader Whole screen should show ⌃⌘ F, not F11: ${JSON.stringify(labels)}`);
    equal(labels.replace, '⌘ ⌥ R', `Mac Studio Replace should show ⌘ ⌥ R (avoiding macOS Hide ⌘ H): ${JSON.stringify(labels)}`);
    await p.close();
  }),
]) await run();
await t.finish();
