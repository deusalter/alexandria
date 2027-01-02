// Measures the Chromium renderer's speed on a blank page using a fixed multi-column DOM/layout workload
// timed three times, returning a pace multiplier (>= 1, capped at 3) relative to the reference machine (16 ms).
// Measuring on a blank page keeps app styles and layout changes out of the baseline.
const BASELINE_MS = 16;

export async function measureMachinePace(target) {
  const ownsCtx = typeof target?.newContext === 'function';
  const ctx = ownsCtx
    ? await target.newContext({ viewport: { width: 1280, height: 800 } })
    : typeof target?.newPage === 'function'
      ? target
      : target.context();
  const blank = await ctx.newPage();
  try {
    await blank.setContent('<!doctype html><html><body style="margin:0;font:18px/1.5 serif"></body></html>');
    const times = await blank.evaluate(() => {
      const run = () => {
        const t0 = performance.now();
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;left:-9999px;top:0;width:540px;height:520px;column-width:240px;column-gap:32px;column-fill:auto;font:18px/1.5 serif;';
        const nodes = [];
        for (let i = 0; i < 400; i++) {
          const el = document.createElement('p');
          el.style.margin = '0 0 12px';
          el.textContent = `Section ${i}: The long chronometer ticked beside the sextant while the watch measured every sounding across the shelf of dark water and recorded the bearing in the log.`;
          box.appendChild(el);
          nodes.push(el);
        }
        document.body.appendChild(box);
        let acc = 0;
        for (let k = 0; k < 3; k++) {
          box.style.height = `${480 + k * 24}px`;
          for (let i = 0; i < nodes.length; i++) acc += nodes[i].getBoundingClientRect().left;
        }
        box.remove();
        return Math.round((performance.now() - t0) * 100) / 100;
      };
      return [run(), run(), run()];
    });
    const sorted = [...times].sort((a, b) => a - b);
    const medianMs = sorted[1];
    const scale = Math.min(3, Math.max(1, medianMs / BASELINE_MS));
    return { times, medianMs, scale };
  } finally {
    await blank.close().catch(() => {});
    if (ownsCtx) await ctx.close().catch(() => {});
  }
}
