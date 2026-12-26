#!/usr/bin/env node
// A note that shows a file which comes later, or was written a moment ago: it appears by itself, whichever is first, the
// file, the word that it is there, or the page; and what you are writing in meanwhile stays under your hands.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [], must = (ok, what) => { if (!ok) throw new Error(what); }, is = (got, want, what) => must(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let srv = null, browser = null;
try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes'), file = (n) => path.join(root, n), put = (n, words) => { fs.mkdirSync(path.dirname(file(n)), { recursive: true }); fs.writeFileSync(file(n), words); };
  put('Harbour.md', 'First words.\n\n![[Later/Chart.png]]\n\n![[Tide]]\n\n![[Wide.base#Boats]]\n\n![[Log.csv]]\n\nLast words.\n');
  put('Early.md', 'See ![[Mark.png]] and ![[Buoy.base]]\n\n![[Shoal]]\n'); put('Way.md', 'To [[Lantern]] we go.\n');
  put('Wall.canvas', JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'On the wall: ![[Lamp.png]]', x: 0, y: 0, width: 300, height: 200 }], edges: [] }));
  srv = await srv.restart(); browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  /** A page that counts what it hears from the server. before: what is held back is set up before it is opened. */
  const open = async (name, until, before) => {
    const p = await context.newPage(); p.setDefaultTimeout(process.env.CI ? 20000 : 9000); p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(() => { const Plain = window.EventSource; window.heard = []; window.EventSource = class extends Plain { constructor(...a) { super(...a); this.addEventListener('ready', () => { window.ready = true; }); this.addEventListener('change', (e) => window.heard.push(...JSON.parse(e.data).changes.map((c) => (c.action === 'removed' ? 'gone ' : '') + c.relPath))); } }; });
    await before?.(p); await p.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/${encodeURIComponent(name)}`); if (until) await p.waitForSelector(until); await p.waitForFunction(() => window.ready);
    return { p, hears: (n) => p.waitForFunction((n) => window.heard.includes(n), n) };
  };
  /** Every answer to where a file is, held back until you say so. */
  const holdAnswers = async (p) => { let go; const said = new Promise((r) => { go = r; }), got = []; await p.route('**/api/notes/resolve?*', async (r) => { if (r.request().url().includes('sync=1')) return r.continue(); const answer = await r.fetch(); got.push(await answer.json()); await said; await r.fulfill({ response: answer }); }); return { got, go }; };

  await runner.check('what a note shows appears when its file comes, and what you are writing in stays under your hands', async () => {
    const { p } = await open('Harbour.md', '[data-kind="missing"]'); is(await p.locator('[data-kind="missing"]').count(), 4, 'missing at first');
    await p.waitForLoadState('networkidle').catch(() => {});
    await p.locator('.sheet .md-block', { hasText: 'Last words.' }).click({ position: { x: 5, y: 5 } }); const field = p.locator('.md-edit'); await field.waitFor(); await p.keyboard.press('End'); await p.keyboard.type(' And mo'); await field.evaluate((x) => { window.mine = x; });
    put('Later/Chart.png', PNG); await p.waitForSelector('.sheet .md-embed[data-kind="image"] img'); put('Tide.md', 'High at noon.\n'); await p.locator('.sheet .md-embed', { hasText: 'High at noon.' }).waitFor();
    put('Wide.base', 'views:\n  - type: table\n    name: Boats\n    order: [file.name]\n'); await p.waitForSelector('.sheet .md-embed .md-base td'); put('Log.csv', 'depth\n7\n'); await p.locator('.sheet .md-embed td', { hasText: '7' }).first().waitFor();
    is(await p.locator('[data-kind="missing"]').count(), 0, 'missing'); must(await p.evaluate(() => window.mine.isConnected && document.activeElement === window.mine), 'the field you wrote in is gone');
    await p.keyboard.type('re.'); await waitForCondition(() => fs.readFileSync(file('Harbour.md'), 'utf8').includes('Last words. And more.'), 'your words'); must(fs.readFileSync(file('Harbour.md'), 'utf8').includes('![[Later/Chart.png]]'), 'the note itself'); await p.close();
  });

  await runner.check('an answer from before the file was there, that comes after the word of it, takes nothing away', async () => {
    let held; const { p, hears } = await open('Early.md', '[data-kind="missing"]', async (p) => { held = await holdAnswers(p); }); await waitForCondition(() => held.got.length >= 3, 'asked'); must(held.got.every((x) => !x.resolvedPath), 'known already');
    put('Mark.png', PNG); await p.waitForSelector('.sheet .md-embed[data-kind="image"] img'); held.go(); await p.unrouteAll({ behavior: 'wait' }); put('Buoy.base', 'views:\n  - type: table\n    name: All\n    order: [file.name]\n'); await hears('Buoy.base'); await p.waitForSelector('.sheet .md-base td');
    must(await p.locator('.sheet .md-embed[data-kind="image"] img').count() === 1, 'the picture is gone'); await p.close();
  });

  await runner.check('a note that was read before the file came, and drawn after the word of it, shows it', async () => {
    let go; const said = new Promise((r) => { go = r; }); let read = false;
    const { p, hears } = await open('Early.md', null, (p) => p.route('**/api/notes/file?*Early.md*', async (r) => { const answer = await r.fetch(); read = true; await said; await r.fulfill({ response: answer }); }));
    await waitForCondition(() => read, 'the note is read'); put('Shoal.md', 'Two fathoms.\n'); await hears('Shoal.md'); await new Promise((r) => setTimeout(r, 900)); go();
    await p.locator('.sheet .md-embed', { hasText: 'Two fathoms.' }).waitFor(); await p.unrouteAll({ behavior: 'wait' }); await p.close();
  });

  await runner.check('a link to a note that came after the page was opened leads to it, and makes no second one', async () => {
    const { p, hears } = await open('Way.md', '.sheet a.wl.new'); put('Lantern.md', 'It burns.\n'); await hears('Lantern.md'); await p.locator('.sheet a.wl', { hasText: 'Lantern' }).click(); await p.locator('.sheet', { hasText: 'It burns.' }).waitFor();
    is(fs.readdirSync(root).filter((n) => /lantern/i.test(n)), ['Lantern.md'], 'notes of that name'); await p.close();
  });

  await runner.check('a picture in the words of a canvas appears when it comes', async () => {
    const { p } = await open('Wall.canvas', '.cv-node'); await p.locator('.cv-node', { hasText: 'Lamp' }).waitFor(); put('Lamp.png', PNG); await p.waitForSelector('.cv-node img.cv-img'); await p.close();
  });

  await runner.check('a card of a canvas that is a picture shows it when it comes, and a picture changed in another program is shown as it is now', async () => {
    put('Coast.canvas', JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'Later/Buoy.png', x: 0, y: 0, width: 300, height: 200 }], edges: [] })); put('Seen.md', 'Now ![[Later/Buoy.png]]\n');
    const { p } = await open('Coast.canvas', '.cv-node .cv-file-title'); await p.waitForSelector('.cv-node [data-awaits]', { state: 'attached' }); is(await p.locator('.cv-node img').count(), 0, 'no broken picture'); put('Later/Buoy.png', PNG); await p.waitForFunction(() => document.querySelector('.cv-node img.cv-img')?.naturalWidth === 1);
    const wide = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 70; c.height = 300; return c.toDataURL('image/png').split(',')[1]; });
    const { p: q } = await open('Seen.md', '.sheet .md-embed img'); await q.waitForFunction(() => document.querySelector('.sheet .md-embed img').naturalWidth === 1); put('Later/Buoy.png', Buffer.from(wide, 'base64'));
    await q.waitForFunction(() => document.querySelector('.sheet .md-embed img').naturalWidth === 70); await p.waitForFunction(() => document.querySelector('.cv-node img.cv-img').naturalWidth === 70);
    const [high, room] = await p.evaluate(() => { const b = document.querySelector('.cv-node .cv-body'); return [b.scrollHeight, b.clientHeight]; }); must(room > 20 && high <= room + 1, `the picture does not stand whole in its card: ${high} in ${room}`); await p.close(); await q.close();
  });

  await runner.check('pictures that come in a whole folder at once appear, also one whose name has a space written the way of the web', async () => {
    put('Whole.md', 'One ![My chart](Voyage/My%20Chart.png) and ![[Voyage/Reef.png]]\n'); const { p } = await open('Whole.md', '.sheet [data-awaits]'); is(await p.locator('.sheet [data-awaits]').count(), 2, 'waiting');
    const aside = fs.mkdtempSync(srv.archiveDir + '-aside-'); try { fs.mkdirSync(path.join(aside, 'Voyage')); for (const n of ['My Chart.png', 'Reef.png']) fs.writeFileSync(path.join(aside, 'Voyage', n), PNG); fs.renameSync(path.join(aside, 'Voyage'), file('Voyage')); } finally { fs.rmSync(aside, { recursive: true, force: true }); }
    await p.waitForFunction(() => document.querySelectorAll('.sheet .md-embed[data-kind="image"] img').length === 2);
    // One you take away is not shown again from what the window kept of it.
    put('Reef.canvas', JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'Voyage/Reef.png', x: 0, y: 0, width: 300, height: 200 }, { id: 'b', type: 'text', text: 'Seen: ![[Voyage/Reef.png]]', x: 0, y: 240, width: 300, height: 200 }], edges: [] })); fs.rmSync(file('Voyage/Reef.png')); await p.waitForFunction(() => window.heard.includes('gone Voyage/Reef.png'));
    await p.evaluate(() => window.AX.go('#human-memory/n/Reef.canvas')); // a card may ask once more for it, and then it stays with the name
    await p.waitForFunction(() => { const none = document.querySelectorAll('.cv-node [data-awaits]').length === 2 && !document.querySelector('.cv-node img'); if (!none) window.none = 0; else window.none ||= performance.now(); return none && performance.now() - window.none > 500; });
    // Said to be there still, by a list of notes that has not heard of it yet: no broken picture stays, and one that comes back is shown.
    let asked = 0; await p.route('**/api/notes/resolve?*', (r) => ++asked && r.fulfill({ json: { resolvedPath: 'Voyage/Reef.png' } })); await p.evaluate(() => window.AX.go('#human-memory/n/Whole.md')); await p.waitForSelector('.sheet [data-awaits]'); await p.waitForTimeout(400); is([await p.locator('.sheet .md-embed img').count(), await p.locator('.sheet [data-awaits]').count()], [1, 1], 'in the note: the one that is there, and the name of the other'); await p.evaluate(() => window.AX.go('#human-memory/n/Reef.canvas'));
    await p.waitForFunction(() => document.querySelectorAll('.cv-node [data-awaits]').length === 2); await p.waitForTimeout(700); is([await p.locator('.cv-node img').count(), await p.locator('.cv-node [data-awaits]').count()], [0, 2], 'broken pictures, and names'); is(asked < 9, true, `few questions (${asked})`); put('Voyage/Reef.png', PNG); await p.waitForFunction(() => [...document.querySelectorAll('.cv-node img.cv-img')].filter((i) => i.naturalWidth === 1).length === 2); await p.close();
  });

  await runner.check('No errors in the page', async () => is(errors, [], 'errors'));
} finally { await browser?.close(); await srv?.stop(true); }
process.exit(runner.finish() ? 1 : 0);
