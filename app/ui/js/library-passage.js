// A few books leave room for one passage. Read it on demand, without recording a visit.
import { sentences } from '../desk/sentences.js';
import { closed, struck } from '../desk/withheld.js';
import { A, api } from './archive.js';
import { endsWith, finished } from './how-far.js';
import { h } from './dom.js';
import { asReadLines } from './mind/folders.js';
import { store } from './store.js';

// One local read per shelf. Until it succeeds there are no excerpts. A hidden
// paragraph suppresses its draft chapter because raw lines are not paragraph IDs.
export async function shelfAccess() {
  try {
    const { items, allow, alike } = await api('GET', '/api/privacy/exclusions');
    const shut = new Set(items.map(x => x.ref)), open = new Set(allow.map(x => x.ref));
    // The server has already matched shared numbers to the files they belong to.
    for (const ref of Object.keys(alike || {})) shut.add(ref);
    for (const ref of shut) if (/^ms-[^/]+\/[^:]+:/.test(ref)) shut.add(ref.split(':')[0]);
    return (...refs) => {
      for (const ref of refs) {
        if (shut.has(ref)) return false;
        if (open.has(ref)) return true;
      }
      return true;
    };
  } catch { return () => false; }
}

function draftLines(c, firstOnly = false) {
  const raw = String(c.rawText ?? (c.text || []).join('\n\n')).replace(/\r\n?/g, '\n');
  const masked = struck(raw);
  const lines = raw.split('\n');
  let at = 0;
  for (const [i, line] of lines.entries()) {
    lines[i] = closed(masked.slice(at, at + line.length)).trim();
    at += line.length + 1;
  }
  const first = lines[0]?.trim() === '---' ? lines.findIndex((s, i) => i && /^(---|\.\.\.)\s*$/.test(s)) + 1 : 0;
  // Skip a whole code block without renumbering the lines that follow it.
  let fence;
  for (let i = first; i < lines.length; i++) {
    const mark = /^(\x60{3,}|~{3,})/.exec(lines[i])?.[0];
    if (!fence && !mark) continue;
    if (!fence) fence = mark;
    else if (mark?.startsWith(fence) && mark === lines[i]) fence = null;
    lines[i] = '';
  }
  const words = [], prose = line => line && !/^(?:#|!\[|---)/.test(line);
  for (let i = first; i < lines.length;) {
    if (!prose(lines[i])) { i++; continue; }
    const start = i++;
    while (prose(lines[i])) i++;
    for (const [j, line] of asReadLines(lines.slice(start, i)).entries()) {
      const text = line.trim();
      if (/\p{L}/u.test(text) && text !== c.title) words.push({ text, line: start + j + 1 });
      if (firstOnly && words.length) return words;
    }
  }
  return words;
}

export function firstLine(w, may) {
  for (const c of w.chapters || []) {
    if (!may(c.id, w.id, 'all:manuscripts')) continue;
    const [line] = draftLines(c, true);
    if (line) return line.text.slice(0, 240);
  }
  return '';
}

function ending(w, may) {
  const cs = [...(w.chapters || [])].reverse().sort((a, b) => String(b.lastEdited || '').localeCompare(String(a.lastEdited || '')));
  for (const c of cs) {
    if (!may(c.id, w.id, 'all:manuscripts')) continue;
    const lines = draftLines(c);
    if (!lines.length) continue;
    let { text, line } = lines.pop();
    while (lines.length && text.length < 100 && lines.at(-1).text.length + text.length < 280) {
      const before = lines.pop();
      text = before.text + '\n' + text; line = before.line;
    }
    const start = sentences(text).find(([at]) => text.length - at <= 280)?.[0] || 0;
    return { text: text.slice(start), href: '#studio/' + c.id + '?line=' + line };
  }
}

const skip = /^(h|heading|image|break|table|epigraph|motto|quote|chapter-marker|pdf-page|attribution)$/;
const usable = b => !b.duplicateTitle && !skip.test(b.kind) && !skip.test(b.type) &&
  b.text && /\p{L}/u.test(b.text) && !/^(?:(?:chapter|book|part)\s+)?(?:\d+|[ivxlcdm]+)[.:\s]*$/i.test(b.text.trim());

/** Trim an unusually long sentence cleanly on a word boundary with an ellipsis. */
export function trimPassageText(raw, maxChars = 320) {
  const s = String(raw || '').trim();
  if (!s || s.length <= maxChars) return s;
  const cut = s.slice(0, maxChars - 1).replace(/\s+\S*$/, '').replace(/[,;:\s–—-]+$/, '');
  return (cut || s.slice(0, maxChars - 1).trim()) + '…';
}

/**
 * Pick the first whole sentence belonging to the page you stopped on (or last sentence when finished),
 * shared by the Library details card and the book's own page so both always quote the same passage.
 */
export function pickPassageFromBlocks(blocks, { blockId = null, at = 0, done = false, skipTitles = [], maxChars = 320 } = {}) {
  if (!Array.isArray(blocks) || !blocks.length) return null;
  if (done) {
    const b = blocks.at(-1);
    const parts = sentences(b.text);
    const start = parts.at(-1);
    if (!start) return null;
    const [s0, s1] = start;
    return { block: b, start: s0, end: s1, text: trimPassageText(b.text.slice(s0, s1), maxChars) };
  }

  const hereIdx = blockId ? blocks.findIndex(b => b.id === blockId) : -1;
  let b = null;
  let start = null;
  if (hereIdx >= 0) {
    const here = blocks[hereIdx];
    const parts = sentences(here.text);
    const rawOff = Math.max(0, Number(at) || 0);
    const off = rawOff + (here.text.slice(rawOff).match(/^\s*/)?.[0].length || 0);
    // If the saved offset lands at the start (or opening words) of a sentence, quote that sentence;
    // if it lands deep inside a carryover sentence from the previous page, take the first whole sentence
    // that begins on this page (advancing to the next paragraph if this one ends with the carryover).
    const nearStart = parts.find(([s0, s1]) => s1 > off && off - s0 <= 12);
    const onPage = nearStart || parts.find(([s0]) => s0 >= off);
    if (onPage) {
      b = here;
      start = onPage;
    } else {
      const next = blocks[hereIdx + 1];
      const nextParts = next ? sentences(next.text) : [];
      if (next && nextParts.length) {
        b = next;
        start = nextParts[0];
      } else {
        b = here;
        start = parts.find(([, s1]) => s1 > off) || parts.at(-1);
      }
    }
  } else {
    const titleSet = new Set(skipTitles.filter(Boolean));
    b = blocks.find(x => !titleSet.has(x.text) && (x.kind === 'verse' || /[.!?。！？।]/u.test(x.text)));
    if (b) {
      const parts = sentences(b.text);
      start = parts[0] || null;
    }
  }
  if (!b || !start) return null;

  const [s0, s1] = start;
  let text = trimPassageText(b.text.slice(s0, s1), maxChars);
  if (!text.endsWith('…')) {
    const next = blocks[blocks.indexOf(b) + 1];
    const rest = b.text.slice(s1).trim() || next?.text || '';
    for (const pair of sentences(rest)) {
      const more = rest.slice(...pair).trim();
      if (!more || text.length > 150 || text.length + 1 + more.length > maxChars) break;
      text += ' ' + more;
    }
  }
  return { block: b, start: s0, end: s1, text };
}

export async function passage(w, may) {
  if (w.id.startsWith('ms-')) return ending(w, may);
  if (!may(w.id)) return;
  if (w.scanned && !w.machineReading) return;
  const kept = store.get('place.' + w.id, null);
  // The Library rounds up near the end. Keep the Reader's place until the last page.
  const done = kept ? finished(w, kept, store.get('said.' + w.id, null)) : w.status === 'read' || w.progress >= 1;
  if (done) {
    for (let i = A.annotations.length - 1; i >= 0; i--) {
      const mark = A.annotations[i], target = mark.target || mark.block;
      if (mark.workId !== w.id || mark.waits || !mark.quote?.trim() || !mark.textId ||
          !may(mark.id, 'all:notes') || !may(mark.textId) || !may(target)) continue;
      if (mark.targetType === 'footnote' || (typeof target === 'string' && (!mark.targetType || target.startsWith(mark.textId + ':fn')))) {
        const chapter = await A.loadText?.(mark.textId, { prefetch: false });
        const foot = chapter?.footnotes?.find(f => f.id === target);
        if (chapter?.workId !== w.id) continue;
        if (foot) {
          if (!foot.block || !may(foot.block)) continue;
        } else if (mark.targetType === 'footnote' || !chapter.blocks?.some(b => b.id === target)) continue;
      }
      const quote = mark.quote.trim(), last = sentences(quote).at(-1);
      return { text: trimPassageText(last ? quote.slice(...last) : quote, 320), textId: mark.textId, href: '#reader/' + mark.textId + '?at=' + encodeURIComponent(mark.id) };
    }
  }
  // A lean catalogue may omit the contents, or group chapters under a section.
  const toc = (done || !kept?.textId) && A.loadWorkTexts && A.get(w.id)
    ? (await A.loadWorkTexts(w.id)).map(t => ({ ...t, textId: t.id })) : w.toc || [];
  const body = toc.filter(t => !/-pre-\d+$/.test(t.textId) && t.matter !== 'front' && t.matter !== 'back');
  const last = body[endsWith(body.map(t => ({ id: t.textId, chars: t.chars })))];
  const id = done ? last?.textId : kept?.textId || store.get('last.' + w.id, null) || body.find(t => t.textId === w.startTextId)?.textId || body[0]?.textId || w.startTextId;
  if (!id || !may(id) || !A.loadText) return;
  const t = await A.loadText(id, { prefetch: false });
  if (t?.workId !== w.id) return;
  const hereAt = !done && kept?.block ? t.blocks.findIndex(b => b.id === kept.block) : 0;
  const blocks = t.blocks.slice(Math.max(0, hereAt)).filter(b => usable(b) && may(b.id));
  const picked = pickPassageFromBlocks(blocks, {
    blockId: !done ? kept?.block : null,
    at: !done ? (kept?.at || 0) : 0,
    done,
    skipTitles: [t.title, w.title],
  });
  if (!picked) return;
  return {
    text: picked.text,
    textId: id,
    block: picked.block.id,
    title: t.title || '',
    href: '#reader/' + id + '?at=' + encodeURIComponent(picked.block.id) + '&start=' + picked.start + '&end=' + picked.end,
  };
}

// Try the whole first sentence, then complete phrases. Measure in the theme's own face.
export function setPassage(head, rest, text) {
  const sentence = text.slice(...sentences(text)[0]).trim();
  const ends = [0, ...Array.from(sentence.matchAll(/[,;，；、،؛–—]|(?<=\s)-(?=\s)/gu), m => m.index + 1), sentence.length];
  const line = parseFloat(getComputedStyle(head).lineHeight);
  let left = 0, right = ends.length;
  while (left + 1 < right) {
    const i = (left + right) >> 1;
    head.textContent = sentence.slice(0, ends[i]);
    if (head.scrollHeight <= 2 * line + 1) left = i;
    else right = i;
  }
  head.textContent = sentence.slice(0, ends[left]);
  rest.textContent = text.slice(ends[left]).trim();
}

export function besideBooks(page, shelf, ctx) {
  const link = h('a', { class: 'lib-passage', hidden: true });
  page.append(link);
  page.classList.add('lib-few');
  const head = h('strong', { class: 'lib-head', dir: 'auto' }), rest = h('span', { class: 'lib-rest', dir: 'auto' });
  let text;
  const fit = () => {
    link.style.top = shelf.offsetTop + 'px'; link.style.height = shelf.offsetHeight + 'px';
    if (!text || !link.clientWidth) return;
    setPassage(head, rest, text);
    link.classList.toggle('is-bare', !head.textContent);
  };
  const size = new ResizeObserver(fit);
  size.observe(shelf); size.observe(link);
  document.fonts.ready.then(fit);
  let shown;
  ctx.preview = true;
  return {
    show(w) {
      if (shown === w) return;
      shown = w;
      link.hidden = true;
      ctx.access().then(may => passage(w, may)).catch(() => null).then(p => {
        if (shown !== w || !page.isConnected) return;
        if (ctx.preview !== !!p) {
          ctx.preview = !!p;
          shelf._update?.({ ...ctx });
        }
        if (!p) return;
        text = p.text.trim();
        const line = h('i', { class: 'lib-rule', 'aria-hidden': 'true' });
        link.href = p.href;
        link.replaceChildren(head, line, rest);
        link.hidden = false; fit();
      });
    },
    leave() { shown = null; size.disconnect(); },
  };
}
