<img src="assets/icon.svg" width="64" height="64" alt="">

# Alexandria

Created in [T3 Code](https://t3.codes).

## Run it

Needs Node 22.13 or newer; on a Mac, `npm` for `npm.cmd`. Everything stays on this machine.

```
cd app
npm.cmd install      (first time only)
npm.cmd run seed     ten public-domain books to start with
npm.cmd start        then open the address it prints after "Open"
npm.cmd run desktop  in a window of its own, with the archive in a folder you choose the first time
```

Point it at your own folder with `npm.cmd start -- --archive <folder>`. An archive is plain files: books, notes, manuscripts and memory you can read without the app.

- What is being built, and by which area: `app/docs/ROADMAP.md`
- How to work on it: `AGENTS.md`
- How the app is put together: `app/CONTRACT.md`

## The design work

Eleven themes, five graphs and every earlier concept are in `design/`, frozen. `npm.cmd start` from this folder opens the gallery. Screenshots and recordings (about 13 GB) are kept locally and are not in the repository. Decisions, in order: `design/docs/JOURNAL.md`.
