<img src="assets/icon.svg" width="64" height="64" alt="">

# Alexandria

Created in [T3 Code](https://t3.codes).

## Run it

Needs Node 22. Everything stays on this machine.

```
cd app
npm.cmd install      (first time only)
npm.cmd run seed     ten public-domain books to start with
npm.cmd start        then open http://127.0.0.1:4180
npm.cmd run desktop  the same thing in its own window
```

Point it at your own folder with `npm.cmd start -- --archive <folder>`. An archive is plain files: books, notes, manuscripts and memory you can read without the app.

- What is being built, and by which area: `app/docs/ROADMAP.md`
- How to work on it: `AGENTS.md`
- How the app is put together: `app/CONTRACT.md`

## The design work

Eleven themes, five graphs and every earlier concept are in `design/`, frozen. `npm.cmd run serve` from this folder opens the gallery at http://localhost:4173/design/. Screenshots and recordings (about 13 GB) are kept locally and are not in the repository. Decisions, in order: `design/docs/JOURNAL.md`.
