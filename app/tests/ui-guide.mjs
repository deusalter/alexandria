#!/usr/bin/env node
// The guide in the window: F1 opens it from anywhere at the right chapter and takes you back, it is offered on the first shelf in
// outline, a new edition brings your bookmark along, and it never stands in for one of your own books.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), browser = await launchBrowser(), errors = [], servers = [];
const api = async (srv, method, p, body = {}) => (await fetch(srv.baseUrl + p, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) })).json();
async function open(srv, hash, { theme = 'mordant', init = null } = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); page.setDefaultTimeout(10000); await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => errors.push(`${hash}: ${e.message}`)); if (init) await page.addInitScript(init); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${hash}`, { waitUntil: 'load' }); await page.waitForFunction(() => window.AX?.state.route); return page;
}
const server = async () => { const s = await startRealServer(); servers.push(s); return s; };
const at = (page, rx, what) => waitForCondition(async () => rx.test(await page.evaluate(() => location.hash)), what || `not at ${rx}`, 10000);
const chapter = (n) => new RegExp(`^#reader/t-the-guide-${n}$`);

try {
  const srv = await server(); await api(srv, 'POST', '/api/starters/walden'); const { manuscript } = await api(srv, 'POST', '/api/manuscripts', { title: 'The Salt Year', kind: 'novel' });

  await Promise.all([
    runner.check('F1 puts it on the shelf, opens it at the chapter about the place you are in, and takes you back', async () => {
      const p = await open(srv, '#human-memory'); await p.waitForTimeout(400); await p.keyboard.press('F1'); await at(p, chapter(6)); await p.waitForSelector('.page.reader .blk'); assert.ok((await api(srv, 'GET', '/api/starters')).guide.workId);
      await p.keyboard.press('F1'); await at(p, /^#human-memory/, 'not back');
      for (const [place, n] of [['#settings/look', 11], ['#settings/archive', 12], ['#graph', 8]]) { await p.evaluate((h) => { location.hash = h; }, place); await p.waitForTimeout(500); await p.keyboard.press('F1'); await at(p, chapter(n), `${place} opens another chapter`); await p.keyboard.press('F1'); await at(p, new RegExp('^' + place), 'not back at ' + place); }
      await p.context().close();
    }),
    runner.check('from the middle of a sentence, a search or a question it opens as well, and nothing of them is lost', async () => {
      const p = await open(srv, '#studio/' + manuscript.id); await p.route('**/api/agents', async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.fulfill({ json: { agents: [] } }); }); /* nobody is here to ask, and that is found out while you write */ await p.click('.cm-content'); await p.keyboard.type('The lamp was lit at four.'); await p.keyboard.press('F1'); await at(p, chapter(4)); await p.keyboard.press('F1'); await at(p, /^#studio/); await p.waitForFunction(() => /The lamp was lit at four\./.test(document.querySelector('.cm-content')?.innerText)).catch(async () => assert.fail('the sentence is gone: ' + await p.locator('.cm-content').innerText()));
      await p.evaluate(() => { location.hash = '#library'; }); await p.waitForSelector('.shelf [role=option]'); await p.keyboard.press('/'); await p.waitForSelector('#finder input'); await p.keyboard.type('lake'); await p.keyboard.press('F1'); await at(p, chapter(1)); assert.ok(await p.locator('#finder').isHidden(), 'Search lies over it'); await p.keyboard.press('F1'); await at(p, /^#library/);
      const asked = (words) => p.waitForFunction((w) => document.activeElement?.closest('.dlg') && document.querySelector('.dlg .dl-line').value === w, words); await p.waitForSelector('.shelf [role=option]'); await p.keyboard.press('@'); await asked(''); await p.keyboard.type('What is a mast-head?'); await asked('What is a mast-head?'); await p.keyboard.press('F1'); await at(p, chapter(7)); await p.keyboard.press('F1'); await at(p, /^#library/); await p.waitForSelector('.shelf [role=option]'); await p.waitForFunction(() => !document.querySelector('.page.reader')); await p.waitForTimeout(750); /* two letters within 700 ms are somebody typing, not two commands */ await p.keyboard.press('@'); await asked('What is a mast-head?').catch(async () => assert.fail('your question is gone: ' + await p.evaluate(() => document.activeElement.outerHTML.slice(0, 200) + ' ' + document.activeElement.value)));
      await p.context().close();
    }),
  ]);

  await runner.check('the Reader brings you back to your own book, and the guide does not stand in for it on the morning page', async () => {
    const p = await open(srv, '#reader/w-walden-and-on-the-duty-of-civil-disobedience'); await p.waitForSelector('.page.reader .blk'); await waitForCondition(() => p.evaluate(() => /walden/.test(window.AX.store.get('last.reader', ''))), 'the book is not open'); await p.keyboard.press('F1'); await at(p, /^#reader\/t-the-guide-2/); await p.waitForSelector('.page.reader .blk');
    await p.waitForTimeout(800); await p.keyboard.press('2'); await at(p, /walden/, 'the Reader opens the guide'); await p.evaluate(() => { location.hash = '#morning'; }); await p.waitForSelector('.morning.is-set'); const text = await p.locator('.morning').innerText(); assert.match(text, /Walden/); assert.doesNotMatch(text, /The Guide/); await p.context().close();
  });

  await runner.check('a book opens also when the archive is read again while its chapters are on their way', async () => {
    const p = await open(srv, '#library'); await p.waitForSelector('.shelf [role=option]'); let asked = 0; await p.route('**/api/works/*/texts*', async (r) => { asked++; await new Promise((x) => setTimeout(x, 900)); await r.continue(); });
    await p.evaluate(() => { location.hash = '#reader/w-walden-and-on-the-duty-of-civil-disobedience'; }); await waitForCondition(() => asked, 'the list of its chapters is not asked for'); await p.evaluate(() => window.AX.live.refreshCorpus());
    await p.waitForSelector('.page.reader .blk'); assert.ok(asked > 1, 'the list came in time, and nothing was tried'); await p.context().close();
  });

  await runner.check('a picture above has its room before it comes: the chapter you go to stays where it is', async () => {
    const p = await open(srv, '#reader/t-the-guide-12', { init: () => { window.tops = []; const look = () => { const x = [...document.querySelectorAll('.page.reader .text-head')].find((e) => /Where it is kept/.test(e.textContent)); if (x) window.tops.push(Math.round(x.getBoundingClientRect().top)); requestAnimationFrame(look); }; look(); } });
    await p.waitForFunction(() => [...document.querySelectorAll('.page.reader .plate img')].some((i) => i.complete && i.naturalWidth)); await p.waitForTimeout(500); const tops = await p.evaluate(() => window.tops); assert.ok(tops.length > 5 && Math.max(...tops) - Math.min(...tops) < 80, 'it moved: ' + [...new Set(tops)].join()); await p.context().close();
  });

  await runner.check('a photograph that lies on its side in the file is drawn in its own shape', async () => {
    const p = await open(srv, '#library'); await p.route('**/api/texts/t-the-guide-1*', async (r) => { const res = await r.fetch(), j = await res.json(); for (const b of (j.text || j).blocks) if (b.kind === 'image') [b.width, b.height] = [b.height, b.width]; await r.fulfill({ response: res, json: j }); }); await p.evaluate(() => { location.hash = '#reader/t-the-guide-1'; });
    await p.waitForFunction(() => { const i = document.querySelector('.page.reader .plate img'); return i?.complete && i.naturalWidth; }); await p.waitForTimeout(200); const [is, own] = await p.evaluate(() => { const i = document.querySelector('.page.reader .plate img'), r = i.getBoundingClientRect(); return [r.width / r.height, i.naturalWidth / i.naturalHeight]; }); assert.ok(Math.abs(is / own - 1) < .02, `${is} and not ${own}`); await p.context().close();
  });

  await runner.check('its keys are those of the keyboard before you: on a Mac a Mac’s, and a mark across one is still at the words of the book', async () => {
    const own = await server(), { work } = await api(own, 'POST', '/api/guide'), as = async (platform) => { const p = await open(own, '#reader/t-the-guide-4', { init: `Object.defineProperty(navigator, 'platform', { get: () => '${platform}' })` }); await p.waitForSelector('.page.reader .blk strong'); return p; };
    const pc = await as('Win32'); assert.equal(await pc.locator('.page.reader .key').count(), 0); assert.ok(await pc.locator('.page.reader .blk strong').evaluateAll((all) => all.some((x) => x.textContent === 'Alt C' && x.getBoundingClientRect().width > 10))); await pc.context().close();
    const mac = await as('MacIntel'), seen = await mac.locator('.page.reader .blk strong').evaluateAll((all) => all.map((x) => [x.textContent, x.dataset.as ? getComputedStyle(x, '::before').content : null, x.firstElementChild?.getBoundingClientRect().width ?? null, x.getBoundingClientRect().width > 6]));
    for (const [key, label] of [['Alt C', '⌃⌘ C'], ['Ctrl Alt M', '⌘ ⌥ M'], ['Alt V', '⌃⌘ V'], ['Ctrl E', '⌘ E']]) assert.deepEqual(seen.find(([x]) => x === key), [key, `"${label}"`, 0, true], key); assert.ok(seen.every(([x, label]) => label || !/Alt|Ctrl/.test(x)), 'a key of a PC is left: ' + JSON.stringify(seen));
    const quote = 'Alt C opens'; await mac.evaluate((q) => { const el = [...document.querySelectorAll('.page.reader .blk')].find((x) => x._text.startsWith(q)), after = [...el.childNodes].find((n) => n.nodeType === 3 && n.data.includes('opens')), r = document.createRange(); el.scrollIntoView({ block: 'center' }); r.setStart(el, 0); r.setEnd(after, after.data.indexOf('opens') + 5); getSelection().removeAllRanges(); getSelection().addRange(r); }, quote);
    await mac.keyboard.press('m'); await mac.waitForSelector('.page.reader mark.hl .key'); await waitForCondition(() => fs.existsSync(path.join(own.archiveDir, 'notes', work.id + '.jsonl')), 'the mark is not kept'); const kept = JSON.parse(fs.readFileSync(path.join(own.archiveDir, 'notes', work.id + '.jsonl'), 'utf8').trim().split('\n')[0]); assert.equal(kept.quote, quote); assert.equal(kept.start, 0); assert.equal(kept.end, quote.length); await mac.context().close();
  });

  await runner.check('on a Mac the sentence you choose is said with the keys of a Mac', async () => {
    const own = await server(); await api(own, 'POST', '/api/guide'); const mac = await open(own, '#reader/t-the-guide-3', { init: "Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' })" }); await mac.waitForSelector('.page.reader .key'); let said = '';
    for (let i = 0; i < 12 && !/screen reader/.test(said); i++) { const was = said; await mac.keyboard.press('j'); await waitForCondition(async () => { said = await mac.evaluate(() => document.getElementById('say').textContent); return said && said !== was; }, 'nothing is said after ' + was, 8000); }
    assert.equal(said, 'If a screen reader keeps the letters for itself, ⌃⌘ J, ⌃⌘ K, ⌃⌘ M and ⌃⌘ N do the same.'); await mac.context().close();
  });

  await runner.check('after the app itself is new the guide is new too: your bookmark and your place go along with the words', async () => {
    const one = await server(), { work } = await api(one, 'POST', '/api/guide'), book = path.join(one.archiveDir, 'books', work.id), first = path.join(book, 'text', '001.json'), t = JSON.parse(fs.readFileSync(first, 'utf8')), meta = JSON.parse(fs.readFileSync(path.join(book, 'meta.json'), 'utf8')), p = await open(one, '#library');
    await waitForCondition(() => p.evaluate(() => !!window.AX.store.get('guide', null)), 'the app does not remember which guide it has seen'); // from now on, only a newer app looks again
    t.blocks = [{ ...t.blocks[0], text: 'Once there was another beginning here.' }, ...t.blocks].map((b, i) => ({ ...b, id: `${t.id}:${i + 1}`, n: i + 1 })); fs.writeFileSync(first, JSON.stringify(t));
    const said = createHash('sha256').update(fs.readdirSync(path.join(book, 'text')).sort().map((n) => fs.readFileSync(path.join(book, 'text', n), 'utf8')).join('\n')).digest('hex').slice(0, 12); fs.writeFileSync(path.join(book, 'meta.json'), JSON.stringify({ ...meta, guide: 'older', guideText: said, sourceHash: '0'.repeat(64) }));
    const was = t.blocks.find((b) => b.text?.startsWith('To add books')).id; await p.evaluate(([id, block]) => { const { store } = window.AX; store.set('bookmarks.' + id, [{ textId: block.split(':')[0], block, at: 0, frac: 0.4, quote: 'To add books' }]); store.set('guide', '0.0.1'); }, [work.id, was]); await p.waitForTimeout(700);
    await p.reload(); await waitForCondition(async () => JSON.parse(fs.readFileSync(path.join(book, 'meta.json'), 'utf8')).guide === meta.guide, 'the older one is still there'); const now = JSON.parse(fs.readFileSync(first, 'utf8')).blocks.find((b) => b.text?.startsWith('To add books')).id; assert.equal(now, was, 'the paragraph has another number');
    await waitForCondition(() => p.evaluate(([id, block]) => window.AX.store.get('bookmarks.' + id, [])[0]?.block === block, [work.id, now]), 'the bookmark hangs at other words'); await p.context().close();
  });

  await runner.check('nothing broke on the page', () => assert.deepEqual([...new Set(errors)], []));
} finally { await browser.close(); await Promise.all(servers.map((s) => s.stop())); }
process.exit(runner.finish() ? 1 : 0);
