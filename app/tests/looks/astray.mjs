export default async ({ page, shot }) => {
  page.setDefaultTimeout(60000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(new URL('/ui/graphs/pixelfield/index.html?embed=1&hosted=1', page.url()).href);
  await page.waitForFunction(() => window.graph?.resting?.() && window.__pf.titles().length > 3);
  console.log(JSON.stringify(await page.evaluate(() => {
    const shapes = window.__pf.shapes(), far = ([x0, y0, x1, y1], [x, y]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
    return window.__pf.titles().map(({ name, of, box, stepped }) => [name, Math.round(far(box, shapes[of])), Math.round(Math.min(...shapes.filter((_, i) => i !== of).map(at => far(box, at)))), stepped ? 'stepped' : '', box.join(',')]).filter(([n, own, other]) => own > other);
  })));
  await shot('as-it-is');
  await page.evaluate(() => {
    document.getElementById('ov').style.visibility = 'hidden';
    for (const t of window.__pf.titles()) { const d = document.createElement('div'), [x0, y0, x1, y1] = t.box; d.style.cssText = `position:fixed;z-index:99;left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${y1 - y0}px;outline:1px solid ${t.stepped ? 'magenta' : 'green'};font:11px sans-serif`; d.textContent = t.name; document.body.append(d); }
  });
  await shot('under');
};
