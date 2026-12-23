#!/usr/bin/env node
// Notes, Agents' memory and Ask by ear: every place has its heading, each agent's part goes by its name, an answer is
// said once and whole when it is there; and the fields you write in show where you are, in every theme.
import fs from 'node:fs';
import path from 'node:path';
import { EAR, listen, twice } from './ear.mjs';
import { ALL_THEMES, MOCK_AGENTS, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, makeSse, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
let srv = await startRealServer();
await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
const post = (path, body) => fetch(srv.baseUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) }).then((r) => r.json());
await post('/api/memory', { date: '2026-03-10', title: 'Tide Marks', body: 'Checked the benchmark at low water.' });
await post('/api/notes/file', { folder: '', title: 'Taken', content: 'Another.' });
fs.writeFileSync(path.join(srv.archiveDir, 'memory', 'yours', '2025-03-05-letter.md'), '---\nid: h-2025-03-05\ndate: 2025-03-05\ntitle: From the pilot\nkind: letter\nvoice: correspondent\n---\n\nThe bar has shifted.\n');
const { note } = await post('/api/notes/file', { folder: '', title: 'Low water', content: 'The mark stands clear.' });
srv = await srv.restart();
const browser = await launchBrowser({ args: EAR }), errors = [];

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page);
  page.setDefaultTimeout(process.env.CI ? 30000 : 8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: MOCK_AGENTS }));
  let answer = null;
  await page.route('**/api/summon', async (r) => { await new Promise((done) => { answer = done; }); await r.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }, body: makeSse([
    { event: 'delta', data: { text: 'The mark ' } }, { event: 'delta', data: { text: 'is **fixed**.' } }, { event: 'done', data: { summon: { id: 's-1', agent: 'claude', prompt: 'Why', response: 'The mark is **fixed**.' } } }]) }); });
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library');
  const go = async (hash, sel) => { await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(sel); await page.waitForFunction(() => ![...document.querySelectorAll('.nc-none, .mind-empty')].some((e) => /^Reading /.test(e.textContent))); return ear.said(); };
  const waited = /^¶ Reading (your notes|the agents’ memory)$/;   // said where reading takes a while, and that depends on the machine
  const headings = () => page.evaluate(() => [...document.querySelectorAll('h1')].filter((e) => e.getClientRects().length).map((e) => e.textContent));

  await runner.check('Each of them says once where you are, and has one heading', async () => {
    for (const [hash, sel, name] of [['#human-memory', '.db', 'Notes'], ['#human-memory/notes', '.db, .mind-empty', 'No notes yet'], ['#human-memory/n/' + encodeURIComponent(note.path), '.ns textarea.ns-title', 'Low water'], ['#agent-memory', '.vc', 'Agents’ memory']]) {
      const heard = (await go(hash, sel)).filter((l) => !waited.test(l)), found = await headings();
      ok(heard.length && !twice(heard).length, `${hash} says ${JSON.stringify(heard)}`);
      ok(found.length === 1 && found[0] === name, `${hash} has ${JSON.stringify(found)}`);
    }
    await page.evaluate(() => document.getElementById('main').focus());
    await ear.said();
    const parts = [];
    for (let i = 0; i < 3; i++) parts.push(...await ear.press('Tab'));
    ok(['Claude Code', 'Codex', 'Antigravity'].every((name, i) => parts[i]?.startsWith(name + ', region › ')), 'Whose button is it: ' + JSON.stringify(parts));
  });

  await runner.check('While your notes or the agents’ memory are read, that is said, in a region a screen reader knows already', async () => {
    let answer; const slow = async (r) => { await held; await r.continue().catch(() => {}); }; let held;   // until the line has been read, however long the machine takes
    for (const [hash, path, line] of [['#human-memory', '**/api/notes/tree*', '¶ Reading your notes'], ['#agent-memory', '**/api/agent-memory*', '¶ Reading the agents’ memory']]) {
      held = new Promise((go) => { answer = go; }); await page.route(path, slow); await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint${hash}`); await page.waitForFunction(() => [...document.querySelectorAll('.nc-none, .mind-empty')].some((e) => /^Reading /.test(e.textContent)));
      const heard = (await ear.said({ quiet: 300 })).filter((l) => l.includes('Reading')); ok(JSON.stringify(heard) === JSON.stringify([line]), hash + ' says ' + JSON.stringify(heard)); answer(); await page.unroute(path); await page.waitForTimeout(700);
    }
  });

  await runner.check('The heading keeps the name of the note when another is given up or refused', async () => {
    await go('#human-memory/n/' + encodeURIComponent(note.path), '.ns textarea.ns-title');
    const name = page.locator('textarea.ns-title');
    await name.focus();
    await page.keyboard.press('End');
    await page.keyboard.type('ZZZ');
    ok((await headings())[0] === 'Low waterZZZ', 'while it is written');
    await page.keyboard.press('Escape');
    ok((await headings())[0] === 'Low water', 'after Escape: ' + await headings());
    await name.fill('Taken');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.querySelector('textarea.ns-title')?.value === 'Low water');
    ok((await headings())[0] === 'Low water', 'after a name that is taken: ' + await headings());
  });

  await runner.check('The years beside the days go to a day that has nothing to press', async () => {
    await go('#human-memory', '.db');
    await page.locator('.fe-year', { hasText: /^2025$/ }).focus();
    await ear.said();
    const heard = await ear.press('Enter');
    ok(heard.length === 1 && /5 March 2025, group/.test(heard[0]), JSON.stringify(heard));
  });

  await runner.check('With the colours of the system the field you are in has a line round it', async () => {
    await page.emulateMedia({ forcedColors: 'active' });
    for (const [hash, sel] of [['#human-memory/n/' + encodeURIComponent(note.path), 'textarea.ns-title'], ['#human-memory', '.db-write']]) {
      await go(hash, sel);
      await page.locator(sel).first().focus();
      ok(await page.locator(sel).first().evaluate((e) => getComputedStyle(e).outlineStyle) === 'solid', sel);
    }
    await page.emulateMedia({ forcedColors: null });
  });

  await runner.check('An answer is said once, whole, when it is there', async () => {
    await go('#library', '.page.library');
    await page.keyboard.press('@');
    await page.waitForSelector('.dl-who button');
    await page.keyboard.type('Why');
    await ear.said();
    const asked = await ear.press('Enter');
    ok(asked.filter((l) => l === '¶ Claude Code is answering.').length === 1, 'Asked: ' + JSON.stringify(asked));
    answer();
    await page.waitForFunction(() => /fixed/.test(document.querySelector('.dl-a .ans-body')?.textContent) && !document.querySelector('.dl-form').hidden);
    const heard = await ear.said({ quiet: 300 });
    ok(JSON.stringify(heard.filter((l) => l.startsWith('¶'))) === '["¶ Claude Code: The mark is fixed."]', 'Answered: ' + JSON.stringify(heard));
    await page.keyboard.press('Escape');
  });

  await runner.check('The field you are in shows it, at three to one or more, in every theme', async () => {
    const faint = [];
    for (const [hash, sel] of [['#human-memory', '.nc-find'], ['#human-memory', '.db-write'], ['#human-memory/n/' + encodeURIComponent(note.path), '.ns-title']]) {
      await go(hash, sel);
      // What the styles say is also what is drawn: the foot of the field looks another way once you are in it.
      const foot = async () => { const r = await page.locator(sel).boundingBox(); return page.screenshot({ clip: { x: r.x + r.width / 2, y: r.y + r.height - 6, width: 40, height: sel === '.nc-find' ? 24 : 10 } }); };
      await page.locator('#main').focus();
      const without = await foot();
      await page.locator(sel).focus();
      if (without.equals(await foot())) faint.push(`${sel}: nothing is drawn`);
      for (const theme of ALL_THEMES) for (const light of ['day', 'night']) {
        await page.evaluate(([t, l]) => { window.AX.userSetTheme(t); window.AX.setLight(l); }, [theme, light]);
        await page.locator(sel).focus();
        const got = await page.evaluate((s) => {
          const el = document.querySelector(s), c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
          const px = (v) => { c.clearRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
          const lum = (v) => { const [r, g, b] = px(v).map((x) => ((x /= 255) <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
          const shadow = [el, el.parentElement].map((e) => getComputedStyle(e).boxShadow).find((x) => x !== 'none');
          if (!shadow) return 0;
          let on = el; while (on.parentElement && px(getComputedStyle(on).backgroundColor)[3] < 255) on = on.parentElement;
          const bg = px(getComputedStyle(on).backgroundColor)[3] ? getComputedStyle(on).backgroundColor : getComputedStyle(document.documentElement).getPropertyValue('--ground');
          const a = lum(shadow.match(/^(rgba?|color|oklab|oklch|lab|lch)\([^)]*\)/)[0]), b = lum(bg);
          return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        }, sel);
        if (got < 3) faint.push(`${sel} in ${theme} by ${light}: ${got.toFixed(1)}`);
      }
    }
    ok(!faint.length, faint.join('; '));
  });

  await runner.check('No errors in the page', async () => ok(!errors.length, errors.join('; ')));
} finally { await browser.close(); await srv.stop(true); }
process.exit(runner.finish() ? 1 : 0);
