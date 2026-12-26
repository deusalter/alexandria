#!/usr/bin/env node
// What you wrote last, as the morning page shows it: the words as they read, and only what you wrote. And a day on which you wrote in a note is one of the month's.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = []; let srv = null, browser = null, page = null;
/** What stands there for a note you left at the caret, "|". */
const last = async (content, name = 'Lamp.md') => {
  const at = content.indexOf('|'), text = content.replace('|', ''), file = path.join(srv.archiveDir, 'memory', 'notes', name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text);
  return page.evaluate(async ([path, at]) => { const { store } = await import('/ui/js/store.js'), m = await import('/ui/js/morning.js'); store.set('last.note', { path, at }); store.set('morning', null);
    location.hash = '#library'; await new Promise((r) => { addEventListener('hashchange', r, { once: true }); setTimeout(r, 300); }); location.hash = '#morning'; for (let i = 0; i < 200; i++) { await new Promise((r) => { setTimeout(r, 25); }); if (document.querySelector('.morning.is-set')) break; }
    const t = m.standing.things.find((x) => x.kind === 'writing'), of = document.querySelector('[data-id="morning:writing"] .mn-of'); return { kind: t && 'writing', words: document.querySelector('[data-id="morning:writing"] .mn-words')?.textContent.replace(/\s+/g, ' ').trim(), of: of?.textContent.replace(/\s+/g, ' ').trim(), em: document.querySelectorAll('[data-id="morning:writing"] em').length }; }, [name, at]);
};
/** What is kept of where you wrote, when a note goes from one text to another. */
const wrote = (was, text) => page.evaluate(async ([was, text]) => { const { store } = await import('/ui/js/store.js'), f = await import('/ui/js/mind/folders.js'); store.set('last.note', null); store.set('notes.days', null); f.wroteIn({ path: 'Lamp.md' }, was, text); return [store.get('last.note', null)?.at ?? null, store.get('notes.days', null)?.days || []]; }, [was, text]);

try {
  srv = await startRealServer(); browser = await launchBrowser();
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', timezoneId: 'Europe/London' }); await authenticateContext(c, srv); await c.clock.setFixedTime(new Date('2027-03-09T09:00:00Z'));
  page = await c.newPage(); page.setDefaultTimeout(patient(15000)); page.on('pageerror', (e) => errors.push(e.message)); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`); await page.waitForSelector('.page');

  await runner.check('words you emphasised with _ stand in italics, as with *', async () => {
    const got = await last('The lamp was lit.\n\nHe _never_ told her which of the two books was the true one.|\n'); assert.equal(got.words, 'He never told her which of the two books was the true one.'); assert.equal(got.em, 1);
  });
  await runner.check('a line of code is no heading, a heading is not named under itself, and a picture says nothing', async () => {
    let got = await last('# The oil\n\n```\n# every night\nfill()\n```\n\nHe counted the barrels once more before the winter.|\n'); assert.match(got.of, /The oil$/); assert.doesNotMatch(got.of, /every night/);
    got = await last('## Why the lamp went out that night|\n'); assert.equal(got.words, 'Why the lamp went out that night'); assert.doesNotMatch(got.of, /Why/);
    got = await last('He saw it.\n![The quay](files/quay (2).jpg)\nAnd then nothing|\n'); assert.doesNotMatch(got.words, /jpg/); assert.match(got.words, /And then nothing$/);
  });
  await runner.check('boxes you tick, one or several at once, and properties are not writing; words are', async () => {
    const list = '- [ ] Oil\n- [ ] Wick\n1. [ ] Bread\n';
    assert.deepEqual(await wrote(list, list.replaceAll('[ ]', '[x]')), [null, []]); assert.deepEqual(await wrote('---\ntags: [sea]\n---\nHe saw it.\n', '---\ntags: [sea, lamp]\nmood: calm\n---\nHe saw it.\n'), [null, []]);
    assert.deepEqual(await wrote(list, list.replace('[ ] Oil', '[x] Oil for the lamp')), [22, [9]]); assert.deepEqual(await wrote('---\ntags: [sea]\n---\nHe saw it.\n', '---\ntags: [sea]\n---\nHe saw it all.\n').then((x) => x[1]), [9]);
  });
  await runner.check('a day on which you wrote in a note is one of those the month has', async () => {
    await wrote('', 'He saw it.\n'); await page.evaluate(async () => { (await import('/ui/js/store.js')).store.set('month.wrote', null); location.hash = '#library'; }); await page.waitForSelector('.page.library'); await page.evaluate(() => { location.hash = '#morning'; });
    let days = null; await waitForCondition(async () => (days = await page.evaluate(async () => (await import('/ui/js/store.js')).store.get('month.wrote', null)?.days)), 'the month was not looked at', 10000); assert.deepEqual(days, [9]);
  });
  await runner.check('a question you wrote as a heading stands there once, without its sign', async () => {
    const got = await page.evaluate(async () => { const m = await import('/ui/js/morning.js'); return m.askedIn('He came back.\n\n## Who kept the second book that winter?\n'); }); assert.equal(got, 'Who kept the second book that winter?');
  });
  await runner.check('no script error', async () => { assert.deepEqual(errors, []); });
} finally { await browser?.close(); await srv?.stop(); }
process.exitCode = runner.finish() ? 1 : 0;
