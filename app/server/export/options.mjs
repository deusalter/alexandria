/**
 * Plain catalog of export formats, presets, and options for the Studio interface
 * and HTTP API validation.
 */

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
        { id: 'smartTypography', label: 'Curly quotes and dashes', type: 'boolean', default: true },
      ],
    },
    {
      id: 'epub',
      label: 'EPUB 3 (.epub)',
      extension: '.epub',
      mimeType: 'application/epub+zip',
      options: [
        { id: 'author', label: 'Author', type: 'text', default: '' },
        { id: 'language', label: 'Language', type: 'text', default: 'en' },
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
        { id: 'includeBibliography', label: 'Bibliography', type: 'boolean', default: true },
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
};

export function getExportOptions() {
  return structuredClone(EXPORT_OPTIONS);
}
