/* How large the page is drawn: 1 up to 1600 px wide, growing to 1.5 at 2560 (never more than the height
   allows), so a large monitor shows a larger library, not a small one in a corner. Themes read it as
   --ax-scale in their styles and as kit.scale in their slots. */
export let scale = 1;

let cachedZoom = 0;
let cachedInlineFontSize = null;
const dropZoom = () => { cachedZoom = 0; };

if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.head) {
  // No theme/app stylesheet sets font-size on html/:root; only watch for dynamically injected <style>
  // rules that might change root font-size (avoid invalidating on lazy <link>s or faces.js @font-face tags).
  new MutationObserver(records => {
    for (const r of records) {
      for (const n of r.addedNodes) {
        if (n.nodeName === 'STYLE' && !n.hasAttribute('data-ax-faces') && /font-size/i.test(n.textContent || '')) {
          dropZoom();
          return;
        }
      }
      for (const n of r.removedNodes) {
        if (n.nodeName === 'STYLE' && !n.hasAttribute('data-ax-faces')) {
          dropZoom();
          return;
        }
      }
    }
  }).observe(document.head, { childList: true });
}
if (typeof addEventListener === 'function') addEventListener('resize', dropZoom, { passive: true });

/** How much the user scaled their root text size (1 at 16 px, 2 at 200%). */
export const textZoom = () => {
  const inline = document.documentElement.style.fontSize;
  if (cachedZoom > 0 && inline === cachedInlineFontSize) return cachedZoom;
  cachedInlineFontSize = inline;
  cachedZoom = Math.max(0.5, Math.round(((parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16) * 1000) / 1000);
  return cachedZoom;
};

/** A window too low for a drawer to share its height out: it scrolls as a whole. Counted in letters, so larger ones make it low sooner. */
export const fitLow = () => document.documentElement.classList.toggle('low-window', innerHeight < 560 * textZoom());

export function fitScale() {
  const s = Math.max(1, Math.min(1 + (innerWidth - 1600) / 1920, innerHeight / 900, 1.5));
  const next = Math.round(s * 1000) / 1000;
  if (next !== scale || !document.documentElement.style.getPropertyValue('--ax-scale')) {
    scale = next;
    document.documentElement.style.setProperty('--ax-scale', scale);
  }
  fitLow();
}
fitScale();
if (typeof ResizeObserver === 'function' && typeof document !== 'undefined' && document.documentElement) {
  new ResizeObserver(fitScale).observe(document.documentElement);
}
