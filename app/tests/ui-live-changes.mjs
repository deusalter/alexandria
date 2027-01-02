#!/usr/bin/env node
// What another window, an agent or your own editor writes appears by itself, and never takes anything from under your hands.
// Here the shelf and your days; the page you read is in -b, the notes in its margin in -c, what you write in -d.
import { DAYBOOK, openDaybook } from './helpers/daybook.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { importEpubApi, nav, waitForCondition } from './ui-harness.mjs';
import { book, equal, liveChanges } from './helpers/live-changes.mjs';

await liveChanges(async (t) => {
  const { check, srv, page, one, send, start, onPage, elsewhere } = t;

  await check('a book added elsewhere stands on the shelf', async () => {
    await start('#library');
    await importEpubApi(srv.baseUrl, book('Fog Over Skerries'), 'fog.epub');
    await onPage('Fog Over Skerries');
  });

  await check('what was added while the page was being opened, before it listened, is there too', async () => {
    let go; const held = new Promise(r => { go = r; }); await page.route('**/api/session/ticket?target=events', async r => { await held; await r.continue(); });
    await page.goto('about:blank'); await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#library'); await onPage('Fog Over Skerries');
    await importEpubApi(srv.baseUrl, book('Between Tides'), 'between.epub'); go(); await onPage('Between Tides'); await page.unroute('**/api/session/ticket?target=events');
  });

  await check('a menu you have open stays open, and the shelf is drawn again after it', async () => {
    const order = await nav.isRailOpen(page) ? page.getByRole('button', { name: 'Add from' }) : page.getByRole('button', { name: /^Order/ });
    await order.click();
    await elsewhere(() => importEpubApi(srv.baseUrl, book('Low Water'), 'low.epub'));
    equal(await order.getAttribute('aria-expanded'), 'true', 'The menu');
    await page.keyboard.press('Escape');
    await onPage('Low Water');
  });

  await check('the book you are pressing when another one comes is the one you get', async () => {
    const book1 = page.locator('.shelf [role=option][aria-selected=false]').first(), id = await book1.getAttribute('id'), b = await book1.boundingBox();
    const chapter = await page.evaluate(async id => (await import('/ui/js/archive.js')).A.get(id).toc[0].textId, id.slice(5));
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
    await elsewhere(() => importEpubApi(srv.baseUrl, book('Spring Tide'), 'spring.epub'));
    await page.mouse.up();
    await page.waitForSelector(`#${id}[aria-selected=true]`);
    await page.waitForSelector('.lib-flap:not([hidden]) .lib-flap-open');
    await page.locator('.lib-flap .lib-flap-open').click();
    await page.waitForSelector('.page.reader .blk');
    equal(await page.evaluate(() => window.AX.state.page.id), chapter, 'the chapter of the pressed book');
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForSelector('.page.library .shelf');
    await onPage('Spring Tide');
  });

  await check('a book that came while you pressed one is there when the press ends in something else, a drag or a menu', async () => {
    const b = await page.locator('.shelf [role=option][aria-selected=false]').first().boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
    await elsewhere(() => importEpubApi(srv.baseUrl, book('Neap Tide'), 'neap.epub'));
    equal(await page.getByText('Neap Tide').count(), 0, 'The book on the shelf while you press');
    await page.evaluate(() => document.querySelector('.shelf').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
    await onPage('Neap Tide');
    await page.mouse.up();
  });

  await check('the classic you chose stays chosen, with the keyboard on the shelf, when another is added elsewhere', async () => {
    await start('#library/classics');
    await page.waitForSelector('.shelf .offered');
    await page.locator('.shelf').focus(); await page.keyboard.press('End');
    const title = await page.locator('.lib-title').innerText(), outlines = await page.locator('.shelf .offered').count();
    const { books } = await (await fetch(srv.baseUrl + '/api/starters', { headers: srv.headers })).json();
    await send('POST', '/api/starters/' + books[1].name);
    await page.waitForFunction(n => document.querySelectorAll('.shelf .offered').length === n - 1, outlines);
    equal(await page.locator('.lib-title').innerText(), title, 'The one chosen');
    equal(await page.evaluate(() => document.activeElement === document.querySelector('.shelf')), true, 'The keyboard is on the shelf');
  });

  await check('an entry written with another editor appears among your days', async () => {
    await start(DAYBOOK);
    const dir = path.join(srv.archiveDir, 'memory', 'yours');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '2026-03-04-the-harbour.md'), '---\ntitle: The harbour at low water\ndate: 2026-03-04\n---\n\nThe chain lay bare to the third ring.\n');
    await onPage('The harbour at low water');
  });

  await check('a quick note shows at once while the box for today is empty, and the cursor stays in it', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'yours'), before = new Set(fs.readdirSync(dir)), made = () => fs.readdirSync(dir).filter(f => !before.has(f));
    await start(DAYBOOK);
    const d = new Date(), date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const title = `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'long' })} ${d.getFullYear()}`, quick = body => send('POST', '/api/memory', { date, title, body });
    const today = page.locator('.today .db-write');
    await today.click(); await quick('Slipped in from the slip.'); await onPage('Slipped in from the slip.');
    equal(await page.evaluate(() => document.activeElement.matches('.today .db-write') && !document.activeElement.value), true, 'The cursor, in the empty box for today');
    // Words typed just before the days are drawn again stay in today's place.
    await page.keyboard.type('Mine, just typed');
    await quick('Slipped in while you wrote.');
    await page.evaluate(() => document.activeElement.blur());
    await onPage('Slipped in while you wrote.');
    await waitForCondition(() => page.evaluate(() => { const t = document.querySelector('.today'); return (t.querySelector('textarea')?.value || t.innerText).includes('Mine, just typed'); }), 'Your words are in today’s place');
    await waitForCondition(() => made().some(f => fs.readFileSync(path.join(dir, f), 'utf8').includes('Mine, just typed')), 'Your words are saved');
    await start('#library'); // today is left as it was found
    for (const f of made()) fs.rmSync(path.join(dir, f));
  });

  await check('a box you emptied keeps your undo, and a slow first save is shown once', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'yours'), before = new Set(fs.readdirSync(dir)), made = () => fs.readdirSync(dir).filter(f => !before.has(f));
    const d = new Date(), date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const title = `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'long' })} ${d.getFullYear()}`, quick = body => send('POST', '/api/memory', { date, title, body });
    await start(DAYBOOK);
    const today = page.locator('.today .db-write');
    await today.click(); await page.keyboard.type('Second thoughts'); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
    await elsewhere(() => quick('Slipped in over an emptied box.'));
    await page.keyboard.press('Control+z');
    equal(await today.inputValue(), 'Second thoughts', 'Your words, undone back');
    let answer; const held = new Promise(done => { answer = done; });
    await page.route('**/api/memory', async r => { if (r.request().method() === 'POST') { const got = await r.fetch(); await held; await r.fulfill({ response: got }); } else await r.fallback(); });
    await page.evaluate(() => document.activeElement.blur());
    await onPage('Slipped in over an emptied box.');
    const times = () => page.evaluate(() => { const db = document.querySelector('.db'); return [db.innerText, ...[...db.querySelectorAll('textarea')].map(t => t.value)].join('\n').split('Second thoughts').length - 1; });
    equal(await times(), 1, 'Times your words are shown while they are on their way');
    const answered = page.waitForResponse(r => r.url().endsWith('/api/memory') && r.request().method() === 'POST');
    answer(); await answered; await page.unroute('**/api/memory');
    await waitForCondition(() => made().some(f => fs.readFileSync(path.join(dir, f), 'utf8').includes('Second thoughts')), 'Your words are saved');
    await start('#library');
    for (const f of made()) fs.rmSync(path.join(dir, f));
  });

  await check('a box emptied while its first save is on the way stays empty', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'yours'), before = new Set(fs.readdirSync(dir)), made = () => fs.readdirSync(dir).filter(f => !before.has(f));
    const d = new Date(), date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const title = `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'long' })} ${d.getFullYear()}`;
    await start(DAYBOOK);
    let answer; const held = new Promise(done => { answer = done; });
    await page.route('**/api/memory', async r => { if (r.request().method() === 'POST') { const got = await r.fetch(); await held; await r.fulfill({ response: got }); } else await r.fallback(); });
    const asked = page.waitForRequest(r => r.url().endsWith('/api/memory') && r.method() === 'POST');
    await page.locator('.today .db-write').click(); await page.keyboard.type('Never mind this'); await asked;
    await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
    await elsewhere(() => send('POST', '/api/memory', { date, title, body: 'Slipped in during a slow save.' }));
    await page.evaluate(() => document.activeElement.blur());
    await onPage('Slipped in during a slow save.');
    const shown = () => page.evaluate(() => { const db = document.querySelector('.db'); return [db.innerText, ...[...db.querySelectorAll('textarea')].map(t => t.value)].join('\n').includes('Never mind this'); });
    equal(await shown(), false, 'The words you took out, while their save is on the way');
    const answered = page.waitForResponse(r => r.url().endsWith('/api/memory') && r.request().method() === 'POST');
    answer(); await answered; await page.unroute('**/api/memory');
    await waitForCondition(() => made().every(f => !fs.readFileSync(path.join(dir, f), 'utf8').includes('Never mind this')), 'The file is emptied');
    await page.waitForTimeout(1000);
    equal(await shown(), false, 'The words you took out, once the save has landed');
    await start('#library');
    for (const f of made()) fs.rmSync(path.join(dir, f));
  });

  await check('what you write today is left alone, and what came meanwhile is there after it, with your words', async () => {
    await start(DAYBOOK);
    const today = page.locator('.today .db-write');
    await today.click(); await page.keyboard.type('Half a thou');
    await page.evaluate(() => { window.__box = document.activeElement; });
    await elsewhere(async () => fs.writeFileSync(path.join(srv.archiveDir, 'memory', 'yours', '2026-03-05-the-buoy.md'), '---\ntitle: The buoy came back\ndate: 2026-03-05\n---\n\nGreen side up.\n'));
    equal(await page.evaluate(() => window.__box.isConnected && document.activeElement === window.__box), true, 'The field you write in');
    await page.keyboard.type('ght'); await page.evaluate(() => document.activeElement.blur());
    await onPage('The buoy came back');
    await waitForCondition(() => page.evaluate(() => { const t = document.querySelector('.today'); return (t.querySelector('textarea')?.value || t.innerText).includes('Half a thought'); }), 'Your words are there');
  });

  await check('what you write today stays on the page when the archive was read just before it was saved, and follows another editor after that', async () => {
    const dir = path.join(srv.archiveDir, 'memory', 'yours'), says = words => waitForCondition(() => page.evaluate(w => { const t = document.querySelector('.today'); return (t.querySelector('textarea')?.value || t.innerText).includes(w); }, words), `Today says "${words}"`);
    const mine = () => fs.readdirSync(dir).map(f => path.join(dir, f)).find(f => fs.readFileSync(f, 'utf8').includes('Half a thought'));
    await waitForCondition(mine, 'What you wrote before is saved');
    for (let was = -1, now; (now = await page.evaluate(() => window.__told || 0)) !== was; was = now) await page.waitForTimeout(700); // and told of: a file that comes in the same moment is taken for this window's (#31)
    let go; const held = new Promise(r => { go = r; }); let read = false;
    await page.route('**/api/corpus.js*', async r => { const got = await r.fetch({ headers: { ...r.request().headers(), ...srv.headers } }); if (!read) { read = true; await held; } await r.fulfill({ response: got }); });
    try {
      fs.writeFileSync(path.join(dir, '2026-03-07-the-ferry.md'), '---\ntitle: The ferry was late\ndate: 2026-03-07\n---\n\nFog.\n');
      await waitForCondition(() => read, 'The archive is read before the save', 10000);
      await page.locator('.today .sheet').click(); await page.locator('.today .md-edit').waitFor(); await page.keyboard.press('End');
      const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/api/memory/'));
      await page.keyboard.type(' and the rest of it'); await page.evaluate(() => document.activeElement.blur());
      await saved; go();
      await onPage('The ferry was late'); await says('Half a thought and the rest of it');
    } finally { go(); await page.unroute('**/api/corpus.js*'); }
    fs.writeFileSync(mine(), fs.readFileSync(mine(), 'utf8').replace('Half a thought', 'A whole thought'));
    await says('A whole thought and the rest of it');
  });

  await check('a note you have open is not drawn again, and your days have what came when you go back to them', async () => {
    await start('#human-memory/new/');
    const title = page.locator('.nt-leaf textarea').first();
    await title.click(); await page.keyboard.type('Tide tables');
    await page.evaluate(() => { window.__title = document.activeElement; });
    await elsewhere(async () => fs.writeFileSync(path.join(srv.archiveDir, 'memory', 'yours', '2026-03-06-the-lamp.md'), '---\ntitle: The lamp was mended\ndate: 2026-03-06\n---\n\nIt burns.\n'));
    equal(await page.evaluate(() => window.__title.isConnected && document.activeElement === window.__title && window.__title.value), 'Tide tables', 'The note');
    await openDaybook(page);
    await onPage('The lamp was mended');
  });

  await check('twenty pairs of close alexandria:wake events keep one open stream and /api/health answers', async () => {
    await start('#library');
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const openedBefore = await page.evaluate(() => window.__streams.length);
    for (let i = 0; i < 20; i++) {
      const gap = i % 3; // 0, 1, 2 ms
      if (gap === 0) {
        await page.evaluate(() => {
          window.dispatchEvent(new CustomEvent('alexandria:wake'));
          window.dispatchEvent(new CustomEvent('alexandria:wake'));
        });
      } else {
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('alexandria:wake')));
        await delay(gap);
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('alexandria:wake')));
      }
      await delay(15);
    }
    await waitForCondition(
      () => page.evaluate(() => {
        const live = window.__streams.filter((s) => s.readyState !== EventSource.CLOSED);
        return live.length === 1 && live[0].readyState === EventSource.OPEN;
      }),
      'exactly one open EventSource in browser after twenty wake pairs',
      10000
    );
    // Confirm the browser's HTTP/1.1 connection pool is not starved: /api/health must answer promptly from inside the page.
    const health = await Promise.race([
      page.evaluate(async () => {
        const res = await fetch('/api/health');
        return { ok: res.ok, status: res.status };
      }),
      delay(5000).then(() => ({ ok: false, status: 'timeout' })),
    ]);
    equal(health, { ok: true, status: 200 }, '/api/health from page after twenty wake pairs');
    const counts = await page.evaluate(() => ({
      total: window.__streams.length,
      open: window.__streams.filter((s) => s.readyState !== EventSource.CLOSED).length,
    }));
    equal(counts.open, 1, 'open EventSource count in page');
    if (counts.total <= openedBefore) throw new Error(`expected wake pairs to open new EventSource (before=${openedBefore}, total=${counts.total})`);
    // Confirm the single surviving stream still delivers live updates.
    await elsewhere(() => importEpubApi(srv.baseUrl, book('After Twenty Wakes'), 'wakes.epub'));
    await onPage('After Twenty Wakes');
  });
});
