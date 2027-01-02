// What ui-pictures-again, -another and -failed share: painting one while you do something else, going away and coming back, and wearing it.
import { MADE, picturesSuite } from './pictures.mjs';
import { nav } from '../ui-harness.mjs';

export const LONG = {
  ...MADE,
  title: 'What the Lamp Leaves on the Water When the Last Boat Has Gone Out Past the Bar',
  reason: 'A long line of light lies on the harbour, and everything you wrote lies on it as the boats do, '.repeat(3).slice(0, 298) + '.',
};

/** checks(t) does the checks. */
export const againSuite = checks => picturesSuite(async t => {
  const { page, asked, says, red } = t;
  /** To the blank sheet, and what it is to be like. */
  const wishes = async words => {
    await page.keyboard.press('Home');
    await page.waitForSelector('.sh-blank[data-here]');
    if (words != null) await page.fill('.sh-blank input.sh-title', words);
  };
  let allowed = false; // to send it the graph
  /** Claude Code paints one, with nothing to mend. */
  const paints = async (composition, meanwhile = async () => {}) => {
    const n = await page.evaluate(() => window.asked.length);
    await wishes();
    await page.locator('.sh-blank .choice >> text=Cloisonné').click();
    await page.click('.sh-who button[data-agent=claude]');
    if (!allowed) await page.click('.sh-blank >> text=Send it');
    allowed = true;
    await asked(n + 1);
    await meanwhile();
    if (!composition) return says('error', { message: 'Claude Code has reached its limit.' });
    await says('done', { composition });
    await asked(n + 2);
    await says('done', { done: true });
  };
  const library = async () => {
    await nav.place(page, '#library');
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
  };
  const back = async () => {
    await page.evaluate(() => (location.hash = '#graph/pictures'));
    await page.waitForSelector('.pictures[data-ready]');
  };

  /** Puts on the one before you. Resolves with how red your graph is then. */
  const wears = async () => {
    await page.waitForTimeout(760); // a key soon after another is taken for typing
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#graph');
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=cloisonne]');
    await page.waitForTimeout(700); // the picture that stood there until then has gone
    return red();
  };
  await checks({ ...t, wishes, paints, library, back, wears });
});
