#!/usr/bin/env node
// Two agents on one question as you meet them: chosen where you ask, answering on a page of their own, taken into the
// margin with what the other says. The server, its files and the page are the real ones; a stand-in answers for both.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setTwoFreeMemory } from '../server/agents/two.mjs';
import { byline } from '../ui/js/byline.js';
import { marksOnWords } from './helpers/marks.mjs';
import { ALL_THEMES, authenticateContext, createRunner, launchBrowser, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [];
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };

const LAMP = 'The lamp was put out by the keeper’s own hand, and nobody was told.', WIND = 'The wind put the lamp out that night, wrote the harbour master.';
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ui-two-'));
await ensureArchiveLayout(dir);
for (const [name, title, words] of [['harbour', 'The Harbour', LAMP], ['letters', 'A. Keeper: Letters', WIND]]) {
  const id = 'w-' + name, t = `t-${name}-1`;
  await atomicWriteJson(path.join(dir, 'books', id, 'text', '001.json'), { id: t, workId: id, n: 1, title: 'The Night', form: 'prose', footnotes: [],
    blocks: [{ id: t + ':1', n: 1, kind: 'p', text: 'A quiet evening, and the oil was counted.' }, { id: t + ':2', n: 2, kind: 'p', text: words }] });
  await atomicWriteJson(path.join(dir, 'books', id, 'meta.json'), { id, title, author: 'A. Keeper', textIds: [t], anchorTexts: [t] });
}
setTwoFreeMemory(() => 64 * 1024 ** 3);

// Claude blames the keeper, Codex the wind. mood says what else happens: who fails, and what is waited for.
let mood = {}, calls = 0;
const hold = () => { let letGo; const until = new Promise(r => { letGo = r; }); return { until, letGo }; };
setConversationRunner(async ({ agent, prompt, signal }) => {
  calls += 1;
  const read = prompt.includes('"say":"agree"'), wait = read ? mood.reads : mood[agent];
  if (wait && !signal.aborted) await Promise.race([wait, new Promise(r => signal.addEventListener('abort', r))]);
  if (signal.aborted) return '';
  if (mood.fails === agent || (read && mood.failsReading === agent)) throw new Error('You’ve hit your limit · resets 8pm');
  const lamp = { ref: 't-harbour-1:2', quote: 'put out by the keeper’s own hand' };
  if (prompt.includes('== Their draft: ')) {
    const own = { ref: 'ms-room/01:3', quote: 'She turned the lamp down before the boat came in' };
    return JSON.stringify({ claims: read ? (mood.agree ? ['c1', 'c2', 'c3'].map(id => ({ id, say: 'agree', why: `${agent} finds so too.`, evidence: [] })) : [{ id: 'c1', say: 'disagree', why: `${agent} finds it in time.`, evidence: [own] }]) : [{ text: `${agent}: it goes down too soon.`, evidence: [own] }, { text: `${agent}: the book has a keeper for it.`, evidence: [lamp] }, { text: `${agent} finds no reason given.`, evidence: [] }] });
  }
  if (read) return JSON.stringify({ claims: [{ id: 'c1', say: 'agree', why: 'So it stands there.', evidence: [lamp] }, { id: 'c2', say: 'disagree', why: `${agent} reads it the other way.`, evidence: [lamp] }, { id: 'c3', say: 'cannot say', why: 'No word of it.' }] });
  return JSON.stringify({ claims: [{ text: `${agent}: nobody was told.`, evidence: [{ ref: 't-harbour-1:2', quote: 'and nobody was told' }] },
    agent === 'claude' ? { text: 'The keeper put the lamp out.', evidence: [lamp] } : { text: 'The wind put the lamp out.', evidence: [{ ref: 't-letters-1:2', quote: 'The wind put the lamp out that night' }] },
    { text: `${agent} finds no reason given.`, evidence: [] }] });
});

const raw = await startServer({ archiveDir: dir, port: 0 }), srv = { baseUrl: `http://${raw.host}:${raw.port}`, token: raw.token };
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(page.context(), srv);
  page.setDefaultTimeout(5_000);
  page.setDefaultNavigationTimeout(20_000);
  page.on('pageerror', e => errors.push(e.message));
  let here = ['claude', 'codex'];
  await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: here.includes(id), version: '1' })) }));
  const open = async (hash, theme = 'mordant') => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${hash}`); await page.waitForSelector('#main .page'); };
  const ask = async () => { await open('#reader/t-harbour-1?at=t-harbour-1:2'); await page.locator('[data-block="t-harbour-1:2"]').waitFor(); await page.evaluate(() => { const at = document.querySelector('[data-block="t-harbour-1:2"]'); getSelection().selectAllChildren(at); }); await page.keyboard.press('a'); if (!(await page.locator('.dl-line').count())) await page.getByRole('button', { name: 'Ask', exact: true }).first().click(); await page.locator('.dl-line').fill('Who put the lamp out?'); await page.locator('.dl-who button').first().waitFor({ state: 'attached' }); };
  const text = async sel => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
  const names = () => page.locator('.dl-who button').allInnerTexts();
  const key = async k => { await page.waitForTimeout(720); await page.keyboard.press(k); };
  const points = () => page.locator('.du-point').evaluateAll(all => all.map(x => [x.dataset.stance, x.querySelector('.du-side:not(.said) .du-say').textContent]));
  const settled = () => page.locator('.duo .fd-foot', { hasText: 'Reply to both' }).waitFor();
  let id = null;

  await check('two can be chosen where you ask, only when there are two, and it says first what that means', async () => {
    here = ['claude'];
    await ask();
    ok(!(await names()).includes('Both'), 'With one agent there is nothing to choose');
    here = ['claude', 'codex'];
    await page.evaluate(async () => { const { store } = await import('/ui/js/store.js'); store.set('agents.yours', null); store.set('agents.seen', null); await store.settled(); });
    await ask();
    equal(await names(), ['Claude Code', 'Codex', 'Both'], 'Who answers');
    ok(!(await text('.dl-who')).includes('calls'), 'One agent costs one call, as always');
    ok(await page.locator('.dl-errand').isHidden(), 'No wider reading before an answer');
    await page.locator('.dl-two').click();
    await page.locator('.dl-two').click();
    await page.locator('.dl-two').click();
    equal(await text('.dl-who'), 'Claude Code Codex Both 4 calls', 'What it means');
    equal(calls, 0, 'Calls before you ask');
  });

  const first = hold(), reading = hold();
  await check('they answer on a page of their own; what is there is shown, and who is still thinking', async () => {
    mood = { codex: first.until, reads: reading.until };
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#two/s-'));
    id = (await page.evaluate(() => location.hash)).slice(5).split('?')[0];
    await page.locator('.du-say', { hasText: 'The keeper put the lamp out.' }).waitFor();
    equal([await text('.du-q'), await text('.du-about')], ['Who put the lamp out?', `“${LAMP}”`], 'What was asked, and about what');
    equal([await page.locator('.du-who.l .ans-pulse').count(), await page.locator('.du-who.r .ans-pulse').getAttribute('aria-label')], [0, 'Thinking'], 'Who still answers');
    equal(await page.locator('.du-stance').count(), 0, 'Nothing is said about a claim before it was read');
    first.letGo();
    await page.locator('.du-who.l .ans-pulse[aria-label="Reading the other answer"]').waitFor();
  });

  await check('taken while the other still reads, the claim gets the objection when it comes', async () => {
    await page.locator('.du-say', { hasText: 'The keeper put the lamp out.' }).click();
    await page.locator('.du-point.on .ec-acts').getByRole('button', { name: 'Take' }).click();
    await page.locator('.du-point.on .th-verdict', { hasText: 'Taken' }).waitFor();
    reading.letGo();
    await settled();
    equal(await text('.du-point.on .said .du-say'), 'codex reads it the other way.', 'What the other says');
  });

  await check('where they disagree comes first, then what one cannot say, then where they agree', async () => {
    equal(await points(), [['disagree', 'The keeper put the lamp out.'], ['disagree', 'The wind put the lamp out.'], ['cannot-say', 'claude finds no reason given.'], ['cannot-say', 'codex finds no reason given.'], ['agree', 'claude: nobody was told.'], ['agree', 'codex: nobody was told.']], 'The points');
    equal(calls, 4, 'Calls');
    const sides = await page.locator('.du-point').first().locator('.du-side').evaluateAll(all => all.map(x => [x.dataset.of, Math.round(x.getBoundingClientRect().left) < 400]));
    equal(sides, [['claude', true], ['codex', false]], 'Each on its side');
    const other = await page.locator('.du-point').nth(1).locator('.du-side').evaluateAll(all => all.map(x => [x.dataset.of, Math.round(x.getBoundingClientRect().left) < 400]));
    equal(other, [['codex', false], ['claude', true]], 'A claim of the other one stays on its own side too');
  });

  await check('one book lies between them: both threads on the same words, or each on its own', async () => {
    await page.locator('.du-say', { hasText: 'The keeper put the lamp out.' }).click();
    await waitForCondition(() => page.evaluate(() => document.querySelectorAll('.duo .threads g').length === 2), 'two threads on the words both rest on');
    equal(await text('.duo .lf-words'), 'put out by the keeper’s own hand,', 'The words');
    await page.locator('.du-say', { hasText: 'The wind put the lamp out.' }).click();
    equal(await text('.du-book .eo-turn span'), '1 of 2', 'Two passages');
    equal(await page.locator('.duo .threads g').evaluateAll(all => all.map(x => x.dataset.agent)), ['codex'], 'Whose thread');
    await key('ArrowRight');
    await page.locator('.duo .lf-words', { hasText: 'put out by the keeper’s own hand' }).waitFor();
    equal(await page.locator('.duo .threads g').evaluateAll(all => all.map(x => x.dataset.agent)), ['claude'], 'Whose thread');
  });

  await check('what rests on nothing cannot be taken; the books they had lie closed, without a name twice', async () => {
    await page.locator('.du-say', { hasText: 'claude finds no reason given.' }).click();
    equal(await page.locator('.du-point.on .sr-only').count(), 0, 'Nothing is said of a passage that is not there');
    equal(await page.locator('.du-point.on .ec-acts').count(), 0, 'Buttons');
    equal(await page.locator('.du-book .pick a').evaluateAll(all => all.map(x => [x.textContent, x.dataset.by || null]).sort()), [['A. Keeper: Letters', null], ['The Harbour', 'A. Keeper']], 'The books');
    equal([byline({ title: 'Emerson, Essays', author: 'Ralph Waldo Emerson' }), byline({ title: 'Ralph Waldo Émerson: Essays', author: 'Ralph Waldo Emerson' }), byline({ title: 'Janet', author: 'Jane' })], ['', '', 'Jane'], 'Whose name is said');
  });

  await check('heard, a point is the claim, who makes it, its passage, and then what the other says', async () => {
    const heard = await page.locator('.du-point').nth(1).evaluate(el => [...el.querySelectorAll('.du-say, .du-by, .sr-only, .du-stance')].filter(x => !x.parentElement.closest('.du-stance')).map(x => x.textContent.replace(/\s+/g, ' ').trim()));
    equal(heard, ['The wind put the lamp out.', 'Codex', '“The wind put the lamp out that night” A. Keeper: Letters, The Night', 'Claude Code Disagrees', 'claude reads it the other way.', '“put out by the keeper’s own hand” The Harbour, The Night'], 'What is heard');
    equal(await page.locator('.duo h1').count(), 1, 'One heading');
  });

  await check('by keyboard: from point to point, take and leave, and the keyboard stays where it was', async () => {
    await page.locator('.du-say', { hasText: 'The wind put the lamp out.' }).click();
    await key('k');
    await page.locator('.du-point.on .th-verdict', { hasText: 'Taken' }).waitFor();
    await key('x');
    await page.locator('.du-point.on .th-verdict', { hasText: 'Left' }).waitFor();
    equal(await page.evaluate(() => document.activeElement.textContent), 'The wind put the lamp out.', 'The keyboard');
    await key('[');
    equal(await text('.du-point.on .du-side:not(.said) .du-say'), 'The keeper put the lamp out.', 'The point before');
    ok((await page.evaluate(() => location.hash)).endsWith('?claim=turn-2/c2'), 'The address says which');
  });

  await check('in every theme the question keeps the tails of its letters', async () => {
    const cut = [];
    for (const theme of ALL_THEMES) {
      await open('#two/' + id, theme);
      await page.locator('.du-q').waitFor();
      await page.evaluate(() => document.fonts.ready);
      const past = await page.locator('.du-q').evaluate(q => {
        const words = document.createRange(), ctx = document.createElement('canvas').getContext('2d'), s = getComputedStyle(q);
        words.selectNodeContents(q);
        ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
        const m = ctx.measureText('gpqy'), last = [...words.getClientRects()].at(-1);
        return last.top + m.fontBoundingBoxAscent + m.actualBoundingBoxDescent - q.getBoundingClientRect().bottom;
      });
      if (past > 0.5) cut.push(`${theme}: ${past.toFixed(1)} px`);
    }
    equal(cut, [], 'Cut off');
  });

  await check('in every theme the marks before the chosen claim keep clear of its words', async () => {
    const marks = await marksOnWords(theme => open('#two/' + id, theme), page, '.du-point.on .du-say.mk-agent');
    await open('#two/' + id);
    await settled();
    equal(marks, [], 'Marks that reach the words');
  });

  await check('both whole answers are one press away, as they were given', async () => {
    await page.getByRole('button', { name: 'Whole answers' }).click();
    equal(await page.locator('.du-whole').evaluateAll(all => all.map(x => [x.getAttribute('aria-label'), [...x.children].map(p => p.textContent)])), [['Claude Code', ['claude: nobody was told.', 'The keeper put the lamp out.', 'claude finds no reason given.']], ['Codex', ['codex: nobody was told.', 'The wind put the lamp out.', 'codex finds no reason given.']]], 'The answers');
    ok(await page.locator('.du-book').isHidden(), 'The book gives them room');
    await page.getByRole('button', { name: 'Whole answers' }).click();
    ok(await page.locator('.du-book').isVisible(), 'And back');
  });

  await check('in a narrow window the book lies above, and the two stay side by side, or follow each other point by point', async () => {
    const at = sel => page.locator(sel).first().evaluate(x => { const r = x.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
    await page.setViewportSize({ width: 800, height: 700 });
    let [book, mine, other] = [await at('.du-book'), await at('.du-point .du-side:not(.said)'), await at('.du-point .said')];
    ok(book.b <= mine.t && mine.r <= other.l && Math.abs(mine.t - other.t) < 40, 'At 800: ' + JSON.stringify({ book, mine, other }));
    await waitForCondition(() => page.evaluate(() => document.querySelectorAll('.duo .threads g').length === 2), 'the threads go down to them');
    // However long the question, the book shows its words.
    await page.locator('.du-q').evaluate(x => { x.dataset.was = x.textContent; x.textContent = 'What did the keeper do on that night, and why was nobody told of it, when the oil had been counted and the whole harbour could see that there was no light at all in the tower?'; x.classList.add('long'); dispatchEvent(new Event('resize')); });
    await waitForCondition(() => page.evaluate(() => { const v = document.querySelector('.duo .leaf .lf-view'), w = document.querySelector('.duo .lf-words').getClientRects()[0], cut = parseFloat(getComputedStyle(v).clipPath.split('inset(')[1]) || 0, r = v.getBoundingClientRect(); return r.height >= 60 && w.top >= r.top + cut - 2 && w.bottom <= r.bottom + 2; }), 'the book is empty');
    await page.locator('.du-q').evaluate(x => { x.textContent = x.dataset.was; x.classList.remove('long'); });
    await page.setViewportSize({ width: 600, height: 700 });
    [mine, other] = [await at('.du-point .du-side:not(.said)'), await at('.du-point .said')];
    ok(other.t >= mine.b && (await at('.du-point:nth-child(2)')).t >= other.b, 'At 600 what the other says comes right after the claim');
    equal(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth), true, 'Nothing runs out of the window');
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await check('in the margin a disputed claim says so beside its name, with the objection in it, and leads back', async () => {
    await open('#reader/t-harbour-1?at=t-harbour-1:2');
    const note = page.locator('.gloss[data-taken]', { hasText: 'The keeper put the lamp out.' });
    await note.waitFor();
    equal(await note.locator('.who').innerText(), 'Claude Code · Codex disagrees', 'Beside its name');
    equal((await note.locator('.gx-other').textContent()).trim(), 'Codex codex reads it the other way.', 'The objection');
    const look = x => { const c = getComputedStyle(x); return [c.fontFamily, getComputedStyle(x, '::before').backgroundColor]; };
    const [mine, other] = [await note.evaluate(look), await note.locator('.gx-other').evaluate(look)];
    ok(mine[0] !== other[0] && mine[1] !== other[1], 'It wears its own colour and letters: ' + JSON.stringify([mine, other]));
    equal(await page.locator('.gloss', { hasText: 'The keeper put the lamp out.' }).count(), 1, 'The claim stands there once, the conversation behind it');
    // Something else is written meanwhile: the page is not drawn again, and what stands beside it is not added again.
    const mark = { textId: 't-harbour-1', block: 1, start: 2, end: 15, quote: 'quiet evening', kind: 'mark' };
    equal((await fetch(srv.baseUrl + '/api/annotations', { method: 'POST', headers: { 'X-Alexandria-Token': raw.token, 'Content-Type': 'application/json' }, body: JSON.stringify(mark) })).ok, true, 'A mark from another window');
    await page.locator('mark[data-a]', { hasText: 'quiet evening' }).waitFor();
    equal(await note.count(), 1, 'And still once when the archive was read again');
    const took = (state) => page.evaluate(async ([url, token, body]) => (await fetch(url, { method: 'PUT', headers: { 'X-Alexandria-Token': token, 'Content-Type': 'application/json' }, body })).status, [`${srv.baseUrl}/api/two/${id}/claims/turn-2/c2`, raw.token, JSON.stringify({ state })]);
    await took('open');
    const talk = page.locator('.gloss[data-two]');
    await talk.waitFor();
    equal([await talk.locator('.who').innerText(), await note.count()], ['Claude Code · Codex disagrees', 0], 'Given back, the conversation stands there again, and never as one answer');
    await took('taken');
    await note.waitFor();
    await talk.waitFor({ state: 'detached' });
    await note.locator('.gf a').evaluate(x => x.click());
    await page.waitForFunction(want => location.hash.startsWith('#two/' + want), id);
    await settled();
    equal(await text('.du-point.on .du-side:not(.said) .du-say'), 'The keeper put the lamp out.', 'It opens at that claim');
  });

  await check('an objection you take says whom it is against, and what it was said of; it is not said to be disputed', async () => {
    const put = state => fetch(`${srv.baseUrl}/api/two/${id}/claims/turn-2/c2`, { method: 'PUT', headers: { 'X-Alexandria-Token': raw.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ state, said: true }) });
    const back = await page.evaluate(() => location.hash);
    equal((await put('taken')).status, 200, 'Taken');
    await open('#reader/t-harbour-1?at=t-harbour-1:2');
    const note = page.locator('.gloss[data-taken][data-agent=codex]');
    await note.waitFor();
    equal([await note.locator('.who').innerText(), (await note.locator('.gx-other').textContent()).trim()], ['Codex · against Claude Code', 'Claude Code The keeper put the lamp out.'], 'The note');
    await put('open');
    await open(back);
    await page.locator('.du-point.on').waitFor();
  });

  await check('a reply goes to both; the question before stays one press away', async () => {
    mood = {};
    await page.getByRole('button', { name: 'Reply to both' }).click();
    equal(await text('.du-reply'), '4 calls Send Cancel', 'What it means');
    await page.keyboard.type('k and x are letters here');
    await page.keyboard.press('Escape');
    equal([await page.locator('.du-reply').count(), calls], [0, 4], 'Escape sends nothing');
    await page.getByRole('button', { name: 'Reply to both' }).click();
    equal(await page.locator('.du-reply textarea').inputValue(), 'k and x are letters here', 'What you wrote is still there');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder input');
    await page.keyboard.press('Escape');
    equal(await page.evaluate(() => [document.activeElement.matches('.du-reply textarea'), document.activeElement.value]), [true, 'k and x are letters here'], 'Search opens from there too, and gives the line back');
    await page.locator('.du-about').click();
    await page.locator('[data-block="t-harbour-1:2"]').waitFor();
    await page.goBack();
    equal(await page.locator('.du-reply textarea').inputValue(), 'k and x are letters here', 'And when you come back from the book');
    await page.locator('.du-reply textarea').fill('And who saw it?');
    await page.keyboard.press('Enter');
    await page.locator('.du-q', { hasText: 'And who saw it?' }).waitFor();
    await settled();
    equal(calls, 8, 'Calls');
    await page.locator('.du-earlier', { hasText: 'Who put the lamp out?' }).click();
    await page.locator('.du-q', { hasText: 'Who put the lamp out?' }).waitFor();
    equal(await page.locator('.du-point.on .th-verdict').count(), 1, 'What you took there is still taken');
    ok(await page.locator('.du-earlier', { hasText: 'And who saw it?' }).isVisible(), 'And the later one');
  });

  await check('an older answer from the server that comes late does not stand over the newer', async () => {
    // The answer to going on comes back after everything that followed from it: the older never stands over the newer.
    await page.route('**/api/two/*/go-on', async r => {
      const res = await r.fetch();
      await page.waitForResponse(async x => x.request().method() === 'GET' && x.url().endsWith('/api/two/' + id) && !(await x.json()).conversation.running);
      await r.fulfill({ response: res });
    });
    const before = calls;
    await page.getByRole('button', { name: 'Reply to both' }).click();
    await page.keyboard.type('And the wind?');
    const late = page.waitForResponse('**/api/two/*/go-on');
    await page.keyboard.press('Enter');
    await late;
    await page.locator('.du-q', { hasText: 'And the wind?' }).waitFor();
    await settled();
    equal([calls - before, await page.locator('.du-who .ans-pulse').count()], [4, 0], 'Nobody is still answering');
    await page.unroute('**/api/two/*/go-on');
  });

  await check('a claim taken while your reply is on its way does not hide the reply', async () => {
    const answers = hold();
    mood = { claude: answers.until, codex: answers.until };
    let sent = null, late = false;
    await page.route('**/api/two/*/go-on', async r => { await sent; late = true; await r.continue(); });
    await page.route('**/api/two/' + id, async r => { if (late) await new Promise(done => setTimeout(done, 300)); await r.continue(); });
    await page.getByRole('button', { name: 'Reply to both' }).click();
    await page.keyboard.type('And the lamp?');
    // The claim is taken, and the page has asked again, before the reply arrives.
    sent = page.waitForResponse(x => x.request().method() === 'PUT').then(() => page.waitForResponse(x => x.request().method() === 'GET' && x.url().endsWith('/api/two/' + id)));
    await page.keyboard.press('Enter');
    await page.locator('.du-point.on').getByRole('button', { name: 'Take' }).first().evaluate(x => x.click());
    // When your words leave their field, it is they that stand above: never the question before, for a moment.
    const there = await page.waitForFunction(() => !document.querySelector('.du-reply') && [document.querySelector('.du-q').textContent, document.activeElement.className.split(' ')[0]]);
    equal(await there.jsonValue(), ['And the lamp?', 'du-q'], 'Above, and the keyboard');
    await page.unroute('**/api/two/' + id);
    await page.locator('.duo').getByRole('button', { name: 'Stop' }).waitFor();
    answers.letGo();
    await settled();
    await page.unroute('**/api/two/*/go-on');
    mood = {};
  });

  await check('when one gives no answer the other’s stands, and the empty side says why and when it is back, and asks again', async () => {
    mood = { fails: 'codex' };
    await ask();
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').press('Enter');
    await page.locator('.du-none.empty').waitFor();
    await settled();
    equal(await text('.du-who.r'), 'Codex Codex has reached the limit of your plan. It is back at 8pm. Ask again 3 calls', 'The empty side');
    equal([await page.locator('.du-who.l .du-none').count(), (await points()).length], [0, 3], 'The other stands alone');
    const side = await page.locator('.du-none').evaluate(x => x.getBoundingClientRect().left), book = await page.locator('.du-book').evaluate(x => x.getBoundingClientRect().right);
    ok(side > book, 'It stands on its own side');
    mood = {};
    const before = calls;
    await page.getByRole('button', { name: 'Ask again' }).click();
    await page.locator('.du-point[data-stance=disagree]').first().waitFor();
    await settled();
    equal([calls - before, await page.locator('.du-none').count()], [3, 0], 'Only what was missing');
  });

  await check('one that could not read the other’s answer says why; on a later day it is not said to be back tonight', async () => {
    mood = { failsReading: 'codex' };
    await ask();
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').press('Enter');
    await page.locator('.du-who.r .du-none').waitFor();
    await settled();
    equal(await text('.du-who.r .du-none > span:first-child'), 'Has not read the other answer. Codex has reached the limit of your plan. It is back at 8pm.', 'Why');
    mood = {};
    const file = path.join(dir, 'summons', (await page.evaluate(() => location.hash)).match(/#two\/([^?]+)/)[1] + '.json'), kept = JSON.parse(await fs.readFile(file, 'utf8'));
    kept.turns.find(t => t.by === 'codex').read.at = '2026-01-05T12:00:00.000Z';
    await atomicWriteJson(file, kept);
    await page.reload();
    await page.locator('.du-who.r .du-none').waitFor();
    equal(await text('.du-who.r .du-none > span:first-child'), 'Has not read the other answer. Codex had reached the limit of your plan.', 'Days later');
    const then = '2026-01-05T12:00:00.000Z', limit = when => `Codex has reached the limit of your plan. It is back ${when}. Try again then, or ask another agent.`;
    equal(await page.evaluate(async ([a, b, then]) => { const { whyNow } = await import('/ui/js/pieces.js'); return [whyNow(a, new Date().toISOString()), whyNow(a, then), whyNow(b, new Date(Date.now() - 2 * 864e5).toISOString()), whyNow('Codex is signed out.', then)]; }, [limit('at 8pm'), limit('on Dec 29 at 8pm'), then]),
      [limit('at 8pm'), 'Codex had reached the limit of your plan. Try again, or ask another agent.', limit('on Dec 29 at 8pm').replace('has', 'had'), 'Codex is signed out.'], 'In a conversation too, and a day that is named is kept');
  });

  await check('Stop ends both, and says so; what is refused stays where you wrote it', async () => {
    mood = { claude: hold().until, codex: hold().until };
    await ask();
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').press('Enter');
    await page.locator('.duo').getByRole('button', { name: 'Stop' }).press('Enter');
    await settled();
    equal(await page.evaluate(() => document.activeElement.textContent), 'Reply to both', 'The keyboard');
    equal(await page.locator('.du-none > span:first-child').allInnerTexts(), ['Stopped.', 'Stopped.'], 'Both');
    ok((await page.locator('.du-book .pick a').count()) > 0, 'The books lie closed');
    await page.route('**/api/two', r => r.fulfill({ status: 403, json: { error: 'This is marked never to be sent to agents.' } }));
    await ask();
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').press('Enter');
    await page.locator('.dl-notice', { hasText: 'never to be sent' }).waitFor();
    equal(await page.locator('.dl-line').inputValue(), 'Who put the lamp out?', 'Your words');
    await page.unroute('**/api/two');
  });

  await check('a question as long as they come leaves the answers their room, and is read whole at one press', async () => {
    mood = {};
    await ask();
    const long = 'What did the keeper do on that night, and why was nobody told of it? '.repeat(26).trim();
    await page.locator('.dl-line').fill(long);
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').press('Enter');
    await settled();
    for (const [width, height] of [[1280, 800], [1280, 560], [800, 700]]) {
      await page.setViewportSize({ width, height });
      const room = await page.evaluate(() => ['.du-rows', '.du-book', '.du-ask'].map(x => Math.round(document.querySelector(x).getBoundingClientRect().height)));
      ok(room[0] >= 150 && room[1] >= 150, `At ${width} by ${height}: ${room}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('.du-point.on').getByRole('button', { name: 'Take' }).first().click({ trial: true });
    const more = page.getByRole('button', { name: 'Whole question' });
    await more.press('Enter');
    equal(await page.evaluate(() => document.activeElement.textContent), 'Whole question', 'The keyboard');
    equal(await page.locator('.du-q').evaluate(x => { x.scrollTop = x.scrollHeight; return [x.textContent.length, x.scrollTop + x.clientHeight >= x.scrollHeight - 2]; }), [long.length, true], 'All of it can be reached');
    await page.getByRole('button', { name: 'Whole answers' }).click();
    equal(await page.locator('.du-whole').count(), 2, 'And the answers');
    ok(await page.locator('.du-q').evaluate(x => x.scrollTop > 0), 'The question stays where you read it');
    await page.getByRole('button', { name: 'Whole answers' }).click();
    await more.click();
    // Closed by keyboard in a window where it fits by now, its button is gone: the keyboard goes to the question.
    await more.press('Enter');
    await page.locator('.du-q').evaluate(x => { x.style.maxHeight = 'none'; });
    await page.addStyleTag({ content: '.du-q.long:not(.all) { max-height: none !important; -webkit-line-clamp: unset !important; }' }).then(tag => tag.evaluate(x => { x.id = 'fits'; }));
    await more.press('Enter');
    equal(await page.evaluate(() => [document.querySelector('.du-more').hidden, document.activeElement.className.split(' ')[0]]), [true, 'du-q'], 'The button, and the keyboard');
    await page.evaluate(() => document.getElementById('fits').remove());
    await page.setViewportSize({ width: 800, height: 1100 });
    await page.setViewportSize({ width: 800, height: 600 });
    await waitForCondition(() => page.evaluate(() => { const x = document.querySelector('.duo-spread'), r = document.querySelector('.du-rows'); return x.scrollHeight <= r.offsetTop + r.offsetHeight + 4; }), 'there is nothing under it to scroll to');
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await check('a reply sent as you leave does not take the address back; the keyboard stays, and Search finds your words', async () => {
    mood = {};
    await page.getByRole('button', { name: 'Reply to both' }).click();
    await page.keyboard.type('Was the purse the reason?');
    await page.keyboard.press('Enter');
    await page.locator('.du-q', { hasText: 'the purse' }).waitFor();
    await settled();
    equal(await page.evaluate(() => document.activeElement.className.includes('du-q')), true, 'The keyboard is at the question');
    const slow = hold();
    await page.route('**/api/two/*/go-on', async r => { await slow.until; await r.continue(); });
    await page.getByRole('button', { name: 'Reply to both' }).click();
    await page.keyboard.type('And the oil?');
    const answered = page.waitForResponse('**/api/two/*/go-on');
    await page.keyboard.press('Enter');
    await page.evaluate(() => { location.hash = '#notes'; });
    await page.waitForFunction(() => !document.querySelector('.duo'));
    slow.letGo();
    await answered;
    await page.waitForTimeout(150);
    equal(await page.evaluate(() => location.hash.startsWith('#two')), false, 'The address');
    await page.unroute('**/api/two/*/go-on');
    await open('#two/s-99');
    await page.keyboard.press('/');
    await page.keyboard.type('Was the purse the reason');
    await page.getByRole('option', { name: /You: Was the purse the reason/ }).first().waitFor().catch(async () => { throw new Error('Found: ' + (await page.getByRole('option').allInnerTexts()).join(' | ')); });
    await page.keyboard.press('Escape');
  });

  await check('while they read, the keyboard on Take stays with its claim', async () => {
    const reading = hold();
    mood = { reads: reading.until };
    await ask();
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').press('Enter');
    await page.locator('.du-who.r .ans-pulse[aria-label="Reading the other answer"]').waitFor();
    const on = () => page.evaluate(() => [document.activeElement.textContent, document.activeElement.closest('.du-point')?.querySelector('.du-say').textContent]);
    await page.locator('.du-point.on').getByRole('button', { name: 'Take' }).focus();
    const before = await on();
    reading.letGo();
    await settled();
    equal(await on(), before, 'The keyboard');
  });

  await check('while you choose nothing it stays with the first point, also when both have read', async () => {
    const reading = hold();
    mood = { reads: reading.until };
    await ask();
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').press('Enter');
    await page.locator('.du-who.r .ans-pulse[aria-label="Reading the other answer"]').waitFor();
    await key(' ');
    reading.letGo();
    await settled();
    equal(await page.locator('.du-point').evaluateAll(all => all.findIndex(x => x.classList.contains('on'))), 0, 'Which point is chosen');
  });

  await check('it is found again by Search', async () => {
    mood = {};
    await open('#two/s-99');
    equal(await text('.duo'), 'That conversation is not here', 'One that is gone');
    await page.keyboard.press('/');
    await page.keyboard.type('The wind put the lamp');
    equal((await page.getByRole('option', { name: /Codex: The wind put the lamp out/ }).count()) > 0, true, 'What only one of them said is found, under its name');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Who put the lamp');
    await page.getByRole('option', { name: /Who put the lamp out/ }).first().click();
    await page.waitForFunction(() => location.hash.startsWith('#two/s-') && !location.hash.includes('s-99'));
  });

  await check('asked in the Studio, the two have your draft: it lies between them as yours, and nothing is kept in it', async () => {
    const at = path.join(dir, 'manuscripts', 'ms-room'), words = 'She turned the lamp down before the boat came in, and nobody on the stairs said a word.';
    await fs.mkdir(at, { recursive: true });
    await fs.writeFile(path.join(at, '01-dusk.md'), ['Mara counted the oil again.', 'The stairs were wet, as they had been all winter, and she took them two at a time.', words, 'Down in the harbour a rope ran out.', 'By morning the whole town had heard of it.'].join('\n\n') + '\n');
    await atomicWriteJson(path.join(at, 'manuscript.json'), { id: 'ms-room', title: 'The Lamp Room', chapters: [{ n: 1, title: 'Dusk', file: '01-dusk.md' }] });
    await open('#studio/ms-room/01');
    await page.waitForFunction(() => window.AX?.state.page?.view);
    await page.evaluate(words => { const { view } = window.AX.state.page, from = view.state.doc.toString().indexOf(words); view.focus(); view.dispatch({ selection: { anchor: from, head: from + words.length } }); }, words);
    await page.keyboard.press('Alt+a');
    await page.locator('.dlg .dl-line:focus').waitFor();
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').fill('Does it go out too soon?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#two/s-'));
    await settled();
    equal([await text('.du-about'), await page.locator('.du-about').evaluate(a => [a.classList.contains('mk-you'), a.classList.contains('mk-book'), a.getAttribute('href')])], [`“${words}”`, [true, false, '#studio/ms-room/01']], 'The words it is about are yours');
    await page.locator('.du-book .leaf.own .lf-words').waitFor();
    equal([await text('.du-book .lf-words'), await text('.du-book .lf-book'), await page.locator('.du-book .lf-p').count(), await page.getByRole('link', { name: 'Open in the Studio' }).getAttribute('href')], ['She turned the lamp down before the boat came in,', 'The Lamp Room', 5, '#studio/ms-room/01?at=' + encodeURIComponent('She turned the lamp down before the boat came in')], 'The draft lies between them, open where the words are, and leads back to them');
    equal(await page.locator('.du-about').evaluate(a => getComputedStyle(a).fontFamily === getComputedStyle(document.querySelector('.du-q')).fontFamily), true, 'Your words are in your typeface');
    equal(await page.locator('.du-point.on .ec-acts').count(), 0, 'Take where nothing can be kept');
    await page.keyboard.press('k');
    await page.locator('.du-say', { hasText: 'claude: the book has a keeper for it.' }).click();
    equal(await page.locator('.du-point.on .ec-acts button').allInnerTexts(), ['Take', 'Leave'], 'What rests on a book can be kept');
    await page.locator('.du-say', { hasText: 'claude finds no reason given.' }).click();
    await page.locator('.du-book .leaf.own.rest').waitFor();
    const size = sel => page.locator(sel).first().evaluate(x => getComputedStyle(x).fontSize);
    equal([await text('.du-book .lf-words'), await page.locator('.du-book .lf-p').count(), await size('.du-book .lf-words') === await size('.du-book .lf-p'), await page.locator('.duo .threads g').count()], [words, 5, true, 0], 'Where neither points at anything the draft stays open at your words, nothing is lifted out and no thread runs');
    equal(await page.locator('.toast').count(), 0, 'Something was refused');
    const here = await page.evaluate(() => location.hash);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await open(here, 'glossa');
    await settled();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(100);
    equal([await text('.du-q'), await page.locator('.du-more').isVisible()], ['Does it go out too soon?', false], 'A question of one line is there whole');
    await page.setViewportSize({ width: 1280, height: 800 });
    equal(await fs.readFile(path.join(at, '01-dusk.md'), 'utf8').then(x => x.includes(words)), true, 'Your words stay as they are');
  });

  await check('words of a draft with marks, a footnote and a note in them are found in it, and no note to yourself is shown', async () => {
    const leaves = await page.evaluate(async () => {
      const { A } = await import('/ui/js/archive.js'), { leaf } = await import('/ui/js/mind/join.js'), chapter = A.get('ms-room/01'), was = chapter.text;
      chapter.text = ['Before.', '<!-- Is this', '', 'too much? -->', 'Clara **lowered** the wick[^1] <!-- too abrupt? --> while the ferry hung off the jetty.', 'After it.', '<!-- never ended', 'To the end.'];
      try {
        const of = (n) => { const el = leaf(n, 'l'); return [el.querySelector('.lf-words').textContent.replace(/\s+/g, ' '), el.querySelectorAll('.lf-p').length, /too|ended|<!|-->/.test(el.textContent), decodeURIComponent(el.querySelector('.lf-head').getAttribute('href'))]; };
        return [of({ ref: 'ms-room/01', quote: 'Clara lowered the wick while the ferry hung off the jetty.' }), of({ ref: 'ms-room/01:5', quote: 'the wick while the ferry' })];
      } finally { chapter.text = was; }
    });
    equal(leaves.map(([words, ...rest]) => [words.replace(/\[?\^?1\]?(?= )/, ''), ...rest]), [['Clara lowered the wick while the ferry hung off the jetty.', 3, false, '#studio/ms-room/01?at=Clara **lowered** the wick[^1] <!-- too abrupt? --> while the ferry hung off the jetty'], ['the wick while the ferry', 3, false, '#studio/ms-room/01?at=the wick[^1] <!-- too abrupt? --> while the ferry']], 'The leaf, and the way to the words as they are written');
  });

  await check('two who agree in everything: it stands once between their names, and is still heard at every point', async () => {
    const seen = () => page.locator('.du-all, .du-stance').evaluateAll(all => all.filter(x => x.getBoundingClientRect().width > 1).map(x => x.innerText.trim().split(/\s+/).slice(-2).join(' ')));
    ok(!(await seen()).includes('Both agree'), 'Said of two who do not');
    mood = { agree: true };
    await page.getByRole('button', { name: 'Reply to both' }).click();
    await page.keyboard.type('And now?');
    await page.keyboard.press('Enter');
    await page.locator('.du-q', { hasText: 'And now?' }).waitFor();
    await settled();
    equal([await page.locator('.du-point').count(), await seen()], [6, ['Both agree']], 'What is seen');
    equal((await page.locator('.du-stance').allTextContents()).map(x => x.trim()), ['Codex Agrees', 'Codex Agrees', 'Codex Agrees', 'Claude Code Agrees', 'Claude Code Agrees', 'Claude Code Agrees'], 'What is heard');
    const [one, other] = await page.locator('.du-point').first().locator('.du-say').evaluateAll(all => all.map(x => Math.round(x.getBoundingClientRect().top)));
    equal(one, other, 'The two stand level');
    await page.setViewportSize({ width: 800, height: 700 });
    equal((await seen()).includes('Both agree'), false, 'In a narrow window it stands at the points');
    ok((await seen()).length >= 3, 'In a narrow window it stands at the points');
    await page.setViewportSize({ width: 1280, height: 800 });
    mood = {};
  });

  await check('about a private note: it says which, one press lets agents read it, and they are asked with the words you wrote', async () => {
    const send = async (method, url, body) => { const r = await fetch(srv.baseUrl + url, { method, headers: { 'X-Alexandria-Token': srv.token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); ok(r.ok, `${url} ${r.status}`); return r.json(); };
    for (const [name, words] of [['The keeper', 'The keeper put the lamp out.'], ['Letters', 'To nobody.']]) await send('POST', '/api/notes/file', { path: `Harbour/${name}.md`, content: words + '\n' });
    await send('PUT', '/api/notes/privacy', { folders: [{ folder: 'Harbour', allowAgents: false }] });
    const before = calls;
    await open('#human-memory/n/Harbour/The%20keeper.md');
    await page.locator('#ask').click();
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').fill('Who put the lamp out?');
    await page.keyboard.press('Enter');
    await page.locator('.dl-notice', { hasText: 'is private' }).waitFor();
    equal([await text('.dl-notice'), await page.locator('.dlg .dl-again button:visible').allInnerTexts(), calls - before], ['The keeper is private.', ['Agents may read it'], 0], 'What it says');
    await page.locator('.dl-line').press('End');
    await page.keyboard.type('!');
    equal(await page.locator('.dl-notice:visible, .dl-again:visible').count(), 0, 'While you write on');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Agents may read it' }).waitFor(); // refused in earnest first: the next refusal is made up
    await page.route('**/api/two', r => r.fulfill({ status: 403, json: { error: 'Your question holds words marked never to be sent to agents.' } }), { times: 1 });
    await page.getByRole('button', { name: 'Agents may read it' }).click();
    await page.locator('.dl-notice', { hasText: 'holds words' }).waitFor();
    equal([await page.evaluate(() => document.activeElement.className), await page.locator('.dl-again:visible').count()], ['dl-line mk-you', 0], 'Refused once more, the keyboard');
    await page.keyboard.press('Enter');
    await page.locator('.du-q', { hasText: 'Who put the lamp out?' }).waitFor();
    await settled();
    equal((await send('GET', '/api/privacy/exclusions')).allow.map(x => x.ref), ['note:Harbour/The keeper.md'], 'What was opened');
  });

  await check('nothing broke on the way', async () => equal(errors, [], 'Errors'));
} finally {
  await browser.close();
  resetConversationRunner();
  setTwoFreeMemory(null);
  await raw.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
finish();
