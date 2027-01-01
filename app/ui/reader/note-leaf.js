// A turned page without a margin. Lend the leaf the very same note, so its
// editor, pending writes, conflict choices and links all travel with it.
import { openLeaf } from '../js/leaf.js';
import { fold } from './margin.js';

export function noteLeaf(flow) {
  let current = null;
  const close = () => current?.leaf?.close({ leaving: true });
  const paneBounds = () => {
    const sc = flow().scroller;
    if (!sc?.closest?.('.desk-beside')) return null;
    const r = sc.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const pad = 8;
    return { left: r.left + pad, right: r.right - pad, top: r.top + pad, bottom: r.bottom - pad };
  };
  function spreadSpot(rects, fallback, foot) {
    const first = rects[0] || fallback;
    if (!first) return null;
    const spread = flow().geo.spread;
    const isRight = (r) => spread && (r.left + r.right) / 2 > innerWidth / 2;
    if (!spread) {
      const list = rects.length ? rects : [first];
      const top = Math.min(...list.map((r) => r.top)), bottom = Math.max(...list.map((r) => r.bottom));
      return { line: { left: first.left, right: first.right, top, bottom }, right: false };
    }
    const leftRects = rects.filter((r) => !isRight(r));
    const rightRects = rects.filter((r) => isRight(r));
    // Single-page passage on a narrow spread: open on the facing page so the page being read stays unobstructed.
    if (leftRects.length && !rightRects.length) {
      const top = Math.min(...leftRects.map((r) => r.top)), bottom = Math.max(...leftRects.map((r) => r.bottom));
      return { line: { left: first.left, right: first.right, top, bottom }, right: true };
    }
    if (rightRects.length && !leftRects.length) {
      const top = Math.min(...rightRects.map((r) => r.top)), bottom = Math.max(...rightRects.map((r) => r.bottom));
      return { line: { left: first.left, right: first.right, top, bottom }, right: false };
    }
    if (!leftRects.length && !rightRects.length) {
      return { line: first, right: !isRight(first) };
    }
    // Cross-spread passage marked on both pages: choose whichever half leaves more clear vertical room away from marked lines.
    const clearRoom = (rs) => {
      const t = Math.min(...rs.map((r) => r.top)), b = Math.max(...rs.map((r) => r.bottom));
      return { room: Math.max(t - 12, foot() - b), line: { left: rs[0].left, right: rs[0].right, top: t, bottom: b } };
    };
    const l = clearRoom(leftRects), r = clearRoom(rightRects);
    return r.room >= l.room ? { line: r.line, right: true } : { line: l.line, right: false };
  }
  function show(page, it, ref, toggle = false, { allowUnder = false } = {}) {
    const { geo } = flow();
    if (!geo.narrow || !ref) return false;
    if (!geo.fullBook && !allowUnder) return false;
    if (geo.fullBook && it.el.classList.contains('under')) return false;
    if (current === it) {
      if (toggle) it.leaf.close();
      return true;
    }
    close();
    const printed = it.kind === 'book', { el } = it, wasUnder = el.classList.contains('under');
    // A passage with italics in it, or over several paragraphs, is marked in several pieces.
    const pieces = () => { const all = printed ? [ref] : [...it.marks()]; return all.length ? all : [ref]; };
    const foot = () => innerHeight - 54 * flow().geo.scale;
    const spot = () => {
      const raw = pieces().flatMap(m => [...m.getClientRects()]).filter(r => r.right > 0 && r.left < innerWidth && r.width);
      const visible = geo.fullBook ? raw : raw.filter(r => r.bottom > 0 && r.top < innerHeight);
      return spreadSpot(visible.length ? visible : raw, null, foot);
    };
    const line = () => spot()?.line;
    if (!line()) return false;
    current = it;
    if (it._fold) fold(it, false);
    if (wasUnder) el.classList.remove('under');
    el.hidden = false; el.style.top = '';
    it.open = true;
    const note = printed ? 'Note ' + ref.textContent : 'Your note';
    const leaf = openLeaf({
      host: page.page, anchor: line,
      snapLines: true,
      bounds: () => {
        const at = spot(), middle = innerWidth / 2;
        if (!flow().geo.spread || !at) return paneBounds();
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
          if (wasUnder) {
            el.classList.add('under');
            el.hidden = false;
            if (page.items.right.includes(it)) page.right.append(el);
            flow().settle(page);
          } else {
            el.hidden = true;
            if (page.items.right.includes(it)) page.right.append(el);
          }
        }
        const quiet = !!it._fromMouse;
        it._fromMouse = false;
        if (from && page.page.isConnected) {
          if (printed && (!flow().type.turned || page.seen(from))) from.focus({ preventScroll: true });
          else if (!it.back?.(quiet)) page.land(it.block, { quiet });
        }
      },
    });
    it.leaf = leaf;
    const observer = new ResizeObserver(() => leaf.place());
    observer.observe(el);
    (printed ? leaf.bodyEl : el.querySelector('.nt')).focus({ preventScroll: true });
    return true;
  }
  /** Opens a non-Ask narrow edge-sign card (taken agent note, two-agent discussion, returning/quoting mark) in the shared leaf. */
  function showCard(page, it, signBtn) {
    const { geo } = flow();
    if (!geo.narrow || !it?.el || it.el.classList.contains('under')) return false;
    if (current === it) {
      it.leaf?.close();
      return true;
    }
    close();
    const { el } = it;
    const foot = () => innerHeight - 54 * flow().geo.scale;
    const anchorTarget = () => {
      const a = it.find?.() || it.anchor;
      if (a && (a.isConnected || a.startContainer?.isConnected)) return a;
      return (it.block && page.blocks.get(it.block)?.el) || signBtn;
    };
    const spot = () => {
      const target = anchorTarget();
      const col = page.col.getBoundingClientRect();
      const topLim = Math.max(col.top, 0), botLim = Math.min(col.bottom, innerHeight);
      const raw = target?.getClientRects ? [...target.getClientRects()] : target?.getBoundingClientRect ? [target.getBoundingClientRect()] : [];
      const rects = raw.filter(r => r.width > 0 && r.height > 0 && r.right > col.left + 1 && r.left < col.right - 1 && r.bottom > topLim && r.top < botLim);
      return spreadSpot(rects, signBtn?.getBoundingClientRect() || null, foot);
    };
    const line = () => spot()?.line;
    if (!line()) return false;
    current = it;
    if (it._fold) fold(it, false);
    it.open = true;
    el.classList.add('is-sign-open');
    signBtn?.setAttribute('aria-expanded', 'true');
    const wrap = document.createElement('div');
    wrap.className = el.className.replace(/\bis-sign-open\b/g, '').trim();
    if (el.dataset.agent) wrap.dataset.agent = el.dataset.agent;
    if (el.dataset.taken) wrap.dataset.taken = el.dataset.taken;
    if (el.dataset.two) wrap.dataset.two = el.dataset.two;
    const cloth = el.style.getPropertyValue('--cloth');
    if (cloth) wrap.style.setProperty('--cloth', cloth);
    const lent = [...el.childNodes].filter(n => n !== signBtn);
    wrap.append(...lent);
    const label = el.getAttribute('aria-label') || el.querySelector('.who')?.textContent?.trim() || 'Note';
    const leaf = openLeaf({
      host: page.page,
      anchor: line,
      snapLines: true,
      bounds: () => {
        const at = spot(), middle = innerWidth / 2;
        if (!flow().geo.spread || !at) return paneBounds();
        return { left: at.right ? middle + 12 : 12, right: at.right ? innerWidth - 12 : middle - 12, top: 12, bottom: foot() };
      },
      className: 'reference-leaf margin-card-leaf',
      agent: el.dataset.agent || null,
      label,
      body: wrap,
      focus: true,
      from: signBtn,
      ignoreOutside: target => Boolean(signBtn && signBtn.contains(target)),
      onClose({ outside, leaving, from }) {
        observer.disconnect();
        current = it.leaf = null;
        it.open = false;
        el.classList.remove('is-sign-open');
        signBtn?.setAttribute('aria-expanded', 'false');
        if (wrap.parentNode === leaf.bodyEl) {
          leaf.bodyEl.textContent = wrap.innerText;
          el.append(...lent);
        }
        if (!outside && !leaving && from && page.page.isConnected && from.isConnected) {
          const seenSign = !flow().type.turned || (from.checkVisibility?.({ visibilityProperty: true }) && from.getBoundingClientRect().width > 0);
          if (seenSign) from.focus({ preventScroll: true });
          else page.land(it.block);
        }
      },
    });
    it.leaf = leaf;
    const observer = new ResizeObserver(() => leaf.place());
    observer.observe(wrap);
    return true;
  }
  function resize() {
    if (!current) return;
    if (!flow().geo.narrow) close();
    else requestAnimationFrame(() => current?.leaf?.place({ refit: true }));
  }
  return { show, showCard, close, resize, get open() { return Boolean(current); } };
}
