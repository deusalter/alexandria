/* How large the page is drawn: 1 up to 1600 px wide, growing to 1.5 at 2560 (never more than the height
   allows), so a large monitor shows a larger library, not a small one in a corner. Themes read it as
   --ax-scale in their styles and as kit.scale in their slots. */
export let scale = 1;

/** How much larger the user set their root text size (1 at 16 px, 2 at 200%). */
export const textZoom = () => Math.max(1, Math.round(((parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16) * 1000) / 1000);

export function fitScale() {
  const s = Math.max(1, Math.min(1 + (innerWidth - 1600) / 1920, innerHeight / 900, 1.5));
  scale = Math.round(s * 1000) / 1000;
  document.documentElement.style.setProperty('--ax-scale', scale);
}
fitScale();
