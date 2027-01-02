// A letter about a chapter, its remarks beside the pages, and what the book is after, for look-on-github.mjs:
//   node scripts/look-on-github.mjs studio/ms-many/letters studio/ms-many/letters/after studio/ms-many/home all night 1920x1080 do=tests/looks/letters.mjs
import fs from 'node:fs';
import path from 'node:path';
import { prepare as drafts } from './studio-front.mjs';
import { paragraphsOf, placeIn } from '../../server/readers/material.mjs';

const FIRST = 'The river is in this chapter from the first page, and nobody says so until the last line. You let the work do the listening: a knuckle held an inch from the collar, a flame gone flat against the glass. That is why I believed the counting.';
export async function prepare(dir) {
  await drafts(dir);
  const at = path.join(dir, 'manuscripts', 'ms-many'), { chapters } = JSON.parse(fs.readFileSync(path.join(at, 'manuscript.json'), 'utf8')), raw = fs.readFileSync(path.join(at, chapters[8].file), 'utf8'), pages = paragraphsOf(raw);
  const on = (words) => { const p = pages.find((x) => x.text.includes(words)); return { n: 9, place: placeIn(raw, p, words) }; };
  const moments = [['Nobody called the bell at six', 'struck', 'I began to wait for the bell here.'], ['He trusted numbers only when he had cut them himself', 'drifting', 'I was told what to think of him. I read on for the vents.'], ['There were eight', 'held', 'I had counted along, and I was wrong with everybody else.']].map(([words, state, says], i) => ({ id: `c${i + 1}`, state, says, ...on(words) }));
  const remarks = [['like breath held behind a hand', 'fails', 'The comparison arrives before the warmth has been felt. The hand in it belongs to nobody in this room.', 'It may be there to make the wall a body, which the chapter does want.'], ['Seven vents whispered along the brickwork', 'works', 'The count is made of sound and not of numbers. That is easy to lose in a revision.', ''], ['I knocked out the plug', 'more', 'The page leaves as the powder falls. What the draught brings up from below is still owed.', '']].map(([words, kind, says, against], i) => ({ id: `r${i + 1}`, kind, says, ...(against && { against }), rests: 'page', state: 'open', ...on(words) }));
  const day = new Date(Date.now() - 864e5).toISOString(), put = (file, x) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(x, null, 2)); };
  put(path.join(at, 'letters', 'l-2027-01-01-aaaaaa.json'), { id: 'l-2027-01-01-aaaaaa', agent: 'claude', about: { chapters: [9] }, ask: '', cold: false, date: day, at: day, ended: day, state: 'done', seen: false, made: 5, calls: 5, read: {}, talk: [], moments, account: { going_on: 'Somebody goes down to count the vents.', who: 'The founder’s child.', stays: 'The eighth vent.' },
    letter: `${FIRST}\n\nOne comparison I did not believe: “like breath held behind a hand”. Everything else in this cellar is touched before it is likened to anything.\n\nStay longer at the end. “I knocked out the plug” opens the thing the whole chapter has been walking towards, and two sentences later you have left.\n\nWhat does the draught smell of?`,
    reading: { bet: 'The chapter gives up alarm. It counts, and lets the count be wrong.', laws: [{ law: 'Nothing is likened to anything before it has been touched.' }], standing: 'Won.', chief: 'The end leaves too soon.', question: 'What does the draught smell of?', remarks, dropped: [] } });
  put(path.join(at, 'poetics.json'), { version: 1, entries: [{ id: 'm-00000001', kind: 'meant', by: 'you', date: day, says: 'The trade does the grieving. Nobody says what it felt like, only what it weighed.' }] });
}
export default async function ({ page }) {
  await page.waitForSelector('.lt-side > *, .sf-letter.lt-card, .writing-page .cm-content'); await page.evaluate(() => document.fonts.ready);
  if (!await page.locator('.writing-page .cm-content').count()) return;
  // Where you write (studio/ms-many/09): down to the words that were remarked on, and the first remark open.
  const near = page.locator('.margin.left > .lt-near:not([hidden]) .lt-r-says'); await page.mouse.move(960, 500);
  // They may come later than the page: then it is gone through once more.
  for (let i = 0; i < 120 && !await near.count(); i++) { if (i === 60) { await page.keyboard.press('Control+Home'); await page.evaluate(() => { for (const e of document.querySelectorAll('.cm-scroller')) e.scrollTop = 0; }); } await page.mouse.wheel(0, 400); await page.waitForTimeout(120); }
  if (await near.count()) { await near.first().click(); await page.mouse.move(960, 20); await page.waitForTimeout(600); }
}
