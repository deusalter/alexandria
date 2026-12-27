// A few books leave room for one passage. Read it on demand, without recording a visit.
import { sentences } from '../desk/sentences.js';
import { closed, struck } from '../desk/withheld.js';
import { A } from './archive.js';
import { endsWith } from './how-far.js';
import { h } from './dom.js';
import { store } from './store.js';
import { handLine } from './whole.js';

function draftLines(c) {
  const raw = String(c.rawText ?? (c.text || []).join('\n\n')).replace(/\r\n?/g, '\n');
  const lines = struck(raw).split('\n'), first = lines[0]?.trim() === '---' ? lines.findIndex((s, i) => i && /^(---|\.\.\.)\s*$/.test(s)) + 1 : 0;
  return lines.map((s, i) => ({ text: closed(s).trim(), line: i + 1 })).filter(({ text, line }) =>
    line > first && /\p{L}/u.test(text) && !/^(?:#|>|!?\[\[|!\[|---|\x60)/.test(text) && text !== c.title);
}

export function firstLine(w) {
  for (const c of w.chapters || []) {
    const [line] = draftLines(c);
    if (line) return line.text.slice(0, 240);
  }
  return '';
}

function ending(w) {
  const cs = [...(w.chapters || [])].reverse().sort((a, b) => String(b.lastEdited || '').localeCompare(String(a.lastEdited || '')));
  for (const c of cs) {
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

const usable = b => !/^(h|heading|image|break|table|epigraph|motto|quote|chapter-marker|pdf-page|attribution)$/.test(b.kind) &&
  b.text && /\p{L}/u.test(b.text) && !/^(?:(?:chapter|book|part)\s+)?(?:\d+|[ivxlcdm]+)[.:\s]*$/i.test(b.text.trim());

export async function passage(w) {
  if (w.private || w.closed) return;
  if (w.id.startsWith('ms-')) return ending(w);
  if (w.scanned && !w.machineReading) return;
  const kept = store.get('place.' + w.id, null), done = w.status === 'read' || w.progress >= 1;
  if (done) {
    const mark = A.annotations.findLast(a => a.workId === w.id && !a.waits && !a.private && a.quote?.trim() && a.textId);
    if (mark) {
      const quote = mark.quote.trim(), last = sentences(quote).at(-1);
      return { text: last ? quote.slice(...last) : quote, href: '#reader/' + mark.textId + '?at=' + encodeURIComponent(mark.id) };
    }
  }
  // A lean catalogue may omit the contents, or group chapters under a section.
  const toc = (done || !kept?.textId) && A.loadWorkTexts && A.get(w.id)
    ? (await A.loadWorkTexts(w.id)).map(t => ({ ...t, textId: t.id })) : w.toc || [];
  const body = toc.filter(t => !/-pre-\d+$/.test(t.textId) && t.matter !== 'front' && t.matter !== 'back');
  const last = toc[endsWith(toc.map(t => ({ id: t.textId, chars: t.chars })))];
  const id = done ? last?.textId : kept?.textId || body.find(t => t.textId === w.startTextId)?.textId || body[0]?.textId || w.startTextId;
  if (!id || !A.loadText) return;
  const t = await A.loadText(id, { prefetch: false });
  if (t?.workId !== w.id) return;
  const blocks = t.blocks.filter(usable);
  const here = !done && blocks.find(b => b.id === kept?.block);
  const b = done ? blocks.at(-1) : here || blocks.find(b => b.text !== t.title && b.text !== w.title &&
    (b.kind === 'verse' || /[.!?。！？।]/u.test(b.text)));
  if (!b) return;
  const parts = sentences(b.text);
  const start = done ? parts.at(-1) : parts.find(([, end]) => end > (here && kept.at || 0)) || parts.at(-1);
  if (!start) return;
  const [at, end] = start;
  let text = b.text.slice(at, end).trim();
  if (!done) {
    const next = blocks[blocks.indexOf(b) + 1];
    const rest = b.text.slice(end).trim() || next?.text || '';
    for (const pair of sentences(rest)) {
      const more = rest.slice(...pair).trim();
      if (text.length > 150 || text.length + more.length > 340) break;
      text += ' ' + more;
    }
  }
  return { text, href: '#reader/' + id + '?at=' + encodeURIComponent(b.id) + '&start=' + at + '&end=' + end };
}

export function besideBooks(page, shelf, ctx) {
  const link = h('a', { class: 'lib-passage', hidden: true });
  page.append(link);
  page.classList.add('lib-few');
  const fit = () => { link.style.top = shelf.offsetTop + 'px'; link.style.height = shelf.offsetHeight + 'px'; };
  const size = new ResizeObserver(fit);
  size.observe(shelf);
  let shown;
  ctx.preview = true;
  return {
    show(w) {
      if (shown === w) return;
      shown = w;
      link.hidden = true;
      passage(w).catch(() => null).then(p => {
        if (shown !== w || !page.isConnected) return;
        if (ctx.preview !== !!p) {
          ctx.preview = !!p;
          shelf._update?.({ ...ctx });
        }
        if (!p) return;
        const text = p.text.trim(), end = sentences(text)[0]?.[1] || text.length;
        const line = h('i', { 'aria-hidden': 'true' });
        const cut = end <= 54 ? end : text.slice(0, 39).lastIndexOf(' ');
        const head = cut > 0 ? text.slice(0, cut).trim() : '';
        link.href = p.href;
        link.replaceChildren(...[head && h('strong', { dir: 'auto' }, head), line, h('span', { dir: 'auto' }, text.slice(head.length).trim())].filter(Boolean));
        fit(); link.hidden = false; handLine(line, w.id);
      });
    },
    leave() { shown = null; size.disconnect(); },
  };
}
