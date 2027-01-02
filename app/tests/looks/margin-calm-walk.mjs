import fs from 'node:fs';
import path from 'node:path';

// Look script for Items C, D, and E across Proof night, Mordant day, and Legenda night at 1920x1080 and 1280x800:
//   1. Short Ask answer in leaf (single next action + More, quieter knows receipt)
//   2. Resting Explain + Ask cards in the margin on the same sentence (question first, short 2-3 lines, calm spread)
//   3. Scrolled view showing unfolded Question -> Agent -> Answer margin card
export default async ({ page, shot, dir }) => {
  await page.route('**/api/agents', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
        { id: 'codex', installed: true, signedIn: true, version: '0.180.0' },
        { id: 'antigravity', installed: false, signedIn: false, version: null },
      ]),
    }),
  );
  let n = 0;
  await page.route('**/api/summon', (route) => {
    n += 1;
    const b = route.request().postDataJSON?.() || {};
    const isExplain = b.mode === 'explain' || b.kind === 'explain' || Boolean(b.explain);
    const text = isExplain
      ? 'Ishmael goes to sea whenever his spirits darken, calling the feeling “a damp, drizzly November in my soul” — an inward season he cures by shipping out.'
      : 'He treats a sea voyage as a plain remedy for melancholy, preferring the open ocean to standing gloomily outside coffin shops and following funerals through the city.';
    const knows = { summary: 'this page, 1 earlier question, the story so far', items: [] };
    const turn = {
      id: `t-calm-${n}`,
      by: b.agent || 'claude',
      text,
      status: 'done',
      route: { tier: 'quick', strongerModel: 'opus', strongerLabel: 'Opus' },
      knows,
    };
    const prompt = b.prompt || (isExplain ? 'Explain this passage' : 'Why does he call it November in his soul?');
    const thread = {
      id: `s-calm-${n}`,
      date: new Date().toLocaleDateString('sv'),
      ...(isExplain ? { kind: 'explain', explain: { depth: 'brief', wholePage: false } } : {}),
      agent: b.agent || 'claude',
      anchor: b.anchor || {},
      prompt,
      response: [text],
      turns: [{ id: `q-calm-${n}`, by: 'you', text: prompt, status: 'done' }, turn],
      followups: [],
      residue: { gloss: '', crossrefs: [], memory: [] },
    };
    if (dir) {
      const sumDir = path.join(dir, 'summons');
      fs.mkdirSync(sumDir, { recursive: true });
      fs.writeFileSync(path.join(sumDir, `${thread.id}.json`), JSON.stringify(thread, null, 2));
    }
    const sse = [
      `event: started\ndata: ${JSON.stringify({ threadId: thread.id, turnId: turn.id, agent: thread.agent })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ thread, turn, knows })}\n\n`,
    ].join('');
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  await page.waitForSelector('.book .blk');
  await page.evaluate(() => { window.AX?.store?.set('agents.yours', ['claude', 'codex']); });
  if (!(await page.locator('.book.turned.spread').count())) {
    await page.click('.read-foot button:text-is("Pages")');
    await page.waitForSelector('.book.turned.spread');
  }
  await page.evaluate(() => document.fonts.ready);

  // 1. Short Ask answer open in the leaf (Item E: 1 next action + More, quiet knows receipt).
  await page.keyboard.press('j');
  await page.keyboard.press('a');
  await page.waitForSelector('.dl-leaf .dl-line:focus');
  await page.locator('.dl-leaf .dl-line').fill('Why does he call it November in his soul?');
  await page.locator('.dl-leaf .dl-line').press('Enter');
  await page.waitForSelector('.dl-leaf .dl-knows-toggle');
  await page.waitForTimeout(160);
  await shot('1-ask-leaf-short');

  // 2. Close Ask, then Explain the same spread and close it -> two calm short resting cards in the margin (Items C & D).
  await page.keyboard.press('Escape');
  await page.waitForSelector('.dl-leaf', { state: 'detached' });
  await page.keyboard.press('e');
  await page.waitForSelector('.ex-leaf .ex-turn');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.ex-leaf', { state: 'detached' });
  await page.waitForTimeout(160);
  await shot('2-resting-margin-both');

  // 3. Switch to scrolled view -> unfolded Ask margin card reads Question -> Agent -> short 2-line Answer.
  await page.click('.read-foot button:text-is("Pages")');
  await page.waitForSelector('.book.scrolled .blk');
  await page.waitForTimeout(160);
  await shot('3-scrolled-margin-order');
};
