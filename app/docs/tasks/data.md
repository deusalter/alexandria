# data

Today `GET /api/corpus.js` rebuilds everything and sends all book text as one 9 MB script, on every change. Ten books are fine; five hundred are not.

1. **An index** in SQLite (`node:sqlite`, no dependency) kept outside the plain files, for example `<archive>/.alexandria/index.db`. It is a cache: delete it and it comes back. It notices files changed by hand or by an agent (sizes, times, a watcher) and updates only those.
2. **Text on demand.** The first load carries works, chapter lists, notes and manuscripts, without chapter text. Text arrives per chapter, with the neighbours fetched ahead. Everything in the interface and the graphs that reads `blocks` directly must keep working: agree the client side with the **core** thread, whose files those are, and land the server side first behind the old answer.
3. **Search everything:** `GET /api/search?q=` over books, notes, manuscripts, memories and agent replies, ranked, with exact phrase, prefix, accents ignored, filters by kind, work and author, a snippet with the match marked, and the exact block to open. Under 50 ms on 500 books.
4. **Changes as they happen:** `GET /api/events` (server-sent events) names what changed, so an open page updates one book or note instead of refetching.
5. **The graph** is built once, cached, and updated for the works that changed. Large archives (500 books, 40,000 chapters) must give a graph the five drawings can show: group and thin with stated rules, never invented links.

Measure and put in the pull request: cold start, warm start, import, search, memory, at 10, 100 and 500 books. Targets on this machine: warm start to a usable Library under 1 s at 500 books; server memory under 400 MB.
