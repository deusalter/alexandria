#!/usr/bin/env node
// Three agents on one question as you meet them: all of them at one press, each to be let go of, and a page where whoever
// agrees with a claim stands beside it and whoever does not across from it. The server, its files and the page are the real
// ones; a stand-in answers for all three.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setTwoFreeMemory } from '../server/agents/two.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { ABOUT, AGREED, ASKED, prepare, runner } from './looks/together.mjs';
import { authenticateContext, createRunner, launchBrowser, waitForCondition } from './ui-harness.mjs';

const { check, finish } = createRunner(), errors = [];
const equal = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ui-three-'));
setTwoFreeMemory(() => 64 * 1024 ** 3);
await prepare(dir); // a draft, and two questions about it that all three have answered
const t = 't-harbour-1', LAMP = 'The lamp was put out by the keeper’s own hand, and nobody was told.';
await atomicWriteJson(path.join(dir, 'books/w-harbour/text/001.json'), { id: t, workId: 'w-harbour', n: 1, title: 'The Night', form: 'prose', footnotes: [], blocks: [{ id: t + ':1', n: 1, kind: 'p', text: LAMP }] });
await atomicWriteJson(path.join(dir, 'books/w-harbour/meta.json'), { id: 'w-harbour', title: 'The Harbour', author: 'A. Keeper', textIds: [t], anchorTexts: [t] });

let fails = null, calls = 0;
const lamp = [{ ref: t + ':1', quote: 'put out by the keeper’s own hand' }];
setConversationRunner(async (one) => {
  calls += 1;
  if (one.agent === fails) throw new Error('Codex is out of quota. Wait a moment, or ask another agent.');
  if (one.prompt.includes('ms-room/02:')) return runner(one);
  if (one.prompt.includes('"say":"agree"')) return JSON.stringify({ claims: [...one.prompt.matchAll(/\[(c\d+)\] /g)].map(([, id]) => ({ id, say: one.agent === 'codex' ? 'agree' : 'disagree', why: `${one.agent} on ${id}.`, evidence: lamp })) });
  return JSON.stringify({ claims: [{ text: `${one.agent}: the keeper did it.`, evidence: lamp }] });
});

const raw = await startServer({ archiveDir: dir, port: 0 }), base = `http://${raw.host}:${raw.port}`, headers = { 'X-Alexandria-Token': raw.token };
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(page.context(), { baseUrl: base, token: raw.token });
  page.setDefaultTimeout(5_000);
  page.setDefaultNavigationTimeout(20_000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: true, version: '1' })) }));
  const open = async hash => { await page.goto('about:blank'); await page.goto(`${base}/ui/index.html?theme=mordant&light=day&nohint${hash}`); await page.waitForSelector('#main .page'); };
  const { conversations } = await (await fetch(base + '/api/conversations', { headers })).json(), of = prompt => '#two/' + conversations.find(c => c.prompt === prompt).id;
  const settled = () => page.locator('.duo .fd-foot', { hasText: 'Reply to all three' }).waitFor();
  /** Who stands on which side of each point, with the word each has for it. */
  const sides = () => page.locator('.du-point').evaluateAll(all => all.map(p => ['l', 'r'].map(s => [...p.querySelectorAll(`.du-side.${s} .du-stance`)].map(x => x.textContent.trim()))));
  const who = () => page.locator('.dl-who').innerText().then(x => x.replace(/\s+/g, ' ').trim());
  const pressed = () => page.locator('.dl-who [aria-pressed=true]').allInnerTexts();
  const ask = async words => {
    await open(`#reader/${t}?at=${t}:1`);
    await page.locator(`[data-block="${t}:1"]`).waitFor();
    await page.evaluate(at => getSelection().selectAllChildren(document.querySelector(`[data-block="${at}"]`)), t + ':1');
    await page.keyboard.press('a');
    if (!(await page.locator('.dl-line').count())) await page.getByRole('button', { name: 'Ask', exact: true }).first().click();
    await page.locator('.dl-line').fill(words);
    await page.locator('.dl-two').click();
  };

  await check('where one sides with a claim and another does not comes first: two on the left, one across from them', async () => {
    await open(of(ASKED));
    await settled();
    equal(await sides(), [
      [['Claude Code', 'Codex Agrees'], ['Antigravity Disagrees']],
      [['Codex'], ['Claude Code Disagrees', 'Antigravity Disagrees']],
      [['Antigravity', 'Codex Agrees'], ['Claude Code Cannot say']],
      [['Claude Code'], ['Codex Agrees', 'Antigravity Agrees']],
      [['Codex'], ['Claude Code Agrees', 'Antigravity Agrees']],
    ], 'The sides');
    equal([await page.locator('.du-whos').isVisible(), await page.locator('.du-about').innerText(), await page.locator('.du-point.on .mk-agent').count()], [false, `“${ABOUT}”`, 3], 'No names over the page, the words it is about, and the three words of the chosen point');
    // The words each of them rests on, one after the other, and a thread from the side it stands on.
    const seen = [];
    for (let i = 0; i < 3; i += 1) { seen.push([await page.locator('.leaf .lf-words').innerText(), await page.locator('.threads g').evaluateAll(all => all.map(g => [g.dataset.agent, g.getAttribute('class')]))]); await page.keyboard.press('ArrowRight'); }
    equal(seen, [['I wanted to see what it was that we were keeping them from.”', [['claude', 'l']]], ['“We shall say that you slept,”', [['codex', 'l']]], ['She had lived above it for sixteen years', [['antigravity', 'r']]]], 'Its passages');
  });

  await check('where all agree it is said once, and each has its name at its words', async () => {
    await open(of(AGREED));
    await settled();
    equal([await page.locator('.du-all').innerText(), await page.locator('.du-stance .mk-name').first().isVisible(), (await sides())[0]], ['All three agree', true, [['Claude Code'], ['Codex Agrees', 'Antigravity Agrees']]], 'What is seen');
    equal(await page.locator('.du-stance[data-is] > span:last-child').first().evaluate(x => x.getBoundingClientRect().width < 2), true, 'Beside every word of theirs it is for the ear');
    await page.getByRole('button', { name: 'Whole answers' }).click();
    equal(await page.locator('.du-whole').evaluateAll(all => all.map(x => [x.querySelector('.du-who').textContent, x.querySelectorAll('p').length])), [['Claude Code', 1], ['Codex', 1], ['Antigravity', 1]], 'Whole answers');
    equal(await page.locator('.du-whole').evaluateAll(all => new Set(all.map(x => Math.round(x.getBoundingClientRect().top))).size), 1, 'They stand side by side');
  });

  await check('a question has room for all its lines, also when its letters come late', async () => {
    // Letters four times as wide, which are there only after the question is. The page would make them as small as any other.
    let come; const late = new Promise(done => { come = done; });
    await page.route('**/*.woff2?late', async r => { await late; await r.continue(); });
    await open(`#reader/${t}?at=${t}:1`);
    await page.addStyleTag({ content: "@font-face { font-family: Late; src: url('/ui/fonts/alegreya/Alegreya-Italic-VF.woff2?late') format('woff2'); size-adjust: 400%; font-display: swap; } .dl-line { font-family: Late, sans-serif !important; font-size-adjust: none !important; }" });
    await page.locator(`[data-block="${t}:1"]`).waitFor();
    await page.evaluate(at => getSelection().selectAllChildren(document.querySelector(`[data-block="${at}"]`)), t + ':1');
    await page.keyboard.press('a');
    await page.locator('.dl-line').fill('Who put the lamp out, and why?');
    const line = () => page.locator('.dl-line').evaluate(x => [Math.floor(x.scrollHeight / parseFloat(getComputedStyle(x).lineHeight)), x.scrollHeight - x.clientHeight <= 1]);
    const [few, held] = await line(); // one line or two, as wide as the letters are that this computer has instead
    equal(held, true, 'Before they are there');
    come();
    await page.waitForFunction(() => document.fonts.status === 'loaded' && [...document.fonts].some(x => x.family === 'Late' && x.status === 'loaded'));
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => setTimeout(done, 50))));
    const [lines, whole] = await line();
    equal([lines > few, whole], [true, true], `In its own letters (${lines} lines, ${JSON.stringify(await page.locator('.dl-line').evaluate(x => [x.clientWidth, x.clientHeight, x.scrollHeight, getComputedStyle(x).fontSize, getComputedStyle(x).fontFamily]))})`);
  });
  await check('At the same time takes all three and says what it costs; each can be let go of, down to one', async () => {
    calls = 0;
    await ask('Who put the lamp out?');
    equal(await who(), 'Claude Code Codex Antigravity At the same time 6 calls', 'What it means');
    equal(await pressed(), ['Claude Code', 'Codex', 'Antigravity', 'At the same time'], 'Who answers');
    await page.locator('.dl-who button', { hasText: 'Codex' }).click();
    equal([await pressed(), /4 calls/.test(await who())], [['Claude Code', 'Antigravity', 'At the same time'], true], 'Without one');
    await page.locator('.dl-who button', { hasText: 'Claude Code' }).click();
    equal([await pressed(), /calls/.test(await who())], [['Antigravity'], false], 'The last one is asked alone');
    await page.locator('.dl-two').click();
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#two/s-'));
    await settled();
    equal(calls, 6, 'Calls');
    equal(await sides(), [
      [['Claude Code', 'Codex Agrees'], ['Antigravity Disagrees']],
      [['Antigravity', 'Codex Agrees'], ['Claude Code Disagrees']],
      [['Codex'], ['Claude Code Disagrees', 'Antigravity Disagrees']],
    ], 'The sides');
  });

  await check('a word is taken in the name of who said it, and the margin leads back to the page', async () => {
    const here = await page.evaluate(() => location.hash);
    await open(`#reader/${t}`);
    equal([await page.locator('.gloss[data-two] .who').innerText(), await page.locator('.gloss[data-two] .gloss-toggle').innerText()], ['Claude Code · Antigravity disagrees', 'Read all three'], 'In the margin');
    await open(here);
    await settled();
    const his = page.locator('.du-point.on [data-of=antigravity]');
    await his.getByRole('button', { name: 'Take' }).click();
    await his.locator('.th-verdict', { hasText: 'Taken' }).waitFor();
    equal(await page.locator('.th-verdict').count(), 1, 'Only that one');
    const kept = (await fs.readFile(path.join(dir, 'proposals/notes.jsonl'), 'utf8')).trim().split('\n').map(x => JSON.parse(x));
    equal(kept.map(x => x.agent), ['antigravity'], 'Whose note it is');
    await open(`#reader/${t}`);
    await page.locator('.gloss[data-taken]', { hasText: 'antigravity on c1.' }).getByText('asked of three agents').evaluate(x => x.click());
    await page.waitForFunction(want => location.hash.startsWith(want), here);
    await settled();
  });

  await check('one that does not come through is named with its reason, and the two others have read each other', async () => {
    fails = 'codex';
    await ask('And who saw it?');
    await page.locator('.dl-line').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#two/s-'));
    await settled();
    equal((await page.locator('.du-whos').innerText()).replace(/\s+/g, ' ').trim(), 'Claude Code Codex Codex has reached the limit of your plan. Ask again 4 calls Antigravity', 'Who is missing');
    equal(await sides(), [[['Claude Code'], ['Antigravity Disagrees']], [['Antigravity'], ['Claude Code Disagrees']]], 'What there is');
    fails = null;
    await page.locator('.du-whos').getByRole('button', { name: 'Ask again' }).last().click();
    await waitForCondition(async () => (await page.locator('.du-point').count()) === 3 && !(await page.locator('.du-whos').isVisible()), 'The third did not come');
    await page.getByRole('button', { name: 'Reply to all three' }).click();
    equal([await page.locator('.dl-line').getAttribute('placeholder'), await page.locator('.du-reply .du-calls').innerText()], ['Reply to all three', '6 calls'], 'What a reply means');
  });

  await check('in a narrow window the page lies above them, and nothing runs over the edge', async () => {
    await page.setViewportSize({ width: 800, height: 900 });
    await open(of(ASKED));
    await settled();
    const box = sel => page.locator(sel).first().evaluate(x => { const r = x.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.top), Math.round(r.bottom)]; });
    const leaf = await box('.leaf'), left = await box('.du-point.on .du-side.l'), right = await box('.du-point.on .du-side.r');
    equal([leaf[3] <= left[2], left[1] <= right[0], right[1] <= 800], [true, true, true], `The page ${leaf}, the sides ${left} and ${right}`);
    await page.setViewportSize({ width: 1280, height: 800 });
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
