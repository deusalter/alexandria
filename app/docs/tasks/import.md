# import

A person should be able to drop in anything they read and have it look right.

1. **EPUB, properly.** Open at the first real page, not at transcriber's notes or a licence (keep those, at the end). Pictures, tables, verse, block quotations, letters, small capitals, drop capitals, footnotes that run over several paragraphs, right-to-left and non-Latin text, chapter titles and nesting from the table of contents. Covers. EPUB 2 and 3. Try at least thirty varied real files (Standard Ebooks, Project Gutenberg, publishers' free samples).
2. **PDF.** Scholars live in these. Reading order, columns, running heads and page numbers removed, hyphens joined, footnotes, page numbers kept as anchors so a citation can name a page, and the original page viewable beside the text. A scanned PDF with no text is shown as pages and says so. `pdfjs-dist` is an acceptable dependency.
3. **Word, Markdown, HTML, plain text**, and a folder of them at once.
4. **Metadata**: read from the file, correctable by the person (`PATCH /api/works/:id`), duplicates recognised, collections and tags, and removing a book moves it to the archive's trash with its notes kept.
5. Import never blocks the app: a queue with progress, cancel, and a plain sentence for each failure.

Tell the **design: frame** thread what the Library needs to show for all this. Every format has fixtures and a test that reads the result as a person would.
