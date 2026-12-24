// Questions for the web, where you write: the switch is off each time, the questions wait for you, you change one and strike
// one out, and what came back stands with its address. A stand-in answers; nothing is looked up.
import { equal, ok } from './helpers/bare.mjs';
import { ONE, stage, TWO, within } from './helpers/team.mjs';

const { open: opened, run, check } = await stage('alex-ui-web-'), LAW = 'https://www.example.org/law', ASKS = ['What did a short measure cost?', 'Who proved the weights?'], YOURS = 'What did a short measure of salt cost in 1700?', web = (a) => a.said.seen.filter((c) => c.web);
const answer = async ({ prompt, web: out }) => (out ? [JSON.stringify({ url: LAW, title: 'The law', says: 'Ten shillings.' }), '{"end":true}'] : / look\n/.test(prompt) ? ['share', ...ASKS].slice(1).flatMap((q) => ['@LOOK', q]).concat('end') : ['page The law', `Ten shillings ([The law](${LAW})).`, 'say', 'It is on the page.', 'end']).map((x) => (x === '@LOOK' ? `${/@@[0-9a-f]+/.exec(prompt)[0]} look` : x));
const open = async () => { const a = await opened({ ready: (p) => p.waitForSelector('.writing-page .cm-line'), answer, texts: [ONE, TWO] }), { p } = a; await p.waitForFunction(() => window.AX?.state.page?.view); await p.click('.writing-page .cm-line:has-text("The carts stood ready")'); a.press = async (s) => { await p.mouse.move(300 + Math.random() * 9, 400); await p.click(s); }; return a; };
const asked = async (a) => { const { p } = a; await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-web'); equal(await p.getAttribute('.thr-web', 'aria-checked'), 'false', 'off each time'); await a.press('.thr-web'); await p.waitForSelector('.thr-calls'); equal(await p.textContent('.thr-calls'), 'at most 7 calls', 'said before'); await p.fill('.thr-ask', 'What was the law?'); await p.press('.thr-ask', 'Enter'); await p.waitForSelector('.thr-look textarea', { state: 'attached' }); };

const checks = [
  () => check('the questions wait; one is changed and one struck out by keyboard, and only what you left goes', async () => {
    const a = await open(), { p, press } = a; await asked(a); equal(await p.locator('.thr-look textarea').evaluateAll((l) => l.map((t) => t.value)), ASKS, 'as it asks them'); equal(web(a).length, 0, 'nothing has gone'); await p.fill('.thr-look textarea >> nth=0', YOURS); await p.focus('.thr-strike >> nth=1'); await p.keyboard.press('Enter'); equal(await p.locator('.thr-look').count(), 1, 'struck out'); ok(await p.evaluate(() => document.activeElement.classList.contains('thr-strike')), 'the keyboard stays there');
    await press('.thr-acts >> text=Look it up'); await p.waitForSelector('.thr-sheet', { state: 'attached' }); equal(web(a).map((c) => [c.prompt.includes(YOURS), c.prompt.includes(ASKS[1]), c.prompt.includes('What was the law?')]), [[true, false, false]], 'your words, and nothing else'); await p.locator('.thr-lost summary').click(); equal(await p.locator('.thr-at a').evaluateAll((l) => l.map((x) => [x.textContent, x.href, x.rel])), [['example.org', LAW, 'noopener noreferrer']], 'where it was found');
    await p.keyboard.press('Escape'); await p.click('.writing-page .cm-line:has-text("The carts stood ready")'); await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-web'); equal(await p.getAttribute('.thr-web', 'aria-checked'), 'false', 'only for that one time');
  }),
  () => check('they are still there tomorrow, and with all of them struck out it goes on without', async () => {
    const a = await open(), { p, press } = a; await asked(a); await a.go(true); await p.waitForSelector('.thr-look textarea', { state: 'attached' }); equal(web(a).length, 0, 'still waiting'); await press('.thr-strike >> nth=0'); await press('.thr-strike >> nth=0'); await press('.thr-acts >> text=Go on without'); await p.waitForSelector('.thr-sheet', { state: 'attached' }); equal(web(a).length, 0, 'nothing went'); await within(() => a.record().state === 'done', 'done'); equal(await p.locator('.thr-lost').count(), 0, 'and nothing is said of it');
  }),
];
await run(checks);
