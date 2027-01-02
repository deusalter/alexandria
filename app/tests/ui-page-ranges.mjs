import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { authenticateContext, startRealServer, launchBrowser } from './ui-harness.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'page-ranges-'));
const folder = path.join(dir, 'books', 'w-voices'), text = path.join(folder, 'text');
const titles = ['MARA', 'SIMON', 'MARA', 'NELL'];
const textIds = ['t-v-1', 't-v-2'];
let server, browser;
try {
  await fs.mkdir(text, { recursive: true });
  const meta = { id: 'w-voices', title: 'Four Voices', short: 'Four Voices', author: 'C. Marsh', sourceFormat: 'pdf',
    kind: 'novel', hasTextLayer: true, pageCount: 80, textIds, language: 'English',
    toc: textIds.map((textId, i) => ({ textId, label: i ? 'Pages 41\u201380' : 'Pages 1-40', chars: 6000 })) };
  await fs.writeFile(path.join(folder, 'meta.json'), JSON.stringify(meta));
  for (const [i, id] of textIds.entries()) {
    const blocks = [];
    for (const n of [2 * i, 2 * i + 1]) {
      const page = n * 20 + 1;
      blocks.push({ id: id + ':' + (blocks.length + 1), kind: 'h', level: 3, text: titles[n], page });
      blocks.push({ id: id + ':' + (blocks.length + 1), kind: 'p', page, text: ('The old road ran between the houses and the fields, past a stone wall and down to the shore. ').repeat(30).trim() });
    }
    const raw = JSON.stringify({ id, workId: meta.id, title: meta.toc[i].label, blocks, form: 'prose', footnotes: [] });
    await fs.writeFile(path.join(text, i + '.json'), raw);
  }
  server = await startRealServer({ archiveDir: dir });
  browser = await launchBrowser();
  const page = await browser.newPage();
  await authenticateContext(page.context(), server);
  page.setDefaultTimeout(10000);
  const shots = process.env.MEND_SHOTS;
  for (const width of shots ? [1280, 1920] : [1280]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 1080 });
    for (const theme of shots ? ['mordant', 'proof', 'legenda'] : ['mordant']) {
      for (const light of shots ? ['day', 'night'] : ['day']) {
        await page.goto('about:blank');
        const url = server.baseUrl + '/ui/index.html?theme=' + theme + '&light=' + light + '&nohint';
        await page.goto(url + '#reader/t-v-1');
        await page.waitForSelector('.book [data-block="t-v-1:1"]');
        if (await page.locator('.reading-host.turning').count()) {
          await page.keyboard.press('p');
          await page.waitForSelector('.reading-host:not(.turning)');
        }
        await page.locator('.read-left').first().waitFor({ state: 'attached' });
        assert.equal(await page.locator('.text-head:visible').count(), 0);
        assert.equal(await page.locator('.read-left:visible').count(), 0);
        assert.doesNotMatch(await page.locator('body').innerText(), /Pages 1-40/i);
        if (shots) await page.screenshot({ animations: 'disabled', path: path.join(shots, [width, theme, light].join('-') + '.png') });
        await page.keyboard.press('c');
        const rows = page.locator('.pp-row.chapter');
        await rows.first().waitFor();
        assert.equal(await rows.count(), 2);
        assert.match(await rows.last().innerText(), /Pages 41.80/i);
        await rows.last().click();
        await page.waitForSelector('.book [data-block="t-v-2:1"]');
        assert.equal(await page.locator('.text-head:visible').count(), 0);
        await page.keyboard.press('Escape');
        await page.keyboard.press('p');
        await page.waitForSelector('.reading-host.turning');
        for (let i = 0; i < 2; i++) { // on the pages after its first one the name of a chapter stands at the foot: this one has none
          await page.keyboard.press('ArrowRight');
          await page.waitForTimeout(400);
          assert.doesNotMatch(await page.locator('.reading-host').innerText(), /Pages 41.80/i);
        }
        await page.keyboard.press('p');
        await page.waitForSelector('.reading-host:not(.turning)');
        await page.goto(url + '#library/w-voices/details');
        await page.locator('.bs-chaps .bs-chap').first().waitFor();
        assert.match(await page.locator('.bs-chap-name').last().innerText(), /Pages 41.80/i);
      }
    }
  }
  console.log('PASS: page ranges appear in Contents without a chapter opening or countdown');
  console.log('failed: 0');
} finally {
  await browser?.close();
  await server?.stop(false);
  await fs.rm(dir, { recursive: true, force: true });
}
