#!/usr/bin/env node
// UI test: what an agent lays out. Passages side by side, a path through the books, a chapter folded to its argument, and shelves of an agent's own; each signed, each stepped back
// from, each refused when it names something you do not have; one kept for later; and one that comes with an answer.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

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
  const quiet = () => page.waitForTimeout(760); // a key pressed at once would be taken for typing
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
    await page.waitForFunction(id => window.ALEXANDRIA.get(id + '/01'), draft).catch(() => null);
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
      // From elsewhere, too. The other chapter of the draft can be seen there as well as a book.
      await page.evaluate(to => (location.hash = to), start);
      await is(start);
      const [own] = await direct('desk.set', { chapter: two, beside: [road.id, `${id}/01`] });
      must(own.status === 'applied', own.why);
      await is('#studio/' + two);
      await page.waitForFunction(() => document.querySelectorAll('.dk-pile .leaf').length === 2);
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
    const words = () => page.evaluate(id => document.querySelector(`.book[data-text="${id}"] .column`).textContent, text.id);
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
      const now = await page.evaluate(() => {
        const el = document.activeElement,
          col = el.closest('.column'),
          c = col?.getBoundingClientRect(),
          r = el.getBoundingClientRect();
        return {
          id: el.dataset.block,
          x: col?.scrollLeft,
          seen: !!c && r.left >= c.left - 2 && r.left < c.right && r.top >= c.top - 2 && r.bottom <= c.bottom + 2,
        };
      });
      must(now.id === lines[i] && now.seen, `line ${i}: ${JSON.stringify(now)}`);
      turned = now.x;
    }
    must(turned > 0, 'the chapter is on one page only');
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
    const mind = path.join(srv.archiveDir, 'memory', 'agents', 'claude');
    fs.mkdirSync(mind, { recursive: true });
    fs.writeFileSync(path.join(mind, 'interpretations.jsonl'), JSON.stringify({ id: 'cl-i-1', agent: 'claude', kind: 'interpretation', date: '2026-01-02', target: said.id, title: 'Tolls', text: 'Counted from the harbour.' }) + '\n');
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
      const make = [
        {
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
          text: 'Aldridge does, and the sea ignores him. They are side by side.',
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
    await page.fill('.dl-line', 'Who else counts?');
    await page.press('.dl-line', 'Enter');
    await is('#gathered');
    must(
      sent[0].allowRearrange === true && sent[0].state.supportedVerbs.includes('passages.gather'),
      'the agent was not told what it may do',
    );
    await signed();
    await stepBack(start);
    await page.locator('.margin.left .gloss button').click();
    await page.locator('.dl-lay button').click();
    await is('#gathered');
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

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
