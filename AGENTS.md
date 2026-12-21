# Working on Alexandria

Alexandria is a local-first desktop app for reading, long-form writing, research and memory. The product is in `app/`. `design/` is the frozen record of the design exploration: read it, never load from it, never edit it.

Read before you start: `app/docs/ROADMAP.md` (who owns what), `app/CONTRACT.md` (archive format and endpoints), `app/docs/THEMES.md` (themes), and whatever your task names.

## What the owner cares about

- **Looks first, then ease.** It must be beautiful and original, and as easy to navigate as the Mordant theme. No generic SaaS look, rounded card grids, chat bubbles, or superficial gradients.
- **Intelligent UI.** Agents can rearrange the page and the graph. Every change is signed, and one Step back undoes it.
- **Few words.** Screens hold content, titles and navigation. No explanatory subtitles, no captions that describe the interface. Marks saying who wrote something (the person, a book, an agent) are content and stay.
- **The person's words are never changed** by the server or by an agent. Nothing invented is ever shown as real.
- **Local.** No telemetry, no network calls except those the person starts (asking an agent, which runs their own installed CLI).

Interface text is plain English, addressed to "you". Never "she" or "her": that was the invented persona of the prototypes.

## Running it

```
cd app
npm ci
npm run seed                    ten public-domain books into app/dev-archive (ignored by git)
npm start -- --port <yours>     never 4180 or 4173: the owner uses those
npm run check                   parses every script, about a second
npm test                        all suites in parallel, about ten seconds
```

- Every worktree uses its own port and its own archive. Tests take a free port from the system and a temporary archive.
- Many threads share this computer. Run one test run and one browser at a time, close browsers and servers you start, and stop only processes you started.
- Keep checks quick: wait for a condition, not a fixed time. Split long ones so they run side by side.

## Pull requests

1. One concern per pull request, from a fresh branch off `origin/master`: `area/short-name`. Small and merged beats large and waiting.
2. Behaviour needs a test. Interface work needs you to look at your own screenshots at 1280×800 and 1920×1080, day and night, in Mordant and at least two other themes. Do not commit screenshots.
3. Merge `origin/master` into your branch, then `npm run check` and `npm test`, before opening and again before merging.
4. The description says what changes for the person using the app, how you checked it, and what you did not check. Plain sentences.
5. **No AI attribution anywhere**: no `Co-Authored-By`, no "Generated with". The commit hook refuses it (`git config core.hooksPath .githooks`).
6. **Blind review.** When the pull request is open and checks pass, start one reviewer from a different model family with `delegate_task`. Give it only the pull request link, the task text and this file. Do not tell it what you think, what worried you, or what to look for.
   - Written by Gemini: reviewed by `claude-sonnet-5-6` (`claude-opus-5-6` if it changes how anything looks).
   - Written by Claude: reviewed by `gemini-4-neon`.
   - The reviewer checks out the branch in its own worktree, runs it, tries to break it, and posts one comment on the pull request ending in `VERDICT: merge` or `VERDICT: changes`, with each problem reproducible.
7. Fix what is real, answer what is not, on the pull request. If anything substantial changed, get a new reviewer and give it the earlier findings.
8. Merge it yourself (squash, delete the branch) when the verdict is merge, checks pass and it is up to date. Never merge around a failing check or an unanswered finding. Never push to `master` directly.

If your change needs a file another area owns, ask that thread or make the smallest possible edit and say so in the description.

## Code

- Plain JavaScript modules, Node 22, no framework, no build step in development. A new dependency needs a reason in the pull request; prefer none. Permissive licences only.
- The archive is plain files a person can read without the app. Anything else on disk is a cache that can be deleted and rebuilt.
- Every write is atomic. Never delete a person's file: move it to the archive's trash.
- Everything works by keyboard, with visible focus, and respects reduced motion.
