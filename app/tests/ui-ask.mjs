#!/usr/bin/env node
// UI test: asking. From words on a page, answered beside them; a second agent who has not seen the first answer;
// what divides them; a reply; stopping, failing and trying again; closing, coming back; and a place with no margin.
// The archive's own conversations answer; only the agents' words are recorded ones.
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { conversationNow, handleSummon, stopConversation } from '../server/agents.mjs';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null,
  browser = null,
  agents = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

/* The server's own conversations, also when one is read or stopped, on a second port (hence bypassCSP), with recorded words in place of the agents': `next` says what comes.
   next.after is waited for first, next.hold keeps an answer open, next.fail ends it. */
const asked = [];
let next = {},
  slow = 0; // how often a conversation is still taken by the answer you have just stopped
const words = async ({ prompt, onDelta, signal }) => {
  if (prompt.includes('Compare their two answers')) return JSON.stringify({ crux: next.crux || null });
  const text = next.text || 'An answer.';
  await next.after;
  if (next.fail) throw new Error(next.fail);
  onDelta(text.slice(0, text.length / 2));
  const { hold, ends } = next;
  if (hold) await new Promise(done => signal.addEventListener('abort', done));
  await ends; // an agent takes its time to end
  onDelta(text.slice(text.length / 2));
};
const start = () =>
  new Promise(resolve => {
    agents = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
      let raw = '';
      req.on('data', c => (raw += c));
      req.on('end', async () => {
        const [, id, what] = /^\/api\/conversations\/([^/]+)(\/stop)?$/.exec(req.url) || [];
        if (id) {
          const now = what ? stopConversation(id) : { conversation: await conversationNow(srv.archiveDir, id) };
          return res.writeHead(what || now.conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify(now));
        }
        const q = JSON.parse(raw);
        if (slow > 0) {
          slow--;
          return res
            .writeHead(409, { 'Content-Type': 'application/json' })
            .end('{"error":"This conversation already has an answer in progress. Stop it first."}');
        }
        asked.push(q);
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
  const port = await start();
  srv = await startRealServer();
  const res = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' },
    body: createSampleEpub(),
  });
  if (!res.ok) throw new Error(`import failed: ${await res.text()}`);
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', bypassCSP: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(port => {
    const real = window.fetch;
    window.fetch = (url, o) => real(/^\/api\/(summon$|conversations\/)/.test(url) ? `http://127.0.0.1:${port}${url}` : url, o);
  }, port);
  let here = ['claude', 'codex'];
  await page.route('**/api/agents', r =>
    r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: here.includes(id) })) }),
  );
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`).then(() => page.reload());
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
  const quote = await page.evaluate(() => {
    const block = [...document.querySelectorAll('p[data-block], [data-block]')].find(b => b.textContent.length > 60);
    const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walk.nextNode()) && node.data.trim().length < 40);
    const r = document.createRange();
    r.setStart(node, 0);
    r.setEnd(node, 24);
    getSelection().addRange(r);
    return r.toString().trim();
  });

  await runner.check('a question about words is answered beside them, and says which words', async () => {
    next = { text: 'It says that a coast is a decision.' };
    await page.keyboard.press('@');
    await page.waitForSelector('.margin.left .dl-who button');
    must((await page.locator('.dl-who button').allTextContents()).join() === 'Claude Code,Codex', 'the agents on this computer');
    await ask('What is this about?');
    await page.waitForFunction(() => document.querySelector('.dl-a .ans-body')?.innerText.includes('a coast is a decision'));
    await rests();
    const q = asked.at(-1);
    must(q.agent === 'claude' && q.prompt === 'What is this about?' && !q.threadId, `sent ${JSON.stringify(q)}`);
    must(q.anchor.quote.trim() === quote && q.anchor.block && q.anchor.textId === book.text, `anchor ${JSON.stringify(q.anchor)}`);
    must((await page.locator('.asked').textContent()).trim() === quote, 'the words are not marked');
    const near = await page.evaluate(() =>
      Math.abs(document.querySelector('.dlg').getBoundingClientRect().top - document.querySelector('.asked').getBoundingClientRect().top),
    );
    must(near < 40, `the slip stands ${near} px from the words`);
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

  let letCome;
  await runner.check('Esc stops an answer and keeps what had come; trying again asks for that turn', async () => {
    next = {
      text: 'It begins at the harbour, where the first mark was cut into the stone, and it goes on from there to the open sea.',
      hold: true,
    };
    await ask('And then?');
    await page.waitForFunction(() => /It begins/.test(document.querySelector('.dl-said').innerText));
    await page.keyboard.press('Escape');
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
    await page.keyboard.press('Escape'); // it is stopped, not closed
    await rests();
    must((await slip.count()) === 1, 'opened again and tried again, Esc closes it instead of stopping the answer');
    next = { fail: 'Codex is signed out.' };
    slow = 2;
    await page.click('.dl-again button');
    await page.waitForSelector('.dl-failed');
    must(asked.at(-1).retry === true && asked.at(-1).retryTurnId, `retry: ${JSON.stringify(asked.at(-1))}`);
    must((await page.textContent('.dl-failed')) === 'Codex is signed out.', 'the reason is not said');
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
      await page.waitForTimeout(760); // a letter pressed at once would be taken for typing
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
    for (let i = 0; i < 100 && !(await back()); i++) await page.waitForTimeout(50);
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

    // 2. Closing with × while a follow-up is answering, going to Library, and returning restores the live turn and Stop.
    let finishLive;
    next = { text: 'Still coming from the server.', after: new Promise(done => (finishLive = done)) };
    await ask('Wait for this?');
    await page.waitForSelector('.dl-foot >> text=Stop');
    await page.click('.dlg .dl-close');
    await page.waitForSelector('.margin.left .gloss');
    await page.click('#places a[href="#library"]');
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    await page.click('#places a[href="#reader"]');
    await page.waitForSelector('.margin.left .gloss button');
    await page.locator('.margin.left .gloss button').click();
    await slip.waitFor();
    await page.waitForFunction(() => /Wait for this\?/.test(document.querySelector('.margin.left .dl-said')?.innerText || ''));
    await page.waitForSelector('.dl-foot >> text=Stop');
    finishLive();
    await page.waitForTimeout(200);
    await page.click('.dlg .dl-close');
  });

  const card = async () => { await page.locator('.margin.left .gloss button').click(); await slip.waitFor(); };
  await runner.check('an answer you left and came back to can be stopped, and asked for once more', async () => {
    await card();
    next = { text: 'It would take the whole evening to tell, and then some.', hold: true };
    await ask('And after that?');
    await page.waitForFunction(() => /It would take/.test(document.querySelector('.dl-said').innerText));
    await page.click('.dlg .dl-close');
    await page.click('#places a[href="#library"]');
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    await page.click('#places a[href="#reader"]');
    await card();
    await page.click('.dl-foot >> text=Stop');
    next = { text: 'Then it was morning.' };
    await page.click('.dl-again button');
    await page.waitForFunction(() => /Then it was morning/.test(document.querySelector('.dl-said').innerText));
    await rests();
  });

  await runner.check('stopped, closed and opened again at once, it stays stopped though its agent has not ended yet', async () => {
    let end;
    next = { text: 'It is a long way round, by the lights and the bar.', hold: true, ends: new Promise(done => (end = done)) };
    await ask('Which way?');
    await page.waitForFunction(() => /It is a long way/.test(document.querySelector('.dl-said').innerText));
    await page.keyboard.press('Escape');
    await rests();
    await reopen();
    must(/It is a long way/.test(await page.locator('.dl-said').innerText()), 'what had come is gone');
    must((await page.locator('.dl-again button').count()) === 1 && (await line.isVisible()), 'it is taken for an answer that is still coming');
    next = { text: 'By the lights.' };
    await page.click('.dl-again button'); // the archive says 409 until the agent has ended
    setTimeout(end, 500);
    await page.waitForFunction(() => /By the lights/.test(document.querySelector('.dl-said').innerText));
    await rests();
    await page.keyboard.press('Escape');
    await slip.waitFor({ state: 'detached' });
  });

  await runner.check('an answer that was coming when the app was closed can be asked for again another day', async () => {
    const id = asked.at(-1).threadId, c = kept(id);
    await page.reload();
    await page.locator('.margin.left .gloss button').waitFor(); // the page's list has an older answer in this place
    Object.assign(c.turns.at(-1), { status: 'streaming', text: '' });
    fs.writeFileSync(path.join(srv.archiveDir, 'summons', id + '.json'), JSON.stringify(c));
    await card();
    next = { text: 'Here it is after all.' };
    await page.click('.dl-again button');
    await page.waitForFunction(() => /Here it is after all/.test(document.querySelector('.dl-said').innerText));
    await rests();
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
    await page.waitForTimeout(760);
    await page.keyboard.press('@');
    await ask('Why?');
    await page.waitForSelector('.dl-a');
    await page.click('.dlg > .dl-close');
    await slip.waitFor({ state: 'detached' });
    come();
    const gloss = page.locator('.margin.left .gloss', { hasText: 'It comes late' }); // that paragraph is in the next chapter: both stand on the page
    await gloss.waitFor();
    const [top, words] = await Promise.all([gloss, page.locator(`p[data-block="${block}"]`)].map(async l => (await l.boundingBox()).y));
    must(top > words - 40, `it stands ${Math.round(words - top)} px above its paragraph`);
  });

  await runner.check('where there is no margin it is about the thing in hand, also with a single agent', async () => {
    here = ['claude'];
    await at('library');
    next = { text: 'It is about charts.' };
    await page.waitForFunction(title => document.querySelector('.lib-title')?.textContent === title, book.title);
    await page.keyboard.press('@');
    await line.fill('What is this book about?');
    must((await page.textContent('.dl-dock .dl-title')) === book.title, 'it does not say what it is about');
    await page.click('.dl-send');
    await page.waitForFunction(() => /about charts/.test(document.querySelector('.dl-dock')?.innerText || ''));
    must(asked.at(-1).anchor.ref === book.work, `anchor ${JSON.stringify(asked.at(-1).anchor)}`);
  });

  await runner.check('opened out in the Library and put back, it leaves nothing behind; a third answer that fails says so', async () => {
    here = ['claude', 'codex', 'antigravity'];
    await at('library');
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
