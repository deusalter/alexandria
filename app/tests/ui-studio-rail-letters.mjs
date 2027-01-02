#!/usr/bin/env node
// Letters in the Studio's left bar: first of the book's words, with a small dot while a letter is done and not opened.
import { standIn, open, end, check, until, MS } from './helpers/letters.mjs';
import { authenticateContext, launchBrowser } from './ui-harness.mjs';

const browser = await launchBrowser(), errors = [];

async function window_(a, hash = '01', size = { width: 1280, height: 800 }) {
  const srv = { token: a.token, baseUrl: a.base };
  const ctx = await browser.newContext({ viewport: size, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const p = await ctx.newPage();
  p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.asked = 0;
  p.on('request', (r) => { if (r.method() === 'GET' && /\/letters(\?|$)/.test(r.url())) p.asked++; });
  await p.goto(`${a.base}/ui/index.html?nav=left&theme=proof&light=night&nohint#studio/${MS}/${hash}`);
  await p.waitForSelector('.writing-page .cm-content');
  if (await p.evaluate(() => document.documentElement.dataset.railFolded === 'true')) await p.click('#rail-edge');
  await p.waitForSelector('#rail-here.is-studio .rh-tools-grid .rh-item');
  return p;
}
const words = (p) => p.evaluate(() => [...document.querySelectorAll('#rail-here .rh-tools-grid .rh-item:not([hidden])')].map((x) => x.textContent.trim()));
const dot = (p) => p.evaluate(() => {
  const name = document.querySelector('#rail-here .rh-letters > .rh-name');
  return Boolean(name) && getComputedStyle(name, '::after').content !== 'none';
});

await check('Letters stands first, also with no letter yet, and leads to its page by keyboard', async () => {
  standIn();
  const a = await open(), p = await window_(a);
  const said = await words(p);
  if (said.slice(0, 5).join() !== 'Letters,People,Notes,History,Export') throw new Error('words: ' + said);
  await until(() => p.asked > 0, 'the bar asks for the letters');
  if (await dot(p)) throw new Error('a dot with no letter');
  await p.focus('#rail-here .rh-letters');
  await p.keyboard.press('Enter');
  await p.waitForFunction((id) => location.hash === `#studio/${id}/letters`, MS);
  await p.context().close();
});

await check('the dot comes when a letter is done while you write, and goes when it is opened, in both windows', async () => {
  let finish = null;
  const held = new Promise((r) => { finish = r; });
  standIn({ writing: async () => { await held; return 'You let the trade do the grieving, and it can. The one thing I would look at again is the moon, which nobody in that yard would speak of in that way, and I wonder whether you meant it. Stay longer with the last vent, and let the hands say what the teller does not.'; } });
  const a = await open(), p = await window_(a), q = await window_(a);
  await p.click('.writing-page .cm-content');
  await p.keyboard.press('Control+End');
  const started = await a.ask();
  if (!started.letter?.id) throw new Error('not asked: ' + JSON.stringify(started));
  await p.keyboard.type(' The metal went in.');
  await p.waitForTimeout(600);
  if (await dot(p) || await dot(q)) throw new Error('a dot while it is being read');
  finish();
  await a.done(started.letter.id);
  await p.keyboard.type(' Nobody spoke.');
  for (const w of [p, q]) await w.waitForFunction(() => document.querySelector('#rail-here .rh-letters.rh-new'));
  if (!await dot(p)) throw new Error('no dot is drawn');
  const label = await p.getAttribute('#rail-here .rh-letters', 'aria-label');
  if (label !== 'Letters, new') throw new Error('told to a reader: ' + label);

  // Another chapter does not ask again
  const before = q.asked;
  await q.evaluate((id) => { location.hash = `#studio/${id}/02`; }, MS);
  await q.waitForTimeout(800);
  if (q.asked !== before) throw new Error(`asked again for a chapter: ${before} -> ${q.asked}`);

  // Opening it, as the page of the letter does, in this window
  await p.evaluate(async ({ id, letter }) => { const { api } = await import('/ui/js/archive.js'); await api('POST', `/api/manuscripts/${id}/letters/${letter}/seen`, {}); }, { id: MS, letter: started.letter.id });
  for (const w of [p, q]) await w.waitForFunction(() => !document.querySelector('#rail-here .rh-letters.rh-new'));
  await p.context().close();
  await q.context().close();
});

await check('it stands in the folded bar and in a narrow window', async () => {
  standIn();
  const a = await open();
  for (const size of [{ width: 1280, height: 800 }, { width: 820, height: 900 }]) {
    const p = await window_(a, '01', size);
    await p.evaluate(() => { if (document.documentElement.dataset.railFolded !== 'true') document.getElementById('rail-fold')?.click(); });
    await p.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
    await p.focus('#rail-edge');
    await p.keyboard.press('Enter');
    await p.locator('#rail-here .rh-letters').waitFor({ state: 'visible' });
    await p.context().close();
  }
});

await check('a piece with no words yet has no Letters', async () => {
  standIn();
  const a = await open({ texts: [''] }), p = await window_(a);
  const said = await words(p);
  if (said.includes('Letters') || p.asked) throw new Error(`words: ${said}, asked ${p.asked}`);
  await p.context().close();
});

await check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
await browser.close();
await end();
