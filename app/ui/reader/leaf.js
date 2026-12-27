// The open book for turned pages: edge-to-edge paper sheet filling the window (or centered on
// ultrawide monitors > 2.2:1), center spine fold, outermost fore-edge page stacks showing book
// progress, and outer-foot page numbers set in the book's own numerals.
import { h } from './set.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// o: { active(), geo(), rtl(), turned(), sheet(), bookProgress() }
export function makeLeaf(scroller, o) {
  let dead = false;
  let bed = null;
  const host = () => scroller.parentElement || scroller;

  function boxOf(P) {
    const g = o.geo();
    if (!P?.col || !g) return null;
    const hr = host().getBoundingClientRect();
    const cr = P.col.getBoundingClientRect();
    if (!cr.width || !cr.height) return null;
    if (g.edgeBook) {
      return { left: 0, top: 0, w: hr.width, h: hr.height, leafW: g.spread ? hr.width / 2 : hr.width, padOut: g.padOut, padTop: g.padTop, padBot: g.padBot, spread: g.spread, edge: true, scale: g.scale };
    }
    const padOut = g.padOut ?? Math.round(32 * g.scale);
    const padTop = g.padTop ?? Math.round(32 * g.scale);
    const padBot = g.padBot ?? Math.round(48 * g.scale);
    const left = cr.left - hr.left - padOut;
    const top = cr.top - hr.top - padTop;
    const w = cr.width + 2 * padOut;
    const hPx = cr.height + padTop + padBot;
    return { left, top, w, h: hPx, leafW: g.spread ? w / 2 : w, padOut, padTop, padBot, spread: g.spread, edge: false, scale: g.scale };
  }

  function ensureBed() {
    if (bed?.isConnected) return bed;
    const leftStack = h('div', { class: 'leaf-stack left' });
    const rightStack = h('div', { class: 'leaf-stack right' });
    const fold = h('div', { class: 'leaf-fold' });
    const folioL = h('span', { class: 'leaf-folio left' });
    const folioR = h('span', { class: 'leaf-folio right' });
    bed = h('div', { class: 'leaf-bed', 'aria-hidden': 'true', hidden: true }, leftStack, fold, rightStack, folioL, folioR);
    bed._left = leftStack;
    bed._right = rightStack;
    bed._fold = fold;
    bed._folioL = folioL;
    bed._folioR = folioR;
    const hEl = host();
    if (hEl === scroller) scroller.append(bed);
    else hEl.insertBefore(bed, scroller);
    return bed;
  }

  function sync() {
    if (dead) return;
    const P = o.active();
    if (!o.turned() || !P?.page?.isConnected) {
      if (bed) bed.hidden = true;
      return;
    }
    const b = boxOf(P);
    if (!b) return;
    const el = ensureBed();
    const rtl = o.rtl();
    el.hidden = false;
    el.classList.toggle('spread', b.spread);
    el.classList.toggle('single', !b.spread);
    el.classList.toggle('leaf-bleed', b.edge);
    el.classList.toggle('rtl', rtl);
    if (b.edge) {
      el.style.left = ''; el.style.top = ''; el.style.width = ''; el.style.height = '';
    } else {
      Object.assign(el.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.w}px`, height: `${b.h}px` });
    }
    el.style.setProperty('--fold-w', `${o.geo().fold}px`);
    el.style.setProperty('--folio-x', `${Math.round(b.padOut)}px`);
    el.style.setProperty('--folio-y', `${Math.round(Math.max(58 * b.scale, b.padBot * 0.48))}px`);

    // Left and right fore-edge stacks tell where you are: thin on the left at start, thin on the right at end.
    const frac = clamp(o.bookProgress?.() ?? 0, 0, 1);
    const maxW = Math.round((b.edge ? 14 : 16) * b.scale);
    const lFrac = rtl ? 1 - frac : frac;
    const rFrac = 1 - lFrac;
    const leftW = lFrac < 0.004 ? 0 : Math.max(2, Math.round(lFrac * maxW));
    const rightW = rFrac < 0.004 ? 0 : Math.max(2, Math.round(rFrac * maxW));
    el._left.hidden = (!b.spread && !rtl) || leftW === 0;
    el._right.hidden = (!b.spread && rtl) || rightW === 0;
    el._left.style.width = `${leftW}px`;
    el._right.style.width = `${rightW}px`;

    // Page numbers sit at the outer foot of the pages in the book's own oldstyle numerals.
    const s = o.sheet?.() ?? 0;
    const total = P.pages || 1;
    if (b.spread) {
      const a = s * 2 + 1, c = s * 2 + 2;
      const first = a <= total ? String(a) : '';
      const second = c <= total ? String(c) : '';
      el._folioL.textContent = rtl ? second : first;
      el._folioR.textContent = rtl ? first : second;
      el._folioL.hidden = !el._folioL.textContent;
      el._folioR.hidden = !el._folioR.textContent;
    } else {
      const n = String(Math.min(s + 1, total));
      el._folioL.textContent = rtl ? n : '';
      el._folioR.textContent = rtl ? '' : n;
      el._folioL.hidden = !rtl;
      el._folioR.hidden = rtl;
    }
  }

  return {
    sync,
    boxOf,
    destroy() {
      dead = true;
      bed?.remove();
      bed = null;
    },
  };
}
