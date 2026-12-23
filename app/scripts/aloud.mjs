#!/usr/bin/env node
// Writes down what NVDA, a real screen reader, says at every key of docs/BY-EAR.md, and then as the Library, a page and the
// Studio are read through. It takes the keyboard, the screen and the sound of a whole computer, so it runs only on a machine
// of GitHub's: .github/workflows/aloud.yml, started by hand.
//
//   node scripts/aloud.mjs --nvda <folder of a portable copy> --out <folder>
//   node scripts/aloud.mjs --dry      the same keys in a hidden browser, without NVDA, to see that each does what it should
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { EAR, listen } from '../tests/ear.mjs';
import { PAGE, bringBook, heardAs, keyOf, rowsOf } from '../tests/helpers/by-ear.mjs';
import { authenticateContext, launchBrowser, startRealServer } from '../tests/ui-harness.mjs';

const dry = process.argv.includes('--dry');
if (!dry && (!process.env.GITHUB_ACTIONS || process.platform !== 'win32')) {
  console.error('This takes the keyboard and the screen of the whole computer. It runs on GitHub only: gh workflow run aloud.yml');
  process.exit(1);
}
const given = (name) => { const v = process.argv[process.argv.indexOf('--' + name) + 1]; if (!process.argv.includes('--' + name) || !v) throw new Error('--' + name + ' is missing'); return path.resolve(v); };
const NVDA = dry ? '' : given('nvda'), OUT = dry ? fs.mkdtempSync(path.join(os.tmpdir(), 'aloud-')) : given('out'), LOG = path.join(OUT, 'nvda.log'), rest = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

// ---- NVDA, which keeps silent and writes ----
const config = path.join(OUT, 'config'); fs.mkdirSync(config);
fs.writeFileSync(path.join(config, 'nvda.ini'), `[general]
	showWelcomeDialogAtStartup = False
	saveConfigurationOnExit = False
	askToExit = False
	playStartAndExitSounds = False
[update]
	autoCheck = False
	startupNotification = False
	askedAllowUsageStats = True
	allowUsageStats = False
[speech]
	synth = silence
`);
const log = () => { try { return fs.readFileSync(LOG, 'utf8'); } catch { return ''; } };
async function until(yes, what, ms = 60000) { for (const end = Date.now() + ms; Date.now() < end; await rest(150)) if (await yes()) return; throw new Error('never: ' + what); }

// The words in one "Speaking [...]" of the log: its own strings, not those of the commands between them.
function words(list) {
  const out = []; let deep = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === '(') deep++; else if (c === ')') deep--;
    else if (c === "'" || c === '"') { let s = ''; for (i++; i < list.length && list[i] !== c; i++) s += list[i] === '\\' ? { n: ' ', t: ' ', x: '\\x' }[list[++i]] ?? list[i] : list[i]; if (!deep && s.trim()) out.push(s.trim()); }
  }
  return out;
}
let read = 0;
function heard() { const all = log(), now = all.slice(read); read = all.length; return [...now.matchAll(/^Speaking \[(.*)\]\s*$/gm)].map((m) => words(m[1]).join(', ')).filter(Boolean); }

// ---- keys, as a keyboard sends them to the whole computer ----
const keys = dry ? { stdin: { write() {}, end() {} } } : spawn('powershell', ['-NoProfile', '-Command', '-'], { stdio: ['pipe', 'inherit', 'inherit'] });
keys.stdin.write(`
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class Keys {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  static void One(byte vk, bool up) { bool far = (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E; keybd_event(vk, (byte)MapVirtualKey(vk, 0), (uint)((far ? 1 : 0) | (up ? 2 : 0)), UIntPtr.Zero); Thread.Sleep(15); }
  public static void Press(byte[] vks) { foreach (var k in vks) One(k, false); for (int i = vks.Length - 1; i >= 0; i--) One(vks[i], true); }
  public static void Front(IntPtr w) { Press(new byte[] { 0x87 }); SetForegroundWindow(w); }
}
'@

`);
const VK = { backspace: 8, tab: 9, enter: 13, shift: 16, ctrl: 17, alt: 18, escape: 27, space: 32, pageup: 33, pagedown: 34, end: 35, home: 36, left: 37, up: 38, right: 39, down: 40, insert: 45, delete: 46, f6: 117, f7: 118, ',': 188, '.': 190, '[': 219, ']': 221 };
const code = (k) => VK[k] ?? (/^[a-z0-9]$/.test(k) ? k.toUpperCase().charCodeAt(0) : (() => { throw new Error('no such key: ' + k); })());
const send = (combo) => keys.stdin.write(`[Keys]::Press([byte[]](${combo.split('+').map(code).join(',')}))\n`);
// Playwright's name of a key as the one above: Control+Enter is ctrl+enter, ArrowDown is down.
const real = (key) => key.split('+').map((k) => ({ Control: 'ctrl' })[k] || k.replace('Arrow', '').toLowerCase()).join('+');

// Presses, and waits until NVDA has said all it has to say.
const said = [];
async function settle(most = 5000) { if (dry) return []; let size = -1, still = 0; for (const end = Date.now() + most; Date.now() < end && still < 5; await rest(120)) { const n = log().length; still = n === size ? still + 1 : 0; size = n; } return heard(); }
async function press(combo, times = 1) { let lines = []; for (let i = 0; i < times; i++) { send(combo); lines = await settle(); said.push([combo, lines]); console.log(combo.padEnd(16), lines.join(' | ')); } return lines; }
async function type(text) { for (const c of text) { send(c === ' ' ? 'space' : /[A-Z]/.test(c) ? 'shift+' + c.toLowerCase() : c); await rest(45); } await hear(`(${text})`); }
async function hear(what, most) { const lines = await settle(most); said.push([what, lines]); console.log(what.padEnd(16), lines.join(' | ')); return lines; }
const part = (name) => { said.push([null, name]); console.log('\n## ' + name); };
// One part of the walk. When it cannot go on that is written down, and the next begins from where it should have ended.
const broken = [];
async function walk(name, keys, otherwise) { part(name); try { await keys(); } catch (e) { broken.push(name); said.push(['(stopped)', [e.message.split('\n')[0]]]); console.error(e); await otherwise?.(); await hear('(the walk goes on)', 6000); } }

let browser, srv, nvda, page, failed = null;
try {
  srv = await startRealServer(); await bringBook(srv);
  browser = dry ? await launchBrowser({ args: EAR }) : await chromium.launch({ channel: 'msedge', headless: false, args: ['--start-maximized', '--test-type', ...EAR] });
  const ctx = await browser.newContext(dry ? { viewport: { width: 1280, height: 800 } } : { viewport: null }); await authenticateContext(ctx, srv); page = await ctx.newPage(); const ear = await listen(page);
  await page.addInitScript(() => { window.reached = []; addEventListener('keydown', (e) => { if (e.isTrusted) window.reached.push(e.key); }, true); });
  await page.goto(srv.baseUrl + '/ui/index.html?theme=mordant&light=day&nohint#library', { waitUntil: 'load' }); await page.waitForSelector('.page.library');
  if (!dry) {
    nvda = spawn(path.join(NVDA, 'nvda.exe'), ['--config-path=' + config, '--log-file=' + LOG, '--log-level=12'], { stdio: 'ignore' });
    await until(() => log().includes('NVDA initialized'), 'NVDA began');
    keys.stdin.write(`$w = Get-Process msedge | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; [Keys]::Front($w.MainWindowHandle)\n`);
    await page.bringToFront();
  }
  // The page says it has the focus whatever happens (Playwright sees to that), so a real key has to reach it.
  const got = async (key) => { const l = await page.evaluate(() => window.reached.splice(0)); return key ? l.some((k) => k.toLowerCase() === key.toLowerCase()) : l.length; };
  const inPage = async () => { if (dry) return; for (let i = 0; i < 8; i++) { await got(); send('ctrl'); await rest(500); if (await got('Control')) return; send(i % 2 ? 'f6' : 'escape'); await rest(700); } throw new Error('The page does not have the keyboard'); };

  // ---- the page, row by row; beside each what the page itself gave, so that a key that went astray is seen at once ----
  await inPage(); await hear('(it begins)', 8000); await ear.said({ quiet: 500 }); let where = '', first = true; const astray = [];
  for (const row of rowsOf(fs.readFileSync(PAGE, 'utf8'))) {
    if (row.part !== where) part(where = row.part);
    await got(); let lines = [];
    if (row.words) { if (dry) await page.keyboard.type(row.words); else for (const c of row.words) { send(c === ' ' ? 'space' : /[A-Z]/.test(c) ? 'shift+' + c.toLowerCase() : c); await rest(45); } lines = await settle(); }
    else {
      const key = keyOf(row.key), go = async (k) => { if (dry) await page.keyboard.press(key); else send(k); };
      // NVDA stands at the top of the page already, on the first thing Tab would come to.
      await go(first && key === 'Tab' ? 'ctrl+home' : real(key)); lines = await settle();
      // The first Esc in a field is NVDA's own: it leaves the field, and the page hears nothing of it.
      if (!dry && key === 'Escape' && !await got('Escape')) { said.push([row.pressed + ' (to NVDA)', lines]); await go('escape'); lines = await settle(); }
    }
    // A step may pass over something on its way with a screen reader; what counts is where it ends.
    const told = row.told === '(nothing)' ? '' : row.told, passed = first && !dry, gave = await ear.said({ quiet: dry ? 400 : 300 }), gone = () => (gave.length ? heardAs(gave) : ''), good = () => passed || (told && !dry ? gone().endsWith(told) : gone() === told);
    for (const end = Date.now() + 9000; told && !good() && Date.now() < end;) gave.push(...await ear.said({ quiet: 400 }));
    lines.push(...await settle(1200)); said.push([row.pressed, lines]); console.log(row.pressed.padEnd(16), lines.join(' | '));
    if (!good()) { astray.push(row.pressed); said.push(['(the page gave)', [heardAs(gave)]]); console.log('  the page gave', heardAs(gave), 'for', row.told); }
    first = false;
  }
  fs.writeFileSync(path.join(OUT, 'at-the-end.png'), await page.screenshot());
  if (astray.length) broken.push('the page, at ' + astray.join(', '));

  // ---- and read through with the arrows, as one reads what one does not know ----
  if (!dry) {
    const at = async (hash, there) => { await page.evaluate((h) => { document.activeElement?.blur?.(); window.AX.go(h); }, hash); await page.waitForSelector(there); await inPage(); await settle(); };
    await walk('The Library, line by line', async () => { await at('#library', '.page.library'); await press('ctrl+home'); await press('down', 18); });
    await walk('A page, line by line', async () => { await at('#reader', '.book .blk'); await press('ctrl+home'); await press('h', 3); await press('down', 4); });
    await walk('The Studio’s buttons', async () => { await at('#studio', '.cm-content'); await page.evaluate(() => document.querySelector('.cm-content').focus()); await settle(); await press('insert+up'); await press('tab', 9); });
    if (!said.some(([k, l]) => k && l.length)) throw new Error('NVDA ran and said nothing');
  }
  if (broken.length) throw new Error('Not all of it could be walked: ' + broken.join('; '));
} catch (e) { failed = e; console.error(e); } finally {
  fs.writeFileSync(path.join(OUT, 'aloud.md'), '# What NVDA says\n' + said.map(([k, l]) => k == null ? `\n## ${l}\n` : `- ${/^[`“(]/.test(k) ? k : '`' + k + '`'} ${l.join(' / ') || '(nothing)'}`).join('\n') + '\n');
  if (nvda) spawn(path.join(NVDA, 'nvda.exe'), ['--quit', '--config-path=' + config], { stdio: 'ignore' });
  if (!dry) await rest(1500); keys.stdin.end(); await browser?.close(); await srv?.stop(true); if (dry) fs.rmSync(OUT, { recursive: true, force: true });
}
if (dry && !failed) console.log('Every key does what the page says.');
process.exit(failed ? 1 : 0);
