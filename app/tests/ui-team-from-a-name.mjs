// Asking for work about somebody from where you see the name: the page of the people in the Studio, by keyboard and by mouse.
// Without a name you are at, it is about the place where you write, as always.
import { equal, ok } from './helpers/bare.mjs';
import { change, stage, within } from './helpers/team.mjs';

const { open: opened, run, check } = await stage('alex-ui-named-'), DONE = [...change(2, 'Ines could not have said why.', 'Ines knew why.', 'As her page has it.'), 'end'];
const open = async (more = {}) => { const a = await opened({ ready: (p) => p.waitForSelector('.writing-page .cm-line'), answer: DONE, ...more }); await a.p.waitForFunction(() => window.AX?.state.page?.view); return a; };
const people = async (p) => { await p.keyboard.press('Alt+o'); await p.waitForSelector('.pl-name'); }, title = (p, s) => p.waitForFunction((t) => document.querySelector('.thr-asking .thr-name')?.textContent === t && document.querySelector('.thr-with button'), s);

const checks = [
  () => check('at a name on the page of the people, Alt K asks for work about it, and what is asked says so', async () => {
    const a = await open(), { p } = a; await p.click('.writing-page .cm-line:has-text("The carts stood ready")'); await people(p); await p.keyboard.type('ine'); await p.waitForSelector('.pl-line.on', { state: 'attached' }); await p.keyboard.press('Alt+k'); await title(p, 'Ines'); ok(await p.isHidden('.people-page'), 'the page is yours again'); ok(await p.evaluate(() => document.activeElement.classList.contains('thr-ask')), 'and you write what you want');
    await p.click('.thr-asking .thr-name'); equal(await p.locator('.thr-could button').allTextContents(), ['Ines', 'The Salt Assize'], 'or the whole'); equal(await p.getAttribute('.thr-could button >> nth=0', 'aria-checked'), 'true', 'she is chosen'); await p.keyboard.press('Escape'); await p.fill('.thr-ask', 'Let her know why.'); await p.press('.thr-ask', 'Enter');
    await within(() => a.text(2).includes('Ines knew why.'), 'done'); equal(a.record().about, { name: 'Ines' }, 'about her'); ok(a.said.seen[0].prompt.includes('Keeper of the tally.'), 'her page goes along'); await p.waitForSelector('.thr[data-state=done]'); equal(await p.textContent('.thr[data-state=done] .thr-name'), 'Ines', 'it stands under her name');
  }),
  () => check('by mouse too, beside what you are looking at; with no name it is about where you write', async () => {
    const a = await open({ texts: ['Ines counted.\n', Array.from({ length: 70 }, (_, i) => `Basket ${i + 1} stood in the yard, and nobody asked whose it was.`).join('\n\n') + '\n\nTobit called for Ines.\n'] }), { p } = a; await p.click('.writing-page .cm-line:has-text("Basket 1 stood")'); await people(p); await p.keyboard.press('Alt+k'); await title(p, 'Tobit'); ok(await p.isHidden('.people-page'), 'closed'); await p.keyboard.press('Escape');
    const top = () => p.evaluate(() => { const v = AX.state.page.view, r = v.scrollDOM.getBoundingClientRect(); return Number(/Basket (\d+)/.exec(v.state.doc.lineAt(v.posAtCoords({ x: r.left + r.width / 2, y: r.top + 200 }, false)).text + v.state.doc.lineAt(v.posAtCoords({ x: r.left + r.width / 2, y: r.top + 260 }, false)).text)?.[1]); }); await p.evaluate(() => { AX.state.page.view.scrollDOM.scrollTop += 1500; }); await p.waitForTimeout(300); const was = await top(); ok(was > 8, 'far down'); await people(p); await p.click('.pl-line:has(.pl-name:text-is("Ines")) .pl-name'); await p.click('.pl-work'); await title(p, 'Ines');
    ok(await p.evaluate(() => { const r = document.querySelector('.thr-asking').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }), 'before your eyes'); equal(await top(), was, 'the page stays where it was');
  }),
];
await run(checks);
