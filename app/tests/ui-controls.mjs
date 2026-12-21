#!/usr/bin/env node
// The shared controls, used by keyboard and mouse as a person would: menu, dialog, field, message.
import { startRealServer, launchBrowser, createRunner } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
let srv = null, browser = null;
const expect = (got, want, what) => { if (got !== want) throw new Error(`${what}: expected ${want}, got ${got}`); };
try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html#library`);
  await page.waitForSelector('.page.library');
  await page.evaluate(async () => {
    const c = await import('/ui/js/controls.js'), { toast } = await import('/ui/js/pieces.js');
    window.did = [];
    const items = () => [{ label: 'Read', key: 'Enter', run: () => did.push('read') }, { label: 'Rename', run: () => did.push('rename') }, null, { label: 'Move to trash', run: () => did.push('trash') }];
    const low = c.button('Low', () => c.openMenu(low, items()), { id: 'low', style: 'position:fixed;right:0;bottom:0;z-index:60' });
    const menu = c.button('Book', () => c.openMenu(menu, items()), { id: 'menu', style: 'position:fixed;left:300px;top:300px;z-index:60' });
    const ask = c.button('New', () => {
      const name = c.field('Title');
      c.openDialog('New manuscript', name, { label: 'Create', run: async () => { if (!name.input.value) throw new Error('Give it a title first.'); return name.input.value; } }).then(x => did.push(x));
    }, { id: 'new', style: 'position:fixed;left:300px;top:360px;z-index:60' });
    document.body.append(menu, low, ask);
    window.undoable = () => toast('Removed.', { label: 'Undo', run: () => did.push('undo') });
  });
  const did = () => page.evaluate(() => did.splice(0).join());
  const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.textContent);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);

  await runner.check('a menu: arrows go round, letters find, Enter chooses, and the focus comes back', async () => {
    await page.focus('#menu'); await page.keyboard.press('Enter');
    expect(await focused(), 'ReadEnter', 'the first row');
    await page.keyboard.press('ArrowUp'); expect(await focused(), 'Move to trash', 'up from the first');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('r'); expect(await focused(), 'Rename', 'the next row on R');
    await page.keyboard.press('Enter');
    expect(await did(), 'rename', 'what was done');
    expect(await page.locator('.c-menu').count(), 0, 'menus left open'); expect(await focused(), 'menu', 'the focus');
  });
  await runner.check('a menu: Esc, a press outside and its own button close it, and nothing is done', async () => {
    await page.click('#menu'); await page.keyboard.press('Escape'); expect(await focused(), 'menu', 'the focus after Esc');
    await page.click('#menu'); await page.mouse.click(700, 600); expect(await page.locator('.c-menu').count(), 0, 'menus after a press outside');
    await page.click('#menu'); await page.click('#menu'); expect(await page.locator('.c-menu').count(), 0, 'menus after its button');
    expect(await did(), '', 'what was done');
  });
  await runner.check('a menu at the edge stays in the window, and the shell keys rest while it is open', async () => {
    const was = await theme();
    await page.click('#low');
    const b = await page.locator('.c-menu').boundingBox();
    if (b.x < 0 || b.y < 0 || b.x + b.width > 1280 || b.y + b.height > 800) throw new Error('outside the window: ' + JSON.stringify(b));
    await page.keyboard.press('t'); await page.waitForTimeout(500); expect(await theme(), was, 'the theme');
    await page.keyboard.press('Escape');
  });
  await runner.check('a dialog: starts in its field, holds the focus, says what is wrong, and gives back the answer', async () => {
    await page.click('#new');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.c-dialog p.c-wrong:not([hidden])');
    expect(await page.locator('.c-dialog p.c-wrong').innerText(), 'Give it a title first.', 'the sentence');
    for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
    if (!(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('dialog')))) throw new Error('the focus left the dialog');
    await page.fill('.c-dialog .c-input', 'The Salt Road'); await page.press('.c-dialog .c-input', 'Enter');
    await page.waitForSelector('.c-dialog', { state: 'detached' });
    expect(await did(), 'The Salt Road', 'the answer'); expect(await focused(), 'new', 'the focus');
  });
  await runner.check('a dialog: Esc closes it and nothing is done', async () => {
    await page.click('#new'); await page.keyboard.type('Half a ti'); await page.keyboard.press('Escape');
    await page.waitForSelector('.c-dialog', { state: 'detached' });
    expect(await did(), '', 'the answer'); expect(await focused(), 'new', 'the focus');
  });
  await runner.check('a message with something still to do stays until it is done', async () => {
    await page.evaluate(() => undoable());
    await page.waitForTimeout(3000);
    await page.click('#toast .c-button');
    expect(await did(), 'undo', 'what was done'); expect(await page.locator('#toast').isHidden(), true, 'the message gone');
  });
  await runner.check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
