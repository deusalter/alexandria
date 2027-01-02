import fs from 'node:fs';
import { createSampleEpub, nav } from './ui-harness.mjs';
import { equal, ok } from './helpers/bare.mjs';
import { held, INES, MS, TWO, stage } from './helpers/team.mjs';

const { open, run, check } = await stage('alex-answer-work-');
const answer = ({ prompt }) => prompt.includes('@@') ? ['say', 'I did it.', 'end'] : ['Count the baskets twice.'];
const studio = () => open({ answer, ready: p => p.waitForFunction(() => window.AX?.state.page?.view) });
const primary = p => p.textContent('.thr-form .thr-primary');
const field = async p => {
  await nav.clickHead(p, '#ask');
  await p.waitForSelector('.thr-with button');
};

const teamLastTime = p => p.evaluate(async () => {
  const { store } = await import('/ui/js/store.js');
  store.set('askedTogether', true);
});

await run([
  () => check('quick Enter on an edit request waits for the Studio plan and means Work; a plain question goes to Answer at once', async () => {
    const a = await studio(), { p } = a, wait = held();
    await p.route('**/asked/plan', async r => { await wait.wait(); await r.continue(); });
    await nav.clickHead(p, '#ask');
    equal(await primary(p), 'Answer', 'Studio opens on Answer, not Work');
    equal(await p.isVisible('.thr-mode'), false, 'Change it / Show me first stays hidden on open');
    await p.fill('.thr-ask', 'What is Bram hiding?');
    equal(await primary(p), 'Answer', 'plain question keeps Answer primary');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.dl-work');
    equal(a.text(2), TWO, 'plain question never touches the chapter');
    equal(a.said.seen.length, 1, 'answered read-only');
    await p.click('.dl-close');

    await nav.clickHead(p, '#ask');
    await p.fill('.thr-ask', 'Tighten the opening sentence.');
    equal(await primary(p), 'Work', 'edit request switches Enter to Work');
    await p.press('.thr-ask', 'Enter');
    wait.go();
    await p.waitForSelector('.thr[data-state=done]');
    equal(a.record().ask, 'Tighten the opening sentence.', 'one Work job');
    equal(a.said.seen.length, 2, 'sent once as Work');
  }),
  () => check('a copied question is still subject to what you closed', async () => {
    const a = await studio(), { p } = a;
    await field(p);
    await p.fill('.thr-ask', 'What does note:Diary/Today.md mean?');
    await p.click('.thr-answer');
    await p.waitForSelector('.dl-work');
    await p.evaluate(async () => {
      const { api } = await import('/ui/js/archive.js');
      await api('POST', '/api/privacy/exclusions', { ref: 'note:Diary/Today.md', label: 'Today' });
    });
    await p.click('.dl-work');
    await p.waitForSelector('.dl-notice:has-text("private")');
    equal(a.said.seen.length, 1, 'the question stays here');
  }),
  () => check('a passage made private after the answer is never repeated in Work', async () => {
    const a = await studio(), { p } = a;
    await field(p);
    await p.fill('.thr-ask', 'How did the keeper mark the carts?');
    await p.click('.thr-answer');
    await p.click('.dl-work');
    await p.waitForSelector('.thr-with button');
    fs.writeFileSync(a.note('People/Ines.md'), 'Keeper of the tally.\n\n%% Count the baskets twice. %%\n');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.thr-notice:has-text("not for agents")');
    equal(a.said.seen.length, 1, 'nothing went');
  }),
  () => check('Answer leaves the passage alone. Work on this brings the exchange back to it', async () => {
    const a = await studio(), { p } = a;
    await p.evaluate(() => {
      const v = AX.state.page.view, words = 'The horse ate a hat.', anchor = v.state.doc.toString().indexOf(words);
      v.dispatch({ selection: { anchor, head: anchor + words.length }, scrollIntoView: true });
      v.focus();
    });
    await field(p);
    equal(await primary(p), 'Answer', 'Studio opens on Answer');
    equal(await p.isVisible('.thr-mode'), false, 'Change it stays hidden until a change is asked');
    await p.fill('.thr-ask', 'Why does the tally matter?');
    equal(await primary(p), 'Answer', 'question keeps Answer on Enter');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.dl-work');
    equal(a.text(2), TWO, 'the text stands');
    equal(a.said.seen.length, 1, 'one answer');
    ok(a.said.seen[0].prompt.includes('The horse ate a hat.'), 'passage in the question');
    await p.click('.dl-work');
    await p.waitForSelector('.thr-with button');
    const words = await p.inputValue('.thr-ask');
    for (const part of ['Why does the tally matter?', 'Count the baskets twice.', 'The horse ate a hat.']) ok(words.includes(part), part);
    equal(a.said.seen.length, 1, 'still a draft');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.thr[data-state=done]');
    equal(a.record().about.part.words, 'The horse ate a hat.', 'same place');
    ok(a.record().source.replyToTurnId, 'the earlier reply is recorded');
  }),
  () => check('words decide between Answer and Work in both foot and top Ask, never stuck on Work', async () => {
    const a = await studio(), { p } = a;
    await p.click('.read-foot button:text-is("Ask")');
    await p.waitForSelector('.thr-with button');
    equal(await primary(p), 'Answer', 'foot Ask opens on Answer');
    await p.fill('.thr-ask', 'Tighten the crossing line.');
    equal(await primary(p), 'Work', 'edit words flip primary to Work');
    equal(await p.isVisible('.thr-mode'), true, 'Change it / Show me first appears for Work');
    equal(await p.getAttribute('.thr-mode .thr-direct', 'aria-checked'), 'true', 'direct change remains default for Work');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.thr[data-state=done]');
    await teamLastTime(p);
    await field(p);
    equal(await primary(p), 'Answer', 'next Ask opens back on Answer, never stuck on Work or Team');
    equal(await p.isVisible('.thr-mode'), false, 'Change it hidden again on open');
    await p.fill('.thr-ask', 'What is Bram hiding?');
    equal(await primary(p), 'Answer', 'plain question stays Answer after a Work job');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.dl-work');
    equal(a.text(2), TWO, 'plain question leaves chapter untouched');
    await p.click('.dl-close');

    // A question beginning with a verb ("cut the last line or not?") or opinion ("Would you cut this line?") stays Answer.
    for (const q of ['cut the last line or not?', 'Would you cut this line?']) {
      await field(p);
      await p.fill('.thr-ask', q);
      equal(await primary(p), 'Answer', `${q} stays Answer`);
      equal(await p.isVisible('.thr-mode'), false, `Change it stays hidden for ${q}`);
      await p.press('.thr-ask', 'Enter');
      await p.waitForSelector('.dl-work');
      equal(a.text(2), TWO, `${q} leaves chapter untouched`);
      await p.click('.dl-close');
    }

    // With Team chosen, a plain question still goes out as Answer and never changes the chapter.
    await field(p);
    await p.click('.thr-together');
    await p.waitForSelector('.thr-together[aria-checked=true]');
    await p.fill('.thr-ask', 'What is Bram hiding?');
    equal(await primary(p), 'Answer', 'Team with a plain question keeps Answer primary');
    equal(await p.isVisible('.thr-mode'), false, 'Team with a plain question hides Change it');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.dl-work');
    equal(a.text(2), TWO, 'Team with a plain question leaves chapter untouched');
  }),
  () => check('Ask in a project note lets your words decide and keeps explicit Work click', async () => {
    const a = await open({ answer, at: INES, ready: p => p.waitForSelector('.ns-work:not([hidden])') }), { p } = a;
    await teamLastTime(p);
    await field(p);
    equal(await primary(p), 'Answer', 'notes start with Answer');
    await p.fill('.thr-ask', 'Keep the plan.');
    await p.click('.thr-go:text-is("Work")');
    await p.waitForSelector('.thr[data-state=done]');
    equal(a.record().about.path, 'The Salt Assize/People/Ines.md', 'that note');
    await field(p);
    equal(await primary(p), 'Answer', 'next Ask in a note still opens on Answer');
    await p.fill('.thr-ask', 'Update Ines with the tally.');
    equal(await primary(p), 'Work', 'edit request in a note flips Enter to Work');
  }),
  () => check('Reader brings a reply to the project as a draft and rechecks the book before sending', async () => {
    const a = await studio(), { p } = a;
    const book = await p.evaluate(async bytes => {
      const { api } = await import('/ui/js/archive.js');
      await api('POST', '/api/import', new Uint8Array(bytes), { raw: true, headers: { 'Content-Type': 'application/epub+zip', 'x-filename': 'one.epub' } });
      return location.href.split('#')[0];
    }, [...createSampleEpub()]);
    await p.goto(book + '#library');
    await p.reload();
    await p.waitForFunction(() => window.ALEXANDRIA?.texts.length);
    const [work, text] = await p.evaluate(() => [ALEXANDRIA.works[0].id, ALEXANDRIA.texts[0].id]);
    await p.goto(book + '#reader/' + text);
    await p.waitForSelector('.book [data-block]');
    await nav.clickHead(p, '#ask');
    equal(await p.textContent('.dl-send'), 'Ask', 'Ask in the Reader');
    await p.fill('.dl-line', 'How does this begin?');
    await p.press('.dl-line', 'Enter');
    await p.click('.dl-work');
    await p.waitForSelector('.thr-with button');
    const words = await p.inputValue('.thr-ask');
    ok(words.includes('How does this begin?') && words.includes('Count the baskets twice.') && words.includes('“'), 'question, answer and passage');
    ok(p.url().includes('#studio/' + MS), 'back in the project');
    await p.evaluate(async ref => {
      const { api } = await import('/ui/js/archive.js');
      await api('POST', '/api/privacy/exclusions', { ref, label: 'The Northern Soundings' });
    }, work);
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.thr-notice:has-text("private")');
    equal(a.said.seen.length, 1, 'nothing goes out again');
  }),
  () => check('a closed chapter cannot offer Work and clears Team choice when Answer is the only action', async () => {
    const { p } = await studio();
    await teamLastTime(p);
    await p.evaluate(async ref => {
      const { api } = await import('/ui/js/archive.js');
      await api('POST', '/api/privacy/exclusions', { ref, label: 'The Salt Assize' });
    }, MS);
    await nav.clickHead(p, '#ask');
    await p.waitForSelector('.thr-notice:not([hidden])');
    equal(await p.isVisible('.thr-go:text-is("Work")'), false, 'no Work');
    equal(await primary(p), 'Answer', 'only Answer');
    equal(await p.locator('.thr-asking .thr-together[aria-checked="true"]').count(), 0, 'Team switch not checked on Answer-only closed chapter');
  }),
  () => check('changing scope in Studio heading before Answer drops the original selected passage, and reopening keeps Work on this', async () => {
    const a = await studio(), { p } = a;
    await p.evaluate(() => {
      const v = AX.state.page.view, words = 'The horse ate a hat.', anchor = v.state.doc.toString().indexOf(words);
      v.dispatch({ selection: { anchor, head: anchor + words.length }, scrollIntoView: true });
      v.focus();
    });
    await field(p);
    // Broaden heading scope from the selected words to the whole novel before pressing Answer.
    await p.click('.thr-asking .thr-name');
    await p.locator('.thr-asking .thr-could button', { hasText: 'The Salt Assize' }).click();
    await p.fill('.thr-ask', 'Does the arc hold?');
    await p.click('.thr-answer');
    await p.waitForSelector('.dl-work');
    ok(!a.said.seen[0].prompt.includes('The horse ate a hat.'), 'broadened scope does not attach original selected passage');
    // Close and reopen the saved conversation from the Studio margin spot: Work on this must still be offered.
    await p.click('.dl-close');
    await p.reload();
    await p.waitForFunction(() => window.AX?.state.page?.view);
    const spot = p.locator('.said-spot').first();
    await spot.waitFor({ state: 'visible', timeout: 8000 });
    await spot.click();
    const replyBtn = p.locator('.gloss-toggle').first();
    await replyBtn.waitFor({ state: 'visible', timeout: 8000 });
    await replyBtn.click();
    await p.waitForSelector('.dl-work', { timeout: 5000 });
    await p.click('.dl-work');
    await p.waitForSelector('.thr-with button', { timeout: 5000 });
  }),
  () => check('Begins with refreshes Rules count on reopen and slow plan preserves a newly saved editing choice', async () => {
    const a = await studio(), { p } = a;
    fs.writeFileSync(a.note('StyleRule.md'), '# StyleRule\n\nKeep lines brisk.\n');
    await field(p);
    // 1. Open and close Begins with, add a project rule, reopen Begins with: updated count must show without toggling.
    await p.locator('.thr-asking .thr-with button').first().click();
    await p.waitForSelector('.thr-pick', { state: 'visible' });
    await p.locator('.thr-asking .thr-with button').first().click();
    await p.evaluate(async msId => {
      const { api } = await import('/ui/js/archive.js');
      await api('PUT', '/api/project-rules', { work: msId, path: 'The Salt Assize/StyleRule.md', mode: 'always' });
    }, MS);
    await p.locator('.thr-asking .thr-with button').first().click();
    await p.waitForFunction(() => /StyleRule|1\b/.test(document.querySelector('.thr-pick')?.innerText || ''), null, { timeout: 5000 });
    await p.locator('.thr-asking .thr-with button').first().click();

    // 2. Slow /asked/plan arriving after switching to Show me first must not overwrite the saved choice.
    await p.fill('.thr-ask', 'Tighten this paragraph.');
    await p.waitForSelector('.thr-mode:not([hidden])');
    const slowPlan = held();
    let heldOnce = false;
    await p.route('**/asked/plan', async r => {
      if (!heldOnce) { heldOnce = true; await slowPlan.wait(); }
      await r.continue();
    });
    await p.click('.thr-asking .thr-name');
    await p.locator('.thr-asking .thr-could button').first().click(); // triggers slow /asked/plan
    await p.click('.thr-mode .thr-first'); // saves showFirst: true while slow /asked/plan is in flight
    await p.waitForFunction(() => document.querySelector('.thr-mode .thr-first')?.getAttribute('aria-checked') === 'true');
    slowPlan.go();
    await p.waitForTimeout(250);
    equal(await p.getAttribute('.thr-mode .thr-first', 'aria-checked'), 'true', 'Show me first stays checked after slow plan arrives');
    await p.unroute('**/asked/plan');
  }),
  () => check('cancelling reading slip after switching agents restores the highlighted passage colour, and note margin stops redrawing when typing stops', async () => {
    const a = await studio(), { p } = a;
    const book = await p.evaluate(async bytes => {
      const { api } = await import('/ui/js/archive.js');
      await api('POST', '/api/import', new Uint8Array(bytes), { raw: true, headers: { 'Content-Type': 'application/epub+zip', 'x-filename': 'slip.epub' } });
      return location.href.split('#')[0];
    }, [...createSampleEpub()]);
    await p.goto(book + '#library');
    await p.reload();
    await p.waitForFunction(() => window.ALEXANDRIA?.texts.length);
    const text = await p.evaluate(() => ALEXANDRIA.texts[0].id);
    await p.goto(book + '#reader/' + text);
    await p.waitForSelector('.book [data-block]');
    // Select words and ask Claude
    await p.evaluate(() => {
      const b = document.querySelector('.book [data-block]');
      const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      const t = walk.nextNode();
      const r = document.createRange();
      r.setStart(t, 0); r.setEnd(t, Math.min(18, t.data.length));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    });
    await nav.clickHead(p, '#ask');
    await p.fill('.dl-line', 'What does this mean?');
    await p.press('.dl-line', 'Enter');
    const throughBtn = p.locator('.dlg button', { hasText: 'Look through the whole book' });
    await throughBtn.waitFor({ state: 'visible', timeout: 8000 });
    equal(await p.getAttribute('.book .asked', 'data-agent'), 'claude', 'initially marked for claude');
    // Open reading slip, switch to codex, then cancel -> highlight must return to claude.
    await throughBtn.click();
    await p.waitForSelector('.dl-who button[data-agent="codex"]');
    await p.click('.dl-who button[data-agent="codex"]');
    equal(await p.getAttribute('.book .asked', 'data-agent'), 'codex', 'recoloured for codex in slip');
    await p.locator('.dl-slip button', { hasText: 'Cancel' }).click();
    equal(await p.getAttribute('.book .asked', 'data-agent'), 'claude', 'restored to claude on cancel');

    // Linked note margin: 1x1 SVG excluded from occupied rects, and typing multiple paragraphs with a nearby note does not loop margin redraws.
    await p.route('**/api/connections/nearby-note', r => r.fulfill({ json: {
      item: { ref: 'note:The Salt Assize/World/The salt law.md', title: 'The salt law', terms: ['tally', 'harbor'], excerpt: 'The salt law holds for tally and harbor.' },
    } }));
    await p.goto(book + INES);
    await p.waitForSelector('.sheet');
    await p.click('.sheet p');
    await p.waitForSelector('.md-edit:focus');
    await p.keyboard.press('End');
    await p.keyboard.type('\n\nSecond paragraph with tally and harbor.\n\nThird paragraph.');
    await p.waitForSelector('.nearby-note', { timeout: 10000 });
    const checkMargin = await p.evaluate(async () => {
      const side = document.querySelector('.nt-side');
      const svgInTaken = [...side.querySelectorAll('.mg > :not(svg), :scope > :not(.mg, .nearby-note)')].some(el => el.tagName.toLowerCase() === 'svg');
      const svg = side.querySelector('.mg svg');
      let mutations = 0;
      const obs = svg ? new MutationObserver(() => mutations++) : null;
      if (obs) obs.observe(svg, { childList: true });
      await new Promise(r => setTimeout(r, 350));
      obs?.disconnect();
      return { svgInTaken, mutations };
    });
    equal(checkMargin.svgInTaken, false, '1x1 svg excluded from occupied margin rects');
    equal(checkMargin.mutations, 0, 'margin redraws stop once typing stops');
    await p.unroute('**/api/connections/nearby-note');
  }),
]);
