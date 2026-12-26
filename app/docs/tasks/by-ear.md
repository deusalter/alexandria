# proof 8: by keyboard and by ear

For someone who built none of this. Read, write and search for an hour without a mouse, and once without a screen. Whether the step is finished is yours to say, not that of whoever mended it. The rest of [proof](proof.md) holds here too: your own worktree, port and archive, made-up or public-domain material, findings worst first.

**Start from what a person would have:** the app, and `?`, which lists every key. Do not read the code or [what you hear](../BY-EAR.md) before your first hour. A key you had to look up in either is a finding.

## Without a mouse

Put the mouse away. At every step: do you see where the keyboard is, does `Esc` bring you back to where you were, and is it ever nowhere?

1. Bring in a book of your own, and three of the ten classics.
2. Find one of them on the shelf, change the order of the shelf, open its details, mend its title.
3. Open it and go to the seventh chapter.
4. Read three pages, and go back to where you began.
5. Choose a sentence and mark it. Choose three together and mark those.
6. Write a note beside a sentence, change it, take it away, bring it back.
7. Find a word in the book, go to the third place it stands, and return.
8. Set a bookmark, leave the book, and come back to it.
9. Make the letters larger and the lines shorter.
10. Follow a footnote and return.
11. Begin a novel and name its first chapter.
12. Write two paragraphs, then a second chapter.
13. Change the order of the two chapters, and undo that.
14. Find a word in your manuscript and replace it in one place only.
15. Put in a footnote, and leave a note to yourself.
16. Lay a book beside the page and quote a sentence of it.
17. Look at an earlier version of the chapter and bring one passage back.
18. Export it to Word, and find the file.
19. Write a note, link it to another, and follow the link both ways.
20. Write in today's page, and find last month's.
21. Rename a note, move it to a folder, and look at how it was on an earlier day.
22. From anywhere, find a sentence of which you remember three words, in a book, in a note and in your manuscript.
23. Walk the graph from one of your books to another, and say why they are tied.
24. Keep one discovery and contest another.
25. Ask an agent about a sentence, only if one is set up on your computer: it uses the person's own account.
26. Undo what an agent rearranged, one step and then all of it.
27. Change the theme, day and night, and do 3 to 6 again in two other themes.
28. Do 3 to 6 and 11 to 14 again with Windows' high contrast, and with the text at 200%.

## By ear

Then turn the screen off, or do not look at it. Begin with these, and write down what you heard beside what you needed to know:

29. Open the app. Where are you? Which books do you have? Which one did you read last?
30. Open it, read on for a page, mark a sentence and write a note beside it.
31. Go to another chapter and back. Do you always know which one you are in?
32. Begin a piece, write a paragraph, save it, and read it over word by word.
33. Find the note from 30 again without going to the book first.
34. Find out what the app is doing while something takes long: bringing in a book, exporting, waiting for an answer.

A screen reader keeps single letters for itself, so hold `Alt` with them. NVDA leaves a field with the first `Esc`; the second is the app's.

## With NVDA, on GitHub

Do not start NVDA or Narrator on a computer that others use. A machine at GitHub takes about five minutes:

1. On a branch of your own, put the keys you want pressed into the tables of `app/docs/BY-EAR.md`, a row each: ``| `Alt J` | what you expect |``, or words in curly quotes to type them. It begins in the Library with one book, *The Northern Soundings*.
2. From `app/`, `node scripts/aloud.mjs --dry` presses them in a hidden browser, without NVDA, and says where something else came than you expect.
3. Push, and `gh workflow run aloud.yml --ref <your branch>`. One run at a time.
4. When it is done, `gh run download <number> -n aloud -D <folder>`. `aloud.md` has every key and what NVDA said, `nvda.log` everything, `at-the-end.png` the last picture. A run is marked failed when a row gave something else than you wrote; what was heard is there all the same.

It knows the keys of a plain keyboard with `Ctrl`, `Alt` and `Shift`. It cannot tell you how a voice sounds, how long a silence is, or what JAWS, Narrator and VoiceOver say: none of them has been tried.

## Known not to work

You need not report these again, unless they weigh more than we thought.

- Read line by line, words in a book hold the marks where they may be broken. Most voices pass over them; whether all do has not been tried.
- `Shift ↑` carried far past the first words of a chapter can leave the whole chapter chosen. `Esc` and `J` put it right.
- `Enter` on *Skip to the page* makes NVDA say that button and the window's name again before the book.
- A note that could not be saved, or was changed elsewhere, is not said while another book is open.
- Following a tie of the graph that is a discovery says its title and what it claims, but not what stands at the other end.
- On a discovery's card in the graph, a screen reader's own cursor may not reach the passages quoted, nor "and N more" under a long list of ties. Not tried with one.
- "… has answered." is followed at once by what the agent rearranged, so probably only the second is heard.
- When the ten classics have been added while you were elsewhere in the app, nothing says so once you are back in the Library.
- *Hold: as it was* lets go at once when held with `Space` or `Enter`. `U` works.
- A name a file cannot have, such as `...`, stays in a note's field and heading while the file keeps the old one.

The rest is in the issues `core: known gaps`, `page: known gaps` and `mind: known gaps`.
