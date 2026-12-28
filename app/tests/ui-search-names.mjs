// A name in your draft and a delayed search across notes and books.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), errors = [];
let srv, browser;
async function send(method, path, body) {
  const r = await fetch(srv.baseUrl + path, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.ok(r.ok, path + ' ' + r.status);
  return r.json();
}

try {
  srv = await startRealServer();
  const { manuscript } = await send('POST', '/api/manuscripts', { title: 'Tidal', kind: 'essay' });
  await send('PUT', '/api/manuscripts/' + manuscript.id + '/chapters/1', { title: 'First', text: 'Mara Venn stood on the quay.' });
  for (const who of ['Mara Venn', 'Marion']) await send('POST', '/api/notes/file', { path: 'Pilots/' + who + '.md', content: 'Mara knows the channels under the new wall.\n' });
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Manners', author: 'Ada Wick', chapters: [
    { title: 'Ma', body: ['A lantern on the quay.'] }, { title: 'M', body: ['More light.'] },
  ] }), 'manners.epub');
  const { notes, folders } = await send('GET', '/api/notes/names');
  assert.ok(folders.includes('Pilots'));
  assert.deepEqual(notes.map(n => n.title).sort(), ['Mara Venn', 'Marion']);
  assert.deepEqual(Object.keys(notes[0]).sort(), ['path', 'title']);

  browser = await launchBrowser();
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(c, srv);
  const page = await c.newPage();
  page.setDefaultTimeout(patient(9000));
  page.on('pageerror', e => errors.push(e.message));
  let sendNames;
  const names = new Promise(resolve => { sendNames = resolve; });
  await page.route('**/api/notes/names', async route => { await names; await route.continue().catch(() => {}); });
  await page.goto(srv.baseUrl + '/ui/index.html?fresh&nohint&theme=mordant#library');
  await page.waitForSelector('.page.library');
  const field = '#finder input', choice = page.locator('.fi-hit[aria-selected=true]');
  const settled = () => page.waitForSelector('#hits[aria-busy=false]');
  const open = async () => { await page.keyboard.press('Control+k'); await page.waitForSelector(field); };
  await open();

  await runner.check('a name from the draft comes first before body search and stays put when you move down', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const wait = async route => { await gate; await route.continue().catch(() => {}); };
    const slow = /\/api\/(?:texts\?.*q=|notes\/list\?.*finder=notes)/;
    await page.route(slow, wait);
    try {
      await page.fill(field, 'Ma');
      await page.waitForSelector('#hits[aria-busy=true]');
      assert.equal(await page.locator('#hits .fi-hit').count(), 0, 'an early list appeared without note names');
      sendNames();
      await page.waitForSelector('.fi-see .sheet');
      assert.equal(await choice.locator('.fi-name').textContent(), 'Mara Venn');
      assert.equal(await page.locator('.fi-see mark').count(), 0);
      const lane = await choice.locator('.fi-hand svg g').first().evaluate(ink => {
        const row = ink.closest('.fi-hit'), text = row.querySelector('.fi-under').getBoundingClientRect();
        const line = ink.getBoundingClientRect();
        return [line.top - text.bottom, row.getBoundingClientRect().bottom - line.bottom];
      });
      assert.ok(lane.every(n => n > 0), lane.join(', '));
      await page.keyboard.press('ArrowDown');
      const row = await choice.getAttribute('data-id');
      assert.equal(await choice.getAttribute('data-i'), '1');
      release(); await settled();
      assert.equal(await choice.getAttribute('data-id'), row);
      assert.equal(await choice.getAttribute('data-i'), '1');
      assert.equal(await page.locator('.fi-hit').first().innerText().then(s => s.split('\n')[0]), 'Mara Venn');
    } finally { sendNames(); release(); await page.unroute(slow, wait); }
  });
  await runner.check('a late chapter does not take over a preview you have paused on', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const wait = async route => { await gate; await route.continue().catch(() => {}); };
    const slow = /\/api\/texts\?.*q=/;
    await page.route(slow, wait);
    try {
      await page.fill(field, 'M');
      await page.waitForSelector('#hits[aria-busy=true]');
      await page.waitForSelector('.fi-see .sheet');
      assert.equal(await page.locator('.fi-see mark').count(), 0);
      await page.evaluate(() => {
        const now = performance.now.bind(performance);
        performance.now = () => now() + 500;
      });
      release(); await settled();
      assert.equal(await choice.locator('.fi-name').textContent(), 'Mara Venn');
      assert.equal(await choice.getAttribute('data-i'), '0');
    } finally {
      release(); await page.unroute(slow, wait);
      await page.evaluate(() => { delete performance.now; });
    }
  });
  await runner.check('chapter names count even while the catalogue still shows only the first chapter', async () => {
    const saved = await page.evaluate(() => {
      const work = ALEXANDRIA.works.find(w => w.title === 'Manners'), count = work.chapterCount;
      work.chapterCount = 1;
      return count;
    });
    try {
      await page.fill(field, 'M '); await settled();
      await page.click('#hits .fi-group[data-kind=chapters]');
      assert.match(await choice.innerText(), /\bM\b/);
      await page.getByText('Everything', { exact: true }).click();
    } finally {
      await page.evaluate(count => { ALEXANDRIA.works.find(w => w.title === 'Manners').chapterCount = count; }, saved);
    }
  });
  await runner.check('an index change during a passage lookup leaves a matching chapter intact', async () => {
    const passage = /\\/api\\/search\\?kind=passage/;
    let tries = 0;
    const busy = route => {
      tries++;
      return route.fulfill({ status: 503, json: { error: 'The archive changed while searching.' } });
    };
    await page.route(passage, busy);
    try {
      await page.fill(field, 'Ma '); await settled();
      assert.match(await choice.getAttribute('data-id'), /^chapters /);
      assert.equal(tries, 2);
    } finally { await page.unroute(passage, busy); }
  });
  await runner.check('a longer name marks the passage and Enter opens the same note', async () => {
    await page.fill(field, 'Mara'); await settled();
    await page.waitForSelector('.fi-see .sheet mark');
    assert.equal(await choice.locator('.fi-name').textContent(), 'Mara Venn');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => decodeURIComponent(location.hash).includes('Pilots/Mara Venn.md'));
  });
  await runner.check('a recent visit breaks a tie between beginnings', async () => {
    await page.waitForFunction(() => document.querySelector('.ns-title')?.value === 'Mara Venn');
    await page.evaluate(() => { location.hash = '#human-memory/n/Pilots/Marion.md'; });
    await page.waitForFunction(() => document.querySelector('.ns-title')?.value === 'Marion');
    await open(); await page.fill(field, 'Mar'); await settled();
    assert.equal(await choice.locator('.fi-name').textContent(), 'Marion');
  });
  await runner.check('no script errors', async () => assert.deepEqual(errors, []));
} finally { await browser?.close(); await srv?.stop(); }
process.exitCode = runner.finish() ? 1 : 0;
