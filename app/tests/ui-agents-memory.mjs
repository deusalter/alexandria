#!/usr/bin/env node
// UI test: Agents' memory. Three agents side by side, one claim with what speaks for and against it, your answer to it,
// forgetting and undoing, an agent's arrangement, and letting an agent read you. The archive's own routes answer;
// only the agent itself is a stand-in.
import { authenticateContext, createSampleEpub, startRealServer, launchBrowser, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

try {
  srv = await startRealServer();
  const sent = async (method, route, body) => {
    const res = await fetch(srv.baseUrl + route, {
      method,
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${route}: ${await res.text()}`);
    return res.json();
  };
  const stored = async id => (await sent('GET', '/api/agent-memory')).items.find(c => c.id === id);
  const res = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' },
    body: createSampleEpub(),
  });
  if (!res.ok) throw new Error(`import failed: ${await res.text()}`);

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/\/api\/agents$/, r => r.fulfill({ json: ['claude', 'codex'].map(id => ({ id, installed: true })) }));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`).then(() => page.reload());
  const pause = () => page.waitForTimeout(740); // a key pressed straight after another is taken for typing
  const until = (what, arg) => page.waitForFunction(what, arg);
  // What the archive says comes a moment later, on a slow computer a second or more.
  const shown = n => until(n => document.querySelectorAll('.cl').length === n, n);
  // What is changed here, and not in the page, it has to be told, as the archive tells it.
  const changed = () => page.evaluate(async () => (await import('/ui/js/bus.js')).emit('archive:changed', { changes: [] }));
  // And what the page shows at once reaches the archive a moment later.
  const kept = async (id, is) => {
    for (let i = 0; i < 400; i++) {
      if (is(await stored(id))) return;
      await new Promise(done => setTimeout(done, 50));
    }
    throw new Error(`the archive never heard of it: ${JSON.stringify(await stored(id))}`);
  };

  await runner.check('with nothing kept there is one thing to do, and it says what would be sent before sending it', async () => {
    let asked = 0;
    await page.route(/\/api\/agent-memory\/read$/, r => (asked++, r.abort()));
    await at('agent-memory');
    await page.waitForSelector('.voices[data-empty]');
    await page.waitForSelector('.vc[data-agent=antigravity] .vc-away');
    await page.setViewportSize({ width: 600, height: 800 }); // the narrowest window: the buttons stand apart, each with all of its words
    const all = await page.locator('.vc :is(h2, .big)').evaluateAll(all => all.map(e => ({ ...e.getBoundingClientRect().toJSON(), cut: e.scrollWidth - e.clientWidth })));
    const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
    must(all.length === 5 && all.every((a, i) => a.right <= 600 && a.cut < 2 && all.slice(i + 1).every(b => apart(a, b))), `they lie over each other: ${JSON.stringify(all)}`);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.click('.vc[data-agent=claude] >> text=Let it get to know you');
    must(
      /notes, journal entries and drafts will be sent to Claude Code/.test(await page.textContent('.vc-ask p')),
      'it does not say what is sent',
    );
    await page.click('text=Not now');
    await page.waitForSelector('.vc-ask', { state: 'detached' });
    must(asked === 0, 'something was sent');
    await page.unroute(/\/api\/agent-memory\/read$/);
  });

  // Words that really are in the book.
  const [first, second] = await page.evaluate(async () => {
    const t = await ALEXANDRIA.loadText(ALEXANDRIA.works[0].anchorTexts[0]);
    return t.blocks.filter(b => b.text && b.text.length > 30).map(b => ({ ref: b.id, quote: b.text.split(/(?<=\.)\s/)[0] }));
  });
  must(first && second, 'two passages are needed');
  const add = (agent, claim, sure, more = {}) =>
    sent('POST', '/api/agent-memory', { agent, claim, sure, kind: 'understanding', evidence: [{ ...first, for: true }], ...more }).then(
      r => r.item.id,
    );
  const sure = await add('claude', 'You trust a chart that shows its doubts.', 0.92, {
    evidence: [
      { ...first, for: true },
      { ...second, for: false },
      { note: 'You marked it twice.', for: true },
    ],
  });
  const guess = await add('claude', 'You may be writing about tides.', 0.4);

  await runner.check('while only one of them knows something, the buttons of the others stay in their columns', async () => {
    const three = r => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: true })) });
    await page.route(/\/api\/agents$/, three);
    for (const [place, width] of [['agent-memory', 600], ['agent-memory/claude', 760]]) {
      await at(place);
      await page.waitForSelector('.vc[data-agent=antigravity] .vc-read');
      await page.setViewportSize({ width, height: 800 });
      const all = await page.locator('.vc-read').evaluateAll(all => all.map(e => [e.closest('.vc').getBoundingClientRect().right - e.getBoundingClientRect().right, e.scrollWidth - e.clientWidth]));
      must(all.length === 3 && all.every(([room, cut]) => room >= -0.5 && cut < 2), `at ${width} a button leaves its column: ${JSON.stringify(all)}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.unroute(/\/api\/agents$/, three);
  });

  const other = await add('codex', 'You read letters before treatises.', 0.7);
  const found = await add('codex', 'Benchmarks of 1894', 0.5, {
    kind: 'research',
    summary: 'They were cut above mean high water.',
    evidence: [],
  });

  await runner.check('each agent speaks for itself, louder the surer it is', async () => {
    await at('agent-memory');
    await page.waitForSelector('.cl');
    must((await page.locator('.vc').count()) === 3, 'three agents');
    must((await page.locator('.vc[data-agent=claude] .cl').count()) === 2, 'two claims of Claude');
    const size = id => page.$eval(`.cl[data-id=${id}] .cl-say`, el => parseFloat(getComputedStyle(el).fontSize));
    must((await size(sure)) > (await size(other)) && (await size(other)) > (await size(guess)), 'the sizes do not follow how sure it is');
  });

  await runner.check('the first few have the page to themselves, and more are smaller again', async () => {
    const size = () => page.$eval(`.cl[data-id=${sure}] .cl-say`, el => parseFloat(getComputedStyle(el).fontSize)),
      wide = agent => page.$eval(`.vc[data-agent=${agent}]`, el => el.getBoundingClientRect().width),
      large = await size();
    must((await wide('claude')) > 1.5 * (await wide('antigravity')), 'who has said nothing takes as much room');
    const fifth = await add('codex', 'You read the index first.', 0.6);
    await at('agent-memory');
    await page.waitForSelector(`.cl[data-id=${fifth}]`);
    must((await size()) < 0.7 * large, 'five are as large as four');
    await sent('DELETE', `/api/agent-memory/${fifth}`);
    await at('agent-memory');
    await until(() => document.querySelectorAll('.cl').length === 4);
  });

  await runner.check('one of them comes forward by its name and by [ and ]', async () => {
    const wide = agent => page.$eval(`.vc[data-agent=${agent}]`, el => el.getBoundingClientRect().width);
    await page.click('.vc[data-agent=codex] h2 button');
    await until(() => location.hash === '#agent-memory/codex' && document.querySelector('.voices[data-front="2"]'));
    must((await wide('codex')) > 1.5 * (await wide('claude')), 'it is no wider');
    await pause();
    await page.keyboard.press(']');
    await until(() => location.hash === '#agent-memory/antigravity');
    await pause();
    await page.keyboard.press('[');
    await until(() => location.hash === '#agent-memory/codex');
    await page.click('.vc[data-agent=codex] h2 button');
    await until(() => location.hash === '#agent-memory');
  });

  await runner.check('a claim stands between what speaks for it and against it, and leads to the passage', async () => {
    await page.click(`.cl[data-id=${sure}] .cl-say`);
    await page.waitForSelector('.claim .threads g');
    must(
      (await page.textContent('.cm-side.l q')) === first.quote && (await page.textContent('.cm-side.r q')) === second.quote,
      'wrong sides',
    );
    must((await page.textContent('.cm-side.l .ev-note')) === 'You marked it twice.', 'its own words are missing');
    const own = await page.evaluate(() => {
      const { paddingLeft, borderBottomWidth } = getComputedStyle(document.querySelector('.cm-side.l .ev-note'));
      return [paddingLeft, borderBottomWidth];
    });
    must(own.every(x => x === '0px'), `its own words stand like a field to write in: ${own}`);
    must((await page.locator('.claim .threads g').count()) === 3, 'three threads');
    await page.setViewportSize({ width: 620, height: 900 }); // a narrow window: under the claim
    await page.waitForFunction(() => {
      const [say, l, r] = ['.claim .th-say', '.cm-side.l q', '.cm-side.r q'].map(s => document.querySelector(s).getBoundingClientRect());
      return (
        Math.min(l.top, r.top) > say.bottom && l.width > 90 && r.width > 90 && document.querySelectorAll('.claim .threads g').length === 3
      );
    });
    await page.setViewportSize({ width: 620, height: 420 }); // and one too low for all of it: it scrolls, and nothing lies over anything
    await page.waitForFunction(() => {
      const claim = document.querySelector('.claim'),
        foot = document.querySelector('.cm-mid').getBoundingClientRect().bottom;
      const apart = [...document.querySelectorAll('.ev-of, .ev-note')].every(e => e.getBoundingClientRect().top >= foot - 1);
      claim.scrollTop = claim.scrollHeight;
      const last = Math.max(...[...document.querySelectorAll('.ev-of, .ev-note')].map(e => e.getBoundingClientRect().bottom));
      return apart && claim.scrollHeight > claim.clientHeight + 40 && last <= claim.getBoundingClientRect().bottom + 1;
    });
    const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.claim .th-say p')).fontSize));
    await page.setViewportSize({ width: 1280, height: 800 });
    const usual = await size();
    await page.setViewportSize({ width: 1920, height: 1080 }); // a wide one: a short claim stands large, with room for both sides
    await page.waitForFunction(usual => {
      const p = document.querySelector('.claim .th-say p');
      const [say, l, r] = ['.claim .th-say', '.cm-side.l q', '.cm-side.r q'].map(s => document.querySelector(s).getBoundingClientRect());
      return parseFloat(getComputedStyle(p).fontSize) > usual * 1.3 && l.right < say.left && say.right < r.left && r.right < innerWidth;
    }, usual);
    await page.setViewportSize({ width: 1280, height: 800 });
    must((await page.getAttribute('.cm-side.l a', 'href')).endsWith('?at=' + first.ref), 'it leads elsewhere');
  });

  await runner.check('where it has something from is a link only if that is in your archive', async () => {
    const { note: kept } = await sent('POST', '/api/notes/file', { title: 'A note you have', content: 'Kept.' });
    await page.route(/\/api\/agent-memory(\?|$)/, async r => {
      if (r.request().method() !== 'GET') return r.continue();
      const res = await r.fetch(),
        list = await res.json();
      for (const x of list.items)
        if (x.id === found)
          x.sources = [
            { title: 'A pilot nobody has', year: 1801, ref: 't-a-pilot-nobody-has-1:2' },
            { title: 'Yours', ref: first.ref },
            { title: 'A note you threw away', ref: 'note:Gone/A note you threw away.md' },
            { title: 'A note you have', ref: 'note:' + kept.path },
          ];
      await r.fulfill({ response: res, json: list });
    });
    const gone = page.waitForResponse(r => /\/notes\/file\?path=Gone/.test(r.url()));
    await at('agent-memory/codex/' + found);
    await (await gone).finished();
    await until(() => document.querySelectorAll('.cm-from').length === 4 && document.querySelectorAll('.cm-from a').length === 2);
    const said = await page.locator('.cm-from').evaluateAll(all => all.map(p => [p.textContent, p.querySelectorAll('a').length]));
    must(said[0][0] === 'A pilot nobody has, 1801' && said.map(x => x[1]).join() === '0,1,0,1', JSON.stringify(said));
    const leads = await page.locator('.cm-from a').evaluateAll(all => all.map(a => a.getAttribute('href')));
    must(leads[0].startsWith('#reader/') && leads[1].startsWith('#human-memory/n/'), leads.join());
    await page.unroute(/\/api\/agent-memory(\?|$)/);
    await at('agent-memory');
    await page.click(`.cl[data-id=${sure}] .cl-say`);
    await page.waitForSelector('.claim .threads g');
  });

  await runner.check('you say it is not so in your own words, kept as you typed them, and take it back', async () => {
    await pause();
    await page.keyboard.press('c');
    await page.waitForSelector('.cm-slip textarea');
    await page.keyboard.type('Only  when I drew it.');
    await page.keyboard.press('Enter');
    await until(() => document.querySelector('.cm-mid .cl-reply')?.textContent === 'Only  when I drew it.');
    await kept(sure, c => c?.reply?.stance === 'not-so');
    must((await stored(sure)).reply.text === 'Only  when I drew it.', 'your words were changed');
    await page.click('text=All of it');
    await page.waitForSelector(`.cl[data-id=${sure}][data-status=contested] .cl-reply`);
    await page.click(`.cl[data-id=${guess}] .cl-say`);
    await page.click('text=That is right');
    await page.waitForSelector('.th-acts .on >> text=That is right');
    await kept(guess, c => c?.reply?.stance === 'right');
    await page.click('text=That is right');
    await page.waitForSelector('.th-acts .on', { state: 'detached' });
    await kept(guess, c => c && !c.reply);
  });

  await runner.check('a list read before you answered does not take your answer back', async () => {
    let old;
    const held = new Promise(done => (old = done)),
      list = /\/api\/agent-memory$/;
    let lists = 0;
    await page.route(list, async r => {
      const answer = await r.fetch();
      if (++lists === 1) await held;
      return r.fulfill({ response: answer });
    });
    await changed();
    for (let i = 0; i < 100 && !lists; i++) await page.waitForTimeout(50);
    await page.click('text=That is right');
    await page.waitForSelector('.th-acts .on >> text=That is right');
    await kept(guess, c => c?.reply?.stance === 'right');
    await page.evaluate(() => {
      window.takenBack = false;
      const look = () =>
        (window.takenBack ||= !!document.querySelector('.claim .th-acts') && !document.querySelector('.claim .th-acts .on'));
      new MutationObserver(look).observe(document.getElementById('main'), { childList: true, subtree: true });
    });
    old();
    for (let i = 0; i < 100 && lists < 2; i++) await page.waitForTimeout(50);
    await page.waitForTimeout(200);
    must(lists >= 2, 'the list was not read again');
    must(!(await page.evaluate(() => window.takenBack)), 'your answer was taken back');
    await page.unroute(list);
    await page.click('text=That is right');
    await page.waitForSelector('.th-acts .on', { state: 'detached' });
    await kept(guess, c => c && !c.reply);
  });

  await runner.check('what changed while the list was being read is not missed', async () => {
    await at('agent-memory');
    await page.waitForSelector('.cl');
    const before = await page.locator('.cl').count();
    let free,
      lists = 0;
    const held = new Promise(done => (free = done)),
      list = /\/api\/agent-memory$/;
    await page.route(list, async r => {
      const answer = await r.fetch();
      if (++lists === 1) await held;
      return r.fulfill({ response: answer });
    });
    await changed();
    for (let i = 0; i < 100 && !lists; i++) await page.waitForTimeout(50);
    const id = await add('codex', 'You read at night.', 0.5);
    await changed();
    free();
    await shown(before + 1);
    await page.unroute(list);
    await sent('DELETE', '/api/agent-memory/' + id);
    await at('agent-memory/claude/' + guess);
    await page.waitForSelector('.claim');
  });

  await runner.check('coming to the page reads the memory as it is then, whatever is still on its way', async () => {
    const id = await add('codex', 'You read at night.', 0.5);
    await at('agent-memory/claude/' + guess);
    await page.waitForSelector('.claim');
    let free,
      lists = 0;
    const held = new Promise(done => (free = done)),
      list = /\/api\/agent-memory$/;
    await page.route(list, async r => {
      const answer = await r.fetch();
      if (++lists === 1) await held;
      return r.fulfill({ response: answer });
    });
    await changed();
    for (let i = 0; i < 100 && !lists; i++) await page.waitForTimeout(50);
    // Nobody tells the page of this one.
    await sent('DELETE', '/api/agent-memory/' + id);
    await page.evaluate(() => (location.hash = '#agent-memory'));
    await page.waitForSelector('.voices .cl');
    const before = await page.locator('.cl').count();
    free();
    await shown(before - 1);
    await page.unroute(list);
    await page.evaluate(id => (location.hash = '#agent-memory/claude/' + id), guess);
    await page.waitForSelector('.claim');
  });

  await runner.check('left before the first list has come, the page shows the memory as it is when you come back', async () => {
    const id = await add('codex', 'You read at night.', 0.5),
      held = [],
      list = /\/api\/agent-memory$/;
    await page.goto('about:blank'); // no list of the page before is on its way
    await page.route(list, async r => {
      const answer = await r.fetch();
      if (!held.length) await new Promise(done => held.push(done));
      return r.fulfill({ response: answer }).catch(() => {});
    });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#agent-memory`);
    for (let i = 0; i < 100 && !held.length; i++) await page.waitForTimeout(50);
    must(held.length && !(await page.locator('.cl').count()), 'the first list was not held');
    await page.evaluate(() => (location.hash = '#library'));
    await page.waitForSelector('.page.library');
    // Nobody tells the page of this one either.
    await sent('DELETE', '/api/agent-memory/' + id);
    await page.evaluate(() => (location.hash = '#agent-memory'));
    await page.waitForSelector('.page.minds');
    held.forEach(done => done());
    await page.waitForSelector('.voices .cl');
    must(!(await page.locator('.cl', { hasText: 'You read at night.' }).count()), 'what was forgotten meanwhile is shown');
    await page.unroute(list);
    await page.evaluate(id => (location.hash = '#agent-memory/claude/' + id), guess);
    await page.waitForSelector('.claim');
  });

  await runner.check('answered twice while neither can be kept, a claim goes back to what the archive has', async () => {
    const lost = /\/(reply|restore)$/;
    await page.route(lost, async r => {
      await new Promise(done => setTimeout(done, 300));
      return r.abort();
    });
    // Right, and at once taken back, and right again.
    await page.evaluate(async () => {
      for (let i = 0; i < 3; i++)
        [...document.querySelectorAll('.claim .th-acts button')].find(b => b.textContent === 'That is right').click();
    });
    await page.waitForSelector('.th-acts .on');
    await page.waitForSelector('.th-acts .on', { state: 'detached' });
    await page.waitForTimeout(400);
    must((await page.locator('.th-acts .on').count()) === 0, 'an answer nobody kept is shown');
    must(!(await stored(guess)).reply, 'something was kept after all');
    await page.unroute(lost);
  });

  await runner.check('forgetting goes to the next one, and Undo brings it back', async () => {
    await page.click('text=Forget it');
    await until(id => document.querySelector('.claim')?.dataset.id === id, sure);
    await kept(guess, c => !c);
    await page.click('#toast >> text=Undo');
    await until(id => document.querySelector('.claim')?.dataset.id === id, guess);
    await kept(guess, c => !!c);
  });

  await runner.check('what it wrote besides the claim is there to read', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#agent-memory/codex/cx-r-01`);
    must(/above mean high water/.test(await page.textContent('.cm-more')), 'its summary is missing');
  });

  await runner.check('a claim with no passages stands in the middle', async () => {
    const id = await add('codex', 'You read at night.', 0.5, { kind: 'research', evidence: [] });
    await at('agent-memory/codex/' + id);
    await page.waitForSelector('.cm-mid');
    const off = await page.evaluate(() => {
      const r = document.querySelector('.cm-mid').getBoundingClientRect();
      return Math.abs((r.left + r.right) / 2 - innerWidth / 2);
    });
    must(off < 40, 'it stands ' + Math.round(off) + ' off the middle');
    await sent('DELETE', '/api/agent-memory/' + id);
  });

  await runner.check('a long claim can be read and answered to its end', async () => {
    const id = await add('codex', 'You keep more than you use.', 0.6, {
      kind: 'research',
      summary: Array(3)
        .fill('It is said here at some length, so that it takes several lines on the page before it ends. '.repeat(3))
        .join('\n\n'),
      findings: ['One thing it found.', 'Another thing it found.'],
      evidence: Array.from({ length: 10 }, (_, i) => ({ ...first, for: true, note: String(i) })),
    });
    await sent('PATCH', '/api/agent-memory/' + id, { agent: 'codex', sure: 0.62, note: 'You kept three more in May.' });
    await sent('POST', '/api/agent-memory/' + id + '/reply', { stance: 'contested', text: Array(8).fill('Not all of it.').join('\n') });
    await at('agent-memory/codex/' + id);
    const inSight = sel =>
      page.evaluate(sel => {
        const e = document.querySelector(sel);
        e.scrollIntoView({ block: 'nearest' });
        const r = e.getBoundingClientRect(),
          c = document.querySelector('.claim').getBoundingClientRect();
        return r.top >= c.top - 1 && r.bottom <= c.bottom + 1;
      }, sel);
    await page.click('text=6 more');
    must((await page.locator('.cm-side.l .ev-of').count()) === 10, 'not all are shown');
    must(await inSight('.cm-side.l .ev-of:last-child .ev-title'), 'the last passage cannot be reached');
    must(await inSight('.cm-mid .th-by'), 'its name cannot be reached');
    must(await inSight('.cm-mid .th-acts'), 'it cannot be answered');
    must((await page.textContent('.cm-mid .th-acts .on')) === 'Not so', 'what you said is not shown');
    await page.click('.cm-sure button');
    must((await page.locator('.cm-why').textContent()) === 'You kept three more in May.', 'it does not say what changed its mind, and only that');
    await page.click('.th-acts >> text=Not so');
    await page.waitForSelector('.cm-slip textarea');
    must(await inSight('.cm-slip .th-acts'), 'your answer cannot be saved');
    await page.fill('.cm-slip textarea', '');
    await page.click('text=Save');
    await kept(id, c => c && !c.reply);
    await sent('DELETE', '/api/agent-memory/' + id);
    await changed();
  });

  await runner.check('an agent’s arrangement is followed until you choose yourself', async () => {
    await page.evaluate(() => (location.hash = '#agent-memory'));
    await page.waitForSelector('.voices .cl');
    await page.evaluate(() =>
      window.alexandria.direct([
        {
          agent: 'claude-code',
          verb: 'list.arrange',
          target: { surface: 'agent-memory' },
          params: { agent: 'codex', group: 'research' },
          reason: 'Research first.',
        },
      ]),
    );
    await page.waitForSelector('.voices[data-front="2"]');
    await shown(1); // only the research
    // It holds when the memory changes under it.
    const id = await add('codex', 'You read at night.', 0.5, { kind: 'research' });
    await changed();
    await shown(2);
    must(await page.isVisible('.voices[data-front="2"]'), 'the arrangement went when the memory changed');
    await sent('DELETE', '/api/agent-memory/' + id);
    await changed();
    await shown(1);
    await page.click('.vc[data-agent=claude] h2 button');
    await page.waitForSelector('.voices[data-front="1"]');
    await shown(4); // the arrangement has ended
  });

  await runner.check('an agent reads you when you say so, and what it says is there as it comes', async () => {
    const item = { ...(await stored(guess)), id: 'cl-u-77', claim: 'You date every note.', sure: 0.9 };
    let body = null;
    // The server keeps what an agent says, so it is there when the page asks again.
    await page.route(/\/api\/agent-memory$/, async r => {
      const answer = await r.fetch(),
        got = await answer.json();
      if (body) got.items.push(item);
      return r.fulfill({ response: answer, json: got });
    });
    await page.route(/\/api\/agent-memory\/read$/, r => {
      body = r.request().postDataJSON();
      const frames = [
        ['reading', { title: 'A note' }],
        ['claim', { item }],
        ['done', { added: 1 }],
      ];
      return r.fulfill({
        contentType: 'text/event-stream',
        body: frames.map(([k, d]) => `event: ${k}\ndata: ${JSON.stringify(d)}\n\n`).join(''),
      });
    });
    await page.click('.vc[data-agent=claude] >> text=Let it look again');
    await page.click('text=Send them');
    await page.waitForSelector('.cl[data-id=cl-u-77]');
    must(body.agent === 'claude', 'another agent was asked');
    await page.waitForSelector('.vc-reading', { state: 'detached' });
    await page.unrouteAll({ behavior: 'ignoreErrors' }); // the list may be on its way again
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) {
    for (const c of browser.contexts()) for (const p of c.pages()) await p.unrouteAll({ behavior: 'ignoreErrors' });
    await browser.close();
  }
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
