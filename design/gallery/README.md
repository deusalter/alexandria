# The gallery

`design/index.html` is a local gallery for the whole Alexandria design exploration: a curator's wall and catalogue for looking at, comparing and annotating every identity, graph, study, mockup, review and exhibition sheet. It is plain HTML, CSS and ES modules. There is no build step and nothing is fetched from the network at runtime.

```sh
npm start            # serves the repo on :4173, rebuilds the manifest, opens http://localhost:4173/design/
npm run manifest     # writes design/manifest.json once (for other static servers)
```

## How it works

- **`design/tools/manifest.mjs`** scans `design/` and describes everything in it: directions, mockup sets, graphs, studies, research, reviews (with their `## <id>` sections and evidence folders), exhibition, docs (including `docs/JOURNAL.md`, the handoffs, image folders under `docs/`, and the model recorded by each agent in `docs/agents/*.txt`), plus any unknown top-level folders. Image sizes come from reading file headers (PNG, JPEG, WebP, GIF, SVG), cached by mtime. Building it takes about 0.2 s.
- **`design/tools/static.mjs`** builds the manifest fresh for every request to `/design/manifest.json`, and also writes it to disk (only when the contents changed). `serve.mjs` builds it once at startup too. Reloading the page therefore always shows what is on disk; you never need to restart the server. `shot.mjs` uses the same server, so it sees the live manifest as well. The server is read-only except for `PUT /design/exhibition/owner-verdicts.json` from localhost (valid JSON under 64 KB, written atomically). The module's existing exports (`ROOT`, `createStaticServer`, `listen`) have not changed.
- **`design/tools/thumbs.mjs`** generates screen-size WebP thumbnails into `design/exhibition/thumbs/` (mirroring source paths under `design/`, skipped by the manifest) for the Exhibition page's captures, graph stills, innovation showcase crops and print sheets. Safe to re-run; skips up-to-date thumbnails, and the page falls back to the original image when a thumbnail is missing.
- **`design/gallery/js/`**:
  - `app.js`: the router and every view
  - `exhibition.js`: the screen-native Exhibition page (identities one surface at a time or 8-surface matrix, graph visualizers one condition at a time or 6-condition matrix, innovation showcase from `showcase.json`, reading list, print sheets, and Keep / Maybe / Out verdicts saved to `design/exhibition/owner-verdicts.json` with silent localStorage fallback)
  - `lightbox.js`: the image viewer
  - `md.js`: markdown via the vendored `shared/vendor/marked.esm.js` (marked 18.4.2, MIT). Relative links and images are resolved, and `.md` links open inside the gallery.
  - `reviews.js`: splits reviews into sections and parses scores
  - `store.js`: picks, notes and preferences, kept in localStorage
  - `util.js`: shared helpers
- **Fonts** come from the pantry: Newsreader (titles and text), Anybody condensed (labels) and Martian Mono (paths and numbers). None of the nine directions uses these as its signature face. The page has three wall colours: dark, mid-grey and paper.

### How the manifest is derived (it is tolerant everywhere)

| Source | What is used | Fallback |
|---|---|---|
| `shell/` | `index.html`, `themes/<id>/theme.js` (name and `swatch` hex colours read with regexes, never executed) and `theme.css`, `shots/` (`<themeId>-0N-<place>.png`, `agent-0N-<what>.png`, and any other images), top-level `.md` notes (`NOTES.md`, `THEME-CONTRACT.md`) | Missing folder, missing `theme.js`, or empty `shots/` produce empty lists. Excluded from `other`. |
| `themes-prep/` | Sub-folders (excluding `_`-prefixed) with `specimen.png` and optional `index.html`, attached under `shell.specimens` | Missing folder gives an empty list. Excluded from `other`. |
| `directions/<id>/meta.json` | name, tagline, premise, palette, fonts, surfaces (routes), shots with surface and caption, keys, `hero`, `weaknesses` / `knownWeaknesses` / `unresolved`; unknown fields are kept in `extra` and shown on the data sheet | No `meta.json` gives `status: "in-progress"`, shown as a quiet "in progress" plate. Routes default to `index.html#<surface>`. Shots missing from meta are still listed, with the surface guessed from the file name. |
| `directions/<id>/shots/` | every image and video | Shots that meta lists but are missing on disk are skipped. |
| Known weaknesses | `meta.weaknesses` (or the alternatives above) | the "What is unresolved / weaknesses / limitations" section of `DESIGN.md` |
| `mockups/<id>/mockups.json` | images, surface, caption, prompt | Files on disk without an entry are listed. A combined surface such as `memory-discovery` maps to several surfaces. A folder whose name starts with `_` is treated as a probe. |
| `graphs/<id>/meta.json` | all fields, shots, video, url, ambientUrl | far/mid/near stills are found by file name, `NOTES.md` by convention |
| `studies/<id>/meta.json` | `studies[]` with shot, video, frames, variants and solo url | Loose files are attached to the piece whose id they start with. A study with no meta (typography, for example) shows its shots and live bench. |
| `reviews/*.md` | title, byline, `## <id>` sections | Evidence is `reviews/evidence/<folder>`, where the folder name may be a prefix of the review's file name. Evidence folders with no review yet are shown as "evidence filed". |
| `exhibition/` | PNG sheets grouped by folder (`directions/<id>.png` is matched to its identity), markdown texts, other HTML pages, `originals/`, `showcase.json` (rendered as Best ideas on `#/exhibition`) and `owner-verdicts.json` (Keep / Maybe / Out verdicts) | Folders whose names start with `_` (for example `_specs/`) and `thumbs/` are hidden from the manifest. A missing or empty folder shows "Not yet". |

Scores in reviews are read from markdown tables (a row that names an id or a direction name, with a column header such as "Artistic potential", "Implementation", "AP", "IQ" and so on) and from prose of the form "artistic potential 7/10". Table scores take precedence over prose. The matrix on `#/reviews` groups rows into identities, graph visualizers and studies.

## Adding new work so it appears

Put it where the existing work lives and reload the page:

- A new direction goes in `directions/NN-name/`. It needs `meta.json` (same shape as the others), `shots/` and `index.html`. Twelve or more directions hang four across on wide screens.
- A new graph goes in `graphs/<id>/`, with `meta.json`, `shots/01-far.png 02-mid.png 03-near.png …`, `shots/ambient.webm` and `NOTES.md`.
- A new study goes in `studies/<id>/`, with `meta.json` (`{ title, studies: [{ id, title, note, url, shot, video, frames, variants }] }`) and `README.md`.
- Reviews go in `reviews/<id>.md`, with `## <direction-or-graph-id>` sections, plus `reviews/evidence/<id>/`.
- Exhibition sheets are PNGs anywhere under `exhibition/`, optionally with a same-named `.html` file. Texts are `.md`. Use `_folders` for anything the gallery should not show.
- Docs are `.md` files in `docs/`. `docs/JOURNAL.md` is listed first.

Screenshots can be renamed or added freely. Captions come from `meta.json`; a file without a caption still hangs, labelled with its file name.

## Using it

- **Routes** (all deep-linkable):
  - `#/` home (with a featured entry for The app above Identities)
  - `#/shell` The app: launch link, theme rows with captures, agent captures, notes, and `themes-prep` specimen studies (lazy-loaded with fixed aspect-ratio boxes; tall specimens crop to the top and open full in the viewer)
  - `#/d/<id>[/<surface>]` an identity
  - `#/compare?s=<surface>&layout=2|3|strip&src=proto|mock|pair&pin=a,b,c&live=1`
  - `#/graphs`, `#/g/<id>`
  - `#/studies`, `#/s/<id>[/<piece>]`
  - `#/mockups[/<id>]`
  - `#/research`, `#/doc/design/…md`
  - `#/reviews`, `#/review/<id>`
  - `#/exhibition`, `#/docs`, `#/picks`
  - Adding `?lb=/design/…png` to any route opens that image in the viewer.
- **Keys:**
  - `/` find anything
  - `W` change the wall colour
  - `.` show file paths
  - `C` compare the current surface
  - `[` `]` previous or next item
  - `?` show all keys
  - In compare: `1`–`8` choose the surface, `L` changes the layout, `S` changes the source, `V` turns live view on or off, `P` pins the cell under the pointer, `Esc` clears pins.
  - In the viewer: arrow keys step through images, the wheel zooms and dragging pans, `+` `-` `0` `1` zoom (in, out, fit, actual size), `M` marks, `N` adds a note, `Esc` closes.
- **Picks:** the red dot marks an item and "note" adds a private note. Both are stored in localStorage under `alexandria.gallery.*`. `#/picks` lists them and exports them as Markdown or JSON.
- **Testing empty states:** `design/index.html?manifest=/design/<other>.json` loads a different manifest.

## Known limitations

- Most views use the designers' full-resolution PNGs directly; the Exhibition page uses pre-generated WebP thumbnails in `design/exhibition/thumbs/` (built with `node design/tools/thumbs.mjs`) and opens the full-resolution file in the viewer.
- Small images are never enlarged past their own pixels, and HiDPI files named `@2x`, `-2x` or `x2` are capped at half their width. The cover-cropped plates on the home page and in contact grids are the exception: they fill their frames.
- Live views are 1600×1000 iframes scaled to fit, so a prototype's responsive behaviour at other sizes is not shown. Turning on live view for all twelve directions in compare starts twelve prototypes at once, which is heavy for the WebGL graph routes.
- Review score parsing is best effort. A score written in an unusual way is not read into the matrix, though the review still renders in full.
- Picks live in one browser profile. Export them to keep them.
- Surfaces are assigned from `meta.json`, or else guessed from the file name. A shot without a recognisable surface goes under "Other plates".
