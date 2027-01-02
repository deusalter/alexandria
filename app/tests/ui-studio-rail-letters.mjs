#!/usr/bin/env node
// Letters in the Studio's left bar: first of the book's words, with a small dot while a letter is done and not opened.
import { standIn, open, end, check, until, MS } from './helpers/letters.mjs';
import { authenticateContext, launchBrowser } from './ui-harness.mjs';

const browser = await launchBrowser(), errors = [];

async function window_(a, hash = '01', size = { width: 1280, height: 800 }, before = null) {
  const srv = { token: a.token, baseUrl: a.base };
  const ctx = await browser.newContext({ viewport: size, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const p = await ctx.newPage();
  p.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.asked = 0;
  p.on('request', (r) => { if (r.method() === 'GET' && /\/letters(\?|$)/.test(r.url())) p.asked++; });
  await before?.(p);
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
  if (said.includes('Letters')) throw new Error(`words: ${said}`);
  await p.context().close();
});

await check('it is the current word on the list, on one letter and on “What it is after”', async () => {
  standIn();
  const a = await open(), p = await window_(a);
  const current = () => p.evaluate(() => document.querySelector('#rail-here .rh-letters')?.getAttribute('aria-current') === 'page');
  for (const at of ['letters', 'letters/l-2027-01-01-abcdef', 'letters/after']) {
    await p.evaluate((hash) => { location.hash = hash; }, `#studio/${MS}/${at}`);
    await p.waitForFunction(() => document.querySelector('#rail-here .rh-letters.on[aria-current="page"]'));
  }
  await p.evaluate((id) => { location.hash = `#studio/${id}/01`; }, MS);
  await p.waitForFunction(() => document.querySelector('#rail-here .rh-letters:not(.on)'));
  // An address changed without a route (the page's own tabs do this) marks it too.
  await p.evaluate(async (id) => { history.replaceState(null, '', `#studio/${id}/letters/after`); const { emit } = await import('/ui/js/bus.js'); const { state } = await import('/ui/js/state.js'); state.route = { ...state.route, arg: `${id}/letters/after` }; emit('address'); }, MS);
  if (!await current()) throw new Error('syncRailHighlight does not mark Letters');
  await p.context().close();
});

await check('the first words of a blank piece bring Letters without leaving the page, the chapters and the caret stay', async () => {
  standIn();
  const a = await open({ texts: [''] }), p = await window_(a);
  await p.waitForSelector('#rail-here .rh-studio-drawer');
  await p.evaluate(() => { window.slot = document.querySelector('#rail-here .rh-studio-drawer'); });
  await p.click('.writing-page .cm-content');
  await p.keyboard.type('The metal went in before it was light.');
  await p.locator('#rail-here .rh-letters').waitFor();
  const kept = await p.evaluate(() => window.slot === document.querySelector('#rail-here .rh-studio-drawer') && Boolean(document.activeElement.closest('.writing-page .cm-content')));
  if (!kept) throw new Error('the bar was drawn again, or the caret left');
  await p.keyboard.type(' Nobody spoke.');
  if (!(await p.textContent('.writing-page .cm-content')).includes('before it was light. Nobody spoke.')) throw new Error('typing went elsewhere');
  await p.context().close();
});

await check('a first request that fails is asked again when the bar is next drawn; another archive keeps no answer', async () => {
  standIn({ writing: async () => 'You let the trade do the grieving, and it can. The one thing I would look at again is the moon, which nobody in that yard would speak of in that way, and I wonder whether you meant it. Stay longer with the last vent, and let the hands say what the teller does not.' });
  const a = await open();
  const started = await a.ask();
  await a.done(started.letter.id);
  let fail = true;
  const p = await window_(a, '01', undefined, (page) => page.route(/\/letters(\?|$)/, (route) => (fail && route.request().method() === 'GET' ? route.fulfill({ status: 500, body: '{}' }) : route.continue())));
  await until(() => p.asked > 0, 'the bar asks');
  await p.waitForTimeout(300);
  if (await dot(p)) throw new Error('a dot from a request that failed');
  fail = false;
  await p.evaluate(() => { location.hash = '#library'; });
  await p.waitForSelector('#rail-here:not(.is-studio)');
  await p.evaluate((id) => { location.hash = `#studio/${id}/02`; }, MS);
  await p.waitForFunction(() => document.querySelector('#rail-here .rh-letters.rh-new')).catch(async () => { throw new Error('no dot after coming back: ' + await p.evaluate(async (id) => { const { api } = await import('/ui/js/archive.js'); const got = await api('GET', `/api/manuscripts/${id}/letters`).catch((e) => e.message); return JSON.stringify({ word: document.querySelector('#rail-here .rh-letters')?.outerHTML, here: location.hash, got: got.letters?.map((l) => [l.state, l.seen]) || got }); }, MS) + ' asked ' + p.asked); });
  const before = p.asked;
  await p.evaluate(async () => { const { emit } = await import('/ui/js/bus.js'); emit('archive:changed', { changes: [] }); });
  await until(() => p.asked > before, 'the answers are forgotten and asked for again');
  await p.context().close();
});

await check('no page errors', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
await browser.close();
await end();
