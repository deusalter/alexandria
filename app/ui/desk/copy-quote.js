// Copying a passage together with its citation, in the person's chosen style, as both rich text and Markdown on the
// same clipboard. Shared by the Reader selection menu and the Sources view.
import { h } from '../js/dom.js';

export const DEFAULT_STYLE = 'chicago-note-bibliography';
export const BUILTIN_STYLES = [
  { id: 'chicago-note-bibliography', name: 'Chicago, notes' },
  { id: 'chicago-author-date', name: 'Chicago, author and date' },
  { id: 'mla', name: 'MLA' },
  { id: 'apa', name: 'APA' },
];
const STYLE_NAMES = Object.fromEntries(BUILTIN_STYLES.map((s) => [s.id, s.name]));
export const nameOfCitationStyle = (s) => STYLE_NAMES[s.id] || s.title || s.name || s.id;

export function chosenCitationStyle(store, A) {
  const saved = store?.get?.('citation.style', '');
  if (typeof saved === 'string' && saved.trim()) return saved.trim();
  const fromMs = A?.manuscripts?.find?.((m) => m && typeof m.style === 'string' && m.style.trim())?.style;
  return fromMs ? fromMs.trim() : DEFAULT_STYLE;
}

// The passage last copied with its citation: put into a page of yours it is a quotation of that book, not only its words.
let last = null;
const same = (s) => String(s || '').replace(/\s+/g, ' ').trim();
export const citedCopy = (text) => (last && same(text) === last.plain ? last.passage : null);

export async function writeCitedClipboard({ markdown, html, text }) {
  const plain = String(markdown || text || '');
  const rich = String(html || '');
  if (rich && typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([plain], { type: 'text/plain' }),
          'text/html': new Blob([rich], { type: 'text/html' }),
        }),
      ]);
      return;
    } catch {
      // Fall through to plain-text clipboard write when rich write is blocked.
    }
  }
  await navigator.clipboard.writeText(plain);
}

export async function copyPassageWithCitation({
  api, store, A, sourceId, workId, textId, blockId, start, quote, page, chapter, locator, style, say,
}) {
  const payload = { style: style || chosenCitationStyle(store, A) };
  if (sourceId) payload.sourceId = sourceId;
  if (workId) payload.workId = workId;
  if (textId) payload.textId = textId;
  if (blockId) payload.blockId = blockId;
  if (typeof start === 'number' && Number.isFinite(start)) payload.start = start;
  if (quote != null && String(quote).trim()) payload.quote = String(quote);
  if (page != null && String(page).trim()) payload.page = String(page).trim();
  if (chapter != null && String(chapter).trim()) payload.chapter = String(chapter).trim();
  if (locator != null && String(locator).trim()) payload.locator = String(locator).trim();

  try {
    const result = await api('POST', '/api/export/citation', payload);
    await writeCitedClipboard(result);
    last = workId && textId && blockId && payload.quote ? { plain: same(result.markdown || result.text), passage: { workId, textId, block: blockId, start: payload.start, text: payload.quote } } : null;
    say?.('Copied with citation.');
    return result;
  } catch (err) {
    say?.('Could not copy with citation. ' + (err?.message || ''));
    return null;
  }
}

export function readerCopyCitationAction({ api, store, A, style }) {
  return {
    label: 'Copy cited',
    async run({ sel, page, hide, say }) {
      const rawQuote = sel.other ? getSelection().toString() : sel.quote;
      const quote = String(rawQuote || '').replaceAll('\u00AD', '').replaceAll('\u00A0', ' ').trim();
      const part = sel.parts?.[0];
      const textId = page?.id || undefined;
      const workId = page?.chapter?.workId || A?.get?.(textId)?.workId || undefined;
      hide?.();
      if (!quote && !part?.block) return;
      await copyPassageWithCitation({
        api,
        store,
        A,
        workId,
        textId,
        blockId: part?.block,
        start: typeof part?.start === 'number' ? part.start : undefined,
        quote,
        style: typeof style === 'function' ? style() : style,
        say,
      });
    },
  };
}

export async function loadSourceQuotations(api, source) {
  if (!source) return [];
  const id = source.id;
  const key = source['citation-key'] || id;
  const workId = source['x-alexandria']?.workId || null;
  try {
    const res = await api('GET', '/api/scholar/quotations');
    const all = Array.isArray(res?.quotations) ? res.quotations : [];
    return all.filter((q) => (
      q && (
        (q.sourceId && (q.sourceId === id || q.sourceId === key)) ||
        (workId && q.workId === workId)
      )
    ));
  } catch {
    return [];
  }
}

export function renderSourceQuotations(quotations, { source, api, store, A, style, say }) {
  if (!Array.isArray(quotations) || !quotations.length) return null;
  const workId = source['x-alexandria']?.workId || null;
  return h(
    'div',
    { class: 'src-quotes', role: 'list', 'aria-label': 'Saved quotations' },
    quotations.map((q) => {
      const place = q.page ? `p.\u00a0${q.page}` : (q.chapterTitle || '');
      return h(
        'div',
        { class: 'src-quote', role: 'listitem' },
        h('span', { class: 'src-q-text' }, `“${q.quote}”`),
        place ? h('span', { class: 'src-q-where' }, place) : null,
        h(
          'button',
          {
            type: 'button',
            class: 'src-q-copy',
            'aria-label': 'Copy quotation with citation',
            onclick: () => copyPassageWithCitation({
              api,
              store,
              A,
              sourceId: source.id,
              workId: q.workId || workId,
              textId: q.textId,
              blockId: q.blockId,
              start: q.start,
              quote: q.quote,
              page: q.page,
              chapter: q.chapterTitle,
              style: typeof style === 'function' ? style() : style,
              say,
            }),
          },
          'Copy cited',
        ),
      );
    }),
  );
}
