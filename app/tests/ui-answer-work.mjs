import { equal, ok } from './helpers/bare.mjs';
import { INES, MS, TWO, stage } from './helpers/team.mjs';

const { open, run, check } = await stage('alex-answer-work-');
const answer = ({ prompt }) => prompt.includes('@@') ? ['say', 'I did it.', 'end'] : ['Count the baskets twice.'];
const studio = () => open({ answer, ready: p => p.waitForFunction(() => window.AX?.state.page?.view) });
const primary = p => p.textContent('.thr-form .primary');
const field = async p => {
  await p.click('#ask');
  await p.waitForSelector('.thr-with button');
};

await run([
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
    await field(p);
    equal(await primary(p), 'Answer', 'the last choice');
    await p.fill('.thr-ask', 'And at the crossing?');
    await p.press('.thr-ask', 'Enter');
    await p.waitForSelector('.dl-work');
  }),
  () => check('Ask in a project note starts with Answer and remembers Work', async () => {
    const a = await open({ answer, at: INES, ready: p => p.waitForSelector('.ns-work:not([hidden])') }), { p } = a;
    await field(p);
    equal(await primary(p), 'Answer', 'notes start with Answer');
    await p.fill('.thr-ask', 'Keep the plan.');
    await p.click('.thr-go:text-is("Work")');
    await p.waitForSelector('.thr[data-state=done]');
    equal(a.record().about.path, 'The Salt Assize/People/Ines.md', 'that note');
    await field(p);
    equal(await primary(p), 'Work', 'last choice on a note');
  }),
  () => check('a closed chapter cannot offer Work', async () => {
    const { p } = await studio();
    await p.evaluate(async ref => {
      await fetch('/api/privacy/exclusions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref }) });
    }, MS);
    await p.route('**/asked/plan', route => route.fulfill({ status: 403, json: { error: 'Private.' } }));
    await p.click('#ask');
    await p.waitForSelector('.thr-notice:not([hidden])');
    equal(await p.isVisible('.thr-go:text-is("Work")'), false, 'no Work');
    equal(await primary(p), 'Answer', 'only Answer');
  }),
]);
