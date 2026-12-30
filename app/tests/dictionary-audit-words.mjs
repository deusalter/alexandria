#!/usr/bin/env node
// Fixed 45-word offline lookup regression check drawn from the 200-word seed-book audit (handoff/words.md):
// verifies base forms, parts of speech, sentence-matched first meanings, old-sense tagging, and honest unknowns
// with no network calls and no agent.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { lookUp } from '../server/dictionary/lookup.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const firstOf = (ans) => {
  const e0 = ans.entries?.[0];
  if (!e0) return { word: '', pos: '', def: '', tag: '', source: '' };
  if (e0.groups?.length) {
    const g = e0.groups[0], s = g.senses[0];
    return { word: e0.word.toLowerCase(), pos: g.pos, def: s?.definition || '', tag: s?.tag || e0.tag || '', source: s?.source || e0.source || '' };
  }
  return { word: e0.word.toLowerCase(), pos: e0.pos || '', def: e0.brief || '', tag: e0.tag || '', source: e0.source || '' };
};

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-dict-audit-'));
const archiveDir = path.join(root, 'archive');
await ensureArchiveLayout(archiveDir);

const ask = (word, before, after, year) => lookUp(archiveDir, { word, before, after, year, places: false });

try {
  // 45 fixed cases spanning old main meanings, inflected/archaic forms, old spellings, nautical/legal/rare,
  // dialect contractions, Latin clauses, and honest unknowns.
  const CASES = [
    // Victual & inflected/archaic base forms
    ['victual', 'He carried the ', ' in a sack.', 1851, { word: 'victual', pos: 'noun', defRe: /food/i }],
    ['victual', 'They ordered them to ', ' the ship before dawn.', 1851, { word: 'victual', pos: 'verb', defRe: /supply with food|provisions/i }],
    ['victuals', 'They brought the ', ' aboard.', 1851, { word: 'victuals', pos: 'noun', defRe: /supply of foods|food/i }],
    ['victualling', 'as the tavern and ', ' cellar;', 1854, { word: 'victual', pos: 'verb', defRe: /supply with food/i }],
    ['wrought', 'where Michael ', ' Vengeance upon the proud adultery.', 1321, { word: 'work', pos: 'verb', defRe: /exert|work|shape/i }],
    ['wrought', 'behind the ', ' iron gate.', 1851, { word: 'wrought', pos: 'adjective', defRe: /shaped/i }],
    ['shewn', 'it was ', ' to him in a dream.', 1851, { word: 'show', pos: 'verb', defRe: /exhibition|visible|validity/i }],
    ['clave', 'his tongue ', ' to the roof of his mouth.', 1611, { word: 'cleave', pos: 'verb', defRe: /stick or hold together/i }],
    ['durst', 'saying they ', ' not consort with him.', 1851, { word: 'dare', pos: 'verb', defRe: /courage|bold|presumptuously/i }],
    ['spake', 'We ceased not to advance because he ', ', but passed onward.', 1321, { word: 'speak', pos: 'verb', defRe: /speech|talk/i, tag: 'dated' }],
    ['strode', 'with a curt Good-night, he ', ' away.', 1899, { word: 'stride', pos: 'verb', defRe: /walk with long steps/i }],
    ['betook', 'And when to gazing farther I ', ' me.', 1321, { word: 'betake', pos: 'verb', defRe: /recourse|apply|resort/i }],
    ['Methought', '', ' that such a building then I saw;', 1321, { word: 'methinks', pos: 'verb', defRe: /seems to me/i }],
    ['dropt', 'and is not ', ' by death;', 1855, { word: 'drop', pos: 'verb', defRe: /fall/i }],
    ['drest', 'Presidents, emerge, ', ' in plain coats.', 1855, { word: 'dress', pos: 'verb', defRe: /clothes/i }],
    ['tost', 'the blacksmith’s hammer, ', ' aside with precipitation', 1855, { word: 'toss', pos: 'verb', defRe: /throw or (?:toss|cast away)/i }],
    ['gallied', 'they say he is ', '.', 1851, { word: 'gallied', pos: 'adjective', defRe: /worried; flurried; frightened/i }],
    ['circumstanced', 'and withal so ', ', that none may complain.', 1841, { word: 'circumstanced', pos: 'adjective', defRe: /particular position or condition/i }],
    ['disseminated', 'Pregnant with the true creed, ', ' by messengers', 1321, { word: 'disseminate', pos: 'verb', defRe: /widely known/i }],
    ['staves', 'White men with long ', ' in their hands appeared.', 1899, { word: 'staff', pos: 'noun', defRe: /strong rod or stick/i }],
    ['pens', 'I do perceive full clearly how your ', ' go closely following.', 1321, { word: 'pen', pos: 'noun', defRe: /writing implement/i }],
    ['Seeth', '', ' what place in Hell is meet for it;', 1321, { word: 'see', pos: 'verb', defRe: /perceive by sight/i }],
    ['oftenest', 'the old greybeards will ', ' leave their berths', 1851, { word: 'often', pos: 'adverb', defRe: /many times/i }],
    ['unmistakeable', 'a perfect specimen of an ', ' sessile cirripede', 1859, { word: 'unmistakable', pos: 'adjective', defRe: /clearly evident/i }],
    ['fishermen’s', '', ' land!', 1855, { word: 'fisherman', pos: 'noun', defRe: /catch(?:es|ing) fish|fisherman/i }],
    ['joustings', 'Those legs of thine at ', ' of the Toppo!', 1321, { word: 'joust', defRe: /mounted knights|joust/i }],
    ['bade', 'From Peter I have them; and he ', ' me err', 1321, { word: 'bid', pos: 'verb', defRe: /ask for or request earnestly|ask someone/i }],
    ['hove', 'there to have his hull ', ' out and repaired.', 1851, { word: 'heave', pos: 'verb', defRe: /lift or elevate|move or cause to move/i }],
    ['bereft', 'When of the soul ', ' the body lies,', 1321, { word: 'bereft', pos: 'adjective', defRe: /loss or deprivation/i }],
    ['doeth', 'That fame, which ', ' honour to your house,', 1321, { word: 'do', pos: 'verb', defRe: /bring about|produce|effect/i }],

    // Old main meanings & sentence-matched senses
    ['let', 'which followed them out again without ', ' or hindrance.', 1854, { word: 'let', pos: 'noun', defRe: /hindrance|impediment|retarding/i, tag: 'dated' }],
    ['want', 'So hard hath it become for ', ' of trying.', 1321, { word: 'want', pos: 'noun', defRe: /needing something that is absent/i }],
    ['awful', 'who on the morrow was to pass the ', ' boundary between life and death', 1818, { word: 'awful', pos: 'adjective', defRe: /fear or dread or terror/i, tag: 'dated' }],
    ['curious', 'I mark her step divine, her ', ' eyes a-turning,', 1855, { word: 'curious', pos: 'adjective', defRe: /eager to investigate/i }],
    ['fond', 'Or (so my ', ' fancy imaged) some accident', 1818, { word: 'fond', pos: 'adjective', defRe: /absurd or silly/i, tag: 'dated' }],
    ['physic', 'that his disease should die, nor revive to puzzle ', '.', 1643, { word: 'physic', pos: 'noun', defRe: /science of medicine|art of healing/i, tag: 'dated' }],
    ['spleen', 'It is a way I have of driving off the ', ' and regulating the circulation.', 1851, { word: 'spleen', pos: 'noun', defRe: /resentful anger/i }],
    ['sensible', 'I began to be ', ' of strange feelings.', 1851, { word: 'sensible', pos: 'adjective', defRe: /aware intuitively/i }],
    ['prove', 'they will ', ' the truth of my tale;', 1818, { word: 'prove', pos: 'verb', defRe: /establish the validity/i }],
    ['discover', 'Our first journeys ', ' to us the indifference of places.', 1841, { word: 'discover', pos: 'verb', defRe: /make known/i }],
    ['nervous', 'The ', ' language of the Common Law,', 1841, { word: 'nervous', pos: 'adjective', defRe: /force or strength in sentiment or style/i, tag: 'dated' }],
    ['demean', 'before thy neighbours Will so ', ' themselves that thou canst gloss it.', 1321, { word: 'demean', pos: 'verb', defRe: /behave|conduct|manage/i, tag: 'dated' }],
    ['brave', 'a personality as vigorous and ', ' as it was sweet,', 1841, { word: 'brave', pos: 'adjective', defRe: /courage/i }],
    ['stomach', 'a good finger, a neck, a ', ', an elbow', 1841, { word: 'stomach', pos: 'noun', defRe: /organ of digestion|alimentary/i }],
    ['fain', 'I come from there, where I would ', ' return;', 1321, { word: 'fain', pos: 'adverb', defRe: /with pleasure/i }],
    ['withal', 'so happily adapted, and ', ' so circumstanced,', 1841, { word: 'withal', pos: 'adverb', defRe: /together with this|likewise/i }],
    ['kelson', 'And that a ', ' of the creation is love,', 1855, { word: 'keelson', pos: 'noun', defRe: /longitudinal beam|keel/i }],
    ['flukes', 'How the ', ' splash!', 1855, { word: 'fluke', pos: 'noun', defRe: /lobes of the tail/i }],
    ['per diem', 'the average rate of the currents is 33 miles ', ' in summer.', 1859, { word: 'per diem', pos: 'adverb', defRe: /one every day/i }],
    ['hav’n’t', 'Oh, perhaps you ', ' got any,', 1851, { word: 'have', defRe: /have|possess|hold/i }],
    ['ne’ertheless', 'But ', ' of rising there was naught,', 1321, { word: 'nevertheless', pos: 'adverb', defRe: /notwithstanding|despite|not the less/i }],
    ['frena', 'two minute folds of skin, called by me the ovigerous ', ', which serve', 1859, { word: 'frenum', pos: 'noun', defRe: /fold of membrane/i }],
  ];

  await check(`all ${CASES.length} fixed seed-book words resolve to the right base form, POS, and first meaning`, async () => {
    for (const [word, before, after, year, want] of CASES) {
      const ans = await ask(word, before, after, year);
      assert.equal(ans.found, true, `${word}: expected found`);
      const got = firstOf(ans);
      if (want.word) assert.equal(got.word, want.word, `${word}: base form expected ${want.word}, got ${got.word}`);
      if (want.pos) assert.equal(got.pos, want.pos, `${word}: POS expected ${want.pos}, got ${got.pos}`);
      if (want.defRe) assert.match(got.def, want.defRe, `${word}: first definition "${got.def}" did not match ${want.defRe}`);
      if (want.tag) assert.equal(got.tag, want.tag, `${word}: expected tag ${want.tag}, got ${got.tag}`);
    }
  });

  await check('Latin clauses inside English books and unlisted English words answer honestly without inventing meanings', async () => {
    // Latin clauses must not return English prison slang or meeting-count senses.
    const quod = await ask('quod', 'but beforehand ‘Scias ', ' ego fui successor Petri.', 1321);
    assert.equal(quod.language.code, 'la', 'quod in Latin clause is detected as Latin');
    assert.equal(quod.found, false, 'quod without Latin dictionary reports not found');

    const quorum = await ask('quorum', '“Beati ', ' tecta sunt peccata.”', 1321);
    assert.equal(quorum.language.code, 'la', 'quorum in Latin clause is detected as Latin');
    assert.equal(quorum.found, false, 'quorum without Latin dictionary reports not found');

    // English "quorum" outside a Latin clause still resolves normally.
    const engQuorum = await ask('quorum', 'They lacked a ', ' to vote on the bill.', 1851);
    assert.equal(engQuorum.language.code, 'en');
    assert.equal(engQuorum.found, true);

    // Genuinely unlisted English words honestly return found: false (never invented).
    for (const [word, before, after, year] of [
      ['experimentised', 'Sebright expressly ', ' for this object, and failed.', 1859],
      ['bowsman', 'The mutineer was the ', ' of the mate,', 1851],
      ['camerado', 'What do you need ', '?', 1855],
    ]) {
      const ans = await ask(word, before, after, year);
      assert.equal(ans.language.code, 'en', `${word}: English`);
      assert.equal(ans.found, false, `${word}: honestly not found`);
      assert.deepEqual(ans.entries, []);
    }
  });
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
