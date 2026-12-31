// Shared archive and harness for ui-any-name.mjs and ui-any-name-b.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { enc, NAMES, said } from './any-name.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from '../ui-harness.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const web = (p) => enc(p).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'));

export async function runAnyNameUi(fn) {
  const runner = createRunner();
  const must = (ok, what) => { if (!ok) throw new Error(what); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-any-name-ui-'));
  const at = (rel) => path.join(dir, 'memory/notes', rel);
  const put = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
  NAMES.forEach((n, i) => {
    put(at(`F/${n}/inside.md`), `Zebra${i} on the hill.\n`);
    put(at(`N/${n}.md`), `Quagga${i} by the water.\n`);
    put(at(`P/${n}.png`), PNG);
    put(at(`C/${n}.canvas`), JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: `Okapi${i}`, x: 0, y: 0, width: 200, height: 80 }], edges: [] }));
    put(at(`T/${n}.csv`), `animal,place\nIbex${i},rock\n`);
    put(path.join(dir, 'templates/note', `${n}.md`), `Tapir${i} in the shade.\n`);
  });
  put(at('Links.md'), NAMES.map((n, i) => `[to ${i} in](F/${web(n)}/inside.md) [to ${i} note](N/${web(n)}.md)`).join('\n\n') + '\n');
  put(at('Shown.md'), NAMES.map((n) => `![p](P/${web(n)}.png)`).join('\n\n') + '\n');

  const [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]);
  const errors = [];
  const each = (name, start, body) => runner.check(name, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    const bad = [];
    page.setDefaultTimeout(process.env.CI ? 20000 : 6000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#human-memory${start}`);
    await page.locator('.nc-list a').first().waitFor();
    const go = (hash) => page.evaluate((h) => { location.hash = h; }, hash);
    const sees = (words, where = '#main') => page.waitForFunction(([w, wh]) => document.querySelector(wh)?.innerText.includes(w), [words, where]);
    const press = (href, where = '') => page.locator(`${where} a[href=${JSON.stringify(href)}]`).first().click();
    const is = (hash) => page.waitForFunction((h) => location.hash === h, hash);
    for (const [i, n] of NAMES.entries()) {
      if (bad.length < 6) await body({ page, n, i, go, sees, press, is }).catch((e) => bad.push(`${said(n)}: ${e.message.split('\n')[0].slice(0, 90)}`));
    }
    await ctx.close();
    must(!bad.length, bad.join('; '));
  });
  try {
    await fn({ runner, must, dir, at, put, srv, browser, errors, each });
    await runner.check('nothing broke on the way', async () => must(!errors.length, errors.slice(0, 3).join(' | ')));
  } finally {
    await browser.close();
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.exit(runner.finish() ? 1 : 0);
}
