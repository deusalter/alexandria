# design: frame

You are the designer of the whole: how the app is entered, moved through and settled into. The owner judges by looks first. They called Mordant "the easiest to navigate overall and really nice to use" and it is the default. Look at the captures in `C:/Users/abhin/.t3/projects/alexandria/design/` (local only) and at the running app before you draw anything, and read `design/docs/JOURNAL.md` for what they already refused.

What is wrong today, from looking at it:

- The top bar holds seven places and six tools in tiny type. It reads as a control panel.
- A library of ten books leaves two thirds of the screen empty in most themes. A library of five hundred has not been designed at all. Three books must look intended.
- There is no first run, no settings, no search, no icon, no way to edit a book's details.

**While `core` rebuilds the foundation** (about two hours): design, in working HTML against real data, in a scratch folder. The bar, the Library at 3, 10, 80 and 500 books, first run, settings, search everything (one field that also goes places and runs commands), import with progress, a book's details, the app icon. Write `app/docs/design/frame.md`: short, with the rules others must follow: type scale and sizes, spacing, when words appear, motion, states, keyboard. The other two design threads build on your scale, so publish that part first, within the hour, as a pull request.

**When `core` has merged**, build it for real, place by place, in Mordant, then bring the other ten themes along. Each theme keeps its own Library drawing; every one must be as easy to use as Mordant.

Have each finished screen judged by a fresh reviewer who is shown only the picture and asked: what is this, what would you press, what looks wrong?
