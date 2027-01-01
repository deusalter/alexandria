// Enter pressed in Search before anything has come, on a page that has just been opened.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
let srv, browser;

/** A page just opened, whose names and answers wait for `answer()` and whose page counting waits for `count()`. */
async function opened() {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(c, srv);
  const page = await c.newPage();
  page.setDefaultTimeout(patient(9000));
  page.on('pageerror', e => errors.push(e.message));
  const gates = {}, asked = { n: 0 };
  const hold = async (name, pattern, seen) => {
    const gate = new Promise(resolve => { gates[name] = resolve; });
    await page.route(pattern, async route => { seen?.(route.request()); await gate; await route.continue().catch(() => {}); });
  };
  await hold('count', /\/book-pages-count\.js/);
  await hold('answer', /\/api\/(?:notes\/names|texts\?.*q=|notes\/list\?.*finder=notes)/, r => { if (/finder=notes/.test(r.url())) asked.n++; });
  await page.goto(srv.baseUrl + '/ui/index.html?fresh&nohint&theme=mordant#library');
  await page.waitForSelector('.page.library');
  await page.keyboard.press('Control+k');
  await page.waitForSelector('#finder input');
  await page.keyboard.type('Lantern');
  await page.keyboard.press('Enter');
  const times = async n => { const end = Date.now() + patient(9000); while (asked.n < n) { assert.ok(Date.now() < end, `the words were asked for ${asked.n} times, not ${n}`); await page.waitForTimeout(20); } };
  await times(1);
  return { page, times, count: gates.count, answer: gates.answer, close: async () => { gates.count(); gates.answer(); await c.close(); } };
}
const settled = page => page.waitForSelector('#hits[aria-busy=false]');

try {
  srv = await startRealServer();
  for (const name of ['Lantern', 'Lantern room']) {
    const r = await fetch(srv.baseUrl + '/api/notes/file', { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ path: name + '.md', content: 'Oil and a wick.\n' }) });
    assert.ok(r.ok, name + ' ' + r.status);
  }
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour', author: 'Ada Wick', chapters: [{ title: 'One', body: ['A quay in the rain.'] }] }), 'harbour.epub');
  browser = await launchBrowser();

  await runner.check('Enter still opens the note when the page counts come before it', async () => {
    const it = await opened();
    try {
      it.count(); await it.times(2); // the same words are asked for again
      it.answer();
      await it.page.waitForSelector('#finder', { state: 'hidden' });
      await it.page.waitForFunction(() => /Lantern\.md/.test(decodeURIComponent(location.hash)));
    } finally { await it.close(); }
  });

  await runner.check('an arrow pressed after Enter takes it back', async () => {
    const it = await opened();
    try {
      await it.page.keyboard.press('ArrowDown');
      it.count(); it.answer(); await it.times(2); await settled(it.page);
      assert.equal(await it.page.locator('#finder').isVisible(), true, 'a note opened by itself');
      assert.match(await it.page.evaluate(() => location.hash), /^#library/);
      await it.page.keyboard.press('Enter');
      await it.page.waitForSelector('#finder', { state: 'hidden' });
    } finally { await it.close(); }
  });

  await runner.check('other words after Enter take it back', async () => {
    const it = await opened();
    try {
      await it.page.keyboard.type(' r');
      it.count(); it.answer(); await settled(it.page);
      await it.page.waitForFunction(() => /Lantern room/.test(document.querySelector('.fi-hit[aria-selected=true]')?.textContent));
      assert.equal(await it.page.locator('#finder').isVisible(), true, 'a note opened by itself');
    } finally { await it.close(); }
  });

  await runner.check('the page is without errors', () => assert.deepEqual(errors, []));
} finally { await browser?.close(); await srv?.stop(); }
process.exitCode = runner.finish() ? 1 : 0;
