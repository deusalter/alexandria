#!/usr/bin/env node
// UI test: the pictures of your graph (ui/js/mind/pictures.js), once you have some and do other things as well: one that is done
// while you are elsewhere, one with a long title, one with the title of another. The agent is a stand-in; the graphs, the server
// and the files are real.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const runner = createRunner(),
  errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const MADE = {
  graph: 'cloisonne',
  title: 'Embers Under Glass',
  colours: { coal: '#200604', ember: '#e01404' },
  pane: { colour: 'mix(ember, coal, 0.1)' },
  ground: { colour: 'coal' },
  reason: 'Everything you own glows. The rest is for later.',
};

try {
  srv = await startRealServer();
  await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'one.epub',
  );
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r =>
    r.fulfill({ json: { agents: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: id !== 'codex', version: '1' })) } }),
  );
  // What an agent is asked is kept here, and says() answers the last question.
  await page.addInitScript(() => {
    const real = window.fetch;
    window.asked = [];
    window.fetch = (url, o) => {
      if (!String(url).endsWith('/api/compositions/ask')) return real(url, o);
      let line;
      const stream = new ReadableStream({ start: c => (line = c) });
      window.asked.push(JSON.parse(o.body));
      window.says = (kind, data) => line.enqueue(new TextEncoder().encode(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`));
      return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
    };
  });
  const open = async () => {
    await page.goto('about:blank'); // opened once: a second loading can wait a minute for the drawings of the first
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph/pictures`);
    await page.waitForSelector('.pictures[data-ready]');
  };
  /** Waits for something, and says what the pictures say if it does not come. */
  const until = (what, is, arg) =>
    page.waitForFunction(is, arg).catch(async () => {
      const seen = await page.evaluate(() => {
        const strip = document.querySelector('.sheets');
        return {
          asked: window.asked.length,
          theme: document.documentElement.dataset.theme,
          here: document.querySelector('.sh[data-here]')?.dataset.id,
          sheets: strip && [...strip.children].map(e => [e.dataset.id, e.offsetLeft, e.offsetWidth].join(' ')),
          at: strip && [strip.scrollLeft, strip.clientWidth],
          on: document.activeElement?.className,
          toast: document.getElementById('toast')?.textContent,
        };
      });
      must(false, `${what} does not come: ${JSON.stringify(seen)}`);
    });
  const asked = n => until(`question ${n}`, n => window.asked.length === n, n);
  const says = (kind, data) => page.evaluate(([k, d]) => window.says(k, d), [kind, data]);
  const middle = title => until(title, t => document.querySelector('.sh[data-here] .sh-title')?.textContent === t, title);
  /** How red the middle of the window is, against its green. */
  const red = async () => {
    const shot = (await page.screenshot({ clip: { x: 250, y: 120, width: 400, height: 300 } })).toString('base64');
    return page.evaluate(async base64 => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))])),
        pen = new OffscreenCanvas(1, 1).getContext('2d');
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(image, 0, 0, 1, 1);
      const [r, g] = pen.getImageData(0, 0, 1, 1).data;
      return r - g;
    }, shot);
  };

  const LONG = {
    ...MADE,
    title: 'What the Lamp Leaves on the Water When the Last Boat Has Gone Out Past the Bar',
    reason: 'A long line of light lies on the harbour, and everything you wrote lies on it as the boats do, '.repeat(3).slice(0, 298) + '.',
  };
  /** To the blank sheet, and what it is to be like. */
  const wishes = async words => {
    await page.keyboard.press('Home');
    await page.waitForSelector('.sh-blank[data-here]');
    if (words != null) await page.fill('.sh-blank input.sh-title', words);
  };
  let allowed = false; // to send it the graph
  /** Claude Code paints one, with nothing to mend. */
  const paints = async (composition, meanwhile = async () => {}) => {
    const n = await page.evaluate(() => window.asked.length);
    await wishes();
    await page.locator('.sh-blank .choice >> text=Cloisonné').click();
    await page.click('.sh-who button[data-agent=claude]');
    if (!allowed) await page.click('.sh-blank >> text=Send it');
    allowed = true;
    await asked(n + 1);
    await meanwhile();
    if (!composition) return says('error', { message: 'Claude Code has reached its limit.' });
    await says('done', { composition });
    await asked(n + 2);
    await says('done', { done: true });
  };
  const library = async () => {
    await page.click('#places a[href="#library"]');
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
  };
  const back = async () => {
    await page.evaluate(() => (location.hash = '#graph/pictures'));
    await page.waitForSelector('.pictures[data-ready]');
  };

  /** Puts on the one before you. Resolves with how red your graph is then. */
  const wears = async () => {
    await page.waitForTimeout(760); // a key soon after another is taken for typing
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#graph');
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=cloisonne]');
    await page.waitForTimeout(700); // the picture that stood there until then has gone
    return red();
  };
  await open();

  await runner.check('it is there when it is done, though you have been somewhere else, and another theme came meanwhile', async () => {
    await paints(MADE);
    await middle(MADE.title);
    await wishes('a lamp');
    await paints(LONG, async () => {
      await library();
      await back();
      await page.evaluate(() =>
        window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', params: { theme: 'tacet' }, reason: 'You asked for it.' }]),
      );
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
      await page.waitForSelector('.pictures[data-ready] .sh-blank[data-making]');
    });
    await middle(LONG.title);
    must((await page.inputValue('.sh-blank input.sh-title')) === '', 'the wish still stands on the blank sheet');
  });

  await runner.check('a long title and a long reason stand whole in the window', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const [foot, sheets] = await page
      .waitForFunction(() => {
        const [a, b] = ['.sh[data-here] .sh-foot', '.sheets'].map(s => document.querySelector(s).getBoundingClientRect().bottom);
        return innerWidth === 1280 && [a, b];
      })
      .then(h => h.jsonValue());
    must(foot <= sheets, `the words end ${Math.round(foot - sheets)} px below the sheets`);
    const others = await page.evaluate(() =>
      [...document.querySelectorAll('.sh:not([data-here]) .sh-foot')].map(f => getComputedStyle(f).opacity),
    );
    must(others.length && others.every(o => o === '0'), `the words of the others stand there as well: ${others}`);
    // Whatever stands there: the largest titles, over as many words as an agent may give, where the letters are large.
    for (const theme of ['engine', 'lucubration', 'zwischenraum', 'mordant', 'tacet']) {
      await page.evaluate(
        t => window.alexandria.direct([{ agent: 'claude', verb: 'theme.switch', params: { theme: t }, reason: 'You asked for it.' }]),
        theme,
      );
      await page.waitForFunction(
        t => document.documentElement.dataset.theme === t && document.querySelector('.pictures[data-ready]'),
        theme,
      );
      await middle(LONG.title);
      const [over, moves] = await page.evaluate(async () => {
        const foot = document.querySelector('.sh[data-here] .sh-foot'),
          title = foot.querySelector('.sh-title'),
          was = [title.textContent, title.dataset.long];
        await document.fonts.ready;
        title.textContent = 'What the Lamp on the Bar Leaves';
        delete title.dataset.long;
        dispatchEvent(new Event('resize'));
        const over = foot.getBoundingClientRect().bottom - document.querySelector('.sheets').getBoundingClientRect().bottom;
        [title.textContent, title.dataset.long] = was;
        dispatchEvent(new Event('resize'));
        return [over, ['.sh-pic', '.sh-foot'].map(s => getComputedStyle(document.querySelector(s)).animationName)];
      });
      must(over <= 0, `in ${theme} the words end ${Math.round(over)} px below the sheets`);
      must(
        moves.every(m => m === 'none'),
        `in ${theme} the sheets move for someone who asked for no motion: ${moves}`,
      );
    }
    // In a small window the picture stays a picture, and the words scroll under it.
    await page.setViewportSize({ width: 900, height: 560 });
    await page.waitForFunction(() => innerWidth === 900 && document.querySelector('.sh[data-tight]'));
    const small = await page.evaluate(() => {
      const [foot, sheets, pic] = ['.sh[data-here] .sh-foot', '.sheets', '.sh[data-here] .sh-pic'].map(s => document.querySelector(s));
      return [foot.getBoundingClientRect().bottom - sheets.getBoundingClientRect().bottom, pic.getBoundingClientRect().width];
    });
    must(small[0] <= 0 && small[1] > 300, `the words end ${small[0]} px below, under a picture ${small[1]} px wide`);
  });

  await runner.check('the sheet you leafed to is the one you come back to, however fast you went away', async () => {
    const [was, next] = await page.evaluate(() =>
      [document.querySelector('.sh[data-here]'), document.querySelector('.sh[data-here]').nextElementSibling].map(s => s.dataset.id),
    );
    // you leaf on and go away before the sheets have come to rest
    await page.evaluate(id => {
      const strip = document.querySelector('.sheets'),
        to = document.querySelector(`.sh[data-id="${id}"]`);
      strip.scrollTo({ left: to.offsetLeft + to.offsetWidth / 2 - strip.clientWidth / 2, behavior: 'instant' });
      location.hash = '#library';
    }, next);
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library' && !document.querySelector('.pictures'));
    await page.waitForTimeout(400); // whatever the closed page still had to say
    await back();
    const here = await page.evaluate(() => document.querySelector('.sh[data-here]').dataset.id);
    must(here === was || here === next, `you come back to ${here}`);
    if (here !== was) await page.evaluate(id => document.querySelector(`.sh[data-id="${id}"] img`).click(), was);
    await middle(LONG.title);
  });

  await runner.check('one with the title of one you threw away has its own picture, and your graph wears that', async () => {
    const src = () => page.evaluate(() => document.querySelector('.sh[data-here] img').currentSrc);
    const first = await src(),
      lit = await wears();
    must(lit > 30, `it is not worn: ${lit}`);
    await back();
    await middle(LONG.title);
    await page.waitForTimeout(760);
    await page.keyboard.press('Delete');
    await page.waitForFunction(t => ![...document.querySelectorAll('.sh-title')].some(e => e.textContent === t), LONG.title);
    await paints({ ...LONG, colours: { coal: '#200604', moss: '#2c8a5c' }, pane: { colour: 'moss' } });
    await middle(LONG.title);
    must((await src()) !== first, 'it has the address of the old one');
    const green = await wears();
    must(green < 0, `your graph wears the old one still: ${lit}, then ${green}`);
    await back();
  });

  await runner.check('you are told of one that failed while you were elsewhere, and find your wish again', async () => {
    await wishes('a storm');
    await paints(null, library);
    await until('the word of it', () => /reached its limit/.test(document.getElementById('toast').textContent));
    await page.click('#toast button');
    await page.waitForSelector('.pictures[data-ready] .sh-blank[data-here] .sh-failed');
    must((await page.inputValue('.sh-blank input.sh-title')) === 'a storm', 'the wish has gone');
    await page.fill('.sh-blank input.sh-title', '');
  });

  await runner.check('you are told of one that failed while you looked at another picture, and are taken to your wish', async () => {
    await wishes('a frost');
    await paints(null, async () => {
      await page.waitForTimeout(760); // a key soon after another is taken for typing
      await page.keyboard.press('ArrowRight');
      await middle(LONG.title);
    });
    await until('the word of it', () => /reached its limit/.test(document.getElementById('toast').textContent));
    await page.click('#toast button');
    await page.waitForSelector('.sh-blank[data-here] .sh-failed');
    await page.fill('.sh-blank input.sh-title', '');
    const why = await page.evaluate(async () =>
      (await import('/ui/js/mind/compositions.js'))
        .takeIn(new File(['{"graph":"toString","title":"Bad"}'], 'bad.json'))
        .catch(e => e.message),
    );
    must(why === 'That file is not a picture of a graph.', `a file that is none is taken for one: ${why}`);
  });

  await runner.check('arrows go from graph to graph, and the keyboard stays there', async () => {
    const on = () => page.evaluate(() => (document.activeElement.closest('.sh-blank .choice') ? document.activeElement.textContent : null));
    await page.locator('.sh-blank .choice [aria-checked=true]').focus();
    const seen = [await on()];
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(150);
      seen.push(await on());
    }
    must(seen.every(Boolean) && new Set(seen).size === 3, `it is on ${seen}`);
  });
  must(!errors.length, errors.join(' | '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
