// Look helper for the Studio front page: seeds three manuscripts (many chapters with two planned,
// two chapters, and an empty draft) so look-on-github.mjs can capture all three states cleanly.
import fs from 'node:fs';
import path from 'node:path';

const BEATS = [
  'The furnace cooled slowly.',
  'Nobody touched the brass key beside the lintel until the rain stopped drumming on the lead roof.',
  'Wait.',
  'Along the lower quay the timber barges lay heeled in the grey mud, their tarred ribs glistening under a low sky that smelled of wet coal and salt.',
  'I listened at the vent.',
  'Three men stood near the gate with lanterns turned down, speaking in half-sentences that broke off whenever the wind swung round from the harbour wall.',
  'Nothing moved inside the pit.',
  'By evening the clerk had copied every weight twice into the damp foolscap, crossing out the morning tally and writing the ironmaster’s figure in a smaller, steadier hand.',
  'Seven vents whispered.',
  'There were eight.',
  'The foundry yard lay empty except for two barrows of sand and a stack of oak patterns leaned against the brick chimney where the warmth still lingered.',
  'He counted the rivets from the bottom up.',
  'At the far end of the gallery a narrow window gave onto the river bend, where barges waited for the turn of the tide before slipping past the stone bridge.',
  'Cold iron remembers every blow.',
  'They carried the ladle between them without speaking, watching the pale crust thicken around the lip while sparks drifted upward into the rafters.',
];

function makeChapterProse(seed, count) {
  const paras = [];
  let idx = seed * 3;
  let remaining = count;
  while (remaining > 0) {
    const take = Math.min(remaining, 3 + ((idx + seed) % 4));
    const sents = [];
    for (let i = 0; i < take; i++) {
      sents.push(BEATS[(idx + i * 2 + seed) % BEATS.length]);
    }
    paras.push(sents.join(' '));
    idx += take + 1;
    remaining -= take;
  }
  return paras.join('\n\n');
}

const CHAPTER_NINE = [
  'The morning after the mould cracked, the yard lay quiet under a thin white frost that clung to the iron rails and the lip of the water trough. Nobody called the bell at six. Two apprentices stood by the brick arch with their hands tucked into their aprons, watching the steam rise from the cooling pit as though something buried there were still breathing.',
  'I walked down the timber steps alone and set the lamp on the third ledge. The air below the floor smelled of scorched loam and wet chalk. Along the eastern wall the seven brass vents sat dark in their collars, each one plugged with ash since the night before.',
  'I knocked out the *first* plug with the heel of my hand. A thin thread of warm dust drifted out and hung in the lamplight. Then the second, and the third. Each time the draught answered with a low, dry hiss that ran back along the brick flue beneath the casting floor.',
  'My father kept his measurements in a narrow calfskin book that never left his coat [@thoreau-1854, 31]. He trusted numbers only when he had cut them himself into the wooden gauge-sticks stacked behind the chimney. *Measure twice,* he used to say, *and listen once.* Listening was the part the foreman never learned.',
  'At the fourth vent the collar was cold. I held the back of my knuckles an inch from the opening and waited until my pulse steadied. Nothing stirred. Only the faint drip of river water seeping through the lower courses broke the stillness.',
  'By the fifth and sixth, the warmth returned — uneven, almost shy, like breath held behind a hand. The lime mortar around the bricks had turned the pale grey of dry bone. Someone had scraped the seam clean with a trowel not long before the pour.',
  'I crouched beside the seventh vent and lowered the lamp until the flame flattened against the glass. The clay core inside had not split straight down as the master claimed. It had bowed inward, pressed from behind by a pocket of wet sand that had no business being near the flue.',
  'Seven vents whispered along the brickwork. I ran my thumb along the dark stone past the last collar, feeling the grit give way beneath the soot where a patch of fresh plaster hid the rim of an older opening.',
  'There were eight. I knocked out the plug and watched the grey powder fall into the trough, and in the stillness that followed I heard the river moving below the cellar wall.',
].join('\n\n');

const TWO_CH1 = [
  'They lit the lower hearth before daybreak while the marsh fog still pressed against the shutters. Every man knew his place along the floor, and nobody spoke above a murmur until the bellows found their steady, unhurried breath.',
  'From the gallery above, the glowing mouth looked smaller than it was. A ribbon of pale smoke curled toward the louvres and vanished into the cold air. Below, the ironmaster paced from sand-box to sand-box, testing each seam with the flat of his thumb.',
  'By nine the metal ran clean. It spilled down the clay channel in a bright, heavy tongue that made the shadows leap along the whitewashed beams. Two boys stood ready with damp sacking at the turn of the trough.',
  'When the mould was full, the room fell strangely quiet. Only the tick of cooling plates broke the hush, sharp and irregular, like rain starting on dry leaves. Everyone stepped back from the pit and waited.',
].join('\n\n') + '\n\n' + makeChapterProse(4, 24);

const TWO_CH2 = [
  'Eleven days passed before they broke the casing away. The loam fell off in warm, dry slabs that crumbled into brown dust around their boots.',
  'At first no one leaned closer. The bell sat dark in its bed of sand, its shoulder still faintly warm to the bare palm. Then the foreman struck the rim lightly with a wooden mallet.',
  'The note held longer than any of them expected, clear and low across the yard.',
].join('\n\n');

export async function prepare(dir) {
  const put = (file, text) => {
    const at = path.join(dir, file);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, typeof text === 'string' ? text : JSON.stringify(text, null, 2) + '\n');
  };

  const draft = (id, title, kind, chapters) => {
    const all = chapters.map(([name, text], i) => ({
      id: `${id}/${String(i + 1).padStart(2, '0')}`,
      n: i + 1,
      title: name,
      file: `${String(i + 1).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`,
      text,
    }));
    for (const c of all) put(`manuscripts/${id}/${c.file}`, c.text ? c.text + '\n' : '');
    put(`manuscripts/${id}/manuscript.json`, {
      id,
      title,
      kind,
      parts: [],
      chapters: all.map(({ text, ...c }) => c),
    });
  };

  draft('ms-many', 'The Founder’s Daughter', 'novel', [
    ['The pour', makeChapterProse(1, 22)],
    ['Eleven days', makeChapterProse(2, 34)],
    ['The mould', makeChapterProse(3, 18)],
    ['Cinder wharf', makeChapterProse(4, 41)],
    ['Salt & ash', makeChapterProse(5, 14)],
    ['The ironmaster', makeChapterProse(6, 52)],
    ['Two barges', makeChapterProse(7, 26)],
    ['Night watch', makeChapterProse(8, 30)],
    ['The eighth vent', CHAPTER_NINE],
    ['The ledger', ''],
    ['Winter bell', ''],
  ]);

  draft('ms-two', 'Salt & Ash', 'novel', [
    ['The pour', TWO_CH1],
    ['Eleven days', TWO_CH2],
  ]);

  draft('ms-none', 'Untitled Draft', 'novel', []);

  draft(
    'ms-sixty',
    'Sixty Days on the River',
    'novel',
    Array.from({ length: 60 }, (_, i) => [
      `Day ${i + 1}`,
      makeChapterProse(i + 1, 6 + ((i * 7) % 24)),
    ])
  );

  put('scholar/sources/thoreau-1854.json', {
    id: 'thoreau-1854',
    type: 'book',
    title: 'Walden; or, Life in the Woods',
    author: [{ family: 'Thoreau', given: 'Henry David' }],
    issued: { 'date-parts': [[1854]] },
  });
}

export default async function ({ page }) {
  await page.waitForSelector('.page.studio-front');
  await page.waitForFunction(() => {
    const front = document.querySelector('.page.studio-front');
    if (!front) return false;
    const empty = front.querySelector('.sf-sheet.is-empty');
    if (empty) return true;
    const canvas = front.querySelector('.sf-gait-canvas');
    const sheet = front.querySelector('.sf-sheet');
    return Boolean(sheet && canvas && canvas.width > 0);
  });
}
