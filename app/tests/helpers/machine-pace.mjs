// Measures the Chromium renderer's speed on a fixed layout/DOM workload timed three times at the start
// of a suite, and returns a pace multiplier (>= 1, capped at 3) relative to the reference machine (22 ms).
// On a fast machine scale is 1 so no limit is raised; on a slower CI machine limits scale proportionally.
const BASELINE_MS = 22;

export async function measureMachinePace(page) {
  const times = await page.evaluate(() => {
    const run = () => {
      const t0 = performance.now();
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:-9999px;top:0;width:540px;font:18px/1.5 serif;';
      let acc = 0;
      for (let i = 0; i < 1000; i++) {
        const p = document.createElement('p');
        p.textContent = `Line ${i}: The long chronometer ticked beside the sextant while the watch measured every sounding across the shelf of dark water.`;
        box.appendChild(p);
        acc += p.textContent.length;
      }
      document.body.appendChild(box);
      for (let k = 0; k < 4; k++) {
        box.style.width = `${520 + k * 20}px`;
        acc += box.getBoundingClientRect().height;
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
}
