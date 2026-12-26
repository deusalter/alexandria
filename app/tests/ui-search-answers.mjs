#!/usr/bin/env node
// Search answers: a hundred searches a reader, a novelist and a scholar would type, each with the answer that should
// stand among the first three under its heading.   --tell prints every one that has it not.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { authenticateContext, startRealServer, launchBrowser, createRunner, waitForCondition } from './ui-harness.mjs';
import { MANUSCRIPTS, SEARCHES, writeNotes } from './helpers/hundred-searches.mjs';

const APP = path.resolve(import.meta.dirname, '..'), tell = process.argv.includes('--tell');
const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, pageErrors = [];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-answers-'));
const seeded = spawnSync(process.execPath, ['scripts/seed.mjs', '--archive', dir], { cwd: APP, encoding: 'utf8' });
if (seeded.status) throw new Error(seeded.stderr);
const notes = writeNotes(dir), srv = await startRealServer({ archiveDir: dir }), browser = await launchBrowser();
const ask = async (at, body, method = 'POST') => { const r = await fetch(srv.baseUrl + at, body ? { method, headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) } : { headers: srv.headers }); if (!r.ok) throw new Error(at + ': ' + await r.text()); return r.json(); };

try {
  for (const [title, kind, chapters] of MANUSCRIPTS) {
    const { manuscript } = await ask('/api/manuscripts', { title, kind });
    for (const [i, [name, text]] of chapters.entries()) await ask(`/api/manuscripts/${manuscript.id}/chapters/${i + 1}`, { title: name, text }, 'PUT');
  }
  // Every paragraph of the books, to know from its line on the screen which one was found.
  const plain = (s) => s.replace(/\s+/g, ' ').replace(/^… ?| ?…$/g, '').trim(), said = [];
  for (const work of fs.readdirSync(path.join(dir, 'books'))) for (const f of fs.readdirSync(path.join(dir, 'books', work, 'text'))) {
    const t = JSON.parse(fs.readFileSync(path.join(dir, 'books', work, 'text', f), 'utf8'));
    for (const b of [...t.blocks, ...(t.footnotes || [])]) said.push(plain(b.paragraphs?.join(' ') || b.lines?.map((l) => l?.text || '').join(' ') || b.text || ''));
  }
  const seen = async () => (await ask('/api/notes/list?limit=1')).total; await waitForCondition(async () => await seen() >= notes, 'the notes are not read', 30000, 200).catch(async (e) => { throw new Error(e.message + ': ' + await seen() + ' of ' + notes); });

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library');
  /** The rows under each heading, as they are once everything has come. */
  const type = async (words) => {
    if (!await page.locator('#finder').isVisible()) await page.keyboard.press('Control+k');
    await page.evaluate((q) => { const f = document.querySelector('#finder input'), l = document.querySelector('.fi-list'); l.setAttribute('aria-busy', 'true'); f.value = q; f.dispatchEvent(new Event('input', { bubbles: true })); }, words);
    await page.waitForSelector('.fi-list[aria-busy=false]');
    return page.evaluate(() => { let group = ''; const out = []; for (const e of document.querySelector('.fi-list').children) { if (e.matches('.fi-group')) group = e.textContent; else if (e.matches('.fi-hit:not(.more)')) out.push({ group, name: e.querySelector('.fi-name')?.innerText || '', line: e.querySelector('.fi-line')?.textContent || '', under: e.querySelector('.fi-under')?.innerText || '' }); } return out; });
  };
  const answers = (want, row) => {
    if (want.says) { const line = plain(row.line); return row.group === 'In books' && line.length > 12 && said.some((p) => want.says.test(p) && p.includes(line)); }
    const [group, name] = want.book ? ['Books', want.book] : want.note ? ['Notes', want.note] : ['Yours', want.yours];
    return row.group === group && (row.name.startsWith(name) || (row.line && row.under.startsWith(name)));
  };
  const missed = [], took = []; let first = 0;
  for (const [words, want] of SEARCHES) {
    const t = performance.now(), rows = await type(words); took.push(performance.now() - t);
    const at = rows.findIndex((r) => answers(want, r)), among = at < 0 ? -1 : rows.slice(0, at).filter((r) => r.group === rows[at].group).length;
    if (at >= 0 && at < 3) first++;
    if (among < 0 || among > 2) missed.push(words);
    if (tell && (among < 0 || among > 2)) { console.log(`— ${words}   ${Object.values(want)[0]}   ${among < 0 ? 'not there' : 'number ' + (among + 1)}`); const n = {}; for (const r of rows) if ((n[r.group] = (n[r.group] || 0) + 1) <= 3) console.log(`      ${r.group}: ${r.name || r.line.slice(0, 90)} · ${r.under}`); }
  }
  took.sort((a, b) => a - b);
  console.log(`${SEARCHES.length - missed.length} of ${SEARCHES.length} under their heading, ${first} on top of everything; half take less than ${Math.round(took[SEARCHES.length >> 1])} ms, the slowest ${Math.round(took.at(-1))} ms`);
  await runner.check('a hundred searches, and nearly every one has its answer among the first three', async () => {
    ok(SEARCHES.length === 100, `there are ${SEARCHES.length}`);
    ok(SEARCHES.length - missed.length >= 92, `${missed.length} have it not: ${missed.join(' / ')}`);
  });
  await runner.check('words that are right are not put right, though hardly anything has them', async () => {
    for (const words of ['whale ship was my yale college', 'from hells heart i stab at thee', 'abstract deadline']) { await type(words); ok(!await page.locator('.fi-instead').count(), `${words}: ${await page.locator('.fi-instead').allInnerTexts()}`); }
    await type('quequeg'); ok(/Queequeg/i.test(await page.locator('.fi-instead span').innerText()), 'a slip is not put right any more');
  });
  await runner.check('letters that are printed as one are found and marked, whichever way you type them', async () => {
    const { note } = await ask('/api/notes/file', { path: 'Rome/Ides.md', content: 'Cæsar was murdered under the statue of Pompey.\n' }); ok(note, 'it is not made');
    for (const words of ['who murdered caesar', 'cæsar murders']) { await waitForCondition(async () => (await type(words)).some((r) => r.group === 'Notes' && /Cæsar was murdered/.test(r.line)), `${words}: ${JSON.stringify((await type(words)).slice(0, 3))}`); ok((await page.locator('.fi-hit mark').allInnerTexts()).includes('Cæsar') , words + ' is not marked'); }
  });
  await runner.check('what has your words stands before what nearly has them, and as typed finds nothing else', async () => {
    const [first] = await type('grace darling'); ok(first.group === 'Notes' && /Grace Darling/.test(first.line), JSON.stringify(first));
    ok((await type('"call me ishmael"')).every((r) => /ishmael/i.test(r.line)), 'quoted words find more than themselves');
    ok(!pageErrors.length, pageErrors.join());
  });
} finally { await browser.close(); await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(runner.finish() ? 1 : 0);
