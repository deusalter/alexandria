#!/usr/bin/env node
// UI test: a chapter an agent folded to its argument: every word is there and opens, by hand and by keyboard, and what you came
// for, wrote or ask about is not shut.
import { besideThePage } from './helpers/beside.mjs';
import { must, rearrangeSuite } from './helpers/rearrange.mjs';

await rearrangeSuite(async ({ check, srv, ctx, page, errors, post, at, book, road, mine, direct, is, quiet, start, signed, stepBack }) => {
  await check('a chapter folded to its argument: the words are all there, and any of them opens', async () => {
    const text = book('The Salt Road').texts[0];
    await at('reader/' + text.id);
    await page.waitForSelector('[data-block]');
    const words = () => page.evaluate(id => document.querySelector(`.book[data-text="${id}"] .column`).textContent.replace(/\u00A0/g, ' ').replace(/\u00AD/g, ''), text.id); // where a line may end is not one of them
    const before = await words();
    const [r] = await direct('page.fold', { text: text.id, keep: [road.id] });
    must(r.status === 'applied', r.why);
    const shut = page.locator('.shut');
    await shut.first().waitFor();
    const n = await shut.count();
    must(n === text.blocks.length - 1 && (await page.locator(`[data-block="${road.id}"].shut`).count()) === 0, `${n} folded`);
    must((await words()) === before, 'the words changed');
    must((await shut.first().boundingBox()).height < 12, 'it is not folded away');
    await shut.first().focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(n => document.querySelectorAll('.shut').length === n - 1, n);
    await shut.nth(3).click();
    await page.waitForFunction(n => document.querySelectorAll('.shut').length === n - 2, n);
    await signed();
    await stepBack('#reader/' + text.id);
    must((await shut.count()) === 0 && (await words()) === before, 'it is not as it was');
    const other = book('A Winter Ledger').texts[0].id; // a broken address still opens its book
    await page.evaluate(to => (location.hash = to), `#reader/${other}?at=%`);
    await page.waitForSelector(`.book[data-text="${other}"] [data-block]`);
  });

  await check('a folded chapter by keyboard: line after line, page after page, and a line you marked is yours', async () => {
    const text = book('Letters to a Tide').texts[0],
      marked = text.blocks[5];
    await post('/api/annotations', {
      textId: text.id,
      block: marked.id,
      start: 0,
      end: 5,
      quote: marked.text.slice(0, 5),
      kind: 'note',
      note: 'Mine',
    });
    await at('reader/' + text.id);
    await page.waitForSelector('mark');
    await page.keyboard.press('y');
    await page
      .getByRole('radio', { name: 'Turn' })
      .or(page.getByRole('button', { name: 'Turn' }))
      .first()
      .click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.reading-host.turning');
    const keep = text.blocks.filter((_, i) => i % 3 === 1).map(b => b.id);
    const [r] = await direct('page.fold', { text: text.id, keep });
    must(r.status === 'applied', r.why);
    await page.locator('.shut').first().waitFor();
    const line = await page.evaluate(id => {
      const mine = document.querySelector(`[data-block="${id}"]`),
        other = [...document.querySelectorAll('.shut')].find(el => !el.querySelector('mark'));
      return {
        shut: mine.classList.contains('shut'),
        mine: getComputedStyle(mine).color,
        other: getComputedStyle(other).color,
        note: [...document.querySelectorAll('.margin.right > *')].some(n => !n.hidden),
      };
    }, marked.id);
    must(line.shut && line.mine !== line.other && !line.note, JSON.stringify(line));
    // Tab goes from line to line, and the page with it.
    const lines = await page.evaluate(() => [...document.querySelectorAll('.shut')].map(el => el.dataset.block));
    await page.locator('.shut').first().focus();
    let turned = 0;
    // A face that comes later sets the page again, on its first words: all of them come now.
    await page.evaluate(async () => { await Promise.allSettled([...document.fonts].map(f => f.load())); await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
    for (let i = 1; i < lines.length; i++) {
      await page.keyboard.press('Tab');
      const stands = () => page.evaluate(() => {
        const el = document.activeElement,
          col = el.closest('.column'),
          c = col?.getBoundingClientRect(),
          r = el.getBoundingClientRect();
        return {
          id: el.dataset.block,
          x: col?.scrollLeft,
          seen: !!c && r.left >= c.left - 2 && r.left < c.right && r.top >= c.top - 2 && r.bottom <= c.bottom + 2,
        };
      });
      // The page goes after the keyboard a moment later.
      let now = await stands();
      for (const until = Date.now() + 5000; !now.seen && Date.now() < until; ) now = await stands();
      must(now.id === lines[i] && now.seen, `line ${i}: ${JSON.stringify(now)}`);
      turned = now.x;
    }
    must(turned > 0, 'the chapter is on one page only');
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => !document.querySelector(`[data-block="${id}"]`).classList.contains('shut'), lines.at(-1));
    must(
      await page.evaluate(id => {
        const el = document.querySelector(`[data-block="${id}"]`),
          c = el.closest('.column').getBoundingClientRect(),
          r = el.getBoundingClientRect();
        return r.left >= c.left - 2 && r.left < c.right;
      }, lines.at(-1)),
      'what you opened is on another page',
    );
    must(await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle === 'none' && s.boxShadow === 'none' && /linear-gradient/.test(s.backgroundImage); }), 'where the keyboard is shows a short start mark, not a frame cut at the edge');
    // Another change by an agent leaves open what you opened.
    await direct('tokens.tune', { leading: 1.6 });
    must(
      !(await page.evaluate(id => document.querySelector(`[data-block="${id}"]`).classList.contains('shut'), lines.at(-1))),
      'it is shut again',
    );
    await page.evaluate(() => window.alexandria.revert());
    await page.waitForFunction(() => !document.querySelector('.shut'));
  });

  await check('what stands beside a folded paragraph goes with it, and what you look for or ask about is not shut', async () => {
    const text = book('The Salt Road').texts[1], [first, said, mine, far] = [0, 3, 4, 30].map(i => text.blocks[i]), keep = [text.blocks[10].id];
    besideThePage(srv.archiveDir, 'claude', 'Counted from the harbour.', said.id);
    await post('/api/annotations', { textId: text.id, block: mine.id, start: 0, end: 5, quote: mine.text.slice(0, 5), kind: 'note', note: 'Mine to keep' });
    const reading = page.locator('.book .gloss', { hasText: 'Counted from the harbour.' }), note = page.locator('.book .note', { hasText: 'Mine to keep' });
    const both = async want => { for (const x of [reading, note]) await x.waitFor({ state: want ? 'visible' : 'hidden' }); };
    const shut = id => page.locator(`.shut[data-block="${id}"]`).count(), fold = async () => must((await direct('page.fold', { text: text.id, keep }))[0].status === 'applied', 'not folded');
    await at('reader/' + text.id);
    await both(true);
    await fold();
    await both(false);
    // The empty margin beside a line starts no note on words you cannot see.
    const steady = async one => { for (let was = await one.boundingBox(), i = 0; i < 60; i++) { await page.waitForTimeout(60); const now = await one.boundingBox(); if (was && now && was.y === now.y && was.height === now.height) return now; was = now; } throw new Error('the page does not come to rest'); };
    await page.locator(`[data-block="${far.id}"]`).evaluate(e => e.scrollIntoView({ block: 'center' })); // not under the foot of the page
    const line = await steady(page.locator(`[data-block="${far.id}"]`)), column = await page.locator(`.book[data-text="${text.id}"] .margin.right`).boundingBox();
    await page.mouse.click(column.x + column.width / 2, line.y + line.height / 2);
    must((await shut(far.id)) === 1 && !(await page.evaluate(() => document.activeElement.closest('.note'))), 'a note was begun beside a folded line');
    // In a narrow window they stand under their paragraph, and go with it too.
    await page.setViewportSize({ width: 700, height: 800 });
    await page.waitForSelector('.book.narrow');
    await both(false);
    for (const x of [said, mine]) await page.locator(`[data-block="${x.id}"]`).click();
    await both(true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForSelector('.book.narrow', { state: 'detached' });
    await both(true);
    // Words you look for in the book open the line they stand in, and no other.
    const open = () => page.evaluate(id => [...document.querySelectorAll(`.book[data-text="${id}"] [data-block]:not(.shut)`)].map(x => x.dataset.block), text.id), before = await open();
    await page.keyboard.press('f');
    await page.keyboard.type(far.text.slice(0, far.text.indexOf(':')));
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => !document.querySelector(`[data-block="${id}"]`).classList.contains('shut'), far.id);
    const now = await open(), other = [...now.filter(id => id !== far.id && !before.includes(id)), ...before.filter(id => !now.includes(id))];
    must(!other.length, 'other lines were opened or shut: ' + other);
    // What you are asking about stays where it is, with the question.
    await page.evaluate(() => window.alexandria.revert());
    await page.waitForFunction(() => !document.querySelector('.shut'));
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await at('reader/' + text.id);
    await both(true);
    await page.keyboard.press('@');
    await page.locator('.dlg').waitFor();
    await fold();
    must((await page.locator('.dlg').isVisible()) && !(await shut(first.id)) && (await shut(said.id)) === 1, 'the question went with its paragraph');
    await page.keyboard.press('Escape');
    // The paragraph an address names is not shut either, and nothing is left behind to go back to.
    await page.evaluate(() => window.alexandria.revert());
    await at('reader/' + text.id + '?at=' + far.id);
    await page.locator(`[data-block="${far.id}"]`).waitFor();
    await fold();
    must(!(await shut(far.id)) && (await shut(said.id)) === 1 && !(await page.locator('.way-back').count()), 'you were sent somewhere');
    await page.evaluate(() => window.alexandria.revert());
    await page.waitForFunction(() => !document.querySelector('.shut'));
    await page.unroute('**/api/agents');
  });

  await check('a passage you came for in a folded chapter is open when you come back to it, also after a restart; a line you only stood at is not', async () => {
    const { id: work, texts: [begun, text] } = book('A Winter Ledger'), ids = text.blocks.map(b => b.id), sought = ids[25], keep = ids.filter((_, i) => i % 2 === 0), want = ids.filter((id, i) => i % 2 === 0 || id === sought).join();
    const start = async (to = '') => { const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); await p.goto(`${srv.baseUrl}/ui/index.html?nohint${to}`); return p; };
    const open = p => p.evaluate(id => [...document.querySelectorAll(`.book[data-text="${id}"] [data-block]:not(.shut)`)].map(x => x.dataset.block).join(), text.id);
    const until = (p, how, fn, arg) => p.waitForFunction(fn, arg, { timeout: 12000 }).catch(async () => { throw new Error(`in vain, ${how}: ` + (await p.evaluate(() => JSON.stringify([location.hash, AX.state.page?.flow?.place?.(), AX.store.get('visiting', null), document.querySelectorAll('.shut').length, document.querySelector('.way-back')?.textContent])))); });
    const there = async (p, how) => { await until(p, how, id => AX.state.page?.flow?.active?.id === id && document.querySelector('.shut') && document.querySelector('.way-back'), text.id); const now = await open(p); must(now === want, `${how}: ${now}`); };
    let p = await start('#reader/' + begun.id);
    await until(p, 'the place', ([work, id]) => document.querySelector('.book .blk') && window.AX?.store.get('place.' + work, null)?.textId === id, [work, begun.id]); // drawn: a key pressed before is pressed at nothing
    await p.keyboard.press('y');
    await p.getByRole('radio', { name: 'Scroll' }).or(p.getByRole('button', { name: 'Scroll' })).first().click();
    await p.keyboard.press('Escape');
    await until(p, 'pages that scroll', () => !document.querySelector('.reading-host.turning'));
    await p.evaluate(to => (location.hash = to), `#reader/${text.id}?at=${sought}`);
    await p.locator('.way-back').waitFor();
    const [r] = await p.evaluate(d => window.alexandria.direct([d]), { agent: 'claude', verb: 'page.fold', target: {}, params: { text: text.id, keep }, reason: 'You asked.' });
    must(r.status === 'applied', r.why);
    await there(p, 'come for it');
    // A little further, to where a line is what stands at the top of the page.
    await p.mouse.move(640, 400);
    const stood = () => p.evaluate(() => !!AX.state.page.flow.active.blocks.get(AX.state.page.flow.place().block)?.el.matches('.shut'));
    const still = () => p.evaluate(() => new Promise(done => { const s = AX.state.page.flow.scroller; let was = NaN, same = 0; const look = () => { same = s.scrollTop === was ? same + 1 : 0; was = s.scrollTop; if (same > 5) done(); else requestAnimationFrame(look); }; look(); })); // a turn of the wheel goes on for a moment
    for (let i = 0; i < 40 && (!i || !(await stood())); i++) { await p.mouse.wheel(0, 9); await still(); }
    await until(p, 'the address', id => location.hash === '#reader/' + id, text.id); // the address is written when you rest, and names the passage no more
    must((await stood()) && (await p.evaluate(() => AX.store.get('visiting', null)?.textId)) === text.id, 'no line stands at the top');
    await p.close();
    p = await start();
    await there(p, 'after a restart');
    await p.close();
    p = await start('#reader/' + text.id);
    await there(p, 'by the address of its chapter');
    // Sentence by sentence you go through the words you can see.
    let last = '';
    for (let i = 0; i < 5; i++) {
      await p.keyboard.press('j');
      await until(p, 'the next sentence', last => String(getSelection()) && String(getSelection()) !== last, last);
      last = await p.evaluate(() => String(getSelection()));
      must((await open(p)) === want, 'a line was opened to choose its words: ' + last);
    }
    await p.evaluate(() => window.alexandria.revert());
    await p.close();
  });

  await check('in a folded chapter a question and a note go to words you can see, or open the line they are about', async () => {
    const text = book('The Salt Road').texts[1], ids = text.blocks.map(b => b.id), kept = ids[10];
    const fold = async (...keep) => must((await direct('page.fold', { text: text.id, keep }))[0].status === 'applied', 'not folded');
    const until = (what, fn) => page.waitForFunction(fn, null, { timeout: 8000 }).catch(() => { throw new Error('in vain: ' + what); });
    const unfold = async () => { await page.evaluate(() => window.alexandria.revert()); await until('it opens again', () => !document.querySelector('.shut')); };
    const open = () => page.evaluate(id => [...document.querySelectorAll(`.book[data-text="${id}"] [data-block]:not(.shut)`)].map(x => x.dataset.block), text.id);
    /** Asks with nothing chosen. The paragraph asked about has its words on the open page, and the question stands in sight. */
    const ask = async () => {
      await page.locator('.shut').first().waitFor();
      await page.keyboard.press('@');
      await page.locator('.dlg').waitFor();
      const now = () => page.evaluate(() => {
        const q = document.querySelector('.book .asked')?.closest('[data-block]'), d = document.querySelector('.dlg').getBoundingClientRect(), c = q?.closest('.column').getBoundingClientRect();
        const seen = !!q && !q.matches('.shut') && [...q.getClientRects()].some(r => r.bottom > 0 && r.top < innerHeight && r.left >= c.left - 2 && r.left < c.right);
        return { block: q?.dataset.block, seen, asking: d.height > 0 && d.top >= 0 && d.top < innerHeight - 40 };
      });
      await page.waitForFunction(() => { const q = document.querySelector('.book .asked')?.closest('[data-block]'), d = document.querySelector('.dlg').getBoundingClientRect(); return q && !q.matches('.shut') && d.top >= 0 && d.top < innerHeight - 40; }, null, { timeout: 4000 }).catch(() => null);
      const got = await now();
      must(got.seen && got.asking, 'asked out of sight: ' + JSON.stringify(got));
      await page.keyboard.press('Escape');
      await page.locator('.dlg').waitFor({ state: 'detached' });
      return got.block;
    };
    await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await at('reader/' + text.id);
    await page.waitForSelector('[data-block]');
    await fold(kept);
    must((await ask()) === kept, 'it asks about a line');
    await quiet();
    await page.keyboard.press('n');
    await until('a note begins', () => document.activeElement.closest('.note'));
    must(await page.evaluate(id => !!document.querySelector(`[data-block="${id}"] mark[data-a~="${document.activeElement.closest('.note').dataset.a}"]`), kept), 'the note is on a line');
    await page.keyboard.press('Escape');
    must((await open()).join() === kept, 'a line was opened');
    await unfold();
    // With nothing but lines in sight, the one it is about opens.
    await page.setViewportSize({ width: 1280, height: 420 });
    await at('reader/' + text.id);
    await page.waitForSelector('[data-block]');
    await fold(ids.at(-1));
    const about = await ask();
    must(about !== ids.at(-1) && (await open()).join() === [about, ids.at(-1)].join(), 'other lines are open: ' + (await open()));
    await unfold();
    await page.setViewportSize({ width: 1280, height: 800 });
    // With turned pages it is about the page that is open.
    await at('reader/' + text.id);
    await page.waitForSelector('[data-block]');
    await page.keyboard.press('y');
    await page.getByRole('radio', { name: 'Turn' }).or(page.getByRole('button', { name: 'Turn' })).first().click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.reading-host.turning');
    await fold(...ids.filter((_, i) => i % 4));
    await page.locator('.shut').first().waitFor();
    await page.evaluate(() => AX.state.page.flow.turn(1));
    await until('the page turns', () => AX.state.page.flow.place().sheet === 2);
    must((await ask()) !== ids[1], 'it asks about the first page');
    await unfold();
    // The note you are writing stays, and so does the whole passage an address names.
    await at('reader/' + text.id);
    const note = page.locator('.book .note', { hasText: 'Mine to keep' });
    await note.locator('.nt').click();
    await fold(kept);
    must((await note.isVisible()) && (await note.evaluate(el => el.contains(document.activeElement))) && (await open()).join() === [ids[4], kept].join(), 'the note you write went: ' + (await open()));
    await page.keyboard.press('Escape');
    await unfold();
    await at(`reader/${text.id}?at=${ids[20]}&to=${ids[23]}`);
    await page.locator(`[data-block="${ids[20]}"]`).waitFor();
    await fold(kept);
    must((await open()).join() === [kept, ...ids.slice(20, 24)].join(), 'the passage was shut: ' + (await open()));
    await unfold();
    await page.unroute('**/api/agents');
  });
});
