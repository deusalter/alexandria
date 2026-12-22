#!/usr/bin/env node
// Writes down what NVDA, a real screen reader, says while a book is opened and a paragraph is written, key by key.
// It takes the keyboard, the screen and the sound of a whole computer, so it runs only on a machine of GitHub's:
// .github/workflows/aloud.yml, started by hand.
//
//   node scripts/aloud.mjs --nvda <folder of a portable copy> --archive <seeded archive> --out <folder>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { authenticateContext, startRealServer } from '../tests/ui-harness.mjs';

if (!process.env.GITHUB_ACTIONS || process.platform !== 'win32') {
  console.error('This takes the keyboard and the screen of the whole computer. It runs on GitHub only: gh workflow run aloud.yml');
  process.exit(1);
}
const given = (name) => { const v = process.argv[process.argv.indexOf('--' + name) + 1]; if (!process.argv.includes('--' + name) || !v) throw new Error('--' + name + ' is missing'); return path.resolve(v); };
const NVDA = given('nvda'), OUT = given('out'), LOG = path.join(OUT, 'nvda.log'), rest = (ms) => new Promise((r) => setTimeout(r, ms));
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
const keys = spawn('powershell', ['-NoProfile', '-Command', '-'], { stdio: ['pipe', 'inherit', 'inherit'] });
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
const VK = { backspace: 8, tab: 9, enter: 13, shift: 16, ctrl: 17, alt: 18, escape: 27, space: 32, pageup: 33, pagedown: 34, end: 35, home: 36, left: 37, up: 38, right: 39, down: 40, insert: 45, delete: 46, f6: 117, f7: 118, ',': 188, '.': 190 };
const code = (k) => VK[k] ?? (/^[a-z0-9]$/.test(k) ? k.toUpperCase().charCodeAt(0) : (() => { throw new Error('no such key: ' + k); })());
const send = (combo) => keys.stdin.write(`[Keys]::Press([byte[]](${combo.split('+').map(code).join(',')}))\n`);

// Presses, and waits until NVDA has said all it has to say.
const said = [];
async function settle(most = 5000) { let size = -1, still = 0; for (const end = Date.now() + most; Date.now() < end && still < 5; await rest(120)) { const n = log().length; still = n === size ? still + 1 : 0; size = n; } return heard(); }
async function press(combo, times = 1) { let lines = []; for (let i = 0; i < times; i++) { send(combo); lines = await settle(); said.push([combo, lines]); console.log(combo.padEnd(16), lines.join(' | ')); } return lines; }
async function type(text) { for (const c of text) { send(c === ' ' ? 'space' : /[A-Z]/.test(c) ? 'shift+' + c.toLowerCase() : c); await rest(45); } await hear(`(${text})`); }
async function hear(what, most) { const lines = await settle(most); said.push([what, lines]); console.log(what.padEnd(16), lines.join(' | ')); return lines; }
async function find(combo, what, most = 40) { for (let i = 0; i < most; i++) if ((await press(combo)).some((l) => what.test(l))) return; throw new Error(`${what} was not heard after ${most} times ${combo}`); }
const part = (name) => { said.push([null, name]); console.log('\n## ' + name); };
// One part of the walk. When it cannot go on that is written down, and the next begins from where it should have ended.
const broken = [];
async function walk(name, keys, otherwise) { part(name); try { await keys(); } catch (e) { broken.push(name); said.push(['(stopped)', [e.message.split('\n')[0]]]); console.error(e); await otherwise?.(); await hear('(the walk goes on)', 6000); } }

let browser, srv, nvda, failed = null;
try {
  srv = await startRealServer({ archiveDir: given('archive'), keepArchive: true });
  browser = await chromium.launch({ channel: 'msedge', headless: false, args: ['--start-maximized'] });
  const ctx = await browser.newContext({ viewport: null }); await authenticateContext(ctx, srv); const page = await ctx.newPage();
  await page.goto(srv.baseUrl + '/ui/index.html#library'); await page.waitForSelector('.page.library');
  nvda = spawn(path.join(NVDA, 'nvda.exe'), ['--config-path=' + config, '--log-file=' + LOG, '--log-level=12'], { stdio: 'ignore' });
  await until(() => log().includes('NVDA initialized'), 'NVDA began');
  keys.stdin.write(`$w = Get-Process msedge | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; [Keys]::Front($w.MainWindowHandle)\n`);
  await page.bringToFront(); await page.evaluate(() => document.getElementById('main')?.focus());
  // The page says it has the focus whatever happens (Playwright sees to that), so a real key has to reach it.
  await page.evaluate(() => { window.reached = 0; addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'Control') window.reached++; }, true); });
  const reaches = async () => { const was = await page.evaluate(() => window.reached); send('ctrl'); await rest(500); return await page.evaluate(() => window.reached) > was; };
  const inPage = async () => { for (let i = 0; i < 8; i++) { if (await reaches()) return; send(i % 2 ? 'f6' : 'escape'); await rest(700); } throw new Error('The page does not have the keyboard'); };
  const at = async (hash, there) => { await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(there); await inPage(); }, paragraph = 'The mark stands clear for an hour. Then the tide has it again.';
  await walk('The Library', async () => { await hear('(it begins)', 8000); await inPage(); await press('insert+t'); await press('ctrl+home'); await press('down', 14); await press('tab', 4); }, inPage);
  await walk('Opening a book', async () => { await press('ctrl+home'); await find('k', /Reader/); await press('enter'); await page.waitForSelector('.book .blk'); await hear('(the book is there)', 6000); await press('down', 10); }, () => at('#reader', '.book .blk'));
  await walk('A sentence, a mark and a note', async () => { await press('insert+space'); await press('j', 3); await press('m'); await press('j'); await press('n'); await type('Read twice'); await press('escape'); await press('insert+space'); });
  await walk('The Studio', async () => { await press('ctrl+home'); await find('k', /Studio/); await press('enter'); await page.waitForSelector('.begin-title'); await hear('(the Studio is there)', 6000); }, () => at('#studio', '.begin-title'));
  await walk('Beginning a piece', async () => { await page.evaluate(() => document.querySelector('.begin-title').focus()); await hear('(in the title)'); await type('Low water'); await press('tab'); await press('right'); await press('left'); await press('shift+tab'); await press('enter'); await page.waitForSelector('.cm-content'); await hear('(the page is there)', 6000); },
    async () => { if (await page.locator('.cm-content').count()) return; await page.fill('.begin-title', 'Low water'); await page.click('.begin-go'); await page.waitForSelector('.cm-content'); });
  await walk('Writing a paragraph', async () => { await page.evaluate(() => document.querySelector('.cm-content').focus()); await hear('(on the page)'); await type('Benchmarks'); await press('enter'); await type(paragraph); await press('insert+up'); await press('ctrl+left', 3); await press('home'); await press('ctrl+s'); await press('tab', 5); });
  if (!(await page.locator('.cm-content').innerText()).replace(/\u00AD/g, '').includes(paragraph)) throw new Error('The paragraph is not on the page');
  fs.writeFileSync(path.join(OUT, 'at-the-end.png'), await page.screenshot());
  if (!said.some(([k, l]) => k && l.length)) throw new Error('NVDA ran and said nothing');
  if (broken.length) throw new Error('Not all of it could be walked: ' + broken.join(', '));
} catch (e) { failed = e; console.error(e); } finally {
  fs.writeFileSync(path.join(OUT, 'aloud.md'), '# What NVDA says\n' + said.map(([k, l]) => k == null ? `\n## ${l}\n` : `- \`${k}\` ${l.join(' / ') || '(nothing)'}`).join('\n') + '\n');
  if (nvda) spawn(path.join(NVDA, 'nvda.exe'), ['--quit', '--config-path=' + config], { stdio: 'ignore' });
  await rest(1500); keys.stdin.end(); await browser?.close(); await srv?.stop(false);
}
process.exit(failed ? 1 : 0);
