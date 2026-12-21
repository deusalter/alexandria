# scholar

A scholar should be able to write a sourced essay here without a second program.

1. **Sources**: books and articles, whether or not the file is in the Library, with proper fields (authors, editors, translators, container, pages, DOI, ISBN, original date). Stored as readable CSL-JSON in the archive. Import BibTeX, RIS and CSL-JSON, and a Zotero export with its files.
2. **Citations in manuscripts** as plain text that survives in Markdown (`[@plato-phaedrus, 274b]`), rendered live in Chicago notes, Chicago author-date, MLA, APA and any CSL style file the person adds. Bibliography generated. `citeproc` is an acceptable dependency if its licence suits; check.
3. **Quotations keep their source.** Copying from the Reader into the Studio carries the work, block and page; clicking the quotation goes back to it; a check reports quotations that no longer match their source.
4. **Research notes**: questions, claims and evidence that link to exact passages, gathered per project, in plain files.
5. **Look-up by DOI or ISBN** only when the person asks for it, saying which service is contacted.

Coordinate the citation syntax with **export** (footnotes and bibliography in Word and PDF) and give **design: page** endpoints and examples to build on.
