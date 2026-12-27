// The open book for turned pages: one unified paper sheet with classical margins, a spine fold,
// and fore-edge page stacks whose thickness shows where you are in the book.
import { h } from './set.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// o: { active(), geo(), rtl(), turned(), bookProgress() }
export function makeLeaf(scroller, o) {
  let dead = false;
  let bed = null;

  function boxOf(P) {
    const g = o.geo();
    if (!P?.col || !g) return null;
    const sr = scroller.getBoundingClientRect();
    const cr = P.col.getBoundingClientRect();
    if (!cr.width || !cr.height) return null;
    const padOut = g.padOut ?? Math.round(32 * g.scale);
    const padTop = g.padTop ?? Math.round(32 * g.scale);
    const padBot = g.padBot ?? Math.round(48 * g.scale);
    const left = cr.left - sr.left - padOut;
    const top = cr.top - sr.top - padTop;
    const w = cr.width + 2 * padOut;
    const hPx = cr.height + padTop + padBot;
    return { left, top, w, h: hPx, leafW: g.spread ? w / 2 : w, padOut, padTop, padBot, spread: g.spread, scale: g.scale };
  }

  function ensureBed() {
    if (bed?.isConnected) return bed;
    const leftStack = h('div', { class: 'leaf-stack left' });
    const rightStack = h('div', { class: 'leaf-stack right' });
    const fold = h('div', { class: 'leaf-fold' });
    bed = h('div', { class: 'leaf-bed', 'aria-hidden': 'true', hidden: true }, leftStack, fold, rightStack);
    bed._left = leftStack;
    bed._right = rightStack;
    bed._fold = fold;
    scroller.append(bed);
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
    el.classList.toggle('rtl', rtl);
    Object.assign(el.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.w}px`, height: `${b.h}px` });
    el.style.setProperty('--fold-w', `${o.geo().fold}px`);
    // Left and right page stacks tell where you are: thin on the left at the beginning, thin on the right at the end.
    const frac = clamp(o.bookProgress?.() ?? 0, 0, 1);
    const maxW = Math.round(16 * b.scale);
    const lFrac = rtl ? 1 - frac : frac;
    const rFrac = 1 - lFrac;
    const leftW = lFrac < 0.004 ? 0 : Math.max(1, Math.round(lFrac * maxW));
    const rightW = rFrac < 0.004 ? 0 : Math.max(1, Math.round(rFrac * maxW));
    el._left.hidden = (!b.spread && !rtl) || leftW === 0;
    el._right.hidden = (!b.spread && rtl) || rightW === 0;
    el._left.style.width = `${leftW}px`;
    el._right.style.width = `${rightW}px`;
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
