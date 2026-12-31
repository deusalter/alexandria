// Work asked of an agent, from a note: it is asked where the folders stand, comes back there and on the page, and what you are
// writing meanwhile stays yours.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { change, held, INES, MS, ONE, PAGE, stage, within } from './helpers/team.mjs';

const { open: opened, run, check } = await stage('alex-ui-noted-'), REL = 'The Salt Assize/People/Ines.md', KNOWN = change(REL, 'I do not know yet.', 'She knows it by the summer.', 'Chapter 2 says so.'), DRAFT = change(1, 'Ines counted the baskets.', 'Ines counted the baskets, forty and six.', 'The number.');
const ready = (p) => p.waitForSelector('.sheet .md-block'), open = async (more = {}) => {
  const a = await opened({ answer: [...KNOWN, ...DRAFT, 'page People/What Ines knows', 'At nineteen.', 'say', 'Now it holds.', 'end'], at: INES, ready, ...more }), { p } = a; if (!more.at) await p.waitForSelector('.ns-work:not([hidden])');
  a.ines = () => fs.readFileSync(a.note('People/Ines.md'), 'utf8'); a.write = async (words, at = 'end') => { await p.click(`.sheet .md-block:has-text("${words}")`); await p.waitForSelector('.md-edit'); await p.keyboard.press(at === 'end' ? 'Control+End' : 'Control+Home'); };
  a.inInk = (agent = 'claude') => p.evaluate((agent) => [...(CSS.highlights.get('hand-' + agent) || [])].map(String).join('|'), agent); a.done = () => p.waitForSelector('.nc-work .thr[data-state=done]'); return a;
};

const checks = [
  () => check('Step back removes a new page from the names in the margin', async () => {
    const a = await open({ w: 1920, answer: ['page Plot/The crossing', 'Ines counts the boats.', 'end'] }), { p } = a;
    await a.ask('Save the crossing as a page in Plot.');
    await a.done();
    const name = p.locator('.mg-named .mg-by', { hasText: 'The crossing' });
    await name.waitFor();
    await p.click('.nt-col .thr-act >> text=Step back');
    await p.waitForSelector('.nc-work .thr[data-state=back]');
    await name.waitFor({ state: 'detached' });
  }),
  () => check('Ask another carries the signed edit to a different agent', async () => {
    const a = await open({ w: 1920, more: { 'Style guide.md': 'Keep Ines close.' }, answer: [...KNOWN, 'page Plot/The third chapter', 'The letter stays sealed until the crossing.', 'say', 'Now it holds.', 'end'] }), { p } = a;
    await a.ask('@codex deepen this character');
    await a.done();
    await p.locator('.mg-named .mg-by', { hasText: 'Style guide' }).waitFor();
    await p.locator('.nt-col .thr-act', { hasText: 'Ask another' }).press('Enter');
    await p.waitForSelector('.thr-who [data-agent=claude][aria-checked=true]');
    a.said.answer = ['say', 'It holds.', 'end'];
    await p.fill('.thr-ask', 'Would you keep this?');
    await p.press('.thr-ask', 'Enter');
    await within(() => a.said.seen.length === 2, 'a second opinion');
    equal(a.said.seen[1].agent, 'claude', 'someone else');
    ok(a.said.seen[1].prompt.includes('Codex changed this'), 'the first agent signed it');
    ok(a.said.seen[1].prompt.includes('The letter stays sealed until the crossing.'), 'the new plan itself');
    equal(a.record(2).after, a.record().id, 'same work');
  }),
  () => check('asked from a note, the folders step aside; what comes back is on the page in its ink, and beside it what else was done', async () => {
    const h = held(), a = await open({ wait: h.wait }), { p } = a; await p.keyboard.press('Alt+k'); await p.waitForSelector('.nc-work .thr-with button'); equal(await p.textContent('.thr-asking .thr-name'), 'Ines', 'what it is about'); equal(await p.textContent('.thr-with'), 'reads Ines, chapters 1, 2', 'what it begins with'); equal(await p.isVisible('.nc-list'), false, 'the folders make room');
    await p.fill('.thr-ask', 'What does she know?'); await p.press('.thr-ask', 'Enter'); await p.waitForSelector('.nc-work .thr[data-state=running]'); await within(() => a.said.seen.length === 1, 'asked once'); ok(await p.evaluate(() => document.activeElement.matches('.ns-work')), 'the keyboard is at the word, no frame round the page'); ok(a.said.seen[0].prompt.includes('a page of their notes') && a.said.seen[0].prompt.includes('What does she know?'), 'your words'); equal(a.record().about, { path: REL }, 'about this note'); h.go(); await a.done();
    await within(async () => (await a.inInk()).includes('She knows it by the summer'), 'in its ink'); ok(await p.evaluate(() => { const at = document.documentElement.dataset, was = [at.theme, at.light], el = document.querySelector('.sheet'); at.theme = 'zwischenraum'; at.light = 'day'; const ink = getComputedStyle(el).getPropertyValue('--in-codex').trim(); [at.theme, at.light] = was; return ink; }), 'on the white leaf of Zwischenraum too'); ok(a.ines().includes('She knows it by the summer.') && a.text(1).includes('forty and six'), 'in the files'); equal(await p.locator('.nc-work .thr-knot').count(), 1, 'what it did in the draft is on the thread'); equal(await p.locator('.nc-work .thr-sheet .thr-title').allTextContents(), ['People · What Ines knows'], 'its page hangs from it, this one does not'); await within(() => a.record().changes[0].seen, 'seen');
    equal(await p.textContent('.thr-own'), 'I do not know yet.', 'only what was there before');
    equal(await p.locator('.thr-own .thr-act').count(), 0, 'no second undo');
    equal(await p.evaluate(() => getComputedStyle(document.querySelector('.thr-to')).fontFamily === getComputedStyle(document.querySelector('.sheet .md-block')).fontFamily), true, 'the page face');
    await p.click('.nt-col .thr-act >> text=Step back'); await within(() => a.ines() === PAGE && !a.text(1).includes('forty'), 'one step takes the work back'); await p.waitForSelector('.nc-work .thr[data-state=back]');
  }),
  () => check('what you write while it works stays, in the same file and in the same paragraph', async () => {
    const h = held(), a = await open({ wait: h.wait, answer: [...KNOWN, 'say', 'Done.', 'end'] }), { p } = a; await a.write('Keeper of the tally'); await a.ask('What does she know?'); await p.waitForSelector('.nc-work .thr[data-state=running]'); ok(await p.evaluate(() => document.activeElement.matches('.md-edit')), 'you are back in your text');
    await p.route('**/api/notes/file', (r) => (r.request().method() === 'PUT' ? new Promise((ok) => { setTimeout(() => ok(r.continue()), 900); }) : r.fallback())); await p.keyboard.type(' She is thirty.'); h.go(); await a.done(); await p.keyboard.type(' Left-handed.'); await within(() => a.ines() === 'Keeper of the tally. She is thirty. Left-handed.\n\nShe knows it by the summer.\n', 'both'); ok((await p.evaluate(() => document.querySelector('.md-edit').value)).endsWith('Left-handed.'), 'your place is where it was'); equal(fs.readdirSync(a.note('People')), ['Ines.md'], 'and no second note');
    await p.route('**/asked', async (r) => { if (r.request().method() !== 'POST') return r.fallback(); const got = await r.fetch(); await new Promise((ok) => setTimeout(ok, 250)); await r.fulfill({ response: got }); }); const again = held(); a.said.wait = again.wait; a.said.answer = [...change(REL, 'She knows it by the summer.', 'She knows it by May.'), 'end']; await p.keyboard.press('Escape'); await a.write('She knows it by the summer'); await p.keyboard.press('Alt+k'); await p.fill('.thr-ask', 'When?'); await p.press('.thr-ask', 'Enter'); await p.keyboard.type(' Or'); await within(() => a.said.seen.length === 2, 'asked'); await p.keyboard.type(' by June.'); again.go(); await p.waitForSelector('.nc-work .thr-p.is-waiting'); await within(() => a.ines().includes('She knows it by the summer. Or by June.'), 'yours stand'); equal(a.record(2).changes[0].state, 'waiting', 'its change waits');
  }),
  () => check('your words in the note are saved in the very moment its work is put in: both stand', async () => {
    const h = held(), a = await open({ wait: h.wait, answer: [...KNOWN, 'say', 'Done.', 'end'] }), { p } = a, late = []; let hold = true; await a.write('Keeper of the tally'); await a.ask('What does she know?'); await p.waitForSelector('.nc-work .thr[data-state=running]');
    await p.route('**/api/notes/file', async (r) => { if (r.request().method() !== 'PUT' || !hold) return r.fallback(); late.push(r); }); await p.route('**/asked', async (r) => { if (r.request().method() !== 'GET') return r.fallback(); const got = await r.fetch(); await r.fulfill({ response: got, body: (await got.text()).replace(/"state":\s*"made"/g, '"state":"making"') }); });
    await p.keyboard.type(' She is thirty.'); await within(() => late.length, 'not saved yet'); h.go(); await within(() => a.record().state === 'done', 'done'); hold = false; for (const r of late) await r.fallback(); await within(() => a.ines() === 'Keeper of the tally. She is thirty.\n\nShe knows it by the summer.\n', 'both'); equal(fs.readdirSync(a.note('People')), ['Ines.md'], 'and no second note');
  }),
  () => check('when it could not be asked, you ask once more and write on where you were; a space right after Enter presses nothing', async () => {
    const a = await open({ answer: ['say', 'Done.', 'end'] }), { p } = a; let how = 'no'; await p.route('**/asked', async (r) => { if (r.request().method() !== 'POST') return r.fallback(); if (how === 'no') return r.fulfill({ status: 409, json: { error: 'Four are at work already.' } }); await new Promise((ok) => setTimeout(ok, 400)); return r.continue(); });
    await a.write('Keeper of the tally'); await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-with button'); await p.fill('.thr-ask', 'When?'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.activeElement.matches('.thr-ask') && !document.activeElement.readOnly); how = 'late'; await p.keyboard.press('Enter'); await p.keyboard.type(' She is thirty.'); await within(() => a.said.seen.length === 1, 'asked'); await within(() => a.ines().startsWith('Keeper of the tally. She is thirty.'), 'your letters are in the note'); await a.done();
    await p.keyboard.press('Escape'); await p.click('.nt-col .thr-act >> text=Answer'); await p.waitForSelector('.thr-asking .thr-with button'); await p.evaluate(() => getSelection().removeAllRanges()); await p.fill('.thr-ask', 'And then?'); await p.keyboard.press('Enter'); await p.keyboard.press('Space'); ok(await p.evaluate(() => !document.activeElement.matches('.thr-ask')), 'you are not led back into a line that has gone'); await within(() => a.said.seen.length === 2, 'asked once'); await a.done();
  }),
  () => check('words in a note go along; in another note nothing is said of it, and here it is a line until you open it', async () => {
    const a = await open({ answer: [...KNOWN, 'end'] }), { p } = a; await p.evaluate(() => { const t = document.querySelector('.sheet .md-block').firstChild, r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 6); getSelection().removeAllRanges(); getSelection().addRange(r); }); await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-with button'); equal(await p.textContent('.thr-asking .thr-name'), '“Keeper”', 'what it is about'); await p.fill('.thr-ask', 'Say it better.'); await p.press('.thr-ask', 'Enter'); await a.done(); equal(a.record().about.part.words, 'Keeper', 'the words'); ok(/pointed at, in \[note:[^\]]+\]\nKeeper\n/.test(a.said.seen[0].prompt), 'are with it');
    await p.goto(p.url().replace(/#.*/, '#human-memory/n/Diary/Today.md')); await p.waitForSelector('.sheet .md-block:has-text("Rain")'); await p.waitForTimeout(300); equal(await p.locator('.nc-work .thr').count(), 0, 'nothing here'); equal(await p.isVisible('.ns-work'), false, 'nor a word on a note of no novel'); await p.goto(p.url().replace(/#.*/, INES)); await p.waitForSelector('.nc-work .thr'); await p.hover('.nc-work .thr'); await p.click('.nc-work .thr-close'); await p.waitForSelector('.nc-work .thr', { state: 'detached' }); ok(await p.isVisible('.nc-list'), 'the folders are back');
    await p.keyboard.press('Alt+k'); await p.click('.thr-before button'); await a.done(); await p.click('.nt-col .thr-act >> text=Answer'); await p.waitForSelector('.thr-asking'); equal(await p.getAttribute('.thr-ask', 'aria-label'), 'Your answer', 'it goes on');
  }),
  () => check('several beside one note: its name once, one of them open, the others your question in a line, also while you ask; what comes back first opens', async () => {
    const gates = { claude: held(), codex: held() }, a = await open({ wait: (call) => gates[call.agent].wait(), answer: [...KNOWN, 'say', 'So she knows.', 'end'] }), { p } = a, seen = () => p.evaluate(() => [...document.querySelectorAll('.nc-work > .thr')].map((e) => [e.classList.contains('thr-asking') ? 'asking' : e.classList.contains('short') ? 'line' : 'open', e.querySelector('.thr-head').checkVisibility(), e.dataset.agent].join(' ')));
    await a.ask('@cl Why does she stay?'); await p.waitForSelector('.thr[data-state=running]'); await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-with button'); await within(async () => String(await seen()) === 'asking true claude,line false claude', 'the first is a line while you ask'); await p.fill('.thr-ask', '@co What does she know?'); await p.press('.thr-ask', 'Enter');
    await within(async () => String(await seen()) === 'open true claude,line false codex', 'as you asked them'); gates.codex.go(); await p.waitForSelector('.thr[data-agent=codex][data-state=done]'); await within(async () => String(await seen()) === 'open true codex,line false claude', 'what is there first'); gates.claude.go(); await p.waitForSelector('.thr[data-agent=claude][data-state=done]'); await within(async () => String(await seen()) === 'open true codex,line false claude', 'and it is not taken from under your eyes');
    await p.click('.thr.short .thr-asked'); await within(async () => String(await seen()) === 'open true claude,line false codex', 'until you want the other one'); await p.click('.thr:not(.short) .thr-name'); await p.waitForSelector('.nc-list', { state: 'visible' }); equal(await p.locator('.nc-work .thr.short').count(), 2, 'closed, both are lines');
  }),
  () => check('in a small window the name of a note is whole, also when the word for asking comes to stand beside it', async () => {
    const LONG = 'The Salt Assize/People/Ines Quarrie of the reckoning house.md', { p } = await open({ w: 900, more: { 'People/Ines Quarrie of the reckoning house.md': PAGE }, at: '#human-memory/n/' + LONG.split('/').map(encodeURIComponent).join('/') }), cut = () => p.evaluate(() => { const t = document.querySelector('.ns-title'); return t.scrollHeight - t.clientHeight; });
    await p.waitForSelector('.ns-work:not([hidden])'); await within(async () => await cut() < 2, 'no line of it is cut'); await p.setViewportSize({ width: 760, height: 800 }); await within(async () => await cut() < 2, 'nor in a smaller one');
  }),
  () => check('when you have gone elsewhere, one line says that it is back, and leads there', async () => {
    const h = held(), a = await open({ wait: h.wait, answer: [...KNOWN, 'end'] }), { p } = a, to = (hash) => p.evaluate((x) => { location.hash = x; }, hash); await a.ask('What does she know?'); await p.waitForSelector('.nc-work .thr[data-state=running]'); await to('#library'); await p.waitForSelector('.nc-work', { state: 'detached' }); h.go(); await p.click('#toast button >> text=See'); await p.waitForSelector('.nc-work .thr[data-state=done]'); ok((await p.evaluate(() => decodeURIComponent(location.hash))).endsWith('People/Ines.md'), 'there'); await within(async () => (await a.inInk()).includes('by the summer'), 'in its ink');
  }),
  () => check('a note you rename while an agent works on it gets the work all the same; you wrote right above it, and Step back takes it out', async () => {
    const h = held(), a = await open({ wait: h.wait, answer: [...KNOWN, 'end'] }), { p } = a, marsh = () => { try { return fs.readFileSync(a.note('People/Ines Marsh.md'), 'utf8'); } catch { return null; } }; await a.ask('What does she know?'); await p.waitForSelector('.nc-work .thr[data-state=running]'); await p.fill('textarea.ns-title', 'Ines Marsh'); await p.press('textarea.ns-title', 'Enter'); await within(() => marsh() === PAGE && a.record().about.path.endsWith('Ines Marsh.md'), 'renamed');
    h.go(); await a.done(); await within(async () => marsh().includes('by the summer') && (await a.inInk()).includes('by the summer'), 'in the note with the new name, in its ink'); await p.keyboard.press('Escape'); await a.write('Keeper of the tally'); await p.keyboard.type(' She is thirty.'); await within(() => marsh().includes('thirty'), 'you write on'); await within(async () => (await a.inInk()).includes('by the summer'), 'the ink stays');
    await p.click('.nt-col .thr-act >> text=Step back'); await within(() => marsh() === PAGE.replace('Keeper of the tally.', 'Keeper of the tally. She is thirty.'), 'it is out, and yours stays');
  }),
  () => check('under a long answer what you can do with it stays in sight; the next question can be begun while the last is on its way', async () => {
    const a = await open({ answer: [...KNOWN, ...['One', 'Two', 'Three'].flatMap((x) => ['page People/' + x, 'She knew it. '.repeat(60)]), 'say', 'It holds, and here is why. '.repeat(60), 'end'] }), { p } = a, gate = held(), stands = () => p.evaluate(() => { const b = [...document.querySelectorAll('.nt-col .thr-act')].filter((x) => x.textContent === 'Step back'), r = b[0]?.getBoundingClientRect(); return [b.length, !!r?.height && r.top > 0 && r.bottom <= innerHeight, document.querySelector('.nc-work').scrollTop > 0]; });
    await p.route('**/asked', async (r) => { if (r.request().method() === 'POST') await gate.wait(); return r.fallback(); }); await a.ask('Does it hold?'); await p.keyboard.press('Alt+k'); await p.waitForFunction(() => { const l = document.querySelector('.thr-ask'); return l && !l.value && !l.readOnly && document.activeElement === l; }); await p.keyboard.type('And her brother?'); gate.go(); await p.waitForSelector('.nc-work .thr[data-state=done]'); equal(await p.inputValue('.thr-ask'), 'And her brother?', 'what you type stays'); await p.keyboard.press('Escape');
    await p.waitForSelector('.nc-work .thr:not(.short) .gloss'); await within(async () => String(await stands()) === '1,true,false', 'in sight'); await p.evaluate(() => { const l = document.querySelector('.nc-work'); l.scrollTop = l.scrollHeight; }); await within(async () => String(await stands()) === '1,true,true', 'also at its end'); await p.focus('.thr-act >> text=Step back'); await p.keyboard.press('Enter'); await p.waitForSelector('.nc-work .thr[data-state=back]'); equal(await p.locator('.nc-do').count(), 0, 'a short one has it where it was'); equal(await p.evaluate(() => !!document.activeElement.closest('.nt-col')), true, 'you are where you were');
  }),
  () => check('a note of no novel: you say once which one it is for', async () => {
    const a = await open({ at: '#human-memory/n/Diary/Today.md', answer: [...change('Diary/Today.md', 'Rain.', 'Rain, and the assize.'), 'end'] }), { p } = a; await within(async () => { await p.click('.ns-head .nc-more'); if (await p.locator('text=Ask for work').count()) return true; await p.keyboard.press('Escape'); return false; }, 'the note knows that there is a novel'); await p.click('text=Ask for work'); await p.click('.nc-which >> text=The Salt Assize'); await p.waitForSelector('.thr-with button'); equal(await p.textContent('.thr-asking .thr-name'), 'Today', 'then you ask'); ok(JSON.parse(fs.readFileSync(path.join(a.dir, 'manuscripts', MS, 'belongs.json'), 'utf8')).folders.includes('Diary'), 'it is kept'); await p.fill('.thr-ask', 'More.'); await p.press('.thr-ask', 'Enter'); await within(() => fs.readFileSync(a.note('../Diary/Today.md'), 'utf8') === 'Rain, and the assize.\n', 'and it is done');
  }),
  () => check('your question stands over what came back; when you answer it, what it wrote stays as a line under the new one', async () => {
    const a = await open(), { p } = a, over = () => p.textContent('.nc-work .thr:not(.short) .thr-said'); await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-with button'); await p.fill('.thr-ask', 'What does she know?'); await p.press('.thr-ask', 'Enter'); await a.done(); equal(await over(), 'What does she know?', 'yours');
    a.said.answer = ['say', 'Since the boat.', 'end']; await p.click('.thr-act >> text=Answer'); await p.waitForSelector('.thr-ask[aria-label="Your answer"]'); await p.fill('.thr-ask', 'Since when?'); await p.press('.thr-ask', 'Enter'); await p.waitForSelector('.nc-work .thr:not(.short) .gloss:has-text("Since the boat.")'); equal([await over(), ...await p.locator('.nc-work .thr.short .thr-asked').allTextContents()], ['Since when?', 'What does she know?'], 'the new one is open');
    await p.click('.nc-work .thr.short .thr-asked'); await p.waitForSelector('.nc-work .thr:not(.short) .thr-said:has-text("What does she know?")'); await p.click('.thr-act >> text=Step back'); await within(() => a.ines() === PAGE && a.text(1) === ONE, 'all of it back');
  }),
  () => check('multi-file work offers one step back per file without undoing the others, and clicking a hanging sheet keeps the thread open', async () => {
    const TOBIT_REL = 'The Salt Assize/People/Tobit.md', TOBIT_ORIG = 'Tobit keeps the carts by the gate.\n';
    const TOBIT_CHG = change(TOBIT_REL, 'keeps the carts by the gate.', 'holds the second ledger key by the gate.', 'Raises his stake.');
    const a = await open({ more: { 'People/Tobit.md': TOBIT_ORIG }, answer: [...KNOWN, ...TOBIT_CHG, ...DRAFT, 'say', 'Strengthened all three.', 'end'] }), { p } = a;
    const tobit = () => fs.readFileSync(a.note('People/Tobit.md'), 'utf8');
    await a.ask('Strengthen Ines across her note, Tobit, and chapter 1.');
    await a.done();
    ok(a.ines().includes('by the summer') && tobit().includes('second ledger key') && a.text(1).includes('forty and six'), 'all three files changed');
    // Click Tobit's hanging sheet: opens Tobit and keeps the thread open in the rail
    await p.locator('.nc-work .thr-sheet', { hasText: 'Tobit' }).locator('.thr-sheet-open').click();
    await p.waitForSelector('.nt-col .thr:not(.short) .thr-act:has-text("Take this note back")');
    // Take back ONLY Tobit via "Take this note back": Ines and chapter 1 stay changed
    await p.locator('.nt-col .thr-act', { hasText: 'Take this note back' }).click();
    await within(() => tobit() === TOBIT_ORIG, 'Tobit restored alone');
    ok(a.ines().includes('by the summer') && a.text(1).includes('forty and six'), 'Ines and chapter 1 keep the agent edits');
    // Take back ONLY Ines from its hanging sheet: chapter 1 still keeps its edit
    await p.locator('.nc-work .thr-sheet', { hasText: 'Ines' }).locator('.thr-sheet-back').click();
    await within(() => a.ines() === PAGE, 'Ines restored alone');
    ok(a.text(1).includes('forty and six'), 'chapter 1 still keeps its edit');
  }),
];
await run(checks);
