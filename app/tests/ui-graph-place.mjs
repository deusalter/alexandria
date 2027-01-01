#!/usr/bin/env node
// UI test: the Graph place. The line at its foot, the card of a thing and of a link, coming back, the keys,
// an agent's look and Step back, and an archive with nothing in it.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, lettersApart, waitForCondition, waitInPage, nav } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 40000 : 12000; // a machine without a graphics card draws slowly
const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

try {
  [srv, browser] = await Promise.all([startRealServer(), launchBrowser()]);
  const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(PATIENCE);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`).then(() => page.reload());
  const ready = () => page.waitForSelector('#graph-host[data-state=ready]', { state: 'attached' });
  // Letters pressed soon after another are taken for typing by the app: a person's next key comes later.
  const key = async k => {
    await lettersApart(page);
    await page.keyboard.press(k);
  };
  const card = page.locator('.gc');

  await runner.check('with nothing in the archive: each drawing waits without a book, and there is a way to add one', async () => {
    await at('graph');
    must((await page.textContent('#main h1')) === 'Graph', 'wrong words');
    for (const [name, id] of [[null, null], ['Uranographia', 'celestial'], ['Pixelfield', 'pixelfield'], ['Murmuration', 'murmuration'], ['Planet', 'planet'], ['Cloisonné', 'cloisonne']]) {
      if (name) {
        await nav.graph(page, name);
        await page.waitForSelector(`#graph-host[data-graph=${id}]`, { state: 'attached' });
      }
      await ready();
      must(!(await page.evaluate(() => document.querySelector('#graph-host iframe:not([hidden])').contentDocument.querySelector('#fail')?.offsetHeight > 0)), `${name} cannot be drawn`);
    }
    must((await page.locator('.gfoot-find, .gc:not([hidden])').count()) === 0 && !(await page.getByText('Pictures').count()), 'there is something to find in nothing');
    await page.click('#main a');
    await page.waitForFunction(() => location.hash.startsWith('#library'));
  });

  await runner.check('with a note and no book yet: the graph of your notes', async () => {
    const send = (method, place, body) => fetch(srv.baseUrl + place, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then(r => r.json());
    const { note } = await send('POST', '/api/notes/file', { folder: 'Garden', title: 'Leaf mould', content: 'It takes a winter.\n' });
    await at('graph');
    await ready();
    must(await page.locator('.gfoot').count(), 'there is no line at its foot');
    must(!(await page.getByText('Add a book').count()), 'it asks for a book');
    // One you add in the app is drawn when you come back, and the last one you throw away takes the graph with it.
    const goTo = hash => page.evaluate(x => { location.hash = x; }, hash);
    const own = (method, place, body) => page.evaluate(async x => (await import('/ui/js/archive.js')).api(...x), [method, place, body]);
    await page.evaluate(() => { document.querySelector('.graph-frame').dataset.was = 'yes'; });
    await goTo('#human-memory');
    await page.waitForSelector('#main .page.mind');
    const second = await own('POST', '/api/notes/file', { folder: 'Garden', title: 'Frost', content: 'It came early.\n' });
    await page.evaluate(async () => (await import('/ui/js/mind/folders.js')).forget('Garden')); // as the page of a note does
    await goTo('#graph');
    await page.waitForSelector('.graph-frame:not([data-was])', { state: 'attached' });
    await ready();
    await goTo('#human-memory');
    for (const path of [note.path, second.note.path]) await page.evaluate(async x => (await import('/ui/js/mind/folders.js')).throwAway(x, '#human-memory'), path);
    await goTo('#graph');
    await page.getByText('Add a book').waitFor();
    // You leave before it is known whether there is a note, and write one: what is known then is not true any more.
    await goTo('#library');
    let answered = null;
    const late = new Promise(ok => { answered = ok; });
    await page.route('**/api/graph?notesLimit=1', async r => { const got = await r.fetch(); await new Promise(ok => setTimeout(ok, 700)); await r.fulfill({ response: got }); answered(); }, { times: 1 });
    await goTo('#graph');
    await page.waitForTimeout(100);
    await goTo('#library');
    await late;
    await page.waitForTimeout(200);
    const third = await own('POST', '/api/notes/file', { folder: 'Garden', title: 'Seeds', content: 'Peas.\n' });
    await goTo('#graph');
    await page.waitForSelector('.gfoot');
    must(!(await page.getByText('Add a book').count()), 'it asks for a book though there is a note');
    await send('DELETE', '/api/notes/file?path=' + encodeURIComponent(third.note.path));
    await at('graph');
    await page.getByText('Add a book').waitFor();
    // While you look, one comes from outside, and goes again.
    await ready();
    const came = await send('POST', '/api/notes/file', { folder: 'Garden', title: 'Rain', content: 'All week.\n' });
    await page.locator('.gfoot').getByText('Pictures').waitFor();
    must(!(await page.getByText('Add a book').count()), 'it still asks for a book');
    await key('/');
    await page.waitForFunction(() => document.querySelector('.gfoot').contains(document.activeElement));
    await send('DELETE', '/api/notes/file?path=' + encodeURIComponent(came.note.path));
    await page.getByText('Add a book').waitFor();
    must(!(await page.locator('.gfoot').getByText('Pictures').count()), 'there are pictures of nothing');
    // So does a first book, which another window adds.
    const added = await fetch(`${srv.baseUrl}/api/import`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' }, body: createSampleEpub() });
    must(added.ok, 'the book was not added');
    await page.locator('.gfoot').getByText('Pictures').waitFor();
  });

  await at('graph');
  await nav.graph(page, 'Uranographia');
  await ready();
  await runner.check('Settings chooses the graph style and Back returns to your new choice', async () => {
    const shown = id => page.waitForSelector('#graph-host[data-state=ready][data-graph=' + id + ']', { state: 'attached' });
    await shown('celestial');
    await nav.clickHead(page, '#to-settings');
    await page.waitForSelector('.set-graphs [role="radio"]');
    await page.locator('.set-graphs [role="radio"][data-id="planet"]').click();
    await page.goBack();
    await shown('planet');
    await nav.graph(page, 'Uranographia');
    await shown('celestial');
  });
  const book = await page.evaluate(() => {
    const A = ALEXANDRIA;
    return { id: A.works[0].id, title: A.works[0].title, chapter: A.texts.find(t => t.workId === A.works[0].id).id };
  });

  await runner.check('at rest there is one line over it, and nothing else', async () => {
    const said = (await page.locator('#main').innerText()).split(/\s*\n\s*/).filter(Boolean);
    must(said.length <= 4 && !said.some(s => /Uranographia|Cloisonné|Murmuration|Pixelfield|Planet/.test(s)), `over the graph: ${said}`);
    must(!(await card.isVisible()), 'a card is open');
  });

  await runner.check('Find: a book by its name, chosen with Enter; the card says what it holds', async () => {
    await key('/');
    await page.keyboard.type(book.title.toUpperCase());
    await page.waitForSelector('.gfoot-hits button');
    await page.keyboard.press('Enter');
    await card.waitFor();
    must((await card.locator('h2').textContent()) === book.title, 'another thing was chosen');
    must((await card.locator('.gc-tie').first().textContent()) !== '', 'its ties are not named');
    must((await page.inputValue('.gfoot-find')) === '', 'Find kept its words');
    must((await page.evaluate(() => document.activeElement.textContent)) === 'Open', 'Enter would not open it');
  });

  await runner.check('one Esc closes Find with everything it showed', async () => {
    await key('/');
    await page.keyboard.type(book.title);
    await page.waitForSelector('.gfoot-hits button');
    await page.keyboard.press('Escape');
    must(!(await page.locator('.gfoot-hits').isVisible()), 'the list is still open');
    must((await page.inputValue('.gfoot-find')) === '', 'the words are still there');
    must(await card.isVisible(), 'the card closed as well');
  });

  await runner.check('from the book to a chapter, and Open opens it', async () => {
    await card.locator('.gc-ties button').first().click();
    await page.waitForFunction(title => document.querySelector('.gc h2')?.textContent !== title, book.title);
    must((await card.locator('.gc-head .gc-kind').textContent()).startsWith(book.title), 'the chapter does not say its book');
    const ground = () => card.locator('.gc-head .main').evaluate(e => getComputedStyle(e).backgroundColor), rest = await (await page.mouse.move(2, 2), ground());
    await card.locator('.gc-head .main').hover();
    await waitForCondition(async () => (await ground()) !== rest, 'Open does not answer the pointer');
    await card.locator('text=Open').click();
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    await page.goBack();
    await ready();
    await page.waitForFunction(() => document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow.graph?.lit()?.length);

  });

  await runner.check('a note you write, and a link in it, are in the graph you come back to; a word you mend leaves it as you left it', async () => {
    const goTo = hash => page.evaluate(x => { location.hash = x; }, hash), sheet = '#human-memory/n/Garden/Frost.md';
    const leave = async to => {
      await page.evaluate(() => { document.querySelector('.graph-frame').dataset.was = 'yes'; });
      await goTo(to);
      await page.waitForSelector('#main .page.mind');
    };
    const same = () => page.evaluate(() => !!document.querySelector('.graph-frame[data-was]'));
    const write = async words => {
      await page.locator('.sheet').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type(words);
      await waitInPage(page, async w => (await (await import('/ui/js/archive.js')).api('GET', '/api/notes/file?path=Garden%2FFrost.md')).note.content.includes(w), words);
    };
    await leave('#human-memory');
    await page.evaluate(async () => {
      await (await import('/ui/js/archive.js')).api('POST', '/api/notes/file', { folder: 'Garden', title: 'Frost', content: 'It came early.\n' });
      (await import('/ui/js/mind/folders.js')).forget('Garden'); // as the page of a note does
    });
    await goTo('#graph');
    await page.waitForSelector('.graph-frame:not([data-was])', { state: 'attached' });
    await ready();
    await leave(sheet);
    await write(' And it stayed.');
    await goTo('#graph');
    await page.waitForSelector('.gfoot');
    await ready();
    must(await same(), 'a word was mended, and the graph begins again');
    await leave(sheet);
    await write(' See [[The pear]].');
    await goTo('#graph');
    await page.waitForSelector('.graph-frame:not([data-was])', { state: 'attached' });
    await ready();
    // The archive is as it was, for the checks that follow.
    await leave('#human-memory');
    await page.evaluate(async () => {
      await (await import('/ui/js/archive.js')).api('DELETE', '/api/notes/file?path=Garden%2FFrost.md');
      (await import('/ui/js/mind/folders.js')).forget('Garden');
    });
    await goTo('#graph');
    await page.waitForSelector('.graph-frame:not([data-was])', { state: 'attached' });
    await ready();
  });

  await runner.check('a long word stands whole in the card, and a year before Christ is said as one', async () => {
    const said = await page.evaluate(async () => {
      const { graphHost } = await import('/ui/js/places/graph.js');
      const told = data => dispatchEvent(new MessageEvent('message', { data, source: graphHost.win() }));
      const n = title => ({ id: 'nowhere', title, kind: 'passage', by: 'book', year: -370, tied: 0, ties: [] });
      const card = document.querySelector('.gc');
      const outside = () => [...card.querySelectorAll('h2, .gc-name')].filter(t => t.scrollWidth > t.clientWidth).length || card.scrollWidth > card.clientWidth;
      const size = () => parseFloat(getComputedStyle(card.querySelector('h2, .gc-name')).fontSize);
      const seen = [];
      for (const title of ['The Sea', 'INTRODUCTION', 'INCOMPREHENSIBILITIES', 'x'.repeat(90)]) {
        told({ type: 'graph.select', node: n('Phaedrus · ' + title) });
        seen.push({ title, outside: outside(), size: size(), above: card.querySelector('.gc-kind').textContent });
        told({ type: 'graph.link', link: { id: 'l', kind: 'echoes', by: 'book', why: '', source: n('A · ' + title), target: { ...n('B · I'), id: 'elsewhere' } } });
        seen.push({ title, outside: outside(), size: size() });
      }
      // The same word everywhere else in the card.
      const long = 'x'.repeat(90),
        other = { ...n('A'), id: 'elsewhere' };
      told({ type: 'graph.select', node: { ...n(long + ' · I'), tied: 9, ties: [{ id: 'l', kind: 'echoes', by: 'book', to: { id: 'elsewhere', title: long } }] } });
      const over = () => [...card.querySelectorAll('.gc-kind, .gc-to, .gc-why, .gc-why p, .gc-ties')].filter(t => t.scrollWidth > t.clientWidth).map(t => t.className);
      seen.push({ title: 'the list', outside: over().length || outside() });
      told({ type: 'graph.link', link: { id: 'l', kind: 'echoes', by: 'codex', why: long, source: n('A'), target: other } });
      seen.push({ title: 'why', outside: over().length || outside() });
      // A typeface that comes late is wider than the one the title was measured in.
      const late = new window.FontFace('Late', 'url(/ui/fonts/alegreya/Alegreya-VF.woff2)');
      document.fonts.add(late);
      late.load();
      told({ type: 'graph.select', node: n('Phaedrus · INTRODUCTION') });
      card.querySelector('h2').style.letterSpacing = '0.5em';
      await document.fonts.ready;
      await new Promise(r => setTimeout(r));
      document.fonts.delete(late);
      seen.push({ title: 'a late typeface', outside: outside() });
      // Its book has words of its own for the year.
      ALEXANDRIA.works.push({ id: 'w-old', title: 'Phaedrus', year: -370, yearLabel: 'c. 370 BC' });
      told({ type: 'graph.select', node: { ...n('Phaedrus · I'), id: 't-old-1' } });
      seen.push({ title: 'its own year', above: card.querySelector('.gc-kind').textContent });
      ALEXANDRIA.works.pop();
      told({ type: 'graph.select', node: null });
      return seen;
    });
    must(!said.some(s => s.outside), `runs out of the card: ${JSON.stringify(said.filter(s => s.outside))}`);
    must(said[0].size > said[6].size && said[1].size > said[7].size, 'a short title is as small as a long one');
    must(said[0].above === 'Phaedrus · 370 BC' && said.at(-1).above === 'Phaedrus · c. 370 BC', `the year: ${said[0].above}, ${said.at(-1).above}`);
  });

  await runner.check('a link shows both ends and why; an end goes to it; Esc closes', async () => {
    await page.evaluate(async id => {
      const { graphHost } = await import('/ui/js/places/graph.js');
      const n = (id, title) => ({ id, title, kind: 'passage', by: 'book', year: 1908, tied: 0, ties: [] });
      const link = {
        id: 'l',
        kind: 'echoes',
        by: 'codex',
        why: 'Both cut a mark above the tide.',
        source: n(id, 'One · I'),
        target: n(id, 'Two · II'),
      };
      dispatchEvent(new MessageEvent('message', { data: { type: 'graph.link', link }, source: graphHost.win() }));
    }, book.chapter);
    must((await card.locator('.gc-name').allTextContents()).join() === 'I,II', 'its ends');
    must(
      (await card.locator('.gc-why').innerText()).split(/\n+/).join('|') === 'Both cut a mark above the tide.|Codex',
      'why, and who says so',
    );
    await card.locator('.gc-end').first().click();
    await card.locator('h2').waitFor();
    await key('Escape');
    await card.waitFor({ state: 'hidden' });
  });

  await runner.check('a link that is a discovery shows both pages; one Esc closes it and gives the view back', async () => {
    const chapters = await page.evaluate(async () => {
      const { graphHost } = await import('/ui/js/places/graph.js');
      const A = ALEXANDRIA,
        win = graphHost.win();
      const post = win.postMessage.bind(win);
      window.told = [];
      win.postMessage = (m, to) => told.push(m) && post(m, to);
      const nodes = [];
      const { texts } = await fetch('/api/works/' + A.works[0].id + '/texts?include=blocks').then(r => r.json());
      for (const { blocks } of texts.slice(0, 2)) {
        const b = blocks.find(b => b.kind !== 'h' && (b.text || '').length > 20);
        nodes.push({ ref: b.id, start: 0, end: 20, quote: b.text.slice(0, 20) });
      }
      A.discoveries = [{ id: 'd1', title: 'Two marks', agent: 'codex', thesis: 'Both keep a record.', strength: 0.9, nodes }];
      const n = (id, title) => ({ id, title, kind: 'passage', by: 'book', year: 1908, tied: 0, ties: [] });
      const link = {
        id: 'l',
        kind: 'echoes',
        by: 'codex',
        discovery: 'd1',
        source: n(nodes[0].ref, 'One'),
        target: n(nodes[1].ref, 'Two'),
      };
      window.again = { data: { type: 'graph.link', link }, source: win };
      dispatchEvent(new MessageEvent('message', again));
      return nodes.map(n => n.quote);
    });
    await page.waitForSelector('.gc-over');
    must(
      (await page.locator('.gc-over .lf-words').allTextContents()).every((t, i) => t.startsWith(chapters[i])),
      'the words of its pages',
    );
    must((await page.locator('.gc-over .lf-p').count()) > 2, 'the pages around the words were not brought');
    await key('Escape');
    must((await page.locator('.gc-over').count()) === 0, 'it is still open');
    await page.waitForFunction(() => told.some(m => m.op === 'clear' && m.back));
    // The key is read without the pages over it.
    await page.evaluate(() => dispatchEvent(new MessageEvent('message', again)));
    await page.waitForSelector('.gc-over');
    await key('l');
    await page.waitForFunction(() => document.querySelector('#graph-host iframe').contentWindow.graph.legend());
    must((await page.locator('.gc-over').count()) === 0, 'the pages lie over the key');
    await key('Escape');
    await page.waitForFunction(() => !document.querySelector('#graph-host iframe').contentWindow.graph.legend());
  });

  await runner.check('the keys work inside the drawing too: Find, and F for all of the window', async () => {
    await page.evaluate(async () => (await import('/ui/js/places/graph.js')).graphHost.win().focus());
    await key('/');
    await page.waitForFunction(() => document.activeElement?.className === 'gfoot-find');
    await page.keyboard.press('Escape');
    await key('f');
    await page.waitForFunction(() => !document.getElementById('places').getClientRects().length);
    await key('f');
    await page.waitForFunction(() => document.getElementById('places').getClientRects().length);
  });

  await runner.check('L says what the marks mean, above the line at the foot, and Esc closes it', async () => {
    const opens = open => page.waitForFunction(o => document.querySelector('#graph-host iframe').contentWindow.graph.legend() === o, open);
    await key('l');
    await opens(true);
    const was = page.viewportSize();
    for (const size of [{ width: 1920, height: 1080 }, was]) {
      await page.setViewportSize(size);
      await page.waitForFunction(w => innerWidth === w, size.width);
      const below = () => {
        const frame = document.querySelector('#graph-host iframe'),
          l = frame.contentDocument.getElementById('legend');
        return frame.getBoundingClientRect().top + l.getBoundingClientRect().bottom - document.querySelector('.gfoot').getBoundingClientRect().top;
      };
      await page.waitForTimeout(400); // the graph is told
      await page.waitForFunction(`(${below})() <= 0`).catch(async () => {
        throw new Error(`at ${size.width} it ends ${Math.round(await page.evaluate(below))} px below the top of the line at the foot`);
      });
    }
    await key('Escape');
    await opens(false);
    await key('l');
    await opens(true);
    await key('l');
    await opens(false);
    // A screen reader hears it while it is open, and nothing else of the graph's page; the keyboard goes back to where it was.
    const heard = () =>
      page.evaluate(() => {
        const frame = document.querySelector('#graph-host iframe'),
          l = frame.contentDocument.getElementById('legend');
        return {
          hidden: [frame.parentElement, frame].map(e => e.getAttribute('aria-hidden')).join(),
          called: `${l.role} ${l.ariaLabel}`,
          others: [...frame.contentDocument.body.children].filter(e => e !== l && e.ariaHidden !== 'true' && e.tagName !== 'SCRIPT').length,
          at: document.activeElement.className,
        };
      });
    await page.evaluate(() => document.querySelector('.graph-stage')?.focus());
    const closed = await heard();
    await key('l');
    await opens(true);
    const open = await heard();
    must(closed.hidden === 'true,true' && open.hidden === 'false,false', `hidden: ${closed.hidden}, then ${open.hidden}`);
    must(open.called === 'dialog What the marks mean' && !open.others, JSON.stringify(open));
    await key('Escape');
    await opens(false);
    await page.waitForFunction(() => document.activeElement.classList.contains('graph-stage'));
    must((await heard()).hidden === 'true,true', 'the closed legend is still heard');
    await page.evaluate(async () => (await import('/ui/js/commands.js')).run('legend')); // chosen by its name in Search, it does the same
    await opens(true);
    await key('Escape');
    await opens(false);
    await page.waitForFunction(() => document.activeElement.classList.contains('graph-stage'));
    // Asked for in Search, it gives the keyboard to the Graph; and what agents changed lies before it, and closes first.
    const sees = (what, it) =>
      page.waitForFunction(it).catch(async () => {
        throw new Error(`${what}; the keyboard is on ${await page.evaluate(() => document.activeElement.outerHTML.slice(0, 120))}`);
      });
    await page.keyboard.press('Control+k');
    await sees('Search did not open', () => document.activeElement?.closest('#finder'));
    await page.keyboard.type('graph’s legend');
    await sees('Search does not offer it', () => /legend/.test(document.querySelector('#finder [role=option][aria-selected=true]')?.textContent || ''));
    await page.keyboard.press('Enter');
    await opens(true);
    await key('h');
    await sees('the changes did not open', () => !document.getElementById('hand').hidden);
    await key('Escape');
    await sees('the changes did not close', () => document.getElementById('hand').hidden);
    await opens(true);
    await key('Escape');
    await opens(false);
    await sees('the keyboard did not come back', () => document.activeElement.classList.contains('graph-stage'));
    // Left open, it is closed when you come back.
    await key('l');
    await opens(true);
    await nav.place(page, '#library');
    await page.waitForFunction(() => location.hash.startsWith('#library'));
    await nav.place(page, '#graph');
    await nav.hide(page);
    await ready();
    await opens(false);
  });

  await runner.check('the key names only what is in the graph', async () => {
    await nav.graph(page, 'Pixelfield');
    await ready();
    const names = await page.evaluate(() =>
      [...document.querySelector('#graph-host iframe').contentDocument.querySelectorAll('#legend li')].map(l => l.textContent),
    );
    must(names.includes('book') && !names.some(n => /agent|discover|your notes/.test(n)), `a book and nothing else has: ${names}`);
    await nav.graph(page, 'Uranographia');
    await ready();
  });

  await runner.check('Ask is a question to a real agent, and nothing is offered in an agent’s name', async () => {
    await key('/');
    await page.keyboard.type(book.title);
    await page.waitForSelector('.gfoot-hits button');
    await page.keyboard.press('Enter');
    await card.waitFor();
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dlg');
    must((await page.locator('.dl-title').textContent()) === book.title, 'it is not about what you chose');
    must(!(await card.isVisible()), 'the card lies under the question');
    const frame = await page.evaluateHandle(() => document.querySelector('#graph-host iframe'));
    await page.evaluate(async () => (await import('/ui/js/bus.js')).emit('archive:changed'));
    must(await frame.evaluate(f => f.isConnected), 'the drawing began again in the middle of a question');
    await key('Escape');
    must(!/take turns|improvise/i.test(await page.locator('body').innerText()), 'a look nobody made is still offered');
  });

  await runner.check('an agent’s look is signed at the foot, and Step back undoes it', async () => {
    await page.evaluate(async () => {
      const { hand } = await import('/ui/js/hand.js');
      const list = [{ agent: 'codex', verb: 'ink', target: null, params: { condition: 'chart' }, reason: 'A paper plate.' }];
      hand.direct([{ agent: 'codex', verb: 'graph.direct', target: { graph: 'celestial' }, params: { list }, reason: 'A paper plate.' }]);
    });
    const stamp = page.locator('#stamp');
    await stamp.waitFor();
    must(/Codex/.test(await stamp.textContent()), 'nobody signed it');
    // It is kept while you are at another graph, but not with its key open.
    const legend = open =>
      page.waitForFunction(o => document.querySelector('#graph-host iframe:not([hidden])').contentWindow.graph?.legend() === o, open);
    await key('l');
    await legend(true);
    for (const [name, id] of [['Planet', 'planet'], ['Uranographia', 'celestial']]) {
      await nav.graph(page, name);
      await page.waitForSelector(`#graph-host[data-state=ready][data-graph=${id}]`, { state: 'attached' });
      await legend(false);
    }
    await stamp.locator('text=Step back').click();
    await stamp.waitFor({ state: 'hidden' });
  });

  await runner.check('a drawing you choose comes before the one an agent chose', async () => {
    await page.evaluate(async () => {
      const { hand } = await import('/ui/js/hand.js');
      hand.direct([
        { agent: 'codex', verb: 'layout.arrange', target: { region: 'graph' }, params: { graph: 'planet' }, reason: 'A globe.' },
      ]);
    });
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=planet]', { state: 'attached' });
    await nav.graph(page, 'Uranographia');
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=celestial]', { state: 'attached' });
    await page.waitForSelector('#stamp', { state: 'hidden' });
  });

  await runner.check('the window of Cloisonné ends above the line at the foot, whatever the size', async () => {
    await nav.graph(page, 'Cloisonné');
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=cloisonne]', { state: 'attached' });
    const apart = () =>
      page.evaluate(() => {
        const frame = [...document.querySelectorAll('#graph-host iframe')].find(f => f.src.includes('/cloisonne/'));
        const { W, state } = frame.contentWindow.__cloisonne,
          { top, bottom } = frame.getBoundingClientRect();
        const ends = top + state.H / 2 - (W.bounds[1] - state.cy) * state.zoom,
          begins = top + state.H / 2 - (W.bounds[3] - state.cy) * state.zoom;
        const line = document.querySelector('.gfoot').getBoundingClientRect().top;
        return {
          room: Math.round(line - ends),
          over: Math.round(begins - top),
          fills: (ends - begins) / (bottom - top),
          full: Math.abs(innerHeight - state.H - top) < 2,
        };
      });
    const wide = page.viewportSize();
    for (const size of [wide, { width: 1920, height: 1080 }, { width: 900, height: 600 }, wide]) {
      await page.setViewportSize(size);
      let a;
      for (const end = Date.now() + 20000; Date.now() < end; await page.waitForTimeout(100)) {
        a = await apart();
        if (a.full && a.room >= 4 && a.over >= 4) break;
      }
      must(a.full && a.room >= 4 && a.over >= 4, `at ${size.width}×${size.height}: ${JSON.stringify(a)}`);
      must(size.width / size.height > 1.6 || a.fills > 0.5, `it is small: ${JSON.stringify(a)}`);
    }
  });

  await runner.check('Search lets the covered graph rest, then the same drawing wakes up', async () => {
    const frame = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
    await nav.clickHead(page, '#to-search');
    await page.waitForSelector('#finder input');
    const stopped = await frame.evaluate(async f => {
      const w = f.contentWindow, { state } = w.__cloisonne, before = state.time;
      // Even a message which normally wakes it should not paint behind Search.
      w.postMessage({ type: 'graph.control', op: 'index' }, '*');
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return !f.checkVisibility({ visibilityProperty: true }) && state.time === before ? before : null;
    });
    must(stopped !== null, 'the covered graph is still drawing');
    await page.keyboard.press('Escape');
    await page.waitForFunction(({ frame, stopped }) => frame.isConnected && frame.checkVisibility({ visibilityProperty: true }) &&
      frame.contentWindow.__cloisonne.state.time > stopped, { frame, stopped });
  });

  await runner.check('a graph that is still loading when Search opens goes on, and is there when Search closes', async () => {
    // Search opened while it loads; and a graph you come to with Search already open.
    for (const first of ['graph', 'search']) {
      const p = await page.context().newPage();
      try {
        await p.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=mordant#library`);
        await p.waitForSelector('.page.library');
        if (first === 'search') { await p.keyboard.press('Control+k'); await p.waitForSelector('#finder input'); }
        await p.evaluate(() => { location.hash = '#graph'; });
        await p.waitForSelector('#graph-host iframe', { state: 'attached' });
        if (first === 'graph') { must(await p.evaluate(() => document.getElementById('graph-host').dataset.state) !== 'ready', 'it was ready too soon to try'); await p.keyboard.press('Control+k'); await p.waitForSelector('#finder input'); }
        await p.waitForTimeout(1200);
        if (await p.locator('#finder input').count()) await p.keyboard.press('Escape');
        await p.waitForFunction(() => document.querySelector('#graph-host.on')?.dataset.state === 'ready', null, { timeout: 20000 }).catch(() => { throw new Error(`${first} first: it stays on its veil`); });
      } finally { await p.close(); }
    }
  });

  await runner.check('day or night comes to the graph you look at: what you chose, the keyboard and the whole window stay', async () => {
    await page.setViewportSize({ width: 900, height: 560 });
    await at('graph');
    const now = () =>
      page.evaluate(() => {
        const a = document.activeElement;
        return JSON.stringify({
          drawing: (document.querySelector('#graph-host iframe').contentWindow.drawing ??= Math.random()),
          at: a === document.body ? 'the page' : [a.className, a.value ?? a.textContent], // all of its words, what is said at its foot too, are no place
          card: document.querySelector('.gc:not([hidden]) h2')?.textContent,
          scrolled: document.querySelector('.gc')?.scrollTop,
          hits: document.querySelector('.gfoot-hits:not([hidden])')?.textContent,
          wide: document.body.classList.contains('graph-wide'),
        });
      });
    const light = () => page.evaluate(() => document.documentElement.dataset.light);
    const plate = ink => page.waitForFunction(i => document.querySelector('#graph-host iframe').contentWindow.__pf?.state.ink === i, ink);
    const stays = async (name, where) => {
      const before = await now(),
        was = await light();
      await key('Alt+d');
      await page.waitForFunction(l => document.documentElement.dataset.light !== l, was);
      if (name === 'Pixelfield') await plate(was === 'day' ? 'night' : 'proof');
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      must((await now()) === before, `${name}, ${where}: ${before}, and after the light changed: ${await now()}`);
    };
    const find = async () => {
      await key('/');
      await page.keyboard.type(book.title);
      await page.waitForSelector('.gfoot-hits button');
    };
    // One is the same by day and by night, the other has a plate for each.
    for (const [name, id] of [['Uranographia', 'celestial'], ['Pixelfield', 'pixelfield']]) {
      await nav.graph(page, name);
      await page.waitForSelector(`#graph-host[data-state=ready][data-graph=${id}]`, { state: 'attached' });
      await find();
      await page.keyboard.press('ArrowUp');
      const listed = () => page.evaluate(() => !!document.activeElement.closest('.gfoot-hits'));
      must(await listed(), 'the keyboard is not in the list');
      await page.evaluate(async text => {
        const { graphHost } = await import('/ui/js/places/graph.js'),
          found = new Promise(r => addEventListener('message', e => e.data?.type === 'graph.found' && setTimeout(r)));
        graphHost.post({ type: 'graph.control', op: 'find', text });
        await found;
      }, book.title);
      must(await listed(), 'found again, the list has lost the keyboard');
      await stays(name, 'on what was found');
      await page.keyboard.press('Enter');
      await card.waitFor();
      await key('f');
      await page.locator('.gc-ties button').last().focus();
      await stays(name, 'on the last tie, in the whole window');
      await key('f');
      await find();
      await stays(name, 'in Find, with a card open');
      await key('Escape');
      await key('Escape');
      must(!(await card.isVisible()), 'Esc does not close it any more');
    }
    // What an agent arranged stays too, and a Step back does not bring the other plate.
    const screens = () => page.evaluate(() => document.querySelector('#graph-host iframe').contentWindow.__pf.state.screen);
    const was = await light(),
      plain = await screens();
    await page.evaluate(() => {
      const list = [{ agent: 'codex', verb: 'screen', target: null, params: { screen: 'line' }, reason: 'Lines.' }];
      window.alexandria.direct([
        { agent: 'codex', verb: 'graph.direct', target: { graph: 'pixelfield' }, params: { list }, reason: 'Lines.' },
      ]);
    });
    await page.waitForFunction(s => document.querySelector('#graph-host iframe').contentWindow.__pf.state.screen !== s, plain);
    const lines = await screens();
    await stays('Pixelfield', 'arranged');
    must((await screens()) === lines, 'the light took the agent’s lines away');
    await page.evaluate(() => window.alexandria.stepBack());
    await page.waitForFunction(s => document.querySelector('#graph-host iframe').contentWindow.__pf.state.screen === s, plain);
    await plate(was === 'day' ? 'night' : 'proof');
  });

  await runner.check('a book card lists paragraph notes and marked passages above plain chapters', async () => {
    const gData = await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers }).then(r => r.json());
    const workIdx = gData.nodes.findIndex(n => n.id === book.id);
    const edgeChs = gData.edges
      .filter(e => e.kind === 'contains' && e.source === workIdx)
      .map(e => gData.nodes[e.target]?.id)
      .filter(Boolean);
    const workChs = (gData.workChapters?.[book.id] || []).map(c => c.id).filter(Boolean);
    const chs = [...new Set([...edgeChs, ...workChs])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const later = chs.at(-1);
    must(chs.length >= 2 && later !== chs[0], `expected at least two chapters, got ${JSON.stringify(chs)}`);
    const annRes = await fetch(`${srv.baseUrl}/api/annotations`, {
      method: 'POST',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ textId: later, block: 1, start: 0, end: 18, quote: 'The wind rose late', kind: 'note', note: 'Shoreline benchmark' }),
    });
    must(annRes.ok, `annotation failed: ${annRes.status}`);
    await at('graph');
    await ready();
    await page.evaluate(async id => {
      const { graphHost } = await import('/ui/js/places/graph.js');
      graphHost.post({ type: 'graph.control', op: 'go', id });
    }, book.id);
    await card.waitFor();
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.gc-ties button')].map(b => ({
        to: b.dataset.toId,
        inside: b.dataset.inside,
        label: b.getAttribute('aria-label') || '',
      })),
    );
    const firstChapterIdx = rows.findIndex(r => r.to === chs[0]);
    const noteIdx = rows.findIndex(r => r.label.includes('Shoreline benchmark'));
    const markedIdx = rows.findIndex(r => r.to === `${later}:1` || r.label.startsWith('marked:'));
    must(noteIdx >= 0 && noteIdx < firstChapterIdx, `note should appear above chapter 1: ${JSON.stringify(rows)}`);
    must(markedIdx >= 0 && markedIdx < firstChapterIdx, `marked passage should appear above chapter 1: ${JSON.stringify(rows)}`);
  });

  await runner.check('closing a card after resizing fits anew when untouched, keeps exact view when size is unchanged, and Atlas keeps auto-fitting', async () => {
    const graphView = () => page.evaluate(() => document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow.graph?.view?.() ?? null);
    const waitRest = async () => {
      await page.waitForTimeout(120);
      await page.waitForFunction(() => {
        const g = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow.graph;
        return Boolean(g?.resting?.() && !g.atlas?.travels && !g.atlas?.moving);
      });
    };
    const openBookCard = async () => {
      await page.evaluate(async id => {
        const { graphHost } = await import('/ui/js/places/graph.js');
        graphHost.post({ type: 'graph.control', op: 'go', id });
      }, book.id);
      await card.waitFor();
      await waitRest();
    };
    const closeCard = async () => {
      await key('Escape');
      await card.waitFor({ state: 'hidden' });
      await waitRest();
    };

    // 1. Uranographia: same size restores exact scale; smaller window while card is open fits anew instead of clipping outer rings.
    await page.setViewportSize({ width: 900, height: 560 });
    await at('graph');
    await nav.graph(page, 'Uranographia');
    await page.waitForSelector('#graph-host[data-graph=celestial][data-state=ready]', { state: 'attached' });
    await waitRest();
    const sOf = v => v?.books?.s ?? v?.s;
    const s900 = sOf(await graphView());
    await openBookCard();
    await closeCard();
    const sSame = sOf(await graphView());
    must(Math.abs(sSame - s900) < s900 * 0.02, `same-size back did not return to initial scale (${s900} -> ${sSame})`);

    await openBookCard();
    await page.setViewportSize({ width: 640, height: 420 });
    await waitRest();
    await closeCard();
    const sSmall = sOf(await graphView());
    must(sSmall < s900 * 0.9, `resized back kept old zoom (${s900} -> ${sSmall})`);

    // 2. Atlas: closing card after resize fits anew and keeps auto-fitting on subsequent resizes; same-size close also keeps auto-fitting; manual zoom stays.
    await page.setViewportSize({ width: 900, height: 560 });
    await nav.graph(page, 'Atlas');
    await page.waitForSelector('#graph-host[data-graph=atlas][data-state=ready]', { state: 'attached' });
    await waitRest();
    const k900 = (await graphView()).k;

    await openBookCard();
    await page.setViewportSize({ width: 640, height: 420 });
    await waitRest();
    await closeCard();
    const k640 = (await graphView()).k;
    must(k640 < k900 * 0.95, `Atlas did not fit smaller window after closing card (${k900} -> ${k640})`);

    await page.setViewportSize({ width: 1080, height: 700 });
    await waitRest();
    const k1080 = (await graphView()).k;
    must(k1080 > k640 * 1.15, `Atlas stopped auto-fitting after resized back (${k640} -> ${k1080})`);

    await openBookCard();
    await closeCard();
    const kSameAtlas = (await graphView()).k;
    must(Math.abs(kSameAtlas - k1080) < k1080 * 0.02, `Atlas same-size back changed zoom (${k1080} -> ${kSameAtlas})`);

    await page.setViewportSize({ width: 600, height: 380 });
    await waitRest();
    const k600 = (await graphView()).k;
    must(k600 < k1080 * 0.9, `Atlas stopped auto-fitting after same-size back (${k1080} -> ${k600})`);

    // If the person moved/zoomed the map themselves, going back keeps their zoom even after a resize.
    await page.evaluate(async () => {
      const { graphHost } = await import('/ui/js/places/graph.js');
      graphHost.post({ type: 'graph.control', op: 'nearer' });
      graphHost.post({ type: 'graph.control', op: 'nearer' });
    });
    await waitRest();
    const kMoved = (await graphView()).k;
    must(kMoved > k600 * 1.4, `manual zoom did not move Atlas (${k600} -> ${kMoved})`);
    await openBookCard();
    await page.setViewportSize({ width: 900, height: 560 });
    await waitRest();
    await closeCard();
    const kAfterMoved = (await graphView()).k;
    must(Math.abs(kAfterMoved - kMoved) < kMoved * 0.05, `moved Atlas lost manual zoom on resized back (${kMoved} -> ${kAfterMoved})`);
  });

  await runner.check('no errors in the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
