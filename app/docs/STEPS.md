# Steps audit

Honest verification of all 83 steps in `app/docs/steps.json` against the running app on `origin/master` at `ead00e0d`.

Summary at `ead00e0d`: **61 finished**, **4 finished except one item**, **18 not finished**.

| area | step | state | what is missing | checked by | commit |
| --- | --- | --- | --- | --- | --- |
| core | 1. Plain language | finished | — | import thread | `ead00e0d` |
| core | 2. One module per place | finished | — | import thread | `ead00e0d` |
| core | 3. Shared pieces | finished | — | import thread | `ead00e0d` |
| core | 4. Opens where you left off | finished | — | import thread | `ead00e0d` |
| frame | 1. Sizes and rules | finished | — | import thread | `ead00e0d` |
| frame | 2. The bar | finished | — | import thread | `ead00e0d` |
| frame | 3. Library at any size | finished | — | import thread | `ead00e0d` |
| frame | 4. First run | finished | — | import thread | `ead00e0d` |
| frame | 5. Settings | finished | — | import thread | `ead00e0d` |
| frame | 6. Search and go anywhere | finished | — | import thread | `ead00e0d` |
| frame | 7. A book's details | finished | — | import thread | `ead00e0d` |
| frame | 8. Icon | finished | — | import thread | `ead00e0d` |
| frame | 9. All eleven themes | finished | — | import thread | `ead00e0d` |
| page | 1. Design written | finished | — | import thread | `ead00e0d` |
| page | 2. The reading page | finished | — | import thread | `ead00e0d` |
| page | 3. Marks, contents, search in a book | finished | — | import thread | `ead00e0d` |
| page | 4. The writing editor | not finished | Studio still uses the old plain textarea editor (open PRs #155, #172). | import thread | `ead00e0d` |
| page | 5. Structure and versions | not finished | Studio lacks moving parts/chapters, version compare/restore, find-and-replace, and companion pane (open PRs #155, #172). | import thread | `ead00e0d` |
| page | 6. Citations beside the draft | not finished | No live citations or bibliography beside the draft in Studio yet (open PR #172). | import thread | `ead00e0d` |
| page | 7. All eleven themes | not finished | Reader and new Studio have not had their eleven-theme pass yet. | import thread | `ead00e0d` |
| mind | 1. Design written | finished | — | import thread | `ead00e0d` |
| mind | 2. Discoveries | finished | — | import thread | `ead00e0d` |
| mind | 3. Your memory and notes | finished | — | import thread | `ead00e0d` |
| mind | 4. The agents' memories | finished | — | import thread | `ead00e0d` |
| mind | 5. Asking in the margin | finished | — | import thread | `ead00e0d` |
| mind | 6. Agents rearranging the page | not finished | Side-by-side and shelves landed (#198); path, folded chapter, and desk rearrangements are still open (#201, #205). | import thread | `ead00e0d` |
| mind | 7. The five graphs | finished | — | import thread | `ead00e0d` |
| mind | 8. All eleven themes | not finished | Waiting on remaining page rearrangements and theme cleanup (open PR #202). | import thread | `ead00e0d` |
| import | 1. EPUB | finished | — | import thread | `ead00e0d` |
| import | 2. PDF | finished | — | import thread | `ead00e0d` |
| import | 3. Word, Markdown, HTML, text | finished | — | import thread | `ead00e0d` |
| import | 4. Correcting a book's details | finished | — | import thread | `ead00e0d` |
| import | 5. Import queue | finished | — | import thread | `ead00e0d` |
| notes | 1. Linked notes in folders | finished | — | import thread | `ead00e0d` |
| notes | 2. Moving in from Obsidian | finished | — | import thread | `ead00e0d` |
| notes | 3. Fast at 1,700 notes | finished | — | import thread | `ead00e0d` |
| scholar | 1. Sources | finished | — | import thread | `ead00e0d` |
| scholar | 2. Citations and bibliography | not finished | Citation engine works on the server; no Studio citing or bibliography UI yet (open PR #172). | import thread | `ead00e0d` |
| scholar | 3. Quotations keep their place | not finished | Quotation API works; no Reader-to-Studio copy/jump/verify UI yet (open PR #172). | import thread | `ead00e0d` |
| scholar | 4. Research notes | finished except linking evidence directly from a book in the Reader is not wired yet | Questions screen works at `#questions/<ms>`, but direct passage linking from Reader and inline Studio display wait on the new Studio. | import thread | `ead00e0d` |
| scholar | 5. Look-up by DOI or ISBN | finished | — | import thread | `ead00e0d` |
| export | 1. Word | finished | — | import thread | `ead00e0d` |
| export | 2. EPUB | finished | — | import thread | `ead00e0d` |
| export | 3. Print PDF | finished | — | import thread | `ead00e0d` |
| export | 4. Markdown and quoting | finished except copying a passage with its citation is not wired in the Reader UI | Markdown export works in `#export/<ms>`, but `/api/export/quote` is not called anywhere in `app/ui/` yet. | import thread | `ead00e0d` |
| export | 5. Backup and restore | finished | — | import thread | `ead00e0d` |
| export | 6. Bringing a draft in | finished | — | import thread | `ead00e0d` |
| connections | 1. Candidates | finished | — | import thread | `ead00e0d` |
| connections | 2. Judged by an agent | finished | — | import thread | `ead00e0d` |
| connections | 3. Unasked, within your limits | finished | — | import thread | `ead00e0d` |
| connections | 4. Learns from your answers | finished | — | import thread | `ead00e0d` |
| connections | 5. Quality proven | finished | — | import thread | `ead00e0d` |
| agents | 1. Conversations | finished | — | import thread | `ead00e0d` |
| agents | 2. Answer or rearrange | not finished | Agent-decided routing and expanded arrange vocabulary are still in open PRs #184 and #203. | import thread | `ead00e0d` |
| agents | 3. Their own memory | finished | — | import thread | `ead00e0d` |
| agents | 4. Tools for reading the archive | finished | — | import thread | `ead00e0d` |
| agents | 5. Seeing what is sent | finished | — | import thread | `ead00e0d` |
| data | 1. Index | finished | — | import thread | `ead00e0d` |
| data | 2. Text on demand | finished | — | import thread | `ead00e0d` |
| data | 3. Search everything | finished | — | import thread | `ead00e0d` |
| data | 4. Changes as they happen | finished except open screens stop listening to `/api/events` after cold indexing | SSE stream works, but `archive.js` closes it once indexing ends so external changes require reload (open PR #131). | import thread | `ead00e0d` |
| data | 5. Graph for large archives | finished | — | import thread | `ead00e0d` |
| server | 1. Routes split | finished | — | import thread | `ead00e0d` |
| server | 2. Closed to other sites and users | finished | — | import thread | `ead00e0d` |
| server | 3. Never loses work | finished | — | import thread | `ead00e0d` |
| server | 4. Tests people trust | finished except a full 50-run sweep of all suites has not been run yet | `seed --books 500`, harness, import/asset checks, and sub-4-minute CI work; full 50-run flake sweep pending (open PR #200). | import thread | `ead00e0d` |
| desktop | 1. Installer | finished | — | import thread | `ead00e0d` |
| desktop | 2. Menus, windows, opening files | finished | — | import thread | `ead00e0d` |
| desktop | 3. First run and archives | finished | — | import thread | `ead00e0d` |
| desktop | 4. Hardened | finished | — | import thread | `ead00e0d` |
| desktop | 5. Ready for updates | finished | — | import thread | `ead00e0d` |
| desktop | 6. Icons in place | finished | — | import thread | `ead00e0d` |
| speed | 1. Quick to open | not finished | 10-book open measured 820 ms vs 800 ms budget; lazy startup is in open PR #173. | import thread | `ead00e0d` |
| speed | 2. Quick with 500 books | not finished | 500-book + 5,000-note open is 1.95 s, 300k-word save hitches 300–347 ms, and `npm test` has no speed check yet (open PR #173). | import thread | `ead00e0d` |
| speed | 3. Light on memory | finished | — | import thread | `ead00e0d` |
| speed | 4. Graph holds 60 frames | finished | — | import thread | `ead00e0d` |
| speed | 5. Small download | not finished | Windows installer is 139.4 MB with 25.2 MB of un-subsetted offline fonts inside `app.asar`. | import thread | `ead00e0d` |
| proof | 1. Every theme looked at | not finished | Waiting on `page 7` and `mind 8` before full eleven-theme visual sign-off. | import thread | `ead00e0d` |
| proof | 2. Used as a novelist | not finished | Waiting on the new Studio (open PRs #155, #172). | import thread | `ead00e0d` |
| proof | 3. Used as a scholar | not finished | Waiting on Citing in Studio (open PR #172). | import thread | `ead00e0d` |
| proof | 4. Used by a newcomer | not finished | In progress (open PR #178). | import thread | `ead00e0d` |
| proof | 5. Long days and big archives | not finished | In progress; filed issues #166–#170 (open PR #164). | import thread | `ead00e0d` |
| proof | 6. Windows release | not finished | Waiting on final release verification. | import thread | `ead00e0d` |
