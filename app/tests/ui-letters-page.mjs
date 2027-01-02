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
function draft(id, title = 'The Founders') {
  const at = path.join(dir, 'manuscripts', id), file = (n) => path.join(at, `0${n}.md`);
  fs.mkdirSync(at, { recursive: true });
  [POUR, CART].forEach((t, i) => fs.writeFileSync(file(i + 1), t));
  fs.writeFileSync(path.join(at, 'manuscript.json'), JSON.stringify({ id, title, kind: 'novel', chapters: ['The pour', 'The cart'].map((name, i) => ({ id: `${id}/0${i + 1}`, n: i + 1, title: name, file: `0${i + 1}.md` })) }));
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
/** A letter that has been written, and its page. */
async function written(id, { cold = false, writing = false, ...o } = {}) {
  draft(id); const { letter } = await api('POST', `/api/manuscripts/${id}/letters`, { agent: 'claude', about: { chapters: [1] }, cold });
  for (let i = 0; i < 400; i++) { const now = await api('GET', `/api/manuscripts/${id}/letters/${letter.id}`); if (now.letter.state !== 'running') break; await new Promise((r) => setTimeout(r, 20)); }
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
    await p.click('.lt-head >> text=The Founders'); await p.waitForSelector('.sf-letter.lt-card'); equal(await text(p, '.sf-letter .lt-who'), 'A stranger read “The pour” · today'); await p.click('text=Read the letter'); await p.waitForSelector('.lt-letter'); ok(p.url().endsWith(letter)); unchanged(id); await p.context().close();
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
  await check('without margins its sign stands at the words, and the remark at the foot', async () => {
    const { id, p } = await written('ms-near-narrow', { writing: '.said-spot[data-sign]', width: 820, height: 900 });
    await p.click('.said-spot[data-sign] >> nth=0'); await p.waitForSelector('.desk-dock > .lt-near .lt-acts'); await waitInPage(p, () => CSS.highlights.has('remark'), null, 'its words are lit'); equal(await lit(p), MOON);
    await p.click('.desk-dock >> text=Set aside'); await p.waitForSelector('.desk-dock > .lt-near[data-state="left"]'); await p.click('.desk-dock >> text=Open again'); await p.waitForSelector('.desk-dock > .lt-near[data-state="open"]'); await p.click('.desk-dock >> text=Set aside'); await p.waitForSelector('.desk-dock > .lt-near[data-state="left"]');
    await p.keyboard.press('Escape'); await waitInPage(p, () => !document.querySelector('.desk-dock > .lt-near:not([hidden])') && document.querySelectorAll('.said-spot[data-sign]').length === 2, null, 'it is put away, and its sign with it'); unchanged(id); await p.context().close();
  });
  await check('the pages raised no errors', () => equal(errors, []));
} finally {
  await browser.close(); resetConversationRunner(); await raw.close(); fs.rmSync(dir, { recursive: true, force: true });
}
process.exitCode = finish() ? 1 : 0;
