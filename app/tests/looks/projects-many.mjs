// Libraries of one, three, twelve and forty works for All projects: novels, essays, papers, planned chapters, two that rest
// and a letter with remarks on the one you wrote in last. projects-1.mjs, -3, -12 and -40 make each.
//   node scripts/look-on-github.mjs studio/projects proof night 1280x800 1920x1080 2560x1440 empty do=tests/looks/projects-12.mjs
import fs from 'node:fs';
import path from 'node:path';
import { placeIn } from '../../server/readers/material.mjs';

const BEATS = ['Wait.', 'The furnace cooled slowly.', 'There were eight.', 'Cold iron remembers every blow.', 'I listened at the vent until the dust settled.',
  'Nobody touched the brass key beside the lintel until the rain stopped drumming on the lead roof.',
  'Along the lower quay the timber barges lay heeled in the grey mud, their tarred ribs glistening under a low sky that smelled of wet coal and salt.',
  'Three men stood near the gate with lanterns turned down, speaking in half-sentences that broke off whenever the wind swung round.',
  'By evening the clerk had copied every weight twice into the damp foolscap.', 'He counted the rivets from the bottom up.'];
const TITLES = ['The Salt Road', 'Notes on Slow Reading', 'Winter Ferry', 'The Glassmaker’s Daughter', 'Fenland Law', 'A Grammar of Tides', 'Letters from the Mole', 'The Second Tally', 'On Margins', 'Lime and Ash', 'The Night Court', 'Porto Vale', 'Eleven Days', 'Cinder Wharf', 'What the Clerk Kept', 'The Eighth Vent'];
const CHAPTERS = ['Low water', 'The harbour ledger', 'Breakwater', 'White ground', 'The tally', 'Spring tide', 'The ironmaster', 'Two barges', 'Night watch', 'Winter bell'];
const SHAPES = [[14, 'novel'], [3, 'essay'], [6, 'novel'], [24, 'novel'], [2, 'paper'], [9, 'stories'], [1, 'essay'], [40, 'novel']];
const nn = (n) => String(n).padStart(2, '0');

const prose = (seed, sentences) => {
  const paras = [];
  for (let i = 0; i < sentences; i += 5) paras.push(Array.from({ length: Math.min(5, sentences - i) }, (_, j) => BEATS[(seed * 7 + i * 3 + j * (1 + seed % 3)) % BEATS.length]).join(' '));
  return paras.join('\n\n') + '\n';
};
const put = (dir, rel, body, ago) => {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body, null, 2) + '\n');
  const when = new Date(Date.now() - ago * 86_400_000);
  fs.utimesSync(file, when, when);
};
const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

export function library(count) {
  const prepare = async (dir) => {
    const resting = count > 2 ? 2 : 0;
    for (let p = 0; p < count + resting; p++) {
      const id = `ms-look-${nn(p)}`, [many, kind] = SHAPES[p % SHAPES.length], ago = p < count ? p : 70 + p;
      const title = TITLES[p % TITLES.length] + (p < TITLES.length ? '' : `, ${['II', 'III', 'IV'][Math.floor(p / TITLES.length) - 1]}`);
      const planned = many > 5 ? 2 : many > 2 ? 1 : 0;
      const chapters = Array.from({ length: many }, (_, i) => ({ id: `${id}/${nn(i + 1)}`, n: i + 1, title: CHAPTERS[(i + p) % CHAPTERS.length], file: `${nn(i + 1)}-chapter.md`, lastEdited: day(ago) }));
      let last = '';
      for (const [i, c] of chapters.entries()) {
        const text = i < many - planned ? prose(p * 11 + i, 30 + ((p * 5 + i * 37) % 90)) : '';
        if (text) last = text;
        put(dir, `manuscripts/${id}/${c.file}`, text, ago + (many - i) / 1000);
      }
      put(dir, `manuscripts/${id}/manuscript.json`, { id, title, kind, ...(p >= count && { stage: p % 2 ? 'finished' : 'resting' }), started: day(200), lastEdited: day(ago), chapters }, ago);
      if (p === 0) {
        const remarks = [2, 5, 8].filter((n) => n <= many - planned).map((n, i) => {
          const raw = fs.readFileSync(path.join(dir, `manuscripts/${id}/${chapters[n - 1].file}`), 'utf8');
          return { id: `r${i + 1}`, kind: 'fails', state: 'open', says: 'The counting stops too soon.', n, place: placeIn(raw, { from: raw.length >> 1, to: raw.length }, 'slowly') };
        });
        put(dir, `manuscripts/${id}/letters/l-${day(1)}-7f3a9c.json`, { id: `l-${day(1)}-7f3a9c`, date: day(1), at: new Date().toISOString(), ended: new Date().toISOString(), agent: 'claude', state: 'done', about: { chapters: [2, 5, 8] }, cold: false, seen: true, letter: 'The river is in this chapter from the first page.', read: {}, reading: { remarks, laws: [], dropped: [] } }, 1);
      }
    }
  };
  const ready = async ({ page }) => {
    await page.waitForSelector(count > 1 || count === 0 ? '.page.studio-projects .sp-item[data-drawn="strokes"]' : '.page.studio-front .sf-title', { timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(600);
  };
  return { prepare, ready };
}
