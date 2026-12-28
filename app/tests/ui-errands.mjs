#!/usr/bin/env node
// Errands as you meet them: sent off beside a question, read on their own page, taken into the margin of the book.
// The server, its files and the page are the real ones; a stand-in answers for the agent.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { answerOnce } from './helpers/short-answer.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setErrandPartChars } from '../server/agents/errands.mjs';
import { listProposedNotes, proposeNote, updateProposedNoteStatus } from '../server/memory/index.mjs';
import { inkOn } from '../ui/js/mind/pile.js';
import { marksOnWords } from './helpers/marks.mjs';
import { authenticateContext, createRunner, launchBrowser, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [];
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ui-errands-'));
await ensureArchiveLayout(dir);
const filler = n => Array.from({ length: 14 }, (_, i) => `The keeper of light ${n} wrote down the hour, the wind and the oil, line ${i + 1}.`).join(' ').slice(0, 620);
async function book(name, title, nights, collections) {
  const id = 'w-' + name, texts = [];
  for (let n = 1; n <= nights; n++) {
    const t = `t-${name}-${n}`;
    texts.push(t);
    await atomicWriteJson(path.join(dir, 'books', id, 'text', `00${n}.json`), {
      id: t, workId: id, n, title: `Night ${n}`, form: 'prose', footnotes: n === 4 ? [{ id: t + ':fn1', mark: '1', block: t + ':1', paragraphs: ['The oil was counted again.'] }] : [],
      blocks: [{ id: t + ':0', n: 0, kind: 'p', text: filler(n) }, { id: t + ':1', n: 1, kind: 'p', text: `On night ${n} the lamp was put out by the keeper’s own hand, and nobody was told.` }],
    });
  }
  await atomicWriteJson(path.join(dir, 'books', id, 'meta.json'), { id, title, author: 'A. Keeper', textIds: texts, anchorTexts: texts, collections });
}
await book('harbour', 'The Harbour', 4, ['Lights']);
await book('island', 'The Island', 2, ['Lights']);
await book('river', 'The River', 1, []);
setErrandPartChars(1_000);
// A draft of three chapters. Asked about it, the stand-in finds Mara in the first two.
const room = path.join(dir, 'manuscripts', 'ms-room');
await fs.mkdir(room, { recursive: true });
for (const [n, words] of [[1, 'Mara had her father’s *hands*, and hid them.'], [2, 'Mara let the lamp go out on the third night.\n\n<!-- He may\nnot sleep.\n\nAsk again. -->\n\nMara *told nobody but the uncle* of it.\n\n<!-- not finished'], [3, 'Nobody asked.']]) await fs.writeFile(path.join(room, `0${n}.md`), `${filler(n)}\n\n${words}\n`);
await atomicWriteJson(path.join(room, 'manuscript.json'), { id: 'ms-room', title: 'The Lamp Room', chapters: ['Dusk', 'Oil', 'Morning'].map((title, i) => ({ n: i + 1, title, file: `0${i + 1}.md` })) });

// One finding for every night it reads, one claim for each, the first resting on two nights, and at the end one that rests on nothing.
// Asked about the price of oil, it says that the books do not answer, with one passage that comes near; about ships, it notes nothing.
let calls = 0, hold = null;
setConversationRunner(async ({ prompt, signal }) => {
  calls += 1;
  if (hold && calls >= hold.at) await Promise.race([hold.until, new Promise(r => signal.addEventListener('abort', r))]);
  if (signal.aborted) return '';
  if (/Ships\?/.test(prompt)) return '{"findings":[]}';
  if (/Who is Mara\?/.test(prompt)) {
    if (!prompt.includes('"findings":[{"text"')) return JSON.stringify({ claims: [{ text: 'Mara keeps things to herself.', findings: ['f1', 'f2', 'f3'] }] });
    return JSON.stringify({ findings: [...prompt.matchAll(/\[(ms-room\/\d+:\d+)\] (Mara .+)/g)].map(m => ({ text: 'It is Mara.', evidence: [{ ref: m[1], quote: m[2].split(' ').slice(0, 5).join(' ') }] })) });
  }
  if (/price of oil/.test(prompt) && !prompt.includes('"findings":[{"text"')) return JSON.stringify({ answered: 'no', claims: [{ text: 'The Harbour does not name a price for oil.', findings: [] }, { text: 'The keeper counted it.', findings: ['f1'] }] });
  const nights = [...prompt.matchAll(/\[(t-[a-z]+-\d+:1)\] On night (\d+)/g)];
  if (prompt.includes('"findings":[{"text"')) return JSON.stringify({ findings: nights.map(m => ({ text: `The keeper put the lamp out on night ${m[2]}.`, evidence: [{ ref: m[1], quote: `On night ${m[2]} the lamp was put out by the keeper's own hand` }] })) });
  return JSON.stringify({ claims: [...[...prompt.matchAll(/\[(f\d+)\] (.+)/g)].slice(0, -1).map((m, i, all) => ({ text: m[2], findings: [m[1], ...(i || !all[1] ? [] : [all[1][1]])] })), { text: 'It was the smugglers.', findings: [] }] });
});
const holdAt = at => { let letGo; calls = 0; hold = { at, until: new Promise(r => { letGo = r; }) }; return () => { hold = null; letGo(); }; };

const raw = await startServer({ archiveDir: dir, port: 0 }), srv = { baseUrl: `http://${raw.host}:${raw.port}`, token: raw.token };
const errandsNow = async () => (await (await fetch(srv.baseUrl + '/api/errands', { headers: { 'X-Alexandria-Token': raw.token } })).json()).errands;
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(page.context(), srv);
  page.setDefaultTimeout(5_000);
  page.setDefaultNavigationTimeout(20_000);
  page.on('pageerror', e => errors.push(e.message));
  let here = ['claude', 'codex'];
  await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: here.includes(id) })) }));
  const open = async (hash, theme = 'mordant') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${hash}`); await page.waitForSelector('#main .page', { timeout: 20_000 }); };   // the whole app again, on a busy machine
  const readFurther = async ({ checkFocus = false } = {}) => {
    ok(await page.locator('.dl-errand').isHidden(), 'No long reading before the first reply');
    await answerOnce(page);
    await page.press('.dl-line', 'Enter');
    if (checkFocus) {
      await page.locator('.dl-errand').waitFor();
      const offers = () => page.locator('.dl-foot :is(.dl-open, .dl-errand)').evaluateAll(all => all.map(el => getComputedStyle(el).opacity));
      await page.mouse.move(1, 1);
      await page.evaluate(() => document.activeElement.blur());
      equal(await offers(), ['0', '0'], 'The two offers recede when reading elsewhere');
      await page.locator('.dl-q').hover();
      ok(await page.locator('.dl-errand').evaluate(b => b.getBoundingClientRect().right <= b.closest('.dlg').getBoundingClientRect().right + 1), 'The offer fits the margin');
      equal(await offers(), ['1', '1'], 'Pointing at the question brings them back');
      await page.mouse.move(1, 1);
      await page.locator('.dl-line').focus();
      equal(await offers(), ['1', '1'], 'Keyboard focus brings them back too');
    }
    await page.locator('.dl-errand').click();
  };
  const said = () => page.locator('.ec').evaluateAll(all => all.map(x => x.querySelector('.ec-say').textContent));
  const chosen = () => page.locator('.ec.on .ec-say').textContent();
  const contents = () => page.locator('.wh :is(.wh-name, .wh-in, .wh-at)').evaluateAll(all => all.map(x => x.textContent + (x.getAttribute('aria-pressed') === 'true' ? ' *' : '')));
  const text = async sel => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
  // Letters pressed within 0.7 s of each other count as writing, not as keys of the page.
  const key = async k => { await page.waitForTimeout(720); await page.keyboard.press(k); };
  /** null when all of it is in sight, else where it lies and what is shown. */
  const outOfSight = (sel, within) => page.evaluate(([a, b]) => { const x = document.querySelector(a).getBoundingClientRect(), r = b ? document.querySelector(b).getBoundingClientRect() : { top: 0, bottom: innerHeight }; return x.top >= r.top && x.bottom <= r.bottom ? null : [x.top, x.bottom, r.top, r.bottom].map(Math.round); }, [sel, within]);
  let id = null;

  await check('beside a question it says what it would read and what that means, and nothing has gone yet', async () => {
    await open('#reader/t-harbour-1');
    await page.locator('[data-block="t-harbour-1:1"]').waitFor();
    await page.keyboard.press('a');
    if (!(await page.locator('.dl-line').count())) await page.getByRole('button', { name: 'Ask', exact: true }).click();
    ok(await page.locator('.dl-errand').isHidden(), 'With nothing asked there is nothing to send off');
    await page.locator('.dl-line').fill('Who put the lamp out?');
    await readFurther();
    equal(await page.inputValue('.dl-line'), 'Who put the lamp out?', 'the question goes along');
    await page.locator('.et-most').waitFor();
    equal(await text('.sl-what'), 'The Harbour', 'What it reads');
    equal(await text('.et-calls'), '5 calls to Claude Code, 40 at most', 'What it means');
    await waitForCondition(() => page.evaluate(() => document.querySelector('.reading-body').getBoundingClientRect().bottom >= document.querySelector('.dl-slip').getBoundingClientRect().bottom), 'the page ends behind the slip');
    await page.locator('.sl-what').click();
    equal(await page.getByRole('menu').getByRole('menuitemradio').or(page.getByRole('menu').getByRole('menuitem')).allInnerTexts().then(x => x.map(t => t.trim())), ['The Harbour', 'Lights', 'Some books…'], 'The choices');
    await page.getByRole('menu').getByText('Lights').click();
    await page.locator('.et-calls', { hasText: '7 calls to Claude Code' }).waitFor();
    await page.locator('.dl-who button', { hasText: 'Codex' }).click();
    await page.locator('.et-calls', { hasText: '7 calls to Codex' }).waitFor();
    equal([calls, (await errandsNow()).length], [0, 0], 'Calls and errands before Send off');
    await page.locator('.sl-what').focus();
    await page.keyboard.press('Escape');
    await page.locator('.dl-slip').waitFor({ state: 'detached' });
    equal(await page.locator('.dl-line').inputValue(), '', 'The reply is empty again after Cancel');
  });

  await check('the words you chose go along, and whoever you name with @ goes', async () => {
    const words = '“On night 1 the lamp was put out by the keeper’s own hand, and nobody was told.”';
    await open('#reader/t-harbour-1');
    await page.locator('[data-block="t-harbour-1:1"]').waitFor();
    await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('[data-block="t-harbour-1:1"]')));
    await page.keyboard.press('a');
    await page.locator('.dl-line').fill('@codex Why was that?');
    await readFurther({ checkFocus: true });
    const calls = page.locator('.et-calls', { hasText: '5 calls to Codex' }), missing = page.locator('.dl-notice', { hasText: 'Antigravity is not installed on this computer.' });
    await calls.waitFor();
    equal(await page.locator('.dl-who [aria-pressed=true]').allInnerTexts(), ['Codex'], 'Who is marked');
    // One that is not here: then nobody goes, until you name another.
    const before = (await errandsNow()).length;
    await page.locator('.dl-line').fill('');
    ok(await page.locator('.dl-who').isVisible(), 'Clearing the question keeps the names in sight');
    await page.locator('.dl-line').fill('@antigravity Why was that?');
    await missing.waitFor();
    equal([await page.getByRole('button', { name: 'Send off' }).isDisabled(), (await text('.et-calls')).trim()], [true, ''], 'It can still be sent off');
    await page.locator('.dl-line').press('Enter');
    await page.locator('.sl-what').click();
    equal(await page.getByRole('menu').getByText('Some books…').count(), 0, 'It can be taken to the page of errands');
    await page.keyboard.press('Escape');
    equal((await errandsNow()).length, before, 'Somebody else went');
    // Starting again uses the same question and the agent who answered it.
    await page.getByRole('button', { name: 'Cancel' }).click();
    equal(await page.inputValue('.dl-line'), '@antigravity Why was that?', 'the words you changed remain');
    await page.fill('.dl-line', '');
    await page.locator('.dl-errand').click();
    await calls.waitFor();
    await page.locator('.sl-what').click();
    await page.getByRole('menu').getByText('Some books…').click();
    equal(await text('.en-about .eo-about'), words, 'What it is about');
    equal([await page.locator('.en-q').inputValue(), await text('.en-acts span')], ['Why was that?', 'Codex'], 'The question, and who reads');
    await page.getByRole('button', { name: 'Send off' }).click();
    await page.locator('.eo-q').waitFor();
    equal(await text('.eo-about'), words, 'Under the question');
    const [{ id: sent, agent, question }] = await errandsNow();
    equal([agent, question, await page.locator('.eo-about').getAttribute('href')], ['codex', 'Why was that?', '#reader/t-harbour-1?at=t-harbour-1:1'], 'What went');
    await waitForCondition(async () => (await errandsNow())[0].state === 'done', 'it does not come back');
    // With nothing chosen there is nothing to take along, and the next errand does not find these words again.
    await page.evaluate(() => { location.hash = '#errands/new'; });
    await page.locator('.en-q').waitFor();
    equal(await page.locator('.en-about .eo-about').count(), 0, 'On the next one');
    await fetch(srv.baseUrl + '/api/errands/' + sent, { method: 'DELETE', headers: { 'X-Alexandria-Token': raw.token } });
    await open('#reader/t-harbour-1');
    await page.locator('[data-block="t-harbour-1:1"]').waitFor();
    await page.keyboard.press('a');
    await page.locator('.dl-line').fill('Who put the lamp out?');
  });

  const letGo = holdAt(3);
  await check('sent off, you stay where you are; its page says where it is, and shows what it has found so far', async () => {
    await page.locator('.dl-who button', { hasText: 'Claude Code' }).click();
    await readFurther();
    await page.locator('.et-most').waitFor();
    await page.locator('.dl-line').press('Enter');
    await page.locator('.dlg').waitFor({ state: 'detached' });
    ok((await page.evaluate(() => location.hash)).startsWith('#reader/'), 'It took you away from the book');
    await page.locator('#toast', { hasText: 'Claude Code is reading.' }).getByRole('button', { name: 'See' }).click();
    await page.locator('.eo-by', { hasText: 'The Harbour, 3 of 4 chapters' }).waitFor();
    id = (await errandsNow())[0].id;
    equal(await text('.eo-q'), 'Who put the lamp out?', 'The question');
    equal(await said(), ['The keeper put the lamp out on night 2.', 'The keeper put the lamp out on night 1.'], 'Found so far, the newest first');
    equal(await page.locator('.wh i').evaluateAll(all => all.map(x => x.className)), ['read', 'read', 'todo now', 'todo'], 'Its chapters');
    equal([await page.locator('.wh .lvs-all').getAttribute('aria-label'), await page.locator('.wh-in').allInnerTexts()], ['The Harbour, 2 of 4 chapters read', ['Night 2']], 'What they say, and where the last of it stands');
    equal(await page.locator('.wh-name, .wh i').evaluateAll(all => all.filter(x => x.getBoundingClientRect().width < 2 || !x.checkVisibility()).length), 0, 'Its strokes and its name that cannot be seen');
    equal(await page.locator('.ec-acts .mbt').count(), 0, 'What it noted is not to be taken yet');
  });

  await check('Stop is one press; going on says how many more calls, and reads nothing twice', async () => {
    await page.locator('.eo-by').getByRole('button', { name: 'Stop' }).click();
    await page.locator('.eo-rest', { hasText: 'Not read: The Harbour, chapters 3 to 4' }).waitFor();
    equal(await text('.eo-on:has(.main)'), 'Go on 3 more calls to Claude Code', 'What going on means');
    letGo();
    await page.getByRole('button', { name: 'Go on' }).click();
    await page.locator('.ec-acts').getByRole('button', { name: 'Take' }).waitFor();
    equal(await said(), ['The keeper put the lamp out on night 1.', 'The keeper put the lamp out on night 2.', 'The keeper put the lamp out on night 3.', 'It was the smugglers.'], 'The claims');
    equal(await page.locator('.eo-spoken').textContent(), 'Claude Code answered.', 'What is said when it is there');
    equal((await errandsNow())[0].calls.made, 6, 'Calls: three, and three more');
  });

  await check('each claim opens its passage; one without a passage cannot be taken', async () => {
    await page.locator('.leaf .lf-words', { hasText: 'On night 1 the lamp was put out by the keeper’s own hand' }).waitFor();

    equal(await page.evaluate(() => [...document.querySelectorAll('.eo .threads path')].length), 2, 'The threads: from the claim to its words, and to them from their place in the book');
    equal(await page.evaluate(() => { const c = document.querySelector('.ec.on .ec-say'); return document.getElementById(c.getAttribute('aria-describedby')).textContent; }), 'Rests on The Harbour, chapters 1 and 2. Passage 1 of 2, The Harbour, Night 1.', 'What the claim says of its passages');
    const words = n => `On night ${n} the lamp was put out by the keeper’s own hand`;
    equal([await page.locator('.wh i').count(), await contents()], [0, ['The Harbour', 'Night 1', words(1) + ' *', 'Night 2 1 place']], 'Where it stands: the open chapter shows its words, the other how many');
    await page.getByRole('button', { name: 'Night 2 1 place' }).press('Enter');
    await page.locator('.leaf .lf-words', { hasText: 'On night 2' }).waitFor();
    equal([await contents(), await page.locator('.eo-spoken').textContent(), await page.evaluate(() => document.activeElement.className + ' ' + document.activeElement.textContent)], [['The Harbour', 'Night 1 1 place', 'Night 2', words(2) + ' *'], 'Passage 2 of 2, The Harbour, Night 2', 'wh-at ' + words(2)], 'The next passage');
    // In a narrow window the page lies above, and its passages are turned at its foot.
    await page.setViewportSize({ width: 800, height: 900 });
    equal([await text('.eo-book .eo-turn'), await page.locator('.wh').isVisible()], ['← 2 of 2 →', false], 'At the foot of the page');
    await page.getByRole('button', { name: 'Next passage' }).press('Enter');
    await page.locator('.leaf .lf-words', { hasText: 'On night 1' }).waitFor();
    equal([await text('.eo-turn'), await page.evaluate(() => document.activeElement.getAttribute('aria-label'))], ['← 1 of 2 →', 'Next passage'], 'And round again');
    await page.setViewportSize({ width: 1280, height: 800 });
    await key(']');
    equal(await page.locator('.eo-turn').count(), 0, 'One passage needs no way through');
    equal(await chosen(), 'The keeper put the lamp out on night 2.', 'The next claim');
    await page.locator('.leaf .lf-words', { hasText: 'On night 2' }).waitFor();
    equal(await page.evaluate(() => location.hash), `#errands/${id}?claim=c2`, 'Its address');
    await page.locator('.ec-say', { hasText: 'smugglers' }).click();
    ok(!(await page.locator('.ec.on').innerText()).includes('passage'), 'Nothing is said of a passage that is not there');
    equal(await page.locator('.ec.on .ec-acts .mbt').allInnerTexts(), ['Leave'], 'What can be done');
    await key('k');
    await key('x'); // the next key was heard, so the one before it was too
    await page.locator('.ec.on .th-verdict', { hasText: 'Left' }).waitFor();
    equal((await listProposedNotes(dir, {})).length, 0, 'Taken without a passage');
  });

  await check('opened at one of its claims, that claim is in sight', async () => {
    await page.setViewportSize({ width: 1280, height: 480 });
    await open(`#errands/${id}?claim=c4`);
    await page.locator('.ec.on', { hasText: 'smugglers' }).waitFor();
    const [claim, room] = await page.evaluate(() => ['.ec.on .ec-say', '.eo-said'].map(x => document.querySelector(x).getBoundingClientRect()).map(x => [x.top, x.bottom]));
    ok(claim[0] >= room[0] && claim[1] <= room[1], `It lies at ${claim}, the page shows ${room}`);
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await check('in every theme the marks before the chosen claim keep clear of its words', async () => {
    const marks = await marksOnWords(theme => open(`#errands/${id}?claim=c4`, theme), page, '.ec.on .ec-say.mk-agent');
    await open(`#errands/${id}?claim=c4`);
    await page.locator('.ec.on', { hasText: 'smugglers' }).waitFor();
    equal(marks, [], 'Marks that reach the words');
  });

  await check('a claim you take stands signed in the margin of the book, and one step takes it back', async () => {
    await page.locator('.ec-say', { hasText: 'night 2' }).click();
    await key('k');
    await page.locator('.ec.on .th-verdict', { hasText: 'Taken' }).waitFor();
    equal((await listProposedNotes(dir, {})).map(n => [n.agent, n.target, n.status]), [['claude', 't-harbour-2:1', 'accepted']], 'What is kept');
    await page.evaluate(() => { location.hash = '#reader/t-harbour-2'; });
    const note = page.locator('.gloss[data-taken]');
    await note.waitFor();
    equal([await note.locator('.mk-name').innerText(), await note.locator('.gx').innerText(), await note.locator('.gf a').getAttribute('href')], ['Claude Code', 'The keeper put the lamp out on night 2.', `#errands/${id}?note=${(await listProposedNotes(dir, {}))[0].id}`], 'The note');
    equal(await note.locator('.gf a').textContent(), 'from a reading report', 'the source of a saved claim');
    await note.locator('.gf a').click();
    await page.locator('.ec.on', { hasText: 'on night 2.' }).waitFor(); // the claim it was taken from, not the first
    await page.locator('.ec.on').getByRole('button', { name: 'Undo' }).click();
    await page.locator('.ec.on').getByRole('button', { name: 'Take' }).waitFor();
    equal((await listProposedNotes(dir, {})).length, 0, 'After Undo');
    await page.evaluate(() => { location.hash = '#reader/t-harbour-2'; });
    await page.locator('[data-block="t-harbour-2:1"]').waitFor();
    await waitForCondition(async () => (await note.count()) === 0, 'the note is still in the margin');
  });

  await check('what it noted and did not use is there to read', async () => {
    await page.evaluate(x => { location.hash = '#errands/' + x; }, id);
    await page.getByRole('button', { name: 'What else it noted, 1' }).click();
    await waitForCondition(async () => (await chosen()) === 'The keeper put the lamp out on night 4.', 'it is not shown');
    await page.locator('.leaf .lf-words', { hasText: 'On night 4' }).waitFor();
    equal(await page.locator('.ec.on .ec-acts .mbt').count(), 0, 'A note is no claim');
  });

  await check('books are chosen from the pile by keyboard too, with a ceiling; it says what it did not read', async () => {
    await open('#errands/new');
    ok(await page.getByRole('button', { name: 'Send off' }).isDisabled(), 'With nothing chosen it can go');
    await page.locator('.en-q').fill('And who saw it?');
    await page.locator('.pick button', { hasText: 'Lights' }).click();
    await page.locator('.et-calls', { hasText: '7 calls' }).waitFor();
    equal(await page.locator('.pick [aria-checked=true]').allInnerTexts(), ['Lights', 'The Harbour', 'The Island'], 'A shelf is its books');
    await page.locator('.pick button', { hasText: 'The Harbour' }).focus();
    await page.keyboard.press('Space');
    await page.locator('.et-calls', { hasText: '3 calls' }).waitFor();
    await page.keyboard.press('t'); await page.keyboard.press('h'); await page.keyboard.press('e'); await page.keyboard.press('Space'); await page.keyboard.press('h');
    await page.waitForTimeout(950);
    await page.keyboard.press('Space');
    await page.locator('.et-calls', { hasText: '7 calls' }).waitFor();
    await page.locator('.et-most').click();
    await page.getByRole('menu').getByText('5', { exact: true }).click();
    await page.locator('.et-calls', { hasText: '5 calls to Claude Code, 5 at most' }).waitFor();
    await page.locator('.et-rest', { hasText: 'Not read: ' }).waitFor();
    await page.getByRole('button', { name: 'Send off' }).click();
    await page.locator('.eo-rest', { hasText: 'Not read: ' }).waitFor();
    equal(await text('.eo-on:has(.main)'), 'Read the rest 3 more calls to Claude Code', 'What the rest costs');
  });

  await check('a new errand is offered to those who are on this computer, and with nobody here it says where to get one', async () => {
    const who = page.locator('.en-acts .mbt[aria-haspopup]'), send = page.getByRole('button', { name: 'Send off' }), before = await page.evaluate(() => location.hash);
    await page.evaluate(() => localStorage.clear());
    here = ['codex'];
    await open('#errands/new');
    await who.waitFor();
    equal([await who.innerText(), await page.getAttribute('.en', 'data-agent')].map(x => x.trim()), ['Codex', 'codex'], 'Not the one who is not here');
    await page.locator('.pick button', { hasText: 'The Harbour' }).click();
    await page.locator('.et-calls', { hasText: 'to Codex' }).waitFor();
    here = ['claude', 'codex'];
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await waitForCondition(async () => { await page.keyboard.press('Escape'); await who.click(); return (await page.locator('[role=menuitemradio], [role=menuitem]').allInnerTexts()).join() === 'Claude Code,Codex'; }, 'the one who came is not offered');
    await page.keyboard.press('Escape');
    equal((await who.innerText()).trim(), 'Codex', 'It stays with whom you had');
    here = [];
    await open('#errands/new');
    await page.locator('.en-acts .get-one').waitFor();
    await page.locator('.pick button', { hasText: 'The Harbour' }).click();
    await page.getByLabel('Your question').fill('Who put the lamp out?');
    equal([await text('.en-acts'), await send.isDisabled()], ['Send off No agent is installed on this computer. Get Claude Code, Codex or Antigravity.', true], 'Nobody is here');
    here = ['claude', 'codex'];
    await open(before);
  });

  await check('however long the question, what sending it means and Send off stay in sight, and the question can be read to its end', async () => {
    const back = await page.evaluate(() => location.hash);
    try {
      await open('#errands/new');
      await page.locator('.pick button', { hasText: 'The Harbour' }).click();
      for (const [n, height] of [[500, 800], [2000, 600]]) {
        await page.setViewportSize({ width: 1280, height });
        await page.locator('.en-q').fill('Who put the lamp out, and what did the keeper write of it? '.repeat(40).slice(0, n - 4) + 'Why?');
        await page.locator('.et-most').waitFor();
        for (const sel of ['.en-q', '.terms', '.en-acts .main']) equal(await outOfSight(sel), null, `${sel} with ${n} letters at ${height}`);
      }
      // Where one stands under the other: the books above, and never at the cost of the question.
      for (const [width, height] of [[859, 650], [800, 600], [600, 480]]) for (const words of ['Who put the lamp out?', 'Who put the lamp out? '.repeat(90)]) {
        await page.setViewportSize({ width, height });
        await page.locator('.en-q').fill(words);
        await page.locator('.et-most').waitFor();
        for (const sel of ['.en-q', '.terms', '.en-acts .main']) equal(await outOfSight(sel), null, `${sel} with ${words.length} letters at ${width} by ${height}`);
        const [pile, line] = await page.evaluate(() => ['.pick', '.en-q'].map(x => { const r = document.querySelector(x).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; }));
        ok(line.height >= 40 && pile.height >= 100 && pile.bottom <= line.top, `At ${width} by ${height}, ${words.length} letters: the books ${JSON.stringify(pile)}, the question ${JSON.stringify(line)}`);
      }
      await page.setViewportSize({ width: 1280, height: 600 });
      const q = page.locator('.en-q');
      await q.evaluate(x => { x.scrollTop = 0; });
      await q.hover();
      await page.mouse.wheel(0, 4000);
      await waitForCondition(() => q.evaluate(x => x.scrollTop > 0 && x.scrollTop + x.clientHeight >= x.scrollHeight - 2), 'the wheel does not reach its end');
    } finally {
      await page.setViewportSize({ width: 1280, height: 800 });
      await open(back);
    }
  });

  await check('you take the passage in view, the keyboard goes on from there, and reading the rest changes nothing you decided', async () => {
    const at = () => page.evaluate(() => document.activeElement.textContent);
    await page.locator('.ec-say').first().click();
    await key('ArrowRight');
    await page.locator('.leaf .lf-words', { hasText: 'On night 2' }).waitFor();
    await page.locator('.ec-acts').getByRole('button', { name: 'Take' }).press('Enter');
    await page.locator('.ec.on .th-verdict', { hasText: 'Taken' }).waitFor();
    equal([(await listProposedNotes(dir, {})).map(n => n.target), await at()], [['t-island-2:1'], 'Undo'], 'Where the note stands, and the keyboard');
    await page.locator('.ec-say').nth(1).click();
    await key('x');
    await page.locator('.ec.on .th-verdict', { hasText: 'Left' }).waitFor();
    const before = await said();
    await page.setViewportSize({ width: 1280, height: 420 });
    await page.locator('.ec-say').last().click(); // the last claim is chosen, and the foot of the list in sight
    await page.getByRole('button', { name: 'Read the rest' }).press('Enter');
    await waitForCondition(async () => (await said()).length > before.length && (await page.locator('.eo-by .mbt').count()) === 0, 'it did not read the rest');
    equal(await outOfSight('.ec.on', '.eo-said'), null, 'Where the chosen claim stands when the answer has come');
    await page.setViewportSize({ width: 1280, height: 800 });
    equal(await page.locator('.ec').evaluateAll(all => all.map(x => x.dataset.state).filter(x => x !== 'open')), ['taken', 'left'], 'What you decided');
    const each = await page.locator('.ec').evaluateAll(all => all.map(x => x.querySelector('.ec-say').textContent + (x.querySelector('[id^=on-]')?.textContent.split('. ')[0] || '')));
    equal(each.filter((x, i) => each.indexOf(x) !== i), [], 'Claims that stand twice');
    equal((await listProposedNotes(dir, {})).length, 1, 'Notes');
    await page.locator('.ec[data-state=taken] .ec-say').click();
    await page.locator('.ec.on').getByRole('button', { name: 'Undo' }).press('Enter');
    await page.locator('.ec.on').getByRole('button', { name: 'Take' }).waitFor();
    equal([(await listProposedNotes(dir, {})).length, await at()], [0, 'Take'], 'After Undo');
  });

  await check('a claim on a footnote stands beside the paragraph the footnote hangs on', async () => {
    const back = await page.evaluate(() => location.hash);
    const note = await proposeNote(dir, 'claude', { target: 't-harbour-4:fn1', textId: 't-harbour-4', workId: 'w-harbour', quote: 'The oil was counted again.', note: 'Somebody counted the oil.', reason: `${id}: Who put the lamp out?` });
    await updateProposedNoteStatus(dir, note.id, 'accepted');
    await open('#reader/t-harbour-4');
    await page.locator('.gloss[data-taken]', { hasText: 'Somebody counted the oil.' }).waitFor();
    await open(back);
  });

  await check('what stands on a spine can be read on every cloth', () => {
    const light = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
    const steps = ['00', '33', '55', '66', '77', '88', '99', 'bb', 'ff'], faint = [];
    for (const r of steps) for (const g of steps) for (const b of steps) {
      const [lo, hi] = ['#' + r + g + b, inkOn('#' + r + g + b)].map(light).sort((x, y) => x - y);
      if ((hi + 0.05) / (lo + 0.05) < 4.5) faint.push('#' + r + g + b);
    }
    equal(faint, [], 'Too faint');
  });

  await check('all of them are in one place; what is back and not looked at is marked, in the list', async () => {
    const res = await fetch(srv.baseUrl + '/api/errands', { method: 'POST', headers: { 'X-Alexandria-Token': raw.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ agent: 'codex', question: 'Was anybody told?', works: ['w-river'] }) });
    equal(res.status, 202, 'Sent');
    await waitForCondition(async () => (await errandsNow()).some(e => e.isNew), 'it does not come back');
    await open('#errands');
    await page.locator('.ea-row').first().waitFor();
    equal(await page.locator('.ea-row').evaluateAll(all => all.map(r => [r.querySelector('.ea-q').textContent, r.classList.contains('new')])), [['Was anybody told?', true], ['And who saw it?', false], ['Who put the lamp out?', false]], 'The list');
    await page.locator('.ea-q').first().click();
    await page.locator('.ec.on').waitFor();
    await waitForCondition(async () => !(await errandsNow()).some(e => e.isNew), 'it still counts as not looked at');
  });

  await check('when the books do not answer, that stands over the passages that come near, and with none the books lie closed', async () => {
    const back = async question => {
      const res = await fetch(srv.baseUrl + '/api/errands', { method: 'POST', headers: { 'X-Alexandria-Token': raw.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ agent: 'claude', question, works: ['w-harbour', 'w-island'] }) });
      const { errand } = await res.json();
      await waitForCondition(async () => (await errandsNow()).some(e => e.id === errand.id && e.state === 'done'), 'it does not come back');
      await open('#errands/' + errand.id);
      return errand.id;
    };
    const before = await page.evaluate(() => location.hash), ids = [await back('What was the price of oil?')];
    equal(await text('.eo-nothing.voice'), 'The Harbour does not name a price for oil.', 'Its word');
    equal(await said(), ['The keeper counted it.'], 'Its word is no claim to go through');
    await page.locator('.leaf .lf-words', { hasText: 'On night 1' }).waitFor();
    ids.push(await back('Ships?'));
    equal(await text('.eo-nothing'), 'These books do not answer this.', 'With nothing found');
    equal(await page.locator('.eo-book .pick a').evaluateAll(all => all.map(x => [x.textContent, x.getAttribute('href')])), [['The Harbour', '#reader/w-harbour'], ['The Island', '#reader/w-island']], 'What it read');
    await open('#errands');
    await page.locator('.ea-row').nth(1).waitFor();
    equal((await page.locator('.ea-row').evaluateAll(all => all.map(x => x.innerText))).slice(0, 2).map(x => /Not answered/.test(x)), [true, true], 'In the list');
    for (const x of ids) await fetch(srv.baseUrl + '/api/errands/' + x, { method: 'DELETE', headers: { 'X-Alexandria-Token': raw.token } });
    await open(before);
  });

  await check('removed, it can be brought back, and with no errands there is a way to begin', async () => {
    await page.getByRole('button', { name: 'Remove' }).click();
    await waitForCondition(async () => (await page.locator('.ea-row').count()) === 2, 'it still stands in the list');
    await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
    await waitForCondition(async () => (await page.locator('.ea-row').count()) === 3, 'it did not come back');
    // The way back from the margin of a book leads to it, though it was removed.
    const [{ id: gone, question }] = await errandsNow();
    await fetch(srv.baseUrl + '/api/errands/' + gone, { method: 'DELETE', headers: { 'X-Alexandria-Token': raw.token } });
    await open('#errands/' + gone);
    await page.locator('.nothing', { hasText: 'You removed this report' }).getByRole('button', { name: 'Bring it back' }).click();
    await page.locator('.eo-q', { hasText: question }).waitFor();
    equal((await errandsNow()).length, 3, 'Errands after it was brought back');
    await open('#errands/e-999');
    await page.locator('.nothing', { hasText: 'That report is not here' }).waitFor();
    await page.route('**/api/errands', r => r.fulfill({ json: { errands: [] } }));
    await open('#errands');
    await page.getByRole('link', { name: 'Send an agent off' }).waitFor();
  });

  await check('a draft of yours is read from the Studio as a book is: where it stands in it, and the way back to the words', async () => {
    await page.unroute('**/api/errands');
    await open('#studio/ms-room/02');
    await page.waitForFunction(() => window.AX?.state.page?.view);
    await page.evaluate(() => { const { view } = window.AX.state.page, words = 'Mara let the lamp go out', from = view.state.doc.toString().indexOf(words); view.focus(); view.dispatch({ selection: { anchor: from, head: from + words.length } }); });
    await page.keyboard.press('Alt+a');
    await page.locator('.dlg .dl-line:focus').waitFor();
    await page.locator('.dl-line').fill('Who is Mara?');
    await readFurther();
    await page.locator('.et-calls', { hasText: /calls? to/ }).waitFor();
    equal(await text('.sl-what'), 'The Lamp Room', 'What it reads');
    await page.getByRole('button', { name: 'Send off' }).click();
    await page.locator('#toast', { hasText: 'is reading.' }).getByRole('button', { name: 'See' }).click();
    await page.locator('.ec-say', { hasText: 'Mara keeps things to herself.' }).waitFor();
    equal(await contents(), ['The Lamp Room', 'Dusk', 'Mara had her father’s hands, *', 'Oil 2 places'], 'Where it stands');
    equal([await page.locator('.leaf.own .lf-words').textContent(), await page.locator('.leaf.own .lf-words em').textContent(), await page.locator('.ec-acts').count()], ['Mara had her father’s hands,', 'hands', 0], 'The page, and nothing to take');
    await page.locator('.wh-in', { hasText: 'Oil' }).click();
    await page.locator('.leaf.own .lf-words', { hasText: 'Mara let the lamp go' }).waitFor();
    equal(await contents(), ['The Lamp Room', 'Dusk 1 place', 'Oil', 'Mara let the lamp go *', 'Mara told nobody but the'], 'The other chapter unfolds');
    // Words that end within a mark, with notes of yours round them: the page is as it reads, and the Studio opens at the words themselves.
    await page.locator('.wh-at', { hasText: 'told nobody' }).click();
    await page.locator('.leaf.own .lf-words', { hasText: 'Mara told nobody but the' }).waitFor();
    const leaf_ = () => page.locator('.leaf.own .lf-p').evaluateAll(all => all.slice(-2).map(x => [x.textContent.replace(/\s+/g, ' ').trim(), [...x.querySelectorAll('em')].map(y => y.textContent.trim())]));
    equal(await leaf_(), [['Mara let the lamp go out on the third night.', []], ['Mara told nobody but theuncle of it.', ['told nobody but the', 'uncle']]], 'The page');
    const at = await page.evaluate(() => location.hash);
    await page.getByRole('link', { name: 'Open in the Studio' }).press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#studio/ms-room/02') && window.AX.state.page?.view?.state.selection.main.empty === false);
    equal(await page.evaluate(() => { const { state } = window.AX.state.page.view, { from, to } = state.selection.main; return state.sliceDoc(from, to); }), 'Mara *told nobody but the', 'What is chosen there');
    await page.goBack();
    await page.locator('.leaf.own .lf-words', { hasText: 'Mara told nobody but the' }).waitFor();
    equal([await page.evaluate(() => location.hash), await contents()], [at, ['The Lamp Room', 'Dusk 1 place', 'Oil', 'Mara let the lamp go', 'Mara told nobody but the *']], 'And back to the same place');
    await open('#errands/new');
    equal(await page.locator('.pick button').first().textContent(), 'The Lamp Room', 'In the pile it lies on top');
  });

  await check('its looks lie in the same order when they come at the second try', async () => {
    let down = true; // as long as it is, the place says so: it is asked for again by itself (js/shell.js)
    await page.route('**/css/errands.css', r => (down ? r.abort() : r.continue()));
    await page.goto('about:blank');
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#errands/${id}`);
    await page.locator('#main .err').waitFor();
    await page.evaluate(() => { location.hash = '#library'; });
    await page.locator('#main .page').waitFor();
    down = false;
    await page.evaluate(x => { location.hash = '#errands/' + x; }, id);
    await page.locator('.eo-q').waitFor();
    equal(await page.locator('link[rel=stylesheet]').evaluateAll(all => all.map(x => x.getAttribute('href')).filter(x => /css.(errands|two|search|mind).css/.test(x))), ['css/mind.css', 'css/errands.css', 'css/two.css', 'css/search.css'], 'Their order');
  });

  await check('nothing failed on the page', () => equal(errors, [], 'Errors'));
} finally {
  await browser.close();
  resetConversationRunner();
  setErrandPartChars(null);
  await raw.close();
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}
finish();
