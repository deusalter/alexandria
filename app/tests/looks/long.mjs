// Long passages: a discovery of 700 letters beside one of a page and a half, and the desk with three passages.
import fs from 'node:fs';
import path from 'node:path';
import { addStarter } from '../../server/starters.mjs';
const blocks = (dir, book) => {
  const at = path.join(dir, 'books', book, 'text');
  return fs.readdirSync(at).sort().flatMap(f => { const t = JSON.parse(fs.readFileSync(path.join(at, f), 'utf8')); return (t.blocks || []).map(b => ({ ...b, chapter: t.id })); });
};
const W = 'w-walden-and-on-the-duty-of-civil-disobedience', F = 'w-frankenstein';
export async function prepare(dir) {
  await addStarter(dir, 'walden'); await addStarter(dir, 'frankenstein');
  const some = (book, least, most, n = 0) => blocks(dir, book).filter(b => b.text?.length > least && b.text.length < most)[n];
  const node = (b, role) => ({ ref: b.id, start: 0, end: b.text.length, quote: b.text, role });
  const d = JSON.parse(fs.readFileSync(new URL('../fixtures/discoveries-starter.json', import.meta.url), 'utf8'))[0];
  const put = (id, a, b, date) => { fs.mkdirSync(path.join(dir, 'discoveries'), { recursive: true }); fs.writeFileSync(path.join(dir, 'discoveries', id + '.json'), JSON.stringify({ ...d, id, date, pairKey: id, nodes: [node(a, 'One'), node(b, 'Other')] }, null, 2)); };
  put('d-101', some(F, 650, 760, 3), some(W, 1500, 1700), '2026-12-22');
  put('d-102', some(F, 250, 330, 3), some(W, 2300, 4000), '2026-12-22');
}
export default async ({ page, place, dir, shot, base, headers }) => {
  if (!place.startsWith('studio')) return page.waitForTimeout(600);
  const F3 = blocks(dir, F).filter(b => b.text?.length > 380 && b.text.length < 620).slice(4, 7).map(b => b.id);
  const made = await (await fetch(base + '/api/manuscripts', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'On Being Counted', kind: 'essay' }) })).json(), id = made.manuscript.id;
  await page.evaluate(async id => { await (await import('/ui/js/archive.js')).refresh(); (await import('/ui/js/router.js')).go('#studio/' + id); }, id); await page.waitForSelector('.cm-content'); await page.keyboard.type('Who counts?'); await page.waitForTimeout(1500);
  console.log('draft', id);
  const r = await page.evaluate(async ([id, F3]) => window.alexandria.direct([{ agent: 'claude', verb: 'desk.set', target: {}, params: { chapter: id + '/01', beside: F3 }, reason: 'x' }]), [id, F3]);
  const cut = () => page.evaluate(() => [...document.querySelectorAll('.dk-pile .leaf.on')].map(l => { const v = l.view.getBoundingClientRect(), w = l.words.getBoundingClientRect(); return [v.top, v.bottom, w.top, w.bottom, l.view.clientHeight, l.words.offsetHeight].map(Math.round).join(' ') + ' ' + l.view.style.clipPath + ' ' + l.words.parentElement.style.fontSize + ' ' + l.style.minHeight; }));
  console.log(JSON.stringify(r).slice(0, 300));
  await page.waitForSelector('.dk-pile .leaf.on .lf-words'); await page.waitForTimeout(900);
  console.log(await cut()); await shot('desk');
  await page.locator('.dk-pile .leaf').nth(1).click(); await page.waitForTimeout(900);
  console.log(await cut()); await shot('second');
};
