#!/usr/bin/env node
// Does what docs/BY-EAR.md says, key by key, and listens: from opening a book to writing a paragraph each thing is said
// as it stands there, and nothing else. With --write what is heard is put on the page instead, to be read through.
import fs from 'node:fs';
import { EAR, listen, twice } from './ear.mjs';
import { ownTime } from './helpers/time.mjs';
import { PAGE, bringBook, heardAs, keyOf, lineOf, rowsOf } from './helpers/by-ear.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const write = process.argv.includes('--write'), runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, text = fs.readFileSync(PAGE, 'utf8');
await runner.check('Every line of the tables can be read, and one that cannot is not passed over', async () => {
  rowsOf(text); for (const bad of ['|`Esc`|Anything|', '| Esc | Anything |', '| `Esc` |', '']) { let said = ''; try { rowsOf(bad); } catch (e) { said = e.message; } ok(said, 'passed over: ' + bad); }
});
const srv = await startRealServer(), browser = await launchBrowser({ args: EAR }), errors = [];
try {
  await bringBook(srv);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await ownTime(ctx); await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page, { held: true }); page.setDefaultTimeout(process.env.CI ? 30000 : 9000); page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library'); await ear.said({ quiet: 500 });

  const lines = text.split('\n'); let broken = false;
  for (const row of rowsOf(text)) {
    if (broken) break;
    await runner.check(`${row.part}: ${row.pressed}`, async () => {
      broken = true; let heard;
      if (row.words) { await page.keyboard.type(row.words, { delay: 15 }); heard = await ear.said({ quiet: 500 }); } else {
        heard = await ear.press(keyOf(row.key)); const long = Date.now() + (process.env.CI ? 15000 : 8000), so = () => heardAs(heard);   // a place may still be on its way
        do heard.push(...await ear.said({ quiet: 400 })); while (!write && so() !== row.told && row.told.startsWith(so() === '(nothing)' ? '' : so()) && Date.now() < long);
      }
      ok(!twice(heard).length, 'said twice: ' + JSON.stringify(heard)); if (write) lines[row.at] = lineOf({ ...row, told: heardAs(heard) }); else ok(heardAs(heard) === row.told, `heard “${heardAs(heard)}”, and on the page stands “${row.told}”`); broken = false;
    });
  }
  if (write) fs.writeFileSync(PAGE, lines.join('\n')); else await runner.check('Nothing more is said at the end, no key is one the screen reader keeps, and nothing broke', async () => { const late = await ear.said({ quiet: 900 }); ok(!late.length, 'said late: ' + heardAs(late)); ok(!ear.kept.length, 'kept: ' + ear.kept.join(' ')); ok(!errors.length, 'Page errors: ' + errors.join('; ')); });
} finally { await browser.close(); await srv.stop(true); }
process.exit(runner.finish() ? 1 : 0);
