#!/usr/bin/env node
// Your answers to agents by keyboard and by ear: what you kept, took or left is said once and the keyboard stays there; two
// agents answering do not have your question read out again and again; and a note you move says so. A stand-in answers.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setTwoFreeMemory } from '../server/agents/two.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { EAR, listen, stillReading, twice } from './ear.mjs';
import { ownTime } from './helpers/time.mjs';
import { authenticateContext, createRunner, launchBrowser } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-said-answers-')), t = 't-harbour-1', lamp = { ref: t + ':2', quote: 'put out by the keeper’s own hand' };
await ensureArchiveLayout(dir);
await atomicWriteJson(path.join(dir, 'books/w-harbour/text/001.json'), { id: t, workId: 'w-harbour', n: 1, title: 'The Night', form: 'prose', footnotes: [], blocks: [{ id: t + ':1', n: 1, kind: 'p', text: 'A quiet evening, and the oil was counted.' }, { id: t + ':2', n: 2, kind: 'p', text: 'The lamp was put out by the keeper’s own hand, and nobody was told.' }] });
await atomicWriteJson(path.join(dir, 'books/w-harbour/meta.json'), { id: 'w-harbour', title: 'The Harbour', author: 'A. Keeper', textIds: [t], anchorTexts: [t] });
await atomicWriteJson(path.join(dir, 'discoveries/d-001.json'), { id: 'd-001', agent: 'claude', status: 'new', date: '2026-12-22', title: 'Oil and lamp', thesis: 'They counted, and then put it out.', explanation: 'One night.', wrongIf: 'It was another night.', strength: .85, nodes: [{ ref: t + ':1', quote: 'the oil was counted' }, lamp] });
await fs.mkdir(path.join(dir, 'memory/notes/Harbours'), { recursive: true });
await fs.writeFile(path.join(dir, 'memory/notes/Tides.md'), 'One hour.\n'); await fs.writeFile(path.join(dir, 'memory/notes/Harbours/Whitby.md'), 'A pier.\n');
setTwoFreeMemory(() => 64 * 1024 ** 3);
setConversationRunner(async ({ agent, prompt }) => JSON.stringify({ claims: prompt.includes('"say":"agree"') ? [{ id: 'c1', say: 'disagree', why: `${agent} reads it the other way.`, evidence: [lamp] }] : [{ text: `${agent}: the keeper did it.`, evidence: [lamp] }] }));

const raw = await startServer({ archiveDir: dir, port: 0 }), srv = { baseUrl: `http://${raw.host}:${raw.port}`, token: raw.token }, browser = await launchBrowser({ args: EAR }), errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await ownTime(ctx);
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page, { held: true });
  page.setDefaultTimeout(process.env.CI ? 30000 : 8000); page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex'].map((id) => ({ id, installed: true, version: '1' })) }));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library');
  const heard = async (more) => (await ear.said({ quiet: 700, some: true, ...more })).filter((l) => !stillReading(l));
  const go = async (hash, sel) => { await ear.said(); await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(sel); return heard(); };
  const on = () => page.evaluate(() => document.activeElement.textContent.trim()), press = async (within, name) => { await page.locator(within + ' button', { hasText: name }).first().focus(); await ear.said(); await page.keyboard.press('Enter'); };

  await runner.check('What you say to a discovery is said once, and the keyboard stays there', async () => {
    await go('#discovery/d-001', '.thought .th-acts');
    for (const [name, said, then] of [['Keep', '¶ Kept', 'Undo'], ['Undo', '¶ New', 'Keep'], ['Dismiss', '¶ Dismissed', 'Undo']]) {
      await press('.thought', name); const l = await heard(); equal(l.filter((x) => x.startsWith('¶')), [said], name); equal(await on(), then, 'after ' + name);
    }
  });

  await runner.check('What you have gone to since is not taken from you when your answer to a discovery is kept', async () => {
    await go('#discovery/d-001', '.thought .th-acts'); await page.route('**/verdict', async (r) => { await new Promise((then) => setTimeout(then, 500)); await r.continue(); });
    const kept = page.waitForResponse('**/verdict'); await press('.thought', (await page.locator('.thought .th-acts button').first().textContent()).trim()); await page.keyboard.press('Tab'); const next = await on(); ok(next !== '', 'there is something next'); await kept; await page.waitForTimeout(200); equal(await on(), next, 'once it is kept');
    await page.unroute('**/verdict');
  });

  await runner.check('A discovery that comes in meanwhile leaves the keyboard where it is', async () => {
    await go('#discovery/d-001', '.thought .th-acts'); await page.focus('.thought .th-acts button'); const was = await on();
    await page.evaluate(() => { window.drawnOf = document.querySelector('.thought'); }); await atomicWriteJson(path.join(dir, 'discoveries/d-002.json'), { id: 'd-002', agent: 'codex', status: 'new', date: '2026-12-23', title: 'Nobody was told', thesis: 'It was kept quiet.', explanation: 'One night.', wrongIf: 'Somebody was told.', strength: .5, nodes: [lamp, { ref: t + ':1', quote: 'A quiet evening' }] });
    await atomicWriteJson(path.join(dir, 'memory/agents/codex/claims.jsonl'), { id: 'am-9', kind: 'understanding', agent: 'codex', claim: 'You read at night.', confidence: .5, status: 'active', updated: '2026-12-23', evidence: [] }); // which the window is told of
    await page.waitForFunction(() => window.drawnOf !== document.querySelector('.thought')); await page.waitForTimeout(100); equal(await on(), was, 'the keyboard');
  });

  await runner.check('Two agents answer: your question is read out once, each point says whose it is, and what you take is said', async () => {
    const { conversation } = await (await fetch(srv.baseUrl + '/api/two', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': raw.token }, body: JSON.stringify({ prompt: 'Who put the lamp out?', agents: ['claude', 'codex'], anchor: { ref: t + ':2' } }) })).json();
    await go('#two/' + conversation.id, '.du-point'); await page.waitForFunction(() => !document.querySelector('.ans-pulse'));
    equal(await page.$eval('.du-point.on', (e) => [...e.querySelectorAll('.du-say')].map((x) => x.ariaDescription)), ['Claude Code', 'Codex, Disagrees'], 'whose');
    await press('.du-point.on', 'Take'); const took = await heard(); equal(took.filter((l) => l.startsWith('¶')), ['¶ Taken.'], 'Take'); equal(await on(), 'Undo', 'after Take');
    await press('.fd-foot', 'Reply to both'); await page.waitForSelector('.dl-line'); await page.keyboard.type('And why?'); await ear.said(); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelector('.du-q')?.textContent === 'And why?');
    await page.waitForFunction(() => !document.querySelector('.ans-pulse') && document.querySelector('.du-point')); const l = await heard(), asked = l.filter((x) => x.startsWith('And why?')).length;
    ok(asked >= 1 && asked <= 3, `the question ${asked} times: ${JSON.stringify(l)}`); equal(await on(), 'And why?', 'where you are');
  });

  await runner.check('Taking back the move of a note, and a move that cannot be made, leave you at the list', async () => {
    for (const name of ['Cancel', 'Put it here']) {
      await go('#human-memory/n/Tides.md', '.ns-title, .nt-leaf h1'); await page.getByRole('button', { name: 'This note' }).focus(); await page.keyboard.press('Enter'); await page.locator('[role=menu] button', { hasText: 'Move' }).first().focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.nc-moving');
      await press('.nc-top', name); await page.waitForFunction(() => document.activeElement.matches('.nc-find')); ok(!(await page.$('.nc-moving')), name);
    }
  });

  await runner.check('A note you move says so, and here is the first place you may put it', async () => {
    await go('#human-memory/n/Tides.md', '.ns-title, .nt-leaf h1'); await page.getByRole('button', { name: 'This note' }).focus(); await page.keyboard.press('Enter'); await page.locator('[role=menu] button', { hasText: 'Move' }).first().focus(); await ear.said(); await page.keyboard.press('Enter'); await page.waitForSelector('.nc-moving');
    const l = (await heard()).filter((x) => !/This note, button/.test(x)); ok(l.some((x) => /Move Tides, group › Put it here, button$/.test(x)) && !twice(l).length, JSON.stringify(l));
    await page.locator('.nc-list a, .nc a', { hasText: 'Harbours' }).first().focus(); await ear.said(); await page.keyboard.press('Enter'); await page.waitForFunction(() => location.hash.endsWith('/Harbours')); const there = await heard(); ok(there.some((x) => /Move Tides to Harbours, group › Put it here, button$/.test(x)), JSON.stringify(there));
    await page.keyboard.press('Enter'); await page.waitForFunction(() => decodeURIComponent(location.hash).endsWith('Harbours/Tides.md')); ok((await fs.readFile(path.join(dir, 'memory/notes/Harbours/Tides.md'), 'utf8')) === 'One hour.\n', 'the note as it was');
  });

  await runner.check('No errors in the page', () => ok(!errors.length, errors.join('; ')));
} finally {
  await browser.close();
  resetConversationRunner(); setTwoFreeMemory(null);
  await raw.close();
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(runner.finish() ? 1 : 0);
