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

  await runner.check('a book opens, also when the archive is read again each time before its chapters or their words come', async () => {
    const work = await page.evaluate(() => window.ALEXANDRIA.works[0].id), words = u => /^\/api\/(texts\/[^/]+|works\/[^/]+\/texts)$/.test(u.pathname);
    for (const address of ['#reader/' + work, '#reader']) {
      let asked = 0, reading = false; // what reading it again asks for itself goes through
      const between = async r => {
        if (!reading) {
          reading = true; asked++;
          await page.evaluate(async () => { await (await import('/ui/js/archive.js')).refresh(); }).catch(() => {});
          reading = false;
        }
        await r.continue().catch(() => {});
      };
      await page.route(words, between);
      await at(address);
      await page.waitForSelector('.page.reader .column .blk', { timeout: 10000 }).catch(() => { throw new Error(`${address}: asked for ${asked} times, and never there`); });
      await page.unroute(words, between);
      if (!asked) throw new Error(address + ': its chapters were not asked for');
    }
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
      return lastKept.includes(`"theme":"${theme}"`) && lastKept.includes(`"light":"${light}"`);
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
    const ed = page.locator('.writing-page .cm-content'), drafts = '**/api/manuscripts/*/draft';
    const says = words => page.waitForFunction(w => document.querySelector('.writing-page .cm-content')?.innerText.includes(w), words, { timeout: 6000 });
    await ed.waitFor();
    await page.route(drafts, r => (r.request().method() === 'PUT' ? r.abort() : r.continue()));
    await page.waitForFunction(() => document.activeElement?.closest('.cm-content'));
    await page.keyboard.press('Enter'); // from the chapter's name to its words
    await page.keyboard.type('Nobody remembered when it was cut.');
    await page.evaluate(async () => { const t = await import('/ui/js/themes.js'); t.nextTheme(); });
    await says('Nobody remembered when it was cut.');
    await page.locator('.read-status', { hasText: 'Try now' }).waitFor({ timeout: 8000 });
    page.once('dialog', d => d.accept());
    await page.reload();
    await says('Nobody remembered when it was cut.');
    // Failing again as the place is drawn again, then answered: the words arrive with nothing typed.
    await ed.focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' Nobody asked.');
    await page.evaluate(async () => { const t = await import('/ui/js/themes.js'); t.nextTheme(); });
    await says('Nobody asked.');
    const arrives = page.waitForResponse(r => /draft/.test(r.url()) && r.request().method() === 'PUT' && r.ok(), { timeout: 40000 });
    await page.unroute(drafts);
    await arrives;
    await page.waitForFunction(() => !Object.keys(localStorage).some(k => k.startsWith('alexandria.unsaved.')), null, { timeout: 5000 });
    await page.reload();
    await says('Nobody remembered when it was cut. Nobody asked.');
  });
  await runner.check('words the server refuses are not sent again and again, and stay', async () => {
    const drafts = '**/api/manuscripts/*/draft', error = page.locator('.read-status', { hasText: 'Try now' }); let tries = 0, answer = r => r.fulfill({ status: 413, contentType: 'application/json', body: '{"error":"Too long."}' });
    await page.route(drafts, r => { if (r.request().method() !== 'PUT') return r.continue(); tries++; return answer(r); });
    await page.locator('.writing-page .cm-content').focus(); await page.keyboard.press('Control+End'); await page.keyboard.type(' Too much.');
    await error.waitFor({ timeout: 8000 }); const refused = tries; await page.waitForTimeout(2600);
    if (tries !== refused) throw new Error('Sent again after the server had refused it');
    answer = r => r.continue(); const arrives = page.waitForResponse(r => /draft/.test(r.url()) && r.request().method() === 'PUT' && r.ok(), { timeout: 8000 });
    await error.getByRole('button').click(); await arrives; await page.unroute(drafts);
  });
  await runner.check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
