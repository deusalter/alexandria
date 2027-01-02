#!/usr/bin/env node
// The first ten minutes: every word on the first shelf leads somewhere, and what you began without a title gets one from where you see it.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, nav, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, errors = [];
const srv = await startRealServer(), browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); page.setDefaultTimeout(8000);
page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await authenticateContext(page.context(), srv);
const go = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`); };
const from = async () => { await nav.addFrom(page); await page.waitForSelector('[role=menuitem]'); const all = await page.locator('[role=menuitem]').allInnerTexts(); await page.keyboard.press('Escape'); return all; };
const titled = () => JSON.parse(fs.readFileSync(path.join(srv.archiveDir, 'manuscripts/ms-untitled/manuscript.json'), 'utf8')).title, hash = () => page.evaluate(() => location.hash);
const make = (title) => fetch(srv.baseUrl + '/api/manuscripts', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ title, kind: 'novel' }) }).then((r) => r.json()).then((x) => x.manuscript);
try {
  await runner.check('while the ten classics are before you, no word offers to take you to them', async () => {
    await go('library'); await page.waitForSelector('.shelf [role=option][aria-selected=true]'); const all = await from(); ok(all.includes('A folder') && !all.includes('Ten classics'), all.join(', '));
  });
  await runner.check('a file of a kind that is not read is not offered to be tried again', async () => {
    const [ask] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.lib-import').click()]); await ask.setFiles({ name: 'cover.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('no book') });
    await page.getByText('1 not added').first().click(); const row = page.locator('.adding-row'); await row.waitFor(); ok(/Unsupported/.test(await row.innerText()) && !/Try again/.test(await row.innerText()), await row.innerText()); await row.getByText('Leave it').click(); await row.waitFor({ state: 'hidden' });
  });
  await runner.check('the blank sheet of the Studio opens without an error', async () => { await go('studio'); await page.waitForSelector('.blank-text:focus'); await page.waitForTimeout(200); ok(!errors.length, errors.join('; ')); });
  await runner.check('an untitled piece is named from the shelf, by keyboard, and one with a title is not asked', async () => {
    const { id } = await make('Untitled'); await go('library'); await page.locator(`#book-${id}`).click(); await page.locator('.lib-flap').getByRole('link', { name: 'Name it' }).click(); await page.waitForSelector('.pp-book:focus');
    ok(await hash() === '#studio/' + id || (await hash()).startsWith(`#studio/${id}/`), await hash()); await page.keyboard.type('The Fog Ferry'); await page.keyboard.press('Enter');
    await waitForCondition(async () => titled() === 'The Fog Ferry', 'it has no name'); await page.keyboard.press('Escape'); await nav.place(page, '#library');
    await page.locator('.lib-title', { hasText: 'The Fog Ferry' }).waitFor(); ok(!await page.getByText('Name it').count(), 'it is asked again'); ok((await from()).includes('Ten classics'), 'the ten cannot be found from your own shelf');
  });
  await runner.check('it goes there also when the Studio stood open on it, and Back leads to the shelf', async () => {
    const { id } = await make('Untitled'); await go('studio/' + id); await page.waitForSelector('.cm-content:focus'); await page.keyboard.type('The lamp was lit.'); await page.mouse.move(400, 300); await page.mouse.move(420, 330, { steps: 4 });
    await page.keyboard.press('Alt+ArrowLeft').catch(() => {}); await go('library'); await page.locator(`#book-${id}`).click(); await page.getByText('Name it').click(); await page.waitForSelector('.pp-book:focus'); ok(await page.locator('.pp-book').inputValue() === '', 'Untitled stands in it as if you had written it');
    await page.goBack(); await page.waitForSelector('.shelf [role=option]'); ok(await hash() === '#library', await hash());
  });
  await runner.check('no errors', () => ok(!errors.length, errors.join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
