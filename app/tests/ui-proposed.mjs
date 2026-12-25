#!/usr/bin/env node
// Notes that agents propose, as you meet them: a way to them while one waits, each beside its passage, to take or to leave.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { listProposedNotes, proposeNote, updateProposedNoteStatus } from '../server/memory/index.mjs';
import { authenticateContext, createRunner, launchBrowser, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [];
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ui-proposed-'));
await ensureArchiveLayout(dir);
const filler = n => Array.from({ length: 9 }, (_, i) => `On night ${n} the keeper wrote down the hour, the wind and the oil, line ${i + 1}.`).join(' ');
const chapterFile = n => path.join(dir, 'books', 'w-harbour', 'text', `00${n}.json`);
const chapter = n => ({ id: `t-harbour-${n}`, workId: 'w-harbour', n, title: `Night ${n}`, form: 'prose', footnotes: [{ id: `t-harbour-${n}:fn1`, mark: '1', block: `t-harbour-${n}:1`, paragraphs: ['The oil was counted again.'] }, { id: `t-harbour-${n}#fn2`, mark: '2', block: `t-harbour-${n}:2`, paragraphs: ['He signed it twice.'] }],
  blocks: [{ id: `t-harbour-${n}:0`, n: 0, kind: 'p', text: filler(n) }, { id: `t-harbour-${n}:1`, n: 1, kind: 'p', text: `On night ${n} the lamp was put out by the keeper’s own hand, and nobody was told.` }, { id: `t-harbour-${n}:2`, n: 2, kind: 'p', text: `Morning ${n} came late.` }] });
const chapters = [1, 2, 3, 4].map(n => `t-harbour-${n}`);
for (const n of [1, 2, 3, 4]) await atomicWriteJson(chapterFile(n), chapter(n));
await atomicWriteJson(path.join(dir, 'books', 'w-harbour', 'meta.json'), { id: 'w-harbour', title: 'The Harbour', author: 'A. Keeper', textIds: chapters, anchorTexts: chapters });
const propose = (n, note, more = {}) => proposeNote(dir, 'claude', { target: `t-harbour-${n}:1`, textId: `t-harbour-${n}`, workId: 'w-harbour', quote: 'nobody was told', note, source: 'external-mcp', ...more });

const raw = await startServer({ archiveDir: dir, port: 0, quiet: true }), srv = { baseUrl: `http://${raw.host}:${raw.port}`, token: raw.token };
const browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const window_ = async () => { const p = await context.newPage(); p.setDefaultTimeout(6_000); p.setDefaultNavigationTimeout(20_000); p.on('pageerror', e => errors.push(e.message)); return p; };
  const page = await window_();
  const open = async (hash, p = page) => { await p.goto('about:blank'); await p.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint${hash}`); await p.waitForSelector('#main .page', { timeout: 20_000 }); };
  const said = (p = page) => p.locator('.ec').evaluateAll(all => all.map(x => x.querySelector('.ec-say').textContent));
  const chosen = () => page.locator('.ec.on .ec-say').textContent();
  const states = (p = page) => p.locator('.ec').evaluateAll(all => all.map(x => x.dataset.state));
  const key = async k => { await page.waitForTimeout(720); await page.keyboard.press(k); }; // letters pressed soon after each other count as writing
  const button = (name, p = page) => p.locator('.ec.on .ec-acts').getByRole('button', { name, exact: true });
  const status = async id => (await listProposedNotes(dir)).find(x => x.id === id)?.status;
  const link = page.locator('.fd-foot a[href="#proposed"]');

  await check('with nothing proposed there is no way to it, and the page says only its name', async () => {
    await open('#discovery');
    await page.locator('.fd-foot a[href="#errands"]').waitFor();
    await page.waitForLoadState('networkidle');
    equal(await link.count() && await link.isVisible(), false, 'The link');
    await open('#proposed');
    equal((await page.locator('.nothing').innerText()).split(/\s*\n+\s*/), ['Proposed notes', 'Discoveries'], 'What stands there');
    // Back in the window it asks again; you stand where you stood.
    await page.locator('.nothing .primary').focus();
    await page.evaluate(async () => { const { on } = await import('/ui/js/bus.js'), told = new Promise(r => { on('proposed', r); }); dispatchEvent(new Event('focus')); await told; await new Promise(r => { requestAnimationFrame(r); }); });
    equal(await page.evaluate(() => document.activeElement.textContent), 'Discoveries', 'The keyboard, back in the window');
  });

  // The oldest was proposed before there was a page, by an agent asked inside the app; a claim taken from an errand is none of them.
  const oldest = await propose(1, 'The first of all.', { source: undefined }), second = await propose(2, 'He did it himself.'), third = await propose(3, 'Nobody asks why.', { quote: '' });
  await proposeNote(dir, 'codex', { target: 't-harbour-4:1', quote: 'nobody was told', note: 'A claim.', reason: 'e-001: Who?' }).then(p => updateProposedNoteStatus(dir, p.id, 'accepted'));

  await check('Discoveries leads to them while they wait, and each stands beside its passage', async () => {
    await open('#discovery');
    await link.waitFor();
    equal((await link.innerText()).replace(/\s+/g, ' ').trim(), 'Proposed notes 3', 'The link');
    await link.click();
    await page.locator('.ec').first().waitFor();
    equal(await said(), ['Nobody asks why.', 'He did it himself.', 'The first of all.'], 'All of them, the newest first');
    await page.locator('.leaf .lf-words', { hasText: 'On night 3 the lamp' }).waitFor(); // without a quotation its whole paragraph is lifted
    await key(']');
    await page.locator('.leaf .lf-chapter', { hasText: 'Night 2' }).waitFor(); // the words stand on the leaf before too, and the chapter's name comes when the chapter was read
    equal([await chosen(), await page.locator('.leaf .lf-chapter').innerText(), await page.locator('svg.threads path').count()], ['He did it himself.', 'Night 2', 1], 'The second');
    equal(await page.evaluate(() => document.querySelector('#places .here')?.getAttribute('href')), '#discovery', 'The place in the bar');
  });

  await check('taken it stands in the margin, signed by the agent; Undo takes it back, and nothing of yours changes', async () => {
    await key('k');
    await page.locator('.ec.on[data-state=taken]').waitFor();
    equal([await status(second.id), await said(), (await page.locator('.fd-step span').innerText())], ['accepted', ['Nobody asks why.', 'He did it himself.', 'The first of all.'], '2 of 3'], 'It stays where it was');
    await open('#reader/t-harbour-2');
    const gloss = page.locator('.margin.left .gloss[data-taken]');
    await gloss.waitFor();
    equal([await gloss.getAttribute('data-agent'), (await gloss.locator('.gx').innerText()).trim(), await gloss.locator('.mk-you').count()], ['claude', 'He did it himself.', 0], 'In the margin');
    equal(await fs.readdir(path.join(dir, 'notes')).catch(() => []), [], 'Your own notes');
    await gloss.locator('a').click();
    await page.locator('.ec.on[data-state=taken]').waitFor();
    equal(await chosen(), 'He did it himself.', 'Its way back');
    await button('Undo').click();
    await button('Take').waitFor();
    equal([await status(second.id), await page.evaluate(() => document.activeElement?.textContent)], ['pending', 'Take'], 'Undone, and the keyboard goes on from there');
    await open('#reader/t-harbour-2');
    await page.locator('.page.reader [data-block="t-harbour-2:1"]').waitFor();
    await page.waitForLoadState('networkidle');
    equal(await gloss.count(), 0, 'In the margin afterwards');
  });

  await check('left it is not gone: it can be had again, and Undo lets it wait', async () => {
    await open('#proposed/' + third.id);
    await page.locator('.ec.on').waitFor();
    await key('x');
    await page.locator('.ec.on[data-state=left]').waitFor();
    await open('#proposed');
    await page.locator('.ec').first().waitFor();
    equal(await said(), ['He did it himself.', 'The first of all.'], 'What waits');
    await page.getByRole('button', { name: 'Left, 1' }).click();
    await waitForCondition(async () => (await chosen()) === 'Nobody asks why.', 'the one you left is not shown');
    await button('Undo').click();
    await button('Take').waitFor();
    equal(await status(third.id), 'pending', 'Waiting again');
  });

  await check('in two windows it is taken once, and what the other window decided is what stands there', async () => {
    const other = await window_();
    await open('#proposed/' + oldest.id); await open('#proposed/' + oldest.id, other);
    await button('Take').waitFor(); await button('Take', other).waitFor();
    await Promise.all([page, other].map(p => p.evaluate(() => document.querySelector('.ec.on .ec-acts .main').click())));
    for (const p of [page, other]) await p.locator('.ec.on[data-state=taken]').waitFor();
    equal((await listProposedNotes(dir)).filter(x => x.note === 'The first of all.').length, 1, 'Notes');
    await other.locator('.ec', { hasText: 'He did it himself.' }).locator('.ec-say').click();
    await page.locator('.ec', { hasText: 'He did it himself.' }).locator('.ec-say').click();
    await button('Leave').click();
    await other.locator('.ec.on[data-state=left]').waitFor(); // it hears of it by itself
    await button('Undo').click();
    await button('Take', other).waitFor();
    // Another that hears of nothing still shows it as waiting, and takes what has been left meanwhile.
    await other.route('**/api/events**', r => r.abort()); await other.route('**/api/session/ticket**', r => r.abort());
    await open('#proposed/' + second.id, other);
    await button('Take', other).waitFor(); await other.waitForLoadState('networkidle');
    await other.route('**/api/proposals', r => r.abort());
    await button('Leave').click();
    await page.locator('.ec.on[data-state=left]').waitFor();
    await button('Take', other).click();
    await other.locator('.ec.on[data-state=left]').waitFor();
    equal(await status(second.id), 'dismissed', 'What was decided first');
    await other.close();
    await button('Undo').click(); await button('Take').waitFor();
  });

  await check('what an agent proposes meanwhile is there when you come back to the window', async () => {
    await propose(4, 'Written meanwhile.');
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await page.locator('.ec', { hasText: 'Written meanwhile.' }).waitFor();
    equal(await chosen(), 'He did it himself.', 'What you were looking at');
    await open('#discovery');
    await page.waitForLoadState('networkidle');
    const before = await link.innerText();
    await propose(4, 'Written while you look at Discoveries.');
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await waitForCondition(async () => (await link.innerText()) !== before, 'the link does not say that one more waits');
  });

  await check('a note whose passage is gone keeps its quotation, and can only be left', async () => {
    const lost = await propose(4, 'Too late.', { target: 't-harbour-4:2', quote: 'Morning 4 came late' }), far = await propose(9, 'Of a book that is gone.', { target: 't-nowhere-1:1', workId: 'w-nowhere', quote: 'some words of it' }), page_ = await propose(9, 'About a page of yours.', { target: 'note:Open/Lamp.md', workId: null, quote: 'The lantern' });
    const now = chapter(4);
    await atomicWriteJson(chapterFile(4), { ...now, blocks: [now.blocks[0], { ...now.blocks[2], id: 't-harbour-4:1', n: 1 }] }); // the same words stand elsewhere now
    for (const [p, words, gone] of [[lost, 'Morning 4 came late', 1], [far, 'some words of it', 1], [page_, 'The lantern', 0]]) {
      await open('#proposed/' + p.id);
      await page.locator('.ec.on .ec-say', { hasText: p.note }).waitFor();
      await waitForCondition(async () => (await button('Take').count()) === 0, p.note + ' can be taken');
      equal([await button('Leave').count(), (await page.locator('.leaf .lf-words').innerText()).trim(), await page.locator('.leaf .lf-p').count(), await page.locator('.ec.on .ec-none').count()], [1, words, 1, gone], p.note);
      await key('k');
      equal(await status(p.id), 'pending', p.note + ' after K');
      await key('x');
      await page.locator('.ec.on[data-state=left]').waitFor();
      equal(await status(p.id), 'dismissed', p.note + ' after X');
      await open('#proposed/' + p.id); // Undo gives back what could be done before, and no more
      await page.locator(gone ? '.ec.on[data-state=left] .ec-none' : '.ec.on[data-state=left]').waitFor();
      await button('Undo').click();
      await button('Leave').waitFor();
      equal(await button('Take').count(), 0, p.note + ' after Undo');
      await button('Leave').click();
      await page.locator('.ec.on[data-state=left]').waitFor();
    }
    await atomicWriteJson(chapterFile(4), now);
  });

  await check('a note on a footnote or on a whole chapter stands in the margin too', async () => {
    const foot = await propose(1, 'On the footnote.', { target: 't-harbour-1:fn1', quote: 'counted again' }), whole = await propose(1, 'On the chapter.', { target: 't-harbour-1', quote: '' }), second_ = await propose(3, 'On the second footnote.', { target: 't-harbour-3#fn2', quote: 'signed it twice' });
    for (const [p, words] of [[second_, 'signed it twice'], [foot, 'counted again'], [whole, 'On night 1 the keeper']]) {
      await open('#proposed/' + p.id);
      await page.locator('.leaf .lf-words', { hasText: words }).waitFor();
      await button('Take').click();
      await page.locator('.ec.on[data-state=taken]').waitFor();
    }
    await open('#reader/t-harbour-1');
    for (const words of ['On the footnote.', 'On the chapter.', 'The first of all.']) await page.locator('.margin.left .gloss[data-taken]', { hasText: words }).waitFor();
    await open('#reader/t-harbour-3');
    await page.locator('.margin.left .gloss[data-taken]', { hasText: 'On the second footnote.' }).waitFor();
  });

  const file = path.join(dir, 'proposals', 'notes.jsonl');
  await check('two notes to which two computers gave one number are two', async () => {
    const lines = ['Of one computer.', 'Of the other.'].map((note, i) => JSON.stringify({ id: 'pn-900', at: `2026-01-0${i + 1}T00:00:00.000Z`, agent: 'antigravity', status: 'pending', target: i ? 't-harbour-4:1' : 't-harbour-4:9', textId: 't-harbour-4', workId: 'w-harbour', quote: '', note }) + '\n');
    await fs.writeFile(file, lines.join(''));
    await open('#proposed');
    await page.locator('.ec', { hasText: 'Of one computer.' }).locator('.ec-say').click();
    await page.locator('.ec.on .ec-none').waitFor();
    await page.locator('.ec', { hasText: 'Of the other.' }).locator('.ec-say').click();
    equal([await chosen(), await button('Take').count(), await page.locator('.ec-none').count()], ['Of the other.', 1, 0], 'The other');
    await button('Take').click();
    await page.locator('.ec.on[data-state=taken]').waitFor();
    equal([await chosen(), await states()], ['Of the other.', ['taken', 'open']], 'Taken');
  });
  await check('in Habitus the light words of Antigravity stand on their dark slip', async () => {
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=habitus&light=day&nohint#proposed`);
    await page.locator('.ec.on .ec-say').waitFor();
    const [ink, slip] = await page.locator('.ec.on .ec-say').evaluate(e => { const s = getComputedStyle(e, '::after'), light = c => c.match(/[\d.]+/g).slice(0, 3).reduce((a, x) => a + +x, 0) / 3; return [light(getComputedStyle(e).color), s.content === 'none' ? 255 : light(s.backgroundColor)]; });
    if (ink - slip < 120) throw new Error(`the ink is ${ink}, what it stands on ${slip}`);
  });
  await check('when everything is taken the page says only its name', async () => {
    await fs.writeFile(file, JSON.stringify({ id: 'pn-901', at: '2026-01-02T00:00:00.000Z', agent: 'claude', status: 'accepted', target: 't-harbour-4:1', textId: 't-harbour-4', workId: 'w-harbour', quote: '', note: 'Taken long ago.' }) + '\n');
    await open('#proposed');
    equal((await page.locator('.nothing').innerText()).split(/\s*\n+\s*/), ['Proposed notes', 'Discoveries'], 'What stands there');
  });

  await check('with two hundred of them the page opens as quickly as with five', async () => {
    const row = i => JSON.stringify({ id: `pn-${1000 + i}`, date: '2026-01-02', at: `2026-01-02T00:00:00.${String(i).padStart(3, '0')}Z`, agent: ['claude', 'codex', 'antigravity'][i % 3], status: 'pending', target: `t-harbour-${1 + i % 4}:1`, textId: `t-harbour-${1 + i % 4}`, workId: 'w-harbour', quote: 'nobody was told', kind: 'note', note: `Note number ${i}, of a length that such notes have when an agent has something to say about a page.`, source: 'external-mcp' }) + '\n';
    const took = async n => {
      await fs.writeFile(file, Array.from({ length: n }, (_, i) => row(i)).join(''));
      const all = [];
      for (let i = 0; i < 5; i++) {
        await open('#discovery'); await link.waitFor();
        all.push(await page.evaluate(count => new Promise(done => {
          const from = performance.now(), look = () => (document.querySelectorAll('.ec').length === count && document.querySelector('.leaf .lf-words')?.textContent.includes('nobody was told') ? requestAnimationFrame(() => done(performance.now() - from)) : requestAnimationFrame(look));
          location.hash = '#proposed'; look();
        }), n));
      }
      return Math.min(...all); // what it takes when nothing else on this computer is in the way
    };
    await took(5); // the page itself is fetched once
    const few = await took(5), many = await took(200), step = await page.evaluate(() => { const from = performance.now(); document.querySelector('[aria-label="Next note"]').click(); document.body.offsetHeight; return performance.now() - from; });
    console.log(`  5 of them: ${few.toFixed(0)} ms; 200: ${many.toFixed(0)} ms; to the next: ${step.toFixed(0)} ms`);
    if (many > few * 1.5 + 150) throw new Error(`${many.toFixed(0)} ms with 200, ${few.toFixed(0)} ms with 5`);
    if (step > 150) throw new Error(`a step takes ${step.toFixed(0)} ms`);
  });
  await check('nothing failed on the page', () => equal(errors, [], 'Errors'));
} finally {
  await browser.close();
  await raw.close?.();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
}
finish();
