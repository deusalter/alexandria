# How "While you write" is measured

`node scripts/eval-while-writing.mjs --set <file>` runs the real engine and the installed agent CLI on a throwaway copy of the ten starter books (`npm run seed` first). The engine shows one passage or none.

- **Found**: the passage shown is from the book the set names. The count of *the very passage* is given beside it.
- **Wrong**: a passage from anywhere else, where there was something to find.
- **False alarm**: anything at all, where there was nothing to find.

The goal, set before any engine was measured: at least 8 of 16 found and at most 1 false alarm in 24, on a set nobody has seen. If it is missed, the feature stays switched off.

## Sets

| File | What it is |
|---|---|
| `while-writing-blind-40.json` | Written without knowledge of the engine. The first engine (hand-made word lists) found 0 of 16 with 0 false alarms. Used for development since. |
| `while-writing-dev-96.json` | Development: 32 with something to find, 64 without, 24 of those with a real opinion the books don't touch. |
| `while-writing-dev-notes-40.json` with `--notes while-writing-dev-notes.json` | Development: an invented person's 160 notes beside the ten books, so nothing can be known from famous books. |
| `while-writing-blind-40-v2.json` | Sealed until the engine and its threshold were committed, then run once. |

## Frozen before the sealed set was opened

Both prompts, `MIN_FIT` 85, 20 passages from books and 20 of the person's own, 40 chapters and 60 notes per search line, and every other number at the top of `server/connections/while-writing.mjs`.

## Development results at the freeze

| Set | Found | The very passage | Wrong | False alarms |
|---|---|---|---|---|
| blind-40 (the first) | 13 of 16 | 10 | 0 | 0 of 24 |
| dev-96 | 29 of 32 | 28 | 0 | 0 of 64 |
| dev-notes-40 | 18 of 20 | 18 | 0 | 0 of 20 |

Without an agent only an earlier passage in nearly the same words is shown, which finds none of these.
