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
      dispatchEvent(new MessageEvent('message', { data: { type: 'graph.link', link }, source: win }));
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

  await runner.check('the window of Cloisonné ends above the line at the foot, whatever the size', async () => {
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Cloisonné');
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

  await runner.check('day or night comes to what you chose: the card, the keyboard and the whole window stay', async () => {
    await page.setViewportSize({ width: 900, height: 560 });
    await at('graph');
    // One is the same by day and by night; the other has a plate for each and is drawn anew.
    for (const name of ['Uranographia', 'Pixelfield']) {
      await page.click('.gfoot-which');
      await page.click(`.mind-menu >> text=${name}`);
      await ready();
      await key('/');
      await page.keyboard.type(book.title);
      await page.waitForSelector('.gfoot-hits button');
      await page.keyboard.press('Enter');
      await card.waitFor();
      await key('f');
      const light = await page.evaluate(() => {
        window.chosen = null;
        addEventListener('message', e => e.data?.type === 'graph.select' && e.data.node && (window.chosen = e.data.node.title));
        return document.documentElement.dataset.light;
      });
      await key('d');
      await page.waitForFunction(was => document.documentElement.dataset.light !== was, light);
      if (name === 'Pixelfield') await page.waitForFunction(title => window.chosen === title, book.title); // chosen in the new drawing too
      const kept = await page.evaluate(() => ({
        card: document.querySelector('.gc:not([hidden]) h2')?.textContent,
        wide: document.body.classList.contains('graph-wide'),
        keys: document.activeElement.textContent,
      }));
      must(kept.card === book.title && kept.wide && kept.keys === 'Open', `${name}, after the light changed: ${JSON.stringify(kept)}`);
      await key('f');
      await key('Escape');
      must(!(await card.isVisible()), 'Esc does not close it any more');
    }
  });

  await runner.check('a graph drawn anew for the night leaves the keyboard, the list and the card where they are', async () => {
    await at('graph');
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Pixelfield');
    await ready();
    await page.evaluate(() => {
      window.heard = [];
      addEventListener('message', e => e.data?.again && window.heard.push(e.data.type));
    });
    const now = () =>
      page.evaluate(() => {
        const a = document.activeElement;
        return JSON.stringify({
          at: [a.className, a.value ?? a.textContent],
          card: document.querySelector('.gc:not([hidden]) h2')?.textContent,
          scrolled: document.querySelector('.gc')?.scrollTop,
          hits: document.querySelector('.gfoot-hits:not([hidden])')?.textContent,
        });
      });
    const stays = async (where, answers) => {
      const before = await now();
      await page.evaluate(() => (window.heard = []));
      await key('Alt+d');
      await page.waitForFunction(all => all.every(t => window.heard.includes(t)), answers);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      must((await now()) === before, `${where}: ${before}, and after the light changed: ${await now()}`);
    };
    const find = async () => {
      await key('/');
      await page.keyboard.type(book.title);
      await page.waitForSelector('.gfoot-hits button');
    };
    await find();
    await page.keyboard.press('ArrowUp');
    must(await page.evaluate(() => !!document.activeElement.closest('.gfoot-hits')), 'the keyboard is not in the list');
    await stays('on what was found', ['graph.found']);
    await page.keyboard.press('Enter');
    await card.waitFor();
    await page.locator('.gc-ties button').last().focus();
    await stays('on the last tie', ['graph.select']);
    await page.focus('.gfoot-which');
    await stays('on the graph’s name', ['graph.select']);
    await find();
    await stays('in Find, with a card open', ['graph.found', 'graph.select']);
    await key('Escape');
    // What you press while it is being drawn is not lost.
    await page.evaluate(() => (window.heard = []));
    await key('Alt+d');
    const tie = page.locator('.gc-ties button[data-inside="1"]').last(),
      name = await tie.locator('.gc-to').textContent();
    must((await page.getAttribute('#graph-host', 'data-state')) === 'loading', 'it is not being drawn');
    await tie.click();
    await page.waitForFunction(n => document.querySelector('.gc:not([hidden]) h2')?.textContent === n, name);
    await key('Escape');
  });

  await runner.check('no errors in the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
