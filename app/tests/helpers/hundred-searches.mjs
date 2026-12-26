// An archive as somebody might have it, and a hundred searches with the answer each should have: the ten books, two
// manuscripts and three hundred notes, all of it made up for this. tests/ui-search-answers.mjs asks them.
import fs from 'node:fs';
import path from 'node:path';

const NOVEL = ['The Lamp at Sker', 'novel', [
  ['The Boat Comes In', 'Ines Vaughan came ashore at Sker with one trunk and her father’s barometer wrapped in a shawl.\n\nThe keeper, Tobias Rhee, did not take her hand. He took the trunk, and walked ahead of her up the cliff path without a word.'],
  ['The Oil Store', 'There were forty barrels in the store, and Tobias counted them each evening as another man might say his prayers.\n\nInes wrote the number down. On the ninth day it was thirty-eight, and he said nothing of it.'],
  ['A Letter Behind the Clock', 'She found the letter behind the clock when she wound it. It was in her father’s writing and it was not addressed to her.\n\n“Do not send the girl,” it said. “If anything should happen to me, sell the instruments.”'],
  ['Fog', 'For three days the fog bell rang every forty seconds. They slept in turns, and spoke only to say whose turn it was.\n\nOn the third night a ship answered.'],
  ['The Wreck of the Corrin', 'The Corrin struck the north reef a little before dawn. Tobias went down with the rope, and Ines held the lantern until her fingers would not close.\n\nSeven men were brought up alive. The eighth was a boy, and they buried him under the thrift.'],
  ['What the Inspector Asked', 'Inspector Maddox sat with his hat on his knee and asked where the two barrels had gone.\n\n“They were sold,” said Tobias. “I sold them for her father’s debts.” It was the first lie Ines had heard him tell.'],
  ['Winter Stores', 'They quarrelled over the flour. It was not about the flour.\n\n“You knew him,” she said. “You knew him for twenty years, and you let me think he was a stranger to you.”'],
  ['The Light Goes Out', 'She let the lamp go out at ten minutes past four, and stood in the dark, and listened to the sea come in under her feet.\n\nIn the morning she packed the barometer. Tobias carried the trunk down to the boat.'],
]];
const ESSAY = ['On Being Forgotten', 'essay', [
  ['Urns', 'Browne looks into a clay pot dug out of a Norfolk field and sees that even bones do not keep a name.\n\nThe monument is the second death: it tells us that somebody was here, and not who.'],
  ['The Unread Shelf', 'Every library is mostly a place for keeping what nobody asks for. I mean this as praise.\n\nA book that waits a century for its reader has not been forgotten; it has been postponed.'],
  ['Against the Archive', 'Plato feared that writing would weaken memory. He wrote it down, and so we remember that he feared it.\n\nTo record everything is another way of forgetting, because nobody will ever read it through.'],
]];

// folder | name | what it says
const NOTES = `
Reading|Ahab and Lear|Both rage at weather. Ahab has the storm he wanted; Lear is only given one. Compare the quarter-deck speech with the heath.
Reading|Reading log 2025|Finished Walden in March. Gave up on Leaves of Grass twice. Heart of Darkness in two evenings.
Reading|Why I stopped reading Emerson|Every sentence is a last sentence. I was tired by page forty and came back a year later.
Reading|Thoreau’s mother did his laundry|The story is told against him everywhere. Is there a source older than the 1940s? Solnit takes it apart.
Reading|Kurtz never speaks for himself|We are told about the voice for eighty pages, and then hear hardly a dozen sentences of it.
Reading|Whitman’s lists|A catalogue is a democracy of nouns. Nobody is given a verb better than his neighbour’s.
Reading|Beatrice scolds|When she appears at last she is angry. Purgatorio thirty. He cries like a boy in front of his mother.
Reading|Books to buy|Sebald, The Rings of Saturn. Woolf, The Waves in the old Hogarth edition. Anything by Sybille Bedford.
Reading|Borrowed and lent|Marta has my Phaedrus since June. I still have her Montaigne.
Reading|Darwin was seasick|Five years on the Beagle and ill for most of it. He wrote to his father that the misery was past all bounds.
Lighthouses|Fresnel lenses|A first-order lens stands taller than a man. The prisms bend the light into one flat beam that can be seen for twenty miles.
Lighthouses|Colza oil|Keepers burned rapeseed oil, called colza, until paraffin replaced it in the 1870s. It thickens in the cold and must be warmed.
Lighthouses|Daily duties of a keeper|Trim the wicks at dusk. Wind the clockwork every four hours. Polish the brass before ten in the morning.
Lighthouses|Flannan Isles|Three keepers vanished in December 1900. The table was laid; one chair lay on its side, or so the poem says.
Lighthouses|Fog signals|Bells, then guns, then horns. A bell carries badly against the wind.
Lighthouses|Women who kept lights|Grace Darling was a keeper’s daughter. Ida Lewis rowed out eighteen times at Newport.
Lighthouses|Smalls lighthouse|Two keepers; one died in 1801 and the other lashed the body to the gallery so that nobody would think it murder. After that there were always three.
The Lamp at Sker|Ines Vaughan|Twenty-six. Left-handed. Counts under her breath when she is frightened. Never says her father’s name.
The Lamp at Sker|Tobias Rhee|Sixty-one, a widower. Whistles hymns, but only the alto part. Owes money to the chandler.
The Lamp at Sker|Inspector Maddox|Polite and thorough, with a bad stomach. He already knows where the oil went.
The Lamp at Sker|Timeline|October 1868 she arrives. November the fog. Twelfth of December the wreck. February she leaves.
The Lamp at Sker|Loose threads|Who wrote the letter behind the clock? Why did Tobias keep it? The barometer must matter by chapter eight.
The Lamp at Sker|Ending ideas|One: she stays. Two: she puts out the light on purpose. Three: the boat does not come. Two is right and I do not like it.
The Lamp at Sker|Names for the ship|Corrin, Adelaide, Good Intent, Marigold. Corrin sounds like something breaking.
The Lamp at Sker|Cut scenes|The dance at the chandler’s. The dog. The dog was good, but he had nothing to do.
The Lamp at Sker|Welsh words|Hiraeth: a longing for a home that may never have been. Cwtch: a hug, and the cupboard under the stairs.
The Lamp at Sker|Notes from Hannah|She thinks chapter two is slow and that the inspector comes too late. She cried at the boy.
Essay|Forgetting as mercy|Nietzsche says that life is impossible without forgetting. Borges’s Funes remembers every leaf and cannot think.
Essay|Memory palace|Simonides steps out of the hall, the roof falls, and he can name the dead by where they sat. Cicero tells it. See Yates.
Essay|Thamus and Theuth|The king says writing is a drug for reminding, not for remembering. Phaedrus 274c to 275b. #memory
Essay|Outline for the essay|Urns first, then libraries, then the case against keeping everything. End with the lost letter.
Essay|Funeral customs|Cremation in Rome gave way to burial in the second century. Nobody knows why. #death
Essay|Survival of manuscripts|Lucretius came through on one or two copies. Beowulf was singed in the fire of 1731.
Essay|Palimpsests|Archimedes under a prayer book. Scraped, turned sideways, and written over, and that is why it was kept.
Essay|Epigraph candidates|“To be ignorant of evils to come, and forgetful of evils past, is a merciful provision in nature.” Browne.
Essay|Footnote style|Chicago, notes and bibliography. The journal wants full names at first mention and no ibid.
Craft|Dialogue tags|Said is enough. If a line needs an adverb, the line is wrong.
Craft|How Conrad delays|He gives the sound first, then the smoke, then the arrow. We learn what it is when Marlow does. Ian Watt calls it delayed decoding.
Craft|First lines|Loomings begins with an order. Most novels begin with weather.
Craft|Free indirect style|The narrator borrows the words of the person without quotation marks. Austen, Flaubert, Woolf.
Craft|Writing every day|Five hundred words before breakfast. It does not matter whether they are good.
Craft|Unreliable narrators|Marlow admits that he lies to the Intended. After that, what else?
Craft|Killing a character|It must cost the living something. If the plot is only tidier afterwards, do not.
Home|Sourdough|Feed the starter at night. Five hundred grams of flour, three hundred and fifty of water, ten of salt. Bake at 240 degrees under a lid.
Home|Boiler|The engineer came on 3 February. The pressure valve will have to be replaced before next winter. He said about 180 pounds.
Home|Lentil soup|Red lentils, cumin, a tin of tomatoes, lemon at the end. My grandmother added vinegar.
Home|Packing list for the islands|Waterproofs, head torch, two pairs of boots, the good binoculars, seasickness tablets.
Home|Wi-Fi at the cottage|The network is called thrift and the password is on the back of the clock.
Home|Birthday presents|Marta: the barometer from the shop in Swansea. Dad: gloves. Hannah: a first edition is out of the question.
Home|Dentist|Tuesday 14th at 9.40. Ask about the crown.
Travel|Lisbon in April|Café Brasileira is for tourists. Take tram 28 early. The library at the Ajuda palace opens only by appointment.
Travel|Ferry to Lundy|Boats go on Tuesdays, Thursdays and Saturdays from March to October. Bring cash.
Travel|Nantucket|The whaling museum has a whole skeleton hung from the ceiling. The Quaker houses have no ornament at all.
Travel|Walden Pond today|There is a car park and a replica of the cabin. The pond is smaller than the book, and people swim in it.
Science|Kin selection|Hamilton’s rule: rB is greater than C. Darwin saw the trouble in sterile worker ants and solved it with the family.
Science|Finches|He did not label them by island. The famous story of the beaks was mostly told by David Lack in 1947.
Science|Whale falls|A carcass on the sea floor feeds worms and clams for fifty years.
Science|Sleep and memory|What was learned in the evening is replayed at night. Slow-wave sleep seems to matter most.
Meetings|Call with the editor|She wants the manuscript by the first of September and under ninety thousand words. No prologue.
Meetings|Supervisor 12 May|Read Assmann on cultural memory. Drop the chapter on photography. Deadline for the abstract is 30 June.
`.trim().split('\n').map((l) => l.split('|'));

// And 240 more of the kind that gathers: they have the same words, and are the answer to none of the searches.
const PLACES = ['harbour', 'library', 'garden', 'station', 'market', 'kitchen', 'church', 'river', 'office', 'museum'];
const THINGS = ['a lamp', 'an old letter', 'the clock', 'two books', 'a notebook', 'the map', 'a grey coat', 'some bread', 'a photograph', 'the ferry timetable'];
const DOINGS = ['I waited for an hour', 'We talked about the war', 'Nobody had read it', 'The light was poor', 'It rained on the way home', 'The sea was quiet', 'There was a man asleep', 'I lost my pen', 'We ate late', 'The writing went slowly'];
const TURNS = ['I should look this up.', 'Ask Marta what she remembers.', 'This belongs somewhere else.', 'It reminded me of my father.', 'Not for the novel.', 'Read again in winter.', 'Death again, of course.', 'A good name for a ship.'];
const others = Array.from({ length: 300 - NOTES.length }, (_, i) => ['Loose/' + (2022 + (i % 4)), `${['Monday', 'Walk', 'Fragment', 'Overheard', 'Idea', 'Errand'][i % 6]} ${i + 1}`,
  `At the ${PLACES[i % 10]} there was ${THINGS[(i * 7 + (i / 10 | 0)) % 10]}. ${DOINGS[(i * 3 + (i / 7 | 0)) % 10]}.\n\n${TURNS[(i * 5) % 8]} ${DOINGS[(i + 4) % 10]}.`]);

/** Writes the notes into an archive that no server has open, and gives the two manuscripts to be made through one. */
export function writeNotes(archiveDir) {
  for (const [folder, name, text] of [...NOTES, ...others]) {
    const dir = path.join(archiveDir, 'memory', 'notes', folder);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name + '.md'), text + '\n');
  }
  return NOTES.length + others.length;
}
export const MANUSCRIPTS = [NOVEL, ESSAY];

const book = (name) => ({ book: name }), says = (words) => ({ says: words }), note = (name) => ({ note: name }), yours = (name) => ({ yours: name });
/** [what is typed, what should be among the first three of its kind]. says: a paragraph of a book that has this in it. */
export const SEARCHES = [
  // ---------- somebody who reads ----------
  ['moby dick', book('Moby-Dick')],
  ['melville', book('Moby-Dick')],
  ['the whale', book('Moby-Dick')],
  ['mary shelley', book('Frankenstein')],
  ['dante', book('The Divine Comedy')],
  ['origin of species', book('On the Origin of Species')],
  ['religio medici', book('Religio Medici')],
  ['darwin', book('On the Origin of Species')],
  ['call me ishmael', says(/Call me Ishmael/)],
  ['damp drizzly november in my soul', says(/damp, drizzly November/)],
  ['quiet desperation', says(/lives of quiet desperation/)],
  ['went to the woods to live deliberately', says(/went to the woods because/)],
  ['different drummer', says(/different drummer/)],
  ['i contain multitudes', says(/I contain multitudes/)],
  ['abandon all hope', says(/All hope abandon/)],
  ['abandon all hope ye who enter here', says(/All hope abandon/)],
  ['the horror the horror', says(/The horror! The horror/)],
  ['mistah kurtz', says(/Mistah Kurtz/)],
  ['foolish consistency hobgoblin', says(/hobgoblin of little minds/)],
  ['a foolish consistency is the hobgoblin of small minds', says(/hobgoblin of little minds/)],
  ['better to sleep with a sober cannibal than a drunken christian', says(/sober cannibal/)],
  ['castles in the air', says(/castles in the air/)],
  ['the mass of men live in quiet desperation', says(/lives of quiet desperation/)],
  ['from hells heart i stab at thee', says(/hell’s heart I stab/)],
  ['whale ship was my yale college', says(/whale-ship was my Yale/)],
  ['dreary night in november', says(/dreary night of November/)],
  ['with you on your wedding night', says(/be with you on your wedding-night/)],
  ['o captain my captain', says(/O Captain! my Captain/i)],
  ['noiseless patient spider', says(/noiseless patient spider/)],
  ['thoreau ants battle', says(/two races of ants/)],
  ['war between red and black ants', says(/two races of ants/)],
  ['what does thoreau say about clothes', says(/require new clothes/)],
  ['why did thoreau go to the woods', says(/went to the woods because/)],
  ['thoreau on government', says(/government is best which governs least/)],
  ['ahab pipe', says(/Ahab[\s\S]*pipe|pipe[\s\S]*Ahab|this smoking no longer soothes/i)],
  ['ahabs leg', says(/Ahab[\s\S]*\bleg\b|\bleg\b[\s\S]*Ahab/)],
  ['queequeg coffin', says(/Queequeg[\s\S]*coffin|coffin[\s\S]*Queequeg/)],
  ['why is the whale white', says(/whiteness of the whale|Albino whale/i)],
  ['the gold coin nailed to the mast', says(/(gold|ounce|doubloon)[\s\S]*(nail|mast)|(nail|mast)[\s\S]*(gold|doubloon)/i)],
  ['frankenstein reads paradise lost', says(/Paradise Lost/)],
  ['victor brings the creature to life', says(/dreary night of November|infuse a spark/)],
  ['monster asks for a wife', says(/(create a female|a creature of another sex|companion)/)],
  ['kurtz heads on stakes', says(/round knobs|heads (drying )?on the stakes/)],
  ['exterminate the brutes', says(/Exterminate all the brutes/)],
  ['paolo and francesca', says(/Francesca|Galeotto/)],
  ['count ugolino eats his children', says(/Ugolino|my little sons|hunger/i)],
  ['love moves the sun and the stars', says(/Love which moves the sun/)],
  // ---------- somebody who writes ----------
  ['lamp at sker', book('The Lamp at Sker')],
  ['ines', note('Ines Vaughan')],
  ['tobias rhee', note('Tobias Rhee')],
  ['who is maddox', note('Inspector Maddox')],
  ['letter behind the clock', yours('A Letter Behind the Clock')],
  ['ines finds the letter', yours('A Letter Behind the Clock')],
  ['chapter with the shipwreck', yours('The Wreck of the Corrin')],
  ['wreck corrin', yours('The Wreck of the Corrin')],
  ['oil barrels', yours('The Oil Store')],
  ['the inspector asks about the barrels', yours('What the Inspector Asked')],
  ['quarrel about flour', yours('Winter Stores')],
  ['fog bell', yours('Fog')],
  ['how does it end', note('Ending ideas')],
  ['names for ships', note('Names for the ship')],
  ['timeline', note('Timeline')],
  ['hannahs notes', note('Notes from Hannah')],
  ['cut scene dog', note('Cut scenes')],
  ['welsh word for longing', note('Welsh words')],
  ['how do fresnel lenses work', note('Fresnel lenses')],
  ['what oil did lighthouses burn', note('Colza oil')],
  ['lighthouse keepers who disappeared', note('Flannan Isles')],
  ['keeper duties', note('Daily duties of a keeper')],
  ['grace darling', note('Women who kept lights')],
  ['delayed decoding', note('How Conrad delays')],
  ['adverbs in dialogue', note('Dialogue tags')],
  ['deadline editor', note('Call with the editor')],
  ['editor wants manuscript september', note('Call with the editor')],
  // ---------- somebody who studies ----------
  ['plato writing memory', says(/create forgetfulness/)],
  ['writing will create forgetfulness', says(/create forgetfulness/)],
  ['thamus', note('Thamus and Theuth')],
  ['plato on writing', yours('Against the Archive')],
  ['charioteer and two horses', says(/charioteer/)],
  ['darwin pigeons', says(/pigeons?/i)],
  ['darwin on slave making ants', says(/slave-mak/i)],
  ['tangled bank', says(/tangled bank/)],
  ['how do bees build cells', says(/cell/)],
  ['struggle for existence metaphor', says(/large and metaphorical sense/)],
  ['imperfection of the fossil record', says(/geological record/i)],
  ['iniquity of oblivion', says(/iniquity of oblivion/)],
  ['man is a noble animal splendid in ashes', says(/man is a noble animal/)],
  ['browne on burial urns', says(/\burns?\b/i)],
  ['simonides', note('Memory palace')],
  ['hamiltons rule', note('Kin selection')],
  ['darwin finches', note('Finches')],
  ['manuscripts that survived', note('Survival of manuscripts')],
  ['citation style footnotes', note('Footnote style')],
  ['nietzsche forgetting', note('Forgetting as mercy')],
  ['abstract deadline', note('Supervisor 12 May')],
  ['unread books in libraries', yours('The Unread Shelf')],
  // ---------- anybody, on a Tuesday ----------
  ['sourdough recipe', note('Sourdough')],
  ['wifi password', note('Wi-Fi at the cottage')],
  ['when does the boat to lundy go', note('Ferry to Lundy')],
  ['who has my phaedrus', note('Borrowed and lent')],
];
