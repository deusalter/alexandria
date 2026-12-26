#!/usr/bin/env node
// UI test: what an agent lays out. Passages side by side, a path through the books, a chapter folded to its argument, and shelves of an agent's own; each signed, each stepped back
// from, each refused when it names something you do not have; one kept for later; and one that comes with an answer.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, lettersApart, waitForCondition } from './ui-harness.mjs';
import { besideThePage } from './helpers/beside.mjs';

const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const BOOKS = [
  [
    'The Salt Road',
    'Ann Pell',
    ['The road begins at the harbour and ends where the salt was needed.', 'Nobody who walked it twice wrote about it once.'],
  ],
  [
    'A Winter Ledger',
    'Ivo Marsh',
    ['He entered the snow as a debt, and carried it forward.', 'In March the sum was struck out by the thaw.'],
  ],
  ['Letters to a Tide', 'Thomas Aldridge', ['Every coast begins with a mark cut into stone.', 'The sea has not agreed to any of them.']],
];
const MINE = 'They counted us twice, and got two numbers.';
const post = (path, body) => send('POST', path, body);
const send = async (method, path, body) => {
  const res = await fetch(srv.baseUrl + path, {
    method,
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path}: ${await res.text()}`);
  return res.json();
};

try {
  srv = await startRealServer();
  for (const [title, author, body] of BOOKS) {
    const chapters = ['First', 'Second'].map(n => ({
      title: n + ' part of ' + title,
      body: [
        ...body,
        ...Array.from({ length: 40 }, (_, i) => `${n}, line ${i + 1}: set down so that the chapter is longer than a window is high.`),
      ],
    }));
    const res = await fetch(`${srv.baseUrl}/api/import`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': title.replace(/ /g, '-') + '.epub' },
      body: createSampleEpub({ title, author, chapters }),
    });
    if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
  }
  const draft = (await post('/api/manuscripts', { title: 'On Being Counted', kind: 'essay' })).manuscript.id;
  const mine = (await post('/api/memory', { title: 'Tolls', body: MINE })).entry?.id;

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  // From an empty page, so that the address is the only thing it goes by.
  const at = place => page.goto('about:blank').then(() => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`));
  await at('library');
  await page.waitForFunction(() => window.ALEXANDRIA?.works.length === 3);
  const have = await page.evaluate(async () => {
    const A = ALEXANDRIA,
      { api } = await import('/ui/js/archive.js');
    const books = await Promise.all(
      A.works.map(async w => {
        const got = await api('GET', `/api/works/${w.id}/texts?include=blocks`);
        return {
          id: w.id,
          title: w.title,
          texts: (got.texts || got).map(t => ({ id: t.id, blocks: t.blocks.map(b => ({ id: b.id, text: b.text })) })),
        };
      }),
    );
    return { books };
  });
  const book = title => have.books.find(b => b.title === title);
  const para = (title, words, t = 0) => book(title).texts[t].blocks.find(b => b.text.startsWith(words));
  const [road, ledger, tide] = [
    para('The Salt Road', 'Nobody'),
    para('A Winter Ledger', 'He entered'),
    para('Letters to a Tide', 'The sea'),
  ];

  /** An agent asks for something, as an answer or anything outside does. */
  const direct = (verb, params) =>
    page.evaluate(d => window.alexandria.direct([d]), { agent: 'claude', verb, target: {}, params, reason: 'You asked.' });
  const hash = () => page.evaluate(() => location.hash);
  // The Reader writes where you are on the page into its address.
  const is = want => page.waitForFunction(h => location.hash.split('?')[0] === h, want);
  const quiet = () => lettersApart(page); // a key pressed at once would be taken for typing
  const start = '#reader/' + book('A Winter Ledger').texts[0].id;
  const signed = async () => must((await page.textContent('#stamp .st-name')) === 'Claude Code', 'it is not signed');
  /** Step back, by its key: everything is where it was. */
  const stepBack = async (to, more = false) => {
    await quiet();
    await page.keyboard.press('Backspace');
    await page.waitForFunction(more => document.querySelector('#stamp').hidden !== more, more);
    await is(to);
  };

  await runner.check('passages stand side by side, each with its words; Step back puts you where you were', async () => {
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

  await runner.check('words that are not in the book are not shown as its own, and what you wrote is in your hand', async () => {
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

  await runner.check('what is not in your archive is refused, in a sentence, and nothing moves', async () => {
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
  await runner.check(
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

  await runner.check('your desk: what you need lies beside the chapter, opens beside it, and is quoted into it', async () => {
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

  await runner.check(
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
      await page.click('.read-foot >> text=Beside');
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
      await page.waitForFunction(() => { const l = [...document.querySelectorAll('.dk-pile .leaf')]; return l.length === 2 && l.every(x => x.checkVisibility({ opacityProperty: true })); }); // a page is seen once its faces are there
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

  await runner.check('a chapter folded to its argument: the words are all there, and any of them opens', async () => {
    const text = book('The Salt Road').texts[0];
    await at('reader/' + text.id);
    await page.waitForSelector('[data-block]');
    const words = () => page.evaluate(id => document.querySelector(`.book[data-text="${id}"] .column`).textContent.replace(/\u00A0/g, ' ').replace(/\u00AD/g, ''), text.id); // where a line may end is not one of them
    const before = await words();
    const [r] = await direct('page.fold', { text: text.id, keep: [road.id] });
    must(r.status === 'applied', r.why);
    const shut = page.locator('.shut');
    await shut.first().waitFor();
    const n = await shut.count();
    must(n === text.blocks.length - 1 && (await page.locator(`[data-block="${road.id}"].shut`).count()) === 0, `${n} folded`);
    must((await words()) === before, 'the words changed');
    must((await shut.first().boundingBox()).height < 12, 'it is not folded away');
    await shut.first().focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(n => document.querySelectorAll('.shut').length === n - 1, n);
    await shut.nth(3).click();
    await page.waitForFunction(n => document.querySelectorAll('.shut').length === n - 2, n);
    await signed();
    await stepBack('#reader/' + text.id);
    must((await shut.count()) === 0 && (await words()) === before, 'it is not as it was');
    const other = book('A Winter Ledger').texts[0].id; // a broken address still opens its book
    await page.evaluate(to => (location.hash = to), `#reader/${other}?at=%`);
    await page.waitForSelector(`.book[data-text="${other}"] [data-block]`);
  });

  await runner.check('a folded chapter by keyboard: line after line, page after page, and a line you marked is yours', async () => {
    const text = book('Letters to a Tide').texts[0],
      marked = text.blocks[5];
    await post('/api/annotations', {
      textId: text.id,
      block: marked.id,
      start: 0,
      end: 5,
      quote: marked.text.slice(0, 5),
      kind: 'note',
      note: 'Mine',
    });
    await at('reader/' + text.id);
    await page.waitForSelector('mark');
    await page.keyboard.press('y');
    await page
      .getByRole('radio', { name: 'Turn' })
      .or(page.getByRole('button', { name: 'Turn' }))
      .first()
      .click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.reading-host.turning');
    const keep = text.blocks.filter((_, i) => i % 3 === 1).map(b => b.id);
    const [r] = await direct('page.fold', { text: text.id, keep });
    must(r.status === 'applied', r.why);
    await page.locator('.shut').first().waitFor();
    const line = await page.evaluate(id => {
      const mine = document.querySelector(`[data-block="${id}"]`),
        other = [...document.querySelectorAll('.shut')].find(el => !el.querySelector('mark'));
      return {
        shut: mine.classList.contains('shut'),
        mine: getComputedStyle(mine).color,
        other: getComputedStyle(other).color,
        note: [...document.querySelectorAll('.margin.right > *')].some(n => !n.hidden),
      };
    }, marked.id);
    must(line.shut && line.mine !== line.other && !line.note, JSON.stringify(line));
    // Tab goes from line to line, and the page with it.
    const lines = await page.evaluate(() => [...document.querySelectorAll('.shut')].map(el => el.dataset.block));
    await page.locator('.shut').first().focus();
    let turned = 0;
    for (let i = 1; i < lines.length; i++) {
      await page.keyboard.press('Tab');
      const stands = () => page.evaluate(() => {
        const el = document.activeElement,
          col = el.closest('.column'),
          c = col?.getBoundingClientRect(),
          r = el.getBoundingClientRect();
        return {
          id: el.dataset.block,
          x: col?.scrollLeft,
          line: [r.left, r.top, r.right, r.bottom].map(Math.round),
          page: c && [c.left, c.top, c.right, c.bottom].map(Math.round),
          of: col?.scrollWidth,
          seen: !!c && r.left >= c.left - 2 && r.left < c.right && r.top >= c.top - 2 && r.bottom <= c.bottom + 2,
        };
      });
      // The page goes after the keyboard a moment later.
      let now = await stands();
      for (const until = Date.now() + 5000; !now.seen && Date.now() < until; ) now = await stands();
      must(now.id === lines[i] && now.seen, `line ${i}: ${JSON.stringify(now)}`);
      turned = now.x;
    }
    must(turned > 0, 'the chapter is on one page only');
    // Where you go by keyboard is your place: a face that comes late has the page set anew on it, not on the one you began at.
    await page.evaluate(() => { document.activeElement.closest('.column').dataset.at = document.activeElement.closest('.column').scrollLeft; document.fonts.dispatchEvent(new Event('loadingdone')); });
    must(await page.evaluate(() => { const c = document.activeElement.closest('.column'); return Math.abs(c.scrollLeft - c.dataset.at) < 2; }), 'set anew, another page is open');
    // The page is set anew just as the keyboard goes on, and stands where it stood: it is turned all the same.
    await page.locator('.shut').first().focus();
    await page.waitForFunction(() => document.activeElement.closest('.column').scrollLeft === 0);
    await page.evaluate(() => { const el = [...document.querySelectorAll('.shut')].at(-1); el.focus(); el.closest('.column').scrollLeft = 0; });
    await page.waitForFunction(() => document.activeElement.closest('.column').scrollLeft > 0, null, { timeout: 5000 });
    // Drawn again, a page with nothing but such lines stays open.
    // The browser brings the line into sight first, and the page it is on is opened a frame later: then it rests.
    const rests = () => page.evaluate(async () => {
      const c = document.activeElement.closest('.column'), frame = () => new Promise(r => requestAnimationFrame(r));
      for (let was = -1, same = 0; same < 6; same = was === c.scrollLeft ? same + 1 : 0) { was = c.scrollLeft; await frame(); }
      return Math.round(c.scrollLeft);
    });
    const there = await rests();
    await page.evaluate(async () => (await import('/ui/js/router.js')).redraw());
    const now = await rests();
    must(now === there, `drawn again, another page is open: ${now} instead of ${there}`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => !document.querySelector(`[data-block="${id}"]`).classList.contains('shut'), lines.at(-1));
    must(
      await page.evaluate(id => {
        const el = document.querySelector(`[data-block="${id}"]`),
          c = el.closest('.column').getBoundingClientRect(),
          r = el.getBoundingClientRect();
        return r.left >= c.left - 2 && r.left < c.right;
      }, lines.at(-1)),
      'what you opened is on another page',
    );
    must(await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle === 'none' && /inset.*inset/.test(s.boxShadow); }), 'where the keyboard is would be cut at the edge of the page');
    // Another change by an agent leaves open what you opened.
    await direct('tokens.tune', { leading: 1.6 });
    must(
      !(await page.evaluate(id => document.querySelector(`[data-block="${id}"]`).classList.contains('shut'), lines.at(-1))),
      'it is shut again',
    );
    await page.evaluate(() => window.alexandria.revert());
    await page.waitForFunction(() => !document.querySelector('.shut'));
  });

  await runner.check('what stands beside a folded paragraph goes with it, and what you look for or ask about is not shut', async () => {
    const text = book('The Salt Road').texts[1], [first, said, mine, far] = [0, 3, 4, 30].map(i => text.blocks[i]), keep = [text.blocks[10].id];
    besideThePage(srv.archiveDir, 'claude', 'Counted from the harbour.', said.id);
    await post('/api/annotations', { textId: text.id, block: mine.id, start: 0, end: 5, quote: mine.text.slice(0, 5), kind: 'note', note: 'Mine to keep' });
    const reading = page.locator('.book .gloss', { hasText: 'Counted from the harbour.' }), note = page.locator('.book .note', { hasText: 'Mine to keep' });
    const both = async want => { for (const x of [reading, note]) await x.waitFor({ state: want ? 'visible' : 'hidden' }); };
    const shut = id => page.locator(`.shut[data-block="${id}"]`).count(), fold = async () => must((await direct('page.fold', { text: text.id, keep }))[0].status === 'applied', 'not folded');
    await at('reader/' + text.id);
    await both(true);
    await fold();
    await both(false);
    // The empty margin beside a line starts no note on words you cannot see.
    const line = await page.locator(`[data-block="${far.id}"]`).boundingBox(), column = await page.locator(`.book[data-text="${text.id}"] .margin.right`).boundingBox();
    await page.mouse.click(column.x + column.width / 2, line.y + line.height / 2);
    must((await shut(far.id)) === 1 && !(await page.evaluate(() => document.activeElement.closest('.note'))), 'a note was begun beside a folded line');
    // In a narrow window they stand under their paragraph, and go with it too.
    await page.setViewportSize({ width: 700, height: 800 });
    await page.waitForSelector('.book.narrow');
    await both(false);
    for (const x of [said, mine]) await page.locator(`[data-block="${x.id}"]`).click();
    await both(true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForSelector('.book.narrow', { state: 'detached' });
    await both(true);
    // Words you look for in the book open the line they stand in, and no other.
    const open = () => page.evaluate(id => [...document.querySelectorAll(`.book[data-text="${id}"] [data-block]:not(.shut)`)].map(x => x.dataset.block), text.id), before = await open();
    await page.keyboard.press('f');
    await page.keyboard.type(far.text.slice(0, far.text.indexOf(':')));
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => !document.querySelector(`[data-block="${id}"]`).classList.contains('shut'), far.id);
    const now = await open(), other = [...now.filter(id => id !== far.id && !before.includes(id)), ...before.filter(id => !now.includes(id))];
    must(!other.length, 'other lines were opened or shut: ' + other);
    // What you are asking about stays where it is, with the question.
    await page.evaluate(() => window.alexandria.revert());
    await page.waitForFunction(() => !document.querySelector('.shut'));
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await at('reader/' + text.id);
    await both(true);
    await page.keyboard.press('@');
    await page.locator('.dlg').waitFor();
    await fold();
    must((await page.locator('.dlg').isVisible()) && !(await shut(first.id)) && (await shut(said.id)) === 1, 'the question went with its paragraph');
    await page.keyboard.press('Escape');
    // The paragraph an address names is not shut either, and nothing is left behind to go back to.
    await page.evaluate(() => window.alexandria.revert());
    await at('reader/' + text.id + '?at=' + far.id);
    await page.locator(`[data-block="${far.id}"]`).waitFor();
    await fold();
    must(!(await shut(far.id)) && (await shut(said.id)) === 1 && !(await page.locator('.way-back').count()), 'you were sent somewhere');
    await page.evaluate(() => window.alexandria.revert());
    await page.waitForFunction(() => !document.querySelector('.shut'));
    await page.unroute('**/api/agents');
  });

  await runner.check('a passage you came for in a folded chapter is open when you come back to it, also after a restart; a line you only stood at is not', async () => {
    const { id: work, texts: [begun, text] } = book('A Winter Ledger'), ids = text.blocks.map(b => b.id), sought = ids[25], keep = ids.filter((_, i) => i % 2 === 0), want = ids.filter((id, i) => i % 2 === 0 || id === sought).join();
    const start = async (to = '') => { const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?nohint${to}`); return p; };
    const open = p => p.evaluate(id => [...document.querySelectorAll(`.book[data-text="${id}"] [data-block]:not(.shut)`)].map(x => x.dataset.block).join(), text.id);
    const until = (p, how, fn, arg) => p.waitForFunction(fn, arg, { timeout: 12000 }).catch(async () => { throw new Error(`in vain, ${how}: ` + (await p.evaluate(() => JSON.stringify([location.hash, AX.state.page?.flow?.place?.(), AX.store.get('visiting', null), document.querySelectorAll('.shut').length, document.querySelector('.way-back')?.textContent])))); });
    const there = async (p, how) => { await until(p, how, id => AX.state.page?.flow?.active?.id === id && document.querySelector('.shut') && document.querySelector('.way-back'), text.id); const now = await open(p); must(now === want, `${how}: ${now}`); };
    let p = await start('#reader/' + begun.id);
    await until(p, 'the place', ([work, id]) => document.querySelector('.book .blk') && window.AX?.store.get('place.' + work, null)?.textId === id, [work, begun.id]); // drawn: a key pressed before is pressed at nothing
    await p.keyboard.press('y');
    await p.getByRole('radio', { name: 'Scroll' }).or(p.getByRole('button', { name: 'Scroll' })).first().click();
    await p.keyboard.press('Escape');
    await until(p, 'pages that scroll', () => !document.querySelector('.reading-host.turning'));
    await p.evaluate(to => (location.hash = to), `#reader/${text.id}?at=${sought}`);
    await p.locator('.way-back').waitFor();
    const [r] = await p.evaluate(d => window.alexandria.direct([d]), { agent: 'claude', verb: 'page.fold', target: {}, params: { text: text.id, keep }, reason: 'You asked.' });
    must(r.status === 'applied', r.why);
    await there(p, 'come for it');
    // A little further, to where a line is what stands at the top of the page.
    await p.mouse.move(640, 400);
    const stood = () => p.evaluate(() => !!AX.state.page.flow.active.blocks.get(AX.state.page.flow.place().block)?.el.matches('.shut'));
    for (let i = 0; i < 40 && (!i || !(await stood())); i++) { await p.mouse.wheel(0, 9); await p.waitForTimeout(40); }
    await until(p, 'the address', id => location.hash === '#reader/' + id, text.id); // the address is written when you rest, and names the passage no more
    must((await stood()) && (await p.evaluate(() => AX.store.get('visiting', null)?.textId)) === text.id, 'no line stands at the top');
    await p.close();
    p = await start();
    await there(p, 'after a restart');
    await p.close();
    p = await start('#reader/' + text.id);
    await there(p, 'by the address of its chapter');
    // Sentence by sentence you go through the words you can see.
    let last = '';
    for (let i = 0; i < 5; i++) {
      await p.keyboard.press('j');
      await until(p, 'the next sentence', last => String(getSelection()) && String(getSelection()) !== last, last);
      last = await p.evaluate(() => String(getSelection()));
      must((await open(p)) === want, 'a line was opened to choose its words: ' + last);
    }
    await p.evaluate(() => window.alexandria.revert());
    await p.close();
  });

  await runner.check('in a folded chapter a question and a note go to words you can see, or open the line they are about', async () => {
    const text = book('The Salt Road').texts[1], ids = text.blocks.map(b => b.id), kept = ids[10];
    const fold = async (...keep) => must((await direct('page.fold', { text: text.id, keep }))[0].status === 'applied', 'not folded');
    const until = (what, fn) => page.waitForFunction(fn, null, { timeout: 8000 }).catch(() => { throw new Error('in vain: ' + what); });
    const unfold = async () => { await page.evaluate(() => window.alexandria.revert()); await until('it opens again', () => !document.querySelector('.shut')); };
    const open = () => page.evaluate(id => [...document.querySelectorAll(`.book[data-text="${id}"] [data-block]:not(.shut)`)].map(x => x.dataset.block), text.id);
    /** Asks with nothing chosen. The paragraph asked about has its words on the open page, and the question stands in sight. */
    const ask = async () => {
      await page.locator('.shut').first().waitFor();
      await page.keyboard.press('@');
      await page.locator('.dlg').waitFor();
      const now = () => page.evaluate(() => {
        const q = document.querySelector('.book .asked')?.closest('[data-block]'), d = document.querySelector('.dlg').getBoundingClientRect(), c = q?.closest('.column').getBoundingClientRect();
        const seen = !!q && !q.matches('.shut') && [...q.getClientRects()].some(r => r.bottom > 0 && r.top < innerHeight && r.left >= c.left - 2 && r.left < c.right);
        return { block: q?.dataset.block, seen, asking: d.height > 0 && d.top >= 0 && d.top < innerHeight - 40 };
      });
      await page.waitForFunction(() => { const q = document.querySelector('.book .asked')?.closest('[data-block]'), d = document.querySelector('.dlg').getBoundingClientRect(); return q && !q.matches('.shut') && d.top >= 0 && d.top < innerHeight - 40; }, null, { timeout: 4000 }).catch(() => null);
      const got = await now();
      must(got.seen && got.asking, 'asked out of sight: ' + JSON.stringify(got));
      await page.keyboard.press('Escape');
      await page.locator('.dlg').waitFor({ state: 'detached' });
      return got.block;
    };
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await at('reader/' + text.id);
    await page.waitForSelector('[data-block]');
    await fold(kept);
    must((await ask()) === kept, 'it asks about a line');
    await quiet();
    await page.keyboard.press('n');
    await until('a note begins', () => document.activeElement.closest('.note'));
    must(await page.evaluate(id => !!document.querySelector(`[data-block="${id}"] mark[data-a~="${document.activeElement.closest('.note').dataset.a}"]`), kept), 'the note is on a line');
    await page.keyboard.press('Escape');
    must((await open()).join() === kept, 'a line was opened');
    await unfold();
    // With nothing but lines in sight, the one it is about opens.
    await page.setViewportSize({ width: 1280, height: 420 });
    await at('reader/' + text.id);
    await page.waitForSelector('[data-block]');
    await fold(ids.at(-1));
    const about = await ask();
    must(about !== ids.at(-1) && (await open()).join() === [about, ids.at(-1)].join(), 'other lines are open: ' + (await open()));
    await unfold();
    await page.setViewportSize({ width: 1280, height: 800 });
    // With turned pages it is about the page that is open.
    await at('reader/' + text.id);
    await page.waitForSelector('[data-block]');
    await page.keyboard.press('y');
    await page.getByRole('radio', { name: 'Turn' }).or(page.getByRole('button', { name: 'Turn' })).first().click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.reading-host.turning');
    await fold(...ids.filter((_, i) => i % 4));
    await page.locator('.shut').first().waitFor();
    await page.evaluate(() => AX.state.page.flow.turn(1));
    await until('the page turns', () => AX.state.page.flow.place().sheet === 2);
    must((await ask()) !== ids[1], 'it asks about the first page');
    await unfold();
    // The note you are writing stays, and so does the whole passage an address names.
    await at('reader/' + text.id);
    const note = page.locator('.book .note', { hasText: 'Mine to keep' });
    await note.locator('.nt').click();
    await fold(kept);
    must((await note.isVisible()) && (await note.evaluate(el => el.contains(document.activeElement))) && (await open()).join() === [ids[4], kept].join(), 'the note you write went: ' + (await open()));
    await page.keyboard.press('Escape');
    await unfold();
    await at(`reader/${text.id}?at=${ids[20]}&to=${ids[23]}`);
    await page.locator(`[data-block="${ids[20]}"]`).waitFor();
    await fold(kept);
    must((await open()).join() === [kept, ...ids.slice(20, 24)].join(), 'the passage was shut: ' + (await open()));
    await unfold();
    await page.unroute('**/api/agents');
  });

  await runner.check('shelves of its own in the Library, until you choose another order', async () => {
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
    await page.getByRole('button', { name: /^Order/ }).click();
    await page.getByRole('menuitemradio', { name: 'by author' }).click();
    await page.waitForFunction(
      () => document.querySelector('#stamp').hidden && /by author/.test(document.querySelector('.lib-lead h1').textContent),
    );
  });

  await runner.check('kept, it can be had again from Search, also another day', async () => {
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

  await runner.check('it can come with an answer, which says what it did and does it again when you ask', async () => {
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

  await runner.check('a long message is as wide as its words, and leaves the foot of a place free', async () => {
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

  await runner.check('a Step back is saved when you press it, not when the page has turned', async () => {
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

  await runner.check('two Step backs pressed before the page has turned still end where you began', async () => {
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

  await runner.check('a question stands beside words on the open page, and its paragraph stays open until the answer is there', async () => {
    await page.evaluate(() => window.alexandria.revert());
    const long = n => Array.from({ length: 14 }, (_, i) => `Sentence ${i + 1} of paragraph ${n} says how far the water had come up the sand that morning.`).join(' ');
    const chapter = { title: 'Low Water', body: [...[1, 2, 3, 4, 5, 6, 7].map(long), 'Not yet.', ...[8, 9, 10, 11].map(long)] };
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
    const leave = async () => { await page.click('.dlg > .dl-close'); await page.locator('.dlg').waitFor({ state: 'detached' }); };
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
      return { words: !!words && words.left >= c.left - 2 && words.left < c.right, card: !card.hidden && card.checkVisibility() && Math.abs(card.getBoundingClientRect().top - words?.top) < 60 };
    }, what);
    await until('the question beside its words', () => !document.querySelector('.dlg').hidden && document.querySelector('.dlg').style.top);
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
      await until('the question beside ' + what, () => !document.querySelector('.dlg').hidden && document.querySelector('.dlg').style.top);
      let at = await here('.dlg');
      must(at.words && at.card, `${what}: asked on another page: ${JSON.stringify(at)}`);
      await send('And here?');
      await leave();
      const had = await said();
      answer();
      await until('the answer beside ' + what, n => [...document.querySelectorAll('.margin.left .gloss')].filter(g => g.textContent.includes('third post')).length > n, had);
      await waitForCondition(async () => { at = await here('.margin.left .gloss'); return at.words && at.card; }, '').catch(() => {});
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

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
