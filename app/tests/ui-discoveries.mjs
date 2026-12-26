#!/usr/bin/env node
// UI test: Discoveries. Two passages and the thought between them: keep, contest, dismiss, undo; all of a kind;
// an agent's order; looking between two books; and an archive where nothing can be looked for yet.
// The endpoints are answered here, from two real imported books.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

try {
  srv = await startRealServer();
  const second = {
    title: 'Letters from the Salt Marsh',
    author: 'Thomas Aldridge',
    year: '1908',
    chapters: [
      {
        title: 'Letter I. Winter Tides',
        body: [
          'Every coast begins with a benchmark cut into stone above the highest tide.',
          'The surveyors measured twice before trusting a single sounding.',
        ],
      },
      {
        title: 'Letter II. Bearings',
        body: ['A conscientious hydrographer leaves doubt visible on white paper rather than inventing a shoal.'],
      },
    ],
  };
  for (const [file, book] of [
    ['one.epub', undefined],
    ['two.epub', second],
  ]) {
    const res = await fetch(`${srv.baseUrl}/api/import`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': file },
      body: createSampleEpub(book),
    });
    if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
  }
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] })); // on any computer
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`).then(() => page.reload());

  await runner.check('an archive without discoveries says so, and offers nothing it cannot do', async () => {
    const missing = route => route.fulfill({ status: 404, json: { error: 'Not found.' } });
    await page.route(/\/api\/discoveries/, missing);
    try {
      await at('discovery');
      must((await page.textContent('.finds h1')) === 'No discoveries yet', 'wrong words');
      must((await page.locator('.finds button, .finds a').count()) === 0, 'something is offered');
    } finally {
      await page.unroute(/\/api\/discoveries/, missing);
    }
  });

  // Words that really are in the two books.
  const words = await page.evaluate(async () => {
    const said = await Promise.all(
      ALEXANDRIA.works.map(async w => {
        const t = await ALEXANDRIA.loadText(w.anchorTexts[0]),
          b = t.blocks.find(b => b.kind !== 'head' && b.text && b.text.length > 40);
        const quote = b.text.split(/(?<=\.)\s/)[0];
        return { ref: b.id, start: b.text.indexOf(quote), end: b.text.indexOf(quote) + quote.length, quote };
      }),
    );
    return said;
  });
  must(words.length === 2, 'two books are needed');
  const make = (n, more) => ({
    id: 'd-' + n,
    date: '2026-12-0' + n,
    agent: 'claude',
    title: 'Thought ' + n,
    kind: 'resonance',
    thesis: `What joins them, ${n}.`,
    explanation: 'Because.',
    strength: n / 10,
    status: 'new',
    wrongIf: 'If neither was written near the sea.',
    nodes: words,
    motifs: [],
    ...more,
  });
  let items = [make(1), make(2), make(3, { agent: 'codex' })];
  const told = [];
  let slow = null; // what an answer to a verdict waits for
  let late = null; // what a list that was read already waits for
  let lists = 0;
  let looksEnd = null; // what a look says instead of finding something
  await page.route(/\/api\/discoveries/, async route => {
    const req = route.request(),
      url = new URL(req.url()),
      json = body => route.fulfill({ json: body });
    const verdict = url.pathname.match(/discoveries\/([^/]+)\/verdict/);
    if (verdict) {
      const body = req.postDataJSON(),
        d = items.find(d => d.id === verdict[1]);
      told.push([d.id, body.verdict, body.reason || '']);
      if (slow) await slow;
      Object.assign(d, { status: body.verdict, response: body.reason ? { text: body.reason } : null });
      return json({ discovery: d });
    }
    if (url.pathname.endsWith('/settings')) return json({ mode: 'ask', perDay: 3, agent: 'claude' });
    if (url.pathname.endsWith('/look')) {
      const say = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      if (looksEnd) return route.fulfill({ contentType: 'text/event-stream', body: say('looking', { left: words[0], right: null }) + say('none', { reason: looksEnd }) });
      const found = make(4);
      items.push(found);
      return route.fulfill({
        contentType: 'text/event-stream',
        body: say('looking', { left: words[0], right: words[1] }) + say('found', { discovery: found }),
      });
    }
    const read = JSON.parse(JSON.stringify(items));
    lists += 1;
    if (late) await late;
    return json({ items: read, nextCursor: null, total: read.length });
  });
  const title = () => page.textContent('.th-title');
  const pause = () => page.waitForTimeout(760); // letters closer together than this are somebody typing

  await runner.check('two pages of two books, with the thought between them', async () => {
    await at('discovery');
    await page.waitForSelector('.join');
    for (const [k, side] of ['.leaf.l', '.leaf.r'].entries()) {
      must((await page.textContent(`${side} .lf-words`)).trim() === words[k].quote, `${side} does not carry the words of the book`);
      must((await page.getAttribute(`${side} a.lf-head`, 'href')).startsWith('#'), `${side} does not lead to its book`);
    }
    // Named by its chapter alone, a passage is still one you come to look at: the address says which, so your own place in the book stays.
    const led = await page.evaluate(async ({ ref, quote }) => {
      const { leaf } = await import('/ui/js/mind/join.js'), id = ref.split(':')[0], to = q => leaf({ ref: id, quote: q }, 'l').querySelector('.lf-head').getAttribute('href');
      return [to(quote), to('words that are not there'), `#reader/${id}?at=${ref}`, `#reader/${id}?at=`];
    }, words[0]);
    must(led[0] === led[2] && led[1].startsWith(led[3]), `a chapter with words in it leads to them: ${led}`);
    must((await page.textContent('.th-say')).includes('What joins them, 1.'), 'the thought is missing');
    const level = await page.evaluate(() =>
      [...document.querySelectorAll('.lf-words')].map(w => w.getBoundingClientRect()).map(r => (r.top + r.bottom) / 2),
    );
    must(Math.abs(level[0] - level[1]) < 40, `the two passages should stand level: ${level}`);
    // A page that goes on from above begins with a whole line, so two of them begin at the same height, whatever the size.
    await page.evaluate(() =>
      document.querySelectorAll('.lf-text').forEach((text, k) => {
        for (const n of [6, 7, 8]) {
          const p = document.createElement('p');
          p.className = 'lf-p';
          p.textContent = 'It goes on from the page before, and ends on this one. '.repeat(n + 5 * k);
          text.prepend(p);
        }
      }),
    );
    for (const height of [811, 823, 1080, 800]) {
      await page.setViewportSize({ width: 1280, height });
      await page.waitForFunction(
        () => {
          const starts = [...document.querySelectorAll('.lf-view')].map(v => {
            const text = v.firstElementChild,
              edge = v.getBoundingClientRect().top;
            const all = document.createRange();
            all.selectNodeContents(text);
            const tops = [...all.getClientRects()].filter(l => l.width && l.height < 60).map(l => l.top - edge);
            return tops[0] < -40 && v.style.clipPath.startsWith('inset(0px') && Math.min(...tops.filter(t => t > -1.5));
          });
          return starts.every(s => s !== false && s < 8) && Math.abs(starts[0] - starts[1]) <= 1.5;
        },
        null,
        { timeout: 5000 },
      );
    }
    must((await page.locator('.threads path').count()) >= 2, 'no thread joins them');
    // A name too long for one line still ends where the page's words end, on every line it takes.
    const short = await page.evaluate(() => {
      const r = document.querySelector('.leaf.r'),
        name = r.querySelector('.lf-book'),
        was = name.textContent;
      name.textContent = 'On the Origin of Species by Means of Natural Selection, or the Preservation of Favoured Races';
      const all = document.createRange();
      all.selectNodeContents(name);
      const lines = [...all.getClientRects()],
        edge = r.querySelector('.lf-view').getBoundingClientRect().right;
      name.textContent = was;
      return { lines: lines.length, gaps: lines.map(l => Math.round(edge - l.right)) };
    });
    must(short.lines > 1 && short.gaps.every(g => Math.abs(g) <= 3), `a long name stands off the edge: ${JSON.stringify(short)}`);
    await page.setViewportSize({ width: 620, height: 900 }); // a narrow window: one under the other, and no word cut off
    await page.waitForFunction(() => {
      const [above, say, below] = ['.leaf.l', '.th-say', '.leaf.r'].map(s => document.querySelector(s).getBoundingClientRect());
      const whole = [...document.querySelectorAll('.lf-view')].every(v => v.scrollWidth <= v.clientWidth + 1);
      return above.bottom <= say.top && say.bottom <= below.top && whole && document.querySelectorAll('.threads path').length === 2;
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForFunction(
      () =>
        document.querySelector('.leaf.l').getBoundingClientRect().right <= document.querySelector('.th-say').getBoundingClientRect().left,
    );
  });

  await runner.check('a long passage can be read to its last word: in smaller letters, and scrolling where it is a page and more', async () => {
    const before = await page.evaluate(() => [...document.querySelectorAll('.leaf')].map(l => l.words.textContent));
    const say = many =>
      page.evaluate(many => {
        document.querySelectorAll('.leaf').forEach((l, k) => (l.words.textContent = 'A conscientious hydrographer leaves doubt. '.repeat(many[k])));
      }, many);
    await say([16, 60]);
    await page.setViewportSize({ width: 1280, height: 790 });
    await page.waitForFunction(() => {
      const [some, more] = [...document.querySelectorAll('.lf-view')];
      return !some.matches('.long') && some.querySelector('.lf-words').offsetHeight <= some.clientHeight && more.matches('.long[tabindex="0"]');
    });
    const seen = how =>
      page.evaluate(how => {
        const v = document.querySelector('.lf-view.long'),
          edge = v.getBoundingClientRect(),
          words = v.querySelector('.lf-words').getBoundingClientRect();
        return how === 'first' ? words.top >= edge.top && words.top < edge.top + 60 : words.bottom <= edge.bottom;
      }, how);
    must(await seen('first'), 'it does not begin with its first word');
    await page.focus('.lf-view.long');
    for (let i = 0; i < 40 && !(await seen('last')); i++) await page.keyboard.press('PageDown').then(() => page.waitForTimeout(150));
    must(await seen('last'), 'its last words cannot be reached by keyboard');
    await page.evaluate(was => document.querySelectorAll('.leaf').forEach((l, k) => (l.words.textContent = was[k])), before);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForFunction(() => !document.querySelector('.lf-view:is(.long, [tabindex])'));
  });
  await runner.check('keep, undo, contest with a reason, dismiss', async () => {
    await page.keyboard.press('Shift+K');
    await page.waitForSelector('.th-verdict');
    await page.click('text=Undo');
    await page.waitForSelector('.th-verdict', { state: 'detached' });
    await pause();
    await page.keyboard.press('c');
    await page.keyboard.type('Neither of them');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('says that.');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.th-reply');
    must((await page.innerText('.th-reply')) === 'Neither of them\nsays that.', 'your words were changed');
    await page.click('.th-acts >> text=Next');
    must((await title()) === 'Thought 2', 'the next one did not come');
    await page.click('.th-acts >> text=Dismiss');
    await page.waitForSelector('.th-verdict');
    const want = [
      ['d-1', 'kept', ''],
      ['d-1', 'new', ''],
      ['d-1', 'contested', 'Neither of them\nsays that.'],
      ['d-2', 'dismissed', ''],
    ];
    must(JSON.stringify(told) === JSON.stringify(want), `sent: ${JSON.stringify(told)}`);
  });

  await runner.check('what you contest stays contested, though a list from before it comes in late', async () => {
    items = [make(1), make(2)];
    await at('discovery/d-1');
    await page.waitForSelector('.th-title');
    let letGo;
    late = new Promise(r => { letGo = r; });
    const before = lists;
    await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('archive:changed', { changes: [] }));
    while (lists === before) await page.waitForTimeout(20);
    await pause();
    await page.keyboard.press('c');
    await page.keyboard.type('Not so.');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.th-reply');
    while (items[0].status !== 'contested') await page.waitForTimeout(20);
    await page.evaluate(() => { window.__lost = false; new MutationObserver(() => { window.__lost ||= !document.querySelector('.th-reply'); }).observe(document.body, { childList: true, subtree: true }); });
    late = null;
    letGo();
    const lost = () => page.evaluate(() => window.__lost);
    for (let i = 0; i < 100 && lists < before + 2 && !(await lost()); i++) await page.waitForTimeout(20); // the list is read again, or the old one is shown
    await page.waitForTimeout(100);
    must(!(await lost()) && (await page.innerText('.th-reply')) === 'Not so.', 'it went back to new');
  });

  await runner.check('a long exchange scrolls in its place: the thought and the buttons stay in sight', async () => {
    const long = 'It is measured twice, and then a third time in the margin. '.repeat(30).trim() + ' The end.';
    items = [
      make(1, { status: 'contested', response: { text: 'Not so. '.repeat(20).trim() }, answers: [{ agent: 'claude', text: long }] }),
    ];
    await at('discovery/d-1');
    await page.waitForSelector('.th-talk[data-below]');
    const seen = () =>
      page.evaluate(() => {
        const r = s => document.querySelector(s).getBoundingClientRect(),
          talk = r('.th-talk'),
          answer = r('.th-answer');
        const foot = [...document.querySelectorAll('.thought > .th-acts')].at(-1).getBoundingClientRect();
        return {
          first: answer.top >= talk.top && answer.top < talk.top + 40,
          last: answer.bottom <= talk.bottom + 1,
          fits: r('.th-say').top >= 0 && talk.height > 90 && foot.top >= talk.bottom && foot.bottom <= r('.join').bottom,
        };
      });
    const before = await seen();
    must(before.fits && before.first && !before.last, 'it does not open at the answer: ' + JSON.stringify(before));
    await page.focus('.th-talk');
    await page.keyboard.press('End');
    await page.waitForSelector('.th-talk[data-above]:not([data-below])');
    const after = await seen();
    must(after.fits && after.last, 'the end cannot be read: ' + JSON.stringify(after));
  });

  await runner.check('all of a kind, found and opened by keyboard', async () => {
    items = Array.from({ length: 9 }, (_, i) => make(i + 1, { status: 'kept', agent: i % 2 ? 'codex' : 'claude' }));
    await at('discovery/kept');
    await page.waitForSelector('.ix-row');
    must((await page.locator('.ix-row').count()) === 9, 'not all of them are listed');
    const lines = await page.$$eval('.ix-words', all => all.map(e => [e.scrollWidth > e.clientWidth + 2, getComputedStyle(e).maskImage !== 'none', getComputedStyle(e).textOverflow].join()));
    must(lines.every(x => x === 'true,true,clip' || x === 'false,false,clip') && lines.includes('true,true,clip'), 'a line with no room does not fade: ' + lines);
    await page.waitForTimeout(760);
    await page.keyboard.press('/');
    await page.waitForFunction(() => document.activeElement?.className === 'ix-find');
    await page.fill('.ix-find', 'thought 7');
    await page.waitForFunction(() => document.querySelectorAll('.ix-row').length === 1);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.join');
    must((await title()) === 'Thought 7', 'another one opened');
  });

  await runner.check('an agent can put them in another order', async () => {
    await page.evaluate(async () => {
      window.alexandria.direct([
        {
          agent: 'claude-code',
          verb: 'list.arrange',
          target: { surface: 'discovery' },
          params: { group: 'kept', order: 'strength' },
          reason: 'Strongest first.',
        },
      ]);
      location.hash = '#discovery/kept';
    });
    await page.waitForSelector('.ix-row');
    must((await page.textContent('.ix-row .ix-title')) === 'Thought 9', 'the strongest is not first');
  });

  await runner.check('looking between two books hands you what was found', async () => {
    await page.evaluate(() => (ALEXANDRIA.works = [...ALEXANDRIA.works, { ...ALEXANDRIA.works[1], id: 'w-third', title: 'A third book', short: 'Third' }])); // between two there is nothing to choose
    await page.goto(page.url().replace(/#.*/, '#discovery/look'));
    await page.waitForSelector('.pick');
    const books = await page.locator('.pick').nth(1).locator('.sp').allInnerTexts(); // on the left what you wrote lies above them
    await page.locator('.pick').nth(0).locator('.sp').nth(0).click();
    await page.locator('.pick').nth(1).locator('.sp').nth(0).click();
    await page.click('text=Look between them');
    must(/two different books/.test(await page.textContent('body')), 'one book was looked at against itself');
    await page.locator('.pick').nth(1).locator('.sp').nth(1).click();
    await page.waitForFunction(() => document.querySelectorAll('.choosing .threads path').length === 2);
    const chosen = () => page.locator('.pick').nth(1).locator('.on').innerText();
    for (let i = 0; i < 4 && (await chosen()) !== books[0]; i++) { // letters that come more than 900 ms after each other begin anew, and a slow computer is as slow as that
      if (i) await page.waitForTimeout(1000);
      await page.keyboard.type(books[0].slice(0, 3)); // the first letters of a name go to it, and the arrows go on from there
    }
    must((await chosen()) === books[0], 'the letters did not go to the book');
    await page.keyboard.press('ArrowDown');
    must((await page.locator('.pick').nth(1).locator('.on').innerText()) === books[1], 'the arrow did not go on from it');
    await page.click('text=Look between them');
    await page.waitForSelector('.join .th-title');
    await page.waitForFunction(() => document.querySelector('.th-title')?.textContent === 'Thought 4');
  });

  await runner.check('a look that finds nothing says so, and lets you leave', async () => {
    looksEnd = 'Nothing worth your time.';
    await page.goto(page.url().replace(/#.*/, '#discovery/look'));
    await page.click('text=Look between them');
    await page.waitForSelector('.th-working.ended');
    must((await page.textContent('.th-working')) === looksEnd, 'it does not say why');
    must((await page.textContent('.looking .leaf.l .lf-words')).trim() === words[0].quote, 'the page it began with does not lie open');
    must((await page.textContent('.looking .leaf.r')) === '', 'there is something on the other page');
    await page.click('.fd-kinds >> text=Kept');
    await page.waitForSelector('.ix-row');
    await pause();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.join .th-title');
    await page.click('text=Look now');
    await page.waitForSelector('.pick');
  });

  await runner.check('the kind an agent brings forward comes, and goes again with one step back', async () => {
    items = [make(1), make(2, { status: 'kept' })];
    await at('discovery');
    await page.waitForFunction(() => document.querySelector('.th-title')?.textContent === 'Thought 1');
    await page.evaluate(() =>
      window.alexandria.direct([
        { agent: 'codex', verb: 'list.arrange', target: { surface: 'discovery' }, params: { group: 'kept' }, reason: 'What you kept.' },
      ]),
    );
    await page.waitForFunction(() => document.querySelector('.th-title')?.textContent === 'Thought 2');
    await page.evaluate(() => window.alexandria.stepBack());
    await page.waitForFunction(() => document.querySelector('.th-title')?.textContent === 'Thought 1');
    await page.evaluate(() =>
      window.alexandria.direct([
        { agent: 'codex', verb: 'list.arrange', target: { surface: 'discovery' }, params: { group: 'kept' }, reason: 'What you kept.' },
      ]),
    );
    await page.waitForFunction(() => document.querySelector('.th-title')?.textContent === 'Thought 2');
    await page.click('.fd-kinds >> text=New'); // your own choice comes before an agent's
    await page.waitForFunction(() => document.querySelector('.th-title')?.textContent === 'Thought 1');
  });

  await runner.check('with nothing new, everything at the foot of the page can be pressed', async () => {
    items = [make(1, { status: 'kept' })];
    await at('library');
    await page.click('#places a[href="#discovery"]');
    await page.waitForSelector('text=Nothing new');
    const foot = await page.locator('.fd-foot').boundingBox();
    must(foot.y + foot.height <= 800 && foot.height < 80, `the foot is at ${foot.y}, ${foot.height} high`);
    must(/\bNew discoveries\s*When you ask/.test(await page.locator('.fd-look').innerText()), 'the choice does not say what it is about');
    await page.click('.fd-look >> text=When you ask');
    await page.waitForSelector('.mind-menu');
    await page.keyboard.press('Escape');
    await page.click('.fd-kinds >> text=Kept');
    await page.waitForSelector('.ix-row');
  });

  await runner.check('in a narrow window everything at the foot is still in it', async () => {
    const was = items;
    items = [make(1), make(2), make(3, { status: 'kept' }), make(4, { status: 'contested' }), make(5, { status: 'dismissed' })];
    await at('discovery');
    await page.waitForSelector('.fd-step');
    for (const width of [1040, 960, 683, 600]) {
      await page.setViewportSize({ width, height: 800 }); // beside another window, half of two common screens, and the narrowest window
      const all = await page.locator('.fd-foot :is(a, button)').evaluateAll(all => all.map(e => e.getBoundingClientRect().toJSON()));
      must(all.length > 7 && all.every(r => r.left >= 0 && r.right <= width && r.bottom <= 800), `the foot does not fit in ${width}: ${JSON.stringify(all)}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    items = was;
    await at('discovery');
    await page.waitForSelector('.fd-foot');
  });

  await runner.check('a book chosen for a look and then thrown away leaves its side open', async () => {
    await page.evaluate(() => {
      window.gone = ALEXANDRIA.works;
      const more = n => ({ ...gone[1], id: 'w-' + n, title: `A ${n} book`, short: n });
      ALEXANDRIA.works = [...gone, more('third'), more('fourth')];
    });
    await page.click('text=Look now');
    await page.locator('.pick').nth(0).locator('.sp').nth(0).click();
    await page.evaluate(() => {
      ALEXANDRIA.works = ALEXANDRIA.works.slice(1);
      location.hash = '#library';
    });
    await page.waitForSelector('.finds', { state: 'detached' });
    await page.evaluate(() => (location.hash = '#discovery/look'));
    await page.waitForSelector('.pick');
    const open = await page.locator('.pick').nth(0).locator('.on').textContent();
    must(['All you wrote', 'Any book'].includes(open), `the side is not open: ${open}`);
    await page.evaluate(() => (ALEXANDRIA.works = window.gone));
    items = [make(1), make(2, { status: 'kept' })];
    await at('discovery');
    await page.waitForSelector('.join');
  });

  await runner.check('a page that cannot be read is asked for once, and the words still stand', async () => {
    let asked = 0;
    await page.route(/\/api\/texts\//, route => {
      asked++;
      return route.fulfill({ status: 500, json: { error: 'no' } });
    });
    await page.evaluate(() => (location.hash = '#library'));
    await page.waitForSelector('.join', { state: 'detached' });
    const drawn = await page.evaluate(async id => {
      ALEXANDRIA.get(id).blocks = [];
      let n = 0;
      new MutationObserver(() => n++).observe(document.getElementById('main'), { childList: true });
      location.hash = '#discovery/d-1';
      await new Promise(done => setTimeout(done, 700));
      return n;
    }, words[0].ref.split(':')[0]);
    must((await page.textContent('.leaf.l .lf-words')).trim() === words[0].quote, 'the words are gone');
    must(drawn < 8 && asked <= 2, `drawn ${drawn} times, asked ${asked} times`);
    await page.unroute(/\/api\/texts\//);
  });

  await runner.check('an open menu goes when you leave by keyboard', async () => {
    await page.click('.fd-look >> text=When you ask');
    await page.waitForSelector('.mind-menu');
    await pause();
    await page.keyboard.press('1');
    await page.waitForSelector('.finds', { state: 'detached' });
    must((await page.locator('.mind-menu').count()) === 0, 'it is still there');
  });

  await runner.check('an answer that comes late leaves what you typed into Find, the caret, the row and the place as they are', async () => {
    items = [make(1), ...Array.from({ length: 60 }, (_, i) => make(i + 2, { status: 'kept', date: '2026-12-01' }))];
    const late = async doing => {
      let answered;
      slow = new Promise(r => (answered = r));
      items[0].status = 'new';
      await at('discovery/d-1');
      await page.waitForSelector('.join .th-title');
      await pause();
      const said = page.waitForResponse(/d-1\/verdict/);
      await page.click('.th-acts >> text=Keep');
      await page.evaluate(() => (location.hash = '#discovery/kept'));
      await page.waitForSelector('.ix-row');
      await doing();
      await page.evaluate(() => document.querySelector('.ix-find').setAttribute('data-old', ''));
      answered();
      slow = null;
      await said;
      await page.waitForSelector('.ix-find:not([data-old])');
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    };
    const find = () => page.evaluate(() => { const f = document.querySelector('.ix-find'); return [f.value, f.selectionStart, f.selectionEnd, document.activeElement === f, document.querySelectorAll('.ix-row').length]; });
    await late(async () => {
      await page.fill('.ix-find', 'thought 33');
      await page.evaluate(() => document.querySelector('.ix-find').setSelectionRange(3, 5));
    });
    must(JSON.stringify(await find()) === JSON.stringify(['thought 33', 3, 5, true, 1]), `Find: ${JSON.stringify(await find())}`);
    const place = () => page.evaluate(() => [document.querySelector('.ix-view').scrollTop, document.activeElement.dataset.id]);
    let before;
    await late(async () => {
      await page.focus('.ix-row');
      for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowDown');
      before = await place();
    });
    must(before[0] > 0 && JSON.stringify(await place()) === JSON.stringify(before), `was at ${before}, is at ${await place()}`);
    await page.evaluate(() => (location.hash = '#library'));
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    await at('discovery/kept');
    await page.waitForSelector('.ix-row');
    must((await find())[0] === '', 'coming back later, an old word stands in Find');
  });

  await runner.check('an agent’s straight quotation marks are set as in a book, and yours stand as you typed them', async () => {
    const answers = [{ agent: 'claude', text: "It's twelve fathoms." }];
    items = [make(1, { title: "The bay's \"other\" shore", thesis: "It's a coast.", wrongIf: "If it isn't.", status: 'contested', response: { text: "It isn't." }, answers })];
    await at('discovery/d-1');
    await page.waitForSelector('.th-answer');
    const said = await page.evaluate(() => ['.th-title', '.th-say p', '.th-doubt', '.th-reply', '.th-answer p'].map(s => document.querySelector(s).textContent));
    const set = ['The bay’s “other” shore', 'It’s a coast.', 'If it isn’t.', "It isn't.", 'It’s twelve fathoms.'];
    must(said.every((x, i) => x.endsWith(set[i])), `quotation marks: ${JSON.stringify(said)}`);
  });

  await runner.check('the points a thread ends in can be seen on both sheets, in every theme, by day and by night', async () => {
    const faint = await page.evaluate(async () => {
      const { wear, themeOrder } = await import('/ui/js/themes.js'), found = [];
      const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
      const light = colour => {
        pen.fillStyle = colour;
        pen.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
      };
      for (const theme of themeOrder)
        for (const by of ['day', 'night']) {
          wear(theme, by);
          const sheet = light(getComputedStyle(document.querySelector('.leaf.l')).backgroundColor);
          for (const agent of ['claude', 'codex', 'antigravity']) {
            document.querySelector('.join').dataset.agent = agent;
            const point = light(getComputedStyle(document.querySelector('.threads circle')).fill);
            const apart = Math.max(point, sheet) / Math.min(point, sheet);
            if (apart < 3) found.push(`${theme} ${by} ${agent} ${apart.toFixed(2)}`);
          }
        }
      return found;
    });
    must(!faint.length, faint.join(', '));
  });

  await runner.check('two pages side by side begin on one line, however long the name of a chapter is', async () => {
    const begin = () => page.evaluate(() => ['.leaf.l', '.leaf.r'].map(x => Math.round(document.querySelector(`${x} .lf-view`).getBoundingClientRect().top)));
    const before = await begin();
    await page.evaluate(() => {
      document.querySelector('.leaf.r .lf-chapter').textContent = 'Of the many ways in which a name may be too long to stand on a single line beside a book';
    });
    const after = await begin();
    must(before[0] === before[1] && after[0] === after[1] && after[1] > before[1] + 8, `they begin at ${before}, and with a long name at ${after}`);
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
