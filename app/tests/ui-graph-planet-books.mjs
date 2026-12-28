#!/usr/bin/env node
// Planet: a book is found by its name. Each book is a summit (up to 24 on one land); its name is on the land once, also on the way down, and never
// under the line at the foot of the app; the nearer, the more names; and pressing a name opens the card of that book. Near the land: -pressed.
import { must, planetBooksSuite } from './helpers/planet-books.mjs';

await planetBooksSuite(async ({ check, page, graph, rest, names, down }) => {
  await check('every book is a summit', async () => {
    const { books, without, together } = await graph.evaluate(() => {
      const { W } = window.__planet,
        books = W.g.nodes.map((n, i) => [n, i]).filter(([n]) => n.type === 'work');
      return { books: books.length, without: books.filter(([, i]) => W.head[i] !== i).map(([n]) => n.label), together: W.massifs.filter(m => m.several).length };
    });
    must(books >= 80 && together > 0, `${books} books, ${together} lands with several`); // your manuscripts are among them
    must(!without.length, `no summit: ${without.join('; ')}`);
  });

  const foot = await page.evaluate(() => (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(document.querySelector('.gfoot').getBoundingClientRect()));
  const seen = [['the whole globe', await names()]];
  await down(1, async D => seen.push([`${D.toFixed(2)} above the land`, await names(), D]));

  await check('no name goes under the foot of the app', () => {
    const under = seen.flatMap(([D, all]) => all.filter(n => n.x < foot.right && n.x + n.w > foot.left && n.y < foot.bottom && n.y + n.h > foot.top).map(n => `${n.text} at ${D}`));
    must(!under.length, under.join('; '));
  });
  await check('no book has its name twice', () => {
    for (const [D, all] of seen) {
      const books = all.filter(n => n.kind !== 'record').map(n => n.text.toLowerCase()),
        twice = books.filter((n, k) => books.indexOf(n) !== k);
      must(!twice.length, `${twice.join('; ')} at ${D}`);
    }
  });
  await check('half way down there are names of books and of their chapters', () => {
    const [, all] = seen.find(([, , D]) => D < 0.8),
      chapters = all.filter(n => n.kind === 'record');
    must(all.length - chapters.length >= 4 && chapters.length >= 4, `${all.length} names, ${chapters.length} of chapters`);
  });

  await check('right-clicking the name of a book opens its card', async () => {
    await page.keyboard.press('0');
    await graph.waitForFunction(() => window.__planet.C.D > 2); // the app hands the key on: until then it rests where it was
    await rest();
    await page.mouse.move(640, 20);
    // beside the globe, where there is nothing but the name
    const book = (await names()).filter(n => n.kind === 'massif' && n.book && n.x > 40).sort((a, b) => a.x - b.x)[0];
    const at = [book.x + 12, book.y + book.h / 2];
    await page.mouse.move(...at);
    await graph.waitForFunction(() => document.querySelector('#gl').style.cursor === 'pointer');
    await rest();
    const after = (await names()).find(n => n.text === book.text);
    must(after && Math.abs(after.x - book.x) < 1 && Math.abs(after.y - book.y) < 1, 'the name moved away from under the pointer');
    await page.mouse.click(...at, { button: 'right' });
    await page.waitForSelector('.gc');
    const card = await page.locator('.gc').innerText();
    must(card.includes(book.text), `${book.text}: ${card.slice(0, 80)}`);
  });
});
