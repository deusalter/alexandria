#!/usr/bin/env node
// The window is closed or loaded again while an agent answers: when it is back the answer stands where it was asked, whole,
// or it goes on being said from where it is. The same for two asked at once, for work on a novel, and for the morning page.
// The agents are stand-ins in this process.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, nav, patient, waitForCondition, waitInPage } from './ui-harness.mjs';
import { held } from './helpers/team.mjs';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { setAgentRunner } from '../server/arrange.mjs';
import { startServer } from '../server/index.mjs';

const runner = createRunner(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-going-on-')), browser = await launchBrowser(), errors = [];
const MS = 'ms-the-lamp', draft = path.join(root, 'manuscripts', MS), notes = path.join(root, 'memory', 'notes'), LAMP = 'The keeper lit the lamp at four.\n\nNobody had asked him to do it.\n';
for (const d of [draft, notes]) fs.mkdirSync(d, { recursive: true });
for (const n of [1, 2]) fs.writeFileSync(path.join(draft, `0${n}-c.md`), LAMP);
fs.writeFileSync(path.join(draft, 'manuscript.json'), JSON.stringify({ id: MS, title: 'The Lamp', kind: 'novel', chapters: [1, 2].map((n) => ({ id: `${MS}/0${n}`, n, title: `Night ${n}`, file: `0${n}-c.md` })) }));
for (const name of ['Lamps.md', 'Café lamps, 100%.md']) fs.writeFileSync(path.join(notes, name), LAMP);
const srv = await startServer({ archiveDir: root, port: 0 }), base = `http://${srv.host}:${srv.port}`, headers = { 'X-Alexandria-Token': srv.token };
for (let i = 1; i <= 6; i++) await importEpubApi(base, createSampleEpub({ title: `Soundings ${i}` }), `${i}.epub`, srv.token); // each check has a page of its own
/** The last question that came from a window, and whether that window is gone. */
let asker = null;
srv.server.prependListener('request', (req, res) => { if (req.method === 'POST' && /^\/api\/(?:summon|arrange)$/.test(req.url)) asker = res; });
const gone = () => waitForCondition(() => asker.destroyed, 'the server does not see that the window is gone');

/* said: how many calls there were. hold: the answer waits after its first half until hold.go(). */
let calls = [], hold = null;
const FIRST = 'The tide leaves its mark ', REST = 'on every stone it has touched.';
setConversationRunner(async (call) => {
  calls.push(call);
  const mine = hold, stopped = new Promise((_, no) => call.signal?.addEventListener('abort', () => no(new Error('Stopped.')), { once: true }));
  stopped.catch(() => {});
  if (call.prompt.includes('reading a draft as its editor')) {
    call.onDelta('{"words":"lit the lamp","instead":"lit it","kind":"wordy","why":"Shorter."}\n');
    await Promise.race([mine?.wait(), stopped]);
    return call.onDelta('{"words":"had asked","instead":"asked","kind":"tense","why":"Plainer."}\n');
  }
  if (/claims/.test(call.prompt) && !/Compare/.test(call.prompt) && call.useMcp === false) return two(call, mine, stopped);
  call.onDelta(FIRST);
  await Promise.race([mine?.wait(), stopped]);
  call.onDelta(REST);
});
/** One of two asked at once: first its claim, then what it says of the other's. */
async function two(call, mine, stopped) {
  await Promise.race([mine?.wait(), stopped]);
  const its = call.prompt.includes('== The claims ==') ? [...call.prompt.matchAll(/^\[(c\d+)\] /gm)].map((m) => m[1]) : [], ref = /\[(t-[^\]\s]+:\d+)\]/.exec(call.prompt)?.[1];
  return JSON.stringify({ claims: its.length ? its.map((id) => ({ id, say: 'agree', why: 'It stands there.' })) : [{ text: `${call.agent} says that the sea was measured.`, evidence: [{ ref, quote: '' }] }] });
}
const agents = (p) => p.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: id !== 'antigravity' })) }));
const context = async () => { const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, { ...srv, baseUrl: base, headers }); return c; };
async function open(c, at, wait) {
  const p = await c.newPage(); p.setDefaultTimeout(patient(9000)); p.on('pageerror', (e) => errors.push(e.message)); await agents(p);
  await p.goto(`${base}/ui/index.html?theme=mordant&nohint${at}`); await p.waitForSelector(wait); return p;
}
const said = (p, words) => p.waitForFunction((w) => document.querySelector('.dlg .dl-a .ans-body')?.innerText.trim() === w, words.trim());
const threads = () => fs.readdirSync(path.join(root, 'summons')).filter((f) => /^s-\d+\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(root, 'summons', f), 'utf8')));
const statusOf = (words) => threads().find((t) => t.prompt === words)?.turns.at(-1).status;

try {
  let c = await context(), p = await open(c, '#library', '.page'), reader, work, nth = 0;
  await p.waitForFunction(() => window.ALEXANDRIA?.works.length === 6);
  const books = await p.evaluate(() => ALEXANDRIA.works.map((w) => ({ work: w.id, text: ALEXANDRIA.texts.find((t) => t.workId === w.id)?.id || w.id.replace(/^w-/, 't-') + '-1' })));
  await c.close();
  const page = '.reader [data-block]';
  const check = (name, fn) => runner.check(name, async () => {
    c = await context(); const b = books[nth++ % books.length]; work = b.work; reader = '#reader/' + b.text;
    try { await fn(); } finally { await c.close(); }
  });
  const line = (q) => q.locator('.dl-line');
  const ask = async (q, words, { direct = false } = {}) => { hold = held(); calls = []; if (direct) await q.keyboard.press('Alt+a'); else await nav.clickHead(q, '#ask'); await line(q).waitFor(); await line(q).fill(words); await line(q).press('Enter'); await said(q, FIRST); return hold; };

  await check('loaded again while it is being said, the answer is there from where it is and goes on, beside the same words', async () => {
    p = await open(c, reader, page);
    const go = await ask(p, 'What does it leave?'), beside = await p.evaluate(() => document.querySelector('.asked')?.textContent);
    await p.reload();
    await said(p, FIRST);
    assert.equal(await p.evaluate(() => document.querySelector('.asked')?.textContent), beside);
    assert.ok(await p.locator('.margin.left .dlg').isVisible());
    assert.equal(await p.locator('.dl-foot button', { hasText: 'Stop' }).count(), 1);
    await p.waitForFunction(() => { const r = [...document.querySelectorAll('.dl-foot button')].find((b) => b.textContent === 'Stop').getBoundingClientRect(); return document.querySelector('.dlg').contains(document.activeElement) && r.bottom <= document.querySelector('.read-foot').getBoundingClientRect().top; });
    go.go();
    await said(p, FIRST + REST);
    await line(p).waitFor();
    assert.equal(calls.length, 1, 'it was asked once');
    assert.equal(await p.locator('.dlg').count(), 1);
    await p.close();
  });

  await check('finished while no window was there, it stands whole where it was asked, and only once is it brought to you', async () => {
    p = await open(c, reader, page);
    const go = await ask(p, 'And when no one looks?');
    await p.close(); await gone();
    go.go();
    await waitForCondition(() => statusOf('And when no one looks?') === 'done', 'the answer is not finished');
    p = await open(c, reader, page);
    await said(p, FIRST + REST);
    assert.equal(await p.locator('.dl-q').innerText(), 'And when no one looks?');
    await p.reload(); await p.waitForSelector(page);
    await p.waitForSelector('.margin.left .gloss.mk-agent');
    assert.equal(await p.locator('.dlg').count(), 0);
    await p.close();
  });

  await check('back somewhere else, it waits in the margin and says that it is coming; there, it opens; Stop stops it', async () => {
    p = await open(c, reader, page);
    await ask(p, 'Where does it stop?');
    await p.close(); await gone();
    p = await open(c, '#library', '.page');
    await p.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    assert.equal(await p.locator('.dlg').count(), 0);
    await p.evaluate((h) => { location.hash = h; }, reader);
    await said(p, FIRST);
    await p.locator('.dl-foot button', { hasText: 'Stop' }).click();
    await waitForCondition(() => statusOf('Where does it stop?') === 'stopped', 'it is not stopped');
    await p.locator('.dl-again button', { hasText: 'Try again' }).waitFor();
    assert.ok(calls[0].signal.aborted);
    assert.equal(threads().find((t) => t.prompt === 'Where does it stop?').turns.at(-1).text, FIRST.trim());
    await p.close();
  });

  await check('a second window hears it too, from its few words in the margin, and Stop there stops it in both', async () => {
    p = await open(c, reader, page);
    await ask(p, 'Who hears this?');
    const q = await open(c, reader, page);
    const few = q.locator('.margin.left .gloss', { hasText: 'Who hears this?' });
    await few.waitFor();
    assert.match(await few.locator('.who').innerText(), /answering/i);
    assert.equal(await q.locator('.dlg').count(), 0, 'it is not brought to a window beside it');
    await few.locator('.gloss-toggle').click();
    await said(q, FIRST);
    await q.locator('.dl-foot button', { hasText: 'Stop' }).click();
    for (const w of [p, q]) await w.locator('.dl-again button', { hasText: 'Try again' }).waitFor();
    assert.equal(calls.length, 1);
    await p.close(); await q.close();
  });

  await check('stopped where it was asked, it is over at once and is not brought back', async () => {
    p = await open(c, reader, page);
    await ask(p, 'Is it over?');
    await p.locator('.dl-foot button', { hasText: 'Stop' }).click();
    await waitForCondition(() => statusOf('Is it over?') === 'stopped' && calls[0].signal.aborted, 'it is not stopped');
    await p.reload(); await p.waitForSelector(page);
    await p.waitForSelector('.margin.left .gloss.mk-agent');
    assert.equal(await p.locator('.dlg').count(), 0);
    await p.close();
  });

  await check('asked of a book in the Library, where there is no margin, it is there again as well', async () => {
    p = await open(c, '#library/' + work, '.page');
    const go = await ask(p, 'What is this one?');
    await p.reload();
    await said(p, FIRST);
    go.go();
    await said(p, FIRST + REST);
    await p.close();
  });

  await check('beside a draft and beside a note it is there again too, and is not in the way of what you write', async () => {
    for (const [at, there] of [[`#studio/${MS}/02`, '.cm-content'], ['#human-memory/n/Lamps.md', '.ns-body'], ['#human-memory/n/' + encodeURIComponent('Café lamps, 100%.md'), '.ns-body']]) {
      p = await open(c, at, there);
      const go = await ask(p, 'What does the lamp do?' + at.length, { direct: at.startsWith('#studio/') });
      await p.reload();
      await said(p, FIRST);
      go.go();
      await said(p, FIRST + REST);
      assert.equal(calls.length, 1);
      await p.close();
    }
  });

  await check('an agent reading a draft reads on when you leave the Studio or load it again, and Stop there stops it', async () => {
    const file = path.join(draft, 'suggestions.json'), kept = () => JSON.parse(fs.readFileSync(file, 'utf8')), reads = () => p.locator('.read-status', { hasText: 'is reading' }).waitFor();
    const suggest = async () => { hold = held(); calls = []; await p.locator('.cm-content').click(); await p.keyboard.press('Alt+g'); await p.locator('.sug-go:not([disabled])').waitFor(); await p.press('.sug-line input', 'Enter'); await p.locator('.ed-in').waitFor(); return hold; };
    p = await open(c, `#studio/${MS}/01`, '.cm-content');
    const go = await suggest();
    await p.reload(); await reads();
    await p.evaluate(() => { location.hash = '#library'; }); await p.locator('.cm-content').waitFor({ state: 'detached' });
    await p.evaluate((h) => { location.hash = h; }, `#studio/${MS}/01`); await reads();
    assert.equal(await p.locator('.ed-in').count(), 1);
    go.go();
    await p.waitForFunction(() => document.querySelectorAll('.ed-in, .ed-out').length >= 3);
    await p.locator('.read-status', { hasText: 'Claude Code made 2 suggestions.' }).waitFor();
    assert.equal(calls.length, 1); assert.equal(kept().length, 2);
    await p.close();
    fs.rmSync(file);
    p = await open(c, `#studio/${MS}/01`, '.cm-content');
    await suggest(); await p.reload(); await reads();
    await p.locator('.read-status button', { hasText: 'Stop' }).click();
    await waitForCondition(() => calls[0].signal.aborted, 'it is not stopped');
    assert.equal(kept().length, 1, 'what had come stays');
  });

  await check('two asked at once go on without the window, and nobody is asked twice', async () => {
    p = await open(c, reader, page);
    hold = held(); calls = [];
    const go = hold;
    await nav.clickHead(p, '#ask'); await p.locator('.dl-two').click(); await line(p).fill('What was measured?'); await line(p).press('Enter');
    await waitForCondition(() => calls.length === 2, 'the two are not asked');
    await p.close();
    go.go();
    const its = () => threads().find((t) => t.two);
    await waitForCondition(() => its()?.turns.slice(1).every((t) => t.status === 'done' && t.read?.status === 'done'), 'they do not finish and read each other');
    assert.deepEqual(calls.map((x) => x.agent).sort(), ['claude', 'claude', 'codex', 'codex']);
    p = await open(c, '#two/' + its().id, '.page');
    await p.waitForFunction(() => ['claude', 'codex'].every((a) => document.querySelector('#main').innerText.includes(a + ' says that the sea was measured.')));
  });

  await check('a morning page asked for goes on being made without the window, and is laid when it is back, once', async () => {
    let go, asked = 0;
    const wait = new Promise((r) => { go = r; });
    setAgentRunner(async () => { asked++; await wait; return JSON.stringify({ say: '', do: [{ verb: 'morning.compose', target: { surface: 'morning' }, params: { lead: 'passage', order: ['reading'], passage: { ref: books.at(-1).text + ':3', quote: 'When fog settled over the outer skerries, the chart held nothing but white paper and a date in pencil.' } } }, { verb: 'theme.switch', target: {}, params: { theme: 'tacet' } }] }); });
    p = await open(c, reader, page);
    await waitInPage(p, async (id) => (await import('/ui/js/store.js')).store.get('last.reader') === id, reader.slice(8));
    await p.evaluate(async () => (await import('/ui/js/arrange.js')).startArrange({ agent: 'claude', request: 'Wear Tacet', place: 'morning' }));
    await waitForCondition(() => asked === 1, 'nobody was asked');
    await p.close(); await gone();
    go();
    const dir = path.join(root, 'arrangements');
    await waitForCondition(() => fs.existsSync(dir) && fs.readdirSync(dir).some((f) => /^arr-/.test(f) && JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).waits), 'it does not wait');
    p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await agents(p);
    await p.goto(`${base}/ui/index.html?nohint${reader}`);
    await p.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
    assert.equal(asked, 1);
    await p.evaluate(() => { location.hash = '#morning'; });
    await p.waitForSelector('.mn-lead', { state: 'attached' });
    assert.match(await p.locator('.mn-lead').innerText(), /a date in pencil/);
    await p.waitForFunction(() => /Claude/.test(document.getElementById('stamp').textContent), null, { timeout: patient(9000) });
    await p.close();
  });
  await runner.check('nothing failed on the page', async () => assert.deepEqual(errors, []));
} finally {
  await browser.close();
  await srv.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
