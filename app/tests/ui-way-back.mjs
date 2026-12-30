// In a long novel you go to look at an older place, and come back to the sentence you were writing: from the foot, by the key
// of the Reader, on another day, and when chapters have moved meanwhile. Search leads to the words it found, and People opens
// at whom you have chosen.
import { equal, ok } from './helpers/studio.mjs';
import { studioSuite } from './helpers/studio-app.mjs';

const line = (n) => `On night ${n} the keeper wrote down the hour, the wind and the oil. `, text = (n) => [line(n).repeat(8), n === 3 ? '<!-- the brass lamp again? -->\n\nShe put out the brass lamp. Then she lit the brass lamp again.' : line(n), line(n).repeat(8), n === 3 ? 'Mara had never seen the harbour, and nobody told Mara why.' : line(n), line(n).repeat(8), 'The end of it.'].join('\n\n');
const LONG = { title: 'The Lamp Room', chapters: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, title: 'Night ' + (i + 1), text: text(i + 1) })) };
await studioSuite(({ t, check, open, here, settle, within, put }) => {
  const way = (p) => p.evaluate(() => document.querySelector('.read-place .way-back')?.textContent || null), led = async (p, to) => { let is; await within(async () => (is = await way(p)) === to, 'the foot says ' + to).catch((e) => { throw new Error(`${e.message}, but ${is}`); }); };
  const at = (p) => p.evaluate(() => { const { state } = AX.state.page.view, l = state.doc.lineAt(state.selection.main.head); return [l.text.slice(0, 40), state.selection.main.head - l.from]; });
  const row = (p, name) => p.locator('#desk-list .pp-row').filter({ has: p.locator('.pp-t', { hasText: new RegExp(`^${name}$`) }) });
  const visit = async (p, name) => { await p.keyboard.press('Alt+c'); await p.waitForSelector('#desk-list:focus'); await row(p, name).click(); await p.keyboard.press('Enter'); await p.waitForFunction((name) => { const { state } = AX.state.page.view; return state.sliceDoc(state.selection.main.head, state.selection.main.head + 30).includes(name.replace('Night', 'night') + ' '); }, name).catch(async () => { throw new Error(`${name} did not come: ${await at(p)}`); }); };
  return [
    () => check('gone to an older chapter, the foot leads back to the sentence; a word mended there keeps the way, a scene written there is your place', async () => {
      const a = await t.archive(LONG), p = await open(a, `/${t.MS}/11`); await here(p); equal(await way(p), null, 'nothing to go back to');
      await put(p, 'The end of it.'); await p.keyboard.press('Control+End'); await p.keyboard.type(' He thought of the'); const was = await at(p); await visit(p, 'Night 3'); await led(p, 'Back to Chapter 12');
      await p.keyboard.type('Once. '); await settle(p); await new Promise((r) => setTimeout(r, 400)); equal(await way(p), 'Back to Chapter 12', 'a word mended');
      await p.keyboard.press('Alt+ArrowLeft'); await led(p, null); equal(await at(p), was, 'in the middle of the sentence'); ok(await p.evaluate(() => { const v = AX.state.page.view, r = v.coordsAtPos(v.state.selection.main.head); return r && r.top > 60 && r.bottom < innerHeight - 60 && v.hasFocus; }), 'in sight, and you write on');
      await visit(p, 'Night 3'); await led(p, 'Back to Chapter 12'); await p.locator('.way-back').click(); await led(p, null); equal(await at(p), was, 'by mouse');
      await visit(p, 'Night 3'); await p.keyboard.type('A whole new scene begins here, and it goes on for some lines. '.repeat(5)); await led(p, null); await visit(p, 'Night 9'); await led(p, 'Back to Chapter 3');
      await p.keyboard.press('Control+h'); await p.locator('.desk-panel input[aria-label="Find"], .desk-panel .pp-find').locator('visible=true').first().fill('keeper'); await p.keyboard.press('Tab'); await p.keyboard.type('warden'); await p.keyboard.press('Control+Enter'); await within(() => a.files()['05'].includes('warden'), 'replaced everywhere'); await p.keyboard.press('Escape'); await led(p, 'Back to Chapter 3');
    }),
    () => check('the way back holds when chapters move, and the next time you open the Studio', async () => {
      const a = await t.archive(LONG), p = await open(a, `/${t.MS}/08`); await here(p); await put(p, 'On night 8'); await p.keyboard.type(' or 9'); await visit(p, 'Night 2'); await led(p, 'Back to Chapter 8');
      await p.keyboard.press('Alt+c'); await p.waitForSelector('#desk-list:focus'); await row(p, 'Night 8').click(); await p.keyboard.press('Alt+ArrowUp'); await within(() => a.meta().chapters[6].title === 'Night 8', 'moved'); await p.keyboard.press('Escape'); await visit(p, 'Night 2'); await led(p, 'Back to Chapter 7');
      await p.reload(); await p.waitForFunction(() => AX.state.page?.view?.hasFocus); await led(p, 'Back to Chapter 7'); await p.keyboard.press('Alt+ArrowLeft'); await led(p, null); equal(await at(p), ['On night 8 or 9 the keeper wrote down th', 15], 'the very place');
    }),
    () => check('Search opens a chapter of yours at the words it found, the second time they stand there too', async () => {
      const a = await t.archive(LONG), p = await open(a, `/${t.MS}/11`); await here(p); const said = () => p.evaluate(() => { const { state } = AX.state.page.view, { from, to } = state.selection.main; const mark = [...document.querySelectorAll('.writing-page .ed-land')].map((el) => el.textContent).join(''); return [mark, state.doc.lineAt(from).text.slice(0, 20), from === to, document.querySelector('.desk-host .selbar')?.hidden !== false]; });
      const find = async (words) => { await p.keyboard.press('Control+k'); await p.locator('#finder input').fill(words); await p.waitForFunction((words) => document.querySelector('#finder [aria-selected=true] mark')?.textContent.toLowerCase() === words, words); await p.keyboard.press('Enter'); await p.waitForSelector('#finder', { state: 'hidden' }); await p.waitForFunction((w) => [...document.querySelectorAll('.writing-page .ed-land')].map((el) => el.textContent).join('').toLowerCase() === w, words); };
      await find('brass lamp'); equal(await said(), ['brass lamp', 'She put out the bras', true, true], 'there'); await led(p, 'Back to Chapter 11'); await p.keyboard.press('ArrowRight'); await find('seen the harbour'); equal(await said(), ['seen the harbour', 'Mara had never seen ', true, true], 'and further down in the same chapter');
    }),
    () => check('People opens at the name you have chosen, and once more at whom you went from', async () => {
      const a = await t.archive(LONG), p = await open(a, `/${t.MS}/03`); await here(p); await p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('Mara had'); v.dispatch({ selection: { anchor: i, head: i + 4 }, scrollIntoView: true }); v.focus(); }); const who = () => p.waitForFunction(() => document.querySelector('.pl-line.on .pl-name')?.textContent === 'Mara');
      await p.keyboard.press('Alt+o'); await who(); await p.keyboard.press('Enter'); await p.waitForSelector('.people-page', { state: 'hidden' }); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Alt+o'); await who();
      await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForSelector('.people-page', { state: 'hidden' }); await p.keyboard.press('Alt+o'); await p.waitForSelector('.pl-line', { state: 'attached' }); await settle(p); equal(await p.locator('.pl-line.on').count(), 0, 'closed by you, it opens with everybody');
    }),
  ];
});
