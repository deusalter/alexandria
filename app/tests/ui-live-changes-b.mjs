#!/usr/bin/env node
// The chapter you read, while something is written elsewhere: marks, what agents say, conversations, the place you are at.
import fs from 'node:fs';
import path from 'node:path';
import { importEpubApi, selectSubstringInBlock, waitForCondition } from './ui-harness.mjs';
import { book, equal, liveChanges } from './helpers/live-changes.mjs';

await liveChanges(async (t) => {
  const { check, srv, page, one, send, start, elsewhere, marks, mark } = t;

  await check('a mark made elsewhere appears in the open chapter, where you are in it', async () => {
    await start('#reader/' + one);
    await page.waitForSelector('.page.reader [data-block]');
    await page.evaluate(() => { document.querySelector('.page-run').scrollTop = 300; });
    await mark(2);
    await marks(1);
    await waitForCondition(() => page.evaluate(() => Math.abs(document.querySelector('.page-run').scrollTop - 300) <= 30), 'The page moved');
  });

  await check('what an agent says about the chapter you read comes into the margin, changes there and goes, and what you opened stays open', async () => {
    const talks = path.join(srv.archiveDir, 'summons'), taken = path.join(srv.archiveDir, 'proposals'), long = 'The lead counts what the eye cannot. '.repeat(9).trim();
    const glosses = page.locator('.page.reader .margin.left .gloss, .page.reader .gloss.under'), has = (text, n = 1) => waitForCondition(async () => await glosses.filter({ hasText: text }).count() === n, `“${text}” should stand there ${n} times`, 10000);
    // Answers you had, written elsewhere: by number, about the paragraph with that number unless it is told another.
    const file = n => path.join(talks, `s-910${n}.json`), gone = n => fs.rmSync(file(n), { force: true });
    const talk = (n, answer, at = n) => { fs.mkdirSync(talks, { recursive: true }); fs.writeFileSync(file(n), JSON.stringify({ id: 's-910' + n, agent: 'claude', date: `2026-01-02T03:04:0${n}.000Z`, prompt: 'How deep is it?', response: [answer], anchor: { textId: one, block: `${one}:${at}`, quote: '' } })); };
    // A claim you took. A long one opens where it stands.
    const take = async (...claims) => {
      fs.mkdirSync(taken, { recursive: true });
      fs.writeFileSync(path.join(taken, 'notes.jsonl'), claims.map(note => JSON.stringify({ id: 'pn-9100', status: 'accepted', by: 'claude', agent: 'claude', target: `${one}:2`, note, reason: 'e-9100: a claim', date: '2026-01-02' }) + '\n').join(''));
      await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('errands'));
    };
    await start('#reader/' + one);
    await page.waitForSelector('.page.reader [data-block]');
    await page.evaluate(() => { document.querySelector('.page-run').scrollTop = 300; document.querySelector('.page.reader [data-block]').kept = true; });
    await take(long);
    await has('The lead counts');
    const first = glosses.filter({ hasText: 'The lead counts' });
    await first.getByRole('button', { name: 'Read the rest' }).click({ scroll: 'none' });   // Playwright scrolls the page itself when it has to try a click again
    await first.evaluate(e => { e.yours = true; });
    const asLeft = async what => equal(await first.evaluate(e => [e.yours === true, e.querySelector('.gloss-toggle').getAttribute('aria-expanded'), document.activeElement === e.querySelector('.gloss-toggle')]), [true, 'true', true], what);
    talk(4, 'Fathoms are arms held out.');
    await has('arms held out');
    await asLeft('What you opened stays open, with the keyboard on it');
    talk(5, 'A second one about the same paragraph.', 2);
    await has('A second one');
    await asLeft('and when another comes beside the same paragraph');
    talk(4, 'Fathoms are ropes let down.');
    await has('ropes let down'); await has('arms held out', 0);
    gone(5);
    await has('A second one', 0);
    // The claim stands there once, however often something comes after it.
    for (const n of [6, 7]) {
      talk(n, `One more, number ${n}.`, 3);
      await has('One more, number ' + n);
      await has('The lead counts');
    }
    await asLeft('to the end');
    equal(await page.evaluate(() => [document.querySelector('.page.reader [data-block]').kept === true, Math.abs(document.querySelector('.page-run').scrollTop - 300) <= 30]), [true, true], 'The page was not set again and did not move');
    fs.rmSync(path.join(taken, 'notes.jsonl'));
    await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('errands'));
    await has('The lead counts', 0);
    for (const n of [4, 6, 7]) gone(n);
    await has('ropes let down', 0); await has('One more', 0);
  });

  await check('a conversation that went on in another window while its card was open here goes on here too once you close it, and one taken away goes', async () => {
    const talks = path.join(srv.archiveDir, 'summons'), file = path.join(talks, 's-9200.json'), third = `.page.reader [data-block="${one}:3"]`;
    const talk = (...followups) => ({ id: 's-9200', agent: 'claude', date: '2026-01-02T03:04:05.000Z', surface: 'reader', prompt: 'How deep is it?', response: ['Twelve fathoms, at low water.'], followups,
      turns: [{ who: 'you', text: 'How deep is it?' }, { who: 'claude', text: 'Twelve fathoms, at low water.' }, ...followups].map(({ who, text }, i) => ({ id: 'turn-' + (i + 1), by: who, text, status: 'done' })), anchor: { textId: one, block: `${one}:3`, quote: 'clean shingle' } });
    const keep = (...followups) => { fs.mkdirSync(talks, { recursive: true }); fs.writeFileSync(file, JSON.stringify(talk(...followups))); };
    const glosses = page.locator('.page.reader .margin.left .gloss'), has = (text, n = 1) => waitForCondition(async () => await glosses.filter({ hasText: text }).count() === n, `“${text}” should stand there ${n} times`, 10000);
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await page.route('**/api/summon', r => { keep(); return r.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }, body: `event: done\ndata: ${JSON.stringify({ summon: talk() })}\n\n` }); });
    // Here the check writes what the server writes when an agent answers. A file that is gone before the server has looked was never
    // there for it, and nobody is told: so the next thing is done to it only when this window was told of the last.
    const told = what => page.waitForFunction(w => window.__news?.includes('summons ' + w + ' s-9200'), what);
    const ask = async () => {
      await start('#reader/' + one);
      await page.waitForSelector(third);
      await selectSubstringInBlock(page, third, 'clean shingle');
      await page.keyboard.press('@');
      await page.locator('.margin.left .dl-line').fill('How deep is it?');
      await page.locator('.margin.left .dl-line').press('Enter');
      await page.waitForFunction(() => document.querySelector('.margin.left .dlg .ans-body')?.innerText.includes('at low water'));
      await told('added');
    };
    const words = await (async () => { await start('#reader/' + one); return page.locator(third).innerText(); })();
    try {
      await ask();
      await elsewhere(async () => { keep({ who: 'you', text: 'And at high water?' }, { who: 'claude', text: 'Fourteen, when the tide is in.' }); await told('updated'); });
      await page.keyboard.press('Escape');
      await has('when the tide is in'); await has('at low water', 0);
      fs.rmSync(file);
      await has('when the tide is in', 0);
      await ask();
      await elsewhere(async () => { fs.rmSync(file); await told('removed'); });
      await page.keyboard.press('Escape');
      await has('at low water', 0);
      equal(await page.evaluate(s => [document.querySelectorAll('.page.reader .asked').length, document.querySelector(s).innerText], third), [0, words], 'The words it was about are not marked any more, and whole');
    } finally { await page.unroute('**/api/agents'); await page.unroute('**/api/summon'); fs.rmSync(file, { force: true }); }
  });

  await check('an address that names a passage stays, and so does the passage, whatever comes from elsewhere meanwhile', async () => {
    const { texts: [two] } = await importEpubApi(srv.baseUrl, book('Harbour Lights'), 'harbour.epub');
    for (const [width, block, turned] of [[1280, 9], [820, 10], [1280, 9, true], [820, 10, true]]) { // in a narrow window notes stand among the paragraphs
      await page.setViewportSize({ width, height: 800 });
      await start('#reader/' + two);
      await page.waitForSelector('.page.reader [data-block]');
      await page.evaluate(async turned => { const { store } = await import('./js/store.js'); store.set('type', { ...store.get('type', {}), turned }); }, !!turned);
      const asked = `#reader/${one}?at=${one}:${block}`, hash = () => page.evaluate(() => location.hash), made = [];
      const top = () => page.evaluate(id => { const r = document.querySelector(`[data-block="${id}"]`).getClientRects()[0]; return [Math.round(r.left), Math.round(r.top)]; }, one + ':' + block);
      const note = async (n, text) => { const { annotation } = await send('POST', '/api/annotations', { textId: one, block: n, start: 0, end: 9, quote: 'Paragraph', kind: 'note', note: text }); made.push(annotation.id); };
      let answer; const held = new Promise(done => { answer = done; });
      await page.route('**/api/texts/' + one + '*', async r => { await held; await r.continue().catch(() => {}); });
      await page.evaluate(to => { location.hash = to; }, asked);
      await note(2, 'While it is coming'); await page.waitForTimeout(600);
      equal(await hash(), asked, 'The address on its way, ' + width);
      answer();
      await page.waitForFunction(id => window.AX.state.page?.id === id && document.querySelector(`[data-block="${id}:9"]`), one);
      await page.locator('.note', { hasText: 'While it is coming' }).waitFor({ state: 'attached' }); // hidden, when its line is on another sheet
      await page.waitForTimeout(500); const was = await top();
      await note(1, 'Once it is there '.repeat(turned ? 90 : 12)); await page.locator('.note', { hasText: 'Once it is there' }).waitFor({ state: 'attached' }); await page.waitForTimeout(500);
      equal(await hash(), asked, 'The address when it is there, ' + width);
      const now = await top(); // on a turned page a note may push the words on, and the sheet follows them
      if (turned ? now[0] !== was[0] : Math.abs(now[1] - was[1]) > 3) throw new Error(`The passage moved from ${was} to ${now}, ${width}${turned ? ', turned' : ''}`);
      await page.unroute('**/api/texts/' + one + '*');
      for (const id of made) await send('DELETE', '/api/annotations/' + id);
      for (const id of made) await page.waitForSelector(`.note[data-a="${id}"]`, { state: 'detached' });
    }
    await page.evaluate(async () => { const { store } = await import('./js/store.js'); store.set('type', { ...store.get('type', {}), turned: false }); });
    await page.setViewportSize({ width: 1280, height: 800 });
    await start('#reader/' + one); await page.waitForSelector('.page.reader [data-block]');
  });

  await check('words you have selected stay selected until you let them go', async () => {
    await selectSubstringInBlock(page, `.page.reader [data-block^="${one}:"]`, 'clean shingle');
    await elsewhere(() => mark(4));
    equal(await page.evaluate(() => String(getSelection())), 'clean shingle', 'Selection');
    await page.evaluate(() => getSelection().removeAllRanges());
    await marks(2);
  });
});
