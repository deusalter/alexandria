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

## Latin forms

Lewis and Short, as it is published for StarDict, lists no forms, so `amavit`, `virum` and `fato` would find nothing. `server/dictionary/latin-forms.bin` says which headwords a Latin form may be of: `virum` may be `vir`, `virus` or `vis`, and each is looked up in your dictionaries, the likeliest first. It holds no meanings, so with no Latin dictionary of yours it does nothing. A word ending in `que` ("and") that is found no other way is looked for without it.

It is made from the word list and endings of William Whitaker's Words, by giving every stem every ending Words allows it, about 1.2 million forms in under 2 MB:

```
cd app
node scripts/build-latin-forms.mjs <an empty folder> --download
node tests/run.mjs dictionary
```

The two files are pinned to one commit of <https://github.com/mk270/whitakers-words> and by their sha256, and the same files give the same bytes. As with the English one, a rebuild is a request of its own.

What it does not know: most proper names (`Troiae`), the pronouns with an ending after their ending (`quendam`, `eiusdem`), the odd plurals of `deus` (`di`, `dis`), and the other words that can be joined to the end of one (`-ne`, `-ve`, `-cum`).

Nothing as free was found for Greek. Morpheus, which Perseus uses, is published share-alike (CC BY-SA) in one place and under MPL with Perseus's data in another, so no Greek table is shipped.

## Your own dictionaries

Put them in your archive, in a folder named for the language they explain, by its code or its English name:

```
<archive>/dictionaries/la/…      Latin
<archive>/dictionaries/grc/…     Ancient Greek
<archive>/dictionaries/fr/…      French
```

The files may sit in folders of their own inside it, as they come when unpacked. They are read where they are, never written and never copied elsewhere by the dictionary. A backup of your archive includes them; the daily history does not.

Two formats are read:

- **StarDict:** `name.ifo`, `name.idx` (or `.idx.gz`), `name.dict` or `name.dict.dz`, and `name.syn` if it has one. Lewis and Short and Liddell and Scott are published in this form.
- **Tab-separated:** `name.tsv` or `name.tab`, UTF-8, one entry to a line: the word, a tab, the meaning. Other forms of the word may follow it after `|`, and `\n` in the meaning starts a new line.

An inflected word is found through the dictionary's own list of forms (`.syn`, or the words after `|`), and a Latin one through the table above too: nothing here parses a language. Greek has no table, so a Greek form is found only if your dictionary lists it. Accents, breathings and macrons do not matter, and in Latin neither does i against j or u against v. Markup in an entry is shown as plain text: no links, pictures or scripts.

A file that cannot be read is left out and named, with why, in `GET /api/dictionary/list`; the others still answer. Links (symlinks) are not followed. A list of words over 64 MB is not opened.
