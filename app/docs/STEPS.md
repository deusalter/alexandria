# Steps audit

Honest verification of all 83 steps in `app/docs/steps.json` against the running app on `origin/master` at `ea365672`.

Summary at `ea365672`: **47 finished**, **14 finished except one item**, **22 not finished**.

| area | step | state | what is missing | checked by | commit |
| --- | --- | --- | --- | --- | --- |
| core | 1. Plain language | finished | — | import thread | `ea365672` |
| core | 2. One module per place | finished | — | import thread | `ea365672` |
| core | 3. Shared pieces | finished | — | import thread | `ea365672` |
| core | 4. Opens where you left off | finished | — | import thread | `ea365672` |
| frame | 1. Sizes and rules | finished | — | import thread | `ea365672` |
| frame | 2. The bar | finished | — | import thread | `ea365672` |
| frame | 3. Library at any size | finished | — | import thread | `ea365672` |
| frame | 4. First run | finished | — | import thread | `ea365672` |
| frame | 5. Settings | finished | — | import thread | `ea365672` |
| frame | 6. Search and go anywhere | finished | — | import thread | `ea365672` |
| frame | 7. A book's details | finished | — | import thread | `ea365672` |
| frame | 8. Icon | finished | — | import thread | `ea365672` |
| frame | 9. All eleven themes | not finished | Seven themes still lack the new full-window Library shelf (open PR #138). | import thread | `ea365672` |
| page | 1. Design written | finished | — | import thread | `ea365672` |
| page | 2. The reading page | finished | — | import thread | `ea365672` |
| page | 3. Marks, contents, search in a book | finished | — | import thread | `ea365672` |
| page | 4. The writing editor | not finished | Studio still uses the old plain textarea editor (open PR #155). | import thread | `ea365672` |
| page | 5. Structure and versions | not finished | Studio lacks moving parts/chapters, version compare/restore, find-and-replace, and companion pane (open PR #155). | import thread | `ea365672` |
| page | 6. Citations beside the draft | not finished | No live citations or bibliography beside the draft in Studio (open PR #172). | import thread | `ea365672` |
| page | 7. All eleven themes | not finished | Reader and new Studio have not had their eleven-theme pass yet. | import thread | `ea365672` |
| mind | 1. Design written | finished | — | import thread | `ea365672` |
| mind | 2. Discoveries | finished | — | import thread | `ea365672` |
| mind | 3. Your memory and notes | finished | — | import thread | `ea365672` |
| mind | 4. The agents' memories | finished | — | import thread | `ea365672` |
| mind | 5. Asking in the margin | not finished | Ask still uses legacy single-turn `/api/summon` instead of margin conversations (open PR #121). | import thread | `ea365672` |
| mind | 6. Agents rearranging the page | not finished | UI still uses keyword routing and only the nine older verbs, omitting page rearrangements and hybrid replies. | import thread | `ea365672` |
| mind | 7. The five graphs | finished | — | import thread | `ea365672` |
| mind | 8. All eleven themes | not finished | Waiting on margin Ask and page rearrangements before all eleven themes are checked across Mind places. | import thread | `ea365672` |
| import | 1. EPUB | finished | — | import thread | `ea365672` |
| import | 2. PDF | finished except the Library file picker filters to `.epub` | `Add books` picker restricts to `.epub`; PDF engine and Reader split view work (open PR #133). | import thread | `ea365672` |
| import | 3. Word, Markdown, HTML, text | finished except no Library picker or folder-import UI yet | Engines and API work; Library picker only accepts `.epub` and has no folder import yet (open PR #133). | import thread | `ea365672` |
| import | 4. Correcting a book's details | finished | — | import thread | `ea365672` |
| import | 5. Import queue | finished except no queue, cancel, or duplicate UI in Library yet | Queue API works; Library has no progress/cancel/Replace/Keep-both interface yet (open PR #133). | import thread | `ea365672` |
| notes | 1. Linked notes in folders | finished | — | import thread | `ea365672` |
| notes | 2. Moving in from Obsidian | finished except no interface to pick a vault, review dry run, or copy in yet | Server endpoints work; no Move in screen on master yet (open PR #163). | import thread | `ea365672` |
| notes | 3. Fast at 1,700 notes | finished | — | import thread | `ea365672` |
| scholar | 1. Sources | finished except no Sources screen yet | CSL-JSON store and BibTeX/RIS/Zotero import API work; no Sources UI on master yet (open PR #149). | import thread | `ea365672` |
| scholar | 2. Citations and bibliography | not finished | Citation engine works on the server; no Studio citing or bibliography UI yet (open PR #172). | import thread | `ea365672` |
| scholar | 3. Quotations keep their place | not finished | Quotation API works; no Reader-to-Studio copy/jump/verify UI yet (open PR #172). | import thread | `ea365672` |
| scholar | 4. Research notes | finished except linking evidence directly from a book in the Reader is not wired yet | Questions screen works at `#questions/<ms>`, but direct passage linking from Reader and inline Studio display wait on the new Studio. | import thread | `ea365672` |
| scholar | 5. Look-up by DOI or ISBN | finished except no interface to trigger look-up or confirm the service yet | Lookup API exists; no Sources UI on master yet (open PR #149). | import thread | `ea365672` |
| export | 1. Word | finished | — | import thread | `ea365672` |
| export | 2. EPUB | finished | — | import thread | `ea365672` |
| export | 3. Print PDF | finished | — | import thread | `ea365672` |
| export | 4. Markdown and quoting | finished | — | import thread | `ea365672` |
| export | 5. Backup and restore | finished | — | import thread | `ea365672` |
| export | 6. Bringing a draft in | finished | — | import thread | `ea365672` |
| connections | 1. Candidates | finished | — | import thread | `ea365672` |
| connections | 2. Judged by an agent | finished | — | import thread | `ea365672` |
| connections | 3. Unasked, within your limits | finished | — | import thread | `ea365672` |
| connections | 4. Learns from your answers | finished except contesting in Discoveries does not trigger a live agent reply yet | Backend learning and `/answer` work; Discoveries UI saves verdicts and renders existing answers without calling `/answer` (open PR #157). | import thread | `ea365672` |
| connections | 5. Quality proven | finished | — | import thread | `ea365672` |
| agents | 1. Conversations | finished except Ask still uses single-turn `/api/summon` in the UI | Multi-turn `/api/conversations` API works; margin UI waits on open PR #121. | import thread | `ea365672` |
| agents | 2. Answer or rearrange | not finished | UI still routes by keyword regex and omits the five new page verbs and hybrid replies. | import thread | `ea365672` |
| agents | 3. Their own memory | finished | — | import thread | `ea365672` |
| agents | 4. Tools for reading the archive | finished except Settings does not show the copyable MCP command | MCP stdio server and `/api/mcp/commands` work, but Settings -> Agents does not expose the copyable command. | import thread | `ea365672` |
| agents | 5. Seeing what is sent | not finished | `/api/privacy/exclusions` and `/api/privacy/outbound` work on the server, but nothing in the UI shows sent passages or lets you exclude books or memories. | import thread | `ea365672` |
| data | 1. Index | finished | — | import thread | `ea365672` |
| data | 2. Text on demand | finished | — | import thread | `ea365672` |
| data | 3. Search everything | finished | — | import thread | `ea365672` |
| data | 4. Changes as they happen | finished except open screens stop listening to `/api/events` after cold indexing | SSE stream works, but `archive.js` closes it once indexing ends so external changes require reload (open PR #131). | import thread | `ea365672` |
| data | 5. Graph for large archives | finished | — | import thread | `ea365672` |
| server | 1. Routes split | finished | — | import thread | `ea365672` |
| server | 2. Closed to other sites and users | finished | — | import thread | `ea365672` |
| server | 3. Never loses work | finished | — | import thread | `ea365672` |
| server | 4. Tests people trust | finished except a full 50-run sweep of all suites has not been run yet | `seed --books 500`, harness, and sub-4-minute CI work; full 50-run flake sweep pending (open PR #174). | import thread | `ea365672` |
| desktop | 1. Installer | finished except packaged builds fail with 500 on First Run Ten classics | `server/starters.mjs` misses packaged `resources/starter-library` until open PR #171 lands. | import thread | `ea365672` |
| desktop | 2. Menus, windows, opening files | finished | — | import thread | `ea365672` |
| desktop | 3. First run and archives | finished | — | import thread | `ea365672` |
| desktop | 4. Hardened | finished | — | import thread | `ea365672` |
| desktop | 5. Ready for updates | finished | — | import thread | `ea365672` |
| desktop | 6. Icons in place | finished | — | import thread | `ea365672` |
| speed | 1. Quick to open | not finished | 10-book open measured 820 ms vs 800 ms budget; installed app cold/warm open 1.05–2.41 s (open PR #173). | import thread | `ea365672` |
| speed | 2. Quick with 500 books | not finished | 500-book + 5,000-note open is 1.95 s, 300k-word save hitches 300–347 ms, and `npm test` has no speed check yet (open PR #173). | import thread | `ea365672` |
| speed | 3. Light on memory | not finished | Measured 876 MB at 10 books (budget 300 MB) and 907 MB at 500 books (budget 600 MB). | import thread | `ea365672` |
| speed | 4. Graph holds 60 frames | finished except not yet measured with 5,000 notes alongside 500 books | Holds 235+ fps at 500 books and 0% idle CPU, but 500-book + 5,000-note graph budget is unmeasured. | import thread | `ea365672` |
| speed | 5. Small download | not finished | Windows installer is 139.4 MB with 25.2 MB of un-subsetted offline fonts inside `app.asar`. | import thread | `ea365672` |
| proof | 1. Every theme looked at | not finished | Waiting on `frame 9`, `page 7`, and `mind 8` before full eleven-theme visual sign-off. | import thread | `ea365672` |
| proof | 2. Used as a novelist | not finished | Waiting on the new Studio (open PR #155). | import thread | `ea365672` |
| proof | 3. Used as a scholar | not finished | Waiting on Sources (open PR #149) and Citing in Studio (open PR #172). | import thread | `ea365672` |
| proof | 4. Used by a newcomer | not finished | In progress; blocked on packaged First Run classics fix (open PR #171). | import thread | `ea365672` |
| proof | 5. Long days and big archives | not finished | In progress; filed issues #166–#170 (open PRs #160 and #164). | import thread | `ea365672` |
| proof | 6. Windows release | not finished | Waiting on installer fixes (open PRs #171 and #161) and final release verification. | import thread | `ea365672` |
