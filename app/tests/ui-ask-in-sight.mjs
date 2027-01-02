// A question to an agent is asked where you see it: with a panel open over the margin what you type goes into the question,
// and never into the manuscript, where it would take the place of the words you had chosen.
import { answerOnce } from './helpers/short-answer.mjs';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner;
const TEXT = Array.from({ length: 12 }, (_, i) => `Line ${i} of the road, where the lorries stood in the yard with their lamps on.`).join('\n\n');
const PANELS = [['Control+f', 'Find'], ['Alt+c', 'Contents'], ['Alt+v', 'Versions'], ['Alt+s', 'Sources']];
async function open(installed = true) {
  const a = await t.archive({ title: 'The Salt Road', chapters: [{ n: 1, title: 'The Weighbridge', text: TEXT }] }), p = t.watch(await (await t.context()).newPage());
  await p.route('**/api/agents', (r) => r.fulfill({ json: [{ id: 'claude', installed, version: '1' }] }));
  await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view);
  return { a, p, text: () => p.evaluate(() => AX.state.page.view.state.doc.toString()) };
}
// The caret after these words, or with `chosen` the words themselves.
const put = (p, words, chosen) => p.evaluate(([words, chosen]) => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf(words); v.dispatch({ selection: chosen ? { anchor: i, head: i + words.length } : { anchor: i + words.length } }); v.focus(); }, [words, chosen]);
const panel = async (p, key) => { await p.keyboard.press(key); await p.waitForSelector('.desk-panel:not([hidden])'); };
// Typed without waiting for anything, as a hand does.
async function asks(p, words) {
  await p.keyboard.press('Alt+a'); await p.keyboard.type(words);
  await p.waitForFunction((words) => { const e = document.activeElement; return e.matches('.dlg .dl-line') && getComputedStyle(e).visibility === 'visible' && e.value.endsWith(words) && !document.querySelector('.desk-panel:not([hidden])'); }, words);
}
const close = async (p, words) => { for (let i = 0; i < words.length; i++) await p.keyboard.press('Backspace'); await p.keyboard.press('Escape'); await p.waitForSelector('.dlg', { state: 'detached' }); };

const checks = PANELS.map(([key, name]) => () => check(`with ${name} open, a new question and one that is open already are asked in sight`, async () => {
  const { a, p, text } = await open(), before = await text(), was = a.files()['01'];
  await panel(p, key); await put(p, 'Line 2', true); await asks(p, 'Why so long'); equal(await text(), before, 'the words chosen are as they were'); await close(p, 'Why so long');
  await put(p, 'Line 4'); await p.keyboard.press('Alt+a'); await p.waitForSelector('.dlg .dl-line:focus'); await put(p, 'Line 4'); await panel(p, key); await put(p, 'Line 4'); await asks(p, 'Why'); equal(await text(), before, 'asked again'); equal(a.files()['01'], was, 'and in the file');
}));
const within = (p) => p.evaluate(() => document.querySelector('.dlg').contains(document.activeElement));
checks.push(() => check('while an answer is on its way what you type goes nowhere near your text, with a panel open or none, and then the line is there', async () => {
  const { a, p, text } = await open(), before = await text(), was = a.files()['01']; let answer; const held = new Promise((r) => { answer = r; });
  await p.route('**/api/summon', async (r) => { await held; await r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No answer came."}' }); });
  await put(p, 'Line 2'); await asks(p, 'Why'); await p.keyboard.press('Enter'); await p.waitForSelector('.dlg .ans-pulse'); ok(await p.evaluate(() => { const d = document.activeElement; return d.matches('.dlg') && !d.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })); }), 'a space does not turn the page');
  for (const key of [null, 'Alt+c']) { await put(p, 'Line 2'); if (key) { await panel(p, key); await put(p, 'Line 2'); } await p.keyboard.press('Alt+a'); await p.keyboard.type('And then'); equal([await within(p), await text() === before], [true, true], 'the keys are the dialogue\'s, ' + (key || 'no panel')); }
  answer(); await p.waitForSelector('.dlg .dl-line:focus'); await p.keyboard.type('And then'); equal([await p.inputValue('.dlg .dl-line'), await text() === before, a.files()['01'] === was], ['And then', true, true], 'asked on');
}));
checks.push(() => check('the words still chosen, Alt A goes back to the question that waits; other words are a new one', async () => {
  const { p } = await open(); await p.route('**/api/summon', () => {}); await put(p, 'Line 2', true); await asks(p, 'Why'); await p.keyboard.press('Enter'); await p.waitForSelector('.dlg .ans-pulse'); await p.evaluate(() => { document.querySelector('.dlg').dataset.first = ''; });
  await put(p, 'Line 2', true); await p.keyboard.press('Alt+a'); equal([await within(p), await p.locator('.dlg[data-first] .ans-pulse').count(), await p.locator('.dlg').count()], [true, 1, 1], 'the same one');
  await put(p, 'Line 4', true); await p.keyboard.press('Alt+a'); await p.waitForSelector('.dlg:not([data-first]) .dl-line:focus');
}));
checks.push(() => check('with no agent on this computer the words you chose stay as they are', async () => {
  const { a, p, text } = await open(false), before = await text(), was = a.files()['01'];
  for (const key of [null, null, 'Alt+c']) {   // the first time it is still being found out, then it is known
    if (key) await panel(p, key); await put(p, 'Line 2', true); await p.keyboard.press('Alt+a'); await p.keyboard.type('Why'); await p.waitForSelector('.dlg .no-agent-link'); await p.keyboard.type('Why');
    equal([await within(p), await text() === before], [true, true], 'the keys are the dialogue\'s, ' + (key || 'no panel')); await p.keyboard.press('Escape'); await p.waitForSelector('.dlg', { state: 'detached' });
  }
  equal(a.files()['01'], was, 'and in the file');
}));
checks.push(() => check('only words you chose go with an errand, not the sentence you are in', async () => {
  const { p } = await open();
  for (const chosen of [true, false]) {
    await put(p, 'Line 2', chosen); await asks(p, 'Why'); await answerOnce(p); await p.press('.dl-line', 'Enter'); await p.click('.dl-errand'); equal(await p.getAttribute('.dl-slip .sl-what', 'aria-label'), 'Reads The Salt Road', 'your draft, unless you say something else');
    await p.click('.dl-slip .sl-what'); await p.click('.menu-list >> text=The Salt Road'); equal(await p.locator('.dl-slip').count(), 1, 'choosing from the slip menu keeps Ask open');
    await p.click('.dl-slip .sl-what'); await p.click('text=Some books…'); await p.waitForFunction(() => location.hash === '#errands/new');
    equal(await p.evaluate(async () => { const { question, anchor, works } = (await import('/ui/js/errands.js')).carried; return [question, anchor?.quote ?? null, works.length]; }), ['Why', chosen ? 'Line 2' : null, 1], chosen ? 'the words chosen' : 'nothing chosen');
    await p.goBack(); await p.waitForFunction(() => window.AX?.state.page?.view);
  }
}));
await Promise.all([0, 1].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
