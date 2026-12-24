#!/usr/bin/env node
// UI test: the Graph place. The line at its foot, the card of a thing and of a link, coming back, the keys,
// an agent's look and Step back, and an archive with nothing in it.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 40000 : 12000; // a machine without a graphics card draws slowly
const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(PATIENCE);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`).then(() => page.reload());
  const ready = () => page.waitForSelector('#graph-host[data-state=ready]', { state: 'attached' });
  // Letters pressed soon after another are taken for typing by the app: a person's next key comes later.
  const key = async k => {
    await page.waitForTimeout(760);
    await page.keyboard.press(k);
  };
  const card = page.locator('.gc');

  await runner.check('with nothing in the archive: its name, and a way to add a book', async () => {
    await at('graph');
    must((await page.textContent('#main h1')) === 'Graph', 'wrong words');
    must((await page.locator('.gfoot, .gc').count()) === 0, 'there is a line for a graph that is not there');
    await page.click('#main a');
    await page.waitForFunction(() => location.hash.startsWith('#library'));
  });

  const res = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' },
    body: createSampleEpub(),
  });
  if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
  await at('graph');
  await page.click('.gfoot-which');
  await page.click('.mind-menu >> text=Uranographia');
  await ready();
  const book = await page.evaluate(() => {
    const A = ALEXANDRIA;
    return { id: A.works[0].id, title: A.works[0].title, chapter: A.texts.find(t => t.workId === A.works[0].id).id };
  });

  await runner.check('at rest there is one line over it, and nothing else', async () => {
    const said = (await page.locator('#main').innerText()).split(/\s*\n\s*/).filter(Boolean);
    must(/^Uranographia/i.test(said[0]) && said.length <= 4, `over the graph: ${said}`);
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
    await card.locator('text=Open').click();
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    await page.goBack();
    await ready();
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
      await page.waitForTimeout(400); // the graph is told
      const [ends, foot] = await page.evaluate(() => {
        const frame = document.querySelector('#graph-host iframe'),
          l = frame.contentDocument.getElementById('legend');
        return [
          frame.getBoundingClientRect().top + l.getBoundingClientRect().bottom,
          document.querySelector('.gfoot').getBoundingClientRect().top,
        ];
      });
      must(ends <= foot, `at ${size.width} it ends ${Math.round(ends - foot)} px below the top of the line at the foot`);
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
    await page.focus('.gfoot-which');
    const closed = await heard();
    await key('l');
    await opens(true);
    const open = await heard();
    must(closed.hidden === 'true,true' && open.hidden === 'false,false', `hidden: ${closed.hidden}, then ${open.hidden}`);
    must(open.called === 'dialog What the marks mean' && !open.others, JSON.stringify(open));
    await key('Escape');
    await opens(false);
    await page.waitForFunction(() => document.activeElement.classList.contains('gfoot-which'));
    must((await heard()).hidden === 'true,true', 'the closed legend is still heard');
    await page.evaluate(async () => (await import('/ui/js/commands.js')).run('legend')); // chosen by its name in Search, it does the same
    await opens(true);
    await key('Escape');
    await opens(false);
    await page.waitForFunction(() => document.activeElement.classList.contains('gfoot-which'));
    // Left open, it is closed when you come back.
    await key('l');
    await opens(true);
    await page.click('#places a[href^="#library"]');
    await page.waitForFunction(() => location.hash.startsWith('#library'));
    await page.click('#places a[href^="#graph"]');
    await ready();
    await opens(false);
  });

  await runner.check('the key names only what is in the graph', async () => {
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Pixelfield');
    await ready();
    const names = await page.evaluate(() =>
      [...document.querySelector('#graph-host iframe').contentDocument.querySelectorAll('#legend li')].map(l => l.textContent),
    );
    must(names.includes('book') && !names.some(n => /agent|discover|your notes/.test(n)), `a book and nothing else has: ${names}`);
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Uranographia');
    await ready();
  });

  await runner.check('Ask is a question to a real agent, and nothing is offered in an agent’s name', async () => {
    await key('/');
    await page.keyboard.type(book.title);
    await page.waitForSelector('.gfoot-hits button');
    await page.keyboard.press('Enter');
    await card.waitFor();
    await page.click('#ask');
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
    for (const name of ['Planet', 'Uranographia']) {
      await page.click('.gfoot-which');
      await page.click(`.mind-menu >> text=${name}`);
      await page.waitForSelector(`.gfoot-which >> text=${name}`);
      await ready();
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
    await page.waitForSelector('.gfoot-which >> text=Planet');
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Uranographia');
    await page.waitForSelector('.gfoot-which >> text=Uranographia');
    await page.waitForSelector('#stamp', { state: 'hidden' });
  });

  await runner.check('no errors in the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
