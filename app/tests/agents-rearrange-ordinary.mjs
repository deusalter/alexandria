#!/usr/bin/env node
// Verifies 40 ordinary arranging requests across Reader, Studio, Notes, and Graph keep
// rearrangement vocabulary under both "Alexandria chooses" (model: 'auto') and explicit
// model selection, while 10 literary/editorial control questions stay on the compact list
// and Reader Ask still supports compact-list actions and invalid-action retries.
// Stand-in runner only (never calls a real CLI agent).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { asksForRearrange, routeQuestion } from '../server/agents/route-model.mjs';
import { closeAllNoteIndexes, ensureNoteIndexReady } from '../server/notes/index-db.mjs';
import { startServer } from '../server/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 1400)}`);
  }
}

const FORTY_ARRANGING = [
  // Reader (10)
  { id: 'R01', place: 'reader', prompt: 'Make the letters bigger' },
  { id: 'R02', place: 'reader', prompt: 'Put this chapter beside my notes' },
  { id: 'R03', place: 'reader', prompt: 'Hide everything but the text' },
  { id: 'R04', place: 'reader', prompt: 'Can you put this chapter beside my notes?' },
  { id: 'R05', place: 'reader', prompt: 'Could you hide everything except the text so I can focus on reading?' },
  { id: 'R06', place: 'reader', prompt: 'Too small to read' },
  { id: 'R07', place: 'reader', prompt: 'Dim the lights' },
  { id: 'R08', place: 'reader', prompt: 'Can we switch to a quieter night look for reading in bed?' },
  { id: 'R09', place: 'reader', prompt: 'Fold this chapter down to the three moments where his resolve breaks' },
  { id: 'R10', place: 'reader', prompt: 'Who is speaking here, and can you make the lines a little further apart?' },
  // Studio (10)
  { id: 'S01', place: 'studio', prompt: 'Can you open chapter 2 next to this one?' },
  { id: 'S02', place: 'studio', prompt: 'Could you put my character notes alongside this scene?' },
  { id: 'S03', place: 'studio', prompt: 'Hide the sidebar and give me a narrower column' },
  { id: 'S04', place: 'studio', prompt: 'Set a daily goal of 800 words' },
  { id: 'S05', place: 'studio', prompt: 'Could we try a warmer serif font for drafting tonight?' },
  { id: 'S06', place: 'studio', prompt: 'Too cramped to write' },
  { id: 'S07', place: 'studio', prompt: 'Can you show only the chapters where Maren appears?' },
  { id: 'S08', place: 'studio', prompt: 'Bring back the way the page looked before' },
  { id: 'S09', place: 'studio', prompt: 'Yes, do that.', priorTurns: [{ by: 'claude', text: 'Want me to switch to night mode?', status: 'done' }] },
  { id: 'S10', place: 'studio', prompt: 'Pon el tema oscuro para escribir' },
  // Notes (10)
  { id: 'N01', place: 'notes', prompt: 'Newest first' },
  { id: 'N02', place: 'notes', prompt: 'Can you sort my notes oldest first?' },
  { id: 'N03', place: 'notes', prompt: 'Show only my notes on the sluice' },
  { id: 'N04', place: 'notes', prompt: 'Could you gather everything I wrote about salt in chronological order?' },
  { id: 'N05', place: 'notes', prompt: 'Hide the other notes and just show the character sketches' },
  { id: 'N06', place: 'notes', prompt: 'Can I read this in Proof night?' },
  { id: 'N07', place: 'notes', prompt: 'Make the text a bit larger and easier on my eyes' },
  { id: 'N08', place: 'notes', prompt: 'Clear the filter so I can see all my notes again' },
  { id: 'N09', place: 'notes', prompt: 'Put my notes that contradict chapter 1 side by side' },
  { id: 'N10', place: 'notes', prompt: 'Mach die Schrift etwas größer' },
  // Graph (10)
  { id: 'G01', place: 'graph', prompt: 'Show only what connects to this book' },
  { id: 'G02', place: 'graph', prompt: 'Can you zoom in on the sea cluster?' },
  { id: 'G03', place: 'graph', prompt: 'Could you fade out everything unrelated to the winter storm?' },
  { id: 'G04', place: 'graph', prompt: 'Bring the maritime notes to the front' },
  { id: 'G05', place: 'graph', prompt: 'Can we group the graph by motif instead?' },
  { id: 'G06', place: 'graph', prompt: 'Switch to the constellation view' },
  { id: 'G07', place: 'graph', prompt: 'Make it look like old parchment at dusk' },
  { id: 'G08', place: 'graph', prompt: 'Undo that graph change' },
  { id: 'G09', place: 'graph', prompt: 'Step back' },
  { id: 'G10', place: 'graph', prompt: 'Highlight everything linked to Maren Voss and quiet the rest' },
  // Six more short ordinary requests (complaints, theme/mode shorthands, restore)
  { id: 'X01', place: 'reader', prompt: 'go mordant' },
  { id: 'X02', place: 'reader', prompt: 'mordant please' },
  { id: 'X03', place: 'reader', prompt: 'night please' },
  { id: 'X04', place: 'reader', prompt: 'too bright' },
  { id: 'X05', place: 'reader', prompt: 'my eyes hurt' },
  { id: 'X06', place: 'reader', prompt: 'back to how it was' },
];

// 14 plain book questions reported in review + 200 more drawn from the ten public-domain seed books
// (rooms, ships, proofs, letters, shelves, light, notes, sides, order, etc.) — NOT ONE may leave quick.
const REVIEWER_BOOK_QUESTIONS = [
  'What does it look like?',
  'Why is the sea darker here?',
  'Who is in the engine room?',
  'Does Ahab bring the boat back?',
  'He went back to the proof, why?',
  'What is on the shelf?',
  'Is it just the words he objects to?',
  'Why does she gather them?',
  'What does leading mean here?',
  'Is the measure of a man his work?',
  'Why did the town collapse?',
  'Is the graph of her grief real?',
  'Who sails alongside them?',
  'why is he warmer to her now',
];

const TWO_HUNDRED_SEED_BOOK_QUESTIONS = [
  // Moby-Dick (ships, rooms, sea, light, sides, order, measure, leading, gather, shelves) — 20
  'What does the cabin look like?',
  'Who sleeps in the narrow room beside the inn?',
  'Why is the water darker near the bow?',
  'Who stands alongside Starbuck at the rail?',
  'What is stacked on the lower shelf of the try-works?',
  'Why does Queequeg gather the harpoons before dawn?',
  'What does leading the boats mean in whaling?',
  'What is the measure of the Pequod’s deck?',
  'Why did the spar collapse in the squall?',
  'Does Ishmael expect the ship to reach port?',
  'Who commands the starboard side of the ship?',
  'What order does Ahab give the crew at dusk?',
  'Why is the lantern light dimmer in the fog?',
  'Whose letters are kept in the sea chest?',
  'What proof does Stubb want of the white whale?',
  'Is it just the words of the prophecy that haunt him?',
  'Why is Flask warmer toward Pip here?',
  'What is the contrast between Starbuck and Ahab?',
  'How many boats are lowered from the lee side?',
  'Which sea chart does the mate study?',
  // Pride and Prejudice (rooms, letters, notes, order, sides, light, warmer, look like) — 20
  'What does Pemberley’s drawing room look like?',
  'Why is Darcy warmer to Elizabeth at Pemberley?',
  'Whose letter arrives before breakfast?',
  'What proof does Wickham offer of his grievance?',
  'Why does Jane gather the family in the parlour?',
  'What is on the top shelf of Mr. Bennet’s study?',
  'Who sits alongside Bingley at the assembly?',
  'Why did Lydia’s scheme nearly collapse?',
  'What does this short note from Charlotte say?',
  'Is it just the words of the refusal that sting him?',
  'Which side of the argument does Mr. Gardiner take?',
  'What is the measure of Lady Catherine’s pride?',
  'Why is the morning room brighter than the hall?',
  'Who brings news from Netherfield?',
  'In what order do the sisters dance at Meryton?',
  'What does leading her to the carriage signal?',
  'Why is the mood darker after the elopement?',
  'What kind of room is the breakfast parlour?',
  'How many letters does Collins send to Longbourn?',
  'Why does Elizabeth distrust Caroline’s notes?',
  // Walden (rooms, light, shelves, measure, order, notes, woods, darker, warmer, proof) — 20
  'What does Thoreau’s cabin room look like?',
  'What is kept on the pine shelf by the window?',
  'What is the measure of Walden Pond’s depth?',
  'Why is the pond water darker in November?',
  'What proof does he give for simple living?',
  'Why does he gather driftwood along the shore?',
  'Is it just the words of commerce he rejects?',
  'Who walks alongside the railroad track in winter?',
  'Why is the hearth warmer than the loft?',
  'What notes does he keep of the bean-field?',
  'In what order do the seasons arrive in the book?',
  'Why did the old cellar wall collapse?',
  'What does the morning light mean to him?',
  'Which side of the pond freezes first?',
  'What does leading a quiet life mean here?',
  'How much room does one traveler need?',
  'What is the contrast between town and woods?',
  'Who visits the cabin in the evening light?',
  'Does the ice harvest leave any letters behind?',
  'What is the size of his desk by the door?',
  // Frankenstein (rooms, ships, letters, proof, light, darker, collapse, warmer, alongside) — 20
  'What does Victor’s upper room look like?',
  'Why is the Arctic sea darker around Walton’s ship?',
  'Whose letters frame the entire story?',
  'What proof does the magistrate ask of Victor?',
  'Why does Victor collapse after the fever?',
  'Who sits alongside Elizabeth in Geneva?',
  'What is on the shelf in the attic workshop?',
  'Why is the creature warmer toward the De Laceys?',
  'What notes does Walton keep aboard the ship?',
  'Is it just the words of the journal that horrify him?',
  'Why does the creature gather firewood at night?',
  'Which side of the glacier do they meet on?',
  'What is the measure of Victor’s guilt here?',
  'In what order does Victor tell his history?',
  'What does the candle light reveal in the gloom?',
  'Who is trapped in the ship’s cabin with the ice?',
  'What does leading Walton northward symbolize?',
  'Why is the contrast between Clerval and Victor sharp?',
  'Does Justine have any proof of innocence?',
  'What happens in the inn room at Evian?',
  // The Odyssey (ships, sea, light, rooms, order, sides, gather, warmer, darker, proof) — 20
  'What does Menelaus’s hall look like?',
  'Why is the wine-dark sea darker after sunset?',
  'How many ships sail alongside Odysseus from Troy?',
  'What proof does Penelope ask of the stranger?',
  'Why do the suitors gather in the great room?',
  'Which side of the strait holds Scylla’s cliff?',
  'What order does Circe give before they sail?',
  'Why is Athena warmer toward Telemachus here?',
  'What is the measure of the bow’s strength?',
  'Why did the raft collapse in Poseidon’s storm?',
  'What light shines from the hearth of Scheria?',
  'Is it just the words of the bard that move him?',
  'Who sleeps in the upper room above the hall?',
  'What does leading the crew past the Sirens require?',
  'Where does Eumaeus keep provisions on the shelf?',
  'Whose ship carries Telemachus back to Ithaca?',
  'What is the contrast between Calypso and Penelope?',
  'Why does the sky grow darker near Thrinacia?',
  'What sign serves as proof of the olive-tree bed?',
  'In what order do the shades approach the trench?',
  // Meditations (notes, order, measure, light, proof, words, collapse, warmer, leading, room) — 20
  'What does the order of nature mean to Marcus?',
  'What is the measure of a good act here?',
  'Why does he call these private notes reminders?',
  'Is it just the words of the Stoics he repeats?',
  'What proof of reason does he cite in Book II?',
  'Why does he say empires collapse like dust?',
  'What does leading by duty mean in this passage?',
  'Why is his tone warmer when recalling Antoninus?',
  'What is the contrast between fame and virtue?',
  'What does the inner citadel look like?',
  'Who stands alongside him on the Danube frontier?',
  'Why is the mood darker in the camp entries?',
  'What room does he leave for anger?',
  'What does the light of reason clarify?',
  'Why does he gather maxims from Epictetus?',
  'Which side of a quarrel should a ruler examine?',
  'In what order were these notebooks written?',
  'Does a short letter from Fronto appear here?',
  'What is on the margin of this maxim?',
  'Why does he warn against empty words?',
  // Phaedrus (words, proof, letters, order, light, warmer, darker, leading, measure, notes) — 20
  'What does the plane-tree bank look like?',
  'What proof does Socrates give of the soul’s motion?',
  'Why does Phaedrus hide the written speech in his cloak?',
  'Is it just the words of Lysias that Socrates questions?',
  'What is the order of the three speeches?',
  'Why does he distrust written letters as memory?',
  'What does leading the soul mean in rhetoric?',
  'Who walks alongside Socrates outside the wall?',
  'Why is the midday light so bright by the Ilissus?',
  'What is the measure of a true speech here?',
  'Why is the tone warmer in the palinode?',
  'What is the contrast between the two horses?',
  'Why does the dark horse pull off course?',
  'What notes does Thamus make about writing?',
  'Which side of the river do they sit on?',
  'Why does the chariot nearly collapse in the myth?',
  'What room does philosophy leave for madness?',
  'Why does Socrates gather the two kinds of division?',
  'How does the myth of the cicadas sound?',
  'What does the graph of the soul’s ascent imply?',
  // Jane Eyre (rooms, light, letters, shelf, darker, warmer, collapse, notes, sides, proof) — 20
  'What does the red room at Gateshead look like?',
  'Why is the corridor darker on the third floor?',
  'What is on the shelf in Miss Temple’s room?',
  'Whose letter summons Jane back to Gateshead?',
  'Why is Rochester warmer after the fire?',
  'What proof does Mason bring to the church?',
  'Why did the wedding ceremony collapse at the altar?',
  'Who sits alongside Jane at Moor House?',
  'Is it just the words of St. John that chill her?',
  'What notes does Jane keep at Lowood?',
  'Which side of Thornfield overlooks the orchard?',
  'What is the measure of Jane’s independence?',
  'In what order do the five houses appear?',
  'What does the candle light show in the mirror?',
  'Why does Mrs. Fairfax gather the servants?',
  'What does leading a plain life mean to Jane?',
  'What is the contrast between Lowood and Thornfield?',
  'Who whispers outside the attic room?',
  'Why is the moorland air brighter in June?',
  'Does the ship to India ever sail with Jane?',
  // The Divine Comedy (light, darker, order, circles, proof, words, warmer, collapse, sides, leading) — 20
  'What does the dark wood look like in Canto I?',
  'Why is the air darker below the third circle?',
  'Who walks alongside Dante through Inferno?',
  'In what order are the sins arranged in Hell?',
  'What light shines above the mountain of Purgatory?',
  'Why does Dante collapse at the end of Canto V?',
  'What proof of grace does Virgil show Charon?',
  'Is it just the words above the gate that frighten him?',
  'Why is Beatrice warmer in the higher spheres?',
  'What does leading Dante up the terrace require?',
  'What is the measure of each ring’s punishment?',
  'Which side of the path holds the tombs?',
  'Why do the shades gather near the bank of Acheron?',
  'What ship crosses the water toward Purgatory?',
  'What is the contrast between Minos and Cato?',
  'What room is left for pity in Malebolge?',
  'Whose letters or chronicles does Cacciaguida recall?',
  'What notes explain the three beasts at the start?',
  'Why is the river brighter in the Earthly Paradise?',
  'What does the steep shelf of the cliff hold?',
  // Sherlock Holmes (rooms, letters, notes, proof, light, order, shelf, darker, collapse, ships) — 20
  'What does the sitting room at Baker Street look like?',
  'What is kept on the chemical shelf by the hearth?',
  'What proof does Holmes find on the muddied boot?',
  'Whose letter arrives from Bohemia?',
  'Why is the London fog darker along the Thames?',
  'Who rides alongside Holmes in the hansom cab?',
  'What notes does Watson keep in his dispatch box?',
  'In what order do the clues point to the banker?',
  'Why did the Red-Headed League suddenly collapse?',
  'Is it just the words of the cipher that betray him?',
  'What ship sails down the river in the case?',
  'Why is Holmes warmer toward Irene Adler?',
  'Which side of the street does the pawnshop face?',
  'What is the measure of the footprint in the clay?',
  'What does the gas light reveal on the envelope?',
  'Why does Lestrade gather witnesses in the hall?',
  'What does leading the client to the vault prove?',
  'What is the contrast between Mycroft and Sherlock?',
  'Who waits in the inner room behind the curtain?',
  'Does the graph of the railway timetable solve it?',
];

const TEN_CONTROLS = [
  { id: 'C01', place: 'reader', prompt: 'Who is speaking here?' },
  { id: 'C02', place: 'reader', prompt: 'What is the theme of this chapter?' },
  { id: 'C03', place: 'reader', prompt: 'Does the motif of water work here?' },
  { id: 'C04', place: 'reader', prompt: 'Why did he hesitate at the door?' },
  { id: 'C05', place: 'reader', prompt: 'Queequeg?' },
  { id: 'C06', place: 'studio', prompt: 'Why is the margin of error important to Tomas?' },
  { id: 'C07', place: 'studio', prompt: 'Does the library scene drag?' },
  { id: 'C08', place: 'studio', prompt: 'Tighten the rhythm of this sentence without losing her restraint.' },
  { id: 'C09', place: 'notes', prompt: 'Does Maren’s voice note match chapter 1?' },
  { id: 'C10', place: 'reader', prompt: 'Wait — what did we say earlier about the barometer?' },
];

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-rearrange-ordinary-')));
const put = (rel, data) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
};

await ensureArchiveLayout(dir);
put('books/w-skerry/meta.json', {
  id: 'w-skerry', title: 'The Winter Skerry', author: 'H. M. Mercer', year: 1911,
  textIds: ['t-skerry-1'], anchorTexts: ['t-skerry-1'],
});
put('books/w-skerry/text/001.json', {
  id: 't-skerry-1', workId: 'w-skerry', n: 1, title: 'The Outer Quay', form: 'prose', footnotes: [],
  blocks: [
    { id: 't-skerry-1:1', n: 1, kind: 'p', text: 'Alden stood on the quay speaking softly to the pilot about the missing barometer.' },
  ],
});
put('manuscripts/ms-estuary/01-ch.md', 'Maren Voss kept both hands folded on the edge of the oak table.\n');
put('manuscripts/ms-estuary/manuscript.json', {
  id: 'ms-estuary', title: 'The Glass Estuary', kind: 'novel',
  chapters: [{ id: 'ms-estuary/01', n: 1, title: 'The Sluice Hearing', file: '01-ch.md', words: 12 }],
});
put('manuscripts/ms-estuary/belongs.json', { folders: ['The Glass Estuary'], showFirst: false });
put('memory/notes/The Glass Estuary/Maren Voss.md', '---\ntitle: Maren Voss\n---\nSparse, dry, exact.\n');
put('memory/note-privacy.json', { version: 1, defaultPolicy: 'deny', folders: { 'The Glass Estuary': 'allow' }, notes: {} });
await ensureNoteIndexReady(dir, { force: true });

const seen = [];
let mode = 'plain';
setConversationRunner(async (call) => {
  seen.push(call);
  let out = 'Done.';
  if (mode === 'reader-invalid-then-valid') {
    out = call.prompt.includes('Previous action was not valid')
      ? 'Increased type size.\n\n```alexandria-actions\n{"do":[{"verb":"tokens.tune","target":{},"params":{"size":21},"why":"Larger type."}],"memory":[],"crux":null}\n```'
      : 'Trying to tune.\n\n```alexandria-actions\n{"do":[{"verb":"tokens.tune","target":{},"params":{"size":999},"why":"Too big."}],"memory":[],"crux":null}\n```';
  }
  call.onDelta?.(out);
  return out;
});

const srv = await startServer({ archiveDir: dir, port: 0 });
const post = async (url, body) => {
  const res = await fetch(`http://${srv.host}:${srv.port}${url}`, {
    method: 'POST',
    headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  assert.ok(res.status < 300, `${url} -> ${res.status}: ${text.slice(0, 200)}`);
  return text;
};

const STATE = (place) => ({
  theme: 'mordant',
  light: 'day',
  ...(place === 'graph' ? { graphName: 'Celestial', motifs: ['Sea', 'Storm', 'Maren Voss'] } : {}),
  supportedVerbs: ['theme.switch', 'tokens.tune', 'layout.arrange', 'list.arrange', 'library.order', 'library.pull', 'desk.set', 'passages.gather', 'thread.follow', 'page.fold', 'draft.aim', 'view.revert', 'graph.direct'],
});
const ANCHOR = (place) => {
  if (place === 'reader') return { workId: 'w-skerry', textId: 't-skerry-1', block: 't-skerry-1:1', quote: 'Alden stood on the quay' };
  if (place === 'studio') return { ref: 'ms-estuary/01:1', textId: 'ms-estuary/01', quote: 'Maren Voss kept both hands folded' };
  if (place === 'notes') return { ref: 'note:The Glass Estuary/Maren Voss.md' };
  return { refs: ['w-skerry'] };
};

try {
  await check('All 46 ordinary arranging requests match asksForRearrange and never downgrade to quick under auto', () => {
    assert.equal(FORTY_ARRANGING.length, 46);
    for (const item of FORTY_ARRANGING) {
      assert.equal(
        asksForRearrange(item.prompt, { place: item.place, priorTurns: item.priorTurns || [] }),
        true,
        `${item.id} (${item.place}) should match asksForRearrange: "${item.prompt}"`
      );
      if (!item.priorTurns) {
        const r = routeQuestion({ prompt: item.prompt, quote: ANCHOR(item.place).quote || '', place: item.place, agent: 'claude' });
        assert.notEqual(r.tier, 'quick', `${item.id} (${item.place}) must not downgrade to quick (${r.reason}): "${item.prompt}"`);
      }
    }
  });

  await check('All 10 literary/editorial control questions stay off the 18 KB full vocabulary', () => {
    for (const item of TEN_CONTROLS) {
      assert.equal(
        asksForRearrange(item.prompt, { place: item.place }),
        false,
        `${item.id} (${item.place}) must NOT pull full vocab: "${item.prompt}"`
      );
    }
  });

  await check('All 14 reviewer book questions and 200 seed-novel book questions stay on the short quick path (0/214 false positives)', () => {
    assert.equal(REVIEWER_BOOK_QUESTIONS.length, 14);
    assert.equal(TWO_HUNDRED_SEED_BOOK_QUESTIONS.length, 200);
    const all = [...REVIEWER_BOOK_QUESTIONS, ...TWO_HUNDRED_SEED_BOOK_QUESTIONS];
    const leakedRearrange = [];
    const leakedQuick = [];
    const leakedQuickKey = [];
    for (const q of all) {
      if (asksForRearrange(q, { place: 'reader' })) leakedRearrange.push(q);
      const rNormal = routeQuestion({ prompt: q, quote: 'Alden stood on the quay.', place: 'reader', agent: 'claude' });
      if (rNormal.reason === 'rearrange') leakedQuick.push(`${q} (${rNormal.tier}/${rNormal.reason})`);
      const rQuick = routeQuestion({ trigger: 'quick', prompt: q, quote: 'Alden stood on the quay.', place: 'reader', agent: 'claude' });
      if (rQuick.tier !== 'quick' && rQuick.reason === 'rearrange') leakedQuickKey.push(`${q} (${rQuick.tier}/${rQuick.reason})`);
    }
    assert.deepEqual(leakedRearrange, [], `Book questions wrongly matched asksForRearrange: ${leakedRearrange.join(' | ')}`);
    assert.deepEqual(leakedQuick, [], `Book questions routed as rearrange under Ask: ${leakedQuick.join(' | ')}`);
    assert.deepEqual(leakedQuickKey, [], `Book questions left quick under Quick Ask: ${leakedQuickKey.join(' | ')}`);

    // Specifically verify every one of the 14 reviewer questions stays tier='quick' under both Ask and Quick Ask.
    for (const q of REVIEWER_BOOK_QUESTIONS) {
      const rAsk = routeQuestion({ prompt: q, quote: 'Alden stood on the quay.', place: 'reader', agent: 'claude' });
      const rQuick = routeQuestion({ trigger: 'quick', prompt: q, quote: 'Alden stood on the quay.', place: 'reader', agent: 'claude' });
      assert.equal(rAsk.tier, 'quick', `Reviewer question left quick in Ask (${rAsk.tier}/${rAsk.reason}): "${q}"`);
      assert.equal(rQuick.tier, 'quick', `Reviewer question left quick in Quick Ask (${rQuick.tier}/${rQuick.reason}): "${q}"`);
    }
  });

  await check('End-to-end Reader Ask and Quick Ask keep plain book questions on the compact short prompt (no shell vocab, no tools)', async () => {
    for (const q of ['What does it look like?', 'Why is the sea darker here?', 'Who is in the engine room?', 'Does Ahab bring the boat back?', 'He went back to the proof, why?']) {
      const idx = seen.length;
      await post('/api/conversations', {
        agent: 'claude',
        model: 'auto',
        place: 'reader',
        allowRearrange: true,
        state: STATE('reader'),
        prompt: q,
        anchor: ANCHOR('reader'),
      });
      const call = seen[idx];
      assert.ok(!call.prompt.includes('Shell vocabulary'), `Plain question pulled Shell vocabulary: "${q}"`);
      assert.equal(call.useMcp, false, `Plain question enabled MCP tools: "${q}"`);
      assert.equal(call.effort, 'low', `Plain question lost low effort: "${q}"`);
      assert.ok(call.prompt.length < 2500, `Plain question prompt too large (${call.prompt.length} chars): "${q}"`);
    }
  });

  await check('End-to-end /api/conversations delivers full vocab for representative arranging phrases across all 4 places under auto', async () => {
    const sample = [
      FORTY_ARRANGING.find((x) => x.id === 'R01'),
      FORTY_ARRANGING.find((x) => x.id === 'R04'),
      FORTY_ARRANGING.find((x) => x.id === 'R05'),
      FORTY_ARRANGING.find((x) => x.id === 'R06'),
      FORTY_ARRANGING.find((x) => x.id === 'R07'),
      FORTY_ARRANGING.find((x) => x.id === 'R09'),
      FORTY_ARRANGING.find((x) => x.id === 'R10'),
      FORTY_ARRANGING.find((x) => x.id === 'S01'),
      FORTY_ARRANGING.find((x) => x.id === 'N06'),
      FORTY_ARRANGING.find((x) => x.id === 'G02'),
      FORTY_ARRANGING.find((x) => x.id === 'G03'),
    ];
    for (const item of sample) {
      const idx = seen.length;
      await post('/api/conversations', {
        agent: 'claude',
        model: 'auto',
        place: item.place,
        graph: item.place === 'graph' ? 'celestial' : null,
        allowRearrange: true,
        state: STATE(item.place),
        prompt: item.prompt,
        anchor: ANCHOR(item.place),
      });
      const p = seen[idx].prompt;
      const hasFull = item.place === 'graph' ? p.includes('Graph vocabulary (') : p.includes('Shell vocabulary');
      assert.ok(hasFull, `${item.id} (${item.place}) missed full vocabulary under auto: "${item.prompt}"`);
    }
  });

  await check('50 fresh hurried/out-of-order/misspelt requests and 18 review cases reach rearrange, while 80 fresh tricky book questions and 2 false positives stay off rearrange', () => {
    const ownHurriedRequests = [
      'letters larger', 'margins wider', 'type a bit smaller', 'lines further apart',
      'column a little narrower', 'screen dimmer', 'spacing bigger', 'text slightly larger',
      'page too dark', 'lines too close', 'column too wide', 'margins too cramped',
      'smaler font', 'widre margins', 'ngiht mode', 'lgiht mode',
      'leters bigger', 'sidebr off', 'less cluter', 'more spcing',
      'warme light', 'colurs softer', 'dimer please', 'centr on ahab',
      'fulscreen', 'narower column',
      'no sidebar', 'no bars', 'lose the sidebar', 'ditch the bar',
      'zen mode', 'distraction free', 'only the words', 'just the book',
      'lights out', 'softer light', 'less glare', 'hurting my eyes',
      'barely readable', 'darker background',
      'quiet the rest', 'dim the rest', 'hide the rest', 'only the blue ones',
      'only my highlights', 'exit full screen', 'reset the view', 'back to default',
      'more contrast', 'looser lines',
    ];
    const reviewHurriedRequests = [
      'text bigger', 'biger text', 'font too smal', 'too brigt', 'drak mode pls',
      'cant read this', 'more space betwen lines', 'narrower colum', 'get rid of the bar',
      'full screen', 'just the text', 'lights off', 'less clutter', 'calmer',
      'warmer colours', 'fade the rest', 'only the red ones', 'centre on faulkner',
    ];
    const ownTrickyQuestions = [
      'Why does the night feel so long in this chapter?',
      'Is the dark wood a symbol of sin here?',
      'When do the lights go out in the hall?',
      'Why did her anger fade so suddenly?',
      'Does the glare of the sun blind him on the road?',
      'How does the bright morning change her mood?',
      'Why is his memory of the war so dim?',
      'Is he calmer after the letter arrives?',
      'Why does she speak in a softer voice now?',
      'Does the warm wind from the south mean rain?',
      'Why does the text mention the red coat twice?',
      'Is the print of the hand in the mud his?',
      'Why is the bar of the harbour so dangerous at low tide?',
      'Who stands behind the screen in the parlour?',
      'Is the full moon a bad omen for the voyage?',
      'Why can he barely read the faded inscription?',
      'Is he just testing her patience here?',
      'Why is she the only witness left in town?',
      'What happens to the rest of the regiment after the river?',
      'Why does he keep only the red letters in the box?',
      'Who wears the blue ribbon at the fair?',
      'Does the plot center on the inheritance?',
      'What is at the centre of his quarrel with his brother?',
      'Focus on the third line: why does she hesitate?',
      'Focus on the last paragraph, what shifts in tone?',
      'Can they undo the marriage after the scandal?',
      'Could the council undo the decree before winter?',
      'Did the truce reset the border between the two kingdoms?',
      'Why did the estate fall into default after the harvest?',
      'Why does he lose his temper at the inn?',
      'How does she get rid of the unwanted suitor?',
      'Why does the narrator ditch his old companion in Paris?',
      'Why is the cottage too small for both families?',
      'Is the river too wide to cross on foot here?',
      'Why are the streets of the old quarter so narrow?',
      'How close are the two sisters by the end of Book II?',
      'Why is there so much space between the soldiers in line?',
      'What do the two lines of Latin mean here?',
      'Is the font in the chapel broken?',
      'What type of boat do the fishermen use?',
      'Why are his letters from Rome so brief?',
      'What is written in the margins of the old Bible?',
      'Why does the column of smoke rise over the hill?',
      'Whose sidebar remark interrupts the trial?',
      'Why is the room full of clutter after the auction?',
      'Does the contrast between them soften later?',
      'Why is the mode of address so formal here?',
      'What does she mean by her background in Vienna?',
      'Why can she not read his expression at dinner?',
      'Cant he see that his uncle is deceiving him?',
      'Why do her eyes fill with tears at the station?',
      'Did his remark hurt her pride more than her hopes?',
      'Who is the young page carrying the king’s cloak?',
      'What is her view of the marriage settlement?',
      'Why does he turn back at the crossroads?',
      'Who sits on the left of the magistrate?',
      'Does she have the right to refuse the offer?',
      'Why does he hide the silver under the floorboards?',
      'What does the portrait show about his grandfather?',
      'Why did the family move north after the fire?',
      'Does the quiet in the house frighten the children?',
      'Why are the colours of the tapestry faded?',
      'What does the clutter on his desk say about him?',
      'Why is the scene calmer than the chapter before?',
      'Why did he leave the rest of the letter unread?',
      'Is it just the words of the oath that bind him?',
      'What does the red light on the pier signify?',
      'Why does the speaker turn off the lamp before speaking?',
      'Could she really get rid of the debt so easily?',
      'Why does he say the law is blinding them?',
      'Is the prose intentionally cramped in this scene?',
      'Why does the soldier look at the dark sky before dawn?',
      'How does the narrator focus on the child’s fear?',
      'Why does the bishop object to the new translation?',
      'What happens when the troops zoom past the ridge?',
      'Why is his handwriting so tiny in the postscript?',
      'Who sits in the calm centre of the storm?',
      'Why does she want less noise in the parlour?',
      'What makes the winter sky look so harsh here?',
      'Does he ever go back to how it was before the war?',
    ];

    const reviewUndoBlocking = [
      'undo what you did', 'undo those changes', 'undo all that', 'undo your changes', 'undo again',
      'undo the dark mode', 'undo the sidebar', 'revert the font', 'revert the page',
      'undo taht', 'undo twice', 'undo the sorting', 'undo the grouping', 'undo the highlighting',
      'revert it back', 'revert to before', 'fade out the other books', 'dim out the old notes',
      'take back that change', 'put back the sidebar',
    ];
    const reviewNewHurried = [
      'txt biger', 'bigr letters', 'font up', 'smaller txt plz', 'text to big', 'bit larger',
      'increse font size', 'serif font pls', 'its glaring', 'screen too white', 'dim it', 'nite mode',
      'back to light', 'sepia', 'colors too harsh', 'hdie sidebar', 'collapse left panel', 'fullscren',
      'too busy', 'shwo notes', 'notes on the right', 'two pages side by side', 'one column',
      'justify text', 'spred the dots', 'bigger dots', 'only books', 'colour by author', 'wider editor',
    ];
    const reviewPoliteUndoQuestions = [
      'can you undo that?',
      'could you undo that?',
      'can you undo that for me?',
      'undo that?',
      'could you revert the font?',
      'can you undo the dark mode?',
      'can you undo that please?',
      'can you take that back?',
      'can you dim it?',
      'please, can you undo that?',
      'ok, could you please put the sidebar back?',
      'hey, can we undo that?',
      'and will you revert that?',
      'could we undo that?',
      'can you just undo that?',
      'can you go ahead and undo that?',
      'sorry, can you undo that?',
      'Claude, can you undo that?',
      'now can you undo it?',
      'so can you undo that?',
      'actually can you undo that?',
      'can i undo that?',
      'Claude, could you please just revert that?',
      'sorry, would you take that back?',
      'actually, undo that',
      'could you, please, undo that?',
      'can you, Claude, undo that?',
    ];
    const reviewAndQuestions = [
      'Why did he gamble and lose everything?',
      'Did they sail away and lose the rest?',
      'Did the ship turn and drop all its sails?',
      'Why does she get up and switch off the light?',
      'Why does he want to undo the past?',
      'Can the curse be undone?',
      'Is the light meant to dim there?',
      'Would he fade the rest of them out if he could?',
      'did she undo it?',
    ];

    for (const q of [...ownHurriedRequests, ...reviewHurriedRequests, ...reviewUndoBlocking, ...reviewNewHurried, ...reviewPoliteUndoQuestions]) {
      assert.equal(asksForRearrange(q, { place: 'reader' }), true, `Hurried/undo request missed asksForRearrange: "${q}"`);
      const r = routeQuestion({ prompt: q, quote: 'Alden stood on the quay.', place: 'reader', agent: 'claude' });
      assert.notEqual(r.tier, 'quick', `Hurried/undo request downgraded to quick (${r.reason}): "${q}"`);
    }

    const leaked = [];
    for (const q of [...ownTrickyQuestions, ...reviewAndQuestions]) {
      if (asksForRearrange(q, { place: 'reader' })) leaked.push(`asksForRearrange: ${q}`);
      const r = routeQuestion({ prompt: q, quote: 'Alden stood on the quay.', place: 'reader', agent: 'claude' });
      if (r.reason === 'rearrange') leaked.push(`route=rearrange: ${q}`);
    }
    assert.deepEqual(leaked, [], `Plain book questions leaked to rearrange: ${leaked.join(' | ')}`);

    for (const fp of ['Focus on the second sentence: what is it saying?', 'Undo the treaty, could they?', 'did she undo it?']) {
      assert.equal(asksForRearrange(fp, { place: 'reader' }), false, `Must stay off asksForRearrange: "${fp}"`);
      const r = routeQuestion({ prompt: fp, quote: 'Alden stood on the quay.', place: 'reader', agent: 'claude' });
      assert.equal(r.tier, 'quick', `Must stay quick (${r.tier}/${r.reason}): "${fp}"`);
    }
  });

  await check('Long comma-separated word lists stay linear (well under 100 ms for 25 and 200 words)', () => {
    const names25 = 'Anna, Boris, Clara, Denis, Elena, Fedor, Galina, Hugo, Irina, Jonas, Katya, Lev, Maria, Nikolai, Olga, Pavel, Rosa, Sergei, Tanya, Ulrich, Vera, Wanda, Yuri, Zoya, Arkady — which of them never speaks?';
    const words200 = Array.from({ length: 200 }, (_, i) => (i % 5 === 0 ? 'please' : `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i * 7) % 26))}`)).join(', ') + ' — which one never speaks?';
    const repeatedKeywords200 = Array.from({ length: 200 }, (_, i) => ['please', 'so', 'now', 'just', 'sorry', 'and', 'actually', 'ok'][i % 8]).join(', ') + ' — what does this mean?';
    const spacedKeywords200 = Array.from({ length: 200 }, (_, i) => ['please', 'so', 'now', 'just', 'sorry', 'and', 'actually', 'ok'][i % 8]).join(' ') + ' what does this mean?';

    for (const sample of [names25, words200, repeatedKeywords200, spacedKeywords200]) {
      const t0 = performance.now();
      const matched = asksForRearrange(sample, { place: 'reader' });
      const routed = routeQuestion({ prompt: sample, quote: 'Alden stood on the quay.', place: 'reader', agent: 'claude' });
      const elapsed = performance.now() - t0;
      assert.equal(matched, false, `List question should not match asksForRearrange: ${sample.slice(0, 60)}`);
      assert.notEqual(routed.reason, 'rearrange', `List question should not route as rearrange: ${sample.slice(0, 60)}`);
      assert.ok(elapsed < 100, `List question took ${elapsed.toFixed(1)} ms (expected < 100 ms): ${sample.slice(0, 60)}`);
    }
  });

  await check('End-to-end /api/conversations delivers full vocab for hurried/misspelt and undo requests under auto', async () => {
    for (const q of [
      'text bigger', 'font too smal', 'drak mode pls', 'cant read this', 'get rid of the bar', 'fade the rest',
      'centre on faulkner', 'undo what you did', 'revert the font', 'dim it', 'txt biger', 'two pages side by side',
      'can you undo that?', 'could you undo that?', 'can you undo that for me?', 'undo that?',
      'could you revert the font?', 'can you undo the dark mode?', 'can you undo that please?',
      'can you dim it?', 'can you take that back?', 'could we undo that?', 'can you just undo that?',
      'can you go ahead and undo that?', 'sorry, can you undo that?', 'Claude, can you undo that?', 'can i undo that?',
      'could you, please, undo that?', 'can you, Claude, undo that?',
    ]) {
      const idx = seen.length;
      await post('/api/conversations', {
        agent: 'claude',
        model: 'auto',
        place: 'reader',
        allowRearrange: true,
        state: STATE('reader'),
        prompt: q,
        anchor: ANCHOR('reader'),
      });
      assert.ok(seen[idx].prompt.includes('Shell vocabulary'), `Hurried request missed Shell vocabulary under auto: "${q}"`);
    }
  });

  await check('Plain Reader Ask gets compact one-line rearrange verbs (no 18 KB JSON) and retries with full vocab on invalid action', async () => {
    mode = 'reader-invalid-then-valid';
    const start = seen.length;
    const sse = await post('/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'reader',
      allowRearrange: true,
      state: STATE('reader'),
      prompt: 'What is the theme of this chapter?',
      anchor: ANCHOR('reader'),
    });
    assert.equal(seen.length - start, 2, 'Expected initial compact call + 1 full-vocab retry');
    assert.ok(!seen[start].prompt.includes('Shell vocabulary'), 'Call 1 omits 18 KB shell JSON');
    assert.ok(seen[start].prompt.includes('Available rearrange verbs'), 'Call 1 includes compact one-line rearrange verbs in Reader');
    assert.ok(seen[start + 1].prompt.includes('Shell vocabulary'), 'Retry call includes full Shell vocabulary');
    assert.ok(seen[start + 1].prompt.includes('Previous action was not valid'), 'Retry call explains validation failure');
    assert.ok(sse.includes('"verb":"tokens.tune"') && sse.includes('"size":21'), 'Retried action applied in Reader');
  });
} finally {
  resetConversationRunner();
  await srv.close();
  await closeAllNoteIndexes();
  await closeArchiveIndex(dir);
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
