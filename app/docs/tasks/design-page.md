# design: page

You are the designer of the two places a person spends hours in: the Reader and the Studio. The measure is a well-made book and a quiet desk. Look at the captures in `C:/Users/abhin/.t3/projects/alexandria/design/` (local only), the running app, and `design/docs/JOURNAL.md` first.

**Reader**: the page itself (measure, leading, size, hyphenation, real small capitals and figures, verse, block quotations, pictures, footnotes beside the line they belong to); a chapter opening worth arriving at; scroll and turned pages, both; contents, place in the book, search in the book, bookmarks, going back after following a note; marking and annotating with the fewest moves; the agents' margin when it is empty, busy and crowded; settings for type that stay out of the way; two pages side by side at 1920; a PDF page beside its text.

**Studio**: a novelist's eighty chapters and an essayist's one page. Writing with nothing else on the screen; a structure you can move around (parts, chapters, scenes, notes to self); find and replace; targets if wanted; versions you can compare and bring back; comments from agents that never touch the words; citations and footnotes for essays; a companion pane for the book or note being written about; undo that survives closing the app. Typing never lags in a 200,000-word manuscript. The present editor is thin: choose its foundation deliberately (ProseMirror and CodeMirror are acceptable; a hand-made one needs a strong case) and say why.

**While `core` rebuilds the foundation** (about two hours): design in working HTML against real books, in a scratch folder, and write `app/docs/design/page.md`. Take the type scale from `app/docs/design/frame.md` as soon as it lands. **When `core` has merged**, build it: Reader first, then Studio, in Mordant, then all eleven themes, day and night.

The engines come from `import`, `export` and `scholar`; read their task files and say early what you need. Have pages judged by fresh reviewers shown only the picture beside a photograph-quality page of a good printed book.
