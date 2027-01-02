// Having your pages read, as you meet it: asking in a sentence, the letter beside your pages, a remark opened, answered, called
// meant or put aside, what the book is after, a stranger's way through, and that no word of yours is touched. The server and its
// files are the real ones; a stand-in answers for the agent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetConversationRunner, setConversationRunner } from '../server/agents.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { authenticateContext, createRunner, launchBrowser, waitInPage } from './ui-harness.mjs';

const { check, finish } = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-ui-letters-')), errors = [];
await ensureArchiveLayout(dir);

const POUR = `My father held that a bell is not made but let out, and when I asked him what was in the clay he said *waiting*. We all took it for patience, and it was not patience, it was the name of the thing between the core and the cope.

We dug the pit on the Tuesday. I say we. Lorn dug, and I stood above with the rod and told him deeper, and he looked up and asked me was it a bell I was burying or him.

The moon that night hung over the foundry yard like a forgotten coin in the purse of eternity. Nobody had swept the yard.

I knocked out the plug. People want it to roar. It makes a small sound, going in, like someone at the far end of a house putting away plates, and then one vent after another stops whispering and stands up.

I counted seven. There are eight. I counted them again with my lips moving, as my father used to.

Put your face down here, Lorn said. It is only slow.`;
const CART = 'The cart came on Tuesday and nobody had swept the yard.\n\nLorn sat on the wheel and ate an onion, and would not say whose it was.';
const made = new Map();
function draft(id, { texts = [POUR, CART], title = 'The Founders' } = {}) {
  const at = path.join(dir, 'manuscripts', id), two = (n) => String(n).padStart(2, '0'), file = (n) => path.join(at, `${two(n)}.md`);
  fs.mkdirSync(at, { recursive: true });
  texts.forEach((t, i) => fs.writeFileSync(file(i + 1), t));
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title, kind: 'novel', chapters: texts.map((_, i) => ({ id: `${id}/${two(i + 1)}`, n: i + 1, title: ['The pour', 'The cart'][i] || `The bell ${i + 1}`, file: `${two(i + 1)}.md` })) }));
  made.set(id, () => [1, 2].map((n) => fs.readFileSync(file(n), 'utf8')));
  return id;
}

// ---------- the stand-in ----------

const MOON = 'like a forgotten coin in the purse of eternity', LETTER = `You let the trade do the grieving, and it can. The one thing I do not believe is “${MOON}”, which nobody in that yard would say.\n\nLeave “It is only slow” alone. Where is “a line that stands nowhere here”?\n\nWhen you wrote the moon, did you hear the teller, or somebody grander?`;
const says = {
  cold: () => ({ going_on: 'Somebody is pouring a bell.', who: 'The founder’s child, I think.', moments: [{ p: 2, quote: 'I say we', state: 'struck', says: 'The correction made me trust the voice.' }, { p: 3, quote: 'the purse of eternity', state: 'lost', says: 'I no longer knew who was speaking. I read on for the yard.' }, { p: 5, quote: 'There are eight', state: 'held', says: 'I counted too.' }], expect: 'The last vent.', stays: 'The plates at the far end of the house.', about: 'Waiting.' }),
  reading: () => ({ seen: [{ quote: 'I say we', what: 'The teller takes a word back.' }], bet: 'They give up suspense for the grammar of a trade.', laws: [{ law: 'A word that is not exact is taken back.', quote: 'I say we' }], standing: 'Won, but for one sentence.',
    remarks: [{ p: 3, quote: MOON, kind: 'fails', says: 'A second voice speaks here. Nothing in the yard could have taught it these words.', against: 'It may be put on, as one puts on a sermon.', rests_on: 'page' }, { p: 5, quote: 'I counted seven. There are eight.', kind: 'works', says: 'The tense moves between the two, so that the missing one is missing now. That is easy to lose.', rests_on: 'page' }, { p: 4, quote: 'stops whispering and stands up', kind: 'more', says: 'The page leaves as the metal arrives. Stay until the last one.', rests_on: 'page' }],
    chief: 'The moon is not the teller’s.', possibility: { says: 'Stay with the eighth vent.', cost: 'Haste.' }, kin: null, question: 'Who speaks of the moon?' }),
  doubting: () => ({ remarks: [1, 2, 3].map((id) => ({ id, verdict: 'stands', why: 'It rests on the words.' })) }),
  writing: () => LETTER,
  checking: () => ({ places: [] }),
  talking: () => ({ brought: 'intention', new: 'The moon is a sermon', words: '', stand: 'partly', says: 'Then it has a work to do, and I read it too early as yours. What I miss is the catching out: “I say we” is taken back at once, and a whole sermon passes.', meant: 'The moon speaks as the sermon spoke that morning.', remark: 'open' }),
};
const stepOf = (p) => (/^You are reading something for the first time/.test(p) ? 'cold' : /^You are .*reading unpublished pages/.test(p) ? 'reading' : /^Somebody has read these pages/.test(p) ? 'doubting' : /^You are .*You have read somebody/.test(p) ? 'writing' : /^Here are some pages, and a letter/.test(p) ? 'checking' : 'talking');
let hold = null, fails = '';
setConversationRunner(async ({ prompt, signal }) => {
  const step = stepOf(prompt);
  if (hold?.step === step) await Promise.race([hold.until, new Promise((r) => signal.addEventListener('abort', r))]);
  if (fails === step) throw new Error('The stand-in has lost its place.');
  const got = says[step](); return typeof got === 'string' ? got : JSON.stringify(got);
});
const held = (step) => { let go; const until = new Promise((r) => { go = r; }); hold = { step, until }; return () => { hold = null; go(); }; };

const raw = await startServer({ archiveDir: dir, port: 0 }), srv = { baseUrl: `http://${raw.host}:${raw.port}`, token: raw.token };
const api = async (method, url, body) => (await fetch(srv.baseUrl + url, { method, headers: { 'X-Alexandria-Token': srv.token, Origin: srv.baseUrl, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })).json();
const browser = await launchBrowser();
async function open(hash, { width = 1920, height = 1080, agents = ['claude', 'codex'], until = '.lt-side > *, .sf-letter.lt-card' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
  const p = await ctx.newPage(); p.setDefaultTimeout(process.env.CI ? 30000 : 12000); p.on('pageerror', (e) => errors.push(e.message));
  await p.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: agents.includes(id), available: agents.includes(id), signedIn: true })) }));
  await p.goto(`${srv.baseUrl}/?theme=mordant&nohint#studio/${hash}`); await p.waitForSelector(until);
  return p;
}
async function ask(id, n, cold = false) {
  const { letter } = await api('POST', `/api/manuscripts/${id}/letters`, { agent: 'claude', about: { chapters: [n] }, cold });
  for (let i = 0; i < 400; i++) { const now = await api('GET', `/api/manuscripts/${id}/letters/${letter.id}`); if (now.letter.state !== 'running') break; await new Promise((r) => setTimeout(r, 20)); }
  return letter;
}
/** A letter that has been written, and its page. */
async function written(id, { cold = false, writing = false, ...o } = {}) {
  draft(id); const letter = await ask(id, 1, cold);
  return { id, letter: letter.id, p: await open(writing ? `${id}/01` : `${id}/letters/${letter.id}`, { ...o, ...(writing && { until: writing }) }), now: async () => (await api('GET', `/api/manuscripts/${id}/letters/${letter.id}`)).letter, meant: async () => (await api('GET', `/api/manuscripts/${id}/poetics`)).entries };
}
const text = (p, s) => p.locator(s).first().innerText(), unchanged = (id) => equal(made.get(id)(), [POUR, CART], 'the pages are as they were');
/** What stands beside the page: no two over one another, and nothing wider than the window. */
const apart = (p) => p.evaluate(() => { const r = [...document.querySelectorAll('.lt-r:not([hidden])')].map((e) => e.getBoundingClientRect()).sort((a, b) => a.top - b.top); return r.every((x, i) => !i || x.top >= r[i - 1].bottom - 1) && document.documentElement.scrollWidth <= innerWidth; });

try {
  await check('you ask in a sentence, see what is going on, and have the letter without touching anything', async () => {
    const id = draft('ms-asking'), p = await open(`${id}/letters`);
    await waitInPage(p, () => !document.querySelector('.lt-begin')?.disabled, null, 'it can be asked for');
    equal(await text(p, '.lt-sentence'), 'Claude reads “The cart”, as an editor.', 'the chapter you are at');
    await p.click('.lt-pick >> nth=0'); await p.click('.menu-list >> text=Codex'); await p.click('.lt-pick >> nth=1'); await p.click('.menu-list >> text=Everything up to'); equal(await text(p, '.lt-sentence'), 'Codex reads the whole draft, as an editor.');
    await p.click('.lt-pick >> nth=1'); await p.click('.menu-list >> text=/^The pour$/'); await p.click('.lt-pick >> nth=0'); await p.click('.menu-list >> text=Claude');
    await p.fill('.lt-question', 'Is the moon mine?'); const go = held('doubting');
    await waitInPage(p, () => !document.querySelector('.lt-begin')?.disabled, null, 'it can be asked for again'); await p.click('.lt-begin');
    await waitInPage(p, () => /trying to prove itself wrong/.test(document.querySelector('.lt-doing')?.textContent || ''), null, 'what is going on is said', 20000);
    equal(await p.locator('.lt-knot').count(), 3, 'the stranger’s way can be followed already');
    ok(/#studio\/ms-asking\/letters\/l-/.test(p.url()), 'the letter has an address: ' + p.url());
    go(); await p.waitForSelector('.lt-letter', { timeout: 30000 });
    equal([await text(p, '.lt-who'), await text(p, '.lt-you')], ['Claude read “The pour” · today', 'Is the moon mine?']);
    equal(await p.locator('.lt-letter p').count(), 3); unchanged(id); await p.context().close();
  });

  await check('the remarks stand beside their words, a quotation leads to the page, and a remark is opened, put aside and taken up by keys', async () => {
    const { id, p, now } = await written('ms-margin');
    equal(await p.locator('.lt-r:not([hidden])').evaluateAll((l) => l.map((e) => [e.dataset.kind, e.querySelector('.lt-r-says').innerText.trim()])), [['fails', 'A second voice speaks here.'], ['more', 'The page leaves as the metal arrives.'], ['works', 'The tense moves between the two, so that the missing one is missing now.']]);
    equal(await p.locator('.lt-w[data-kind="fails"]').allInnerTexts(), [MOON]); ok(await apart(p), 'the remarks stand apart');
    equal([await p.locator('.lt-letter .lt-q').count(), await p.locator('.lt-letter .lt-q[role=button]').count()], [3, 2], 'what is not on the page leads nowhere');
    await p.click('.lt-letter .lt-q >> nth=1'); equal(await p.locator('.lt-here').allInnerTexts(), ['It is only slow']);
    await p.click('.lt-w[data-kind="fails"]'); await p.waitForSelector('.lt-r.is-open .lt-r-against'); ok(await apart(p), 'they make room for the open one');
    await p.keyboard.press('ArrowDown'); equal(await p.locator('.lt-r.is-open').evaluateAll((l) => l.map((e) => e.dataset.kind)), ['more']);
    await p.keyboard.press('Escape'); equal(await p.locator('.lt-r.is-open').count(), 0);
    ok(await p.evaluate(() => document.activeElement.closest('.lt-r')?.dataset.kind === 'more'), 'the place is kept'); await p.keyboard.press('Enter');
    await p.click('.lt-r.is-open >> text=Set aside'); await p.waitForSelector('.lt-r[data-kind="more"][data-state="left"]');
    await p.click('.lt-r.is-open >> text=Open again'); await p.waitForSelector('.lt-r[data-kind="more"][data-state="open"]');
    equal((await now()).reading.remarks.map((r) => r.state), ['open', 'open', 'open']); unchanged(id); await p.context().close();
  });

  await check('what is meant is kept in your words, beside the book and the remark, and can be put differently or taken out', async () => {
    const { id, p, now, meant } = await written('ms-meant');
    await p.click('.lt-w[data-kind="fails"]'); await p.click('.lt-r.is-open >> text=This is meant'); await p.keyboard.type('The teller borrows a sermon here.'); await p.keyboard.press('Enter');
    await p.waitForSelector('.lt-r[data-kind="fails"][data-state="meant"]'); await waitInPage(p, () => /borrows a sermon/.test(document.querySelector('.lt-r[data-kind="fails"] .lt-r-state')?.textContent || ''), null, 'your words stand under the remark');
    equal((await meant()).map((e) => [e.kind, e.by, e.says, e.place?.words]), [['meant', 'you', 'The teller borrows a sermon here.', MOON]]); equal((await now()).reading.remarks[0].state, 'meant');
    await p.click('.lt-tabs >> text=What it is after'); ok(p.url().endsWith(`#studio/${id}/letters/after`)); await p.waitForSelector('.lt-says[data-id]');
    await p.click('.lt-takes li >> nth=1 >> text=So it is'); await waitInPage(p, () => document.querySelectorAll('.lt-says[data-id]').length === 2, null, 'what the editor saw is yours now');
    await p.fill('.lt-says.is-new', 'Nobody is called cruel.'); await p.keyboard.press('Enter'); await waitInPage(p, () => document.querySelectorAll('.lt-says[data-id]').length === 3, null, 'a third is kept');
    await p.fill('.lt-says[data-id] >> nth=0', 'The teller borrows a sermon, and is ashamed of it.'); await p.keyboard.press('Enter');
    for (let i = 0; i < 200 && !(await meant()).some((e) => /ashamed/.test(e.says)); i++) await p.waitForTimeout(20);
    await p.hover('.lt-e >> nth=2'); await p.click('.lt-e >> nth=2 >> .lt-x'); await waitInPage(p, () => document.querySelectorAll('.lt-says[data-id]').length === 2, null, 'one is taken out');
    equal((await meant()).map((e) => e.says), ['The teller borrows a sermon, and is ashamed of it.', 'A word that is not exact is taken back.']);
    await p.goBack(); await p.waitForSelector('.lt-letter'); unchanged(id); await p.context().close();
  });

  await check('you answer, and the editor answers you; what it takes you to mean is kept only when you say so', async () => {
    const { id, p, now, meant } = await written('ms-talk');
    await p.click('.lt-w[data-kind="fails"]'); await p.click('.lt-r.is-open >> text=Answer'); ok(await p.evaluate(() => document.activeElement.matches('.lt-answer')), 'you can write at once');
    await p.keyboard.type('It is the sermon of that morning.'); const go = held('talking'); await p.keyboard.press('Enter'); await p.waitForSelector('.lt-t .lt-doing'); go(); await p.waitForSelector('.lt-hears', { timeout: 30000 });
    equal((await now()).talk.map((t) => [t.by, t.remark]), [['you', 'r1'], ['claude', 'r1']]); equal(await p.locator('.lt-t.is-yours .lt-of').innerText(), `“${MOON}”`); equal((await meant()).length, 0);
    await p.click('text=Keep this'); await waitInPage(p, () => !document.querySelector('.lt-hears'), null, 'it is kept'); equal((await meant()).map((e) => [e.says, e.n]), [['The moon speaks as the sermon spoke that morning.', 1]]); unchanged(id); await p.context().close();
  });

  await check('a stranger tells what happened on the way, and the front page shows who has written', async () => {
    const { id, letter, p } = await written('ms-cold', { cold: true });
    equal(await p.locator('.lt-letter h3').allInnerTexts(), ['What happens', 'Who', 'What it is about', 'What stays']); equal(await p.locator('.lt-m:not([hidden])').count(), 3); ok(await apart(p), 'the moments stand apart');
    await p.click('.lt-knot[data-felt="lost"]'); equal(await text(p, '.lt-m.is-open'), 'I no longer knew who was speaking. I read on for the yard.');
    await p.click('.lt-head >> text=The Founders'); await p.waitForSelector('.sf-letter.lt-card'); equal(await text(p, '.sf-letter .lt-who'), 'A stranger read “The pour”\u00a0· today'); await p.click('text=Read the letter'); await p.waitForSelector('.lt-letter'); ok(p.url().endsWith(letter)); unchanged(id); await p.context().close();
  });

  await check('what could not go on says so and goes on where it was', async () => {
    const id = draft('ms-stopped'); fails = 'writing'; const p = await open(`${id}/letters`); await waitInPage(p, () => !document.querySelector('.lt-begin')?.disabled, null, 'it can be asked for'); await p.click('.lt-begin');
    await p.waitForSelector('.lt-stopped', { timeout: 30000 }); ok(/lost its place/.test(await text(p, '.lt-stopped'))); fails = ''; await p.click('text=Go on'); await p.waitForSelector('.lt-letter', { timeout: 30000 });
    equal((await api('GET', `/api/manuscripts/${id}/letters`)).letters.map((l) => [l.state, l.made]), [['done', 5]], 'nobody was asked twice'); await p.context().close();
  });

  await check('with less room a remark stands under its paragraph, and everything can be reached', async () => {
    const { id, p } = await written('ms-narrow', { width: 1280, height: 800 });
    equal(await p.locator('.lt-r:not([hidden])').count(), 0); await p.click('.lt-w[data-kind="fails"]'); await p.waitForSelector('.lt-text .lt-r.is-open'); ok(await apart(p));
    ok(await p.evaluate(() => { const r = document.querySelector('.lt-r.is-open').getBoundingClientRect(), w = document.querySelector('.lt-w.is-on').closest('.sf-p').getBoundingClientRect(); return r.top >= w.bottom - 1 && r.left >= w.left - 30 && r.right <= w.right + 2; }), 'it stands under its paragraph');
    await p.setViewportSize({ width: 720, height: 900 }); await p.waitForSelector('.lt-body.is-single'); ok(await apart(p)); await p.locator('.lt-answer').scrollIntoViewIfNeeded(); await p.fill('.lt-answer', 'Yes.'); unchanged(id);
    await p.setViewportSize({ width: 1920, height: 1080 }); await waitInPage(p, () => document.querySelectorAll('.lt-margin .lt-r:not([hidden])').length === 3, null, 'with room they stand in the margin again'); equal(await p.locator('.lt-answer').inputValue(), 'Yes.', 'what you began is kept'); await p.context().close();
  });
  const NEAR = '.margin.left > .lt-near', lit = (p) => p.evaluate(() => [...(CSS.highlights.get('remark') || [])].map((r) => r.toString()).join(''));
  await check('where you write, what was said stands beside the words: one is opened, called meant and goes; rewritten words take theirs along', async () => {
    const { id, p, now, meant } = await written('ms-near', { writing: NEAR });
    await waitInPage(p, () => document.querySelectorAll('.margin.left > .lt-near:not([hidden])').length === 3, null, 'all three stand in the margin'); ok(await apart(p));
    equal([await text(p, NEAR + '[data-kind="fails"]'), await lit(p), await p.locator('.tethers .tether.agent').count()], ['A second voice speaks here.', '', 0], 'folded to a sentence, nothing lit');
    await p.click(NEAR + '[data-kind="fails"] .lt-r-says'); await waitInPage(p, () => CSS.highlights.has('remark'), null, 'its words are lit'); equal([await lit(p), await p.locator('.tethers .tether.agent').count()], [MOON, 1]); ok(/Nothing in the yard/.test(await text(p, '.lt-near.is-open'))); ok(await apart(p), 'they make room for it');
    await p.click('.lt-near.is-open >> text=This is meant'); await p.keyboard.type('It is a sermon.'); await p.keyboard.press('Enter'); await p.waitForSelector('.lt-near[data-kind="fails"][data-state="meant"] >> text=It is a sermon.');
    equal([(await now()).reading.remarks[0].state, (await meant()).map((e) => e.says)], ['meant', ['It is a sermon.']]); unchanged(id);
    await p.click('.lt-near[data-kind="fails"] .lt-r-says'); await waitInPage(p, () => !document.querySelector('.lt-near[data-kind="fails"]') && !CSS.highlights.has('remark'), null, 'what is settled goes when you close it');
    await p.click(NEAR + '[data-kind="works"] .lt-r-says'); await waitInPage(p, () => CSS.highlights.has('remark'), null, 'another is lit');
    await p.evaluate(() => { const r = [...CSS.highlights.get('remark')][0].getBoundingClientRect(); window.at = [r.left + 30, r.top + 6]; }); const [x, y] = await p.evaluate(() => window.at); await p.mouse.click(x, y); await p.keyboard.type('now ');
    await waitInPage(p, () => /now /.test([...(CSS.highlights.get('remark') || [])].map((r) => r.toString()).join('')), null, 'it stays with the words while you work on them'); ok(await p.evaluate(() => getComputedStyle(document.querySelector('.lt-near.is-open')).opacity === '1'), 'and in sight');
    const kept = async () => JSON.stringify((await api('GET', `/api/manuscripts/${id}/draft`)).texts); for (let i = 0; i < 400 && !/now /.test(await kept()); i++) await p.waitForTimeout(20);
    await p.reload(); await p.waitForSelector(NEAR); await p.waitForTimeout(300); equal(await p.locator(NEAR).evaluateAll((l) => l.map((e) => e.dataset.kind)), ['more'], 'words that are no longer there have nothing beside them');
    await p.click(NEAR + ' .lt-r-says'); await p.click('.lt-near.is-open >> text=Answer'); await p.waitForSelector('.lt-write .lt-of'); ok(await p.evaluate(() => document.activeElement.matches('.lt-answer')), 'you can answer at once'); equal((await now()).reading.remarks.map((r) => r.state), ['meant', 'open', 'open']); await p.context().close();
  });
  await check('one that is opened low in the window is there whole, and goes with words you take out until you step back', async () => {
    const { id, p } = await written('ms-near-foot', { writing: NEAR, height: 620 });
    await p.evaluate((near) => { const e = document.querySelector(near + '[data-kind="fails"]'), box = e.closest('.cm-scroller') || document.querySelector('.cm-scroller'); box.scrollTop += e.getBoundingClientRect().top - (innerHeight - 110); }, NEAR);
    await waitInPage(p, (near) => { const r = document.querySelector(near + '[data-kind="fails"]')?.getBoundingClientRect(); return r && r.top > innerHeight - 260 && r.top < innerHeight - 60; }, NEAR, 'it stands low in the window'); await p.click(NEAR + '[data-kind="fails"] .lt-r-says');
    await waitInPage(p, () => { const r = document.querySelector('.lt-near.is-open .lt-acts')?.getBoundingClientRect(); return r && r.height > 0 && r.bottom <= innerHeight - 50; }, null, 'all of it and what you can do about it are in sight'); ok(await apart(p));
    const ends = () => p.evaluate(() => { const all = [...[...CSS.highlights.get('remark')][0].getClientRects()].filter((r) => r.width > 1), a = all[0], b = all.at(-1); return [[a.left + .5, a.top + a.height / 2], [b.right - .5, b.top + b.height / 2]]; }), [from, to] = await ends();
    await p.mouse.click(...from); await p.keyboard.down('Shift'); await p.mouse.click(...to); await p.keyboard.up('Shift'); await p.keyboard.press('Delete');
    await waitInPage(p, () => !/purse of eternity/.test(document.querySelector('.cm-content').textContent) && !document.querySelector('.lt-near[data-kind="fails"]:not([hidden])') && !CSS.highlights.has('remark'), null, 'without its words it is gone');
    await p.keyboard.press('Control+z'); await waitInPage(p, (moon) => [...(CSS.highlights.get('remark') || [])].map((r) => r.toString()).join('') === moon && document.querySelector('.lt-near[data-kind="fails"]:not([hidden])'), MOON, 'with them it is back');
    const [a, b] = await ends(); await p.mouse.click(...a); await p.keyboard.down('Shift'); await p.mouse.click(...b); await p.keyboard.up('Shift'); await p.keyboard.type('It was');
    await waitInPage(p, () => /It was/.test(document.querySelector('.cm-content').textContent) && !document.querySelector('.lt-near[data-kind="fails"]:not([hidden])') && !CSS.highlights.has('remark'), null, 'written over, it does not go on to the new words');
    await p.keyboard.press('Control+z'); await waitInPage(p, () => /purse of eternity/.test(document.querySelector('.cm-content').textContent) && document.querySelector('.lt-near[data-kind="fails"]:not([hidden])'), null, 'and is back with the old');
    await p.context().close();
  });
  await check('every chapter has what its newest letter said, also when there are more letters than a dozen', async () => {
    const id = draft('ms-near-all', { texts: Array(14).fill(POUR) }); for (let n = 1; n <= 14; n++) await ask(id, n);
    const p = await open(`${id}/01`, { until: NEAR }); equal(await p.locator(NEAR + ':not([hidden])').count(), 3); await p.context().close();
  });
  await check('without margins its sign stands at the words, and the remark at the foot', async () => {
    const { id, p } = await written('ms-near-narrow', { writing: '.said-spot[data-sign]', width: 820, height: 900 });
    await p.click('.said-spot[data-sign] >> nth=0'); await p.waitForSelector('.desk-dock > .lt-near .lt-acts'); await waitInPage(p, () => CSS.highlights.has('remark'), null, 'its words are lit'); equal(await lit(p), MOON);
    await p.click('.desk-dock > .lt-near .lt-r-says'); await waitInPage(p, () => !document.querySelector('.desk-dock > .lt-near:not([hidden])') && document.activeElement.matches('.said-spot[data-sign]'), null, 'pressed again it is put away'); await p.keyboard.press('Enter'); await p.waitForSelector('.desk-dock > .lt-near .lt-acts');
    await p.click('.desk-dock >> text=Set aside'); await p.waitForSelector('.desk-dock > .lt-near[data-state="left"]'); await p.click('.desk-dock >> text=Open again'); await p.waitForSelector('.desk-dock > .lt-near[data-state="open"]'); await p.click('.desk-dock >> text=Set aside'); await p.waitForSelector('.desk-dock > .lt-near[data-state="left"]');
    await p.keyboard.press('Escape'); await waitInPage(p, () => !document.querySelector('.desk-dock > .lt-near:not([hidden])') && document.querySelectorAll('.said-spot[data-sign]').length === 2, null, 'it is put away, and its sign with it'); unchanged(id); await p.context().close();
  });
  await check('with less room every remark can be gone to, read and left by keys', async () => {
    const { id, p, now } = await written('ms-keys', { width: 1280, height: 800 }), on = () => p.evaluate(() => { const e = document.activeElement; return e.dataset.of || e.closest('.lt-r')?.dataset.id || e.className; });
    await p.focus('.lt-sheet'); const met = []; for (let i = 0; i < 14; i++) { await p.keyboard.press('Tab'); const at = await on(); if (/^r\d$/.test(at)) met.push(at); } equal(met, ['r1', 'r3', 'r2'], 'each has its stop, in the order of the page');
    await p.focus('.lt-w[data-of="r1"]'); await p.keyboard.press('ArrowDown'); equal(await p.locator('.lt-r.is-open').evaluateAll((l) => l.map((e) => e.dataset.id)), ['r3'], 'on to the next from where you are'); await p.keyboard.press('Escape'); equal([await on(), await p.locator('.lt-r.is-open').count()], ['r3', 0], 'back at its words');
    await p.keyboard.press('Enter'); await p.waitForSelector('.lt-r.is-open[data-id="r3"]'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await p.waitForSelector('.lt-w[data-of="r3"][data-state="left"]'); equal((await now()).reading.remarks[2].state, 'left'); unchanged(id);
    // Under the letter, in a narrow window, the pages can be gone to.
    await p.setViewportSize({ width: 720, height: 800 }); await p.waitForSelector('.lt-body.is-single'); equal(await p.evaluate(() => { const b = document.querySelector('.lt-body'), s = document.querySelector('.lt-sheet'), l = document.querySelector('.lt-side'); b.scrollTop = b.scrollHeight; const r = [...document.querySelectorAll('.lt-text .sf-p')].at(-1).getBoundingClientRect(), box = b.getBoundingClientRect(); return [b.scrollTop > 200, r.top >= box.top && r.bottom <= box.bottom, l.getBoundingClientRect().bottom <= s.getBoundingClientRect().top + 1]; }), [true, true, true]); await p.context().close();
  });
  await check('with room the arrows go on from the remark you are at, and a moment of the stranger gives the place back', async () => {
    const { id, letter, p } = await written('ms-arrows'); await p.focus('.lt-r[data-id="r1"] button'); await api('PATCH', `/api/manuscripts/${id}/letters/${letter}/remarks/r2`, { state: 'left' }); await p.waitForSelector('.lt-r[data-id="r2"][data-state="left"]'); ok(await p.evaluate(() => document.activeElement.closest('.lt-r')?.dataset.id === 'r1'), 'what another window did does not take your place away'); await p.focus('.lt-r[data-id="r3"] button'); await p.keyboard.press('ArrowDown'); equal(await p.locator('.lt-r.is-open').evaluateAll((l) => l.map((e) => e.dataset.id)), ['r2']); await p.keyboard.press('Escape');
    await p.click('.lt-knot[data-felt="lost"]'); await p.waitForSelector('.lt-m.is-open'); await p.keyboard.press('Escape'); ok(await p.evaluate(() => document.activeElement.matches('.lt-knot[data-felt="lost"]')), 'at the knot again'); await p.context().close();
  });
  await check('what is done in another window is seen in this one', async () => {
    const { id, letter, p, meant } = await written('ms-two'), at = `/api/manuscripts/${id}`; await p.click('.lt-tabs >> text=What it is after'); await p.waitForSelector('.lt-says.is-new'); await p.fill('.lt-says.is-new', 'Half a thought');
    await api('POST', `${at}/poetics`, { says: 'Said over there.', n: 2 }); await p.waitForFunction(() => document.querySelector('.lt-says.is-new')?.matches(':focus')); await p.evaluate(() => document.activeElement.setSelectionRange(4, 4)); await p.waitForTimeout(0);
    equal(await p.inputValue('.lt-says.is-new'), 'Half a thought'); await p.keyboard.press('End'); await p.keyboard.type(' whole'); await p.keyboard.press('Enter'); await p.focus('.lt-sheet'); await waitInPage(p, () => document.querySelectorAll('.lt-says[data-id]').length === 2, null, 'both are there');
    equal((await meant()).map((e) => e.says), ['Said over there.', 'Half a thought whole'], 'each once'); await p.click('.lt-of >> text=The cart'); await waitInPage(p, () => /The cart/.test(document.querySelector('.lt-ch')?.textContent || ''), null, 'the chapter it was said of is shown');
    // You are in the new line and write nothing there: what came meanwhile is drawn when you leave it.
    await p.focus('.lt-says.is-new'); const heard = p.waitForResponse((r) => r.url().endsWith('/poetics') && r.request().method() === 'GET'); await api('POST', `${at}/poetics`, { says: 'A third from over there.' }); await heard; await p.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
    equal([await p.locator('.lt-says[data-id]').count(), await p.evaluate(() => document.activeElement.matches('.lt-says.is-new'))], [2, true]); await p.focus('.lt-sheet'); await waitInPage(p, () => document.querySelectorAll('.lt-says[data-id]').length === 3, null, 'the third is there');
    // The card on the front page comes with the first letter and goes with the last.
    const f = await open(`${id}/home`); await api('DELETE', `${at}/letters/${letter}`); await waitInPage(f, () => !document.querySelector('.sf-letter.lt-card') && document.querySelector('.sf-have-read'), null, 'no letter, no card', 20000);
    await api('POST', `${at}/letters`, { agent: 'claude', about: { chapters: [1] } }); await waitInPage(f, () => document.querySelector('.sf-letter.lt-card')?.getClientRects().length && !document.querySelector('.sf-have-read'), null, 'the first one is there', 20000);
    await waitInPage(f, () => { const c = document.querySelector('.page.studio-front canvas'), s = getComputedStyle(document.querySelector('.page.studio-front')), one = document.createElement('canvas').getContext('2d'); if (!c?.width) return false; one.fillStyle = s.getPropertyValue('--v-claude').trim() || s.getPropertyValue('--p-claude').trim(); one.fillRect(0, 0, 1, 1); const [r, g, b] = one.getImageData(0, 0, 1, 1).data, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === r && d[i + 1] === g && d[i + 2] === b && d[i + 3] === 255) n++; return n > 20; }, null, 'what was said has its place in the strip, in the colour of who said it', 20000); await f.context().close(); await p.context().close();
  });
  await check('everything can be read in every look, by day and by night', async () => {
    const { id, letter, p } = await written('ms-looks'), few = [];
    for (const theme of (await api('GET', '/api/themes').catch(() => null))?.themes?.map((t) => t.id) || ['mordant', 'zwischenraum', 'proof', 'habitus', 'engine', 'legenda', 'glossa', 'fairsheet', 'selvedge', 'tacet', 'lucubration']) for (const light of ['day', 'night']) for (const [at, wait, what] of [[`letters/${letter}`, '.lt-letter', '.lt-sheet .sf-p, .lt-sheet .lt-r-says, .lt-letter p, .lt-letter .lt-q, .lt-who, .lt-tabs a, .lt-ways button, .lt-answer'], ['home', '.sf-letter.lt-card', '.lt-who, .lt-begins p, .lt-begins .lt-q, .lt-ways button'], ['01', '.lt-r.lt-near', '.lt-near .lt-r-says']]) {
      await p.goto(`${srv.baseUrl}/?theme=${theme}&light=${light}&nohint#studio/${id}/${at}`); await p.reload(); await p.waitForSelector(wait);
      few.push(...(await p.evaluate((sel) => {
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), rgb = (v, under) => { c.clearRect(0, 0, 1, 1); if (under) { c.fillStyle = `rgb(${under})`; c.fillRect(0, 0, 1, 1); } c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
        const light = ([r, g, b]) => { const f = (x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const ground = (e) => { for (let x = e; x; x = x.parentElement) { const v = rgb(getComputedStyle(x).backgroundColor); if (v[3] > 200) return v.slice(0, 3); } return [255, 255, 255]; }, seen = new Map();
        for (const e of document.querySelectorAll(sel)) { const g = ground(e), a = light(rgb(getComputedStyle(e).color, g)), b = light(g), r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), name = e.className || e.tagName + ' in ' + e.parentElement.className; if (r < 4.5 && !seen.has(name)) seen.set(name, r.toFixed(1)); }
        return [...seen].map(([n, r]) => `${n} ${r}`);
      }, what)).map((s) => `${theme} ${light} ${at.slice(0, 4)}: ${s}`));
    }
    await p.setViewportSize({ width: 820, height: 900 }); await p.goto(`${srv.baseUrl}/?theme=zwischenraum&light=day&nohint#studio/${id}/01`); await p.reload(); await p.waitForSelector('.said-spot[data-sign]');
    equal(await p.evaluate(() => { const s = document.querySelector('.said-spot[data-sign]'), c = getComputedStyle(s), e = document.createElement('i'); e.style.color = 'var(--v-' + (s.dataset.agent || 'claude') + ')'; s.append(e); return c.color === getComputedStyle(e).color; }), true, 'on the leaf its sign has the ink for the leaf');
    equal(few, []); await p.context().close();
  });
  await check('the letter page dresses sources, footnotes, links, highlights, comments, blocks and pictures without colliding with remarks or breaking quotes', async () => {
    const id = 'ms-dressed';
    fs.mkdirSync(path.join(dir, 'scholar', 'sources'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'scholar', 'sources', 'thoreau-1854.json'), JSON.stringify({
      id: 'thoreau-1854',
      type: 'book',
      title: 'Walden; or, Life in the Woods',
      author: [{ family: 'Thoreau', given: 'Henry David' }],
      issued: { 'date-parts': [[1854]] },
    }));
    const picDir = path.join(dir, 'manuscripts', id, 'pictures');
    fs.mkdirSync(picDir, { recursive: true });
    // Minimal 1x1 PNG
    fs.writeFileSync(path.join(picDir, 'rim.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'));
    const DRESSED = [
      '## The Pit',
      'My father kept his measurements in a narrow calfskin book that never left his coat [@thoreau-1854, 31].[^n1] He trusted numbers only when he had cut them himself into the wooden [[Foundry/Bell#Mould]] and [gauge-stick](https://example.com).',
      'The lime mortar turned ==pale grey==, never ~~wrong~~, always <u>kept</u> and <span class="sc">eight</span> vents with `vent` marks.<!-- check the draught --> %% private aside %%',
      '#### Lower Yard Ledger',
      '| Metal | Measure |\n| --- | ---: |\n| *Tin* | 22 |\n| Copper | 78 |',
      '```text\nheat = 1080\nvent = 8\n```',
      'An unclosed aside starts here <!-- hidden until paragraph break',
      'The paragraph after an unclosed comment still stands whole.',
      '> Cold iron remembers every blow.',
      '> [!note] Measure twice\n> Listen once before the pour.',
      '- oak patterns\n- ash coal',
      '***',
      '![Bell rim](pictures/rim.png)',
      '[^n1]: Measured with a *brass* rod.',
    ].join('\n\n');
    const prevSays = { ...says };
    const SPAN_RAW = 'never left his coat [@thoreau-1854, 31].[^n1] He trusted numbers';
    const SPAN_QUOTE = 'never left his coat. He trusted numbers';
    says.reading = () => ({
      seen: [{ quote: 'oak patterns', what: 'Concrete objects anchor the room right away.' }],
      bet: 'The chapter trusts craft and physical detail over alarm.',
      laws: [{ law: 'Stay close to the iron and the tools.', quote: 'Cold iron remembers every blow.' }],
      standing: 'Won, with clear rhythm across the whole yard.',
      remarks: [
        { p: 2, quote: SPAN_RAW, kind: 'works', says: 'The cadence holds across the reference cleanly.', against: '', rests_on: 'page' },
        { p: 3, quote: 'The lime mortar turned ==pale grey==', kind: 'more', says: 'Stay on the mortar a beat longer before turning away.', against: '', rests_on: 'page' },
      ],
      chief: 'The craft carries the scene without strain.',
      possibility: { says: 'Stay with the mortar longer.', cost: 'One extra beat.' },
      kin: null,
      question: 'What did the mortar smell like?',
    });
    says.doubting = () => ({ remarks: [1, 2].map((rid) => ({ id: rid, verdict: 'stands', why: 'Rests squarely on the page.' })) });
    says.writing = () => `You let the work of the foundry do the speaking, and it holds. The detail of “${SPAN_QUOTE}” works cleanly right through the measure.\n\nKeep “Cold iron remembers every blow” where it stands, and stay on the lime mortar a beat longer before turning away.`;
    try {
      draft(id, { texts: [DRESSED, CART] });
      const letter = await ask(id, 1, false);
      equal((await api('GET', `/api/manuscripts/${id}/letters/${letter.id}`)).letter.state, 'done', 'dressed letter finished cleanly');
      const p = await open(`${id}/letters/${letter.id}`);
      await p.waitForSelector('.lt-text .ed-cite.as-note');

      const sheetText = await p.locator('.lt-text').innerText();
      for (const raw of ['[@thoreau-1854', '[^n1]', '[[Foundry', '==pale', '<!--', '%%', '[!note]', '![Bell', 'private aside', '####', '```', '| Metal', '| ---', 'hidden until paragraph break']) {
        ok(!sheetText.includes(raw), `raw syntax leaked into letter page: ${raw}`);
      }
      ok(sheetText.includes('The paragraph after an unclosed comment still stands whole.'), 'paragraph after unclosed <!-- stays visible');

      // Citation raised number stands after the period, followed by comma-joined footnote number
      const dressed = await p.evaluate(() => ({
        citeNo: document.querySelector('.lt-text .ed-cite.as-note .cite-no')?.textContent,
        refNo: document.querySelector('.lt-text .ed-ref')?.textContent,
        refJoined: document.querySelector('.lt-text .ed-ref')?.classList.contains('ed-and'),
        wikiSub: document.querySelector('.lt-text .ed-link .ed-sub')?.textContent,
        mark: document.querySelector('.lt-text mark')?.textContent,
        strike: document.querySelector('.lt-text s')?.textContent,
        underline: document.querySelector('.lt-text u')?.textContent,
        sc: document.querySelector('.lt-text .sc')?.textContent,
        hasNoteBtn: Boolean(document.querySelector('.lt-text button.ed-mark')),
        headings: [...document.querySelectorAll('.lt-text .lt-h')].map((h2) => h2.textContent),
        tableCells: [...document.querySelectorAll('.lt-text .lt-table :is(th, td)')].map((c) => c.textContent),
        tableEm: document.querySelector('.lt-text .lt-table em')?.textContent,
        codeBlock: document.querySelector('.lt-text .lt-codeblock code')?.textContent,
        quote: document.querySelector('.lt-text .lt-q:not(.lt-callout)')?.textContent,
        calloutHead: document.querySelector('.lt-text .lt-callout-head')?.textContent,
        listItems: document.querySelectorAll('.lt-text .lt-li').length,
        hasBreak: Boolean(document.querySelector('.lt-text .lt-break')),
        picCaption: document.querySelector('.lt-text .lt-picture .lt-caption')?.textContent,
        worksText: document.querySelector('.lt-text .lt-works')?.innerText || '',
      }));
      equal(dressed.citeNo, '1', 'citation raised number');
      equal(dressed.refNo, '2', 'footnote jointly numbered after citation');
      equal(dressed.refJoined, true, 'adjacent footnote gets comma');
      equal(dressed.wikiSub, ' › ', 'wiki heading separator dressed');
      equal(dressed.mark, 'pale grey', 'highlight dressed');
      equal(dressed.strike, 'wrong', 'strikethrough dressed');
      equal(dressed.underline, 'kept', 'underline dressed');
      equal(dressed.sc, 'eight', 'small caps dressed');
      equal(dressed.hasNoteBtn, true, 'note to self diamond button rendered');
      equal(dressed.headings, ['The Pit', 'Lower Yard Ledger'], 'h2 and h4 headings dressed without # signs');
      equal(dressed.tableCells, ['Metal', 'Measure', 'Tin', '22', 'Copper', '78'], 'table cells rendered without pipe signs');
      equal(dressed.tableEm, 'Tin', 'inline emphasis dressed inside table cell');
      equal(dressed.codeBlock, 'heat = 1080\nvent = 8', 'fenced code block holds code words without backticks');
      equal(dressed.quote, 'Cold iron remembers every blow.', 'blockquote dressed');
      equal(dressed.calloutHead, 'Measure twice', 'callout head dressed without [!note]');
      equal(dressed.listItems, 2, 'list items dressed');
      equal(dressed.hasBreak, true, 'scene break dressed');
      equal(dressed.picCaption, 'Bell rim', 'picture caption dressed');
      ok(/Thoreau/.test(dressed.worksText) && /Walden/.test(dressed.worksText), 'Bibliography stands at foot of text');

      // Clicking raised citation reveals source slip without colliding with .lt-margin remarks
      await p.click('.lt-text .ed-cite.as-note');
      await p.waitForSelector('.lt-note-slip.lt-note-cite');
      ok(/Thoreau/.test(await text(p, '.lt-note-slip')), 'citation slip shows formatted source');
      ok(await apart(p), 'remarks stay apart with citation slip open');
      const noCollide = await p.evaluate(() => {
        const slip = document.querySelector('.lt-note-slip').getBoundingClientRect();
        return [...document.querySelectorAll('.lt-margin .lt-r:not([hidden])')].every((r) => {
          const b = r.getBoundingClientRect();
          return slip.right <= b.left + 1 || b.right <= slip.left + 1 || slip.bottom <= b.top + 1 || b.bottom <= slip.top + 1;
        });
      });
      equal(noCollide, true, 'source slip does not collide with margin remarks');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.lt-note-slip', { state: 'detached' });
      ok(await p.evaluate(() => document.activeElement?.matches('.ed-cite.as-note')), 'Escape returns focus to citation number');

      // Footnote & note-to-self slips reveal their text cleanly
      await p.click('.lt-text .ed-ref');
      await p.waitForSelector('.lt-note-slip.lt-note-foot');
      ok(/Measured with a brass rod/.test(await text(p, '.lt-note-slip')), 'footnote slip shows formatted definition');
      await p.click('.lt-text button.ed-mark');
      await p.waitForSelector('.lt-note-slip.lt-note-self');
      ok(/check the draught/.test(await text(p, '.lt-note-slip')), 'note-to-self slip shows note');
      await p.keyboard.press('Escape');

      // Remark AND letter quotation spanning the citation + footnote still match and jump!
      ok(await p.locator('.lt-w[data-kind="works"]').count() >= 1, 'remark spanning citation+footnote is marked');
      await p.click('.lt-letter .lt-q >> nth=0');
      const litQuote = await p.locator('.lt-here').allInnerTexts();
      ok(litQuote.join('').includes('never left his coat') && litQuote.join('').includes('He trusted numbers'), `letter quote spanning citation highlights prose: ${JSON.stringify(litQuote)}`);
      await p.context().close();
    } finally {
      Object.assign(says, prevSays);
    }
  });
  await check('the pages raised no errors', () => equal(errors, []));
} finally {
  await browser.close(); resetConversationRunner(); await raw.close(); fs.rmSync(dir, { recursive: true, force: true });
}
process.exitCode = finish() ? 1 : 0;
