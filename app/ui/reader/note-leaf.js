// A turned page without a margin. Lend the leaf the very same note, so its
// editor, pending writes, conflict choices and links all travel with it.
import { openLeaf } from '../js/leaf.js';
import { fold } from './margin.js';

export function noteLeaf(flow) {
  let current = null;
  const close = () => current?.leaf?.close({ leaving: true });
  function show(page, it, ref, toggle = false) {
    const { geo } = flow();
    if (!geo.fullBook || !geo.narrow || !ref || it.el.classList.contains('under')) return false;
    if (current === it) {
      if (toggle) it.leaf.close();
      return true;
    }
    close();
    const printed = it.kind === 'book', { el } = it;
    const source = () => printed ? ref : it.find() || ref;
    const line = () => {
      const rects = [...source().getClientRects()].filter(r => r.right > 0 && r.left < innerWidth && r.width);
      const first = rects[0];
      if (!first) return null;
      const bottom = Math.max(...rects.filter(r => Math.abs(r.left - first.left) < flow().geo.measure).map(r => r.bottom));
      // Even when a passage fills a page, keep its first line clear.
      return bottom - first.top < innerHeight * .55 ? { left: first.left, right: first.right, top: first.top, bottom } : first;
    };
    if (!line()) return false;
    current = it;
    if (it._fold) fold(it, false);
    el.hidden = false; el.style.top = '';
    it.open = true;
    const note = printed ? 'Note ' + ref.textContent : 'Your note';
    const leaf = openLeaf({
      host: page.page, anchor: line,
      bounds: () => {
        const r = line(), middle = innerWidth / 2;
        if (!flow().geo.spread || !r) return null;
        return { left: r.left < middle ? 12 : middle + 12, right: r.left < middle ? middle - 12 : innerWidth - 12,
          top: 12, bottom: innerHeight - 54 * flow().geo.scale };
      },
      className: 'reference-leaf', label: note, body: el,
      focus: false, from: ref,
      ignoreOutside: target => printed ? ref.contains(target) : target.closest?.('mark[data-a]')?.dataset.a.split(' ').includes(it.id),
      onClose({ from }) {
        observer.disconnect();
        current = it.leaf = null; it.open = false;
        if (el.parentNode === leaf.bodyEl) {
          // Leave the same words on the fading paper without a second editor.
          leaf.bodyEl.textContent = el.innerText;
          el.hidden = true;
          if (page.items.right.includes(it)) page.right.append(el);
        }
        if (from && page.page.isConnected) {
          if (printed) from.focus({ preventScroll: true });
          else page.land(it.block);
        }
      },
    });
    it.leaf = leaf;
    const observer = new ResizeObserver(() => leaf.place());
    observer.observe(el);
    (printed ? leaf.bodyEl : el.querySelector('.nt')).focus({ preventScroll: true });
    return true;
  }
  function resize() {
    if (!current) return;
    if (!flow().geo.fullBook || !flow().geo.narrow) close();
    else requestAnimationFrame(() => current?.leaf?.place({ refit: true }));
  }
  return { show, close, resize };
}
