#!/usr/bin/env node
// With no agent on this computer: wherever one could be asked stand the three you can get, nobody asks you about one that is
// not here, and when you come back with one installed you go on where you were. No agent program is started.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, errors = [];
const srv = await startRealServer(), browser = await launchBrowser();
let here = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); page.setDefaultTimeout(8000); page.on('pageerror', (e) => errors.push(e.message));
await authenticateContext(page.context(), srv);
await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: here.includes(id), signedIn: here.includes(id), version: '1' })) }));
const asked = []; await page.context().route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => { asked.push(r.request().url()); return r.abort(); });
const open = async (hash) => {
  await page.goto('about:blank');
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`);
  await page.evaluate(() => { window.AX?.store?.set('agents.yours', null); window.AX?.store?.set('agents.seen', null); });
};
const back = () => page.evaluate(() => dispatchEvent(new Event('focus')));
/** One line leads to Settings, Agents when no agent is chosen. */
const toSettings = async (el) => {
  const link = el.locator('.no-agent-link a');
  await link.waitFor();
  ok(link && (await link.getAttribute('href')) === '#settings/agents', 'must link to #settings/agents');
};
try {
  for (const title of ['The Fog Ferry', 'The Salt Road']) await importEpubApi(srv.baseUrl, createSampleEpub({ title, author: 'Henry Aldridge', year: '1902', chapters: [{ title: 'One', body: [title + ' lay under fog until the bells were heard.'] }] }), title + '.epub');
  const { manuscript } = await (await fetch(srv.baseUrl + '/api/manuscripts', { method: 'POST', headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Lamps', kind: 'novel' }) })).json();

  await runner.check('Ask leads to Settings when none is chosen, and names the agent and model once one arrives', async () => {
    here = []; await open('library'); await page.waitForSelector('.shelf [role=option]'); await page.locator('#head').getByText('Ask', { exact: true }).click(); const dlg = page.locator('.dlg');
    await toSettings(dlg); ok(!await dlg.locator('.dl-line').isVisible(), 'a line that takes no words is shown');
    await back(); await page.waitForTimeout(200); ok(!await dlg.locator('.dl-line').isVisible(), 'nothing was installed');
    here = ['codex']; await back(); await page.waitForSelector('.dl-line:focus'); ok(await dlg.locator('.dl-who').isVisible() && /Codex.*Alexandria chooses/.test(await dlg.locator('.dl-who').textContent()), 'one agent must name agent and model');
    await page.keyboard.type('Why fog'); ok(await dlg.locator('.dl-line').inputValue() === 'Why fog' && !await dlg.locator('.no-agent-link').isVisible(), 'you cannot ask'); await page.keyboard.press('Escape');
  });
  await runner.check('Settings leads to each that is missing, and asks nothing for one that is not here', async () => {
    here = []; await open('settings/agents'); await page.waitForFunction(() => document.querySelectorAll('.set-agent:not([hidden]) a[href^="https:"]').length === 3);
    const line = (name) => page.locator('.set-line').filter({ has: page.getByText(name, { exact: true }) }).first();
    await page.locator('.set-asks [role=radio]').nth(1).waitFor({ state: 'attached' }); ok(!await line('While you write').isVisible() && !await line('Discoveries').isVisible() && await line('Private').isVisible(), 'you are asked about one that is not here');
    await page.evaluate(() => { window.AX?.store?.set('agents.yours', null); window.AX?.store?.set('agents.seen', null); });
    here = ['codex']; await back(); await page.waitForFunction(() => document.querySelector('.set-lines[data-here="codex"]') && document.querySelectorAll('.set-asks [data-asks] [role=radio]').length === 2); ok(!await line('Discoveries').isVisible(), 'with Codex you are asked about Claude Code');
    await page.evaluate(() => { window.AX?.store?.set('agents.yours', null); window.AX?.store?.set('agents.seen', null); });
    here = ['claude']; await back(); await line('While you write').waitFor(); ok(await page.locator('.set-agent:not([hidden])').count() === 1, 'only the taken agent is shown until Add another');
    await page.getByRole('button', { name: 'Add another' }).click();
    ok(await page.locator('.set-agent:not([hidden]) a[href^="https:"]').count() === 2, 'Add another reveals missing agents with Get it');
  });
  await runner.check('so do Work and Edits in the Studio', async () => {
    here = []; await open('studio/' + manuscript.id); await page.waitForSelector('.cm-content'); const foot = (name) => page.locator('.read-foot').getByRole('button', { name, exact: true }).click();
    const plan = page.waitForResponse('**/asked/plan'); await foot('Ask'); await plan; await toSettings(page.locator('.thr-notice')); await page.waitForTimeout(150); await page.keyboard.type('Shorter'); await toSettings(page.locator('.thr-notice'));
    here = ['claude']; await back(); await waitForCondition(async () => !await page.locator('.thr-notice').isVisible(), 'it still says there is none');
    ok(await page.locator('.thr-who').isHidden(), 'one agent shows no chooser row in Work'); await page.keyboard.press('Escape');
    here = []; await page.keyboard.press('Alt+g'); await toSettings(page.locator('.sug-line')); here = ['claude']; await back(); await waitForCondition(async () => !await page.locator('.sug-line .no-agent-link').count(), 'it still says there is none');
  });
  if (process.platform !== 'win32') await runner.check('one that has just been installed is found at once', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-no-agent-')), at = path.join(home, '.local', 'bin'); fs.mkdirSync(at, { recursive: true });
    const one = await startRealServer({ env: { ...process.env, HOME: home, PATH: at + ':/usr/bin:/bin' } }), claude = async () => (await (await fetch(one.baseUrl + '/api/agents', { headers: one.headers })).json()).find((a) => a.id === 'claude').installed;
    try { ok(!await claude(), 'there is one already'); fs.writeFileSync(path.join(at, 'claude'), '#!/bin/sh\necho 1.0.0\n', { mode: 0o755 }); await waitForCondition(claude, 'it is not found', 6000, 300); } finally { await one.stop(); fs.rmSync(home, { recursive: true, force: true }); }
  });
  await runner.check('nothing was asked of the network, and nothing broke', () => ok(!asked.length && !errors.length, [...asked, ...errors].join('; ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
