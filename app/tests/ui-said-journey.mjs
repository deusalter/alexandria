#!/usr/bin/env node
// Does what docs/BY-EAR.md says, key by key, and listens: from opening a book to writing a paragraph each thing is said
// as it stands there, and nothing else. With --write what is heard is put on the page instead, to be read through.
import fs from 'node:fs';
import { EAR, listen, twice } from './ear.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const PAGE = new URL('../docs/BY-EAR.md', import.meta.url), write = process.argv.includes('--write'), runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const NAMES = { Ctrl: 'Control', Esc: 'Escape', '↓': 'ArrowDown', '↑': 'ArrowUp', '→': 'ArrowRight', '←': 'ArrowLeft' }, keyOf = (k) => k.replace('Page ↑', 'PageUp').replace('Page ↓', 'PageDown').split(' ').map((x) => NAMES[x] || (/^[A-Z]$/.test(x) ? x.toLowerCase() : x)).join('+');
const srv = await startRealServer(), browser = await launchBrowser({ args: EAR }), errors = [];
try {
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'soundings.epub');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page); page.setDefaultTimeout(process.env.CI ? 30000 : 9000); page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library'); await ear.said({ quiet: 500 });

  const lines = fs.readFileSync(PAGE, 'utf8').split('\n'); let part = '', broken = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('## ')) part = lines[i].slice(3); const row = /^\| (?:`(.+?)`|“(.+)”) \| (.*) \|$/.exec(lines[i]); if (!row || broken) continue; const [, key, words, told] = row;
    await runner.check(`${part}: ${key || '“' + words + '”'}`, async () => {
      broken = true; let heard; const say = (l) => l.map((x) => x.replace(/^¶ /, '')).join(' / ') || '(nothing)';
      if (words) { await page.keyboard.type(words, { delay: 15 }); heard = await ear.said({ quiet: 500 }); } else {
        heard = await ear.press(keyOf(key)); const long = Date.now() + (process.env.CI ? 15000 : 8000);   // a place may still be on its way
        do heard.push(...await ear.said({ quiet: 400 })); while (!write && say(heard) !== told && told.startsWith(say(heard) === '(nothing)' ? '' : say(heard)) && Date.now() < long);
      }
      ok(!twice(heard).length, 'said twice: ' + JSON.stringify(heard)); if (write) lines[i] = `| ${key ? '`' + key + '`' : '“' + words + '”'} | ${say(heard)} |`; else ok(say(heard) === told, `heard “${say(heard)}”, and on the page stands “${told}”`); broken = false;
    });
  }
  if (write) fs.writeFileSync(PAGE, lines.join('\n')); else await runner.check('No key is one the screen reader keeps, and nothing broke', async () => { ok(!ear.kept.length, 'kept: ' + ear.kept.join(' ')); ok(!errors.length, 'Page errors: ' + errors.join('; ')); });
} finally { await browser.close(); await srv.stop(true); }
process.exit(runner.finish() ? 1 : 0);
