// Alexandria corpus — part 40: HUMAN MEMORY. Ines Varley's own preserved history, verbatim.
// kinds: journal | reading-log | letter | letter-received | email | email-received | voice-note | dream |
//        fragment | list | conversation | photo | messages | postcard
// `voice`: 'human' for her words; 'correspondent' when the text is someone else's (letters received).
// Conversations with agents are preserved as `turns`; the agent's turns keep that agent's provenance.
import { P } from './00-meta.mjs';

const H = (id, kind, title, text, o = {}) => ({ id: 'h-' + id, date: id.slice(0, 10), kind, title, text, ...o });
const T = (who, text, at) => ({ who, text, ...(at ? { at } : {}) });

export const memories = [
  // ════════ 2011 ════════
  H('2011-01-09', 'journal', 'A notebook of reading', P`
Bought the Norton Moby-Dick at Till's, four pounds, somebody's pencil in it as far as chapter 9 and then nothing, which is how most people's pencil goes.

Starting this because I remember nothing. I read Browne for three years and can recite about a page; the rest went out with the thesis notes in 2008, in two blue recycling bags, and I have regretted it weekly. So: a notebook of reading. Rules. Date everything. Copy the sentence before saying anything about it. Do not tidy.
`, { place: 'Leith', source: 'Notebook 1 (black, squared), transcribed 2025', links: ['w-moby-dick', 'w-urn-burial'], m: ['archive', 'forgetting', 'theuth'] }),
  H('2011-01-23', 'reading-log', 'Moby-Dick, ch. 42, on the 22', P`
Chapter 42 twice, once each way on the 22. Missed my stop the second time.

He says he can't explain it and then explains for ten pages and at the end has explained nothing and I believe every word. White is good (brides, kings, the alb), white is terrible (shark, shroud, Lima), and then the turn: it is terrible *because* it is nothing in particular. "A dumb blankness, full of meaning." I see that all day at work. It is the back of every chart.
`, { place: 'Edinburgh', source: 'Notebook 1', links: ['t-moby-dick-42', 't-moby-dick-42:26'], m: ['whiteness', 'blank'] }),
  H('2011-03-05', 'journal', 'Browne again', P`
Took the Penguin Browne down for the first time since York. It opened at Urn-Burial V by itself, the way a door does that has been leant on.

What I could not say in forty thousand words: he is not sad about oblivion. He is interested in it. He walks round it like a man pricing a horse.
`, { source: 'Notebook 1', links: ['w-urn-burial', 't-urn-burial-5'], m: ['forgetting', 'ruin'] }),
  H('2011-10-09', 'reading-log', 'Augustine in the canteen', P`
Confessions X over a cheese scone at Causewayside. "The fields and spacious palaces of my memory." He goes in like a man going into a warehouse he owns and has never properly inspected. Things come when called; other things come uncalled and have to be waved off; and some are "fetched, as it were, out of some inner receptacle", which is exactly the tone of the stack request slips downstairs.
`, { place: 'National Library of Scotland, Causewayside', source: 'Notebook 1', links: ['w-confessions', 't-confessions-10:1'], m: ['memory-art', 'archive'] }),

  // ════════ 2012 ════════
  H('2012-02-11', 'journal', 'Someone doubted a seven', P`
Cataloguing a Firth of Lorn sheet, 1843 with corrections. Beside one sounding in the fairway, a 7, somebody has put a small pencil question mark. Not the engraver; a user. A master or a mate who went over that spot and did not find seven fathoms, or did and didn't like it.

The catalogue has a field for "MS annotations" and I wrote: *pencil query against sounding, NM 7340.* That is all the record there will ever be of whatever happened to him there.
`, { place: 'NLS map room', source: 'Notebook 2', links: ['w-new-nature-of-maps'], m: ['doubt', 'sounding', 'gloss', 'archive'] }),
  H('2012-06-20', 'journal', 'A man came in for the Mackenzie', P`
A reader today for the 1776 Mackenzie, the Lewis sheets. Sixty-odd, tweed, a loupe on a bootlace. He looked at the west side for an hour and then asked me, as if it were a normal question, whether I had noticed that Mackenzie's dotted coasts are always more beautiful than his fixed ones. I had not. They are. He says it is because a man draws freely what he does not have to answer for.

His name is Tobias Reuss and he was at the Hydrographic Office for thirty-nine years. He has asked if he may write to me. Nobody has ever asked me that.
`, { place: 'NLS map room', source: 'Notebook 2', with: 'tobias', links: [], m: ['map-lie', 'doubt', 'surveying'] }),
  H('2012-10-27', 'letter-received', 'Tobias sends the grammar', P`
Dear Miss Varley,

I enclose a thing you will not have in your collection because nobody collects it. Chart 5011 is the key to all the others: every symbol and abbreviation we were permitted. I have ticked the ones I used most and put a cross by the ones I never trusted.

Turn to the section on rocks and wrecks and look at the bottom of the page. ED, PD, PA, SD, Rep. Five ways of saying "we are not sure", each a different size. I have thought for a long time that it is the most scrupulous page printed in England, and it is sold in chandlers' for a few pounds to people who want to know what the little anchors mean.

Yours sincerely,
Tobias Reuss
`, { place: 'Taunton', source: 'Letter, on the back of a cancelled chart of the Scilly Isles; transcribed', with: 'tobias', voice: 'correspondent', links: ['w-chart-5011'], m: ['doubt', 'map-lie'] }),
  H('2012-12-25', 'journal', 'Christmas, Northwich', P`
Dad read the Snark after dinner without being asked, the Bellman's map, doing the crew in his Board-meeting voice. "A perfect and absolute blank!" Mum said it in Galician for the hundredth time, *un branco perfecto*, and Lucía said that was not what branco meant and they were off.

Afterwards he got the level out to show me, the old Cooke, because I had asked about the work. Set it up in the hall pointing through the open front door at the staff, which he'd leant on the church railings across the road. "Don't read the number," he said. "Read the hair." There is a hair in the eyepiece and it lies across the staff, and you say where it lies. The number is not on the staff; it is where the hair is.
`, { place: 'Chester Way, Northwich', source: 'Notebook 2', with: 'gerald', links: ['w-snark', 'p-snark-1'], m: ['fathers', 'surveying', 'blank', 'datum'] }),

  // ════════ 2013 ════════
  H('2013-01-13', 'list', 'Whites, at work', P`
Kinds of white on the sheets I handled this week:

1. Sea, sounded: white with figures in it.
2. Land nobody needed to go into: white inside a finished coastline.
3. Not surveyed: white, and a pecked line if you are lucky.
4. A correction pasted over. White with something under it. Hold it to the window and the old coast shows through.

Four is the one that frightens me.
`, { place: 'NLS map room', source: 'Notebook 3', links: ['w-new-nature-of-maps', 'p-swift-1'], m: ['blank', 'whiteness', 'palimpsest', 'map-lie'] }),
  H('2013-02-17', 'reading-log', 'Phaedrus, the Egyptian story', P`
Read the Theuth passage three times. Thamus says writing will "create forgetfulness in the learners' souls" and then I wrote that down so as not to forget it.

What interests me is that Thamus is not against writing; he is against trusting it. "An aid not to memory, but to reminiscence." The note reminds me that there was a thought. It does not have the thought.
`, { source: 'Notebook 3', links: ['w-phaedrus', 't-phaedrus-274:9'], m: ['theuth', 'memory-art', 'forgetting'] }),
  H('2013-06-02', 'letter', 'To Tobias: what is a vigia', P`
Dear Mr Reuss,

A word has turned up in a pilot of 1849 that I can't find in any dictionary I trust: *vigia*. "A vigia is reported hereabouts." It is used as if everyone knew. Is it a kind of rock? And do you still have them?

The Mackenzie is back in its drawer and misses you.

Ines Varley
`, { place: 'Leith', source: 'Letter (carbon in Notebook 3)', with: 'tobias', links: [], m: ['doubt', 'names'] }),
  H('2013-06-19', 'letter-received', 'Tobias on vigias', P`
Dear Ines (if I may; you may certainly drop the Mr),

A vigia is not a kind of rock. It is a kind of report. Some master, generally at night, generally tired, sees broken water where the chart shows none, and writes to the Admiralty. We cannot go and look; the sea is large. So we put it on, with a ring of dots round it and the date, and the letters E.D. or P.D., and there it stays.

We have them in the way a family has an uncle nobody has seen since 1950. A place is laid for him.

You must understand the arithmetic. It takes one frightened man and a letter to put a rock on the chart, and a ship and a fortnight of fine weather to take it off. And if we take it off and are wrong, we have drowned somebody. If we leave it and are wrong, a few hundred ships go a mile out of their way. I never thought that a bad bargain. I thought of it as manners.

Yours,
Tobias
`, { place: 'Taunton', source: 'Letter; transcribed', with: 'tobias', voice: 'correspondent', links: ['w-chart-5011', 'ms-doubtful/01'], m: ['doubt', 'keeper', 'wreck'] }),
  H('2013-09-14', 'photo', 'Tide-gauge hut, Leith', P`
Photograph: the old tide-gauge hut on the west pier at Leith docks, door padlocked, a herring gull on the roof. Inside, I am told, is a well with a float in it. Taken on the walk home because Tobias asked what my datum looked like.
`, { place: 'Leith docks', source: 'Phone photograph, caption added the same evening', links: [], m: ['tide', 'datum'] }),

  // ════════ 2014 ════════
  H('2014-04-10', 'journal', 'Publication day', P`
The Tide-Predicting Machine exists. Eleven people at the Fathom office in Glasgow and a box of wine Dervla paid for herself.

Dad came up on the train and read the whole of it on the way. He said: "You've got the harmonic constants right." Then he said it again to Dervla, in case she had been worried.
`, { place: 'Glasgow', source: 'Notebook 4', with: 'dervla', links: ['w-tide-machine'], m: ['tide', 'fathers'] }),
  H('2014-07-03', 'email', 'To Dervla: the next thing', P`
Dervla,

You asked what's next and I said nothing and that was a lie. It is a town that is sinking. Not Venice. Somewhere with a Wetherspoons. The salt has been pumped out from under it for two centuries and the old buildings are built to be jacked back up, and there is a man whose job is to go round twice a year measuring how far it has all gone down since last time.

I know the man. That is the difficulty.

I.
`, { source: 'Email', with: 'dervla', links: ['ms-datum'], m: ['subsidence', 'fathers', 'salt'] }),
  H('2014-10-19', 'fragment', 'The Occulting Light (abandoned story)', P`
A light is called *occulting* when the dark is shorter than the light: it is on, and every so often it blinks off. She had been married to the keeper eleven years before she learned the word, and when she did she thought, that is the opposite of him.

[Abandoned. I don't know any keepers. All I have is a word from the List of Lights and a mean remark.]
`, { source: 'File: stories/occulting.txt', links: [], m: ['lighthouse', 'signal', 'keeper'] }),
  H('2014-12-28', 'journal', 'She turns the fish', P`
Mum doing the bacallau for New Year. The cod comes stiff as a roof slate and white with salt and she turns it in the sink, skin up, skin down, changing the water every eight hours for two days, getting up in the night to do it. I said it seemed a lot of trouble to take the salt out of something that had only been put in salt to get it here. She said the salt is not *in* it, hija, the salt is what it *is* now, you are not taking it out, you are asking it to come back.

Lot's wife. She has no name. Start there.
`, { place: 'Northwich', source: 'Notebook 5', with: 'marina', links: ['p-kjv-1', 'ms-doubtful/04'], m: ['salt', 'preservation', 'mothers', 'namelessness'] }),

  // ════════ 2015 ════════
  H('2015-02-08', 'journal', 'init', P`
Made a folder called datum and typed one sentence in it. *The house I grew up in can be lifted.* Then made it a repository, because a thing with a history is harder to delete.
`, { source: 'Notebook 5', links: ['ms-datum', 'ms-datum/01'], m: ['datum', 'archive'] }),
  H('2015-06-14', 'reading-log', 'Circles', P`
Emerson, "Circles", in the Meadows. "There are no fixtures in nature." "This surface on which we now stand is not fixed, but sliding." He is thrilled. He has never had to claim on it.

And yet: "The eye is the first circle; the horizon which it forms is the second." That is simply true and I had never seen it said.
`, { place: 'The Meadows, Edinburgh', source: 'Notebook 5', links: ['t-circles', 't-circles:2', 't-circles:22'], m: ['circle', 'subsidence'] }),
  H('2015-08-22', 'voice-note', 'Dad at the flash (recording)', P`
[Recording, 6 min 12 s. Wind. Transcribed.]

Me: So that's the bench mark.

Dad: That's a bench mark. Cut mark. See the arrow. The bar across the top's the level, not the point of the arrow, people get that wrong.

Me: And that's how high we are.

Dad: No. No, you never measure a height. You measure a difference. That's so much above that. That's so much below the other. You carry it. All you've ever got is where you started and what you've added up since.

Me: And where do you start?

Dad: Well, that's it. [Laughs.] Not here. I'll tell you that for nothing. Not anywhere round here.
`, { place: 'Neumann’s Flash, Northwich', source: 'Voice memo, 22 Aug 2015; transcribed 2016', with: 'gerald', links: ['ms-datum/03', 'ms-datum/06'], m: ['datum', 'fathers', 'surveying', 'subsidence'] }),
  H('2015-11-08', 'journal', 'The back kitchen', P`
Augustine says memory is the belly of the mind: things are stowed there but "cannot taste". He never stood in the back kitchen at Chester Way. Bay, vinegar, the salt box. I can call it up now, four hundred miles off, and my mouth waters.

She does not write recipes down. I asked. She said, if I write it down I will stop knowing it.
`, { source: 'Notebook 6', with: 'marina', links: ['t-confessions-10:10', 'p-swanns-way-1', 't-phaedrus-274:9'], m: ['memory-art', 'mothers', 'theuth', 'salt'] }),

  // ════════ 2016 ════════
  H('2016-02-24', 'journal', 'Leighton, the corridor', P`
Fourth day. They have him on the ward with the view of the car park. He asked for his glasses and then for "the book", and I did not know which, and brought the Snark, and it was the right one.

In the corridor with Donne on my phone. "Flat on this bed." On a flat map west and east are the same edge.
`, { place: 'Leighton Hospital, Crewe', source: 'Notebook 6', with: 'gerald', links: ['p-donne-1', 'w-snark'], m: ['fathers', 'map-lie'] }),
  H('2016-02-27', 'journal', '27 February', P`
He died at ten past six this morning. The nurse opened the window.
`, { place: 'Leighton Hospital', source: 'Notebook 6', with: 'gerald', links: [], m: ['fathers'] }),
  H('2016-03-06', 'list', 'In the garage', P`
In the garage at Chester Way, on the shelf over the freezer:

The level, a Cooke, Troughton & Simms, in its box, with the key.
The staff, in three sections, and the bag for it that Mum made.
Thirty-eight level books, 1966 to 2003, in two wine boxes. In order.
A slide rule.
A tin of 4H pencils sharpened at both ends.
Ranging rods, six, red and white.
A flask.
The Brine Board's *Instructions to Levellers*, 1958, with his name in it and under his name another man's name crossed out.
`, { place: 'Northwich', source: 'Notebook 6', with: 'gerald', links: ['ms-datum/03'], m: ['fathers', 'archive', 'surveying', 'keeper'] }),
  H('2016-03-20', 'journal', 'Thirty-five', P`
Bought the Longfellow Dante from the Oxfam on Nicolson Street. "Midway upon the journey of our life." Dante was thirty-five. I am thirty-five. I know this is a thing people do.
`, { place: 'Edinburgh', source: 'Notebook 6', links: ['w-divine-comedy', 't-inferno-1:1'], m: ['dark-wood', 'fathers'] }),
  H('2016-06-11', 'letter-received', 'Tobias: the same trade', P`
My dear Ines,

I have put off writing because I did not know your father and it is impertinent to be sorry about a stranger. But I have been thinking about what you told me of his work and I find I did know him, a little.

We were in the same trade from opposite ends. He measured how far the land had fallen, reckoned from the average height of the sea. I drew the sea from the lowest it would ordinarily go. Neither of us ever saw the level we worked from. Nobody has seen mean sea level. It is a figure got by watching the real sea for years and dividing.

A man who spends his life measuring from a thing he cannot see, and writes the result down to three places, is either a fool or a kind of believer. I never met a fool who kept his books in order.

Yours ever,
Tobias
`, { place: 'Taunton', source: 'Letter; transcribed', with: 'tobias', voice: 'correspondent', links: ['ms-datum', 'h-2016-03-06'], m: ['datum', 'fathers', 'tide', 'keeper'] }),
  H('2016-09-30', 'journal', 'His remark', P`
Put his actual words into chapter 6. In the 1968 book, against the bench mark on Holy Trinity, in the remarks column: *Not to be relied on.* I gave it to Len Ormerod in 1961 and moved the church.

Committed it. Not sure I am allowed. It is the best sentence in the novel and I did not write it.
`, { source: 'Notebook 7', with: 'gerald', links: ['ms-datum/06', 'ms-datum/03'], m: ['fathers', 'datum', 'doubt', 'archive'] }),
  H('2016-10-23', 'reading-log', 'Pascal, autumn', P`
"We burn with desire to find solid ground and an ultimate sure foundation whereon to build a tower reaching to the Infinite. But our whole groundwork cracks, and the earth opens to abysses."

In Northwich this is a planning matter. You apply to the Board.
`, { source: 'Notebook 7', links: ['p-pensees-2'], m: ['subsidence', 'datum'] }),

  // ════════ 2017 ════════
  H('2017-05-14', 'journal', 'Notes on vigias', P`
Began a file. Browne's three questions (the Sirens' song, Achilles's name, whose bones) are three different kinds of unknown and he marks them differently. Tobias's five abbreviations. Somewhere between them is an essay about how to write a doubt down at its right size.

Title is obvious and I am suspicious of it for that reason.
`, { source: 'Notebook 7', links: ['ms-doubtful/01', 't-urn-burial-5:6', 'h-2013-06-19'], m: ['doubt'] }),
  H('2017-08-19', 'email-received', 'Dervla: not asking', P`
Ines,

Where is the novel? I'm not asking. I'm asking.

The vigia piece is the best thing you've done and I will take ten more of them and call it a book, but I want you to know I can see what you're doing, which is building a very fine harbour wall round a boat you won't get into.

D. x
`, { source: 'Email', with: 'dervla', voice: 'correspondent', links: ['ms-datum', 'ms-doubtful'], m: ['dark-wood'] }),
  H('2017-09-10', 'reading-log', 'The oar', P`
Odyssey XI. Teiresias tells him it is not over when he gets home. He must take an oar and walk inland until he finds people who "know not the sea, neither eat meat savoured with salt", and someone takes the oar for a winnowing fan. Then plant it.

So the far edge of the sea is a place where a word stops working.
`, { source: 'Notebook 8', links: ['p-odyssey-1', 'ms-doubtful/08'], m: ['salt', 'names', 'threshold', 'unmapped'] }),
  H('2017-11-05', 'dream', 'The books were tide tables', P`
Dreamed I opened one of the level books and it was a tide table. High water, low water, every day for 1974, in his hand. I said to somebody, but the town doesn't go up *and* down, and they said, you haven't been looking for long enough.
`, { source: 'Notebook 8', links: ['ms-datum/03', 'w-tide-machine'], m: ['tide', 'subsidence', 'fathers', 'datum'] }),

  // ════════ 2018 ════════
  H('2018-03-11', 'fragment', 'Datum in the third person (abandoned)', P`
Hannah Ormerod came home on a Tuesday, because her sister had said Tuesday, and stood for some time on the pavement outside the house looking at its feet.

[Abandoned after forty pages. In the third person she is a woman I am being fair to. I don't want to be fair to her.]
`, { source: 'Branch: third-person (datum repo)', links: ['ms-datum/01', 'c-hanna'], m: ['fathers', 'subsidence'] }),
  H('2018-07-15', 'postcard', 'To Anselm, from Recanati', P`
A. The hedge is still there. They have put a railing round it and a plaque, so that it now shuts out the horizon officially. I sat by it for an hour and imagined nothing whatever. The sweet shipwreck requires, it turns out, not to have come by coach. I.
`, { place: 'Recanati', source: 'Postcard (returned to me by Anselm in 2025 for the archive)', with: 'anselm', links: ['p-leopardi-1'], m: ['circle', 'drowning'] }),
  H('2018-11-12', 'journal', 'Parking it', P`
Can't. Every time I open chapter 13 I am in the garage with the boxes. Committed with the message "can't" so that at least the log is honest.

Augustine: "I am become a heavy soil."
`, { source: 'Notebook 9', links: ['ms-datum/13', 't-confessions-10:14'], m: ['dark-wood', 'fathers'] }),

  // ════════ 2019 ════════
  H('2019-01-05', 'list', 'Things that are white and should not be trusted', P`
After Sei Shōnagon.

Fog.
The back of a chart.
A hospital corridor.
Salt on a road.
My mother's hair (since October).
The part of a page under a correction.
Milk in tea made for you by someone who is about to leave.
`, { place: 'Leith', source: 'Notebook 9', links: ['w-pillow-book', 'h-2013-01-13'], m: ['whiteness', 'blank', 'mothers', 'salt', 'fog', 'palimpsest'] }),
  H('2019-03-17', 'journal', 'Snow-blind (dictated)', P`
Dictating this. Eyes shut, flannel, bunk. Kirsty says it will pass by Tuesday and that she told me so, both of which I accept.

What I want to get down before it goes. On the plateau between about eleven and two there was no horizon. Snow and sky were one surface. I could not tell whether the ground in front of me went up or down until my foot found out. Kirsty walked ahead on a bearing and I watched her back, and when she got more than thirty yards off she didn't get smaller, she just hung there, a dark mark with nothing behind it to say how far. Like a figure on a chart. A sounding. One number in the middle of the white telling you that somebody has been here and this is all they brought back.

It did not feel empty. That's the thing. It felt like too much. As if everything was being shown at once and the eye had no way to refuse any of it.

Now I shut my eyes and it's still there. Not dark. White, with a grain in it, like the back of a chart held up to a window.

Melville, Lapland, coloured glasses. Somebody read me that. I can't.

Hurts like salt. Stopping.
`, { place: 'Glenmore bunkhouse, Cairngorms', source: 'Dictated to phone, eyes bandaged; transcribed 24 March 2019', with: 'kirsty', links: ['t-moby-dick-42:26', 't-moby-dick-42:19', 'ms-doubtful/03', 'w-living-mountain'], m: ['snow', 'whiteness', 'blank', 'fog', 'sounding', 'light'] }),
  H('2019-03-24', 'letter', 'To Tobias: inside a blank chart', P`
Dear Tobias,

I can see again, so I can write. I have been snow-blind, which is a ridiculous thing to be at thirty-eight on a hill with a car park.

I wanted to tell you because I think I have been inside a blank chart. For about three hours there was no horizon and no scale. My friend walking ahead of me was a mark on white paper, and I could not have said if she was thirty yards off or three hundred. I have spent seven years cataloguing white space and I had always assumed that it stood for absence. It was the most crowded thing I have ever looked at.

What did you think white was, when you drew it?

Ines
`, { place: 'Leith', source: 'Letter (draft kept in Notebook 10)', with: 'tobias', links: ['h-2019-03-17'], m: ['blank', 'whiteness', 'snow'] }),
  H('2019-04-07', 'letter-received', 'Tobias: no bottom', P`
My dear Ines,

I am glad of your eyes. Wear the glasses next time; Melville's Lapland travellers were fools and he says so.

What did I think white was. In my trade there was no such thing as empty. Where a ship had sounded and found nothing, we did not leave the paper bare. We wrote the depth she had reached, with a little bar over the figure and a dot: *no bottom at 110 fathoms*. I always thought that the most honest mark we had. It does not say the sea is bottomless. It says how much line we had.

So I would say that white, on a good chart, means "nobody has let down a line here". And on a bad one it means the same, but the reader does not know it.

Yours ever,
Tobias
`, { place: 'Taunton', source: 'Letter; transcribed', with: 'tobias', voice: 'correspondent', links: ['h-2019-03-24', 'ms-unlit/07', 'w-chart-5011'], m: ['blank', 'sounding', 'doubt', 'whiteness'] }),
  H('2019-08-31', 'photo', 'The Bell Rock at half tide', P`
Photograph, from the boat out of Arbroath: the tower standing straight up out of flat water with no visible reason for being there. The rock itself had been under for an hour. The skipper cut the engine and said, "You're over it now," and we all looked down, as if that would help.
`, { place: 'Bell Rock, 11 miles off Arbroath', source: 'Phone photograph; caption from Notebook 10', links: ['p-family-of-engineers-1', 'p-family-of-engineers-2', 'w-lighthouse-stevensons'], m: ['lighthouse', 'tide', 'blank', 'wreck'] }),
  H('2019-09-22', 'journal', 'Uig, Lewis', P`
Gallan Head in a north-westerly. You can see the Flannans from the old radar station, seven grey teeth, twenty miles. Nothing beyond them on the chart or off it.

Mrs M. at the B&B, when I said what I was looking for: her grandfather would not have the minister named in the boat. Nor salmon, nor a pig, nor a rabbit. There were other words you used. She would not tell me them indoors, either. I said, but we are on land. She said, "You're writing it down, though."
`, { place: 'Uig, Isle of Lewis', source: 'Notebook 10', links: ['ms-unlit/12', 'w-name-books'], m: ['sea-names', 'names', 'islands', 'theuth'] }),
  H('2019-10-21', 'journal', 'An island that may not be there', P`
New folder. One sentence: an island that is on the chart and may not be there. A surveyor who is sent to make sure. I know what he finds: it is there, and that is the trouble, because then he has to draw it.

He is not my father. He has boats.
`, { place: 'Leith', source: 'Notebook 10', links: ['ms-unlit', 'p-moby-dick-2'], m: ['doubt', 'islands', 'surveying', 'blank'] }),
  H('2019-11-24', 'journal', 'The clinic', P`
Lucía rang from the car park at the Countess. They have given it its name. Mum, in the passenger seat, wanted to know who she was talking to and when told, said, "Ines? Tell her to wear a vest."
`, { source: 'Notebook 10', with: 'lucia', links: [], m: ['mothers', 'forgetting', 'names'] }),
  H('2019-12-01', 'messages', 'Lucía, Sunday night', [], { source: 'Messages export', with: 'lucia', links: ['h-2019-11-24'], m: ['mothers', 'forgetting'], turns: [
    T('lucia', 'she asked me three times today where dad was'),
    T('ines', 'What did you say'),
    T('lucia', 'the truth. three times'),
    T('ines', 'And?'),
    T('lucia', 'and she was widowed three times today ines. i don’t know what the right thing is. the leaflet says "validate, don’t correct" and then doesn’t say how'),
    T('ines', 'Say he’s out with the level.'),
    T('lucia', 'i’m not lying to her'),
    T('ines', 'It isn’t a lie. He was out with the level for forty years. Statistically he still is.'),
    T('lucia', 'go to bed'),
  ] }),

  // ════════ 2020 ════════
  H('2020-01-12', 'journal', 'The word for losing words', P`
On the phone, Sunday. She stopped in the middle of telling me about the neighbours' dog and there was a long gap, and then she said, quite cheerfully, "I have lost the word for losing words."

Augustine, X: when I remember forgetfulness, both are present, the memory by which I remember and the forgetfulness which I remember. He thought that was a puzzle. She thinks it is funny. I am with him.
`, { source: 'Notebook 11', with: 'marina', links: ['t-confessions-10:13'], m: ['forgetting', 'mothers', 'names'] }),
  H('2020-04-11', 'journal', 'CUPS', P`
Video call, Easter Saturday. Lucía has been round in a mask and labelled the kitchen. I can see over Mum's shoulder: CUPS, PLATES, TEA, in my sister's capitals on white freezer labels.

While we talked Mum opened the one marked PLATES, looked into it for a while, shut it, and opened it again. She was looking for a cup. She can read the word. The word does not tell her anything she can use.

Thamus: "an aid not to memory, but to reminiscence."
`, { source: 'Notebook 11', with: 'marina', links: ['t-phaedrus-274:9', 'ms-doubtful/06'], m: ['theuth', 'mothers', 'names', 'forgetting'] }),
  H('2020-06-28', 'email', 'To Anselm: you never mention the roof', P`
Anselm,

I have been rereading Yates in lockdown and I want to register a complaint about your entire field. You all tell the Simonides story as the invention of a technique. He steps out of the banquet, the roof comes down, he identifies the dead by remembering where each one sat. Hence places, hence images, hence the art.

But it is a story about a roof falling in. The art of memory begins as a way of saying whose body is whose. Every memory palace has that hall in the basement. Why does nobody say so?

I.
`, { source: 'Email', with: 'anselm', links: ['w-art-of-memory', 'ms-doubtful/06'], m: ['memory-art', 'ruin', 'namelessness'] }),
  H('2020-07-05', 'email-received', 'Anselm: a seating plan for a catastrophe', P`
I.,

Guilty, and so is Frances, though I think she knew. It is a seating plan for a catastrophe. Cicero tells it as a compliment to Simonides and never once mentions that the relatives were standing there waiting.

But here is the thing you won't like. The medievals read it your way. For them memory was never a trick for orators; it was how you kept the dead in order so they could be prayed for by name. A necrology is a memory palace with the furniture removed. Carruthers is good on this. Your father's books, forgive me, are one too.

A.
`, { source: 'Email', with: 'anselm', voice: 'correspondent', links: ['w-book-of-memory', 'w-art-of-memory', 'h-2016-03-06'], m: ['memory-art', 'archive', 'fathers', 'namelessness'] }),
  H('2020-09-05', 'journal', 'Snow-Blind is out', P`
Causeway no. 11 came. "Snow-Blind" is on page 41. Kirsty has texted a photograph of her goggles.
`, { source: 'Notebook 11', with: 'kirsty', links: ['ms-doubtful/03'], m: ['snow'] }),
  H('2020-12-21', 'journal', 'Solstice', P`
Twenty to four. The sun gets under the cloud for nine minutes and comes in flat over the crane and across the desk. Dickinson's slant. It weighs something.
`, { place: 'Leith', source: 'Notebook 11', links: ['p-dickinson-1'], m: ['light'] }),

  // ════════ 2021 ════════
  H('2021-02-14', 'journal', 'Chapter 7 in one go', P`
Wrote chapter 7 between eight and one without getting up. Garrow and the sheet. I did not know about the three whites until he thought of them, and then I remembered I had made that list once at work, with four.

He doesn't draw it. He holds the pencil over the lochan and doesn't. I was sure all morning that he would.
`, { place: 'Leith', source: 'Notebook 12', links: ['ms-unlit/07', 'h-2013-01-13', 't-moby-dick-42:26'], m: ['blank', 'whiteness', 'surveying'] }),
  H('2021-02-15', 'journal', 'The border', P`
Added the part where he rules the neat line. It makes it worse; the blank becomes part of the picture. I did not plan that either. I got out the steel rule to see how he would hold it and drew a frame on a sheet of A3, and sat looking at an empty rectangle feeling accused.
`, { source: 'Notebook 12', links: ['ms-unlit/07', 't-circles:7'], m: ['blank', 'circle', 'map-lie'] }),
  H('2021-04-18', 'email-received', 'Dervla: the same book', P`
Ines,

Read the eight chapters on the train to Mallaig, which seemed right. They're very good. Seven is the best thing you have written.

Now. I also reread what I have of Datum, and I'm going to say something and you're going to be cross. These are the same book. A man is employed to measure from a mark, and the mark won't keep still, and he is too honest to pretend it does. One has a level and one has a lead-line. You know that?

Finish either. I don't mind which.

D. x
`, { source: 'Email', with: 'dervla', voice: 'correspondent', links: ['ms-unlit', 'ms-datum', 'ms-unlit/07'], m: ['datum', 'surveying', 'fathers'] }),
  H('2021-04-19', 'email', 'To Dervla: one has boats', P`
They are not the same book. One has boats.

(I am cross.)
`, { source: 'Email', with: 'dervla', links: ['h-2021-04-18'], m: ['datum'] }),
  H('2021-06-18', 'journal', 'Sable, not camel', P`
Sent the final of "Existence Doubtful" to Causeway. Tobias read it and had one correction. I had him painting out the vigia with a camel-hair brush. Sable, he says. Camel sheds. "You would have had hairs all over the Mozambique Channel."
`, { source: 'Notebook 12', with: 'tobias', links: ['ms-doubtful/01'], m: ['doubt', 'keeper'] }),
  H('2021-10-03', 'dream', 'She was keeping the light', P`
Mum was the keeper of a lighthouse that was also the school library. She had the lamp on the issue desk and every evening she stamped it with the date stamp, the one with the wheels, and said, "Due back." I asked who borrows it. She said, "Everybody. That's why it has to be here."
`, { source: 'Notebook 12', with: 'marina', links: ['ms-doubtful/07', 'ms-unlit/20'], m: ['keeper', 'lighthouse', 'mothers', 'archive', 'signal'] }),

  // ════════ 2022 ════════
  H('2022-01-30', 'journal', 'Chester', P`
Moved her in. A room with a window onto a bird table. She would take one suitcase and one thing from the house, and the thing she chose was the accession register from the school, the big green ledger she brought home in 2007 when they computerised and were going to skip it. Thirty-three years of every book that came into that library, numbered, in her hand.

She can't read it now. She holds it.
`, { place: 'Chester', source: 'Notebook 13', with: 'marina', links: ['ms-doubtful/07'], m: ['mothers', 'archive', 'keeper', 'forgetting'] }),
  H('2022-03-15', 'journal', 'Afterwards she could not say', P`
She cried for an hour this afternoon and afterwards could not say what about. Browne calls it merciful: "forgetful of evils past". The evil went and the crying stayed. He never saw that. Or he saw it and it did not fit the sentence.
`, { place: 'Chester', source: 'Notebook 13', with: 'marina', links: ['t-urn-burial-5:12'], m: ['forgetting', 'mothers'] }),
  H('2022-07-17', 'reading-log', 'White on the chart', P`
Walden, the Conclusion, which I must have read three times: "Is not our own interior white on the chart? black though it may prove, like the coast, when discovered."

1854. Three years before Garrow. Thoreau knew what an Admiralty chart looked like; he had the Franklin searches in the newspaper every week. I put the book down and walked to Newhaven and back.
`, { place: 'Leith', source: 'Notebook 13', links: ['p-walden-2', 'ms-unlit/07', 'p-heart-of-darkness-2'], m: ['blank', 'whiteness', 'unmapped'] }),
  H('2022-11-03', 'journal', 'Blank → White', P`
Retitled seven. "The Blank on the Sheet" was wrong and has been wrong for two years. Blank is a judgement; somebody has to decide a thing is blank. White is only what is there. Garrow would say white.

Then went through the whole manuscript taking out "blank" wherever he is the one looking.
`, { source: 'Notebook 13', links: ['ms-unlit/07'], m: ['blank', 'whiteness', 'names'] }),

  // ════════ 2023 ════════
  H('2023-02-05', 'letter', 'To Tobias: from a sketch survey', P`
Dear Tobias,

A technical question for the novel. My commander wants the unseen side of the island drawn in by eye and the words "from a sketch survey" put under the title to cover it. Would he say that, in 1857? And would it have been thought dishonest?

I ask because I can't decide whether he is a villain. I rather like him.

Ines
`, { source: 'Letter (draft in Notebook 13)', with: 'tobias', links: ['ms-unlit/07', 'c-wybrow'], m: ['map-lie', 'doubt', 'surveying'] }),
  H('2023-02-20', 'letter-received', 'Tobias: the little diagram', P`
My dear Ines,

He would say it, and he is not a villain. He is a man who has to send something south by the equinox.

I have typed those words myself. You should know that when I retired there were stretches of the west of Scotland still charted from lead-line work of the 1850s and 60s. The chart says so, quite truthfully, in a small diagram in the corner showing which parts come from which survey and of what date. Nobody reads it. I have watched yachtsmen lay a course across water last sounded by a man in a rowing boat in the reign of Victoria, on a sheet printed last year, in four colours. The paper is new, so they suppose the knowledge is.

Your surveyor is right to be afraid of being believed. It is the only thing in our work to be afraid of.

Yours ever,
Tobias
`, { place: 'Taunton', source: 'Letter; transcribed', with: 'tobias', voice: 'correspondent', links: ['h-2023-02-05', 'ms-unlit/07', 'c-garrow'], m: ['map-lie', 'doubt', 'palimpsest', 'archive'] }),
  H('2023-06-18', 'journal', 'Arguing with Socrates', P`
He wants a word "which can defend itself, and knows when to speak and when to be silent." There is no such word. There are only people, who do neither, and pages, which at least keep still while you disagree with them.

I would rather have Dad's books than a recording of him explaining them. The recording I do have (the flash, 2015) I have played twice in seven years.
`, { source: 'Notebook 13', links: ['t-phaedrus-274:19', 'h-2015-08-22'], m: ['theuth', 'silence', 'fathers'] }),
  H('2023-09-09', 'photo', 'Entry 4,117', P`
Photograph: Mum's hands on the accession register, open at March 1989. Entry 4,117: *Melville, H. Moby Dick (abridged). Dent. £2.95.* In the last column, in red, in the same hand fourteen years older: *W/D 2003*. Withdrawn.
`, { place: 'Chester', source: 'Phone photograph, with caption', with: 'marina', links: ['w-moby-dick', 'ms-doubtful/07'], m: ['archive', 'mothers', 'keeper', 'preservation'] }),
  H('2023-12-31', 'list', 'State of things, 31 December', P`
Unlit Coast: sixteen chapters that exist, eight that don't.
Datum: untouched since 12 November 2018. One thousand eight hundred and seventy-five days. (I worked it out. That is the sort of person I am.)
Essays: eight of eleven.
Mum: knows me most days, by voice.
Tobias: eighty-five in May; writes a steadier hand than I do.
Ortelius: fat.
`, { place: 'Leith', source: 'Notebook 14', links: ['ms-unlit', 'ms-datum', 'ms-doubtful'], m: ['archive'] }),

  // ════════ 2024 ════════
  H('2024-03-23', 'voice-note', 'On the train from Chester', P`
[Voice memo, 1 min 40 s. Train noise.]

She called me Carmiña today. Her sister. Dead since ninety-eight. And I answered to it. I said, "Si, Mariña." And she was so pleased. We had about ten minutes. She told me things about our mother's hens.

So I have been somebody else and it was the best visit this year. I don't know where to put that.
`, { place: 'Train, Chester to Crewe', source: 'Voice memo; transcribed', with: 'marina', links: ['ms-doubtful/10', 'ms-datum/15'], m: ['names', 'mothers', 'forgetting'] }),
  H('2024-08-08', 'reading-log', 'Forty-two again', P`
Chapter 42 for the nth time, for the chart essay. What I see now that I didn't at thirty: the footnotes. Twice he drops below the line to have the argument he will not have in the text. The polar bear note is an objection to his own thesis, stated fairly and then overruled without a reason. The albatross note is a memory. The text is doctrine; the cellar is where he keeps the doubt and the life.
`, { source: 'Notebook 14', links: ['t-moby-dick-42', 't-moby-dick-42:fn1', 't-moby-dick-42:fn2', 'ms-doubtful/05', 'ms-doubtful/02'], m: ['footnote', 'gloss', 'doubt', 'whiteness'] }),
  H('2024-11-16', 'fragment', 'Subsidence (notes, abandoned)', P`
A town that kept faith with the thing that was sinking it. Nobody in Northwich was against the salt. The Board was paid for by a levy on brine; the men who measured the damage were paid by the damage.

[Stops here. It turns into a sermon every time.]
`, { source: 'File: existence-doubtful/11-subsidence.md', links: ['ms-doubtful/11'], m: ['subsidence', 'salt'] }),

  // ════════ 2025 ════════
  H('2025-03-02', 'journal', 'Import', P`
Gave it everything. Fourteen notebooks (Kirsty's nephew typed them over the winter, for money), three repositories, nine thousand four hundred highlights, the letters, the voice memos. It took the afternoon.

It feels like handing my diaries to three strangers on a train. They are called Claude, Codex and Antigravity, which sound like a solicitor, a filing cabinet and a fairground ride.

Rule: they may read everything. They may not change a word of mine. Their notes go in their own place and are signed.
`, { place: 'Leith', source: 'Typed directly into Alexandria (first native entry)', links: [], m: ['archive', 'theuth'] }),
  H('2025-03-04', 'conversation', 'First conversation with Claude', [], { source: 'Alexandria — preserved conversation', with: 'claude', links: ['ms-datum', 'c-wanda', 'h-2019-01-05'], m: ['mothers', 'doubt', 'archive'], turns: [
    T('ines', 'You have had two days with fifteen years of me. Before you say anything clever: what do you think I am doing? One paragraph. I will know if you are flattering me.', '2025-03-04T09:12'),
    T('claude', 'I don’t know yet, and two days of reading is not acquaintance. What I can describe is what the notes do, as distinct from what they say. They keep returning to records that admit their own limits: the chart’s E.D., Browne grading his ignorance, your father’s remark against the church bench mark. And they keep away from two things. One is any passage in which somebody is actually lost, as opposed to accurately uncertain. The other is your mother, who is in the journals constantly and in the manuscripts nowhere under her own description. I may be wrong about the second; Wanda Ormerod is not nothing. I would put it as a question rather than a reading: is the work about how to mark a doubt honestly, or about what it is like when the person who taught you to keep records can no longer read them? Those may be one subject. I can’t tell from here.', '2025-03-04T09:13'),
    T('ines', 'Wanda is nothing like her.', '2025-03-04T09:15'),
    T('claude', 'Understood. I have noted that you say so, and separately that Wanda pickles and your mother salts cod, and I won’t join those two notes unless you do.', '2025-03-04T09:15'),
    T('ines', 'Don’t.', '2025-03-04T09:16'),
  ] }),
  H('2025-03-15', 'conversation', 'Codex counts “white”', [], { source: 'Alexandria — preserved conversation', with: 'codex', links: ['ms-unlit', 'ms-unlit/07', 'h-2022-11-03'], m: ['whiteness', 'blank', 'archive'], turns: [
    T('ines', '@codex how many times do I use “white” in Unlit Coast. Do not interpret. Count.', '2025-03-15T16:40'),
    T('codex', 'At HEAD (5c2e1d0, 2025-03-14): white 187, whiteness 9, whitened 3, whitewash 2. By part: One 96, Two 71, Three 34. Densest chapter per thousand words: 7 (14 in 1,640 words, 8.5‰), then 14 (7.9‰). For comparison, “blank”: 23 at HEAD, down from 61 at 0d8f6b4 (2021-02-14). You have been replacing “blank” with “white” since e41c9d2 (2022-11-03), when chapter 7 was retitled: 31 of the 38 removals fall in commits within six weeks of that date. I have not interpreted this. I can list every instance with its sentence if you want the concordance.', '2025-03-15T16:40'),
    T('ines', 'I want it. I knew about the retitling. I did not know about the six weeks.', '2025-03-15T16:43'),
    T('codex', 'Attached to this note as a table, 201 rows, sortable by chapter, by commit of first appearance, and by the noun each instance modifies. The commonest noun is “paper” (19), then “water” (17), then “sheet” (12). “White” modifies a person once, in chapter 19: “the fourth was a boy, very white.”', '2025-03-15T16:43'),
  ] }),
  H('2025-04-02', 'conversation', 'Antigravity and the ping-pong ball', [], { source: 'Alexandria — preserved conversation', with: 'antigravity', links: ['h-2019-03-17', 't-moby-dick-42:26', 'ms-doubtful/03'], m: ['whiteness', 'snow', 'fog', 'light'], turns: [
    T('ines', '@antigravity the snow-blind entry, 17 March 2019. “It did not feel empty. It felt like too much.” Is there a name for that?', '2025-04-02T21:05'),
    T('antigravity', 'Two, from different shelves. The physiological one is the Ganzfeld, the “whole field”. In 1930 Wolfgang Metzger sat people in front of a smooth, evenly lit wall and found that after some minutes of perfectly uniform light they stopped seeing light at all. Not darkness: they said the field went away. The eye is a difference engine. Give it no edges and it has nothing to report, and the brain, underemployed, begins to supply. Polar pilots describe white-out as flying inside a ping-pong ball, which is also, conveniently, the apparatus: halve one, tape the halves over your eyes, sit facing a red lamp.', '2025-04-02T21:06'),
    T('antigravity', 'The other name is on your own shelf. Melville: whiteness is “the visible absence of colour; and at the same time the concrete of all colours”. I had been reading that as metaphysics. After Metzger it reads like a lab report. I suspect your plateau is not a metaphor for the blank chart; the blank chart may be a memory of the plateau, one that every sailor in fog has had. Proposal: three sessions, ten, twenty and thirty minutes. I will hold the 2019 entry and not show it to you until afterwards, and we compare line by line.', '2025-04-02T21:06'),
    T('ines', 'Where do I get a red lamp.', '2025-04-02T21:09'),
    T('antigravity', 'A bicycle rear light will do.', '2025-04-02T21:09'),
  ] }),
  H('2025-04-20', 'journal', 'The first discovery', P`
It put three things next to each other this morning without being asked: Garrow's sheet, Melville's "dumb blankness, full of meaning", and the snow-blind entry. A thin line between them and a sentence.

It is right. I knew it was right in 2021 when I wrote the chapter. What I did not know is that I had said "it felt like too much" in 2019, in those words, with my eyes shut, and then given the thought to Garrow two years later as if he had come by it honestly.

I am annoyed to be told. I have kept it.
`, { place: 'Leith', source: 'Alexandria journal', links: ['d-01', 'ms-unlit/07', 'h-2019-03-17', 't-moby-dick-42:26'], m: ['blank', 'whiteness', 'archive'] }),
  H('2025-05-11', 'journal', 'Montaigne and the clerks', P`
Told all three of them Montaigne's line, that a strong memory goes with infirm judgment, to see what they would do. Claude agreed, carefully, and wondered whether it applied to it. Codex said it could find no study supporting the correlation and listed four that did not. Antigravity sent me to Luria's mnemonist and then to a paper about London taxi drivers.

So that is what they are like.
`, { source: 'Alexandria journal', links: ['p-montaigne-1', 'w-mind-of-mnemonist'], m: ['forgetting', 'memory-art'] }),
  H('2025-06-21', 'journal', 'Back', P`
Opened Datum. Codex had laid the commit log beside the calendar, which I had never done: every long gap begins within a week of a date. February. November. The week of his birthday. It did not say what the dates were. It didn't need to.

Read Part One aloud, all of it, to the cat. It survives. Chapter 3 is four hundred words too long and I know which four hundred.
`, { place: 'Leith', source: 'Alexandria journal', links: ['ms-datum', 'ms-datum/03', 'cx-h-02'], m: ['fathers', 'datum', 'archive'] }),
  H('2025-07-06', 'letter', 'To Tobias: three clerks', P`
Dear Tobias,

You will disapprove. I have taken on three clerks, and none of them is a person. They have read everything I have written since 2011, including my letters to you (yours they have only as I transcribed them; I have kept the originals from them, out of some instinct).

One reads closely and worries. One counts. One goes off sideways and comes back with something from a physics journal. They have already told me two true things I did not want to know, and one false thing with great confidence.

Ines
`, { place: 'Leith', source: 'Letter (typed; printed and posted)', with: 'tobias', links: [], m: ['archive', 'keeper'] }),
  H('2025-07-22', 'letter-received', 'Tobias: do they mark their doubts?', P`
My dear Ines,

I do not disapprove. I had eleven clerks at one time and I will tell you what I learned from them. The good ones pencil a query in the margin. The dangerous ones are those whose work comes back clean.

So: do yours mark their doubts? If one of them tells you a thing and says how sure it is, and is sometimes less sure the following week, keep it. If any of them ever hands you a fair sheet with no queries on it, send it back.

The false thing said with confidence interests me more than the two true ones. What was it?

Yours ever,
Tobias
`, { place: 'Taunton', source: 'Letter; transcribed', with: 'tobias', voice: 'correspondent', links: ['h-2025-07-06'], m: ['doubt', 'keeper', 'gloss'] }),
  H('2025-09-13', 'journal', 'The experiment', P`
Did it. Half a ping-pong ball over each eye, micropore tape, the bike light on the bookshelf. Thirty minutes, timer.

Minute four: the red is everywhere and has no distance. Minute eleven or so: it goes. Not to black. To nothing, a no-colour, and I could not have told you whether my eyes were open. Minute twenty: a slow movement like weed in a current, which I know is me.

Antigravity is right about the physiology. It is the plateau. But it is wrong, I think, about what follows. On the plateau I was frightened because there was a ground somewhere and I could not see where. In the chair there was no ground to lose. A blank chart is the first kind. There is always a rock.
`, { place: 'Leith', source: 'Alexandria journal', links: ['h-2025-04-02', 'h-2019-03-17', 'ag-h-01', 'd-16'], m: ['whiteness', 'fog', 'blank', 'light'] }),
  H('2025-11-02', 'conversation', 'An argument with Claude', [], { source: 'Alexandria — preserved conversation', with: 'claude', links: ['cl-h-03', 'h-2019-01-05', 'd-18'], m: ['mothers', 'whiteness', 'forgetting'], turns: [
    T('ines', 'I have read your note. “The whiteness in both novels is the mother’s forgetting, displaced.” No.', '2025-11-02T22:31'),
    T('claude', 'Then I have put it badly or it is wrong, and I would like to know which. What I had was three things: that “white” in the manuscripts rises sharply after November 2019; that in the journals of the same months the white things are hers (her hair, the corridor, the labels); and that neither novel lets a mother be white, or blank, in so many words. I joined those. The joining is mine.', '2025-11-02T22:32'),
    T('ines', 'White rises after November 2019 because I began a novel about a chart in October 2019. Charts are white. This is the kind of sentence that gets written about novels, not the kind that helps to write them.', '2025-11-02T22:34'),
    T('claude', 'That is a fair distinction and I will keep it. I am marking the hypothesis rejected by you, with your reason. I am leaving the three observations in my notes as observations, unjoined, because they are still true as counts. One thing I would ask, and you can refuse: the 2019 list, “Things that are white and should not be trusted”. Item five.', '2025-11-02T22:35'),
    T('ines', 'I know what item five is.', '2025-11-02T22:36'),
    T('claude', 'Yes. I won’t raise it again unless you do.', '2025-11-02T22:36'),
  ] }),
  H('2025-12-19', 'journal', 'Who owns the datum', P`
The essay called "Datum" and the novel called Datum want the same four facts: Newlyn, the six years, the church, his remark. Whichever gets them, the other is a husk. I have moved the paragraph about the tide gauge between the two repositories five times this month; Codex showed me the diff, politely, as a ping-pong rally.
`, { source: 'Alexandria journal', links: ['ms-doubtful/09', 'ms-datum/17', 'ms-datum/06'], m: ['datum', 'fathers', 'palimpsest'] }),

  // ════════ 2026 ════════
  H('2026-01-19', 'reading-log', 'Thoreau, 19 January (any year)', P`
The Journal by date, as usual. Not much for today; went sideways to March 1842: "Was not Asia mapped in my brain before it was in any geography?"

No. That is exactly how you get the Mountains of Kong. A map in the brain before the survey is the father's map on the schoolroom wall.
`, { source: 'Alexandria journal', links: ['p-thoreau-journal-1', 'ms-unlit/07'], m: ['map-lie', 'unmapped', 'fathers'] }),
  H('2026-02-14', 'email', 'To Dervla: delivery', P`
Dervla,

March 2027 is possible for eight essays. The last three (Datum, On Being Called, Subsidence) are the ones about home and they are not written. Could the book be eight?

I.
`, { source: 'Email', with: 'dervla', links: ['ms-doubtful', 'ms-doubtful/09', 'ms-doubtful/10', 'ms-doubtful/11'], m: ['dark-wood'] }),
  H('2026-02-16', 'email-received', 'Dervla: no', P`
No. Eight is a very good collection about charts by a clever woman. Eleven is a book. The book does not exist without them, and you know it, because you put them last.

I'll move the date before I'll lose the three. Tell me what you need.

D. x
`, { source: 'Email', with: 'dervla', voice: 'correspondent', links: ['h-2026-02-14', 'ms-doubtful'], m: ['dark-wood', 'fathers', 'mothers'] }),
  H('2026-03-22', 'journal', 'The one that went up and down', P`
Took the photograph of Chester Way to show her. She looked at it a long time and said, "That's the one that went up and down." Then: "I stayed in. It was like being a cake."

I had forgotten that. I thought I had made it up. It is in chapter 1, given to Wanda, and I was proud of it.
`, { place: 'Chester', source: 'Alexandria journal', with: 'marina', links: ['ms-datum/01', 'ms-datum/14', 'c-wanda'], m: ['mothers', 'subsidence', 'forgetting', 'memory-art'] }),
  H('2026-05-09', 'fragment', 'The Fair Copy, third attempt (reverted)', P`
He drew it. In the end it took him eleven minutes: the pecked line down from the Rubha, the soft strokes for the fall of the ground, the crosses, the word. When it was done the west side looked like any other coast a man had seen once, and he found he could not now remember it any other way.

[Reverted. If he draws it there is no book. If he doesn't there is no chart. I have been in this corner since March.]
`, { source: 'Commit 6d1e0f2, reverted by a04b9c7 (unlit-coast)', links: ['ms-unlit/22', 'ms-unlit/07'], m: ['blank', 'map-lie', 'doubt', 'forgetting'] }),
  H('2026-06-02', 'journal', 'The lamp', P`
Cut the lamp from seven for the third time. Every draft, somewhere around the Africa paragraph, I have him light it, and every time it is me wanting to see what I am doing. He would not. It is July at fifty-eight north. He has light until eleven.
`, { source: 'Alexandria journal', links: ['ms-unlit/07'], m: ['light', 'surveying'] }),
  H('2026-08-14', 'journal', 'The gap in the register', P`
Went through the accession register for the Keepers essay, all thirty-three years, with her permission, which she gave by patting it.

It is unbroken. Every week of term from September 1974 to July 2007 there is at least one entry, even if it is only a replacement atlas. Except once: nothing between 2 November and 23 November 1980.

I was born on the fourth. I am the only gap in the record.
`, { place: 'Chester', source: 'Alexandria journal', with: 'marina', links: ['ms-doubtful/07', 'h-2022-01-30', 'ms-datum/13'], m: ['archive', 'mothers', 'blank', 'keeper'] }),
  H('2026-09-16', 'journal', 'She wrings the skirt', P`
Twelve was dead for a year and I could not see why. Today: she has been in the boat, her hem is wet. She wrings it out while she tells him about the names. That is all. A person with something to do with her hands can say anything.
`, { source: 'Alexandria journal', links: ['ms-unlit/12', 'c-marsaili'], m: ['sea-names', 'salt'] }),
  H('2026-10-28', 'conversation', 'Codex: continuity', [], { source: 'Alexandria — preserved conversation', with: 'codex', links: ['ms-unlit', 'c-tormod', 'ms-unlit/07', 'ms-unlit/19'], m: ['names', 'drowning', 'archive'], turns: [
    T('ines', '@codex before Part Three goes to Dervla: continuity. Everything.', '2026-10-28T10:02'),
    T('codex', 'Eleven items; three matter. (1) Marsaili’s brother is Ruairidh in chapters 12 and 16 and Tormod in 18 and 19. Tormod first appears at 5e0c1aa (2026-08-30, “Nine Names”). (2) The Kittiwake lies “in the sound” in chapter 7, but chapter 3 establishes that Trosay has no sound, only an open roadstead east of the landing place. (3) Garrow observes his latitude “on the beach” in 7; in 4 the observation spot is the flat rock by the tide pole. Minor: the boy is fourteen in chapter 1 and “not yet fourteen” in chapter 14, five months later. Minor: double elephant is given as 40 × 27 inches; the trade size is 40 × 26¾. I assume the rounding is Garrow’s. The remaining six concern the dialogue dashes and are in the attached list with line numbers.', '2026-10-28T10:02'),
    T('ines', 'Tormod. He is Tormod. Why did I do that?', '2026-10-28T10:05'),
    T('codex', 'I can tell you when, not why. For what it is worth: Ruairidh occurs 23 times, and none of them is in a sentence where he is dead. Every sentence that states the drowning uses “her brother” or, from August, “Tormod”.', '2026-10-28T10:05'),
    T('ines', 'Christ.', '2026-10-28T10:06'),
  ] }),
  H('2026-11-08', 'letter-received', 'Tobias, in his niece’s hand', P`
My dear Ines,

This is in Harriet's hand because mine has given up fine work, which for a man of my trade is a comedy I am trying to enjoy. They want me in Musgrove Park for a few days to look at the engine.

I have been thinking about your island. I should like to see the west side of it before I am much older. E.D. is all very well for reefs. For a book I think you are going to have to send the ship.

I enclose the brush. Sable. It has painted out eleven rocks and a wreck and I should like it to be somewhere it will be understood.

Yours ever,
Tobias
`, { place: 'Taunton', source: 'Letter, dictated; a no. 1 sable brush enclosed', with: 'tobias', voice: 'correspondent', links: ['ms-unlit/22', 'ms-unlit/24', 'ms-doubtful/01', 'h-2021-06-18'], m: ['doubt', 'keeper', 'blank'] }),
  H('2026-12-04', 'journal', 'The bracket', P`
Put the bracketed note back into twenty-one. It is not a chapter; it is me standing in the doorway of one. But the three versions with the page filled in were false, and the two with it left empty were clever, and I would rather have an honest hole. Garrow would mark it. P.D.
`, { source: 'Alexandria journal', links: ['ms-unlit/21', 'ms-datum/13', 'h-2026-08-14'], m: ['blank', 'doubt', 'archive'] }),
  H('2026-12-13', 'reading-log', 'Sei Shōnagon in bed', P`
The Pillow Book, late. Her lists of things that have lost their power: a large boat high and dry at low tide. A woman who has taken off her wig.

Tomorrow the page for December again. It is December.
`, { place: 'Leith', source: 'Alexandria journal', links: ['w-pillow-book', 'ms-unlit/21'], m: ['tide', 'archive'] }),
  H('2026-12-14', 'list', 'Monday', P`
Brush from Tobias: frame it? No. Use it.
Ring Lucía re Christmas, who is driving.
Twenty-one.
Ask Codex whether anybody in either novel ever finishes a page.
Reply to Dervla.
Twenty-one.
`, { place: 'Leith', source: 'Alexandria journal', links: ['ms-unlit/21', 'h-2026-11-08'], m: ['archive', 'keeper'] }),
];
