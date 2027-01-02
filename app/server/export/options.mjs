/**
 * Plain catalog of export formats, presets, and options for the Studio interface
 * and HTTP API validation.
 */
import { listStyles } from '../scholar/styles.mjs';

export const EXPORT_OPTIONS = {
  formats: [
    {
      id: 'docx',
      label: 'Word (.docx)',
      extension: '.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      options: [
        {
          id: 'preset',
          label: 'Format',
          type: 'select',
          default: 'auto',
          choices: [
            { id: 'auto', label: 'Match manuscript kind' },
            { id: 'manuscript', label: 'Standard manuscript (novel)' },
            { id: 'essay', label: 'Essay (styles, footnotes, block quotes)' },
            { id: 'paper', label: 'Term paper (double spaced)' },
          ],
        },
        {
          id: 'font',
          label: 'Typeface',
          type: 'select',
          default: 'auto',
          choices: [
            { id: 'auto', label: 'Preset default' },
            { id: 'Times New Roman', label: 'Times New Roman' },
            { id: 'Courier Prime', label: 'Courier Prime' },
            { id: 'Georgia', label: 'Georgia' },
            { id: 'Garamond', label: 'Garamond' },
          ],
        },
        {
          id: 'paperSize',
          label: 'Paper size',
          type: 'select',
          default: 'letter',
          choices: [
            { id: 'letter', label: 'US Letter (8.5 × 11 in)' },
            { id: 'a4', label: 'A4 (210 × 297 mm)' },
          ],
        },
        {
          id: 'sceneBreak',
          label: 'Scene break',
          type: 'select',
          default: 'auto',
          choices: [
            { id: 'auto', label: 'Preset default' },
            { id: '#', label: '#' },
            { id: '***', label: '* * *' },
            { id: 'blank', label: 'Blank line' },
          ],
        },
        {
          id: 'citationStyle',
          label: 'Citation style',
          type: 'select',
          default: 'chicago-note-bibliography',
          choices: [
            { id: 'chicago-note-bibliography', label: 'Chicago notes' },
            { id: 'chicago-author-date', label: 'Chicago author-date' },
            { id: 'mla', label: 'MLA' },
            { id: 'apa', label: 'APA' },
          ],
        },
        { id: 'author', label: 'Author', type: 'text', default: '' },
        { id: 'authorAddress', label: 'Contact lines', type: 'multiline', default: '' },
        { id: 'shortTitle', label: 'Running head title', type: 'text', default: '' },
        {
          id: 'includeTitlePage',
          label: 'Title page',
          type: 'select',
          default: 'auto',
          choices: [
            { id: 'auto', label: 'Preset default (novel: yes, essay: no)' },
            { id: 'yes', label: 'Include title page' },
            { id: 'no', label: 'No title page' },
          ],
        },
        { id: 'includeBibliography', label: 'Bibliography', type: 'boolean', default: true },
        { id: 'smartTypography', label: 'Curly quotes and dashes', type: 'boolean', default: false },
      ],
    },
    {
      id: 'epub',
      label: 'EPUB 3 (.epub)',
      extension: '.epub',
      mimeType: 'application/epub+zip',
      options: [
        { id: 'author', label: 'Author', type: 'text', default: '' },
        { id: 'language', label: 'Language', type: 'text', default: '' },
        { id: 'publisher', label: 'Publisher', type: 'text', default: '' },
        { id: 'rights', label: 'Rights', type: 'text', default: '' },
        {
          id: 'coverStyle',
          label: 'Cover style',
          type: 'select',
          default: 'classic',
          choices: [
            { id: 'classic', label: 'Classic cloth' },
            { id: 'paper', label: 'Ivory paper' },
            { id: 'night', label: 'Slate plate' },
          ],
        },
        {
          id: 'citationStyle',
          label: 'Citation style',
          type: 'select',
          default: 'chicago-note-bibliography',
          choices: [
            { id: 'chicago-note-bibliography', label: 'Chicago notes' },
            { id: 'chicago-author-date', label: 'Chicago author-date' },
            { id: 'mla', label: 'MLA' },
            { id: 'apa', label: 'APA' },
          ],
        },
        { id: 'includeTitlePage', label: 'Title page', type: 'boolean', default: true },
        { id: 'includeTocPage', label: 'Contents page', type: 'boolean', default: true },
        { id: 'includeBibliography', label: 'Bibliography', type: 'boolean', default: true },
        { id: 'smartTypography', label: 'Curly quotes and dashes', type: 'boolean', default: true },
      ],
    },
    {
      id: 'pdf',
      label: 'Print PDF (.pdf)',
      extension: '.pdf',
      mimeType: 'application/pdf',
      options: [
        {
          id: 'trimSize',
          label: 'Trim size',
          type: 'select',
          default: '6x9',
          choices: [
            { id: '5x8', label: '5 × 8 in (pocket trade)' },
            { id: '5.5x8.5', label: '5.5 × 8.5 in (digest)' },
            { id: '6x9', label: '6 × 9 in (US trade)' },
            { id: 'trade-uk', label: '129 × 198 mm (B-format UK)' },
            { id: 'royal', label: '156 × 234 mm (Royal)' },
            { id: 'a5', label: 'A5 (148 × 210 mm)' },
            { id: 'letter', label: 'US Letter (8.5 × 11 in)' },
            { id: 'a4', label: 'A4 (210 × 297 mm)' },
          ],
        },
        {
          id: 'font',
          label: 'Typeface',
          type: 'select',
          default: 'EB Garamond',
          choices: [
            { id: 'EB Garamond', label: 'EB Garamond' },
            { id: 'Libertinus Serif', label: 'Libertinus Serif' },
            { id: 'Libre Caslon Text', label: 'Libre Caslon Text' },
            { id: 'Source Serif 4', label: 'Source Serif 4' },
            { id: 'Literata', label: 'Literata' },
            { id: 'Newsreader', label: 'Newsreader' },
            { id: 'Crimson Pro', label: 'Crimson Pro' },
          ],
        },
        {
          id: 'citationStyle',
          label: 'Citation style',
          type: 'select',
          default: 'chicago-note-bibliography',
          choices: [
            { id: 'chicago-note-bibliography', label: 'Chicago notes' },
            { id: 'chicago-author-date', label: 'Chicago author-date' },
            { id: 'mla', label: 'MLA' },
            { id: 'apa', label: 'APA' },
          ],
        },
        { id: 'author', label: 'Author', type: 'text', default: '' },
        { id: 'shortTitle', label: 'Running head title', type: 'text', default: '' },
        { id: 'publisher', label: 'Imprint / publisher', type: 'text', default: '' },
        { id: 'fontSizePt', label: 'Body size (pt)', type: 'number', default: 11, min: 9, max: 14 },
        { id: 'leading', label: 'Leading', type: 'number', default: 1.42, min: 1.2, max: 1.8 },
        { id: 'rectoChapters', label: 'Start chapters on right page', type: 'boolean', default: true },
        { id: 'hyphenate', label: 'Hyphenation', type: 'boolean', default: true },
        { id: 'smallCapsLeadIn', label: 'Small capitals opening', type: 'boolean', default: true },
        { id: 'oldStyleFigures', label: 'Old-style figures', type: 'boolean', default: true },
        { id: 'includeHalfTitle', label: 'Half-title and title pages', type: 'boolean', default: true },
        { id: 'includeTocPage', label: 'Contents page', type: 'boolean', default: true },
        { id: 'includeBibliography', label: 'Bibliography', type: 'boolean', default: true },
        { id: 'smartTypography', label: 'Curly quotes and dashes', type: 'boolean', default: true },
      ],
    },
    {
      id: 'markdown',
      label: 'Markdown (.md)',
      extension: '.md',
      mimeType: 'text/markdown; charset=utf-8',
      options: [
        {
          id: 'layout',
          label: 'Files',
          type: 'select',
          default: 'single',
          choices: [
            { id: 'single', label: 'Single Markdown file' },
            { id: 'chapters', label: 'Zip of chapter files' },
          ],
        },
        { id: 'frontMatter', label: 'YAML front matter', type: 'boolean', default: true },
        { id: 'chapterHeadings', label: 'Chapter headings', type: 'boolean', default: true },
        { id: 'includeFootnotes', label: 'Footnotes', type: 'boolean', default: true },
        {
          id: 'citationStyle',
          label: 'Citation style',
          type: 'select',
          default: 'chicago-note-bibliography',
          choices: [
            { id: 'chicago-note-bibliography', label: 'Chicago notes' },
            { id: 'chicago-author-date', label: 'Chicago author-date' },
            { id: 'mla', label: 'MLA' },
            { id: 'apa', label: 'APA' },
          ],
        },
        { id: 'includeBibliography', label: 'Bibliography', type: 'boolean', default: true },
        { id: 'preserveQuoteMarkers', label: 'Quote links', type: 'boolean', default: false },
      ],
    },
  ],
  citationStyles: [
    { id: 'chicago', label: 'Chicago' },
    { id: 'mla', label: 'MLA' },
    { id: 'apa', label: 'APA' },
    { id: 'plain', label: 'Plain' },
  ],
  citationFormats: [
    { id: 'text', label: 'Plain text' },
    { id: 'markdown', label: 'Markdown' },
    { id: 'html', label: 'HTML' },
  ],
  draftImportFormats: [
    { id: 'docx', label: 'Word (.docx)', extensions: ['.docx'] },
    { id: 'markdown', label: 'Markdown (.md)', extensions: ['.md', '.markdown'] },
    { id: 'text', label: 'Plain text (.txt)', extensions: ['.txt'] },
    { id: 'scrivener', label: 'Scrivener (.scriv, .scriv.zip)', extensions: ['.scriv', '.scriv.zip', '.zip'] },
  ],
};

export function getExportOptions() {
  return structuredClone(EXPORT_OPTIONS);
}

/**
 * Return export options enriched with any user-added `.csl` files in `<archive>/scholar/styles/`.
 */
export async function getExportOptionsForArchive(archiveDir) {
  const catalog = getExportOptions();
  if (!archiveDir) return catalog;
  let styles = [];
  try {
    styles = await listStyles(archiveDir);
  } catch {
    return catalog;
  }
  const customChoices = styles
    .filter((s) => !s.builtin)
    .map((s) => ({ id: s.id, label: s.title || s.id }));
  if (customChoices.length === 0) return catalog;

  for (const fmt of catalog.formats) {
    const opt = (fmt.options || []).find((o) => o.id === 'citationStyle');
    if (opt && Array.isArray(opt.choices)) {
      const seen = new Set(opt.choices.map((c) => c.id));
      for (const ch of customChoices) {
        if (!seen.has(ch.id)) {
          opt.choices.push(ch);
          seen.add(ch.id);
        }
      }
    }
  }
  return catalog;
}
