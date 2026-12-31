# Mouse-only navigation errands — baseline on `trial/next` (`f708014ef0`)

Measured in Proof dark at 1920×1080 with the left bar, mouse only, on a filled archive (ten seeded books, three manuscripts, forty notes across subfolders, nine book marks, one saved Ask answer in `summons/s-1.json` with a fresh window state). Any errand taking **> 2 presses** or **leaving you without a direct way back** is flagged.

## Core 1–12 (for before/after comparison when `5763`, `6b39`, and `2d8f` join)

| # | Errand | Before (`f708014ef0`) | Wrong turns / trouble | After (`5763`+`6b39`+`2d8f`) |
|---|---|---|---|---|
| 1 | Library → book `About` → Back | **2** (1 fwd, 1 back) | Must hover spine and wait for settle to reveal `About` (`2d8f` changes 1st/2nd press). | _pending_ |
| 2 | Library → open book → Back | **2** (1 fwd, 1 back) | No visible Back in folded Reader; had to hunt left edge to peek rail (`#1796`, `5763`). | _pending_ |
| 3 | Reader (facing pages, bars away) → Back to Library | **1** (+ edge hunt) | Top-left corner hover wakes nothing; only mid-left edge peeks rail (`#1796`, `5763`). | _pending_ |
| 4 | Reader (facing pages) → `Contents` → another chapter → Back | **3** (2 fwd, 1 back) | **> 2**: bottom hover + `Contents` + chapter, then left-edge hunt + `Back`. | _pending_ |
| 5 | Reader (facing pages) → change `Type` size → resume | **3** (3 fwd, 0 back) | **> 2**: bottom hover → `Type` → `+` → click outside. | _pending_ |
| 6 | Reader → subfolder note (`Characters/Clara`) → Back to book | **6** (3 fwd, 3 back) | **> 2 & wrong turn**: opening folder pushes `#human-memory/f/Characters` into history; 1st Back hits folder list instead of Reader (`6b39`). | _pending_ |
| 7 | Notes (`Characters/Clara`) → sibling folder note → Back | **4** (2 fwd, 2 back) | **> 2 & wrong turn**: 1st Back hits `#human-memory/f/Fieldwork` instead of `Clara` (`6b39`). | _pending_ |
| 8 | Library → open yesterday's note (not last-opened) → Back | **4** (2 fwd, 2 back) | **> 2 & wrong turn**: `Notes` opens last-opened note first, so 1st Back lands on last-opened note instead of Library. | _pending_ |
| 9 | Library → last chapter written in Studio → Back | **3** (1 fwd, 2 back) | **> 2**: folded Studio edge hover did not peek rail; needed `#rail-edge` click + `Back` (`#1796`, `5763`). | _pending_ |
| 10 | Studio chapter → dashboard → `People` → return to dashboard | **4** (2 fwd, 2 back) | **No way back**: closing `People` stranded in chapter with folded rail (mended in `#1796`). | _pending_ |
| 11 | Studio chapter → open book `Beside` draft → close | **4** (3 fwd, 1 close) | **> 2**: `Beside` opens on `Notes` tab first (`Beside` → `Books` → book → `×`). | _pending_ |
| 12 | Graph → `Find` → open item → Back to Graph | **4** (3 fwd, 1 back) | **> 2**: `Find` → hit → card `Open`, then left-edge peek + `Back`. | _pending_ |

## Errands 13–20 (rest of app)

| # | Errand | Before (`f708014ef0`) | Wrong turns / trouble |
|---|---|---|---|
| 13 | Morning → resume book → Back | **2** (1 fwd, 1 back) | Left-edge peek needed in folded Reader (`#1796`, `5763`). |
| 14 | Folded Reader → mouse `Search` → Book 2 → Back | **3** (2 fwd, 1 back) | **> 2**: edge-peek + `Search` + hit, edge-peek + `Back`. |
| 15 | Library → Notes `Marks` → copy a mark quote to Studio | **9** (detour) | **> 2 & wrong turn**: `#human-memory/marks` rows have only `Edit` and `Delete`, no `Copy` button; forces opening Reader, re-selecting, copying, and returning. |
| 16 | Library → find yesterday's saved `Ask` answer by mouse | **Dead end** | **No way there**: empty `Ask` shows no link to saved answers (even less with no agent configured), and empty `Search` `Lately` omits saved `summons/*.json` whenever `store.get('lastAnswer')` is unset (fresh window / synced device). |
| 17 | Library → `Marked` filter → `Your reading` → Back | **3** (2 fwd, 1 back) | **> 2**: works cleanly and preserves `Marked` on Back. |
| 18 | Notes → `Daybook` → note → Back to Daybook | **4** (3 fwd, 1 back) | **> 2**: `Notes` → `Daybook` → note → `Back`. |
| 19 | Library → `Settings` → section → Back | **3** (2 fwd, 1 back) | **> 2**: 1st Back returns directly to Library. |
| 20 | Studio dashboard → Project 2 → `Sources` → Back | **3** (2 fwd, 1 back) | **> 2**: 1st Back returns directly to Project 2 dashboard. |

## Three worst conflict-free mends (built on `frame/mouse-errands`)

Left-bar hover (`5763`), Notes single-folder navigation (`6b39`), Library 1st/2nd press (`2d8f`), and folded-corner Back/Studio dashboard return (`#1796`) are already owned elsewhere. The three worst remaining mouse-only troubles with zero overlap:

1. **Saved Ask answers reachable in empty `Search` `Lately` (`E16`, dead end → 2 clicks + 1 Back)**: `latestSavedAnswer()` falls back from `store.get('lastAnswer')` to the newest saved conversation in `A.summons`, keeping `Last answer` visible in `Lately` across fresh windows and synced devices.
2. **Quiet `Earlier` button inside empty `Ask` (`E16`, dead end → 2 clicks + 1 Back)**: when opening `Ask` with no turns and empty input (including when no agent is configured yet) and a saved answer exists, show one quiet word (`Earlier`) that opens the newest saved answer in place or beside its passage.
3. **One-click `Copy` on Marks rows (`E15`, 9-click Reader detour → 3 clicks)**: add a quiet `Copy` button beside `Edit` and `Delete` on every mark row with a quote in Notes Marks and Daybook, copying the quote cleanly without leaving the page.
