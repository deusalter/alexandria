// Throwaway: what becomes of what you type in Notes while the page around it is drawn again.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, launchBrowser, startRealServer } from './ui-harness.mjs';
const srv = await startRealServer(), browser = await launchBrowser();
const post = (p, body) => fetch(srv.baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) }).then((r) => r.json());
const { note } = await post('/api/notes/file', { folder: '', title: 'Low water', content: 'The mark stands clear.' });
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(path.join(d, e.name)) : e.name.endsWith('.md') ? [path.join(d, e.name)] : []);
try {
  for (const how of ['tune', 'theme', 'light']) for (const where of ['today', 'note']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }); await authenticateContext(ctx, srv);
    const page = await ctx.newPage(); page.setDefaultTimeout(20000); let err = ''; page.on('pageerror', (e) => { err += e.message; });
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${where === 'today' ? 'human-memory' : 'human-memory/n/' + encodeURIComponent(note.path)}`, { waitUntil: 'load' });
    const word = `${how}${where}`;
    if (where === 'today') { await page.waitForSelector('.db-day.today .db-write'); await page.click('.db-day.today .db-write'); }
    else { await page.waitForSelector('.nt-leaf .sheet p, .nt-leaf p'); await page.click('.nt-leaf p'); await page.waitForSelector('.nt-leaf textarea'); await page.keyboard.press('End'); }
    const at = () => page.evaluate(() => { const e = document.activeElement; return `${e.tagName}.${e.className || e.id}[${e.selectionStart ?? ''}/${(e.value || '').length}]`; });
    await page.keyboard.type(` ${word}one`); const was = await at();
    await page.evaluate((how) => { if (how === 'tune') window.alexandria.direct([{ agent: 'claude', verb: 'tokens.tune', params: { size: 21 }, reason: 'Larger.' }]); else if (how === 'theme') window.AX.userSetTheme('glossa'); }, how);
    if (how === 'light') await page.evaluate(() => { document.querySelector('html').dataset.x = 1; window.AX.state.light = 'day'; }), await page.emulateMedia({ colorScheme: 'dark' });
    const then = await at(); await page.keyboard.type(' TWO'); await page.waitForTimeout(2500);
    const disk = files(srv.archiveDir).map((f) => fs.readFileSync(f, 'utf8')).filter((x) => x.includes(word)).map((x) => x.slice(x.indexOf(word) - 5, x.indexOf(word) + 40).replace(/\n/g, '|'));
    console.log(`${how} ${where}: before ${was}, after ${then}, light ${await page.evaluate(() => document.documentElement.dataset.light)}, now ${await page.evaluate(() => location.hash)}, on disk ${JSON.stringify(disk)} ${err}`);
    await ctx.close();
  }
} finally { await browser.close(); await srv.stop?.(); await srv.close?.(); }
process.exit(1);
