# The dictionary file

`server/dictionary/english.bin` is what a word looked up is answered from. It is committed, so that neither the app nor its tests ever fetch anything. Its sources and licences are in `server/dictionary/LICENSES.md`.

## Rebuilding it

```
cd app
node scripts/build-dictionary.mjs <an empty folder> --download
node tests/run.mjs dictionary
```

The script fetches two files, or takes them from that folder if they are already there:

- Open English WordNet 2025+, JSON: <https://en-word.net/static/english-wordnet-2025-plus-json.zip>
- Webster's 1913, the Project Gutenberg text, eBook 29765: <https://www.gutenberg.org/cache/epub/29765/pg29765.txt>

Each is pinned by its sha256. If a source has changed, the script stops: read what changed, then pin the new one. It also stops if the result is 10 MB or more. From the same two files it writes the same bytes.

Project Gutenberg's name is kept out of what ships (the file, the app, its credits): Webster's 1913 is public domain, and naming Gutenberg beside it would bring that project's own licence terms with it.

## A rebuild is a request of its own

Every rebuild adds about 10 MB to the history of the repository for good. Rebuild rarely, and put nothing else in that pull request, so that the new file can be judged alone. Say what changed in the words and why it is worth the room.
