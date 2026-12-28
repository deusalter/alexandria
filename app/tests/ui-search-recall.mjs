// An unfamiliar word should not hide a line you marked, even in a small library.
import assert from 'node:assert/strict';
import { loosely, nearly, telltale } from '../ui/js/match.js';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), srv = await startRealServer();
let browser;
try {
  await runner.check('two clues together precede the same two spread across a line of the same length', () => {
    const words = loosely('blue dish windowsill'), tale = telltale(words, [2, 0, 2], 30);
    const between = 'a house at the turn of the road with white shutters and a seat outside ';
    const near = nearly(tale, '', [between + 'blue saucer on the windowsill']);
    const far = nearly(tale, '', ['blue saucer on ' + between + 'the windowsill']);
    assert.ok(near.score > far.score);
  });
  const quote = 'blue saucer on the windowsill';
  const book = await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'The Lodging', author: 'Ada Wick', chapters: [
      { title: 'Arrival', body: ['The innkeeper left a ' + quote + ' every day.'] },
      { title: 'Departure', body: ['The blue china had been brought in from the kitchen at dusk. It fell to pieces and the fragments ended up on the windowsill.'] },
      ...Array.from({ length: 6 }, (_, i) => ({ title: 'Day ' + (i + 1), body: ['The sky was blue.', 'There were flowers on the windowsill.'] })),
    ],
  }), 'lodging.epub');
  const textId = book.texts[0], data = await (await fetch(srv.baseUrl + '/api/texts/' + textId, { headers: srv.headers })).json();
  const block = (data.text || data).blocks.find(b => b.text.includes(quote)), start = block.text.indexOf(quote);
  const response = await fetch(srv.baseUrl + '/api/annotations', { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ textId, block: block.id, start, end: start + quote.length, quote, kind: 'mark' }) });
  assert.ok(response.ok);
  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(page.context(), srv);
  await page.goto(srv.baseUrl + '/ui/index.html?fresh&nohint#library');
  await page.waitForSelector('.page.library');
  await page.keyboard.press('Control+k');
  const ask = async q => {
    await page.fill('#finder input', q);
    await page.waitForSelector('#hits[aria-busy=false]');
    return page.locator('.fi-hit').first();
  };
  await runner.check('a rare word in a mark still answers alongside the name of its book', async () => {
    await ask('lodging saucer sundial');
    assert.equal(await page.locator('.fi-hit[data-id^="marked "]').count(), 1, await page.innerText('#hits'));
  });
  await runner.check('a missing word does not hide a mark containing the other two together', async () => {
    assert.doesNotMatch(await (await ask('blue dish kettle')).getAttribute('data-id'), /^marked /);
    await ask('"blue dish windowsill"');
    assert.equal(await page.locator('.fi-hit:not(.new)').count(), 0, await page.innerText('#hits'));
    const first = await ask('blue dish windowsill');
    assert.match(await first.getAttribute('data-id'), /^marked /);
    assert.deepEqual(await first.locator('.fi-line mark').allTextContents(), ['blue', 'windowsill']);
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => location.hash.startsWith('#reader/' + id + '?at='), textId);
  });
} finally { await browser?.close(); await srv.stop(); }
process.exitCode = runner.finish() ? 1 : 0;
