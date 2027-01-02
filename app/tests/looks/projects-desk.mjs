// Several projects in the Studio (the all-projects page) for Proof, Mordant, and Legenda (day/night, 1280x800 and 1920x1080).
import fs from 'node:fs';
import path from 'node:path';

const DAY = 86_400_000;
const isoDay = (ago) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);

function writeFile(dir, rel, body, mtimeAgoDays = 0) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof body === 'string' ? body : JSON.stringify(body, null, 2) + '\n');
  if (mtimeAgoDays > 0) {
    const t = new Date(Date.now() - mtimeAgoDays * DAY);
    fs.utimesSync(full, t, t);
  }
}

export async function prepare(dir) {
  // 1. Active novel (the one you were in last): multi-chapter, targetWords, italics, open ask mark
  const novelId = 'ms-the-salt-road';
  writeFile(dir, `manuscripts/${novelId}/manuscript.json`, {
    id: novelId,
    title: 'The Salt Road',
    kind: 'novel',
    targetWords: 80000,
    started: isoDay(90),
    lastEdited: isoDay(0),
    chapters: [
      { id: `${novelId}/01`, n: 1, title: 'Low Water', file: '01-low-water.md', words: 4200, lastEdited: isoDay(12) },
      { id: `${novelId}/02`, n: 2, title: 'The Harbour Ledger', file: '02-ledger.md', words: 5100, lastEdited: isoDay(8) },
      { id: `${novelId}/03`, n: 3, title: 'Breakwater', file: '03-breakwater.md', words: 4850, lastEdited: isoDay(4) },
      { id: `${novelId}/04`, n: 4, title: 'White Ground', file: '04-white-ground.md', words: 3920, lastEdited: isoDay(0) },
      { id: `${novelId}/05`, n: 5, title: 'The Tally', file: '05-tally.md', words: 0, lastEdited: isoDay(2) },
      { id: `${novelId}/06`, n: 6, title: 'Spring Tide', file: '06-spring-tide.md', words: 0, lastEdited: isoDay(6) },
    ],
  });
  writeFile(dir, `manuscripts/${novelId}/01-low-water.md`, 'Lantern light fell across the wet stone of the quay before dawn.\n', 12);
  writeFile(dir, `manuscripts/${novelId}/02-ledger.md`, 'Hale opened the salt ledger and counted the winter tallies twice.\n', 8);
  writeFile(dir, `manuscripts/${novelId}/03-breakwater.md`, 'Rain swept across the outer mole while the tide turned beneath the pilings.\n', 4);
  writeFile(
    dir,
    `manuscripts/${novelId}/04-white-ground.md`,
    'White ground stretched to the low-water stake where Clara measured the flooded ditch.\n\n“We keep the *second* tally in the dry press,” said Hale, without looking up from the lamp. Outside, the fog bell struck twice across the flats. <!-- ask Does Hale already know the October page is missing? -->\n',
    0,
  );
  writeFile(dir, `manuscripts/${novelId}/05-tally.md`, '', 2);
  writeFile(dir, `manuscripts/${novelId}/06-spring-tide.md`, '', 6);
  writeFile(dir, `manuscripts/${novelId}/plans/05-the-tally.md`, '---\nstatus: planned\n---\n\nClara unlocks the dry press before the morning court opens.\n', 2);
  writeFile(dir, `manuscripts/${novelId}/belongs.json`, { folders: ['The Salt Road'], showFirst: false });
  writeFile(dir, 'memory/notes/The Salt Road/Characters/Clara Vane.md', '# Clara Vane\n\nDeputy assessor of the northern marsh.\n', 3);
  writeFile(dir, 'memory/notes/The Salt Road/World/Porto Vale.md', '# Porto Vale\n\nWalled harbour town built into the salt cliffs.\n', 5);

  // 2. Active essays: italics, open plan question, recent note edit
  const essayId = 'ms-against-haste';
  writeFile(dir, `manuscripts/${essayId}/manuscript.json`, {
    id: essayId,
    title: 'Notes on Slow Reading',
    kind: 'essay',
    started: isoDay(40),
    lastEdited: isoDay(1),
    chapters: [
      { id: `${essayId}/01`, n: 1, title: 'Memory as Geography', file: '01-memory.md', words: 3400, lastEdited: isoDay(1) },
      { id: `${essayId}/02`, n: 2, title: 'Margins and Ink', file: '02-margins.md', words: 2800, lastEdited: isoDay(5) },
      { id: `${essayId}/03`, n: 3, title: 'The Second Reading', file: '03-second.md', words: 0, lastEdited: isoDay(3) },
    ],
  }, 1);
  writeFile(
    dir,
    `manuscripts/${essayId}/01-memory.md`,
    'A book read once in a hurry leaves only the name of its argument.\n\nThe notebooks that lasted were *rooms* you could walk back into in the dark, knowing which shelf held the matchbox and which corner kept the cold.\n',
    1,
  );
  writeFile(dir, `manuscripts/${essayId}/02-margins.md`, 'Pencil marks fade more slowly than people expect.\n', 5);
  writeFile(dir, `manuscripts/${essayId}/03-second.md`, '', 3);
  writeFile(
    dir,
    `manuscripts/${essayId}/plans/03-the-second-reading.md`,
    '---\nstatus: planned\n---\n\nCompare a paper commonplace book with a modern search box.\n\n## Open\n\n- Is the room metaphor stretched too far in the closing section?\n',
    1,
  );
  writeFile(dir, `manuscripts/${essayId}/belongs.json`, { folders: ['Slow Reading'], showFirst: false });
  writeFile(dir, 'memory/notes/Slow Reading/Commonplace Books.md', '# Commonplace Books\n\nSeventeenth-century index methods and margin cross-references.\n', 1);

  // 3. Active thought-only project: pinned slip
  const thoughtId = 'ms-winter-ferry';
  writeFile(dir, `manuscripts/${thoughtId}/manuscript.json`, {
    id: thoughtId,
    title: 'Winter Ferry',
    kind: 'novel',
    started: isoDay(6),
    lastEdited: isoDay(2),
    chapters: [{ id: `${thoughtId}/01`, n: 1, title: 'First Crossing', file: '01-crossing.md', words: 0, lastEdited: isoDay(2) }],
  }, 2);
  writeFile(dir, `manuscripts/${thoughtId}/01-crossing.md`, '', 2);
  writeFile(
    dir,
    `manuscripts/${thoughtId}/plans/01-first-crossing.md`,
    '---\nstatus: thought\n---\n\n## Open\n\n- What stays on the pier when the last winter ferry leaves before the ice closes?\n',
    2,
  );

  // 4 & 5. Resting and Finished projects for the quiet ledger below
  const restId = 'ms-fenland-law';
  writeFile(dir, `manuscripts/${restId}/manuscript.json`, {
    id: restId,
    title: 'Fenland Law',
    kind: 'paper',
    stage: 'resting',
    started: isoDay(120),
    lastEdited: isoDay(64),
    chapters: [
      { id: `${restId}/01`, n: 1, title: 'Courts of Sewers', file: '01-courts.md', words: 4100, lastEdited: isoDay(64) },
      { id: `${restId}/02`, n: 2, title: 'Acreage Rolls', file: '02-rolls.md', words: 3600, lastEdited: isoDay(70) },
    ],
  }, 64);
  writeFile(dir, `manuscripts/${restId}/01-courts.md`, 'The commissioners met twice yearly.\n', 64);
  writeFile(dir, `manuscripts/${restId}/02-rolls.md`, 'Each parish kept its own ditch length.\n', 70);

  const doneId = 'ms-glassmaker';
  writeFile(dir, `manuscripts/${doneId}/manuscript.json`, {
    id: doneId,
    title: 'The Glassmaker’s Ledger',
    kind: 'book',
    stage: 'finished',
    started: isoDay(240),
    lastEdited: isoDay(95),
    chapters: [
      { id: `${doneId}/01`, n: 1, title: 'Furnace', file: '01-furnace.md', words: 12400, lastEdited: isoDay(95) },
      { id: `${doneId}/02`, n: 2, title: 'Annealing', file: '02-annealing.md', words: 11800, lastEdited: isoDay(95) },
    ],
  }, 95);
  writeFile(dir, `manuscripts/${doneId}/01-furnace.md`, 'Ash and sand weighed before sunrise.\n', 95);
  writeFile(dir, `manuscripts/${doneId}/02-annealing.md`, 'The cooling kiln held its heat three days.\n', 95);
}

export default async ({ page }) => {
  await page.waitForSelector('.page.studio.studio-projects .sp-list .sp-row', { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
};
