#!/usr/bin/env node
// What you chose or wrote is still there after a reload, and a book added from the empty Reader opens there.
import { createSampleEpub, startRealServer, launchBrowser, createRunner, authenticateContext, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
let srv = null, browser = null;
try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(page.context(), srv);
  page.on('pageerror', e => errors.push(e.message));
  const at = rest => page.goto('about:blank').then(() => page.goto(srv.baseUrl + '/ui/index.html' + rest));

  await runner.check('a book added from the empty Reader opens in the Reader', async () => {
    await at('#reader');
    await page.locator('.lib-picker').first().setInputFiles({ name: 'soundings.epub', mimeType: 'application/epub+zip', buffer: createSampleEpub() });
    await page.waitForSelector('.page.reader .column .blk', { timeout: 10000 });
  });

  await runner.check('a theme and a light you choose outlast the ones named in the address', async () => {
    await at('?theme=mordant&light=day#library');
    await page.waitForSelector('.page.library');
    const worn = () => page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.light].join(' '));
    const before = await worn();
    const press = name => page.evaluate(async n => { (await import('/ui/js/themes.js'))[n](); }, name);
    await press('nextTheme');
    await press('toggleLight');
    const chosen = await worn();
    if (chosen === before) throw new Error('Nothing changed: ' + chosen);
    const [theme, light] = chosen.split(' ');
    let lastKept = '';
    await waitForCondition(async () => {
      lastKept = JSON.stringify(await (await fetch(srv.baseUrl + '/api/state', { headers: srv.headers })).json());
      return lastKept.includes(`"theme":"${theme}"`) && lastKept.includes(`"light.${theme}":"${light}"`);
    }, 'The server never kept ' + chosen, 10000).catch((err) => {
      throw new Error(`${err.message}: ${lastKept}`);
    });
    await page.reload();
    await page.waitForSelector('.page.library');
    if (await worn() !== chosen) throw new Error('Chose ' + chosen + ', got ' + await worn());
    // The way in from outside: the plain address, and one that names a theme for this visit only.
    const open = async rest => { await page.goto('about:blank'); await page.goto(srv.baseUrl + rest); await page.waitForSelector('.page.library'); return worn(); };
    let got = await open('/');
    if (got !== chosen) throw new Error('Chose ' + chosen + ', and the plain address opened ' + got);
    got = await open('/?theme=tacet');
    if (!got.startsWith('tacet ')) throw new Error('Asked for tacet, got ' + got);
    got = await open('/');
    if (got !== chosen) throw new Error('A theme named once replaced ' + chosen + ' with ' + got);
  });

  await runner.check('words whose save failed outlast a new theme and a reload, and are sent again', async () => {
    const made = await (await fetch(srv.baseUrl + '/api/manuscripts', { method: 'POST', headers: { 'content-type': 'application/json', ...srv.headers }, body: JSON.stringify({ title: 'The Salt Bench' }) })).json();
    const id = (made.manuscript || made).id;
    await at('#studio/' + id);
    const ed = page.locator('textarea.live-editor');
    await ed.waitFor();
    const chapters = '**/api/manuscripts/*/chapters/*';
    await page.route(chapters, r => (r.request().method() === 'PUT' ? r.abort() : r.continue()));
    await ed.fill('Nobody remembered when it was cut.');
    await page.evaluate(async () => { const t = await import('/ui/js/themes.js'); t.nextTheme(); });
    await page.waitForFunction(() => document.querySelector('textarea.live-editor')?.value === 'Nobody remembered when it was cut.');
    page.once('dialog', d => d.accept());
    await page.reload();
    await ed.waitFor();
    if (await ed.inputValue() !== 'Nobody remembered when it was cut.') throw new Error('Lost on reload: ' + await ed.inputValue());
    // Failing again as the place is drawn again, then answered: drawn once more, the words arrive with nothing typed.
    await ed.fill('Nobody remembered who cut it.');
    await page.evaluate(async () => { const t = await import('/ui/js/themes.js'); t.nextTheme(); });
    await page.waitForFunction(() => document.querySelector('textarea.live-editor')?.value === 'Nobody remembered who cut it.');
    const arrives = page.waitForResponse(r => /chapters/.test(r.url()) && r.request().method() === 'PUT' && r.ok(), { timeout: 15000 });
    await page.unroute(chapters);
    await page.evaluate(async () => { const t = await import('/ui/js/themes.js'); t.nextTheme(); });
    await arrives;
    await page.waitForFunction(() => !Object.keys(sessionStorage).some(k => k.startsWith('alexandria.draft.')), null, { timeout: 5000 });
    await page.reload();
    await ed.waitFor();
    if (await ed.inputValue() !== 'Nobody remembered who cut it.') throw new Error('Not on the server: ' + await ed.inputValue());
  });
  await runner.check('a save that failed is tried again by itself, and one the server refused is not', async () => {
    const chapters = '**/api/manuscripts/*/chapters/*', ed = page.locator('textarea.live-editor'), error = page.locator('.live-save-mark.is-error');
    let tries = 0, answer = r => r.abort();
    await page.route(chapters, r => { if (r.request().method() !== 'PUT') return r.continue(); tries++; return answer(r); });
    await ed.fill('It was cut in the winter of the salt.');
    await error.waitFor({ timeout: 5000 });
    await ed.blur(); // leaving the text is a try as well
    await waitForCondition(() => tries >= 2, 'a try on leaving the text', 5000); await error.waitFor({ timeout: 5000 });
    await error.locator('button').focus(); const before = tries;
    await waitForCondition(() => tries > before, 'a try with nothing typed or clicked', 9000);
    if (!await error.locator('button').evaluate(b => b === document.activeElement)) throw new Error('A try nobody asked for took the focus from Retry');
    const arrives = page.waitForResponse(r => /chapters/.test(r.url()) && r.request().method() === 'PUT' && r.ok(), { timeout: 14000 });
    answer = r => r.continue();
    await arrives;
    await page.locator('.live-save-mark.is-saved').waitFor({ timeout: 5000 });
    answer = r => r.fulfill({ status: 413, contentType: 'application/json', body: '{"error":"Too long."}' });
    await ed.fill('Nobody asked who had cut it.'); await error.waitFor({ timeout: 5000 });
    const refused = tries; await page.waitForTimeout(2600);
    if (tries !== refused) throw new Error('Sent again after the server had refused it');
    if (await ed.inputValue() !== 'Nobody asked who had cut it.') throw new Error('The words are gone');
    await page.unroute(chapters); await error.locator('button').click(); await page.locator('.live-save-mark.is-saved').waitFor({ timeout: 5000 });
  });
  await runner.check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
