// Alexandria corpus — part 20: the manuscripts (her own work, ingested from git).
// Manuscript prose is markdown as it sits in the repository: *asterisks* mark italics.
import { P } from './00-meta.mjs';

const ch = (ms, n, title, part, words, status, lastEdited, summary, m, extra = {}) => ({
  id: `${ms}/${String(n).padStart(2, '0')}`, n, title, part, words, status, lastEdited, summary, m, ...extra,
});

// ══════════════════════════════════════════════════════════════════════════
// THE UNLIT COAST
// ══════════════════════════════════════════════════════════════════════════
const U = 'ms-unlit';
const unlit = {
  id: U,
  title: 'The Unlit Coast',
  kind: 'novel',
  status: 'in progress — Part Three stalled',
  started: '2019-10-21',
  words: 84210,
  targetWords: 105000,
  epigraph: { text: 'It is not down in any map; true places never are.', source: 'Herman Melville, Moby-Dick, ch. 12', workId: 'w-moby-dick' },
  premise: 'In 1857 an Admiralty surveyor is sent to fix the position of an island the chart marks “position doubtful”, and finds that the more exactly he measures it the less he is willing to draw.',
  synopsis: P`
Summer 1857. Aeneas Garrow, second master and assistant surveyor aboard the hired cutter Kittiwake, is sent to Trosay, an island nine leagues west of Lewis that the only existing chart shows as a dotted oval marked P.D. The Commissioners of Northern Lighthouses want a light on its western side; no tower can be sited on a rock whose position is a rumour. Garrow is to produce the fair sheet by the equinox and, for the Ordnance Survey, fill a Name Book with the island’s place-names and three authorities for each.

The islanders give him the names of the land readily. The names of the sea (the fishing marks, the rocks, the reef that breaks white off the western cliffs) they will not say afloat and are reluctant to see written. His informant and corrector is Marsaili MacLeod, the catechist’s niece, who reads English and whose brother drowned on that reef three years before. Commander Wybrow wants the white on the sheet filled, by eye if necessary. Garrow, who has seen the west side once for a quarter of an hour, cannot make himself draw what he has not measured, and cannot make himself leave it blank either, because a blank will be read as deep water.

Winter. The brig Agnes Rae of Greenock strikes the western reef in December on a night when no light could have been shown because none had been built. Nine are lost. The survey is finished in the spring under a different officer. The novel’s last movement, not yet written, concerns what Garrow puts on the sheet, what Marsaili puts in the Name Book, and the first lighting of the tower.
`,
  repo: {
    name: 'unlit-coast',
    path: '~/writing/unlit-coast',
    remote: 'git@codeberg.org:ivarley/unlit-coast.git',
    branch: 'main',
    branches: ['main', 'part-three-rewrite', 'present-tense-experiment (abandoned)'],
    commits: 612,
    firstCommit: '2019-10-21',
    lastCommit: '2026-12-11',
    ingested: '2025-03-02',
    lastSync: '2026-12-12T07:41:00',
    head: 'c41e9a7',
    recentCommits: [
      { hash: 'c41e9a7', date: '2026-12-11', message: 'ch20: the lens arrives in eleven crates. Still no keeper.' },
      { hash: '9b0d2f3', date: '2026-12-04', message: 'ch21: put the bracketed note back. It is the chapter until I have a chapter.' },
      { hash: '5e77a10', date: '2026-11-22', message: 'ch18: Agnes Rae — cut the masthead POV, nobody was up there' },
      { hash: 'e1f4c88', date: '2026-10-30', message: 'rename Ruairidh -> Tormod throughout (check 14, 19)' },
      { hash: '2aa9d61', date: '2026-09-16', message: 'ch12: she wrings the skirt. That was the missing thing.' },
      { hash: '7c3b5de', date: '2026-06-02', message: 'ch7: he does not light the lamp. Third time I have cut the lamp.' },
      { hash: 'e41c9d2', date: '2022-11-03', message: 'ch7 retitled: The Blank on the Sheet -> The White on the Sheet' },
      { hash: '0d8f6b4', date: '2021-02-14', message: 'ch7 first full draft, written in one go, do not touch' },
      { hash: 'a91b03c', date: '2019-10-21', message: 'init: an island that is on the chart and may not be there' },
    ],
    tree: [
      'README.md', 'notes/names.md', 'notes/timeline-1857.md', 'notes/hydrography.md', 'notes/gaelic-check-with-K.md',
      'part-1-the-fair-sheet/01-sailing-directions.md', 'part-1-the-fair-sheet/02-position-doubtful.md', 'part-1-the-fair-sheet/03-the-landing-place.md',
      'part-1-the-fair-sheet/04-bearings.md', 'part-1-the-fair-sheet/05-the-catechist.md', 'part-1-the-fair-sheet/06-the-name-book.md',
      'part-1-the-fair-sheet/07-the-white-on-the-sheet.md', 'part-1-the-fair-sheet/08-low-water-ordinary-springs.md',
      'part-2-names-for-the-sea/09-marks.md', 'part-2-names-for-the-sea/10-what-the-lead-brings-up.md', 'part-2-names-for-the-sea/11-salt-house.md',
      'part-2-names-for-the-sea/12-names-for-the-sea.md', 'part-2-names-for-the-sea/13-the-commanders-letter.md', 'part-2-names-for-the-sea/14-fog-signal.md',
      'part-2-names-for-the-sea/15-equinox.md', 'part-2-names-for-the-sea/16-vigia.md',
      'part-3-the-light/17-unlit.md', 'part-3-the-light/18-the-agnes-rae.md', 'part-3-the-light/19-nine-names.md', 'part-3-the-light/20-character-of-the-light.md',
      'part-3-the-light/21-the-page-for-december.md', 'part-3-the-light/22-the-fair-copy.md', 'part-3-the-light/23-notice-to-mariners.md', 'part-3-the-light/24-untitled.md',
    ],
  },
  parts: [
    { n: 1, title: 'The Fair Sheet', span: 'Summer 1857', status: 'revised' },
    { n: 2, title: 'Names for the Sea', span: 'Autumn 1857', status: 'drafted' },
    { n: 3, title: 'The Light', span: 'Winter 1857–58', status: 'stalled' },
  ],
  characters: [
    { id: 'c-garrow', name: 'Aeneas Garrow', role: 'protagonist', note: 'Thirty-one. Second master, assistant surveyor. A schoolmaster’s son from Montrose. Exact, slow to anger, afraid of being believed.' },
    { id: 'c-marsaili', name: 'Marsaili MacLeod', role: 'informant, corrector', note: 'Twenty-six. The catechist’s niece. Reads English; keeps the island’s only ledger. Will not say the sea-names afloat.' },
    { id: 'c-wybrow', name: 'Commander Hugh Wybrow, RN', role: 'antagonist of a kind', note: 'Fifty-four, dyspeptic, competent. Has drawn three coasts by eye and lost no ships by it. Wants the sheet finished.' },
    { id: 'c-leask', name: 'Dugald Leask', role: 'coxswain', note: 'An Orcadian. Has surveyed with three commanders. Takes his cap off to the fair sheet.' },
    { id: 'c-maccuish', name: 'Iain MacCuish', role: 'catechist, schoolmaster', note: 'The only man on Trosay with a clock. The Name Book’s first “authority” on every page.' },
    { id: 'c-tormod', name: 'Tormod MacLeod', role: 'the drowned brother', note: 'Lost on the western reef, 1854. Never appears. (Called Ruairidh in drafts before October 2026.)' },
    { id: 'c-eachann', name: 'Eachann Bàn', role: 'the oldest fisherman', note: 'Holds the marks: the alignments of hill and rock by which the grounds are found. Has never seen a chart and is not impressed by one.' },
    { id: 'c-flett', name: 'Peter Flett', role: 'ship’s boy', note: 'Fourteen. Carries the theodolite. Laughs at the wrong time.' },
    { id: 'c-syme', name: 'Mr Syme', role: 'foreman of works', note: 'The Lighthouse Board’s man, arriving in Part Three with a lens in eleven crates.' },
  ],
  motifs: ['blank', 'whiteness', 'doubt', 'surveying', 'names', 'sea-names', 'lighthouse', 'signal', 'wreck', 'unmapped', 'sounding', 'fog', 'islands', 'silence'],
  chapters: [
    ch(U, 1, 'Sailing Directions', 1, 3840, 'revised', '2025-11-08', 'Garrow reads everything the Admiralty knows about Trosay: one paragraph, three informants, none reliable.', ['doubt', 'unmapped', 'archive', 'islands'], {
      opening: P`
TROSAY, or Trosa (P.D.), is laid down by Mackenzie nine leagues W. by N. of Gallan Head, but his position is from a single bearing and cannot be depended on. It is described as a green island about two miles in length, north and south, of moderate height, the eastern side shelving, the western said to be steep-to and foul. No part of it has been examined. Vessels are cautioned.

That was the whole of it. Garrow had the paragraph by heart before they were out of the Sound of Mull, and by Ardnamurchan he had begun to dislike it, as one comes to dislike a man who answers every question in the same level voice. *It is described.* By whom? *Said to be.* He had gone through the Remark Books at the Hydrographic Office in the spring, eleven volumes of them, in a room in Whitehall that smelled of gum and coal, and had found that everything known to the Admiralty about the island came down in the end to three men. One was Mackenzie, eighty years dead. One was the master of a Hull whaler who had passed it in fog in 1819 and heard dogs. The third had signed himself only *a Gentleman of Stornoway* and had not been there at all, but had it from his boatman that the people of Trosay were tall, spoke a good Gaelic, and could not be got to say what lay on the west.
`,
    }),
    ch(U, 2, 'Position Doubtful', 1, 4210, 'revised', '2025-11-19', 'Wybrow unrolls the old chart on the skylight; the oval of dots; the crew’s joke.', ['doubt', 'blank', 'map-lie', 'unmapped'], {
      opening: P`
Wybrow had the old chart brought up and unrolled it on the skylight with a pistol on one corner and the sugar basin on another. It was the Admiralty's re-cut of Mackenzie, the Lewis sheet, soft as cloth at the folds. He put his finger down a hand's breadth west of Gallan Head, in open water, where there was a small oval drawn in dots and beside it the two letters.

—There, gentlemen. That is where we are bound, more or less. I say more or less on the best authority.

The oval was the only mark in that quarter of the sheet. East of it the Long Island was crowded with every loch and point the old man had been able to get a name for; west of it the engraver had been left with eight inches of sea without the least vestige of land or sounding, and had filled the worst of it with a compass rose. Leask looked at it for some time.

—Well, he said, it's a chart a man can understand.

Nobody laughed but the boy, who was new.
`,
    }),
    ch(U, 3, 'The Landing Place', 1, 3150, 'revised', '2025-12-02', 'First sight of the island; the east side, the two skerries, the people watching from the shingle without waving.', ['islands', 'threshold', 'silence']),
    ch(U, 4, 'Bearings', 1, 4480, 'revised', '2026-01-14', 'Setting up the base line and the theodolite stations. Garrow’s pleasure in the east side.', ['surveying', 'datum']),
    ch(U, 5, 'The Catechist', 1, 5020, 'revised', '2026-01-29', 'MacCuish’s house, the clock, evening worship; Marsaili reads Garrow’s instructions aloud in English and corrects one of them.', ['names', 'keeper', 'archive']),
    ch(U, 6, 'The Name Book', 1, 4760, 'revised', '2026-02-20', 'Five columns. Who counts as an authority. Marsaili entered as “resident”.', ['names', 'archive', 'surveying', 'namelessness'], {
      opening: P`
The book was ruled in five columns and he had been shown how to fill it at Southampton by a sapper corporal who did not think much of sailors. In the first went the name as it was to be engraved. In the second, the various ways it had been found spelled. In the third, the authorities for those spellings, by which was meant people: three for each name where three could be had, and they were to be persons of standing, a proprietor, a minister, a schoolmaster, a factor. In the fourth, the situation. In the fifth, a description of the object named, with any remarks on its meaning.

Trosay had no proprietor nearer than Edinburgh and no minister at all. The schoolmaster was MacCuish, who was also the catechist and the only man on the island with a clock. So the third column, on the first page and the second and every page after, said *Mr Iain MacCuish, Catechist*, and under that, because the rule was three, *Marsaili MacLeod*, and under that, for a long time, nothing. He did not know what to call her. *Crofter's daughter* was true of every woman there. In the end he wrote *resident*, and she, reading it upside down across the table, asked him what it meant, and when he told her she laughed, the first time he had heard her do it, and said that in that case the seals were authorities too.
`,
    }),
    ch(U, 7, 'The White on the Sheet', 1, 1512, 'revised', '2026-06-02', 'Garrow, alone with the fair sheet, is ordered to sketch the unobserved west side by eye. He rules the border instead.', ['blank', 'whiteness', 'map-lie', 'doubt', 'surveying', 'circle', 'fathers', 'silence'], {
      formerTitle: 'The Blank on the Sheet',
      text: P`
The paper had come from Maidstone in a tin tube, and since Oban it had lived under the bunk with the spare lead-lines, where the damp could reach it least. Double elephant, forty inches by twenty-seven. Garrow had stretched it himself on the first dry day in the sound, sponging the back, pasting the margins to the board, and watching it for an afternoon as it tightened and gave back the light of the skylight like a drumhead. Nobody aboard the *Kittiwake* was allowed to put a mug down on the chart table after that. Leask, who had surveyed with three commanders and feared none of them, took off his cap when he came below to look at it.

By the second week of July the east side of Trosay was in ink. It ran down the right of the sheet from the Rubha in the north to the two skerries off the landing place, every point fixed from the theodolite stations, every figure in the water a depth he had himself called for and heard called back. He liked that side. He could put a finger on any inch of it and say what he had been standing on when he drew it, and what the weather was.

The rest was pencil, and west of the ridge there was not even that. The island on his sheet stopped at its own spine. Beyond it the paper went on, clean, to the place where the border would be, and it was a great deal of paper. He had not noticed how much until the ink went on the other side and gave it something to be compared with.

He was grinding ink when Wybrow came down. It was past nine and he had not lit the lamp; in that latitude in July there was no need of one before eleven, and lamp-black got into everything. The Commander stood with his hands behind him and looked at the sheet for some time without speaking, as a man looks at a horse he has been asked to buy.

—You have left me a hole, Mr Garrow.

—The west side is not observed yet, sir. We have had four days out of nineteen that a boat could lie off it.

—I know what days we have had. Wybrow bent closer. He smelled of the peppermint he took for his stomach. —Mackenzie has a coast there.

—Mackenzie has a dotted line, sir. He drew it from the masthead of a revenue cutter at a distance of two leagues, and says as much in his remarks.

—He has a line. A master coming on that island from the westward in thick weather may steer by a doubtful line. He cannot steer by nothing at all. Wybrow straightened. —Captain Washington does not care for holes. He wrote to Otter about one in the Sound of Harris the size of a sixpence. I should not like to see what he writes about this.

Garrow said nothing. The ink was nearly the right black; he tried it on the edge of the slab with a fingertip.

—You were on the ridge Tuesday. You saw the west side.

—I saw it, sir. I did not measure it.

—Then you will sketch it in from what you saw, and hachure the high ground by eye, and we shall put *from a sketch survey* under the title and be honest men. I have done it on three coasts. Half the coast of China is drawn so.

When he had gone up Garrow sat with the pen in his hand and did not dip it.

It was true that he had seen the west side. On Tuesday he and the boy had carried the small theodolite up to the cairn, and for perhaps a quarter of an hour before the cloud came down he had looked over the back of the island at what was there. A slope of pale grass falling away much more steeply than on the east. A lochan with a shine on it. Then cliffs he could not see the faces of, only their edge, and beyond the edge, a long way down, the sea working white over something that lay out from the shore for half a mile or more. He had taken two angles to the northern end of that whiteness before it all closed in. Two angles to a thing that moved.

He could draw that. He knew how it was done. A pecked line for the coast, to show it was not fixed; a few soft strokes for the fall of the ground; a row of little crosses for the reef, and the word *breakers*. It would look like knowledge. From the far side of a table at the Hydrographic Office it would look very like the east side, only a little fainter, and in ten years when the copper was worn and re-cut the faintness would go, and the pecks would be joined up by an engraver in a hurry, and some master would come in from the westward in thick weather trusting to half a mile that Aeneas Garrow had judged with his eye in a quarter of an hour.

His father had kept a map of Africa on the schoolroom wall in Montrose, an old one, the gift of a minister long dead. It had a lake in the middle shaped like a kidney, out of which the Nile ran one way and the Congo another, and the names of kingdoms lettered large across the parts between, and near the bottom an elephant. Every boy who went through that room learned those kingdoms and could point to them with the cane. When the newer maps came, with nothing in the middle at all, only the bare paper and a river or two feeling its way in from the edge, his father had been angry, as if something had been taken from him. He said that a map with nothing on it taught nothing. He went on using the old one.

Garrow put down the pen and wiped his fingers and laid them, clean, on the unmarked part of the sheet.

There were, he thought, three whites on a chart, and the trouble was that they were the same white. There was the white of the sea where it had been sounded, which was not empty, since it carried its figures, eleven, fourteen, nine and a half, like a field carrying sheep. There was the white inside a coast that had been walked round and not across, which meant only *we did not need to go there*. And there was this, which meant nothing yet. It was simply the paper. It was what he had sponged and stretched in June. Nobody at Maidstone had intended it to say anything.

But it would be read. That was what Wybrow understood and he had been slow to. A master did not look at white paper on a chart and think *paper*. He thought *deep water*, or he thought *nothing to fear*, and he stood on. The white would be taken for a statement whatever Garrow meant by it, and so he was answerable for it, as much as for any line. More; a line at least showed where a man had been wrong.

The skylight had gone the colour of a mussel shell. Up on deck somebody laughed and was hushed, and under that, from the shore, he could hear the people at the evening worship in MacCuish's house, the one voice giving out the line and the others coming in after it, slow, all on different notes, like a swell coming in round both sides of a rock. They had been singing so before Mackenzie's cutter stood by. They knew what was on the west side. They had a name for every stone of it, and for the thing that broke white, and they had not been asked.

He thought of the hand that would engrave this, in a room in London, an honest man with a burin who had never seen a tide run. Whatever was on the sheet he would cut, and whatever was not he would leave, and the copper would hold both alike.

He picked up the ruling pen instead of the crowquill, set it to the width of a hair, and charged it. The border, at least, he was sure of. Fifty-eight degrees and eleven minutes at the bottom, twenty-four at the top; he had observed those himself, on the beach, with the artificial horizon trembling in its trough of mercury every time the boy breathed. He laid the steel straight-edge down the left of the sheet, a long way out in the white, held his breath as he had on the beach, and drew the line that said the chart ended here. Then the top. Then the bottom, to meet them.

It made things worse. He saw that as soon as the ink took. Before, the paper had merely gone on to its edge, as paper does. Now the white was inside something. It had a frame around it and it was plainly part of the picture: a tract as big as the island again, ruled off and presented, with nothing in it.

He sat and looked at it while the ink dried. He did not sand it; sand scratched. On deck the watch was changed. The worship on shore finished, the way it always did, without his being able to tell which line had been the last.

At some point he found he had taken a soft pencil and was holding it over the place, a little west of the ridge, where the lochan would be. One small oval. He had seen it; there had been a shine on it. He held the pencil there until his wrist ached, and then he put it back in the tray with the others and pinned the tissue down over the whole sheet, east and west together, and went up to see what the night was doing.
`,
    }),
    ch(U, 8, 'Low Water Ordinary Springs', 1, 3900, 'revised', '2026-03-11', 'The tide pole on the landing rock. Choosing the level from which every depth on the chart will be counted.', ['datum', 'tide', 'sounding', 'threshold']),
    ch(U, 9, 'Marks', 2, 4300, 'revised', '2026-04-06', 'Eachann Bàn takes Garrow to the fishing grounds by lining up a hill and a stone. A survey older than his.', ['surveying', 'sea-names', 'names', 'memory-art']),
    ch(U, 10, 'What the Lead Brings Up', 2, 3650, 'drafted', '2025-08-17', 'Arming the lead with tallow to see what the bottom is made of: shell, sand, once a child’s tooth.', ['sounding', 'preservation', 'ruin']),
    ch(U, 11, 'Salt House', 2, 4120, 'drafted', '2025-09-03', 'The curing shed. Marsaili’s hands. What the island sends out (ling, in salt) and what it gets back.', ['salt', 'preservation', 'keeper']),
    ch(U, 12, 'Names for the Sea', 2, 5300, 'revised', '2026-09-16', 'In the boat she will not name the rock. On the shingle she will. The name that is not for the book.', ['sea-names', 'names', 'silence', 'drowning', 'threshold'], {
      opening: P`
She would not say it in the boat. He had asked her the name of the rock twice, pointing, and both times she had looked past his hand at the water and begun to talk about something else, the price the curers were giving at Stornoway, a cousin's marriage. Leask, at the tiller, kept his eyes on the luff of the sail and his face shut. It was not until they had grounded and the boy had carried the lead-line up the shingle that she turned to him, with her feet on dry stones, and said the word quite readily, as if he had only that moment asked.

—You could have told me out there. I had the book open.

—Out there it has another name.

—Then give me that one.

—That one is not for the book. She was wringing the hem of her skirt, twisting the salt water out of it in a rope. —On land he is a rock and you may call him what you like. On the sea you do not call him. You say *the old man*, or *himself*, or you say nothing and keep him on your right hand. My brother named the minister once at the lines, by his right name, in a flat calm. They put him ashore on the first skerry and made him turn round three times before they would take him off.

—And the fish came back.

—The fish had never gone. She looked at him with some pity. —It was not for the fish.
`,
    }),
    ch(U, 13, 'The Commander’s Letter', 2, 3870, 'drafted', '2025-09-28', 'Wybrow writes to the Hydrographer explaining the delay. We read the letter; then the three drafts he burned.', ['archive', 'doubt', 'map-lie']),
    ch(U, 14, 'Fog Signal', 2, 2400, 'drafted', '2025-10-12', 'Two days of fog at the western station. Nothing is seen. The chapter is all sound: the lead, the surf, a bell on the cutter.', ['fog', 'signal', 'silence', 'whiteness', 'blank']),
    ch(U, 15, 'Equinox', 2, 4050, 'drafted', '2025-10-30', 'The deadline passes. The sheet goes south with the west side blank and a covering note.', ['tide', 'blank', 'doubt']),
    ch(U, 16, 'Vigia', 2, 3720, 'drafted', '2025-11-02', 'Garrow dreams the reef. Marsaili tells him what it is called on land; he writes it in pencil.', ['doubt', 'sea-names', 'wreck', 'names']),
    ch(U, 17, 'Unlit', 3, 4600, 'drafted', '2026-07-19', 'November. Garrow winters on the island with the List of Lights. A coast learned by its lit places and the stretches between.', ['lighthouse', 'signal', 'light', 'archive', 'silence'], {
      opening: P`
In the Admiralty List of Lights for that year the coasts of Great Britain take up forty-one pages. Each light has a line. The line gives its name, its position, whether it is fixed or revolving or flashing and at what interval, its colour, its height above high water, the distance in miles at which it may be seen in clear weather from the deck of a ship, and the year it was first shown. Garrow had the book open on his knee in the cabin through most of November, when there was nothing else to read, and he came to know it as other men know the Psalms. Skerryvore, revolving, bright every minute, a hundred and fifty feet, eighteen miles, 1844. Barra Head, six hundred and eighty feet, the highest in the kingdom. The Butt was not built. Between Barra Head and Cape Wrath on the outer side there was no line at all.

It was a curious way to learn a coast, by its lit places. He found that he could shut the book and see it: not the land, which the List did not concern itself with, but a string of points each going about its particular business in the dark, this one steady, that one counting, with the long unpunctuated stretches between them where a ship was on her own. The clerks had a word for those stretches. They did not call them dark, or dangerous, or wild. In the returns that went up to the Board they were described, correctly, as *unlit*.
`,
    }),
    ch(U, 18, 'The Agnes Rae', 3, 5150, 'drafted', '2026-11-22', 'The brig strikes the western reef on the night of 11 December. Told from the shore, where nothing can be done.', ['wreck', 'drowning', 'blank', 'threshold']),
    ch(U, 19, 'Nine Names', 3, 2300, 'drafted', '2026-08-30', 'The dead are brought to the salt house. Marsaili writes the names that are known in her ledger; four are not known.', ['namelessness', 'names', 'salt', 'archive', 'drowning']),
    ch(U, 20, 'Character of the Light', 3, 3300, 'stalled', '2026-12-11', 'Syme arrives with the lens. The Board must decide the light’s character: what it will say, and how often.', ['lighthouse', 'signal', 'light', 'keeper']),
    ch(U, 21, 'The Page for December', 3, 212, 'stalled', '2026-12-04', 'The keeper’s monthly return. A form, and a bracketed note from the author where the chapter should be.', ['archive', 'blank', 'keeper', 'silence'], {
      opening: P`
The keeper's Return for the month is a printed form. Down the left are the days, one to thirty-one. Across the top: *Wind. Weather. Barometer. Time of lighting. Time of extinguishing. Oil consumed. Remarks.* It is to be filled each morning in ink and signed on the last day and sent by the first boat.

[I have this page. I have had it since March. Every version in which somebody fills it in is false and every version in which nobody does is a trick. — I.V.]
`,
    }),
    ch(U, 22, 'The Fair Copy', 3, 1180, 'stalled', '2026-05-09', 'What Garrow finally puts on the west side. Three attempts in the repository; all reverted.', ['blank', 'map-lie', 'doubt', 'palimpsest']),
    ch(U, 23, 'Notice to Mariners', 3, 640, 'drafted', '2026-02-02', 'The official notice of the new light, in the Board’s own prose. The only chapter she has never revised.', ['signal', 'lighthouse', 'archive']),
    ch(U, 24, '(untitled)', 3, 0, 'unwritten', null, 'The first lighting. She knows the last sentence and nothing before it.', ['light', 'lighthouse', 'silence']),
  ],
};

// ══════════════════════════════════════════════════════════════════════════
// DATUM
// ══════════════════════════════════════════════════════════════════════════
const D = 'ms-datum';
const datum = {
  id: D,
  title: 'Datum',
  kind: 'novel',
  status: 'resumed 2025 after seven years — Part Three stalled',
  started: '2015-02-08',
  words: 58830,
  targetWords: 80000,
  epigraph: { text: 'Who hath laid the measures thereof, if thou knowest? or who hath stretched the line upon it?', source: 'Job 38:5', workId: 'w-kjv' },
  premise: 'A paper conservator clearing her dead father’s house in a sinking Cheshire salt town finds thirty-one years of his levelling books, and a mother who no longer knows how high up she is.',
  synopsis: P`
February 2019. Hanna Ormerod, forty-four, a paper conservator in Manchester, comes home to Overwich to clear the house after her father’s death. Len Ormerod spent thirty-one years levelling the town for the Brine Board: twice a year, kerb by kerb, measuring how far the ground had sunk since last time. The house is a timber frame on jacks. Her mother Wanda, who came from the salt town of Bochnia in 1962, is in it, and is forgetting.

In a wine box in the loft are the level books, 1961 to 1991. Hanna, who can read any document for its condition and none for its meaning, teaches herself to read them. She learns that the benchmark on the parish church was itself sinking, so that every survey had to begin on a hill six miles off and walk the height in. She learns that her father went on entering a gatepost for eight years after it had gone under the lake. And she finds, in the book for 1987, that the autumn round stops on 14 October with the columns ruled and nothing in them.

The second half, part drafted and part stalled, follows Hanna’s attempt to find out what happened that autumn from Colin Dutton, who once held the staff, while her mother’s English thins and her Polish returns. The intended ending is a levelling: Hanna and Dutton carrying the height in from Kelsall one last time, to the house.
`,
  repo: {
    name: 'datum',
    path: '~/writing/datum',
    remote: 'git@codeberg.org:ivarley/datum.git',
    branch: 'main',
    branches: ['main', 'third-person (abandoned 2017)', 'part-three'],
    commits: 388,
    firstCommit: '2015-02-08',
    lastCommit: '2026-11-29',
    ingested: '2025-03-02',
    lastSync: '2026-12-12T07:41:00',
    head: '3f9a6e2',
    recentCommits: [
      { hash: '3f9a6e2', date: '2026-11-29', message: 'ch15: she calls the kettle "the one that shouts". keep.' },
      { hash: 'b77c014', date: '2026-10-05', message: 'ch13: 1987 again. Fourth attempt. Dutton won’t talk and neither will I.' },
      { hash: '81d2e5a', date: '2026-04-18', message: 'ch3: cut 400 words of explanation. He ticked anyway. That is the chapter.' },
      { hash: 'aa41f90', date: '2025-06-21', message: 'back. Reading the whole thing aloud. Part One survives.' },
      { hash: '6c0be33', date: '2018-11-12', message: 'can’t. parking this.' },
      { hash: 'd3e8f17', date: '2016-09-30', message: 'ch6: used his actual remark from the 1968 book. Not sure I am allowed.' },
      { hash: '19ac5b2', date: '2016-03-02', message: 'no changes. committing so there is a commit this week.' },
      { hash: 'f02b7a8', date: '2015-02-08', message: 'init. A house that can be lifted.' },
    ],
    tree: [
      'README.md', 'notes/levelling-how-it-works.md', 'notes/dad-books-transcribed/1968.md', 'notes/dad-books-transcribed/1974.md', 'notes/polish-check.md',
      'one-back-sight/01-the-house-on-jacks.md', 'one-back-sight/02-probate.md', 'one-back-sight/03-levels.md', 'one-back-sight/04-mrs-leftwich.md',
      'one-back-sight/05-foxing.md', 'one-back-sight/06-not-to-be-relied-on.md',
      'two-intermediate/07-kelsall.md', 'two-intermediate/08-the-staff-boy.md', 'two-intermediate/09-brine.md', 'two-intermediate/10-lucy-says.md',
      'two-intermediate/11-the-flash.md', 'two-intermediate/12-bochnia.md',
      'three-fore-sight/13-autumn-1987.md', 'three-fore-sight/14-the-lifting.md', 'three-fore-sight/15-what-she-calls-things.md',
      'three-fore-sight/16-closing-error.md', 'three-fore-sight/17-newlyn.md', 'three-fore-sight/18-untitled.md',
    ],
  },
  parts: [
    { n: 1, title: 'Back Sight', span: 'February 2019', status: 'revised' },
    { n: 2, title: 'Intermediate', span: 'March–June 2019', status: 'drafted' },
    { n: 3, title: 'Fore Sight', span: 'Autumn 2019', status: 'stalled' },
  ],
  characters: [
    { id: 'c-hanna', name: 'Hanna Ormerod', role: 'narrator', note: 'Born 1974. Paper conservator. Reads documents for their condition, not their content; says so before anyone else can.' },
    { id: 'c-len', name: 'Leonard (Len) Ormerod', role: 'the father', note: '1937–2018. Levelling surveyor, Overwich Brine Board, 1961–91. Present only as handwriting.' },
    { id: 'c-wanda', name: 'Wanda Ormerod (née Kurek)', role: 'the mother', note: 'Born 1941, Bochnia. Pickles everything. Losing English nouns first; calls the kettle “the one that shouts”.' },
    { id: 'c-lucy', name: 'Lucy Ormerod', role: 'the sister', note: 'A pharmacist. Corrects their mother every time. The two sisters are never in a room together until chapter 14.' },
    { id: 'c-leftwich', name: 'Mrs Leftwich', role: 'neighbour', note: 'Ninety-one. Her yard is under the north end of the flash. Bears no grudge; has the compensation cheque framed.' },
    { id: 'c-dutton', name: 'Colin Dutton', role: 'the staff boy', note: 'Held the levelling staff for Len from 1982 to 1988. Now sixty. Knows what happened on 14 October 1987.' },
    { id: 'c-farrar', name: 'Dr Farrar', role: 'Hanna’s head of department', note: 'Appears only in remembered appraisals.' },
  ],
  motifs: ['datum', 'subsidence', 'fathers', 'mothers', 'salt', 'surveying', 'archive', 'forgetting', 'preservation', 'palimpsest', 'names', 'keeper'],
  chapters: [
    ch(D, 1, 'The House on Jacks', 1, 3300, 'revised', '2025-07-02', 'The house can be lifted. Overwich, the sinking town, in three paragraphs.', ['subsidence', 'salt', 'mothers', 'fathers'], {
      opening: P`
The house I grew up in can be lifted. I say this to people and they hear a metaphor, so I have learned to say it slowly. It is a timber frame, bolted, sitting on a ring beam of pitch pine, and under the ring beam at eight points there are iron shoes made to take a screw jack. When the street went down, which it did, about an inch a year when I was small, a man came from the Board with a lorry and six jacks and a spirit level as long as a door, and in the course of a morning he wound us back up. You could stay in if you liked. My mother did, the first time, and said afterwards it was like being a cake.

All the old part of Overwich is built that way. The bank, the library, the Bull's Head, the Salt Union offices that are now a vape shop: black and white, pegged oak, and every one of them standing on its toes. It looks Tudor and it is all 1890s, put up after the big collapses, when the town understood it could have brick or it could have a future. The brine had been pumped out from under it for two hundred years and what was left was holding the place up roughly as well as the holes hold up a sponge.

My father's job was to say how fast. My mother's, as she saw it, was to keep the pictures straight.
`,
    }),
    ch(D, 2, 'Probate', 1, 2900, 'revised', '2025-07-09', 'Lucy has a list. The solicitor wants a valuation of a house whose height above sea level is in dispute.', ['archive', 'fathers']),
    ch(D, 3, 'Levels', 1, 1349, 'revised', '2026-04-18', 'Hanna finds the thirty-one level books under the water tank and works out what her father actually measured. Her mother asks how high they are.', ['datum', 'fathers', 'archive', 'surveying', 'subsidence', 'mothers', 'forgetting'], {
      text: P`
There were thirty-one of them, in a wine box, under the water tank. Red cloth covers gone pink at the spine, a loop for a pencil, CHARTWELL 2426 LEVEL on the front and under it in my father's capitals OVERWICH and a year. He had put them in order. Of course he had. 1961 was at the left-hand end and 1991 at the right, and when I tilted the box they all leaned together like people on a bus.

I took out 1974 because it was the year I was born and sat down on the boards with my back against the tank, which was warm.

I should say that I can read almost any document for its condition. Give me a page and I will tell you what the ink is and whether it is eating the paper, where the sheet has been wet, which corner the mice had. It is what I am paid for. What I am not good at, and Dr Farrar has said so in two appraisals, is reading documents for what they say. I get interested in the foxing. So it was some minutes before I looked past the pencil (a 4H, kept sharp, hardly any graphite on the page at all, it was more like a scratch that happened to be grey) and saw that every page was the same page.

Six columns, ruled in red and blue. *Back sight. Inter. Fore sight. Rise. Fall. Reduced level.* A wide seventh for *Remarks*. Down the columns went numbers to three places of decimals, my father's sevens with their continental crossbars that he got from my mother, and in the remarks, things like *kerb o/s No. 14*, and *step, Bull's Head*, and *TBM nail in gatepost, Leftwich's yard*. At the bottom of each page he had added up three columns, and written the three totals, and under them a tick.

It is a strange thing to find thirty-one years of your father's ticks.

I knew what he did. Everyone in Overwich knew what he did; he was the man with the tripod. Twice a year, spring and autumn, he walked the town with a level and a boy to hold the staff, and wherever the Board had an interest he found out how high the ground was, and the next time he found out again. The difference was what the Board paid on, if it paid. Mrs Leftwich's yard went down eleven inches in the time I was at primary school. I remember that because he said it at tea, eleven inches, as you might say of a child that it was shooting up.

What I had not understood, until I sat there and made myself follow one line of 1974 across the page with a fingernail, was that he had never once measured how high anything was. The instrument can't. All a level can tell you is that this place is so much above or below that place; you look back at where you have been, and forward at where you are going, and you write down the difference. *Rise* or *fall*. Then you pick up the tripod and what was forward becomes back. He went all round the town like that, from kerb to step to gatepost, carrying a height with him the way you'd carry a full cup, and everything depended on the first place of all, the one he had started from, being where it was supposed to be.

In 1961, in the first book, the first place was the church. *OBM St Chad's, SW buttress. 102.57.* That was feet. He went metric in 1970 and wrote METRIC on the cover of that year's book and underlined it twice, as if the book might forget.

I went and looked at it the next day. It is still there: a horizontal cut in the sandstone about knee height with an arrow under it pointing up, the Ordnance Survey's mark, as neat as a hallmark. Somebody chiselled that in eighteen-something and from then on it was a fact. A hundred and two point five seven feet above the mean level of the sea at Newlyn, which is in Cornwall, where between 1915 and 1921 somebody else watched a tide gauge for six years and took the average. I looked that up. My father would have known it without looking it up, the way he knew his blood group.

But St Chad's is in Overwich. St Chad's is on the same salt as everything else. In the box, in 1961, in the first book, in the remarks column against the first number, my father, who was then twenty-four and had been in the job five weeks, had written in his scratch of a pencil: *Not to be relied on.*

After that the books begin somewhere else. From 1962 the first line is *FBM Kelsall*, and a different number, and Kelsall is six miles away up on the sandstone ridge where nobody has ever pumped anything. Six miles. Twice a year, before he could measure one kerb in Overwich, he had to start from a brass bolt in a field on Kelsall hill and bring the height down into the town on foot, three hundred sights or so, back, fore, back, fore, to prove how far the church had sunk since last time. Only then could he begin. The first forty pages of every book are just that. They are him walking in from solid ground.

I don't know why this got to me as it did. I think it was the sum at the bottom of each page, the tick. The check on a page of levels is simple arithmetic, he showed me once: the back sights minus the fore sights must equal the rises minus the falls must equal the last level minus the first. If the three agree, you tick. All it proves is that you have not made a slip in your subtraction. It says nothing about whether you read the staff right, or whether the boy was holding it straight, or whether Kelsall hill is where God left it. He knew that. He ticked anyway, every page, five or six thousand ticks, small and exact and all leaning the same way.

‘What are you doing up here?’

My mother had come up the loft ladder, which she is not supposed to do, and was standing with her head and shoulders through the hatch, like a swimmer.

‘Looking at Dad's books.’

‘Those.’ She looked at the box without interest. ‘He is out with them now. He'll want his tea at five.’

It was February and he had been dead since November. I have learned not to say so. Lucy says so every time, gently, as she would correct a child's grammar, and every time my mother hears it new, and I cannot see what is gained. So I said five was fine, and she nodded, and went on standing in the hatch, looking round at the rafters.

‘This is high,’ she said. ‘Are we high up?’

‘It's the loft, Mama.’

‘I know it's the *loft*.’ She was offended. Then, in the reasonable voice she used to use on the telephone to the Board when he was late: ‘I am asking how high.’

I had 1974 open on my knee. I could have told her to the millimetre how high Mrs Leftwich's gatepost had been on the ninth of April that year, relative to a bolt in a field. I could not have told her how high we were. Nobody had ever taken a sight on our house. It was not the sort of thing he would have put in for.

‘Quite high,’ I said.

‘I thought so.’ She seemed satisfied. She began to go down, feeling for each rung with a slippered foot, and I put the book back in its place in the box, between 1973 and 1975, and went to hold the ladder.
`,
    }),
    ch(D, 4, 'Mrs Leftwich', 1, 3700, 'revised', '2025-07-20', 'Next door. Eleven inches in six years, and a compensation cheque framed over the fire.', ['subsidence', 'palimpsest', 'keeper']),
    ch(D, 5, 'Foxing', 1, 4100, 'revised', '2025-08-01', 'Hanna’s work: what salt does to paper, what damp does to iron-gall ink. She treats the 1961 book as an object so as not to read it.', ['preservation', 'salt', 'archive', 'forgetting']),
    ch(D, 6, 'Not to Be Relied On', 1, 3450, 'revised', '2025-08-14', 'The church benchmark. Len at twenty-four, five weeks in the job, discovering that the fixed point moves.', ['datum', 'doubt', 'fathers', 'subsidence']),
    ch(D, 7, 'Kelsall', 2, 4800, 'drafted', '2025-09-10', 'She drives up to the ridge and finds the fundamental bench mark in a field of sheep. Solid ground, and how little of it there is.', ['datum', 'surveying', 'fathers']),
    ch(D, 8, 'The Staff Boy', 2, 3900, 'drafted', '2025-10-04', 'Colin Dutton, now sixty, in a bungalow in Winsford. What it was to hold the staff: you were the thing being read.', ['surveying', 'keeper', 'silence']),
    ch(D, 9, 'Brine', 2, 3200, 'drafted', '2025-10-19', 'Wanda’s crock, topped up every year since 1963 and never emptied.', ['salt', 'preservation', 'mothers', 'memory-art'], {
      opening: P`
My mother pickled. I don't mean that she made pickles, though she did; I mean it was the verb she lived in. Cucumbers went down in September in the big stoneware crock with dill heads and horseradish leaf and garlic and a few oak leaves from the churchyard, and for three weeks the back kitchen smelled like the inside of a barrel. Cabbage, with a plate and a boiled stone to hold it under. Mushrooms. Herring, which came salted already from a man in Warrington and had to be soaked back overnight before she would salt them again her own way. She had a hydrometer for none of this. She put an egg in the water, and added salt until the egg came up and showed a patch the size of a ten-pence piece, and that was brine.

She was from Bochnia, where they have been taking salt out of the ground since the thirteenth century, and she had married a man whose work was measuring what happens when you take too much. They found this less remarkable than everyone else did. ‘Salt is everywhere,’ she said, when I asked. ‘You may as well be surprised we both had feet.’

What I notice now is that she never once threw the brine away. The crock was topped up, year on year. Some of the water in it must have been older than me.
`,
    }),
    ch(D, 10, 'Lucy Says', 2, 2700, 'drafted', '2025-11-01', 'A chapter of telephone calls. Lucy’s corrections; Hanna’s agreements; which is the kinder lie.', ['mothers', 'forgetting', 'names']),
    ch(D, 11, 'The Flash', 2, 4300, 'drafted', '2025-11-23', 'The lake that used not to be there. The gatepost entered every year after it went under, with the level column left empty.', ['palimpsest', 'subsidence', 'archive', 'silence', 'blank'], {
      opening: P`
A flash is a lake that used not to be there. It is a Cheshire word and I had it before I had *pond*. You get one where the ground over a brine run has gone down far enough to meet the water table, and it goes on getting bigger for as long as the ground goes on going down, and it has no stream in and no stream out. Ours is called Leftwich's Flash after the family whose yard is under the north end. It is forty acres now. There are coots on it and a sailing club, and on still days, about thirty yards out from the hide, you can see the top of a gatepost.

My father had a number for that gatepost. I found it in 1974, in the remarks, *TBM nail in gatepost, Leftwich's yard*, and I found it again in every book after, spring and autumn, the reduced level a little less each time. Then in the autumn of 1983 there is a line through the entry and beside it one word. He did not write *lost* or *flooded*. He wrote *submerged*, which is a surveyor's word for it, exact, and went on to the next kerb. But he kept the line in the book. Every year after that, down to 1991, the gatepost has its row, and the row is ruled through, and the level column is left empty.
`,
    }),
    ch(D, 12, 'Bochnia', 2, 5100, 'drafted', '2026-01-12', 'Wanda’s town: a salt mine with a chapel in it, and a lake you cross by boat four hundred feet down. Told in her words, as far as Hanna can reconstruct them.', ['salt', 'mothers', 'memory-art', 'sounding']),
    ch(D, 13, 'Autumn 1987', 3, 1100, 'stalled', '2026-10-05', 'The book for 1987. The autumn round stops on 14 October; the remaining pages are ruled and empty.', ['blank', 'archive', 'silence', 'fathers', 'doubt']),
    ch(D, 14, 'The Lifting', 3, 2400, 'stalled', '2026-03-22', 'The house is jacked for the last time before sale. Both sisters inside. Wanda remembers being a cake.', ['subsidence', 'mothers', 'keeper']),
    ch(D, 15, 'What She Calls Things', 3, 2000, 'drafted', '2026-11-29', 'A list. The kettle is “the one that shouts”. The level books are “his walks”.', ['names', 'forgetting', 'mothers', 'sea-names']),
    ch(D, 16, 'Closing Error', 3, 600, 'stalled', '2026-02-27', 'When a round of levels returns to its start, the difference between where you began and where you arrive is the closing error. Notes toward an ending.', ['datum', 'doubt', 'circle']),
    ch(D, 17, 'Newlyn', 3, 0, 'unwritten', null, 'Hanna goes to see the tide gauge. Notes only.', ['datum', 'tide', 'threshold']),
    ch(D, 18, '(untitled)', 3, 0, 'unwritten', null, 'The levelling: carrying the height in from Kelsall to the house.', ['datum', 'fathers', 'surveying']),
  ],
};

// ══════════════════════════════════════════════════════════════════════════
// EXISTENCE DOUBTFUL (essays)
// ══════════════════════════════════════════════════════════════════════════
const E = 'ms-doubtful';
const doubtful = {
  id: E,
  title: 'Existence Doubtful',
  subtitle: 'Essays on Charts, Salt and the Record',
  kind: 'essays',
  status: 'under contract — due March 2027',
  started: '2017-05-14',
  words: 41300,
  targetWords: 60000,
  epigraph: { text: 'What song the Syrens sang, or what name Achilles assumed when he hid himself among women, though puzzling questions, are not beyond all conjecture.', source: 'Sir Thomas Browne, Hydriotaphia, ch. V', workId: 'w-urn-burial' },
  premise: 'Eleven essays on what records leave out and how they admit it: phantom reefs, blank maps, Lot’s wife, lighthouse logs, a mother’s shelf-list.',
  synopsis: P`
A collection organised around the hydrographer’s abbreviation E.D., “existence doubtful”: the mark for a danger that has been reported, cannot be confirmed and cannot be disproved. The essays move from charts (the title piece; “The Whiteness of the Chart”, on Melville and the blank interior of d’Anville’s Africa) through salt (“Lot’s Wife”; “The Men Who Know Not the Sea”) to commentary and memory (“A Gloss on Glossing”; “Against the Memory Palace”), and end, if the last three can be written, at home: the datum at Newlyn, her father’s field books, her mother’s names for things.

Four have been published in The Causeway Review. Dervla Quigg wants the last three and has said the book does not exist without them.
`,
  repo: {
    name: 'existence-doubtful',
    path: '~/writing/existence-doubtful',
    remote: 'git@codeberg.org:ivarley/existence-doubtful.git',
    branch: 'main',
    branches: ['main', 'causeway-edits'],
    commits: 241,
    firstCommit: '2017-05-14',
    lastCommit: '2026-12-08',
    ingested: '2025-03-02',
    lastSync: '2026-12-12T07:41:00',
    head: 'd90a44b',
    recentCommits: [
      { hash: 'd90a44b', date: '2026-12-08', message: 'gloss: the glossator "has started to want something" — yes, keep' },
      { hash: '4be1c6f', date: '2026-11-10', message: 'memory palace: restore the paragraph about the labels on the cupboards. I took it out for the wrong reason.' },
      { hash: '77f3a29', date: '2026-08-14', message: 'keepers: mum’s accession register, first pass. E.D.' },
      { hash: '20c8d15', date: '2026-03-30', message: 'order of essays, v6. Datum still last. Still not written.' },
      { hash: 'c5a7e02', date: '2021-06-18', message: 'existence doubtful: final for Causeway. Tobias read it. One correction (sable, not camel).' },
      { hash: '31e9b7d', date: '2017-05-14', message: 'init: notes on vigias' },
    ],
    tree: [
      'README.md', 'ORDER.md', 'notes/vigias.md', 'notes/danville.md', 'notes/sirens-file.md',
      '01-existence-doubtful.md', '02-the-whiteness-of-the-chart.md', '03-snow-blind.md', '04-lots-wife.md', '05-a-gloss-on-glossing.md',
      '06-against-the-memory-palace.md', '07-keepers.md', '08-the-men-who-know-not-the-sea.md', '09-datum.md', '10-on-being-called.md', '11-subsidence.md',
    ],
  },
  parts: [
    { n: 1, title: 'Charts', span: 'essays 1–3', status: 'revised' },
    { n: 2, title: 'Salt and the Margin', span: 'essays 4–8', status: 'drafted' },
    { n: 3, title: 'Home', span: 'essays 9–11', status: 'stalled' },
  ],
  characters: [],
  motifs: ['doubt', 'blank', 'whiteness', 'salt', 'gloss', 'memory-art', 'forgetting', 'keeper', 'names', 'datum', 'archive', 'map-lie'],
  chapters: [
    ch(E, 1, 'Existence Doubtful', 1, 1401, 'revised', '2021-06-18', 'On vigias, Sandy Island, a cancelled chart, and the clerical labour of writing doubt down at its right size.', ['doubt', 'map-lie', 'blank', 'archive', 'keeper', 'namelessness'], {
      published: 'The Causeway Review, no. 14 (Autumn 2021)',
      text: P`
On the wall above my desk there is a chart of a part of the South Pacific that I have never visited and do not expect to. It was given to me by a friend who spent thirty-nine years compiling such things for the Hydrographic Office at Taunton, and it is stamped CANCELLED across the title in violet ink, which is how he was allowed to take it home. Almost all of it is water. The paper is the cream of old piano keys, and over it at wide intervals run the soundings, small upright figures in fathoms, each one a place where somebody once stopped a ship and let down a line. They follow the tracks of the vessels that took them, so that the ocean appears to be crossed by faint dotted roads with nothing on either side.

In the lower left-hand quarter, a long way from any of these roads, there is a little ring of dots about the size of a lentil. Beside it, in the slanting hairline italic that the Admiralty reserved for things under the sea, are a name, a date, and two letters. *Ardent Breakers (1864). E.D.*

E.D. stands for *existence doubtful*. It is one of a small family. P.D. is *position doubtful*: the thing is there, but perhaps not here. P.A. is *position approximate*, which is less alarming. S.D., beside a depth, is *sounding doubtful*. *Rep.*, with a year, means only that someone reported it, and that the Office is passing the report on without comment, in the manner of a person repeating gossip while examining their nails. And there is the old word for the whole class of such objects, which sailors had from the Spanish or the Portuguese and which the manuals kept for a century and a half: a *vigia*. It means a lookout, a watch. On a chart it meant a rock, shoal or patch of broken water that some master, some night, was sure he saw, and that nobody has been able to find since.

I have been collecting these for some years and I should like to say why, because I do not think it is quite the reason people assume. People assume I like phantom islands. I do, of course; everybody does. I like the Aurora Islands, which were fixed with great care by a Spanish corvette in 1794 and thereafter declined to be seen. I like Sandy Island best of all, which lay in the Coral Sea west of New Caledonia on the authority of a whaling ship called the *Velocity*, which reported it in 1876. It was fifteen miles long. The French took it off their charts in the 1970s, but it survived elsewhere, migrating from paper into the digital coastline databases and from there into the maps on everybody's telephone, where it appeared as a dark, slightly smudged lozenge, until in November 2012 a ship full of Australian geologists who had noticed that their charts disagreed went and looked. They sailed straight through it. The echo sounder gave more than thirteen hundred metres. The newspapers called it an undiscovery, and for once the newspapers had the better word.

That is a good story, and what is good about it is its comedy: the big confident shape, the embarrassment. But Sandy Island was never marked E.D. Its outline was drawn firm. It was an error, and an error is a simpler thing than a doubt. What holds me at the lentil-sized ring on my wall is that the chart knows. It is the only kind of document I can think of that has a formal, agreed, typographically distinct way of saying: *we were told this, we have not been able to confirm it, we have not been able to refute it either, and we are not going to pretend.*

My friend explained to me once why a vigia is so hard to kill. To put a danger on the chart takes one frightened man and a letter. To take it off, you must prove a negative over open sea, which means sending a ship, in good weather, to run lines of soundings back and forth across the position and for some miles around it, in case the frightened man's longitude was out, which in 1864 it usually was. It costs a great deal. And if you are wrong, if you rub out the ring and it was there after all, then you have done the single worst thing a chart can do, which is to show clear water over a rock. Whereas if you leave it, the worst that happens is that ships go round. So they stay. Some have stayed since the eighteenth century. Generations of masters have altered course for breakers that were, very probably, a dead whale, or a raft of pumice, or the moon on a tide-rip. He did not find this absurd. He said the sea was large, and a detour was cheap, and that he had always thought of those marks as the Office's manners.

I think about this when I read Sir Thomas Browne, who was no sailor but had the same manners. "What song the Syrens sang, or what name Achilles assumed when he hid himself among women, though puzzling questions, are not beyond all conjecture." Everyone quotes that; fewer go on to the next two sentences, where he does something a hydrographer would recognise. He grades his ignorance. When these people died is a question that "might admit a wide solution." But who they were, whose bones these are, is "a question above antiquarism," not to be resolved by man. Three unknowns, three different marks. P.A., P.D., and then a white space on which he declines to draw. Browne is supposed to be the great relisher of obscurity, but what I hear in that passage is somebody being exact about where the knowledge stops, and noticing that it stops in more than one way.

We have no such notation in prose. We have *perhaps*, and *it may be*, and *some say*, and the conditional mood, and they all do the same blunt job. They take a little off the confidence of a sentence without saying what kind of doubt it is or whose. I should like to be able to write a paragraph about my grandmother's village and set E.D. beside one of its sentences and P.D. beside another, and have a reader steer accordingly. Instead I do what everyone does. I draw the coast in firm because a firm line reads better, or I leave the thing out, and the page shows clear water.

Keats is usually called in at this point, with his negative capability, his man who can be "in uncertainties, mysteries, doubts, without any irritable reaching after fact and reason." I have called him in myself. But I notice he says *being in*. It is a description of a temperament, of how to stand it, and I have come to think that standing it is the smaller part. The harder part is clerical. It is to write the doubt down, in its right place, at its right size, and then to go on carrying it forward from edition to edition for a hundred and fifty years, re-engraving the little ring each time the plate wears, because nobody has earned the right to take it away.

My friend took one away, once. He told me this on the telephone, late, in the voice of a man mentioning a thing he did in the war. A survey ship had finally run her lines over a vigia in the Mozambique Channel that had been on the chart since before the Crimea, and had found four thousand metres and nothing else, and the correction came down to his desk. By then it was all done on film. You did not scrape copper any more; you painted the thing out on the negative with a sable brush and a red opaque fluid, a ring of dots at a time. It took him, he said, about as long as buttering a piece of toast. Then he sat for a while. He said the Channel looked no safer. It looked the same as before, only a little less inhabited.

I have Ardent Breakers above my desk so that I will see it when I look up from a sentence I am too sure of. I do not know whether it exists. Nobody does. That is what it says, and it has been saying it, in two letters, since 1864.
`,
    }),
    ch(E, 2, 'The Whiteness of the Chart', 1, 5200, 'revised', '2024-02-11', 'Melville’s chapter 42 read as a treatise on paper. D’Anville’s Africa of 1749, which took the elephants out and left the interior bare.', ['whiteness', 'blank', 'map-lie', 'unmapped']),
    ch(E, 3, 'Snow-Blind', 1, 3100, 'revised', '2020-09-05', 'Two days of photokeratitis after the Cairngorm plateau, March 2019. Seeing too much of nothing.', ['snow', 'whiteness', 'fog', 'light', 'dark-wood'], {
      published: 'The Causeway Review, no. 11 (Autumn 2020)',
      opening: P`
For two days in March 2019 I could not open my eyes in a lit room, and it was my own fault. I had gone up onto the Cairngorm plateau with a friend who knows what she is doing, in sun, on new snow, and had left my goggles in the car because they made the world orange. Nothing hurt at the time. That is the peculiarity of it; the eye has no way of telling you. I walked for six hours over a surface that gave back nearly all the light that fell on it, with no shadow anywhere to say where the ground was, and I remember thinking that I had never seen so clearly, and that there was nothing whatever to see.

It began about midnight, in the bunkhouse. The textbooks say *a sensation of sand under the eyelids* and the textbooks are right, though I would have said salt. The cornea had been sunburned. It is called photokeratitis and it gets better by itself, in the dark, in about forty-eight hours, during which you lie with a wet flannel over your face and discover that what you see, with your eyes shut and bandaged, is still white.
`,
    }),
    ch(E, 4, 'Lot’s Wife', 2, 4400, 'revised', '2022-04-02', 'She has no name; she looked back; she became the preservative. A defence of the conservator.', ['salt', 'preservation', 'namelessness', 'forgetting', 'archive'], {
      published: 'The Causeway Review, no. 17 (Spring 2022)',
      opening: P`
She has no name. This is the first thing, and the commentators have always felt it as an itch: the rabbis supplied one, Idit, and the Sunday-school books of my childhood called her Mrs Lot, as though she might be met at the shops. Genesis gives her half a verse. "But his wife looked back from behind him, and she became a pillar of salt." Fifteen words in the King James, and the punishment arrives inside the same sentence as the offence, joined to it by nothing stronger than *and*.

I was taught that she was disobedient, and later, by more sophisticated teachers, that she was nostalgic, which was meant to be worse. I should like to propose that she was a conservator. She turned to see what was being lost, which is the whole of that profession, and she was changed on the instant into the one substance that human beings have always used to stop things from going off. It is hard to read that as a punishment. It reads to me like a promotion, with terrible conditions.
`,
    }),
    ch(E, 5, 'A Gloss on Glossing', 2, 6100, 'drafted', '2026-12-08', 'Coleridge’s marginal gloss to the Mariner, Melville’s footnotes, and the moment a commentator starts to want something.', ['gloss', 'footnote', 'archive', 'theuth'], {
      opening: P`
Coleridge invented the word *marginalia*, or at least was the first to use it in English, in 1819, and it is typical of him that he needed a Latin plural for a habit he could have kept quiet about. He wrote in everyone's books. Lamb lent him volumes knowing they would come home, if they came home, "enriched with annotations," and counted it interest on the loan. But the margin I keep going back to is one he made for himself. In 1817, nineteen years after the Ancient Mariner first appeared, he reissued it with a second text running down the side of the page in small type: a prose commentary in an antique voice, summarising, explaining, and every so often saying something the poem does not say at all.

Beside the stanza about the moon going up the sky, the gloss gets lost in admiration of the stars, "and every where the blue sky belongs to them, and is their appointed rest, and their native country." There is no blue sky in the poem. It is night. The annotator has stopped annotating and started to want something, and the page has let him.
`,
    }),
    ch(E, 6, 'Against the Memory Palace', 2, 5600, 'drafted', '2026-11-10', 'Theuth and Thamus; Simonides and the collapsed roof; the labels on her mother’s kitchen cupboards in 2020, which she could read and could not use.', ['memory-art', 'theuth', 'forgetting', 'mothers', 'names']),
    ch(E, 7, 'Keepers', 2, 3900, 'drafted', '2026-08-14', 'A lighthouse keeper’s monthly return and a school library’s accession register: two people writing “nothing to report” every day for thirty years.', ['keeper', 'archive', 'lighthouse', 'mothers', 'signal']),
    ch(E, 8, 'The Men Who Know Not the Sea', 2, 2800, 'drafted', '2025-04-30', 'Teiresias’s instruction: carry the oar inland until it is taken for a winnowing fan, among people who eat without salt.', ['salt', 'unmapped', 'names', 'threshold']),
    ch(E, 9, 'Datum', 3, 1900, 'stalled', '2025-12-19', 'On Newlyn, mean sea level, and the bench mark on a church that was itself going down. Too close to the novel; she cannot tell which owns the material.', ['datum', 'tide', 'fathers', 'subsidence']),
    ch(E, 10, 'On Being Called', 3, 2200, 'stalled', '2026-06-27', 'Names: the Ordnance Survey’s “authorities”, her mother calling her by her aunt’s name, the rock that is not named afloat.', ['names', 'sea-names', 'mothers', 'namelessness']),
    ch(E, 11, 'Subsidence', 3, 700, 'stalled', '2024-11-16', 'Notes. A town that kept faith with the thing that was sinking it.', ['subsidence', 'salt', 'fathers', 'palimpsest']),
  ],
};

export const manuscripts = [unlit, datum, doubtful];
