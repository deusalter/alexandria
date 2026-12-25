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

  await runner.check('with nothing in the archive: each drawing waits without a book, and there is a way to add one', async () => {
    await at('graph');
    must((await page.textContent('#main h1')) === 'Graph', 'wrong words');
    for (const name of [null, 'Uranographia', 'Pixelfield', 'Murmuration', 'Planet', 'Cloisonné']) {
      if (name) {
        await page.click('.gfoot-which');
        await page.locator('.mind-menu').getByText(name, { exact: true }).click();
        await page.waitForFunction(x => document.querySelector('.gfoot-which .gn')?.textContent === x, name);
      }
      await ready();
      must(!(await page.evaluate(() => document.querySelector('#graph-host iframe:not([hidden])').contentDocument.querySelector('#fail')?.offsetHeight > 0)), `${name} cannot be drawn`);
    }
    must((await page.locator('.gfoot-find, .gc:not([hidden])').count()) === 0 && !(await page.getByText('Pictures').count()), 'there is something to find in nothing');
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

  await runner.check('no errors in the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
