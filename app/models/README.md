# Bundled Static Word Vectors

Binary vector tables are kept out of git history and prepared at build time:

```
cd app
npm run prepare:vectors
```

That downloads `minishlab/potion-base-8M` (MIT licence, English, 29,528 WordPiece tokens × 256 dimensions) from a pinned commit, checks the SHA-256 of both source files, quantises each row to 8-bit integers, and writes `potion-base-8M.alxvec` (~7.5 MiB).

Release builds package `*.alxvec` into `resources/models/` so Alexandria runs offline with zero network calls.
