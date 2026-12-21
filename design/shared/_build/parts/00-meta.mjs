// Alexandria corpus — part 00: meta, persona, correspondents, motifs.
// Authoring note: straight quotes are converted to typographic ones by build.mjs.

export const P = (s) => s[0].trim().split(/\n\s*\n/).map((x) => x.replace(/\s*\n\s*/g, ' ').trim());

export const meta = {
  name: 'Alexandria — shared design corpus',
  version: '1.0.0',
  today: '2026-12-14',
  earliest: '2011-01-09',
  alexandriaSince: '2025-03-02',
  owner: {
    id: 'ines',
    name: 'Ines Varley',
    fullName: 'Ines Mariña Varley',
    initials: 'I.V.',
    born: 1980,
    birthday: '1980-11-04',
    birthplace: 'Northwich, Cheshire',
    city: 'Leith, Edinburgh',
    occupation: 'Novelist and essayist',
    oneLine: 'Novelist and essayist; formerly a map cataloguer. Writes about salt, charts and what the record leaves out.',
    biography: P`
Ines Varley was born in 1980 in Northwich, Cheshire, a salt town where the ground has been sinking for three centuries and the older buildings are made to be jacked back up. Her father, Gerald Varley, was a levelling surveyor for the Cheshire Brine Subsidence Compensation Board; her mother, Mariña Outeiro, came from Muros on the Galician coast and ran the library of a comprehensive school for thirty years. She read English at Leeds, began and in 2007 abandoned a doctorate at York on Sir Thomas Browne and the rhetoric of oblivion, and then spent seven years as an assistant cataloguer in the map collections of the National Library of Scotland, where she learned to read charts and to distrust them.

Her first novel, The Tide-Predicting Machine (Fathom Editions, 2014), about the women who computed tide tables at Bidston Observatory, was politely received and is out of print. Since then she has published essays, mostly in The Causeway Review, and has been at work on two novels: Datum, begun in 2015 and stalled for long stretches since her father's death in 2016, and The Unlit Coast, begun in 2019. An essay collection, Existence Doubtful, is under contract and due in March 2027.

She lives alone in a top-floor flat in Leith with a view of one crane and a strip of the Forth, and with a cat named Ortelius. Her mother, who has had dementia since 2019, is in a care home in Chester. She has kept reading notes since January 2011 and has never thrown one away; they were imported into Alexandria, along with three git repositories, in March 2025.
`,
    habits: [
      'Reads with a 4H pencil; highlights in the app only what she would have underlined on paper.',
      'Dates everything. Distrusts her own memory and says so.',
      'Writes fiction in the morning, essays after four, letters on Sundays.',
      'Will not read a novel while drafting one; reads Browne, Augustine and Admiralty publications instead.',
    ],
    publications: [
      { title: 'The Tide-Predicting Machine', kind: 'novel', year: 2014, publisher: 'Fathom Editions, Glasgow' },
      { title: 'Existence Doubtful', kind: 'essay', year: 2021, venue: 'The Causeway Review, no. 14' },
      { title: 'Lot’s Wife', kind: 'essay', year: 2022, venue: 'The Causeway Review, no. 17' },
      { title: 'Snow-Blind', kind: 'essay', year: 2020, venue: 'The Causeway Review, no. 11' },
    ],
  },
  correspondents: [
    { id: 'tobias', name: 'Tobias Reuss', relation: 'friend', note: 'Born 1948. Chart compiler at the Hydrographic Office, Taunton, 1969–2008. Writes by hand, in fountain pen, on the backs of cancelled charts. They met in 2012 when he came to the NLS to consult a Mackenzie.' },
    { id: 'dervla', name: 'Dervla Quigg', relation: 'editor', note: 'Editor and co-founder, Fathom Editions, Glasgow. Published the first novel; has been waiting for the second since 2016 with a patience Ines finds harder to bear than pressure.' },
    { id: 'anselm', name: 'Anselm Okafor', relation: 'friend', note: 'Historian of the early modern memory arts, Durham. Contemporary of hers at York; finished his thesis. Argues by postcard.' },
    { id: 'lucia', name: 'Lucía Varley', relation: 'sister', note: 'Elder sister, a GP in Chester. Sees their mother three times a week. Texts in lower case.' },
    { id: 'marina', name: 'Mariña Varley (née Outeiro)', relation: 'mother', note: 'Born 1947, Muros, Galicia. School librarian, Northwich, 1974–2007. Diagnosed with Alzheimer’s disease in November 2019; in residential care in Chester since 2022.' },
    { id: 'gerald', name: 'Gerald Varley', relation: 'father', note: '1944–2016. Levelling surveyor, Cheshire Brine Subsidence Compensation Board. Left thirty-eight field books and no other writing.' },
    { id: 'kirsty', name: 'Kirsty Mowat', relation: 'friend', note: 'Mountain leader and former colleague at the NLS. The friend "who knows what she is doing" on the plateau in March 2019.' },
  ],
  provenance: {
    book: { label: 'The book', note: 'Words of a published author, from the library.' },
    human: { label: 'Ines Varley', note: 'Her own words: manuscripts, annotations, journals, letters, her side of conversations. Never rewritten.' },
    claude: { label: 'Claude Code', note: 'Agent memory and responses, @claude.' },
    codex: { label: 'Codex', note: 'Agent memory and responses, @codex.' },
    antigravity: { label: 'Antigravity', note: 'Agent memory and responses, @antigravity.' },
    correspondent: { label: 'A correspondent', note: 'Words of a friend, editor or relative preserved inside human memory (letters received, the other side of an email).' },
  },
};

// id, name, gloss, related, since (year the idea first appears in her notes)
const M = (id, name, gloss, related, since) => ({ id: 'm-' + id, name, gloss, related: related.map((r) => 'm-' + r), since });

export const motifs = [
  M('whiteness', 'Whiteness', 'The colour that is all colours and none; Melville’s "dumb blankness, full of meaning".', ['blank', 'snow', 'fog', 'light', 'salt'], 2011),
  M('blank', 'The blank on the map', 'Honest emptiness: what a chart declines to say, and how it is read anyway.', ['whiteness', 'unmapped', 'map-lie', 'doubt', 'silence'], 2012),
  M('unmapped', 'The unmapped', 'Terra incognita; places before their names; "true places never are".', ['blank', 'islands', 'names', 'surveying'], 2012),
  M('map-lie', 'The lie of the map', 'Every chart is an argument. The scale, the neat line, the elephant put in for want of a town.', ['blank', 'doubt', 'surveying', 'circle'], 2012),
  M('doubt', 'Existence doubtful', 'E.D., P.D., the vigia: formal marks for what may not be there. Doubt written down at its right size.', ['map-lie', 'blank', 'archive', 'wreck'], 2013),
  M('salt', 'Salt', 'Keeps and kills. Covenant, wage, wit; the pillar, the pan, the sea you cannot drink.', ['preservation', 'whiteness', 'subsidence', 'tide', 'mothers'], 2011),
  M('preservation', 'Preservation', 'Brine, urns, mummies, tinned meat, archives. What it costs a thing to be kept.', ['salt', 'archive', 'ruin', 'forgetting'], 2011),
  M('tide', 'Tides', 'The twice-daily revision. A coast is a line only by agreement.', ['datum', 'threshold', 'sounding', 'salt'], 2012),
  M('datum', 'Datum', 'The level everyone agrees to call zero, which is somewhere in particular and can move.', ['surveying', 'subsidence', 'tide', 'fathers'], 2015),
  M('subsidence', 'Subsidence', 'Ground giving way slowly, measurably, with no one to blame but the industry that fed the town.', ['datum', 'salt', 'forgetting', 'palimpsest', 'fathers'], 2011),
  M('lighthouse', 'Lighthouses', 'A building whose whole purpose is to be seen from somewhere it is not.', ['signal', 'keeper', 'light', 'wreck'], 2013),
  M('signal', 'Signal', 'The character of a light: a message with no content but "here". Flash, eclipse, flash.', ['lighthouse', 'light', 'silence', 'names'], 2014),
  M('keeper', 'Keepers', 'People whose work is attending: the lamp, the log, the level, the shelf.', ['lighthouse', 'archive', 'fathers', 'mothers'], 2014),
  M('memory-art', 'The art of memory', 'Palaces, loci, striking images; Simonides, Camillo, Augustine’s "spacious palaces".', ['forgetting', 'theuth', 'archive', 'gloss'], 2011),
  M('forgetting', 'Forgetting', 'Oblivion scattering her poppy. A mercy, a theft, and (Augustine) something memory somehow contains.', ['memory-art', 'theuth', 'mothers', 'ruin', 'subsidence'], 2011),
  M('theuth', 'Theuth’s gift', 'Writing as a drug for memory: remedy and poison in one word. The reproach every notebook lives under.', ['memory-art', 'forgetting', 'archive', 'gloss'], 2013),
  M('gloss', 'Gloss', 'Commentary that lives beside its text and sometimes outgrows it.', ['footnote', 'theuth', 'names', 'archive'], 2012),
  M('footnote', 'The footnote', 'The text’s cellar: where an author goes to argue with himself.', ['gloss', 'doubt', 'archive'], 2011),
  M('names', 'Names and naming', 'Who is entitled to name a place; what a name keeps and what it replaces.', ['sea-names', 'namelessness', 'unmapped', 'gloss'], 2012),
  M('sea-names', 'Words not said at sea', 'Taboo names, haaf-words, the rock you do not call by its right name while afloat.', ['names', 'silence', 'wreck', 'drowning'], 2019),
  M('namelessness', 'Namelessness', 'Browne’s "naked nominations" and their opposite: the anonymous dead, the unnamed wife.', ['names', 'forgetting', 'ruin'], 2011),
  M('wreck', 'Shipwreck', 'What the chart was for. Lucretius’s spectator on the shore; the brig on the reef nobody drew.', ['drowning', 'lighthouse', 'doubt', 'blank'], 2013),
  M('drowning', 'Drowning', 'Immersion, sweet or otherwise. Leopardi’s naufragar; full fathom five.', ['wreck', 'salt', 'sea-names', 'fathers'], 2014),
  M('surveying', 'Surveying', 'The chain, the level, the lead-line. Measurement as a form of attention, and of possession.', ['datum', 'sounding', 'map-lie', 'fathers', 'unmapped'], 2011),
  M('sounding', 'Sounding', 'Depth found by letting something down. "Who ever sounded the bottom thereof?"', ['surveying', 'tide', 'memory-art', 'silence'], 2013),
  M('islands', 'Islands', 'Enisled things: Trosay, Tahiti, Rokovoko, the self. Bounded, therefore knowable, therefore not.', ['unmapped', 'threshold', 'doubt', 'circle'], 2012),
  M('fog', 'Fog and white-out', 'Loss of the horizon. The condition in which a chart is all there is.', ['whiteness', 'snow', 'signal', 'dark-wood'], 2019),
  M('light', 'Light', 'The slant, the stroke, the Fresnel lens; and Melville’s light that "for ever remains white or colorless in itself".', ['signal', 'lighthouse', 'whiteness', 'snow'], 2011),
  M('fathers', 'Fathers', 'Field books, handwriting, the tick at the foot of the page. The man with the tripod.', ['surveying', 'datum', 'keeper', 'subsidence', 'archive'], 2016),
  M('mothers', 'Mothers', 'A librarian losing her nouns. Galician returning as the English goes.', ['forgetting', 'names', 'keeper', 'salt', 'archive'], 2019),
  M('archive', 'Archive, ledger, log', 'Record-keeping as devotion; the register that outlives its reasons.', ['keeper', 'preservation', 'theuth', 'palimpsest', 'doubt'], 2011),
  M('palimpsest', 'Palimpsest', 'One layer laid over another and neither quite gone: the plate re-cut, the street under the flash.', ['archive', 'subsidence', 'forgetting', 'ruin'], 2014),
  M('threshold', 'Shore', 'The littoral: the strip that belongs to both and is charted by neither service.', ['tide', 'islands', 'salt', 'wreck'], 2012),
  M('circle', 'Circle and horizon', 'Emerson’s circles, Browne’s "mortal right-lined circle", the neat line that says the map stops here.', ['map-lie', 'islands', 'blank', 'light'], 2015),
  M('dark-wood', 'Losing the way', 'The straightforward pathway lost, midway. White-out as the northern form of the dark wood.', ['fog', 'forgetting', 'fathers'], 2016),
  M('ruin', 'Ruin and dust', 'Urns, ashes, pyramids as pillars of snow. What time spares by overlooking.', ['preservation', 'namelessness', 'forgetting', 'palimpsest'], 2011),
  M('snow', 'Snow and ice', 'Polar whiteness; the plateau; the page of the journal at the Pole.', ['whiteness', 'fog', 'light', 'blank'], 2014),
  M('silence', 'Silence', 'The page that "preserves a solemn silence" when questioned; infinite spaces; the column left empty.', ['blank', 'signal', 'sea-names', 'sounding'], 2013),
];
