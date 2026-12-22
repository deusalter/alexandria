// Citations beside the draft, as an essayist uses them: a source is chosen by its author and a page, stands on the page
// as the style prints it, and is listed at the end. The file holds nothing but [@key, page].
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner;
const ESSAY = { title: 'On Counting', kind: 'essay', chapters: [{ n: 1, title: 'On Counting', text: 'Ahab never counts the days aloud.\n\nA ship keeps two calendars.' }] };
async function open() {
  const a = await t.archive(ESSAY), source = async (s) => (await a.api('POST', '/api/scholar/sources', s)).source.id;
  const melville = await source({ type: 'book', title: 'Moby-Dick', author: [{ given: 'Herman', family: 'Melville' }], issued: { 'date-parts': [[1851]] }, publisher: 'Harper', 'publisher-place': 'New York' }), plato = await source({ type: 'book', title: 'Phaedrus', author: [{ literal: 'Plato' }], publisher: 'Hackett' });
  const p = t.watch(await (await t.context({ viewport: { width: 1920, height: 1080 } })).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready);
  return { a, p, melville, plato };
}
const within = async (what, name) => { for (let i = 0; i < 400; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };
const after = (p, text) => p.evaluate((text) => { const v = AX.state.page.view; v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(text) + text.length }, scrollIntoView: true }); v.focus(); }, text);
const beside = (p) => p.evaluate(() => [...document.querySelectorAll('.writing-page .margin.right > *')].map((x) => x.textContent.trim()));
const drawn = (p) => p.evaluate(() => [...document.querySelectorAll('.writing-page .ed-cite, .writing-page .ed-cited')].map((x) => x.textContent));
const body = (a) => a.files()['01'];

const checks = [
  () => check('typing [@ asks for a source: its author and a page put it in, and its note stands beside the line', async () => {
    const { a, p, melville } = await open(); await after(p, 'days aloud'); await p.keyboard.type(' [@'); await p.waitForSelector('.pp-row.cite'); await p.keyboard.type('melville 12');
    await p.waitForFunction(() => document.querySelectorAll('.pp-row.cite').length === 1 && document.querySelector('.pp-row.cite .pp-w')?.textContent === '12'); await p.keyboard.press('Enter');
    await within(() => body(a) === `Ahab never counts the days aloud [@${melville}, 12].\n\nA ship keeps two calendars.`, 'the file'); await after(p, 'two calendars');
    await within(async () => (await drawn(p)).join() === '1', 'the number'); await within(async () => /^1 Herman Melville, Moby-Dick \(New York: Harper, 1851\), 12\.$/.test((await beside(p)).join()), 'the note');
    ok(await p.locator('.ed-works p em, .ed-works p i').first().textContent() === 'Moby-Dick', 'the works at the end'); equal(await p.locator('.ed-works-name').textContent(), 'Bibliography', 'what they are called');
  }),
  () => check('numbers count footnotes and citations together, and a footnote’s own citation is drawn in it', async () => {
    const { p, melville, plato } = await open(); await after(p, 'days aloud'); await p.keyboard.press('Control+Alt+f'); await p.keyboard.type(`See [@${plato}, 9]`); await p.keyboard.press('Enter'); await after(p, 'two calendars'); await p.keyboard.type(`[@${melville}, 3]`); await after(p, 'A ship');
    await within(async () => (await drawn(p)).join() === '2', 'the number'); await within(async () => { const l = await beside(p); return l.length === 2 && /^1 See Plato, Phaedrus/.test(l[0]) && /^2 Herman Melville/.test(l[1]); }, 'both beside their lines');
  }),
  () => check('another style prints it in the line, is kept, and the words in the file stay as they are', async () => {
    const { a, p, melville } = await open(); await after(p, 'days aloud'); await p.keyboard.type(' '); await p.click('.read-foot button:has-text("Cite")'); await p.waitForSelector('.cite-style option', { state: 'attached' }); await p.keyboard.type('moby 12'); await p.waitForSelector('.pp-row.cite .pp-w'); await p.keyboard.press('Enter'); await after(p, 'A ship');
    await within(async () => (await drawn(p)).join() === '1', 'a note'); await within(() => body(a).includes(`[@${melville}, 12]`), 'in the file'); const was = body(a); await p.click('.read-foot button:has-text("Cite")'); await p.waitForSelector('.cite-style option', { state: 'attached' }); await p.selectOption('.cite-style', 'mla');
    await within(async () => (await drawn(p)).join() === '(Melville 12)', 'in the line'); await within(() => a.meta().style === 'mla', 'kept'); equal(await p.locator('.ed-works-name').textContent(), 'Works Cited', 'what they are called'); equal(body(a), was, 'the file');
  }),
  () => check('a second source joins the first, one undo takes it out, and an unknown key stays as you wrote it', async () => {
    const { p, melville, plato } = await open(); await after(p, 'days aloud'); await p.keyboard.type(` [@${melville}, 12]`); await p.keyboard.press('Control+Alt+c'); await p.waitForSelector('.pp-row.cite'); await p.keyboard.type('plato 274b'); await p.waitForSelector('.pp-row.cite .pp-w'); await p.keyboard.press('Enter');
    const text = () => p.evaluate(() => AX.state.page.view.state.doc.toString()); await within(async () => (await text()).includes(`[@${melville}, 12; @${plato}, 274b].`), 'both in one'); await p.keyboard.press('Control+z'); await within(async () => (await text()).includes(`[@${melville}, 12].`), 'undone');
    await after(p, 'two calendars'); await p.keyboard.type(' [@nobody-at-all, 3]'); await after(p, 'A ship'); await within(async () => (await drawn(p)).length === 1, 'the known one'); ok((await p.locator('.cm-content').textContent()).includes('[@nobody-at-all, 3]'), 'the unknown one');
    await p.evaluate((insert) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf('A ship') + 6; v.dispatch({ changes: { from: at, insert } }); }, `[@${melville}, 3][@${plato}, 4]`); await after(p, 'keeps'); await within(async () => (await drawn(p)).length === 3, 'two in a row'); equal(await p.locator('.ed-and').count(), 1, 'a comma between their numbers');
  }),
];
await Promise.all(checks.map((run) => run())); await t.finish();
