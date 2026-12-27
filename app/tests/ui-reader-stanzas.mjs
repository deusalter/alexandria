// A poem that opens with a long stanza, on pages that turn: it begins under its name, and a page ends between two of its lines.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const BOOK = 'w-leaves-of-grass', t = await openReader([BOOK]), at = path.join(t.dir, 'books', BOOK, 'text');
const poems = fs.readdirSync(at).map((f) => JSON.parse(fs.readFileSync(path.join(at, f), 'utf8'))), named = (title) => poems.find((x) => x.title === title).id;
const LONG = named('I Hear America Singing');
/** For each stanza, how many of its lines stand on each page, counted from the page with the name. */
const pages = (p) => p.evaluate(() => {
  const col = AX.state.page.col, name = col.querySelector('.text-title').getBoundingClientRect(), two = col.closest('.spread') || col.matches('.spread'), wide = col.getBoundingClientRect().width / (two ? 2 : 1), on = (el) => Math.round((el.getClientRects()[0].left - name.left) / wide - .1);
  return [...col.querySelectorAll('.stanza')].map((s) => { const n = {}; for (const l of s.querySelectorAll('.line')) n[on(l)] = (n[on(l)] || 0) + 1; return n; });
});
await t.runner.check('a long first stanza begins under the name of its poem, and its last line does not stand alone', async () => {
  for (const [w, h] of [[1280, 800], [1280, 700], [1920, 1080]]) {
    const p = await t.page('#reader/' + LONG, { w, h }); await p.evaluate(() => AX.store.set('type', { turned: true, size: 20 })); await p.reload(); await p.waitForSelector('.book.turned .stanza'); await p.evaluate(() => document.fonts.ready); await p.waitForFunction(() => AX.state.page.flow?.place());
    const [first] = await pages(p), lines = Object.values(first); ok(first[0] >= (h < 800 ? 1 : 2), `${w} by ${h}: under the name, ${JSON.stringify(first)}`); ok(lines.length > 1 && lines.at(-1) > 1, `${w} by ${h}: ${JSON.stringify(first)}`); await p.close();
  }
});
await t.runner.check('a short stanza stays whole', async () => {
  const p = await t.page('#reader/' + named('O Captain! My Captain!')); await p.evaluate(() => AX.store.set('type', { turned: true, size: 20 })); await p.reload(); await p.waitForSelector('.book.turned .stanza'); await p.evaluate(() => document.fonts.ready); await p.waitForFunction(() => AX.state.page.flow?.place());
  const all = await pages(p); equal(all.slice(1).filter((n) => Object.keys(n).length > 1), [], 'each on one page'); await p.close();
});
await t.finish();
