# Bundled Static Word Vectors

Binary vector tables are kept out of git history and prepared at build time:

```
cd app
npm run prepare:vectors
```

That downloads `minishlab/potion-base-8M` (MIT licence, English, 29,528 WordPiece tokens × 256 dimensions) from a pinned commit, checks the SHA-256 of both source files, quantises each row to 8-bit integers, and writes `potion-base-8M.alxvec` (~7.5 MiB).

Release builds package `*.alxvec` into `resources/models/` so Alexandria runs offline with zero network calls.

It also fetches `sentence-transformers/all-MiniLM-L6-v2` (Apache 2.0, English, 90 MB) from a pinned commit, checks its two files in the same way, keeps every number of its matrices in one byte, and writes `all-MiniLM-L6-v2.alxsen` (22 MiB). With it the app reads on this computer what your passages and those of your books say, and sets beside each other those that are worth reading together (`server/sentences.mjs`, `server/connections/near.mjs`). A package holds it as well. Without the file these are found by the words they share.
