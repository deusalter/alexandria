// Several agents asked together, in the Studio and from a note: their shares stand beside your words while they work, each in
// its own ink, and what they do not agree on is yours to decide.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { change, held, INES, ONE, stage, stepOf, TWO, within } from './helpers/team.mjs';

const { open: opened, run, check } = await stage('alex-ui-several-'), REL = 'The Salt Assize/People/Ines.md', LAW = 'Nobody spoke of the assessor';
const work = (gates = {}) => async (call) => { const step = stepOf(call); await gates[step]?.wait(); return step === 'divides' ? ['share Claude Code', 'Chapter 1: what she counted.', 'share Codex', 'Chapter 2, and the page on Ines.', 'end'] : step === 'works' ? (call.agent === 'claude' ? [...change(1, 'Ines counted the baskets.', 'Ines counted the baskets twice.', 'She is not sure.'), 'say', 'She counts twice.', 'end'] : [...change(2, 'Ines could not have said why.', 'Ines knew why.', 'She has read it.'), ...change(REL, 'I do not know yet.', 'She has read the line.'), 'end'])
  : step === 'questions' ? (call.agent === 'claude' ? [`doubt ${/\((s\dc1)\)/.exec(call.prompt)[1]}`, 'from ms-the-salt-assize/01', 'words', LAW, 'why', 'Then she would have asked.', 'end'] : ['end']) : [`keep ${/\((s\dc1)\)/.exec(call.prompt)[1]}`, 'She hides it.', 'end']; };
const ready = (p) => p.waitForSelector('.writing-page .cm-line'), open = async (more = {}) => { const a = await opened({ ready, ...more }), { p } = a; if (!more.at) { await p.waitForFunction(() => window.AX?.state.page?.view); await p.click('.writing-page .cm-line:has-text("The carts stood ready")'); } a.press = async (s) => { await p.mouse.move(300 + Math.random() * 9, 400); await p.click(s); }; return a; };

const checks = [
  () => check('the choice survives a visit to the note and only one installed agent works alone', async () => {
    const { p } = await open();
    await p.keyboard.press('Alt+k');
    await p.waitForSelector('.thr-with button');
    await p.fill('.thr-ask', 'Tighten this paragraph.');
    await p.waitForSelector('.thr-direct[aria-checked=true]');
    const saved = p.waitForResponse(r => r.url().endsWith('/belongs') && r.request().method() === 'PUT');
    await p.press('.thr-direct', 'ArrowRight');
    await p.waitForSelector('.thr-first[aria-checked=true]:focus');
    await saved;
    await p.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }] }));
    await p.goto(p.url().split('#')[0] + INES);
    await p.reload();
    await p.waitForSelector('.ns-work:not([hidden])');
    await p.keyboard.press('Alt+k');
    await p.waitForSelector('.thr-first[aria-checked=true]');
    await p.waitForFunction(() => !!document.querySelector('.thr-asking')?.dataset.agent);
    ok(await p.locator('.thr-who').isHidden(), 'one agent shows no chooser row');
    equal(await p.locator('.thr-together').count(), 0, 'no Team');
    await p.press('.thr-first', 'ArrowLeft');
    await p.waitForSelector('.thr-direct[aria-checked=true]:focus');
  }),
  () => check('one change and one decision from a note', async () => {
    const a = await open({ at: INES, ready: p => p.waitForSelector('.sheet .md-block'), answer: async call => ({
      divides: ['share Claude Code', 'Chapter 1.', 'share Codex', 'Ines.', 'end'],
      works: call.agent === 'claude' ? [...change(1, 'Ines counted the baskets.', 'Ines counted twice.'), 'end']
        : [...change(REL, 'I do not know yet.', 'She knows.'), 'end'],
      questions: call.agent === 'claude' ? ['doubt s2c1', 'from ms-the-salt-assize/01', 'words', LAW, 'why', 'Nobody spoke.', 'end'] : ['end'],
      answers: ['keep s2c1', 'She read it.', 'end'],
    })[stepOf(call)] }), { p } = a;
    await p.waitForSelector('.ns-work:not([hidden])');
    await p.keyboard.press('Alt+k');
    await a.press('.thr-together');
    await p.fill('.thr-ask', 'Clarify the note and chapter 1.');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.thr-dispute');
    await a.press('.nc-work .thr-name');
    equal(await p.textContent('.thr-count'), '1 change · 1 to decide', 'one of each');
    await a.press('.thr-decide');
    await p.waitForSelector('.nc-work .thr-dispute button:focus');
    await a.press('.thr-dispute .thr-act >> text=Leave it');
    await p.waitForSelector('.thr-dispute', { state: 'detached' });
    await a.press('.nc-work .thr-name');
    equal(await p.textContent('.thr.short .thr-act'), '1 change', 'only the change remains');
  }),
  () => check('asked together: what it may cost stands there, each share is a ply in its ink, and what they dispute waits for you', async () => {
    const gates = { works: held(), questions: held() }, a = await open({ answer: work(gates) }), { p } = a; await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-with button'); await p.waitForSelector('.thr-together'); equal([await p.locator('.thr-calls').count(), await p.locator('.thr-who [role=radio]').count()], [0, 2], 'one of them, as ever');
    await a.press('.thr-together'); await p.waitForSelector('.thr-calls'); equal([await p.textContent('.thr-calls'), await p.locator('.thr-who [role=checkbox][aria-checked=true]').count()], ['at most 7 calls', 2], 'both'); await a.press('.thr-who [data-agent=codex]'); equal(await p.locator('.thr-who [role=radio][aria-checked=true]').getAttribute('data-agent'), 'claude', 'one left works alone');
    equal(await p.getAttribute('.thr-together', 'aria-checked'), 'false', 'Team is off');
    equal(await p.locator('.thr-calls').count(), 0, 'no team cost');
    await a.press('.thr-together'); await p.waitForFunction(() => document.querySelector('.thr-calls') && document.querySelectorAll('.thr-who [aria-checked=true]').length === 3);
    await p.fill('.thr-ask', 'Clarify what she knows.'); await p.press('.thr-ask', 'Enter'); await p.waitForSelector('.ply.is-todo >> nth=1', { state: 'attached' }); equal(await p.locator('.thr-plies .ply-what').allTextContents(), ['Claude Code Chapter 1: what she counted.', 'Codex Chapter 2, and the page on Ines.'], 'who does what'); equal(a.record().agents, ['claude', 'codex'], 'asked of both');
    gates.works.go(); await p.waitForSelector('.ply.is-worked .ply-other', { state: 'attached' }); ok(!a.text(1).includes('twice'), 'nothing is written while they question it'); gates.questions.go(); await p.waitForSelector('.thr[data-state=done]', { state: 'attached' });
    await within(async () => (await p.locator('.writing-page .ed-hand[data-agent=claude]').allTextContents()).join('').includes('twice') || (await p.locator('.thr-knot[data-agent=claude]').count()) === 1, 'in its ink'); ok(a.text(1).includes('baskets twice') && a.ines().includes('read the line'), 'what held is in'); ok(a.text(2).includes('could not have said why'), 'what they dispute is not');
    await p.keyboard.press('Alt+k');
    await p.waitForSelector('.thr-decide');
    equal(await p.textContent('.thr-count'), '2 changes · 1 to decide', 'the disputed change is separate');
    await p.press('.thr-decide', 'Enter');
    await p.waitForSelector('.thr-dispute button:focus');
    const d = await p.textContent('.thr-dispute'); ok(d.includes('Then she would have asked.') && d.includes(LAW) && d.includes('She hides it.') && d.includes('Claude Code'), 'both sides, and the words: ' + d); equal(await p.locator('.thr-dispute .ply-cross path').count(), 3, 'their threads cross'); equal(await p.locator('.thr-sheet').count(), 1, 'the note hangs from the thread'); equal(await p.getAttribute('.thr-sheet', 'data-agent'), 'codex', 'in the ink of who wrote it');
    await a.press('.thr-dispute .thr-act >> text=Put it in'); await within(() => a.text(2).includes('Ines knew why.'), 'one press'); await p.waitForSelector('.thr-dispute', { state: 'detached' }); await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr.short .thr-now'); equal(await p.locator('.thr-decide').count(), 0, 'nothing to decide'); equal(await p.evaluate(() => [...document.querySelectorAll('.thr.short .thr-now .mk-name')].map((x) => [x.dataset.agent, x.textContent].join())), ['claude,Claude Code', 'codex,Codex'], 'as a line too, each in its own ink'); await p.keyboard.press('Escape'); await a.press('.thr-act >> text=Step back'); await within(() => !a.text(1).includes('twice') && !a.text(2).includes('knew why') && a.ines().includes('I do not know yet.'), 'and all of it back');
  }),
  () => check('Team stays chosen for the next time, a name at the beginning asks one alone, and a note has two inks', async () => {
    const a = await open({ at: INES, ready: (p) => p.waitForSelector('.sheet .md-block'), answer: async (call) => (stepOf(call) === 'divides' ? ['share Claude Code', 'The first words.', 'share Codex', 'The last.', 'end'] : stepOf(call) === 'works' ? [...(call.agent === 'claude' ? change(REL, 'Keeper of the tally.', 'She keeps the tally.') : change(REL, 'I do not know yet.', 'She has read the line.')), 'end'] : ['end']) }), { p } = a; await p.waitForSelector('.ns-work:not([hidden])');
    await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-with button'); await p.getByRole('switch', { name: 'Team', exact: true }).click(); await p.fill('.thr-ask', 'Say more.'); await p.press('.thr-ask', 'Enter'); await p.waitForSelector('.nc-work .thr[data-state=done]'); const ink = (who) => p.evaluate((who) => [...(CSS.highlights.get('hand-' + who) || [])].map(String).join('|'), who); await within(async () => (await ink('claude')).includes('She keeps') && (await ink('codex')).includes('read the line'), 'each in its own');
    await p.hover('.nc-work .thr'); await p.click('.nc-work .thr-close'); await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-together[aria-checked=true]'); await p.fill('.thr-ask', '@codex Say less.'); await p.waitForSelector('.thr-together[aria-checked=false]'); equal(await p.textContent('.thr-who [aria-checked=true]'), 'Codex', 'one alone'); await p.press('.thr-ask', 'Enter'); await within(() => { try { return a.record(2).state === 'done'; } catch { return false; } }, 'asked'); equal([a.record(2).agent, a.record(2).agents], ['codex', undefined], 'of Codex only');
  }),
  () => check('chosen together, what it may cost is said also when the agents are known before the novel is read', async () => {
    const a = await open({ answer: work() }), { p } = a, asked = []; await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-with button'); await a.press('.thr-together'); await p.waitForSelector('.thr-calls'); await p.fill('.thr-ask', 'Tighten the argument.'); await p.press('.thr-ask', 'Enter'); await p.waitForSelector('.thr[data-state=done]', { state: 'attached' });
    let go, begun; const read = new Promise((r) => { go = r; }), wanted = new Promise((r) => { begun = r; }); await p.route('**/asked/plan', async (r) => { asked.push(r.request().postDataJSON()); begun(); await read; await r.continue(); }); await p.route('**/api/agents', async (r) => { await wanted; await r.fallback(); });
    await a.go(true); await p.waitForFunction(() => window.AX?.state.page?.view); await p.click('.writing-page .cm-line:has-text("The carts stood ready")'); await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-together'); await a.press('.thr-together'); await p.waitForSelector('.thr-together[aria-checked=true]'); equal(await p.locator('.thr-calls').count(), 0, 'not yet'); go(); await within(async () => (await p.locator('.thr-calls').allTextContents()).join() === 'at most 7 calls', 'said without another press'); const { guess, agents } = asked.at(-1); equal([guess, agents], [true, ['claude', 'codex']], 'and what you point at is still guessed');
  }),
  () => check('two who changed the same words both have their say, and a note that was to go stays when you have written in it', async () => {
    const TALLY = 'The Salt Assize/The tally.md'; let a = null; const file = () => path.join(a.dir, 'memory', 'notes', TALLY), said = async (call) => { const step = stepOf(call); if (step === 'works' && call.agent === 'claude') fs.writeFileSync(file(), 'Nineteen pans.\n\nKeep this.\n'); return step === 'divides' ? ['share Claude Code', 'Chapter 2.', 'share Codex', 'Chapter 2 once more.', 'end'] : step === 'works' ? (call.agent === 'claude' ? [...change(2, 'Ines could not have said why.', 'Ines thought of the scale.', 'It weighs on her.'), 'gone note:' + TALLY, 'end'] : [...change(2, 'Ines could not have said why.', 'Ines knew why.', 'She has read it.'), 'end']) : ['end']; };
    a = await open({ more: { 'The tally.md': 'Nineteen pans.\n' }, answer: said }); const { p } = a; await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-together'); await a.press('.thr-together'); await p.fill('.thr-ask', 'Make it hold, and tidy the notes.'); await p.press('.thr-ask', 'Enter'); await p.waitForSelector('.thr[data-state=done]', { state: 'attached' });
    const d = await p.textContent('.thr-dispute'); ok(['It weighs on her.', 'thought of the scale', 'She has read it.', 'knew why'].every((x) => d.includes(x)), 'both sides: ' + d); ok(a.text(2).includes('Ines knew why.'), 'one is in'); equal(await p.textContent('.thr-gone'), 'The tally stays: you have written in it since. Let it go', 'it is told'); ok(fs.existsSync(file()), 'and is there');
    if (process.env.LOOK) for (const w of process.env.LOOK_IN.split(' ')) { const [t, l] = w.split('.'); await p.evaluate(([t, l]) => { AX.userSetTheme(t); document.documentElement.dataset.light = l; }, [t, l]); await p.waitForTimeout(2200); await p.screenshot({ path: `${process.env.LOOK}/${w}.png` }); }
    await a.press('.thr-dispute .thr-act >> text=Put it in'); await within(() => a.text(2).includes('thought of the scale'), 'one press'); await p.waitForSelector('.thr-dispute', { state: 'detached' }); await a.press('.thr-gone .thr-act'); await within(() => !fs.existsSync(file()), 'and this lets it go'); await a.press('.thr-act >> text=Step back'); await within(() => a.text(2).includes('could not have said why') && fs.existsSync(file()), 'all of it back');
  }),
  () => check('what they dispute in a chapter that has no words yet is asked of you once, and one press puts it in', async () => {
    const a = await open({ texts: [ONE, TWO, ''], answer: async (call) => ({ divides: ['share Claude Code', 'Chapter 3: how it begins.', 'end'], works: [...change(3, '', 'She slept.', 'It begins so.'), 'end'], questions: ['doubt s1c1', 'from ms-the-salt-assize/01', 'words', LAW, 'why', 'She would not sleep.', 'end'], answers: ['keep s1c1', 'She must.', 'end'] })[stepOf(call)] }), { p } = a;
    await p.keyboard.press('Alt+k'); await p.waitForSelector('.thr-with button'); await a.press('.thr-together'); await p.waitForSelector('.thr-calls'); await p.fill('.thr-ask', 'Write how it begins.'); await p.press('.thr-ask', 'Enter'); await p.waitForSelector('.thr-dispute', { state: 'attached' });
    equal((await p.locator('.thr .thr-act').allTextContents()).filter((t) => t === 'Put it in').length, 1, 'once'); await a.press('.thr-dispute .thr-act >> text=Put it in'); await within(() => a.text(3).includes('She slept.'), 'it is in'); await p.waitForSelector('.thr-dispute', { state: 'detached' });
  }),
];
await run(checks);
