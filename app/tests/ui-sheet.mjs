#!/usr/bin/env node
// UI test: the page of Markdown you edit where you read it (ui/js/mind/sheet.js). What you type changes, and nothing else
// in the file does: over a vault of 1,750 notes, with either kind of line end, by mouse and by keyboard.
import fs from 'node:fs';
import path from 'node:path';
import { blocksOf } from '../ui/js/mind/markdown.js';
import { createTempSyntheticVault } from './fixtures/generate-vault.mjs';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null,
  vault = null;

try {
  vault = await createTempSyntheticVault();
  const { dir } = vault;
  const notes = fs
    .readdirSync(dir, { recursive: true })
    .filter(n => n.endsWith('.md') && !/(^|[\\/])\./.test(n))
    .map(n => ({ name: n, text: fs.readFileSync(path.join(dir, n), 'utf8') }));

  await runner.check('a note is cut into blocks with nothing left out and nothing twice', async () => {
    must(notes.length > 1500, `only ${notes.length} notes`);
    for (const { name, text } of notes)
      for (const src of [text, text.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')]) {
        let at = 0;
        for (const b of blocksOf(src)) {
          must(b.start >= at && b.end >= b.start && !src.slice(at, b.start).trim(), `${name}: something between ${at} and ${b.start}`);
          at = b.end;
        }
        must(!src.slice(at).trim(), `${name}: its end belongs to no block`);
      }
  });

  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`);
  await page.waitForSelector('#main *', { state: 'attached' });
  /** Puts a sheet with these words on the page. */
  const lay = text =>
    page.evaluate(async text => {
      const { sheet } = await import('/ui/js/mind/sheet.js');
      const { h } = await import('/ui/js/dom.js');
      document.getElementById('desk')?.remove();
      if (window.laid) window.laid.destroy();
      window.said = text;
      const ctx = {
        link: (t, s) => h('span', { class: 'wl' }, s),
        tag: t => '#' + t,
        address: (u, kids) => h('a', { href: u }, kids),
        embed: t => h('span', null, t),
      };
      const complete = async q =>
        (await window.held) ||
        (await new Promise(r => setTimeout(r, window.slow || 0))) ||
        ['Harbour', 'Harvest'].filter(n => n.toLowerCase().startsWith(q.toLowerCase())).map(n => ({ label: n, insert: n }));
      window.laid = sheet({ text, ctx, complete, onChange: t => (window.said = t) });
      const desk = h('div', {
        id: 'desk',
        class: 'mind',
        style: { position: 'fixed', inset: 0, zIndex: 99, overflow: 'auto', background: '#fff', padding: '20px' },
      });
      desk.append(laid.el);
      document.body.append(desk);
    }, text);
  const said = () => page.evaluate(() => window.said);
  const now = () => page.evaluate(() => laid.text());

  await runner.check('a letter typed into a note, and taken out again, changes nothing else', async () => {
    const some = notes.filter(n => n.text.length > 200).filter((_, i, all) => i % Math.ceil(all.length / 14) === 0);
    must(some.length > 8, 'too few notes');
    for (const [i, { name, text }] of some.entries()) {
      const src = i % 2 ? text.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n') : text;
      await lay(src);
      must((await now()) === src, `${name}: laying it out changed it`);
      const blocks = page.locator('#desk .md-block:not(hr)');
      await blocks.nth((i * 3) % (await blocks.count())).click({ position: { x: 4, y: 6 } });
      if (!(await page.locator('.md-edit').count())) continue; // a link was pressed
      const at = await page.evaluate(() => document.activeElement.selectionStart);
      await page.keyboard.type('ß');
      const typed = await said();
      must(typed.length === src.length + 1 && typed.replace('ß', '') === src, `${name}: more than one letter changed (at ${at})`);
      await page.keyboard.press('Backspace');
      must((await said()) === src, `${name}: it did not come back`);
      await page.keyboard.press('Escape');
      must((await now()) === src, `${name}: leaving it changed it`);
    }
  });

  await runner.check('a file with both kinds of line end keeps each where it was', async () => {
    await lay('One.\r\n\r\nTwo.\n\nThree.\r\n');
    await page.locator('#desk .md-block').nth(1).click();
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    must((await said()) === 'One.\r\n\r\nTwo.!\n\nThree.\r\n', JSON.stringify(await said()));
  });

  await runner.check('a name put into a link that is closed already closes it once, and one step back brings your words again', async () => {
    const links = async (text, back, act) => {
      await lay(text + '\n');
      await page.locator('#desk .md-block').first().click();
      await page.keyboard.press('End');
      for (let i = 0; i < back; i++) await page.keyboard.press('ArrowLeft');
      await act();
      return page.evaluate(() => document.activeElement.value);
    };
    const mend = async () => {
      await page.keyboard.press('Backspace');
      await page.waitForSelector('.sheet-links');
      await page.keyboard.press('Enter');
    };
    const now = () => page.evaluate(() => document.activeElement.value);
    for (const [was, back, is, before] of [
      ['See [[Harbor]] now', 7, 'See [[Harbour]] now', 'See [[Harbr]] now'],
      ['See [[Harbor#Low water|the quay]] now', 26, 'See [[Harbour#Low water|the quay]] now', 'See [[Harbr#Low water|the quay]] now'],
      ['See [[Harbor|the quay]] and [[Harvest]]', 28, 'See [[Harbour|the quay]] and [[Harvest]]', 'See [[Harbr|the quay]] and [[Harvest]]'],
    ]) {
      const got = await links(was, back, mend);
      must(got === is, `${was} became ${got}`);
      await page.keyboard.press('Control+z');
      must((await now()) === before, `one step back gave ${await now()} instead of ${before}`);
    }
    // Closed by hand: behind a name you chose, and at the end of a link, but where none is closed the signs are yours.
    const choose = async (words, then) => {
      await page.keyboard.type(words);
      await page.waitForSelector('.sheet-links');
      await page.keyboard.press('Enter');
      await page.keyboard.type(then);
    };
    for (const [words, then, is] of [
      ['[[Harb', ']] and', 'To [[Harbour]] and'],
      ['[see [[Harb', ']', 'To [see [[Harbour]]]'],
      ['[[Harb', ' ]]', 'To [[Harbour]] ]]'],
    ]) {
      await links('To ', 0, async () => (await page.keyboard.type(' '), await choose(words, then)));
      // Enter may be faster than the names: then the link holds what you typed until they are there.
      await page.waitForFunction(is => document.activeElement.value.replace(/ +/g, ' ') === is, is, { timeout: 5000 }).catch(async () => must(false, `${words} and ${then}: ${await now()}`));
    }
    must((await links('A [[Harbour]] b', 4, () => page.keyboard.type(']] c'))) === 'A [[Harbour]] c b', 'stepped over: ' + (await now()));
    must((await links('A list', 0, () => page.keyboard.type(' x]] [[Harbour is mine]]'))) === 'A list x]] [[Harbour is mine]]', 'typed: ' + (await now()));
    // The names come after Enter
    await page.evaluate(() => (window.slow = 250));
    await links('To [[Harbr#Low water]]', 13, async () => {
      await page.keyboard.type('o');
      await page.waitForSelector('.sheet-links');
      await page.keyboard.type('u');
      await page.keyboard.press('Enter');
      await page.keyboard.type(']]!');
    });
    await page.waitForFunction(() => document.activeElement.value === 'To [[Harbour#Low water]]!').catch(async () => must(false, 'late: ' + (await now())));
    await page.evaluate(() => (window.slow = 0));
    await page.keyboard.press('Escape');
  });

  await runner.check('by keyboard: between blocks, on through a list, joined, undone', async () => {
    await lay('# Tides\n\nFirst.\n\n- [ ] salt\n- rope\n\nLast.\n');
    await page.locator('#desk .md-block', { hasText: 'First.' }).click();
    await page.keyboard.press('ArrowUp');
    must((await page.inputValue('.md-edit')) === '# Tides', 'up did not go to the heading');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    must((await page.inputValue('.md-edit')).startsWith('- [ ] salt'), 'down did not go to the list');
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('sail');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    must((await said()).includes('- rope\n- sail\n\n'), JSON.stringify(await said()));
    await page.keyboard.press('Escape');
    must(await page.locator('#desk .sheet').evaluate(e => e === document.activeElement), 'the focus was lost');
    await page.keyboard.press('Control+z');
    must((await said()) === '# Tides\n\nFirst.\n\n- [ ] salt\n- rope\n\nLast.\n', JSON.stringify(await said()));
    await page.locator('.md-box').click();
    must((await said()).includes('- [x] salt\n- rope'), 'the box was not ticked');
    await page.locator('#desk .md-block', { hasText: 'First.' }).click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Backspace');
    must((await said()).startsWith('# TidesFirst.\n\n- [x]'), JSON.stringify(await said()));
  });

  await runner.check('pressing the end and leaving it adds nothing; writing there makes a new paragraph', async () => {
    await lay('Only this.');
    await page.click('.sheet-end');
    await page.keyboard.press('Escape');
    must((await now()) === 'Only this.', JSON.stringify(await now()));
    await page.click('.sheet-end');
    await page.keyboard.type('a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
    must((await said()) === 'Only this.', JSON.stringify(await said()));
    await page.click('.sheet-end');
    await page.keyboard.type('And this.');
    must((await said()) === 'Only this.\n\nAnd this.', JSON.stringify(await said()));
  });

  await runner.check('Ctrl B, a word, Ctrl B: the word is bold and you go on plain', async () => {
    const write = async keys => {
      await lay('');
      await page.click('.sheet-end');
      for (const k of keys) await (k.startsWith('^') ? page.keyboard.press(k.slice(1)) : page.keyboard.type(k));
      return said();
    };
    const b = '^Control+b', i = '^Control+i';
    for (const [keys, is] of [
      [['One ', b, 'two', b, ' three.'], 'One **two** three.'],
      [['One ', b, 'two ', b, 'three.'], 'One **two** three.'],
      [['One ', i, 'two', i, ', three.'], 'One *two*, three.'],
      [['One ', b, i, 'two', i, b, ' three.'], 'One ***two*** three.'],
      [['One ', b, 'two ', i, 'three', i, ' four', b, '.'], 'One **two *three* four**.'],
      [['One ', b, b, 'two.'], 'One two.'],
      [['One two', b, b], 'One two'],
      [['One ', b, ' ', b, 'two.'], 'One  two.'],
      [['One ', b, 'two', b, b, ' and three', b, '.'], 'One **two and three**.'],
      [['One ', b, 'two ', i, 'three', i, ' four', b, b, ' five', b, '.'], 'One **two *three* four five**.'],
      [['One ', b, 'two ', i, 'three', b, ' four'], 'One **two *three*** four'],
    ]) {
      const got = await write(keys);
      must(got === is, `${keys.join(' ')}: ${JSON.stringify(got)} instead of ${JSON.stringify(is)}`);
    }
    await write(['One two', '^ArrowLeft', b]);
    must((await said()) === 'One **two**', 'the word at the caret: ' + JSON.stringify(await said()));
    await page.keyboard.press('Control+z');
    must((await said()) === 'One two', 'not taken back in one step: ' + JSON.stringify(await said()));
  });

  await runner.check('Ctrl B in one of several bold words takes the bold off all of them, and you stay where you are', async () => {
    // | is where you are, or both ends of what is chosen.
    for (const [was, key, is] of [
      ['One **two th|ree four** five', 'b', 'One two th|ree four five'],
      ['One **two |three| four** five', 'b', 'One **two** |three| **four** five'],
      ['One *two th|ree four* five', 'i', 'One two th|ree four five'],
      ['One ***two th|ree*** four', 'b', 'One *two th|ree* four'],
      ['One ***two th|ree*** four', 'i', 'One **two th|ree** four'],
      ['One **two *th|ree x* four** five', 'b', 'One two *th|ree x* four five'],
      ['One **two *th|ree x* four** five', 'i', 'One **two th|ree x four** five'],
      ['One **two *three* fo|ur five** six', 'b', 'One two *three* fo|ur five six'],
      ['One **two** th|ree **four** five', 'b', 'One **two** **|three|** **four** five'],
      ['One **two th|ree** four', 'i', 'One **two *|three|*** four'],
      ['One **two `a ** b` th|ree** four', 'b', 'One two `a ** b` th|ree four'],
      ['One `a **b` th|ree `c** d` four', 'b', 'One `a **b` **|three|** `c** d` four'],
      ['**the area is 5*3 me|tres** now', 'b', 'the area is 5*3 me|tres now'],
      ['One __two th|ree four__ and _five_', 'b', 'One two th|ree four and _five_'],
      ['One ==two **th|ree four** five== six', 'b', 'One ==two th|ree four five== six'],
      // Stars that are not drawn as such are none of its business.
      ['The optimum $x^*$ and its du|al $y^*$ agree.', 'i', 'The optimum $x^*$ and its *|dual|* $y^*$ agree.'],
      ['- 2*4 screws\n- wood gl|ue\n- 3*6 boards', 'i', '- 2*4 screws\n- wood *|glue|*\n- 3*6 boards'],
      ['- 2**3 is 8\n- then th|is\n- 3**2 is 9', 'b', '- 2**3 is 8\n- then **|this|**\n- 3**2 is 9'],
      ['**the area is 5*3 me|tres** now', 'i', '**the area is 5*3 *|metres|*** now'],
      ['See [[a*b]] and th|en [[c*d]].', 'i', 'See [[a*b]] and *|then|* [[c*d]].'],
      ['From https://a.org/*/b to|day https://a.org/*/c', 'i', 'From https://a.org/*/b *|today|* https://a.org/*/c'],
      ['> [!note] 2*4 screws\n> and th|en 3*6 boards', 'i', '> [!note] 2*4 screws\n> and *|then|* 3*6 boards'],
      ['* one\n* |*Dune* by Herbert', 'i', '* one\n* *|**Dune* by Herbert'],
    ]) {
      await lay(was.replaceAll('|', ''));
      await page.locator('#desk .md-block').first().click();
      const box = page.locator('#desk textarea').first();
      await box.waitFor();
      const ends = [was.indexOf('|'), was.lastIndexOf('|')].map((x, i) => (i && x !== was.indexOf('|') ? x - 1 : x));
      await box.evaluate((e, [a, z]) => e.setSelectionRange(a, z), ends);
      await page.keyboard.press('Control+' + key);
      const got = await box.evaluate(e => (e.selectionStart === e.selectionEnd ? e.value.slice(0, e.selectionStart) + '|' + e.value.slice(e.selectionStart) : e.value.slice(0, e.selectionStart) + '|' + e.value.slice(e.selectionStart, e.selectionEnd) + '|' + e.value.slice(e.selectionEnd)));
      must(got === is, `${key} in ${was}: ${got} instead of ${is}`);
      await page.keyboard.press('Control+z');
      must((await box.inputValue()) === was.replaceAll('|', ''), 'not taken back in one step: ' + (await box.inputValue()));
      await page.keyboard.press('Escape');
    }
  });

  await runner.check('names are offered after [[', async () => {
    await lay('See ');
    await page.click('.sheet-end');
    await page.keyboard.type('[[har');
    await page.waitForFunction(() => /Harvest/.test(document.querySelector('.sheet-links')?.textContent)); // the list is drawn again when the names come
    const looks = await page.evaluate(() => { const c = getComputedStyle(document.querySelector('.sheet-links')); return [c.position, c.zIndex, c.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'clear' : 'filled'].join(' '); });
    must(looks === 'fixed 60 filled', 'the names do not lie on top of the page: ' + looks);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    must((await said()).endsWith('[[Harvest]]'), JSON.stringify(await said()));
  });

  await runner.check('the name you moved to stays chosen when more names come', async () => {
    await lay('See ');
    await page.click('.sheet-end');
    await page.keyboard.type('[[h');
    await page.waitForSelector('.sheet-links');
    await page.evaluate(() => {
      window.held = new Promise(r => (window.letGo = r));
    });
    await page.keyboard.type('ar');
    await page.keyboard.press('ArrowDown');
    const before = await page.$('.sheet-links');
    must((await page.textContent('.sheet-links .on')).includes('Harvest'), 'it was not chosen');
    await page.evaluate(() => (window.letGo(), (window.held = null)));
    await page.waitForFunction(was => !was.isConnected && document.querySelector('.sheet-links'), before);
    must((await page.textContent('.sheet-links .on')).includes('Harvest'), 'another one is chosen now');
    await page.keyboard.press('Enter');
    must((await said()).endsWith('[[Harvest]]'), JSON.stringify(await said()));
  });

  await runner.check('names that come late are never those of something else', async () => {
    await lay('');
    await page.evaluate(() => (window.slow = 400));
    await page.click('.sheet-end');
    await page.keyboard.type('See [[');
    await page.waitForSelector('.sheet-links');
    await page.keyboard.type('harv');
    await page.keyboard.press('Enter');
    await page.keyboard.type(' today');
    await page.waitForFunction(() => /Harvest\]\] today$/.test(window.said), null, { timeout: 5000 }).catch(() => {});
    must((await said()) === 'See [[Harvest]] today', JSON.stringify(await said()));
    await lay('');
    await page.click('.sheet-end');
    await page.keyboard.type('[[');
    await page.waitForSelector('.sheet-links');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.type('harb');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.said === '[[Harbour]]');
    await page.evaluate(() => (window.slow = 0));
  });

  await runner.check('a name is only put where you were writing', async () => {
    await lay('Start  end of a sentence.');
    await page.click('#desk .md-block');
    await page.keyboard.press('Home');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.type('[[har');
    await page.waitForSelector('.sheet-links');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    must((await said()) === 'Start [[har end of a sentence.\n', JSON.stringify(await said()));
    must((await page.locator('.sheet-links').count()) === 0, 'the names are still offered');
    await page.keyboard.type('[[har');
    await page.waitForSelector('.sheet-links');
    await page.evaluate(() => laid.set('Another note.'));
    must((await page.locator('.sheet-links').count()) === 0, 'the names outlive the note');
  });

  await runner.check('half-written blocks are drawn, whatever they end in', async () => {
    for (const src of ['Hello\n\n$$', '%%', '$$', '```', 'Part I | The Sea\n---', 'A | B\n:---', '# a\u2028b', '---', '> [!note]', '- ', '[^1]:', '|\n|-|'])
      await lay(src), must((await now()) === src, JSON.stringify(src));
    await lay('# C#\n\n- a\n1. b');
    must((await page.textContent('#desk h2')) === 'C#', await page.textContent('#desk h2'));
    must((await page.locator('#desk ul li').count()) === 1 && (await page.locator('#desk ol li').count()) === 1, 'two kinds of list are one');
  });

  await runner.check('every box ticks itself, in files with both kinds of line end and in quotes', async () => {
    const src = '- [ ] one\r\n- [ ] two\r\n- [ ] three\r\n\n> [!todo] For May\r\n> - [ ] four\n>- [ ] five\n\nEnd.\n';
    for (const [i, word] of ['one', 'two', 'three', 'four', 'five'].entries()) {
      await lay(src);
      await page.locator('#desk .md-box').nth(i).click();
      must((await said()) === src.replace('[ ] ' + word, '[x] ' + word), JSON.stringify(await said()));
    }
  });

  await runner.check('Tab leaves the page, and Ctrl+Z takes back what was written for you', async () => {
    await lay('- salt');
    await page.evaluate(() => document.getElementById('desk').append(Object.assign(document.createElement('button'), { id: 'next', textContent: 'Next' })));
    await page.click('.sheet-end');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    must(await page.evaluate(() => document.activeElement.id === 'next'), 'Tab does not get out');
    await page.click('#desk .md-block', { position: { x: 40, y: 8 } });
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    must((await said()) === '- salt\n- ', JSON.stringify(await said()));
    await page.keyboard.press('Control+z');
    must((await said()) === '- salt', JSON.stringify(await said()));
    await lay('One.\n\nTwo.');
    await page.locator('#desk .md-block').nth(1).click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Backspace');
    must((await said()) === 'One.Two.', JSON.stringify(await said()));
    await page.keyboard.press('Control+z');
    must((await said()) === 'One.\n\nTwo.', JSON.stringify(await said()));
  });

  await runner.check('nothing written in a note can run', async () => {
    await lay('[a](java\tscript:window.ran=1) [b](\x01javascript:window.ran=1) [c]( javascript:window.ran=1)');
    must((await page.locator('#desk a').count()) === 0, 'an address that runs is a link');
    await lay('<img src=x onerror="window.ran=1"> [press](javascript:window.ran=1) [page](https://example.org/a) [note](other.md)');
    const links = await page.locator('#desk a').evaluateAll(a => a.map(x => x.getAttribute('href')));
    must(links.join() === 'https://example.org/a,other.md', links.join());
    must((await page.locator('#desk img').count()) === 0 && !(await page.evaluate(() => window.ran)), 'something ran');
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  if (vault && vault.cleanup) await vault.cleanup();
}
process.exit(runner.finish() ? 1 : 0);
