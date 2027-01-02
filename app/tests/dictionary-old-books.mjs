#!/usr/bin/env node
// Historical sense ordering in old books: uses book year, author/translator era, surrounding words,
// and dictionary register/domain marks (archaic, obsolete, nautical, dated, vulgar) so an old book
// leads with its period meaning and never leads with a vulgar sense before 1950.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { startServer } from '../server/index.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson, safeResolve } from '../server/fs-atomic.mjs';
import { lookup } from '../server/dictionary/english.mjs';
import { lookUp } from '../server/dictionary/lookup.mjs';
import { effectiveYear, isVulgarSense } from '../server/dictionary/era.mjs';

const MODERN_BASELINE = JSON.parse(
  await fs.readFile(new URL('./fixtures/dictionary-modern-baseline.json', import.meta.url), 'utf8'),
);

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

// 221 old-book words in sentence context: drawn from the ten seeded classics and period literature.
// Each row: [word, before, after, opts, expectRe, forbidRe, note]
export const OLD_BOOK_CASES = [
  // === 1. Highlighted historical & nautical entries ===
  ['fain', 'We were', 'to button up our monkey jackets', { year: 1851 }, /well-pleased|glad|inclined/i, /preparations/i, 'Moby-Dick adj'],
  ['fain', 'where I would', 'return;', { year: 1321 }, /with pleasure|with joy|gladly/i, /preparations/i, 'Divine Comedy adv'],
  ['fain', 'Since thou wouldst', 'so inwardly discern,', { year: 1321 }, /with pleasure|with joy|gladly/i, /preparations/i, 'Divine Comedy adv before degree'],
  ['fain', 'Thou', 'wouldst have,', { year: 1321 }, /with pleasure|with joy|gladly/i, /preparations/i, 'Divine Comedy adv before modal'],
  ['fain', 'Over the souls that they would', 'be deaf.', { year: 1321 }, /with pleasure|with joy|gladly/i, /preparations/i, 'Divine Comedy adv before be'],
  ['wot', 'Brethren, I', 'that through ignorance ye did it.', { year: 1611 }, /\bknow\b/i, /witty|laughter|ingenuity/i, 'KJV wot'],
  ['wot', 'More water glideth by the mill than', 'the miller of.', { year: 1594, author: 'William Shakespeare' }, /\bknow\b/i, /witty|laughter|ingenuity/i, 'Shakespeare wot'],
  ['coffers', 'Within those richest', ', which had been good husbandmen', { year: 1321 }, /chest|valuables|money/i, /ceiling|dome|panel/i, 'Divine Comedy coffers'],
  ['coffer', 'transmutes it into a', 'of gold.', { year: 1643 }, /chest|valuables|money/i, /ceiling|dome|panel/i, 'Religio Medici coffer'],
  ['hove', 'the ship', '-to upon the open sea', { year: 1851 }, /move or cause to move|head to the wind|stop|vessel/i, /lift or elevate|utter a sound/i, 'Moby-Dick hove-to'],
  ['hove-to', 'the ship', 'upon the open sea', { year: 1851 }, /move or cause to move|head to the wind|stop|vessel/i, /lift or elevate|utter a sound/i, 'Moby-Dick hyphenated hove-to'],
  ['hove', 'the strange sail', 'in sight at dawn', { year: 1851 }, /come in sight|appear|move or cause to move/i, /lift or elevate|utter a sound/i, 'nautical hove in sight'],
  ['hove', 'there to have his hull', 'out and repaired.', { year: 1851 }, /move or cause to move|careen|haul/i, /lift or elevate|utter a sound/i, 'Moby-Dick hull hove out'],
  ['poop', 'E’en as an admiral, who on', 'and prow comes to behold', { year: 1321 }, /rear part of a ship|stern|deck/i, /obscene|feces|stupid|slang/i, 'Divine Comedy poop'],
  ['poop', 'stacked his muskets on the', '; and warning the Islanders not to approach the ship', { year: 1851 }, /rear part of a ship|stern|deck/i, /obscene|feces|stupid|slang/i, 'Moby-Dick poop'],
  ['poop', 'He stood alone upon the', 'in the cold wind.', { year: 1851 }, /rear part of a ship|stern|deck/i, /obscene|feces|stupid|slang/i, 'pre-1950 poop without ship in sentence'],
  ['squitchy', 'A boggy, soggy,', 'picture truly, enough to drive a nervous man distracted.', { year: 1851 }, /squashed|sponge|soft/i, null, 'Moby-Dick squitchy'],

  // === 2. Vulgar / obscene / modern slang never leading before 1950 ===
  ['cock', 'would have made Gallura’s', '.', { year: 1321 }, /male.*bird|chicken|faucet|gunlock/i, /obscene|penis/i, 'Divine Comedy cock'],
  ['cock', 'At dawn the', 'crowed thrice across the yard.', { year: 1818 }, /male.*bird|chicken|rooster/i, /obscene|penis/i, '1818 cock'],
  ['dike', 'Who came beside the', ', and every one gazed at us', { year: 1321 }, /barrier|water|embankment|ditch/i, /slang|offensive|lesbian/i, 'Divine Comedy dike'],
  ['oath', 'In thy good offices without an', ',', { year: 1321 }, /commitment|promise|truth|solemn/i, /profane|obscene/i, 'Divine Comedy oath'],
  ['curse', 'laid a heavy', 'upon the house and all its heirs.', { year: 1818 }, /evil|supernatural|affliction|spell/i, /profane|obscene/i, '1818 curse'],
  ['swearing', 'kept his solemn', 'before the court of law.', { year: 1643 }, /commitment|truth|promise/i, /profane|obscene/i, '1643 swearing'],
  ['balmy', 'the nights clear and', '; and my nocturnal rambles', { year: 1818 }, /mild and pleasant|soothing|fragrant/i, /slang|mentally irregular/i, 'Frankenstein balmy'],
  ['wampum', 'the giving of the white belt of', 'was the deepest pledge of honor', { year: 1851 }, /beads|shells/i, /informal terms for money/i, 'Moby-Dick wampum'],
  ['lettuce', 'planted radishes and', 'along the sunny border of the garden.', { year: 1854 }, /plant|lactuca|leaves/i, /informal terms for money/i, '1854 lettuce'],
  ['scribe', 'That theme whereof I have been made the', '.', { year: 1321 }, /written copies|manuscripts|copyist|clerk/i, /journalists/i, 'Divine Comedy scribe'],
  ['Dame', 'For certain', ', to whom, as unto death,', { year: 1321 }, /refinement|lady|mistress/i, /informal terms for a \(young\) woman/i, 'Divine Comedy Dame'],
  ['mummy', 'A', 'again endued with animation could not be so hideous', { year: 1818 }, /embalmed|dried|burial/i, /informal terms for a mother/i, 'Frankenstein mummy'],
  ['grub', 'the fat white', 'burrowing beneath the rotting bark.', { year: 1854 }, /larva|insect|beetle/i, /informal terms for a meal/i, '1854 grub'],
  ['huddle', 'they stood in a frightened', 'beneath the eaves.', { year: 1851 }, /crowd|disorganized/i, /private conference/i, '1851 huddle'],
  ['hellish', 'such a', 'malice as only fiends could harbour.', { year: 1818 }, /evil|cruel|hell/i, /\(informal\) very unpleasant/i, 'Frankenstein hellish'],
  ['beastly', 'their', 'appetite and brutish manners.', { year: 1643 }, /resembling a beast|animal|brutish/i, /\(informal\) very unpleasant/i, '1643 beastly'],
  ['flaming', 'with', 'eyes and passionate wrath.', { year: 1667 }, /passionate|burning|fire|bright/i, /informal intensifiers/i, '1667 flaming'],

  // === 3. Anachronistic modern tech / aviation / sports / drugs demoted in old books ===
  ['dank', 'the rain-dropping branches, and', 'earth.', { year: 1818 }, /cool and humid|damp|moist/i, /marijuana/i, 'Frankenstein dank'],
  ['rudder', 'fixing the', 'in a direct position, stretched myself at the bottom of the boat.', { year: 1818 }, /nautical|vessel|ship|stern/i, /aircraft|airfoil/i, 'Frankenstein rudder'],
  ['shroud', 'clung to the main', 'as the gale struck the mast.', { year: 1851 }, /nautical|sail|rope|burial|garment/i, /parachute/i, 'Moby-Dick shroud'],
  ['shroud', 'wrapped the pale body in its linen', 'for the grave.', { year: 1818 }, /burial|garment|corpse|winding/i, /parachute/i, 'Frankenstein burial shroud'],
  ['pilot', 'Under the guidance of a single', ', who steered the bark', { year: 1321 }, /guide ships|waters|steersman|helm/i, /aircraft/i, 'Divine Comedy pilot'],
  ['canopy', 'we were sheltered from its rays by a kind of', 'while we enjoyed the scene', { year: 1818 }, /covering|roof|shelter/i, /cockpit|aircraft/i, 'Frankenstein canopy'],
  ['clipper', 'a swift', 'bound round the Horn with tea.', { year: 1855 }, /sailing ship|vessel/i, /electronic circuit/i, '1855 clipper'],
  ['tackle', 'hauling at the block and', 'above the main hatch.', { year: 1851 }, /gear|ropes|masts|sails|pull/i, /football team/i, 'Moby-Dick tackle'],
  ['dugout', 'alone in a small', 'with four paddlers', { year: 1899 }, /canoe|hollowing|log/i, /baseball/i, 'Heart of Darkness dugout'],
  ['broadcast', 'scattering seed', 'over the freshly ploughed furrows.', { year: 1854 }, /sow|wide area|scatter/i, /radio|television|airwaves/i, '1854 broadcast'],
  ['mound', 'the ancient', 'rising above the valley floor.', { year: 1855 }, /hill|heap|earth/i, /baseball|pitcher/i, 'Leaves of Grass mound'],
  ['plate', 'not to hold out his', ', as if I knew already.', { year: 1841 }, /sheet of metal|dish|shallow|flat/i, /baseball|batter/i, 'Emerson plate'],
  ['gallery', 'walked along the upper', 'overlooking the courtyard.', { year: 1841 }, /porch|corridor|room|hall|balcony/i, /golf|tennis/i, 'Emerson gallery'],
  ['Fidelity', 'With steadfast', 'I bore the glorious office.', { year: 1321 }, /faithful|loyalty/i, /electronic system/i, 'Divine Comedy fidelity'],
  ['net', 'Now I see the', 'that snares you here', { year: 1321 }, /trap|netting|mesh|catch/i, /computer network|tcp/i, 'Divine Comedy net'],
  ['address', 'delivered a stirring', 'to the assembled citizens.', { year: 1841 }, /spoken communication|speech|place|manner|speak/i, /computer science/i, '1841 address'],
  ['fleet', 'the whole', 'of merchantmen sailed out of the bay.', { year: 1851 }, /ships|warships|vessels/i, /aircraft|motor vehicles/i, '1851 fleet'],
  ['flight', 'took to', 'across the dark moor before dawn.', { year: 1818 }, /escaping|fleeing|traveling by air|flying/i, /formation of aircraft/i, '1818 flight'],
  ['still', 'in the deep', 'of the winter midnight.', { year: 1820 }, /silence|quiet|tranquil/i, /photograph|movie/i, '1820 poetic still'],
  ['tally', 'keeping', 'with the meaning of all things', { year: 1855 }, /counting|bill|score|notches|account/i, /baseball/i, 'Leaves of Grass tally'],
  ['deuce', 'a', 'of a lot of blue and green', { year: 1899 }, /exclamation|devil|confusion/i, /tennis|cardinal number/i, 'Heart of Darkness deuce'],
  ['driver', 'the coach', 'cracked his whip over the four horses.', { year: 1850 }, /drives animals|coach|vehicle/i, /motor vehicle|golfer|computer/i, '1850 driver'],
  ['plane', 'the carpenter drew his', 'along the oak board.', { year: 1855 }, /carpenter|wood|two-dimensional|flat/i, /aircraft|propellers|jets/i, 'Leaves of Grass plane'],
  ['missile', 'hurled a heavy', 'from the rampart wall.', { year: 1818 }, /weapon.*thrown|projected/i, /rocket|nuclear|warhead/i, '1818 missile'],
  ['batter', 'poured the thin', 'into the hot iron skillet.', { year: 1854 }, /flour|eggs|milk|cooking/i, /baseball|ballplayer/i, '1854 batter'],
  ['beam', 'a broad oaken', 'spanning the cellar ceiling.', { year: 1851 }, /piece of wood|timber|ray|light|breadth|support|bar/i, /airplane pilots/i, '1851 beam'],
  ['beam', 'the ship had forty feet of', 'amidships.', { year: 1851 }, /breadth amidships|nautical|timber|ship/i, /airplane pilots/i, 'Moby-Dick nautical beam'],
  ['reel', 'wound the flaxen thread upon the', '.', { year: 1854 }, /winder|thread|spool|dance/i, /photographic film|movie/i, '1854 reel'],
  ['run', 'after a long', 'through the pine woods.', { year: 1854 }, /running|foot|act of|course|stream/i, /baseball/i, '1854 run'],
  ['hit', 'a heavy', 'from the iron club felled him.', { year: 1851 }, /contacting|blow|strike/i, /baseball|batter/i, '1851 hit'],
  ['pass', 'rode through the narrow mountain', 'before nightfall.', { year: 1818 }, /mountain|gap|way|leave|route/i, /baseball/i, '1818 pass'],
  ['fade', 'a slow', 'of the evening light across the hills.', { year: 1841 }, /ceasing to be visible|dim|vanish/i, /golf/i, '1841 fade'],
  ['showing', 'a public', 'of the rare specimens in the hall.', { year: 1859 }, /shown to the public|display|exhibit/i, /motion picture/i, '1859 showing'],
  ['access', 'could scarcely', 'the inner chamber through the rubble.', { year: 1818 }, /reach|gain access|approach/i, /storage device|computer/i, '1818 access'],
  ['dial', 'the shadow crept across the stone', 'in the garden.', { year: 1643 }, /sundial|face|graduated|time|choose/i, /telephone/i, '1643 dial'],
  ['list', 'the vessel took a heavy', 'to starboard.', { year: 1851 }, /departs from the vertical|tilt|lean|catalog|series/i, /database/i, 'Moby-Dick nautical list'],
  ['rushing', 'the', 'of the swollen torrent down the gorge.', { year: 1818 }, /moving hurriedly|hurry|swift/i, /american football/i, '1818 rushing'],
  ['running', 'the', 'of the stag through the fern.', { year: 1818 }, /act of running|foot|fast pace/i, /american football|administering/i, '1818 running'],

  // === 4. Archaic, obsolete, and poetic vocabulary & forms ===
  ['wist', 'He', 'not that the skin of his face shone.', { year: 1611 }, /\bknew\b|\bknow\b/i, /witty|laughter|ingenuity/i, 'KJV wist'],
  ['trow', 'I', 'he will not tarry long behind.', { year: 1600 }, /believe|trust|think|suppose/i, /boat.*open well/i, '1600 trow'],
  ['trow', 'What news,', 'you, from the northern border?', { year: 1600 }, /believe|trust|think|suppose/i, /boat.*open well/i, '1600 inverted trow'],
  ['methinks', '', 'the lady doth protest too much.', { year: 1601 }, /seems to me|i think/i, null, 'Shakespeare methinks'],
  ['quoth', '"Nevermore,"', 'the raven from the bust.', { year: 1845 }, /said|spoke|uttered/i, null, 'Poe quoth'],
  ['whilom', 'a knight who', 'dwelt beside the mere.', { year: 1590 }, /formerly|once|of old/i, null, 'Spenser whilom'],
  ['erst', 'That Sun, which', 'with love my bosom warmed', { year: 1321 }, /previous time|formerly|first/i, null, 'Divine Comedy erst'],
  ['forsooth', 'He vowed,', ', that none should pass.', { year: 1600 }, /in truth|indeed/i, null, '1600 forsooth'],
  ['perchance', 'To sleep,', 'to dream.', { year: 1601 }, /chance|perhaps|maybe/i, null, 'Shakespeare perchance'],
  ['peradventure', 'If', 'he speak again unto thee.', { year: 1611 }, /chance|perhaps|supposing/i, null, 'KJV peradventure'],
  ['betimes', 'We rose', 'before the cock had crowed.', { year: 1600 }, /good time|early|soon/i, null, '1600 betimes'],
  ['withal', 'a stern man, and', 'a just one.', { year: 1600 }, /together with|likewise|in addition|also/i, null, '1600 withal'],
  ['nigh', 'The hour of our departure draweth', '.', { year: 1611 }, /near/i, null, 'KJV nigh'],
  ['wont', 'he walked early along the shore, as was his', '.', { year: 1818 }, /habit|custom|usual|practice|accustomed/i, null, '1818 wont'],
  ['naught', 'all their labour came to', '.', { year: 1611 }, /nothing|no importance|worthless|zero/i, null, 'KJV naught'],
  ['wight', 'who is the luckless', 'thus come into his hands', { year: 1321 }, /living being|person|creature/i, null, 'Divine Comedy wight'],
  ['swain', 'the rustic', 'piping beside his flock.', { year: 1750 }, /lover|shepherd|country|youth/i, null, '1750 swain'],
  ['welkin', 'the thunder shook the', 'overhead.', { year: 1600 }, /sky|heaven|vault|celestial/i, null, '1600 welkin'],
  ['kine', 'seven fat', 'came up out of the river.', { year: 1611 }, /bovine|cattle|cows/i, null, 'KJV kine'],
  ['dight', 'the hall was richly', 'with tapestries of gold.', { year: 1632 }, /prepare|dress|array|adorn/i, null, 'Milton dight'],
  ['yclept', 'in heaven', 'Euphrosyne.', { year: 1632 }, /called|named/i, null, 'Milton yclept'],
  ['yore', 'the heroes of the days of', '.', { year: 1818 }, /time long past|former/i, null, '1818 yore'],
  ['yon', 'Behold', 'solitary Highland lass.', { year: 1807 }, /distant|yonder/i, null, 'Wordsworth yon'],
  ['yonder', 'What light through', 'window breaks?', { year: 1597 }, /distant|over there/i, null, 'Shakespeare yonder'],
  ['ere', 'depart', 'the morning star has faded.', { year: 1600 }, /before|sooner than/i, null, '1600 ere'],
  ['Twixt', 'on love and virtue;', 'Feltro and Feltro', { year: 1321 }, /between|separates/i, null, 'Divine Comedy bare Twixt'],
  ["'twixt", 'the space', 'the mountain and the sea.', { year: 1851 }, /between|separates/i, null, '1851 apostrophe twixt'],
  ['betwixt', 'a great gulf fixed', 'us and you.', { year: 1611 }, /between|separates/i, null, 'KJV betwixt'],
  ['athwart', 'a dark cloud lay', 'the moon.', { year: 1851 }, /across|side to side/i, null, 'Moby-Dick athwart'],
  ['alack', '', ', what heavy tidings dost thou bring!', { year: 1600 }, /sorrow|regret|exclamation/i, null, '1600 alack'],
  ['prithee', 'I', ', tell me whence thou art.', { year: 1600 }, /pray thee/i, null, '1600 prithee'],
  ['zounds', '', ', sir, you try my patience!', { year: 1600 }, /exclamation|oath|anger/i, null, '1600 zounds'],
  ['spake', 'Thus', 'the prophet unto the king.', { year: 1611 }, /speak|express in speech|talk/i, null, 'KJV spake'],
  ['durst', 'None of them', 'question him further.', { year: 1611 }, /dare|bold|courage/i, null, 'KJV durst'],
  ['seeth', 'He that', 'me', { year: 1611 }, /perceive by sight|see/i, /boil|seethe/i, 'KJV seeth'],
  ['shewn', 'He hath', 'thee, O man, what is good.', { year: 1611 }, /show|display|make visible|give an exhibition/i, null, 'KJV shewn'],
  ['wrought', 'where Michael', 'vengeance upon the rebel host.', { year: 1667 }, /work|shape|cause|make|exert/i, null, 'Milton wrought'],
  ['staves', 'White men with long', 'in their hands', { year: 1899 }, /rod or stick|staff/i, null, 'Heart of Darkness staves'],
  ["o'er", 'the wind swept', 'the desolate moor.', { year: 1818 }, /above|higher than|across|over/i, null, '1818 oer'],
  ['wherefore', 'Romeo,', 'art thou Romeo?', { year: 1597 }, /why|for what reason/i, null, 'Shakespeare wherefore'],
  ['hither', 'Come', 'and sit beside the fire.', { year: 1600 }, /to this place|toward/i, null, '1600 hither'],
  ['thither', 'They journeyed', 'through the winter snow.', { year: 1600 }, /to that place|toward/i, null, '1600 thither'],
  ['whither', 'We know not', 'the road may lead.', { year: 1600 }, /to what place|where/i, null, '1600 whither'],
  ['whence', 'Tell me', 'these strange visitors come.', { year: 1600 }, /from what place|source/i, null, '1600 whence'],
  ['caitiff', 'Commingled are they with that', 'choir of Angels', { year: 1321 }, /cowardly|wretched|mean|captive/i, null, 'Divine Comedy caitiff'],
  ['orison', 'That', 'can bend decree of Heaven', { year: 1321 }, /prayer|petition|supplication/i, null, 'Divine Comedy orison'],
  ['behoove', 'It doth', 'us to keep strict watch.', { year: 1600 }, /appropriate|necessary|fit/i, null, '1600 behoove'],
  ['beseech', 'I', 'you, hear my plea.', { year: 1600 }, /ask|entreat|beg|implore/i, null, '1600 beseech'],
  ['hearken', '', 'unto the voice of the herald.', { year: 1611 }, /listen|hear|heed/i, null, 'KJV hearken'],
  ['waxed', 'the bracing breeze', 'fresh; the little Moss tossed', { year: 1851 }, /increase|grow|advance|become/i, /treated with wax|cover with wax/i, 'Moby-Dick waxed'],
  ['inured', 'how the wars of the past have duly', 'to you', { year: 1855 }, /take or have effect|pass into use|benefit/i, /made tough/i, 'Leaves of Grass inured'],

  // === 5. Nautical & maritime vocabulary in sea contexts and old books ===
  ['avast', '', 'heaving! cried the mate from the rail.', { year: 1851 }, /cease|stop|stay/i, null, 'Moby-Dick avast'],
  ['belay', '', 'that hawser to the iron cleat!', { year: 1851 }, /rope|fasten|secure|bitt|cleat|stop/i, /mountain climber/i, 'Moby-Dick belay'],
  ['spar', 'the', '-makers in the ship-yard shaped the pine.', { year: 1855 }, /timber|mast|yard|pole|nautical/i, /mineral|calcite|feldspar/i, 'Leaves of Grass spar'],
  ['boom', 'parted the weather-sheet, and the tremendous', 'was now flying from side to side', { year: 1851 }, /pole|spar|sail|nautical/i, /loud noise/i, 'Moby-Dick boom'],
  ['stay', 'the fore', 'snapped in the squall above the bowsprit.', { year: 1851 }, /rope|cable|mast|nautical|brace|support/i, null, 'Moby-Dick nautical stay'],
  ['sheet', 'let go the main', 'as the vessel came about.', { year: 1851 }, /nautical|line|rope|sail/i, null, 'Moby-Dick nautical sheet'],
  ['lanyard', 'cut the hemp', 'holding the deadeye to the rail.', { year: 1851 }, /rigging|ships|rope|line|fastening/i, /fire.*cannon/i, 'Moby-Dick lanyard'],
  ['tacking', 'the schooner was', 'against the headwind off the cape.', { year: 1851 }, /turn into the wind|nautical|changing tack|sail|course/i, /sewing stitch/i, 'Moby-Dick tacking'],
  ['flukes', 'the great whale lifted its broad', 'high above the waves.', { year: 1851 }, /tail|cetacean|whale|lobe/i, /stroke of luck/i, 'Moby-Dick whale flukes'],
  ['fluke', 'the iron', 'of the anchor bit deep into the sand.', { year: 1851 }, /anchor|blade|arm|barb/i, /stroke of luck/i, 'Moby-Dick anchor fluke'],
  ['bark', 'the frail', 'pitched wildly across the stormy sea.', { year: 1851 }, /sailing ship|vessel|boat/i, /woody stems|trees/i, 'nautical bark'],
  ['main', 'far out upon the rolling', 'beyond sight of land.', { year: 1851 }, /body of.*water|ocean|sea/i, null, 'nautical main'],
  ['hull', 'all four oceans, her old', 'complexion', { year: 1851 }, /frame or body of ship|vessel/i, null, 'Moby-Dick hull'],
  ['escutcheon', 'the gilt', 'upon the frigate’s stern bore her name.', { year: 1851 }, /nautical|stern|ship/i, null, 'nautical escutcheon'],
  ['funnel', 'black smoke poured from the steamer’s', 'into the fog.', { year: 1899 }, /nautical|smokestack|shaft/i, null, 'Heart of Darkness funnel'],
  ['larboard', 'Evermore gaining on the', 'side.', { year: 1321 }, /left side of a ship/i, null, 'Divine Comedy larboard'],
  ['starboard', 'Tossed by the waves, now', 'and now larboard.', { year: 1321 }, /right side of a ship/i, null, 'Divine Comedy starboard'],
  ['taffrail', 'leaning over the', 'at the stern of the whaler.', { year: 1851 }, /railing.*stern|ship/i, null, 'Moby-Dick taffrail'],
  ['binnacle', 'the dim lamp inside the', 'lit the compass card.', { year: 1851 }, /compass|helm|ship/i, null, 'Moby-Dick binnacle'],
  ['capstan', 'the sailors tramped round the', 'weighing the anchor.', { year: 1851 }, /windlass|ship/i, null, 'Moby-Dick capstan'],
  ['hawser', 'made fast the heavy hemp', 'to the quay.', { year: 1851 }, /rope.*nautical|heavy rope/i, null, 'Moby-Dick hawser'],
  ['oakum', 'caulked the leaking seams with tarred', '.', { year: 1851 }, /hemp|jute|fiber|ropes/i, null, 'Moby-Dick oakum'],
  ['gunwale', 'the salt spray broke over the', 'of the whaleboat.', { year: 1851 }, /top.*side of boat|planking|vessel/i, null, 'Moby-Dick gunwale'],
  ['thwart', 'seated upon the middle', 'of the whaleboat with his oar.', { year: 1851 }, /crosspiece|seat.*rowboat|boat/i, null, 'Moby-Dick thwart'],
  ['forecastle', 'the hands gathered in the', 'below the bow.', { year: 1851 }, /bow.*ship|living quarters|superstructure/i, null, 'Moby-Dick forecastle'],
  ['quarterdeck', 'the captain paced the', 'in silence.', { year: 1851 }, /stern.*deck|upper deck/i, null, 'Moby-Dick quarterdeck'],
  ['fathom', 'the lead found bottom at twenty', 'deep.', { year: 1851 }, /6 feet|water depth|linear unit/i, null, 'Moby-Dick fathom'],
  ['founder', 'the leaking brig began to', 'in the heavy swell.', { year: 1851 }, /sink|fail|collapse/i, /inflammation|hoof/i, 'nautical verb founder'],

  // === 6. Classic semantic-shift & historical senses ===
  ['founder', 'in his turn, the', 'of a sect.', { year: 1841 }, /person who founds|establishes/i, /inflammation|hoof/i, 'Emerson noun founder'],
  ['weal', 'To work their', 'and to escape their woe', { year: 1321 }, /prosperous|welfare|sound.*state|well-being/i, /mark on the skin|whip/i, 'Divine Comedy weal'],
  ['dole', 'Through me the way is to eternal', ';', { year: 1321 }, /grief|sorrow|lamentation/i, /charitably given|money received/i, 'Divine Comedy dole'],
  ['yoke', 'under the heavy', 'of bondage and tyranny.', { year: 1643 }, /wood.*oxen|oppressive|frame|join/i, /top of a garment/i, '1643 yoke'],
  ['pall', 'it holds the', 'at the funeral; and quite loses sight', { year: 1841 }, /burial|garment|cloak|coffin|cloth/i, /numbing dread/i, 'Emerson pall'],
  ['bounty', 'disdaining Nature and her', '.', { year: 1321 }, /generosity|goodness|kindness|give freely/i, /catching criminals/i, 'Divine Comedy bounty'],
  ['carriage', 'a Dumfries', 'drove to the door, and there stepped out', { year: 1841 }, /wheels.*horse|vehicle|carrying/i, /railcar/i, 'Emerson carriage'],
  ['base', 'from the precipice’s', 'did crags project', { year: 1321 }, /bottom|support|lowest|foundation/i, /military force/i, 'Divine Comedy noun base'],
  ['base', 'a man of', 'birth and servile station.', { year: 1600 }, /low birth|station|ignoble|mean/i, /serving as or forming a base/i, '1600 adj base'],
  ['host', 'the mighty', 'of armed angels marched across the plain.', { year: 1667 }, /army|multitude|throng/i, /invites guests/i, 'Milton host'],
  ['crier', 'the town', 'rang his bell in the square.', { year: 1750 }, /official.*public announcements|proclaim/i, /person who weeps/i, '1750 crier'],
  ['tinker', 'the travelling', 'mended the copper kettle by the gate.', { year: 1680 }, /mending|traveled|pans|kettles/i, /experimenting with machines/i, '1680 tinker'],
  ['stage', 'the London', 'rattled into the inn yard with four horses.', { year: 1815 }, /coach-and-four|passengers|mail/i, /distinct time period/i, '1815 stage'],
  ['closet', 'retired into his private', 'for prayer and study.', { year: 1643 }, /private room|study|prayer/i, /toilet/i, '1643 closet'],
  ['magazine', 'stored the barrels of gunpowder in the', '.', { year: 1780 }, /storehouse|weapons|ammunition|powder/i, /periodic publication/i, '1780 magazine'],
  ['apology', 'wrote a learned', 'in defence of the Christian faith.', { year: 1643 }, /formal.*defense|defence|justification/i, /expression of regret/i, '1643 apology'],
  ['repair', 'they did', 'to the great hall for supper.', { year: 1750 }, /move, travel, or proceed|go|return/i, /putting together what is torn/i, '1750 repair to'],
  ['fancy', 'Let them gnash on, according to their', ',', { year: 1321 }, /faculty.*image|imagination|caprice|whim/i, /believe that is false/i, 'Divine Comedy fancy'],
  ['wit', 'So that the sixth was I, ’mid so much', '.', { year: 1321 }, /mental ability|mind|intellect|understanding/i, /evoke laughter/i, 'Divine Comedy wit'],
  ['humor', 'the good', 'and hilarity they exhibit.', { year: 1841 }, /state of feeling|mood|temper|disposition/i, /evoke laughter/i, 'Emerson good humor'],
  ['humour', 'the dry', 'of the body breeds thirst.', { year: 1643 }, /four fluids|liquid parts of the body/i, /evoke laughter/i, 'Religio Medici humour'],
  ['attend', '“And now', 'here;” and he raised his finger.', { year: 1321 }, /direct the attention|give heed|listen|pay attention/i, /meetings, church services, university/i, 'Divine Comedy attend'],
  ['Check', '', 'this lying hospitality and lying affection.', { year: 1841 }, /restrain|hold back|arrest|halt|stop|curb/i, /written order.*bank/i, 'Emerson imperative Check'],
  ['propose', 'Until the master doth', 'the question, to argue it', { year: 1321 }, /proposal|offer|put forward|set forth|suggest/i, /marry/i, 'Divine Comedy propose question'],
  ['let', 'passed through the gate without', 'or hindrance.', { year: 1611 }, /retarding|hindrance|obstacle|impediment/i, /tennis/i, 'KJV noun let'],
  ['physic', 'nor revive in a posterity to puzzle', ',', { year: 1643 }, /science of medicine|healing/i, null, 'Religio Medici physic'],
  ['nervous', 'The', 'language of the Common Law', { year: 1841 }, /vigor|force|strength|sinewy/i, /anxious|easily agitated/i, 'Emerson nervous'],
  ['demean', 'Will so', 'themselves that thou canst gloss it.', { year: 1321 }, /behave|conduct|comport|manage/i, /reduce in worth/i, 'Divine Comedy demean'],
  ['quick', 'to judge the', 'and the dead.', { year: 1611 }, /alive|living|animate/i, /accomplished rapidly/i, 'KJV quick'],
  ['meat', 'gave them', 'in due season for their natural hunger.', { year: 1611 }, /food, in general|nourishment/i, null, 'KJV meat'],
  ['inure', 'How they', 'to themselves as much as to any', { year: 1855 }, /pass into use|take or have effect/i, null, 'Leaves of Grass inure'],
  ['hypos', 'whenever my', 'get such an upper hand of me', { year: 1851 }, /hypochondria/i, /sodium thiosulfate|syringe/i, 'Moby-Dick hypos'],
  ['awful', 'beheld the', 'majesty of the tempest.', { year: 1818 }, /fear|dread|terror|awe/i, /exceptionally bad/i, 'Frankenstein awful'],
  ['fond', 'cherished the', 'fancy that he might return.', { year: 1667 }, /absurd|silly|foolish/i, /warmth or affection/i, '1667 fond fancy'],
  ['spleen', 'driving off the', 'and regulating the circulation.', { year: 1851 }, /anger|melancholy|resentful/i, /abdominal organ/i, 'Moby-Dick spleen'],
  ['prevent', 'we which are alive shall not', 'them which are asleep.', { year: 1611 }, /go before|precede/i, null, 'KJV prevent'],
  ['want', 'perished for', 'of bread and water.', { year: 1818 }, /needing.*absent|lack|scarcity/i, null, '1818 want of'],
  ['cleave', 'Laurel crowns', 'to deserts.', { year: 1841 }, /stick|hold together|adhere/i, /separate or cut/i, 'Emerson cleave to'],
  ['anon', 'the serpent, that will come', '.', { year: 1321 }, /little while|straightway|at once|soon/i, /anonymous/i, 'Divine Comedy anon'],
  ['bereft', 'left', 'of every hope and comfort.', { year: 1818 }, /loss or deprivation|deprived/i, null, '1818 bereft of'],
  ['lassitude', 'sank back in extreme', 'after the fever.', { year: 1818 }, /lack of interest or energy|weariness|fatigue/i, /sleeping sickness/i, 'Frankenstein lassitude'],
  ['indifferent', 'held all outward actions', 'in themselves.', { year: 1643 }, /lacking importance|not mattering|neither good nor bad/i, null, 'Religio Medici indifferent'],
  ["leach's", 'no skill of', 'art mote him availle', { year: 1851 }, /leech.*physician|doctor|healer/i, /process of leaching/i, 'Moby-Dick leach'],
  ['presently', 'The towns and forts you', 'hold.', { year: 1600 }, /at present|at this time|now|at once/i, null, '1600 presently'],
  ['nice', 'a', 'distinction in the matter of law.', { year: 1780 }, /delicacy|skill|fastidious|exact|subtle|minute/i, /pleasant or pleasing/i, '1780 nice distinction'],
  ['engine', 'a dreadful', 'of siege rolled against the walls.', { year: 1667 }, /warfare|machine|instrument|contrivance|achieve a purpose/i, /thermal energy/i, '1667 siege engine'],
  ['habit', 'clad in the rough woollen', 'of a friar.', { year: 1321 }, /attire.*religious|garment|dress/i, /automatic pattern|established custom/i, '1321 friar habit'],
  ['bide', 'here will I', 'until the storm has passed.', { year: 1818 }, /dwell|wait|remain|abide/i, null, '1818 bide'],
  ['ken', 'beyond the utmost', 'of mortal sight.', { year: 1818 }, /know|understand|vision|sight/i, null, '1818 ken'],
  ['replete', 'Has this mind, so', 'with ideas', { year: 1818 }, /deeply filled|full/i, null, 'Frankenstein replete'],
  ['redolent', 'jewelled tusks, and', 'with myrrh', { year: 1851 }, /odorous|fragrant|scent/i, null, 'Moby-Dick redolent'],
  ["lash'd", 'My captain', 'fast with his own hands', { year: 1855 }, /bind with a rope|fasten|tie/i, null, 'Leaves of Grass lashd'],
  ['victual', 'ordered them to', 'the ship before dawn', { year: 1851 }, /supply with food|provision/i, null, 'Moby-Dick victual verb'],
  ['sallow', 'that hopeless,', 'tribe which no wine', { year: 1851 }, /unhealthy|yellow|pale/i, /willow/i, 'Moby-Dick sallow'],
  ['ply', 'with my own hand I', 'my own shuttle', { year: 1851 }, /work|use|wield|apply|give/i, /yarn|thickness/i, 'Moby-Dick ply'],
  ['visage', 'did every one his', 'direct to me', { year: 1321 }, /person's face|human face|countenance/i, null, 'Divine Comedy visage'],
  ['tarry', 'warned me not to', 'long', { year: 1321 }, /delay|linger|stay|leave slowly|place/i, null, 'Divine Comedy tarry'],
  ['chide', 'Provided that my conscience do not', 'me', { year: 1321 }, /censure|rebuke|reprove|scold/i, null, 'Divine Comedy chide'],
  ['knave', 'borne me to a ribald', ',', { year: 1321 }, /scoundrel|deceitful|rascal|boy/i, null, 'Divine Comedy knave'],
  ['husbandman', 'The', ', whose forage faileth him', { year: 1321 }, /farm|farmer|tiller|master of a family/i, null, 'Divine Comedy husbandman'],
  ['complaint', 'poured forth a loud', 'of grief and woe.', { year: 1600 }, /cry.*pain|sorrow|lament|expression of grief/i, /bodily disorder/i, '1600 complaint'],
  ['convenient', 'a', 'chamber for the whole company.', { year: 1611 }, /fit|suitable|roomy|proper|adapted/i, null, '1611 convenient'],

  // === 7. Author year resolves modern reprints / missing book year ===
  ['poop', 'He walked along the', 'watching the stars.', { year: 2021, author: 'Herman Melville' }, /rear part of a ship|stern|deck/i, /obscene|feces|stupid|slang/i, '2021 reprint of Melville'],
  ['fain', 'We were', 'to button up our coats.', { author: 'Herman Melville' }, /well-pleased|glad|inclined/i, /preparations/i, 'missing year, Melville author'],
  ['coffer', 'locked the gold inside the oak', '.', { year: 2022, author: 'William Shakespeare' }, /chest|valuables/i, /ceiling|dome|panel/i, '2022 reprint of Shakespeare'],
  ['dank', 'the cold and', 'cellar beneath the abbey.', { year: 2020, author: 'Mary Wollstonecraft Shelley' }, /cool and humid|damp/i, /marijuana/i, '2020 reprint of Mary Shelley'],
  ['dugout', 'paddled the narrow', 'up the river.', { author: 'Conrad, Joseph, 1857-1924' }, /canoe|hollowing|log/i, /baseball/i, 'author string with life dates'],
  ['dike', 'the sea broke over the', 'at high tide.', { authorYear: 1860 }, /barrier|water/i, /slang|offensive|lesbian/i, 'explicit authorYear'],
  ['poop', 'the', 'of the galleon rose high above the waves.', { year: 2023, author: 'Jane Austen' }, /rear part of a ship|stern|deck/i, /obscene|feces|stupid|slang/i, '2023 reprint of Austen'],
  ['rudder', 'gripped the tiller of the', 'hard.', { year: 2019, author: 'Daniel Defoe' }, /nautical|vessel|ship|stern/i, /aircraft|airfoil/i, '2019 reprint of Defoe'],
];

const topDef = (entries) => {
  const top = entries?.[0];
  if (!top) return '';
  return top.groups ? top.groups[0]?.senses?.[0]?.definition || '' : top.brief || '';
};

await check(`all ${OLD_BOOK_CASES.length} old-book words lead with their period meaning`, () => {
  assert.ok(OLD_BOOK_CASES.length >= 150, `expected at least 150 cases, got ${OLD_BOOK_CASES.length}`);
  const misses = [];
  for (const [word, before, after, opts, expectRe, forbidRe, note] of OLD_BOOK_CASES) {
    const def = topDef(lookup(word, { before, after, ...opts }));
    const ok = Boolean(def) && expectRe.test(def) && (!forbidRe || !forbidRe.test(def));
    if (!ok) misses.push(`[${note}] ${word}: "${def.slice(0, 90)}"`);
  }
  assert.deepEqual(misses, [], `${misses.length} misses:\n${misses.join('\n')}`);
});

await check('vulgar senses never lead in books before 1950 when any non-vulgar sense exists', () => {
  for (const word of ['poop', 'cock', 'dike', 'oath', 'curse', 'swearing', 'ass', 'bitch', 'prick', 'screw']) {
    for (const year of [1321, 1611, 1851, 1949]) {
      const def = topDef(lookup(word, { year }));
      assert.ok(def, `${word} (${year}) has a definition`);
      assert.equal(isVulgarSense(def), false, `${word} (${year}) led with vulgar sense: "${def}"`);
    }
  }
});

await check('oath, curse, and expletive in old books lead with swearing only when the sentence is about swearing', () => {
  const swearingCases = [
    ['oath', 'He dropped the lantern with a dreadful', 'and staggered back.', { year: 1851 }, /profane or obscene expression/i, 'with a dreadful oath'],
    ['oath', 'The captain rapped out a fierce', 'as the sheet parted.', { year: 1851 }, /profane or obscene expression/i, 'rapped out a fierce oath'],
    ['oath', 'He swore a round', 'under his breath.', { year: 1818 }, /profane or obscene expression/i, 'swore a round oath'],
    ['oath', 'He took a solemn', 'before the magistrate.', { year: 1851 }, /commitment|promise/i, 'solemn oath stays promise'],
    ['oath', 'In a deep voice he repeated the', 'after the priest.', { year: 1851 }, /commitment|promise/i, 'repeated oath after priest stays promise'],
    ['curse', 'He muttered a low', 'under his breath when the oar snapped.', { year: 1851 }, /profane or obscene expression/i, 'muttered a low curse'],
    ['curse', 'With a bitter', 'the sailor flung down the iron hook.', { year: 1851 }, /profane or obscene expression/i, 'with a bitter curse'],
    ['curses', 'The old man went chasing with', 'across the wet stones.', { year: 1851 }, /profane or obscene expression/i, 'chasing with curses'],
    ['curse', 'She laid a heavy', 'upon the house and all its heirs.', { year: 1818 }, /evil|supernatural|affliction/i, 'supernatural curse stays affliction'],
    ['curse', 'Poverty was a bitter', 'to them.', { year: 1851 }, /evil|supernatural|affliction/i, 'bitter curse to them stays affliction'],
    ['curse', 'He could not escape the terrible', 'of loneliness.', { year: 1851 }, /evil|supernatural|affliction/i, 'terrible curse of loneliness stays affliction'],
    ['expletive', 'He let out a sharp', 'when the door slammed on his hand.', { year: 1851 }, /profane or obscene expression/i, 'let out a sharp expletive'],
    ['expletive', 'With a sudden', 'he kicked the empty crate aside.', { year: 1880 }, /profane or obscene expression/i, 'with a sudden expletive'],
    ['expletive', 'The word serves merely as an', 'filling out the metrical line.', { year: 1851 }, /fill out a sentence or metrical line/i, 'metrical expletive stays filler'],
  ];
  for (const [word, before, after, opts, expectRe, note] of swearingCases) {
    const def = topDef(lookup(word, { before, after, ...opts }));
    assert.match(def, expectRe, `[${note}] ${word}: "${def}"`);
  }
});

await check('everyday words in plain sentences answer identically with sea, medical, military, or legal book metadata as with no subject, while trade sentences keep their gains', async () => {
  const domainBooks = [
    { id: 'old-sea', title: 'Moby-Dick; or, The Whale', author: 'Herman Melville', year: 1851, subjects: ['Whaling -- Fiction', 'Sea stories', 'Ship captains -- Fiction', 'Whaling ships -- Fiction'] },
    { id: 'old-med', title: 'Treatise on Anatomy and Medicine', author: 'Clara Fenwick', year: 1851, subjects: ['Medicine', 'Anatomy', 'Physicians'] },
    { id: 'old-mil', title: 'Campaigns of the Northern Army', author: 'Clara Fenwick', year: 1851, subjects: ['Military history', 'Battles', 'Regiments'] },
    { id: 'old-law', title: 'Reports of the High Court', author: 'Clara Fenwick', year: 1851, subjects: ['Law', 'Jurisprudence', 'Courts'] },
  ];
  const plainBook = { id: 'old-plain', title: 'Winter Notes', author: 'Clara Fenwick', year: 1851, subjects: [] };
  // Reviewer's exact sentences + 34 everyday sentences spanning body parts, measures, and common nouns/verbs.
  const everyday = [
    ['head', 'The sailor shook his', 'and said nothing.', /upper part of the human body/i],
    ['hand', 'He was waving his', 'to me.', /extremity of the superior limb/i],
    ['yards', 'not gone above a hundred', 'up the road', /unit of length equal to 3 feet/i],
    ['stepped', 'Had you', 'on board', /shift or move by taking a step/i],
    ['pointed', 'He', 'it out to me on the map.', /indicate a place, direction/i],
    ['lips', 'He smacked his', 'over the soup.', /fleshy folds of tissue/i],
    ['lips', 'He only smacks his', '.', /fleshy folds of tissue/i],
    ['tenderness', 'What', 'there is in that preliminary touch!', /warm and affectionate feeling/i],
    ['flashes', 'Bright', 'of lightning lit the distant ridge.', null],
    ['axis', 'The wheel turned steadily around its', '.', /straight line|center around which something rotates/i],
    ['dying', 'His story being ended with his pipe’s last', 'puff, he stood up.', /pass from physical life/i],
    ['pass', 'We had better let that', 'for the evening.', null],
    ['top', 'Laying a bit of ship biscuit on', 'of the plate.', /upper part of anything/i],
    ['bridge', 'The water rushed under London', 'after the storm.', /structure that allows people or vehicles to cross/i],
    ['opening', 'The', 'sentence of the treatise stated his plan.', /open or empty space|beginning|first/i],
    ['carry', 'The carts', 'timber and stone down the hill.', /move while supporting/i],
    ['tail', 'The hound wagged its', 'by the hearth.', /posterior part of the body/i],
    ['mouth', 'He opened his', 'to answer the question.', /opening through which food is taken in/i],
    ['eye', 'She kept a watchful', 'on the narrow lane.', /organ of sight/i],
    ['arm', 'He held the bundle under his left', '.', /human limb/i],
    ['foot', 'She set her', 'upon the wooden stair.', /part of the leg|linear unit/i],
    ['neck', 'He tied a woollen scarf round his', '.', /connects the head/i],
    ['back', 'He felt a chill along his', 'in the corridor.', /posterior part of a human/i],
    ['heart', 'Her', 'beat quickly in the quiet room.', /hollow muscular organ|locus of feelings/i],
    ['blood', 'Cold', 'ran through his veins.', /fluid.*pumped.*heart/i],
    ['skin', 'The winter wind stung his', '.', /natural protective body covering/i],
    ['name', 'By what', 'is this creature called in our tongue?', /language unit by which a person or thing is known/i],
    ['cut', 'They', 'the thick loaf into four pieces.', /separate with or as if with an instrument/i],
    ['draw', 'He paused to', 'a deep breath before speaking.', /suck in or take|cause to move by pulling/i],
    ['sleep', 'After the long walk he fell into a quiet', '.', /natural and periodic state of rest|deep sleep/i],
    ['night', 'A clear', 'settled over the harbour.', /time after sunset and before sunrise/i],
    ['form', 'Every colour,', ', and kind stood upon the shelf.', /category of things|spatial arrangement/i],
    ['dome', 'Bright shone the roofs, the', ', and the spires.', /concave shape/i],
    ['passage', 'The water roared in its', 'through the narrow pipe.', /act of passing/i],
    ['showers', 'Like', 'of silver sparks, the embers flew upward.', /sudden downpour|brief period of precipitation/i],
    ['company', 'She enjoyed quiet', 'by the evening fire.', null],
    ['party', 'The whole', 'walked back to the inn together.', null],
    ['bar', 'An iron', 'held the heavy shutter fast.', null],
    ['suit', 'He brushed the dust from his grey', '.', /set of garments/i],
    ['post', 'He leaned against the wooden', 'at the corner.', null],
    ['charge', 'He took', 'of the household while his brother travelled.', null],
  ];

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-dict-domains-'));
  await ensureArchiveLayout(dir);
  try {
    for (const meta of [plainBook, ...domainBooks]) {
      await atomicWriteJson(safeResolve(dir, 'books', meta.id, 'meta.json'), meta);
    }
    const diffs = [];
    for (const [word, before, after, expectRe] of everyday) {
      const plain = topDef((await lookUp(dir, { word, workId: plainBook.id, before, after, places: false })).entries);
      if (expectRe && !expectRe.test(plain)) {
        diffs.push(`plain ${word}: "${plain}" did not match ${expectRe}`);
      }
      for (const meta of domainBooks) {
        const got = topDef((await lookUp(dir, { word, workId: meta.id, before, after, places: false })).entries);
        if (got !== plain) {
          diffs.push(`${meta.id} ${word}: expected "${plain.slice(0, 60)}" got "${got.slice(0, 60)}"`);
        }
      }
    }
    assert.deepEqual(diffs, [], `${diffs.length} domain spillover regressions:\n${diffs.slice(0, 12).join('\n')}`);

    // Trade sentences in the sea book keep their gains.
    const seaGains = [
      ['vessels', 'out of the crews of Whaling', 'few ever return in the ships', /craft designed for water transportation/i],
      ['hull', 'there to have his', 'hove out and repaired.', /frame or body of ship/i],
      ['pilot', 'Under the guidance of a single', ', who steered the bark', /guide ships/i],
      ['gangway', '“Starboard', ', there! side away to larboard”', /vessel at dockside|ship/i],
      ['fain', 'We were', 'to button up our monkey jackets', /well-pleased|glad|inclined/i],
      ['mast-heads', 'vessel under short sail, with look-outs at the', ', eagerly scanning', /head or top of a mast/i],
      ['scuttle', 'to the forecastle, we found the slide of the', 'open.', /hatch|decks of a ship/i],
      ['boom', 'parted the weather-sheet, and the tremendous', 'was now flying', /horizontal spars or poles|sail/i],
      ['trimmed', 'Starbuck had no sooner', 'the yards to the breeze', /adjust \(sails on a ship\)/i],
      ['tack', 'starboard and larboard, she continued to', '; now she beat against a head sea', /turn into the wind/i],
      ['cruiser', 'the full-rigged merchant ship, the armed', 'of the State, the steamer', /large fast warship/i],
    ];
    for (const [word, before, after, expectRe] of seaGains) {
      const got = topDef((await lookUp(dir, { word, workId: 'old-sea', before, after, places: false })).entries);
      assert.match(got, expectRe, `sea gain ${word}: "${got}"`);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

await check('rare and technical senses never lead in old books unless the sentence itself names their trade', () => {
  const cases = [
    // Plain / non-trade sentences must keep their primary general meaning
    ['pile', 'a great', 'of wood', { year: 1818 }, /large number or amount|collection of objects/i, /column of wood|driven into the ground/i, 'Frankenstein pile of wood'],
    ['pile', 'we stacked the wood in a high', 'beside the shed.', { year: 1818 }, /collection of objects/i, /column of wood|driven into the ground/i, 'wood pile without of'],
    ['surface', 'square leagues of', '', { year: 1859 }, /outer boundary/i, /information that has become public/i, 'Origin of Species square leagues of surface'],
    ['aggregate', 'the', "of a man's particular daily behaviors and waves of life", { year: 1854 }, /whole amount/i, /sand or gravel|cement/i, 'Walden aggregate'],
    ["fields'", 'The tents of the sleeping army, the', "and woods' dim outline", { year: 1855 }, /piece of land cleared of trees/i, /military operations/i, 'Leaves of Grass fields'],
    ['pleasure', 'The voice of the surf heard now and then was a positive', ', like the speech of a brother.', { year: 1899 }, /fundamental feeling/i, /formal expression/i, 'Heart of Darkness positive pleasure'],
    ['process', 'Certain seeds, however, were always killed by this', '.', { year: 1859 }, /course of action/i, /prolongation or projection|organism/i, 'Origin of Species process'],
    ['runs', 'the cow which kicks over the pail, leaps the cow-yard fence, and', 'after her calf, in milking time.', { year: 1854 }, /move fast by using one's feet/i, /sail before the wind/i, 'Walden cow-yard runs'],
    ['stay', 'You splash in the water there, yet', 'stock still in your room.', { year: 1855 }, /continuing or remaining/i, /\(nautical\)|mast or spar/i, 'Leaves of Grass stay in room'],
    ['icebergs', 'seeds brought with earth and stones on', ', drifted by the prevailing currents', { year: 1859 }, /large mass of ice/i, /lettuce/i, 'Origin of Species icebergs'],
    ['make', 'and not', 'the voyage like stupid sailors picking oakum.', { year: 1854 }, /engage in|perform/i, /urine/i, 'Walden make the voyage'],
    ['clutch', 'Why do you tremble and', 'my hand so convulsively?', { year: 1855 }, /act of grasping|hold/i, /strapless purse/i, 'Leaves of Grass clutch hand'],
    ['scrub', 'It was on a back water surrounded by', 'and forest', { year: 1899 }, /dense vegetation/i, /brush and soap/i, 'Heart of Darkness scrub'],
    ['type', 'tends to depart in some small degree from that of the parental', '.', { year: 1859 }, /subdivision of a particular kind/i, /small metal block|printed character/i, 'Origin of Species parental type'],
    ['rock', 'and the mica on the side of a', 'has.', { year: 1855 }, /lump or mass of hard consolidated mineral/i, /pitching dangerously/i, 'Leaves of Grass side of a rock'],
    ['mouth', 'swimming for hours with widely open', ', thus catching, like a whale, insects in the water.', { year: 1859 }, /opening through which food is taken in/i, /stream issues/i, 'Origin of Species open mouth'],
    ['head', 'from the shape of my', ', or any one’s head, in the sunlit water!', { year: 1855 }, /upper part of the human body/i, /source of water/i, 'Leaves of Grass head in sunlit water'],
    ['whistle', 'That is the', 'of the wind, it is not my voice', { year: 1855 }, /sound made by something moving rapidly/i, /small wind instrument/i, 'Leaves of Grass whistle of the wind'],
    ['passed', 'My life might have been', 'in ease and luxury', { year: 1818 }, /go across or through|spend/i, /pass from physical life/i, 'Frankenstein life passed'],
    // Sentences that explicitly name the trade still lead with the trade sense
    ['pile', 'the builders drove a concrete', 'deep into the river bed.', { year: 1854 }, /column of wood or steel or concrete/i, null, 'trade pile'],
    ['aggregate', 'the masons mixed sand and', 'with cement and water.', { year: 1854 }, /sand or gravel used with cement/i, null, 'trade aggregate'],
    ['fields', 'the regiment advanced across the active military', 'under cannon fire.', { year: 1855 }, /military operations/i, null, 'trade military fields'],
    ['witnesses', 'being obliged to attend as', ', I accompanied them to the court.', { year: 1818 }, /\(law\).*testifies under oath/i, null, 'court witnesses'],
    ['opposite', 'earlier changes of climate of an', 'nature.', { year: 1859 }, /altogether different in nature/i, null, 'opposite nature'],
  ];
  const misses = [];
  for (const [word, before, after, opts, expectRe, forbidRe, note] of cases) {
    const def = topDef(lookup(word, { before, after, ...opts }));
    const ok = Boolean(def) && expectRe.test(def) && (!forbidRe || !forbidRe.test(def));
    if (!ok) misses.push(`[${note}] ${word}: "${def.slice(0, 90)}"`);
  }
  assert.deepEqual(misses, [], `${misses.length} misses:\n${misses.join('\n')}`);
});

await check('sentence context decides before book age, while book age still decides what the sentence leaves open', () => {
  const cases = [
    // Sentence wins over default / age in old books
    ['spleen', 'fain to prevent harm and calm his', 'without let or hindrance;', { year: 1851 }, /resentful anger/i, /abdominal|organ/i, '1851 calm his spleen'],
    ['spleen', 'He sought to vent his', 'upon the clerk.', { year: 1847 }, /resentful anger/i, /abdominal|organ/i, '1847 vent his spleen'],
    ['spleen', 'The surgeon examined the', 'beside the stomach.', { year: 1851 }, /organ.*stomach/i, /resentful anger/i, '1851 anatomical spleen'],
    ['spleen', 'He tried to calm his', 'before replying.', { year: 2020 }, /resentful anger/i, /abdominal|organ/i, '2020 calm his spleen'],
    ['fancy', 'He might take a', 'to mine—heavens! look at that tomahawk!', { year: 1851 }, /predisposition to like/i, /imagination or fantasy/i, 'Moby-Dick take a fancy to'],
    ['fancy', 'I take a great', 'to your sister.', { year: 1813 }, /predisposition to like/i, /imagination or fantasy/i, '1813 take a great fancy to'],
    ['fancy', 'But that which takes my', 'most, in the heroic class, is the good humor', { year: 1841 }, /predisposition to like/i, /imagination or fantasy/i, 'Essays takes my fancy'],
    ['fancy', 'Let them gnash on, according to their', ',', { year: 1321 }, /imagination or fantasy/i, null, 'Divine Comedy open fancy uses age'],
    ['fancies', 'But at last all these', 'yielded to that one portentous something', { year: 1851 }, /imagination or fantasy/i, /many people believe that is false/i, 'Moby-Dick fancies not tripped by something'],
    ['languor', 'I nearly sank to the ground through', 'and extreme weakness.', { year: 1818 }, /lack of (?:interest or )?energy|inactivity/i, /relaxed comfortable/i, 'Frankenstein languor and weakness'],
    ['contained', 'The first', 'strong spirits, and was handed to Queequeg', { year: 1851 }, /include or contain/i, /hold in restraint/i, 'Moby-Dick contained strong spirits'],
    ['bases', 'place us on the bottom, Close to the', 'of the rough-hewn rock', { year: 1321 }, /bottom or lowest part/i, /military/i, 'Divine Comedy bottom bases'],
    ['pass', 'He showed his written', 'granting permission to enter.', { year: 1851 }, /written leave|permission|authorization/i, /mountains/i, '1851 written pass not forced to mountain pass'],
    ['passes', 'not strictly confined to a single subject, but', 'from one to another with the natural freedom of conversation.', { year: -370 }, /go across or through|move past/i, /\(sports\)|throwing the ball/i, 'Phaedrus passes from one to another'],
    ['passes', 'The road', 'from one valley to another.', { year: 1850 }, /go across or through|move past/i, /\(sports\)|throwing the ball/i, '1850 road passes from one valley to another'],
    ['bells', 'The church', 'in the valley rang.', { year: 1840 }, /hollow device made of metal|sound of a bell/i, /attach a bell/i, '1840 church bells in valley rang'],
    ['bells', 'The church', 'in the valley', { year: 1840 }, /hollow device made of metal|sound of a bell/i, /attach a bell/i, '1840 church bells in (truncated)'],
    ['walls', 'The city', 'to the north had fallen.', { year: 1851 }, /architectural partition|embankment|masonry|enclosing/i, /surround with a wall/i, '1851 city walls to north had fallen'],
    ['walls', 'The city', 'to the east', { year: 1851 }, /architectural partition|embankment|masonry|enclosing/i, /surround with a wall/i, '1851 city walls to (truncated)'],
    ['bells', 'the ship’s', 'in the fog.', { year: 1851 }, /bell/i, /attach a bell/i, '1851 ship’s bells'],
    ['walls', 'the garden', 'of the abbey.', { year: 1851 }, /wall/i, /surround with a wall/i, '1851 garden walls of'],
    ['pots', 'The chimney', 'on the roof rattled.', { year: 1840 }, /metal or earthenware cooking vessel|container/i, /plant in a pot/i, '1840 chimney pots on roof rattled'],
    ['ruins', 'Nothing was left but', 'on every side.', { year: 1840 }, /destroyed|remains|irrecoverable|downfall/i, /destroy completely/i, '1840 nothing was left but ruins'],
    ['paddles', 'With oars apeak, and', 'down.', { year: 1851 }, /short light oar|blade|wooden/i, /propel with a paddle/i, 'Moby-Dick oars apeak and paddles down'],
    ['awful', 'by an', 'and unspeakable intimation with his twisted hand', { year: 1851 }, /causing fear or dread/i, /exceptionally bad/i, 'Moby-Dick awful and unspeakable'],
    ['wit', 'His', 'was in his own power', { year: 1841 }, /mental ability/i, /evoke laughter/i, 'Emerson wit in his own power'],
    ['running', 'The', 'of the business wore him out.', { year: 1850 }, /administering or being in charge/i, /traveling on foot/i, '1850 running of the business'],
    ['running', 'The', 'of the farm took all his strength.', { year: 1850 }, /administering or being in charge/i, /traveling on foot/i, '1850 running of the farm'],
    ['running', 'The', 'of the house fell to her.', { year: 1850 }, /administering or being in charge/i, /traveling on foot/i, '1850 running of the house'],
    ['running', 'The', 'of an inn kept him busy.', { year: 1850 }, /administering or being in charge/i, /traveling on foot/i, '1850 running of an inn'],
    ['running', 'the', 'of the shop while her father was ill.', { year: 1850 }, /administering or being in charge/i, /traveling on foot/i, '1850 running of the shop while'],
    ['running', 'the', 'of the farm better than any man.', { year: 1850 }, /administering or being in charge/i, /traveling on foot/i, '1850 running of the farm better'],
    ['running', 'the', 'of the estate now fell to him.', { year: 1850 }, /administering or being in charge/i, /traveling on foot/i, '1850 running of the estate now'],
    ['running', 'the', 'of the mill as a young man.', { year: 1850 }, /administering or being in charge/i, /traveling on foot/i, '1850 running of the mill as'],
    ['running', 'the', 'of the house dogs across the yard.', { year: 1850 }, /act of running|traveling on foot/i, /administering/i, '1850 running of the house dogs'],
    ['running', 'the', 'of the inn servants to and fro.', { year: 1850 }, /act of running|traveling on foot/i, /administering/i, '1850 running of the inn servants'],
    ['running', 'the', 'of the tavern boy down the lane.', { year: 1850 }, /act of running|traveling on foot/i, /administering/i, '1850 running of the tavern boy'],
    ['running', 'the', 'of the mill race through the sluice.', { year: 1850 }, /act of running|traveling on foot/i, /administering/i, '1850 running of the mill race'],
    ['running', 'the', 'of the mine cart along the rail.', { year: 1850 }, /act of running|traveling on foot/i, /administering/i, '1850 running of the mine cart'],
    ['running', 'the', 'of the ship before the wind.', { year: 1850 }, /act of running|traveling on foot/i, /administering/i, '1850 running of the ship before the wind'],
    ['coffer', 'A gilded', 'recessed into the domed ceiling.', { year: 1851 }, /sunken panel.*ceiling or dome/i, /chest/i, '1851 ceiling coffer'],
    ['wit', 'His sharp', 'provoked laughter across the table.', { year: 1818 }, /evoke laughter/i, /mental ability/i, '1818 wit with laughter'],
    ['let', 'He served a', 'that struck the tennis net.', { year: 1900 }, /serve that strikes the net/i, /hindrance|retarding/i, '1900 tennis let'],
    ['dole', 'a weekly', 'of bread and coals', { year: 1788 }, /share of money or food or clothing/i, /grief|sorrow/i, '1788 weekly dole of bread and coals'],
    ['dole', 'He received his weekly', 'of food and clothing from the parish charity.', { year: 1790 }, /share of money or food or clothing/i, /grief|sorrow/i, '1790 charity dole'],
    ['physic', 'A vigorous', 'cleared his bowels.', { year: 1790 }, /purging medicine|bowels/i, /science of medicine/i, '1790 physic cleared his bowels'],
  ];
  const misses = [];
  for (const [word, before, after, opts, expectRe, forbidRe, note] of cases) {
    const def = topDef(lookup(word, { before, after, ...opts }));
    const ok = Boolean(def) && expectRe.test(def) && (!forbidRe || !forbidRe.test(def));
    if (!ok) misses.push(`[${note}] ${word}: "${def.slice(0, 90)}"`);
  }
  assert.deepEqual(misses, [], `${misses.length} misses:\n${misses.join('\n')}`);

  // -s forms after a noun: verb only when the noun before it is a subject with a determiner/adjective and no finite verb follows;
  // where both noun-compound and verb readings are possible, the noun wins.
  const posChecks = [
    ['passes', 'The road', 'from one valley to another.', 'verb'],
    ['runs', 'The river', 'to the sea.', 'verb'],
    ['calls', 'His mother', 'from the doorway.', 'verb'],
    ['retreats', 'The stream', 'to its source.', 'verb'],
    ['winds', 'The road', 'up the hill.', 'verb'],
    ['leads', 'The road', 'to the town.', 'verb'],
    ['quivers', 'the bright steel spans the foaming distance, and', 'in the life spot of the whale.', 'verb'],
    ['mirrors', 'to each and every man in turn but', 'back his own mysterious self.', 'verb'],
    ['shrieks', 'But the frightened master comes to him, and', 'in his dead ear,', 'verb'],
    ['ranges', 'more elastic and compact, and', 'from eight or ten to twelve and fifteen inches in thickness.', 'verb'],
    ['refuses', 'Whilst thus the world will be whole, and', 'to be disparted, we seek to act partially', 'verb'],
    ['leads', 'nor conduct toward a worn-out China or Japan, but', 'on direct a tangent to this sphere,', 'verb'],
    ['bells', 'The church', 'in the valley rang.', 'noun'],
    ['bells', 'The church', 'in the valley', 'noun'],
    ['walls', 'The city', 'to the north had fallen.', 'noun'],
    ['walls', 'The prison', 'about him were damp.', 'noun'],
    ['walls', 'The city', 'to the east', 'noun'],
    ['bells', 'the ship’s', 'in the fog.', 'noun'],
    ['walls', 'the garden', 'of the abbey.', 'noun'],
    ['pots', 'The chimney', 'on the roof rattled.', 'noun'],
    ['coaches', 'The stage', 'from London arrived late.', 'noun'],
    ['ruins', 'Nothing was left but', 'on every side.', 'noun'],
    ['paddles', 'With oars apeak, and', 'down.', 'noun'],
    ['hares', 'the stock of partridges, grouse, and', 'on any large estate depends chiefly on the destruction of vermin.', 'noun'],
    ['stones', 'to convert but', 'into bread.', 'noun'],
  ];
  for (const [word, before, after, expectPos] of posChecks) {
    const gotPos = lookup(word, { before, after, year: 1850 })[0]?.groups?.[0]?.pos;
    assert.equal(gotPos, expectPos, `${before} [${word}] ${after}: expected ${expectPos}, got ${gotPos}`);
  }
});

await check(`modern books (after 1950) and undated lookups match the pre-PR baseline across all ${MODERN_BASELINE.length} cases`, () => {
  const topInfo = (entries) => {
    const e = entries?.[0];
    if (!e) return ['', '', ''];
    return [
      e.word || '',
      e.groups ? (e.groups[0]?.pos || '') : (e.pos || ''),
      e.groups ? (e.groups[0]?.senses?.[0]?.definition || '') : (e.brief || ''),
    ];
  };
  const diffs = [];
  for (const [word, before, after, expWord, expPos, expDef] of MODERN_BASELINE) {
    for (const [label, opts] of [
      ['noYear', { before, after }],
      ['year=2015', { before, after, year: 2015 }],
      ['year=2022', { before, after, year: 2022 }],
      ['year=2015+subjects', { before, after, year: 2015, subjects: ['World War, 1914-1918 -- Campaigns', 'England -- Social life and customs -- 19th century -- Fiction', 'Sea stories'] }],
      ['noYear+subjects', { before, after, subjects: ['Great Britain -- History -- Henry VIII, 1509-1547 -- Fiction', 'Whaling ships'] }],
    ]) {
      const [gotWord, gotPos, gotDef] = topInfo(lookup(word, opts));
      if (gotWord !== expWord || gotPos !== expPos || gotDef !== expDef) {
        diffs.push(`${label} ${word}: expected (${expWord}/${expPos}) "${expDef.slice(0, 60)}" got (${gotWord}/${gotPos}) "${gotDef.slice(0, 60)}"`);
      }
    }
  }
  assert.deepEqual(diffs, [], `${diffs.length} modern regressions:\n${diffs.slice(0, 10).join('\n')}`);
});

await check('effectiveYear resolves book year, classic author/translator reprints, life dates, and never uses subject headings', () => {
  assert.equal(effectiveYear({ year: 1851 }), 1851);
  assert.equal(effectiveYear({ year: 2021, author: 'Herman Melville' }), 1891);
  assert.equal(effectiveYear({ author: 'Conrad, Joseph, 1857-1924' }), 1901);
  assert.equal(effectiveYear({ year: 2022, author: 'Dante Alighieri', translator: 'Henry Wadsworth Longfellow' }), 1867);
  // Modern translation of an older non-English work keeps its modern publication year.
  assert.equal(effectiveYear({ year: 2018, author: 'Homer', translator: 'Emily Wilson' }), 2018);
  // Modern book stays modern, even when subject headings mention earlier wars, monarchs, or centuries.
  assert.equal(effectiveYear({ year: 2022, author: 'Modern Author' }), 2022);
  assert.equal(effectiveYear({ year: 2009, author: 'Modern Author', subjects: ['Great Britain -- History -- Henry VIII, 1509-1547 -- Fiction'] }), 2009);
  assert.equal(effectiveYear({ year: 2015, author: 'Modern Author', subjects: ['England -- Social life and customs -- 19th century -- Fiction'] }), 2015);
  assert.equal(effectiveYear({ year: 2005, author: 'Modern Author', subjects: ['World War, 1914-1918 -- Campaigns'] }), 2005);
  assert.equal(effectiveYear({ author: 'Modern Author', subjects: ['World War, 1914-1918 -- Campaigns', '19th century'] }), null);
  // Modern books are not distorted into archaic senses when no old context is present.
  const modernPoop = topDef(lookup('poop', { year: 2022 }));
  assert.ok(modernPoop && !/rear part of a ship/i.test(modernPoop), `2022 poop should not force nautical sense: "${modernPoop}"`);
});

await check('subject headings with historical dates never turn a modern book old in lookUp', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-dict-subj-'));
  await ensureArchiveLayout(dir);
  try {
    const books = [
      { id: 'modern-tudor', title: 'Crown of Ash', author: 'Clara Fenwick', year: 2009, subjects: ['Great Britain -- History -- Henry VIII, 1509-1547 -- Fiction'] },
      { id: 'modern-victorian', title: 'Fog Over Kent', author: 'Clara Fenwick', year: 2015, subjects: ['England -- Social life and customs -- 19th century -- Fiction'] },
      { id: 'modern-ww1', title: 'The Western Front', author: 'Clara Fenwick', year: 2005, subjects: ['World War, 1914-1918 -- Campaigns'] },
    ];
    for (const meta of books) {
      await atomicWriteJson(safeResolve(dir, 'books', meta.id, 'meta.json'), meta);
    }
    const baseCar = topDef(lookup('car', { before: 'She parked the', after: 'beside the station.', year: 2015 }));
    const baseAwful = topDef(lookup('awful', { before: 'The traffic was', after: 'all afternoon.', year: 2015 }));
    const baseNice = topDef(lookup('nice', { before: 'He drew a', after: 'distinction in the matter of law.', year: 2015 }));
    for (const meta of books) {
      const car = await lookUp(dir, { word: 'car', workId: meta.id, before: 'She parked the', after: 'beside the station.', places: false });
      const awful = await lookUp(dir, { word: 'awful', workId: meta.id, before: 'The traffic was', after: 'all afternoon.', places: false });
      const nice = await lookUp(dir, { word: 'nice', workId: meta.id, before: 'He drew a', after: 'distinction in the matter of law.', places: false });
      assert.equal(topDef(car.entries), baseCar, `${meta.id} car must stay modern`);
      assert.equal(topDef(awful.entries), baseAwful, `${meta.id} awful must stay modern`);
      assert.equal(topDef(nice.entries), baseNice, `${meta.id} nice must stay modern`);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

await check('/api/dictionary/lookup uses book meta.json (year, author, title, subjects) end-to-end and does not accept author/authorYear query params', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-dict-old-'));
  await ensureArchiveLayout(dir);
  const bookId = 'reprint-melville';
  await atomicWriteJson(safeResolve(dir, 'books', bookId, 'meta.json'), {
    id: bookId,
    title: 'Moby-Dick; or, The Whale',
    author: 'Herman Melville',
    year: 2021,
    subjects: ['Whaling ships', 'Sea stories'],
  });
  const srv = await startServer({ archiveDir: dir, port: 0 });
  const { port } = srv.server?.address?.() || srv.address?.() || srv;
  const headers = srv.token ? { authorization: `Bearer ${srv.token}` } : {};
  try {
    const ask = async (word, before = '', after = '', extra = {}) => {
      const q = new URLSearchParams({ word, workId: bookId, places: '0', ...(before ? { before } : {}), ...(after ? { after } : {}), ...extra });
      const res = await fetch(`http://127.0.0.1:${port}/api/dictionary/lookup?${q}`, { headers });
      assert.equal(res.status, 200);
      return res.json();
    };
    const poop = await ask('poop', 'He walked along the', 'watching the stars.');
    assert.match(topDef(poop.entries), /rear part of a ship|stern|deck/i, '2021 Melville reprint leads with ship poop');
    const fain = await ask('fain', 'We were', 'to button up our coats.');
    assert.match(topDef(fain.entries), /well-pleased|glad|inclined/i, 'fain leads with glad/inclined');
    const coffer = await ask('coffer', 'locked the gold inside the', '.');
    assert.match(topDef(coffer.entries), /chest|valuables/i, 'coffer leads with chest');
    const squitchy = await ask('squitchy', 'A boggy, soggy,', 'picture truly');
    assert.match(topDef(squitchy.entries), /squashed|sponge|soft/i, 'squitchy is found');
    const oathSwear = await ask('oath', 'He dropped the lantern with a dreadful', 'and staggered back.');
    assert.match(topDef(oathSwear.entries), /profane or obscene expression/i, 'dreadful oath leads with swearing');

    // Query parameters `author` and `authorYear` are not accepted by the route.
    const qModern = new URLSearchParams({ word: 'poop', places: '0', author: 'Herman Melville', authorYear: '1851' });
    const resModern = await fetch(`http://127.0.0.1:${port}/api/dictionary/lookup?${qModern}`, { headers });
    assert.equal(resModern.status, 200);
    const bodyModern = await resModern.json();
    assert.equal(topDef(bodyModern.entries), topDef(lookup('poop')), 'route ignores author/authorYear query params');
  } finally {
    await (srv.close?.() ?? srv.stop?.());
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
