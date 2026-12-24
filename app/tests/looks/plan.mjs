// The plan of a novel in two parts, with chapters long and short, one of them empty and some without a word about them.
const BOOK = [['The Weighbridge', [['The lorries', 'Ines counts the lorries in and finds one that was never booked. The driver says it is salt.', 3100], ['What the scales said', 'The weight is wrong by a man. She writes the right number down and says nothing.', 4200], ['Porto Vale', 'Reyes comes back after nine years and does not ask for his room.', 1900], ['A letter for nobody', 'The letter is addressed to the house as it was before the fire.', 2600], ['The night shift', '', 700]]],
  ['The Salt Road', [['East of the pass', 'They leave before light. Will drives. Nobody mentions the lamp in the cab, or whose coat it is.', 5200], ['Mrs. Hale keeps the books', 'She has two sets, and shows Ines the second because she is tired of being the only one who knows.', 3300], ['Snow', 'The road closes behind them. What was salt is wet by morning.', 1200], ['The other weighbridge', 'It is the same bridge. Only the name on it was painted over.', 0]]],
  ['What Was Carried', [['Low water', 'Reyes tells it, and leaves out the one thing Ines already has in her pocket.', 2400], ['The Marigold', '', 0], ['Home', 'She counts the lorries out.', 900]]]];
export default async ({ page, base }) => {
  const id = await page.evaluate(async () => { const r = await fetch('/api/manuscripts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'The Salt Road', kind: 'novel' }) }), t = await r.text(); if (!r.ok) throw new Error(t); return JSON.parse(t).manuscript.id; });
  const here = new URL(page.url()).search; await page.goto('about:blank'); await page.goto(`${base}/ui/index.html${here}#studio/${id}`); await page.waitForFunction(() => window.AX?.state.page?.view); await page.waitForTimeout(600);
  await page.evaluate(async (BOOK) => { // a part or a chapter after the last one each time, then its words
    const { add, sections, rename, remove } = await import('/ui/studio/text.js'), v = AX.state.page.view, S = 'The lorries came down before light, one behind the other, and stood in the yard with their lamps on. ', last = () => sections(v.state).length - 1; let n = 2;
    BOOK.forEach(([part, l], i) => { v.dispatch(add(v.state, last(), 'part', i + 1, part)); for (const [name, , long] of l) { v.dispatch(add(v.state, last(), 'chapter', n++, name)); if (long) v.dispatch({ changes: { from: v.state.doc.length, insert: S.repeat(Math.ceil(long / 19)).trim() } }); } }); v.dispatch(remove(v.state, 0));
  }, BOOK);
  await page.keyboard.press('Alt+c'); await page.getByRole('button', { name: 'Plan', exact: true }).click(); await page.waitForSelector('.plan-slip');
  const all = BOOK.flatMap(([, l]) => l); for (let i = 0; i < all.length; i++) if (all[i][1]) await page.locator('.plan-what').nth(i).fill(all[i][1]);
  await page.locator('.plan-slip').nth(5).focus(); await page.waitForTimeout(900);
};
