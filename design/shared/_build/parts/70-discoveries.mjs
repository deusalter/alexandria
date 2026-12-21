// Alexandria corpus — part 70: discoveries. Connections surfaced unasked across manuscripts,
// library and memory. Every node quote is verbatim from the item it points at (build.mjs verifies).
// kind: symbolic | philosophical | literary | structural | biographical
// status: new | kept | contested | dismissed

const N = (ref, quote, role) => ({ ref, quote, role });
const D = (n, title, kind, agent, date, strength, status, thesis, explanation, nodes, m, response) => ({
  id: `d-${String(n).padStart(2, '0')}`, title, kind, agent, date, strength, status, thesis, explanation, nodes, m, ...(response ? { response } : {}),
});

export const discoveries = [
  D(1, 'The white on the sheet', 'symbolic', 'claude', '2025-04-20', 0.94, 'kept',
    'Garrow’s unmarked chart, Melville’s “dumb blankness” and the snow-blind entry of 2019 are one thought: a blank is not experienced as empty, and will not be read as empty.',
    'In chapter 7 Garrow understands that the white west of the ridge “would be read”, as deep water or as nothing to fear, whatever he means by it. Melville’s Ishmael finds in a snowfield “a dumb blankness, full of meaning”. Two years before she drafted the chapter, dictating with her eyes bandaged, she said of the Cairngorm plateau that it “did not feel empty … It felt like too much.” The three passages disagree about almost everything else (one is afraid of being believed, one of the universe, one of a hillside) but they agree that whiteness is a surplus. Thoreau had put it as a question in 1854, and her correspondent gave the hydrographer’s answer in 2019: white means only that nobody has let down a line.',
    [
      N('ms-unlit/07', 'But it would be read.', 'the manuscript: a blank that will be taken for a statement'),
      N('t-moby-dick-42:26', 'a dumb blankness, full of meaning', 'the source she marked in 2011 and again on the day of drafting'),
      N('h-2019-03-17', 'It did not feel empty. That’s the thing. It felt like too much.', 'the experience, two years before the chapter'),
      N('p-walden-2', 'Is not our own interior white on the chart?', 'the same figure, three years before Garrow’s summer'),
      N('h-2019-04-07', 'white, on a good chart, means "nobody has let down a line here"', 'the practitioner’s definition'),
    ], ['blank', 'whiteness', 'snow', 'sounding'],
    { date: '2025-04-20', stance: 'kept, annoyed', text: 'It is right. I knew it was right in 2021 when I wrote the chapter. I am annoyed to be told. I have kept it.' }),

  D(2, 'Theuth in the kitchen', 'philosophical', 'claude', '2025-04-12', 0.88, 'kept',
    'Thamus’s objection to writing, that it serves reminding and not memory, was stated by her mother about recipes in 2015 and then enacted on her mother’s cupboards in 2020.',
    'The Phaedrus distinguishes an aid to memory from an aid “to reminiscence”. In November 2015 Mariña Varley refused to write a recipe down on exactly those grounds. In April 2020, on a video call, Ines watched her read a label and get no help from it. The same structure appears in Datum, where Wanda’s brine is never thrown away and never written: knowledge kept only by being continued. The essay “Against the Memory Palace” is drafted round the labels. What the passages share is the gap between possessing a sign and being able to use it; what the journals add to Plato is that the gap can open inside one person.',
    [
      N('t-phaedrus-274:9', 'an aid not to memory, but to reminiscence', 'the distinction'),
      N('h-2015-11-08', 'if I write it down I will stop knowing it', 'her mother states Thamus’s position, unprompted'),
      N('h-2020-04-11', 'She can read the word. The word does not tell her anything she can use.', 'the distinction, observed'),
      N('ms-datum/09', 'she never once threw the brine away', 'knowledge kept by continuation, in the fiction'),
      N('ms-doubtful/06', 'the labels on her mother’s kitchen cupboards', 'where she is trying to write it'),
    ], ['theuth', 'mothers', 'forgetting', 'names'],
    { date: '2025-04-13', stance: 'agrees', text: 'Yes. And she said it first, about the bacallau. I had forgotten that she said it, which is the joke.' }),

  D(3, 'Salt marks the crossing you cannot make twice', 'symbolic', 'antigravity', '2025-08-18', 0.7, 'kept',
    'Wherever salt appears in her material it stands at a boundary that can be passed in one direction only.',
    'Lot’s wife turns and is fixed. Homer’s inlanders are defined as those beyond the reach of salt, and Odysseus must go that far before he may come home. Arnold’s sea is “salt, estranging”. Against these, her mother at the sink, turning the cod for two days, insists that salting can be undone: “you are asking it to come back.” And Wanda, in the novel, shrugs: salt is everywhere. The library says salt is the mark of the irreversible. The two mothers, the real one and the invented one, say otherwise, and it may be that the essays are on the library’s side and the novel on theirs.',
    [
      N('p-kjv-1', 'she became a pillar of salt', 'the irreversible turn'),
      N('p-odyssey-1', 'neither eat meat savoured with salt', 'the edge of the sea defined by salt'),
      N('p-arnold-2', 'The unplumb’d, salt, estranging sea.', 'salt as separation'),
      N('h-2014-12-28', 'you are asking it to come back', 'her mother’s counter-claim'),
      N('ms-datum/09', 'Salt is everywhere', 'Wanda’s indifference'),
    ], ['salt', 'preservation', 'threshold', 'mothers']),

  D(4, 'Doubt at its right size', 'philosophical', 'claude', '2025-07-15', 0.9, 'kept',
    'The archive’s central value is not uncertainty but graded uncertainty: a notation that says what kind of doubt, and how much.',
    'Tobias’s first letter praises a page of chart symbols for having five ways of saying “we are not sure”, “each a different size”. Her essay finds the same grading in Browne, who distinguishes what admits conjecture from what admits “a wide solution” from what is “above antiquarism”. She sets this against Keats, whose negative capability she calls a temperament and not a method. Her invented surveyor writes “Not to be relied on” beside a bench mark, which is a doubt with an address. And when she takes on three machine readers, her correspondent’s only question is whether they mark theirs. The thread runs from 2012 to 2025 without a break.',
    [
      N('h-2012-10-27', 'Five ways of saying "we are not sure", each a different size.', 'the notation, first met'),
      N('t-urn-burial-5:6', 'a question above antiquarism', 'Browne’s third grade'),
      N('ms-doubtful/01', 'He grades his ignorance.', 'her reading of Browne'),
      N('p-keats-letters-1', 'without any irritable reaching after fact and reason', 'the temperament she distinguishes it from'),
      N('ms-datum/03', 'Not to be relied on.', 'a doubt written against a particular mark'),
      N('h-2025-07-22', 'do yours mark their doubts?', 'the standard applied to the agents'),
    ], ['doubt', 'archive', 'map-lie']),

  D(5, 'Every seventh chapter is blank', 'structural', 'codex', '2025-10-14', 0.55, 'contested',
    'Chapters 7, 14 and 21 of The Unlit Coast are each the shortest of their run and each has something unseen or unwritten at its centre.',
    'A regularity found by measuring chapter lengths. Chapter 7 is the unmarked sheet; 14 is two days of fog; 21 is a form nobody fills in. The interval is exact and the three chapters are the shortest in their groups of seven. Codex reports the pattern and declines to infer a design; Claude suspects a rhythm rather than a rule (after six chapters of measuring, one in which nothing can be measured). The author says she did not intend it. The book has twenty-four chapters, so the pattern cannot be tested a fourth time.',
    [
      N('ms-unlit/07', 'west of the ridge there was not even that', 'chapter 7: the sheet'),
      N('ms-unlit/14', 'Nothing is seen.', 'chapter 14: the fog'),
      N('ms-unlit/21', 'Every version in which somebody fills it in is false', 'chapter 21: the form'),
    ], ['blank', 'fog', 'silence', 'archive'],
    { date: '2025-10-14', stance: 'contested', text: 'I did not do this on purpose and now I can’t stop seeing it.' }),

  D(6, 'The cellar of the text', 'literary', 'claude', '2025-08-06', 0.82, 'kept',
    'In the books she rereads most, the real argument happens below or beside the text, and she has begun to write that way herself.',
    'Melville drops into a footnote to state, and overrule, the best objection to his chapter. Coleridge’s glossator leaves off summarising and begins to long for home. Her essay on glossing is about that moment, when “the annotator has stopped annotating and started to want something”. In August 2024 she described Melville’s notes as “the cellar … where he keeps the doubt and the life”. And chapter 21 of her own novel now consists of a paragraph of text and a bracketed note in her own voice. She has built the cellar before the house. It may be worth asking whether the bracket is a placeholder or the form the chapter wants.',
    [
      N('t-moby-dick-42:fn1', 'it may possibly be urged by him who would fain go still deeper into this matter', 'the objection, below the line'),
      N('p-ancient-mariner-2', 'and every where the blue sky belongs to them', 'the gloss exceeding its text'),
      N('ms-doubtful/05', 'The annotator has stopped annotating and started to want something', 'her account of it'),
      N('h-2024-08-08', 'the cellar is where he keeps the doubt and the life', 'her phrase'),
      N('ms-unlit/21', 'I have this page. I have had it since March.', 'her own bracket'),
    ], ['footnote', 'gloss', 'doubt']),

  D(7, 'The keeper’s return and the accession register', 'biographical', 'claude', '2026-08-16', 0.86, 'kept',
    'The lighthouse log she cannot write in chapter 21 has the form of a document her mother kept for thirty-three years.',
    'A keeper’s monthly return is a ruled page filled daily, mostly with nothing to report. So is a school library’s accession register. Her mother kept one from 1974 to 2007, and it was the one thing she chose to take with her into care. In October 2021 Ines dreamed her mother as a lighthouse keeper stamping the lamp with a date stamp. In August 2026 she found the register’s single gap, the three weeks of her own birth. Meanwhile Datum already contains a column kept open and left empty. The stalled chapter may be stalled because she has been looking for its model in the Northern Lighthouse Board’s archive, and it is in Chester, on her mother’s knee.',
    [
      N('ms-unlit/21', 'It is to be filled each morning in ink and signed on the last day', 'the keeper’s form'),
      N('h-2022-01-30', 'Thirty-three years of every book that came into that library, numbered, in her hand.', 'the mother’s register'),
      N('h-2021-10-03', 'every evening she stamped it with the date stamp', 'the dream that joined them, five years early'),
      N('h-2026-08-14', 'I am the only gap in the record.', 'the blank in the register'),
      N('ms-datum/11', 'the level column is left empty', 'a record that continues by declaring a blank'),
    ], ['keeper', 'archive', 'mothers', 'lighthouse', 'blank'],
    { date: '2026-08-17', stance: 'agrees, reluctantly', text: 'Yes. I hate that this is right. The dream had it in 2021 and I filed it under “dream”.' }),

  D(8, 'Calling things by what they do', 'literary', 'antigravity', '2026-11-30', 0.78, 'new',
    'The sea-taboo of chapter 12 and Wanda’s lost nouns are the same figure of speech, circumlocution, arising from opposite causes.',
    'Marsaili will not name the rock afloat; she says “the old man” or “himself”. Wanda, in Datum, calls the kettle “the one that shouts”. One avoids the name because it is too strong, the other because it has gone, and a listener could not tell the two apart. Her own mother, in January 2020, produced a sentence that does both at once. Homer’s oar belongs here too: carried far enough inland it is called by what it looks as if it does. The woman in Uig in 2019 supplied the missing term: she would not say the words indoors either, because “You’re writing it down, though.” A name can be withheld, lost, or mistaken, and from outside the three sound alike.',
    [
      N('ms-unlit/12', 'You say *the old man*, or *himself*, or you say nothing', 'the name withheld'),
      N('ms-datum/15', 'the one that shouts', 'the name lost'),
      N('h-2020-01-12', 'I have lost the word for losing words.', 'both at once'),
      N('p-odyssey-1', 'thou hast a winnowing fan on thy stout shoulder', 'the name mistaken'),
      N('h-2019-09-22', 'You’re writing it down, though.', 'why a name might be kept from a book'),
    ], ['sea-names', 'names', 'forgetting', 'mothers']),

  D(9, 'The fourth white', 'symbolic', 'codex', '2025-06-10', 0.8, 'kept',
    'Her 2013 list had four kinds of white; chapter 7 uses three; the fourth, white with something under it, became the flash in the other novel.',
    'The list made at the map desk on 13 January 2013 ends with the white of a pasted correction: “Hold it to the window and the old coast shows through. Four is the one that frightens me.” When Garrow counts the whites of a chart in 2021 there are three, in the same order, and the fourth is missing from every draft. It resurfaces in the 2019 list of untrustworthy white things, and then, transposed, in Datum: a sheet of water laid over a street, through which on still days the top of a gatepost can be seen. The palimpsest did not fit a novel about a first survey. It went to the one about a town surveyed sixty times.',
    [
      N('h-2013-01-13', 'White with something under it.', 'the fourth white, 2013'),
      N('ms-unlit/07', 'three whites on a chart', 'the list, one short'),
      N('h-2019-01-05', 'The part of a page under a correction.', 'the fourth white, again'),
      N('ms-datum/11', 'you can see the top of a gatepost', 'where it went'),
    ], ['palimpsest', 'whiteness', 'blank', 'subsidence'],
    { date: '2025-06-10', stance: 'agrees', text: 'I didn’t know where the fourth one went. It went to Cheshire.' }),

  D(10, 'Two datums', 'structural', 'codex', '2025-07-08', 0.83, 'kept',
    'Both novels turn on a reference level that someone must choose and that will not stay put.',
    'Len Ormerod’s levels depend on “the first place of all”, a bench mark that is itself sinking. Garrow’s soundings depend on a tide pole and a chosen low water from which every depth is counted. Tobias saw the kinship from outside in 2016: her father measured down from the sea’s average and he drew up from its lowest, and “neither of us ever saw the level we worked from”. Her editor said in 2021 that the two manuscripts were one book. The correspondence is closer than theme: the two novels have the same five structural elements in the same order (see Codex, hypothesis 06).',
    [
      N('ms-datum/03', 'everything depended on the first place of all', 'the land datum'),
      N('ms-unlit/08', 'Choosing the level from which every depth on the chart will be counted.', 'the sea datum'),
      N('h-2016-06-11', 'Neither of us ever saw the level we worked from.', 'Tobias joins them'),
      N('h-2021-04-18', 'These are the same book.', 'her editor'),
      N('h-2021-04-19', 'One has boats.', 'her reply'),
    ], ['datum', 'surveying', 'tide', 'fathers'],
    { date: '2025-07-08', stance: 'kept, annoyed', text: 'Dervla said this in 2021 and I was cross. I am still a bit cross. Kept.' }),

  D(11, 'A light’s character is a sea-name', 'philosophical', 'antigravity', '2026-07-21', 0.5, 'new',
    'A lighthouse is known at sea by a sign that is not its name on land, intelligible only to those who hold the list: the same system as the fishermen’s taboo words.',
    'In “Unlit” Garrow learns a coast as “a string of points each going about its particular business in the dark, this one steady, that one counting”. A light says nothing but which light it is, and says it in a code (fixed, flashing, the interval) that has no relation to what the headland is called ashore. Chapter 12 describes a second vocabulary for use on the water. Woolf’s Mrs Ramsay takes one stroke of three as “her stroke”, a private name for a public signal. If this holds, then Part Three’s question of what character to give the Trosay light is a naming scene, and belongs to Marsaili as much as to the Board.',
    [
      N('ms-unlit/17', 'this one steady, that one counting', 'lights as distinct utterances'),
      N('ms-unlit/12', 'On the sea you do not call him.', 'the second vocabulary'),
      N('p-to-the-lighthouse-2', 'the long steady stroke, the last of the three, which was her stroke', 'a signal taken as a name'),
      N('p-dickinson-1', 'Where the meanings are', 'light that signifies without content'),
    ], ['signal', 'lighthouse', 'sea-names', 'names', 'light']),

  D(12, 'The conservators', 'symbolic', 'claude', '2025-08-20', 0.75, 'kept',
    'Her defence of Lot’s wife as a conservator was written seven years after she had invented a conservator who cannot bring herself to read.',
    'The essay of 2022 proposes that Lot’s wife “turned to see what was being lost, which is the whole of that profession”. Hanna Ormerod, drafted in 2015, is a paper conservator who can read any document for its condition and none for its meaning; she treats her father’s first level book as an object so as not to read it. Read together they make a fuller argument than either makes alone: conserving a thing can be a way of looking back at it without looking into it. Browne, in the chapter she knows by heart, is unsentimental about where preservation ends: “Mummy is become merchandise.”',
    [
      N('ms-doubtful/04', 'I should like to propose that she was a conservator.', 'the essay’s claim'),
      N('ms-datum/03', 'I can read almost any document for its condition.', 'the conservator who came first'),
      N('p-kjv-1', 'his wife looked back from behind him', 'the look'),
      N('t-urn-burial-5:12', 'Mummy is become merchandise', 'what preservation is for, in the end'),
    ], ['preservation', 'salt', 'archive', 'namelessness'],
    { date: '2025-08-21', stance: 'agrees', text: 'Hanna is 2015 and the essay is 2022. So I wrote the theory seven years after the character. Fine. That is the right way round.' }),

  D(13, 'The Bellman’s map', 'literary', 'codex', '2025-05-06', 0.99, 'kept',
    'Chapter 2 of The Unlit Coast borrows two phrases from the stanza of The Hunting of the Snark that her father read aloud to her.',
    'A string match. The chart in chapter 2 shows “eight inches of sea without the least vestige of land or sounding”; Carroll’s crew are given a map of the sea “Without the least vestige of land”. Leask’s joke, that it is a chart a man can understand, is the stanza’s fourth line. Her journal for Christmas 2012 records her father reading the passage in “his Board-meeting voice”, and the library note on the book says he called it the only accurate chart of the open ocean ever published. The borrowing is unmarked in the manuscript and, by her account, was unconscious.',
    [
      N('ms-unlit/02', 'eight inches of sea without the least vestige of land or sounding', 'the manuscript'),
      N('p-snark-1', 'Without the least vestige of land', 'the source'),
      N('ms-unlit/02', 'it’s a chart a man can understand', 'the manuscript'),
      N('p-snark-1', 'A map they could all understand.', 'the source'),
      N('h-2012-12-25', 'A perfect and absolute blank!', 'how she knows it: his voice'),
    ], ['blank', 'map-lie', 'fathers'],
    { date: '2025-05-06', stance: 'agrees', text: 'Theft. Keeping it.' }),

  D(14, 'He ticked anyway', 'philosophical', 'claude', '2025-10-02', 0.8, 'kept',
    'Her admired figures keep up a practice in full knowledge that it cannot guarantee what it is for, and she calls that manners.',
    'Len Ormerod ticks every page of levels though the tick proves only his subtraction. The Hydrographic Office carries a doubtful reef forward for a century and a half; Tobias thought of it as “the Office’s manners”. Thoreau’s keeper warms his oil at midnight “to keep his light shining before men”. Tobias’s condolence letter draws the moral: a man who measures to three places from a level he cannot see is “either a fool or a kind of believer”, and fools do not keep their books in order. Her library note on Simone Weil names the virtue directly. It is not hope and it is not doubt. It is attention maintained without a warrant.',
    [
      N('ms-datum/03', 'He ticked anyway, every page', 'the father'),
      N('ms-doubtful/01', 'he had always thought of those marks as the Office’s manners', 'the hydrographer'),
      N('p-cape-cod-2', 'Thus he struggled, by every method, to keep his light shining before men.', 'the keeper'),
      N('h-2016-06-11', 'I never met a fool who kept his books in order.', 'Tobias’s verdict'),
      N('w-gravity-and-grace', 'Attention as the rarest form of generosity.', 'her note on Weil'),
    ], ['keeper', 'doubt', 'fathers', 'archive']),

  D(15, 'Sweet shipwreck', 'literary', 'antigravity', '2025-09-28', 0.42, 'contested',
    'Her shipwreck is always watched from land, in the line of Lucretius and Leopardi, never suffered.',
    'Lucretius’s spectator finds it “sweet” to watch another’s danger from the shore. Leopardi, behind his hedge, finds it sweet to founder in a sea he is only imagining. The Agnes Rae is “told from the shore, where nothing can be done”, and she cut the one point of view that was aboard. Antigravity proposed that the wreck in Part Three is therefore a sweet one in Leopardi’s sense, a drowning of thought. She rejected the adjective and kept the observation about where she stands.',
    [
      N('p-lucretius-1', 'To watch another’s labouring anguish far', 'the spectator'),
      N('p-leopardi-1', 'E il naufragar m’è dolce in questo mare.', 'the imagined wreck'),
      N('ms-unlit/18', 'Told from the shore, where nothing can be done.', 'her wreck'),
      N('h-2018-07-15', 'The sweet shipwreck requires, it turns out, not to have come by coach.', 'her own scepticism, 2018'),
    ], ['wreck', 'drowning', 'threshold'],
    { date: '2025-09-29', stance: 'half kept', text: 'Nothing sweet about the Agnes Rae. Nine people. But the shore is right: I always write from the shore. Half kept.' }),

  D(16, 'The Ganzfeld', 'symbolic', 'antigravity', '2025-04-03', 0.6, 'contested',
    'The plateau, Melville’s snowfield and Garrow’s sheet are one perceptual event: a field without gradients, which the eye reports as presence.',
    'A uniform visual field is not seen as empty; it floods, then fades, then fills with imagery. Antigravity proposed that this single mechanism underlies the snow-blind entry, Melville’s “fixed trance of whiteness” and the blank chart. She ran the experiment in September 2025 and confirmed the percept. She did not accept the last step. In a Ganzfeld there is nothing behind the white; on the plateau and on a chart there is ground or rock at an unknown distance, and that is what frightens. Claude’s notes agree with her. The fog chapter, which is written entirely by ear, may be the place where the idea is actually at work.',
    [
      N('h-2019-03-17', 'As if everything was being shown at once and the eye had no way to refuse any of it.', 'the percept'),
      N('t-moby-dick-42:19', 'no shadow of tree or twig to break the fixed trance of whiteness', 'a field without edges'),
      N('ms-unlit/14', 'The chapter is all sound', 'where sight gives out'),
      N('h-2025-09-13', 'There is always a rock.', 'her correction'),
    ], ['whiteness', 'fog', 'snow', 'light', 'blank'],
    { date: '2025-09-13', stance: 'corrects', text: 'Right about the eye, wrong about the chart. On the plateau I was frightened because there was a ground somewhere and I could not see where.' }),

  D(17, 'Trosay is Thule', 'literary', 'antigravity', '2025-05-28', 0.04, 'dismissed',
    'The doubtful northern island of the novel is a version of Pytheas’s Thule.',
    'Proposed on the strength of three shared features: an island in the far north-west, known from a single report, whose position later authorities could not confirm. Antigravity added the polar passages in the library (Walton’s unvisited country; Pym’s white veil) as a family resemblance. Nothing in the manuscript, the notes or fifteen years of journals mentions Thule, Pytheas or any classical geographer in connection with the book, and the three features are true of a great many rocks.',
    [
      N('ms-unlit/01', 'his position is from a single bearing and cannot be depended on', 'an island known by one report'),
      N('p-frankenstein-1', 'a part of the world never before visited', 'the polar unknown'),
      N('p-pym-1', 'from beyond the veil', 'the white limit'),
    ], ['islands', 'unmapped', 'doubt'],
    { date: '2025-05-29', stance: 'dismissed', text: 'No. Trosay is a made-up rock off Lewis. Pytheas can stay out of it.', reason: 'Matched on generic features; no support anywhere in the archive.' }),

  D(18, 'Whiteness as her mother’s forgetting', 'biographical', 'claude', '2025-10-20', 0.12, 'dismissed',
    'The white of the charts in both manuscripts is a displaced image of her mother’s dementia.',
    'Claude joined three observations: that “white” in the manuscripts becomes more frequent after late 2019; that in the journals of those months the white things are her mother’s; and that the list of January 2019 includes her mother’s hair among white things not to be trusted. The inference was that the blank sheet stands for a mind going blank. She rejected it within a day. The timing has a simpler cause (she began a novel about a chart in October 2019), the word does not occur at all in the Datum chapter about her mother, and she regards the claim as criticism rather than help. Claude has kept the three observations and withdrawn the join.',
    [
      N('h-2019-01-05', 'My mother’s hair (since October).', 'item five'),
      N('t-moby-dick-42:10', 'the marble pallor lingering there', 'a passage she marked the week after her father’s death'),
      N('ms-unlit/07', 'the same white', 'the manuscript'),
    ], ['whiteness', 'mothers', 'forgetting'],
    { date: '2025-11-02', stance: 'dismissed', text: 'This is the kind of sentence that gets written about novels, not the kind that helps to write them.', reason: 'Timing explained by the start of the novel; no textual support in Datum; rejected by the author.' }),

  D(19, 'Hanna is a palindrome', 'structural', 'codex', '2025-07-09', 0.05, 'dismissed',
    'The names in Datum encode the form of a level round, which goes out and returns.',
    'Codex observed that HANNA reads the same in both directions, that a round of levels closes on its starting point, and that the levelling instrument turns each fore sight into the next back sight. It offered, with low confidence, that the name had been chosen for this. The abandoned third-person draft spells her “Hannah”, which is equally a palindrome and so tells nothing either way.',
    [
      N('ms-datum/03', 'what was forward becomes back', 'the reversal in the method'),
      N('ms-datum/16', 'returns to its start', 'the round'),
      N('h-2018-03-11', 'Hannah Ormerod came home on a Tuesday', 'the earlier spelling'),
    ], ['names', 'datum', 'surveying'],
    { date: '2025-07-09', stance: 'dismissed', text: 'Hanna is a palindrome because I liked the look of it. Len is short for Leonard. Stop.', reason: 'Numerology. The author’s own account is sufficient.' }),

  D(20, 'The belly of the mind', 'philosophical', 'claude', '2025-11-10', 0.7, 'kept',
    'Her quarrel with Augustine over whether memory can taste is conducted in the kitchens of both her life and her novel.',
    'Augustine says remembered joy and sorrow lie in memory like food in the stomach, “where they may be stowed, but cannot taste”. She objected in 2015, from her mother’s back kitchen, that her mouth waters at the thought of it, and sided with Proust, for whom taste and smell carry “the vast structure of recollection”. Datum’s ninth chapter is the objection made into a room: a crock of brine older than the narrator. Carruthers, whom she was reading that year, shows that the stomach was the standard medieval figure for reading itself. So the disagreement is also about what a library is: a store, or a digestion.',
    [
      N('t-confessions-10:10', 'The memory then is, as it were, the belly of the mind', 'Augustine’s figure'),
      N('h-2015-11-08', 'I can call it up now, four hundred miles off, and my mouth waters.', 'her objection'),
      N('p-swanns-way-1', 'the smell and taste of things remain poised a long time, like souls', 'her witness'),
      N('ms-datum/09', 'Some of the water in it must have been older than me.', 'the objection as a room'),
      N('w-book-of-memory', 'Reading as digestion; the stomach again.', 'her note on Carruthers'),
    ], ['memory-art', 'mothers', 'preservation', 'salt']),

  D(21, 'Mariña into Wanda', 'biographical', 'claude', '2026-03-23', 0.9, 'kept',
    'Sentences spoken by her mother appear in the mouth of the fictional mother, moved two thousand kilometres and into another language, without the author’s knowledge.',
    'On 22 March 2026 her mother, shown a photograph of the old house, said that she had stayed in while it was lifted and that “it was like being a cake”. The sentence is in the first chapter of Datum, given to Wanda Ormerod, and Ines had believed she invented it. There are quieter cases. Wanda’s remark that salt is everywhere has the cadence of the 2014 conversation at the sink. Len’s sevens have “continental crossbars that he got from my mother”. Ines made the fictional mother Polish and the fictional salt a mine; the speech came through anyway. This is recorded as her finding, not as a reading of the novel.',
    [
      N('h-2026-03-22', 'I stayed in. It was like being a cake.', 'her mother, 2026'),
      N('ms-datum/01', 'said afterwards it was like being a cake', 'Wanda, drafted 2015'),
      N('h-2014-12-28', 'the salt is what it *is* now', 'her mother at the sink'),
      N('ms-datum/09', 'You may as well be surprised we both had feet.', 'Wanda on salt'),
      N('ms-datum/03', 'continental crossbars that he got from my mother', 'a detail that crossed over'),
    ], ['mothers', 'memory-art', 'forgetting', 'names'],
    { date: '2026-03-23', stance: 'agrees', text: 'I moved her two thousand kilometres and changed her language and she still got in. All right.' }),

  D(22, 'What the ground gives up', 'symbolic', 'claude', '2025-05-18', 0.64, 'kept',
    'Browne’s urns, found “in a yard underground”, and the sinking town are two accounts of what is preserved by being beneath notice.',
    'Browne’s chapter opens on bones that have outlasted every building above them, and argues that “to be unknown was the means of their continuation”. In Overwich the ground opens the other way: what goes under (a yard, a gatepost) is kept, visibly, by the water that took it. Pascal’s abyss, which she read the autumn after her father died, she glossed as a planning matter. There is a fourth instance she might not count. Her first entry in the archive records that her thesis notes on Browne went out “in two blue recycling bags”. They are the one thing in this archive that was thrown away, and the archive begins by saying so.',
    [
      N('t-urn-burial-5:1', 'in a yard underground, and thin walls of clay, outworn all the strong and specious buildings above it', 'preserved by obscurity'),
      N('ms-datum/11', 'A flash is a lake that used not to be there.', 'the ground opening'),
      N('p-pensees-2', 'our whole groundwork cracks, and the earth opens to abysses', 'her reading, autumn 2016'),
      N('h-2011-01-09', 'in two blue recycling bags', 'what was not kept'),
    ], ['subsidence', 'ruin', 'preservation', 'archive']),

  D(23, 'The neat line', 'philosophical', 'antigravity', '2025-11-21', 0.72, 'kept',
    'She and Emerson disagree about what a drawn boundary does, and Browne and Leopardi are on her side.',
    'Emerson: “There is no outside, no inclosing wall, no circumference to us.” Her surveyor rules a border and finds that the white, once “inside something”, has become his responsibility. Browne begins a paragraph of chapter V with the geometry of the coffin: “Circles and right lines limit and close all bodies.” Leopardi needs the hedge that shuts out the horizon before he can imagine what lies beyond it. Three of the four hold that a limit is what makes a content. On the day after she drafted the scene she drew the rectangle herself, on A3, to see how he would hold the rule.',
    [
      N('t-circles:7', 'There is no outside, no inclosing wall, no circumference to us.', 'Emerson'),
      N('ms-unlit/07', 'Now the white was inside something.', 'Garrow'),
      N('t-urn-burial-5:8', 'Circles and right lines limit and close all bodies', 'Browne'),
      N('p-leopardi-1', 'Dell’ultimo orizzonte il guardo esclude.', 'Leopardi’s hedge'),
      N('h-2021-02-15', 'sat looking at an empty rectangle feeling accused', 'the author tries it'),
    ], ['circle', 'blank', 'map-lie']),

  D(24, 'Midway', 'biographical', 'claude', '2025-09-23', 0.4, 'contested',
    'Dante’s dark wood, bought at thirty-five in the month of her father’s death, returns as the white-out of 2019.',
    'She bought the Inferno on 20 March 2016 for its first line and noted that she was Dante’s age. Three years later, snow-blind, she annotated the third line (“had been lost”) and the phrase “where the sun is silent” with reference to the plateau. Claude suggested that the plateau is her selva oscura, a northern, white version of losing the way at the midpoint. She thinks the symmetry is too tidy to trust, and has not finished the poem.',
    [
      N('t-inferno-1:1', 'Midway upon the journey of our life', 'the line she bought it for'),
      N('h-2016-03-20', 'I know this is a thing people do.', 'her own suspicion of the gesture'),
      N('h-2019-03-17', 'there was no horizon', 'the white wood'),
      N('t-inferno-1:20', 'where the sun is silent', 'annotated from the bunkhouse'),
    ], ['dark-wood', 'fog', 'fathers', 'snow'],
    { date: '2025-09-24', stance: 'contested', text: 'Too neat. I was thirty-five, though.' }),

  D(25, 'The imperfect record', 'philosophical', 'antigravity', '2025-12-03', 0.77, 'kept',
    'Darwin’s account of the geological record as a damaged book is the theory of every document she cares about.',
    'Darwin has one volume of the earth’s history, a few chapters of it, “and of each page, only here and there a few lines”, and reasons from what is missing without supplying it. Her cancelled chart shows soundings only along the tracks of ships, “faint dotted roads with nothing on either side”. Her father’s fictional counterpart leaves a book with its autumn pages “ruled and empty”. Her mother’s register has one gap. And in 2012, cataloguing, she recorded a stranger’s pencilled query and observed that it was all the record there would ever be. In each case the gaps are treated as part of the evidence.',
    [
      N('p-origin-1', 'of each page, only here and there a few lines', 'the damaged book'),
      N('ms-doubtful/01', 'faint dotted roads with nothing on either side', 'a chart as a record of where ships happened to go'),
      N('ms-datum/13', 'the remaining pages are ruled and empty', 'the book for 1987'),
      N('h-2026-08-14', 'nothing between 2 November and 23 November 1980', 'the register'),
      N('h-2012-02-11', 'That is all the record there will ever be', 'the catalogue entry'),
    ], ['archive', 'blank', 'doubt', 'ruin']),

  D(26, 'The lens and the written word', 'philosophical', 'antigravity', '2025-11-30', 0.1, 'dismissed',
    'A Fresnel lens does to light what Socrates says writing does to speech: gathers it into one unvarying answer that cannot be questioned.',
    'Antigravity set the Phaedrus on the written word beside the lighthouse lens awaited in chapter 20, with a diagram of the refracting panels. The comparison is formally neat (a single source, concentrated, repeated identically to all comers) and Antigravity suggested the Board’s choice of what the light “will say” as a scene about inscription. She found nothing in it she could use.',
    [
      N('t-phaedrus-274:15', 'the speaker always gives one unvarying answer', 'writing'),
      N('ms-unlit/20', 'what it will say, and how often', 'the light’s character'),
      N('p-cape-cod-1', 'his lamps burned dimly, the oil being chilled', 'a light that does vary'),
    ], ['light', 'lighthouse', 'theuth', 'signal'],
    { date: '2025-12-01', stance: 'dismissed', text: 'Pretty; means nothing. A lighthouse answers the only question anyone asks it.', reason: 'An analogy of shape with no consequence for either text.' }),

  D(27, 'A map in the brain', 'literary', 'claude', '2026-01-20', 0.8, 'kept',
    'Garrow’s father, who preferred a full wrong map to an empty right one, has a long ancestry on her shelves.',
    'The schoolmaster in chapter 7 says that “a map with nothing on it taught nothing” and goes on using the old one. Swift had mocked his kind in 1733. Burton, happy never to leave his study, is the kindly version. Thoreau’s journal asks whether Asia was not mapped in his brain before any geography, and on 19 January this year she answered him in the margin: “No, Henry. That is how you get elephants.” Conrad gives the consequence: the blank, once filled, “had become a place of darkness”. The father’s anger in the chapter (“as if something had been taken from him”) is the oldest position in this argument, and she has made it sympathetic.',
    [
      N('ms-unlit/07', 'He said that a map with nothing on it taught nothing.', 'the father'),
      N('p-swift-1', 'Place elephants for want of towns.', 'the mockery'),
      N('p-anatomy-1', 'never to go forth of the limits of his study', 'the armchair'),
      N('p-thoreau-journal-1', 'Was not Asia mapped in my brain before it was in any geography?', 'the claim she refuses'),
      N('p-heart-of-darkness-2', 'It had become a place of darkness.', 'what filling in does'),
    ], ['map-lie', 'blank', 'unmapped', 'fathers']),

  D(28, 'No bottom', 'symbolic', 'antigravity', '2026-12-13', 0.84, 'new',
    'The question asked by Augustine of memory, by Arnold of the sea and by the mother in Datum of the house is one question, and Tobias’s chart symbol is the only honest answer to it in the archive.',
    'Augustine: “who ever sounded the bottom thereof?” Arnold’s sea is “unplumb’d”. Melville’s mariner will not believe the lead when it tells him he is safe. In Datum, Hanna’s mother, standing in the loft hatch, asks “how high”, and thirty-one books of levels cannot tell her. Against all of these stands the mark Tobias described in 2019: the depth reached, with a bar over it, for *no bottom*. “It does not say the sea is bottomless. It says how much line we had.” The mark makes no claim to an answer and it does not shrug. Hanna’s “Quite high” is the same mark, spoken.',
    [
      N('t-confessions-10:4', 'who ever sounded the bottom thereof?', 'memory'),
      N('p-arnold-2', 'The unplumb’d, salt, estranging sea.', 'the sea'),
      N('t-moby-dick-42:18', 'in vain the lead assures him he is still off soundings', 'the instrument disbelieved'),
      N('ms-datum/03', 'I am asking how high.', 'the house'),
      N('h-2019-04-07', 'It says how much line we had.', 'the honest mark'),
    ], ['sounding', 'doubt', 'datum', 'memory-art', 'mothers']),

  D(29, 'A milky sea off Trosay', 'symbolic', 'antigravity', '2025-03-24', 0.1, 'dismissed',
    'Melville’s “midnight sea of milky whiteness” is a real phenomenon and could supply a scene in the novel.',
    'Milky seas, in which the whole surface glows an even white, are real, bacterial, and were confirmed from orbit in 2005. Antigravity proposed one for the western reef, beside the sea “working white” over the rock in chapter 7 and Darwin’s salt lake like a field of snow. Its own research then showed that reliable reports are almost all tropical.',
    [
      N('t-moby-dick-42:18', 'a midnight sea of milky whiteness', 'the passage'),
      N('ms-unlit/07', 'the sea working white over something', 'the reef'),
      N('p-beagle-1', 'a field of snow-white salt', 'another white expanse'),
    ], ['whiteness', 'wreck', 'light'],
    { date: '2025-03-25', stance: 'dismissed', text: 'Not off Lewis.', reason: 'Wrong latitude by forty degrees; the agent’s own dossier says so.' }),

  D(30, 'Instruments of deletion', 'symbolic', 'claude', '2026-12-14', 0.72, 'new',
    'The brush Tobias has sent her, Garrow’s pencil and Len’s ruled line are three tools for the same act: removing a mark, or declining to make one, with full knowledge of what the absence will say.',
    'Tobias’s sable brush “has painted out eleven rocks and a wreck”; when he used it on the Mozambique Channel the sea looked “only a little less inhabited”. Len Ormerod rules a line through a submerged gatepost and keeps the row. Garrow holds a pencil over the lochan and puts it back in the tray. Each instrument is small and the gesture takes seconds, and each man treats it as the gravest thing he does. This morning’s list says of the brush: “Use it.” I do not know what she means to use it for. I note that chapter 22 is called “The Fair Copy”, and that a fair copy is made as much by what is left off as by what is drawn.',
    [
      N('h-2026-11-08', 'It has painted out eleven rocks and a wreck', 'the brush'),
      N('ms-doubtful/01', 'It looked the same as before, only a little less inhabited.', 'what deletion leaves'),
      N('ms-datum/11', 'there is a line through the entry and beside it one word', 'the ruled line'),
      N('ms-unlit/07', 'he put it back in the tray with the others', 'the pencil'),
      N('h-2026-12-14', 'Use it.', 'this morning'),
    ], ['doubt', 'blank', 'keeper', 'fathers', 'map-lie']),
];
