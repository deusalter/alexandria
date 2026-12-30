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
