# Navigation Errands (Proof dark, 1920×1080, left bar, mouse only)

Ten real errands walked on `origin/trial/next` (`f321b8cd9f`) with a filled archive (ten seeded books, three projects, forty notes), ranked worst first.
Trouble codes: **(a)** must look for the way, **(b)** Back does not do what you expect, **(c)** the page you return to is not as you left it, **(d)** two things do the same or one word means two things.

1. **Reader (facing pages) → add a line to a character's note → Back to the exact same line** *(and Reader → Search → another book → Back)*
   - **Clicks:** 7 clicks (wake mid-left edge sliver → `Notes` → folder → character note → body → `Back` → `Back`; 5 clicks via Search).
   - **Trouble:** **(a)** In folded facing-pages Reader, `#back` and `#forward` live off-screen and `#rail-edge svg` is hidden (`display: none`). Moving to the top-left corner where Back lives on every other screen wakes nothing; clicking the middle of the page brings `.read-foot` with still no Back/Forward or top-left unfold icon, forcing a hunt for a 16×76 px mid-left sliver and a 500 px climb to `#back`. **(b)** Pressing `Notes` opens the previously visited note (`last.notes`), so opening a different note pushes a second step and the first `Back` returns to the unwanted prior note instead of the book. **(d)** Reader's foot says `Search` (in-book) beside the rail's `Search` (whole archive), and Reader's rail says `Details` for the same book page Library calls `About`.
   - **Best mend:** Show quiet, theme-drawn folded-corner Back/Forward (`#rail-ways`) beside `#rail-edge`'s unfold icon at top-left whenever bars are awake in folded Reader and Studio writing (staying invisible while reading/writing quietly), and wake bars softly when moving into that top-left corner in facing pages. *(Mended in this PR.)*

2. **Find what I marked last week in another book and quote it in my Studio chapter** *(and open a book/note beside a draft)*
   - **Clicks:** 9–11 clicks via `Notes → Marks` (no direct copy on a mark row, so you leave Marks for Reader, re-select, copy, wake folded rail, return to Studio, paste), or blocked by guessing in Studio's foot.
   - **Trouble:** **(d)** In Studio writing with the left bar open, the single word **`Notes`** appears four times meaning four different things: `#places` (`#human-memory`), Studio drawer tab (project notes), Studio rail `Project` grid (linked Notes folder), and Studio foot (`Alt B`, which actually opens **Books**, Chapters, Notes, or Questions side-by-side to quote from). Nobody trying to quote from another book beside a chapter guesses `Notes`. **(d)** Reader's foot says `Search` alongside the rail's `Search`; Sources says `Export` alongside Studio's `Export` (`#export/<id>`); Reader's rail says `Details` where Library says `About`. **(a)** Marks in `#human-memory/marks` offer only `Edit` and `Delete`, with no one-click copy.
   - **Best mend:** One word for one thing — Reader foot `Search` → **`Find`**, Reader rail `Details` → **`About`**, Sources foot `Export` → **`Bibliography`** (alongside `trial/next`'s `Beside` and `Note folder` in Studio). *(Mended in this PR; direct `Copy` on Marks stays a clear next follow-up.)*

3. **Studio dashboard → open Project 2 → inspect People / Days / Versions / Sources → return to the dashboard**
   - **Clicks:** 5–6 clicks, plus an extra `Studio` click to recover after closing `People`, `Days`, or `Versions`.
   - **Trouble:** **(b)/(c)** Clicking `People`, `Days`, or `Versions` from the Studio dashboard (`#studio/<ms>/home`) opens `#studio/<ms>/<ch>?panel=…` (replacing the address to the chapter). Pressing `×` or `Escape` closes the panel and strands you inside the chapter editor with the left bar suddenly auto-folded away instead of returning to the dashboard you came from. **(d)** On `#sources`, the page foot says `Export` right next to Studio's `Export` in the left rail.
   - **Best mend:** Remember when `People`, `Days`, `Versions`, or `Sources` was opened from the Studio dashboard (`&from=home`), and return cleanly to `#studio/<ms>/home` on `×` / `Escape` unless the user jumped into the text. *(Mended in this PR.)*

4. **Ask about a passage, look at the answer again tomorrow**
   - **Clicks:** 3 clicks if you remember which book it was in (open book → wake folded rail → `Questions` tab); 4+ clicks via Search if you remember a word from the question; dead end from `Ask`.
   - **Trouble:** **(a)** Tomorrow morning on the Morning page or Library, clicking `Ask` opens an empty box with no past answers, and empty `Search` (`Lately`) only shows `store.get('lastAnswer')` — a single localStorage entry that is absent on a fresh window/synced machine or overwritten by the next question. Unless you remember which book held the passage (to use the Reader rail's `Questions` tab), you must remember a keyword to search.
   - **Best mend:** Fall back in empty Search `Lately` to the newest saved entry in `A.summons` when `lastAnswer` is empty, and add a single-word `Answers` (or `Past`) link inside empty `Ask` when saved answers exist.

5. **From a Graph point → to the note → to the book it quotes → Back → Back to Graph**
   - **Clicks:** 6 clicks (`Graph` → dot → `Open` → book link → wake folded Reader rail + `Back` → `Back`; drops to 5 with Mend 1).
   - **Trouble:** **(a)** Stepping back out of the quoted book in folded Reader hits the same hidden-Back trap as Errand 1. **(c)** Clicking `Open` on a Graph card calls `putDown()` and saves `selected: null`, so returning via two `Back` clicks restores camera and briefly flashes the dot, without reopening the ties card if you wanted to visit a second linked item *(deliberate so whole-graph Ask does not target the old node — keep `state.about` clear on Back, or offer a quiet card-only restore)*.
   - **Best mend:** Mend 1 removes the extra folded-Reader click; keep `state.about` null on Back to preserve whole-graph Ask.

6. **From folded Reader (facing pages) → Search by mouse → jump to Book 2 → Back to Book 1 at exact page**
   - **Clicks:** 5 clicks (wake mid-left sliver → `Search` → type → hit → wake sliver + `Back`; drops to 4 with Mend 1).
   - **Trouble:** **(a)** Opening `Search` from folded facing-pages Reader still requires the mid-left edge sliver (`#to-search` is only inside `#head`), and returning to Book 1 required a second sliver hunt before Mend 1. **(c)** Once back on Book 1, the exact sheet restores cleanly.
   - **Best mend:** Mend 1 restores the top-left unfold icon and 1-click Back right beside it when bars wake in facing pages.

7. **Studio writing → open another book or chapter beside the draft → quote → Back to dashboard**
   - **Clicks:** 4–5 clicks once you know the button (`Beside` → `Books` → book → select & quote → `Studio` / `Back`).
   - **Trouble:** **(d)** Foot button collided with `Notes` (now `Beside` on `trial/next`, paired with `Note folder` in the rail). **(a)** In folded Studio writing, `#back` was hidden off-screen until the left edge was hovered or clicked.
   - **Best mend:** Mend 1 (folded-corner `← →` at top-left when awake).

8. **Change type size while reading (facing pages) and keep reading on the same page**
   - **Clicks:** 4 clicks (click page center → `Type` → `+` → `×` or click outside).
   - **Trouble:** **(a)** With bars hidden (`body.book-away`), there is no visual cue at rest that clicking page center or hovering the bottom 48 px strip wakes `Type` (acceptable for pure-paper reading, helped by Mend 1's top-left corner wake). **(c)** Closing `Type` holds bars visible and keeps the exact passage in sight cleanly.
   - **Best mend:** Keep pure paper at rest; Mend 1's corner/middle wake keeps top-left navigation and bottom foot in sync.

9. **Library: filter to `Marked` → `Your reading` → Back; hover book → `About` → Back**
   - **Clicks:** 5 clicks (`Marked` → `Your reading` → `Back` → hover + `About` → `Back`).
   - **Trouble:** **(c)** `Your reading → Back` and `About → Back` preserve the `Marked` filter and shelf scroll cleanly, but switching between two shelf filters (`All → Marked → Being read`) does not push a history step, so `Back` leaves Library instead of stepping to the previous filter. **(a)** On `#library/<id>/details`, the left column keeps the shelf's `Shelves` and `Order` lists rather than book-specific links.
   - **Best mend:** Keep filter switches lightweight (avoid bloating Back history), and consider showing book chapters/marks in `#rail-here` on `#library/<id>/details`.

10. **Notes: deep folder → follow `[[wikilink]]` → Daybook → Back → Back**
    - **Clicks:** 5 clicks (folder → note → `[[link]]` → `Daybook` → `Back` → `Back`).
    - **Trouble:** **(c)** Back from Daybook to the linked note and back to the first note restores exact content and scroll cleanly with zero jump. Minor **(a)** friction: only the single last-opened note is named beside `Notes` in `#places`, so reaching any other note inside a nested folder from another place still takes 3–4 clicks by mouse.
    - **Best mend:** Keep `#places` calm (one continuation name per place); Notes' top `.nc-recent` rows inside folders already cover recent switches once in Notes.
