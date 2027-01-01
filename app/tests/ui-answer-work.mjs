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
  () => check('quick Enter waits for the Studio plan and still means Work', async () => {
    const a = await studio(), { p } = a, wait = held();
    await p.route('**/asked/plan', async r => { await wait.wait(); await r.continue(); });
    await nav.clickHead(p, '#ask');
    await p.fill('.thr-ask', 'Count all the carts.');
    await p.press('.thr-ask', 'Enter');
    wait.go();
    await p.waitForSelector('.thr[data-state=done]');
    equal(a.record().ask, 'Count all the carts.', 'one job');
    equal(a.said.seen.length, 1, 'only Work');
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
    equal(await primary(p), 'Work', 'Studio starts with Work');
    await p.fill('.thr-ask', 'Why does the tally matter?');
    await p.click('.thr-answer');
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
  () => check('the foot and top use the same choice on return', async () => {
    const { p } = await studio();
    await p.click('.read-foot button:text-is("Ask")');
    await p.fill('.thr-ask', 'How late is it?');
    await p.click('.thr-answer');
    await p.waitForSelector('.dl-work');
    await p.click('.dl-close');
    await teamLastTime(p);
    await field(p);
    equal(await primary(p), 'Answer', 'the last choice');
    await p.fill('.thr-ask', 'And at the crossing?');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.dl-work');
  }),
  () => check('Ask in a project note starts with Answer and remembers Work', async () => {
    const a = await open({ answer, at: INES, ready: p => p.waitForSelector('.ns-work:not([hidden])') }), { p } = a;
    await teamLastTime(p);
    await field(p);
    equal(await primary(p), 'Answer', 'notes start with Answer');
    await p.fill('.thr-ask', 'Keep the plan.');
    await p.click('.thr-go:text-is("Work")');
    await p.waitForSelector('.thr[data-state=done]');
    equal(a.record().about.path, 'The Salt Assize/People/Ines.md', 'that note');
    await field(p);
    equal(await primary(p), 'Work', 'last choice on a note');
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
  () => check('a closed chapter cannot offer Work', async () => {
    const { p } = await studio();
    await p.evaluate(async ref => {
      const { api } = await import('/ui/js/archive.js');
      await api('POST', '/api/privacy/exclusions', { ref, label: 'The Salt Assize' });
    }, MS);
    await nav.clickHead(p, '#ask');
    await p.waitForSelector('.thr-notice:not([hidden])');
    equal(await p.isVisible('.thr-go:text-is("Work")'), false, 'no Work');
    equal(await primary(p), 'Answer', 'only Answer');
  }),
]);
