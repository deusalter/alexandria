// Writing a margin note by keyboard: the caret is where you left it after Search or the note's button, and Escape leaves you on
// the sentence the note is written at.
import { openReader, equal, ok } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const sizes = [[1280, 800, 't-moby-dick-4'], [700, 800, 't-moby-dick-5']];
for (const [w, h, chapter] of sizes) {
  const p = await t.page('#reader/' + chapter, { w, h });
  const words = () => p.evaluate(() => document.activeElement?.matches('.nt') ? document.activeElement.textContent : null);
  const inNote = () => p.waitForFunction(() => document.activeElement?.matches('.nt'));
  await t.runner.check(`${w}x${h}: the caret stays through Search and the note's button, and Escape goes to the sentence`, async () => {
    await p.waitForSelector('.page [data-block]');
    await p.keyboard.press('j'); await p.keyboard.press('j');
    await p.keyboard.press('n'); await inNote();
    await p.keyboard.type('alpha');
    await p.keyboard.press('Control+k');
    await p.waitForFunction(() => !document.activeElement?.matches('.nt'));
    await p.keyboard.press('Escape'); await inNote();
    await p.keyboard.type(' GAMMA');
    equal(await words(), 'alpha GAMMA', 'after Search');
    for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowLeft');
    await p.keyboard.press('Tab');
    await p.waitForFunction(() => document.activeElement?.matches('button'));
    await p.keyboard.press('Shift+Tab'); await inNote();
    await p.keyboard.type(' DELTA');
    equal(await words(), 'alpha DELTA GAMMA', 'after the button');
    await p.keyboard.press('Escape');
    // The sentence is the mark whose note holds these words. (The note's id changes once it is saved.)
    const onSentence = () => { const a = document.activeElement; return !!a?.matches('mark[data-a]') && [...document.querySelectorAll('.nt')].some((n) => n.textContent === 'alpha DELTA GAMMA' && n.closest('[data-a]').dataset.a === a.dataset.a.split(' ')[0]); };
    await p.waitForFunction(onSentence);
    await p.waitForTimeout(1200);   // the save and the laying out that follow must not take the focus away
    ok(await p.evaluate(onSentence), 'the focus stays on the sentence');
  });
}
await t.finish();
