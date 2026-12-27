// Real Studio Home pictures for look-on-github.mjs:
//   1. two-chapters-190: The Salt Assize — 2 drafted gatherings (different thicknesses),
//      3 single-sheet plans, 1 loose thought slip, 2 dashed empty chapters, sewn threads with needles,
//      Codex remark in the theme's hand, and 190 notes organized into subfolders.
//   2. novel-110: 110-chapter, 4-act novel (folded act spines + sewn threads passing through them).
//   3. single-thought: a single thought alone, centered large over waiting sewing cords,
//      with plain folder lines (other books' folders sorted last) and one-line New note.
//
// Run from app/:
//   node scripts/look-on-github.mjs studio mordant legenda tacet day night 1280x800 1920x1080 do=tests/looks/studio-home.mjs
import fs from 'node:fs';
import path from 'node:path';

const put = (dir, rel, content) => {
  const full = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content, null, 2), 'utf8');
};

export async function prepare(dir) {
  const fixtureDir = path.resolve(
    path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
    '../fixtures/salt-assize'
  );
  const draftDir = path.join(fixtureDir, 'draft');

  // 1. Real Salt Assize manuscript: 2 drafted chapters (different word counts so pile height differs),
  //    3 planned chapters, 1 loose thought slip, 2 empty chapters (all 8 fit at 1920px without scrolling!)
  const fixtureFiles = fs.existsSync(draftDir)
    ? fs.readdirSync(draftDir).filter((f) => f.endsWith('.md')).sort()
    : [];
  const saltChapters = [];
  const saltTitles = [
    'The Assessor’s Barge',
    'White Ground',
    'The Tally',
    'The Winter Wall',
    'Rain on the Boards',
    'What the Lamp Showed',
    'The Third Sluice',
    'Salt on the Scales',
  ];
  for (let i = 0; i < saltTitles.length; i++) {
    const n = i + 1;
    const nn = String(n).padStart(2, '0');
    const file = `${nn}-chapter-${n}.md`;
    let text = '';
    if (i === 0) {
      const base = fixtureFiles[0]
        ? fs.readFileSync(path.join(draftDir, fixtureFiles[0]), 'utf8')
        : 'Ines stepped onto the quay while Hale tallied the barrels beside Corviston’s barge.\n\nThe salt had crusted along the timber sill since October.\n';
      // Give Ch 1 a solid ~2,100 words so its physical gathering pile is clearly thicker than Ch 2 (~620 words)
      text = (base.trim() + '\n\n').repeat(3);
    } else if (i === 1) {
      text = fixtureFiles[1]
        ? fs.readFileSync(path.join(draftDir, fixtureFiles[1]), 'utf8')
        : 'White ground stretched to the low-water stake where Ines and Hale measured the ditch.\n\nCorviston stood with the brass scales wrapped in oilcloth.\n';
    }
    put(dir, `manuscripts/ms-salt-assize/${file}`, text);
    saltChapters.push({
      id: `ms-salt-assize/${nn}`,
      n,
      title: saltTitles[i],
      file,
      part: i < 4 ? 1 : 2,
    });
  }
  put(dir, 'manuscripts/ms-salt-assize/manuscript.json', {
    id: 'ms-salt-assize',
    title: 'The Salt Assize',
    kind: 'novel',
    targetWords: 85000,
    parts: [
      { n: 1, title: 'Low Water' },
      { n: 2, title: 'The Assize' },
    ],
    chapters: saltChapters,
  });
  put(dir, 'manuscripts/ms-salt-assize/belongs.json', {
    folders: ['The Salt Assize'],
    showFirst: false,
  });

  // Plain-file chapter plans (Ch 3, 4, 6 = planned; Ch 5 = thought; Ch 7, 8 = empty)
  put(
    dir,
    'manuscripts/ms-salt-assize/plans/03-the-tally.md',
    [
      '---',
      'status: planned',
      '---',
      '',
      'Ines opens the locked press behind the third sluice and compares the 1889 ledger with the parish duplicate.',
      '',
      '## Scenes',
      '- The press behind the third sluice',
      '- Forty shillings against thirty in the duplicate',
      '- Corviston arrives with the brass scales',
      '',
      '## Lines',
      '> It was in her own hand, ruled straight as any other line.',
      '',
      '## Open',
      '- Does Hale already know the two books disagree?',
      '',
    ].join('\n')
  );
  put(
    dir,
    'manuscripts/ms-salt-assize/plans/04-the-winter-wall.md',
    '---\nstatus: planned\n---\n\nThe dyke breaks at the north bend before Hale reaches the ferry.\n\n## Scenes\n- Lanterns on the north bend\n- Hale refuses to sign the writ\n'
  );
  put(
    dir,
    'manuscripts/ms-salt-assize/plans/05-rain-on-the-boards.md',
    '---\nstatus: thought\n---\n\n## Open\n- Who carried the duplicate out of the vestry before frost?\n'
  );
  put(
    dir,
    'manuscripts/ms-salt-assize/plans/06-what-the-lamp-showed.md',
    '---\nstatus: planned\n---\n\nInes holds the watermark to the lamp chimney at the customs house while Corviston keeps the door.\n\n## Scenes\n- Holding the folio to the chimney\n'
  );

  // 190 notes organized into realistic book subfolders (Characters, Places, Ledger & Tolls, Estuary History, Planning)
  put(dir, 'memory/notes/The Salt Assize/Characters/Ines.md', '# Ines\n\nDeputy assessor who keeps the second key to the sluice press and checks [[Corviston]]’s weights.\n');
  put(dir, 'memory/notes/The Salt Assize/Characters/Hale.md', '# Hale\n\nSenior clerk of the assize; reluctant to reopen the 1889 roll.\n');
  put(dir, 'memory/notes/The Salt Assize/Characters/Corviston.md', '# Corviston\n\nMaster of the brass scales at the quay.\n');
  put(dir, 'memory/notes/The Salt Assize/Characters/Maren.md', '# Maren\n\nCustoms clerk who keeps the lamp oil and wax seals.\n');
  for (let i = 5; i <= 14; i++) {
    put(dir, `memory/notes/The Salt Assize/Characters/Witness ${i}.md`, `# Witness ${i}\n\nMarsh freeholder listed on the 1889 assize roll.\n`);
  }
  put(dir, 'memory/notes/The Salt Assize/Places/Third Sluice.md', '# Third Sluice\n\nTimber gatehouse where the parish duplicate is kept dry.\n');
  for (let i = 2; i <= 18; i++) {
    put(dir, `memory/notes/The Salt Assize/Places/Estuary Reach ${i}.md`, `# Estuary Reach ${i}\n\nTidewater boundary along the north dyke.\n`);
  }
  for (let i = 1; i <= 28; i++) {
    put(dir, `memory/notes/The Salt Assize/Ledger & Tolls/Roll Entry ${i}.md`, `# Roll Entry ${i}\n\nForty shillings reckoned against the parish salt book.\n`);
  }
  for (let i = 1; i <= 42; i++) {
    put(dir, `memory/notes/The Salt Assize/Estuary History/Winter ${1840 + i}.md`, `# Winter ${1840 + i}\n\nHigh-water marks and sluice repairs from the parish chest.\n`);
  }
  for (let i = 1; i <= 88; i++) {
    put(dir, `memory/notes/The Salt Assize/Planning/Note ${String(i).padStart(3, '0')}.md`, `# Planning Note ${i}\n\nWorking chronology and tidal tables for the winter assize.\n`);
  }

  // One real agent remark on Chapter 3
  put(dir, 'summons/s-salt-3.json', {
    id: 's-salt-3',
    agent: 'codex',
    date: '2026-12-26T15:00:00.000Z',
    prompt: 'Check continuity on the 1889 ledger.',
    response: ['Chapter 1 dates the parish duplicate to October 1888, while this plan says 1889.'],
    anchor: { textId: 'ms-salt-assize/03', quote: '1889 ledger' },
  });

  // 2. Large 4-act, 110-chapter novel (60 people, 190 notes)
  const bigParts = [
    { n: 1, title: 'Act I · Low Water' },
    { n: 2, title: 'Act II · The Assize' },
    { n: 3, title: 'Act III · Ice on the Flats' },
    { n: 4, title: 'Act IV · Spring Tide' },
  ];
  const actCounts = [28, 31, 27, 24];
  const bigNames = ['Ines', 'Hale', 'Corviston', 'Maren', 'Bramwell', 'Oakhurst', 'Vesper', 'Tamsin'];
  const bigChapters = [];
  let chN = 1;
  for (let pi = 0; pi < bigParts.length; pi++) {
    for (let k = 0; k < actCounts[pi]; k++) {
      const nn = String(chN).padStart(2, '0');
      const file = `${nn}-ch-${chN}.md`;
      const drafted = chN <= 18 || (chN >= 34 && chN <= 39) || chN % 11 === 0;
      const a = bigNames[chN % bigNames.length];
      const b = bigNames[(chN + 3) % bigNames.length];
      const text = drafted
        ? (`${a} walked down to the marsh quay before dusk while ${b} checked the winter tallies against the parish book.\n\nThe wind carried salt across the stone coping.\n\n`).repeat(
            chN % 3 === 0 ? 18 : 6
          )
        : '';
      put(dir, `manuscripts/ms-great-assize/${file}`, text);
      if (!drafted && chN % 3 === 0) {
        put(
          dir,
          `manuscripts/ms-great-assize/plans/${nn}-plan.md`,
          `---\nstatus: thought\n---\n\n## Open\n- Where did ${a} leave the winter key before frost?\n`
        );
      } else if (!drafted && chN % 2 === 0) {
        put(
          dir,
          `manuscripts/ms-great-assize/plans/${nn}-plan.md`,
          `---\nstatus: planned\n---\n\n${a} questions ${b} about the missing barge folio.\n\n## Scenes\n- ${a} arrives at the quay\n- Comparing the tally sticks\n`
        );
      }
      bigChapters.push({
        id: `ms-great-assize/${nn}`,
        n: chN,
        title: k === 6 ? 'What the Lamp Showed at Low Tide' : k === 4 ? 'The Winter Wall' : `Gathering ${chN}`,
        file,
        part: bigParts[pi].n,
      });
      chN++;
    }
  }
  put(dir, 'manuscripts/ms-great-assize/manuscript.json', {
    id: 'ms-great-assize',
    title: 'The Great Assize',
    kind: 'novel',
    targetWords: 140000,
    parts: bigParts,
    chapters: bigChapters,
  });
  put(dir, 'manuscripts/ms-great-assize/belongs.json', {
    folders: ['Great Assize Notes'],
    showFirst: false,
  });
  for (let i = 1; i <= 190; i++) {
    const sub = i <= 30 ? 'Characters' : i <= 80 ? 'Places' : 'Research';
    const title = i <= bigNames.length ? bigNames[i - 1] : `Archive Note ${i}`;
    put(
      dir,
      `memory/notes/Great Assize Notes/${sub}/${title}.md`,
      `# ${title}\n\nNotes kept during a year of planning for the winter assize and the marsh quay.\n`
    );
  }

  // An unattached folder so single-thought shows free folders first and other-book folders last
  for (let i = 1; i <= 12; i++) {
    put(
      dir,
      `memory/notes/Estuary Sketches/Sketch ${i}.md`,
      `# Sketch ${i}\n\nNotes from the pier after the last winter ferry.\n`
    );
  }

  // 3. Single-thought manuscript (0 prose, 0 notes attached)
  put(dir, 'manuscripts/ms-single-thought/01-untitled.md', '');
  put(dir, 'manuscripts/ms-single-thought/manuscript.json', {
    id: 'ms-single-thought',
    title: 'Winter Ferry',
    kind: 'novel',
    parts: [],
    chapters: [{ id: 'ms-single-thought/01', n: 1, title: '', file: '01-untitled.md', part: null }],
  });
  put(
    dir,
    'manuscripts/ms-single-thought/plans/01-untitled.md',
    '---\nstatus: thought\n---\n\n## Open\n- What stays on the pier when the last winter ferry leaves?\n'
  );
}

export default async ({ page, place, shot }) => {
  if (place !== 'studio') return;
  await page.evaluate(async () => {
    const { api } = await import('/ui/js/archive.js');
    await Promise.all([
      api('GET', '/api/manuscripts/ms-salt-assize/people?now=1').catch(() => null),
      api('GET', '/api/manuscripts/ms-great-assize/people?now=1').catch(() => null),
    ]);
  });

  // 1. Owner's priority view: 2 drafted gatherings + 3 plans + 1 thought + 2 empty, sewn threads, 190 notes in folders
  await page.evaluate(() => { location.hash = '#studio/ms-salt-assize/home?ch=3'; });
  await page.waitForSelector('.page.studio.studio-home[data-ms="ms-salt-assize"] .sh-chapter');
  await page.waitForSelector('.sh-strands-wrap:not([hidden]) .sh-stitch', { state: 'attached' }).catch(() => {});
  await page.evaluate(() => { document.activeElement?.blur?.(); return document.fonts.ready; });
  await page.waitForTimeout(250);
  await shot('two-chapters-190');

  // 2. 110-chapter, 4-act novel (Act II open, 3 acts folded, sewn stitches through closed acts)
  await page.evaluate(() => { location.hash = '#studio/ms-great-assize/home?ch=31'; });
  await page.waitForSelector('.page.studio.studio-home[data-ms="ms-great-assize"] .sh-act-spine');
  await page.waitForSelector('.sh-strands-wrap:not([hidden]) .sh-stitch', { state: 'attached' }).catch(() => {});
  await page.evaluate(() => {
    document.activeElement?.blur?.();
    const tr = document.querySelector('.sh-track');
    if (tr) tr.scrollLeft = 0;
    return document.fonts.ready;
  });
  await page.waitForTimeout(250);
  await shot('novel-110');

  // 3. Single thought alone (centered large over waiting sewing cords, plain folder lines + one-line New note)
  await page.evaluate(() => { location.hash = '#studio/ms-single-thought/home'; });
  await page.waitForSelector('.page.studio.studio-home[data-ms="ms-single-thought"] .sh-solo-stage');
  await page.evaluate(() => { document.activeElement?.blur?.(); return document.fonts.ready; });
  await page.waitForTimeout(250);
  await shot('single-thought');
};
