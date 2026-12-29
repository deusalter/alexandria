#!/usr/bin/env node
// UI test: what an agent lays out. Passages side by side, a path through the books, and your desk; each signed, each stepped back
// from, each refused when it names something you do not have. A folded chapter is in -folded; shelves, what is kept and what comes
// with an answer in -answers.
import fs from 'node:fs';
import path from 'node:path';
import { waitForCondition } from './ui-harness.mjs';
import { MINE, must, rearrangeSuite } from './helpers/rearrange.mjs';

await rearrangeSuite(async ({ check, srv, page, post, send, at, book, road, ledger, tide, draft, mine, direct, hash, is, quiet, start, signed, stepBack }) => {
  await check('passages stand side by side, each with its words; Step back puts you where you were', async () => {
    await at(start.slice(1));
    await page.waitForSelector('[data-block]');
    const [r] = await direct('passages.gather', {
      title: 'What cannot be settled',
      passages: [{ ref: road.id, quote: 'wrote about it once' }, { ref: ledger.id }, { ref: tide.id }],
    });
    must(r.status === 'applied', r.why);
    await is('#gathered');
    // A leaf nothing was quoted for stands empty until its chapter has been read.
    await page.waitForFunction(() => [...document.querySelectorAll('.ga-row .leaf .lf-words')].filter(w => w.textContent).length === 3);
    must((await page.textContent('.ga-title')) === 'What cannot be settled', 'its title');
    const leaves = await page.evaluate(() =>
      [...document.querySelectorAll('.ga-row .leaf')].map(l => [
        l.querySelector('.lf-book').textContent,
        l.querySelector('.lf-words').textContent,
      ]),
    );
    must(
      leaves[0].join() === 'The Salt Road,wrote about it once.' && leaves[1][1] === ledger.text && leaves[2][1] === tide.text,
      `leaves ${JSON.stringify(leaves)}`,
    );
    await page.waitForFunction(() => {
      // Every leaf shows its words: nothing is clipped away.
      return [...document.querySelectorAll('.ga-row .leaf')].every(l => {
        const v = l.querySelector('.lf-view'),
          r = v.getBoundingClientRect(),
          w = l.querySelector('.lf-words').getBoundingClientRect();
        const [top, , foot = top] = v.style.clipPath.match(/-?[\d.]+(?=px)/g).map(Number);
        return w.top >= r.top + top - 4 && w.top + 10 < r.bottom - foot;
      });
    });
    // The page without what agents changed: this one is an agent's altogether, and stays.
    await page.keyboard.down('u');
    await page.waitForSelector('body.holding');
    must((await page.locator('.ga-row .leaf').count()) === 3, 'held back, the page is empty');
    await page.keyboard.up('u');
    await page.waitForSelector('body:not(.holding)');
    must((await page.locator('.ga-row .leaf').count()) === 3, 'let go, the page is empty');
    await signed();
    await stepBack(start);
  });

  await check('words that are not in the book are not shown as its own, and what you wrote is in your hand', async () => {
    const [r] = await direct('passages.gather', {
      title: 'Said and not said',
      passages: [{ ref: road.id, quote: 'and it was never written' }, { ref: mine }, { ref: tide.id }],
    });
    must(r.status === 'applied', r.why);
    await page.waitForFunction(w => document.querySelector('.ga-row .leaf .lf-words')?.textContent.trim() === w, road.text);
    must(!(await page.textContent('.ga-row')).includes('never written'), 'the invented words are on the page');
    must((await page.locator('.ga-row .leaf.own .lf-text.mk-you').count()) === 1, 'what you wrote is not in your hand');
    await page.evaluate(() => window.alexandria.revert());
    await is(start);
  });

  await check('what is not in your archive is refused, in a sentence, and nothing moves', async () => {
    const tried = [
      await direct('passages.gather', { title: 'Nowhere', passages: [{ ref: road.id }, { ref: 't-no-such-book-1:3' }] }),
      await direct('thread.follow', {
        title: 'Nowhere',
        stops: [
          { ref: road.id, why: '' },
          { ref: 'x', why: '' },
          { ref: tide.id, why: '' },
        ],
      }),
      await direct('page.fold', { text: road.id.split(':')[0], keep: [tide.id] }),
      await direct('library.group', {
        title: 'Twice',
        groups: [
          { name: 'One', ids: [book('The Salt Road').id] },
          { name: 'Two', ids: [book('The Salt Road').id] },
        ],
      }),
      await direct('desk.tidy', {}),
      await direct('passages.gather', { title: 'Nothing', passages: [null, null] }),
      await direct('passages.gather', { title: 'Not a page', passages: [{ ref: book('The Salt Road').id }, { ref: tide.id }] }),
      await direct('library.group', {
        title: 'Empty',
        groups: [
          { name: 'One', ids: [book('The Salt Road').id] },
          { name: 'Two', ids: [] },
        ],
      }),
    ].flat();
    must(
      tried.every(r => r.status === 'refused' && r.why),
      JSON.stringify(tried),
    );
    must((await hash()).startsWith(start) && (await page.evaluate(() => document.querySelector('#stamp').hidden)), 'something changed');
  });

  const stops = [
    { ref: road.id, why: 'It begins with a road nobody describes.' },
    { ref: ledger.id, why: 'Then someone who writes everything down.' },
    { ref: tide.id, why: 'And a sea that has not agreed.' },
  ];
  await check(
    'a path: why you are on each page, its keys go along it, the page keeps its foot, and Step back leaves it',
    async () => {
      const said = [], hear = m => m.type() === 'error' && /path|stops/.test(m.text()) && said.push(m.text());
      page.on('console', hear);
      await quiet();
      await direct('tokens.tune', { size: 21 });
      await page.keyboard.down('u'); // laid while you look at the page without what agents changed
      await page.waitForSelector('body.holding');
      await direct('thread.follow', { title: 'What is written down', stops });
      await is('#reader/' + book('The Salt Road').texts[0].id);
      await page.waitForSelector('.reader-place [data-block]');
      await page.waitForFunction(() => AX.state.page?.flow?.place()); // the page knows where you are
      const here = await hash();
      await page.mouse.move(640, 400);
      await page.mouse.wheel(0, 500);
      await page.waitForFunction(h => location.hash !== h, here); // the Reader has written where you are into the address
      must(await page.evaluate(() => document.body.classList.contains('holding')), 'U is not held any more');
      await page.keyboard.up('u');
      page.off('console', hear);
      must(!said.length, said.join(' | '));
      await page.evaluate(() => window.alexandria.revert());
      await is(start);
      await quiet();
      const [r] = await direct('thread.follow', { title: 'What is written down', stops });
      must(r.status === 'applied', r.why);
      await is('#reader/' + book('The Salt Road').texts[0].id);
      const why = words => page.waitForFunction(w => document.querySelector('.path .pa-why')?.textContent.includes(w), words);
      await why(stops[0].why);
      must((await page.locator('.pa-bead').count()) === 3, 'three pages, three beads');
      const above = () =>
        page.waitForFunction(() => {
          const foot = document.querySelector('.read-foot')?.getBoundingClientRect(),
            path = document.querySelector('.path').getBoundingClientRect();
          return foot?.height && foot.bottom <= path.top + 1 && Math.abs(path.bottom - innerHeight) < 1;
        });
      await above();
      await page.addStyleTag({ content: '.pa-why { max-width: 12ch }' }); // a reason that takes more lines
      await above();
      must(
        await page.evaluate(() => getComputedStyle(document.querySelector('.read-thread')).visibility === 'hidden'),
        'two lines, one over the other',
      );
      // A short message and the list of changes end above it, and the message leaves the foot of the book free.
      const over = await page.evaluate(async () => {
        (await import('/ui/js/pieces.js')).toast('Copied.', 60000);
        const list = document.getElementById('hand'), was = list.hidden, high = () => document.getElementById('toast').offsetHeight, one = high();
        (await import('/ui/js/pieces.js')).toast('Stepped back: Claude Code laid a path of 3 pages: “By morning light, and by evening light”', 60000);
        const long = high() - one;
        list.hidden = false;
        const [path, toast, hand, foot] = [document.querySelector('.path'), document.getElementById('toast'), list, document.querySelector('.read-foot button')].map(e => e.getBoundingClientRect());
        list.hidden = was; document.getElementById('toast').hidden = true;
        return [toast.bottom - path.top, hand.bottom - path.top, toast.bottom - foot.top, long];
      });
      must(over[0] < 0 && over[1] <= 1 && over[2] <= 0, `the message and the list lie over the path or the foot: ${over}`);
      must(over[3] === 0, `a long message breaks although there is room: ${over}`);
      await page.setViewportSize({ width: 620, height: 900 }); // a narrow window: the reason stands over the names
      await page.waitForFunction(() => {
        const [why, on] = ['.pa-why', '.pa-turn.on'].map(s => document.querySelector(s).getBoundingClientRect());
        return why.bottom <= on.top && on.right <= innerWidth;
      });
      await page.setViewportSize({ width: 1280, height: 800 });
      await quiet();
      await page.keyboard.press(']');
      await why(stops[1].why);
      // Read on past the page, and have something else changed: you are still at that stop.
      await page.evaluate(hash => (location.hash = hash), '#reader/' + book('The Salt Road').texts[1].id);
      await is('#reader/' + book('The Salt Road').texts[1].id);
      await direct('tokens.tune', { size: 20 });
      await why(stops[1].why);
      await page.keyboard.down('u'); // the page without what agents changed: the path goes, and your place on it stays
      await page.waitForSelector('.path', { state: 'detached' });
      await page.keyboard.up('u');
      await why(stops[1].why);
      await page.keyboard.press('y'); // Type lies over the page: ] is not the path's now
      await page.locator('.type-line button').first().focus();
      const before = await page.evaluate(() => location.hash);
      await page.keyboard.press(']');
      must((await page.evaluate(() => location.hash)) === before, 'the path was walked under the Type line');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.type-line', { state: 'hidden' });
      await why(stops[1].why);
      await page.evaluate(() => window.alexandria.stepBack());
      await why(stops[1].why);
      await page.keyboard.press(']');
      await why(stops[2].why);
      await is('#reader/' + book('Letters to a Tide').texts[0].id);
      await page.keyboard.press(']'); // there is nothing after it
      await page.keyboard.press('[');
      await why(stops[1].why);
      // Read on into the chapter of another stop: you are there. The Reader says so by the address alone.
      const now = await page.evaluate(() => location.hash);
      await page.evaluate(async to => (await import('/ui/js/router.js')).replace(to), '#reader/' + book('Letters to a Tide').texts[0].id);
      await why(stops[2].why);
      await page.evaluate(async to => (await import('/ui/js/router.js')).replace(to), now);
      await why(stops[1].why);
      await page.click('.pa-bead >> nth=0');
      await why(stops[0].why);
      await signed();
      await stepBack(start);
      must((await page.locator('.path').count()) === 0, 'the path is still there');
      must(
        await page.evaluate(() => Math.abs(document.querySelector('.reader-place').getBoundingClientRect().bottom - innerHeight) < 2),
        'the page has its room back',
      );
    },
  );

  await check('your desk: what you need lies beside the chapter, opens beside it, and is quoted into it', async () => {
    await at('studio/' + draft);
    await page.waitForSelector('.cm-content');
    await page.keyboard.type('Who counts?');
    const written = path.join(srv.archiveDir, 'manuscripts', draft);
    await waitForCondition(() => fs.readdirSync(written).some(f => f.endsWith('.md') && fs.readFileSync(path.join(written, f), 'utf8').includes('Who counts?')), 'the chapter is not kept', 20000);
    const chapter = draft + '/01',
      wide = await page.evaluate(() => document.querySelector('.reader-place').clientWidth);
    await at(start.slice(1));
    await page.waitForSelector('[data-block]');
    const [no] = await direct('desk.set', { chapter: draft, beside: [road.id] });
    must(no.status === 'refused', 'a whole manuscript is not a chapter');
    const [r] = await direct('desk.set', { chapter, beside: [road.id, mine, tide.id, ledger.id] });
    must(r.status === 'applied', r.why);
    await is('#studio/' + chapter);
    await page.waitForFunction(
      () => document.querySelectorAll('.dk-pile .leaf').length === 4 && document.querySelector('.dk-pile .leaf.on .lf-words'),
    );
    const desk = await page.evaluate(() => ({
      open: document.querySelectorAll('.dk-pile .leaf.on').length,
      words: [...document.querySelectorAll('.dk-pile .lf-words')].map(w => w.textContent),
      edge: document.querySelector('.reader-place').getBoundingClientRect().right,
      left: document.querySelector('.dk').getBoundingClientRect().left,
      foot: document.querySelector('.dk').getBoundingClientRect().bottom,
    }));
    must(desk.open === 1 && road.text.startsWith(desk.words[0]) && desk.words[1] === MINE, JSON.stringify(desk));
    must(Math.abs(desk.edge - desk.left) < 1 && desk.edge < wide && desk.foot <= 801, 'the page and the desk are not side by side');
    // The archive is read again while their chapters are on the way, as after every answer: the words still come.
    await page.evaluate(() => window.alexandria.stepBack());
    await is(start);
    await page.route(/\/api\/texts\//, async route => {
      await new Promise(go => setTimeout(go, 400));
      await route.continue();
    });
    await page.evaluate(() => import('/ui/js/archive.js').then(m => m.refresh())); // no chapter is in memory but the one on screen
    await direct('desk.set', { chapter, beside: [road.id, mine, tide.id, ledger.id] });
    await page.evaluate(() => import('/ui/js/archive.js').then(m => m.refresh()));
    const said4 = () => [...document.querySelectorAll('.dk-pile .leaf')].filter(l => l.words.textContent.length > 20).length === 4;
    must(await page.waitForFunction(said4, null, { timeout: 5000 }).catch(() => null), 'leaves without words');
    await page.unroute(/\/api\/texts\//);
    // The open leaf shows every word, though the passage were as long as a page.
    for (const height of [560, 800]) {
      await page.evaluate(() => {
        const { words } = document.querySelector('.dk-pile .leaf.on');
        if (words.textContent.length < 900) words.textContent = `${words.textContent} `.repeat(Math.ceil(900 / words.textContent.length));
      });
      await page.setViewportSize({ width: 1280, height });
      const whole = () => {
        const { words, view } = document.querySelector('.dk-pile .leaf.on');
        return words.offsetHeight > 200 && words.offsetHeight <= view.clientHeight;
      };
      must(await page.waitForFunction(whole, null, { timeout: 4000 }).catch(() => null), `words are missing from a leaf at ${height}`);
    }
    await signed();
    // By keyboard along the leaves: the one you are at opens.
    await page.focus('.dk-pile .leaf a');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(id => document.querySelector('.dk-pile .leaf.on').dataset.id === id, tide.id);
    // Its book opens beside the draft, in place of the pile, and closing it brings the pile back.
    await page.keyboard.press('Enter');
    await page.waitForSelector(`.desk-beside [data-block="${tide.id}"]`);
    must((await hash()).startsWith('#studio/') && !(await page.isVisible('.dk')), 'you were taken from your draft');
    await page.click('.beside-shut');
    await page.waitForSelector('.dk', { state: 'visible' });
    await page.click('.dk-pile .leaf.on >> text=Quote');
    const said = await page.textContent('.dk-pile .leaf.on .lf-words');
    await page.waitForFunction(said => document.querySelector('.cm-content').textContent.includes(said), said);
    must((await page.textContent('.cm-content')).includes('Who counts?'), 'your words were changed');
    await page.waitForFunction(() => document.activeElement.closest('.cm-content'));
    await page.evaluate(to => (location.hash = to), start); // it lies there for this draft alone
    await page.waitForSelector('.dk', { state: 'detached' });
    must((await page.evaluate(() => document.querySelector('.reader-place').clientWidth)) === wide, 'the page has not its room back');
    await page.evaluate(() => window.alexandria.stepBack());
    await is(start);
    await page.evaluate(to => (location.hash = to), '#studio/' + chapter);
    await page.waitForSelector('.cm-content');
    must((await page.locator('.dk').count()) === 0, 'it was stepped back, and still lies there');
  });

  await check(
    'a desk turns to its chapter, and a book that stood open beside the draft gives way to it and comes back',
    async () => {
      const id = (await post('/api/manuscripts', { title: 'Of Tolls', kind: 'essay' })).manuscript.id;
      const rev = (await (await fetch(`${srv.baseUrl}/api/manuscripts/${id}/draft`, { headers: srv.headers })).json()).texts?.['01']?.rev;
      const order = [
        { n: 1, title: 'One' },
        { n: 2, title: 'Two' },
      ];
      await send('PUT', `/api/manuscripts/${id}/draft`, {
        base: rev ? { '01': rev } : {},
        order,
        texts: { '01': 'The first of them.', '02': 'The second.' },
      });
      const one = `#studio/${id}/01`,
        two = `${id}/02`,
        seen = what => page.locator(what).isVisible();
      await at(one.slice(1));
      await page.waitForSelector('.cm-content');
      await page.waitForFunction(id => window.ALEXANDRIA.get(id), two);
      await page.click('.read-foot >> text=Reference');
      await page.click('.beside-kinds button:text-is("Books")');
      await page.click('.beside-choose >> text=Letters to a Tide');
      await page.waitForSelector('.desk-beside [data-block]');
      await page.focus('.cm-content');
      const [r] = await direct('desk.set', { chapter: two, beside: [road.id] });
      must(r.status === 'applied', r.why);
      await is('#studio/' + two);
      await page.waitForSelector('.dk-pile .leaf');
      must((await seen('.dk')) && !(await seen('.desk-beside')), 'the book still stands before the desk');
      must(await page.evaluate(() => !!document.activeElement.closest('.cm-content')), 'the caret was taken from your draft');
      await page.evaluate(() => window.alexandria.stepBack());
      await is(one);
      await page.waitForSelector('.desk-beside [data-block]');
      must((await page.locator('.dk').count()) === 0, 'the desk still lies there');
      // The window was closed in between: the book still comes back, though not over the draft where there is no room for both.
      const again = async () => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#studio/${two}`); await page.waitForSelector('.cm-content'); };
      for (const width of [1280, 900]) {
        await direct('desk.set', { chapter: two, beside: [road.id] });
        await page.waitForSelector('.dk', { state: 'attached' });
        await page.setViewportSize({ width, height: 800 });
        await again();
        await page.waitForSelector('.dk', { state: 'attached' });
        must(!(await seen('.desk-beside')), 'the book stands there with the desk');
        await page.focus('.cm-content');
        await page.evaluate(() => window.alexandria.stepBack());
        await page.waitForSelector('.dk', { state: 'detached' });
        if (width < 1000) must(!(await seen('.desk-beside')), 'the book lies over the draft');
        await page.setViewportSize({ width: 1280, height: 800 });
        if (width < 1000) await again();
        await page.waitForSelector('.desk-beside [data-block]');
        if (width < 1000) continue;
        await page.waitForTimeout(500); // the book is there, and has everything it fetches
        must(await page.evaluate(() => !!document.activeElement.closest('.cm-content')), 'the book that came back took the keyboard from your draft');
      }
      // From elsewhere, too. The other chapter of the draft can be seen there as well as a book.
      await page.evaluate(to => (location.hash = to), start);
      await is(start);
      const [own] = await direct('desk.set', { chapter: two, beside: [road.id, `${id}/01`] });
      must(own.status === 'applied', own.why);
      await is('#studio/' + two);
      await page.waitForFunction(() => { const all = [...document.querySelectorAll('.dk-pile .leaf')]; return all.length === 2 && all.every(l => l.checkVisibility({ opacityProperty: true })); }).catch(() => {}); // they come in softly
      const [other, same] = await page.evaluate(() =>
        [...document.querySelectorAll('.dk-pile .leaf')].map(l => {
          const { top, bottom } = l.getBoundingClientRect();
          return { top, bottom, near: l.classList.contains('near'), seen: l.checkVisibility({ opacityProperty: true }) };
        }),
      );
      must(same.near && same.seen && other.seen && same.top >= other.bottom, JSON.stringify([other, same]));
      must((await seen('.dk')) && !(await seen('.desk-beside')), 'the book still stands before the desk');
      await page.evaluate(() => window.alexandria.stepBack());
      await is(start);
    },
  );
});
