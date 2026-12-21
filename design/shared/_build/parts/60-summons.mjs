// Alexandria corpus — part 60: summons. Scripted @mention exchanges, from every surface.
// The human prompt is human memory; the response is that agent's; `residue` is what stays on the page.
import { P } from './00-meta.mjs';

const S = (n, date, surface, agent, anchor, prompt, response, residue, followups = []) => ({ id: `s-${String(n).padStart(2, '0')}`, date, surface, agent, anchor, prompt, response, followups, residue });

export const summons = [
  S(1, '2025-03-19', 'reader', 'claude',
    { ref: 't-moby-dick-42:fn1', quote: 'With reference to the Polar bear, it may possibly be urged by him who would fain go still deeper into this matter' },
    '@claude why does Ishmael need the footnote about the polar bear?',
    P`
Because this is the point at which the chapter is most exposed, and he knows it. He has just claimed that whiteness is what makes the bear and the shark "the transcendent horrors they are". Anyone reading attentively will answer: no, it is the contrast. A killer dressed in "the fleece of celestial innocence and love" frightens because two ideas collide, and white is only one of them.

He could have left that objection to occur to the reader. Instead he states it himself, more fairly than most readers would, and puts it below the line, where it has less authority than the text. Then look at how he answers. He doesn't. "But even assuming all this to be true; yet, were it not for the whiteness, you would not have that intensified terror." That grants the whole objection and reasserts the thesis by fiat.

So I would say the footnote is doing two things at once. It shows the argument has been heard, which buys the chapter its right to go on. And it removes the argument from the main current so that the prose above can keep its momentum toward "a dumb blankness, full of meaning". It is a concession made where it costs least.

I am fairly confident of that much. I am less sure of this: that the second paragraph of the note, on *Requin* and the requiem, is there because he has noticed that the first paragraph lost. He changes the subject to a name. You marked that etymology as false in 2012. I think he may have known it was doubtful too, and wanted it anyway.
`,
    { gloss: 'The note states the best objection to the chapter, concedes it, and overrules it without a reason: a concession made where it costs least. — Claude', crossrefs: [{ from: 't-moby-dick-42:fn1', to: 'a-005', label: 'her objection, 2017' }, { from: 't-moby-dick-42:fn1', to: 't-moby-dick-42:26', label: 'what the note protects' }], memory: ['cl-i-01'] },
    [{ who: 'ines', text: 'So the footnote is where he puts the argument he can’t win.' }, { who: 'claude', text: 'Where he puts the argument he declines to have. I am not sure he could not win it. He does not try.' }]),

  S(2, '2026-07-19', 'studio', 'codex',
    { ref: 'ms-unlit/17', quote: 'In the returns that went up to the Board they were described, correctly, as *unlit*.' },
    '@codex where else have I used the word “unlit”?',
    P`
41 instances in The Unlit Coast at HEAD, not counting the title. None in Datum. One in the essays ("Keepers", paragraph 9: "an unlit window").

Distribution by part: One, 4; Two, 9; Three, 28. Before this chapter the word is used of ordinary things: an unlit pipe (ch. 4), the unlit lamp on the chart table (ch. 7, removed in 7c3b5de along with the lamp), an unlit room in MacCuish's house (ch. 5). From chapter 17 onward 24 of the 28 instances refer to coast or sea.

Two things you may want. First, the sentence you have anchored is the 14th instance in order of reading but the first in which the word is marked as a term: it is italicised and attributed to the clerks. If the intention is that the reader meets it here as if for the first time, the thirteen earlier uses work against that. The four in Part One are easily replaced ("cold" for the pipe; "dark" twice; one can be cut). The nine in Part Two are harder; three are in Marsaili's speech.

Second, the word occurs in a chapter title (17) and in the book's title, and nowhere in any epigraph or part title. "Unlighted", the commoner form in 1857, does not occur at all. The List of Lights for that decade uses neither word. I have not found your source for the clerks' usage and have flagged it in the anachronism audit as unverified, not as wrong.

List attached: 41 rows, with sentence, chapter, line and first commit.
`,
    { gloss: '“Unlit”: 41 instances; 13 precede this sentence. First use as a marked term is here. Earlier uses in Part One are replaceable. — Codex', crossrefs: [{ from: 'ms-unlit/17', to: 'ms-unlit/07', label: 'the lamp she cut' }], memory: ['cx-r-01', 'cx-r-02'] },
    [{ who: 'ines', text: 'Take the four out of Part One. Leave Marsaili’s. She would say it.' }, { who: 'codex', text: 'I do not edit your text. The four are marked in the margin of chapters 4, 5 and 7 for you to change.' }]),

  S(3, '2026-10-19', 'note', 'antigravity',
    { ref: 'h-2014-12-28', quote: 'the salt is what it *is* now' },
    '@antigravity what did salt mean to medieval cartographers?',
    P`
Three things, and the least obvious first.

Salt is why there were sea charts in the north at all. Every summer from the fourteenth century a fleet of Hanseatic and Dutch ships sailed down to the Bay of Bourgneuf, south of the Loire, to load sea salt for the herring fisheries of the Baltic. It was the bulk trade of medieval Europe, and it needed directions: where the banks lie off Brittany, how the tide sets at Ushant. The oldest surviving northern rutter, the Seebuch, is largely a description of that road. So for a pilot salt did not *mean* anything. It was the cargo that made the coast worth writing down.

On the great world maps it does mean something, and exactly once. Look at the Hereford map where the Dead Sea is: Sodom and Gomorrah are drawn sunk beneath the water, and on the shore stands a small pale figure, turned round. Lot's wife is one of the very few individual women on the map. Your essay says she has no name; the mapmaker gave her a position instead.

Third, and this I offer with less confidence: the charts themselves were drawn on skin, and skins were salted to keep them. If so, salt lay under every charted sea, as it does under Overwich. I like that enough to distrust it and I am checking.

A thing to do: Hereford is three hours from Chester. The map is on permanent display, and she is in the lower right, about the size of your thumbnail.
`,
    { gloss: 'Salt as cargo, not emblem: the Bay salt fleets are why the north has rutters. On the Hereford map Lot’s wife has a position. (Vellum claim withdrawn, 21 Oct.) — Antigravity', crossrefs: [{ from: 'h-2014-12-28', to: 'p-kjv-1', label: 'the pillar' }, { from: 'h-2014-12-28', to: 'ms-doubtful/04', label: 'Lot’s Wife' }], hypothesis: { id: 'ag-h-04', from: 0.5, to: 0.1, status: 'abandoned' }, memory: ['ag-r-04'] },
    [{ who: 'antigravity', at: '2026-10-21', text: 'Correction to my third point. Parchment is not salted; it is soaked in lime, scraped, and dried under tension. Raw hides were salted for transport, and the salt was washed out before any of that. There is no salt under the portolans. Please do not use it. I have marked the hypothesis abandoned and left it visible.' }, { who: 'ines', at: '2026-10-21', text: 'Pity. Thank you for saying so before I did.' }]),

  S(4, '2025-04-08', 'reader', 'claude',
    { ref: 't-phaedrus-274:9', quote: 'they will trust to the external written characters and not remember of themselves' },
    '@claude is Thamus right about my notebooks?',
    P`
About some of them, I think, and you have said as much yourself.

Thamus makes two claims that are easy to run together. The first is causal: writing will "create forgetfulness", because people who can look a thing up will stop exercising memory. The second is a distinction: what writing gives is "an aid not to memory, but to reminiscence". The note reminds you that there was a thought; it does not think it again.

Your first entry, 9 January 2011, takes the second claim for granted and sets about using it. "Copy the sentence before saying anything about it." That is a rule for making reminders that are good enough to rethink from. By Thamus's lights it is the right way to use a bad tool.

The causal claim is harder, and here the evidence is mixed. You recite a page of Browne from the years before you kept notes and, on your own account, almost nothing from the years since. That supports him. But your annotations are dated, and the same passage often has notes years apart that disagree (the Keats, 2013 and 2021; the oblivion sentence in Browne, 2011 and 2020). A memory would have overwritten the earlier view. The notebook kept both. It records something memory cannot, which is that you changed.

So: right that the notes are not memory. Wrong, I would say, that they are therefore only "the semblance of truth". They are a record of reading, which is a different thing from a memory of the book.

I should add that I am badly placed to be impartial about external written characters.
`,
    { gloss: 'Thamus is right that a note is a reminder and not a memory; wrong that it is only that. The dated margin keeps what memory overwrites: that she changed her mind. — Claude', crossrefs: [{ from: 't-phaedrus-274:9', to: 'h-2011-01-09', label: 'her rule' }, { from: 't-phaedrus-274:9', to: 'h-2015-11-08', label: 'her mother on recipes' }], memory: ['cl-i-03', 'cl-r-02'] }),

  S(5, '2026-04-17', 'studio', 'codex',
    { ref: 'ms-datum/03', quote: 'the back sights minus the fore sights must equal the rises minus the falls must equal the last level minus the first' },
    '@codex is this right? and is it how he would have said it',
    P`
It is right. That is the standard page check for the rise-and-fall method, and you have the three terms in the conventional order.

Whether it is how he would have said it: I have two samples of his speech and neither says this. In the recording of 22 August 2015 his sentences are short and negative. "No. No, you never measure a height. You measure a difference." "All you've ever got is where you started and what you've added up since." Mean sentence length in his turns is 7.4 words. The sentence you have given Hanna to report is 23 words between its commas and has two "must equal"s. It reads as a textbook, and the 1958 *Instructions to Levellers* in your notes has it in nearly these words (section 14).

That may be what you want: Hanna says "he showed me once", and a man showing a child a check might well quote the manual. But the paragraphs on either side are doing something else. In the current draft the chapter explains levelling four times: in the paragraph beginning "What I had not understood"; again at the bench mark; again at Kelsall; and here. The first and the last cover the same ground. Together the four passages are 612 words of a 1,749-word chapter.

You asked two questions and I have answered them. The count is offered separately.
`,
    { gloss: 'Arithmetic correct (rise-and-fall page check). His recorded sentences average 7.4 words; this one is the manual’s. Levelling is explained four times in the chapter: 612 of 1,749 words. — Codex', crossrefs: [{ from: 'ms-datum/03', to: 'h-2015-08-22', label: 'the recording' }, { from: 'ms-datum/03', to: 'h-2016-03-06', label: 'Instructions to Levellers' }], memory: ['cx-i-04', 'cx-u-02'] },
    [{ who: 'ines', at: '2026-04-18', text: 'Cut four hundred. Kept this sentence, because it is the manual and she would remember the manual. Thank you for not telling me what to cut.' }]),

  S(6, '2025-06-15', 'reader', 'antigravity',
    { ref: 't-confessions-10:4', quote: 'who ever sounded the bottom thereof?' },
    '@antigravity well, has anyone? The sea, I mean. Not memory.',
    P`
Once or twice, and later than you would think.

For most of history "sounding" meant a weight on a rope, and the deep sea simply took all the rope there was. Tobias's mark, *no bottom at 110 fathoms*, is the honest record of that. The first soundings anyone trusted in truly deep water come in the 1870s, from the Challenger, which steamed round the world stopping every couple of hundred miles to let down a hemp line with a weight on it. One cast near the Marianas ran out for more than four thousand fathoms. It took hours to go down and hours to wind back, and what came up in the cup at the end was a thimbleful of ooze, which turned out, under the microscope, to be made of shells: Haeckel's radiolarians. Your book of plates is a picture of what the bottom of Augustine's question looks like.

After that, piano wire instead of rope; then, from the 1920s, sound. An echo sounder does in seconds what the Challenger did in an afternoon, and a ship can draw a continuous line of depth under her track. That is why the sea on your cancelled chart is crossed by "faint dotted roads with nothing on either side". The roads are where ships went.

Two people reached the deepest place in person in 1960 and stayed twenty minutes.

And the survey is not finished. Barely more than a quarter of the sea floor has been measured directly to a modern standard. The rest of the world map's blue is interpolation, drawn smooth because a smooth line reads better. So, literally: no. Nobody has sounded the bottom thereof. Most of it is still P.A.
`,
    { gloss: 'Literally: hardly. Hemp line (Challenger, 1870s), then wire, then echo. Barely a quarter of the sea floor is directly measured; the rest is interpolation. Augustine’s question stands. — Antigravity', crossrefs: [{ from: 't-confessions-10:4', to: 'h-2019-04-07', label: 'no bottom at 110 fathoms' }, { from: 't-confessions-10:4', to: 'w-haeckel', label: 'what the lead brought up' }, { from: 't-confessions-10:4', to: 'ms-unlit/10', label: 'What the Lead Brings Up' }], memory: ['ag-u-01'] }),

  S(7, '2026-05-30', 'studio', 'claude',
    { ref: 'ms-unlit/07', quote: 'It made things worse. He saw that as soon as the ink took.' },
    '@claude is this paragraph earning its place or am I explaining',
    P`
I think the paragraph earns its place and one sentence in it is explaining.

What the paragraph does that nothing before it does: it turns the blank from an absence into an exhibit. Up to here the white has been "simply the paper"; Garrow's difficulty is that it will be misread. When he rules the border the difficulty changes kind. The white is now framed, "ruled off and presented", and he is the one who presented it. That is a new fact in the scene, it happens through an action with a tool, and it is the reason the chapter can end with the pencil. Without it the pencil over the lochan would be only temptation. With it, he already knows what a single mark does to everything round it.

The first two sentences are right. "It made things worse" is flat in the way your short sentences are when they follow a long one, and "as soon as the ink took" is a physical instant, which is where his thinking always happens.

The sentence I would look at is "It had a frame around it and it was plainly part of the picture". "Plainly" is your word, not his; it tells me the inference is obvious, which, if it were, he would not need to draw. And "part of the picture" is the meaning of the paragraph stated in the middle of it. The clause after the colon ("a tract as big as the island again, ruled off and presented, with nothing in it") makes the same point as a thing seen.

That is one reader's ear. You have left this paragraph untouched through five revisions that changed nearly everything round it, which is evidence on the other side.
`,
    { gloss: 'The paragraph turns the blank from an absence into an exhibit; it earns its place. One word may be the author’s rather than Garrow’s: “plainly”. — Claude', crossrefs: [{ from: 'ms-unlit/07', to: 't-circles:7', label: 'her quarrel with Emerson' }, { from: 'ms-unlit/07', to: 'h-2021-02-15', label: 'the day she ruled the border' }], memory: ['cl-i-06', 'cl-i-12'] },
    [{ who: 'ines', text: '“Plainly” stays. He is a man who says plainly. But I see it.' }]),

  S(8, '2025-06-23', 'memory', 'codex',
    { ref: 'h-2015-08-22', quote: 'No. No, you never measure a height. You measure a difference.' },
    '@codex how much of chapter 3 is this recording?',
    P`
By shared wording, little. By shared content, most of the central section.

Exact overlap between the transcript (164 words of speech) and Datum ch. 3 (aa41f90): no sequence longer than three words. The longest common strings are "measure a height" (not in the chapter; the chapter has "measured how high anything was"), "where you started" (chapter: "the one he had started from") and "a difference" (chapter: "write down the difference"). You did not quote him.

By proposition, the transcript makes five claims. (1) The bar, not the arrow, is the level. (2) You never measure a height. (3) You measure differences and carry them. (4) All you have is the start and the sum. (5) The start is "not anywhere round here." The chapter makes (2), (3), (4) and (5), in that order, across the paragraphs from "What I had not understood" to "walking in from solid ground". It omits (1), the only purely technical point, and it turns (5) from a joke into the discovery of the chapter: Kelsall.

So the recording is the chapter's skeleton, with his words replaced. The one place his own words do survive in the novel is not from this recording. It is the remark "Not to be relied on", which per your journal of 2016-09-30 is from the 1968 field book.

A dating note. The recording is 22 August 2015. The first draft of chapter 3 is dated 3 September 2015. The transcript was made in 2016, after his death; so the chapter was written from the hearing, or from memory of it, and not from the text.
`,
    { gloss: 'No phrase of the recording longer than three words survives in ch. 3; four of its five claims do, in his order. Drafted twelve days after the walk, before any transcript existed. — Codex', crossrefs: [{ from: 'h-2015-08-22', to: 'ms-datum/03', label: 'four of five claims' }, { from: 'h-2015-08-22', to: 'h-2016-09-30', label: 'the one remark that is his' }], memory: ['cx-u-06'] }),

  S(9, '2025-05-20', 'reader', 'antigravity',
    { ref: 't-urn-burial-5:6', quote: 'What song the Syrens sang, or what name Achilles assumed when he hid himself among women' },
    '@antigravity has anybody actually answered him? What did they sing?',
    P`
Browne did not make these questions up, which changes how the sentence reads. They are a Roman emperor's party game. Suetonius says that Tiberius liked to torment the grammarians at his table with exactly such puzzles: who was Hecuba's mother, what was Achilles called among the girls, what did the Sirens sing. Browne's first readers would have known that. So when he says the questions "are not beyond all conjecture" he is being dry: they are the proverbial examples of things only a pedant would ask, and he puts them *above* the question of whose bones are in the urn. The trivia is more answerable than the dead.

As to answers. Homer in fact gives the song, or its opening: in the twelfth book of the Odyssey the Sirens tell Odysseus that they know everything that happened at Troy and everything that comes to pass on the earth. What they offer is not pleasure but knowledge. That is a strange thing to stop your ears against, and it belongs in your file beside Thamus.

Achilles's name on Scyros: the ancient commentators supply at least three, of which Pyrrha, "the red-haired", is the usual one. So that question admitted a wide solution too, and got several.

And then there is the answer on your own shelf. Kafka, in a page and a half, says that the Sirens had a weapon more terrible than their song, which was their silence, and that when Ulysses passed they did not sing at all. That turns Browne's first unknown into an E.D. The thing everyone has been conjecturing about may not have happened.
`,
    { gloss: 'The questions are Tiberius’s table-game (Suetonius): proverbial trivia, ranked above the bones on purpose. Homer gives the song (knowledge). Kafka: they were silent. — Antigravity', crossrefs: [{ from: 't-urn-burial-5:6', to: 'w-kafka', label: 'the silence of the Sirens' }, { from: 't-urn-burial-5:6', to: 'ms-doubtful/01', label: 'the essay’s three grades' }, { from: 't-urn-burial-5:6', to: 'w-odyssey', label: 'Odyssey XII' }], memory: ['ag-u-07'] },
    [{ who: 'ines', text: 'Tiberius. I wrote a third of a thesis on this chapter and did not know that. Notes/sirens-file.md, now.' }]),

  S(10, '2025-10-14', 'discovery', 'codex',
    { ref: 'd-05', quote: 'Every seventh chapter is blank' },
    '@codex @claude is this real, or have you found a face in a cloud?',
    P`
What is real is the following. Chapters 7, 14 and 21 are each the shortest chapter in their group of seven (1,678, 2,400 and 212 words; the other twenty chapters with text average 3,777). In each, the thing at the centre is not seen or not written: the unmarked western half of the sheet; two days of fog in which, by my count, there are 61 verbs of hearing and 2 of seeing; a form that nobody fills in.

What I cannot establish is intention, and you tell me there was none. Three instances at a fixed interval is weak evidence of a rule. If chapter lengths and subjects were independent, the chance that the shortest chapter of each seven fell in the seventh place all three times is one in 343. But they are not independent: you write the last chapter of a movement shorter as a habit (the same is true of Datum's parts, though not at intervals of seven), and "blank" is a category I applied after seeing the pattern.

I have therefore set the confidence at 0.55 and the status to open. I would revise upward if chapter 28 existed and were blank, and I note that the book ends at 24.
`,
    { gloss: 'Chapters 7, 14 and 21 are each the shortest of their seven and each has nothing seen or written at its centre. Intention not established; she says none. Confidence 0.55. — Codex', crossrefs: [{ from: 'd-05', to: 'ms-unlit/07', label: '7' }, { from: 'd-05', to: 'ms-unlit/14', label: '14' }, { from: 'd-05', to: 'ms-unlit/21', label: '21' }], hypothesis: { id: 'cx-h-01', from: 0.7, to: 0.55, status: 'open' }, memory: ['cx-u-08'] },
    [{ who: 'claude', text: 'I would put it differently from Codex and with less arithmetic. I doubt there is a rule of seven. I think there is a rhythm: after about six chapters of measuring you need one in which nothing can be measured, and you have needed it three times. That would make the interval approximate and the blank deliberate, which is the reverse of what Codex has found. I hold that at about even odds.' }, { who: 'ines', text: 'I did not do this on purpose and now I can’t stop seeing it.' }]),

  S(11, '2026-11-29', 'studio', 'antigravity',
    { ref: 'ms-datum/15', quote: 'the one that shouts' },
    '@antigravity is there a name for this? Calling a thing by what it does when the word has gone.',
    P`
The clinical name is circumlocution, and the condition it belongs to is anomia: the noun is lost and the speaker goes round it by function. "The one that shouts." "The thing you write with." Neurologists test for it by showing pictures of a comb, a whistle, a harp. It is usually the first thing to go and it goes in a particular order, rare words before common ones, things before actions. The verbs last longest. Your annotation on Browne in 2020 says the same from the bedside: it took the nouns first, and "that is a system".

But the figure has older and better names. In Old Norse and Old English verse it is a kenning: the sea is the whale-road, a ship is a wave-horse, and nobody thinks the poet has forgotten the word for sea. And in your own other novel it is a rule of conduct. "On the sea you do not call him. You say *the old man*, or *himself*." The Shetland fishermen had a whole second vocabulary of this kind for use at the lines; the minister was "the upstander", the cat was "the scraper".

So you have written the same linguistic act twice, in two books, with opposite causes. Marsaili goes round the name because it is too strong to say. Wanda goes round it because it has gone. From outside they sound identical, and a stranger in the boat, or in the kitchen, could not tell which he was hearing.

I do not know what follows from that. I would put the two chapters side by side and read them aloud alternately, a sentence from each.
`,
    { gloss: 'Circumlocution (anomia): naming by function when the noun is lost. Also a kenning, and the sea-taboo of ch. 12. The same act in both novels, from opposite causes. — Antigravity', crossrefs: [{ from: 'ms-datum/15', to: 'ms-unlit/12', label: 'the name not said afloat' }, { from: 'ms-datum/15', to: 'a-054', label: '“that is a system”' }, { from: 'ms-datum/15', to: 'h-2020-01-12', label: 'the word for losing words' }], memory: ['d-08'] },
    [{ who: 'ines', text: 'Opposite causes. Yes. Leave that with me.' }]),

  S(12, '2025-09-22', 'reader', 'claude',
    { ref: 't-inferno-1:1', quote: 'For the straightforward pathway had been lost.' },
    '@claude what is the Italian doing here? I wrote “not ‘I lost’” in 2019 and I want to know if that was me or Dante.',
    P`
It was Dante, and Longfellow has kept it.

The line is "ché la diritta via era smarrita": because the straight way was lost. *Era smarrita* is a passive with no agent. He could have written that he had lost the way, and three lines on he very nearly does, but there too he steps round it: "I cannot well repeat how there I entered, / So full was I of slumber at the moment / In which I had abandoned the true way." The abandoning is admitted, in a subordinate clause, as something that occurred while he was asleep. So the opening owns the fact of being lost twice over and declines, twice, to narrate the losing.

Two smaller things about *smarrita*. It is softer than *perduta*: mislaid, gone astray, the word for a glove or a child in a market, and it leaves open that the thing still exists and may be found. And grammatically it is the *way* that has strayed, not the man. Your note from the bunkhouse has exactly this: "the path was there the whole time, under the snow, being lost."

Longfellow's "had been lost" is, I think, slightly more final than the Italian; "had gone astray" would be nearer and would have spoiled his line. But he keeps the construction, and most translators do not. Several make it "I had lost the path".

One caution. I am reading the Italian from memory, since it is not in the library. The line is famous enough that I am confident of it, less so of my gloss on *smarrita*.
`,
    { gloss: '“Era smarrita”: an agentless passive, kept by Longfellow. The way has strayed, not the man; and smarrita is “mislaid”, not “destroyed”. Her 2019 note was Dante’s. — Claude', crossrefs: [{ from: 't-inferno-1:1', to: 'a-059', label: 'her note, 2019' }, { from: 't-inferno-1:1', to: 't-inferno-1:4', label: 'l. 10: the second refusal' }], memory: ['cl-i-10'] }),

  S(13, '2025-07-16', 'library', 'codex',
    { ref: 'ms-doubtful/01', quote: '*Ardent Breakers (1864). E.D.*' },
    '@codex you are fact-checking this essay. Before you ask: yes, I know.',
    P`
Then I will report the rest and leave that item until last.

Verified against sources in the library or cited by them: the Velocity's report of Sandy Island, 1876; its removal from French charts in the 1970s; the visit of the Southern Surveyor in November 2012 and a depth of more than 1,300 metres; the fixing of the Aurora Islands by the Atrevida in 1794; the abbreviations E.D., P.D., P.A., S.D. and Rep., all in Chart 5011, section K, as your copy has them ticked. "Thirty-nine years" agrees with your correspondent's own dates. His sentence about the frightened man and the letter is in his letter of 19 June 2013 and the essay's version differs from it by eleven words.

Not verifiable: the telephone call about the Mozambique Channel. There is no letter or note of it before the essay's first draft. I record it as reported by you.

The last item. No feature named Ardent Breakers appears in any index of doubtful dangers available to me, under that name or with that date. The description of the chart is consistent with a real cancelled sheet but does not identify one.

I have three ways to mark it and would like you to choose: "unverified"; "invented"; or nothing, on the ground that an essay is not a chart.
`,
    { gloss: 'All checkable facts verified. One feature is in no index: Ardent Breakers. At the author’s instruction it is marked E.D. — Codex', crossrefs: [{ from: 'ms-doubtful/01', to: 'h-2013-06-19', label: 'the letter (11 words differ)' }, { from: 'ms-doubtful/01', to: 'w-chart-5011', label: 'section K' }], memory: ['cx-i-05'] },
    [{ who: 'ines', text: 'Invented. The real one has a name I am not allowed to print, because Tobias took the chart home when he should not have. Mark it E.D.' }, { who: 'codex', text: 'Marked. For the record, that makes it the only sentence in the essay carrying the notation the essay says prose does not have.' }]),
];
