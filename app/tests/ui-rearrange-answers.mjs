#!/usr/bin/env node
// UI test: what an agent lays out, once more: shelves of its own, one kept for later, one that comes with an answer, stepping back
// while the page is still turning, and a question that stands beside its words.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, nav } from './ui-harness.mjs';
import { must, rearrangeSuite } from './helpers/rearrange.mjs';

await rearrangeSuite(async ({ check, srv, page, post, send, at, book, ledger, tide, direct, is, quiet, start, signed, stepBack }) => {
  await check('shelves of its own in the Library, until you choose another order', async () => {
    const groups = [
      { name: 'Kept accounts', ids: [book('A Winter Ledger').id] },
      { name: 'Went anyway', ids: [book('The Salt Road').id, book('Letters to a Tide').id] },
    ];
    await at('library');
    await page.waitForSelector('.lib-title');
    const [r] = await direct('library.group', { title: 'by what they do about it', groups });
    must(r.status === 'applied', r.why);
    await page.waitForFunction(() => /by what they do about it/.test(document.querySelector('.lib-lead h1').textContent));
    const names = await page.evaluate(() => document.querySelector('.shelf').textContent);
    must(/Kept accounts/.test(names) && /Went anyway/.test(names) && /The rest/.test(names), 'the shelves are not named');
    await signed();
    await stepBack('#library');
    await direct('library.group', { title: 'by what they do about it', groups });
    await direct('library.order', { by: 'author' }); // the last to set the shelf sets it
    await page.waitForFunction(() => /by author/.test(document.querySelector('.lib-lead h1').textContent));
    await stepBack('#library', true);
    await nav.libraryOrder(page, 'by author');
    await page.waitForFunction(
      () => document.querySelector('#stamp').hidden && /by author/.test(document.querySelector('.lib-lead h1').textContent),
    );
  });

  await check('kept, it can be had again from Search, also another day', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#library`); // without `fresh`, which forgets
    await page.reload();
    await page.waitForFunction(() => window.alexandria && ALEXANDRIA.works.length === 3);
    await direct('passages.gather', { title: 'Two who counted', passages: [{ ref: ledger.id }, { ref: tide.id }] });
    await page.waitForSelector('.ga-row');
    const written = page.waitForResponse(r => /"key":"views"/.test(r.request().postData() || ''));
    await page.click('#stamp .st-keep');
    await written;
    must((await page.locator('#stamp .st-keep').count()) === 0, 'it can be kept twice');
    await page.click('#stamp .st-back');
    await page.waitForFunction(() => document.querySelector('#stamp').hidden && !document.querySelector('.ga-row'));
    await page.reload();
    await page.waitForFunction(() => window.alexandria?.views().length === 1);
    const name = await page.evaluate(() => window.alexandria.views()[0].name);
    await page.keyboard.press('Control+k');
    await page.keyboard.type(name);
    await page.locator('#finder [role=option], #finder .fi-hit', { hasText: name }).first().click();
    await page.waitForSelector('.ga-row');
  });

  await check('it can come with an answer, which says what it did and does it again when you ask', async () => {
    await page.evaluate(() => window.alexandria.revert());
    const sent = [];
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await page.route('**/api/summon', async r => {
      const q = r.request().postDataJSON();
      sent.push(q);
      const may = !/Change/.test(q.prompt);
      const make = [
        !may ? { verb: 'text.edit', target: {}, params: {}, reason: 'You asked for another word.' } : {
          verb: 'passages.gather',
          target: {},
          params: { title: 'Two who counted', passages: [{ ref: ledger.id }, { ref: tide.id }] },
          reason: 'You asked who else counts.',
        },
      ];
      const turns = [
        { id: 'turn-1', by: 'you', text: q.prompt, status: 'done' },
        {
          id: 'turn-2',
          by: 'claude',
          text: may ? 'Aldridge does, and the sea ignores him. They are side by side.' : 'Debt could be loan.',
          status: 'done',
          directives: make,
        },
      ];
      // The archive keeps it, as it would have; the refused request makes the server look.
      const kept = {
        id: 's-1',
        date: '2026-01-01',
        agent: 'claude',
        place: 'reader',
        surface: 'reader',
        participants: ['claude'],
        anchor: { ...q.anchor, ref: q.anchor.block },
        prompt: q.prompt,
        response: [turns[1].text],
        turns,
        followups: [],
        residue: { gloss: '', crossrefs: [], memory: [] },
      };
      fs.mkdirSync(path.join(srv.archiveDir, 'summons'), { recursive: true });
      fs.writeFileSync(path.join(srv.archiveDir, 'summons', 's-1.json'), JSON.stringify(kept));
      await fetch(srv.baseUrl + '/api/summon', {
        method: 'POST',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: '{}',
      });
      r.fulfill({
        contentType: 'text/event-stream',
        body: `event: done\ndata: ${JSON.stringify({ thread: { id: 's-1', agent: 'claude', turns }, turn: turns[1], do: make })}\n\n`,
      });
    });
    await at(start.slice(1));
    await page.waitForSelector('[data-block]');
    await page.keyboard.press('@');
    // What a screen reader is given: the answer, the page it opened and what was arranged there, together and once.
    const hear = () =>
      page.evaluate(() => {
        const say = document.getElementById('say');
        window.said = [];
        window.hearing?.disconnect();
        window.hearing = new MutationObserver(() => say.textContent && window.said.push(say.textContent));
        window.hearing.observe(say, { childList: true, characterData: true, subtree: true });
      });
    const heard = async (...parts) => {
      await page.waitForFunction(part => window.said.some(s => s.includes(part)), parts[1]);
      await page.waitForTimeout(150); // anything said after it would cut it off
      const said = await page.evaluate(() => window.said);
      must(
        parts.every(part => said.at(-1).split(part).length === 2) && said.filter(s => s.includes(parts[0])).length === 1,
        `what is said: ${JSON.stringify(said)}`,
      );
    };
    await page.emulateMedia({ reducedMotion: 'no-preference' }); // the page turns while it is said
    await hear();
    await page.fill('.dl-line', 'Who else counts?');
    await page.press('.dl-line', 'Enter');
    await is('#gathered');
    await heard('Claude Code: Aldridge does, and the sea ignores him. They are side by side.', 'Claude Code arranged the page: ');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    must(
      sent[0].allowRearrange === true && sent[0].state.supportedVerbs.includes('passages.gather'),
      'the agent was not told what it may do',
    );
    await signed();
    await stepBack(start);
    await page.locator('.margin.left .gloss button').click();
    await page.locator('.dl-lay button').click();
    await is('#gathered');
    // The same when what came with it is refused, which the dialogue shows as well.
    await at(start.slice(1));
    await page.waitForSelector('[data-block]');
    await page.keyboard.press('@');
    await hear();
    await page.fill('.dl-line', 'Change a word?');
    await page.press('.dl-line', 'Enter');
    await page.waitForSelector('.dl-notice:not([hidden])');
    await heard('Claude Code: Debt could be loan.', 'Refused: ', await page.textContent('.dl-notice'));
  });

  await check('a long message is as wide as its words, and leaves the foot of a place free', async () => {
    for (const [place, foot] of [['graph', '.gfoot'], ['human-memory', '.nc-foot']]) {
      await at(place);
      await page.waitForSelector(foot);
      for (const width of [1280, 700]) {
        await page.setViewportSize({ width, height: 800 });
        const [free, spare] = await page.evaluate(async foot => {
          (await import('/ui/js/pieces.js')).toast('Stepped back: Claude Code laid a path of 3 pages: “By morning light, and by evening light”', 60000);
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
          const box = document.getElementById('toast'), words = document.createRange(), pad = getComputedStyle(box);
          words.selectNodeContents(box);
          const [t, w, f] = [box, words, document.querySelector(foot)].map(x => x.getBoundingClientRect());
          return [
            t.bottom <= f.top || t.left >= f.right || t.right <= f.left,
            t.width - w.width - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight),
          ];
        }, foot);
        must(free, `${place} at ${width}: the message lies over the foot`);
        must(spare < 4, `${place} at ${width}: ${spare} px of nothing beside the words`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await check('a Step back is saved when you press it, not when the page has turned', async () => {
    await at(start.slice(1));
    await page.waitForSelector('[data-block]');
    await direct('passages.gather', { title: 'Two who counted', passages: [{ ref: ledger.id }, { ref: tide.id }] });
    await is('#gathered');
    // The page is allowed to move, and never gets round to it: as when the window is closed first.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => { const never = new Promise(() => {}); document.startViewTransition = () => ({ ready: never, finished: never, updateCallbackDone: never, skipTransition() {} }); });
    const saved = page.waitForResponse(r => r.url().includes('/api/state') && /stepped-back/.test(r.request().postData() || ''));
    await page.click('#stamp .st-back');
    await saved;
    must(await page.isVisible('#stamp'), 'the page turned after all, so this shows nothing');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Opened again with no address: you are where you were before the passages took you away.
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant`);
    await page.waitForFunction(() => window.alexandria?.log.length);
    await is(start);
    must(await page.evaluate(() => window.alexandria.log.at(-1).status === 'stepped-back'), 'the change is there again');
    must(await page.isHidden('#stamp'), 'the stamp is there again');
  });

  await check('two Step backs pressed before the page has turned still end where you began', async () => {
    await at(start.slice(1));
    await page.waitForSelector('[data-block]');
    await direct('passages.gather', { title: 'Two who counted', passages: [{ ref: ledger.id }, { ref: tide.id }] });
    await is('#gathered');
    await direct('library.group', { title: 'By weather', groups: [{ name: 'Snow', ids: [book('A Winter Ledger').id] }, { name: 'Sea', ids: [book('Letters to a Tide').id] }] });
    await is('#library');
    // A slow page: each turn waits its while, one after the other.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      let turns = Promise.resolve();
      document.startViewTransition = draw => { const done = turns = turns.then(() => new Promise(r => setTimeout(r, 300))).then(draw); return { ready: done, finished: done, updateCallbackDone: done, skipTransition() {} }; };
    });
    await page.click('#stamp .st-back');
    await page.click('#stamp .st-back');
    await page.waitForFunction(() => document.querySelector('#stamp').hidden);
    await is(start);
    await page.emulateMedia({ reducedMotion: 'reduce' });
  });

  await check('a question stands beside words on the open page, and its paragraph stays open until the answer is there', async () => {
    await page.evaluate(() => window.alexandria.revert());
    const long = n => Array.from({ length: 14 }, (_, i) => `Sentence ${i + 1} of paragraph ${n} says how far the water had come up the sand that morning.`).join(' ');
    const chapter = { title: 'Low Water', body: [...[1, 2, 3, 4, 5, 6, 7].map(long), 'Not yet.', ...Array.from({ length: 20 }, (_, i) => long(i + 8))] }; // enough of them that the chapter still fills half the window when all are folded
    const again = { title: 'High Water', body: ['The water came up the sand—slowly, as it does—and stood by the <em>third</em> post. '.repeat(60).trim()] }; // one paragraph for several pages, and all it says it has said before
    const res = await fetch(`${srv.baseUrl}/api/import`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'The-Long-Shore.epub' }, body: createSampleEpub({ title: 'The Long Shore', author: 'Ada Wick', chapters: [chapter, again] }) });
    must(res.ok, 'the book did not come');
    await at('library');
    await page.waitForFunction(() => window.ALEXANDRIA?.works.some(w => w.title === 'The Long Shore'));
    const text = await page.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js'), w = ALEXANDRIA.works.find(w => w.title === 'The Long Shore'), got = await api('GET', `/api/works/${w.id}/texts?include=blocks`);
      const all = got.texts || got, t = all.find(t => t.blocks.some(b => b.text === 'Not yet.'));
      return { again: all.find(t => t.blocks.some(b => b.text.startsWith('The water came up'))).id, id: t.id, ids: t.blocks.map(b => b.id), short: t.blocks.find(b => b.text === 'Not yet.').id };
    });
    const { ids, short } = text, fold = async (...keep) => must((await direct('page.fold', { text: text.id, keep }))[0].status === 'applied', 'not folded');
    const until = (what, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 }).catch(async () => {
      throw new Error(`in vain: ${what} ${await page.evaluate(() => JSON.stringify({ at: location.hash, card: [...document.querySelectorAll('.dlg')].map(d => [d.hidden, d.style.top, d.className]), marks: [...document.querySelectorAll('.asked')].map(m => [m.textContent.slice(0, 30), Math.round(m.getClientRects()[0]?.left)]) }))}`);
    });
    const open = async () => { await at('reader/' + text.id); await page.waitForSelector('[data-block]'); };
    const leave = async () => { await page.click('.dl-leaf > .lf-head > .lf-close:visible, .dlg > .dl-close:visible'); await page.locator('.dlg').waitFor({ state: 'detached' }); };
    let answer = null, sent = null, nth = 0;
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await page.route('**/api/summon', async r => {
      await new Promise(done => (answer = done));
      const q = (sent = r.request().postDataJSON()), turns = [{ id: 'turn-1', by: 'you', text: q.prompt, status: 'done' }, { id: 'turn-2', by: 'claude', text: 'As far as the third post.', status: 'done' }];
      await r.fulfill({ contentType: 'text/event-stream', body: `event: done\ndata: ${JSON.stringify({ thread: { id: 's-shore-' + ++nth, agent: 'claude', turns }, turn: turns[1] })}\n\n` });
    });
    const send = async words => { answer = null; await page.fill('.dl-line', words); await page.press('.dl-line', 'Enter'); await page.waitForSelector('.dlg .ans-pulse'); while (!answer) await page.waitForTimeout(20); };
    // The only open paragraph in sight is a short one: it is still the one you see.
    await open();
    await fold(short);
    await page.locator('.shut').first().waitFor();
    await page.evaluate(id => { // it stands right under the bar, whole
      const el = document.querySelector(`[data-block="${id}"]`);
      let s = el.parentElement;
      while (s.parentElement && !/auto|scroll/.test(getComputedStyle(s).overflowY)) s = s.parentElement;
      s.scrollTop += el.getBoundingClientRect().top - 70;
    }, short);
    await quiet();
    await page.keyboard.press('@');
    await page.locator('.dlg').waitFor();
    must((await page.evaluate(() => document.querySelector('.book .asked')?.closest('[data-block]').dataset.block)) === short, 'it passed over the words in sight');
    await leave();
    await page.evaluate(() => window.alexandria.revert());
    // Closed before the first word of the answer, and the chapter folded meanwhile.
    await open();
    await page.keyboard.press('@');
    await page.locator('.dlg').waitFor();
    await send('How far?');
    await leave();
    await fold(ids.at(-1));
    await page.locator('.shut').first().waitFor();
    answer();
    await until('the answer in the margin', () => { const g = [...document.querySelectorAll('.margin.left .gloss')].find(g => g.textContent.includes('third post')); return g && g.checkVisibility(); });
    // Under a folded line whose note went with it, an open paragraph stands as far off as under any other.
    const gap = id => page.evaluate(id => { const el = document.querySelector(`[data-block="${id}"]`); return Math.round(parseFloat(getComputedStyle(el).marginTop)); }, id);
    await page.evaluate(() => window.alexandria.revert());
    await post('/api/annotations', { textId: text.id, block: ids[3], start: 0, end: 8, quote: 'Sentence', kind: 'note', note: 'Under the line' });
    await page.setViewportSize({ width: 700, height: 800 });
    await open();
    await page.locator('.under', { hasText: 'Under the line' }).waitFor();
    await fold(ids[2], ids[4], ids[6]);
    await page.locator('.under[hidden]').first().waitFor({ state: 'attached' });
    const [noted, plain] = [await gap(ids[4]), await gap(ids[6])];
    must(noted === plain && noted > 0, `${noted} px under the line with a note, ${plain} px under the other`);
    await page.evaluate(() => window.alexandria.revert());
    await page.setViewportSize({ width: 1280, height: 800 });
    // Turned pages: the paragraph at the top began on the page before.
    await open();
    await page.keyboard.press('y');
    await page.getByRole('radio', { name: 'Turn' }).or(page.getByRole('button', { name: 'Turn' })).first().click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.reading-host.turning');
    const turnOver = () => page.evaluate(async () => {
      const { flow } = AX.state.page, wait = () => new Promise(d => requestAnimationFrame(() => requestAnimationFrame(d)));
      for (let i = 0; i < 8; i++) {
        flow.turn(1);
        await wait();
        const c = flow.active.col.getBoundingClientRect(), first = [...flow.active.blocks.values()].map(b => [...b.el.getClientRects()]).find(rs => rs.some(r => r.right > c.left + 1 && r.left < c.right));
        if (first && first[0].right <= c.left + 1) return true;
      }
      return false;
    });
    must(await turnOver(), 'no paragraph goes over the page');
    await quiet();
    await page.keyboard.press('@');
    await page.locator('.dlg').waitFor();
    const here = what => page.evaluate(what => {
      const c = AX.state.page.flow.active.col.getBoundingClientRect(), words = document.querySelector('.book .asked:not([data-old])')?.getClientRects()[0], card = [...document.querySelectorAll(what)].at(-1);
      const leaf = card.closest('.dl-leaf')?.getBoundingClientRect();
      const clearVert = leaf && (leaf.bottom <= words.top + 1 || leaf.top >= words.bottom - 1) && leaf.left < c.right && leaf.right > c.left;
      const inMargin = leaf && (leaf.right <= words.left + 1 || leaf.left >= words.right - 1) && leaf.left >= 0 && leaf.right <= innerWidth && Math.abs(leaf.top - words.top) < 120;
      const beside = leaf ? (clearVert || inMargin) && leaf.bottom <= innerHeight && leaf.top >= 0 : Math.abs(card.getBoundingClientRect().top - words?.top) < 60;
      return { words: !!words && words.left >= c.left - 2 && words.left < c.right, card: !card.hidden && card.checkVisibility() && beside };
    }, what);
    await until('the question beside its words', () => document.querySelector('.dlg')?.checkVisibility() && document.querySelector('.dlg').getBoundingClientRect().height > 0);
    const asked = await here('.dlg');
    must(asked.words && asked.card, 'asked on another page: ' + JSON.stringify(asked));
    await send('And here?');
    answer();
    await page.locator('.dlg', { hasText: 'third post' }).waitFor();
    await leave();
    const left = await here('.margin.left .gloss');
    must(left.words && left.card, 'the answer is on another page: ' + JSON.stringify(left));
    // The same words stand on the page before, with a dash and italics among them; and it is closed before the first word comes.
    const said = () => page.evaluate(() => [...document.querySelectorAll('.margin.left .gloss')].filter(g => g.textContent.includes('third post')).length);
    const askedHere = async what => {
      await page.evaluate(() => document.querySelectorAll('.book .asked').forEach(m => (m.dataset.old = '')));
      await quiet();
      await page.keyboard.press('@');
      await page.locator('.dlg').waitFor();
      await until('the question beside ' + what, () => document.querySelector('.dlg')?.checkVisibility() && document.querySelector('.dlg').getBoundingClientRect().height > 0);
      let at = await here('.dlg');
      must(at.words && at.card, `${what}: asked on another page: ${JSON.stringify(at)}`);
      await send('And here?');
      await leave();
      const had = await said();
      answer();
      await until('the answer beside ' + what, n => [...document.querySelectorAll('.margin.left .gloss')].filter(g => g.textContent.includes('third post')).length > n, had);
      await page.waitForTimeout(760); // and stays there: a page that turns a moment later takes it away
      at = await here('.margin.left .gloss');
      must(at.words && at.card, `${what}: the answer is on another page: ${JSON.stringify(at)}`);
      return page.evaluate(() => [...document.querySelectorAll('.book .asked:not([data-old])')].map(m => m.textContent).join('').replaceAll('\u00AD', '').replaceAll('\u00A0', ' '));
    };
    await page.evaluate(id => (location.hash = '#reader/' + id), text.again);
    await until('the next chapter', id => AX.state.page.flow?.active?.id === id, text.again);
    must(await turnOver(), 'the long paragraph does not go over the page');
    let words = await askedHere('words said before');
    must(words === sent.anchor.quote && again.body[0].replace(/<\/?em>/g, '').split(/\s+/).includes(words.split(/\s+/)[0]), `half a word: ${words} / ${sent.anchor.quote}`);
    // Words you chose yourself, from the text into the italics, on the next page.
    await page.evaluate(async () => {
      const { flow } = AX.state.page, two = () => new Promise(d => requestAnimationFrame(() => requestAnimationFrame(d)));
      flow.turn(1);
      await two();
      const c = flow.active.col.getBoundingClientRect(), em = [...flow.active.col.querySelectorAll('em')].filter(e => { const r = e.getClientRects()[0]; return r.left >= c.left && r.right <= c.right; })[2];
      let before = em.previousSibling;
      while (!before.length) before = before.previousSibling;
      getSelection().setBaseAndExtent(before, before.length - 7, em.firstChild, em.firstChild.length);
    });
    words = await askedHere('words you chose');
    must(words === 'by the third' && sent.anchor.quote === words, `other words: ${words} / ${sent.anchor.quote}`);
    await page.unroute('**/api/summon');
    await page.unroute('**/api/agents');
  });
});
