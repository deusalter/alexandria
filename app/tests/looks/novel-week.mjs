// A week of writing a forty-chapter novel: morning page, Studio with forty chapters and three parts,
// character notes beside the page, People, Find and replace, an older version, footnotes and citations,
// asking an agent for work, and Export to Book and Word.
//   node scripts/look-on-github.mjs morning studio/ms-the-salt-reckoning/17 export/ms-the-salt-reckoning mordant tacet habitus zwischenraum day night 1280x800 1920x1080 860x800 do=tests/looks/novel-week.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createVersionSnapshot } from '../../server/manuscripts/versions.mjs';

export const MS = 'ms-the-salt-reckoning';

const PARTS = [
  { n: 1, title: 'Low Water' },
  { n: 2, title: 'The Reckoning House' },
  { n: 3, title: 'The Assize' },
];

const CHAPTER_TITLES = [
  'The Assessor’s Barge', 'White Ground', 'The Tally', 'Tobit', 'A Dinner at the Weigh House',
  'Brine', 'Salt Marsh', 'The North Beacon', 'Tide Marks', 'Rakers’ Wages',
  'The Old Ledger', 'Letters from Inland', 'Storm Lantern', 'Slack Water',
  'The Key on the Hook', 'Rain Over Marrow Sound', 'The Reckoning House', 'Ninety Steps', 'The Yard Door',
  'What Hale Knew', 'The Weighbridge', 'A Borrowed Coat', 'Before Four', 'The Salt Law',
  'Dunnock’s Oath', 'Two Pounds Short', 'The Clerk’s Dinner', 'Ash on the Boards',
  'The Morning Cart', 'Inland Road', 'The Courtroom Steps', 'Witnesses', 'Ruled Lines',
  'Her Father’s Boat', 'The Book Opened', 'Cross-Examination', 'Half of It', 'The Verdict',
  'Ebb Tide', 'Winter Salt',
];

const PARAS = [
  'The salt pans lay white to the sea wall, and the women went out along the oak boards with their rakes over their shoulders. Nobody spoke of Assessor Hale. The wind had gone round in the night, and what had been brine on Monday was a crust that rang when a stone was dropped on it. Ines Quarrie counted the baskets and wrote the count down.',
  'Tobit walked the boards with the storm lamp, and the bay horse stood at the weigh house with its head hung low, and nobody had come from the assize at Marrow Sound. He had the count from his sister, and he did not look at it twice.',
  '“The pans will do without me,” Ines said at the harbour wall. She could not have said why, though the ruled column in the reckoning house had lain open in her mind since Tuesday.',
  'By the customs of Marrow Sound, a short measure sworn to before the assize was no small fine. The clerks kept every salt tally in bound folio volumes, and when winter floods came over the causeway they carried the ledgers up the ninety steps to the dry loft.',
  'In the weigh house Assessor Hale set his brass scales beside the oil lamp and watched the vapour rise from the shallow pans. He asked Tobit three questions about the northern dyke and received three short answers.',
];

export const CH17_TEXT = [
  'Ines Quarrie had kept the key to the reckoning house for eleven years before she used it for anything but reckoning.[^1] On the night before the assize she let herself in by the yard door, set the lamp where it could not be seen from the inland road, and took down the bound books for the year her father drowned [@marsh-lights-1901, 42].',
  '',
  'They were in her own hand.<!-- Check whether the tide turns before four in November --> She had been nineteen, and she had written *lost with the boat* in the column where the other women’s husbands had *wages owing*, and ruled the line under it as straight as any other [@quarrie-ledger-1889, 14].',
  '',
  'Tobit found her there toward four. He stood in the doorway with the rain on his coat and the lantern dimmed to a blue thread.',
  '',
  '“You are going, then,” he said.',
  '',
  '“The pans were measured short the year he died,” she said, “and I am the one who measured them. I cannot sit at the assize and swear to that line.”[^2]',
  '',
  'He looked at the ruled line for some time. The harbour customs were plain enough on a sworn tally [@thoreau-walden-1854, 18]:',
  '',
  '- Every basket weighed before noon at the weighbridge',
  '- Every tally signed by the keeper of the pans',
  '- Every shortage answered before the winter assize',
  '',
  'Outside the morning carts had begun along the causeway, and Ines lifted the heavy ledger toward the',
  '',
  '[^1]: The reckoning house stood above the third sluice at Marrow Sound, built of grey limestone.',
  '[^2]: Compare the harbour roll of 1889 [@quarrie-ledger-1889, 19], where three tallies were struck out.',
].join('\n');

const CH17_OLDER = CH17_TEXT
  .replace('for eleven years before she used it for anything but reckoning.', 'for ten winters before she opened the lower press.')
  .replace('“The pans were measured short the year he died,” she said, “and I am the one who measured them. I cannot sit at the assize and swear to that line.”', '“The pans will do without me,” she said. She could not have said why.')
  .replace('- Every shortage answered before the winter assize\n', '');

function chapterBody(i) {
  if (i === 16) return CH17_TEXT;
  const n = i + 1;
  const a = PARAS[i % PARAS.length];
  const b = PARAS[(i + 2) % PARAS.length];
  const c = PARAS[(i + 3) % PARAS.length];
  const extra = n % 5 === 0
    ? `\n\n***\n\nLater that evening Assessor Hale inspected the sluice gate at Marrow Sound while Ines and Tobit waited in the weigh house.`
    : '';
  const cite = n === 12 ? ' The coast lights were recorded in the same winter [@marsh-lights-1901, 108].' : '';
  return `${a}${cite}\n\n${b}\n\n${c}${extra}\n`;
}

export async function prepare(dir) {
  const DAY = 864e5;
  const isoDay = (offset) => {
    const d = new Date(Date.now() - offset * DAY);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const put = (rel, content) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n', 'utf8');
  };

  // Sources for citations
  put('scholar/sources/marsh-lights-1901.json', {
    id: 'marsh-lights-1901',
    type: 'book',
    title: 'Lights of the Coast',
    author: [{ family: 'Marsh', given: 'Owen' }],
    issued: { 'date-parts': [[1901]] },
    publisher: 'Harbour Press',
    'publisher-place': 'Bristol',
  });
  put('scholar/sources/quarrie-ledger-1889.json', {
    id: 'quarrie-ledger-1889',
    type: 'book',
    title: 'A Ledger of the Marrow Pans',
    author: [{ family: 'Quarrie', given: 'Thomas' }],
    issued: { 'date-parts': [[1889]] },
    publisher: 'Sound Printers',
    'publisher-place': 'Exeter',
  });
  put('scholar/sources/thoreau-walden-1854.json', {
    id: 'thoreau-walden-1854',
    type: 'book',
    title: 'Walden',
    author: [{ family: 'Thoreau', given: 'Henry David' }],
    issued: { 'date-parts': [[1854]] },
    publisher: 'Ticknor and Fields',
    'publisher-place': 'Boston',
  });

  // Character & world notes
  put('memory/notes/The Salt Reckoning/Characters/Ines Quarrie.md',
    '# Ines Quarrie\n\nKeeper of the tally at Marrow Sound. Thirty years old. Left-handed, taught to write with the right.\n\nSee also [[Tobit Quarrie]] and [[The Salt Law]].\n\n## What she hides\n\nAt nineteen she ruled the short measure in her father’s ledger without knowing the clerk would swear to it.\n');
  put('memory/notes/The Salt Reckoning/Characters/Tobit Quarrie.md',
    '# Tobit Quarrie\n\nInes’s younger brother. Walks the salt boards at dusk and keeps the weigh-house lantern.\n\nHe has already read page fourteen of the 1889 ledger.\n');
  put('memory/notes/The Salt Reckoning/Characters/Assessor Hale.md',
    '# Assessor Hale\n\nSent from Exeter for the winter assize. Carries brass scales and speaks softly.\n');
  put('memory/notes/The Salt Reckoning/World/The Salt Law.md',
    '# The Salt Law\n\nA sworn shortage of more than two pounds carries prison or forfeiture of the pans.\n');
  put('memory/notes/The Salt Reckoning/World/Marrow Sound.md',
    '# Marrow Sound\n\nA tidal inlet with forty timber salt pans and a limestone reckoning house above the third sluice.\n');

  // 40-chapter manuscript across 3 parts
  const chapters = CHAPTER_TITLES.map((title, i) => {
    const n = i + 1;
    const nn = String(n).padStart(2, '0');
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const part = n <= 14 ? 1 : n <= 28 ? 2 : 3;
    return { id: `${MS}/${nn}`, n, part, title, file: `${nn}-${slug}.md` };
  });
  const meta = {
    id: MS,
    title: 'The Salt Reckoning',
    kind: 'novel',
    byline: 'A. Mercer',
    targetWords: 60000,
    dayTarget: 1500,
    style: 'chicago-note-bibliography',
    parts: PARTS,
    chapters,
  };
  put(`manuscripts/${MS}/manuscript.json`, meta);

  // Write older state first and capture two historical versions
  chapters.forEach((ch, i) => {
    const text = i === 16 ? CH17_OLDER : chapterBody(i);
    put(`manuscripts/${MS}/${ch.file}`, text);
  });
  await createVersionSnapshot(dir, MS, { meta, name: 'Before the reckoning rewrite', now: Date.now() - 4 * DAY });

  // Mid-week tweak
  put(`manuscripts/${MS}/${chapters[16].file}`, CH17_OLDER.replace('for ten winters', 'for eleven years'));
  await createVersionSnapshot(dir, MS, { meta, name: 'Thursday evening', now: Date.now() - 2 * DAY });

  // Current chapter 17 text
  put(`manuscripts/${MS}/${chapters[16].file}`, CH17_TEXT);

  // Writing days over the week
  const dayLines = [6, 5, 4, 3, 2, 1, 0].map((off, idx) => {
    const d = isoDay(off);
    const written = [1420, 1680, 940, 1550, 1810, 1290, 840][idx];
    return JSON.stringify({
      id: `${d}-week0001`,
      day: d,
      written,
      out: 120 + idx * 15,
      from: `${d}T08:15:00.000Z`,
      at: `${d}T16:40:00.000Z`,
    });
  });
  const year = isoDay(0).slice(0, 4);
  put(`manuscripts/${MS}/days/${year}.jsonl`, dayLines.join('\n') + '\n');

  // Completed agent work on chapter 17 + chapter 12 so knots and margin thread show cleanly
  const instead17 = '“The pans were measured short the year he died,” she said, “and I am the one who measured them. I cannot sit at the assize and swear to that line.”';
  const at17 = CH17_TEXT.indexOf(instead17);
  const ch12Text = chapterBody(11);
  const words12 = 'Nobody spoke of Assessor Hale.';
  const at12 = ch12Text.indexOf(words12);
  put(`manuscripts/${MS}/asked/a-0001.json`, {
    id: 'a-0001',
    agent: 'claude',
    asked: new Date(Date.now() - DAY).toISOString(),
    ask: 'Make her reasons for leaving hold up before the assize.',
    about: { n: 17, name: 'Ines Quarrie' },
    name: 'Ines Quarrie',
    reads: { chapters: [12, 17], notes: ['The Salt Reckoning/Characters/Ines Quarrie.md'] },
    state: 'done',
    calls: 1,
    say: 'She now names the short measure in her own voice so her refusal at the assize carries weight.',
    gone: [],
    changes: [
      {
        id: 'c1',
        ref: `${MS}/17`,
        n: 17,
        where: 'The Reckoning House',
        why: 'Gives her a concrete reason she can speak aloud to Tobit.',
        before: CH17_TEXT.slice(Math.max(0, at17 - 48), at17),
        words: '“The pans will do without me,” she said. She could not have said why.',
        after: CH17_TEXT.slice(at17 + instead17.length, at17 + instead17.length + 48),
        at: at17,
        instead: instead17,
        state: 'made',
      },
      {
        id: 'c2',
        ref: `${MS}/12`,
        n: 12,
        where: 'Letters from Inland',
        why: 'Foreshadows Hale’s arrival in the twelfth chapter.',
        before: ch12Text.slice(Math.max(0, at12 - 48), at12),
        words: words12,
        after: ch12Text.slice(at12 + words12.length, at12 + words12.length + 48),
        at: at12,
        instead: words12,
        state: 'waiting',
        proposed: true,
        beyond: 'more',
        story: 'Assessor Hale is already named in the inland letters.',
        suggestion: 's-0001',
      },
    ],
    pages: [],
  });
  put(`manuscripts/${MS}/suggestions.json`, [
    {
      id: 's-0001',
      date: new Date(Date.now() - DAY).toISOString(),
      kind: '',
      agent: 'claude',
      asked: 'Make her reasons for leaving hold up before the assize.',
      chapter: 12,
      before: ch12Text.slice(Math.max(0, at12 - 48), at12),
      words: words12,
      after: ch12Text.slice(at12 + words12.length, at12 + words12.length + 48),
      instead: 'Nobody spoke of Assessor Hale, though his clerk had already sent word from Exeter.',
      why: 'Foreshadows Hale’s arrival in the twelfth chapter.',
      beyond: 'more',
      story: 'Assessor Hale is already named in the inland letters.',
      from: 'a-0001',
      state: 'open',
    },
  ]);

  // Set interface state so Morning opens with this novel's unfinished sentence
  const statePath = path.join(dir, 'state.json');
  let st = {};
  try { st = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { /* fresh */ }
  st['last.studio'] = `${MS}/17`;
  st[`place.${MS}`] = { n: 17, kind: 'chapter', at: CH17_TEXT.indexOf('heavy ledger toward the') + 23 };
  put('state.json', st);
}

export default async ({ page, place, shot }) => {
  if (place === 'morning') {
    await page.waitForSelector('.page.morning.is-set', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(400);
    return;
  }

  if (place.startsWith('export')) {
    await page.waitForSelector('.press-under:not([hidden])', { timeout: 25000 }).catch(() => {});
    await page.waitForSelector('iframe.press-frame:not(.coming)', { timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(500);
    await shot('book-pdf');
    await page.locator('.press-kinds button[data-id="docx"]').click();
    await page.waitForSelector('iframe.press-frame:not(.coming)', { timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(500);
    return;
  }

  if (!place.startsWith('studio')) return;

  await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: true })) }));
  await page.waitForFunction(() => window.AX?.state.page?.view && document.querySelector('.read-n')?.textContent, null, { timeout: 20000 });
  await page.waitForSelector('.ed-cite', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(400);
  await shot('at-rest');

  // 1. Contents with 40 chapters & 3 parts
  await page.keyboard.press('Alt+c');
  await page.waitForSelector('.desk-panel:not([hidden]) .pp-row.chapter', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(300);
  await shot('contents');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 2. People panel
  await page.keyboard.press('Alt+o');
  await page.waitForSelector('.people-page:not([hidden]) .pl-line', { timeout: 10000 }).catch(() => {});
  const firstPerson = page.locator('.people-page .pl-line').first();
  if (await firstPerson.count()) await firstPerson.click();
  await page.waitForTimeout(300);
  await shot('people');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 3. Find and replace
  await page.keyboard.press('Control+h');
  await page.waitForSelector('.desk-panel:not([hidden]) [aria-label="Find"]', { timeout: 10000 }).catch(() => {});
  await page.fill('.desk-panel:not([hidden]) [aria-label="Find"]', 'Assessor Hale');
  await page.fill('.desk-panel:not([hidden]) [aria-label="Replace with"]', 'Inspector Hale');
  await page.waitForSelector('.desk-panel:not([hidden]) .pp-row', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(300);
  await shot('find-replace');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 4. Versions beside/over the page
  await page.keyboard.press('Alt+v');
  await page.waitForSelector('.desk-then:not([hidden]) .then-in', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(350);
  await shot('versions');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 5. Character note beside the page
  await page.keyboard.press('Alt+b');
  await page.waitForSelector('.beside-kinds button', { timeout: 10000 }).catch(() => {});
  const notesTab = page.locator('.beside-kinds button', { hasText: 'Notes' });
  if (await notesTab.count()) {
    await notesTab.click();
    await page.fill('.beside-choose input', 'Ines');
    await page.waitForSelector('.beside-book', { timeout: 8000 }).catch(() => {});
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    await shot('beside-note');
  }
  await page.keyboard.press('Alt+b');
  await page.waitForTimeout(250);

  // 6. Ask agent for work on the novel
  await page.evaluate(() => {
    const v = window.AX.state.page.view;
    const i = v.state.doc.toString().indexOf('Ines Quarrie');
    if (i >= 0) {
      v.dispatch({ selection: { anchor: i, head: i + 12 }, scrollIntoView: true });
      v.focus();
    }
  });
  await page.keyboard.press('Alt+k');
  await page.waitForSelector('.thr-asking .thr-ask', { timeout: 10000 }).catch(() => {});
  await page.fill('.thr-asking .thr-ask', 'Check whether her motive in chapter 17 aligns with chapter 12.');
  await page.waitForTimeout(350);
  await shot('ask-work');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 7. Caret inside a citation to inspect citation offer / margin note actions
  await page.evaluate(() => {
    const v = window.AX.state.page.view;
    const i = v.state.doc.toString().indexOf('@marsh-lights-1901');
    if (i >= 0) {
      v.dispatch({ selection: { anchor: i + 6 }, scrollIntoView: true });
      v.focus();
    }
  });
  await page.waitForTimeout(450);
};
