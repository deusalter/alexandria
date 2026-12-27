#!/usr/bin/env node
// UI test: Discoveries between your own notes and a book. The notes and the discoveries are real files of an archive,
// read through the real endpoints; only what an agent would say is made up here.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  alone = null, // an archive with notes and no book
  browser = null;

const POND = `---
title: "On keeping a pond"
tags: [attention]
---

# On keeping a pond

He measures everything. I used to read this as **thrift**, and now I [[Soundings|think again]].

> A thing you have measured can no longer *flatter* you.

- the bean-field
`;
const SAID = 'I used to read this as **thrift**, and now I [[Soundings|think again]].';
const MARGIN = 'Every margin is a conversation.\n';
const LONG = 'Whether a government that knows very well it is wrong will ever be the one to say so first, or wait for its pilots';

try {
  srv = await startRealServer();
  const file = (...name) => path.join(srv.archiveDir, ...name);
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), text);
  };
  const call = async (method, place, body) => {
    const res = await fetch(srv.baseUrl + place, {
      method,
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${place}: ${await res.text()}`);
    return res.json();
  };
  write('memory/notes/Reading/On keeping a pond.md', POND);
  write('memory/notes/Essays/Margins.md', MARGIN);
  write('memory/notes/Diary/Tuesday.md', 'Nobody’s business.\n');
  await call('GET', '/api/notes/tree?sync=1');
  await call('PUT', '/api/notes/privacy', { folder: 'Diary', allowAgents: false });
  const imported = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' },
    body: createSampleEpub(),
  });
  if (!imported.ok) throw new Error(`import failed: ${await imported.text()}`);

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] })); // on any computer
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const at = place => page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${place}`).then(() => page.reload());

  await at('library');
  await page.waitForFunction(() => window.ALEXANDRIA?.works.length);
  const book = await page.evaluate(async () => {
    const w = ALEXANDRIA.works[0],
      t = await ALEXANDRIA.loadText(w.anchorTexts[0]),
      b = t.blocks.find(b => b.kind !== 'head' && b.text && b.text.length > 40),
      quote = b.text.split(/(?<=\.)\s/)[0],
      start = b.text.indexOf(quote);
    return { id: w.id, name: w.short || w.title, node: { ref: b.id, start, end: start + quote.length, quote, role: '' } };
  });
  const words = (folder, title, text, quote) => {
    const start = text.indexOf(quote);
    return { ref: `note:${folder}/${title}.md`, start, end: start + quote.length, quote, role: '', title, folder };
  };
  const pond = words('Reading', 'On keeping a pond', POND, SAID),
    margin = words('Essays', 'Margins', MARGIN, 'Every margin is a conversation.');
  const put = (id, more) =>
    write(
      `discoveries/${id}.json`,
      JSON.stringify({
        id,
        date: '2026-12-01',
        agent: 'claude',
        kind: 'resonance',
        title: 'A measure',
        thesis: 'What joins them.',
        explanation: '',
        strength: 0.8,
        status: 'new',
        motifs: [],
        answers: [],
        nodes: [pond, book.node],
        ...more,
      }),
    );
  put('d-001');
  put('d-002', { status: 'kept', title: LONG, nodes: [pond, margin] });
  put('d-003', { status: 'contested', title: 'Two of yours', nodes: [margin, pond], response: { text: 'Counting is  not\na guard.' } });

  await runner.check('a note stands across from a book as a page of its own, without its marks', async () => {
    await at('discovery/d-001');
    await page.waitForSelector('.leaf.l strong');
    const l = page.locator('.leaf.l');
    must((await l.locator('.lf-book').innerText()) === 'On keeping a pond', 'the note is not named');
    must((await l.locator('.lf-chapter').innerText()).toLowerCase() === 'reading', 'its folder is not named');
    must(
      (await l.locator('.lf-words').innerText()) === 'I used to read this as thrift, and now I think again.',
      'its words are not read as a page',
    );
    const all = await l.locator('.lf-text').innerText();
    must(!/[*[\]>#]|tags:/.test(all), `marks are showing: ${all}`);
    must(all.includes('can no longer flatter you.') && !all.includes('On keeping a pond'), `the page is not whole: ${all}`);
    must((await l.locator('.lf-text.mk-you').count()) === 1, 'your words do not look like yours');
    must((await page.locator('.leaf.r .lf-text.mk-book').count()) === 1, 'the book does not look like a book');
  });

  await runner.check('its head leads to the note', async () => {
    await page.click('.leaf.l .lf-head');
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#human-memory/n/Reading/On keeping a pond.md');
    await page.waitForSelector('.sheet');
  });

  await runner.check('a note that was changed since is found again, and words you took out still stand', async () => {
    write(
      'memory/notes/Reading/On keeping a pond.md',
      POND.replace('He measures everything.', 'He measures everything he can see from the door.'),
    );
    await at('discovery/d-001');
    await page.waitForSelector('.leaf.l strong');
    must(
      (await page.innerText('.leaf.l .lf-words')) === 'I used to read this as thrift, and now I think again.',
      'the wrong words are lifted',
    );
    must((await page.innerText('.leaf.l .lf-text')).includes('from the door'), 'the page is not the note as it is now');
    write('memory/notes/Reading/On keeping a pond.md', 'Something else.\n');
    await at('discovery/d-001');
    await page.waitForSelector('.leaf.l strong');
    must(
      (await page.innerText('.leaf.l .lf-text')).trim() === 'I used to read this as thrift, and now I think again.',
      'the words do not stand alone',
    );
    write('memory/notes/Reading/On keeping a pond.md', POND);
  });

  await runner.check('a note changed in another program while it lies open here is followed at once', async () => {
    await at('discovery/d-001');
    await page.waitForSelector('.leaf.l strong');
    write('memory/notes/Reading/On keeping a pond.md', POND.replace('- the bean-field', '- the bean-field\n- the ice in March'));
    await page.waitForFunction(() => document.querySelector('.leaf.l .lf-text')?.textContent.includes('the ice in March'));
    must((await page.innerText('.leaf.l .lf-words')) === 'I used to read this as thrift, and now I think again.', 'other words are lifted');
    write('memory/notes/Reading/On keeping a pond.md', POND);
    await page.waitForFunction(() => !document.querySelector('.leaf.l .lf-text').textContent.includes('the ice in March'));
  });

  await runner.check('in the index a note goes by its name, and no title is cut; one alone stands there whole', async () => {
    await at('discovery/kept');
    await page.waitForSelector('.ix-row');
    must((await page.locator('.ix-book').allInnerTexts()).join('|') === 'On keeping a pond|Margins', 'the notes are not named');
    must(!/[*[\]]/.test(await page.innerText('.ix-words.l')), 'marks are showing');
    const cut = await page.evaluate(() => {
      const t = document.querySelector('.ix-title'),
        row = t.closest('.ix-row').getBoundingClientRect(),
        r = t.getBoundingClientRect();
      return t.scrollWidth > t.clientWidth + 1 || r.top < row.top - 1 || r.bottom > row.bottom + 1;
    });
    must(!cut && (await page.innerText('.ix-title')) === LONG, 'the title is cut');
    must(!(await page.isVisible('.ix-find')), 'there is nothing to find among one');
    must((await page.innerText('.ix-words.l')).replace(/\s+/g, ' ') === 'I used to read this as thrift, and now I think again.', 'its words are not there');
    const whole = await page.$$eval('.ix-words', all => all.map(e => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1));
    must(whole.join() === 'true,true', 'its words are cut');
  });

  await runner.check('an agent answers what you said against it, when you let it', async () => {
    let asked = null;
    await page.route(/\/api\/discoveries\/d-003\/answer$/, route => {
      asked = route.request().postDataJSON();
      const answer = { agent: 'claude', text: 'Then I read you wrongly.' },
        was = JSON.parse(fs.readFileSync(file('discoveries/d-003.json'), 'utf8'));
      return route.fulfill({ json: { ok: true, answer, discovery: { ...was, answers: [answer] } } });
    });
    await at('discovery/d-003');
    await page.waitForSelector('.th-reply');
    must((await page.locator('.th-answer').count()) === 0, 'there is an answer already');
    must(!asked, 'it was asked by itself');
    await page.click('text=Let Claude Code answer');
    await page.waitForSelector('.th-answer');
    must(asked.agent === 'claude', 'another agent was asked');
    must((await page.innerText('.th-answer')).trim() === 'Claude Code Then I read you wrongly.', 'the answer is not there, with its name');
    must((await page.textContent('.th-reply')) === 'Counting is  not\na guard.', 'your words were changed');
    must((await page.locator('text=Let Claude Code answer').count()) === 0, 'it is offered twice');
  });

  await runner.check('you choose a folder of yours and a book, and only agents that can look are offered', async () => {
    await call('PUT', '/api/discoveries/settings', { mode: 'off' }); // as an archive starts
    const sent = [];
    let look = { reason: 'Nothing worth your time.' };
    await page.route(/\/api\/discoveries\/look$/, async route => {
      sent.push({ ...route.request().postDataJSON(), mode: (await call('GET', '/api/discoveries/settings')).mode });
      return route.fulfill({ contentType: 'text/event-stream', body: `event: none\ndata: ${JSON.stringify(look)}\n\n` });
    });
    await page.route(/\/api\/discoveries\/settings$/, async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      return route.fulfill({ response: res, json: { ...(await res.json()), supportedAgents: ['claude', 'codex'] } });
    });
    await at('discovery/look');
    const first = page.locator('.pick').nth(0),
      second = page.locator('.pick').nth(1);
    await first.waitFor();
    must(
      (await first.getByRole('radio').allTextContents()).join('|') === ['All you wrote', 'Your notes', 'Essays', 'Reading'].join('|'),
      `offered: ${await first.getByRole('radio').allTextContents()}`,
    );
    await page.click('.th-acts [aria-haspopup=menu]');
    await page.waitForSelector('.mind-menu');
    must(
      (await page.locator('.mind-menu button, .mind-menu [role^=menuitem]').allInnerTexts()).length === 2,
      'an agent that cannot look is offered',
    );
    await page.keyboard.press('Escape');
    await first.getByRole('radio', { name: 'Reading' }).click();
    await second.getByRole('radio', { name: 'Reading' }).click();
    await page.click('text=Look between them');
    await page.waitForSelector('text=Choose two different folders.');
    must(!sent.length, 'one folder was looked at against itself');
    must((await call('GET', '/api/discoveries/settings')).mode === 'off', 'it was turned on for nothing');
    await second.getByRole('radio', { name: book.name }).click();
    const question = page.locator('.fd-ask p'),
      settings = () => call('GET', '/api/discoveries/settings');
    await page.click('text=Look between them');
    await question.waitFor();
    must(/^May Claude Code read up to \d+ passages from your books and your writing each time it looks\? Never private ones\.$/.test(await question.innerText()), 'it does not say what is sent');
    await page.keyboard.press('Escape');
    await first.waitFor();
    must((await settings()).asks && !sent.length, 'leaving the question answered it');
    const held = () => page.evaluate(() => document.activeElement.textContent);
    must((await held()) === 'Look between them', `after Esc the keyboard is on: ${await held()}`);
    await page.click('text=Look between them');
    await page.locator('.fd-ask').getByRole('button', { name: 'No', exact: true }).click();
    await first.waitFor();
    must((await settings()).asks && (await settings()).mode === 'off' && !sent.length, 'a no was not kept to');
    must((await held()) === 'Look between them', `after No the keyboard is on: ${await held()}`);
    must(!(await page.locator('.fd-ask').count()), 'after No it asks again');
    await page.locator('text=Look between them').focus();
    await page.keyboard.press('Enter');
    await question.waitFor();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    must((await settings()).asks && !sent.length, 'Enter alone answered it');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.th-working.ended');
    must(!(await settings()).asks && sent.length === 1, 'a yes did not begin the look, once');
    must((await page.innerText('.th-working')) === 'Nothing worth your time.', 'it does not say how it ended');
    must(JSON.stringify(sent[0].between) === JSON.stringify(['note-folder:Reading', book.id]), `sent: ${JSON.stringify(sent[0])}`);
    must(sent[0].mode === 'ask', 'asking did not turn it on');

    look = { reason: 'Known.', existingDiscoveryId: 'd-002' };
    await page.click('text=Look elsewhere');
    await page.click('text=Look between them');
    await page.waitForFunction(() => location.hash === '#discovery/d-002');
    await page.waitForSelector('.join .th-title');
  });

  await runner.check('a few a day without a yes to this much: you are asked once, by itself, and your finds stay', async () => {
    const kept = JSON.parse(fs.readFileSync(file('discoveries/settings.json'), 'utf8'));
    fs.writeFileSync(file('discoveries/settings.json'), JSON.stringify({ ...kept, mode: 'daily', yes: { agent: 'claude', passages: 2 } }));
    await page.reload();
    await at('discovery/d-001');
    await page.waitForSelector('.fd-ask');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.finds:not(:has(.fd-ask)) .th-title');
    const menu = page.locator('.fd-look [aria-haspopup=menu]'),
      pick = async name => (await menu.click(), page.locator('.mind-menu').getByText(name, { exact: true }).click());
    must(/^Off/.test(await menu.innerText()), 'it says it is on, and nothing is sent');
    await pick('A few a day');
    await page.waitForSelector('.fd-ask');
    const saved = page.waitForResponse(res => res.request().method() === 'PUT' && res.url().endsWith('/api/discoveries/settings'));
    await pick('Off');
    await page.waitForSelector('.finds:not(:has(.fd-ask)) .th-title');
    await saved;
    must((await call('GET', '/api/discoveries/settings')).mode === 'off', 'Off was not kept');
    await page.waitForFunction(() => document.activeElement?.closest('.fd-look, .th-acts'));
    await pick('A few a day');
    await page.click('.fd-ask >> text=Yes');
    await page.waitForSelector('.finds:not(:has(.fd-ask)) .th-title');
    const now = await call('GET', '/api/discoveries/settings');
    must(!now.asks && now.mode === 'daily', 'the yes was not kept');
    // Changed elsewhere, as in Settings: it stands here when you come back.
    await page.waitForFunction(() => document.querySelector('.fd-look [aria-haspopup=menu]')?.innerText.startsWith('A few a day'));
    await page.evaluate(() => (location.hash = '#library'));
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    await call('PUT', '/api/discoveries/settings', { mode: 'off' });
    await page.evaluate(() => (location.hash = '#discovery/d-001'));
    await page.waitForFunction(() => document.querySelector('.fd-look [aria-haspopup=menu]')?.innerText.startsWith('Off'));
    // An old "A few a day" without a yes, left with Esc: a look you press and allow does not turn it on again.
    fs.writeFileSync(file('discoveries/settings.json'), JSON.stringify({ ...kept, mode: 'daily', yes: null }));
    await page.reload();
    await page.waitForSelector('.fd-ask');
    await page.keyboard.press('Escape');
    await page.evaluate(() => (location.hash = '#discovery/look'));
    await page.click('text=Look between them');
    const said = page.waitForResponse(res => res.request().method() === 'PUT' && res.url().endsWith('/api/discoveries/settings'));
    await page.click('.fd-ask >> text=Yes');
    await said;
    must((await call('GET', '/api/discoveries/settings')).mode === 'ask', 'looks nobody asked for were turned on');
    await page.waitForSelector('.th-working.ended, .join:not(.choosing) .th-title');
    await call('PUT', '/api/discoveries/settings', { mode: 'ask' });
  });

  await runner.check('a double click is no yes to a question you have not read', async () => {
    const settings = () => call('GET', '/api/discoveries/settings'),
      puts = [];
    const kept = JSON.parse(fs.readFileSync(file('discoveries/settings.json'), 'utf8'));
    fs.writeFileSync(file('discoveries/settings.json'), JSON.stringify({ ...kept, mode: 'ask', yes: null }));
    await at('discovery/look');
    await page.click('text=Look between them');
    const yes = page.locator('.fd-ask').getByRole('button', { name: 'Yes', exact: true });
    await yes.click({ trial: true }); // it can be pressed now
    const box = await yes.boundingBox();
    // The first yes is refused, as when another agent was chosen meanwhile, and the question stands there anew.
    await page.route(/\/api\/discoveries\/settings$/, async route => {
      if (route.request().method() !== 'PUT') return route.fallback();
      puts.push(route.request().postDataJSON());
      return puts.length === 1 ? route.fulfill({ status: 409, json: { error: 'Another agent has been chosen since you were asked.' } }) : route.fallback();
    });
    // What a click in the same place would meet, the moment each new question stands there.
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.evaluate(([x, y]) => {
      window.__met = [];
      new MutationObserver(() => {
        if (document.querySelector('.fd-ask')) window.__met.push(document.elementFromPoint(x, y)?.textContent);
      }).observe(document.body, { childList: true, subtree: true });
    }, [x, y]);
    const again = page.waitForResponse(r => r.request().method() === 'GET' && r.url().endsWith('/api/discoveries/settings'));
    await page.mouse.click(x, y);
    await again;
    await yes.click({ trial: true });
    const met = await page.evaluate(() => window.__met);
    must(met.length && !met.includes('Yes'), `the second click would say yes to a new question: ${met.map(t => String(t).slice(0, 20))}`);
    must(puts.length === 1 && (await settings()).asks, 'the refused yes was kept');
    await yes.click();
    await page.waitForSelector('.th-working.ended, .join:not(.choosing) .th-title');
    must(puts.length === 2 && !(await settings()).asks, 'the yes that was meant was not kept');
  });

  await runner.check('coming back from your notes, what you changed there is seen here', async () => {
    const offered = () => page.locator('.pick').nth(0).getByRole('radio').allTextContents();
    const away = async () => {
      await page.evaluate(() => (location.hash = '#library'));
      await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    };
    const to = place => page.evaluate(p => (location.hash = '#' + p), place);
    await at('discovery/d-001');
    await page.waitForSelector('.leaf.l strong');
    await away();
    write('memory/notes/Reading/On keeping a pond.md', POND.replace('He measures everything.', 'He measures all of it.'));
    await to('discovery/d-001');
    await page.waitForFunction(() => document.querySelector('.leaf.l .lf-text')?.innerText.includes('measures all of it'));
    write('memory/notes/Reading/On keeping a pond.md', POND);
    write('memory/notes/Letters/Sent/To the harbour master.md', 'The slip is dry at low water.\n');
    await call('GET', '/api/notes/tree?sync=1');

    await at('discovery/look');
    await page.waitForFunction(() => document.querySelector('.pick')?.innerText.includes('Letters')); // it is there a moment after the page
    must((await offered()).includes('Reading'), 'the folder is not offered');
    await away();
    await call('PUT', '/api/notes/privacy', { folder: 'Reading', allowAgents: false });
    await call('PUT', '/api/notes/privacy', { folder: 'Letters/Sent', allowAgents: false }); // all there is in Letters
    await to('discovery/look');
    await page.waitForFunction(() => document.querySelector('.pick') && !document.querySelector('.pick').innerText.includes('Reading'));
    must(!(await offered()).includes('Letters'), 'a folder with nothing an agent may read is offered');
    must((await offered()).includes('Your notes'), 'your other notes are not offered');

    // Of a private folder, the one in it that they may read.
    await away();
    write('memory/notes/Letters/Heard/From the harbour.md', 'She says the slip is dry.\n');
    await call('GET', '/api/notes/tree?sync=1');
    await call('PUT', '/api/notes/privacy', { folder: 'Letters', allowAgents: false });
    await call('PUT', '/api/notes/privacy', { folder: 'Letters/Heard', allowAgents: true });
    await to('discovery/look');
    await page.waitForFunction(() => document.querySelector('.pick')?.innerText.includes('Heard')).catch(async () => must(false, 'a folder they may read, in one they may not, is not offered: ' + (await offered()).join(', ')));
    must(!(await offered()).some(x => ['Letters', 'Sent'].includes(x)), 'what is private is offered');

    // Another of the same name: both say where they are.
    await away();
    write('memory/notes/Garden/Heard/At the gate.md', 'The plums are in.\n');
    await call('GET', '/api/notes/tree?sync=1');
    await call('PUT', '/api/notes/privacy', { folder: 'Garden', allowAgents: false });
    await call('PUT', '/api/notes/privacy', { folder: 'Garden/Heard', allowAgents: true });
    await to('discovery/look');
    await page.waitForFunction(() => /Garden \/ Heard/.test(document.querySelector('.pick')?.innerText)).catch(async () => must(false, 'two folders of one name look the same: ' + (await offered()).join(', ')));
    must((await offered()).includes('Letters / Heard') && !(await offered()).includes('Heard'), 'two folders of one name look the same: ' + (await offered()).join(', '));

    // With the notes in no folder kept from the agents, all of them together cannot be read.
    await away();
    await call('PUT', '/api/notes/privacy', { folder: '', allowAgents: false });
    await call('PUT', '/api/notes/privacy', { folder: 'Essays', allowAgents: true });
    await to('discovery/look');
    await page.waitForFunction(() => document.querySelector('.pick') && !document.querySelector('.pick').innerText.includes('Your notes'));
    must((await offered()).includes('Essays'), 'a folder they may read is not offered');
  });

  await runner.check('an agent may lay your notes out too: side by side, on a path, and beside a chapter', async () => {
    const [text, a, b] = [book.node.ref.split(':')[0], pond.ref, margin.ref];
    const to = place => page.evaluate(p => (location.hash = '#' + p), place);
    const lay = (verb, params) =>
      page.evaluate(d => window.alexandria.direct([d])[0], { agent: 'claude', verb, target: {}, params, reason: 'You asked.' });
    const shown = async (verb, params, where) => {
      const r = await lay(verb, params);
      must(r.status === 'applied', r.why);
      await page.waitForFunction(
        where =>
          [...document.querySelectorAll(where + ' .lf-words')].some(
            w => w.textContent === 'He measures everything. I used to read this as thrift, and now I think again.',
          ),
        where,
      ); // drawn, without its marks
      const names = await page.locator(where + ' .lf-book').allTextContents();
      must(names.includes('On keeping a pond') && names.includes('Margins'), names.join());
    };
    await to('library');
    await shown('passages.gather', { title: 'Kept', passages: [{ ref: a }, { ref: b }] }, '.ga-row');
    await shown('desk.set', { chapter: text, beside: [b, a] }, '.dk');
    const r = await lay('thread.follow', {
      title: 'Kept',
      stops: [
        { ref: a, why: 'First.' },
        { ref: book.node.ref, why: 'Then.' },
        { ref: b, why: 'Last.' },
      ],
    });
    must(r.status === 'applied', r.why);
    await page.waitForFunction(
      () => decodeURIComponent(location.hash).endsWith('/Reading/On keeping a pond.md') && document.querySelector('.path .pa-why'),
    );
    await page.evaluate(() => window.alexandria.revert());
  });

  await runner.check('without a book, there is still something to find between two of your notes', async () => {
    alone = await startRealServer();
    const folder = path.join(alone.archiveDir, 'memory/notes/Essays');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'Margins.md'), MARGIN);
    fs.writeFileSync(path.join(folder, 'Counting.md'), 'Counting is not a guard.\n');
    await fetch(alone.baseUrl + '/api/notes/tree?sync=1', { headers: alone.headers });
    const other = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(other, alone);
    const p = await other.newPage();
    await p.goto(`${alone.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#discovery`);
    await p.waitForSelector('.pick');
    must((await p.locator('.pick').nth(0).innerText()).includes('Essays'), 'your folder is not offered');
    await other.close();
  });

  await runner.check('one book and one draft are enough to look between', async () => {
    const place = path.join(alone.archiveDir, 'memory/notes/Essays');
    fs.rmSync(place, { recursive: true });
    await fetch(alone.baseUrl + '/api/notes/tree?sync=1', { headers: alone.headers });
    const send = (where, headers, body) => fetch(alone.baseUrl + where, { method: 'POST', headers: { ...alone.headers, ...headers }, body });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, alone);
    const p = await ctx.newPage();
    await p.goto(`${alone.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#discovery`);
    await p.waitForSelector('text=Add two books');
    const lying = () => p.evaluate(() => [...document.querySelectorAll('.lying .leaf')].map(l => l.words?.textContent || ''));
    must((await lying()).join('|') === '|' && (await p.locator('.threads path').count()) === 2, 'two empty pages do not lie there, joined');
    const made = await (await send('/api/manuscripts', { 'Content-Type': 'application/json' }, JSON.stringify({ title: 'On counting', kind: 'essay' }))).json();
    await p.reload();
    await p.waitForSelector('text=Add two books'); // nothing is written in it yet
    const write = async text => {
      const at = `${alone.baseUrl}/api/manuscripts/${made.manuscript.id}/draft`,
        sheet = await (await fetch(at, { headers: alone.headers })).json(),
        [n] = Object.keys(sheet.texts).concat('01');
      const kept = await fetch(at, {
        method: 'PUT',
        headers: { ...alone.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ base: { [n]: sheet.texts[n]?.rev ?? null }, order: [{ n: Number(n), title: 'One' }], texts: { [n]: text } }),
      });
      must(kept.ok, 'the draft is not kept: ' + (await kept.text()));
    };
    await write('Counting is not a guard against anything.');
    await p.reload();
    await p.waitForSelector('text=Add a book');
    must((await send('/api/import', { 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' }, createSampleEpub())).ok, 'import failed');
    await p.reload();
    await p.waitForSelector('text=Look between them');
    // With nothing in the draft, your only book lies open where it begins, and the page beside it is empty.
    await write('');
    await p.reload();
    await p.waitForSelector('text=Add another book');
    await p.waitForFunction(() => document.querySelector('.lying .leaf.l .lf-words')?.textContent.length > 20);
    const [words, none] = await lying(),
      works = await p.evaluate(() => fetch('/api/texts/' + window.ALEXANDRIA.works.find(w => !w.guide && w.anchorTexts?.length).anchorTexts[0]).then(r => r.text()));
    must(works.includes(words) && none === '', `it shows “${words}” and “${none}”`);
    await ctx.close();
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  if (alone) await alone.stop();
}
process.exit(runner.finish() ? 1 : 0);
