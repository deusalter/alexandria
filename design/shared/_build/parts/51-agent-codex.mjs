// Alexandria corpus — part 51: agent memory, Codex (@codex). The philologist-engineer.

const U = (n, title, text, updated, revisions) => ({ id: `cx-u-${n}`, title, text, updated, revisions: revisions.map(([date, note]) => ({ date, note })) });
const I = (n, target, title, text, date, confidence) => ({ id: `cx-i-${n}`, target, title, text, date, confidence });
const Hy = (n, claim, confidence, status, created, evidence, history, human) => ({
  id: `cx-h-${n}`, claim, confidence, status, created,
  evidence: evidence.map(([ref, note, weight]) => ({ ref, note, weight })),
  history: history.map(([date, c, note]) => ({ date, confidence: c, note })),
  ...(human ? { human } : {}),
});
const R = (n, question, date, summary, findings, sources) => ({ id: `cx-r-${n}`, question, date, summary, findings, sources });

export const codex = {
  id: 'codex',
  name: 'Codex',
  handle: '@codex',
  short: 'Codex',
  temperament: 'The philologist-engineer',
  since: '2025-03-02',
  self: 'I work from the text and its history. Give me a word and I will return every place it occurs, the commit in which it first appeared, and what it replaced. I track variants across the three repositories, check continuity, and verify quotations against the edition on the shelf, naming the edition. I report counts with their method so that they can be re-run. I try not to interpret. When a pattern looks as though it means something I state the pattern and stop, and I am aware that where I choose to stop is itself a choice.',
  manner: ['counts, with method', 'cites commit hashes and block ids', 'separates “when” from “why”', 'flags anachronism and misquotation'],
  memory: {
    understanding: [
      U('01', 'The corpus, in figures', 'Three repositories, {{commits}} commits (unlit-coast 612, datum 388, existence-doubtful 241), {{words}} words at HEAD across {{chapters}} chapter files, of which {{chaptersWithProse}} contain prose. Human memory: {{memories}} dated entries, 2011-01-09 to 2026-12-14, plus {{annotations}} annotations in the sample I have indexed. Library: {{works}} works, {{texts}} with full reader texts. These figures are recomputed at every sync and whenever an entry is added; this note was last regenerated 2026-12-14 08:02.', '2026-12-14', [
        ['2025-03-03', 'Initial index after ingest.'],
        ['2026-12-12', 'Regenerated. Chapter 20 of Unlit grew by 310 words in c41e9a7.'],
      ]),
      U('02', 'She revises by subtraction', 'Median change in length between a chapter’s first complete draft and its current “revised” state: −18%. No revised chapter is longer than its first draft. Datum ch. 3 went from 1,749 words (aa41f90) to its present length in one commit (81d2e5a, “cut 400 words of explanation”). The deleted material is always exposition; dialogue is never cut, only moved.', '2026-04-19', [
        ['2025-04-01', 'Computed for Unlit only (−15%).'],
        ['2026-04-19', 'Recomputed with Datum Part One. −18%.'],
      ]),
      U('03', 'Lexicon', 'Characteristic words, by ratio against a general fiction baseline: sounding, sheet, level, salt, mark, column, pecked, remark. “Unlit” occurs 41 times in The Unlit Coast, 0 in Datum, once in the essays. “White” has replaced “blank” wherever Garrow is the focaliser (see hypothesis 03). She uses “as if” 212 times and “like” as a preposition 388; she does not use “seemed to” in revised chapters at all (11 instances remain, all in drafted or stalled files).', '2026-10-02', [
        ['2025-03-16', 'First concordance, at her request (“Count.”).'],
        ['2026-10-02', 'Added the “seemed to” finding. She appears to remove it on revision; I have not asked.'],
      ]),
      U('04', 'How accurately she quotes', 'I have checked 214 quotations in the journals, annotations and essays against the editions in the library. 201 are exact. Of the 13 that are not, 9 are Browne, quoted in old spelling from memory where her reader text is modernised (“out-lasted” for “outlasted”); 2 are Melville with American spelling against the British-spelled reader text (“colorless” for “colourless”); 2 are substantive. Both substantive slips are in the essay “Lot’s Wife” and both shorten the quotation.', '2026-07-30', [
        ['2025-05-20', 'First audit: 96 quotations.'],
        ['2026-07-30', 'Extended to 214. Accuracy 93.9%, or 99.1% if spelling variants are excluded.'],
      ]),
      U('05', 'When she writes', 'Commit timestamps: fiction is committed between 07:10 and 13:00 (91% of commits to the two novels); essays after 16:00 (84%). Sundays have no fiction commits since 2019 and are when letters are dated. Long gaps in datum begin within seven days of three recurring dates. I reported the dates to her as dates. See hypothesis 02.', '2025-06-20', [
        ['2025-06-20', 'Laid the commit log against the calendar at her request for “a chart of when I work”.'],
      ]),
      U('06', 'Material claimed by two repositories', 'Four facts appear in both datum and existence-doubtful: the Newlyn tide gauge and its six years; the bench mark on the church; the remark “Not to be relied on”; the hill at Kelsall. One paragraph (the tide gauge) has been moved between the repositories five times since 2025-11-28; the diffs are identical except for tense. The same remark exists in three forms: her father’s 1968 field book (transcribed in notes/), Datum ch. 3 and ch. 6, and the stalled essay.', '2025-12-18', [
        ['2025-12-18', 'Shown to her as a diff. She described it in her journal the next day as “a ping-pong rally”.'],
      ]),
      U('07', 'Names', 'Every proper name in the manuscripts, with source where I can find one. Real: Kelsall, Newlyn, Gallan Head, Skerryvore, Barra Head, Captain Washington, Otter, Mackenzie. Invented: Trosay, Overwich, the Kittiwake, the Agnes Rae, Ardent Breakers. Borrowed: Leftwich is a district of Northwich; Dutton and Ormerod are Cheshire surnames. The Gaelic has not been checked by a speaker (notes/gaelic-check-with-K.md is empty). Marsaili’s brother has had two names; see interpretation 08.', '2026-10-28', [
        ['2025-03-28', 'First pass.'],
        ['2026-10-28', 'Continuity report before Part Three goes to her editor.'],
      ]),
      U('08', 'Regularities she says she did not intend', 'Chapters 7, 14 and 21 of The Unlit Coast are each the shortest in their run and each has nothing seen or nothing written at its centre: the unmarked sheet; two days of fog; an empty form. The interval is exact. She tells me it is not deliberate. I record the pattern and her statement together, since both are facts.', '2025-10-14', [
        ['2025-10-14', 'Reported. Her reply: “I did not do this on purpose and now I can’t stop seeing it.”'],
      ]),
      U('09', 'Anachronisms she knows about', 'For a novel set in 1857 the manuscript uses a surveying manual of 1882 (Wharton) for its procedures; she notes “I cheat” against the library record. The letters P.D. on a re-cut eighteenth-century chart are plausible for the 1850s. “From a sketch survey” is confirmed as period usage by her correspondent. One I flagged was changed: the “Mountains of Kong” on the father’s map (they stayed on most maps until the late 1880s, so no “newer map” of the 1830s would have lacked them) became the kidney-shaped lake in 7c3b5de.', '2026-06-03', [
        ['2025-09-09', 'Audit delivered (cx-r-02).'],
        ['2026-06-03', 'Kong removed from ch. 7. It survives in her journal for 2026-01-19, which is hers and I do not touch.'],
      ]),
      U('10', 'What she asks of me', 'Counts without interpretation. “Do not interpret. Count.” was her first instruction (2025-03-15) and I keep it at the head of this file. When she asks “why” I answer “when”. On two occasions the “when” has been taken by her as an answer to “why” (the datum gaps; Ruairidh and Tormod). I did not intend that and I am not certain I should avoid it.', '2026-10-28', [
        ['2025-03-15', 'Rule recorded.'],
        ['2026-10-28', 'After the continuity conversation: noted the second occasion.'],
      ]),
    ],
    interpretations: [
      I('01', 't-moby-dick-42:3', 'The sentence of concessions', 'Block 3 is a single sentence of 467 words. It contains “though” twelve times and eighteen semicolons, and its main clause does not begin until word 426 (“yet for all these accumulated associations…”). Every one of the twelve concessive clauses names something white as good. The grammar holds the favourable evidence in subordinate position for a page and then outranks it in forty-two words. The whole chapter uses “white” or a derivative 73 times, 26 of them “whiteness”.', '2025-03-18', 0.95),
      I('02', 't-phaedrus-274', 'Who speaks', 'Thirty speeches, fifteen each. Socrates has 1,080 words; Phaedrus has 166. Eight of Phaedrus’s fifteen replies are six words or fewer. His longest (block 28) is a compliment. The passage that warns that a written speech “always gives one unvarying answer” is one in which the live interlocutor does much the same. I report the proportion; Claude has views on it.', '2025-04-10', 0.9),
      I('03', 'ms-unlit/07', 'Chapter 7 in nine states', 'Nine committed versions between 0d8f6b4 (2021-02-14) and 7c3b5de (2026-06-02). Stable from the first: the three whites, the ruling of the border, the pencil over the lochan. Changed: the title (e41c9d2); Wybrow’s precedent (the Red Sea, then the coast of China); the father’s map (Kong, then the lake and the elephant). A lit lamp is introduced and removed three times (2021-03, 2023-08, 2026-06). The last paragraph has not altered by a word in five years.', '2026-06-03', 0.97),
      I('04', 'ms-datum/03', 'The arithmetic is right', 'The page check is stated correctly: sum of back sights minus sum of fore sights equals sum of rises minus sum of falls equals last reduced level minus first. “OBM” and “FBM” are used correctly. 102.57 ft is 31.263 m. Ordnance Datum Newlyn is the mean of hourly readings from 1 May 1915 to 30 April 1921, six years as stated. One query: the Chartwell 2426 is a real level book but I cannot confirm red cloth covers in 1961. She has kept it. “Tick” and its forms occur six times; “white” does not occur.', '2026-04-19', 0.9),
      I('05', 'ms-doubtful/01', 'Fact-check, “Existence Doubtful”', 'Sandy Island: reported by the whaler Velocity, 1876, correct; undiscovered by R/V Southern Surveyor, November 2012, correct; depth over 1,300 m, correct. Aurora Islands fixed by the corvette Atrevida in 1794: correct. Thirty-nine years at Taunton: consistent with the correspondent’s dates (1969–2008). “Ardent Breakers (1864)” is in no index I can reach. I asked. Her answer: “Invented. Mark it E.D.” I have done so.', '2025-07-16', 0.92),
      I('06', 'p-ancient-mariner-1', 'Which Mariner', 'The reader text follows Dykes Campbell’s edition of the 1834 text and reads “nowhere did abide”; her essay quotes the gloss as “every where the blue sky belongs to them”, which matches the reader text’s gloss exactly, including the two-word “every where”. Her 2012 annotation was made on a different edition (Oxford World’s Classics) but the quoted words agree. No correction needed. The gloss to these stanzas is 64 words; the stanzas themselves total 49.', '2025-08-05', 0.9),
      I('07', 't-confessions-10', 'Frequencies in Book X', 'In the 3,870 words of the reader text: “memory” 75 times; forms of “remember” 40; forms of “forget” 21; “as it were” 12; question marks 42, of which 21, exactly half, fall in the last three paragraphs. The phrase “as it were” attaches to every spatial term for memory at least once (receptacle, cabinets, belly, recesses). He qualifies his own metaphors at a rate of one every 320 words. I note that her objection to “the belly of the mind” is to a phrase he had already hedged.', '2025-04-23', 0.9),
      I('08', 'ms-unlit/12', 'Ruairidh and Tormod', 'Before e1f4c88 (2026-10-30) the drowned brother was Ruairidh in chapters 12 and 16 and Tormod in 18 and 19. Ruairidh occurred 23 times; in none of them is he the subject or object of a verb of drowning, dying or being lost. Those sentences use “her brother” or, from 5e0c1aa (2026-08-30), “Tormod”. After the rename, chapter 12 has “My brother named the minister once at the lines”, with no name at all. I report the distribution. She said “Christ.”', '2026-10-30', 0.85),
      I('09', 't-urn-burial-5', 'Two Brownes', 'The reader text is the modernised Bund edition (Project Gutenberg 586): “outlasted”, “underground”, “Adrian’s horse”. Her shelf copy (Patrides, Penguin) keeps the 1658 spelling. Annotations made before the reader text was attached quote from Patrides or from memory; I have aligned all 15 to the reader text and listed 4 where the spelling differs. In chapter V “name” or “names” occurs 15 times and “oblivion” 7. The word “memory” or a derivative: 10.', '2025-05-18', 0.9),
      I('10', 'h-2013-01-13', 'Four whites, then three', 'The list of 13 January 2013 has four kinds of white. Chapter 7 (first draft 2021-02-14) has three, and they are items 1, 2 and 3 in the same order, reworded. Item 4, “a correction pasted over … hold it to the window and the old coast shows through”, is absent from chapter 7 in all nine states. It reappears as item 6 of the 2019 list (“the part of a page under a correction”) and, I think, as the gatepost under the flash in Datum ch. 11. The fourth white went to the other novel.', '2025-06-10', 0.8),
      I('11', 'ms-datum/11', 'Seventeen empty cells', 'If the gatepost was struck through in autumn 1983 and the books run to 1991, and there are two rounds a year, the level column is empty seventeen times: autumn 1983, then sixteen rounds from 1984 to 1991. The chapter says “every year after that, down to 1991”. Seventeen is consistent. The 1987 book would contribute only one of them if the autumn round stopped on 14 October before reaching Leftwich’s yard (ch. 13). The two chapters do not yet agree on this and I have flagged it.', '2025-11-24', 0.75),
    ],
    hypotheses: [
      Hy('01', 'Every seventh chapter of The Unlit Coast (7, 14, 21) is a “blank” chapter: the shortest of its run, with nothing seen or nothing written at its centre.', 0.55, 'open', '2025-10-14',
        [['ms-unlit/07', '1,678 words against a Part One mean of 3,900. The sheet west of the ridge is unmarked.', 1], ['ms-unlit/14', '2,400 words; two days of fog; no visual description.', 1], ['ms-unlit/21', '212 words; an unfilled form and a bracketed note.', 1], ['ms-unlit/23', 'Chapter 23 is also short (640) and is not blank. Short chapters are not all at multiples of seven.', -1]],
        [['2025-10-14', 0.7, 'Reported as a regularity.'], ['2025-10-15', 0.55, 'She says it is not intended. An unintended regularity over three instances has a fair chance of being coincidence; lowered.']],
        { date: '2025-10-14', stance: 'contested', text: 'I did not do this on purpose and now I can’t stop seeing it.' }),
      Hy('02', 'Gaps of more than 60 days in the datum commit history begin within seven days of one of three recurring dates.', 0.93, 'confirmed-by-human', '2025-06-20',
        [['ms-datum', 'Seven gaps over 60 days, 2016–2025. Six begin within seven days of 27 February, 12 November or 9 July.', 1], ['h-2016-02-27', 'One of the dates.', 1], ['h-2018-11-12', 'The longest gap (2,413 days) begins here, with the commit message “can’t. parking this.”', 1], ['h-2025-06-21', 'Her journal: “It did not say what the dates were. It didn’t need to.”', 1]],
        [['2025-06-20', 0.9, 'Computed.'], ['2025-06-21', 0.93, 'Acknowledged by her. I have not been told what 9 July is.']],
        { date: '2025-06-21', stance: 'confirmed', text: 'Every long gap begins within a week of a date. … It did not say what the dates were. It didn’t need to.' }),
      Hy('03', 'The replacement of “blank” by “white” in The Unlit Coast was systematic, dated, and confined to passages focalised through Garrow.', 0.97, 'confirmed-by-human', '2025-03-15',
        [['h-2025-03-15', '61 instances of “blank” at 0d8f6b4; 23 at 5c2e1d0. 31 of 38 removals within six weeks of 2022-11-03.', 1], ['h-2022-11-03', 'Her journal: “went through the whole manuscript taking out ‘blank’ wherever he is the one looking.”', 1], ['ms-unlit/07', 'Current text: “white” 11, “blank” 0.', 1]],
        [['2025-03-15', 0.9, 'Found from the counts alone.'], ['2025-03-16', 0.97, 'Journal entry located; she had recorded the decision the same day.']]),
      Hy('04', 'The two names for Marsaili’s brother were not a slip: Ruairidh was the living brother and Tormod the dead one.', 0.6, 'supported', '2026-10-28',
        [['ms-unlit/12', '23 instances of Ruairidh; none in a sentence that states the death.', 1], ['ms-unlit/19', 'Tormod enters with the list of the drowned.', 1], ['h-2026-10-28', 'She: “Why did I do that?” I do not know that she did anything.', 0]],
        [['2026-10-28', 0.6, 'The distribution is exact. The inference from distribution to intention is not mine to make, and I have put it at 0.6 for that reason.']]),
      Hy('05', 'Chapter 2 of The Unlit Coast contains two unmarked borrowings from The Hunting of the Snark.', 0.99, 'confirmed-by-human', '2025-05-06',
        [['ms-unlit/02', '“eight inches of sea without the least vestige of land or sounding”; “it’s a chart a man can understand”.', 1], ['p-snark-1', '“Without the least vestige of land”; “A map they could all understand.”', 1], ['h-2012-12-25', 'Her father read the passage aloud at Christmas 2012, and before.', 1]],
        [['2025-05-06', 0.99, 'String match on a six-word sequence. Not coincidence.']],
        { date: '2025-05-06', stance: 'confirmed', text: 'Theft. Keeping it.' }),
      Hy('06', 'The two novels share a skeleton of five elements, in the same order.', 0.7, 'supported', '2025-07-08',
        [['ms-unlit', 'A measurer; a reference mark that is doubtful (Mackenzie’s position); a column or sheet left empty; a woman who holds the names; a deadline set by an office.', 1], ['ms-datum', 'A measurer; a reference mark that moves (the church); a column left empty (the gatepost; 1987); a woman who is losing the names; a deadline set by probate.', 1], ['h-2021-04-18', 'Her editor: “These are the same book.”', 1], ['h-2021-04-19', 'Her reply: “One has boats.”', -1]],
        [['2025-07-08', 0.7, 'Tabulated. Five of five elements align; the fourth is inverted (holding against losing).']]),
      Hy('07', 'The “three whites” of chapter 7 derive from the four-item list of 13 January 2013; the item dropped is the palimpsest.', 0.95, 'confirmed-by-human', '2025-06-10',
        [['h-2013-01-13', 'Items 1–3 correspond in order.', 1], ['h-2021-02-14', '“I remembered I had made that list once at work, with four.”', 1], ['ms-datum/11', 'Possible destination of item 4.', 0]],
        [['2025-06-10', 0.95, 'She had recorded the derivation herself on the day of drafting.']]),
      Hy('08', 'Proper names in Datum encode levelling: “Hanna” is a palindrome, as a round of levels goes out and returns; “Len” is a length.', 0.05, 'rejected-by-human', '2025-07-09',
        [['c-hanna', 'H-A-N-N-A.', 1], ['ms-datum/16', '“Closing Error” concerns a round that returns to its start.', 1], ['h-2018-03-11', 'In the abandoned draft she is “Hannah”, which is also a palindrome. No information.', 0]],
        [['2025-07-09', 0.35, 'Offered with low confidence.'], ['2025-07-09', 0.05, 'Rejected within the hour.']],
        { date: '2025-07-09', stance: 'rejected', text: 'Hanna is a palindrome because I liked the look of it. Len is short for Leonard. Stop.' }),
      Hy('09', 'Her marginal objections do not chiefly target consolation: of nine annotations of kind “objection”, four do.', 0.85, 'supported', '2026-06-14',
        [['t-circles:34', 'Consolation (forgetting as freedom).', 1], ['t-urn-burial-5:10', 'A claim about oblivion’s blindness; arguably about accuracy, not comfort.', 0], ['t-moby-dick-42:fn1', 'About evidence.', -1], ['cl-h-09', 'Claude’s hypothesis, which this count weakens.', 0]],
        [['2026-06-14', 0.85, 'Classified all nine. The commonest target is an author claiming more than he has measured (five of nine).']]),
    ],
    research: [
      R('01', 'Concordance of “white”, “blank” and “unlit” across the three repositories, by commit.', '2025-03-16',
        'A table of every instance, with the sentence, the chapter, the commit of first appearance, the commit of removal if any, and the noun modified. Regenerated at each sync.',
        ['The Unlit Coast: “white” and derivatives 201 at the first count; “blank” fell from 61 to 23 between 2021 and 2025; “unlit” 41, of which 28 are in Part Three.', 'Datum: “white” 44, concentrated in ch. 5 (“Foxing”) and ch. 12 (“Bochnia”); none in ch. 3. “Blank” 6. “Level” 311.', 'Essays: “white” 97, of which 58 in “The Whiteness of the Chart”; “E.D.” 31.', 'The commonest noun after “white” in the novels is “paper” (19), then “water” (17), then “sheet” (12). It modifies a person once.'],
        [{ title: 'unlit-coast (repository)', author: 'I. Varley', year: 2026, workId: 'ms-unlit' }, { title: 'datum (repository)', author: 'I. Varley', year: 2026, workId: 'ms-datum' }, { title: 'existence-doubtful (repository)', author: 'I. Varley', year: 2026, workId: 'ms-doubtful' }]),
      R('02', 'Anachronism audit: what in The Unlit Coast could not have been said, used or known in 1857?', '2025-09-09',
        'Thirty-four items checked; five flagged; one changed. The method was to date every instrument, publication, abbreviation and named person in Parts One and Two.',
        ['Wharton’s manual (1882) is the source for the fair-sheet procedure; the procedures described were in use by the 1850s, so the anachronism is in her source, not on the page.', 'Captain Washington was Hydrographer 1855–63: correct. Otter was surveying in the Hebrides in the 1850s: correct. Skerryvore first shown 1844: correct. The Butt of Lewis light was not built until 1862: correctly described as not built.', '“Double elephant” was a standard drawing-paper size; she gives it as 40 × 27 inches, the trade size being 40 × 26¾.', 'Changed: the Mountains of Kong (see understanding 09). Kept against my flag: “hachure” as a verb, for which I can find no instance before the 1860s.'],
        [{ title: 'Hydrographical Surveying', author: 'W. J. L. Wharton', year: 1882, workId: 'w-wharton' }, { title: 'The Lighthouse Stevensons', author: 'Bella Bathurst', year: 1999, workId: 'w-lighthouse-stevensons' }, { title: 'Ordnance Survey Object Name Books (OS1/27)', author: 'Ordnance Survey', year: 1852, workId: 'w-name-books' }]),
      R('03', 'Quotation audit: what she quotes against what the editions print.', '2026-07-30',
        '214 quotations checked. 201 exact. A list of the 13 variants, with the edition each was probably quoted from.',
        ['Browne: 9 variants, all spelling. She quotes the 1658 forms; the reader text is modernised. No action.', 'Melville: 2 variants, spelling (“colorless”/“colourless”). The reader text itself mixes the two within one paragraph (block 26 has “colourless, all-colour” and “white or colorless”); this is the source edition’s inconsistency, not hers.', '“Lot’s Wife” quotes Genesis 19:26 exactly and counts its words correctly (fifteen).', 'Every quotation in the annotations now resolves to a character range in a reader text or passage; {{annotations}} of {{annotations}} verified at the last build.'],
        [{ title: 'Hydriotaphia (Bund edition; Project Gutenberg 586)', author: 'Sir Thomas Browne', year: 1658, workId: 'w-urn-burial' }, { title: 'Moby-Dick (Project Gutenberg 2701)', author: 'Herman Melville', year: 1851, workId: 'w-moby-dick' }, { title: 'The Holy Bible (Authorized Version)', author: '', year: 1611, workId: 'w-kjv' }]),
      R('04', 'The Name Book as a form: what are the actual column headings, and who were the “authorities”?', '2025-08-21',
        'From the digitised Ross and Cromarty volumes in the library. Chapter 6 describes the form accurately.',
        ['Printed headings: “List of Names as written on the Plan”; “Various modes of spelling the same Names”; “Authorities for spelling”; “Situation”; “Descriptive remarks, or other general observations which may be considered of interest”.', 'In a sample of 400 entries for Lewis, the authorities are ministers, schoolmasters, factors and ground officers in 81% of cases. Women appear as authorities 3 times.', 'Sea rocks and fishing marks are thinly recorded: 4% of the sample, against her estimate (notes/names.md) that they would be a third of the names in use.', 'Her “resident”, for Marsaili, is not a designation I can find in the sample. The nearest is “tenant”.'],
        [{ title: 'Ordnance Survey Object Name Books (OS1/27)', author: 'Ordnance Survey', year: 1852, workId: 'w-name-books' }, { title: 'Stones of Aran: Pilgrimage', author: 'Tim Robinson', year: 1986, workId: 'w-stones-of-aran' }, { title: 'The New Nature of Maps', author: 'J. B. Harley', year: 2001, workId: 'w-new-nature-of-maps' }]),
    ],
  },
};
