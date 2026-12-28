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
    // A passage with italics in it, or over several paragraphs, is marked in several pieces.
    const pieces = () => { const all = printed ? [ref] : [...it.marks()]; return all.length ? all : [ref]; };
    const second = r => flow().geo.spread && (r.left + r.right) / 2 > innerWidth / 2;
    const foot = () => innerHeight - 54 * flow().geo.scale;
    const spot = () => {
      const rects = pieces().flatMap(m => [...m.getClientRects()]).filter(r => r.right > 0 && r.left < innerWidth && r.width);
      const first = rects[0];
      if (!first) return null;
      const here = rects.filter(r => second(r) === second(first));
      const top = Math.min(...here.map(r => r.top)), bottom = Math.max(...here.map(r => r.bottom));
      if (Math.max(top - 12, foot() - bottom) >= 200 * flow().geo.scale) return { line: { left: first.left, right: first.right, top, bottom }, right: second(first) };
      // A passage that fills its page: the leaf goes to the facing one, or at least keeps the first line clear.
      const free = flow().geo.spread && here.length === rects.length;
      return { line: first, right: free ? !second(first) : second(first) };
    };
    const line = () => spot()?.line;
    if (!line()) return false;
    current = it;
    if (it._fold) fold(it, false);
    el.hidden = false; el.style.top = '';
    it.open = true;
    const note = printed ? 'Note ' + ref.textContent : 'Your note';
    const leaf = openLeaf({
      host: page.page, anchor: line,
      bounds: () => {
        const at = spot(), middle = innerWidth / 2;
        if (!flow().geo.spread || !at) return null;
        return { left: at.right ? middle + 12 : 12, right: at.right ? innerWidth - 12 : middle - 12, top: 12, bottom: foot() };
      },
      className: 'reference-leaf', label: note, body: el,
      focus: false, from: ref,
      ignoreOutside: target => {
        if (printed) return ref.contains(target);
        const hit = target.closest?.('mark[data-a], .mark-sign[data-sign]');
        return (hit?.dataset.a || hit?.dataset.sign || '').split(' ').includes(it.id);
      },
      onClose({ from }) {
        observer.disconnect();
        current = it.leaf = null; it.open = false;
        if (el.parentNode === leaf.bodyEl) {
          // Leave the same words on the fading paper without a second editor.
          leaf.bodyEl.textContent = el.innerText;
          el.hidden = true;
          if (page.items.right.includes(it)) page.right.append(el);
        }
        const quiet = !!it._fromMouse;
        it._fromMouse = false;
        if (from && page.page.isConnected) {
          if (printed) from.focus({ preventScroll: true });
          else page.land(it.block, { quiet });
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
