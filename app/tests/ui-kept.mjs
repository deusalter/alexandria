#!/usr/bin/env node
// What you chose or wrote is still there after a reload, and a book added from the empty Reader opens there.
import { createSampleEpub, startRealServer, launchBrowser, createRunner, authenticateContext, waitForCondition, dressAll } from './ui-harness.mjs';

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
    await page.waitForSelector('.page.reader .column .blk:has-text("Every coast begins with a mark")', { timeout: 10000 }); // the page of another book lies open here until yours is there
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
    await dressAll(page); // a theme is worn once its sheet is here, and this reads it at once
    const worn = () => page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.light].join(' '));
    const before = await worn();
    const press = name => page.evaluate(async n => { (await import('/ui/js/themes.js'))[n](); }, name);
    await press('nextTheme');
    await press('toggleLight');
    await page.waitForFunction(() => !document.documentElement.dataset.moves);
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
  await runner.check('of a list that several windows change each saves its own part, also when a save was refused, after a reload, and as it closes', async () => {
    const windows = await browser.newContext(); await authenticateContext(windows, srv);
    // Refused inside the page, so that what a closing page sends is refused too.
    await windows.addInitScript(() => { const real = window.fetch; window.fetch = (url, o) => (sessionStorage.getItem('refuse') && o?.method === 'PUT' && String(o.body).includes('"bookmarks.') ? Promise.reject(new TypeError('refused')) : real(url, o)); });
    const refuse = (p, yes) => p.evaluate(y => (y ? sessionStorage.setItem('refuse', '1') : sessionStorage.removeItem('refuse')), yes);
    const KEY = 'bookmarks.w-x', open = async () => {
      const p = await windows.newPage(); p.on('pageerror', e => errors.push(e.message));
      await p.goto(srv.baseUrl + '/ui/index.html#library'); await p.waitForSelector('.page.library'); return p;
    };
    const change = (p, add, take = null) => p.evaluate(async ([key, add, take]) => { const { store } = await import('/ui/js/store.js'); await store.change(key, l => [...l.filter(x => x.at !== take), ...(add ? [{ at: add }] : [])]); return store.get(key).map(x => x.at).join(''); }, [KEY, add, take]);
    const there = async () => ((await (await fetch(srv.baseUrl + '/api/state', { headers: srv.headers })).json()).state[KEY] || []).map(x => x.at).sort().join('');
    const then = async (want, what) => { let got; try { await waitForCondition(async () => (got = await there()) === want, ''); } catch { throw new Error(`${what}: ${got} instead of ${want}`); } };
    const a = await open(), b = await open();
    await refuse(a, true); if (await change(a, 'a') !== 'a') throw new Error('Not on the page at once');
    await change(b, 'b'); await then('b', 'one window is refused, the other not'); await refuse(a, false);
    if (await change(a, 'c') !== 'bac') throw new Error('The page does not have what the other window did'); await then('abc', 'with its next change the first saves both of its own');
    await refuse(a, true); await change(a, 'd', 'b'); const c = await open(); await then('acd', 'a window that opens meanwhile saves what was kept');
    await change(c, 'e', 'a'); await change(b, 'f'); await then('cdef', 'and the others go on'); await refuse(a, false); await change(a, 'g'); await then('cdefg', 'nothing is undone by the one that comes late');
    await refuse(a, true); await change(a, 'h', 'c'); await change(b, 'i'); await a.reload(); await a.waitForSelector('.page.library'); await then('cdefgi', 'still refused after a reload'); await refuse(a, false); await a.reload(); await then('defghi', 'and saved after another');
    await refuse(a, true); await change(a, 'j', 'd'); await change(b, 'k'); await refuse(a, false); await a.goto('about:blank'); await then('efghijk', 'saved as it closes');
    // What you take back counts, also when neither was saved; and what was saved long ago is not done again.
    const again = async p => { await p.reload(); await p.waitForSelector('.page.library'); }, d = await open(), e = await open();
    for (const [how, first, second, want] of [['taken out, reloaded, put in', [null, 'e'], ['e'], 'efghijk'], ['put in, reloaded, taken out', ['x'], [null, 'x'], 'efghijk']]) {
      await refuse(d, true); await change(d, ...first); await again(d); await change(d, ...second); await again(d); await refuse(d, false); await again(d); await change(e, 'z'); await change(e, null, 'z'); await then(want, how);
    }
    await refuse(d, true); for (let i = 0; i < 4; i++) { await change(d, 'q'); await change(d, null, 'q'); await again(d); }
    const kept = await d.evaluate(() => Object.entries(localStorage).filter(([k]) => /state-pending.*bookmarks/.test(k)).map(([, v]) => JSON.parse(v).did.length)); if (Math.max(...kept) > 1) throw new Error('The same thing is kept again and again: ' + kept);
    await refuse(d, false); await again(d); await change(d, 'z'); await change(d, null, 'z'); await then('efghijk', 'set and taken away four times over reloads');
    await d.evaluate(() => { const real = Storage.prototype.removeItem; Storage.prototype.removeItem = function (k) { if (!k.includes('"') && !/bookmarks/.test(k)) real.call(this, k); }; });
    await change(d, 'y'); await then('efghijky', 'saved, and the browser’s copy left behind'); await change(e, 'z'); await change(e, null, 'y'); await change(e, null, 'z'); await then('efghijk', 'taken out in another window'); await d.close(); const f = await open(); await change(f, 'z'); await change(f, null, 'z'); await then('efghijk', 'and it does not come back');
    await refuse(b, true); await change(b, 'w'); await (await open()).close(); await then('efghijkw', 'saved by another window while this one is open'); await refuse(b, false); if ((await change(b, null, 'w')).includes('w')) throw new Error('It stands there again'); await then('efghijk', 'and taken out here');
    await refuse(b, true); await change(b, 'v'); const g = await open(); await then('efghijkv', 'once more'); await change(g, null, 'v'); await then('efghijk', 'taken out there'); await refuse(b, false); await b.goto('about:blank'); await change(g, 'z'); await change(g, null, 'z'); await then('efghijk', 'and the window that closes does not bring it back');
    await windows.close();
  });

  await runner.check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
