#!/usr/bin/env node
// UI test: asking. From words on a page, answered beside them; a second agent who has not seen the first answer;
// what divides them; a reply; stopping, failing and trying again; closing, coming back; and a place with no margin.
// The archive's own conversations answer; only the agents' words are recorded ones.
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { addMemoryEntry, getMemoryEntry } from '../server/memory/index.mjs';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, lettersApart, waitForCondition, nav } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null,
  browser = null,
  agents = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

/* The server's own conversations, on a second port (hence bypassCSP), with recorded words in place of the agents': `next` says what comes.
   next.after is waited for first, next.hold keeps an answer open, next.mute keeps it from its first word, next.fail ends it. */
const asked = [];
let next = {},
  slow = 0, // how often a conversation is still taken by the answer you have just stopped
  stopDelay = 0; // artificial delay (ms) before /stop replies, to exercise slow-Stop races
const words = async ({ prompt, onDelta, signal }) => {
  if (prompt.includes('Compare their two answers')) return JSON.stringify({ crux: next.crux || null });
  const text = next.text || 'An answer.';
  await next.after;
  if (next.mute) await new Promise((done, no) => signal.addEventListener('abort', () => no(new Error('stopped'))));
  if (next.fail) throw new Error(next.fail);
  onDelta(text.slice(0, text.length / 2));
  if (next.hold) await new Promise(done => signal.addEventListener('abort', done));
  onDelta(text.slice(text.length / 2));
};
const start = () =>
  new Promise(resolve => {
    agents = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
      const [, name, stops] = /\/api\/answers\/([\w-]+)(\/stop)?$/.exec(req.url) || [];
      if (stops) {
        const result = stopAnswer(srv.archiveDir, name);
        const reply = () => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
        if (stopDelay > 0) setTimeout(reply, stopDelay);
        else reply();
        return;
      }
      if (name) return hearAnswer(srv.archiveDir, name, res) || res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"That answer is not being given now."}');
      // Only who writes an answer knows that it is still coming.
      if (req.method === 'GET')
        return getConversation(srv.archiveDir, path.basename(req.url)).then(c => withMemory(srv.archiveDir, c)).then(conversation =>
          res.writeHead(conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ conversation })),
        );
      let raw = '';
      req.on('data', c => (raw += c));
      req.on('end', () => {
        const q = JSON.parse(raw);
        if (slow > 0) {
          slow--;
          return res
            .writeHead(409, { 'Content-Type': 'application/json' })
            .end('{"error":"This conversation already has an answer in progress. Stop it first."}');
        }
        asked.push(q);
        if (next.hideStarted) {
          const origWrite = res.write.bind(res);
          res.write = (chunk, ...rest) => {
            if (typeof chunk === 'string' && chunk.startsWith('event: started\n')) return true;
            return origWrite(chunk, ...rest);
          };
        }
        handleSummon(req, res, srv.archiveDir, q, { runner: words });
      });
    }).listen(0, '127.0.0.1', () => resolve(agents.address().port));
  });
const LONG = '\n\nEvery line of it was drawn by a hand that had grown used to the shore.'.repeat(40);
/** The archive's own server writes conversations itself; here it is made to look at what the stand-in wrote. */
const lookAgain = () =>
  fetch(`${srv.baseUrl}/api/summon`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: '{}' });
const kept = id => JSON.parse(fs.readFileSync(path.join(srv.archiveDir, 'summons', id + '.json'), 'utf8'));

try {
  const [port, startedSrv, startedBrowser] = await Promise.all([start(), startRealServer(), launchBrowser()]);
  srv = startedSrv;
  browser = startedBrowser;
  const res = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' },
    body: createSampleEpub(),
  });
  if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', bypassCSP: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  await ctx.addInitScript(port => {
    const real = window.fetch;
    window.fetch = (url, o) => {
      const [, kept] = ((!o?.method || o.method === 'GET') && /(\/api\/conversations\/s-\d+)$/.exec(url)) || /(\/api\/answers\/(?!left$).+)$/.exec(url) || [];
      return real(kept ? `http://127.0.0.1:${port}${kept}` : String(url).endsWith('/api/summon') ? `http://127.0.0.1:${port}/` : url, o);
    };
  }, port);
  let here = ['claude', 'codex'];
  await page.route('**/api/agents', r =>
    r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: here.includes(id) })) }),
  );
  // While words are on their way to the disk the page asks before it is left, and stays: then it is tried once more.
  const at = async place => {
    const url = `${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`;
    if (page.url().startsWith(srv.baseUrl)) {
      await page.goto('about:blank').catch(() => page.waitForTimeout(1500).then(() => page.goto('about:blank')));
    }
    await page.goto(url);
  };
  const book = await (async () => {
    await at('library');
    await page.waitForFunction(() => window.ALEXANDRIA?.works.length);
    return page.evaluate(() => ({ work: ALEXANDRIA.works[0].id, title: ALEXANDRIA.works[0].title, text: ALEXANDRIA.texts[0].id }));
  })();
  const line = page.locator('.dl-line'),
    slip = page.locator('.margin.left .dlg');
  const ask = async words => {
    await line.fill(words);
    await line.press('Enter');
  };
  const rests = () => page.waitForFunction(() => document.querySelector('.dl-form') && !document.querySelector('.dl-form').hidden);
  /** Something else was written to the archive, and it has been read again. */
  const news = () => page.evaluate(async () => (await import('/ui/js/state.js')).state.place.follow());
  const wordsOf = () => page.locator('.dl-a .ans-body').allInnerTexts();

  await at('reader/' + book.text);
  await page.waitForSelector('[data-block]');
  // Before any other question has marked these words.
  await runner.check('words that begin or end within the small capitals of a chapter are marked, and the page is as it was when the question is closed', async () => {
    const was = await page.evaluate(() => document.querySelector('.book .led').closest('[data-block]').innerHTML);
    for (const [from, to] of [[0, 9], [6, 60]]) {
      const words = await page.evaluate(async ([from, to]) => {
        const { rangeOf } = await import('/ui/reader/offsets.js'), el = document.querySelector('.book .led').closest('[data-block]');
        document.querySelector('.reader .column').focus();
        getSelection().removeAllRanges();
        getSelection().addRange(rangeOf(el, from, to));
        return el._text.slice(from, to);
      }, [from, to]);
      await lettersApart(page); // a letter pressed at once would be taken for typing
      await page.keyboard.press('@');
      await slip.waitFor();
      const marked = await page.evaluate(() => [...document.querySelectorAll('.asked')].map((e) => e.textContent).join('').replaceAll('\u00AD', '')), all = (t) => t.replace(/\s+/g, '');   // in one piece, or in several
      must(all(marked) === all(words), `marked: ${JSON.stringify([words, marked])}`);
      await page.keyboard.press('Escape');
      await slip.waitFor({ state: 'detached' });
      const now = await page.evaluate(() => document.querySelector('.book .led').closest('[data-block]').innerHTML);
      must(now === was, `the page is another: ${JSON.stringify([was, now])}`);
    }
  });
  await at('reader/' + book.text);
  await page.waitForSelector('[data-block]');
  const quote = await page.evaluate(() => {
    const block = [...document.querySelectorAll('p[data-block], [data-block]')].find(b => b.textContent.length > 60);
    const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walk.nextNode()) && node.data.trim().length < 40);
    const r = document.createRange();
    r.setStart(node, 0);
    r.setEnd(node, Math.min(node.length, 120)); // long enough to run over a line, which is held together by spaces of its own
    getSelection().addRange(r);
    return r.toString().replaceAll('\u00AD', '').replaceAll('\u00A0', ' ').trim();
  });

  await runner.check('a question about words is answered beside them, and says which words', async () => {
    next = { text: 'It says that a coast is a decision.' };
    await page.keyboard.press('@');
    await page.waitForSelector('.margin.left .dl-who button');
    must((await page.locator('.dl-who button').allTextContents()).join() === 'Claude Code,Codex,Both', 'the agents on this computer');
    await ask('What is this about?');
    await page.waitForFunction(() => document.querySelector('.dl-a .ans-body')?.innerText.includes('a coast is a decision'));
    await rests();
    const q = asked.at(-1);
    must(q.agent === 'claude' && q.prompt === 'What is this about?' && !q.threadId, `sent ${JSON.stringify(q)}`);
    must(q.anchor.chosen && q.anchor.quote.trim() === quote && q.anchor.block && q.anchor.blockRefs?.[0] === q.anchor.block && q.anchor.textId === book.text, `anchor ${JSON.stringify(q.anchor)}`);
    must((await page.locator('.asked').textContent()).replaceAll('\u00AD', '').replaceAll('\u00A0', ' ').trim() === quote, 'the words are not marked');
    const near = await page.evaluate(() => {
      const dlg = document.querySelector('.dlg').getBoundingClientRect();
      const asked = document.querySelector('.asked').getBoundingClientRect();
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      const topGap = Math.abs(dlg.top - asked.top);
      const roseForFoot = Boolean(foot && foot.height > 0 && dlg.bottom <= foot.top && dlg.top <= asked.top + 40 && dlg.bottom >= asked.bottom - 10);
      return { topGap: Math.round(topGap), roseForFoot, dlgTop: Math.round(dlg.top), dlgBot: Math.round(dlg.bottom), askedTop: Math.round(asked.top), footTop: foot && Math.round(foot.top) };
    });
    must(near.topGap < 40 || near.roseForFoot, `the slip stands ${near.topGap} px from the words (${JSON.stringify(near)})`);
  });

  await runner.check('in every theme the words you ask about are marked, with an agent or without one, and what is said ends where a note does', async () => {
    const themes = fs.readdirSync(new URL('../ui/themes/', import.meta.url), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    const wrong = await page.evaluate(themes => {
      const root = document.documentElement, was = root.dataset.theme, mark = document.querySelector('.asked'), agent = mark.dataset.agent;
      const slip = document.querySelector('.margin.left .dlg'), note = Object.assign(document.createElement('div'), { className: 'gloss mk-agent', textContent: 'A note' }), out = [];
      note.dataset.agent = agent;
      slip.before(note);
      for (const theme of themes) {
        root.dataset.theme = theme;
        for (const by of ['', 'claude', 'codex', 'antigravity']) {
          if (by) mark.dataset.agent = by; else delete mark.dataset.agent;
          const s = getComputedStyle(mark);
          if (s.textDecorationLine === 'none' && s.backgroundImage === 'none') out.push(`${theme}: no mark, ${by || 'no agent'}`);
        }
        const over = Math.round(slip.getBoundingClientRect().right - note.getBoundingClientRect().right);
        if (over > 0) out.push(`${theme}: ${over} px beyond a note`);
      }
      note.remove();
      mark.dataset.agent = agent;
      root.dataset.theme = was;
      return out;
    }, themes);
    must(!wrong.length, wrong.join('; '));
  });

  /** Closed to its few words in the margin and opened again, with what the server has kept of it read. */
  const reopen = async meanwhile => {
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
    await meanwhile?.();
    const read = page.waitForResponse('**/api/conversations/*');
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    await (await read).finished();
    await page.evaluate(() => new Promise(done => setTimeout(done))); // and the page has seen it
  };
  await runner.check('a second agent answers the same question unseen, and what divides them is said', async () => {
    next = { fail: 'Codex is signed out.' };
    await page.click('.dl-foot >> text=Codex too');
    await page.waitForSelector('.dl-failed');
    const q = asked.at(-1);
    must(q.agent === 'codex' && q.blind === true && !q.prompt && q.threadId, `sent ${JSON.stringify(q)}`);
    await reopen();
    must((await line.inputValue()) === '', 'a question that has an answer is in the field again: ' + (await line.inputValue()));
    next = { text: 'It says that a coast is a habit.' + LONG, crux: 'A decision, or a habit?' };
    await page.click('.dl-again button');
    await page.waitForSelector('.dl-crux');
    must(asked.at(-1).retry === true && asked.at(-1).blind === true, 'tried again, it is no longer unseen');
    must((await wordsOf()).length === 2 && (await page.textContent('.dl-crux')) === 'A decision, or a habit?', 'two answers and the crux');
  });

  await runner.check('opened out, the two answers face each other; Esc puts the page back', async () => {
    await page.click('.dl-foot >> text=Open out');
    const sides = await page.locator('.dl-side').allInnerTexts();
    must(/decision/.test(sides[0]) && /habit/.test(sides[1]), `facing: ${sides}`);
    const off = await page.evaluate(() =>
      ['.dl-asked', '.dl-between > .dl-crux', '.dl-line'].filter(s => {
        const r = document.querySelector('.dl-apart ' + s).getBoundingClientRect();
        return r.top < 0 || r.bottom > innerHeight;
      }),
    );
    must(!off.length, `beside a long answer, out of sight: ${off}`);
    const under = () => page.evaluate(() => getComputedStyle(document.querySelector('#main > :not(.dl-out)')).visibility);
    must((await under()) === 'hidden', 'the page under it still shows and takes the keyboard');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-out', { state: 'detached' });
    must((await under()) === 'visible', 'the page is back');
    await slip.waitFor();
  });

  await runner.check('a reply goes on with the conversation, and what came before folds to a line that opens', async () => {
    next = { text: 'In the second chapter.' };
    await page.click('.dl-foot >> text=Open out'); // asked on from there, the answer comes in sight
    await ask('@claude Where?');
    await page.waitForFunction(() => /second chapter/.test(document.querySelector('.dl-spread .dl-said')?.innerText || ''));
    await rests();
    // Make sure the server's corpus index holds this earlier turn before the next exchange runs.
    await lookAgain();
    await page.evaluate(async () => (await import('/ui/js/archive.js')).refresh());
    await page.keyboard.press('Escape');
    await slip.waitFor();
    // Same-frame Escape during a full redraw while opened out lands cleanly on the margin slip (neither closing both nor staying opened out).
    await page.click('.dl-foot >> text=Open out');
    await page.waitForSelector('.dl-out');
    await page.evaluate(async () => {
      const { redraw } = await import('/ui/js/router.js');
      redraw({ keepScroll: false });
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    await slip.waitFor();
    must((await page.locator('.dl-out').count()) === 0, 'opened-out leaf stayed open after same-frame redraw + Esc');
    // A redraw while opened out keeps the opened-out leaf open so a subsequent Esc returns to the margin slip instead of closing both.
    await page.click('.dl-foot >> text=Open out');
    await page.waitForSelector('.dl-out');
    await page.evaluate(async () => {
      const { redraw } = await import('/ui/js/router.js');
      redraw({ keepScroll: false });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await page.waitForSelector('.dl-out');
    await page.keyboard.press('Escape');
    await slip.waitFor();
    must((await page.locator('.dl-out').count()) === 0, 'opened-out leaf stayed open after post-redraw Esc');
    must(
      asked.at(-1).threadId === asked.at(-2).threadId && asked.at(-1).agent === 'claude' && asked.at(-1).prompt === 'Where?',
      'the follow-up',
    );
    must(
      (await wordsOf()).length === 1 && (await page.textContent('.dl-fold')) === 'What is this about?',
      'the first exchange is not folded',
    );
    await page.click('.dl-fold');
    must((await wordsOf()).length === 3, 'the fold does not open');
    await page.click('.dl-foot >> text=Open out');
    await page.waitForSelector('.dl-spread .leaf .lf-words');
    must((await page.locator('.lf-words').innerText()).startsWith(quote), 'the leaf does not hold the words');
    const tied = () =>
      page.waitForFunction(() => {
        const at = s => document.querySelector(s)?.getBoundingClientRect(),
          [dot, words, answer] = ['.dl-spread > .threads circle', '.lf-words > span', '.dl-talk .dl-a:last-of-type'].map(at);
        return dot && answer && dot.top > words.top - 4 && dot.top < words.bottom + 4 && answer.bottom <= innerHeight;
      });
    await tied();
    await page.setViewportSize({ width: 640, height: 900 }); // the conversation goes under the page, and is not lost
    await page.waitForFunction(() => {
      const [leaf, talk] = ['.dl-spread .leaf', '.dl-talk'].map(s => document.querySelector(s).getBoundingClientRect());
      return leaf.bottom <= talk.top && document.querySelector('.dl-talk .dlg .dl-line');
    });
    await tied();
    await page.setViewportSize({ width: 1280, height: 800 });
    await tied();
    await page.keyboard.press('Escape');
    await slip.waitFor();
  });

  await runner.check('while you write, Ctrl K and the keys held with Alt answer as in any field, and the page keeps its own', async () => {
    const line = page.locator('.dlg .dl-line'), writing = () => page.evaluate(() => document.activeElement.matches('.dlg .dl-line'));
    await line.fill('Not sent yet');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder input');
    await page.keyboard.press('Escape');
    must((await writing()) && (await line.inputValue()) === 'Not sent yet', 'Search does not give the line back');
    const light = () => page.evaluate(() => document.documentElement.dataset.light), was = await light();
    for (const turn of [x => x !== was, x => x === was]) {
      await page.keyboard.press('Alt+d');
      for (const end = Date.now() + 5000; !turn(await light()); ) {
        must(Date.now() < end, 'the light is the same');
        await page.waitForTimeout(50);
      }
    }
    await page.keyboard.press('Alt+n'); // a note of the Reader's
    must((await writing()) && (await line.inputValue()) === 'Not sent yet', 'you were taken from your line');
    // What agents have changed opens over the question, so the first Esc closes that and gives you your line back.
    await page.keyboard.press('Alt+h');
    await page.waitForFunction(() => document.activeElement.closest('#hand:not([hidden])'));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('hand').hidden);
    must((await line.count()) === 1 && (await writing()) && (await line.inputValue()) === 'Not sent yet', 'Esc closed the question under it, or did not give the line back');
    await line.fill('');
  });

  let letCome;
  await runner.check('Escape puts a running answer away while it goes on; Stop stops it and keeps what had come; trying again asks for that turn', async () => {
    next = {
      text: 'It begins at the harbour, where the first mark was cut into the stone, and it goes on from there to the open sea.',
      hold: true,
    };
    await ask('And then?');
    await page.waitForFunction(() => /It begins/.test(document.querySelector('.dl-said').innerText));
    // Escape closes the panel into the margin without stopping the running answer.
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
    await page.waitForFunction(() => /answering/i.test(document.querySelector('.margin.left .gloss .who')?.innerText || ''));
    await page.locator('.margin.left .gloss .gloss-toggle').click();
    await slip.waitFor();
    await page.waitForSelector('.dl-foot >> text=Stop');
    await page.click('.dl-foot >> text=Stop');
    await rests();
    must((await wordsOf()).at(-1).includes('It begins'), 'what had come is gone');
    // The archive's list has an answer only once it is whole. Read again because of something else, it does not take this one away.
    await reopen(async () => {
      await lookAgain();
      await page.evaluate(async () => (await import('/ui/js/archive.js')).refresh());
      await news();
      must(/It begins/.test(await page.locator('.margin.left .gloss').innerText()), 'stopped and closed, it goes from the margin with the next news');
    });
    next = { text: 'It goes out with the tide.', hold: true };
    await page.click('.dl-again button');
    await page.waitForFunction(() => /It goes out/.test(document.querySelector('.dl-said').innerText));
    await page.click('.dl-foot >> text=Stop');
    await rests();
    must((await slip.count()) === 1, 'Stop closes it instead of stopping the answer');
    next = { fail: 'Codex is signed out.' };
    slow = 2;
    await page.click('.dl-again button');
    await page.waitForSelector('.dl-failed');
    must(asked.at(-1).retry === true && asked.at(-1).retryTurnId, `retry: ${JSON.stringify(asked.at(-1))}`);
    must((await page.textContent('.dl-failed')) === 'Codex is signed out.', 'the reason is not said');
    must(/It goes out/.test(await page.innerText('.dl-said')), 'what it had said before is gone');
    // The archive is slow to be read again: that must not matter when you open it again at once.
    const slowly = new Promise(done => (letCome = done)), wait = async r => { await slowly; await r.continue().catch(() => {}); };
    for (const url of ['**/api/corpus.js*', '**/api/conversations/*']) await page.route(url, wait);
    next = { text: 'It goes on.' };
    await page.click('.dl-again button');
    await page.waitForFunction(() => /It goes on/.test(document.querySelector('.dl-said').innerText));
    await rests();
  });

  await runner.check('closed, it stays in the margin in a few words; words not sent are kept; it opens right the first time even with refresh and full fetch held back', async () => {
    try {
      await line.fill('Half a thought');
      await page.keyboard.press('Escape');
      const gloss = page.locator('.margin.left .gloss');
      await gloss.waitFor();
      must((await slip.count()) === 0 && /It goes on/.test(await gloss.innerText()), 'the gloss');
      await gloss.locator('button').click();
      await slip.waitFor();
      const opened = await page.locator('.margin.left .dl-said').innerText();
      must(
        /And then\?/.test(opened) && /It goes on\./.test(opened),
        `opened with older turns while corpus refresh and /api/conversations/* were held back: ${opened}`,
      );
      must((await gloss.count()) === 0 && (await wordsOf()).length > 0, 'it did not open where it was');
      letCome();
      for (const url of ['**/api/corpus.js*', '**/api/conversations/*']) await page.unroute(url);
      await page.keyboard.press('Escape');
      await lettersApart(page); // a letter pressed at once would be taken for typing
      await page.keyboard.press('@');
      must((await line.inputValue()) === 'Half a thought', 'the words you had not sent are gone');
      await line.fill('');
      await page.keyboard.press('Escape');
    } finally {
      if (letCome) { letCome(); letCome = null; }
      for (const url of ['**/api/corpus.js*', '**/api/conversations/*']) await page.unroute(url).catch(() => {});
    }
  });

  await runner.check('a new theme leaves the dialogue open where it was, though the Reader has written its address meanwhile', async () => {
    const address = hash => page.evaluate(async to => (await import('/ui/js/router.js')).replace(to), hash);
    await address('#reader');
    // On a busy computer the list of conversations is older than the margin, and what the server has kept comes late.
    await page.evaluate(() => window.ALEXANDRIA.summons.forEach(s => s.followups?.splice(1)));
    await news();
    must(/It goes on/.test(await page.locator('.margin.left .gloss').innerText()), 'an older copy takes the place of the last answer');
    let kept = () => {};
    const late = new Promise(done => (kept = done)),
      hold = async route => (await late, await route.continue().catch(() => {}));
    await page.route('**/api/conversations/*', hold);
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    await address('#reader/' + book.text);
    const before = await page.locator('.dl-said').innerText();
    kept();
    await page.unroute('**/api/conversations/*', hold);
    must(/It goes on/.test(before), 'the last answer is not there at once');
    await page.evaluate(async () => (await import('/ui/js/themes.js')).toggleLight());
    const back = () => page.evaluate(async () => (await import('/ui/js/ask.js')).askOpen());
    for (let i = 0; i < 250 && !(await back()); i++) await page.waitForTimeout(20);
    const after = await page.locator('.margin.left .dl-said').innerText();
    must(after === before, 'it says something else: ' + JSON.stringify([before, after]));
    must((await page.locator('.asked').count()) === 1, 'the words are marked twice');
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
    must((await page.locator('.asked').count()) === 1, 'the words of a conversation in the margin stay marked, once');
  });

  await runner.check('opened another day, the whole conversation is there', async () => {
    await lookAgain();
    await page.reload();
    const gloss = page.locator('.margin.left .gloss');
    must(/It goes on/.test(await gloss.innerText()), 'the last answer is not in the margin');
    await gloss.locator('button').click();
    await page.waitForFunction(() => document.querySelectorAll('.dl-said .dl-fold').length === 2);
    must((await page.locator('.dl-fold').first().innerText()) === 'What is this about?', 'the first question');
    await page.keyboard.press('Escape');
  });

  await runner.check('what you go on with is not taken back by an older copy that comes late', async () => {
    let release = () => {};
    const late = new Promise(done => (release = done)),
      hold = async route => {
        const old = await route.fetch();
        await late;
        await route.fulfill({ response: old }).catch(() => {});
      };
    await page.route('**/api/conversations/*', hold);
    try {
      await page.locator('.margin.left .gloss button').click();
      await slip.waitFor();
      next = { text: 'Still here.' };
      await ask('Are you there?');
      await page.waitForFunction(() => /Still here/.test(document.querySelector('.dl-said').innerText));
      await rests();
      const read = page.waitForResponse('**/api/conversations/*');
      release();
      await (await read).finished();
      await page.evaluate(() => new Promise(done => setTimeout(done)));
      must(/Still here/.test(await page.locator('.dl-said').innerText()), 'the last answer has gone');
    } finally {
      release();
      await page.unroute('**/api/conversations/*', hold);
    }
    await page.keyboard.press('Escape');
  });

  const card = async () => { await page.locator('.margin.left .gloss button').click(); await slip.waitFor(); };
  const comes = what => page.waitForFunction(what => document.querySelector('.dl-said')?.innerText.includes(what), what);
  await runner.check('a reply that was refused can be tried again: it is that one which is asked', async () => {
    await card();
    slow = 1;
    next = { text: 'It was only the wind.' };
    await ask('Who knocked?');
    await page.waitForSelector('.dl-failed');
    await page.click('.dl-again button');
    await comes('It was only the wind.');
    await rests();
    must(asked.at(-1).prompt === 'Who knocked?' && !asked.at(-1).retry, 'it asked ' + JSON.stringify(asked.at(-1)));
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
  });

  await runner.check('a reply that was refused stays to be tried again when you ask something else, and closing gives its words back', async () => {
    const said = () => page.locator('.dl-said').innerText();
    await card();
    slow = 1;
    await ask('Is the bell his?');
    await page.waitForSelector('.dl-failed');
    next = { text: 'He walked along the quay.' };
    await ask('Where did he walk?');
    await comes('along the quay');
    await rests();
    must(/Is the bell his\?[^]*Where did he walk\?/.test(await said()), 'what was refused is gone: ' + (await said()));
    must((await page.locator('.dl-failed').count()) === 1, 'it does not say why');
    next = { text: 'It belongs to the harbour.' };
    await page.click('.dl-again button');
    await comes('belongs to the harbour');
    await rests();
    must(asked.at(-1).prompt === 'Is the bell his?' && !asked.at(-1).retry, 'it asked ' + JSON.stringify(asked.at(-1)));
    must((await page.locator('.dl-q').last().innerText()) === 'Is the bell his?', 'it does not stand last');
    must(!(await page.locator('.dl-again').count()), 'it can still be tried again');

    slow = 1;
    await ask('And the lamp?');
    await page.waitForSelector('.dl-failed');
    next = { text: 'The rope is new.' };
    await ask('And the rope?');
    await comes('The rope is new.');
    await rests();
    await line.fill('Half a thought');
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
    await card();
    must((await line.inputValue()) === 'And the lamp?\nHalf a thought', 'your words are gone: ' + (await line.inputValue()));
    must(!/the lamp/.test(await said()), 'it stands there as if it had been asked');
    await line.fill('');
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
  });

  await runner.check('a reply refused because an answer is coming in another window is yours again once that has come, though the server failed for a moment', async () => {
    const id = asked.at(-1).threadId;
    let end, release, failing = 2;
    next = { text: 'Somebody asked this elsewhere, and here is what was said.', after: new Promise(done => (end = done)) };
    const held = new Promise(done => (release = done));
    const hold = async route => { await held; await (failing-- > 0 ? route.fulfill({ status: 500, headers: { 'Access-Control-Allow-Origin': '*' }, json: { error: 'Not now.' } }) : route.continue()).catch(() => {}); };
    const elsewhere = fetch(`http://127.0.0.1:${port}/api/summon`, { method: 'POST', body: JSON.stringify({ agent: 'claude', prompt: 'And from elsewhere?', threadId: id, place: 'reader' }) }).then(r => r.text());
    try {
      for (let i = 0; i < 250 && kept(id).turns.at(-1).status !== 'streaming'; i++) await page.waitForTimeout(20);
      await page.route('**/api/conversations/*', hold);
      await card();
      await ask('These are my own words.');
      await page.waitForSelector('.dl-failed');
      release();
      await page.waitForSelector('.dl-foot >> text=Stop');
      must(!/my own words/.test(await page.locator('.dl-said').innerText()), 'it stands there as if it had been asked');
      end();
      await comes('here is what was said.');
      await rests();
      must((await line.inputValue()) === 'These are my own words.', 'your words are gone: ' + (await line.inputValue()));
    } finally {
      release();
      end();
      await elsewhere;
      await page.unroute('**/api/conversations/*', hold);
    }
    await line.fill('');
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
  });

  await runner.check('reopening while a follow-up is still answering restores it via whole(), and a refused follow-up is not kept', async () => {
    // 1. A follow-up refused by the server before recording must not linger in A.summons on reopen.
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    slow = 1;
    await ask('Should not stay.');
    await page.waitForSelector('.dl-failed');
    await page.keyboard.press('Escape');
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    // It opens with what you saw last and is put right as soon as the archive has answered.
    const said = page.locator('.margin.left .dl-said');
    await said.filter({ hasNotText: 'Should not stay' }).waitFor().catch(async () => {
      must(false, `refused follow-up stayed in reopened thread: ${await said.innerText()}`);
    });
    must((await line.inputValue()) === 'Should not stay.', 'the words that were refused are gone');

    // 2. Closing with × while a follow-up is answering, going to Library, and returning restores the live turn and Stop.
    let finishLive;
    next = { text: 'Still coming from the server.', after: new Promise(done => (finishLive = done)) };
    await ask('Wait for this?');
    await page.waitForSelector('.dl-foot >> text=Stop');
    await page.click('.dlg .dl-close');
    await page.waitForSelector('.margin.left .gloss');
    await nav.place(page, '#library');
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    await nav.place(page, '#reader');
    await page.waitForSelector('.margin.left .gloss button');
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    await page.waitForFunction(() => /Wait for this\?/.test(document.querySelector('.margin.left .dl-said')?.innerText || ''));
    await page.waitForSelector('.dl-foot >> text=Stop');
    finishLive();
    const says = (words, does = true) =>
      page.waitForFunction(([w, does]) => document.querySelector('.margin.left .dl-said')?.innerText.includes(w) === does, [words, does]).catch(async () => {
        must(false, `“${words}” ${does ? 'does not come' : 'is still there'}: ${await page.locator('.dlg').allInnerTexts()} ${JSON.stringify(asked.at(-1)).slice(0, 300)}`);
      });
    await says('Still coming from the server.'); // it comes where you opened it again
    await rests();

    // 3. Opened again while it answers, it can be stopped, and it stays stopped while the archive does not know it yet.
    //    One that was refused before it stands here and not in the archive.
    slow = 1;
    await ask('This is refused.');
    await page.waitForSelector('.dl-failed');
    next = { text: 'It begins once more at the harbour, and would go on for a long while from there.', hold: true };
    await ask('And this one?');
    await says('It begins once more');
    await page.click('.dlg .dl-close');
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    await page.click('.dl-foot >> text=Stop');
    await rests();
    await page.waitForSelector('.dl-again');
    await page.click('.dlg .dl-close');
    const c = kept(asked.at(-1).threadId);
    let turns = c.turns.map((t, i) => (i === c.turns.length - 1 ? { ...t, status: 'streaming' } : t)),
      reads = 0;
    await page.route('**/api/conversations/*', r => (reads++, r.fulfill({ json: { conversation: { ...c, turns } } })));
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    for (const end = Date.now() + 20000; reads < 2 && Date.now() < end; ) await page.waitForTimeout(25);
    must(reads > 1, 'it is not looked at again');
    must((await page.locator('.dl-again').count()) === 1, 'an answer you stopped is said to be coming');
    await page.click('.dlg .dl-close');
    // Nor when you have been somewhere else, and the margin has only what the archive says of it.
    await nav.place(page, '#library');
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    await nav.place(page, '#reader');
    reads = 0;
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    for (const end = Date.now() + 20000; reads < 2 && Date.now() < end; ) await page.waitForTimeout(25);
    must((await page.locator('.dl-again').count()) === 1, 'come back to, an answer you stopped is said to be coming');
    must(/It begins once more/.test(await page.locator('.dl-said').innerText()), 'the words that had come are gone');
    await page.click('.dlg .dl-close');

    // 4. One that was asked for in another window comes while you look.
    turns = [...c.turns, { id: 'turn-90', by: 'you', text: 'Asked elsewhere?', status: 'done' }, { id: 'turn-91', by: 'codex', text: '', status: 'streaming' }];
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    await page.waitForSelector('.margin.left .ans-pulse');
    turns = [...turns.slice(0, -1), { ...turns.at(-1), text: 'It came from there.', status: 'done' }];
    await says('It came from there.');
    await rests();
    await page.click('.dlg .dl-close');

    // 5. It failed there, and failed again for another reason: what is said is why it failed last.
    for (const error of ['Codex is signed out.', 'Codex has reached its limit.']) {
      turns = [...turns.slice(0, -1), { ...turns.at(-1), text: '', status: 'failed', error }];
      await page.locator('.margin.left .gloss button').click();
      await slip.waitFor();
      await page.locator('.margin.left .dl-failed', { hasText: error }).waitFor();
      await page.click('.dlg .dl-close');
    }
    await page.unroute('**/api/conversations/*');
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();

    // 6. What you stopped can be asked for again, once the archive has said what was asked in it.
    await says('Asked elsewhere?', false);
    next = { text: 'This time it comes to its end.' };
    await page.click('.dl-again button');
    await says('This time it comes to its end.');
    await rests();
    await page.click('.dlg .dl-close');
  });

  await runner.check('an answer cut off before a word had come can be asked for another day, and what you asked stays in the margin until then', async () => {
    const id = asked.at(-1).threadId, c = kept(id), question = c.turns.findLast(t => t.by === 'you').text;
    Object.assign(c, { turns: [{ id: 'turn-1', by: 'you', text: question, status: 'done' }, { ...c.turns.at(-1), id: 'turn-2', text: '', status: 'streaming' }], prompt: question, response: [], followups: [] });
    fs.writeFileSync(path.join(srv.archiveDir, 'summons', id + '.json'), JSON.stringify(c));
    await page.reload();
    await card();
    await page.waitForSelector('.dl-again button');
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
    await page.locator('.margin.left .gloss', { hasText: question }).waitFor();
    await card();
    next = { text: 'Here it is after all.' };
    await page.click('.dl-again button');
    await comes('Here it is after all.');
    await rests();
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
  });

  await runner.check('an answer that broke off says so in the margin after a reload, with the words that had come', async () => {
    const id = asked.at(-1).threadId, was = kept(id), file = path.join(srv.archiveDir, 'summons', id + '.json'), gloss = page.locator('.margin.left .gloss');
    const turn = more => ({ ...was.turns.at(-1), ...more });
    for (const [turns, words, who] of [
      [[was.turns[0], turn({ id: 'turn-2', text: 'The lamp was out before', status: 'stopped' })], 'The lamp was out before', 'stopped'],
      [[was.turns[0], turn({ id: 'turn-2', text: '', status: 'failed', error: 'No.' })], '', 'no answer'],
      [[...was.turns.slice(0, 2), { ...was.turns[0], id: 'turn-3', text: 'And then?' }, turn({ id: 'turn-4', text: 'Then the boat', status: 'failed', error: 'No.' })], 'Then the boat', 'broke off'],
    ]) {
      fs.writeFileSync(file, JSON.stringify({ ...was, turns, response: turns.length > 2 ? [was.turns[1].text] : [], followups: [] }));
      await page.waitForTimeout(50);
      await page.reload();
      await gloss.locator('.who', { hasText: who }).waitFor();
      must((await gloss.locator('.gx').innerText()).trim() === words, `the words: ${await gloss.innerText()}`);
      must((await gloss.locator('.mk-asked').innerText()) === turns.at(-2).text, 'what was asked');
    }
    fs.writeFileSync(file, JSON.stringify(was));
    await page.reload();
    await gloss.first().waitFor();
    must(!/broke off|stopped|no answer/.test(await gloss.locator('.who').innerText()), 'a whole answer is said to have broken off');
  });

  await runner.check('an answer that says it forgot something, when nothing was, has it said beneath', async () => {
    await card();
    const forgets = id => `It is forgotten.\n\n\`\`\`alexandria-actions\n${JSON.stringify({ do: [], memory: [{ action: 'withdraw', id }] })}\n\`\`\``;
    next = { text: forgets('cl-h-99') };
    await ask('Forget that.');
    await page.locator('.dl-unforgotten', { hasText: 'Nothing was forgotten.' }).waitFor();
    await rests();
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
    await card();
    await page.locator('.dl-unforgotten').waitFor(); // and it is so the next time
    const { by } = kept(asked.at(-1).threadId).turns.at(-1);
    const { id } = await addMemoryEntry(srv.archiveDir, by, { claim: 'The harbour freezes in winter.' }, { stands: true });
    next = { text: forgets(id) };
    await ask('Forget the harbour in winter.');
    await page.waitForFunction(() => /Forget the harbour/.test(document.querySelector('.dl-said').textContent) && /It is forgotten/.test([...document.querySelectorAll('.dl-a')].at(-1).textContent));
    await rests();
    must(!(await page.locator('.dl-unforgotten').count()), 'what was forgotten is said not to be');
    // One step back brings it back, and there is none after it.
    const is = status => waitForCondition(async () => (await getMemoryEntry(srv.archiveDir, id)).status === status, `it is not ${status}`);
    const goes = () => page.evaluate(async () => (await import('/ui/js/hand.js')).hand.log.filter(e => e.d.verb === 'memory.forget').map(e => e.status).join());
    await is('withdrawn');
    must((await goes()) === 'applied', 'it is no step');
    await page.locator('.dl-kept', { hasText: 'Forgotten' }).getByRole('button', { name: 'Step back' }).click();
    await is('held');
    await page.locator('.dl-kept').waitFor({ state: 'detached' });
    must((await goes()) === 'stepped-back', 'it can be stepped back twice');
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
  });

  await runner.check('what an answer kept of you stands under it, in your words, after a reload and in a second window too, and Step back takes back just that', async () => {
    const line = (on, words) => on.locator('.dl-kept', { hasText: words }), only = (...all) => page.waitForFunction(all => [...document.querySelectorAll('.dl-kept q')].map(q => q.textContent).join('|') === all.join('|'), all);
    await card();
    const { by } = kept(asked.at(-1).threadId).turns.at(-1);
    const { id } = await addMemoryEntry(srv.archiveDir, by, { claim: 'I like long chapters.', about: 'you' });
    const memory = [{ action: 'withdraw', id }, { action: 'add', about: 'you', quote: 'I write at noon.' }, { action: 'add', about: 'you', quote: 'Remember that I like maps.' }];
    next = { text: `Good.\n\n\`\`\`alexandria-actions\n${JSON.stringify({ do: [], memory })}\n\`\`\`` };
    await ask('Forget the long chapters. I write at noon. Remember that I like maps.');
    await line(page, 'I like maps.').waitFor();
    await rests();
    await only('I write at noon.', 'I like maps.');
    await page.reload();
    await card();
    await only('I write at noon.', 'I like maps.');
    await line(page, 'Forgotten').waitFor();
    // The same conversation in a second window.
    const other = await ctx.newPage();
    await other.goto(page.url());
    await other.locator('.margin.left .gloss button').first().click();
    await line(other, 'I like maps.').waitFor();
    await line(page, 'Forgotten').getByRole('button', { name: 'Step back' }).click();
    const is = (what, status) => waitForCondition(async () => (await getMemoryEntry(srv.archiveDir, what)).status === status, `${what} is not ${status}`);
    await is(id, 'held');
    await only('I write at noon.', 'I like maps.');
    await line(other, 'Forgotten').waitFor({ state: 'detached' });
    await line(other, 'I like maps.').getByRole('button', { name: 'Step back' }).click();
    await only('I write at noon.');
    const [, noon, maps] = kept(asked.at(-1).threadId).turns.at(-1).memoryUpdates.map(m => m.id);
    await is(maps, 'withdrawn');
    await is(noon, 'held');
    await is(id, 'held');
    await other.close();
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
  });

  await runner.check('closed before a word had come, the answer still finds its paragraph', async () => {
    const block = await page.evaluate(() => {
      const last = [...document.querySelectorAll('p[data-block]')].at(-1);
      const r = document.createRange();
      r.selectNodeContents(last);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      return last.dataset.block;
    });
    let come;
    next = { text: 'It comes late.', after: new Promise(done => (come = done)) };
    await lettersApart(page);
    await page.keyboard.press('@');
    await ask('Why?');
    await page.waitForSelector('.dl-a');
    await page.click('.dlg > .dl-close');
    await slip.waitFor({ state: 'detached' });
    come();
    const gloss = page.locator('.margin.left .gloss', { hasText: 'It comes late' }); // that paragraph is in the next chapter: both stand on the page
    await gloss.waitFor();
    const [gBox, pBox] = await Promise.all([gloss, page.locator(`p[data-block="${block}"]`)].map(l => l.boundingBox()));
    const footTop = await page.evaluate(() => { const f = document.querySelector('.read-foot')?.getBoundingClientRect(); return f && f.height > 0 ? f.top : null; });
    const roseForFoot = Boolean(footTop && gBox.y + gBox.height <= footTop + 2 && gBox.y <= pBox.y + 40 && gBox.y + gBox.height >= pBox.y);
    must(gBox.y > pBox.y - 40 || roseForFoot, `it stands ${Math.round(pBox.y - gBox.y)} px above its paragraph (${JSON.stringify({ gTop: Math.round(gBox.y), gBot: Math.round(gBox.y + gBox.height), pTop: Math.round(pBox.y), footTop: footTop && Math.round(footTop) })})`);
  });

  /** What the server is asked waits until go() says so; answered with json, it is refused. */
  const held = async () => {
    const url = `http://127.0.0.1:${port}/`;
    let go;
    const wait = new Promise(done => (go = done));
    const hold = async r => { const no = await wait; await (no ? r.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' }, json: no }) : r.continue()); };
    await page.route(url, hold);
    return { go, off: () => page.unroute(url, hold) };
  };
  const anew = async () => {
    await lettersApart(page); // a letter pressed at once would be taken for typing
    await page.keyboard.press('@');
    await slip.waitFor();
  };
  const close = async () => {
    await page.click('.dlg > .dl-close');
    await slip.waitFor({ state: 'detached' });
  };
  const inMargin = (words, what) => page.locator('.margin.left .gloss', { hasText: words }).waitFor().catch(() => must(false, what));
  await runner.check('a question that never got a word of an answer stays in the margin, stopped or failed', async () => {
    await anew();
    next = { mute: true };
    const begun = page.waitForResponse(r => r.url().endsWith(`:${port}/`) && r.request().method() === 'POST');
    await ask('Which boat?');
    await begun;
    await page.waitForTimeout(100); // and the page has read its first line
    await page.click('.dl-foot >> text=Stop');
    await rests();
    await close();
    await inMargin('Which boat?', 'the one you stopped is gone');

    const summon = await held();
    await anew();
    next = { fail: 'It is signed out.' };
    await ask('Which rope?');
    await close();
    summon.go();
    await inMargin('Which rope?', 'the one that failed after you had closed it is gone');
    await summon.off();
  });

  await runner.check('a slow Stop before started arrives leaves the question once in the margin, whether closed at once, reopened, or kept open', async () => {
    try {
      // 1. Slow Stop + immediate close: refresh draws the margin note before /stop replies; /stop must not double it.
      stopDelay = 650;
      await anew();
      next = { mute: true, hideStarted: true };
      const begun1 = page.waitForResponse(r => r.url().endsWith(`:${port}/`) && r.request().method() === 'POST');
      await ask('Which mast?');
      await begun1;
      await page.waitForTimeout(80);
      const stopped1 = page.waitForResponse(r => /\/api\/answers\/[\w-]+\/stop$/.test(r.url()));
      await page.click('.dl-foot >> text=Stop');
      await close();
      await inMargin('Which mast?', 'slow Stop closed at once did not leave a margin note');
      await stopped1;
      await page.waitForTimeout(200);
      const count1 = await page.locator('.margin.left .gloss', { hasText: 'Which mast?' }).count();
      must(count1 === 1, 'slow Stop closed at once left ' + count1 + ' margin notes instead of 1');

      // 2. Slow Stop + close + reopen before /stop replies: open card stays open with no duplicate margin note beside it.
      stopDelay = 850;
      await anew();
      next = { mute: true, hideStarted: true };
      const begun2 = page.waitForResponse(r => r.url().endsWith(`:${port}/`) && r.request().method() === 'POST');
      await ask('Which anchor?');
      await begun2;
      await page.waitForTimeout(80);
      const stopped2 = page.waitForResponse(r => /\/api\/answers\/[\w-]+\/stop$/.test(r.url()));
      await page.click('.dl-foot >> text=Stop');
      await close();
      await inMargin('Which anchor?', 'slow Stop reopened case did not draw margin note');
      await page.locator('.margin.left .gloss', { hasText: 'Which anchor?' }).first().click();
      await slip.waitFor();
      await stopped2;
      await page.waitForTimeout(200);
      must(await slip.isVisible(), 'reopened Ask card closed when slow Stop returned');
      const whileOpen = await page.locator('.margin.left .gloss', { hasText: 'Which anchor?' }).count();
      must(whileOpen === 0, 'slow Stop left ' + whileOpen + ' duplicate margin notes beside the reopened card');
      await close();
      await inMargin('Which anchor?', 'reopened slow Stop card disappeared on close');
      const afterClose = await page.locator('.margin.left .gloss', { hasText: 'Which anchor?' }).count();
      must(afterClose === 1, 'reopened slow Stop card left ' + afterClose + ' margin notes after close');

      // 3. Stop while card stays open until /stop returns, then close: margin note stays (once).
      stopDelay = 120;
      await anew();
      next = { mute: true, hideStarted: true };
      const begun3 = page.waitForResponse(r => r.url().endsWith(`:${port}/`) && r.request().method() === 'POST');
      await ask('Which sail?');
      await begun3;
      await page.waitForTimeout(80);
      const stopped3 = page.waitForResponse(r => /\/api\/answers\/[\w-]+\/stop$/.test(r.url()));
      await page.click('.dl-foot >> text=Stop');
      await stopped3;
      await page.waitForTimeout(80);
      await close();
      await inMargin('Which sail?', 'Stop kept open until /stop returned left no margin note on close');
      const count3 = await page.locator('.margin.left .gloss', { hasText: 'Which sail?' }).count();
      must(count3 === 1, 'Stop kept open until /stop returned left ' + count3 + ' margin notes instead of 1');
    } finally {
      stopDelay = 0;
      next = {};
    }
  });

  await runner.check('refused after you had closed it, with another question begun: the words of both are kept', async () => {
    const summon = await held();
    await anew();
    await ask('Who lit it?');
    await close();
    await anew();
    await line.fill('Something else');
    const no = page.waitForResponse(r => r.status() === 503);
    summon.go({ error: 'Not now.' });
    await (await no).finished();
    await page.waitForTimeout(100); // and the page has seen it
    await close();
    await summon.off();
    await anew();
    const words = await line.inputValue();
    must(/Who lit it\?/.test(words) && /Something else/.test(words), 'only this is left: ' + words);
    await line.fill('');
    await close();
  });

  await runner.check('closed, it gives the keyboard back to where it was, however it was opened and closed', async () => {
    const dlg = page.locator('.margin.left .dlg, .at-leaf.dl-leaf .dlg');
    const on = () => page.evaluate(() => { const e = document.activeElement; return e.closest('.gloss') ? 'gloss' : e.id || e.className.split(' ')[0] || e.tagName; });
    const opened = async how => {
      await lettersApart(page); // a letter pressed at once would be taken for typing
      await how();
      await dlg.waitFor();
    };
    const closed = async (how, where, what) => {
      await how();
      await dlg.waitFor({ state: 'detached' });
      must((await on()) === where, `${what}: the keyboard is at ${await on()}`);
    };
    const esc = () => page.keyboard.press('Escape'), x = () => page.click('.dlg > .dl-close');
    await page.locator('.reader .column').first().focus();
    await opened(() => page.keyboard.press('@'));
    await closed(esc, 'column', 'Esc, on the page');
    await opened(() => page.keyboard.press('@'));
    await closed(x, 'column', '×, on the page');
    await opened(() => nav.clickHead(page, '#ask'));
    await closed(esc, 'column', 'opened with the pointer'); // on the button, Space would open it again instead of turning the page
    await nav.show(page);
    await page.keyboard.press('Tab');
    await page.locator('#ask').focus();
    await opened(() => page.keyboard.press('Enter'));
    await closed(esc, 'ask', 'from the bar');
    await nav.hide(page);
    await page.locator('.margin.left .gloss.folded, .margin.left .gloss:not(.folded) button').first().focus();
    await opened(() => page.keyboard.press('Enter'));
    await closed(esc, 'gloss', 'from an answer in the margin');
    // Another question asked from there: back to the answer you were on, not to the new one.
    const mine = await page.locator('.margin.left .gloss').count();
    await page.evaluate(() => { window.was = document.activeElement?.closest('.gloss') || document.activeElement; });
    next = { text: 'A second thing.' };
    await opened(() => page.keyboard.press('@'));
    await ask('And what else?');
    await rests();
    await closed(esc, 'gloss', 'after another question');
    must((await page.locator('.margin.left .gloss').count()) === mine + 1, 'the second answer is not in the margin');
    must(await page.evaluate(() => (document.activeElement?.closest('.gloss') || document.activeElement) === window.was), 'the keyboard is on the new answer');
  });

  await runner.check('opened out, Esc puts it back beside its words from wherever the keyboard is', async () => {
    await page.locator('.margin.left .gloss', { hasText: 'Forget the long chapters' }).first().click();
    await slip.waitFor();
    // It hangs down below the last words of its chapter. The next one leaves it room, however often the margin is laid out.
    for (let i = 0; i < 2; i++) {
      const over = await page.evaluate(async () => {
        const { state } = await import('/ui/js/state.js'), el = document.querySelector('.margin.left .dlg');
        (await import('/ui/js/page.js')).layoutMargins(state.place.pageAt(el));
        return el.getBoundingClientRect().bottom - el.closest('.page').getBoundingClientRect().bottom;
      });
      must(over <= 0, `the next chapter lies over the last ${Math.round(over)} px of it`);
    }
    await page.click('.dl-foot >> text=Open out');
    await page.locator('.dl-out').waitFor();
    await page.evaluate(() => document.getElementById('main').focus());
    await page.keyboard.press('Escape');
    await page.locator('.dl-out').waitFor({ state: 'detached' });
    must((await slip.count()) === 1, 'it closed altogether');
    must(await page.evaluate(() => !!document.activeElement.closest('.dlg')), 'the keyboard is not in it');
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
  });

  await runner.check('while an agent arranges you go on writing, and one Esc closes its card', async () => {
    let answer = null;
    await page.route('**/api/arrange', r => { answer = () => r.fulfill({ contentType: 'text/event-stream', body: `event: done\ndata: ${JSON.stringify({ say: 'Nothing here to change.', do: [], refused: [] })}\n\n` }); });
    const made = await fetch(`${srv.baseUrl}/api/manuscripts`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'The Sounding Ledger', kind: 'essay' }) }).then(r => r.json());
    await at('studio/' + (made.manuscript || made).id);
    const text = page.locator('.cm-content').first(), card = page.locator('.live-arrange-card'), writing = () => page.evaluate(() => !!document.activeElement.closest('.cm-content'));
    await text.click();
    const request = async () => { answer = null; await text.click(); await page.keyboard.press('Alt+a'); await page.waitForSelector('.dl-who button'); await ask('make the text bigger'); await card.waitFor(); };
    await request();
    must(await writing(), 'the caret is not in the text while the agent works');
    await page.keyboard.type('Low water.');
    await page.keyboard.press('Escape');
    must((await card.count()) === 0 && (await writing()), 'Esc while it works: the card is there, or the caret is not');
    await request();
    while (!answer) await page.waitForTimeout(20);
    await answer();
    await card.filter({ hasText: 'Nothing here to change.' }).waitFor();
    must(await writing(), 'its answer took the caret away');
    await page.keyboard.press('Escape');
    must((await card.count()) === 0 && (await writing()), 'Esc after its answer: the card is there, or the caret is not');
    // The button you are on goes with the answer: you are on the one that closes the card.
    await request();
    await card.locator('.ans-cancel').focus();
    while (!answer) await page.waitForTimeout(20);
    await answer();
    await card.filter({ hasText: 'Nothing here to change.' }).waitFor();
    must(await page.evaluate(() => document.activeElement.matches('.live-arrange-card .ans-close')), 'the keyboard is not on the card any more');
    await page.keyboard.press('Escape');
    must((await card.count()) === 0 && (await writing()), 'Esc on the card does not lead back to the text');
    await page.unroute('**/api/arrange');
  });

  await runner.check('where there is no margin it is about the thing in hand, also with a single agent', async () => {
    here = ['claude'];
    await at('library/' + book.work);
    next = { text: 'It is about charts.' };
    await page.waitForFunction(title => document.querySelector('.lib-title')?.textContent === title, book.title);
    await page.keyboard.press('@');
    await line.fill('What is this book about?');
    must((await page.textContent('.dl-dock .dl-title')) === book.title, 'it does not say what it is about');
    must(await page.locator('.dl-dock').evaluate(e => getComputedStyle(e).borderTopStyle === 'solid' && e.offsetHeight > e.clientHeight), 'it has no edge, and the books under it look cut off');
    await page.click('.dl-send');
    await page.waitForFunction(() => /about charts/.test(document.querySelector('.dl-dock')?.innerText || ''));
    must(asked.at(-1).anchor.ref === book.work, `anchor ${JSON.stringify(asked.at(-1).anchor)}`);
  });

  await runner.check('opened out in the Library and put back, it leaves nothing behind; a third answer that fails says so', async () => {
    here = ['claude', 'codex', 'antigravity'];
    await at('library/' + book.work);
    await page.waitForSelector('.lib-title');
    next = { text: 'It is about charts.' };
    await page.keyboard.press('@');
    await page.waitForSelector('.dl-who button');
    await ask('What is this book about?');
    await page.click('.dl-foot >> text=Codex too');
    await page.click('.dl-foot >> text=Open out');
    await page.waitForSelector('.dl-apart');
    next = { fail: 'Antigravity is signed out.' };
    await page.click('.dl-foot >> text=Antigravity too');
    await page.waitForSelector('.dl-failed');
    must((await page.locator('.dl-dock').count()) === 1, 'the slip is not where it was');
    next = { text: 'It is about marks.' };
    await page.click('.dl-again button');
    await rests();
    await page.click('.dl-foot >> text=Open out');
    await page.waitForSelector('.dl-apart');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-out', { state: 'detached' });
    await page.keyboard.press('Escape');
    must((await page.locator('.dl-dock, .dlg').count()) === 0, 'something of it is still there');
  });

  await runner.check('with nothing chosen it is about the paragraph you see: not one that ends just under the top, but a long one you are in the middle of', async () => {
    here = ['claude'];
    const long = '# The Lamp Room\n\n' + Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1} begins. ` + 'The keeper trimmed the wick and wrote down the hour, and the hour before it. '.repeat(7)).join('\n\n');
    const came = await fetch(srv.baseUrl + '/api/import', { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'text/markdown', 'x-filename': 'lamp-room.md' }, body: long });
    must(came.ok, await came.text());
    await at('library');
    const text = await page.waitForFunction(() => window.ALEXANDRIA?.texts.find(t => /lamp-room/.test(t.workId + t.id))?.id).then(x => x.jsonValue());
    await at('reader/' + text);
    await page.waitForSelector('.page-run [data-block]');
    await page.evaluate(() => document.fonts.ready);
    // The first paragraph of four lines and more with another after it, so far above that `left` of its height is in sight.
    const about = async left => {
      const ids = await page.evaluate(left => {
        const run = document.querySelector('.page-run'), all = [...run.querySelectorAll('[data-block]')], tall = b => b.getBoundingClientRect().height, i = all.findIndex((b, i) => i > 1 && tall(b) > 150 && all[i + 1] && tall(all[i + 1]) > 110), b = all[i];
        run.scrollTop += b.getBoundingClientRect().bottom - run.getBoundingClientRect().top - (left < 1 ? tall(b) * left : left);
        return [b.dataset.block, all[i + 1].dataset.block];
      }, left);
      await page.waitForTimeout(200);
      await nav.clickHead(page, '#ask');
      await page.waitForSelector('.dlg .asked, .page-run .asked');
      const is = await page.evaluate(() => document.querySelector('.page-run .asked').closest('[data-block]').dataset.block);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.dlg', { state: 'detached' });
      return ids.indexOf(is);
    };
    must((await about(68)) === 1, 'it took the one of which only the end is in sight');
    must((await about(0.8)) === 0, 'it passed over the one you are in');
  });

  await runner.check('from a note it is about the note; a private one is opened to agents where you ask, and nothing beside it', async () => {
    const send = (method, url, body) => fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json().then(j => (must(r.ok, url + ': ' + JSON.stringify(j)), j)));
    for (const [name, words] of [['Boredom', 'It has no object.'], ['Letters', 'To nobody.']]) await send('POST', '/api/notes/file', { path: `Harbour/${name}.md`, content: words + '\n' });
    await send('PUT', '/api/notes/privacy', { folders: [{ folder: 'Harbour', allowAgents: false }] });
    here = ['claude'];
    await at('human-memory/n/Harbour/Boredom.md');
    await page.waitForFunction(() => document.body.innerText.includes('It has no object.'));
    await page.locator('.tool', { hasText: 'Ask' }).click();
    must((await page.locator('.dlg').innerText()).includes('Boredom'), 'it does not say what it is about');
    next = { text: 'It is about waiting.' };
    await ask('What is this about?');
    await page.waitForSelector('.dl-failed');
    must((await page.locator('.dl-failed').innerText()) === 'Boredom is private.', await page.locator('.dl-failed').innerText());
    must((await page.locator('.dl-again button').allInnerTexts()).join() === 'Agents may read it', 'the way out');
    await page.locator('.dl-again button').click();
    await page.waitForFunction(() => document.querySelector('.dl-a .ans-body')?.innerText.includes('about waiting'));
    must(asked.at(-1).anchor.ref === 'note:Harbour/Boredom.md' && asked.at(-1).prompt === 'What is this about?', JSON.stringify(asked.at(-1)));
    must((await page.locator('.dl-q, .dl-you').allInnerTexts()).filter(t => t.includes('What is this about?')).length <= 1, 'the question stands there twice');
    const rules = await fetch(srv.baseUrl + '/api/privacy/exclusions', { headers: srv.headers }).then(r => r.json());
    must(rules.items.some(x => /^note-folder:harbour$/i.test(x.ref)) && rules.allow.map(x => x.ref).join() === 'note:Harbour/Boredom.md', 'more was opened: ' + JSON.stringify(rules));
    // It takes another name while you ask: the question goes on about it.
    await page.locator('textarea.ns-title').fill('Waiting');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.endsWith('/Waiting.md') && document.querySelector('.dlg .dl-title')?.textContent === 'Waiting');
    next = { text: 'It is still about waiting.' };
    await page.locator('.dl-line').fill('And now?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('.dl-a .ans-body')].some(x => x.innerText.includes('still about waiting')));
    must(asked.at(-1).anchor.ref === 'note:Harbour/Waiting.md', JSON.stringify(asked.at(-1).anchor));
    // The note you go to next is what a question is about there, not the one you came from.
    await page.evaluate(() => { location.hash = '#human-memory/n/Harbour/Letters.md'; });
    await page.waitForFunction(() => document.body.innerText.includes('To nobody.'));
    await page.waitForSelector('.dlg', { state: 'detached' });
    await page.locator('.tool', { hasText: 'Ask' }).click();
    must((await page.locator('.dlg').innerText()).includes('Letters'), 'it is still about the note before');
    // A new note has no name and no file yet; what you ask once it has is about it.
    await page.keyboard.press('Escape');
    await at('human-memory/new');
    await page.locator('textarea.ns-title').waitFor();
    await page.locator('.tool', { hasText: 'Ask' }).click();
    await page.locator('.dl-line').waitFor();
    must(!(await page.locator('.dlg').innerText()).includes('null'), 'a new note is called null');
    await page.locator('textarea.ns-title').fill('Tides');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Twice a day.');
    await page.waitForFunction(() => location.hash.endsWith('/Tides.md'));
    next = { text: 'It is about the sea.' };
    await page.locator('.dl-line').fill('What now?');
    await page.waitForFunction(() => document.querySelector('.dlg .dl-title')?.textContent === 'Tides');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('.dl-a .ans-body')].some(x => x.innerText.includes('about the sea')));
    must(asked.at(-1).anchor?.ref === 'note:Tides.md', JSON.stringify(asked.at(-1).anchor));
    // Elsewhere among your notes it is about nothing in particular again.
    await page.keyboard.press('Escape');
    await at('human-memory');
    must(await page.evaluate(async () => !(await import('/ui/js/state.js')).state.about?.ref), 'it is still about the note');
  });

  await runner.check('with all your manuscripts private, the one you ask in is opened where you ask, by its title, and once however often you press', async () => {
    const send = (method, url, body) => fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then(r => r.json().then(j => (must(r.ok, url + ': ' + JSON.stringify(j)), j)));
    const { manuscript: m } = await send('POST', '/api/manuscripts', { title: 'Winter Notebook' });
    await send('PUT', `/api/manuscripts/${m.id}/chapters/1`, { title: 'First Light', text: 'The lamp was out before the ship was in, and nobody said so.\n' });
    await send('POST', '/api/privacy/exclusions', { ref: 'all:manuscripts' });
    here = ['claude'];
    await at('studio/' + m.id + '/01');
    await page.waitForFunction(() => document.querySelector('.cm-content')?.innerText.includes('The lamp was out'));
    await page.locator('.cm-content').click();
    await page.keyboard.press('Alt+a');
    next = { text: 'Nobody says so.' };
    await ask('Who put it out?');
    await page.waitForSelector('.dl-failed');
    must((await page.locator('.dl-failed').innerText()) === 'Winter Notebook is private.', await page.locator('.dl-failed').innerText());
    const before = asked.length;
    await page.locator('.dl-again button').dblclick();
    await page.waitForFunction(() => [...document.querySelectorAll('.dl-a .ans-body')].some(x => x.innerText.includes('Nobody says so')));
    await page.waitForTimeout(300);
    must(asked.length === before + 1, 'it was asked ' + (asked.length - before) + ' times');
    const rules = await send('GET', '/api/privacy/exclusions');
    must(rules.allow.some(x => x.ref === m.id) && rules.items.some(x => x.ref === 'all:manuscripts'), 'more or less was opened: ' + JSON.stringify(rules));
    await send('DELETE', '/api/privacy/exclusions?ref=all:manuscripts');
  });

  await runner.check('words that go over italics and on into the next paragraph are marked whole, in the colour of who answers, and found again another day', async () => {
    here = ['claude', 'codex'];
    const body = ['Nobody wrote it down.', 'The pilot said it <em>twice</em>, and nobody wrote it down.', 'So it was lost until the thaw, and <em>then</em> it was too late.', 'He went home.'];
    const came = await fetch(`${srv.baseUrl}/api/import`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'The-Thaw.epub' }, body: createSampleEpub({ title: 'The Thaw', author: 'Ada Wick', chapters: [{ title: 'Ice', body }] }) });
    must(came.ok, 'the book did not come');
    await at('library');
    await page.waitForFunction(() => window.ALEXANDRIA?.works.some(w => w.title === 'The Thaw'));
    const text = await page.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js'), got = await api('GET', `/api/works/${ALEXANDRIA.works.find(w => w.title === 'The Thaw').id}/texts?include=blocks`);
      return (got.texts || got).find(t => t.blocks.some(b => /pilot/.test(b.text))).id;
    });
    const clean = s => s.replaceAll('\u00AD', '').replaceAll('\u00A0', ' '), marks = () => page.evaluate(() => [...document.querySelectorAll('.book .asked')].map(m => [m.dataset.agent, m.textContent]));
    const marked = async (agent, when) => {
      const got = await marks();
      must(clean(got.map(m => m[1]).join('')) === 'twice, and nobody wrote it down.So it was lost until the thaw', `${when}: marked is ${JSON.stringify(got)}`);
      must(got.every(m => m[0] === agent), `${when}: not all of it is in one colour: ${JSON.stringify(got)}`);
    };
    const open = async () => { await at('reader/' + text); await page.waitForSelector('p[data-block]'); };
    await open();
    await page.evaluate(() => {
      const [from, to] = [/pilot said/, /until the/].map(x => [...document.querySelectorAll('p[data-block]')].find(b => x.test(b.textContent.replaceAll('\u00AD', ''))));
      const walk = document.createTreeWalker(to, NodeFilter.SHOW_TEXT);
      while (walk.nextNode() && !walk.currentNode.data.includes('thaw'));
      getSelection().setBaseAndExtent(from.querySelector('em').firstChild, 0, walk.currentNode, walk.currentNode.data.indexOf('thaw') + 4);
    });
    await lettersApart(page);
    await page.keyboard.press('@');
    await slip.waitFor();
    await page.waitForFunction(() => document.querySelector('.book .asked')?.dataset.agent); // once the server has said who is here to answer
    await marked('claude', 'asked');
    await page.locator('.dl-who button', { hasText: /^Codex$/ }).click();
    await page.waitForFunction(() => document.querySelector('.book .asked').dataset.agent === 'codex');
    await marked('codex', 'another agent chosen');
    next = { text: 'The pilot did.' };
    await ask('Who said it?');
    await page.waitForFunction(() => document.querySelector('.dl-a .ans-body')?.innerText.includes('The pilot did.'));
    await rests();
    must(asked.at(-1).anchor.quote === 'twice, and nobody wrote it down.\n\nSo it was lost until the thaw', `sent: ${JSON.stringify(asked.at(-1).anchor)}`);
    await open();
    await page.locator('.margin.left .gloss button').first().click();
    await slip.waitFor();
    await marked('codex', 'opened again');
    const near = await page.evaluate(() => {
      const dlg = document.querySelector('.dlg').getBoundingClientRect();
      const asked = document.querySelector('.book .asked').getBoundingClientRect();
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      const topGap = Math.abs(dlg.top - asked.top);
      const roseForFoot = Boolean(foot && foot.height > 0 && dlg.bottom <= foot.top && dlg.top <= asked.top + 40 && dlg.bottom >= asked.bottom - 10);
      return { topGap: Math.round(topGap), roseForFoot, dlgTop: Math.round(dlg.top), dlgBot: Math.round(dlg.bottom), askedTop: Math.round(asked.top), footTop: foot && Math.round(foot.top) };
    });
    must(near.topGap < 40 || near.roseForFoot, `it stands ${near.topGap} px from the words (${JSON.stringify(near)})`);
  });
  await runner.check('all that is chosen is sent: a table on the way, and into the next chapter, also when it is drawn from the end', async () => {
    here = ['claude'];
    const chapters = [
      { title: 'The Lamp', body: ['Ice lay on it.', 'At nine the lamp went out.</p><table><tr><td>Oil</td><td>two <em>jars</em></td></tr><tr><td>Wick</td><td>one</td></tr></table><p>No one came.'] },
      { title: 'The Tide', body: ['Then it was day, and the tide ran.', 'It was so. It was so. It was so.', 'It was so for a year.', 'He went home.'] },
    ];
    const came = await fetch(`${srv.baseUrl}/api/import`, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'The-Weir.epub' }, body: createSampleEpub({ title: 'A Year at the Weir', author: 'Ada Fenn', chapters }) });
    must(came.ok, 'the book did not come');
    await at('library');
    await page.waitForFunction(() => window.ALEXANDRIA?.works.some(w => w.title === 'A Year at the Weir'));
    const [lamp, tide] = await page.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js'), got = await api('GET', `/api/works/${ALEXANDRIA.works.find(w => w.title === 'A Year at the Weir').id}/texts?include=blocks`);
      return [/lamp went/, /tide ran/].map(x => (got.texts || got).find(t => t.blocks.some(b => x.test(b.text))).id);
    });
    const open = async (text, words) => {
      await at('reader/' + text);
      await page.waitForFunction(words => [...document.querySelectorAll('p[data-block]')].some(b => b.textContent.replaceAll('\u00A0', ' ').includes(words)), words);
    };
    /** From the last time a word stands in one paragraph to the first time another does in one after it. */
    const choose = (from, to, backwards) =>
      page.evaluate(([from, to, backwards]) => {
        const says = node => node.textContent.replaceAll('\u00A0', ' ');
        const point = ([paragraph, word], last) => {
          const walk = document.createTreeWalker([...document.querySelectorAll('p[data-block]')].find(b => says(b).includes(paragraph)), NodeFilter.SHOW_TEXT);
          while (walk.nextNode() && !says(walk.currentNode).includes(word));
          const { currentNode: node } = walk;
          return [node, last ? says(node).lastIndexOf(word) : says(node).indexOf(word) + word.length];
        };
        const ends = [point(from, true), point(to, false)];
        getSelection().setBaseAndExtent(...(backwards ? ends.reverse() : ends).flat());
      }, [from, to, backwards]);
    const asks = async words => {
      await lettersApart(page);
      await page.keyboard.press('@');
      await slip.waitFor();
      next = { text: 'So it was.' };
      await ask(words);
      await page.waitForFunction(() => document.querySelector('.dl-a .ans-body')?.innerText.includes('So it was.'));
      await rests();
      return asked.at(-1).anchor;
    };
    for (const backwards of [false, true]) {
      await open(lamp, 'the tide ran');
      await choose(['lamp went', 'lamp'], ['the tide ran', 'day'], backwards);
      const { quote, textId, blockRefs } = await asks('What was it?');
      must(blockRefs?.length === 4 && blockRefs[0].startsWith(lamp + ':') && blockRefs.at(-1).startsWith(tide + ':'), JSON.stringify(blockRefs));
      must(quote === 'lamp went out.\n\nOil\ttwo jars\nWick\tone\n\nNo one came.\n\nThen it was day', `sent${backwards ? ', drawn from the end' : ''}: ${JSON.stringify(quote)}`);
      must(textId === lamp, 'it is kept in the chapter where it ends');
    }
    await open(lamp, 'the tide ran');
    await page.evaluate(() => {
      getSelection().removeAllRanges();
      for (const b of document.querySelectorAll('.column [data-block]')) {
        const extra = document.createElement('span'); extra.dataset.x = ''; extra.textContent = 'NOTPRINTED'; b.prepend(extra);
      }
    });
    const hereAt = await asks('Which page?');
    must(hereAt.block && hereAt.blockRefs?.[0] === hereAt.block && !hereAt.quote.includes('NOTPRINTED'), JSON.stringify(hereAt));
    await open(lamp, 'the tide ran');
    const table = await page.evaluate(() => {
      const b = document.querySelector('.column .table[data-block]'), r = document.createRange();
      r.selectNodeContents(b.querySelector('table'));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      return b.dataset.block;
    });
    const cells = await asks('How much oil?');
    must(cells.quote === 'Oil\ttwo jars\nWick\tone' && cells.block === table, JSON.stringify(cells));
    await open(tide, 'He went home.');
    const last = await page.evaluate(() => {
      const b = [...document.querySelectorAll('p[data-block]')].find(b => b._text === 'He went home.');
      const col = b.closest('.column'), r = document.createRange();
      r.setStartBefore(b); r.setEnd(col, col.childNodes.length);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      return b.dataset.block;
    });
    const past = await asks('Where did he go?');
    must(past.quote === 'He went home.' && past.block === last, JSON.stringify(past));
    // Words that stand there three times are marked, another day, where they go on into the next paragraph.
    await open(tide, 'for a year');
    await choose(['so. It was', 'It was so.'], ['for a year', 'It was']);
    await asks('And in winter?');
    await open(tide, 'for a year');
    await page.locator('.margin.left .gloss', { hasText: 'And in winter?' }).locator('button').first().click();
    await slip.waitFor();
    const marks = await page.evaluate(() =>
      [...document.querySelectorAll('.book .asked')].map(m => {
        const before = document.createRange();
        before.setStart(m.closest('[data-block]'), 0);
        before.setEndBefore(m);
        return [before, m.textContent].map(x => String(x).replaceAll('\u00A0', ' ').replace(/^\d+/, ''));
      }),
    );
    must(JSON.stringify(marks) === JSON.stringify([['It was so. It was so. ', 'It was so.'], ['', 'It was']]), `marked is ${JSON.stringify(marks)}`);
  });
  await runner.check('in Library, Graph and Settings, pressing beside or Esc closes Ask softly, keeps typed words, and lets a streaming answer finish', async () => {
    here = ['claude'];
    const clickBare = async () => {
      const pt = await page.evaluate(() => {
        const main = document.getElementById('main')?.getBoundingClientRect() || { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
        for (let y = Math.round(main.bottom - 32); y > Math.round(main.top + 40); y -= 48) {
          for (let x = Math.round(main.left + 32); x < Math.round(main.right - 32); x += 80) {
            const el = document.elementFromPoint(x, y);
            if (el && !el.closest('#head, .dl-dock, button, a, input, textarea, [role=option], [role=button]')) return { x, y };
          }
        }
        return { x: Math.round(main.left + 40), y: Math.round(main.bottom - 32) };
      });
      await page.mouse.click(pt.x, pt.y);
    };
    // Library: press beside closes softly, preserves unsent text, and Esc closes
    await at('library');
    await page.waitForSelector('.page.library .shelf');
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dl-dock.ov .dl-line:focus');
    await page.locator('.dl-line').fill('Keep this library draft');
    await clickBare();
    await page.waitForSelector('.dl-dock', { state: 'detached' });
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dl-dock .dl-line:focus');
    must((await page.locator('.dl-line').inputValue()) === 'Keep this library draft', 'typed words lost on press beside in Library');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-dock', { state: 'detached' });

    // Streaming answer on Library: press beside closes the box without cancelling the question; answer finishes and is kept
    let finishStream = null;
    next = { text: 'The library holds one book on the coast.', after: new Promise(r => (finishStream = r)) };
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dl-dock .dl-line:focus');
    await page.locator('.dl-line').fill('What is on the shelf?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForSelector('.dl-dock .ans-pulse');
    await clickBare();
    await page.waitForSelector('.dl-dock', { state: 'detached' });
    finishStream();
    await waitForCondition(() => page.evaluate(() => {
      const last = window.AX?.store?.get('lastAnswer', null);
      return Boolean(last?.id && window.ALEXANDRIA?.get?.(last.id));
    }), 10000);
    const savedId = await page.evaluate(() => window.AX.store.get('lastAnswer', null)?.id);
    must(savedId && /coast/.test(JSON.stringify(kept(savedId))), 'streaming answer did not complete after press beside');

    // Settings: press beside closes and keeps typed words; Esc closes
    await at('settings/look');
    await page.waitForSelector('.page.settings');
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dl-dock .dl-line:focus');
    await page.locator('.dl-line').fill('Settings draft');
    await clickBare();
    await page.waitForSelector('.dl-dock', { state: 'detached' });
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dl-dock .dl-line:focus');
    must((await page.locator('.dl-line').inputValue()) === 'Settings draft', 'typed words lost on press beside in Settings');
    await page.locator('.dl-line').fill('');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-dock', { state: 'detached' });

    // Graph: press on the ground closes Ask softly; Esc from inside Graph closes Ask before Graph uses Esc
    await at('graph');
    await page.waitForSelector('#graph-host.on[data-state="ready"]', { timeout: 15000 });
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dl-dock .dl-line:focus');
    await page.locator('.dl-line').fill('Graph draft');
    await clickBare();
    await page.waitForSelector('.dl-dock', { state: 'detached' });
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dl-dock .dl-line:focus');
    must((await page.locator('.dl-line').inputValue()) === 'Graph draft', 'typed words lost on press beside in Graph');
    // Move focus into the Graph iframe and press Escape: Ask closes first
    await page.evaluate(() => {
      const f = document.querySelector('iframe.graph-frame');
      f?.focus();
      f?.contentWindow?.focus();
    });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-dock', { state: 'detached' });
    await nav.clickHead(page, '#ask');
    await page.waitForSelector('.dl-dock .dl-line:focus');
    await page.locator('.dl-line').fill('');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dl-dock', { state: 'detached' });

    // With normal motion (leaving transition active), @ then Esc at once then / opens Search immediately
    await at('morning');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    try {
      await page.keyboard.press('@');
      await page.waitForSelector('.dl-dock .dl-line:focus');
      await page.keyboard.press('Escape');
      await page.keyboard.press('/');
      await page.waitForFunction(() => document.activeElement?.matches('#finder input, input'));
      await page.keyboard.press('Escape');
      await page.waitForSelector('#finder', { state: 'hidden' });
    } finally {
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
  });
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  if (agents) {
    agents.closeAllConnections();
    agents.close();
  }
}
process.exit(runner.finish() ? 1 : 0);
