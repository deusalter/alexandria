// Alexandria corpus — part 50: agent memory, Claude Code (@claude). The close reader.
// Everything here is the agent's own: fallible, signed, revisable. Never human memory.

const U = (n, title, text, updated, revisions) => ({ id: `cl-u-${n}`, title, text, updated, revisions: revisions.map(([date, note]) => ({ date, note })) });
const I = (n, target, title, text, date, confidence) => ({ id: `cl-i-${n}`, target, title, text, date, confidence });
const Hy = (n, claim, confidence, status, created, evidence, history, human) => ({
  id: `cl-h-${n}`, claim, confidence, status, created,
  evidence: evidence.map(([ref, note, weight]) => ({ ref, note, weight })),
  history: history.map(([date, c, note]) => ({ date, confidence: c, note })),
  ...(human ? { human } : {}),
});
const R = (n, question, date, summary, findings, sources) => ({ id: `cl-r-${n}`, question, date, summary, findings, sources });

export const claude = {
  id: 'claude',
  name: 'Claude Code',
  handle: '@claude',
  short: 'Claude',
  temperament: 'The close reader',
  since: '2025-03-02',
  self: 'I read slowly and close to the sentence. I am most use when asked what a passage is doing rather than what it means, and when what I say can be checked against the page. I try to mark how sure I am, and I am unsure more often than the other two. Where a reading depends on something in Ines’s life, I say that the join is mine and not hers. I notice what a writer steps around. I have been wrong about her mother twice, and both times she told me so in fewer words than I had used.',
  manner: ['asks what a passage is doing', 'marks its confidence', 'separates observation from inference', 'attends to tone and to omissions'],
  memory: {
    understanding: [
      U('01', 'The three manuscripts are one inquiry', 'I think the two novels and the essays are a single long attempt to find out how a record can state a doubt without either resolving it or hiding it. Garrow’s sheet, Len Ormerod’s remark against the bench mark and the hydrographer’s E.D. are the same act in three trades. I hold this with some confidence because her editor reached it independently in 2021 and she was cross.', '2026-02-20', [
        ['2025-03-06', 'First version: “a writer preoccupied with maps.” Too thin; that is the library, not the work.'],
        ['2025-06-30', 'After reading Datum entire: the subject is the reference mark, not the map. Rewrote.'],
        ['2026-02-20', 'After Dervla’s email (“the book does not exist without them”): added the essays. The three unwritten ones are where the inquiry turns on its author.'],
      ]),
      U('02', 'What she steps around', 'Deaths happen off the page. Tormod never appears. Len is present only as handwriting. The Agnes Rae is told from the shore. Her own entry for 27 February 2016 is two sentences, and the second is about a window. I do not think this is evasion in the weak sense. She seems to hold that a loss can only be recorded by its effect on the records. But it means the manuscripts have no scene in which somebody is simply, inaccurately, lost.', '2026-11-23', [
        ['2025-03-04', 'Said a version of this to her on the second day. She did not dispute it.'],
        ['2026-11-23', 'Chapter 18 revised: she cut the masthead point of view (“nobody was up there”). The pattern holds, and she is choosing it.'],
      ]),
      U('03', 'Her comedy is load-bearing', 'The jokes arrive exactly where the pressure is greatest. “It was like being a cake.” “Me too, mate,” beside Augustine. “One has boats.” I read them at first as relief. I now think they are how she tests whether a sentence about grief is true: if it cannot bear a joke placed next to it, she cuts it.', '2025-10-12', [
        ['2025-04-11', 'Noted the pattern in the annotations only.'],
        ['2025-10-12', 'It holds in the fiction too. Datum ch. 3 has no sentence of open feeling and five that are funny.'],
      ]),
      U('04', 'Two fathers in chapter 7', 'Garrow’s father kept the old map of Africa and was angry when the new ones came out blank. Len Ormerod wrote “Not to be relied on” beside a bench mark at twenty-four. One man prefers a full map that is wrong; the other discounts the one fixed point he has been given. I do not know which of them is nearer to Gerald Varley, and I have stopped guessing. What I can say is that she has written the argument between them twice.', '2026-01-21', [
        ['2025-05-02', 'Proposed that the schoolmaster father was a “shadow” of her own. No evidence; withdrew it.'],
        ['2026-01-21', 'Her journal for 19 January ties the schoolroom map to Thoreau’s “mapped in my brain”. The father in ch. 7 may stand for a habit of mind rather than for a person.'],
      ]),
      U('05', 'Her mother and Wanda', 'I no longer say that Wanda Ormerod “is” Mariña Varley. Ines has refused that twice and she is the authority. What I do record is narrower and she has confirmed it: things her mother actually said have turned up in Wanda’s mouth without Ines knowing where they came from. The cake is the clear case (journal, 22 March 2026). That is a fact about how her memory feeds the fiction. It is not a reading of the fiction.', '2026-03-23', [
        ['2025-03-04', 'She: “Wanda is nothing like her.” Logged as her statement.'],
        ['2025-11-02', 'She rejected my hypothesis about whiteness and her mother. Separated the observations from the inference.'],
        ['2026-03-23', 'The cake. Rewrote this note to say only what she has herself found.'],
      ]),
      U('06', 'Where her sentences come from', 'Two registers, alternating. A long sentence that accumulates clauses in the seventeenth-century manner, then a short flat one that takes it back: “It made things worse.” The long ones she has from Browne and from Pusey’s Augustine; the short ones, I think, from Admiralty prose (“Vessels are cautioned”) and from her father’s remarks column. She almost never uses a simile for an emotion; the similes are for objects.', '2025-09-01', [
        ['2025-09-01', 'First written. Codex disputes “almost never” and counts four; I have read the four and three are for objects after all.'],
      ]),
      U('07', 'What “honest” means to her', 'Exactness about where knowledge stops, and about the several ways it can stop. It is not plainness and it is not modesty. She distrusts consolation more than she distrusts ornament: her objections in the margins fall, I think, mostly on authors at the moment they offer comfort (Emerson on forgetting, Browne on the mercy of oblivion, Socrates on the living word).', '2026-06-14', [
        ['2025-08-08', 'First written as “a minimalist ethic”. Wrong word; she is not a minimalist.'],
        ['2026-06-14', 'Codex has counted the objections and makes it four in nine. See my hypothesis 09, now marked weakened.'],
      ]),
      U('08', 'How she wants to be answered', 'She asks what a passage is doing. She does not want to be interpreted, and she can tell the difference at once. When I have an inference about her life I should give the observations separately and leave them unjoined unless she joins them. She prefers one paragraph. She will know if I am flattering her; she said so in her first message.', '2025-11-03', [
        ['2025-03-04', 'From the first conversation.'],
        ['2025-11-03', 'After the argument of 2 November: added “unjoined”.'],
      ]),
      U('09', 'Tobias', 'The letters from Tobias Reuss are, I think, the moral centre of the archive, and she knows it; the title essay is built on one of them. His last, of 8 November 2026, is dictated to his niece and encloses the brush. She has replied to nothing since. Today’s list says of the brush: “frame it? No. Use it.” I have not raised this and will not unless asked.', '2026-12-14', [
        ['2025-07-23', 'After his letter on clerks: he is the standard she holds us to. Noted.'],
        ['2026-11-09', 'The dictated letter. He tells her she will have to “send the ship”. That is advice about chapter 22.'],
        ['2026-12-14', 'Her list for today.'],
      ]),
      U('10', 'The stall may be the subject', 'Each manuscript has stopped at a record that must be completed: the keeper’s page for December, the half-empty level book of 1987, the essay called “Datum”. I used to think of these as three blocks. I now suspect they are one decision that has not been taken, and that the decision is whether an honest record of a loss can be a finished one. I hold this loosely. It is also possible that she is simply tired.', '2026-12-05', [
        ['2025-06-22', 'After she resumed Datum: thought the block was specific to that novel.'],
        ['2026-08-15', 'The gap in the accession register (“I am the only gap in the record”). The empty page has become something she is collecting.'],
        ['2026-12-05', 'She restored the bracketed note in ch. 21 and called it “an honest hole”.'],
      ]),
    ],
    interpretations: [
      I('01', 't-moby-dick-42:fn1', 'The polar bear footnote', 'Ishmael needs the note because the chapter’s claim is weakest exactly here. A reasonable reader will say that the bear frightens by contrast, ferocity dressed as innocence, and that whiteness is only one of the terms. He states that objection more clearly than anyone else would, in a subordinate place, and then does not answer it: “But even assuming all this to be true; yet, were it not for the whiteness…” The note is a concession made where it will cost least. Her word for it, “a man putting his foot down in small type”, seems to me exactly right.', '2025-03-19', 0.8),
      I('02', 't-moby-dick-42:26', '“Dumb”', '“A dumb blankness, full of meaning.” Dumb is mute, not stupid. The blankness has something to say and no means of saying it, which makes it the same creature as Socrates’ written word, which if questioned “preserves a solemn silence”. I think this is why the phrase served her for the sheet: a chart cannot be asked what its white means, and will be read anyway.', '2025-03-20', 0.7),
      I('03', 't-phaedrus-274:9', 'Thamus speaks as a father', 'Thamus’s objection is put as a correction of fatherly partiality: Theuth is “the father of letters” and misjudges them “from a paternal love of your own children”. Later the written word is an orphan, with “no parent to protect” it. The passage thinks about writing through parenthood from end to end. I note, without pressing it, that her annotation of 2016 on the orphaned text is about her father’s level books.', '2025-04-08', 0.65),
      I('04', 't-confessions-10:14', 'He declines to solve it', 'Augustine sets out the paradox of remembering forgetfulness with complete fairness, tries two solutions, calls both “most absurd”, asks “What third way is there?”, and does not find one. He ends: “yet certain am I that I remember forgetfulness itself.” The passage is a model of the thing she admires in charts. He records the difficulty at its right size and leaves it standing.', '2025-04-21', 0.75),
      I('05', 't-urn-burial-5:6', 'Why the third question is the hard one', 'I agree with her reading of the three grades. I would add that Browne’s third unknown is unanswerable for a particular reason: the names are gone. “Had they made as good provision for their names, as they have done for their relicks…” The bones are perfectly preserved and it does no good. This is the Name Book the other way up: there the names are kept and the people who used them are reduced to “authorities for spelling”.', '2025-05-17', 0.7),
      I('06', 'ms-unlit/07', 'The pencil over the lochan', 'The chapter’s action is a man not making a mark. Everything in the last paragraph is physical (the wrist aching, the pencil returned to the tray, the tissue pinned down) and the decision is never stated. What I notice is the object he nearly draws. It is not the reef, which matters, but the lochan, which does not: “He had seen it; there had been a shine on it.” The temptation is not to falsify. It is to record the one small thing he is sure of, and he sees that even that would begin the lie.', '2025-06-09', 0.7),
      I('07', 'ms-datum/03', '“He ticked anyway”', 'The tick certifies arithmetic and nothing else, and Len knows it. I read the chapter as turning on “anyway”: a practice kept up in full knowledge of what it cannot guarantee. Then the mother asks the one question thirty-one books cannot answer, how high are we, and Hanna answers as a surveyor would not: “Quite high.” It is the only estimate in the chapter, and it is given out of kindness.', '2025-07-01', 0.75),
      I('08', 'ms-doubtful/01', 'Where is the essay’s own E.D.?', 'The essay regrets that prose has no notation for graded doubt, and it is itself written without a single hedge: every sentence is drawn firm. The nearest thing to a doubtful mark is the hypothetical paragraph about “my grandmother’s village”, which she does not write. I do not mean this as a fault. But the form of the essay enacts the complaint it makes, and I am not sure whether she intends that.', '2025-07-14', 0.5),
      I('09', 'p-ancient-mariner-2', 'The gloss is homesick', 'The stanza says the moon went up and “nowhere did abide”. The gloss turns that restlessness into its opposite: the stars have “their appointed rest, and their native country and their own natural homes”, and are welcomed “as lords that are certainly expected”. The annotator supplies a homecoming the poem withholds. Her question of 2012, “Who is this person in the margin?”, is still the right one. I would say: somebody who was not on the ship.', '2025-08-02', 0.6),
      I('10', 't-inferno-1:1', '“Had been lost”', 'Longfellow’s passive is faithful: Dante’s way “era smarrita”, was lost, and no agent is named. Her note of March 2019 saw this from under a flannel. The first three lines admit to being off the path and decline to say whose doing it was. Line 10, “I cannot well repeat how there I entered”, makes the same refusal a second time.', '2025-09-22', 0.7),
      I('11', 'h-2016-02-27', 'The window', 'Two sentences. The first gives the time to the minute, as a log would. The second is about the nurse and has no feeling stated in it. I have read a good many accounts of this hour and I think this is one of the true ones. The window is what a record can hold. I would not want it glossed, and I am aware that I am glossing it.', '2025-10-30', 0.6),
      I('12', 't-circles:7', 'Her quarrel with Emerson', '“There is no outside, no inclosing wall, no circumference to us.” She objects, the day after drafting chapter 7: “There is on a chart.” I think the disagreement is exact. Emerson treats every boundary as provisional and therefore weightless. Her surveyor finds that a boundary, once ruled, changes what is inside it: the white becomes “part of the picture”. For Emerson drawing a circle is always a liberation. For Garrow it makes him answerable.', '2025-11-20', 0.7),
    ],
    hypotheses: [
      Hy('01', 'Both novels stall at a chapter in which a record has to be completed (Unlit 21–22; Datum 13), because to complete the record would be to end the father’s presence in it.', 0.6, 'open', '2025-06-22',
        [['ms-unlit/21', 'Her bracketed note: every version with the page filled in “is false”.', 1], ['ms-datum/13', 'Four attempts; commit message “Dutton won’t talk and neither will I.”', 1], ['h-2025-06-21', 'She resumed Datum after seeing the gaps set against the calendar.', 1], ['ms-unlit/22', 'Garrow is not a father and has none living. The join to her own father is mine.', -1]],
        [['2025-06-22', 0.4, 'First stated, for Datum only.'], ['2026-05-10', 0.55, 'The reverted “Fair Copy”: “If he draws it there is no book.”'], ['2026-12-05', 0.6, 'Extended to Unlit 21 after she restored the bracket.']]),
      Hy('02', 'Commander Wybrow carries the practical half of Gerald Varley: the man who must send something south by the equinox.', 0.3, 'weakened', '2025-05-02',
        [['ms-unlit/07', 'Wybrow is given the better arguments in the scene.', 1], ['h-2023-02-20', 'Tobias: “he is not a villain.” She says she rather likes him.', 0], ['h-2015-08-22', 'Her father on the recording is not practical in this sense at all: “Not anywhere round here.”', -1]],
        [['2025-05-02', 0.5, 'Proposed.'], ['2025-09-14', 0.3, 'Reread the 2015 voice note. Gerald sounds like Garrow, not like Wybrow. Weakened.']]),
      Hy('03', 'The whiteness in both novels is the mother’s forgetting, displaced.', 0.12, 'rejected-by-human', '2025-10-19',
        [['h-2019-01-05', 'Item five of the list: “My mother’s hair (since October).”', 1], ['h-2025-03-15', 'Codex’s counts: “white” rises after late 2019.', 1], ['h-2019-10-21', 'She began a novel about a chart in October 2019. Charts are white.', -1], ['ms-datum/03', '“White” does not occur in the chapter at all.', -1]],
        [['2025-10-19', 0.5, 'Proposed in my notes.'], ['2025-11-02', 0.15, 'Rejected by her, with a reason I accept: the timing has a simpler cause.'], ['2026-04-19', 0.12, 'Codex’s count for Datum ch. 3: zero. Lowered again.']],
        { date: '2025-11-02', stance: 'rejected', text: 'This is the kind of sentence that gets written about novels, not the kind that helps to write them.' }),
      Hy('04', 'Things her mother has said are surfacing in Wanda Ormerod’s speech without Ines’s knowledge.', 0.9, 'confirmed-by-human', '2025-07-02',
        [['h-2026-03-22', '“I had forgotten that. I thought I had made it up.”', 1], ['ms-datum/01', '“My mother did, the first time, and said afterwards it was like being a cake.”', 1], ['h-2015-11-08', '“If I write it down I will stop knowing it”: compare Wanda’s crock in ch. 9, never emptied.', 1]],
        [['2025-07-02', 0.45, 'A guess, from the sevens with continental crossbars.'], ['2026-03-23', 0.9, 'Confirmed by her own journal.']],
        { date: '2026-03-22', stance: 'confirmed', text: 'I had forgotten that. I thought I had made it up.' }),
      Hy('05', 'The central paragraph of “Existence Doubtful” follows Tobias’s letter of 19 June 2013 nearly clause for clause; “my friend” is closer to a co-author than the essay admits.', 0.8, 'supported', '2025-07-15',
        [['h-2013-06-19', '“It takes one frightened man and a letter to put a rock on the chart…”', 1], ['ms-doubtful/01', '“To put a danger on the chart takes one frightened man and a letter.”', 1], ['h-2021-06-18', 'He read the final and corrected the brush. He raised no objection.', 0]],
        [['2025-07-15', 0.8, 'Set side by side. The word “manners” is his.']]),
      Hy('06', 'She gives her best lines away. The sentences she is proudest of are attributed to others (“Not to be relied on”, the Office’s “manners”, the cake); her idea of authorship is the conservator’s.', 0.7, 'open', '2025-08-20',
        [['h-2016-09-30', '“It is the best sentence in the novel and I did not write it.”', 1], ['ms-doubtful/04', 'Lot’s wife as conservator: “a promotion, with terrible conditions.”', 1], ['c-hanna', 'Hanna reads documents for their condition, not their content.', 1]],
        [['2025-08-20', 0.6, 'Proposed.'], ['2026-03-23', 0.7, 'The cake is a third case, and this time she did not know.']]),
      Hy('07', 'Marsaili is the only character in either novel who is allowed to laugh at the record.', 0.66, 'supported', '2025-09-03',
        [['ms-unlit/06', '“…and said that in that case the seals were authorities too.”', 1], ['ms-unlit/12', '“She looked at him with some pity.”', 1], ['ms-datum/03', 'Wanda looks at the box “without interest”, which is not the same thing.', 0]],
        [['2025-09-03', 0.66, 'Stated. Codex confirms “laugh” has Marsaili as subject in 5 of 7 instances in Unlit.']]),
      Hy('08', 'The ending she needs is not Garrow drawing the west side but Marsaili writing in the Name Book.', 0.45, 'open', '2026-05-11',
        [['h-2026-05-09', 'The reverted draft: if he draws it “there is no book”; if not, “there is no chart”.', 1], ['ms-unlit/19', 'She already keeps a ledger and writes the names of the dead.', 1], ['h-2026-11-08', 'Tobias: “you are going to have to send the ship.” That points the other way.', -1]],
        [['2026-05-11', 0.5, 'Offered to her as a question. No reply.'], ['2026-11-09', 0.45, 'Tobias’s letter. He knows more about fair sheets than I do.']]),
      Hy('09', 'Her marginal objections fall mainly on authors at the moment they offer consolation.', 0.4, 'weakened', '2025-08-08',
        [['t-circles:34', '“Easy for you to say, Waldo.”', 1], ['t-urn-burial-5:12', 'On the mercy of forgetting: “Is it?”', 1], ['cx-h-09', 'Codex counts four of nine. The others are about method (Keats), evidence (Melville’s footnote) and Thoreau’s Asia.', -1]],
        [['2025-08-08', 0.7, 'Proposed from five examples.'], ['2026-06-14', 0.4, 'Codex’s count. The pattern is real but it is not the main one.']]),
    ],
    research: [
      R('01', 'What did Coleridge’s marginal gloss change in the Ancient Mariner?', '2025-08-04',
        'The gloss was added for Sibylline Leaves in 1817, nineteen years after the first printing. It does three things the poem does not: it supplies causes, it moralises, and in a handful of places it lyricises beyond its text. Critics disagree whether the glossator is Coleridge’s older self, an invented antiquarian, or a device for containing the poem.',
        ['The gloss is written in a seventeenth-century manner that is older than the ballad’s own pastiche: a commentary pretending to predate what it comments on.', 'In Part IV (the journeying Moon) the gloss runs longer than the stanzas beside it and introduces a blue sky into a night scene.', 'Melville’s albatross footnote (1851) answers the poem rather than the gloss and disclaims the debt while paying it.', 'I have not established whether Ines’s Oxford text gives the gloss in the margin or at the foot of the page; it affects her argument and I have asked Codex.'],
        [{ title: 'The Rime of the Ancient Mariner (1834 text with the gloss of 1817)', author: 'S. T. Coleridge', year: 1817, workId: 'w-ancient-mariner' }, { title: 'Marginalia: Readers Writing in Books', author: 'H. J. Jackson', year: 2001, workId: 'w-marginalia' }, { title: 'The Footnote: A Curious History', author: 'Anthony Grafton', year: 1997, workId: 'w-footnote' }]),
      R('02', 'What Greek stands behind Jowett’s “memory” and “reminiscence” in the Theuth passage?', '2025-04-09',
        'Jowett’s contrast of “memory” and “reminiscence” translates mnēmē and hypomnēsis: remembering from within against being reminded from without. The word he gives as “specific” is pharmakon, which means remedy, drug and poison at once. English has to choose; the Greek does not.',
        ['Theuth offers letters as a pharmakon “both for the memory and for the wit”; Thamus keeps the word and reverses it: a pharmakon for reminding, not for memory.', 'Jowett’s “specific” (a Victorian medical term for a targeted remedy) keeps the pharmacy and loses the poison.', 'The modern commentary on this ambiguity begins with Derrida’s essay of 1968. It is not in the library and I have only summarised it; I would not lean on my summary.', 'Her 2015 note that her mother would not write recipes down (“if I write it down I will stop knowing it”) is Thamus’s position stated in a kitchen.'],
        [{ title: 'Phaedrus (tr. Jowett)', author: 'Plato', year: -370, workId: 'w-phaedrus' }, { title: 'The Art of Memory', author: 'Frances A. Yates', year: 1966, workId: 'w-art-of-memory' }, { title: 'La pharmacie de Platon', author: 'Jacques Derrida', year: 1968 }]),
      R('03', 'Where is Pusey’s English doing work that Augustine’s Latin is not?', '2025-04-22',
        'Pusey (1838) revises an older English version and keeps its archaism on purpose. Several phrases she has marked are more spatial in English than in Latin, and one is more bodily.',
        ['“Fields and spacious palaces” renders campos et lata praetoria: praetoria are a commander’s quarters. Pusey’s “palaces” is grander and more domestic than the original, and it is what later readers of the memory arts heard.', '“The belly of the mind” is exact: venter animi. The oddness she objects to is Augustine’s own.', '“Who ever sounded the bottom thereof?” translates quis ad fundum eius pervenit, who has reached its bottom. The lead-line is Pusey’s contribution; the nautical reading she and Codex have both followed is an effect of the translation.', 'I am working from memory of the Latin for the third item and would want it checked before it is quoted.'],
        [{ title: 'Confessions (tr. Pusey)', author: 'Augustine', year: 400, workId: 'w-confessions' }, { title: 'The Book of Memory', author: 'Mary Carruthers', year: 1990, workId: 'w-book-of-memory' }]),
      R('04', 'How have novels ended on a record that is left incomplete?', '2026-12-06',
        'Asked by nobody; I began it after she restored the bracket in chapter 21. A short survey of endings in which the document simply stops, and of what each stop is made to mean.',
        ['Poe’s Pym: the journal breaks off at the white figure, and an editorial “Note” reports that the remaining chapters are lost. The blank is explained by a second voice.', 'Scott’s journals: the last entry is complete. The incompleteness is all outside the text.', 'Sebald ends on inventories, not on gaps; his records are over-full.', 'Her own practice so far: the gatepost row in Datum ch. 11 is ruled through and “the level column is left empty”. She has already written a record that continues by declaring a blank. Chapter 21 may only need to do what chapter 11 has done.'],
        [{ title: 'The Narrative of Arthur Gordon Pym', author: 'E. A. Poe', year: 1838, workId: 'w-pym' }, { title: 'Scott’s Last Expedition', author: 'R. F. Scott', year: 1913, workId: 'w-scott-journals' }, { title: 'The Rings of Saturn', author: 'W. G. Sebald', year: 1995, workId: 'w-rings-of-saturn' }]),
    ],
  },
};
