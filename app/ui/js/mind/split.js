/* Splitting a heading section or chosen passage out of a note into a new note of its own. */
import { h } from '../dom.js';
import { openMenu } from '../menu.js';
import { plain } from './line-ends.js';
import { blocksOf, headOf } from './markdown.js';

/** Returns `{ start, end, title, topHeading }` in LF (`plain`) coordinates for a heading block index, or null. */
export function headingSlice(srcRaw, blockIdx) {
  const src = plain(srcRaw);
  const blocks = blocksOf(src);
  const b = blocks[blockIdx];
  if (!b || b.kind !== 'head') return null;
  const head = headOf(b, src);
  let last = blockIdx;
  for (let i = blockIdx + 1; i < blocks.length; i++) {
    if (blocks[i].kind === 'head' && headOf(blocks[i], src).level <= head.level) break;
    last = i;
  }
  return {
    start: b.start,
    end: blocks[last].end,
    title: head.words.trim(),
    topHeading: head.words.trim(),
  };
}

/** Returns `{ start, end, title, topHeading }` in LF (`plain`) coordinates for the current selection in `body`, or null. */
export function pickedSlice(body) {
  const picked = body.picked?.();
  if (!picked || picked.to <= picked.from) return null;
  const src = plain(body.text());
  const raw = src.slice(picked.from, picked.to);
  if (!raw.trim()) return null;
  const firstLine = raw.split('\n').find(l => l.trim()) || '';
  const headingMatch = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(firstLine);
  const title = (headingMatch ? headingMatch[1] : firstLine.replace(/[*_`~[\]]/g, '').trim()).slice(0, 80).trim();
  return {
    start: picked.from,
    end: picked.to,
    title,
    topHeading: headingMatch ? headingMatch[1].trim() : '',
  };
}

/** Relocates a split slice in `srcRaw` (LF coordinates) after typing shifted offsets. */
export function relocateSlice(srcRaw, slice, wantedText) {
  if (!slice) return null;
  const src = plain(srcRaw);
  if (wantedText && src.slice(slice.start, slice.end) === wantedText) return { ...slice };
  if (wantedText) {
    let best = -1, bestDist = Infinity, from = 0;
    while (from <= src.length) {
      const idx = src.indexOf(wantedText, from);
      if (idx < 0) break;
      const dist = Math.abs(idx - slice.start);
      if (dist < bestDist) {
        best = idx;
        bestDist = dist;
      }
      from = idx + 1;
    }
    if (best >= 0) return { ...slice, start: best, end: best + wantedText.length };
  }
  if (slice.topHeading) {
    const blocks = blocksOf(src);
    let bestIdx = -1, bestDist = Infinity;
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i].kind !== 'head') continue;
      if (headOf(blocks[i], src).words.trim() !== slice.topHeading) continue;
      const dist = Math.abs(blocks[i].start - slice.start);
      if (dist < bestDist) {
        bestIdx = i;
        bestDist = dist;
      }
    }
    if (bestIdx >= 0) return headingSlice(src, bestIdx);
  }
  return null;
}

/** Attaches right-click / keyboard context menu on headings and chosen passages for "Make this a note of its own". */
export function attachSplitMenu(body, onSplit) {
  let spot = null;
  const clearSpot = () => {
    spot?.remove();
    spot = null;
  };

  function showAt(x, y, slice, restoreEl) {
    clearSpot();
    const anchor = h('i', { class: 'menu-spot', 'aria-hidden': 'true' });
    anchor.style.cssText = `position: fixed; left: ${Math.round(x)}px; top: ${Math.round(y)}px; width: 0; height: 0;`;
    anchor.focus = opts => {
      if (restoreEl?.isConnected) restoreEl.focus(opts);
    };
    document.body.append(anchor);
    spot = anchor;
    const menu = openMenu(
      anchor,
      [{ label: 'Make this a note of its own', act: () => onSplit(slice) }],
      { label: 'Note actions' },
    );
    if (menu) {
      menu.style.top = `${Math.max(4, Math.min(y + 8, innerHeight - menu.offsetHeight - 4))}px`;
    }
  }

  const onContextMenu = e => {
    const selSlice = pickedSlice(body);
    if (selSlice) {
      e.preventDefault();
      e.stopPropagation();
      showAt(e.clientX, e.clientY, selSlice, document.activeElement);
      return;
    }
    const headEl = e.target?.closest?.('.sheet > .md-block.md-h');
    if (headEl && headEl.dataset.i != null) {
      const slice = headingSlice(body.text(), +headEl.dataset.i);
      if (slice) {
        e.preventDefault();
        e.stopPropagation();
        showAt(e.clientX, e.clientY, slice, headEl);
      }
    }
  };

  body.el.addEventListener('contextmenu', onContextMenu);
  return () => {
    clearSpot();
    body.el.removeEventListener('contextmenu', onContextMenu);
  };
}
