#!/usr/bin/env node
// With no agent on this computer: wherever one could be asked stand the three you can get, nobody asks you about one that is
// not here, and when you come back with one installed you go on where you were. No agent program is started.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, errors = [];
const srv = await startRealServer(), browser = await launchBrowser(), NONE = 'No agent is installed on this computer.';
let here = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); page.setDefaultTimeout(8000); page.on('pageerror', (e) => errors.push(e.message));
await authenticateContext(page.context(), srv);
await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: here.includes(id), version: '1' })) }));
const asked = []; await page.context().route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => { asked.push(r.request().url()); return r.abort(); });
const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`); };
const back = () => page.evaluate(() => dispatchEvent(new Event('focus')));
/** The three stand in el, each leading to its maker over https, in a window of its own. */
const three = async (el, names = ['Claude Code', 'Codex', 'Antigravity']) => {
  await el.locator('.get-one').waitFor(); const all = await el.locator('.get-one a').evaluateAll((x) => x.map((a) => [a.textContent, a.protocol, a.target, a.rel]));
  ok(JSON.stringify(all.map((a) => a[0])) === JSON.stringify(names), JSON.stringify(all)); ok(all.every((a) => a[1] === 'https:' && a[2] === '_blank' && /noopener/.test(a[3])), JSON.stringify(all));
};
try {
  for (const title of ['The Fog Ferry', 'The Salt Road']) await importEpubApi(srv.baseUrl, createSampleEpub({ title, author: 'Henry Aldridge', year: '1902', chapters: [{ title: 'One', body: [title + ' lay under fog until the bells were heard.'] }] }), title + '.epub');
  const { manuscript } = await (await fetch(srv.baseUrl + '/api/manuscripts', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Lamps', kind: 'novel' }) })).json();

  await runner.check('Ask says where to get one, and has a line as soon as you come back with it', async () => {
    here = []; await open('library'); await page.waitForSelector('.lib-title'); await page.locator('#head').getByText('Ask', { exact: true }).click(); const dlg = page.locator('.dlg');
    await three(dlg); ok(await dlg.locator('.dl-notice').innerText() === NONE, 'it does not say why'); ok(!await dlg.locator('.dl-line').isVisible(), 'a line that takes no words is shown');
    await back(); await page.waitForTimeout(200); ok(!await dlg.locator('.dl-line').isVisible(), 'nothing was installed');
    here = ['codex']; await back(); await page.waitForSelector('.dl-line:focus'); await page.keyboard.type('Why fog'); ok(await dlg.locator('.dl-line').inputValue() === 'Why fog' && !await dlg.locator('.get-one').isVisible(), 'you cannot ask'); await page.keyboard.press('Escape');
  });
  await runner.check('Settings leads to each that is missing, and asks nothing for one that is not here', async () => {
    here = []; await open('settings/agents'); await page.waitForFunction(() => document.querySelectorAll('.set-agent a[href^="https:"]').length === 3);
    const line = (name) => page.locator('.set-line').filter({ has: page.getByText(name, { exact: true }) }).first();
    await page.locator('.set-asks [role=radio]').nth(4).waitFor({ state: 'attached' }); ok(!await line('While you write').isVisible() && !await line('Discoveries').isVisible() && await line('Private').isVisible(), 'you are asked about one that is not here');
    here = ['codex']; await back(); await page.waitForFunction(() => document.querySelectorAll('.set-agent a[href^="https:"]').length === 2 && document.querySelectorAll('.set-asks [data-asks] [role=radio]').length === 5); ok(!await line('Discoveries').isVisible(), 'with Codex you are asked about Claude Code');
    here = ['claude']; await back(); await line('While you write').waitFor(); ok(await page.locator('.set-agent a').count() === 2, 'the one that is here is offered');
  });
  await runner.check('a yes from before can be taken back while the agent is away', async () => {
    here = []; await page.route('**/api/discoveries/settings', async (r) => { const got = await r.fetch(); await r.fulfill({ json: { ...await got.json(), mode: 'daily', asks: false } }); });
    await open('settings/agents'); await page.locator('.set-asks [data-id=daily][aria-checked=true]').waitFor(); ok(await page.locator('.set-asks:visible').count() === 1, 'the other is asked too'); await page.unroute('**/api/discoveries/settings');
  });
  await runner.check('Discoveries says so instead of asking for a yes, and asks once there is one', async () => {
    here = []; const known = page.waitForResponse('**/api/agents'); await open('discovery'); await known; await page.getByRole('button', { name: 'Look between them' }).click(); const line = page.locator('.fd-ask');
    await three(line, ['Claude Code']); ok((await line.innerText()).startsWith(NONE), await line.innerText()); // the only one that can look
    here = ['codex']; await back(); await page.waitForFunction(() => /^Claude Code is not installed/.test(document.querySelector('.fd-ask')?.innerText)); await three(line, ['Claude Code']); ok(!/^May/.test(await line.innerText()) && !await line.getByRole('button').count(), await line.innerText());
    here = ['claude']; await back(); await line.getByRole('button', { name: 'Yes' }).waitFor(); ok(/^May Claude Code read/.test(await line.innerText()), await line.innerText());
  });
  await runner.check('so do Work and Edits in the Studio', async () => {
    here = []; await open('studio/' + manuscript.id); await page.waitForSelector('.cm-content'); const foot = (name) => page.locator('.read-foot').getByRole('button', { name, exact: true }).click();
    const plan = page.waitForResponse('**/asked/plan'); await foot('Work'); await plan; await three(page.locator('.thr-notice')); await page.waitForTimeout(150); await page.keyboard.type('Shorter'); await three(page.locator('.thr-notice'));
    here = ['claude']; await back(); await page.locator('.thr-who [data-agent=claude]').waitFor(); ok(!await page.locator('.thr-notice').isVisible(), 'it still says there is none'); await page.keyboard.press('Escape');
    here = []; await foot('Edits'); await three(page.locator('.sug-line')); here = ['claude']; await back(); await waitForCondition(async () => !await page.locator('.sug-line .get-one').count(), 'it still says there is none');
  });
  if (process.platform !== 'win32') await runner.check('one that has just been installed is found at once', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-no-agent-')), at = path.join(home, '.local', 'bin'); fs.mkdirSync(at, { recursive: true });
    const one = await startRealServer({ env: { ...process.env, HOME: home, PATH: at + ':/usr/bin:/bin' } }), claude = async () => (await (await fetch(one.baseUrl + '/api/agents', { headers: one.headers })).json()).find((a) => a.id === 'claude').installed;
    try { ok(!await claude(), 'there is one already'); fs.writeFileSync(path.join(at, 'claude'), '#!/bin/sh\necho 1.0.0\n', { mode: 0o755 }); await waitForCondition(claude, 'it is not found', 6000, 300); } finally { await one.stop(); fs.rmSync(home, { recursive: true, force: true }); }
  });
  await runner.check('nothing was asked of the network, and nothing broke', () => ok(!asked.length && !errors.length, [...asked, ...errors].join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
